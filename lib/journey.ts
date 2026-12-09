// Executes one use case in its own browser context. The model (or a scripted
// driver) picks actions; this file decides whether each action is allowed,
// performs it, and records a screenshot at each meaningful step.
import type { Browser, Page, Response } from "playwright";
import { describeTypedValue, type TestAccount } from "./accounts.ts";
import { assessAction, hardStopUrl, inferFormContext, type GuardDecision } from "./boundary.ts";
import { TokenBudgetError } from "./config.ts";
import { completionSupported, isAgentProblem } from "./evidence.ts";
import { isTransientModelError } from "./llm.ts";
import { actionKey, pageFingerprint, repeatRejection, type TriedAction } from "./progress.ts";
import { sameSite } from "./site.ts";
import {
  classifyPage,
  dismissOverlays,
  gotoWithRetry,
  humanPause,
  newSafeContext,
  shoot,
  snapshotPage,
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

export interface JourneyOutcome {
  useCaseId: string;
  status: TaskStatus;
  notes: string;
  steps: JourneyStep[];
  finalUrl: string;
  /** False when a "completed" status would not match the page that was left on screen. */
  evidenced: boolean;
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
}): Promise<JourneyOutcome> {
  const safe = await newSafeContext(opts.browser, opts.pinnedHost);
  let page = await safe.context.newPage();
  const watchDialogs = (target: Page) => target.on("dialog", (dialog) => void dialog.dismiss().catch(() => {}));
  watchDialogs(page);
  const steps: JourneyStep[] = [];
  let shots = 0;
  let status: TaskStatus = "partial";
  let notes = "";
  let actionsDone = 0;

  const push = (step: Omit<JourneyStep, "index">) => {
    steps.push({ index: steps.length + 1, ...step });
  };

  const capture = async (label: string, force = false): Promise<string | null> => {
    if (!force && shots >= MAX_SHOTS) return null;
    const jpeg = await shoot(page);
    if (!jpeg.length) return null;
    shots += 1;
    return opts.onScreenshot(jpeg, label, page.url());
  };

  try {
    const opened = await gotoWithRetry(page, opts.startUrl);
    await humanPause(page);
    const dismissed = await dismissOverlays(page);
    let snap = await snapshotPage(page);
    const klass = classifyPage(opened.status, snap.title, snap.bodyText);
    const landingShot = await capture(`Landed for ${opts.useCase.id}: ${opts.useCase.title}`, true);
    push({
      action: "open",
      target: opts.startUrl,
      note: dismissed[0] || "Opened the site as a first-time visitor.",
      url: page.url(),
      screenshotId: landingShot,
      problem: opened.error,
    });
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
    let stuck = "";
    let repeatSkips = 0;
    let transientTries = 0;
    const maxCalls = opts.maxReplans + 1;
    let call = 0;
    while (call < maxCalls && actionsDone < opts.maxSteps && Date.now() < opts.deadline) {
      snap = await snapshotPage(page);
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
      if (actions.length === 0) {
        notes = notes || "The planner returned no further action.";
        break;
      }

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
          status = terminalStatus(action);
          notes = action.note || action.reason || notes || "The planner ended the task.";
          const now = await snapshotPage(page).catch(() => snap);
          if (status === "completed" && !completionSupported(evidenceInput(startSnap, now))) {
            status = "partial";
            notes = `${notes} Not marked completed: the page was still the starting screen, with no new address or results.`.trim();
          }
          stopLoop = true;
          break;
        }
        const element = action.targetId ? snap.elements.find((item) => item.id === action.targetId) : undefined;
        const key = actionKey({ type: action.type, targetId: action.targetId, text: action.text, label: element?.name });
        const fingerprint = pageFingerprint(snap);
        const rejection = action.type === "scroll" || action.type === "wait" ? null : repeatRejection(tried, key, fingerprint);
        if (rejection) {
          repeatSkips += 1;
          stuck = `${rejection} Skipped ${action.type} on “${element?.name || action.targetId || "that control"}”.`;
          push({
            action: action.type,
            target: element?.name || action.targetId || action.type,
            note: stuck,
            url: page.url(),
            screenshotId: null,
            problem: rejection,
            agentIssue: true,
          });
          if (repeatSkips >= 3) {
            notes = "Stopped after the same actions kept leaving the page unchanged. Counted as partial, not as a site failure.";
            status = "partial";
            stopLoop = true;
          } else {
            replan = true;
          }
          break;
        }
        const beforeFingerprint = fingerprint;
        const performed = await perform(page, safe, action, snap, opts.account, opts.pinnedHost);
        page = performed.page;
        actionsDone += 1;
        const problem = performed.problem || performed.skipped;
        const shot = performed.meaningful || problem || performed.hardStop || performed.blocked
          ? await capture(`${opts.useCase.id} ${performed.label}`, Boolean(performed.hardStop || performed.blocked || performed.problem))
          : null;
        const agentIssue = isAgentProblem(problem);
        push({
          action: action.type,
          target: performed.label,
          note: performed.note,
          url: page.url(),
          screenshotId: shot,
          problem,
          agentIssue,
        });
        const afterSnap = await snapshotPage(page).catch(() => snap);
        if (!agentIssue && !performed.skipped) {
          tried.push({ key, before: beforeFingerprint, after: pageFingerprint(afterSnap) });
          if (beforeFingerprint !== pageFingerprint(afterSnap)) stuck = "";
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
      if (stopLoop) break;
      if (replan) continue;
    }

    const endSnap = await snapshotPage(page).catch(() => startSnap);
    const evidenced = completionSupported(evidenceInput(startSnap, endSnap));
    if (status === "completed" && !evidenced) {
      status = "partial";
      notes = `${notes} Not marked completed: the page was still the starting screen, with no new address or results.`.trim();
    }
    if (!notes) {
      notes = actionsDone >= opts.maxSteps
        ? "Stopped at the step cap before the task was clearly finished. Counted as partial, not as a failure."
        : "The journey ended before the expected outcome was confirmed.";
      status = "partial";
    }
    return finish(opts.useCase.id, status, notes, steps, page.url(), evidenced);
  } finally {
    await safe.context.close().catch(() => {});
  }
}

function evidenceInput(start: PageSnap, end: PageSnap) {
  return { startUrl: start.url, endUrl: end.url, startTitle: start.title, endTitle: end.title, startText: start.bodyText, endText: end.bodyText };
}

function finish(
  useCaseId: string,
  status: TaskStatus,
  notes: string,
  steps: JourneyStep[],
  finalUrl: string,
  evidenced = false,
): JourneyOutcome {
  return { useCaseId, status, notes, steps, finalUrl, evidenced };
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
    await page.keyboard.press(action.key || "Enter");
    await page.waitForLoadState("domcontentloaded", { timeout: 8_000 }).catch(() => {});
    await humanPause(page);
    const blocked = boundaryFromRequests(safe.blockedRequests.slice(before));
    return { page: current, label: `Pressed ${action.key || "Enter"}`, note: action.reason || `Pressed ${action.key || "Enter"}.`, problem: null, meaningful: true, status: null, hardStop: blocked, blocked: null, skipped: null };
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
    } else if (action.type === "type") {
      await locator.click({ timeout: 5_000 });
      await typeInto(page, locator, typedValue);
    } else if (action.type === "select") {
      const choice = action.text || "";
      await locator.selectOption({ label: choice }).catch(async () => {
        await locator.selectOption(choice);
      });
    }
    await current.waitForLoadState("domcontentloaded", { timeout: 8_000 }).catch(() => {});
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
  return { page: current, label: element.name || element.id, note, problem: null, meaningful: true, status, hardStop: blocked, blocked: null, skipped: null };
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
