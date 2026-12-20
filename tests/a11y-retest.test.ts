import { test } from "node:test";
import assert from "node:assert/strict";
import { assembleAccessibilityReport } from "../lib/a11y/assemble.ts";
import { diffRetest, findingKey } from "../lib/a11y/retest.ts";
import type { AxePageResult } from "../lib/a11y/types.ts";

function reportWith(violations: AxePageResult["violations"], generatedAt: string) {
  return assembleAccessibilityReport({
    targetUrl: "https://example.com/",
    generatedAt,
    axeVersion: "4.14.1",
    pages: [
      {
        url: "https://example.com/",
        viewport: "desktop",
        violations,
        incomplete: [],
        passes: [{ id: "document-title", impact: "serious", tags: ["wcag2a", "wcag242"], nodes: [{}] }],
        inapplicable: [],
      },
    ],
  });
}

test("retest classifies closed, open, and new findings and reports the score delta", () => {
  const baseline = reportWith(
    [
      { id: "image-alt", impact: "critical", tags: ["wcag2a", "wcag111"], help: "alt", nodes: [{ target: ["img.hero"] }] },
      { id: "label", impact: "critical", tags: ["wcag2a", "wcag412"], help: "label", nodes: [{ target: ["input#q"] }] },
    ],
    "2026-12-01T00:00:00.000Z",
  );
  const current = reportWith(
    [
      { id: "label", impact: "critical", tags: ["wcag2a", "wcag412"], help: "label", nodes: [{ target: ["input#q"] }] },
      { id: "color-contrast", impact: "serious", tags: ["wcag2aa", "wcag143"], help: "contrast", nodes: [{ target: ["p.lead"] }] },
    ],
    "2026-12-20T00:00:00.000Z",
  );
  const diff = diffRetest(baseline, current);
  assert.equal(diff.closed.length, 1);
  assert.equal(diff.closed[0].ruleId, "image-alt");
  assert.equal(diff.open.length, 1);
  assert.equal(diff.open[0].ruleId, "label");
  assert.equal(diff.newFindings.length, 1);
  assert.equal(diff.newFindings[0].ruleId, "color-contrast");
  assert.equal(diff.baselineScore, baseline.scores.aiul.value);
  assert.equal(diff.currentScore, current.scores.aiul.value);
  assert.equal(diff.scoreDelta, current.scores.aiul.value - baseline.scores.aiul.value);
  assert.match(diff.summary, /closed/);
  assert.match(diff.summary, /open/);
  assert.match(diff.summary, /new/);
});

test("finding keys stay stable across trailing slashes", () => {
  assert.equal(
    findingKey({ ruleId: "label", pageUrl: "https://example.com/", selector: "input", wcagIds: ["4.1.2"] }),
    findingKey({ ruleId: "label", pageUrl: "https://example.com", selector: "input", wcagIds: ["4.1.2"] }),
  );
});
