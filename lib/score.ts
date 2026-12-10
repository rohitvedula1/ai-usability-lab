// Overall Usability Score (1.0–5.0, higher = worse), computed in code.
// Rubric ux-score-v0.2. Adjusted for journeys that are actually executed:
// task status is an outcome, "stopped at boundary" and "blocked" are not
// usability failures, and a pile of severity-3 findings moves the score
// (death by a thousand cuts) while extra cosmetic findings do not.
import type { TaskStatus } from "./schemas.ts";

export const SCORE_RUBRIC_VERSION = "ux-score-v0.2";

export const SEVERITY_SCALE: { level: number; label: string }[] = [
  { level: 1, label: "Cosmetic / visual hygiene" },
  { level: 2, label: "Minor" },
  { level: 3, label: "Moderate friction. Users can work around it; many of these add up." },
  { level: 4, label: "Critical" },
  { level: 5, label: "Blocker. The task cannot be completed (broken link, dead control, page that does not load)." },
];

const TASK_POINTS: Record<TaskStatus, number | null> = {
  completed: 1,
  partial: 3,
  failed: 5,
  // An intentional ethical stop is not a defect in the site.
  stopped_at_boundary: null,
  // A bot wall is an access problem, not a usability score.
  blocked: null,
  not_attempted: null,
};

export function bandFor(score: number): string {
  if (score < 1.5) return "Cosmetic / visual hygiene";
  if (score < 2.5) return "Minor";
  if (score < 3.5) return "Moderate friction";
  if (score < 4.5) return "Critical";
  return "Blocker";
}

function clampSeverity(n: number): number {
  return Math.min(5, Math.max(1, Math.round(n)));
}

function average(nums: number[]): number {
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

export interface ScoreInput {
  findingSeverities: number[];
  useCases: { status: TaskStatus; worstSeverity: number | null }[];
}

export interface ScoreResult {
  value: number;
  band: string;
  explanation: string;
  rubric: string;
  /** False when every task was blocked, stopped before it started, or not attempted, and there are no findings. */
  applicable: boolean;
}

export function computeUsabilityScore(input: ScoreInput): ScoreResult {
  let sev = input.findingSeverities.map(clampSeverity);
  if (sev.length === 0) {
    sev = input.useCases.flatMap((u) => {
      if (u.status === "failed") return [5];
      if (u.status === "partial") return [3];
      if (u.status === "completed") return [1];
      return [];
    });
  }
  const sorted = [...sev].sort((a, b) => b - a);
  const top = sorted.slice(0, 3);
  const topAvg = top.length ? average(top) : 1;
  const extraModerate = sorted.slice(3).filter((s) => s >= 3).length;
  const bump = Math.min(1, extraModerate * 0.15);
  const findingPart = Math.min(5, topAvg + bump);

  const taskPoints = input.useCases.map((u) => TASK_POINTS[u.status]).filter((p): p is number => p !== null);
  const taskPart = taskPoints.length ? average(taskPoints) : findingPart;

  const excluded = input.useCases.filter((u) => TASK_POINTS[u.status] === null).length;
  const hasBlocker = sorted.includes(5) || input.useCases.some((u) => u.status === "failed");
  const applicable =
    sorted.length > 0 ||
    taskPoints.length > 0 ||
    input.useCases.some((u) => u.status === "stopped_at_boundary");

  let value = 0.6 * findingPart + 0.4 * taskPart;
  if (hasBlocker) value = Math.max(value, 4);
  value = Math.round(Math.min(5, Math.max(1, value)) * 10) / 10;

  if (!applicable) {
    return {
      value: 1,
      band: "Not scored",
      explanation:
        "No usability score. Every use case was blocked, stopped before it could start, or not attempted, and there are no evidence-backed findings. A low number here would be easy to misread, so the score is withheld. This does not mean the site is usable.",
      rubric: SCORE_RUBRIC_VERSION,
      applicable: false,
    };
  }

  const explanation = [
    `Scale: 1 cosmetic, 2 minor, 3 moderate friction, 4 critical, 5 blocker (higher = worse).`,
    `60% from findings (${top.length ? `average of the ${top.length} most severe is ${topAvg.toFixed(1)}` : "none, so 1.0"}, plus ${bump.toFixed(2)} because ${extraModerate} further moderate-or-worse finding(s) sit behind those).`,
    `40% from executed task outcomes (${taskPoints.length ? taskPart.toFixed(1) : "none assessable, so the findings portion is used"}; completed = 1, partial = 3, failed = 5).`,
    excluded
      ? `${excluded} use case(s) were excluded from that average because they were stopped at the ethical boundary, blocked by a bot wall, or not attempted. Those are not scored as usability failures.`
      : `Every executed use case counted.`,
    hasBlocker ? `Raised to at least 4.0 because a severity-5 blocker or a failed use case was recorded.` : ``,
    `Rubric ${SCORE_RUBRIC_VERSION}.`,
  ]
    .filter(Boolean)
    .join(" ");

  return { value, band: bandFor(value), explanation, rubric: SCORE_RUBRIC_VERSION, applicable: true };
}
