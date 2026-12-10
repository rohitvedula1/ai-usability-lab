import { test } from "node:test";
import assert from "node:assert/strict";
import { alignPersonaWithTasks, applyTypedQuery, concreteShopSubject, fitPersonaContext, genericPhrase, personaForBook, prepareUseCases, readablePersonaLabel, shopScenario, shopStartState, siteJourney, taskBookTitle, withoutContradictoryArrival } from "../lib/goals.ts";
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
    assert.equal(kept.useCases[0].id, "p1u1");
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
  assert.equal(siteJourney("Book a hotel in Goa"), "travel");
});

test("a trending book is kept as the subject, and a typed query replaces a matching item", () => {
  const shaped = prepareUseCases(
    [
      {
        id: "p1u1",
        persona_id: "p1",
        title: "Search for a trending fiction book",
        scenario: "Aarav clicks on a trending book from the homepage.",
        success_criteria: "The results page displays relevant book listings matching the search term.",
        expected_outcome: "Results are listed.",
        task_hints: ["browse the homepage"],
      },
    ],
    "bookstore",
  );
  assert.equal(shaped[0].title, "Find and add trending fiction book to the cart");
  const named = applyTypedQuery(
    { ...shaped[0], title: "Find and add trending book to the cart", success_criteria: "The cart contains trending book.", expected_outcome: "The cart shows trending book.", task_hints: ["search for trending book"] },
    "Atomic Habits",
  );
  assert.equal(named.title, "Find and add Atomic Habits to the cart");
  const midnight = applyTypedQuery(
    {
      title: "Add a trending book to the cart",
      scenario: "Aarav notices a trending book on the homepage.",
      success_criteria: "The cart contains trending book.",
      expected_outcome: "The selected trending book is added.",
      task_hints: ["find a trending book"],
    },
    "The Midnight Library",
  );
  assert.equal(midnight.title, "Find and add The Midnight Library to the cart");
  assert.equal(midnight.scenario, shopScenario("The Midnight Library"));
  assert.doesNotMatch(midnight.scenario || "", /homepage/);
  assert.equal(midnight.success_criteria, "The cart contains The Midnight Library.");
  assert.equal(midnight.expected_outcome, "The cart shows The Midnight Library, before checkout.");
  assert.equal(midnight.task_hints?.[0], "search for The Midnight Library");
  assert.equal(named.success_criteria, "The cart contains Atomic Habits.");
  assert.equal(named.expected_outcome, "The cart shows Atomic Habits, before checkout.");
  assert.match((named.task_hints || []).join(" "), /Atomic Habits/);
  assert.match(shaped[0].scenario || "", /trending fiction book/);
  assert.match(shaped[0].success_criteria || "", /cart contains trending fiction book/);
  const generic = prepareUseCases(
    [
      {
        id: "p1u1",
        persona_id: "p1",
        title: "Look around the store",
        scenario: "Aarav is browsing.",
        success_criteria: "Something is found.",
        expected_outcome: "A result.",
        task_hints: [],
      },
    ],
    "bookstore",
  );
  assert.equal(generic[0].title, "Find and add a matching item to the cart");
  const typed = applyTypedQuery(generic[0], "Atomic Habits");
  assert.equal(typed.title, "Find and add Atomic Habits to the cart");
  const described = applyTypedQuery(
    {
      title: "Find and add specific fiction author to the cart",
      scenario: "Search for specific fiction author, open a result, and add it to the cart.",
      success_criteria: "The cart contains specific fiction author.",
      expected_outcome: "The cart shows specific fiction author.",
      task_hints: ["search for specific fiction author"],
    },
    "Atomic Habits",
  );
  assert.equal(described.title, "Find and add Atomic Habits to the cart");
  assert.match(described.scenario || "", /Search for Atomic Habits/);
  assert.equal(described.success_criteria, "The cart contains Atomic Habits.");
  assert.doesNotMatch(`${described.title} ${described.scenario} ${described.expected_outcome}`, /specific fiction author/);
  assert.match(typed.success_criteria || "", /Atomic Habits/);
  assert.match((typed.task_hints || []).join(" "), /search for Atomic Habits/);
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

test("a shop task named after a menu label uses a book from the homepage", () => {
  const subject = concreteShopSubject("Browse Fiction", ["Belonging: A Journey of Love Sonia Gandhi 4.6 ₹896"], "book store");
  assert.equal(subject, "Belonging: A Journey of Love");
  assert.equal(concreteShopSubject("Fiction", [], "book store"), "Atomic Habits");
  const shaped = prepareUseCases(
    [
      {
        id: "p1u2",
        persona_id: "p1",
        title: "Find and add Browse Fiction to the cart",
        scenario: "Search for Browse Fiction and add it to the cart.",
        success_criteria: "The cart shows the item.",
        expected_outcome: "The item is in the cart.",
        task_hints: ["search for Browse Fiction"],
      },
    ],
    "bookstore",
    ["The Midnight Library Matt Haig 4.5 ₹499"],
  );
  assert.equal(shaped[0].title, "Find and add The Midnight Library to the cart");
  assert.doesNotMatch(shaped[0].title, /Browse Fiction/);
});

test("a section heading is replaced by the typed book, and the task starts at the top", () => {
  const named = applyTypedQuery(
    {
      title: "Find and add Top Books to the cart",
      scenario: "Search for Top Books and add it to the cart.",
      success_criteria: "The cart contains Top Books.",
      expected_outcome: "The cart shows Top Books.",
      task_hints: ["search for Top Books"],
    },
    "Atomic Habits",
  );
  assert.equal(named.title, "Find and add Atomic Habits to the cart");
  assert.match(named.scenario || "", /Search for Atomic Habits/);
  assert.doesNotMatch(`${named.title} ${named.scenario} ${named.success_criteria}`, /Top Books/);
  assert.equal(shopStartState("Scrolled down to the 'BW Top Books' section on the home page."), "At the top of the homepage, with no account.");
  assert.equal(shopStartState("Product detail page of Atomic Habits"), "At the top of the homepage, with no account.");
  const shaped = prepareUseCases(
    [
      {
        id: "p1u2",
        persona_id: "p1",
        title: "Find and add Top Books to the cart",
        scenario: "Search for Top Books.",
        start_state: "Scrolled down to the 'BW Top Books' section on the home page.",
        success_criteria: "The cart shows the item.",
        expected_outcome: "The item is in the cart.",
        task_hints: ["search for Top Books"],
      },
    ],
    "bookstore",
  );
  assert.equal(shaped[0].start_state, "At the top of the homepage, with no account.");
  assert.match(shaped[0].title, /Top Books/);
  const consistent = applyTypedQuery(
    {
      title: "Add Atomic Habits to the shopping cart",
      scenario: "Aarav finds Atomic Habits on the landing page and decides to add it to his shopping cart.",
      success_criteria: "The cart contains Atomic Habits.",
      expected_outcome: "Added.",
      task_hints: ["add Atomic Habits"],
    },
    "Atomic Habits",
  );
  assert.equal(consistent.title, "Find and add Atomic Habits to the cart");
  assert.equal(consistent.scenario, shopScenario("Atomic Habits"));
  assert.equal(genericPhrase("Find and add a non-fiction book to the cart"), null);
  const nonFiction = applyTypedQuery(
    {
      title: "Find and add a non-fiction book to the cart",
      scenario: "Aarav finds a non-fiction book on the landing page and decides to add it to his shopping cart.",
      success_criteria: "The cart contains a non-fiction book.",
      expected_outcome: "Added.",
      task_hints: ["search for non-fiction"],
    },
    "The Psychology of Money",
  );
  assert.equal(nonFiction.title, "Find and add The Psychology of Money to the cart");
  assert.equal(nonFiction.scenario, shopScenario("The Psychology of Money"));
  assert.doesNotMatch(`${nonFiction.title} ${nonFiction.scenario} ${nonFiction.success_criteria}`, /non-/);
});

test("persona text follows the cart task and the books on the landing page", () => {
  const persona = alignPersonaWithTasks(
    {
      id: "p1",
      name: "Aarav",
      context: "Aarav wants to purchase personal development books like Atomic Habits to read during his semester break.",
      primary_goal: "Find and view a popular self-help book listing with discounted pricing.",
      evidence: [
        "Featured title 'Atomic Habits' visible on the landing page under trending sections",
        "Visible discount badges like 'Atomic Habits'",
        "Search bar present at the top of the page for quick queries",
      ],
    },
    [{
      persona_id: "p1",
      title: "Find and add The Psychology of Money to the cart",
      scenario: "Search for The Psychology of Money, open a result, and add it to the cart.",
      success_criteria: "The cart contains The Psychology of Money.",
      task_hints: ["search for The Psychology of Money"],
    }],
    ["Goodbye, Eri Tatsuki Fujimoto 5.0 ₹859", "Malgudi Days R. K. Narayan 4.8 ₹204"],
  );
  assert.equal(persona.primary_goal, "Find and add The Psychology of Money to the cart.");
  assert.match(persona.context, /The Psychology of Money/);
  assert.doesNotMatch(persona.context, /Atomic Habits/);
  assert.deepEqual(persona.evidence, ["Search bar present at the top of the page for quick queries"]);
  assert.equal(
    withoutContradictoryArrival("Aarav, a fiction reader in Delhi looking for popular bestsellers, lands from a search engine.", "At the top of the homepage, with no account."),
    "Aarav, a fiction reader in Delhi looking for popular bestsellers.",
  );
  assert.equal(taskBookTitle({
    title: "Find and add The Psychology of Money to the cart",
    scenario: "Rohan finds The Psychology on the landing page.",
    task_hints: ["search for books"],
  }), "The Psychology of Money");
  const rohan = personaForBook(
    "Rohan, a fiction reader in Delhi looking for bestseller novels",
    "Rohan is looking to buy popular contemporary fiction and self-help titles featured on bestseller lists.",
    "The Psychology of Money",
  );
  assert.equal(rohan.label, "Rohan, a reader in Delhi looking for The Psychology of Money");
  assert.equal(rohan.context, "Rohan wants to find The Psychology of Money and add it to the cart.");
  assert.equal(fitPersonaContext("Aarav", "They are looking for a trending book.", "Atomic Habits"), "Aarav wants to find Atomic Habits and add it to the cart.");
  const vague = alignPersonaWithTasks(
    { id: "p1", name: "Aarav", label: "Aarav, a reader", context: "They are looking for a trending book.", primary_goal: "Browse.", evidence: [] },
    [{ persona_id: "p1", title: "Find and add Atomic Habits to the cart", scenario: "Add Atomic Habits.", success_criteria: "The cart contains Atomic Habits.", task_hints: ["search for Atomic Habits"] }],
  );
  assert.equal(vague.context, "Aarav wants to find Atomic Habits and add it to the cart.");
  assert.equal(vague.primary_goal, "Find and add Atomic Habits to the cart.");
  assert.doesNotMatch(`${rohan.label} ${rohan.context}`, /\bfiction\b|\bnovels?\b/i);
  assert.equal(
    readablePersonaLabel("Aarav", "Self-Improvement Enthusiast, looking for Atomic Habits", "Atomic Habits"),
    "Aarav, a self-improvement enthusiast looking for Atomic Habits",
  );
  assert.equal(
    readablePersonaLabel("Aarav", "Aarav, a student in New Delhi preparing for competitive exams", "Atomic Habits"),
    "Aarav, a student in New Delhi preparing for competitive exams looking for Atomic Habits",
  );
  assert.equal(
    readablePersonaLabel("Aarav", "Aarav, a reader in Mumbai, looking to buy popular bestsellers online", "Atomic Habits"),
    "Aarav, a reader in Mumbai looking for Atomic Habits",
  );
});
