import { test } from "node:test";
import assert from "node:assert/strict";
import { assembleAccessibilityReport } from "../lib/a11y/assemble.ts";
import { assertEarlShape, conformanceToEarl, earlOutcomesPresent } from "../lib/a11y/earl.ts";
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
        nodes: [{ html: "<img>", target: ["img"] }],
      },
    ],
    incomplete: [{ id: "color-contrast", impact: "serious", tags: ["wcag2aa", "wcag143"], nodes: [{}] }],
    passes: [{ id: "document-title", impact: "serious", tags: ["wcag2a", "wcag242"], nodes: [{}] }],
    inapplicable: [{ id: "video-caption", impact: "critical", tags: ["wcag2a", "wcag122"], nodes: [] }],
  },
];

test("conformance terms map onto EARL outcomes", () => {
  assert.equal(conformanceToEarl("Supports"), "passed");
  assert.equal(conformanceToEarl("Does not support"), "failed");
  assert.equal(conformanceToEarl("Partially supports"), "failed");
  assert.equal(conformanceToEarl("Not applicable"), "inapplicable");
  assert.equal(conformanceToEarl("Not evaluated"), "untested");
});

test("EARL JSON-LD export has context, graph, and valid outcomes", () => {
  const report = assembleAccessibilityReport({
    targetUrl: "https://example.com/",
    generatedAt: "2026-12-20T10:00:00.000Z",
    axeVersion: "4.14.1",
    pages,
    hasMedia: false,
  });
  assert.deepEqual(assertEarlShape(report.earl.jsonld), []);
  const outcomes = earlOutcomesPresent(report.earl.jsonld);
  for (const needed of ["passed", "failed", "inapplicable", "untested"] as const) {
    assert.equal(outcomes.has(needed), true, `missing ${needed}`);
  }
  assert.equal(outcomes.has("cantTell") || outcomes.has("untested"), true);
  const graph = report.earl.jsonld["@graph"] as { "@type": string }[];
  assert.ok(graph.some((n) => n["@type"] === "earl:TestSubject" || (Array.isArray(n["@type"]) && false)));
  assert.ok(graph.some((n) => String(n["@type"]).includes("TestSubject") || n["@type"] === "earl:TestSubject"));
});

test("WCAG-EM Report Tool document includes structured and random samples plus step4 assertions", () => {
  const report = assembleAccessibilityReport({
    targetUrl: "https://example.com/",
    axeVersion: "4.14.1",
    pages,
  });
  const doc = report.earl.wcagEm;
  assert.equal(doc["@type"], "Evaluation");
  assert.ok(doc.step3a);
  assert.ok(doc.step3b);
  assert.ok(Array.isArray(doc.step4));
  assert.equal((doc.step4 as unknown[]).length, 55);
  const outcomes = new Set(
    (doc.step4 as { "earl:result": { "earl:outcome": string } }[]).map((a) => a["earl:result"]["earl:outcome"]),
  );
  for (const outcome of outcomes) {
    assert.match(outcome, /^earl:(passed|failed|inapplicable|cantTell|untested)$/);
  }
});
