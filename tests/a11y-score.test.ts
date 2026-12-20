import { test } from "node:test";
import assert from "node:assert/strict";
import {
  axeMonitorStyleScore,
  computeAiulIndex,
  computeAiulIndexV1,
  lighthouseStyleScore,
  observationsFromAudit,
  prevalenceOf,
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

test("v1.0 additive penalties still recompute historical reports", () => {
  const mixed = computeAiulIndexV1([
    { ruleId: "a", wcagIds: ["1.1.1"], severity: 5 },
    { ruleId: "b", wcagIds: ["1.4.3"], severity: 4 },
    { ruleId: "c", wcagIds: ["1.3.1"], severity: 3 },
    { ruleId: "d", wcagIds: ["2.4.6"], severity: 2 },
    { ruleId: "e", wcagIds: ["4.1.2"], severity: 1 },
  ]);
  assert.equal(mixed.value, 47);
});

test("v2.0 index is 100 when every applicable check passes", () => {
  const observations = observationsFromAudit({
    pages: [
      page({
        url: "https://example.com",
        passes: [
          { id: "document-title", impact: "serious", tags: ["wcag2a", "wcag242"], nodes: [{}] },
          { id: "html-has-lang", impact: "serious", tags: ["wcag2a", "wcag311"], nodes: [{}] },
        ],
      }),
    ],
  });
  const scored = computeAiulIndex(observations);
  assert.equal(scored.value, 100);
  assert.equal(scored.grade, "A");
  assert.equal(scored.spec, AIUL_INDEX_VERSION);
});

test("v2.0 weights a fully failing serious check by prevalence and impact", () => {
  const observations = observationsFromAudit({
    pages: [
      page({
        url: "https://example.com",
        violations: [
          {
            id: "color-contrast",
            impact: "serious",
            tags: ["wcag2aa", "wcag143"],
            nodes: Array.from({ length: 10 }, () => ({})),
          },
        ],
        passes: [{ id: "document-title", impact: "serious", tags: ["wcag2a", "wcag242"], nodes: [{}] }],
      }),
    ],
  });
  const contrast = observations.find((o) => o.id === "color-contrast");
  assert.ok(contrast);
  assert.equal(prevalenceOf(contrast!), 1);
  // (7*0 + 7*100) / 14 = 50
  assert.equal(computeAiulIndex(observations).value, 50);
});

test("deeper samples with the same failure rate do not lower the v2.0 index", () => {
  const shallow = observationsFromAudit({
    pages: [
      page({
        url: "https://example.com/1",
        violations: [{ id: "color-contrast", impact: "serious", tags: ["wcag2aa", "wcag143"], nodes: [{}, {}, {}, {}, {}] }],
        passes: [{ id: "document-title", impact: "serious", tags: ["wcag2a", "wcag242"], nodes: [{}] }],
      }),
    ],
  });
  const deepPages = Array.from({ length: 10 }, (_, i) =>
    page({
      url: `https://example.com/${i + 1}`,
      violations: [{ id: "color-contrast", impact: "serious", tags: ["wcag2aa", "wcag143"], nodes: [{}, {}, {}, {}, {}] }],
      passes: [{ id: "document-title", impact: "serious", tags: ["wcag2a", "wcag242"], nodes: [{}] }],
    }),
  );
  const deep = observationsFromAudit({ pages: deepPages });
  const shallowScore = computeAiulIndex(shallow).value;
  const deepScore = computeAiulIndex(deep).value;
  assert.equal(shallowScore, deepScore);
});

test("a deeper sample that finds cleaner pages can raise the v2.0 index", () => {
  const shallow = computeAiulIndex(
    observationsFromAudit({
      pages: [
        page({
          url: "https://example.com/1",
          violations: [{ id: "image-alt", impact: "critical", tags: ["wcag2a", "wcag111"], nodes: [{}] }],
        }),
      ],
    }),
  );
  const deepPages = [
    page({
      url: "https://example.com/1",
      violations: [{ id: "image-alt", impact: "critical", tags: ["wcag2a", "wcag111"], nodes: [{}] }],
    }),
    ...Array.from({ length: 9 }, (_, i) =>
      page({
        url: `https://example.com/${i + 2}`,
        passes: [{ id: "image-alt", impact: "critical", tags: ["wcag2a", "wcag111"], nodes: [{}] }],
      }),
    ),
  ];
  const deep = computeAiulIndex(observationsFromAudit({ pages: deepPages }));
  assert.ok(deep.value > shallow.value);
});

test("Lighthouse-style score is a weighted pass/fail average with no partial credit", () => {
  const scored = lighthouseStyleScore([
    page({
      url: "https://example.com",
      violations: [{ id: "image-alt", impact: "critical", tags: ["wcag2a", "wcag111"], nodes: [{}, {}] }],
      passes: [{ id: "document-title", impact: "serious", tags: ["wcag2a", "wcag242"], nodes: [{}] }],
    }),
  ]);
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
