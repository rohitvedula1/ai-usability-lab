import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareUseCases, siteJourney } from "../lib/goals.ts";
import { enforcePersonaUseCaseLimits } from "../lib/limits.ts";
import { taskKind } from "../lib/evidence.ts";

test("a shop keeps the add-to-cart task when only one use case is allowed", () => {
  process.env.MAX_USE_CASES_PER_PERSONA = "1";
  try {
    const shaped = prepareUseCases(
      [
        {
          id: "p1u1",
          persona_id: "p1",
          title: "Search for a trending fiction book",
          scenario: "Aarav wants a novel.",
          success_criteria: "The results page displays relevant book listings matching the search term.",
          expected_outcome: "Results are listed.",
          task_hints: ["search for Atomic Habits"],
        },
        {
          id: "p1u2",
          persona_id: "p1",
          title: "Find and add Atomic Habits to the cart",
          scenario: "Aarav wants to buy it.",
          success_criteria: "The cart contains Atomic Habits.",
          expected_outcome: "The cart shows the book.",
          task_hints: ["search for Atomic Habits", "add it to the cart"],
        },
      ],
      "Online bookstore with a shopping cart",
    );
    const kept = enforcePersonaUseCaseLimits([{ id: "p1" }], shaped);
    assert.equal(kept.useCases.length, 1);
    assert.equal(kept.useCases[0].id, "p1u2");
    assert.equal(taskKind({ title: kept.useCases[0].title, successCriteria: kept.useCases[0].success_criteria, hints: kept.useCases[0].task_hints }), "cart");
  } finally {
    delete process.env.MAX_USE_CASES_PER_PERSONA;
  }
});

test("a shop with only a search task is rewritten into add-to-cart", () => {
  const shaped = prepareUseCases(
    [
      {
        id: "p1u1",
        persona_id: "p1",
        title: "Search for a trending fiction book",
        scenario: "Aarav searches.",
        success_criteria: "Results are displayed.",
        expected_outcome: "Results.",
        task_hints: ["search for Atomic Habits"],
      },
    ],
    "bookstore",
  );
  assert.equal(shaped[0].title, "Find and add Atomic Habits to the cart");
  assert.match(shaped[0].success_criteria || "", /cart contains Atomic Habits/);
  assert.equal(siteJourney("hotel stays in Goa"), "travel");
});

test("a travel search is rewritten into opening one listing", () => {
  process.env.MAX_USE_CASES_PER_PERSONA = "1";
  try {
    const shaped = prepareUseCases(
      [
        {
          id: "p1u1",
          persona_id: "p1",
          title: "Search for a hotel",
          scenario: "A weekend in Goa.",
          success_criteria: "Results show hotels.",
          expected_outcome: "A results list.",
          task_hints: ["search for Goa"],
        },
      ],
      "hotel booking",
    );
    const kept = enforcePersonaUseCaseLimits([{ id: "p1" }], shaped);
    assert.equal(kept.useCases.length, 1);
    assert.match(kept.useCases[0].title, /open one listing/);
    assert.equal(taskKind({ title: kept.useCases[0].title, hints: kept.useCases[0].task_hints, successCriteria: kept.useCases[0].success_criteria }), "details");
  } finally {
    delete process.env.MAX_USE_CASES_PER_PERSONA;
  }
});
