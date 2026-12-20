import type { A11yFinding, AccessibilityReport, RetestFindingRef, RetestSummary } from "./types.ts";

export function findingKey(finding: Pick<A11yFinding, "ruleId" | "pageUrl" | "selector" | "wcagIds">): string {
  const page = finding.pageUrl.replace(/\/$/, "") || finding.pageUrl;
  return `${finding.ruleId}|${page}|${finding.selector || ""}|${finding.wcagIds.join(",")}`;
}

function ref(finding: A11yFinding): RetestFindingRef {
  return {
    key: findingKey(finding),
    ruleId: finding.ruleId,
    pageUrl: finding.pageUrl,
    selector: finding.selector,
    title: finding.title,
  };
}

export function isAccessibilityReport(value: unknown): value is AccessibilityReport {
  if (!value || typeof value !== "object") return false;
  const rec = value as Record<string, unknown>;
  return typeof rec.targetUrl === "string" && Array.isArray(rec.findings) && typeof rec.generatedAt === "string";
}

/**
 * Compare a new audit with a baseline report.
 * closed = in the baseline and gone now; open = still present; new = only in the new run.
 */
export function diffRetest(baseline: AccessibilityReport, current: AccessibilityReport): RetestSummary {
  const before = new Map(baseline.findings.map((f) => [findingKey(f), f]));
  const after = new Map(current.findings.map((f) => [findingKey(f), f]));
  const closed: RetestFindingRef[] = [];
  const open: RetestFindingRef[] = [];
  const created: RetestFindingRef[] = [];

  for (const [key, finding] of before) {
    if (after.has(key)) open.push(ref(finding));
    else closed.push(ref(finding));
  }
  for (const [key, finding] of after) {
    if (!before.has(key)) created.push(ref(finding));
  }

  const baselineScore = baseline.scores?.aiul?.value ?? null;
  const currentScore = current.scores.aiul.value;
  const scoreDelta = baselineScore == null ? null : currentScore - baselineScore;
  const deltaText =
    scoreDelta == null ? "Baseline score was missing." : `Score ${baselineScore} → ${currentScore} (${scoreDelta >= 0 ? "+" : ""}${scoreDelta}).`;

  return {
    baselineGeneratedAt: baseline.generatedAt ?? null,
    baselineSpec: baseline.specVersion ?? null,
    baselineScore,
    currentScore,
    scoreDelta,
    closed,
    open,
    newFindings: created,
    summary: `Retest: ${closed.length} closed, ${open.length} open, ${created.length} new. ${deltaText}`,
  };
}
