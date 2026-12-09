import { test } from "node:test";
import assert from "node:assert/strict";
import { computeUsabilityScore } from "../lib/score.ts";

test("clean site with completed tasks scores low", () => {
  const s = computeUsabilityScore([2, 1, 1, 1], ["completed", "completed"]);
  assert.ok(s.value < 1.8, String(s.value));
});

test("severity-5 blocker floors the score at 4", () => {
  const s = computeUsabilityScore([5, 1, 1], ["completed", "completed"]);
  assert.ok(s.value >= 4);
  assert.match(s.band, /Critical/);
});

test("score doesn't grow just because more minor findings are listed", () => {
  const a = computeUsabilityScore([3, 2, 2], ["partial"]);
  const b = computeUsabilityScore([3, 2, 2, 2, 2, 2, 2, 2], ["partial"]);
  assert.equal(a.value, b.value);
});

test("blocked tasks are excluded, and the result stays within 1-5", () => {
  assert.equal(computeUsabilityScore([], ["blocked"]).value, 1);
  assert.equal(computeUsabilityScore([9, 9, 9], ["failed"]).value, 4.6);
});
