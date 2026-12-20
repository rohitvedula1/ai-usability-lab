import { buildConformanceTable, evaluatedCriterionCount, PARTIAL_CONFORMANCE_DISCLAIMER, PARTIAL_CONFORMANCE_LABEL } from "./conformance.ts";
import { findingsFromAxe, findingsFromScripted } from "./findings.ts";
import { computeRecognisedScores } from "./score.ts";
import { SEVERITY_MAPPING_LEGEND } from "./severity.ts";
import { draftGovUkStatement, summariseStatementCheck } from "./statement.ts";
import { AIUL_INDEX_VERSION, WCAG_VERSION } from "./types.ts";
import type { AccessibilityReport, AxePageResult, ScriptedCheckResult, StatementCheck } from "./types.ts";

export function assembleAccessibilityReport(input: {
  targetUrl: string;
  generatedAt?: string;
  axeVersion: string;
  pages: AxePageResult[];
  scripted?: ScriptedCheckResult[];
  hasMedia?: boolean;
  statementCheck?: StatementCheck;
  siteName?: string;
}): AccessibilityReport {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const scripted = input.scripted ?? [];
  const findings = [...findingsFromAxe(input.pages), ...findingsFromScripted(scripted)];
  const conformanceRows = buildConformanceTable({
    pages: input.pages,
    findings,
    scripted,
    hasMedia: input.hasMedia ?? false,
  });
  const scores = computeRecognisedScores({
    findings,
    pages: input.pages,
    evaluatedCriteria: evaluatedCriterionCount(conformanceRows),
  });
  const statementCheck =
    input.statementCheck ??
    summariseStatementCheck({ found: false, url: null, source: "none" });
  const testedUrls = [...new Set(input.pages.map((p) => p.url))];
  return {
    targetUrl: input.targetUrl,
    generatedAt,
    specVersion: AIUL_INDEX_VERSION,
    wcagVersion: WCAG_VERSION,
    axeVersion: input.axeVersion,
    pages: input.pages.map((p) => ({ url: p.url, viewport: p.viewport })),
    scores,
    conformance: {
      label: PARTIAL_CONFORMANCE_LABEL,
      disclaimer: PARTIAL_CONFORMANCE_DISCLAIMER,
      rows: conformanceRows,
    },
    severityMapping: SEVERITY_MAPPING_LEGEND,
    findings,
    statementCheck,
    draftStatement: draftGovUkStatement({
      siteName: input.siteName || input.targetUrl,
      siteUrl: input.targetUrl,
      generatedAt,
      testedUrls,
      findings,
    }),
    limitations: [
      "Automated and scripted checks cover a subset of WCAG 2.2 A/AA. Criteria marked Not evaluated need a person.",
      "This report is not a legal conformance claim and is not an Accessibility Conformance Report.",
      "No assistive-technology pass was run.",
      `${AIUL_INDEX_VERSION} is an additive penalty index. A score of 100 means no problems these checks can detect on the tested pages. It does not mean the site conforms to WCAG.`,
    ],
  };
}
