import { createRequire } from "node:module";
import { chromium, type Page } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { assembleAccessibilityReport } from "./assemble.ts";
import { checkAccessibilityStatement } from "./fetch-statement.ts";
import { renderAccessibilityHtml } from "./render-html.ts";
import type { AccessibilityReport, AxePageResult, AxeRuleResult, ScriptedCheckResult } from "./types.ts";
import { preflight } from "../safety.ts";

const require = createRequire(import.meta.url);
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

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
  };
}

export async function runAccessibilityAudit(rawUrl: string): Promise<{ report: AccessibilityReport; html: string }> {
  const target = await preflight(rawUrl);
  const browser = await chromium.launch({
    headless: true,
    args: process.env.CHROMIUM_NO_SANDBOX === "1" || process.env.DOCKER === "1" ? ["--no-sandbox"] : [],
  });
  try {
    const pages: AxePageResult[] = [];
    const scripted: ScriptedCheckResult[] = [];
    let hasMedia = false;
    let homepageHtml = "";

    for (const viewport of [
      { name: "desktop 1440×900", width: 1440, height: 900 },
      { name: "mobile 390×844", width: 390, height: 844 },
    ]) {
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
      const page = await context.newPage();
      await page.goto(target.toString(), { waitUntil: "domcontentloaded", timeout: 30_000 });
      if (!homepageHtml) homepageHtml = await page.content();
      hasMedia = hasMedia || (await pageHasMedia(page));
      pages.push(await runAxe(page, page.url(), viewport.name));
      if (viewport.width === 1440) {
        scripted.push(await checkReflow(page, page.url()));
        scripted.push(await checkFocus(page, page.url()));
        scripted.push(await checkTextSpacing(page, page.url()));
      }
      await context.close();
    }

    const statementCheck = await checkAccessibilityStatement(target.toString(), homepageHtml);
    const report = assembleAccessibilityReport({
      targetUrl: target.toString(),
      axeVersion: axeVersion(),
      pages,
      scripted,
      hasMedia,
      statementCheck,
    });
    return { report, html: renderAccessibilityHtml(report) };
  } finally {
    await browser.close();
  }
}
