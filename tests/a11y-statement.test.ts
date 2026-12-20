import { test } from "node:test";
import assert from "node:assert/strict";
import {
  draftGovUkStatement,
  evaluateStatementHtml,
  extractAccessibilityLinks,
  summariseStatementCheck,
} from "../lib/a11y/statement.ts";
import { assembleAccessibilityReport } from "../lib/a11y/assemble.ts";
import { renderAccessibilityHtml } from "../lib/a11y/render-html.ts";

const GOVUK = `
<html><body>
<h1>Accessibility statement</h1>
<p>This website is partially compliant with the Web Content Accessibility Guidelines version 2.2 AA standard.</p>
<h2>Non-accessible content</h2>
<p>The non-compliance is listed below.</p>
<p>This statement was prepared on 1 March 2026. The statement was last reviewed on 1 March 2026.</p>
<h2>Feedback and contact information</h2>
<p>Email the feedback form at accessibility@example.gov.uk</p>
<h2>Enforcement procedure</h2>
<p>The Equality and Human Rights Commission (EHRC) is responsible for enforcing the accessibility regulations. Contact the Equality Advisory and Support Service (EASS).</p>
</body></html>
`;

test("statement links are found in footer and navigation markup", () => {
  const html = `<footer><a href="/accessibility-statement">Accessibility statement</a></footer>
    <nav><a href="https://example.com/help">Help</a></nav>`;
  const links = extractAccessibilityLinks(html, "https://example.com/");
  assert.deepEqual(links, ["https://example.com/accessibility-statement"]);
});

test("GOV.UK model requirements are detected on a complete statement", () => {
  const reqs = evaluateStatementHtml(GOVUK);
  assert.equal(reqs.length, 5);
  assert.equal(reqs.every((r) => r.met), true);
  const check = summariseStatementCheck({
    found: true,
    url: "https://example.com/accessibility-statement",
    source: "link",
    html: GOVUK,
  });
  assert.equal(check.found, true);
  assert.equal(check.metCount, 5);
});

test("a missing statement is reported as not found", () => {
  const check = summariseStatementCheck({ found: false, url: null, source: "none" });
  assert.equal(check.found, false);
  assert.equal(check.metCount, 0);
  assert.match(check.summary, /No accessibility statement was found/);
});

test("draft statement uses GOV.UK model format and audit findings", () => {
  const draft = draftGovUkStatement({
    siteName: "Example",
    siteUrl: "https://example.com/",
    generatedAt: "2026-12-20T10:00:00.000Z",
    testedUrls: ["https://example.com/"],
    findings: [
      {
        id: "A1",
        title: "Images must have alternate text",
        ruleId: "image-alt",
        wcagIds: ["1.1.1"],
        severity: 5,
        axeImpact: "critical",
        method: "axe rule",
        pageUrl: "https://example.com/",
        viewport: "desktop",
        selector: "img",
        html: "<img>",
        help: "Images must have alternate text",
        standards: {
          wcag: "WCAG 2.2 SC 1.1.1",
          en301549: "EN 301 549 v3.2.1 clause 9.1.1.1",
          section508: "Revised Section 508 §E205.4 (WCAG 2.0 SC 1.1.1 Non-text Content)",
        },
        affectedUsers: "Screen-reader users",
        remediation: "Add alt text",
      },
    ],
  });
  assert.match(draft, /Accessibility statement/);
  assert.match(draft, /Compliance status/);
  assert.match(draft, /not compliant/);
  assert.match(draft, /Non-accessible content/);
  assert.match(draft, /prepared on 20 December 2026/);
  assert.match(draft, /Feedback and contact information/);
  assert.match(draft, /Enforcement procedure/);
  assert.match(draft, /Equality and Human Rights Commission/);
  assert.match(draft, /1\.1\.1/);
  assert.match(draft, /https:\/\/example.com\//);
});

test("HTML report includes the six benchmark sections", () => {
  const report = assembleAccessibilityReport({
    targetUrl: "https://example.com/",
    generatedAt: "2026-12-20T10:00:00.000Z",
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
        incomplete: [{ id: "color-contrast", impact: "serious", tags: ["wcag2aa", "wcag143"], nodes: [{}] }],
        passes: [{ id: "document-title", impact: "serious", tags: ["wcag2a", "wcag242"], nodes: [{}] }],
        inapplicable: [],
      },
    ],
    statementCheck: summariseStatementCheck({
      found: true,
      url: "https://example.com/accessibility",
      source: "standard-path",
      html: GOVUK,
    }),
  });
  const html = renderAccessibilityHtml(report);
  assert.match(html, /Partial conformance snapshot/);
  assert.match(html, /AIUL Accessibility Index v2.0/);
  assert.match(html, /Lighthouse-style/);
  assert.match(html, /axe-Monitor-style/);
  assert.match(html, /needs review/);
  assert.match(html, /of 55 WCAG 2.2 A\/AA criteria evaluated/);
  assert.match(html, /axe impact/);
  assert.match(html, /EN 301 549/);
  assert.match(html, /Section 508/);
  assert.match(html, /Accessibility statement check/);
  assert.match(html, /Draft accessibility statement \(GOV.UK model format\)/);
  assert.match(html, /Supports|Partially supports|Does not support|Not applicable|Not evaluated/);
});
