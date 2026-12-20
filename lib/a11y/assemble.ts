import { buildConformanceTable, evaluatedCriterionCount, PARTIAL_CONFORMANCE_DISCLAIMER, PARTIAL_CONFORMANCE_LABEL } from "./conformance.ts";
import { buildEarlExport } from "./earl.ts";
import { findingsFromAi, findingsFromAxe, findingsFromScripted } from "./findings.ts";
import { computeRecognisedScores } from "./score.ts";
import { SEVERITY_MAPPING_LEGEND } from "./severity.ts";
import { homepageOnlyPlan } from "./sampling.ts";
import { draftGovUkStatement, summariseStatementCheck } from "./statement.ts";
import { AIUL_INDEX_VERSION, WCAG_VERSION } from "./types.ts";
import type {
  AccessibilityReport,
  AiJudgementReport,
  AxePageResult,
  RetestSummary,
  SamplingPlan,
  ScriptedCheckResult,
  StatementCheck,
} from "./types.ts";

const SKIPPED_AI: AiJudgementReport = {
  status: "skipped",
  reason: "AI judgement skipped: GEMINI_API_KEY is not set. Alt-text quality and link purpose in context were not evaluated by the model.",
  items: [],
};

export function assembleAccessibilityReport(input: {
  targetUrl: string;
  generatedAt?: string;
  axeVersion: string;
  pages: AxePageResult[];
  scripted?: ScriptedCheckResult[];
  hasMedia?: boolean;
  statementCheck?: StatementCheck;
  siteName?: string;
  sampling?: SamplingPlan;
  aiJudgement?: AiJudgementReport;
  retest?: RetestSummary | null;
}): AccessibilityReport {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const scripted = input.scripted ?? [];
  const aiJudgement = input.aiJudgement ?? SKIPPED_AI;
  const sampling = input.sampling ?? homepageOnlyPlan(input.targetUrl);
  const findings = [...findingsFromAxe(input.pages), ...findingsFromScripted(scripted), ...findingsFromAi(aiJudgement)];
  const conformanceRows = buildConformanceTable({
    pages: input.pages,
    findings,
    scripted,
    hasMedia: input.hasMedia ?? false,
  });
  const scores = computeRecognisedScores({
    findings,
    pages: input.pages,
    scripted,
    evaluatedCriteria: evaluatedCriterionCount(conformanceRows),
  });
  const statementCheck =
    input.statementCheck ??
    summariseStatementCheck({ found: false, url: null, source: "none" });
  const testedUrls = [...new Set(input.pages.map((p) => p.url))];
  const draft: Omit<AccessibilityReport, "earl"> = {
    targetUrl: input.targetUrl,
    generatedAt,
    specVersion: AIUL_INDEX_VERSION,
    wcagVersion: WCAG_VERSION,
    axeVersion: input.axeVersion,
    pages: input.pages.map((p) => ({ url: p.url, viewport: p.viewport })),
    sampling,
    scores,
    conformance: {
      label: PARTIAL_CONFORMANCE_LABEL,
      disclaimer: PARTIAL_CONFORMANCE_DISCLAIMER,
      rows: conformanceRows,
    },
    severityMapping: SEVERITY_MAPPING_LEGEND,
    findings,
    scripted,
    aiJudgement,
    retest: input.retest ?? null,
    statementCheck,
    draftStatement: draftGovUkStatement({
      siteName: input.siteName || input.targetUrl,
      siteUrl: input.targetUrl,
      generatedAt,
      testedUrls: testedUrls.length ? testedUrls : sampling.pages.map((p) => p.url),
      findings,
    }),
    limitations: [
      "Automated and scripted checks cover a subset of WCAG 2.2 A/AA. Criteria marked Not evaluated need a person.",
      "This report is not a legal conformance claim and is not an Accessibility Conformance Report.",
      "No assistive-technology pass was run.",
      `${AIUL_INDEX_VERSION} weights findings by prevalence and axe impact. A score of 100 means these checks found nothing on the tested sample. It does not mean the site conforms to WCAG. Coverage is reported separately.`,
      sampling.rationale,
      aiJudgement.reason,
    ],
  };
  return { ...draft, earl: buildEarlExport(draft) };
}
