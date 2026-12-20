import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { chromium, type Browser, type Page } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { assembleAccessibilityReport } from "./assemble.ts";
import { runAiJudgement, type JudgementClient } from "./ai-judgement.ts";
import {
  collectPageSnapshotScript,
  runDetectionChecks,
  type PageSnapshot,
} from "./checks.ts";
import { checkOrientation, runPageLevelChecks } from "./page-checks.ts";
import { collectSiteSampleScript, runSiteChecks, type SitePageSample } from "./site-checks.ts";
import { checkAccessibilityStatement } from "./fetch-statement.ts";
import {
  activeTabStopScript,
  analyzeKeyboardTrace,
  collectKeyboardWidgetsScript,
  type KeyboardWidget,
  type TabStop,
} from "./keyboard.ts";
import { renderAccessibilityHtml } from "./render-html.ts";
import { diffRetest, isAccessibilityReport } from "./retest.ts";
import {
  DISCOVERY_VISIT_CAP,
  extractInternalLinks,
  isPdfUrl,
  selectWcagEmSample,
  type DiscoveredPage,
} from "./sampling.ts";
import type {
  AccessibilityReport,
  AxePageResult,
  AxeRuleResult,
  ScriptedCheckResult,
} from "./types.ts";
import { preflight } from "../safety.ts";

const require = createRequire(import.meta.url);
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

export interface AuditOptions {
  sampleCap?: number | null;
  baselinePath?: string | null;
  baseline?: AccessibilityReport | null;
  judgementClient?: JudgementClient | null;
  skipAi?: boolean;
}

function axeVersion(): string {
  try {
    return (require("axe-core") as { version: string }).version;
  } catch {
    return "unknown";
  }
}

function toRules(rows: AxeBuilderResult[]): AxeRuleResult[] {
  return rows.map((row) => ({
    id: row.id,
    impact: row.impact ?? null,
    tags: row.tags ?? [],
    description: row.description,
    help: row.help,
    helpUrl: row.helpUrl,
    nodes: (row.nodes ?? []).map((n) => ({
      html: n.html,
      target: n.target?.map(String),
      failureSummary: n.failureSummary,
    })),
  }));
}

interface AxeBuilderResult {
  id: string;
  impact?: AxeRuleResult["impact"];
  tags?: string[];
  description?: string;
  help?: string;
  helpUrl?: string;
  nodes?: { html?: string; target?: unknown[]; failureSummary?: string }[];
}

async function runAxe(page: Page, url: string, viewport: string): Promise<AxePageResult> {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  return {
    url,
    viewport,
    violations: toRules(results.violations as AxeBuilderResult[]),
    incomplete: toRules(results.incomplete as AxeBuilderResult[]),
    passes: toRules(results.passes as AxeBuilderResult[]),
    inapplicable: toRules(results.inapplicable as AxeBuilderResult[]),
  };
}

async function pageHasMedia(page: Page): Promise<boolean> {
  return page.evaluate(() => Boolean(document.querySelector("audio, video")));
}

async function checkReflow(page: Page, url: string): Promise<ScriptedCheckResult> {
  const original = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 900 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  if (original) await page.setViewportSize(original);
  return {
    id: "reflow",
    criterionIds: ["1.4.10"],
    passed: !overflow,
    detail: overflow
      ? "At 320 CSS pixels the page scrolls horizontally, so content does not reflow."
      : "At 320 CSS pixels the page did not scroll horizontally.",
    url,
    impact: "serious",
    elementsTested: 1,
    elementsFailed: overflow ? 1 : 0,
  };
}

async function checkFocus(page: Page, url: string): Promise<ScriptedCheckResult> {
  const invisible = await page.evaluate(async () => {
    const focusable = [...document.querySelectorAll<HTMLElement>("a, button, input, select, textarea, [tabindex]")].slice(0, 12);
    let hidden = 0;
    for (const el of focusable) {
      el.focus();
      const style = getComputedStyle(el);
      const outline = style.outlineStyle !== "none" && style.outlineWidth !== "0px";
      const shadow = style.boxShadow && style.boxShadow !== "none";
      if (!outline && !shadow) hidden += 1;
    }
    return hidden;
  });
  return {
    id: "focus",
    criterionIds: ["2.4.7"],
    passed: invisible === 0,
    detail:
      invisible === 0
        ? "Sampled focused controls showed an outline or shadow."
        : `${invisible} sampled focused control(s) had no visible outline or shadow.`,
    url,
    impact: "serious",
    elementsTested: 12,
    elementsFailed: invisible,
  };
}

async function checkTextSpacing(page: Page, url: string): Promise<ScriptedCheckResult> {
  const clipped = await page.evaluate(() => {
    const style = document.createElement("style");
    style.textContent = `* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }`;
    document.documentElement.appendChild(style);
    const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
    style.remove();
    return overflow;
  });
  return {
    id: "text-spacing",
    criterionIds: ["1.4.12"],
    passed: !clipped,
    detail: clipped
      ? "After WCAG text-spacing overrides, the page overflowed horizontally."
      : "After WCAG text-spacing overrides, the page did not overflow horizontally.",
    url,
    impact: "moderate",
    elementsTested: 1,
    elementsFailed: clipped ? 1 : 0,
  };
}

async function collectSnapshot(page: Page): Promise<PageSnapshot> {
  return page.evaluate(collectPageSnapshotScript()) as Promise<PageSnapshot>;
}

async function recordKeyboard(page: Page, url: string): Promise<ScriptedCheckResult[]> {
  const widgets = (await page.evaluate(collectKeyboardWidgetsScript())) as KeyboardWidget[];
  const focusableCount = await page.evaluate(
    () => document.querySelectorAll("a[href], button, input, select, textarea, [tabindex]:not([tabindex='-1'])").length,
  );
  const stops: TabStop[] = [];
  await page.evaluate(() => {
    const start = document.body;
    start.setAttribute("tabindex", "-1");
    start.focus();
  });
  for (let i = 0; i < 24; i++) {
    await page.keyboard.press("Tab");
    stops.push((await page.evaluate(activeTabStopScript())) as TabStop);
  }
  return analyzeKeyboardTrace({ url, stops, widgets, focusableCount });
}

async function discoverSite(browser: Browser, homepage: string): Promise<{ pages: DiscoveredPage[]; homepageHtml: string }> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const discovered = new Map<string, DiscoveredPage>();
  let homepageHtml = "";
  const queue = [homepage];
  const visited = new Set<string>();

  try {
    while (queue.length && visited.size < DISCOVERY_VISIT_CAP) {
      const url = queue.shift()!;
      if (visited.has(url) || isPdfUrl(url)) {
        if (isPdfUrl(url)) discovered.set(url, { url, isPdf: true });
        continue;
      }
      visited.add(url);
      try {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 });
      } catch {
        continue;
      }
      const html = await page.content();
      if (!homepageHtml) homepageHtml = html;
      const links = extractInternalLinks(html, page.url());
      const hasForm = await page.evaluate(() => Boolean(document.querySelector("form, input, textarea, select")));
      const title = await page.title();
      discovered.set(page.url(), { url: page.url(), title, hasForm, linksTo: links });
      for (const link of links) {
        if (isPdfUrl(link)) discovered.set(link, { url: link, isPdf: true });
        else if (!visited.has(link) && !queue.includes(link)) queue.push(link);
      }
    }
  } finally {
    await context.close();
  }
  return { pages: [...discovered.values()], homepageHtml };
}

async function loadBaseline(options: AuditOptions): Promise<AccessibilityReport | null> {
  if (options.baseline) return options.baseline;
  if (!options.baselinePath) return null;
  const raw = JSON.parse(await readFile(options.baselinePath, "utf8")) as unknown;
  if (!isAccessibilityReport(raw)) throw new Error("The baseline file is not an accessibility report JSON.");
  return raw;
}

export async function runAccessibilityAudit(
  rawUrl: string,
  options: AuditOptions = {},
): Promise<{ report: AccessibilityReport; html: string }> {
  const target = await preflight(rawUrl);
  const homepage = target.toString();
  const baseline = await loadBaseline(options);
  const browser = await chromium.launch({
    headless: true,
    args: process.env.CHROMIUM_NO_SANDBOX === "1" || process.env.DOCKER === "1" ? ["--no-sandbox"] : [],
  });
  try {
    const discovery = await discoverSite(browser, homepage);
    const sampling = selectWcagEmSample({
      homepage,
      discovered: discovery.pages,
      sampleCap: options.sampleCap ?? null,
    });

    const pages: AxePageResult[] = [];
    const scripted: ScriptedCheckResult[] = [];
    const snapshots: PageSnapshot[] = [];
    const siteSamples: SitePageSample[] = [];
    let hasMedia = false;

    for (const sample of sampling.pages) {
      if (sample.role === "pdf" || isPdfUrl(sample.url)) continue;
      for (const viewport of [
        { name: "desktop 1440×900", width: 1440, height: 900 },
        { name: "mobile 390×844", width: 390, height: 844 },
      ]) {
        const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
        const page = await context.newPage();
        try {
          await page.goto(sample.url, { waitUntil: "domcontentloaded", timeout: 30_000 });
          hasMedia = hasMedia || (await pageHasMedia(page));
          pages.push(await runAxe(page, page.url(), viewport.name));
          if (viewport.width === 1440) {
            scripted.push(await checkReflow(page, page.url()));
            scripted.push(await checkFocus(page, page.url()));
            scripted.push(await checkTextSpacing(page, page.url()));
            const snapshot = await collectSnapshot(page);
            snapshots.push(snapshot);
            scripted.push(...runDetectionChecks(snapshot));
            scripted.push(...(await runPageLevelChecks(page, page.url())));
            scripted.push(await checkOrientation(page, page.url()));
            siteSamples.push((await page.evaluate(collectSiteSampleScript())) as SitePageSample);
            scripted.push(...(await recordKeyboard(page, page.url())));
          }
        } catch {
          /* skip a sample that will not load */
        } finally {
          await context.close();
        }
      }
    }

    scripted.push(...runSiteChecks(siteSamples, homepage));

    const aiJudgement = options.skipAi
      ? {
          status: "skipped" as const,
          reason: "AI judgement skipped for this run.",
          items: [],
        }
      : await runAiJudgement({ snapshots, client: options.judgementClient });

    const statementCheck = await checkAccessibilityStatement(homepage, discovery.homepageHtml);
    let report = assembleAccessibilityReport({
      targetUrl: homepage,
      axeVersion: axeVersion(),
      pages,
      scripted,
      hasMedia,
      statementCheck,
      sampling,
      aiJudgement,
    });
    if (baseline) {
      report = assembleAccessibilityReport({
        targetUrl: homepage,
        generatedAt: report.generatedAt,
        axeVersion: axeVersion(),
        pages,
        scripted,
        hasMedia,
        statementCheck,
        sampling,
        aiJudgement,
        retest: diffRetest(baseline, report),
      });
    }
    return { report, html: renderAccessibilityHtml(report) };
  } finally {
    await browser.close();
  }
}
