// Desktop Chromium that behaves like a normal browser session, with the
// safety checks still enforced on every request: public hosts only, stay on
// the target site for navigation, and refuse payment / personal-data posts.
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { assessRequest } from "./boundary.ts";
import { coverPlaceholder, upstreamImageUrl } from "./evidence.ts";
import { hostIsPublic } from "./safety.ts";
import { sameSite } from "./site.ts";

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
  "#CybotCookiebotDialogBodyButtonAccept",
  "#truste-consent-button",
  ".cc-allow",
  ".cc-dismiss",
  "[data-testid*='cookie' i] button",
  "[aria-label*='cookie' i] button",
];

/** Click an accept/agree control that sits in a cookie, consent, or fixed banner, including open shadow roots. */
function dismissInDocument(): string {
  const accept = /accept all|allow all|accept cookies|agree and continue|i agree|^agree$|^got it$|^accept$|consent/i;
  const cookieish = /cookie|consent|gdpr|privacy|onetrust|cookiebot/i;
  const collect = (root: ParentNode, into: Element[]) => {
    const nodes = root.querySelectorAll("button, [role='button'], a, input[type='button'], input[type='submit']");
    for (const node of nodes) {
      into.push(node);
      const shadow = (node as HTMLElement).shadowRoot;
      if (shadow) collect(shadow, into);
    }
    const hosts = root.querySelectorAll("*");
    for (const host of hosts) {
      const shadow = (host as HTMLElement).shadowRoot;
      if (shadow) collect(shadow, into);
    }
  };
  const buttons: Element[] = [];
  collect(document, buttons);
  const seen = new Set<Element>();
  for (const el of buttons) {
    if (seen.has(el)) continue;
    seen.add(el);
    const text = ((el.textContent || el.getAttribute("aria-label") || (el as HTMLInputElement).value || "") as string).replace(/\s+/g, " ").trim();
    if (!accept.test(text)) continue;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) < 0.05) continue;
    const rect = (el as HTMLElement).getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    let node: Element | null = el;
    let inBanner = false;
    let fixed = style.position === "fixed" || style.position === "sticky";
    while (node) {
      const idClass = `${node.id} ${node.getAttribute("class") || ""} ${node.getAttribute("aria-label") || ""}`;
      if (cookieish.test(idClass) || node.getAttribute("role") === "dialog") inBanner = true;
      const position = getComputedStyle(node).position;
      if (position === "fixed" || position === "sticky") fixed = true;
      node = node.parentElement;
    }
    const lowOnPage = rect.top > window.innerHeight * 0.45;
    if (!inBanner && !fixed && !lowOnPage) continue;
    if (!inBanner && !cookieish.test(document.body?.innerText?.slice(0, 1200) || "")) continue;
    (el as HTMLElement).click();
    return text.slice(0, 80);
  }
  return "";
}

/** Close a guest sign-in dialog so the journey can continue. Returns true when one was open. */
export async function dismissSignIn(page: Page): Promise<boolean> {
  const open = await page.getByText(/welcome back|continue with otp|sign in with google|sign in with email/i).first().isVisible().catch(() => false);
  if (!open) return false;
  const close = page.locator("button[aria-label*='close' i], [aria-label='Close'], button").filter({ hasText: /^[×✕xX]$/ }).first();
  if (await close.isVisible({ timeout: 400 }).catch(() => false)) {
    await close.click({ timeout: 1500 }).catch(() => {});
  } else {
    await page.keyboard.press("Escape").catch(() => {});
  }
  return true;
}

export async function dismissOverlays(page: Page): Promise<string[]> {
  const notes: string[] = [];
  const clickSelector = async (selector: string) => {
    const locator = page.locator(selector).first();
    if (await locator.isVisible({ timeout: 200 }).catch(() => false)) {
      await locator.click({ timeout: 1500 }).catch(() => {});
      notes.push("Dismissed a cookie banner");
    }
  };
  for (let pass = 0; pass < 2; pass++) {
    if (pass === 1) await page.waitForTimeout(700);
    for (const selector of COOKIE_SELECTORS) await clickSelector(selector);
    const frames = page.frames();
    for (const frame of frames) {
      const label = await frame.evaluate(dismissInDocument).catch(() => "");
      if (label) notes.push(`Dismissed “${label}”`);
    }
    const dialogs = page.getByRole("dialog");
    const count = Math.min(await dialogs.count().catch(() => 0), 3);
    for (let i = 0; i < count; i++) {
      const dialog = dialogs.nth(i);
      const text = (await dialog.innerText({ timeout: 400 }).catch(() => "")).slice(0, 500);
      if (/captcha|card number|payment/i.test(text)) continue;
      if (!/cookie|consent|newsletter|subscribe|privacy|we use/i.test(text)) continue;
      const button = dialog.getByRole("button", { name: /accept all|allow all|accept|agree|got it|close|dismiss|no thanks|not now/i }).first();
      if (await button.isVisible({ timeout: 200 }).catch(() => false)) {
        await button.click({ timeout: 1500 }).catch(() => {});
        notes.push("Dismissed a consent dialog");
      }
    }
    if (notes.length) break;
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
  /** Alt text and aria-labels from images. innerText does not include these. */
  imageAlts: string[];
  /** Visible covers whose file is a placeholder even when the alt is a normal title. */
  placeholderCovers: string[];
  /** The h1, used as the product title line. */
  productTitle: string;
  /** The Product Details block, which can sit below the first screen. */
  productDetails: string;
  /** Language from the page's embedded product JSON, when it names one language. */
  embeddedLanguage: string;
  /** Priced cards actually in the viewport. */
  visibleCards: string[];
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
    const imageNodes = Array.from(document.querySelectorAll("img")).map((img) => {
      const rect = img.getBoundingClientRect();
      const inView = rect.bottom > 0 && rect.top < window.innerHeight && rect.width > 24 && rect.height > 24;
      return {
        alt: clean(img.getAttribute("alt") || img.getAttribute("aria-label") || img.getAttribute("title")),
        src: (() => {
          const raw = img.currentSrc || img.getAttribute("src") || "";
          try {
            return decodeURIComponent(raw);
          } catch {
            return raw;
          }
        })(),
        inView,
      };
    });
    const imageAlts = imageNodes
      .filter((img) => img.alt.length > 2)
      .sort((a, b) => Number(b.inView) - Number(a.inView))
      .map((img) => img.alt)
      .slice(0, 80);
    const coverImages = imageNodes
      .filter((img) => img.inView && img.src && (/^cover of\b/i.test(img.alt) || /\/api\/cover\/|\/cover\//i.test(img.src)))
      .slice(0, 16);
    const visibleCards: string[] = [];
    for (const link of Array.from(document.querySelectorAll("a"))) {
      if (!visible(link)) continue;
      const rect = link.getBoundingClientRect();
      if (rect.top >= window.innerHeight || rect.bottom <= 0 || rect.height < 36) continue;
      const visibleHeight = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0);
      if (visibleHeight < rect.height * 0.7) continue;
      const text = clean(link.innerText);
      if (text.length < 8 || text.length > 220) continue;
      if (!/[₹$€£]|\bRs\.?\s?\d/i.test(text)) continue;
      const heading = link.querySelector("h1, h2, h3");
      const headingText = clean(heading?.textContent || heading?.getAttribute("title") || "");
      const rating = (text.match(/\b\d\.\d\b/) || [])[0] || "";
      const price = (text.match(/(?:[₹$€£]|\bRs\.?\s?)[\d,.]+/) || [])[0] || "";
      const path = link instanceof HTMLAnchorElement ? link.pathname : "";
      const card = clean(`${headingText || text} ${rating} ${price} ${path}`);
      if (visibleCards.includes(card)) continue;
      visibleCards.push(card);
      if (visibleCards.length >= 24) break;
    }
    const isbn = (location.pathname.match(/97[89]\d{10}/) || [])[0] || "";
    const payload = Array.from(document.scripts)
      .map((script) => script.textContent || "")
      .join("\n")
      .replace(/\\"/g, '"');
    let embeddedLanguage = "";
    const found = new Set<string>();
    for (const match of payload.matchAll(/"language"\s*:\s*"([A-Za-z]+)"/gi)) {
      const around = payload.slice(Math.max(0, match.index - 4000), match.index + 400);
      if (isbn && !around.includes(isbn)) continue;
      found.add(match[1]);
    }
    if (found.size === 1) embeddedLanguage = [...found][0];
    const productTitle = clean(document.querySelector("h1")?.textContent || "");
    let productDetails = "";
    for (const heading of Array.from(document.querySelectorAll("h2, h3, h4, strong"))) {
      if (!/^(product|book) details$/i.test(clean(heading.textContent))) continue;
      productDetails = clean(heading.parentElement?.innerText || "").slice(0, 1500);
      break;
    }
    const quantityNotes: string[] = [];
    for (const input of Array.from(document.querySelectorAll("input"))) {
      const value = (input.value || "").trim();
      if (!/^[1-9]\d*$/.test(value)) continue;
      const around = `${input.getAttribute("aria-label") || ""} ${input.className} ${input.type}`;
      const inCart = input.closest("[class*='qty' i], [class*='stepper' i], [class*='cart' i]");
      if (input.type === "number" || /qty|quantity|step|cart/i.test(around) || inCart) quantityNotes.push(`qty ${value}`);
    }
    for (const link of Array.from(document.querySelectorAll('a[href*="/cart"]'))) {
      const badge = clean(link.textContent);
      if (/^[1-9]\d*$/.test(badge)) quantityNotes.push(`cart badge ${badge}`);
    }
    return {
      title: document.title,
      headings,
      bodyText: clean(`${document.body?.innerText || ""}\n${quantityNotes.join(" ")}`).slice(0, 5000),
      elements,
      imageAlts,
      productTitle,
      productDetails,
      embeddedLanguage,
      visibleCards,
      coverImages,
    };
  });
  const placeholderCovers = await placeholderCoverLabels(page, data.coverImages);
  const { coverImages: _covers, ...rest } = data;
  return { url: page.url(), ...rest, placeholderCovers };
}

const coverTypes = new WeakMap<Page, Map<string, boolean>>();

async function placeholderCoverLabels(page: Page, covers: { alt: string; src: string }[]): Promise<string[]> {
  const cache = coverTypes.get(page) || new Map<string, boolean>();
  coverTypes.set(page, cache);
  const labels: string[] = [];
  await Promise.all(
    covers.map(async (cover) => {
      const upstream = upstreamImageUrl(cover.src, page.url());
      if (!upstream || !sameSite(upstream, page.url())) return;
      if (coverPlaceholder(cover.src, "", page.url()) || /no image available/i.test(cover.alt)) {
        labels.push(cover.alt || "No Image Available");
        return;
      }
      let missing = cache.get(upstream);
      if (missing === undefined) {
        missing = false;
        try {
          const host = new URL(upstream).hostname;
          if (await hostIsPublic(host)) {
            const response = await page.request.fetch(upstream, { timeout: 8_000 });
            const bytes = Buffer.from(await response.body());
            missing = coverPlaceholder(upstream, response.headers()["content-type"] || "", page.url(), {
              magic: bytes.subarray(0, 6).toString("ascii"),
              length: bytes.length,
            });
          }
        } catch {
          missing = false;
        }
        cache.set(upstream, missing);
      }
      if (missing) labels.push(cover.alt || "No Image Available");
    }),
  );
  return labels;
}

export async function shoot(page: Page): Promise<Buffer> {
  try {
    return await page.screenshot({ type: "jpeg", quality: 58, animations: "disabled" });
  } catch {
    return Buffer.alloc(0);
  }
}
