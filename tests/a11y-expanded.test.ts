import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { assembleAccessibilityReport } from "../lib/a11y/assemble.ts";
import { contrastRatio, flattenOn, parseCssColor } from "../lib/a11y/contrast.ts";
import { checkHeadingsAndLabels } from "../lib/a11y/headings-labels.ts";
import { analyzeKeyboardTrace } from "../lib/a11y/keyboard.ts";
import { checkOrientation, isUnmodifiedCharacterShortcut, runPageLevelChecks } from "../lib/a11y/page-checks.ts";
import { renderAccessibilityHtml } from "../lib/a11y/render-html.ts";
import {
  checkConsistentHelp,
  checkConsistentIdentification,
  checkConsistentNavigation,
  checkMultipleWays,
  type SitePageSample,
} from "../lib/a11y/site-checks.ts";
import { HUMAN_ONLY_CRITERIA, PIPELINE_CRITERIA } from "../lib/a11y/wcag22.ts";
import type { AxePageResult } from "../lib/a11y/types.ts";

function sample(partial: Partial<SitePageSample> & Pick<SitePageSample, "url">): SitePageSample {
  return {
    navLinks: [],
    hasPrimaryNav: false,
    hasSearch: false,
    hasFooterNav: false,
    hasSitemap: false,
    hasBreadcrumbs: false,
    helpLinks: [],
    controls: [],
    ...partial,
  };
}

test("contrast math composites alpha and uses the 3:1 non-text threshold", () => {
  const white = parseCssColor("rgb(255, 255, 255)");
  const grey = parseCssColor("rgb(118, 118, 118)");
  const faint = parseCssColor("rgba(0, 0, 0, 0.2)");
  assert.ok(white && grey && faint);
  assert.ok(contrastRatio(grey!, white!) > 3);
  const blended = flattenOn(faint!, white!);
  assert.ok(contrastRatio(blended, white!) < 3);
});

test("2.4.6 flags empty, generic, and duplicate form labels", () => {
  const result = checkHeadingsAndLabels({
    url: "https://example.com/",
    headings: [
      { tag: "h1", text: "Checkout", selector: "h1", html: "<h1>Checkout</h1>" },
      { tag: "h2", text: "...", selector: "h2", html: "<h2>...</h2>" },
    ],
    labels: [
      { text: "Email", selector: "#email", html: "<input id=email>", formId: "f1" },
      { text: "Email", selector: "#email2", html: "<input id=email2>", formId: "f1" },
      { text: "input", selector: "#x", html: "<input id=x>", formId: "f1" },
    ],
  });
  assert.equal(result.passed, false);
  assert.ok((result.failures ?? []).some((f) => /empty of descriptive|generic|punctuation/i.test(f.detail)));
  assert.ok((result.failures ?? []).some((f) => /duplicated/i.test(f.detail)));
});

test("site-level checks evaluate multiple ways, nav order, identification, and help", () => {
  const pages = [
    sample({
      url: "https://example.com/",
      hasPrimaryNav: true,
      hasSearch: true,
      navLinks: [
        { href: "https://example.com/a", name: "A" },
        { href: "https://example.com/b", name: "B" },
      ],
      helpLinks: [
        { href: "https://example.com/help", name: "Help", region: "footer", order: 0 },
        { href: "https://example.com/contact", name: "Contact", region: "footer", order: 1 },
      ],
      controls: [{ key: "href:https://example.com/cart", name: "Cart", selector: "a.cart" }],
    }),
    sample({
      url: "https://example.com/a",
      hasPrimaryNav: true,
      hasSearch: true,
      navLinks: [
        { href: "https://example.com/b", name: "B" },
        { href: "https://example.com/a", name: "A" },
      ],
      helpLinks: [
        { href: "https://example.com/contact", name: "Contact", region: "footer", order: 0 },
        { href: "https://example.com/help", name: "Help", region: "footer", order: 1 },
      ],
      controls: [{ key: "href:https://example.com/cart", name: "Basket", selector: "a.cart" }],
    }),
  ];
  assert.equal(checkMultipleWays(pages, "https://example.com/").outcome, "passed");
  assert.equal(checkConsistentNavigation(pages, "https://example.com/").outcome, "failed");
  assert.equal(checkConsistentIdentification(pages, "https://example.com/").outcome, "failed");
  assert.equal(checkConsistentHelp(pages, "https://example.com/").outcome, "failed");
  assert.equal(checkConsistentHelp([sample({ url: "https://example.com/" })], "https://example.com/").outcome, "inapplicable");
  const consistentHelp = [
    sample({
      url: "https://example.com/",
      helpLinks: [
        { href: "https://example.com/contact", name: "Contact Us", region: "footer", order: 0 },
        { href: "https://example.com/faq", name: "FAQ", region: "footer", order: 1 },
      ],
    }),
    sample({
      url: "https://example.com/help",
      helpLinks: [
        { href: "https://example.com/ticket", name: "Raise a ticket", region: "body", order: 0 },
        { href: "https://example.com/contact", name: "Contact Us", region: "footer", order: 1 },
        { href: "https://example.com/faq", name: "FAQ", region: "footer", order: 2 },
      ],
    }),
  ];
  assert.equal(checkConsistentHelp(consistentHelp, "https://example.com/").outcome, "passed");
});

test("keyboard walk records obscured focus and unexpected context changes", () => {
  const obscured = analyzeKeyboardTrace({
    url: "https://example.com/",
    widgets: [],
    stops: [
      {
        selector: "#go",
        tag: "button",
        role: "",
        name: "Go",
        tabIndex: 0,
        domIndex: 1,
        url: "https://example.com/",
        dialogCount: 0,
        obscured: true,
      },
    ],
  });
  assert.equal(obscured.find((c) => c.id === "focus-not-obscured")?.outcome, "failed");

  const navigated = analyzeKeyboardTrace({
    url: "https://example.com/",
    widgets: [],
    stops: [
      {
        selector: "#a",
        tag: "a",
        role: "",
        name: "A",
        tabIndex: 0,
        domIndex: 1,
        url: "https://example.com/",
        dialogCount: 0,
        obscured: false,
      },
      {
        selector: "#b",
        tag: "a",
        role: "",
        name: "B",
        tabIndex: 0,
        domIndex: 2,
        url: "https://example.com/next",
        dialogCount: 0,
        obscured: false,
      },
    ],
  });
  assert.equal(navigated.find((c) => c.id === "on-focus")?.outcome, "failed");
});

test("character shortcut source detection ignores modified chords", () => {
  assert.equal(isUnmodifiedCharacterShortcut("function(e){ if (e.key === 's') openSearch(); }"), true);
  assert.equal(isUnmodifiedCharacterShortcut("function(e){ if (e.ctrlKey && e.key === 's') save(); }"), false);
});

test("human-only criteria stay out of the automated pipeline map", () => {
  for (const id of HUMAN_ONLY_CRITERIA) {
    assert.equal(PIPELINE_CRITERIA[id], undefined);
  }
  for (const id of ["1.3.2", "1.3.4", "1.4.11", "1.4.13", "2.1.4", "2.3.1", "2.4.5", "2.4.6", "2.4.11", "3.2.1", "3.2.3", "3.2.4", "3.2.6", "3.3.1", "3.3.3", "3.3.8", "4.1.3"]) {
    assert.equal(PIPELINE_CRITERIA[id], "scripted check");
  }
});

test("inapplicable and unevaluated scripted checks do not fabricate Supports", () => {
  const pages: AxePageResult[] = [
    {
      url: "https://example.com/",
      viewport: "desktop",
      violations: [],
      incomplete: [],
      passes: [{ id: "document-title", impact: "serious", tags: ["wcag2a", "wcag242"], nodes: [{}] }],
      inapplicable: [],
    },
  ];
  const report = assembleAccessibilityReport({
    targetUrl: "https://example.com/",
    axeVersion: "4.14.1",
    pages,
    scripted: [
      {
        id: "hover-focus-content",
        criterionIds: ["1.4.13"],
        passed: true,
        outcome: "inapplicable",
        detail: "No hover popups.",
        url: "https://example.com/",
      },
      {
        id: "status-messages",
        criterionIds: ["4.1.3"],
        passed: true,
        outcome: "unevaluated",
        detail: "No status patterns.",
        url: "https://example.com/",
      },
      {
        id: "headings-labels",
        criterionIds: ["2.4.6"],
        passed: true,
        outcome: "passed",
        detail: "Headings and labels were descriptive.",
        url: "https://example.com/",
      },
    ],
  });
  assert.equal(report.conformance.rows.find((r) => r.criterionId === "1.4.13")?.conformance, "Not applicable");
  assert.equal(report.conformance.rows.find((r) => r.criterionId === "4.1.3")?.conformance, "Not evaluated");
  assert.equal(report.conformance.rows.find((r) => r.criterionId === "2.4.6")?.conformance, "Supports");
  assert.match(report.conformance.rows.find((r) => r.criterionId === "2.4.6")?.remarks ?? "", /cannot prove full conformance/);
  const html = renderAccessibilityHtml(report);
  assert.match(html, /Scripted checks/);
  assert.match(html, /headings-labels/);
});

test("Playwright page checks catch orientation lock, low contrast, flashes, and heading issues", async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await page.setContent(`<!doctype html>
      <html><body>
        <style>
          @media (orientation: landscape) { main { display: none; } }
          .lock { display: none; }
          @media (orientation: landscape) {
            .lock { display: flex; position: fixed; inset: 0; background: #000; color: #fff; align-items: center; justify-content: center; }
          }
          input { border: 1px solid #eeeeee; background: #ffffff; width: 180px; height: 32px; }
          .flash { width: 400px; height: 300px; background: red; animation: blink 200ms infinite; }
          @keyframes blink { 50% { background: white; } }
        </style>
        <div class="lock">Please rotate your device</div>
        <main>
          <h1></h1>
          <form>
            <label for="email">Email</label>
            <input id="email" type="email" required>
            <label for="email2">Email</label>
            <input id="email2" type="text">
          </form>
          <div class="flash"></div>
          <button disabled style="border:1px solid #eeeeee;background:#fff;width:40px;height:32px">Off</button>
        </main>
      </body></html>`);
    const orientation = await checkOrientation(page, "https://example.com/");
    assert.equal(orientation.outcome ?? (orientation.passed ? "passed" : "failed"), "failed");
    await page.setViewportSize({ width: 390, height: 844 });
    const checks = await runPageLevelChecks(page, "https://example.com/");
    assert.equal(checks.find((c) => c.id === "non-text-contrast")?.outcome, "failed");
    assert.equal(checks.find((c) => c.id === "headings-labels")?.passed, false);
    assert.equal(checks.find((c) => c.id === "three-flashes")?.outcome, "failed");
    assert.equal(checks.find((c) => c.id === "accessible-auth")?.outcome, "inapplicable");
  } finally {
    await browser.close();
  }
});
