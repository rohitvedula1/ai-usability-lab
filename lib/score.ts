// Overall Usability Score (1.0–5.0, higher = worse), computed in code, not by the model.
// Rubric ux-score-v0.1 (Phase 0). Deliberately not a plain average of all findings,
// so the score doesn't drift with how many issues happen to be listed.
import type { z } from "zod";
import type { TaskStatus } from "./schemas.ts";

export const SCORE_RUBRIC_VERSION = "ux-score-v0.1";

const TASK_POINTS: Record<z.infer<typeof TaskStatus>, number | null> = {
  completed: 1,
  partial: 3,
  failed: 4,
  blocked: null, // access problems (bot walls, logins) are not counted as UX failures
  not_attempted: null,
};

export function bandFor(score: number): string {
  if (score < 1.5) return "Not critical (minor hygiene)";
  if (score < 2.5) return "Moderate (low)";
  if (score < 3.5) return "Moderate";
  if (score < 4.5) return "Critical (high)";
  return "Critical (blocker)";
}

export function computeUsabilityScore(
  severities: number[],
  taskStatuses: z.infer<typeof TaskStatus>[],
): { value: number; band: string; explanation: string } {
  const sev = severities.map((s) => Math.min(5, Math.max(1, Math.round(s)))).sort((a, b) => b - a);
  const top = sev.slice(0, 3);
  const findingPart = top.length ? top.reduce((a, b) => a + b, 0) / top.length : 1;

  const taskPoints = taskStatuses.map((s) => TASK_POINTS[s]).filter((p): p is number => p !== null);
  const taskPart = taskPoints.length ? taskPoints.reduce((a, b) => a + b, 0) / taskPoints.length : findingPart;

  let value = 0.6 * findingPart + 0.4 * taskPart;
  const hasBlocker = sev.includes(5);
  if (hasBlocker) value = Math.max(value, 4);
  value = Math.round(Math.min(5, Math.max(1, value)) * 10) / 10;

  const explanation =
    `60% from the average of the ${top.length || "zero"} most severe findings (${findingPart.toFixed(1)}), ` +
    `40% from task outcomes (${taskPoints.length ? taskPart.toFixed(1) : "no assessable tasks, so findings only"}; completed = 1, partial = 3, failed = 4, blocked tasks excluded)` +
    (hasBlocker ? "; raised to at least 4.0 because a severity-5 blocker was found" : "") +
    `. Rubric ${SCORE_RUBRIC_VERSION}.`;

  return { value, band: bandFor(value), explanation };
}
