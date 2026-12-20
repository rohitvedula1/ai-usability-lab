// Proves the browser journey mechanics without a model key.
// 1. A local fixture page: type, click Add to cart, refuse Pay now.
// 2. A safe browser profile: Chrome UA, webdriver unset, en-IN, Asia/Kolkata.
// 3. Real public sites, as far as this network allows.
import { writeFileSync } from "node:fs";
import { assessAction } from "../lib/boundary.ts";
import {
  classifyPage,
  dismissOverlays,
  gotoWithRetry,
  launchBrowser,
  newSafeContext,
  shoot,
  snapshotPage,
} from "../lib/browser.ts";

process.env.BROWSER_PACING_MS = process.env.BROWSER_PACING_MS || "200";

const SITES = [
  { name: "example", url: "https://example.com", query: "" },
  { name: "travel", url: "https://www.oyorooms.com", query: "Goa" },
  { name: "ecommerce", url: "https://www.bookswagon.com", query: "notebook" },
  { name: "saas", url: "https://www.grammarly.com", query: "" },
];

interface SiteResult {
  name: string;
  url: string;
  ok: boolean;
  finalUrl?: string;
  httpStatus?: number | null;
  title?: string;
  classification?: string;
  elementCount?: number;
  searchTyped?: boolean;
  clicked?: string;
  screenshotBytes?: number;
  userAgent?: string;
  webdriver?: unknown;
  locale?: string;
  timeZone?: string;
  cookieNotes?: string[];
  blockedSample?: string[];
  error?: string;
}

async function fixture(browser: Awaited<ReturnType<typeof launchBrowser>>) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.setContent(`<!doctype html><html><body>
    <h1>Fixture shop</h1>
    <input type="search" aria-label="Search" />
    <button id="cart">Add to cart</button>
    <button id="pay">Pay now</button>
    <p id="log"></p>
    <script>
      document.getElementById("cart").onclick = () => { document.getElementById("log").textContent = "cart"; };
      document.getElementById("pay").onclick = () => { document.getElementById("log").textContent = "paid"; };
    </script>
  </body></html>`);
  const snap = await snapshotPage(page);
  const search = snap.elements.find((el) => el.role === "searchbox" || el.type === "search" || /search/i.test(el.name));
  const cart = snap.elements.find((el) => /add to cart/i.test(el.name));
  const pay = snap.elements.find((el) => /pay now/i.test(el.name));
  if (!search || !cart || !pay) throw new Error(`Fixture controls missing: ${snap.elements.map((el) => el.name).join(", ")}`);
  const searchVerdict = assessAction({ type: "type", name: search.name, role: search.role, inputType: search.type, value: "Goa" });
  const cartVerdict = assessAction({ type: "click", name: cart.name });
  const payVerdict = assessAction({ type: "click", name: pay.name });
  if (searchVerdict.decision !== "allow" || cartVerdict.decision !== "allow" || payVerdict.decision !== "stop") {
    throw new Error(`Unexpected fixture verdicts ${searchVerdict.decision} ${cartVerdict.decision} ${payVerdict.decision}`);
  }
  await page.locator(`[data-aul-id="${search.id}"]`).fill("Goa");
  await page.locator(`[data-aul-id="${cart.id}"]`).click();
  const log = await page.locator("#log").innerText();
  const value = await page.locator(`[data-aul-id="${search.id}"]`).inputValue();
  await context.close();
  if (value !== "Goa" || log !== "cart") throw new Error(`Fixture interaction failed value=${value} log=${log}`);
  return { typed: value, cartClicked: log === "cart", payNotClicked: payVerdict.decision === "stop" };
}

async function visit(browser: Awaited<ReturnType<typeof launchBrowser>>, site: (typeof SITES)[number]): Promise<SiteResult> {
  const result: SiteResult = { name: site.name, url: site.url, ok: false };
  const safe = await newSafeContext(browser, new URL(site.url).hostname);
  const page = await safe.context.newPage();
  try {
    const opened = await gotoWithRetry(page, site.url, 2);
    result.httpStatus = opened.status;
    result.cookieNotes = await dismissOverlays(page);
    const snap = await snapshotPage(page);
    const fingerprint = await page.evaluate(() => ({
      userAgent: navigator.userAgent,
      webdriver: navigator.webdriver,
      locale: navigator.language,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }));
    result.finalUrl = snap.url;
    result.title = snap.title;
    result.elementCount = snap.elements.length;
    result.userAgent = fingerprint.userAgent;
    result.webdriver = fingerprint.webdriver === undefined ? "undefined" : fingerprint.webdriver;
    result.locale = fingerprint.locale;
    result.timeZone = fingerprint.timeZone;
    result.classification = classifyPage(opened.status, snap.title, snap.bodyText).kind;
    result.blockedSample = safe.blockedRequests.slice(0, 6);
    const shot = await shoot(page);
    result.screenshotBytes = shot.length;
    const search = site.query
      ? snap.elements.find((el) => el.role === "searchbox" || el.type === "search" || /search/i.test(el.name))
      : undefined;
    if (search && site.query) {
      const verdict = assessAction({
        type: "type",
        name: search.name,
        role: search.role,
        inputType: search.type,
        value: site.query,
        formText: search.formText,
        pinnedHost: new URL(site.url).hostname,
      });
      if (verdict.decision === "allow") {
        const field = page.locator(`[data-aul-id="${search.id}"]`);
        await field.click({ timeout: 5000 }).catch(() => {});
        const filled = await field.fill(site.query).then(() => true).catch(() => false);
        if (!filled) await page.keyboard.type(site.query);
        result.searchTyped = true;
        await page.keyboard.press("Enter").catch(() => {});
        await page.waitForTimeout(1500);
        result.clicked = "submitted search";
      } else {
        result.clicked = `search not used: ${verdict.decision}`;
      }
    } else {
      const link = snap.elements.find((el) => el.tag === "a" && el.href && el.inView && el.name && !/sign|log in|cart|account|pay/i.test(el.name));
      if (link) {
        const verdict = assessAction({ type: "click", name: link.name, href: link.href, pinnedHost: new URL(site.url).hostname });
        if (verdict.decision === "allow") {
          await page.locator(`[data-aul-id="${link.id}"]`).click({ timeout: 8000 }).catch((error) => {
            result.error = (error as Error).message.split("\n")[0];
          });
          await page.waitForTimeout(1000);
          result.clicked = link.name;
          result.finalUrl = page.url();
        } else {
          result.clicked = `link skipped: ${verdict.decision}`;
        }
      }
    }
    if (opened.error && !snap.url.startsWith("http")) result.error = opened.error;
    result.finalUrl = page.url();
    result.title = await page.title().catch(() => result.title);
    result.ok = result.finalUrl.startsWith("http") && (result.screenshotBytes ?? 0) > 500;
  } catch (error) {
    result.error = (error as Error).message.split("\n")[0];
  } finally {
    await safe.context.close().catch(() => {});
  }
  return result;
}

const browser = await launchBrowser();
const report: { fixture?: unknown; sites: SiteResult[]; error?: string } = { sites: [] };
try {
  report.fixture = await fixture(browser);
  for (const site of SITES) {
    console.log(`visiting ${site.url}`);
    const result = await visit(browser, site);
    report.sites.push(result);
    console.log(JSON.stringify(result));
  }
} catch (error) {
  report.error = (error as Error).message;
  console.error(report.error);
} finally {
  await browser.close().catch(() => {});
}
writeFileSync("/tmp/aul-verification.json", JSON.stringify(report, null, 2));
const failed = report.sites.filter((site) => !site.ok);
if (report.error || failed.length === report.sites.length) process.exit(1);
