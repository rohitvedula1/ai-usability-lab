import { test } from "node:test";
import assert from "node:assert/strict";
import {
  axeMonitorStyleScore,
  computeAiulIndex,
  lighthouseStyleScore,
  rawAxeCounts,
} from "../lib/a11y/score.ts";
import { AIUL_INDEX_VERSION } from "../lib/a11y/types.ts";
import type { AxePageResult } from "../lib/a11y/types.ts";

function page(partial: Partial<AxePageResult> & Pick<AxePageResult, "url">): AxePageResult {
  return {
    viewport: "desktop",
    violations: [],
    incomplete: [],
    passes: [],
    inapplicable: [],
    ...partial,
  };
}

test("AIUL index starts at 100 and subtracts 25/15/8/4/1 once per distinct finding", () => {
  const clean = computeAiulIndex([]);
  assert.equal(clean.value, 100);
  assert.equal(clean.grade, "A");
  assert.equal(clean.spec, AIUL_INDEX_VERSION);

  const one = computeAiulIndex([{ ruleId: "color-contrast", wcagIds: ["1.4.3"], severity: 4 }]);
  assert.equal(one.value, 85);
  assert.equal(one.grade, "B");

  const mixed = computeAiulIndex([
    { ruleId: "a", wcagIds: ["1.1.1"], severity: 5 },
    { ruleId: "b", wcagIds: ["1.4.3"], severity: 4 },
    { ruleId: "c", wcagIds: ["1.3.1"], severity: 3 },
    { ruleId: "d", wcagIds: ["2.4.6"], severity: 2 },
    { ruleId: "e", wcagIds: ["4.1.2"], severity: 1 },
  ]);
  assert.equal(mixed.value, 47);
  assert.equal(mixed.grade, "F");
});

test("repeat findings of the same rule do not stack the penalty", () => {
  const once = computeAiulIndex([{ ruleId: "image-alt", wcagIds: ["1.1.1"], severity: 5 }]);
  const twice = computeAiulIndex([
    { ruleId: "image-alt", wcagIds: ["1.1.1"], severity: 5 },
    { ruleId: "image-alt", wcagIds: ["1.1.1"], severity: 4 },
  ]);
  assert.equal(once.value, 75);
  assert.equal(twice.value, 75);
});

test("Lighthouse-style score is a weighted pass/fail average with no partial credit", () => {
  const scored = lighthouseStyleScore([
    page({
      url: "https://example.com",
      violations: [{ id: "image-alt", impact: "critical", tags: ["wcag2a", "wcag111"], nodes: [{}, {}] }],
      passes: [{ id: "document-title", impact: "serious", tags: ["wcag2a", "wcag242"], nodes: [{}] }],
    }),
  ]);
  // 7 / (10+7) = 41.176 → 41
  assert.equal(scored.value, 41);
});

test("Lighthouse-style score ignores best-practice rules that have no WCAG tag", () => {
  const scored = lighthouseStyleScore([
    page({
      url: "https://example.com",
      violations: [{ id: "region", impact: "moderate", tags: ["best-practice"], nodes: [{}] }],
      passes: [{ id: "document-title", impact: "serious", tags: ["wcag2a", "wcag242"], nodes: [{}] }],
    }),
  ]);
  assert.equal(scored.value, 100);
});

test("axe-Monitor-style score uses worst WCAG violation per page", () => {
  const result = axeMonitorStyleScore([
    page({
      url: "https://example.com/a",
      violations: [{ id: "image-alt", impact: "critical", tags: ["wcag2a", "wcag111"], nodes: [{}] }],
    }),
    page({
      url: "https://example.com/b",
      violations: [{ id: "color-contrast", impact: "serious", tags: ["wcag2aa", "wcag143"], nodes: [{}] }],
    }),
    page({ url: "https://example.com/c" }),
  ]);
  // (0.4*1 + 0.8*0 + 1) / 3 = 46.666 → 46.7
  assert.equal(result.value, 46.7);
  assert.equal(result.pages[0].pageScore, 0);
  assert.equal(result.pages[1].pageScore, 40);
  assert.equal(result.pages[2].pageScore, 100);
});

test("raw axe counts include violations, incomplete, and passes", () => {
  const counts = rawAxeCounts([
    page({
      url: "https://example.com",
      violations: [{ id: "label", impact: "critical", tags: ["wcag2a", "wcag412"], nodes: [{}, {}] }],
      incomplete: [{ id: "color-contrast", impact: "serious", tags: ["wcag2aa", "wcag143"], nodes: [{}] }],
      passes: [
        { id: "document-title", impact: "serious", tags: ["wcag2a", "wcag242"], nodes: [{}] },
        { id: "html-has-lang", impact: "serious", tags: ["wcag2a", "wcag311"], nodes: [{}] },
      ],
    }),
  ]);
  assert.equal(counts.violations, 1);
  assert.equal(counts.incomplete, 1);
  assert.equal(counts.passes, 2);
  assert.equal(counts.affectedElements, 2);
});
