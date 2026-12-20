import { AIUL_INDEX_VERSION, AIUL_INDEX_VERSION_V1, WCAG_AA_CRITERION_COUNT } from "./types.ts";
import type {
  A11yFinding,
  AxeImpact,
  AxePageResult,
  AxeRuleResult,
  RawAxeCounts,
  RecognisedScores,
  ScriptedCheckResult,
} from "./types.ts";
import { isWcagTagged } from "./wcag22.ts";
import { normalizeAxeImpact } from "./severity.ts";

/** v1.0 penalty applied once per distinct finding, by AIUL severity 1–5. Kept for the changelog. */
export const SEVERITY_PENALTY: Record<1 | 2 | 3 | 4 | 5, number> = {
  5: 25,
  4: 15,
  3: 8,
  2: 4,
  1: 1,
};

/** Lighthouse-style weights from axe user-impact assessments. Also used by Index v2.0. */
export const LIGHTHOUSE_WEIGHT: Record<AxeImpact, number> = {
  critical: 10,
  serious: 7,
  moderate: 3,
  minor: 1,
};

export const GRADE_BANDS: { min: number; grade: string; band: string }[] = [
  { min: 90, grade: "A", band: "Strong observed accessibility" },
  { min: 75, grade: "B", band: "Good, with issues to address" },
  { min: 50, grade: "C", band: "Significant improvements needed" },
  { min: 0, grade: "F", band: "Serious barriers observed" },
];

export function gradeFor(score: number): { grade: string; band: string } {
  for (const row of GRADE_BANDS) {
    if (score >= row.min) return { grade: row.grade, band: row.band };
  }
  return { grade: "F", band: "Serious barriers observed" };
}

/** One applicable check, aggregated across the tested sample. */
export interface CheckObservation {
  id: string;
  impact: AxeImpact;
  pagesApplicable: number;
  pagesFailed: number;
  elementsTested: number;
  elementsFailed: number;
}

function pageKey(url: string, viewport: string): string {
  return `${url} @ ${viewport}`;
}

function ruleElementCount(rule: AxeRuleResult): number {
  return Math.max(rule.nodes.length, 1);
}

/**
 * Build check observations from axe page results and scripted / AI checks.
 * A check that never applied is omitted, so adding inapplicable checks does not move the index.
 */
export function observationsFromAudit(input: {
  pages: readonly AxePageResult[];
  scripted?: readonly ScriptedCheckResult[];
}): CheckObservation[] {
  const byId = new Map<
    string,
    {
      impact: AxeImpact;
      applicable: Set<string>;
      failed: Set<string>;
      elementsTested: number;
      elementsFailed: number;
    }
  >();

  const touch = (id: string, impact: AxeImpact) => {
    let row = byId.get(id);
    if (!row) {
      row = { impact, applicable: new Set(), failed: new Set(), elementsTested: 0, elementsFailed: 0 };
      byId.set(id, row);
    } else if (LIGHTHOUSE_WEIGHT[impact] > LIGHTHOUSE_WEIGHT[row.impact]) {
      row.impact = impact;
    }
    return row;
  };

  for (const page of input.pages) {
    const key = pageKey(page.url, page.viewport);
    const mark = (rule: AxeRuleResult, failed: boolean) => {
      const impact = normalizeAxeImpact(rule.impact);
      const row = touch(rule.id, impact);
      row.applicable.add(key);
      const n = ruleElementCount(rule);
      row.elementsTested += n;
      if (failed) {
        row.failed.add(key);
        row.elementsFailed += rule.nodes.length || 1;
      }
    };
    for (const rule of page.passes) mark(rule, false);
    for (const rule of page.violations) mark(rule, true);
  }

  for (const check of input.scripted ?? []) {
    const outcome = check.outcome ?? (check.passed ? "passed" : "failed");
    if (outcome === "inapplicable" || outcome === "unevaluated") continue;
    const impact = check.impact ?? "serious";
    const row = touch(check.id, impact);
    row.applicable.add(check.url);
    const tested = check.elementsTested ?? 1;
    const failed = check.elementsFailed ?? (outcome === "passed" ? 0 : Math.max(check.failures?.length ?? 1, 1));
    row.elementsTested += tested;
    row.elementsFailed += failed;
    if (outcome === "failed") row.failed.add(check.url);
  }

  return [...byId.entries()].map(([id, row]) => ({
    id,
    impact: row.impact,
    pagesApplicable: row.applicable.size,
    pagesFailed: row.failed.size,
    elementsTested: row.elementsTested,
    elementsFailed: row.elementsFailed,
  }));
}

export function prevalenceOf(obs: CheckObservation): number {
  if (obs.pagesApplicable <= 0) return 0;
  const pageShare = Math.min(1, obs.pagesFailed / obs.pagesApplicable);
  const elementShare =
    obs.elementsTested > 0 ? Math.min(1, obs.elementsFailed / obs.elementsTested) : pageShare;
  return (pageShare + elementShare) / 2;
}

/**
 * AIUL Accessibility Index v2.0.
 * Weighted average of per-check scores. Each check score is 100 × (1 − prevalence).
 * Prevalence is the mean of the share of applicable pages that failed and the share of
 * tested elements that failed. Weights follow axe impact (critical 10, serious 7, moderate 3, minor 1).
 * Coverage is reported separately and does not enter the formula.
 */
export function computeAiulIndex(observations: readonly CheckObservation[]): {
  value: number;
  grade: string;
  band: string;
  spec: string;
  explanation: string;
} {
  const applicable = observations.filter((o) => o.pagesApplicable > 0);
  if (applicable.length === 0) {
    const { grade, band } = gradeFor(100);
    return {
      value: 100,
      grade,
      band,
      spec: AIUL_INDEX_VERSION,
      explanation: `No applicable checks ran, so the index stays 100. Coverage is reported separately. ${AIUL_INDEX_VERSION}.`,
    };
  }
  let weighted = 0;
  let totalWeight = 0;
  const parts: string[] = [];
  for (const obs of applicable) {
    const prevalence = prevalenceOf(obs);
    const checkScore = 100 * (1 - prevalence);
    const weight = LIGHTHOUSE_WEIGHT[obs.impact];
    weighted += weight * checkScore;
    totalWeight += weight;
    if (prevalence > 0) {
      parts.push(
        `${obs.id} ${obs.impact} prevalence ${(prevalence * 100).toFixed(1)}% (pages ${obs.pagesFailed}/${obs.pagesApplicable}, elements ${obs.elementsFailed}/${obs.elementsTested})`,
      );
    }
  }
  const value = Math.round(weighted / totalWeight);
  const { grade, band } = gradeFor(value);
  const explanation = parts.length
    ? `Weighted average of check scores. Each check scores 100 × (1 − prevalence). Prevalence is the mean of the share of applicable pages that failed and the share of tested elements that failed. Weights: critical 10, serious 7, moderate 3, minor 1. Failing checks: ${parts.join("; ")}. Coverage is reported separately. ${AIUL_INDEX_VERSION}.`
    : `Every applicable check passed on the tested sample, so the index is 100. Coverage is reported separately. ${AIUL_INDEX_VERSION}.`;
  return { value, grade, band, spec: AIUL_INDEX_VERSION, explanation };
}

/** v1.0 additive penalty, kept so a reader can recompute historical reports. */
export function computeAiulIndexV1(findings: readonly Pick<A11yFinding, "severity" | "ruleId" | "wcagIds">[]): {
  value: number;
  grade: string;
  band: string;
  spec: string;
  explanation: string;
} {
  const distinct = new Map<string, 1 | 2 | 3 | 4 | 5>();
  for (const finding of findings) {
    const key = `${finding.ruleId}|${finding.wcagIds.join(",")}`;
    const prev = distinct.get(key);
    if (prev == null || finding.severity > prev) distinct.set(key, finding.severity);
  }
  let penalty = 0;
  const parts: string[] = [];
  for (const [key, severity] of distinct) {
    const p = SEVERITY_PENALTY[severity];
    penalty += p;
    parts.push(`${key} severity ${severity} (−${p})`);
  }
  const value = Math.max(0, 100 - penalty);
  const { grade, band } = gradeFor(value);
  const explanation = distinct.size
    ? `Start at 100. Subtract once per distinct finding: ${parts.join("; ")}. Floor at 0. ${AIUL_INDEX_VERSION_V1}.`
    : `Start at 100. No distinct findings, so the index stays 100. ${AIUL_INDEX_VERSION_V1}.`;
  return { value, grade, band, spec: AIUL_INDEX_VERSION_V1, explanation };
}

function scoredRules(page: AxePageResult): { rule: AxeRuleResult; passed: boolean }[] {
  const out: { rule: AxeRuleResult; passed: boolean }[] = [];
  for (const rule of page.passes) {
    if (isWcagTagged(rule.tags)) out.push({ rule, passed: true });
  }
  for (const rule of page.violations) {
    if (isWcagTagged(rule.tags)) out.push({ rule, passed: false });
  }
  return out;
}

/**
 * Lighthouse-style weighted score for one page:
 * 100 × (sum of weights of passing applicable audits) / (sum of weights of applicable audits).
 * Pass/fail only. Incomplete and inapplicable audits are excluded.
 */
export function lighthouseStylePageScore(page: AxePageResult): number {
  let passed = 0;
  let total = 0;
  for (const { rule, passed: ok } of scoredRules(page)) {
    const weight = LIGHTHOUSE_WEIGHT[normalizeAxeImpact(rule.impact)];
    total += weight;
    if (ok) passed += weight;
  }
  if (total === 0) return 100;
  return Math.round((100 * passed) / total);
}

export function lighthouseStyleScore(pages: readonly AxePageResult[]): { value: number; explanation: string } {
  if (pages.length === 0) {
    return { value: 100, explanation: "No pages were scored. Lighthouse-style score withheld as 100 with no audits." };
  }
  const pageScores = pages.map(lighthouseStylePageScore);
  const value = Math.round(pageScores.reduce((a, b) => a + b, 0) / pageScores.length);
  return {
    value,
    explanation:
      `Lighthouse-style weighted average of pass/fail axe audits (critical 10, serious 7, moderate 3, minor 1). ` +
      `No partial credit. Incomplete and inapplicable audits are excluded. ` +
      `Site value is the mean of ${pages.length} page score(s): ${pageScores.join(", ")}.`,
  };
}

function worstWcagImpact(page: AxePageResult): AxeImpact | null {
  const order: AxeImpact[] = ["critical", "serious", "moderate", "minor"];
  let worst: AxeImpact | null = null;
  for (const rule of page.violations) {
    if (!isWcagTagged(rule.tags)) continue;
    const impact = normalizeAxeImpact(rule.impact);
    if (worst == null || order.indexOf(impact) < order.indexOf(worst)) worst = impact;
  }
  return worst;
}

export function axeMonitorPageCategory(page: AxePageResult): { category: string; pageScore: number } {
  const worst = worstWcagImpact(page);
  if (worst === "critical") return { category: "critical", pageScore: 0 };
  if (worst === "serious") return { category: "serious", pageScore: 40 };
  if (worst === "moderate") return { category: "moderate", pageScore: 80 };
  return { category: "good", pageScore: 100 };
}

/**
 * axe-Monitor-style score:
 * page = worst WCAG-tagged violation (critical 0, serious 40, moderate 80, minor/none 100).
 * site = (0.4 × serious pages + 0.8 × moderate pages + good pages) / total pages, as a percentage.
 * Needs-review (incomplete) items are excluded.
 */
export function axeMonitorStyleScore(pages: readonly AxePageResult[]): RecognisedScores["axeMonitorStyle"] {
  if (pages.length === 0) {
    return {
      value: 100,
      explanation: "No pages were scored.",
      pages: [],
    };
  }
  const rows = pages.map((page) => {
    const cat = axeMonitorPageCategory(page);
    return { url: page.url, viewport: page.viewport, category: cat.category, pageScore: cat.pageScore };
  });
  const serious = rows.filter((r) => r.category === "serious").length;
  const moderate = rows.filter((r) => r.category === "moderate").length;
  const good = rows.filter((r) => r.category === "good").length;
  const value = Math.round((1000 * (0.4 * serious + 0.8 * moderate + good)) / rows.length) / 10;
  return {
    value,
    explanation:
      `axe-Monitor-style page score: critical 0%, serious 40%, moderate 80%, minor/none 100%. ` +
      `Site = (0.4 × ${serious} serious + 0.8 × ${moderate} moderate + ${good} good) / ${rows.length} pages. ` +
      `Only WCAG-tagged axe violations count. Incomplete/needs-review items are excluded.`,
    pages: rows,
  };
}

export function rawAxeCounts(pages: readonly AxePageResult[]): RawAxeCounts {
  let violations = 0;
  let incomplete = 0;
  let passes = 0;
  let inapplicable = 0;
  let affectedElements = 0;
  const violationRules = new Set<string>();
  for (const page of pages) {
    violations += page.violations.length;
    incomplete += page.incomplete.length;
    passes += page.passes.length;
    inapplicable += page.inapplicable.length;
    for (const rule of page.violations) {
      violationRules.add(rule.id);
      affectedElements += rule.nodes.length;
    }
  }
  return {
    violations,
    incomplete,
    passes,
    inapplicable,
    violationRules: violationRules.size,
    affectedElements,
  };
}

export function coverageLine(evaluated: number, total = WCAG_AA_CRITERION_COUNT): RecognisedScores["coverage"] {
  return {
    evaluated,
    total,
    line: `${evaluated} of ${total} WCAG 2.2 A/AA criteria evaluated`,
  };
}

export function computeRecognisedScores(input: {
  findings: readonly A11yFinding[];
  pages: readonly AxePageResult[];
  scripted?: readonly ScriptedCheckResult[];
  evaluatedCriteria: number;
}): RecognisedScores {
  const observations = observationsFromAudit({ pages: input.pages, scripted: input.scripted });
  return {
    aiul: computeAiulIndex(observations),
    lighthouseStyle: lighthouseStyleScore(input.pages),
    axeMonitorStyle: axeMonitorStyleScore(input.pages),
    rawAxe: rawAxeCounts(input.pages),
    coverage: coverageLine(input.evaluatedCriteria),
  };
}
