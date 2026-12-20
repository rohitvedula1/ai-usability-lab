/** Shared contracts for the accessibility report. No server-only imports. */

export const AIUL_INDEX_VERSION = "AIUL Accessibility Index v1.0";
export const WCAG_VERSION = "2.2";
export const WCAG_AA_CRITERION_COUNT = 55;

export type WcagLevel = "A" | "AA";
export type PourPrinciple = "Perceivable" | "Operable" | "Understandable" | "Robust";
export type AxeImpact = "minor" | "moderate" | "serious" | "critical";
export type AiulSeverity = 1 | 2 | 3 | 4 | 5;
export type TestMethod = "axe rule" | "scripted check" | "manual";
export type ConformanceTerm =
  | "Supports"
  | "Partially supports"
  | "Does not support"
  | "Not applicable"
  | "Not evaluated";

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

export interface ScriptedCheckResult {
  id: string;
  criterionIds: string[];
  passed: boolean;
  detail: string;
  url: string;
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

export interface AccessibilityReport {
  targetUrl: string;
  generatedAt: string;
  specVersion: string;
  wcagVersion: string;
  axeVersion: string;
  pages: { url: string; viewport: string }[];
  scores: RecognisedScores;
  conformance: {
    label: "Partial conformance snapshot";
    disclaimer: string;
    rows: ConformanceRow[];
  };
  severityMapping: { aiul: AiulSeverity; aiulLabel: string; axe: AxeImpact }[];
  findings: A11yFinding[];
  statementCheck: StatementCheck;
  draftStatement: string;
  limitations: string[];
}
