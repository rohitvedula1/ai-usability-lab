/** Shared contracts for the accessibility report. No server-only imports. */

export const AIUL_INDEX_VERSION = "AIUL Accessibility Index v2.0";
export const AIUL_INDEX_VERSION_V1 = "AIUL Accessibility Index v1.0";
export const WCAG_VERSION = "2.2";
export const WCAG_AA_CRITERION_COUNT = 55;

export type WcagLevel = "A" | "AA";
export type PourPrinciple = "Perceivable" | "Operable" | "Understandable" | "Robust";
export type AxeImpact = "minor" | "moderate" | "serious" | "critical";
export type AiulSeverity = 1 | 2 | 3 | 4 | 5;
export type TestMethod = "axe rule" | "scripted check" | "AI judgement" | "manual";
export type ConformanceTerm =
  | "Supports"
  | "Partially supports"
  | "Does not support"
  | "Not applicable"
  | "Not evaluated";

export type SampleCategory = "structured" | "random";
export type SampleRole = "homepage" | "template" | "form" | "pdf" | "journey" | "random";
export type EarlOutcome = "passed" | "failed" | "inapplicable" | "cantTell" | "untested";
export type AiJudgementStatus = "evaluated" | "skipped" | "not evaluated";
export type RetestClass = "closed" | "open" | "new";

export interface WcagCriterion {
  id: string;
  name: string;
  level: WcagLevel;
  principle: PourPrinciple;
  /** WCAG 2.0 A/AA, which Revised Section 508 incorporates. */
  wcag20: boolean;
  /** WCAG 2.1 A/AA, which EN 301 549 v3.2.1 clause 9 incorporates. */
  wcag21: boolean;
}

export interface StandardRefs {
  wcag: string;
  en301549: string;
  section508: string;
}

export interface AxeNode {
  html?: string;
  target?: string[];
  failureSummary?: string;
}

export interface AxeRuleResult {
  id: string;
  impact?: AxeImpact | null;
  tags: string[];
  description?: string;
  help?: string;
  helpUrl?: string;
  nodes: AxeNode[];
}

export interface AxePageResult {
  url: string;
  viewport: string;
  violations: AxeRuleResult[];
  incomplete: AxeRuleResult[];
  passes: AxeRuleResult[];
  inapplicable: AxeRuleResult[];
}

export interface ScriptedFailure {
  selector: string;
  html: string;
  detail: string;
}

export type ScriptedOutcome = "passed" | "failed" | "inapplicable" | "unevaluated";

export interface ScriptedCheckResult {
  id: string;
  criterionIds: string[];
  passed: boolean;
  detail: string;
  url: string;
  impact?: AxeImpact;
  failures?: ScriptedFailure[];
  elementsTested?: number;
  elementsFailed?: number;
  /** When omitted, `passed` decides passed vs failed. */
  outcome?: ScriptedOutcome;
}

export function scriptedOutcome(check: ScriptedCheckResult): ScriptedOutcome {
  if (check.outcome) return check.outcome;
  return check.passed ? "passed" : "failed";
}

export interface A11yFinding {
  id: string;
  title: string;
  ruleId: string;
  wcagIds: string[];
  severity: AiulSeverity;
  axeImpact: AxeImpact;
  method: TestMethod;
  pageUrl: string;
  viewport: string;
  selector: string;
  html: string;
  help: string;
  standards: StandardRefs;
  affectedUsers: string;
  remediation: string;
}

export interface ConformanceRow {
  criterionId: string;
  name: string;
  level: WcagLevel;
  principle: PourPrinciple;
  conformance: ConformanceTerm;
  method: TestMethod;
  remarks: string;
  standards: StandardRefs;
}

export interface RawAxeCounts {
  violations: number;
  incomplete: number;
  passes: number;
  inapplicable: number;
  violationRules: number;
  affectedElements: number;
}

export interface RecognisedScores {
  aiul: {
    value: number;
    grade: string;
    band: string;
    spec: string;
    explanation: string;
  };
  lighthouseStyle: {
    value: number;
    explanation: string;
  };
  axeMonitorStyle: {
    value: number;
    explanation: string;
    pages: { url: string; viewport: string; category: string; pageScore: number }[];
  };
  rawAxe: RawAxeCounts;
  coverage: {
    evaluated: number;
    total: number;
    line: string;
  };
}

export interface StatementRequirement {
  id: string;
  label: string;
  met: boolean;
  evidence: string;
}

export interface StatementCheck {
  found: boolean;
  url: string | null;
  source: "link" | "standard-path" | "none";
  requirements: StatementRequirement[];
  metCount: number;
  total: number;
  summary: string;
}

export interface SampledPage {
  url: string;
  category: SampleCategory;
  role: SampleRole;
  rationale: string;
  templateKey?: string;
}

export interface SamplingPlan {
  method: string;
  discoveredCount: number;
  structuredCount: number;
  randomCount: number;
  sampleCap: number | null;
  seed: string;
  rationale: string;
  pages: SampledPage[];
}

export interface AiJudgementItem {
  kind: "alt-text" | "link-purpose";
  pageUrl: string;
  selector: string;
  text: string;
  verdict: "meaningful" | "poor" | "skipped";
  reason: string;
}

export interface AiJudgementReport {
  status: AiJudgementStatus;
  reason: string;
  items: AiJudgementItem[];
}

export interface RetestFindingRef {
  key: string;
  ruleId: string;
  pageUrl: string;
  selector: string;
  title: string;
}

export interface RetestSummary {
  baselineGeneratedAt: string | null;
  baselineSpec: string | null;
  baselineScore: number | null;
  currentScore: number;
  scoreDelta: number | null;
  closed: RetestFindingRef[];
  open: RetestFindingRef[];
  newFindings: RetestFindingRef[];
  summary: string;
}

export interface EarlExport {
  jsonld: Record<string, unknown>;
  wcagEm: Record<string, unknown>;
}

export interface AccessibilityReport {
  targetUrl: string;
  generatedAt: string;
  specVersion: string;
  wcagVersion: string;
  axeVersion: string;
  pages: { url: string; viewport: string }[];
  sampling: SamplingPlan;
  scores: RecognisedScores;
  conformance: {
    label: "Partial conformance snapshot";
    disclaimer: string;
    rows: ConformanceRow[];
  };
  severityMapping: { aiul: AiulSeverity; aiulLabel: string; axe: AxeImpact }[];
  findings: A11yFinding[];
  scripted: ScriptedCheckResult[];
  aiJudgement: AiJudgementReport;
  retest: RetestSummary | null;
  earl: EarlExport;
  statementCheck: StatementCheck;
  draftStatement: string;
  limitations: string[];
}
