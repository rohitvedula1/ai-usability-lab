import { standardRefsFor } from "./standards.ts";
import { axeToAiul, normalizeAxeImpact } from "./severity.ts";
import type { A11yFinding, AiJudgementReport, AxeImpact, AxePageResult, ScriptedCheckResult } from "./types.ts";
import { criteriaFromAxeTags } from "./wcag22.ts";

const AFFECTED: Record<string, string> = {
  "image-alt": "People who cannot see the image, including screen-reader users.",
  "button-name": "People who use a screen reader or voice control.",
  "link-name": "People who use a screen reader or voice control.",
  "link-text": "People who use a screen reader or voice control and hear the link text out of context.",
  label: "People who use a screen reader, and anyone who needs a visible label.",
  "placeholder-label": "People who use a screen reader, and anyone who needs a persistent label.",
  "field-grouping": "Screen-reader users who need related options announced as a group.",
  "duplicate-id": "Screen-reader users and anyone whose labels or ARIA references resolve to the wrong element.",
  "table-headers": "Screen-reader users who navigate tables by header.",
  orientation: "People who use a mounted device or cannot rotate the screen.",
  "non-text-contrast": "People with low vision who need to perceive control boundaries.",
  "hover-focus-content": "People who need to dismiss or hover over extra content without losing it.",
  "headings-labels": "People who scan headings or fill in forms.",
  "character-shortcuts": "People who use speech input or keyboard shortcuts accidentally.",
  "three-flashes": "People with photosensitive seizure disorders.",
  "meaningful-sequence": "People who read content in DOM or screen-reader order.",
  "multiple-ways": "People who rely on search, navigation, or sitemaps to find pages.",
  "focus-not-obscured": "Keyboard users who need to see the focused control.",
  "on-focus": "Keyboard users who do not expect a context change on focus.",
  "consistent-navigation": "People who learn a repeated navigation pattern.",
  "consistent-identification": "People who look for the same name on repeated controls.",
  "consistent-help": "People who look for help in a consistent place.",
  "error-identification": "People who need errors identified in text.",
  "error-suggestion": "People who need a hint to correct an input error.",
  "accessible-auth": "People who paste passwords or use password managers.",
  "status-messages": "Screen-reader users who need status updates announced.",
  "keyboard-trap": "Keyboard users who cannot move focus away from a control.",
  "keyboard-unreachable": "Keyboard users who cannot reach a menu, tab, or dialog.",
  "keyboard-tab-order": "Keyboard users who rely on a logical focus order.",
  "color-contrast": "People with low vision or colour-vision deficiency.",
  "html-has-lang": "Screen-reader users, who need the page language to choose a voice.",
  "document-title": "Screen-reader users and anyone navigating by page title.",
  "focus-visible": "Keyboard users who need to see where focus is.",
  reflow: "People who zoom or use a small screen.",
  "ai-alt-text-quality": "People who cannot see the image and rely on the text alternative.",
  "ai-link-purpose": "People who use a screen reader or voice control and hear the link out of context.",
};

const SCRIPT_TITLES: Record<string, string> = {
  reflow: "Content does not reflow at 320 CSS pixels",
  focus: "Keyboard focus is not visible",
  "text-spacing": "Text spacing causes overflow",
  "link-text": "Link text is missing or ambiguous",
  "placeholder-label": "Form field uses a placeholder as its only label",
  "field-grouping": "Related form fields are not grouped",
  "duplicate-id": "Duplicate ID on an accessibility or interactive element",
  "table-headers": "Data table is missing proper headers",
  "keyboard-trap": "Keyboard focus is trapped",
  "keyboard-unreachable": "Interactive widget is not reachable by keyboard",
  "keyboard-tab-order": "Tab order is broken",
  orientation: "Content is locked to one display orientation",
  "non-text-contrast": "UI control contrast is below 3:1",
  "hover-focus-content": "Hover or focus content is not dismissible or hoverable",
  "headings-labels": "Heading or label is empty, generic, or ambiguous",
  "character-shortcuts": "Single-character keyboard shortcut is active",
  "three-flashes": "Content flashes more than three times per second",
  "meaningful-sequence": "Visual order does not match DOM reading order",
  "multiple-ways": "Pages cannot be located in more than one way",
  "focus-not-obscured": "Keyboard focus is completely obscured",
  "on-focus": "Receiving focus changes context",
  "consistent-navigation": "Repeated navigation is not in a consistent order",
  "consistent-identification": "Repeated controls are identified inconsistently",
  "consistent-help": "Help mechanisms are not in a consistent place",
  "error-identification": "Input errors are not identified in text",
  "error-suggestion": "Input errors do not include a correction suggestion",
  "accessible-auth": "Authentication blocks paste or password managers",
  "status-messages": "Status message is not programmatically available",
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
    const outcome = check.outcome ?? (check.passed ? "passed" : "failed");
    if (outcome !== "failed") continue;
    const impact: AxeImpact = check.impact ?? "serious";
    const items = check.failures?.length
      ? check.failures
      : [{ selector: "", html: "", detail: check.detail }];
    for (const item of items) {
      n += 1;
      findings.push({
        id: `S${n}`,
        title: SCRIPT_TITLES[check.id] || check.detail,
        ruleId: `scripted-${check.id}`,
        wcagIds: check.criterionIds,
        severity: axeToAiul(impact),
        axeImpact: impact,
        method: "scripted check",
        pageUrl: check.url,
        viewport: "scripted",
        selector: item.selector,
        html: item.html,
        help: item.detail || check.detail,
        standards: standardRefsFor(check.criterionIds),
        affectedUsers: AFFECTED[check.id] || "People who rely on the affected success criterion.",
        remediation: item.detail || check.detail,
      });
    }
  }
  return findings;
}

export function findingsFromAi(report: AiJudgementReport): A11yFinding[] {
  if (report.status !== "evaluated") return [];
  const findings: A11yFinding[] = [];
  let n = 0;
  for (const item of report.items) {
    if (item.verdict !== "poor") continue;
    n += 1;
    const alt = item.kind === "alt-text";
    const wcagIds = alt ? ["1.1.1"] : ["2.4.4"];
    findings.push({
      id: `J${n}`,
      title: alt ? "Alt text is not a meaningful description in context" : "Link purpose is not clear in context",
      ruleId: alt ? "ai-alt-text-quality" : "ai-link-purpose",
      wcagIds,
      severity: 3,
      axeImpact: "moderate",
      method: "AI judgement",
      pageUrl: item.pageUrl,
      viewport: "ai",
      selector: item.selector,
      html: "",
      help: item.reason,
      standards: standardRefsFor(wcagIds),
      affectedUsers: AFFECTED[alt ? "ai-alt-text-quality" : "ai-link-purpose"],
      remediation: alt
        ? "Replace generic, filename, or redundant alt text with a short description of the image in context."
        : "Rewrite the link text so the destination is clear from the link and its surrounding context.",
    });
  }
  return findings;
}
