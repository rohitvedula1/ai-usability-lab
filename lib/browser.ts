// Desktop Chromium that behaves like a normal browser session, with the
// safety checks still enforced on every request: public hosts only, stay on
// the target site for navigation, and refuse payment / personal-data posts.
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { assessRequest } from "./boundary.ts";
import { hostIsPublic } from "./safety.ts";

export const VIEWPORT = { width: 1440, height: 900 };

const BOT_WALL = [
  /just a moment/i,
  /attention required/i,
  /verify you are human/i,
  /verify you.?re a human/i,
  /are you a robot/i,
  /checking your browser/i,
  /pardon our interruption/i,
  /cf-browser-verification/i,
  /enable javascript and cookies to continue/i,
];

export function browserLocale(): string {
  return process.env.BROWSER_LOCALE || "en-IN";
}

export function browserTimezone(): string {
  return process.env.BROWSER_TIMEZONE || "Asia/Kolkata";
}

export function classifyPage(
  httpStatus: number | null,
  title: string,
  bodyText: string,
): { kind: "ok" } | { kind: "blocked"; reason: string } | { kind: "http_error"; status: number; reason: string } {
  const probe = `${title}\n${bodyText.slice(0, 800)}`;
  if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429) {
    return {
      kind: "blocked",
      reason: `The site answered HTTP ${httpStatus} instead of the page. This usually means automated access was refused. No findings were invented.`,
    };
  }
  if (BOT_WALL.some((pattern) => pattern.test(probe)) || (/captcha/i.test(probe) && bodyText.length < 900)) {
    return {
      kind: "blocked",
      reason: "The site showed a bot-protection or captcha page. Captchas are not solved, and no findings were invented.",
    };
  }
  if (httpStatus !== null && httpStatus >= 400) {
    return { kind: "http_error", status: httpStatus, reason: `HTTP ${httpStatus}` };
  }
  return { kind: "ok" };
}

export async function launchBrowser(): Promise<Browser> {
  const args = ["--disable-blink-features=AutomationControlled", "--disable-dev-shm-usage"];
  if (process.env.CHROMIUM_NO_SANDBOX === "1" || process.env.DOCKER === "1") args.push("--no-sandbox");
  return chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args,
  });
}

const userAgents = new WeakMap<Browser, Promise<string>>();

export function chromeUserAgent(browser: Browser): Promise<string> {
  let pending = userAgents.get(browser);
  if (!pending) {
    pending = (async () => {
      const context = await browser.newContext();
      const page = await context.newPage();
      const ua = await page.evaluate(() => navigator.userAgent);
      await context.close();
      return ua.replace("HeadlessChrome/", "Chrome/");
    })();
    userAgents.set(browser, pending);
  }
  return pending;
}

export interface SafeContext {
  context: BrowserContext;
  blockedRequests: string[];
  userAgent: string;
}

export async function newSafeContext(browser: Browser, pinnedHost: string): Promise<SafeContext> {
  const locale = browserLocale();
  const userAgent = await chromeUserAgent(browser);
  const context = await browser.newContext({
    viewport: VIEWPORT,
    userAgent,
    locale,
    timezoneId: browserTimezone(),
    acceptDownloads: false,
    serviceWorkers: "block",
    javaScriptEnabled: true,
    colorScheme: "light",
    extraHTTPHeaders: { "Accept-Language": `${locale},en;q=0.9` },
  });
  context.setDefaultTimeout(10_000);
  context.setDefaultNavigationTimeout(25_000);
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => undefined });
  });

  const blockedRequests: string[] = [];
  await context.route("**/*", async (route) => {
    const req = route.request();
    let url: URL;
    try {
      url = new URL(req.url());
    } catch {
      blockedRequests.push("unparseable URL");
      return route.abort();
    }
    if (url.protocol === "about:" || url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    let isNavigation = false;
    try {
      isNavigation = req.isNavigationRequest() && req.frame() === req.frame().page().mainFrame();
    } catch {
      isNavigation = false;
    }
    const verdict = assessRequest({
      method: req.method(),
      url: req.url(),
      postData: req.postData(),
      isNavigation,
      pinnedHost,
    });
    if (!verdict.allow) {
      blockedRequests.push(verdict.reason || `${req.method()} blocked`);
      return route.abort();
    }
    try {
      if (!(await hostIsPublic(url.hostname))) {
        blockedRequests.push(`private address ${url.hostname}`);
        return route.abort();
      }
    } catch {
      blockedRequests.push(`could not check ${url.hostname}`);
      return route.abort();
    }
    return route.continue();
  });

  return { context, blockedRequests, userAgent };
}

export async function humanPause(page: Page) {
  if (process.env.BROWSER_PACING === "0") return;
  const base = Number(process.env.BROWSER_PACING_MS ?? "450");
  if (!Number.isFinite(base) || base <= 0) return;
  await page.waitForTimeout(base + Math.floor(Math.random() * base));
}

function isTransientMessage(message: string): boolean {
  return /timeout|net::|ECONN|ENOTFOUND|EAI_AGAIN|aborted|socket hang up/i.test(message);
}

export async function gotoWithRetry(page: Page, url: string, attempts = 3): Promise<{ status: number | null; error: string | null }> {
  let last = "The page did not load.";
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25_000 });
      const status = response?.status() ?? null;
      if (status && [408, 425, 429, 500, 502, 503, 504].includes(status) && attempt < attempts - 1) {
        await page.waitForTimeout(700 * (attempt + 1));
        continue;
      }
      await page.waitForLoadState("load", { timeout: 8_000 }).catch(() => {});
      return { status, error: null };
    } catch (error) {
      last = (error as Error).message.split("\n")[0];
      if (!isTransientMessage(last) || attempt === attempts - 1) return { status: null, error: last };
      await page.waitForTimeout(700 * (attempt + 1));
    }
  }
  return { status: null, error: last };
}

const COOKIE_SELECTORS = [
  "#onetrust-accept-btn-handler",
  "#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll",
  "#truste-consent-button",
  ".cc-allow",
  ".cc-dismiss",
];

export async function dismissOverlays(page: Page): Promise<string[]> {
  const notes: string[] = [];
  const clickIfVisible = async (locator: ReturnType<Page["locator"]>, label: string) => {
    if (await locator.isVisible({ timeout: 250 }).catch(() => false)) {
      await locator.click({ timeout: 2000 }).catch(() => {});
      notes.push(label);
      return true;
    }
    return false;
  };
  for (const selector of COOKIE_SELECTORS) {
    await clickIfVisible(page.locator(selector).first(), "Dismissed a cookie banner");
  }
  const banner = page.locator('[id*="cookie" i], [class*="cookie" i], [id*="consent" i], [id*="onetrust" i]').first();
  const bannerVisible = await banner.isVisible({ timeout: 250 }).catch(() => false);
  if (bannerVisible) {
    const accept = page.getByRole("button", { name: /accept all|allow all|accept cookies|agree and continue|i agree/i }).first();
    await clickIfVisible(accept, "Dismissed a cookie banner");
  }
  const dialogs = page.getByRole("dialog");
  const count = Math.min(await dialogs.count().catch(() => 0), 2);
  for (let i = 0; i < count; i++) {
    const dialog = dialogs.nth(i);
    const text = (await dialog.innerText({ timeout: 500 }).catch(() => "")).slice(0, 400);
    if (/captcha|card number|payment/i.test(text)) continue;
    if (!/cookie|consent|newsletter|subscribe|updates|privacy/i.test(text)) continue;
    const close = dialog.getByRole("button", { name: /^(close|dismiss|no thanks|not now|maybe later)$/i }).first();
    await clickIfVisible(close, "Closed an overlay");
  }
  return notes;
}

export interface ElementSnap {
  id: string;
  tag: string;
  role: string;
  type: string;
  name: string;
  href: string;
  inView: boolean;
  formText: string;
}

export interface PageSnap {
  url: string;
  title: string;
  headings: string[];
  bodyText: string;
  elements: ElementSnap[];
}

export async function snapshotPage(page: Page): Promise<PageSnap> {
  const data = await page.evaluate(() => {
    const clean = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
    const visible = (el: Element) => {
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) < 0.05) return false;
      const rect = (el as HTMLElement).getBoundingClientRect();
      return rect.width > 2 && rect.height > 2;
    };
    document.querySelectorAll("[data-aul-id]").forEach((el) => el.removeAttribute("data-aul-id"));
    const nodes = Array.from(document.querySelectorAll('a[href], button, input, select, textarea, [role="button"], [role="link"], [role="searchbox"], [role="tab"], [role="combobox"]'));
    const elements: {
      id: string;
      tag: string;
      role: string;
      type: string;
      name: string;
      href: string;
      inView: boolean;
      formText: string;
    }[] = [];
    let n = 0;
    for (const el of nodes) {
      if (!visible(el)) continue;
      const tag = el.tagName.toLowerCase();
      const type = (el.getAttribute("type") || "").toLowerCase();
      if (type === "hidden") continue;
      const id = `e${++n}`;
      el.setAttribute("data-aul-id", id);
      const labelledBy = el.getAttribute("aria-labelledby");
      const labelled = labelledBy
        ? labelledBy
            .split(/\s+/)
            .map((bit) => document.getElementById(bit)?.textContent || "")
            .join(" ")
        : "";
      const input = el as HTMLInputElement;
      const name = clean(
        el.getAttribute("aria-label") ||
          labelled ||
          (tag === "input" || tag === "textarea" || tag === "select" ? input.placeholder || input.name : "") ||
          el.textContent ||
          el.getAttribute("title") ||
          "",
      ).slice(0, 140);
      if (!name && !el.getAttribute("href")) continue;
      const rect = (el as HTMLElement).getBoundingClientRect();
      const form = el.closest("form");
      elements.push({
        id,
        tag,
        role: el.getAttribute("role") || (type === "search" ? "searchbox" : ""),
        type,
        name,
        href: tag === "a" ? (el as HTMLAnchorElement).href : "",
        inView: rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth,
        formText: clean(form?.innerText || "").slice(0, 180),
      });
      if (elements.length >= 70) break;
    }
    elements.sort((a, b) => Number(b.inView) - Number(a.inView));
    const headings = Array.from(document.querySelectorAll("h1,h2,h3"))
      .filter(visible)
      .map((heading) => clean(heading.textContent))
      .filter((text) => text.length > 1)
      .slice(0, 25);
    return {
      title: document.title,
      headings,
      bodyText: clean(document.body?.innerText || "").slice(0, 5000),
      elements,
    };
  });
  return { url: page.url(), ...data };
}

export async function shoot(page: Page): Promise<Buffer> {
  try {
    return await page.screenshot({ type: "jpeg", quality: 58, animations: "disabled" });
  } catch {
    return Buffer.alloc(0);
  }
}
