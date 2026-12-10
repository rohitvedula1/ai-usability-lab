// Executes one use case in its own browser context. The model (or a scripted
// driver) picks actions; this file decides whether each action is allowed,
// performs it, and records a screenshot at each meaningful step.
import type { Browser, Page, Response } from "playwright";
import { describeTypedValue, type TestAccount } from "./accounts.ts";
import { applyTypedQuery, fitPersonaContext, personaForBook, taskBookTitle } from "./goals.ts";
import { assessAction, hardStopUrl, inferFormContext, type GuardDecision } from "./boundary.ts";
import { TokenBudgetError } from "./config.ts";
import {
  alignCompletedNote,
  alignStepNote,
  completionSupported,
  cartAdvanced,
  cartPageReady,
  cartStepUrl,
  isAgentProblem,
  isHomepage,
  isLoginPrompt,
  newSiteError,
  isUnlistedNavigation,
  normalizeAuditUrl,
  pageStop,
  placeIssues,
  PLACEHOLDERS_REMAINED,
  type IssueStep,
  resultClickRejection,
  openedEditionNote,
  editionRedirect,
  resultPreference,
  unfinishedCartNote,
  unsubmittedSearchNote,
  sameResultsStep,
  abandonsToHome,
  foreignEdition,
  isProductUrl,
  ADD_CONFIRM_MS,
  cartIsEmpty,
  cartSignal,
  changedSearch,
  cleanStepNote,
  redundantSearchStep,
  stepNote,
  directProductJump,
  editionPhrase,
  isMenuLabel,
  languageFromEmbedded,
  productCoverIssue,
  productFailureNote,
  resultsPageSeen,
  searchSubmitBlock,
  shouldSubmitSearch,
  unrelatedResult,
  userStepNote,
  withLanguageTokens,
  wrongEditionNote,
  productLoadError,
  productShotDecision,
  visiblePageText,
  resultCount,
  resultPageIssues,
  taskKind,
} from "./evidence.ts";
import { addToCartReady, blankCoversInView, dismissSkeletonSuggestion, pauseHero, settleAddToCart, settleCart, settleChrome, settlePage, type SettleState } from "./settle.ts";
import { isTimeLimitStop, isTransientModelError } from "./llm.ts";
import { actionKey, alternatingRejection, pageFingerprint, repeatRejection, type TriedAction } from "./progress.ts";
import { isSearchField, isSearchSubmit, pickSuggestion, suggestionRows, type SuggestionCandidate } from "./suggestions.ts";
import { sameSite } from "./site.ts";
import {
  classifyPage,
  dismissOverlays,
  dismissSignIn,
  gotoWithRetry,
  humanPause,
  newSafeContext,
  languageForHref,
  readProductDetails,
  shoot,
  snapshotPage,
  watchProductPayloads,
  type ElementSnap,
  type PageSnap,
  type SafeContext,
} from "./browser.ts";
import type { ActionBatch, JourneyStep, TaskStatus } from "./schemas.ts";

export interface JourneyPersona {
  id: string;
  name: string;
  label: string;
  context: string;
  primary_goal: string;
}

export interface JourneyUseCase {
  id: string;
  title: string;
  scenario: string;
  start_state: string;
  expected_outcome: string;
  success_criteria: string;
  task_hints: string[];
}

export interface DriverContext {
  persona: JourneyPersona;
  useCase: JourneyUseCase;
  stepCount: number;
  maxSteps: number;
  history: { action: string; target: string; result: string; url: string }[];
  page: PageSnap;
  /** Set when the previous action was repeated without the page changing. */
  stuck?: string;
}

export interface JourneyDriver {
  next(ctx: DriverContext): Promise<ActionBatch>;
}

export interface JourneyTraceEntry {
  call: number;
  url: string;
  decided: string;
  result: string;
}

export interface JourneyOutcome {
  useCaseId: string;
  status: TaskStatus;
  notes: string;
  steps: JourneyStep[];
  finalUrl: string;
  /** False when a "completed" status would not match the page that was left on screen. */
  evidenced: boolean;
  /** Planner decisions and action results. Stored on the run, not shown in the report. */
  trace?: JourneyTraceEntry[];
}

interface PerformResult {
  page: Page;
  label: string;
  note: string;
  problem: string | null;
  meaningful: boolean;
  status: number | null;
  hardStop: Extract<GuardDecision, { decision: "stop" }> | null;
  blocked: string | null;
  skipped: string | null;
  suggestion?: { note: string; picked: string | null; loadingSeen: boolean };
}

const MAX_SHOTS = 10;

function safeMessage(error: unknown): string {
  return ((error as Error)?.message || "unknown error").split("\n")[0].slice(0, 280);
}

function terminalStatus(action: ActionBatch["actions"][number]): TaskStatus {
  if (action.status === "blocked" || action.status === "stopped_at_boundary" || action.status === "failed" || action.status === "completed" || action.status === "partial") {
    return action.status;
  }
  return action.type === "done" ? "completed" : "partial";
}

export async function runUseCaseJourney(opts: {
  browser: Browser;
  startUrl: string;
  pinnedHost: string;
  persona: JourneyPersona;
  useCase: JourneyUseCase;
  driver: JourneyDriver;
  account: TestAccount | null;
  maxSteps: number;
  maxReplans: number;
  deadline: number;
  onScreenshot: (jpeg: Buffer, label: string, url: string) => Promise<string>;
  onRetitle?: (previous: string, next: string) => void;
  /** First-screen homepage shot already taken for the report. Reused instead of shooting the same view again. */
  reuseHomepageShot?: string | null;
}): Promise<JourneyOutcome> {
  const safe = await newSafeContext(opts.browser, opts.pinnedHost);
  let page = await safe.context.newPage();
  page.setDefaultTimeout(10_000);
  page.setDefaultNavigationTimeout(20_000);
  const productPayloads = watchProductPayloads(page);
  const watchDialogs = (target: Page) => target.on("dialog", (dialog) => void dialog.dismiss().catch(() => {}));
  watchDialogs(page);
  const steps: JourneyStep[] = [];
  let shots = 0;
  let status: TaskStatus = "partial";
  let notes = "";
  let actionsDone = 0;

  const push = (step: Omit<JourneyStep, "index">) => {
    const prev = steps[steps.length - 1];
    if (prev && sameResultsStep(prev.url, step.url, step.action)) return;
    const noted = stepNote(step.action, step.target, step.note || "");
    const note = lastShotSettled || /loading block was still visible/i.test(noted) ? noted : `${noted.replace(/\.$/, "")}. A loading block was still visible.`;
    steps.push({ index: steps.length + 1, ...step, note, settled: lastShotSettled });
  };

  let lastSettle: SettleState = { settled: true, stillLoading: false, textLength: 0, imagesReady: true };
  let lastShotSettled = true;
  let loadFailure = "";
  let productStuck = false;
  const pageText = (snap: { title: string; bodyText: string; productDetails: string } | null) =>
    snap ? `${snap.title}\n${snap.bodyText}\n${snap.productDetails}` : "";
  const capture = async (label: string, force = false, requireGoToCart = false): Promise<string | null> => {
    if (!force && shots >= MAX_SHOTS) return null;
    loadFailure = "";
    productStuck = false;
    lastSettle = await settlePage(page).catch(() => lastSettle);
    let probe = await snapshotPage(page).catch(() => null);
    let decision = productShotDecision({ url: page.url(), text: pageText(probe), heading: probe?.productTitle, stillLoading: lastSettle.stillLoading, reloaded: false });
    if (decision === "reload") {
      await page.reload({ waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => {});
      lastSettle = await settlePage(page).catch(() => lastSettle);
      probe = await snapshotPage(page).catch(() => probe);
      decision = productShotDecision({ url: page.url(), text: pageText(probe), heading: probe?.productTitle, stillLoading: lastSettle.stillLoading, reloaded: true });
    }
    if (decision === "skip-skeleton") {
      productStuck = true;
      return null;
    }
    if (decision === "capture-error") loadFailure = productLoadError(pageText(probe)) || "We could not load this book";
    if (isHomepage(page.url())) {
      for (let attempt = 0; attempt < 2 && (await blankCoversInView(page).catch(() => 0)) > 0; attempt += 1) {
        await settlePage(page, 3_000).catch(() => {});
        await page.waitForTimeout(300);
      }
      await pauseHero(page).catch(() => {});
    }
    if (/^Landed for /.test(label) && !lastSettle.imagesReady) return null;
    await dismissSkeletonSuggestion(page).catch(() => {});
    if (isHomepage(page.url())) await pauseHero(page).catch(() => {});
    const chromeSettled = await settleChrome(page).catch(() => true);
    const cartSettled = requireGoToCart ? await addToCartReady(page).catch(() => false) : true;
    lastShotSettled = requireGoToCart ? cartSettled : chromeSettled;
    const jpeg = await shoot(page);
    if (!jpeg.length) return null;
    shots += 1;
    return opts.onScreenshot(jpeg, label, page.url());
  };
  const notePlaceholders = () => {
    const step = steps[steps.length - 1];
    if (!step?.screenshotId || !lastSettle.stillLoading || step.problem) return;
    step.problem = PLACEHOLDERS_REMAINED;
    step.agentIssue = false;
  };

  try {
    const opened = await gotoWithRetry(page, opts.startUrl);
    await humanPause(page);
    const dismissed = await dismissOverlays(page);
    let snap = await snapshotPage(page);
    const klass = classifyPage(opened.status, snap.title, snap.bodyText);
    const landingShot = opts.reuseHomepageShot && isHomepage(opts.startUrl)
      ? opts.reuseHomepageShot
      : await capture(`Landed for ${opts.useCase.id}: ${opts.useCase.title}`, true);
    push({
      action: "open",
      target: opts.startUrl,
      note: dismissed[0] || "Opened the site as a first-time visitor.",
      url: page.url(),
      screenshotId: landingShot,
      problem: opened.error,
    });
    notePlaceholders();
    if (opened.error && !page.url().startsWith("http")) {
      return finish(opts.useCase.id, "failed", `The page did not load: ${opened.error}`, steps, page.url());
    }
    if (klass.kind === "blocked") {
      return finish(opts.useCase.id, "blocked", klass.reason, steps, page.url());
    }
    if (klass.kind === "http_error" && (klass.status === 404 || klass.status === 410 || klass.status >= 500)) {
      steps[0].problem = klass.reason;
      return finish(opts.useCase.id, "failed", `The landing page returned ${klass.reason}.`, steps, page.url(), false);
    }

    const startSnap = snap;
    const tried: TriedAction[] = [];
    const seenUrls = new Set<string>();
    const rememberLinks = (links: { href?: string }[]) => {
      for (const link of links) if (link.href && link.href.startsWith("http")) seenUrls.add(normalizeAuditUrl(link.href));
    };
    rememberLinks(snap.elements);
    const recentKeys: string[] = [];
    const deadLabels = new Set<string>();
    let holdSearch = false;
    let blockedEnters = 0;
    let sawResults = resultsPageSeen(page.url(), snap.bodyText);
    const shopTask = taskKind(taskEvidence(opts.useCase)) === "cart";
    let returnedForEdition = false;
    let productFailure = "";
    let addedForeign: string | null = null;
    let cartLost = false;
    let sawAddToast = false;
    let searchedFor = "";
    let idlePlans = 0;
    let searchSubmitted = false;
    let seenCount: { n: string; noun: string } | null = null;
    const languageRejects = new Map<string, number>();
    const noteResults = (text: string, cards: readonly string[], imagesReady: boolean) => {
      const count = resultCount(text);
      if (count && (!seenCount || /found/i.test(count.noun))) seenCount = { n: count.n, noun: count.noun };
      const step = steps[steps.length - 1];
      if (!step?.screenshotId || isProductUrl(step.url) || /\/cart\b/i.test(step.url) || isHomepage(step.url)) return;
      const product = /no image available|out of stock/i.test(text) && /add to cart|go to cart|buy now/i.test(text);
      if (!count && !product && !/no image available/i.test(text) && !/(?:^|[^₹$€£\d])0\.0\s*[₹$€£]/.test(text)) return;
      step.imagesReady = imagesReady;
      const sources = product ? [text.slice(0, 1500), ...cards] : cards;
      const view: IssueStep[] = steps.map((item) => ({
        url: item.url,
        screenshotId: item.screenshotId,
        imagesReady: item.imagesReady ?? false,
        resultIssues: item.resultIssues || [],
      }));
      placeIssues(view, view.length - 1, resultPageIssues(searchedFor, sources, text, step.url));
      steps.forEach((item, index) => {
        item.resultIssues = view[index].resultIssues;
      });
    };
    noteResults(
      visiblePageText(snap.bodyText, snap.imageAlts, snap.placeholderCovers),
      snap.visibleCards,
      lastSettle.imagesReady,
    );
    const waitForAdd = async (): Promise<"confirmed" | "toast" | "none"> => {
      const started = Date.now();
      let toast = false;
      while (Date.now() - started < ADD_CONFIRM_MS) {
        const text = await page.evaluate(() => (document.body?.innerText || "").replace(/\s+/g, " ").slice(0, 2500)).catch(() => "");
        const signal = cartSignal(text);
        if (signal === "confirmed") return "confirmed";
        if (signal === "toast") toast = true;
        const remaining = ADD_CONFIRM_MS - (Date.now() - started);
        if (remaining <= 0) break;
        await page.waitForTimeout(Math.min(250, remaining));
      }
      return toast ? "toast" : "none";
    };
    const editionNow = async (snap: PageSnap): Promise<string | null> => {
      if (!isProductUrl(page.url())) return null;
      const isbn = (page.url().match(/97[89]\d{10}/) || [])[0] || "";
      let embedded = languageFromEmbedded(productPayloads.read(), isbn) || snap.embeddedLanguage;
      let details = snap.productDetails;
      if (!embedded) {
        details = await Promise.race([
          readProductDetails(page),
          new Promise<string>((resolve) => setTimeout(() => resolve(details), 2_000)),
        ]);
        embedded = languageFromEmbedded(productPayloads.read(), isbn) || embedded;
      }
      return foreignEdition(snap.bodyText, searchedFor, {
        title: snap.productTitle,
        alts: snap.imageAlts,
        details,
        embeddedLanguage: embedded,
      });
    };
    const openCart = async (): Promise<boolean> => {
      if (!/\/cart\b/i.test(page.url())) {
        const signal = await waitForAdd();
        if (signal === "none") return false;
      }
      if (/\/cart\b/i.test(page.url())) return true;
      const clicked = await page
        .evaluate(() => {
          const nodes = Array.from(document.querySelectorAll("a, button"));
          const label = (node: Element) => `${node.textContent || ""} ${node.getAttribute("aria-label") || ""}`;
          const go = nodes.find((node) => /go to cart/i.test(label(node)) && !/checkout/i.test(label(node)));
          const icon = nodes.find((node) => {
            if (!(node instanceof HTMLAnchorElement) || /checkout/i.test(node.href)) return false;
            try {
              return /\/cart\/?$/.test(new URL(node.href).pathname);
            } catch {
              return false;
            }
          });
          const target = (go || icon) as HTMLElement | undefined;
          if (!target) return false;
          target.click();
          return true;
        })
        .catch(() => false);
      if (!clicked) return false;
      await page.waitForURL((url) => /\/cart\b/i.test(url.pathname), { timeout: 8_000 }).catch(() => {});
      await settleCart(page).catch(() => {});
      let empty = cartIsEmpty((await snapshotPage(page).catch(() => startSnap)).bodyText);
      if (empty) {
        await page.reload({ waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => {});
        await settleCart(page).catch(() => {});
        empty = cartIsEmpty((await snapshotPage(page).catch(() => startSnap)).bodyText);
      }
      lastSettle = await settlePage(page).catch(() => lastSettle);
      const shot = await capture(`${opts.useCase.id} Go to Cart`, true);
      if (empty && shot) {
        cartLost = true;
        status = "partial";
        notes = "The page said the item was added, but the cart is empty.";
        push({
          action: "click",
          target: "Go to Cart",
          note: "Opened the cart.",
          url: page.url(),
          screenshotId: shot,
          problem: null,
          agentIssue: false,
          resultIssues: [{
            title: "The item did not stay in the cart",
            observation: "The page said “Added to cart successfully!”, but the cart page says the cart is empty.",
            severity: 4,
          }],
        });
        return false;
      }
      push({
        action: "click",
        target: "Go to Cart",
        note: "Opened the cart.",
        url: page.url(),
        screenshotId: shot,
        problem: null,
        agentIssue: false,
      });
      return /\/cart\b/i.test(page.url());
    };
    const clickAddAndOpenCart = async (): Promise<"added" | "missing" | "failed"> => {
      await settlePage(page, 4_000).catch(() => lastSettle);
      const clicked = await page
        .evaluate(() => {
          const label = (node: Element) => (node.textContent || "").replace(/\s+/g, " ").trim();
          const add = Array.from(document.querySelectorAll("button, a, [role='button']")).find((node) => /\badd to cart\b/i.test(label(node)) && !/\bbuy now\b/i.test(label(node)));
          if (!(add instanceof HTMLElement)) return false;
          add.click();
          return true;
        })
        .catch(() => false);
      if (!clicked) return "missing";
      await settleAddToCart(page).catch(() => false);
      const signal = await waitForAdd();
      if (signal !== "none") sawAddToast = true;
      const addedShot = await capture(`${opts.useCase.id} Add To Cart`, true, true);
      push({
        action: "click",
        target: "Add To Cart",
        note: "Clicked Add to Cart.",
        url: page.url(),
        screenshotId: addedShot,
        problem: null,
        agentIssue: false,
      });
      const opened = await openCart();
      return opened ? "added" : "failed";
    };
    const finishNote = (text: string, title: string, url: string, evidencedNow: boolean, stillLoading: boolean) => {
      const aligned = alignCompletedNote(
        notes,
        text,
        stillLoading,
        evidencedNow,
        title,
        searchedFor,
        pageStop(text, url, startSnap.bodyText),
        seenCount,
        taskKind(taskEvidence(opts.useCase)),
        url,
      );
      status = aligned.status;
      notes = aligned.notes;
    };
    const SKIP_BUDGET = 8;
    const trace: JourneyTraceEntry[] = [];
    const remember = (decided: string, result: string) => {
      if (trace.length >= 16) trace.shift();
      trace.push({ call, url: page.url().slice(0, 200), decided: decided.slice(0, 160), result: result.slice(0, 200) });
    };
    let triedAdd = false;
    let stuck = "";
    let repeatSkips = 0;
    let transientTries = 0;
    const submitTypedSearch = async (): Promise<boolean> => {
      await dismissSkeletonSuggestion(page).catch(() => {});
      const beforeUrl = page.url();
      await page.keyboard.press("Enter").catch(() => {});
      await page.waitForURL((url) => url.toString() !== beforeUrl, { timeout: 4_000 }).catch(() => {});
      if (page.url() === beforeUrl) {
        await page.evaluate(() => {
          const field = document.querySelector("input[type='search'], input[placeholder*='Search' i], input");
          const form = field?.closest("form");
          if (form instanceof HTMLFormElement) form.requestSubmit();
          else if (field instanceof HTMLInputElement) field.form?.requestSubmit();
        }).catch(() => {});
        await page.waitForURL((url) => url.toString() !== beforeUrl, { timeout: 4_000 }).catch(() => {});
      }
      await dismissSkeletonSuggestion(page).catch(() => {});
      lastSettle = await settlePage(page, 4_000).catch(() => lastSettle);
      const after = await snapshotPage(page).catch(() => startSnap);
      const opened = resultsPageSeen(page.url(), after.bodyText) || page.url() !== beforeUrl;
      const shot = await capture(`${opts.useCase.id} submitted search`, true);
      push({
        action: "press",
        target: "Enter",
        note: opened ? `Submitted the search for ${searchedFor}.` : "The search did not run.",
        url: page.url(),
        screenshotId: shot,
        problem: null,
        agentIssue: false,
      });
      if (resultsPageSeen(page.url(), after.bodyText)) {
        sawResults = true;
        noteResults(visiblePageText(after.bodyText, after.imageAlts, after.placeholderCovers), after.visibleCards, lastSettle.imagesReady);
      }
      searchSubmitted = true;
      return resultsPageSeen(page.url(), after.bodyText);
    };
    const maxCalls = opts.maxReplans + 1;
    let call = 0;
    while (call < maxCalls && actionsDone < opts.maxSteps && Date.now() < opts.deadline) {
      if (shouldSubmitSearch({ shop: shopTask, query: searchedFor, sawResults, idlePlans })) {
        const opened = await submitTypedSearch();
        idlePlans = 0;
        if (!opened) {
          notes = "The search did not run.";
          status = "partial";
          break;
        }
        continue;
      }
      snap = await snapshotPage(page);
      if (shopTask && searchedFor && isProductUrl(page.url()) && !triedAdd) {
        const openStep = [...steps].reverse().find((step) => /^Opened “/.test(step.note) && !/went back/.test(step.note));
        if (openStep && !isProductUrl(openStep.url)) {
          const shot = await capture(`${opts.useCase.id} product page`, true);
          openStep.url = page.url();
          if (shot) openStep.screenshotId = shot;
          const detail = openedEditionNote(snap.productTitle || searchedFor, `${snap.bodyText}\n${snap.productDetails}`);
          if (detail) openStep.note = detail;
        }
        const editionOnPage = await editionNow(snap);
        if (editionOnPage && !returnedForEdition) {
          returnedForEdition = true;
          if (openStep) {
            openStep.resultIssues = [];
            openStep.note = alignStepNote(openStep.note, editionOnPage, searchedFor, true);
          }
          remember("product page", `left the ${editionOnPage} edition`);
          stuck = `This product is ${editionPhrase(editionOnPage)} of “${searchedFor}”. Go back to the results and open a different result.`;
          await page.goBack({ timeout: 8_000 }).catch(() => {});
          continue;
        }
        if (!editionOnPage) {
          triedAdd = true;
          if (steps.some((step) => /clicked add to cart/i.test(step.note))) {
            const opened = await openCart();
            remember("add to cart", opened ? "added" : "failed");
            if (opened) break;
            notes = unfinishedCartNote(snap.productTitle || searchedFor, "not-opened");
            status = "partial";
            break;
          }
          const added = await clickAddAndOpenCart();
          remember("add to cart", added);
          if (added === "added") break;
          notes = unfinishedCartNote(snap.productTitle || searchedFor, added === "missing" ? "no-button" : "not-opened");
          status = "partial";
          break;
        }
      }
      let batch: ActionBatch;
      try {
        batch = await opts.driver.next({
          persona: opts.persona,
          useCase: opts.useCase,
          stepCount: actionsDone,
          maxSteps: opts.maxSteps,
          history: steps.slice(-8).map((step) => ({
            action: step.action,
            target: step.target,
            result: step.agentIssue ? `Agent limitation, not a site defect: ${step.problem || step.note}` : step.problem || step.note,
            url: step.url,
          })),
          page: snap,
          stuck,
        });
        transientTries = 0;
      } catch (error) {
        if (error instanceof TokenBudgetError) {
          notes = error.message;
          status = "partial";
          break;
        }
        if (isTimeLimitStop(error)) {
          notes = safeMessage(error);
          status = "partial";
          break;
        }
        if (isTransientModelError(error) && transientTries < 2 && Date.now() + 8_000 < opts.deadline) {
          transientTries += 1;
          stuck = `The model was busy (${safeMessage(error)}). This attempt will be retried. Do not treat that as a problem with the website.`;
          await new Promise((resolve) => setTimeout(resolve, 4_000 * transientTries));
          continue;
        }
        notes = isTransientModelError(error)
          ? `The model stayed unavailable after retries (${safeMessage(error)}). The task stopped here and was not marked failed.`
          : `The journey planner stopped: ${safeMessage(error)}`;
        status = "partial";
        break;
      }
      call += 1;

      const actions = (batch.actions ?? []).slice(0, 3);
      remember(actions.map((action) => [action.type, action.targetId, action.text, action.key].filter(Boolean).join(" ")).join(" | ") || "(empty)", actions.length ? "started" : "no action");
      if (actions.length === 0) {
        idlePlans += 1;
        if (shouldSubmitSearch({ shop: shopTask, query: searchedFor, sawResults, idlePlans })) continue;
        notes = notes || "The planner returned no further action.";
        break;
      }
      const stepsBefore = steps.length;

      let stopLoop = false;
      let replan = false;
      for (const action of actions) {
        if (Date.now() > opts.deadline) {
          notes = "Stopped because the run reached its time limit.";
          status = "partial";
          stopLoop = true;
          break;
        }
        if (action.type === "done" || action.type === "stop") {
          if (shopTask && searchedFor && !sawResults) {
            idlePlans = 2;
            replan = true;
            break;
          }
          status = terminalStatus(action);
          notes = action.note || action.reason || notes || "The planner ended the task.";
          if (status === "completed") {
            if (shopTask && !addedForeign && !/\/cart\b/i.test(page.url())) await openCart();
            lastSettle = await settlePage(page).catch(() => lastSettle);
            const now = await snapshotPage(page).catch(() => snap);
            const evidencedNow = completionSupported({
              ...evidenceInput(startSnap, now),
              ...taskEvidence(opts.useCase),
              stillLoading: lastSettle.stillLoading,
            });
            finishNote(now.bodyText, now.title, page.url(), evidencedNow, lastSettle.stillLoading);
            if (!evidencedNow && actionsDone < opts.maxSteps && Date.now() < opts.deadline) {
              const kind = taskKind(taskEvidence(opts.useCase));
              if (kind === "cart" || kind === "details") {
                stuck = kind === "cart"
                  ? `Not done. Open the cart with Go to Cart and stop when that page shows the item. Do not press Buy Now or checkout.`
                  : "Not done. Open one listing and stop only when its price or rooms are visible. Do not stop on the search results.";
                status = "partial";
                replan = true;
                break;
              }
            }
          }
          stopLoop = true;
          break;
        }
        let element = action.targetId ? snap.elements.find((item) => item.id === action.targetId) : undefined;
        let stepAction = action;
        const key = actionKey({ type: action.type, targetId: action.targetId, text: action.text, label: element?.name });
        const fingerprint = pageFingerprint(snap);
        const labelKey = (element?.name || "").trim().toLowerCase();
        rememberLinks(snap.elements);
        let offPage: string | null = null;
        const cartTask = taskKind(taskEvidence(opts.useCase)) === "cart";
        const searchBox = element && (element.tag === "input" || element.tag === "textarea" || element.role === "searchbox" || element.type === "search");
        if (action.type === "type" && shopTask && isMenuLabel(action.text || "")) {
          offPage = `“${action.text}” is a menu label, not a book. Type a book title or author shown on the site.`;
        }
        if (action.type === "click" && !searchedFor && cartTask && element && !searchBox) {
          offPage = `Start by typing the book into the search box. Do not open a homepage item first.`;
        }
        const homeDest = action.type === "navigate" ? action.url || "" : element?.href || (/^(home|homepage)$/i.test(element?.name || "") ? opts.startUrl : "");
        if (
          abandonsToHome({
            cartTask,
            searched: Boolean(searchedFor),
            cartDone: cartPageReady(snap.bodyText, snap.url) || cartAdvanced(startSnap.bodyText, snap.bodyText),
            destination: homeDest,
            startUrl: opts.startUrl,
          })
        ) {
          offPage = "Do not go back to the homepage. Return to the results and open another edition.";
        }
        if (action.type === "navigate" && action.url) {
          const jumped = directProductJump({ cartTask, sawResults, url: action.url });
          if (jumped) offPage = jumped;
          else if (isUnlistedNavigation(action.url, [...seenUrls])) {
            offPage = "That address was not a link on the page. Click a visible result instead of typing a product URL.";
          }
        }
        if (action.type === "click" && element?.href) {
          const jumped = directProductJump({ cartTask, sawResults, url: element.href });
          if (jumped && searchedFor) offPage = jumped;
        }
        let language: string | null = null;
        if (action.type === "click" && /add to cart/i.test(element?.name || "")) {
          const edition = await editionNow(snap);
          if (edition) {
            offPage = `This product is ${editionPhrase(edition)}. Go back and open a different result for “${searchedFor}”.`;
          }
        }
        if (action.type === "click" && searchedFor && element && !/add to cart|buy now|search/i.test(element.name)) {
          const clickedElement = element;
          const own = await page
            .locator(`[data-aul-id="${clickedElement.id}"]`)
            .evaluate((el) => {
              const text = (el.textContent || "").replace(/\s+/g, " ").trim();
              const link = el.closest("a") || (el instanceof HTMLAnchorElement ? el : null);
              const image = el instanceof HTMLImageElement ? el : (link || el).querySelector("img");
              const alt = image?.getAttribute("alt") || "";
              const heading = (link || el).querySelector("h1, h2, h3");
              const title = heading?.getAttribute("title") || "";
              const href = link instanceof HTMLAnchorElement ? link.href : "";
              return `${text} ${alt} ${title} ${href}`.replace(/\s+/g, " ").trim().slice(0, 400);
            })
            .catch(() => `${clickedElement.name} ${clickedElement.href || ""}`);
          const times = languageRejects.get(clickedElement.id) || 0;
          const href = clickedElement.href || "";
          const matched = snap.visibleCards.find((card) => {
            const path = (card.match(/\/book\/[^\s\]}]+/) || [])[0] || "";
            return Boolean(path) && href.includes(path);
          });
          let marked = (matched || "").match(/\{\{([^}]+)\}\}/)?.[1] || "";
          if (!marked && href) marked = await languageForHref(page, href);
          const coverLabel = `${own || clickedElement.name} ${clickedElement.href || ""} ${marked}`.trim();
          const clickedCard = `${matched || coverLabel}${marked ? ` {{${marked}}}` : ""}`;
          language = resultPreference(searchedFor, clickedCard, snap.visibleCards, times)
            || resultClickRejection(
              searchedFor,
              withLanguageTokens(coverLabel),
              snap.visibleCards.map((card) => withLanguageTokens(card.replace(/\{\{[^}]*\}\}/g, ""))),
              times,
            );
          if (language) {
            languageRejects.set(clickedElement.id, times + 1);
            const instead = editionRedirect(searchedFor, clickedCard, snap.visibleCards, times);
            const path = (instead?.match(/\/book\/[^\s\]}]+/) || [])[0] || "";
            const replacement = path ? snap.elements.find((item) => item.href.includes(path) && item.id !== clickedElement.id) : undefined;
            if (replacement) {
              element = replacement;
              stepAction = { ...action, targetId: replacement.id };
              language = null;
            }
          }
        }
        const dead =
          labelKey && deadLabels.has(labelKey)
            ? `“${element?.name}” already did nothing or led to an error. Do not use it again, and do not press Search to continue that attempt. Type into the main search field.`
            : null;
        const searchBlocked = isSearchSubmit({ type: action.type, key: action.key }, element?.name || action.reason || "")
          ? searchSubmitBlock(holdSearch, shopTask)
          : null;
        const rejection =
          action.type === "scroll" || action.type === "wait"
            ? null
            : offPage || language || dead || searchBlocked || alternatingRejection(recentKeys, key) || repeatRejection(tried, key, fingerprint);
        if (rejection) {
          repeatSkips += 1;
          remember(action.type, rejection);
          if (searchBlocked && searchedFor && !sawResults) {
            blockedEnters += 1;
            if (blockedEnters >= 2) {
              holdSearch = false;
              const opened = await submitTypedSearch();
              if (!opened) {
                notes = unsubmittedSearchNote(searchedFor);
                status = "partial";
                stopLoop = true;
              }
              replan = true;
              break;
            }
          }
          stuck = `${rejection} Try a different control on the current page.`;
          if (repeatSkips >= SKIP_BUDGET) {
            notes = "Stopped after several skipped actions. Those skips were not counted as task steps. Counted as partial, not as a site failure.";
            status = "partial";
            stopLoop = true;
          } else {
            replan = true;
          }
          break;
        }
        const beforeFingerprint = fingerprint;
        const cartClick = action.type === "click" && Boolean(element) && (/go to cart|shopping cart/i.test(element?.name || "") || /\/cart\/?$/.test(element?.href || ""));
        if (cartClick && shopTask && !/\/cart\b/i.test(page.url())) {
          const signal = await waitForAdd();
          if (signal !== "none") sawAddToast = true;
        }
        const performed = await perform(page, safe, stepAction, snap, opts.account, opts.pinnedHost);
        page = performed.page;
        const awaitingCartButton = action.type === "click" && /\badd to cart\b/i.test(performed.label);
        if (awaitingCartButton) {
          await settleAddToCart(page).catch(() => false);
          const signal = await waitForAdd();
          if (signal !== "none") sawAddToast = true;
        }
        if (action.type === "click" && /\b(shopping cart|go to cart|view cart)\b/i.test(performed.label) && !/add to cart/i.test(performed.label)) {
          if (!/\/cart\b/i.test(page.url())) {
            await page.waitForURL((url) => /\/cart\b/i.test(url.pathname), { timeout: 6_000 }).catch(() => {});
          }
          if (!/\/cart\b/i.test(page.url())) {
            await page.locator("a[href$='/cart'], a[href$='/cart/']").first().click({ timeout: 2_000 }).catch(() => {});
            await page.waitForURL((url) => /\/cart\b/i.test(url.pathname), { timeout: 6_000 }).catch(() => {});
          }
          await settleCart(page).catch(() => {});
          await settleChrome(page, 3_000).catch(() => false);
        }
        const resultsAlready = sawResults || resultsPageSeen(snap.url, snap.bodyText);
        if (redundantSearchStep(action.type, performed.label, snap.url, page.url(), resultsAlready)) {
          replan = true;
          break;
        }
        if (!performed.skipped) actionsDone += 1;
        const problem = performed.problem || performed.skipped;
        const shot = performed.meaningful || problem || performed.hardStop || performed.blocked
          ? await capture(`${opts.useCase.id} ${performed.label}`, Boolean(performed.hardStop || performed.blocked || performed.problem), awaitingCartButton)
          : null;
        const agentIssue = isAgentProblem(problem);
        if (performed.skipped || (agentIssue && !performed.meaningful)) {
          remember(performed.label, performed.skipped || performed.problem || "skipped");
          stuck = performed.skipped || "That control is not on the page anymore. Use a control that is visible now.";
          replan = true;
          break;
        }
        const openedCart = action.type === "click" && /\b(shopping cart|go to cart|view cart)\b/i.test(performed.label) && !/add to cart/i.test(performed.label);
        push({
          action: action.type,
          target: performed.label,
          note: openedCart ? (/\/cart\b/i.test(page.url()) ? "Opened the cart." : "Clicked the cart control.") : performed.note,
          url: page.url(),
          screenshotId: shot,
          problem,
          agentIssue,
        });
        remember(performed.label, `${page.url()} ${performed.note || performed.problem || "ok"}`);
        notePlaceholders();
        const afterSnap = await snapshotPage(page).catch(() => snap);
        if (action.type === "click") await dismissSignIn(page).catch(() => {});
        const wishlist = /wishlist|add to wishlist|favourite|favorite/i.test(performed.label);
        const loginWall = isLoginPrompt(afterSnap.bodyText) && !isLoginPrompt(snap.bodyText);
        const siteError = loginWall ? null : newSiteError(snap.bodyText, afterSnap.bodyText);
        if (wishlist && loginWall) {
          steps[steps.length - 1].agentIssue = true;
          steps[steps.length - 1].problem = "The click hit a wishlist control and opened sign-in. That is the test choosing the wrong control, not a site defect.";
        } else if (siteError && !agentIssue) {
          steps[steps.length - 1].siteError = siteError;
          if (performed.label) deadLabels.add(performed.label.trim().toLowerCase());
          stuck = `The page showed “${siteError}”. Do not press Search and do not click “${performed.label}” again. Type the place into the main search field and choose a suggestion.`;
        } else if (!agentIssue && !performed.skipped && page.url() === snap.url && pageFingerprint(afterSnap) === beforeFingerprint && performed.label) {
          deadLabels.add(performed.label.trim().toLowerCase());
          stuck = `“${performed.label}” did not change the page. Do not click it again and do not press Search to continue that attempt. Type into the main search field.`;
        }
        if (!agentIssue && !performed.skipped) {
          tried.push({ key, before: beforeFingerprint, after: pageFingerprint(afterSnap) });
          recentKeys.push(key);
          if (recentKeys.length > 8) recentKeys.shift();
          if (beforeFingerprint !== pageFingerprint(afterSnap)) stuck = "";
        }
        if (action.type === "type" && action.text?.trim() && element && isSearchField({ name: element.name, role: element.role, type: element.type, formText: element.formText }) && !isMenuLabel(action.text || "")) {
          searchedFor = action.text.trim();
          const previousTitle = opts.useCase.title;
          const updated = applyTypedQuery(opts.useCase, searchedFor);
          if (updated.title !== previousTitle) opts.onRetitle?.(previousTitle, updated.title);
          const book = taskBookTitle(updated);
          if (book && !/^a matching item$/i.test(book)) {
            opts.persona.primary_goal = `Find and add ${book} to the cart.`;
            const copy = personaForBook(opts.persona.label, opts.persona.context, book);
            opts.persona.label = copy.label;
            opts.persona.context = fitPersonaContext(opts.persona.name, copy.context, book);
          }
          opts.useCase.title = updated.title;
          opts.useCase.scenario = updated.scenario || opts.useCase.scenario;
          opts.useCase.success_criteria = updated.success_criteria || opts.useCase.success_criteria;
          opts.useCase.expected_outcome = updated.expected_outcome || opts.useCase.expected_outcome;
          opts.useCase.task_hints = updated.task_hints || opts.useCase.task_hints;
        }
        rememberLinks(afterSnap.elements);
        noteResults(
          visiblePageText(afterSnap.bodyText, afterSnap.imageAlts, afterSnap.placeholderCovers),
          afterSnap.visibleCards,
          lastSettle.imagesReady,
        );
        if ((loadFailure && steps[steps.length - 1]?.screenshotId) || productStuck) {
          if (loadFailure && steps[steps.length - 1]?.screenshotId) {
            steps[steps.length - 1].resultIssues = [
              ...(steps[steps.length - 1].resultIssues || []),
              {
                title: "The product page did not load",
                observation: `The product page said “${loadFailure}”.`,
                severity: 4,
              },
            ];
          }
          productFailure = productFailureNote(searchedFor, loadFailure || null);
          stuck = `${productFailure} Go back to the results and open another edition.`;
          await page.goBack({ timeout: 8_000 }).catch(() => {});
          loadFailure = "";
          productStuck = false;
          replan = true;
          break;
        }
        const edition = await editionNow(afterSnap);
        if (edition && steps[steps.length - 1]) steps[steps.length - 1].note = alignStepNote(steps[steps.length - 1].note, edition, searchedFor);
        const correction = changedSearch(searchedFor, afterSnap.bodyText);
        if (correction && steps[steps.length - 1]?.screenshotId && /search/i.test(page.url())) {
          const issue = {
            title: "The site changed the search",
            observation: `The site searched for “${correction.to}” instead of “${correction.from}”, so the books on the page are not the ones that were typed.`,
            severity: 3,
          };
          const current = steps[steps.length - 1].resultIssues || [];
          if (!current.some((item) => item.title === issue.title)) steps[steps.length - 1].resultIssues = [...current, issue];
        }
        const coverIssue = isProductUrl(page.url())
          ? productCoverIssue({
              mainMissing: afterSnap.placeholderCovers.length > 0,
              relatedMissing: afterSnap.relatedPlaceholders.length > 0,
              title: afterSnap.productTitle || searchedFor || "this book",
            })
          : null;
        const alreadyRecorded = steps.some((item) => (item.resultIssues || []).some((issue) => issue.title === coverIssue?.title));
        if (coverIssue && !alreadyRecorded && steps[steps.length - 1]?.screenshotId) {
          const current = steps[steps.length - 1].resultIssues || [];
          if (!current.some((item) => item.title === coverIssue.title)) steps[steps.length - 1].resultIssues = [...current, coverIssue];
        }
        if (cartSignal(afterSnap.bodyText) !== "none") sawAddToast = true;
        if (shopTask && sawAddToast && /\/cart\b/i.test(page.url()) && cartIsEmpty(afterSnap.bodyText)) {
          await page.reload({ waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => {});
          await settleCart(page).catch(() => {});
          lastSettle = await settlePage(page).catch(() => lastSettle);
          const again = await snapshotPage(page).catch(() => afterSnap);
          const stillEmpty = cartIsEmpty(again.bodyText);
          const reshot = await capture(`${opts.useCase.id} cart after reload`, true);
          if (steps[steps.length - 1] && reshot) steps[steps.length - 1].screenshotId = reshot;
          if (stillEmpty) {
            cartLost = true;
            status = "partial";
            notes = "The page said the item was added, but the cart is empty.";
            if (steps[steps.length - 1]) {
              const current = steps[steps.length - 1].resultIssues || [];
              if (!current.some((item) => item.title === "The item did not stay in the cart")) {
                steps[steps.length - 1].resultIssues = [...current, {
                  title: "The item did not stay in the cart",
                  observation: "The page said “Added to cart successfully!”, but the cart page says the cart is empty.",
                  severity: 4,
                }];
              }
            }
          }
        }
        if (isProductUrl(page.url()) && unrelatedResult(searchedFor, afterSnap.productTitle) && !edition) {
          stuck = `“${afterSnap.productTitle}” does not match “${searchedFor}”. Go back and open a result whose title matches the search.`;
          if (!returnedForEdition) {
            returnedForEdition = true;
            await page.goBack({ timeout: 8_000 }).catch(() => {});
            replan = true;
            break;
          }
        }
        if (edition && /\/(book|product|p)\b/i.test(page.url())) {
          const alreadyInCart = cartAdvanced(startSnap.bodyText, afterSnap.bodyText) || cartPageReady(afterSnap.bodyText, page.url());
          if (alreadyInCart) addedForeign = edition;
          else if (!returnedForEdition) {
            returnedForEdition = true;
            if (steps[steps.length - 1]) {
              steps[steps.length - 1].resultIssues = [];
              steps[steps.length - 1].note = alignStepNote(steps[steps.length - 1].note, edition, searchedFor, true);
            }
            stuck = `This product is ${editionPhrase(edition)} of “${searchedFor}”. Go back to the results and open a different result.`;
            await page.goBack({ timeout: 8_000 }).catch(() => {});
            replan = true;
            break;
          }
        }
        if (!edition && isProductUrl(page.url()) && steps[steps.length - 1]) {
          const detail = openedEditionNote(afterSnap.productTitle || searchedFor, `${afterSnap.bodyText}\n${afterSnap.productDetails}`);
          if (detail && /^Opened “/.test(steps[steps.length - 1].note) && !/went back/.test(steps[steps.length - 1].note)) {
            steps[steps.length - 1].note = detail;
          }
        }
        if (resultsPageSeen(page.url(), afterSnap.bodyText)) sawResults = true;
        if (performed.suggestion) {
          if (performed.suggestion.picked) {
            const sugShot = await capture(`${opts.useCase.id} suggestion selected: ${performed.suggestion.picked}`, true);
            push({
              action: "suggestion",
              target: performed.suggestion.picked,
              note: `Selected “${performed.suggestion.picked}”.`,
              url: page.url(),
              screenshotId: sugShot,
              problem: null,
              agentIssue: false,
            });
            notePlaceholders();
            const settled = await snapshotPage(page).catch(() => afterSnap);
            noteResults(
              visiblePageText(settled.bodyText, settled.imageAlts || afterSnap.imageAlts, settled.placeholderCovers || afterSnap.placeholderCovers),
              settled.visibleCards,
              lastSettle.imagesReady,
            );
            const picked = performed.suggestion.picked;
            searchedFor = searchedFor && picked.toLowerCase().startsWith(searchedFor.toLowerCase()) ? searchedFor : picked;
            holdSearch = false;
            stuck = "";
            for (const label of ["search", "find", "go"]) deadLabels.delete(label);
          } else if (shopTask) {
            holdSearch = false;
            stuck = "The suggestion list did not load. Press Enter to open the search results, then click a result.";
          } else {
            holdSearch = true;
            stuck = performed.suggestion.loadingSeen
              ? "Suggestions were still loading. Do not press Search yet. When the list appears, choose the matching place."
              : "No suggestion was selected. Choose the matching place from the list before pressing Search.";
          }
        }
        if (performed.hardStop) {
          status = "stopped_at_boundary";
          notes = performed.hardStop.reason;
          stopLoop = true;
          break;
        }
        if (performed.blocked) {
          status = "blocked";
          notes = performed.blocked;
          stopLoop = true;
          break;
        }
        const after = classifyPage(performed.status, afterSnap.title, afterSnap.bodyText);
        if (after.kind === "blocked") {
          status = "blocked";
          notes = after.reason;
          steps[steps.length - 1].problem = after.reason;
          steps[steps.length - 1].agentIssue = false;
          stopLoop = true;
          break;
        }
        if (after.kind === "http_error" && (after.status === 404 || after.status === 410 || after.status >= 500)) {
          status = "failed";
          notes = `Stopped because ${page.url()} returned ${after.reason}.`;
          steps[steps.length - 1].problem = after.reason;
          steps[steps.length - 1].agentIssue = false;
          stopLoop = true;
          break;
        }
        const wall = hardStopUrl(page.url());
        if (wall) {
          status = "stopped_at_boundary";
          notes = wall.reason;
          stopLoop = true;
          break;
        }
        if (performed.problem) {
          replan = true;
          break;
        }
        if (actionsDone >= opts.maxSteps) break;
      }
      if (steps.length === stepsBefore) idlePlans += 1;
      else idlePlans = 0;
      if (stopLoop) break;
      if (replan) continue;
    }
    if (shopTask && searchedFor && !sawResults && !searchSubmitted) {
      const opened = await submitTypedSearch();
      if (!opened) {
        notes = unsubmittedSearchNote(searchedFor);
        status = "partial";
      }
    }

    if (shopTask && !addedForeign && !/\/cart\b/i.test(page.url()) && cartAdvanced(startSnap.bodyText, (await snapshotPage(page).catch(() => startSnap)).bodyText)) {
      await openCart();
    }
    lastSettle = await settlePage(page).catch(() => lastSettle);
    const endSnap = await snapshotPage(page).catch(() => startSnap);
    let evidenced = completionSupported({
      ...evidenceInput(startSnap, endSnap),
      ...taskEvidence(opts.useCase),
      stillLoading: lastSettle.stillLoading,
    });
    if (cartLost) {
      status = "partial";
      notes = "The page said the item was added, but the cart is empty.";
    }
    if (!cartLost && status !== "completed" && shopTask && cartPageReady(`${endSnap.title}\n${endSnap.bodyText}`, page.url()) && !cartIsEmpty(endSnap.bodyText)) {
      status = "completed";
      evidenced = true;
    }
    if (status === "completed") {
      finishNote(endSnap.bodyText, endSnap.title, page.url(), evidenced, lastSettle.stillLoading);
      evidenced = status === "completed";
    }
    if (status === "completed" && addedForeign) {
      status = "partial";
      evidenced = false;
      notes = wrongEditionNote(searchedFor, addedForeign);
      const last = steps[steps.length - 1];
      if (last) {
        last.resultIssues = [
          ...(last.resultIssues || []),
          { title: "The cart has a different-language edition", observation: notes, severity: 3 },
        ];
      }
    }
    if (status !== "completed" && productFailure) notes = productFailure;
    if (!notes) {
      notes = actionsDone >= opts.maxSteps
        ? "Stopped at the step cap before the task was clearly finished. Counted as partial, not as a failure."
        : shopTask && isProductUrl(page.url())
          ? unfinishedCartNote(searchedFor, "not-opened")
          : searchedFor && !sawResults
            ? unsubmittedSearchNote(searchedFor)
            : "The journey ended before the expected outcome was confirmed.";
      status = "partial";
    }
    const finalUrl = page.url();
    const lastStep = steps[steps.length - 1];
    if (lastStep) lastStep.url = cartStepUrl(lastStep.url, finalUrl, lastStep.target);
    return finish(opts.useCase.id, status, notes, steps, finalUrl, evidenced, trace);
  } finally {
    await safe.context.close().catch(() => {});
  }
}

function evidenceInput(start: PageSnap, end: PageSnap) {
  return { startUrl: start.url, endUrl: end.url, startTitle: start.title, endTitle: end.title, startText: start.bodyText, endText: end.bodyText };
}

function taskEvidence(useCase: JourneyUseCase) {
  return {
    successCriteria: useCase.success_criteria,
    title: useCase.title,
    taskTitle: useCase.title,
    scenario: useCase.scenario,
    hints: useCase.task_hints,
    taskHints: useCase.task_hints,
  };
}

function finish(
  useCaseId: string,
  status: TaskStatus,
  notes: string,
  steps: JourneyStep[],
  finalUrl: string,
  evidenced = false,
  trace: JourneyTraceEntry[] = [],
): JourneyOutcome {
  return { useCaseId, status, notes, steps, finalUrl, evidenced, trace };
}

async function perform(
  page: Page,
  safe: SafeContext,
  action: ActionBatch["actions"][number],
  snap: PageSnap,
  account: TestAccount | null,
  pinnedHost: string,
): Promise<PerformResult> {
  let current = page;
  const element = action.targetId ? snap.elements.find((item) => item.id === action.targetId) : undefined;
  const formContext = element
    ? inferFormContext({ name: element.name, inputType: element.type, role: element.role, formText: element.formText })
    : undefined;
  const substitution = substitutionKind(element, account, formContext);
  const typedValue = substitution === "password" ? account?.password ?? "" : substitution === "email" ? account?.email ?? "" : action.text ?? "";
  const verdict = assessAction({
    type: action.type,
    name: element?.name || action.reason || "",
    href: element?.href,
    inputType: element?.type,
    role: element?.role,
    value: substitution ? "" : action.text,
    key: action.key,
    pageUrl: snap.url,
    formText: element?.formText,
    formContext,
    hasTestCredentials: Boolean(account),
    pinnedHost,
    url: action.url,
  });

  if (verdict.decision === "stop") {
    return { page: current, label: element?.name || action.type, note: verdict.reason, problem: null, meaningful: true, status: null, hardStop: verdict, blocked: null, skipped: null };
  }
  if (verdict.decision === "block") {
    return { page: current, label: element?.name || action.type, note: verdict.reason, problem: null, meaningful: true, status: null, hardStop: null, blocked: verdict.reason, skipped: null };
  }
  if (verdict.decision === "skip") {
    return { page: current, label: element?.name || action.type, note: verdict.reason, problem: null, meaningful: false, status: null, hardStop: null, blocked: null, skipped: verdict.reason };
  }

  if (action.type === "scroll") {
    await page.mouse.wheel(0, 720);
    await humanPause(page);
    return { page: current, label: "Scrolled the page", note: action.reason || "Scrolled to see more of the page.", problem: null, meaningful: false, status: null, hardStop: null, blocked: null, skipped: null };
  }
  if (action.type === "wait") {
    await page.waitForTimeout(800);
    return { page: current, label: "Waited", note: action.reason || "Waited for the page.", problem: null, meaningful: false, status: null, hardStop: null, blocked: null, skipped: null };
  }
  if (action.type === "press") {
    const before = safe.blockedRequests.length;
    const key = action.key || "Enter";
    if (key.toLowerCase() === "enter") {
      await dismissSkeletonSuggestion(page);
      const beforeUrl = page.url();
      await page.keyboard.press("Enter");
      await page.waitForURL((url) => url.toString() !== beforeUrl, { timeout: 8_000 }).catch(() => {});
      if (page.url() === beforeUrl) {
        await page
          .evaluate(() => {
            const field = document.activeElement instanceof HTMLElement ? document.activeElement : document.querySelector("input");
            const form = field?.closest("form");
            if (form instanceof HTMLFormElement) form.requestSubmit();
          })
          .catch(() => {});
        await page.waitForURL((url) => url.toString() !== beforeUrl, { timeout: 8_000 }).catch(() => {});
      }
    } else {
      await page.keyboard.press(key);
    }
    await page.waitForLoadState("domcontentloaded", { timeout: 8_000 }).catch(() => {});
    await humanPause(page);
    const blocked = boundaryFromRequests(safe.blockedRequests.slice(before));
    return { page: current, label: `Pressed ${key}`, note: action.reason || `Pressed ${key}.`, problem: null, meaningful: true, status: null, hardStop: blocked, blocked: null, skipped: null };
  }
  if (action.type === "navigate") {
    if (!action.url) {
      return { page: current, label: "Navigate", note: "No URL was provided.", problem: "The planner did not give a URL.", meaningful: false, status: null, hardStop: null, blocked: null, skipped: null };
    }
    const before = safe.blockedRequests.length;
    const opened = await gotoWithRetry(page, action.url, 2);
    await humanPause(page);
    const blocked = boundaryFromRequests(safe.blockedRequests.slice(before));
    return {
      page: current,
      label: action.url,
      note: action.reason || `Opened ${action.url}.`,
      problem: opened.error,
      meaningful: true,
      status: opened.status,
      hardStop: blocked,
      blocked: null,
      skipped: null,
    };
  }

  if (!element || !/^e\d+$/.test(element.id)) {
    return {
      page: current,
      label: action.targetId || action.type,
      note: action.reason || "Could not find that control.",
      problem: "That control is not in the current page snapshot.",
      meaningful: false,
      status: null,
      hardStop: null,
      blocked: null,
      skipped: null,
    };
  }

  const locator = page.locator(`[data-aul-id="${element.id}"]`).first();
  if ((await locator.count().catch(() => 0)) === 0) {
    return { page: current, label: element.name || element.id, note: action.reason || "", problem: "That control was no longer on the page.", meaningful: false, status: null, hardStop: null, blocked: null, skipped: null };
  }
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  if (process.env.BROWSER_PACING !== "0") {
    const box = await locator.boundingBox().catch(() => null);
    if (box) await page.mouse.move(box.x + box.width / 2, box.y + Math.min(20, box.height / 2), { steps: 4 }).catch(() => {});
  }

  const before = safe.blockedRequests.length;
  let status: number | null = null;
  const onResponse = (response: Response) => {
    try {
      const request = response.request();
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) status = response.status();
    } catch {
      /* ignore */
    }
  };
  page.on("response", onResponse);
  let suggestion: PerformResult["suggestion"];
  try {
    if (action.type === "click") {
      await locator.evaluate((el) => {
        if (el instanceof HTMLAnchorElement && el.target && el.target !== "_self") el.target = "_self";
      }).catch(() => {});
      const known = new Set(page.context().pages());
      try {
        await locator.click({ timeout: 8_000 });
      } catch (error) {
        const adopted = await adoptPopup(page, known, pinnedHost);
        if (!adopted) throw error;
        current = adopted;
      }
      if (current === page) {
        const adopted = await adoptPopup(page, known, pinnedHost);
        if (adopted) current = adopted;
      }
      const productHref = element.href || await locator.evaluate((el) => {
        const link = el.closest("a");
        return link instanceof HTMLAnchorElement ? link.href : "";
      }).catch(() => "");
      if (current === page && /\/(book|product)\b/i.test(productHref)) {
        await current.waitForURL((url) => /\/(book|product)\b/i.test(url.pathname), { timeout: 12_000 }).catch(() => {});
      }
    } else if (action.type === "type") {
      await locator.click({ timeout: 5_000 });
      await typeInto(current, locator, typedValue);
      if (isSearchField({ name: element.name, role: element.role, type: element.type, formText: element.formText })) {
        suggestion = await settleSuggestions(current, typedValue);
      }
    } else if (action.type === "select") {
      const choice = action.text || "";
      await locator.selectOption({ label: choice }).catch(async () => {
        await locator.selectOption(choice);
      });
    }
    await current.waitForLoadState("domcontentloaded", { timeout: 8_000 }).catch(() => {});
    if (action.type === "click" && element?.href && /\/(book|product)\b/i.test(element.href) && !/\/(book|product)\b/i.test(current.url())) {
      await current.waitForURL((url) => /\/(book|product)\b/i.test(url.pathname), { timeout: 12_000 }).catch(() => {});
    }
    await humanPause(current);
  } catch (error) {
    const blocked = boundaryFromRequests(safe.blockedRequests.slice(before));
    if (blocked) {
      return { page: current, label: element.name || element.id, note: blocked.reason, problem: null, meaningful: true, status, hardStop: blocked, blocked: null, skipped: null };
    }
    return { page: current, label: element.name || element.id, note: action.reason || "", problem: safeMessage(error), meaningful: true, status, hardStop: null, blocked: null, skipped: null };
  } finally {
    page.off("response", onResponse);
  }

  const blocked = boundaryFromRequests(safe.blockedRequests.slice(before));
  const note = action.type === "type"
    ? describeTypedValue({ name: element.name, inputType: element.type, text: action.text || "", usedTestAccount: substitution !== null })
    : action.reason || `${action.type} ${element.name || element.id}`;
  return { page: current, label: element.name || element.id, note, problem: null, meaningful: true, status, hardStop: blocked, blocked: null, skipped: null, suggestion };
}

async function adoptPopup(page: Page, known: Set<Page>, pinnedHost: string): Promise<Page | null> {
  const popup = page.context().pages().filter((candidate) => !known.has(candidate)).at(-1);
  if (!popup) return null;
  await popup.waitForLoadState("domcontentloaded", { timeout: 8_000 }).catch(() => {});
  if (popup.url() === "about:blank") {
    await popup.waitForURL((url) => url.toString() !== "about:blank", { timeout: 4_000 }).catch(() => {});
  }
  if (sameSite(popup.url(), pinnedHost) && popup.url().startsWith("http")) {
    popup.on("dialog", (dialog) => void dialog.dismiss().catch(() => {}));
    await dismissOverlays(popup).catch(() => {});
    return popup;
  }
  await popup.close().catch(() => {});
  return null;
}

export async function settleSuggestions(page: Page, query: string): Promise<{ note: string; picked: string | null; loadingSeen: boolean }> {
  const started = Date.now();
  let loadingSeen = false;
  let options: { text: string; id: string }[] = [];
  await page.waitForTimeout(350);
  await page.waitForLoadState("networkidle", { timeout: 2_000 }).catch(() => {});
  while (Date.now() - started < 8_000) {
    const state = await readSuggestions(page, query);
    if (state.loading) loadingSeen = true;
    options = state.options;
    if (!state.loading && options.length > 0) break;
    await page.waitForTimeout(250);
  }
  const index = pickSuggestion(options.map((option) => option.text), query);
  if (index >= 0) {
    const choice = options[index];
    const clicked = await page.locator(`[data-aul-suggest="${choice.id}"]`).first().click({ timeout: 8_000 }).then(() => true).catch(() => false);
    if (clicked) {
      await page.waitForTimeout(300);
      return { picked: choice.text, loadingSeen, note: `Waited for suggestions and selected “${choice.text}”.` };
    }
  }
  if (index >= 0) {
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(200);
    await page.keyboard.press("Enter");
    return { picked: options[index].text, loadingSeen, note: `Confirmed suggestion “${options[index].text}” from the keyboard.` };
  }
  if (loadingSeen) {
    return { picked: null, loadingSeen, note: "The suggestion list was still loading (a spinner or dots were visible). Search was not pressed." };
  }
  return { picked: null, loadingSeen, note: "Typed into the field. No suggestion list appeared before the wait ended." };
}

async function readSuggestions(page: Page, query: string): Promise<{ loading: boolean; options: { text: string; id: string }[] }> {
  const state = await page.evaluate(() => {
    const clean = (value: string | null | undefined) => (value || "").replace(/\s+/g, " ").trim();
    const visible = (el: Element) => {
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) < 0.05) return false;
      const rect = (el as HTMLElement).getBoundingClientRect();
      return rect.width > 2 && rect.height > 2;
    };
    const hintOf = (el: Element) => `${el.id} ${typeof (el as HTMLElement).className === "string" ? (el as HTMLElement).className : ""} ${el.getAttribute("role") || ""}`;
    document.querySelectorAll("[data-aul-suggest]").forEach((el) => el.removeAttribute("data-aul-suggest"));
    const input = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const inputRect = input?.getBoundingClientRect();
    const controlled = new Set(
      `${input?.getAttribute("aria-controls") || ""} ${input?.getAttribute("aria-owns") || ""}`
        .split(/\s+/)
        .map((id) => document.getElementById(id))
        .filter((node): node is HTMLElement => Boolean(node)),
    );
    const selector = [
      "[role='option']",
      "[role='listbox'] *",
      "[class*='suggestion' i]",
      "[id*='suggestion' i]",
      "[class*='autocomplete' i]",
      "[class*='typeahead' i]",
      "[class*='pac-item']",
    ].join(",");
    const nodes = new Set<Element>(Array.from(document.querySelectorAll(selector)));
    for (const root of controlled) root.querySelectorAll("div, li, span, a, button").forEach((el) => nodes.add(el));
    if (inputRect) {
      document.querySelectorAll("div, li, span, a, button").forEach((el) => {
        const rect = (el as HTMLElement).getBoundingClientRect();
        const near =
          rect.top >= inputRect.bottom - 12 &&
          rect.top < inputRect.bottom + 380 &&
          Math.abs(rect.left - inputRect.left) < 520 &&
          rect.height > 8 &&
          rect.height < 90;
        if (near) nodes.add(el);
      });
    }
    const busy = document.querySelector("[aria-busy='true'], [class*='spinner' i], [class*='loading' i], [class*='skeleton' i], [class*='shimmer' i]");
    const blob = clean(document.body?.innerText).slice(0, 2500);
    let bars = 0;
    if (inputRect) {
      for (const el of Array.from(document.querySelectorAll("div, span, li"))) {
        const rect = (el as HTMLElement).getBoundingClientRect();
        const near = rect.top >= inputRect.bottom - 8 && rect.top < inputRect.bottom + 320 && Math.abs(rect.left - inputRect.left) < 480;
        if (!near || !visible(el)) continue;
        if (rect.height >= 6 && rect.height <= 28 && rect.width > 100 && clean(el.textContent).length < 2) bars += 1;
      }
    }
    const loading = Boolean((busy && visible(busy)) || /[●•⋯…]{2,}/.test(blob) || bars >= 3);
    const candidates: SuggestionCandidate[] = [];
    for (const el of nodes) {
      if (!visible(el)) continue;
      const text = clean(el.textContent);
      if (!text || text.length > 160 || /^[●•⋯….\s]+$/.test(text)) continue;
      const rect = (el as HTMLElement).getBoundingClientRect();
      const near = inputRect
        ? rect.top >= inputRect.bottom - 12 && rect.top < inputRect.bottom + 420 && Math.abs(rect.left - inputRect.left) < 520
        : false;
      let ancestorHint = "";
      let node: Element | null = el.parentElement;
      for (let depth = 0; depth < 5 && node; depth++) {
        ancestorHint += ` ${hintOf(node)}`;
        node = node.parentElement;
      }
      const hint = `${hintOf(el)} ${ancestorHint} ${el.getAttribute("role") || ""}`;
      const structural = /suggest|autocomplete|typeahead|listbox|pac-item|combobox/i.test(hint) || el.getAttribute("role") === "option";
      const inControlled = [...controlled].some((root) => root.contains(el));
      const queryHit = near && text.toLowerCase().includes((document.activeElement as HTMLInputElement | null)?.value?.trim().toLowerCase() || "\u0000");
      if (!structural && !inControlled && !queryHit) continue;
      const id = `s${candidates.length}`;
      el.setAttribute("data-aul-suggest", id);
      candidates.push({
        id,
        text: text.slice(0, 160),
        hint: hintOf(el),
        role: el.getAttribute("role") || "",
        tag: el.tagName.toLowerCase(),
        nearInput: near || inControlled,
        ancestorHint,
      });
      if (candidates.length >= 40) break;
    }
    return { loading, candidates };
  });
  const rows = suggestionRows(state.candidates, query);
  return { loading: state.loading, options: rows.map((row) => ({ text: row.text, id: row.id })) };
}

async function typeInto(page: Page, locator: ReturnType<Page["locator"]>, text: string) {
  const canFill = await locator
    .evaluate((el) => {
      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute("role") || "";
      return tag === "input" || tag === "textarea" || (el as HTMLElement).isContentEditable || role === "textbox" || role === "searchbox";
    })
    .catch(() => false);
  const delay = process.env.BROWSER_PACING === "0" ? 0 : 28;
  if (!canFill) {
    await page.keyboard.type(text, { delay });
    return;
  }
  try {
    if (delay === 0) await locator.fill(text);
    else {
      await locator.fill("");
      await locator.pressSequentially(text, { delay });
    }
  } catch {
    await page.keyboard.type(text, { delay });
  }
}

function substitutionKind(
  element: ElementSnap | undefined,
  account: TestAccount | null,
  formContext: ReturnType<typeof inferFormContext> | undefined,
): "password" | "email" | null {
  if (!element || !account || formContext !== "login") return null;
  if (element.type === "password" || /password/i.test(element.name)) return "password";
  if (element.type === "email" || /e-?mail/i.test(element.name)) return "email";
  return null;
}

function boundaryFromRequests(lines: string[]): Extract<GuardDecision, { decision: "stop" }> | null {
  const hit = lines.find((line) => /payment|account-creation|personal-data|identity provider/i.test(line));
  if (!hit) return null;
  return {
    decision: "stop",
    status: "stopped_at_boundary",
    reason: `Stopped at the boundary. The browser refused the request (${hit}).`,
  };
}
