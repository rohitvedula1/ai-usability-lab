// Executes one use case in its own browser context. The model (or a scripted
// driver) picks actions; this file decides whether each action is allowed,
// performs it, and records a screenshot at each meaningful step.
import type { Browser, Page, Response } from "playwright";
import { describeTypedValue, type TestAccount } from "./accounts.ts";
import { assessAction, hardStopUrl, inferFormContext, type GuardDecision } from "./boundary.ts";
import { TokenBudgetError } from "./config.ts";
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
}

interface PerformResult {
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
  const page = await safe.context.newPage();
  page.on("dialog", (dialog) => void dialog.dismiss().catch(() => {}));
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
      return finish(opts.useCase.id, "failed", `The landing page returned ${klass.reason}.`, steps, page.url());
    }

    const maxCalls = opts.maxReplans + 1;
    for (let call = 0; call < maxCalls && actionsDone < opts.maxSteps && Date.now() < opts.deadline; call++) {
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
            result: step.problem || step.note,
            url: step.url,
          })),
          page: snap,
        });
      } catch (error) {
        if (error instanceof TokenBudgetError) {
          notes = error.message;
          status = "partial";
          break;
        }
        notes = `The journey planner stopped: ${safeMessage(error)}`;
        status = "partial";
        break;
      }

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
          stopLoop = true;
          break;
        }
        const performed = await perform(page, safe, action, snap, opts.account, opts.pinnedHost);
        actionsDone += 1;
        const problem = performed.problem || performed.skipped;
        const shot = performed.meaningful || problem || performed.hardStop || performed.blocked
          ? await capture(`${opts.useCase.id} ${performed.label}`, Boolean(performed.hardStop || performed.blocked || performed.problem))
          : null;
        push({
          action: action.type,
          target: performed.label,
          note: performed.note,
          url: page.url(),
          screenshotId: shot,
          problem,
        });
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
        const afterSnap = await snapshotPage(page);
        const after = classifyPage(performed.status, afterSnap.title, afterSnap.bodyText);
        if (after.kind === "blocked") {
          status = "blocked";
          notes = after.reason;
          steps[steps.length - 1].problem = after.reason;
          stopLoop = true;
          break;
        }
        if (after.kind === "http_error" && (after.status === 404 || after.status === 410 || after.status >= 500)) {
          status = "failed";
          notes = `Stopped because ${page.url()} returned ${after.reason}.`;
          steps[steps.length - 1].problem = after.reason;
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

    if (!notes) {
      notes = actionsDone >= opts.maxSteps
        ? "Stopped at the step cap before the task was clearly finished. Counted as partial, not as a failure."
        : "The journey ended before the expected outcome was confirmed.";
      status = "partial";
    }
    return finish(opts.useCase.id, status, notes, steps, page.url());
  } finally {
    await safe.context.close().catch(() => {});
  }
}

function finish(useCaseId: string, status: TaskStatus, notes: string, steps: JourneyStep[], finalUrl: string): JourneyOutcome {
  return { useCaseId, status, notes, steps, finalUrl };
}

async function perform(
  page: Page,
  safe: SafeContext,
  action: ActionBatch["actions"][number],
  snap: PageSnap,
  account: TestAccount | null,
  pinnedHost: string,
): Promise<PerformResult> {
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
    return { label: element?.name || action.type, note: verdict.reason, problem: null, meaningful: true, status: null, hardStop: verdict, blocked: null, skipped: null };
  }
  if (verdict.decision === "block") {
    return { label: element?.name || action.type, note: verdict.reason, problem: null, meaningful: true, status: null, hardStop: null, blocked: verdict.reason, skipped: null };
  }
  if (verdict.decision === "skip") {
    return { label: element?.name || action.type, note: verdict.reason, problem: null, meaningful: false, status: null, hardStop: null, blocked: null, skipped: verdict.reason };
  }

  if (action.type === "scroll") {
    await page.mouse.wheel(0, 720);
    await humanPause(page);
    return { label: "Scrolled the page", note: action.reason || "Scrolled to see more of the page.", problem: null, meaningful: false, status: null, hardStop: null, blocked: null, skipped: null };
  }
  if (action.type === "wait") {
    await page.waitForTimeout(800);
    return { label: "Waited", note: action.reason || "Waited for the page.", problem: null, meaningful: false, status: null, hardStop: null, blocked: null, skipped: null };
  }
  if (action.type === "press") {
    const before = safe.blockedRequests.length;
    await page.keyboard.press(action.key || "Enter");
    await page.waitForLoadState("domcontentloaded", { timeout: 8_000 }).catch(() => {});
    await humanPause(page);
    const blocked = boundaryFromRequests(safe.blockedRequests.slice(before));
    return { label: `Pressed ${action.key || "Enter"}`, note: action.reason || `Pressed ${action.key || "Enter"}.`, problem: null, meaningful: true, status: null, hardStop: blocked, blocked: null, skipped: null };
  }
  if (action.type === "navigate") {
    if (!action.url) {
      return { label: "Navigate", note: "No URL was provided.", problem: "The planner did not give a URL.", meaningful: false, status: null, hardStop: null, blocked: null, skipped: null };
    }
    const before = safe.blockedRequests.length;
    const opened = await gotoWithRetry(page, action.url, 2);
    await humanPause(page);
    const blocked = boundaryFromRequests(safe.blockedRequests.slice(before));
    return {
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
    return { label: element.name || element.id, note: action.reason || "", problem: "That control was no longer on the page.", meaningful: false, status: null, hardStop: null, blocked: null, skipped: null };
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
      await locator.click({ timeout: 8_000 });
    } else if (action.type === "type") {
      await locator.click({ timeout: 5_000 });
      await typeInto(page, locator, typedValue);
    } else if (action.type === "select") {
      const choice = action.text || "";
      await locator.selectOption({ label: choice }).catch(async () => {
        await locator.selectOption(choice);
      });
    }
    await page.waitForLoadState("domcontentloaded", { timeout: 8_000 }).catch(() => {});
    await humanPause(page);
  } catch (error) {
    const blocked = boundaryFromRequests(safe.blockedRequests.slice(before));
    if (blocked) {
      return { label: element.name || element.id, note: blocked.reason, problem: null, meaningful: true, status, hardStop: blocked, blocked: null, skipped: null };
    }
    return { label: element.name || element.id, note: action.reason || "", problem: safeMessage(error), meaningful: true, status, hardStop: null, blocked: null, skipped: null };
  } finally {
    page.off("response", onResponse);
  }

  const blocked = boundaryFromRequests(safe.blockedRequests.slice(before));
  const note = action.type === "type"
    ? describeTypedValue({ name: element.name, inputType: element.type, text: action.text || "", usedTestAccount: substitution !== null })
    : action.reason || `${action.type} ${element.name || element.id}`;
  return { label: element.name || element.id, note, problem: null, meaningful: true, status, hardStop: blocked, blocked: null, skipped: null };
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
