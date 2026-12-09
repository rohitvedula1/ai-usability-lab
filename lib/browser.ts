// Read-only Playwright capture with code-enforced safety:
// - every request's host must resolve to a public IP (SSRF guard, re-checked on redirects)
// - only GET/HEAD/OPTIONS requests are allowed (no form posts, no purchases, no sign-ups)
// - top-level navigation is pinned to the site's origin after the first load
// - downloads, permissions and service workers are disabled
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { hostIsPublic } from "./safety.ts";

export const VIEWPORT = { width: 1440, height: 900 };

export interface PageCapture {
  requestedUrl: string;
  finalUrl: string;
  httpStatus: number | null;
  loadMs: number | null;
  title: string;
  metaDescription: string;
  headings: string[];
  navLinks: { text: string; href: string }[];
  ctas: string[];
  formsSummary: string[];
  bodyText: string;
  screenshot: Buffer;
  blockedReason: string | null;
}

const BOT_WALL_PATTERNS = [
  /just a moment/i,
  /attention required/i,
  /verify you are human/i,
  /are you a robot/i,
  /access denied/i,
  /checking your browser/i,
  /captcha/i,
  /request blocked/i,
  /pardon our interruption/i,
];

export async function launchBrowser(): Promise<Browser> {
  return chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
  });
}

export interface SafeContext {
  context: BrowserContext;
  /** Set after the first successful load; later top-level navigations must stay on it. */
  pin(origin: string): void;
  blockedRequests: string[];
}

export async function newSafeContext(browser: Browser): Promise<SafeContext> {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    acceptDownloads: false,
    serviceWorkers: "block",
    javaScriptEnabled: true,
    locale: "en-US",
  });
  let pinnedOrigin: string | null = null;
  const blockedRequests: string[] = [];

  await context.route("**/*", async (route) => {
    const req = route.request();
    let url: URL;
    try {
      url = new URL(req.url());
    } catch {
      return route.abort();
    }
    if (url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      blockedRequests.push(`scheme ${url.protocol}`);
      return route.abort();
    }
    const method = req.method().toUpperCase();
    if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
      blockedRequests.push(`${method} ${url.origin}${url.pathname}`);
      return route.abort();
    }
    if (!(await hostIsPublic(url.hostname))) {
      blockedRequests.push(`private address ${url.hostname}`);
      return route.abort();
    }
    let isTopLevel = false;
    try {
      isTopLevel = req.isNavigationRequest() && req.frame() === req.frame().page().mainFrame();
    } catch {
      isTopLevel = false;
    }
    if (pinnedOrigin && isTopLevel) {
      if (url.origin !== pinnedOrigin) {
        blockedRequests.push(`off-site navigation ${url.origin}`);
        return route.abort();
      }
    }
    return route.continue();
  });

  return {
    context,
    pin(origin) {
      pinnedOrigin = origin;
    },
    blockedRequests,
  };
}

/** Navigate (read-only) and extract the evidence Claude will see. */
export async function capturePage(page: Page, url: string): Promise<PageCapture> {
  const started = Date.now();
  let httpStatus: number | null = null;
  let loadMs: number | null = null;
  try {
    const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    httpStatus = resp?.status() ?? null;
    loadMs = Date.now() - started;
    // Give client-rendered sites a moment, but don't wait for every tracker.
    await page.waitForLoadState("load", { timeout: 8_000 }).catch(() => {});
    await page.waitForTimeout(1_200);
  } catch (e) {
    const shot = await page.screenshot({ type: "jpeg", quality: 70 }).catch(() => Buffer.alloc(0));
    return {
      requestedUrl: url,
      finalUrl: page.url(),
      httpStatus,
      loadMs: null,
      title: "",
      metaDescription: "",
      headings: [],
      navLinks: [],
      ctas: [],
      formsSummary: [],
      bodyText: "",
      screenshot: shot,
      blockedReason: `Page did not load: ${(e as Error).message.split("\n")[0]}`,
    };
  }

  // Dismiss nothing and click nothing: Phase 0 is strictly read-only.
  const data = await page.evaluate(() => {
    const visible = (el: Element) => {
      const r = (el as HTMLElement).getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05;
    };
    const clean = (t: string | null | undefined) => (t ?? "").replace(/\s+/g, " ").trim();
    const headings = Array.from(document.querySelectorAll("h1,h2,h3"))
      .filter(visible)
      .map((h) => `${h.tagName}: ${clean(h.textContent)}`)
      .filter((t) => t.length > 4)
      .slice(0, 40);
    const navLinks = Array.from(document.querySelectorAll("a[href]"))
      .filter(visible)
      .map((a) => ({ text: clean(a.textContent) || clean(a.getAttribute("aria-label")), href: (a as HTMLAnchorElement).href }))
      .filter((l) => l.text && l.href.startsWith("http"))
      .slice(0, 150);
    const ctas = Array.from(document.querySelectorAll("button, [role=button], input[type=submit], a[class*=btn], a[class*=button]"))
      .filter(visible)
      .map((b) => clean(b.textContent) || clean(b.getAttribute("aria-label")) || clean((b as HTMLInputElement).value))
      .filter(Boolean)
      .slice(0, 40);
    const formsSummary = Array.from(document.querySelectorAll("form"))
      .filter(visible)
      .slice(0, 10)
      .map((f) => {
        const fields = Array.from(f.querySelectorAll("input:not([type=hidden]), select, textarea")).map((i) => {
          const id = i.getAttribute("id");
          const label = (id && document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent) || i.getAttribute("aria-label") || i.getAttribute("placeholder") || i.getAttribute("name") || "(unlabelled)";
          return `${i.tagName.toLowerCase()}[${i.getAttribute("type") ?? ""}] "${clean(label)}"`;
        });
        return `form with ${fields.length} fields: ${fields.slice(0, 12).join(", ")}`;
      });
    // Only visible text: hidden text is a common prompt-injection carrier.
    const bodyText = clean((document.body as HTMLElement | null)?.innerText).slice(0, 7_000);
    const meta = document.querySelector('meta[name="description"]')?.getAttribute("content") ?? "";
    return { title: document.title, metaDescription: clean(meta), headings, navLinks, ctas, formsSummary, bodyText };
  });

  const screenshot = await page.screenshot({ type: "jpeg", quality: 72 });

  let blockedReason: string | null = null;
  const probe = `${data.title} ${data.bodyText.slice(0, 600)}`;
  if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429) {
    blockedReason = `The site answered HTTP ${httpStatus}, which usually means automated browsers are blocked.`;
  } else if (data.bodyText.length < 400 && BOT_WALL_PATTERNS.some((p) => p.test(probe))) {
    blockedReason = "The site showed a bot-protection or verification page instead of its content.";
  } else if (httpStatus !== null && httpStatus >= 400) {
    blockedReason = `The page returned HTTP ${httpStatus}.`;
  }

  return { requestedUrl: url, finalUrl: page.url(), httpStatus, loadMs, ...data, screenshot, blockedReason };
}

/** Same-origin, de-duplicated links that are plausible journeys (not assets, mail, tel, logout...). */
export function candidateLinks(capture: PageCapture, origin: string, max = 25): { text: string; href: string }[] {
  const seen = new Set<string>();
  const out: { text: string; href: string }[] = [];
  const skip = /(logout|sign-?out|delete|unsubscribe|\.(pdf|zip|png|jpe?g|gif|svg|mp4|dmg|exe)(\?|$))/i;
  for (const l of capture.navLinks) {
    let u: URL;
    try {
      u = new URL(l.href);
    } catch {
      continue;
    }
    if (u.origin !== origin || skip.test(u.pathname)) continue;
    u.hash = "";
    const key = u.toString();
    if (key === capture.finalUrl.split("#")[0] || seen.has(key)) continue;
    seen.add(key);
    out.push({ text: l.text.slice(0, 80), href: key });
    if (out.length >= max) break;
  }
  return out;
}
