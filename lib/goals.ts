// When a run keeps only one task, it must be the realistic journey, not the
// search-only task the model happened to list first.

import { bookTitleFromCard, isMenuLabel, isSectionHeading, taskKind, type TaskKind } from "./evidence.ts";

export type SiteJourney = "shop" | "travel" | "other";

export function siteJourney(text: string): SiteJourney {
  const travel = /\b(hotels?|stays?|oyos?|flights?|resorts?|homestays?)\b/i.test(text);
  const shop = /\b(bookstore|bookshop|ebooks?|add to cart|shopping cart)\b/i.test(text);
  if (travel) return "travel";
  if (shop) return "shop";
  return "other";
}

export function goalSubject(useCase: { title?: string; scenario?: string; task_hints?: readonly string[] }): string {
  const title = useCase.title || "";
  const scenario = useCase.scenario || "";
  const hints = (useCase.task_hints || []).join(". ");
  const blob = `${hints}. ${title}. ${scenario}`;
  const named = blob.match(/\b(?:search for|look for)\s+([A-Z][^.;]+)/);
  if (named) {
    const cleaned = trimSubject(named[1]);
    if (cleaned && !isGenericSubject(cleaned) && !isMenuLabel(cleaned)) return cleaned;
  }
  const proper = blob.match(/\b([A-Z][a-z]+(?:\s+(?:of|the|a|an|and)\s+[A-Z][a-z]+|\s+[A-Z][a-z]+)+)\b/);
  if (proper && !isMenuLabel(proper[1]) && !/^(James Clear|New Delhi|United States)$/.test(proper[1])) return proper[1];
  const trending = blob.match(/\btrending(?:\s+[a-z0-9]+){0,4}\s+books?\b/i);
  if (trending) return trending[0].replace(/^(a|an)\s+/i, "");
  const searched = blob.match(/\b(?:search for|look for|find)\s+([^.;]+)/i);
  if (searched) {
    const cleaned = trimSubject(searched[1]);
    if (cleaned && !isGenericSubject(cleaned)) return cleaned;
  }
  return "a matching item";
}

function trimSubject(value: string): string {
  return value.replace(/\b(and add[\s\S]*|to the cart[\s\S]*|using [\s\S]*|from the homepage[\s\S]*)$/i, "").replace(/^(a|an)\s+/i, "").trim();
}

export function dropDoubleArticle(value: string): string {
  return value.replace(/\b(?:the|a|an)\s+(?:selected|chosen)\s+(?=the\b)/gi, "").replace(/\b(a|an)\s+(the|a|an)\b/gi, "$2");
}

function isGenericSubject(value: string): boolean {
  const trimmed = value.trim();
  if (/^(a |an )?(matching item|matching product|item|product|book)$/i.test(trimmed)) return true;
  return /\b(author|fiction book|bestsell\w*|specific|novel|category)\b/i.test(trimmed) && !/\b[A-Z][a-z]+\s+[A-Z][a-z]+/.test(trimmed);
}

/** A description in the task text, such as "specific fiction author", rather than a book title. */
export function genericPhrase(text: string): string | null {
  const match = text.match(/(?<!non-)\b(?:specific\s+)?(?:fiction\s+)?(?:author|bestselling book|fiction book|novel)\b/i);
  return match ? match[0] : null;
}

/** A search task starts at the top of the page, not scrolled to a homepage section. */
export function shopStartState(start: string): string {
  if (/^at the top of the homepage\b/i.test(start.trim())) return start.trim();
  return "At the top of the homepage, with no account.";
}

/** The book named by the task title, including small words such as "of". */
export function taskBookTitle(useCase: { title?: string; scenario?: string; task_hints?: readonly string[] }): string {
  const fromTitle = (useCase.title || "").match(/\bfind and add\s+(.+?)\s+to the cart\b/i);
  const titled = fromTitle?.[1]?.trim() || "";
  if (titled.split(/\s+/).length >= 2 && !isMenuLabel(titled)) return titled;
  return goalSubject(useCase);
}

/** Context that names the person and the cart task. A vague "They are looking…" line is replaced. */
export function fitPersonaContext(name: string, context: string, book: string): string {
  const who = name.trim();
  const named = who && new RegExp(`\\b${who.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(context);
  const hasBook = Boolean(book) && context.toLowerCase().includes(book.toLowerCase());
  const vague = /^\s*they\b/i.test(context.trim()) || /\ba trending book\b/i.test(context);
  if (named && hasBook && !vague) return context;
  if (!who) return `They want to find ${book} and add it to the cart.`;
  return `${who} wants to find ${book} and add it to the cart.`;
}

/** The label and context should name the task's book, not a different genre. */
export function personaForBook(label: string, context: string, book: string): { label: string; context: string } {
  const who = label.match(/^([A-Z][a-z]+)\b/)?.[1] || "";
  if (!label.trim()) return { label, context: fitPersonaContext(who, context, book) };
  const nextLabel = label
    .replace(/\b(?:a |an )?(?:fiction|non-?fiction)\s+reader\b/gi, "a reader")
    .replace(/\blooking for\s+[^.]+/i, `looking for ${book}`)
    .replace(/\bbestseller novels\b/gi, book)
    .replace(/\s{2,}/g, " ")
    .replace(/,\s*,/g, ",")
    .trim();
  const labeled = nextLabel.toLowerCase().includes(book.toLowerCase()) ? nextLabel : `${nextLabel.replace(/[.\s]+$/, "")}, looking for ${book}`;
  return { label: labeled, context: fitPersonaContext(who, context, book) };
}

/** "Self-Improvement Enthusiast, looking for Atomic Habits" keeps the person's name. */
export function readablePersonaLabel(name: string, label: string, book: string): string {
  const prepared = personaForBook(label, "", book).label;
  const rest = prepared.replace(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[,:]\\s*`, "i"), "").replace(/^(?:a|an)\s+/i, "");
  const role = rest.replace(/\s*,?\s*looking\b[\s\S]*$/i, "").replace(/[, ]+$/g, "").trim();
  const roleText = restorePlaces(role ? role.toLowerCase() : "reader");
  const article = /^[aeiou]/i.test(roleText) ? "an" : "a";
  return `${name}, ${article} ${roleText} looking for ${book}`;
}

const PLACE_NAMES = ["New Delhi", "Delhi", "Mumbai", "Bengaluru", "Bangalore", "Chennai", "Hyderabad", "Kolkata", "Pune", "Ahmedabad", "Jaipur", "India"];

function restorePlaces(text: string): string {
  let out = text;
  for (const place of [...PLACE_NAMES].sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(`\\b${place}\\b`, "ig"), place);
  }
  return out;
}

/** A shop task title is always this sentence, built from the query that was typed. */
export function shopTaskTitle(query: string): string {
  return dropDoubleArticle(`Find and add ${query.trim()} to the cart`);
}

/** Once the agent types a real query, the shop task uses that book. Other tasks only swap a whole generic phrase. */
export function applyTypedQuery<U extends { title: string; scenario?: string; success_criteria?: string; expected_outcome?: string; task_hints?: string[] }>(useCase: U, typed: string): U {
  const subject = typed.trim();
  if (subject.length < 3 || isMenuLabel(subject)) return useCase;
  const shop = taskKind({ title: useCase.title, scenario: useCase.scenario, hints: useCase.task_hints, successCriteria: useCase.success_criteria }) === "cart";
  if (shop) {
    return {
      ...useCase,
      title: shopTaskTitle(subject),
      scenario: shopScenario(subject),
      success_criteria: dropDoubleArticle(`The cart contains ${subject}.`),
      expected_outcome: dropDoubleArticle(`The cart shows ${subject}, before checkout.`),
      task_hints: [`search for ${subject}`, "open the result in the same language as the query", "add it to the cart"].map(dropDoubleArticle),
    };
  }
  const current = goalSubject(useCase);
  const shown = (useCase.title.match(/\b(?:BW\s+Top Books|Top Books|Now Trending|Bestsellers?|Browse Fiction|Featured Authors|Today'?s Deal)\b/i) || [])[0];
  const phrase = shown || genericPhrase(useCase.title) || current;
  const generic = isGenericSubject(current) || isGenericSubject(phrase) || /^trending\b/i.test(current) || isMenuLabel(current) || isMenuLabel(phrase) || Boolean(shown);
  if (!generic || useCase.title.toLowerCase().includes(subject.toLowerCase())) return useCase;
  const pattern = new RegExp(`(?<!non-)(?:\\b(?:a|an)\\s+)?${phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "ig");
  const swap = (value: string | undefined) => dropDoubleArticle((value || "").replace(pattern, subject));
  return {
    ...useCase,
    title: swap(useCase.title),
    scenario: swap(useCase.scenario),
    success_criteria: swap(useCase.success_criteria),
    expected_outcome: swap(useCase.expected_outcome),
    task_hints: (useCase.task_hints || []).map((hint) => swap(hint)),
  };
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

export function shopScenario(subject: string): string {
  return dropDoubleArticle(`Search for ${subject}, open a result, and add it to the cart.`);
}

function asCart<U extends GoalFields>(useCase: U, subject = goalSubject(useCase)): U {
  return {
    ...useCase,
    title: dropDoubleArticle(`Find and add ${subject} to the cart`),
    scenario: shopScenario(subject),
    success_criteria: dropDoubleArticle(`The cart contains ${subject}.`),
    expected_outcome: dropDoubleArticle(`The cart shows ${subject}, before checkout.`),
    task_hints: [`search for ${subject}`, "open the result in the same language as the query", "add it to the cart"].map(dropDoubleArticle),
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

/** A menu label or a vague description is not the book to search for. */
export function concreteShopSubject(subject: string, catalog: readonly string[] = [], siteText = ""): string {
  const named = subject.trim();
  if (named && !isMenuLabel(named)) return named;
  for (const card of catalog) {
    const title = bookTitleFromCard(card);
    if (title && !isMenuLabel(title) && title.split(/\s+/).filter(Boolean).length >= 2) return title;
  }
  if (/book/i.test(siteText)) return "Atomic Habits";
  return named || "a matching item";
}

/** "Lands from a search engine" disagrees with a task that starts at the top of the homepage. */
export function withoutContradictoryArrival(label: string, startState: string): string {
  if (!/homepage/i.test(startState)) return label;
  return label
    .replace(/,?\s*\blands? from (?:a |an )?(?:search engine|google|the web|a link)\b/gi, "")
    .replace(/,?\s*\barriv(?:es|ing) (?:from|via) (?:a |an )?(?:search engine|google|the web)\b/gi, "")
    .replace(/,?\s*\bcomes? from (?:a |an )?(?:search engine|google)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/,\s*$/g, "")
    .replace(/\s+\./g, ".")
    .trim();
}

/** Drop persona lines that name a book the landing page does not show, and point the goal at the cart task. */
export function alignPersonaWithTasks<P extends { id: string; name: string; label?: string; context: string; primary_goal: string; evidence: string[] }>(
  persona: P,
  useCases: readonly (GoalFields & { persona_id: string; start_state?: string })[],
  catalog: readonly string[] = [],
): P {
  const startState = useCases.find((useCase) => useCase.persona_id === persona.id)?.start_state || "";
  const label = persona.label ? withoutContradictoryArrival(persona.label, startState) : persona.label;
  const shop = useCases.find((useCase) => useCase.persona_id === persona.id && kindOf(useCase) === "cart");
  if (!shop) return label === persona.label ? persona : { ...persona, label };
  const subject = taskBookTitle(shop);
  if (!subject || /^a matching item$/i.test(subject) || subject.split(/\s+/).length < 2) return label === persona.label ? persona : { ...persona, label };
  const visible = catalog.map((card) => bookTitleFromCard(card) || "").filter((title) => title.length > 2);
  const titlesIn = (text: string) => [...text.matchAll(/\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,6})\b/g)].map((match) => match[1]);
  const onLanding = (title: string) => {
    const low = title.toLowerCase();
    return visible.some((item) => item.toLowerCase() === low || item.toLowerCase().includes(low) || low.includes(item.toLowerCase()));
  };
  const allowed = (title: string) => title.toLowerCase() === persona.name.toLowerCase() || onLanding(title);
  const evidence = persona.evidence.filter((line) => titlesIn(line).every(allowed) && !/badges like|discount badges like/i.test(line));
  let context = persona.context;
  for (const title of titlesIn(context)) {
    if (!allowed(title)) context = context.split(title).join(subject);
  }
  const copy = personaForBook(label || "", context, subject);
  const named = persona.name ? readablePersonaLabel(persona.name, copy.label || label || "", subject) : copy.label;
  return { ...persona, label: named || persona.label, primary_goal: `Find and add ${subject} to the cart.`, context: fitPersonaContext(persona.name, copy.context, subject), evidence };
}

/** Put the whole-goal task first. If the model only wrote a search, rewrite one into the cart or listing task. */
export function prepareUseCases<U extends GoalFields & { persona_id: string }>(useCases: readonly U[], siteText: string, catalog: readonly string[] = []): U[] {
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
      ranked = [asCart(ranked[0], concreteShopSubject(goalSubject(ranked[0]), catalog, siteText)), ...ranked.slice(1)];
    }
    if (site === "shop") {
      ranked = ranked.map((useCase) => {
        if (kindOf(useCase) !== "cart") return useCase;
        const raw = goalSubject(useCase);
        if (!isMenuLabel(raw) || isSectionHeading(raw)) return useCase;
        const subject = concreteShopSubject(raw, catalog, siteText);
        return subject === raw ? useCase : asCart(useCase, subject);
      });
    }
    if (site === "travel" && !ranked.some((useCase) => kindOf(useCase) === "details") && ranked[0]) {
      ranked = [asListing(ranked[0]), ...ranked.slice(1)];
    }
    prepared.push(
      ...ranked.map((useCase) => {
        if (site !== "shop" || !("start_state" in useCase)) return useCase;
        const start = (useCase as GoalFields & { start_state?: string }).start_state;
        if (!start) return useCase;
        const next = shopStartState(start);
        return next === start ? useCase : { ...useCase, start_state: next };
      }),
    );
  }
  return prepared;
}
