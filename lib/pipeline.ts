// Phase 0 usability pipeline:
// preflight -> load landing page -> Claude discovery -> visit 1-2 flows (read-only)
// -> Claude evaluation -> score in code -> report.
import { preflight, UnsafeUrlError } from "./safety.ts";
import { launchBrowser, newSafeContext, capturePage, candidateLinks, VIEWPORT, type PageCapture } from "./browser.ts";
import { ClaudeProvider, estimateCost, type CallUsage, type ImageInput, type LLMProvider } from "./llm.ts";
import { DiscoveryOutput, EvaluationOutput, type Report, type RunRecord, type Screenshot } from "./schemas.ts";
import { DISCOVERY_SYSTEM, EVALUATION_SYSTEM, PROMPT_VERSION } from "./prompts.ts";
import { computeUsabilityScore } from "./score.ts";
import { saveFile, setStep } from "./runs.ts";

const MAX_FLOW_PAGES = 2;
const WALL_CLOCK_MS = 175_000;

function untrusted(label: string, body: string): string {
  // Neutralise any attempt to close our delimiter from inside page content.
  const safe = body.replace(/<\/?untrusted_page_content[^>]*>/gi, "");
  return `<untrusted_page_content source="${label}">\n${safe}\n</untrusted_page_content>`;
}

function describeCapture(c: PageCapture, maxText: number): string {
  return [
    `URL: ${c.finalUrl}`,
    `HTTP status: ${c.httpStatus ?? "unknown"}; time to DOM ready: ${c.loadMs ?? "n/a"} ms (measured)`,
    `Title: ${c.title}`,
    `Meta description: ${c.metaDescription || "(none)"}`,
    `Headings:\n${c.headings.join("\n") || "(none)"}`,
    `Buttons / CTAs: ${c.ctas.join(" | ") || "(none)"}`,
    `Forms: ${c.formsSummary.join("; ") || "(none)"}`,
    `Visible text (truncated):\n${c.bodyText.slice(0, maxText)}`,
  ].join("\n");
}

export async function runStudy(rec: RunRecord, provider: LLMProvider = new ClaudeProvider()): Promise<void> {
  const deadline = Date.now() + WALL_CLOCK_MS;
  const usage: CallUsage[] = [];
  const screenshots: Screenshot[] = [];
  const images: ImageInput[] = [];
  let browser: Awaited<ReturnType<typeof launchBrowser>> | null = null;

  const addShot = async (capture: PageCapture | null, jpeg: Buffer, label: string): Promise<string> => {
    const id = `S${screenshots.length + 1}`;
    const file = `${id}.jpg`;
    await saveFile(rec.id, file, jpeg);
    const url = capture?.finalUrl ?? "";
    screenshots.push({ id, file, url, label, loadMs: capture?.loadMs ?? null });
    images.push({ id, caption: `${label} (${url})`, jpeg });
    return id;
  };
  const checkTime = () => {
    if (Date.now() > deadline) throw new Error("The run hit its 3-minute time limit.");
  };

  try {
    // 1. Safety gate
    setStep(rec, "preflight");
    const target = await preflight(rec.url);

    // 2. Landing page
    setStep(rec, "loading_site");
    browser = await launchBrowser();
    const safe = await newSafeContext(browser);
    const page = await safe.context.newPage();
    const landing = await capturePage(page, target.toString());
    if (landing.screenshot.length) await addShot(landing, landing.screenshot, "Landing page, first screen");
    if (landing.blockedReason) {
      setStep(rec, "blocked", landing.blockedReason);
      rec.error = `${landing.blockedReason} We don't try to get around bot protection, so no findings were generated for this site.`;
      return;
    }
    const origin = new URL(landing.finalUrl).origin;
    safe.pin(origin);

    // Second view of the landing page, below the fold (still read-only: scrolling only).
    await page.evaluate((h) => window.scrollTo(0, h), VIEWPORT.height);
    await page.waitForTimeout(600);
    await addShot(landing, await page.screenshot({ type: "jpeg", quality: 72 }), "Landing page, scrolled one screen down");

    const candidates = candidateLinks(landing, origin);

    // 3. Discovery (Claude)
    setStep(rec, "discovering");
    checkTime();
    const discoveryText = [
      `Target website: ${landing.finalUrl}`,
      untrusted("landing page", describeCapture(landing, 6_000)),
      `Candidate pages on the same site (index: link text -> URL):`,
      untrusted(
        "candidate links",
        candidates.map((c, i) => `${i}: ${c.text} -> ${c.href}`).join("\n") || "(no same-site links found)",
      ),
      `Use persona ids p1, p2 and use case ids uc1, uc2, uc3.`,
    ].join("\n\n");
    const disc = await provider.structured({
      step: "discovery",
      system: DISCOVERY_SYSTEM,
      text: discoveryText,
      images: images.slice(0, 2),
      schema: DiscoveryOutput,
      maxTokens: 8_000,
    });
    usage.push(disc.usage);
    const discovery = disc.data;
    discovery.personas = discovery.personas.slice(0, 2);
    discovery.use_cases = discovery.use_cases.slice(0, 3);

    // 4. Visit 1-2 key flows chosen by discovery (read-only navigation to same-site links).
    setStep(rec, "visiting_flows");
    const visitedByUseCase = new Map<string, string | null>();
    const flowCaptures: PageCapture[] = [];
    const visitedIdx = new Map<number, string>();
    for (const uc of discovery.use_cases) {
      const idx = uc.page_to_visit_index;
      if (idx < 0 || idx >= candidates.length) {
        visitedByUseCase.set(uc.id, landing.finalUrl);
        continue;
      }
      if (visitedIdx.has(idx)) {
        visitedByUseCase.set(uc.id, visitedIdx.get(idx)!);
        continue;
      }
      if (visitedIdx.size >= MAX_FLOW_PAGES || Date.now() > deadline - 90_000) {
        visitedByUseCase.set(uc.id, null);
        continue;
      }
      const cap = await capturePage(page, candidates[idx].href);
      visitedIdx.set(idx, cap.finalUrl);
      visitedByUseCase.set(uc.id, cap.finalUrl);
      flowCaptures.push(cap);
      if (cap.screenshot.length) {
        await addShot(cap, cap.screenshot, `"${candidates[idx].text}" page, reached from the landing page (for ${uc.id})`);
      }
    }

    // 5. Evaluation (Claude)
    setStep(rec, "evaluating");
    checkTime();
    const evalText = [
      `Product understanding (our earlier analysis, trusted):\n${JSON.stringify(discovery.product_summary, null, 2)}`,
      `Personas (hypotheses):\n${JSON.stringify(discovery.personas, null, 2)}`,
      `Use cases and the page we viewed for each (null = not visited due to the time budget):\n${JSON.stringify(
        discovery.use_cases.map((u) => ({ ...u, page_viewed: visitedByUseCase.get(u.id) ?? null })),
        null,
        2,
      )}`,
      `Screenshots provided: ${screenshots.map((s) => `${s.id} = ${s.label} (${s.url})`).join("; ")}`,
      untrusted("landing page", describeCapture(landing, 4_000)),
      ...flowCaptures.map((c, i) =>
        c.blockedReason
          ? `Flow page ${i + 1} (${c.requestedUrl}) could not be viewed: ${c.blockedReason}`
          : untrusted(`flow page ${i + 1}`, describeCapture(c, 3_500)),
      ),
      `Safety-policy blocks during the run (requests our browser refused to make): ${safe.blockedRequests.length} (${[...new Set(safe.blockedRequests)].slice(0, 8).join("; ") || "none"}).`,
    ].join("\n\n");
    const ev = await provider.structured({
      step: "evaluation",
      system: EVALUATION_SYSTEM,
      text: evalText,
      images,
      schema: EvaluationOutput,
      maxTokens: 16_000,
    });
    usage.push(ev.usage);
    const evaluation = ev.data;

    // 6. Post-process deterministically: clamp, verify evidence ids, sort, cap, score.
    const shotIds = new Set(screenshots.map((s) => s.id));
    const findings = evaluation.findings
      .map((f) => ({ ...f, severity: Math.min(5, Math.max(1, Math.round(f.severity))) }))
      .filter((f) => shotIds.has(f.screenshot_id)) // no evidence, no finding
      .sort((a, b) => b.severity - a.severity)
      .slice(0, 8)
      .map((f, i) => ({ ...f, id: `F${i + 1}` }));
    const dropped = evaluation.findings.length - findings.length;

    const statusById = new Map(evaluation.use_case_results.map((r) => [r.use_case_id, r]));
    const useCases = discovery.use_cases.map((u) => {
      const r = statusById.get(u.id);
      const visitedUrl = visitedByUseCase.get(u.id) ?? null;
      return {
        ...u,
        status: visitedUrl === null ? ("not_attempted" as const) : (r?.status ?? "not_attempted"),
        statusNotes: visitedUrl === null ? "Not visited within the time budget." : (r?.notes ?? "No assessment returned."),
        visitedUrl,
      };
    });

    const score = computeUsabilityScore(
      findings.map((f) => f.severity),
      useCases.map((u) => u.status),
    );

    const inputTokens = usage.reduce((a, u) => a + u.inputTokens, 0);
    const outputTokens = usage.reduce((a, u) => a + u.outputTokens, 0);
    const limitations = [
      "Automated expert inspection by AI, not testing with real users. Personas are inferred hypotheses.",
      `Desktop only (${VIEWPORT.width}x${VIEWPORT.height}); read-only browsing: no forms submitted, no log-in, no purchases.`,
      ...evaluation.limitations,
      ...(dropped > 0 ? [`${dropped} model finding(s) were discarded because they didn't cite a valid screenshot.`] : []),
    ];

    const report: Report = {
      targetUrl: rec.url,
      finalUrl: landing.finalUrl,
      generatedAt: new Date().toISOString(),
      model: `${provider.model} (${PROMPT_VERSION})`,
      durationMs: Date.now() - rec.startedAt,
      viewport: `${VIEWPORT.width}x${VIEWPORT.height}`,
      product: discovery.product_summary,
      personas: discovery.personas,
      useCases,
      score,
      strengths: evaluation.strengths.filter((s) => shotIds.has(s.screenshot_id) || !s.screenshot_id).slice(0, 5),
      findings,
      limitations,
      screenshots,
      usage: { inputTokens, outputTokens, estimatedCostUsd: Math.round(estimateCost(provider.model, inputTokens, outputTokens) * 1000) / 1000 },
    };
    await saveFile(rec.id, "report.json", JSON.stringify({ report, usage, discovery, evaluation }, null, 2));
    rec.report = report;
    setStep(rec, "completed");
  } catch (e) {
    if (e instanceof UnsafeUrlError) {
      rec.error = e.message;
    } else {
      console.error(`[run ${rec.id}]`, e);
      rec.error = `The run failed: ${(e as Error).message}`;
    }
    setStep(rec, "failed", rec.error);
  } finally {
    await browser?.close().catch(() => {});
  }
}
