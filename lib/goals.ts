// When a run keeps only one task, it must be the realistic journey, not the
// search-only task the model happened to list first.

import { taskKind, type TaskKind } from "./evidence.ts";

export type SiteJourney = "shop" | "travel" | "other";

export function siteJourney(text: string): SiteJourney {
  if (/\b(hotels?|stays?|oyos?|flights?|accommodation|resort)\b/i.test(text)) return "travel";
  if (/\b(cart|bookstore|bookshop|books?\b|shop|store|retail|e-?commerce|product)\b/i.test(text)) return "shop";
  return "other";
}

export function goalSubject(useCase: { title?: string; scenario?: string; task_hints?: readonly string[] }): string {
  const blob = `${(useCase.task_hints || []).join(". ")}. ${useCase.title || ""}`;
  const match = blob.match(/\b(?:search for|look for|find)\s+([^.;]+)/i);
  if (!match) return "a matching item";
  return match[1].replace(/\b(and add[\s\S]*|to the cart[\s\S]*|using [\s\S]*)$/i, "").trim() || "a matching item";
}

type GoalFields = {
  title: string;
  scenario?: string;
  success_criteria?: string;
  expected_outcome?: string;
  task_hints?: string[];
};

function kindOf(useCase: GoalFields): TaskKind {
  return taskKind({
    title: useCase.title,
    scenario: useCase.scenario,
    hints: useCase.task_hints,
    successCriteria: useCase.success_criteria,
  });
}

function rank(useCase: GoalFields, site: SiteJourney): number {
  const kind = kindOf(useCase);
  if (site === "shop") return kind === "cart" ? 3 : kind === "details" ? 2 : 1;
  if (site === "travel") return kind === "details" ? 3 : kind === "cart" ? 2 : 1;
  return kind === "cart" || kind === "details" ? 2 : 1;
}

function asCart<U extends GoalFields>(useCase: U): U {
  const subject = goalSubject(useCase);
  return {
    ...useCase,
    title: `Find and add ${subject} to the cart`,
    success_criteria: `The cart contains ${subject}.`,
    expected_outcome: `The cart shows ${subject}, before checkout.`,
    task_hints: [`search for ${subject}`, "open the result in the same language as the query", "add it to the cart"],
  };
}

function asListing<U extends GoalFields>(useCase: U): U {
  const subject = goalSubject(useCase);
  const place = /^(a |an |the )/i.test(subject) ? "" : subject;
  return {
    ...useCase,
    title: place ? `Find a stay in ${place} and open one listing` : "Find a stay and open one listing",
    success_criteria: "A listing page shows the property, price, or rooms.",
    expected_outcome: "One listing is open, with its price or rooms visible, before any personal details.",
    task_hints: [place ? `search for a stay in ${place}` : "search for a stay", "open one listing in the same language as the query"],
  };
}

/** Put the whole-goal task first. If the model only wrote a search, rewrite one into the cart or listing task. */
export function prepareUseCases<U extends GoalFields & { persona_id: string }>(useCases: readonly U[], siteText: string): U[] {
  const site = siteJourney(siteText);
  const groups = new Map<string, U[]>();
  for (const useCase of useCases) {
    const list = groups.get(useCase.persona_id) ?? [];
    list.push(useCase);
    groups.set(useCase.persona_id, list);
  }
  const prepared: U[] = [];
  for (const list of groups.values()) {
    let ranked = [...list].sort((a, b) => rank(b, site) - rank(a, site));
    if (site === "shop" && !ranked.some((useCase) => kindOf(useCase) === "cart") && ranked[0]) {
      ranked = [asCart(ranked[0]), ...ranked.slice(1)];
    }
    if (site === "travel" && !ranked.some((useCase) => kindOf(useCase) === "details") && ranked[0]) {
      ranked = [asListing(ranked[0]), ...ranked.slice(1)];
    }
    prepared.push(...ranked);
  }
  return prepared;
}
