import { standardRefsFor } from "./standards.ts";
import { axeToAiul, normalizeAxeImpact } from "./severity.ts";
import type { A11yFinding, AxePageResult, ScriptedCheckResult } from "./types.ts";
import { criteriaFromAxeTags } from "./wcag22.ts";

const AFFECTED: Record<string, string> = {
  "image-alt": "People who cannot see the image, including screen-reader users.",
  "button-name": "People who use a screen reader or voice control.",
  "link-name": "People who use a screen reader or voice control.",
  label: "People who use a screen reader, and anyone who needs a visible label.",
  "color-contrast": "People with low vision or colour-vision deficiency.",
  "html-has-lang": "Screen-reader users, who need the page language to choose a voice.",
  "document-title": "Screen-reader users and anyone navigating by page title.",
  "focus-visible": "Keyboard users who need to see where focus is.",
  reflow: "People who zoom or use a small screen.",
};

export function findingsFromAxe(pages: readonly AxePageResult[]): A11yFinding[] {
  const findings: A11yFinding[] = [];
  const seen = new Map<string, A11yFinding>();
  let n = 0;
  for (const page of pages) {
    for (const rule of page.violations) {
      const wcagIds = criteriaFromAxeTags(rule.tags);
      const impact = normalizeAxeImpact(rule.impact);
      const node = rule.nodes[0];
      const selector = node?.target?.join(" ") || "";
      const key = `${rule.id}|${page.url}|${selector}`;
      const existing = seen.get(key);
      if (existing) {
        if (!existing.viewport.includes(page.viewport)) existing.viewport = `${existing.viewport}; ${page.viewport}`;
        continue;
      }
      n += 1;
      const finding: A11yFinding = {
        id: `A${n}`,
        title: rule.help || rule.id,
        ruleId: rule.id,
        wcagIds,
        severity: axeToAiul(impact),
        axeImpact: impact,
        method: "axe rule",
        pageUrl: page.url,
        viewport: page.viewport,
        selector,
        html: node?.html || "",
        help: rule.help || rule.description || rule.id,
        standards: standardRefsFor(wcagIds),
        affectedUsers: AFFECTED[rule.id] || "People who rely on the affected success criterion.",
        remediation: rule.helpUrl ? `See ${rule.helpUrl}` : `Fix axe rule ${rule.id}.`,
      };
      seen.set(key, finding);
      findings.push(finding);
    }
  }
  return findings;
}

export function findingsFromScripted(checks: readonly ScriptedCheckResult[]): A11yFinding[] {
  const findings: A11yFinding[] = [];
  let n = 0;
  for (const check of checks) {
    if (check.passed) continue;
    n += 1;
    const impact = check.id === "reflow" ? "serious" : "serious";
    findings.push({
      id: `S${n}`,
      title: check.id === "reflow" ? "Content does not reflow at 320 CSS pixels" : check.id === "focus" ? "Keyboard focus is not visible" : check.detail,
      ruleId: `scripted-${check.id}`,
      wcagIds: check.criterionIds,
      severity: axeToAiul(impact),
      axeImpact: impact,
      method: "scripted check",
      pageUrl: check.url,
      viewport: "scripted",
      selector: "",
      html: "",
      help: check.detail,
      standards: standardRefsFor(check.criterionIds),
      affectedUsers: AFFECTED[check.id] || "People who rely on the affected success criterion.",
      remediation: check.detail,
    });
  }
  return findings;
}
