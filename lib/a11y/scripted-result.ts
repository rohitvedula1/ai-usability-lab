import type { AxeImpact, ScriptedCheckResult, ScriptedFailure, ScriptedOutcome } from "./types.ts";

export function scriptedResult(input: {
  id: string;
  criterionIds: string[];
  url: string;
  outcome: ScriptedOutcome;
  detail: string;
  impact?: AxeImpact;
  failures?: ScriptedFailure[];
  elementsTested?: number;
  elementsFailed?: number;
}): ScriptedCheckResult {
  const failures = input.failures ?? [];
  return {
    id: input.id,
    criterionIds: input.criterionIds,
    passed: input.outcome === "passed" || input.outcome === "inapplicable",
    outcome: input.outcome,
    detail: input.detail,
    url: input.url,
    impact: input.impact,
    failures,
    elementsTested: input.elementsTested ?? Math.max(failures.length, 1),
    elementsFailed: input.elementsFailed ?? (input.outcome === "failed" ? Math.max(failures.length, 1) : 0),
  };
}

export function failResult(
  id: string,
  criterionIds: string[],
  url: string,
  failures: ScriptedFailure[],
  tested: number,
  passDetail: string,
  failDetail: string,
  impact: AxeImpact,
): ScriptedCheckResult {
  return scriptedResult({
    id,
    criterionIds,
    url,
    outcome: failures.length === 0 ? "passed" : "failed",
    detail: failures.length === 0 ? passDetail : `${failDetail} ${failures.length} instance(s).`,
    impact,
    failures,
    elementsTested: Math.max(tested, 1),
    elementsFailed: failures.length,
  });
}
