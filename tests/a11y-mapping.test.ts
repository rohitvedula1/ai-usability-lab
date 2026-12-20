import { test } from "node:test";
import assert from "node:assert/strict";
import { AIUL_TO_AXE, AXE_TO_AIUL, SEVERITY_MAPPING_LEGEND, aiulToAxe, axeToAiul } from "../lib/a11y/severity.ts";
import { en301549Ref, section508Ref, standardRefsFor } from "../lib/a11y/standards.ts";
import { findingsFromAxe } from "../lib/a11y/findings.ts";


test("AIUL 1–5 maps deterministically onto axe impact levels", () => {
  assert.equal(aiulToAxe(1), "minor");
  assert.equal(aiulToAxe(2), "minor");
  assert.equal(aiulToAxe(3), "moderate");
  assert.equal(aiulToAxe(4), "serious");
  assert.equal(aiulToAxe(5), "critical");
  assert.equal(axeToAiul("minor"), 2);
  assert.equal(axeToAiul("moderate"), 3);
  assert.equal(axeToAiul("serious"), 4);
  assert.equal(axeToAiul("critical"), 5);
  assert.equal(SEVERITY_MAPPING_LEGEND.length, 5);
  assert.equal(AIUL_TO_AXE[4], "serious");
  assert.equal(AXE_TO_AIUL.critical, 5);
});

test("WCAG 2.0 criteria map to EN 301 549 clause 9 and Revised Section 508", () => {
  assert.equal(en301549Ref("1.1.1"), "EN 301 549 v3.2.1 clause 9.1.1.1");
  assert.match(section508Ref("1.1.1"), /Revised Section 508 §E205.4/);
  assert.match(section508Ref("1.1.1"), /1\.1\.1/);
});

test("WCAG 2.1 criteria are in EN 301 549 v3.2.1 and outside Revised Section 508", () => {
  assert.equal(en301549Ref("1.4.10"), "EN 301 549 v3.2.1 clause 9.1.4.10");
  assert.match(section508Ref("1.4.10"), /Not incorporated in Revised Section 508/);
});

test("WCAG 2.2-only criteria are outside EN 301 549 v3.2.1 and Revised Section 508", () => {
  assert.match(en301549Ref("2.5.8"), /Not in EN 301 549 v3.2.1/);
  assert.match(section508Ref("2.5.8"), /Not incorporated in Revised Section 508/);
});

test("structured findings carry both cross-references", () => {
  const findings = findingsFromAxe([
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
  ]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, 5);
  assert.equal(findings[0].axeImpact, "critical");
  assert.match(findings[0].standards.en301549, /9\.1\.1\.1/);
  assert.match(findings[0].standards.section508, /E205\.4/);
  const refs = standardRefsFor(["1.4.3"]);
  assert.match(refs.en301549, /9\.1\.4\.3/);
});

test("the same axe rule on two viewports is one finding", () => {
  const page = {
    url: "https://example.com/",
    violations: [
      {
        id: "image-alt",
        impact: "critical" as const,
        tags: ["wcag2a", "wcag111"],
        help: "Images must have alternate text",
        nodes: [{ html: "<img>", target: ["img"] }],
      },
    ],
    incomplete: [],
    passes: [],
    inapplicable: [],
  };
  const findings = findingsFromAxe([
    { ...page, viewport: "desktop" },
    { ...page, viewport: "mobile" },
  ]);
  assert.equal(findings.length, 1);
  assert.match(findings[0].viewport, /desktop/);
  assert.match(findings[0].viewport, /mobile/);
});

test("best-practice findings still print EN 301 549 and Section 508 lines", () => {
  const refs = standardRefsFor([]);
  assert.match(refs.en301549, /EN 301 549/);
  assert.match(refs.section508, /Section 508/);
});
