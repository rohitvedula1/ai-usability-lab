// Desktop Chromium that behaves like a normal browser session, with the
// safety checks still enforced on every request: public hosts only, stay on
// the target site for navigation, and refuse payment / personal-data posts.
import { createHash } from "node:crypto";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { assessRequest } from "./boundary.ts";
import { COVER_BYTE_CAP, COVER_PROBE_MS, PAYLOAD_BYTE_CAP, applyPlaceholderCovers, cardNeedsLanguage, coverBytesLookPlaceholder, coverPlaceholder, coverProbePlan, languageFromEmbedded, payloadReadPlan, upstreamImageUrl } from "./evidence.ts";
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

export const PAGE_LOAD_ATTEMPTS = 2;
export const PAGE_LOAD_TIMEOUT_MS = 20_000;

export async function gotoWithRetry(page: Page, url: string, attempts = PAGE_LOAD_ATTEMPTS): Promise<{ status: number | null; error: string | null }> {
  let last = "The page did not load.";
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: PAGE_LOAD_TIMEOUT_MS });
      const status = response?.status() ?? null;
      if (status && [408, 425, 429, 500, 502, 503, 504].includes(status) && attempt < attempts - 1) {
        await page.waitForTimeout(700 * (attempt + 1));
        continue;
      }
      await page.waitForLoadState("load", { timeout: 5_000 }).catch(() => {});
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
  /** Visible covers whose file is a placeholder even when the alt is a normal title. On a product page this is only the main cover. */
  placeholderCovers: string[];
  /** Placeholder covers in a related-books row, not the main product image. */
  relatedPlaceholders: string[];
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
    const paintedText = (el: HTMLElement) => {
      const box = el.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) return "";
      const kept = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const value = node.textContent || "";
        const re = /\S+/g;
        let match;
        while ((match = re.exec(value))) {
          const range = document.createRange();
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          const rect = range.getBoundingClientRect();
          const inside = rect.width > 0 && rect.height > 0 && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1 && rect.left >= box.left - 1 && rect.right <= box.right + 1 && rect.bottom <= window.innerHeight + 1 && rect.top >= -1;
          if (inside) kept.push(match[0]);
        }
      }
      return clean(kept.join(" "));
    };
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
      const headingName = clean(el.querySelector("h1, h2, h3")?.textContent || "");
      const name = (headingName.length > 2
        ? headingName
        : clean(
            el.getAttribute("aria-label") ||
              labelled ||
              (tag === "input" || tag === "textarea" || tag === "select" ? input.placeholder || input.name : "") ||
              el.textContent ||
              el.getAttribute("title") ||
              "",
          )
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
    const productPage = /\/book\/|\/product\//i.test(location.pathname);
    const moreHeading = Array.from(document.querySelectorAll("h2, h3")).find((heading) => /more books|related books|you may also|similar books/i.test(heading.textContent || ""));
    const moreTop = moreHeading ? moreHeading.getBoundingClientRect().top : Number.POSITIVE_INFINITY;
    const imageNodes = Array.from(document.querySelectorAll("img")).map((img) => {
      const rect = img.getBoundingClientRect();
      const shown = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0);
      const inView = shown >= 16 && rect.width > 24 && rect.left < window.innerWidth && rect.right > 0;
      const role = !productPage ? "card" : rect.height >= 120 && rect.top + rect.height / 2 < moreTop ? "main" : "related";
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
        shown,
        broken: img.complete && img.naturalWidth === 0,
        role,
      };
    });
    const imageAlts = imageNodes
      .filter((img) => img.alt.length > 2)
      .sort((a, b) => Number(b.inView) - Number(a.inView))
      .map((img) => img.alt)
      .slice(0, 80);
    const coverImages = imageNodes
      .filter((img) => img.inView && img.src && (/^cover of\b/i.test(img.alt) || /\/api\/cover\/|\/cover\//i.test(img.src)))
      .sort((a, b) => b.shown - a.shown)
      .filter((img, index, all) => all.findIndex((other) => other.src === img.src) === index)
      .slice(0, 40);
    const fullyIn = (rect: DOMRect) => rect.top >= -1 && rect.left >= -1 && rect.bottom <= window.innerHeight + 1 && rect.right <= window.innerWidth + 1 && rect.width > 8 && rect.height > 8;
    const visibleCards: string[] = [];
    let visiblePlaceholder = false;
    for (const node of Array.from(document.querySelectorAll("body *"))) {
      const label = (node.textContent || "").replace(/\s+/g, " ").trim();
      if (label.length > 40 || !/^no image( available)?$/i.test(label)) continue;
      const rect = node.getBoundingClientRect();
      const shown = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0);
      if (shown >= 8 && rect.left < window.innerWidth && rect.right > 0) visiblePlaceholder = true;
    }
    for (const link of Array.from(document.querySelectorAll("a"))) {
      if (!(link instanceof HTMLAnchorElement)) continue;
      const heading = link.querySelector("h1, h2, h3");
      const image = link.querySelector("img");
      const imageBox = image?.getBoundingClientRect();
      const imageShown = imageBox ? Math.min(imageBox.bottom, window.innerHeight) - Math.max(imageBox.top, 0) : 0;
      const imageVisible = Boolean(imageBox && imageShown >= 16 && imageBox.left < window.innerWidth && imageBox.right > 0);
      const headingBox = heading?.getBoundingClientRect();
      if (!imageVisible && !(headingBox && fullyIn(headingBox))) continue;
      const priceEl = link.querySelector("[class*='price' i]");
      const priceBox = priceEl?.getBoundingClientRect();
      const price = priceBox && fullyIn(priceBox) ? clean(priceEl?.textContent || "") : "";
      if (!price && !imageVisible) continue;
      const headingVisible = Boolean(headingBox && fullyIn(headingBox));
      const headingText = heading instanceof HTMLElement && headingVisible ? paintedText(heading) : "";
      const ratingEl = link.querySelector("[aria-label*='rating' i], [class*='rating' i]");
      const ratingBox = ratingEl?.getBoundingClientRect();
      const rating = ratingBox && fullyIn(ratingBox) ? ((ratingEl?.getAttribute("aria-label") || ratingEl?.textContent || "").match(/\d\.\d/) || [])[0] || "" : "";
      const path = link.pathname;
      const missingNode = Array.from(link.querySelectorAll("*")).find((node) => /^no image( available)?$/i.test((node.textContent || "").replace(/\s+/g, " ").trim()));
      const missingBox = missingNode?.getBoundingClientRect();
      const missingWords = missingBox && fullyIn(missingBox) ? "No Image Available" : "";
      const card = clean(`${headingText} ${rating} ${price} ${missingWords} [[${path} ${heading?.getAttribute("title") || ""} ${image?.getAttribute("alt") || ""}]]`);
      if (visibleCards.includes(card)) continue;
      visibleCards.push(card);
    }
    if (visibleCards.length > 40) {
      const readable = visibleCards.filter((card) => card.replace(/\s*\[\[[\s\S]*$/, "").trim().length > 2);
      const hidden = visibleCards.filter((card) => !readable.includes(card));
      visibleCards.length = 0;
      visibleCards.push(...readable.slice(0, 40), ...hidden.slice(0, Math.max(0, 40 - Math.min(40, readable.length))));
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
      bodyText: clean(`${document.body?.innerText || ""}\n${quantityNotes.join(" ")}${visiblePlaceholder ? "\nNo Image Available" : ""}`).slice(0, 5000),
      elements,
      imageAlts,
      productTitle,
      productDetails,
      embeddedLanguage,
      visibleCards,
      coverImages,
    };
  });
  const covers = await placeholderCoverLabels(page, data.coverImages);
  const visibleCards = applyPlaceholderCovers(await annotateIsbnLanguages(page, data.visibleCards), covers.srcs, [...covers.main, ...covers.related]);
  const { coverImages: _covers, visibleCards: _cards, ...rest } = data;
  return { url: page.url(), ...rest, visibleCards, placeholderCovers: covers.main, relatedPlaceholders: covers.related };
}

const coverTypes = new WeakMap<Page, Map<string, boolean>>();

async function placeholderCoverLabels(page: Page, covers: { alt: string; src: string; role: string; broken?: boolean }[]): Promise<{ main: string[]; related: string[]; srcs: string[] }> {
  const cache = coverTypes.get(page) || new Map<string, boolean>();
  coverTypes.set(page, cache);
  const main: string[] = [];
  const related: string[] = [];
  const srcs: string[] = [];
  const queue = covers;
  for (let index = 0; index < queue.length; index += 4) {
    await Promise.all(
      queue.slice(index, index + 4).map(async (cover) => {
        const upstream = upstreamImageUrl(cover.src, page.url());
        const probed = Boolean(upstream && sameSite(upstream, page.url()) && (await coverIsPlaceholder(page, cache, upstream, cover.src)));
        const missing = probed || (await paintedPlaceholder(page, cover.src));
        if (!missing && !/no image available/i.test(cover.alt)) return;
        const label = cover.alt || "No Image Available";
        srcs.push(cover.src);
        if (cover.role === "related") related.push(label);
        else main.push(label);
      }),
    );
  }
  return { main, related, srcs };
}

async function coverIsPlaceholder(page: Page, cache: Map<string, boolean>, upstream: string, displayed = ""): Promise<boolean> {
  const known = cache.get(upstream);
  if (known !== undefined) return known;
  let missing = false;
  try {
    const host = new URL(upstream).hostname;
    if (await hostIsPublic(host)) {
      missing = await probeCoverUrl(page, upstream);
      if (!missing && displayed && displayed !== upstream) missing = await probeCoverUrl(page, displayed);
    }
  } catch {
    missing = false;
  }
  cache.set(upstream, missing);
  return missing;
}

/** Same rule as placeholderIconSample: a red B on a pale field, not a pale real cover. */
async function paintedPlaceholder(page: Page, src: string): Promise<boolean> {
  return page
    .evaluate((wanted) => {
      const img = Array.from(document.images).find((item) => {
        let current = item.currentSrc || item.src || "";
        try {
          current = decodeURIComponent(current);
        } catch {
          /* keep the raw src */
        }
        const isbn = (wanted.match(/97[89]\d{10}/) || [])[0] || "";
        return current === wanted || (isbn.length > 0 && current.includes(isbn));
      });
      if (!img || !img.complete || img.naturalWidth < 8) return false;
      const canvas = document.createElement("canvas");
      const width = 24;
      const height = 32;
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) return false;
      try {
        context.drawImage(img, 0, 0, width, height);
      } catch {
        return false;
      }
      const pixels = context.getImageData(0, 0, width, height).data;
      let pale = 0;
      const reds = [];
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const index = (y * width + x) * 4;
          const red = pixels[index];
          const green = pixels[index + 1];
          const blue = pixels[index + 2];
          if (red > 210 && green > 200 && blue > 185) pale += 1;
          if (red > 160 && green < 110 && blue < 110 && red - green > 70) reds.push([x, y]);
        }
      }
      if (pale / (width * height) < 0.55 || reds.length < 8) return false;
      const xs = reds.map((point) => point[0]);
      const ys = reds.map((point) => point[1]);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      return maxX - minX <= 12 && maxY - minY <= 14 && minX >= 3 && maxX <= 21 && minY >= 3 && maxY <= 24;
    }, src)
    .catch(() => false);
}

async function probeCoverUrl(page: Page, url: string): Promise<boolean> {
  const head = await page.request.fetch(url, { method: "HEAD", timeout: COVER_PROBE_MS }).catch(() => null);
  const type = head && head.status() < 400 ? head.headers()["content-type"] || "" : "";
  const length = Number(head?.headers()["content-length"] || 0);
  if (coverBytesLookPlaceholder({ contentType: type, length })) return true;
  if (head && head.status() < 400 && length > 8_000) return false;
  const small = length > 0 && length <= 8_000;
  const response = await page.request.fetch(url, { timeout: COVER_PROBE_MS, headers: small ? {} : { Range: "bytes=0-15" } }).catch(() => null);
  if (!response || response.status() >= 400) return false;
  const bytes = Buffer.from(await response.body()).subarray(0, small ? 8_000 : 16);
  return bodyLooksPlaceholder(url, response.headers(), bytes, type);
}

function bodyLooksPlaceholder(url: string, headers: Record<string, string>, bytes: Buffer, fallbackType = ""): boolean {
  const type = headers["content-type"] || fallbackType;
  const length = Number(headers["content-length"] || (headers["content-range"] || "").split("/")[1] || bytes.length || 0);
  const magic = bytes.subarray(0, 16).toString("ascii");
  const sha256 = bytes.length > 0 && bytes.length <= 8_000 ? createHash("sha256").update(bytes).digest("hex") : "";
  if (coverBytesLookPlaceholder({ contentType: type, length, magic, sha256 })) return true;
  return coverProbePlan(url, type, length) === "placeholder" || coverPlaceholder(url, type, undefined, { magic, length: length > COVER_BYTE_CAP ? 0 : length });
}

const isbnLanguages = new WeakMap<Page, Map<string, string>>();

async function annotateIsbnLanguages(page: Page, cards: string[]): Promise<string[]> {
  if (!/search-books|\/search\b/i.test(page.url())) return cards;
  const cache = isbnLanguages.get(page) || new Map<string, string>();
  isbnLanguages.set(page, cache);
  const needed = [...new Set(cards.map(cardNeedsLanguage).filter((isbn): isbn is string => Boolean(isbn)))].filter((isbn) => !cache.has(isbn)).slice(0, 6);
  await Promise.all(
    needed.map(async (isbn) => {
      const href = cards.map((card) => (card.match(/\/book\/[^\s\]]+/) || [])[0] || "").find((path) => path.includes(isbn));
      if (!href) return;
      try {
        const url = new URL(href, page.url()).toString();
        if (!sameSite(url, page.url()) || !(await hostIsPublic(new URL(url).hostname))) return;
        const response = await page.request.fetch(url, { timeout: 4_000 });
        const length = Number(response.headers()["content-length"] || 0);
        if (length > 400_000) return;
        const body = (await response.text()).slice(0, 200_000);
        const lang = languageFromEmbedded(body, isbn);
        if (lang) cache.set(isbn, lang);
      } catch {
        // A failed lookup can be tried again on the next snapshot.
      }
    }),
  );
  return cards.map((card) => {
    const isbn = cardNeedsLanguage(card);
    const lang = isbn ? cache.get(isbn) : "";
    return lang ? `${card} {{${lang}}}` : card;
  });
}

/** Language for one result link, used before the click so a Hindi card is not opened when an English one is visible. */
export async function languageForHref(page: Page, href: string): Promise<string> {
  const isbn = (href.match(/97[89]\d{10}/) || [])[0] || "";
  if (!isbn) return "";
  const cache = isbnLanguages.get(page) || new Map<string, string>();
  isbnLanguages.set(page, cache);
  const known = cache.get(isbn);
  if (known) return known;
  try {
    const url = new URL(href, page.url()).toString();
    if (!sameSite(url, page.url()) || !(await hostIsPublic(new URL(url).hostname))) return "";
    const response = await page.request.fetch(url, { timeout: 4_000 });
    const body = (await response.text()).slice(0, 200_000);
    const lang = languageFromEmbedded(body, isbn) || "";
    if (lang) cache.set(isbn, lang);
    return lang;
  } catch {
    return "";
  }
}

/** Product records that arrive by fetch, XHR, or an RSC payload after a client navigation. */
export function watchProductPayloads(page: Page): { read(): string } {
  const chunks: string[] = [];
  page.on("response", (response) => {
    const type = response.headers()["content-type"] || "";
    const url = response.url();
    if (response.status() >= 400) return;
    if (!/json|javascript|html|text|x-component/i.test(type)) return;
    if (!/book|product|_rsc|search|api/i.test(url)) return;
    const length = Number(response.headers()["content-length"] || 0);
    if (payloadReadPlan(length, type) === "skip") return;
    void response
      .body()
      .then((bytes) => {
        const body = bytes.subarray(0, PAYLOAD_BYTE_CAP).toString("utf8");
        if (!/language/i.test(body) || !/97[89]\d{10}/.test(body)) return;
        if (chunks.reduce((sum, chunk) => sum + chunk.length, 0) > 300_000) return;
        chunks.push(body);
      })
      .catch(() => {});
  });
  return { read: () => chunks.join("\n") };
}

/** Read the Language row, clicking the Product Details tab when the panel is not in the DOM yet. */
export async function readProductDetails(page: Page): Promise<string> {
  const collect = () =>
    page
      .evaluate(() => {
        const rows: string[] = [];
        for (const term of Array.from(document.querySelectorAll("dt"))) {
          rows.push(`${term.textContent || ""} ${term.nextElementSibling?.textContent || ""}`);
        }
        const blob = rows.join("\n").replace(/\s+/g, " ").trim();
        if (/language/i.test(blob)) return blob.slice(0, 1500);
        return "";
      })
      .catch(() => "");
  const current = await collect();
  let opened = false;
  if (!/language/i.test(current)) {
    await page.getByRole("tab", { name: /product details/i }).click({ timeout: 1_200 }).catch(async () => {
      await page.getByText(/^product details$/i).first().click({ timeout: 800 }).catch(() => {});
    });
    opened = true;
    await page.waitForTimeout(250);
  }
  const details = await collect();
  if (opened) await page.getByRole("tab", { name: /about the book/i }).click({ timeout: 800 }).catch(() => {});
  return details || current;
}

export async function shoot(page: Page): Promise<Buffer> {
  try {
    return await page.screenshot({ type: "jpeg", quality: 58, animations: "disabled" });
  } catch {
    return Buffer.alloc(0);
  }
}
