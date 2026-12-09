import { test } from "node:test";
import assert from "node:assert/strict";
import { computeUsabilityScore, SCORE_RUBRIC_VERSION } from "../lib/score.ts";

test("a completed task with no findings scores 1", () => {
  const s = computeUsabilityScore({
    findingSeverities: [],
    useCases: [{ status: "completed", worstSeverity: null }],
  });
  assert.equal(s.value, 1);
  assert.equal(s.applicable, true);
});

test("a clean site with completed tasks scores low", () => {
  const s = computeUsabilityScore({
    findingSeverities: [2, 1, 1, 1],
    useCases: [
      { status: "completed", worstSeverity: 2 },
      { status: "completed", worstSeverity: 1 },
    ],
  });
  assert.ok(s.value < 1.8, String(s.value));
  assert.equal(s.rubric, SCORE_RUBRIC_VERSION);
});

test("a severity-5 blocker floors the score at 4", () => {
  const s = computeUsabilityScore({
    findingSeverities: [5, 1, 1],
    useCases: [
      { status: "completed", worstSeverity: 5 },
      { status: "completed", worstSeverity: 1 },
    ],
  });
  assert.ok(s.value >= 4);
  assert.match(s.band, /Critical|Blocker/);
});

test("a failed use case floors the score even when findings look mild", () => {
  const s = computeUsabilityScore({
    findingSeverities: [2],
    useCases: [{ status: "failed", worstSeverity: 5 }],
  });
  assert.ok(s.value >= 4, String(s.value));
});

test("extra cosmetic findings do not move the score, extra moderate findings do", () => {
  const base = computeUsabilityScore({
    findingSeverities: [4, 2, 2],
    useCases: [{ status: "partial", worstSeverity: 4 }],
  });
  const cosmetics = computeUsabilityScore({
    findingSeverities: [4, 2, 2, 1, 1, 1, 1, 1],
    useCases: [{ status: "partial", worstSeverity: 4 }],
  });
  assert.equal(base.value, cosmetics.value);

  const three = computeUsabilityScore({
    findingSeverities: [3, 3, 3],
    useCases: [{ status: "completed", worstSeverity: 3 }],
  });
  const many = computeUsabilityScore({
    findingSeverities: [3, 3, 3, 3, 3, 3, 3, 3],
    useCases: [{ status: "completed", worstSeverity: 3 }],
  });
  assert.ok(many.value > three.value, `${many.value} should be above ${three.value}`);
  assert.ok(many.value - three.value <= 1);
});

test("stopped-at-boundary and blocked tasks are not scored as failures", () => {
  const stopped = computeUsabilityScore({
    findingSeverities: [2],
    useCases: [{ status: "stopped_at_boundary", worstSeverity: 2 }],
  });
  assert.ok(stopped.value < 3, String(stopped.value));
  assert.match(stopped.explanation, /excluded/);
  assert.doesNotMatch(stopped.explanation, /raised to at least 4/);

  const blocked = computeUsabilityScore({
    findingSeverities: [],
    useCases: [{ status: "blocked", worstSeverity: null }],
  });
  assert.equal(blocked.applicable, false);
  assert.equal(blocked.band, "Not scored");

  const capped = computeUsabilityScore({
    findingSeverities: [9, 9, 9],
    useCases: [{ status: "failed", worstSeverity: 5 }],
  });
  assert.ok(capped.value <= 5);
  assert.ok(capped.value >= 4);
});
