import { test } from "node:test";
import assert from "node:assert/strict";
import { enforcePersonaUseCaseLimits, PERSONA_MAX, USE_CASES_PER_PERSONA_MAX, personaCap, useCaseCap } from "../lib/limits.ts";

delete process.env.MAX_PERSONAS;
delete process.env.MAX_USE_CASES_PER_PERSONA;

function persona(id: string) {
  return { id, label: id };
}

function useCase(id: string, persona_id: string) {
  return { id, persona_id, title: id };
}

test("caps personas at 3 and use cases at 4 each, and does not invent missing ones", () => {
  const personas = ["p1", "p2", "p3", "p4", "p5"].map(persona);
  const useCases = [
    ...["a", "b", "c", "d", "e", "f"].map((n, i) => useCase(`p1u${i}`, "p1")),
    useCase("p2u1", "p2"),
    useCase("p4u1", "p4"),
    useCase("p5u1", "p5"),
  ];
  const result = enforcePersonaUseCaseLimits(personas, useCases);

  assert.equal(PERSONA_MAX, 3);
  assert.equal(USE_CASES_PER_PERSONA_MAX, 4);
  assert.deepEqual(result.personas.map((p) => p.id), ["p1", "p2", "p3"]);
  assert.equal(result.useCases.filter((u) => u.persona_id === "p1").length, 4);
  assert.equal(result.useCases.filter((u) => u.persona_id === "p2").length, 1);
  assert.equal(result.useCases.filter((u) => u.persona_id === "p3").length, 0);
  assert.equal(result.useCases.some((u) => u.persona_id === "p4" || u.persona_id === "p5"), false);
  assert.equal(result.droppedPersonas, 2);
  assert.ok(result.droppedUseCases >= 2);
  assert.match(result.notes.join(" "), /p3 has 0 use case/);
  assert.equal(personas.length, 5, "input personas are not mutated");
});

test("MAX_PERSONAS and MAX_USE_CASES_PER_PERSONA lower the cap and cannot raise it", () => {
  process.env.MAX_PERSONAS = "1";
  process.env.MAX_USE_CASES_PER_PERSONA = "1";
  try {
    assert.equal(personaCap(), 1);
    assert.equal(useCaseCap(), 1);
    const result = enforcePersonaUseCaseLimits(
      [persona("p1"), persona("p2")],
      [useCase("a", "p1"), useCase("b", "p1"), useCase("c", "p2")],
    );
    assert.deepEqual(result.personas.map((p) => p.id), ["p1"]);
    assert.equal(result.useCases.length, 1);
    assert.match(result.notes.join(" "), /limit of 1/);
  } finally {
    delete process.env.MAX_PERSONAS;
    delete process.env.MAX_USE_CASES_PER_PERSONA;
  }
  process.env.MAX_PERSONAS = "9";
  assert.equal(personaCap(), 3);
  delete process.env.MAX_PERSONAS;
});

test("a single persona is kept as-is instead of being padded to the minimum", () => {
  const result = enforcePersonaUseCaseLimits([persona("p1")], [useCase("u1", "p1"), useCase("u2", "p1")]);
  assert.equal(result.personas.length, 1);
  assert.equal(result.useCases.length, 2);
  assert.match(result.notes.join(" "), /Only 1 persona/);
  assert.match(result.notes.join(" "), /None were invented/);
});
