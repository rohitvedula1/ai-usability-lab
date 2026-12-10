// Phase 0 pipeline: safety check, landing page, persona and task plan,
// executed browser journeys, findings grounded in those journeys, score in code.
import { limits, TokenBudget } from "./config.ts";
import { LlmJourneyDriver } from "./driver.ts";
import { testAccountForHost } from "./accounts.ts";
import {
  browserLocale,
  browserTimezone,
  classifyPage,
  dismissOverlays,
  gotoWithRetry,
  launchBrowser,
  newSafeContext,
  shoot,
  snapshotPage,
  VIEWPORT,
  type PageSnap,
} from "./browser.ts";
import { runUseCaseJourney, type JourneyDriver, type JourneyOutcome } from "./journey.ts";
import { blankCoversInView, pauseHero, settlePage } from "./settle.ts";
import { createModelStack, estimateCost, isTransientFetchError, isTransientModelError, priceNote, type CallUsage, type ImageInput, type ModelStack } from "./llm.ts";
import { adjustedConfidence, adjustedCoverSeverity, bookTitleFromCard, cleanPersonaEvidence, dedupeFindings, groundStrength, identicalShot, isAgentLimitation, isAgentSideFinding, isGenericFinding, isInternalLimitNote, isLoginPrompt, issueRecommendation, isTransientLoadingFinding, isTransientLoadingLimitation, matchingShot, mergeHomepageCoverFindings, normalizeModelFinding, PLACEHOLDERS_REMAINED, reportSurface, resultPageIssues } from "./evidence.ts";
import { alignPersonaWithTasks, prepareUseCases } from "./goals.ts";
import { findingContradictsScreenshot } from "./suggestions.ts";
import { enforcePersonaUseCaseLimits } from "./limits.ts";
import { DISCOVERY_SYSTEM, EVALUATION_SYSTEM, PROMPT_VERSION, untrusted } from "./prompts.ts";
import { flushRun, saveFile, setStep, setStepDetail } from "./runs.ts";
import { UnsafeUrlError, preflight } from "./safety.ts";
import { computeUsabilityScore } from "./score.ts";
import {
  DiscoveryOutput,
  EvaluationOutput,
  NNG_HEURISTICS,
  type Report,
  type ReportUseCase,
  type RunRecord,
  type Screenshot,
  type TaskStatus,
} from "./schemas.ts";

export interface StudyOptions {
  stack?: ModelStack;
  driver?: JourneyDriver;
}

const BASE_LIMITATIONS = [
  "Automated expert inspection by an AI agent, not a test with real users. Personas are scenarios, not participants.",
  `Desktop only (${VIEWPORT.width}×${VIEWPORT.height}), locale ${browserLocale()}, timezone ${browserTimezone()}.`,
  "The agent stops before payment, card details, placing an order, or typing personal details such as a phone number or address. That outcome is stopped at the boundary, not a failure.",
  "Login is attempted only with a configured test account. Accounts are not created. A phone, OTP, or captcha stops the task.",
  "No accessibility audit in this phase.",
];

function publicError(error: unknown): string {
  let message = ((error as Error)?.message || "unknown error").split("\n")[0].slice(0, 400);
  for (const secret of [process.env.GEMINI_API_KEY, process.env.ANTHROPIC_API_KEY]) {
    if (secret && secret.length > 6) message = message.split(secret).join("[redacted]");
  }
  return message;
}

function describeLanding(snap: PageSnap, status: number | null): string {
  return [
    `URL: ${snap.url}`,
    `HTTP status: ${status ?? "unknown"}`,
    `Title: ${snap.title}`,
    `Headings:\n${snap.headings.join("\n") || "(none)"}`,
    `Controls:\n${snap.elements.slice(0, 40).map((el) => `${el.name || "(unlabelled)"} [${el.tag}]`).join("\n") || "(none)"}`,
    `Visible text:\n${snap.bodyText.slice(0, 5000)}`,
  ].join("\n");
}

async function pool<T, R>(items: T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const run = async () => {
    for (;;) {
      const index = cursor++;
      if (index >= items.length) return;
      results[index] = await worker(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => run()));
  return results;
}

export async function runStudy(rec: RunRecord, options: StudyOptions = {}): Promise<void> {
  const deadline = Date.now() + limits.maxRunMs();
  const usage: CallUsage[] = [];
  const budget = new TokenBudget(limits.maxRunTokens());
  const screenshots: Screenshot[] = [];
  const buffers = new Map<string, Buffer>();
  let shotN = 0;
  let belowFoldCards: { id: string; url: string; cards: string[] } | null = null;
  const landingShots: { id: string; url: string; cards: string[]; text: string }[] = [];
  let previousShot: { id: string; jpeg: Buffer } | null = null;
  let browser: Awaited<ReturnType<typeof launchBrowser>> | null = null;

  const addShot = async (jpeg: Buffer, label: string, url: string, loadMs: number | null = null): Promise<string> => {
    if (!jpeg.length) return "";
    const prior = [...buffers.values()];
    const same = matchingShot(prior, jpeg);
    if (same >= 0) return [...buffers.keys()][same];
    if (previousShot && identicalShot(previousShot.jpeg, jpeg)) return previousShot.id;
    const id = `S${++shotN}`;
    const file = `${id}.jpg`;
    await saveFile(rec.id, file, jpeg);
    screenshots.push({ id, file, url, label, loadMs });
    buffers.set(id, jpeg);
    previousShot = { id, jpeg };
    return id;
  };

  const finish = async (report: Report) => {
    rec.report = report;
    setStep(rec, "completed");
    await flushRun(rec.id);
  };

  try {
    setStep(rec, "preflight");
    const target = await preflight(rec.url);

    setStep(rec, "loading_site");
    browser = await launchBrowser();
    const safe = await newSafeContext(browser, target.hostname);
    const page = await safe.context.newPage();
    page.setDefaultTimeout(10_000);
    page.setDefaultNavigationTimeout(20_000);
    const opened = await gotoWithRetry(page, target.toString());
    await dismissOverlays(page);
    let snap = await snapshotPage(page);
    for (let attempt = 0; attempt < 2 && (await blankCoversInView(page)) > 0; attempt += 1) {
      await settlePage(page, 3_000).catch(() => {});
      await page.waitForTimeout(400);
    }
    snap = await snapshotPage(page);
    await pauseHero(page);
    const first = await shoot(page);
    if (first.length) {
      const id = await addShot(first, "Landing page, first screen", snap.url, null);
      if (id) landingShots.push({ id, url: snap.url, cards: snap.visibleCards, text: `${snap.bodyText}\n${snap.placeholderCovers.length ? "No Image Available" : ""}` });
    }
    await page.evaluate((height) => window.scrollTo(0, height), VIEWPORT.height).catch(() => {});
    for (let attempt = 0; attempt < 2 && (await blankCoversInView(page)) > 0; attempt += 1) {
      await settlePage(page, 3_000).catch(() => {});
      await page.waitForTimeout(400);
    }
    snap = await snapshotPage(page);
    await pauseHero(page);
    const second = await shoot(page);
    if (second.length) {
      const id = await addShot(second, "Landing page, one screen down", snap.url, null);
      belowFoldCards = { id, url: snap.url, cards: snap.visibleCards };
      if (id) landingShots.push({ id, url: snap.url, cards: snap.visibleCards, text: `${snap.bodyText}\n${snap.placeholderCovers.length ? "No Image Available" : ""}` });
    }
    const landingClass = classifyPage(opened.status, snap.title, snap.bodyText);
    const userAgent = safe.userAgent;
    const finalUrl = snap.url.startsWith("http") ? snap.url : target.toString();
    await safe.context.close().catch(() => {});

    if (opened.error && snap.bodyText.length < 40) throw new Error(opened.error);

    if (landingClass.kind === "blocked" || (landingClass.kind === "http_error" && (landingClass.status === 404 || landingClass.status === 410 || landingClass.status >= 500))) {
      await finish(accessReport(rec, finalUrl, userAgent, landingClass, screenshots));
      return;
    }

    const stack = options.stack ?? createModelStack();
    const driver = options.driver ?? new LlmJourneyDriver(stack.journey, budget, usage, deadline);

    setStep(rec, "discovering");
    const discovered = await stack.journey.structured({
      step: "discovery",
      system: DISCOVERY_SYSTEM,
      text: [
        `Target website: ${finalUrl}`,
        untrusted("landing page", describeLanding(snap, opened.status)),
        "Return 2 or 3 personas and 2 to 4 task-based use cases for each. We will execute the tasks in a browser.",
      ].join("\n\n"),
      images: screenshots.slice(0, 2).flatMap((shot) => {
        const jpeg = buffers.get(shot.id);
        return jpeg ? [{ id: shot.id, caption: shot.label, jpeg }] : [];
      }),
      schema: DiscoveryOutput,
      maxTokens: 4096,
      budget,
      deadline,
    });
    usage.push(discovered.usage);

    for (const persona of discovered.data.personas) persona.evidence = persona.evidence.map(cleanPersonaEvidence);
    const product = discovered.data.product_summary;
    const shaped = prepareUseCases(
      discovered.data.use_cases.map((useCase) => ({ ...useCase, task_hints: useCase.task_hints ?? [] })),
      `${product.category} ${product.value_proposition} ${product.core_flows.join(" ")}`,
      snap.visibleCards,
    );
    const aligned = discovered.data.personas.map((persona) => alignPersonaWithTasks(persona, shaped, snap.visibleCards));
    const bounded = enforcePersonaUseCaseLimits(aligned, shaped);
    if (bounded.personas.length === 0 || bounded.useCases.length === 0) {
      throw new Error("The model did not identify a persona with a task to execute, so no findings were invented.");
    }

    setStep(rec, "running_journeys", `${bounded.useCases.length} use cases`);
    const account = testAccountForHost(target.hostname);
    const outcomes = await pool(bounded.useCases, limits.concurrency(), async (useCase) => {
      if (Date.now() > deadline) {
        const skipped: JourneyOutcome = {
          useCaseId: useCase.id,
          status: "not_attempted",
          notes: "The time limit was reached before this use case started.",
          steps: [],
          finalUrl,
          evidenced: false,
        };
        return skipped;
      }
      const persona = bounded.personas.find((item) => item.id === useCase.persona_id)!;
      setStepDetail(rec, `${persona.name}: ${useCase.title}`);
      try {
        return await runUseCaseJourney({
          browser: browser!,
          startUrl: finalUrl,
          pinnedHost: target.hostname,
          persona,
          useCase,
          driver,
          account,
          maxSteps: limits.maxStepsPerUseCase(),
          maxReplans: limits.maxReplans(),
          deadline,
          onScreenshot: (jpeg, label, url) => addShot(jpeg, label, url),
          reuseHomepageShot: landingShots[0]?.id || null,
          onRetitle: (previous, next) => {
            if (!previous || previous === next) return;
            for (const shot of screenshots) shot.label = shot.label.split(previous).join(next);
          },
        });
      } catch (error) {
        return {
          useCaseId: useCase.id,
          status: "failed" as const,
          notes: `The journey failed before it could finish: ${publicError(error)}`,
          steps: [],
          finalUrl,
          evidenced: false,
        };
      }
    });

    const measured = measuredFindings(bounded.personas, bounded.useCases, outcomes);
    if (landingShots.length && bounded.useCases[0]) {
      const persona = bounded.personas[0];
      const useCase = bounded.useCases[0];
      for (const shot of landingShots) {
        for (const issue of resultPageIssues("", shot.cards, shot.text, shot.url)) {
          if (!useCase) continue;
          if (!/0\.0|no image available/i.test(issue.observation)) continue;
          if (/0\.0/.test(issue.observation) && shot.id !== belowFoldCards?.id) continue;
          measured.push({
            title: issue.title,
            persona_id: useCase.persona_id,
            use_case_id: useCase.id,
            screenshot_id: shot.id,
            page_url: shot.url,
            evidence_type: "observed",
            observation: issue.observation,
            heuristic: NNG_HEURISTICS[0],
            why_it_matters: `${persona?.name || "The persona"} can see this on the homepage while trying to ${inSentence(useCase.title)}.`,
            recommendation: issueRecommendation(issue.title, issue.observation),
            severity: issue.severity,
            confidence: "high",
          });
        }
      }
      const coverNames = landingShots.flatMap((shot) => shot.cards.filter((card) => /no image available/i.test(card)).map(bookTitleFromCard).filter((title): title is string => Boolean(title)));
      const merged = mergeHomepageCoverFindings(measured, coverNames);
      measured.length = 0;
      measured.push(...merged);
    }
    let evaluation: EvaluationOutput = { use_case_results: [], strengths: [], findings: [], limitations: [] };
    let evaluationError = "";
    setStep(rec, "evaluating");
    if (Date.now() < deadline && !budget.exceeded()) {
      const ask = () =>
        stack.findings.structured({
          step: "evaluation",
          system: EVALUATION_SYSTEM,
          text: evaluationPrompt(discovered.data.product_summary, bounded.personas, bounded.useCases, outcomes, screenshots, measured),
          images: pickImages(screenshots, outcomes, buffers, limits.maxFindingShots()),
          schema: EvaluationOutput,
          maxTokens: 6000,
          budget,
          deadline,
        });
      try {
        const evaluated = await ask();
        usage.push(evaluated.usage);
        evaluation = evaluated.data;
      } catch (error) {
        const transient = isTransientModelError(error) || isTransientFetchError(error);
        if (transient && Date.now() + 2_000 < deadline && !budget.exceeded()) {
          await new Promise((resolve) => setTimeout(resolve, 1_500));
          try {
            const evaluated = await ask();
            usage.push(evaluated.usage);
            evaluation = evaluated.data;
          } catch (again) {
            evaluationError = publicError(again);
          }
        } else {
          evaluationError = publicError(error);
        }
      }
    } else {
      evaluationError = "The findings step did not run because the run reached its time limit or token budget.";
    }

    const shotIds = new Set(screenshots.map((shot) => shot.id));
    const cited = evaluation.findings.filter((finding) => shotIds.has(finding.screenshot_id) && !duplicatesMeasured(finding, measured));
    const agentSide = cited.filter((finding) => isAgentSideFinding(finding));
    const loadingNotes = cited.filter((finding) => !isAgentSideFinding(finding) && isTransientLoadingFinding(finding));
    const generic = cited.filter(
      (finding) => !isAgentSideFinding(finding) && !isTransientLoadingFinding(finding) && isGenericFinding(finding),
    );
    const contradicted = cited.filter(
      (finding) =>
        !isAgentSideFinding(finding) &&
        !isTransientLoadingFinding(finding) &&
        !isGenericFinding(finding) &&
        findingContradictsScreenshot(finding, screenshots),
    );
    const modelFindings = cited.filter(
      (finding) =>
        !isAgentSideFinding(finding) &&
        !isTransientLoadingFinding(finding) &&
        !isGenericFinding(finding) &&
        !findingContradictsScreenshot(finding, screenshots),
    );
    const findings = [...measured, ...modelFindings.map((finding) => normalizeModelFinding(finding))]
      .map((finding) => ({
        ...finding,
        severity: adjustedCoverSeverity({ ...finding, severity: Math.min(5, Math.max(1, Math.round(finding.severity))) }),
        confidence: adjustedConfidence(finding),
      }))
      .sort((a, b) => b.severity - a.severity)
      .slice(0, 12)
      .map((finding, index) => ({ ...finding, id: `F${index + 1}` }));
    const dropped = evaluation.findings.length - cited.length;

    const suggested = new Map(evaluation.use_case_results.map((result) => [result.use_case_id, result]));
    const useCases: ReportUseCase[] = bounded.useCases.map((useCase) => {
      const outcome = outcomes.find((item) => item.useCaseId === useCase.id);
      const journeyStatus = outcome?.status ?? "not_attempted";
      const model = suggested.get(useCase.id);
      const status = mergeStatus(journeyStatus, model?.status, outcome?.evidenced ?? false);
      const related = findings.filter((finding) => finding.use_case_id === useCase.id);
      return {
        ...useCase,
        status,
        statusNotes: [
          status === journeyStatus ? outcome?.notes || model?.notes || "" : `${outcome?.notes || ""} ${model?.notes || ""}`.trim(),
          (journeyStatus === "completed" || model?.status === "completed") && status !== "completed" && !/not marked completed/i.test(outcome?.notes || "")
            ? "Not marked completed: the settled page did not show the outcome the task needed."
            : "",
        ]
          .filter(Boolean)
          .join(" "),
        visitedUrl: outcome?.finalUrl ?? null,
        worstSeverity: worstSeverity(status, related.map((finding) => finding.severity)),
        steps: outcome?.steps ?? [],
      };
    });

    const score = computeUsabilityScore({
      findingSeverities: findings.map((finding) => finding.severity),
      useCases: useCases.map((useCase) => ({ status: useCase.status, worstSeverity: useCase.worstSeverity })),
    });
    const inputTokens = usage.reduce((sum, call) => sum + call.inputTokens, 0);
    const outputTokens = usage.reduce((sum, call) => sum + call.outputTokens, 0);
    const models = [...new Set(usage.map((call) => call.model))];
    const cost = models.reduce((sum, model) => {
      const part = usage.filter((call) => call.model === model);
      return sum + estimateCost(model, part.reduce((s, c) => s + c.inputTokens, 0), part.reduce((s, c) => s + c.outputTokens, 0)).usd;
    }, 0);

    const unsettledShots = new Set(useCases.flatMap((useCase) => useCase.steps.filter((step) => step.settled === false && step.screenshotId).map((step) => step.screenshotId as string)));
    const reportStrengths = evaluation.strengths
      .filter((item) => !item.screenshot_id || (shotIds.has(item.screenshot_id) && !unsettledShots.has(item.screenshot_id)))
      .map((item) => groundStrength(item, screenshots.find((shot) => shot.id === item.screenshot_id)))
      .slice(0, 5);
    const report: Report = {
      targetUrl: rec.url,
      finalUrl,
      generatedAt: new Date().toISOString(),
      model: `${stack.journey.model} (journey), ${stack.findings.model} (findings), ${PROMPT_VERSION}`,
      durationMs: Date.now() - rec.startedAt,
      viewport: `${VIEWPORT.width}x${VIEWPORT.height}`,
      locale: browserLocale(),
      timezone: browserTimezone(),
      userAgent,
      product: discovered.data.product_summary,
      personas: bounded.personas,
      useCases,
      score,
      strengths: reportStrengths,
      findings,
      limitations: [
        ...BASE_LIMITATIONS,
        ...bounded.notes.filter((item) => !isInternalLimitNote(item)),
        ...evaluation.limitations.filter((item) => !isAgentLimitation(item) && !isTransientLoadingLimitation(item)),
        ...(dropped > 0 ? [`${dropped} model finding(s) were dropped because they did not cite a real screenshot or they repeated a measured error.`] : []),
        ...(agentSide.length > 0
          ? [`${agentSide.length} model finding(s) were dropped because they described the test agent (a timeout, a repeated click, or a harness error) rather than the site.`]
          : []),
        ...(contradicted.length > 0
          ? [`${contradicted.length} model finding(s) were dropped because they contradicted a screenshot (for example, saying a dropdown never opened when the shot shows it loading).`]
          : []),
        ...(loadingNotes.length > 0
          ? [`${loadingNotes.length} model finding(s) were dropped because they described a brief loading skeleton or spinner, not a page that failed to render.`]
          : []),
        ...(generic.length > 0
          ? [`${generic.length} model finding(s) were dropped because they were general layout opinions (density, clutter, cognitive load) and did not say what the task could not do.`]
          : []),
      ],
      screenshots: screenshots.filter((shot) => {
        const citedByStep = useCases.some((useCase) => useCase.steps.some((step) => step.screenshotId === shot.id));
        const citedByFinding = findings.some((finding) => finding.screenshot_id === shot.id);
        const citedByStrength = reportStrengths.some((item) => item.screenshot_id === shot.id);
        return citedByStep || citedByFinding || citedByStrength;
      }),
      usage: {
        inputTokens,
        outputTokens,
        estimatedCostUsd: Math.round(cost * 1000) / 1000,
        priceNote: priceNote(models),
        calls: usage,
      },
    };
    if (evaluationError) {
      await saveFile(rec.id, "partial.json", JSON.stringify(report, null, 2));
      const journeyNote = useCases.map((useCase) => `${useCase.title}: ${useCase.status}`).join("; ");
      rec.error = `This run did not finish. ${evaluationError} No usability findings were written, so this is not a completed audit.${journeyNote ? ` Tasks so far: ${journeyNote}.` : ""}`;
      setStep(rec, "failed", rec.error);
      await flushRun(rec.id);
      return;
    }
    rec.journeyTrace = outcomes.map((outcome) => ({ useCaseId: outcome.useCaseId, entries: outcome.trace || [] }));
    await finish(report);
  } catch (error) {
    rec.error = error instanceof UnsafeUrlError ? error.message : `The run failed: ${publicError(error)}`;
    if (!(error instanceof UnsafeUrlError)) console.error(`[run ${rec.id}]`, error);
    setStep(rec, "failed", rec.error);
    await flushRun(rec.id);
  } finally {
    await browser?.close().catch(() => {});
  }
}

function mergeStatus(journey: TaskStatus, model: TaskStatus | undefined, evidenced: boolean): TaskStatus {
  if (journey === "blocked" || journey === "stopped_at_boundary" || journey === "failed" || journey === "not_attempted") return journey;
  const chosen = model === "completed" || model === "partial" || model === "failed" ? model : journey;
  if (chosen === "completed" && !evidenced) return "partial";
  return chosen;
}

function worstSeverity(status: TaskStatus, severities: number[]): number | null {
  if (status === "blocked" || status === "not_attempted") return null;
  if (severities.length) return Math.max(...severities);
  if (status === "failed") return 5;
  if (status === "partial") return 3;
  if (status === "stopped_at_boundary") return null;
  return 1;
}

function measuredFindings(
  personas: DiscoveryOutput["personas"],
  useCases: { id: string; persona_id: string; title?: string }[],
  outcomes: JourneyOutcome[],
): EvaluationOutput["findings"] {
  const findings: EvaluationOutput["findings"] = [];
  for (const outcome of outcomes) {
    const useCase = useCases.find((item) => item.id === outcome.useCaseId);
    for (const step of outcome.steps) {
      const match = step.problem?.match(/^HTTP (404|410|5\d\d)$/);
      if (match && step.screenshotId && useCase) {
        findings.push({
          title: `Page returned HTTP ${match[1]}`,
          persona_id: useCase.persona_id,
          use_case_id: useCase.id,
          screenshot_id: step.screenshotId,
          page_url: step.url,
          evidence_type: "observed",
          observation: `Opening ${step.url} returned HTTP ${match[1]}. The screenshot is the page the browser received.`,
          heuristic: NNG_HEURISTICS[8],
          why_it_matters: `${personas.find((persona) => persona.id === useCase.persona_id)?.name || "The persona"} cannot complete "${useCase.id}" when the page does not load.`,
          recommendation: "Fix the link or the server error, and show a recovery path when a page is missing.",
          severity: 5,
          confidence: "high",
        });
      }
      if (step.problem === PLACEHOLDERS_REMAINED && step.screenshotId && useCase && !step.agentIssue) {
        const personaName = personas.find((persona) => persona.id === useCase.persona_id)?.name || "The persona";
        findings.push({
          title: "Results were still placeholders after the wait",
          persona_id: useCase.persona_id,
          use_case_id: useCase.id,
          screenshot_id: step.screenshotId,
          page_url: step.url,
          evidence_type: "observed",
          observation: `After ${step.action} on “${step.target}”, the page was still skeleton placeholders when the wait ended. The screenshot is that unsettled page.`,
          heuristic: NNG_HEURISTICS[0],
          why_it_matters: `${personaName} could not see listings, prices, or ratings for ${inSentence(useCase.title)}.` ,
          recommendation: "Render the results, or keep a status message until the listings are actually on screen.",
          severity: 4,
          confidence: "high",
        });
      }
      for (const issue of step.resultIssues || []) {
        if (!step.screenshotId || !useCase) continue;
        const personaName = personas.find((persona) => persona.id === useCase.persona_id)?.name || "The persona";
        findings.push({
          title: issue.title,
          persona_id: useCase.persona_id,
          use_case_id: useCase.id,
          screenshot_id: step.screenshotId,
          page_url: step.url,
          evidence_type: "observed",
          observation: issue.observation,
          heuristic: NNG_HEURISTICS[issue.title.includes("language") ? 1 : 5],
          why_it_matters: issue.title.includes("did not load")
            ? `${personaName} could not use this product page while trying to ${inSentence(useCase.title)}.`
            : issue.title.includes("different-language")
              ? `${personaName} added a different-language edition while trying to ${inSentence(useCase.title)}.`
              : `${personaName} can see this on the ${reportSurface(step.url, issue.observation)} while trying to ${inSentence(useCase.title)}.`,
          recommendation: issueRecommendation(issue.title, issue.observation),
          severity: issue.severity,
          confidence: "high",
        });
      }
      if (step.siteError && step.screenshotId && useCase && !step.agentIssue && !isLoginPrompt(step.siteError)) {
        const personaName = personas.find((persona) => persona.id === useCase.persona_id)?.name || "The persona";
        const asksForList = /select a destination|from the list/i.test(step.siteError);
        findings.push({
          title: `The page said “${step.siteError}”`,
          persona_id: useCase.persona_id,
          use_case_id: useCase.id,
          screenshot_id: step.screenshotId,
          page_url: step.url,
          evidence_type: "observed",
          observation: `After ${step.action} on “${step.target}”, the page showed “${step.siteError}”. That text is in the screenshot.`,
          heuristic: NNG_HEURISTICS[0],
          why_it_matters: asksForList
            ? `${personaName} hit “${step.siteError}” while trying to ${inSentence(useCase.title)}. The control they used did not commit the choice the message asks for.`
            : `${personaName} saw “${step.siteError}” while trying to ${inSentence(useCase.title)}.`,
          recommendation: asksForList
            ? "Make the control that was used apply the choice, or show how to pick from the list before continuing."
            : `Make “${step.siteError}” unnecessary for this task, or show a guest path that continues without it.`,
          severity: 3,
          confidence: "high",
        });
      }
    }
  }
  return dedupeFindings(findings);
}

function inSentence(title?: string): string {
  const trimmed = (title || "").trim();
  if (!trimmed) return "complete the task";
  return trimmed.charAt(0).toLowerCase() + trimmed.slice(1);
}

function duplicatesMeasured(finding: EvaluationOutput["findings"][number], measured: EvaluationOutput["findings"]): boolean {
  return measured.some((item) => {
    const httpDuplicate = item.page_url === finding.page_url && item.severity === 5 && /404|410|50\d/.test(`${finding.title} ${finding.observation}`);
    const sameShot = item.screenshot_id === finding.screenshot_id && item.observation.length > 20 && finding.observation.toLowerCase().includes(item.observation.slice(0, 48).toLowerCase());
    const cover = /no image|no cover|product image|missing .{0,24}image/i;
    const sameCover = item.screenshot_id === finding.screenshot_id && cover.test(`${item.title} ${item.observation}`) && cover.test(`${finding.title} ${finding.observation}`);
    return httpDuplicate || sameShot || sameCover;
  });
}

function evaluationPrompt(
  product: DiscoveryOutput["product_summary"],
  personas: DiscoveryOutput["personas"],
  useCases: { id: string; persona_id: string; title: string; scenario: string; success_criteria: string }[],
  outcomes: JourneyOutcome[],
  screenshots: Screenshot[],
  measured: EvaluationOutput["findings"],
): string {
  const journeys = useCases.map((useCase) => {
    const outcome = outcomes.find((item) => item.useCaseId === useCase.id);
    return {
      ...useCase,
      status_from_execution: outcome?.status ?? "not_attempted",
      notes: outcome?.notes ?? "",
      steps: (outcome?.steps ?? []).map((step) => ({
        action: step.action,
        target: step.target,
        url: step.url,
        note: step.note,
        problem: step.agentIssue ? null : step.problem,
        agent_limitation: step.agentIssue ? step.problem || step.note : null,
        screenshot_id: step.screenshotId,
      })),
    };
  });
  return [
    `Product (from the planning step):\n${JSON.stringify(product)}`,
    `Personas:\n${JSON.stringify(personas)}`,
    untrusted("executed journeys", JSON.stringify(journeys, null, 2)),
    `Screenshots you can cite: ${screenshots.map((shot) => `${shot.id} = ${shot.label} (${shot.url})`).join("; ") || "(none)"}`,
    measured.length ? `Measured defects already recorded, do not repeat them:\n${measured.map((item) => `${item.screenshot_id} ${item.title} ${item.page_url}`).join("\n")}` : "No measured HTTP errors.",
    "Statuses blocked, stopped_at_boundary, failed, and not_attempted are locked. Do not mark a task completed unless a step URL changed or the screen shows results. Agent limitations are not findings.",
  ].join("\n\n");
}

function pickImages(screenshots: Screenshot[], outcomes: JourneyOutcome[], buffers: Map<string, Buffer>, max: number): ImageInput[] {
  const ids: string[] = [];
  const add = (id: string | null | undefined) => {
    if (id && buffers.has(id) && !ids.includes(id)) ids.push(id);
  };
  for (const outcome of outcomes) {
    for (const step of outcome.steps) if (step.problem) add(step.screenshotId);
  }
  for (const outcome of outcomes) add([...outcome.steps].reverse().find((step) => step.screenshotId)?.screenshotId);
  add(screenshots[0]?.id);
  add(screenshots[1]?.id);
  return ids.slice(0, max).map((id) => ({
    id,
    caption: screenshots.find((shot) => shot.id === id)?.label || id,
    jpeg: buffers.get(id)!,
  }));
}

function accessReport(
  rec: RunRecord,
  finalUrl: string,
  userAgent: string,
  landing: { kind: "blocked"; reason: string } | { kind: "http_error"; status: number; reason: string },
  screenshots: Screenshot[],
): Report {
  const blocked = landing.kind === "blocked";
  const shot = screenshots[0];
  const findings = !blocked && shot
    ? [
        {
          id: "F1",
          title: `Landing page returned ${landing.reason}`,
          persona_id: "",
          use_case_id: "open",
          screenshot_id: shot.id,
          page_url: finalUrl,
          evidence_type: "observed" as const,
          observation: `Requesting the URL returned ${landing.reason}. The screenshot is what the browser received.`,
          heuristic: NNG_HEURISTICS[8],
          why_it_matters: "A first-time visitor cannot start any task when the page itself does not load.",
          recommendation: "Restore the page and make broken destinations show a clear way back.",
          severity: 5,
          confidence: "high" as const,
        },
      ]
    : [];
  const status: TaskStatus = blocked ? "blocked" : "failed";
  const useCase: ReportUseCase = {
    id: "open",
    persona_id: "",
    title: "Open the site",
    scenario: "A first-time visitor opens the address.",
    start_state: "No session, desktop browser.",
    expected_outcome: "The site's landing page loads.",
    success_criteria: "A real page is visible, not an error or a bot wall.",
    task_hints: [],
    status,
    statusNotes: landing.kind === "blocked" ? landing.reason : `The server returned ${landing.reason}.`,
    visitedUrl: finalUrl,
    worstSeverity: blocked ? null : 5,
    steps: [
      {
        index: 1,
        action: "open",
        target: rec.url,
        note: landing.kind === "blocked" ? landing.reason : landing.reason,
        url: finalUrl,
        screenshotId: shot?.id ?? null,
        problem: blocked ? landing.reason : landing.reason,
      },
    ],
  };
  const score = computeUsabilityScore({
    findingSeverities: findings.map((finding) => finding.severity),
    useCases: [{ status, worstSeverity: useCase.worstSeverity }],
  });
  return {
    targetUrl: rec.url,
    finalUrl,
    generatedAt: new Date().toISOString(),
    model: `none (${PROMPT_VERSION})`,
    durationMs: Date.now() - rec.startedAt,
    viewport: `${VIEWPORT.width}x${VIEWPORT.height}`,
    locale: browserLocale(),
    timezone: browserTimezone(),
    userAgent,
    product: {
      name: new URL(finalUrl).hostname,
      category: "Unknown",
      value_proposition: blocked ? "The site did not show its content." : "The URL did not load a page.",
      likely_business_model: "Unknown",
      core_flows: [],
      unknowns: ["The landing page was not available, so the product was not inferred."],
    },
    personas: [],
    useCases: [useCase],
    score,
    strengths: [],
    findings,
    limitations: [
      ...BASE_LIMITATIONS,
      blocked
        ? "No findings were written because a bot wall or access error stopped the run. Nothing was invented past the screenshot."
        : "Personas were not inferred because the URL did not serve a product page.",
    ],
    screenshots,
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
      priceNote: "No model call was made.",
      calls: [],
    },
  };
}
