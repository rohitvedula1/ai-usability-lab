import { test } from "node:test";
import assert from "node:assert/strict";
import { assembleAccessibilityReport } from "../lib/a11y/assemble.ts";
import { PARTIAL_CONFORMANCE_LABEL } from "../lib/a11y/conformance.ts";
import { WCAG_22_AA } from "../lib/a11y/wcag22.ts";
import type { AxePageResult } from "../lib/a11y/types.ts";

const pages: AxePageResult[] = [
  {
    url: "https://example.com/",
    viewport: "desktop",
    violations: [
      {
        id: "image-alt",
        impact: "critical",
        tags: ["wcag2a", "wcag111"],
        help: "Images must have alternate text",
        nodes: [{ html: "<img src='x'>", target: ["img"] }],
      },
    ],
    incomplete: [],
    passes: [
      { id: "document-title", impact: "serious", tags: ["wcag2a", "wcag242"], nodes: [{}] },
      { id: "html-has-lang", impact: "serious", tags: ["wcag2a", "wcag311"], nodes: [{}] },
    ],
    inapplicable: [{ id: "video-caption", impact: "critical", tags: ["wcag2a", "wcag122"], nodes: [] }],
  },
  {
    url: "https://example.com/",
    viewport: "mobile",
    violations: [],
    incomplete: [],
    passes: [
      { id: "image-alt", impact: "critical", tags: ["wcag2a", "wcag111"], nodes: [{}] },
      { id: "document-title", impact: "serious", tags: ["wcag2a", "wcag242"], nodes: [{}] },
    ],
    inapplicable: [],
  },
];

test("WCAG 2.2 A/AA catalogue has 55 criteria and omits 4.1.1", () => {
  assert.equal(WCAG_22_AA.length, 55);
  assert.equal(WCAG_22_AA.some((c) => c.id === "4.1.1"), false);
  assert.equal(WCAG_22_AA.some((c) => c.id === "2.5.8"), true);
});

test("partial conformance snapshot uses VPAT wording, method per row, and Not evaluated", () => {
  const report = assembleAccessibilityReport({
    targetUrl: "https://example.com/",
    generatedAt: "2026-12-20T10:00:00.000Z",
    axeVersion: "4.11.0",
    pages,
    hasMedia: false,
  });
  assert.equal(report.conformance.label, PARTIAL_CONFORMANCE_LABEL);
  assert.match(report.conformance.disclaimer, /not an Accessibility Conformance Report/);
  assert.equal(report.conformance.rows.length, 55);

  const alt = report.conformance.rows.find((r) => r.criterionId === "1.1.1");
  assert.equal(alt?.conformance, "Partially supports");
  assert.equal(alt?.method, "axe rule");

  const onlyFail = assembleAccessibilityReport({
    targetUrl: "https://example.com/",
    axeVersion: "4.11.0",
    pages: [
      {
        url: "https://example.com/",
        viewport: "desktop",
        violations: [
          {
            id: "image-alt",
            impact: "critical",
            tags: ["wcag2a", "wcag111"],
            help: "Images must have alternate text",
            nodes: [{ html: "<img>", target: ["img"] }],
          },
        ],
        incomplete: [],
        passes: [],
        inapplicable: [],
      },
    ],
  });
  assert.equal(onlyFail.conformance.rows.find((r) => r.criterionId === "1.1.1")?.conformance, "Does not support");
  assert.equal(onlyFail.findings[0]?.standards.en301549.includes("9.1.1.1"), true);

  const title = report.conformance.rows.find((r) => r.criterionId === "2.4.2");
  assert.equal(title?.conformance, "Supports");

  const captions = report.conformance.rows.find((r) => r.criterionId === "1.2.2");
  assert.equal(captions?.conformance, "Not applicable");

  const keyboard = report.conformance.rows.find((r) => r.criterionId === "2.1.2");
  assert.equal(keyboard?.conformance, "Not evaluated");
  assert.equal(keyboard?.method, "scripted check");

  const terms = new Set(report.conformance.rows.map((r) => r.conformance));
  for (const term of ["Supports", "Partially supports", "Not applicable", "Not evaluated"] as const) {
    assert.equal(terms.has(term), true);
  }
});

test("coverage line counts evaluated criteria against 55", () => {
  const report = assembleAccessibilityReport({
    targetUrl: "https://example.com/",
    axeVersion: "4.11.0",
    pages,
    hasMedia: false,
  });
  assert.match(report.scores.coverage.line, /of 55 WCAG 2.2 A\/AA criteria evaluated/);
  assert.ok(report.scores.coverage.evaluated > 0);
  assert.ok(report.scores.coverage.evaluated < 55);
  assert.equal(report.specVersion, "AIUL Accessibility Index v2.0");
});
