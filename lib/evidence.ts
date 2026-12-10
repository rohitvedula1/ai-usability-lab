// Pure checks shared by the journey and the report. Agent mistakes must not
// become site findings, and "completed" needs a page that actually moved on.

/** A sign-in dialog a guest can close. It is not a defect in the task. */
export function isLoginPrompt(text: string): boolean {
  return /welcome back|continue with otp|sign in with google|sign in with email|please enter your details to continue|phone number/i.test(text);
}

/** A short validation or error sentence that appeared on the page, such as "Please select a destination from the list". */
export function visibleSiteError(text: string): string | null {
  if (isLoginPrompt(text)) return null;
  const match = text.match(/please (?:select|choose|enter|pick) [^.\n]{0,90}/i);
  if (!match) return null;
  const phrase = match[0].replace(/\s+/g, " ").trim();
  if (phrase.length < 12 || phrase.length > 110) return null;
  if (isLoginPrompt(phrase)) return null;
  return phrase;
}

/** The error only counts when this action introduced it. */
export function newSiteError(before: string, after: string): string | null {
  if (isLoginPrompt(after) && !isLoginPrompt(before)) return null;
  const error = visibleSiteError(after);
  if (!error) return null;
  if (before.toLowerCase().includes(error.toLowerCase())) return null;
  return error;
}

export function isAgentProblem(message: string | null | undefined): boolean {
  if (!message) return false;
  return /timeout|timed out|stale|not in the current page snapshot|no longer on the page|locator\.|waiting for locator|target closed|execution context|net::|intercepts pointer|not an <input>|element is not|protocol error|planner did not|already ran|already tried|did not change the page|page did not change/i.test(
    message,
  );
}

/** A limitation about the test agent. A note that the site repeats a pattern is kept. */
export function isAgentLimitation(text: string): boolean {
  return /\b(test agent|the agent|our agent|agent repetition|agent encountered|agent limitation|harness|automation|trying to filter|could not click|failed to click|journey was stopped|stopped before adding|navigat\w+ back to the homepage|search interaction required|form submission nuances|multiple steps due to|agent journey|despite clicking add to cart)\b/i.test(
    text,
  );
}

export function isAgentSideFinding(parts: { title: string; observation: string; why_it_matters?: string }): boolean {
  const blob = `${parts.title}\n${parts.observation}\n${parts.why_it_matters ?? ""}`;
  return /click timeout|timeout on|stale (target|element|node)|locator\.|playwright|step redundancy|search loop|repeated (click|action|attempt)|agent (repeated|clicked|looped|failed)|automation (error|timeout)|test (harness|agent)|our (browser|automation)|element is not (stable|attached)/i.test(
    blob,
  );
}

/** True when this URL was not among the links the page actually showed. */
export function isUnlistedNavigation(url: string, seen: readonly string[]): boolean {
  const target = normalizeAuditUrl(url);
  return !seen.some((href) => normalizeAuditUrl(href) === target);
}

export function normalizeAuditUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.hash = "";
    if (url.pathname.length > 1 && url.pathname.endsWith("/")) url.pathname = url.pathname.slice(0, -1);
    return url.toString();
  } catch {
    return raw.trim();
  }
}

function textShifted(start: string, end: string): boolean {
  const words = (value: string) =>
    new Set(
      value
        .toLowerCase()
        .replace(/\s+/g, " ")
        .slice(0, 700)
        .split(" ")
        .filter((word) => word.length > 3),
    );
  const a = words(start);
  const b = words(end);
  if (a.size < 8 || b.size < 8) return false;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  const union = a.size + b.size - shared;
  return union > 0 && shared / union < 0.72;
}

/** Listings, prices, or a result count are on the page. A skeleton screen does not pass. */
export function resultsVisible(text: string): boolean {
  const sample = text.replace(/\s+/g, " ");
  const prices = sample.match(/(?:[₹$€£]\s?|\b(?:Rs\.?|INR)\s?)\d[\d,]*/gi) || [];
  const counts =
    /\b\d[\d,]*\s+(?:oyos?|hotels?|results?|properties|products?|items?|listings?|books?|titles?|stays)\b/i.test(sample) ||
    /\b\d[\d,]*\s+(?:titles?|items?|results?|products?|books?)\s+found\b/i.test(sample) ||
    /\b(?:showing|we found|found)\s+\d[\d,]*/i.test(sample);
  return prices.length >= 2 || counts;
}

export type TaskKind = "search" | "browse" | "details" | "cart" | "other";

/** What the task is trying to achieve, from the title, scenario, and hints, not from one wording of the success line. */
export function taskKind(parts: { title?: string; scenario?: string; hints?: readonly string[]; successCriteria?: string }): TaskKind {
  const title = parts.title || "";
  const blob = `${title} ${parts.scenario || ""} ${(parts.hints || []).join(" ")} ${parts.successCriteria || ""}`;
  const cart = /\badd(?:ing)?\b[\s\S]{0,120}\b(?:cart|bag|basket)\b|\badd-to-cart\b|\b(?:in|to|into)\s+(?:the\s+|your\s+)?(?:shopping\s+)?(?:cart|bag|basket)\b|\b(?:cart|bag|basket)\s+contains\b/i;
  const details = /\b(open (?:a|one|the) (?:listing|product|hotel|stay)|view (?:the )?(?:details|listing|product)|product page|listing page)\b/i;
  const search = /\b(search|find|stay|stays|hotels?|oyos?|destination|where to|propert(?:y|ies)|accommodation|results for)\b/i;
  const browse = /\b(browse|categor(?:y|ies)|filter|shop)\b/i;
  if (cart.test(`${title} ${parts.scenario || ""} ${parts.successCriteria || ""}`)) return "cart";
  if (details.test(title) || (details.test(blob) && !search.test(title))) return "details";
  if (search.test(blob)) return "search";
  if (browse.test(blob)) return "browse";
  return "other";
}

/** The cart grew, a success toast appeared, or the button changed to Go to Cart. */
export function cartAdvanced(startText: string, endText: string): boolean {
  const confirm = /\b(added to (?:your )?(?:cart|bag|basket)(?: successfully)?|item added|moved to (?:your )?(?:cart|bag|basket))\b/i;
  if (confirm.test(endText) && !confirm.test(startText)) return true;
  if (/\bgo to cart\b/i.test(endText) && !/\bgo to cart\b/i.test(startText)) return true;
  const before = cartCount(startText);
  const after = cartCount(endText);
  if (after !== null && after > 0 && (before === null || after > before)) return true;
  const inCart = /\b\d+\s+items?\s+in\s+(?:your\s+)?(?:cart|bag|basket)\b/i;
  return inCart.test(endText) && !inCart.test(startText);
}

/** A cart page that lists an item. Bookswagon uses a bare "1" stepper, not the word "qty". */
export function cartPageReady(text: string, url: string): boolean {
  if (!/\/cart\b/i.test(url)) return false;
  const price = /(?:[₹$€£]\s?|\bRs\.?\s?)\d/.test(text);
  if (!price) return false;
  if (/\b(?:qty|quantity)\s*:?\s*[1-9]\d*\b/i.test(text)) return true;
  if (/\b(remove|proceed to checkout)\b/i.test(text)) return true;
  if (cartCount(text) !== null) return true;
  return /(?:[₹$€£]\s?|\bRs\.?\s?)\d[\d,]*\s+[1-9]\b/.test(text);
}

/** A product or listing page, not a results grid that merely has prices. */
export function detailVisible(text: string, url: string): boolean {
  if (onResultsGrid(text, url)) return false;
  if (/\b(add to cart|add to bag|book now|select room|room type|product details|about the (?:book|product)|in stock|out of stock)\b/i.test(text)) return true;
  return /\/(product|products|dp|hotel|listing|book|books|p)\b/i.test(url) && resultsVisible(text);
}

function onResultsGrid(text: string, url: string): boolean {
  const count = resultCount(text);
  const many = count !== null && Number(count.n.replace(/,/g, "")) >= 5;
  if (/\/search\b|[?&](?:q|query|search|location)=/i.test(url) && many) return true;
  return many && !/\b(add to cart|add to bag|book now|select room)\b/i.test(text);
}

function itemQuantity(text: string): number | null {
  const labeled = text.match(/\b(?:qty|quantity|cart badge)\s*:?\s*([1-9]\d*)\b/i);
  if (labeled) return Number(labeled[1]);
  const counted = cartCount(text);
  if (counted !== null) return counted;
  const stepper = text.match(/\b([1-9]\d*)\s+move to wishlist\b/i);
  if (stepper) return Number(stepper[1]);
  const afterPrice = text.match(/(?:[₹$€£]\s?|\bRs\.?\s?)\d[\d,]*\s+([1-9])\b/);
  return afterPrice ? Number(afterPrice[1]) : null;
}

function cartCount(text: string): number | null {
  const patterns = [
    /\b(?:cart|bag|basket)\s*(?:\(|:)?\s*(\d+)\b/i,
    /\b(\d+)\s+items?\s+in\s+(?:your\s+)?(?:cart|bag|basket)\b/i,
    /\b(\d+)\b[^.]{0,24}\bgo to cart\b/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return Number(match[1]);
  }
  return null;
}

export interface CompletionInput {
  startUrl: string;
  endUrl: string;
  startTitle: string;
  endTitle: string;
  startText: string;
  endText: string;
  successCriteria?: string;
  taskTitle?: string;
  scenario?: string;
  taskHints?: readonly string[];
  stillLoading?: boolean;
}

/**
 * Completed needs the settled page to show the outcome the task was aiming at.
 * A search is done when listings, prices, or a result count are on the settled page,
 * whatever words the success line used.
 */
export function completionSupported(input: CompletionInput): boolean {
  if (input.stillLoading) return false;
  const kind = taskKind({
    title: input.taskTitle,
    scenario: input.scenario,
    hints: input.taskHints,
    successCriteria: input.successCriteria,
  });
  const moved = normalizeAuditUrl(input.startUrl) !== normalizeAuditUrl(input.endUrl);
  const shifted = textShifted(input.startText, input.endText);
  const endHasResults = resultsVisible(`${input.endTitle}\n${input.endText}`);
  const startHasResults = resultsVisible(`${input.startTitle}\n${input.startText}`.slice(0, 2500));
  const newResults = endHasResults && (!startHasResults || moved || shifted);
  if (kind === "search" || kind === "browse") return newResults;
  if (kind === "cart") {
    const end = `${input.endTitle}\n${input.endText}`;
    return cartPageReady(end, input.endUrl);
  }
  if (kind === "details") return (moved || shifted) && detailVisible(`${input.endTitle}\n${input.endText}`, input.endUrl);
  if (!moved && !shifted && !newResults) return false;
  const criteria = (input.successCriteria || "").trim();
  if (criteria) {
    const overlap = criteriaOverlap(criteria, `${input.endTitle}\n${input.endText}`);
    return overlap >= 2 && input.endText.length > 280 && (moved || shifted || newResults);
  }
  return newResults || (moved && shifted && input.endText.length > 800);
}

function joinAnd(parts: string[]): string {
  if (parts.length <= 1) return parts[0] || "";
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

function criteriaOverlap(criteria: string, page: string): number {
  const skip = new Set(["that", "this", "with", "from", "page", "user", "they", "their", "shows", "shown", "visible", "displayed"]);
  const words = criteria
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 4 && !skip.has(word));
  const hay = page.toLowerCase();
  return new Set(words.filter((word) => hay.includes(word))).size;
}

export const PLACEHOLDERS_REMAINED = "The page was still showing skeleton placeholders when the wait ended.";

/** A finding about a brief skeleton or spinner. A loader that never clears is kept. */
export function isTransientLoadingFinding(parts: { title: string; observation: string }): boolean {
  const blob = `${parts.title}\n${parts.observation}`;
  if (/no image available|missing (?:product |book |item )?image|image (?:is )?missing|without an image/i.test(blob)) return false;
  const aboutLoading = /skeleton|shimmer|placeholder|spinner|loading state|lacks status visibility|grey (?:box|card|placeholder)|still loading/i.test(blob);
  if (!aboutLoading) return false;
  const persistent = /never (?:loaded|rendered|appeared)|did not (?:load|render|appear)|didn't (?:load|render)|after the wait|remained (?:blank|empty|a skeleton)|still showing skeleton/i.test(blob);
  return !persistent;
}

const AESTHETIC =
  /cognitive (?:overload|load)|visual (?:hierarchy|clutter|noise|density)|whitespace|too (?:dense|cramped|busy|tight)|densely|nested elements|collapsib|overwhelming|scanab|information overload|tightly|packs?\b[^.]{0,50}\btight|aesthetic|hard to scan|a lot of (?:options|filters|information)/i;

const TASK_IMPACT =
  /couldn'?t|cannot |unable to|failed to|did not |didn't |does not |doesn't |error|404|410|broken|nothing happened|did nothing|misled|misleading|wrong (?:price|date|result|hotel|listing|language|edition)|irrelevant|different language|does not match (?:the )?(?:query|search)|no image available|missing image|0\.0|unrelated (?:edition|result|title)|had to |workaround|blocked|prevented|stopped |could not |leaves? [^.]{0,40}empty|not (?:fill|apply|open|load|show)|page (?:said|showed)|please select|select a /i;

/** Opinion about density or layout that never says what the task could not do. */
export function isGenericFinding(parts: { title: string; observation: string; why_it_matters?: string; recommendation?: string }): boolean {
  const blob = `${parts.title}\n${parts.observation}\n${parts.why_it_matters ?? ""}\n${parts.recommendation ?? ""}`;
  if (TASK_IMPACT.test(blob)) return false;
  return AESTHETIC.test(blob);
}

/** High confidence needs a visible failure. Weaker evidence is capped. */
export function adjustedConfidence(finding: {
  confidence: "high" | "medium" | "low";
  evidence_type: string;
  observation: string;
  title: string;
}): "high" | "medium" | "low" {
  if (finding.evidence_type === "unverified_hypothesis") return "low";
  const grounded = /[₹$€£]\s?\d|\b\d[\d,]*\s+(?:oyo|hotels?|results?)|“[^”]{4,}”|"[^"]{4,}"|error|404|did not|didn't|couldn|nothing happened|please select/i.test(
    `${finding.title} ${finding.observation}`,
  );
  if (finding.confidence === "high" && (finding.evidence_type !== "observed" || !grounded)) return "medium";
  return finding.confidence;
}

const NOT_A_PLACE = /^(starting|upto|up|off|save|hotels?|oyos?|from|at|with|and|the|search|price|prices|rating|ratings|room|rooms|guest|guests|adults?|nights?)$/i;

const OTHER_LANGUAGE = /\b(hindi|telugu|tamil|malayalam|kannada|bengali|bangla|marathi|gujarati|urdu|punjabi|odia|oriya|assamese)\b/i;
const OTHER_SCRIPT = /[\u0900-\u097F\u0980-\u09FF\u0A00-\u0A7F\u0B80-\u0BFF\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F]/;

/** First locality or query: "Mumbai, Maharashtra, India" → "Mumbai". A colon starts a subtitle, not the place. */
export function placeLabel(searched: string): string | null {
  const first = searched.split(/[,:]/)[0]?.replace(/\s+/g, " ").trim() || "";
  return cleanPlace(first);
}

export function isOtherLanguage(text: string): boolean {
  return OTHER_LANGUAGE.test(text) || OTHER_SCRIPT.test(text);
}

function compactLabel(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function sameCard(a: string, b: string): boolean {
  const left = compactLabel(a);
  const right = compactLabel(b);
  if (!left || !right) return false;
  return left === right || (left.length > 16 && right.length > 16 && (left.includes(right) || right.includes(left)));
}

/** Pull a language name out of a slug such as "telugutelugu" or "atomic-habits-tamil-james-clear". */
export function withLanguageTokens(text: string): string {
  const compact = text.toLowerCase().replace(/[^a-z]+/g, "");
  const extra = LANGUAGE_NAMES.filter((lang) => compact.includes(lang.toLowerCase()));
  return extra.length ? `${text} ${extra.join(" ")}` : text;
}

function editionMark(card: string): string {
  return (card.match(/\{\{([^}]+)\}\}/) || [])[1] || "";
}

function cardLooksForeign(card: string): boolean {
  const mark = editionMark(card);
  if (mark && !/^english$/i.test(mark)) return true;
  return isOtherLanguage(card.replace(/\{\{[^}]*\}\}/g, ""));
}

function cardHasCover(card: string): boolean {
  return !/no image available/i.test(card);
}

function cardHasRating(card: string): boolean {
  const rating = card.replace(/\{\{[^}]*\}\}/g, "").match(/\b(\d\.\d)\b/);
  return Boolean(rating && rating[1] !== "0.0");
}

/** The visible English card to open instead of a foreign edition, a missing cover, or a 0.0 rating. */
export function preferredMatchingCard(query: string, clicked: string, cards: readonly string[]): string | null {
  const wanted = query.trim().toLowerCase();
  if (wanted.length < 3) return null;
  const others = cards.filter((card) => card.toLowerCase().includes(wanted) && !sameCard(card, clicked) && !cardLooksForeign(card));
  if (!others.length) return null;
  return [...others].sort((a, b) => Number(cardHasCover(b)) - Number(cardHasCover(a)) || Number(cardHasRating(b)) - Number(cardHasRating(a)))[0];
}

/**
 * On a repeat click of a foreign edition, open this English card instead of the foreign one.
 * The first click is only rejected. A missing cover or a 0.0 is not redirected.
 */
export function editionRedirect(query: string, clicked: string, cards: readonly string[], timesRejected: number): string | null {
  if (timesRejected < 1) return null;
  if (!cardLooksForeign(clicked) && !isOtherLanguage(withLanguageTokens(clicked))) return null;
  return preferredMatchingCard(query, clicked, cards);
}

/** Prefer an English result with a real cover over a foreign edition, a missing cover, or a 0.0 rating. */
export function resultPreference(query: string, clicked: string, cards: readonly string[], timesRejected = 0): string | null {
  const best = preferredMatchingCard(query, clicked, cards);
  if (!best) return null;
  const title = bookTitleFromCard(best.replace(/\{\{[^}]*\}\}/g, "")) || query.trim();
  if (!title) return null;
  if (cardLooksForeign(clicked) || isOtherLanguage(withLanguageTokens(clicked))) return `“${title}” is the edition that matches the query. Open that result instead.`;
  if (timesRejected >= 1) return null;
  if (!cardHasCover(clicked) && cardHasCover(best)) return `That result has no cover. Open “${title}” instead.`;
  if (!cardHasRating(clicked) && cardHasRating(best) && cardHasCover(best)) return `That result shows 0.0. Open “${title}” instead.`;
  return null;
}

export function resultClickRejection(query: string, label: string, candidates: readonly string[] = [], _timesRejected = 0): string | null {
  const wanted = query.trim();
  if (!/[A-Za-z]{3}/.test(wanted) || isOtherLanguage(wanted)) return null;
  const own = withLanguageTokens(label.trim());
  if (!isOtherLanguage(own)) return null;
  const needle = wanted.toLowerCase();
  const alternative = candidates.find((name) => {
    const labeled = withLanguageTokens(name);
    return labeled.toLowerCase().includes(needle) && !isOtherLanguage(labeled) && !sameCard(name, own);
  });
  if (!alternative) return null;
  return `“${own.slice(0, 80)}” is another language. Open “${alternative}” instead.`;
}

/** What the report shows for a skipped action. The planner still gets the longer instruction separately. */
export function userStepNote(action: string, target: string): string {
  if (action === "press") return "Pressed Enter, and it was not used.";
  const name = target.trim();
  if (!name || name.toLowerCase() === action.toLowerCase()) return `Skipped ${action}.`;
  return `Skipped ${action} on “${name.slice(0, 80)}”.`;
}

export function editionPhrase(edition: string): string {
  if (/^another language$/i.test(edition)) return "a different-language edition";
  return `the ${edition} edition`;
}

export function wrongEditionNote(query: string, edition: string): string {
  const which = /^another language$/i.test(edition) ? "a different-language edition" : `the ${edition} edition`;
  return `The cart has ${which} of “${query.trim() || "the item"}”, not the edition in the query's language.`;
}

export function unsubmittedSearchNote(query: string): string {
  const name = query.trim() || "the book";
  return `The search for “${name}” was not submitted, so no results were shown.`;
}

/** Travel waits for a place suggestion. A shop search can press Enter when the list never loads. */
export function searchSubmitBlock(holdSearch: boolean, shop: boolean): string | null {
  if (!holdSearch || shop) return null;
  return "Search was not pressed because a place suggestion has not been chosen yet. Choose the place from the list first.";
}

/** A cart task must open results before a product address, even if that address was a link on the homepage. */
export function directProductJump(input: { cartTask: boolean; sawResults: boolean; url: string }): string | null {
  if (!input.cartTask || input.sawResults) return null;
  if (!/\/(?:book|product)\b/i.test((input.url || "").split("?")[0] || "")) return null;
  return "Press Enter to open the search results, then click a visible result. Do not open a product address directly.";
}

export function resultsPageSeen(url: string, text: string): boolean {
  return /search-books|\/search\b|titles found|results for/i.test(`${url}\n${text}`);
}

export function isInternalLimitNote(text: string): boolean {
  return /^Dropped \d+ persona\(s\) above the limit\b/.test(text) || /^Dropped \d+ use case\(s\)/.test(text);
}

export function dedupeFindings<T extends { title: string; observation: string }>(findings: readonly T[]): T[] {
  const seen = new Set<string>();
  const kept: T[] = [];
  for (const finding of findings) {
    const key = `${finding.title}\n${finding.observation}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(finding);
  }
  return kept;
}

export function identicalShot(previous: Uint8Array | null, next: Uint8Array): boolean {
  if (!previous || previous.length !== next.length || previous.length === 0) return false;
  for (let i = 0; i < previous.length; i += 1) if (previous[i] !== next[i]) return false;
  return true;
}

export interface ResultIssue {
  title: string;
  observation: string;
  severity: number;
}

const LANGUAGE_NAMES = ["Hindi", "Telugu", "Tamil", "Malayalam", "Kannada", "Bengali", "Marathi", "Gujarati", "Punjabi", "Urdu"] as const;
const SCRIPT_LANGUAGES: [RegExp, string][] = [
  [/[\u0C00-\u0C7F]/, "Telugu"],
  [/[\u0B80-\u0BFF]/, "Tamil"],
  [/[\u0D00-\u0D7F]/, "Malayalam"],
  [/[\u0900-\u097F]/, "Hindi"],
  [/[\u0A80-\u0AFF]/, "Gujarati"],
  [/[\u0A00-\u0A7F]/, "Punjabi"],
  [/[\u0C80-\u0CFF]/, "Kannada"],
  [/[\u0980-\u09FF]/, "Bengali"],
];

function isResultCard(name: string, query: string): boolean {
  const trimmed = name.trim();
  if (trimmed.length < 8) return false;
  if (/^(languages?|filters?|sort(?:\s+by)?|navigation|menu|categories)\b/i.test(trimmed)) return false;
  if (/[₹$€£]\s?\d|\bRs\.?\s?\d/i.test(trimmed)) return true;
  const wanted = query.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const slug = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (wanted.length >= 6 && slug.includes(wanted) && /\/book\/|\[\[/.test(trimmed)) return true;
  return Boolean(query) && trimmed.toLowerCase().includes(query.toLowerCase()) && (isOtherLanguage(trimmed) || /no image available/i.test(trimmed));
}

/** Title and alt text a person can read. The /book/ path and {{payload}} marks are not on the screenshot. */
function visibleCardText(card: string): string {
  return card
    .replace(/\{\{[^}]*\}\}/g, "")
    .replace(/\s*\[\[[\s\S]*$/, "")
    .replace(/\/book\/\S+/gi, "")
    .replace(/https?:\/\/\S+/gi, "");
}

function languagesIn(text: string): string[] {
  const visible = visibleCardText(text);
  const named = LANGUAGE_NAMES.filter((lang) => new RegExp(`(?<![-/])\\b${lang}\\b`, "i").test(visible));
  const scripts = SCRIPT_LANGUAGES.filter(([pattern]) => pattern.test(visible)).map(([, lang]) => lang);
  return [...new Set([...named, ...scripts])];
}

function pathSuggestsOtherLanguage(card: string): boolean {
  const path = `${card.match(/\[\[[\s\S]*$/)?.[0] || ""} ${card.match(/\/book\/\S+/)?.[0] || ""}`.toLowerCase();
  const segments = path.split(/[^a-z]+/).filter(Boolean);
  return LANGUAGE_NAMES.some((lang) => segments.some((segment) => segment === lang.toLowerCase() || segment === `${lang.toLowerCase()}${lang.toLowerCase()}`));
}

/** The heading stored with the card, when that same heading is what the screenshot shows. */
function displayedHeading(card: string): string | null {
  const meta = (card.match(/\[\[([\s\S]*?)\]\]/) || [])[1] || "";
  if (!meta) return null;
  const body = meta.replace(/^\s*(?:https?:\/\/\S+|\/\S+)/, "").trim();
  const heading = body.replace(/\s+\b(?:cover of|no image available)\b[\s\S]*$/i, "").trim();
  if (heading.length < 3 || /^cover of\b/i.test(heading)) return null;
  const visible = card.replace(/\s*\[\[[\s\S]*$/, "").replace(/\s+/g, " ").trim();
  if (!visible.toLowerCase().startsWith(heading.toLowerCase())) return null;
  const rest = visible.slice(heading.length);
  if (rest && !/^\s*(?:\d\.\d|[₹$€£]|Rs\.?|US\$|No Image\b)/i.test(rest)) return null;
  return heading.replace(/[:;]+$/g, "").trim();
}

/** Problems on result cards only. A language filter or nav link is not a card. */
export function bookTitleFromCard(card: string): string | null {
  const shown = displayedHeading(card);
  if (shown) return shown.slice(0, 70);
  let cleaned = card
    .replace(/\s*\[\[[\s\S]*$/, "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\/book\/\S+/gi, "")
    .replace(/\bcover of\b[\s\S]*$/i, "")
    .replace(/\bno image available\b/gi, "")
    .replace(/\d+%\s*off/gi, "")
    .replace(/([A-Za-z])(\d\.\d)/g, "$1 $2")
    .replace(/\)(?=[A-Za-z])/g, ") ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/(?:[₹$€£]\s?|\bRs\.?\s?|\bUS\$\s?)[\d,.]+/gi, "")
    .replace(/\b\d\.\d\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const parts = cleaned.split(" ");
  for (let size = Math.floor(parts.length / 2); size >= 2; size -= 1) {
    const head = parts.slice(0, size).join(" ");
    if (head.length >= 8 && cleaned.slice(head.length).includes(head)) {
      cleaned = head;
      break;
    }
  }
  const words = cleaned.split(" ").filter(Boolean);
  if (words.length >= 5 && /^[A-Z]\.$/.test(words[words.length - 3] || "") && /^[A-Z][a-z]+$/.test(words[words.length - 2] || "") && /^[A-Z][a-z]+$/.test(words[words.length - 1] || "")) {
    cleaned = words.slice(0, -3).join(" ");
  } else if (words.length >= 3 && /^[A-Z][a-z]+,$/.test(words[words.length - 2] || "") && /^[A-Z][a-z]+$/.test(words[words.length - 1] || "")) {
    cleaned = words.slice(0, -2).join(" ");
  } else if (words.length >= 4 && /^[A-Z][a-z]+$/.test(words[words.length - 2] || "") && /^[A-Z][a-z]+$/.test(words[words.length - 1] || "") && !/^(of|the|a|an|and)$/i.test(words[words.length - 3] || "")) {
    cleaned = words.slice(0, -2).join(" ");
  }
  const cut = (cleaned.split(/\b(?:paperback|hardcover|add to cart)\b/i)[0]?.trim() || "").replace(/[:;]+$/g, "").trim();
  if (cut.length < 3) return null;
  return cut.slice(0, 70);
}

export function isHomepage(url: string): boolean {
  if (!url) return false;
  try {
    const path = new URL(url).pathname.replace(/\/+$/, "");
    return path === "";
  } catch {
    return false;
  }
}

/** Language from a Next.js payload. Matches the product record that contains this ISBN, not the first few ISBN mentions. */
export function languageFromEmbedded(source: string, isbn = ""): string | null {
  const text = source.replace(/\\"/g, '"');
  const found = new Set<string>();
  for (const match of text.matchAll(/"language"\s*:\s*"([A-Za-z]+)"/gi)) {
    const before = text.slice(Math.max(0, match.index - 500), match.index);
    const after = text.slice(match.index, match.index + 200);
    const earlier = [...before.matchAll(/97[89]\d{10}/g)];
    const nearest = earlier.length ? earlier[earlier.length - 1][0] : (after.match(/97[89]\d{10}/) || [])[0] || "";
    if (isbn && nearest !== isbn) continue;
    found.add(match[1].toLowerCase());
  }
  if (found.size !== 1) return null;
  const value = [...found][0];
  if (value === "english") return null;
  const known = LANGUAGE_NAMES.find((lang) => lang.toLowerCase() === value);
  return known || null;
}

export function alignStepNote(note: string, edition: string | null, query: string, left = false): string {
  if (!edition) return note;
  const base = `Opened ${editionPhrase(edition)} of “${query.trim() || "the item"}”`;
  return left ? `${base}, then went back to the results.` : `${base}.`;
}

/** Binding and edition line from the product page, when the page actually shows them. */
export function openedEditionNote(title: string, pageText: string): string | null {
  const name = title.split(":")[0]?.trim() || "";
  if (name.length < 3) return null;
  const bits: string[] = [];
  if (/international edition/i.test(pageText)) bits.push("International Edition");
  const binding = pageText.match(/\b(hardback|hardcover|paperback)\b/i);
  if (binding) {
    const word = binding[1].toLowerCase();
    bits.push(word === "hardcover" ? "Hardcover" : word[0].toUpperCase() + word.slice(1));
  }
  if (!bits.length) return null;
  return `Opened “${name}” (${bits.join(", ")}).`;
}

/** Why a cart task that reached the product page did not finish. */
export function unfinishedCartNote(title: string, reason: "no-button" | "not-opened"): string {
  const name = title.trim() || "this book";
  if (reason === "no-button") return `The product page for “${name}” did not show Add to Cart, so the book was not added.`;
  return `The product page for “${name}” opened, but the book was not added and the cart was not opened.`;
}

/** A cart screenshot supports a guest add. It does not support checkout when the journey stopped there. */
export function groundStrength<T extends { title: string; detail: string }>(item: T, shot?: { url?: string; label?: string }): T {
  const blob = `${item.title} ${item.detail}`;
  const onCart = Boolean(shot && (/\/cart\b/i.test(shot.url || "") || /\bcart\b/i.test(shot.label || "")));
  const claimsBeyond = /\b(proceed|checkout|check out|place (?:an |the )?order|pay now|payment)\b/i.test(blob);
  const aboutGuest = /\b(guest|log(?:ging)? in|login|sign in|account)\b/i.test(blob);
  if (!onCart || !claimsBeyond || !aboutGuest) return item;
  return { ...item, detail: "A guest can add an item to the cart without logging in." };
}

/** A quoted card in persona evidence keeps the book title and drops a glued price. */
export function cleanPersonaEvidence(text: string): string {
  return text.replace(/['"]([^'"]{8,120})['"]/g, (full, inner: string) => {
    if (!/\d+\s*%|₹|\brs\.?\s?\d|\$\d/i.test(inner)) return full;
    const title = bookTitleFromCard(inner);
    return title ? `'${title}'` : full;
  });
}

export function resultPageIssues(query: string, cards: readonly string[], pageText = "", url = ""): ResultIssue[] {
  const issues: ResultIssue[] = [];
  const name = query.trim() || "the search";
  const priced = cards.filter((card) => isResultCard(card, query));
  const home = isHomepage(url);
  const missingCards = priced.filter((card) => /no image available/i.test(card));
  if (/no image available/i.test(pageText) || missingCards.length) {
    const missingNames = [...new Set(missingCards.map(bookTitleFromCard).filter((title): title is string => Boolean(title)))].slice(0, 8);
    issues.push({
      title: home ? "Homepage cards have no cover" : "A result has no product image",
      observation: home && missingNames.length
        ? `${joinAnd(missingNames)} on the homepage ${missingNames.length > 1 ? "show" : "shows"} “No Image Available”.`
        : home
          ? "A book card on the homepage shows “No Image Available”."
          : missingNames.length
            ? `A result card for “${missingNames[0]}” says “No Image Available”, so the cover cannot be used to identify it. The title is still listed.`
            : "A result card says “No Image Available”, so the cover cannot be used to identify it.",
      severity: 2,
    });
  }
  const zeroCards = priced.filter((card) => /(?:^|[^₹$€£\d])0\.0\s*[₹$€£]/.test(card));
  if (zeroCards.length) {
    const names = [...new Set(zeroCards.map(bookTitleFromCard).filter((title): title is string => Boolean(title)))].slice(0, 8);
    const subject = names.length ? joinAnd(names) : home ? "A book card" : `A result card for “${name}”`;
    const verb = names.length > 1 ? "show" : "shows";
    const many = names.length > 1 || zeroCards.length > 1;
    issues.push({
      title: home ? (many ? "Homepage cards show 0.0" : "A homepage card shows 0.0") : many ? "Book cards show 0.0" : "A book card shows 0.0",
      observation: home ? `${subject} on the homepage ${verb} 0.0 next to the price.` : `${subject} ${verb} 0.0 next to the price.`,
      severity: 2,
    });
  }
  const unavailable = priced.filter((card) => /out of stock/i.test(card));
  if (priced.length >= 2 && unavailable.length / priced.length >= 0.75) {
    issues.push({
      title: "Most results are out of stock",
      observation: `${unavailable.length} of ${priced.length} result cards for “${name}” say Out of Stock.`,
      severity: 3,
    });
  }
  if (/[A-Za-z]{3}/.test(query) && !isOtherLanguage(query)) {
    const langs = [...new Set(priced.flatMap((card) => languagesIn(card)))];
    const coversOnly = langs.length === 0 && priced.some(pathSuggestsOtherLanguage);
    if (langs.length || coversOnly) {
      const matching = priced.filter((card) => card.toLowerCase().includes(query.toLowerCase()) && languagesIn(card).length === 0 && !pathSuggestsOtherLanguage(card));
      const named = langs.length ? ` Page text shows ${langs.join(", ")}.` : "";
      issues.push({
        title: "Results include other-language editions",
        observation: `Result cards for “${name}” include other-language editions.${named} Cover pictures can show other scripts that are not named here.`,
        severity: matching.length === 0 ? 3 : 2,
      });
    }
  }
  return issues;
}

export function productLoadError(text: string): string | null {
  const match = text.match(/we could not load this (?:book|page|product)[^.\n]*/i);
  return match ? match[0].replace(/\s+/g, " ").trim() : null;
}

/** innerText plus image alt text, plus a line for covers whose pixels say "No Image Available". */
export function visiblePageText(body: string, alts: readonly string[] = [], placeholders: readonly string[] = []): string {
  const extra = alts.map((alt) => alt.trim()).filter((alt) => alt.length > 2);
  if (placeholders.length) extra.push("No Image Available");
  return extra.length ? `${body}\n${extra.join("\n")}` : body;
}

/** The file a Next.js image optimizer URL actually requests. */
export function upstreamImageUrl(src: string, base = "https://www.bookswagon.com"): string | null {
  try {
    const url = new URL(src, base);
    const inner = url.searchParams.get("url");
    const target = inner ? new URL(inner, url.origin) : url;
    if (!/^https?:$/.test(target.protocol)) return null;
    return target.toString();
  } catch {
    return null;
  }
}

/**
 * A result cover that is a placeholder. Filename patterns cover the usual
 * names. Bookswagon's missing cover is a GIF served at `/api/cover/{n}/{isbn}.jpg`,
 * then re-encoded by `/_next/image`, so the DOM alt stays "Cover of …" and the
 * src does not contain "no-image". The GIF content type is the live signal.
 */
export function coverPlaceholder(src: string, contentType = "", base = "https://www.bookswagon.com", file: { magic?: string; length?: number } = {}): boolean {
  const upstream = upstreamImageUrl(src, base) || src;
  const blob = `${src} ${upstream}`;
  if (/no[-_ ]?image|noimage|no_image|image[-_ ]?not[-_ ]?available|placeholder|default[-_ ]?(?:image|cover|book)/i.test(blob)) return true;
  const coverFile = /\/api\/cover\/|\/cover\//i.test(upstream);
  if (!coverFile) return false;
  if (/image\/gif/i.test(contentType) || /^GIF8/i.test(file.magic || "")) return true;
  return file.length === 81994;
}

/** The optimized form of Bookswagon's "No Image Available" GIF, at the size the results page requests. */
export const PLACEHOLDER_COVER_SHA256 = "e953495d9b1ac2b38482e5e748736c2f01bb7f8a9357748d1890ecd61ae43097";

/** A cover response is the missing-image graphic: a GIF, the 81994-byte file, or that file's optimized bytes. */
export function coverBytesLookPlaceholder(file: { contentType?: string; length?: number; magic?: string; sha256?: string }): boolean {
  if (/image\/gif/i.test(file.contentType || "") || /^GIF8/i.test(file.magic || "")) return true;
  if (file.length === 81994) return true;
  return file.sha256 === PLACEHOLDER_COVER_SHA256;
}

/**
 * The Bookswagon missing-cover graphic: a red B on a pale field.
 * A pale or white real cover does not have that red letter.
 * `rgb` is width*height*3 bytes, the cover scaled to 24×32.
 */
export function placeholderIconSample(rgb: Uint8Array, width = 24, height = 32): boolean {
  if (rgb.length < width * height * 3) return false;
  let pale = 0;
  const reds: Array<[number, number]> = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 3;
      const red = rgb[index] ?? 0;
      const green = rgb[index + 1] ?? 0;
      const blue = rgb[index + 2] ?? 0;
      if (red > 210 && green > 200 && blue > 185) pale += 1;
      if (red > 160 && green < 110 && blue < 110 && red - green > 70) reds.push([x, y]);
    }
  }
  if (pale / (width * height) < 0.55 || reds.length < 8) return false;
  const xs = reds.map((point) => point[0]);
  const ys = reds.map((point) => point[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return maxX - minX <= 12 && maxY - minY <= 14 && minX >= 3 && maxX <= 21 && minY >= 3 && maxY <= 24;
}

/**
 * A grey "No Image Available" wordmark: two lines of grey text on a grey field, and almost no color.
 * The red-B graphic is handled separately. A cream or white book cover is not this.
 * `rgb` is width*height*3 bytes, the cover scaled to 24×32.
 */
export function greyTextPlaceholderSample(rgb: Uint8Array, width = 24, height = 32): boolean {
  if (rgb.length < width * height * 3) return false;
  let pale = 0;
  let colored = 0;
  const rowInk = new Array<number>(height).fill(0);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 3;
      const red = rgb[index] ?? 0;
      const green = rgb[index + 1] ?? 0;
      const blue = rgb[index + 2] ?? 0;
      const sat = Math.max(red, green, blue) - Math.min(red, green, blue);
      if (sat > 22) colored += 1;
      else if (red > 205 && green > 205 && blue > 205) pale += 1;
      else if (red < 200) rowInk[y] = (rowInk[y] ?? 0) + 1;
    }
  }
  const textRows = rowInk.filter((count) => count >= 8).length;
  const total = width * height;
  return colored / total < 0.02 && pale / total > 0.7 && textRows >= 2;
}

/** Either missing-cover graphic: the red B, or the grey "No Image Available" words. */
export function coverSampleLooksMissing(rgb: Uint8Array, width = 24, height = 32): boolean {
  return placeholderIconSample(rgb, width, height) || greyTextPlaceholderSample(rgb, width, height);
}

function sameCoverTitle(card: string, name: string): boolean {
  const title = (bookTitleFromCard(card) || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  const wanted = name.toLowerCase().replace(/^cover of\s+/i, "").replace(/[^a-z0-9]+/g, "");
  return title.length > 2 && title === wanted;
}

/**
 * One image per book. Several books can share notavailable.gif, so src alone is not an identity.
 * The same book repeated in the DOM (same src, alt, and card) is still collapsed.
 */
export function dedupeCoverImages<T extends { src: string; alt?: string; card?: string }>(images: readonly T[]): T[] {
  const seen = new Set<string>();
  const kept: T[] = [];
  for (const img of images) {
    const key = `${img.src}\n${(img.alt || "").replace(/\s+/g, " ").trim()}\n${img.card || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(img);
  }
  return kept;
}

/** Attach a probed placeholder to the card with that ISBN, or to the one card with that exact title. */
export function applyPlaceholderCovers(cards: readonly string[], srcs: readonly string[], labels: readonly string[] = []): string[] {
  const names = labels.map((label) => label.replace(/^cover of\s+/i, "").replace(/\s+/g, " ").trim()).filter((name) => name.length > 3 && !/no image/i.test(name));
  return cards.map((card) => {
    if (/no image available/i.test(card)) return card;
    const isbn = (card.match(/97[89]\d{10}/) || [])[0] || "";
    const bySrc = Boolean(isbn) && srcs.some((src) => src.includes(isbn));
    const byName = names.some((name) => {
      const hits = cards.filter((other) => sameCoverTitle(other, name));
      return hits.length === 1 && hits[0] === card;
    });
    return bySrc || byName ? `${card} No Image Available` : card;
  });
}

/**
 * The part of a result card that was inside the screenshot.
 * Title, rating, and price that sit below the fold stay in the link, not in the visible text.
 */
export function composeVisibleCard(parts: {
  heading: string;
  headingInView: boolean;
  rating: string;
  ratingInView: boolean;
  price: string;
  priceInView: boolean;
  path: string;
  alt: string;
  titleAttr?: string;
}): string {
  const heading = parts.headingInView ? parts.heading.trim() : "";
  const rating = parts.ratingInView ? parts.rating.trim() : "";
  const price = parts.priceInView ? parts.price.trim() : "";
  return `${heading} ${rating} ${price} [[${parts.path} ${parts.titleAttr || ""} ${parts.alt}]]`.replace(/\s+/g, " ").trim();
}

/** A homepage block such as "BW Top Books" or "Now Trending", not a book. */
export function isSectionHeading(value: string): boolean {
  const text = value.trim().replace(/\s+/g, " ");
  return /^(?:bw\s+)?(?:top books|now trending|new arrivals?|featured books|trending now|you may also like|more books(?:\s+by\b.*)?)$/i.test(text);
}

/** A shop search must be a book, not a menu label or a section heading. */
export function isMenuLabel(value: string): boolean {
  const text = value.trim().replace(/\s+/g, " ");
  if (!text) return false;
  if (isSectionHeading(text)) return true;
  if (/^(browse\s+)?(fiction|non-?fiction|bestsellers?|best\s*sellers?|kids|manga|exams|categories|teens(?:\s*&\s*ya)?|medical(?:\s+exams)?|featured authors|today'?s deal)$/i.test(text)) return true;
  return /^browse\b/i.test(text) && text.split(/\s+/).length <= 4;
}

/** Language named beside this ISBN in a product payload. The nearest ISBN wins, so earlier copies of the same number do not count. */
export function languageNearIsbn(source: string, isbn: string): string | null {
  if (!isbn) return null;
  return languageFromEmbedded(source, isbn);
}

/** A results card that does not already name a language, so the ISBN can be checked. */
export function cardNeedsLanguage(card: string): string | null {
  if (languagesIn(card).length) return null;
  return (card.match(/97[89]\d{10}/) || [])[0] || null;
}

/** Where a measured finding was seen. A product page is not described as the results page. */
export function reportSurface(url: string, observation: string): string {
  if (/homepage/i.test(observation)) return "homepage";
  if (/product page|related book/i.test(observation) || /\/(?:book|product)\b/i.test(url)) return "product page";
  return "results page";
}

/** The main cover and a related-books card are different findings. */
export function productCoverIssue(input: { mainMissing: boolean; relatedMissing: boolean; title: string }): ResultIssue | null {
  if (input.mainMissing) {
    return {
      title: "The product image is missing",
      observation: `The product page for “${input.title || "this book"}” shows “No Image Available” in place of the main cover.`,
      severity: 2,
    };
  }
  if (input.relatedMissing) {
    return {
      title: "A related book has no cover",
      observation: "A card in the related-books row on the product page shows “No Image Available”. The main cover is shown.",
      severity: 2,
    };
  }
  return null;
}

/** Reuse an earlier screenshot when the new bytes are the same. */
export function matchingShot(shots: readonly Uint8Array[], next: Uint8Array): number {
  return shots.findIndex((shot) => identicalShot(shot, next));
}

/** Cover probes must not download a full book image. */
export const COVER_PROBE_MS = 1_500;
export const COVER_BYTE_CAP = 100_000;
export const ADD_CONFIRM_MS = 3_000;
export const PAYLOAD_BYTE_CAP = 80_000;

/** A typed shop search that never opened results should be submitted by the journey, not left to another empty planner turn. */
export function shouldSubmitSearch(input: { shop: boolean; query: string; sawResults: boolean; idlePlans: number }): boolean {
  return input.shop && input.query.trim().length > 0 && !input.sawResults && input.idlePlans >= 2;
}

/** Missing content-length must not pull an entire HTML document. JSON is kept, then sliced. */
export function payloadReadPlan(contentLength: number, contentType: string, cap = PAYLOAD_BYTE_CAP): "skip" | "slice" {
  if (contentLength > cap) return "skip";
  if (contentLength <= 0 && !/json|x-component|javascript/i.test(contentType)) return "skip";
  return "slice";
}

export function coverProbePlan(src: string, contentType: string, length: number, base = "https://www.bookswagon.com"): "placeholder" | "real" | "peek" {
  if (coverPlaceholder(src, contentType, base, { length })) return "placeholder";
  if (length > COVER_BYTE_CAP) return "real";
  if (!contentType || /octet-stream/i.test(contentType) || length === 0) return "peek";
  return "real";
}

export function changedSearch(typed: string, text: string): { from: string; to: string } | null {
  const instead = text.match(/showing results for\s+[“"']?(.+?)[”"']?\s+instead of\s+[“"']?([^”"'\n.]+)/i);
  if (instead) return { to: instead[1].trim(), from: instead[2].trim() };
  const heading = text.match(/results for\s+[“"']([^”"']+)[”"']/i);
  if (!heading || !typed.trim()) return null;
  const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (norm(heading[1]) === norm(typed)) return null;
  return { to: heading[1].trim(), from: typed.trim() };
}

export function cartSignal(text: string): "confirmed" | "toast" | "none" {
  if (/\bgo to cart\b/i.test(text) || /\bcart badge\s+[1-9]/i.test(text)) return "confirmed";
  if (/added to cart successfully/i.test(text)) return "toast";
  return "none";
}

export function cartIsEmpty(text: string): boolean {
  return /your cart is empty|\bcart is empty\b/i.test(text);
}

export function cleanStepNote(note: string): string {
  const cleaned = note
    .replace(/\s*,?\s*as requested in the scenario\.?/gi, "")
    .replace(/\s*,?\s*as per the task requirements\.?/gi, "")
    .replace(/\(?\bISBN[:\s-]*97[89]\d{10}\)?/gi, "")
    .replace(/\b97[89]\d{10}\b/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,])/g, "$1")
    .trim();
  if (cleaned && !/[.!?]$/.test(cleaned) && /[.!?]$/.test(note.trim())) return `${cleaned}.`;
  return cleaned;
}

function sentence(value: string): string {
  const text = value.replace(/\s+/g, " ").trim();
  if (!text) return "";
  const cased = text[0].toUpperCase() + text.slice(1);
  return /[.!?]$/.test(cased) ? cased : `${cased}.`;
}

/** A step note is what happened, in the past tense. Planner instructions are not shown. */
export function stepNote(action: string, target: string, note: string): string {
  const kept = cleanStepNote(note);
  if (/^(Opened the .+ edition of |Submitted the search|Selected “|Opened the cart|Opened the site|Clicked |Typed “|Pressed |The search did not run|Skipped )/i.test(kept)) {
    return sentence(kept);
  }
  const name = cleanStepNote(target).replace(/\s+/g, " ").trim().slice(0, 80);
  if (action === "type") {
    const typed = (note.match(/“([^”]+)”|"([^"]+)"/) || [])[1] || (note.match(/“([^”]+)”|"([^"]+)"/) || [])[2] || name;
    return `Typed “${cleanStepNote(typed).replace(/\.$/, "")}”.`;
  }
  if (action === "press" || /\b(submit search|press enter)\b/i.test(note)) {
    if (/enter|search|submit/i.test(`${name} ${note}`)) {
      const query = (note.match(/\bfor\s+(.+?)(?:\.|$)/i) || [])[1];
      return query ? `Submitted the search for ${cleanStepNote(query).replace(/\.$/, "")}.` : "Submitted the search.";
    }
    return `Pressed ${name || "the key"}.`;
  }
  if (action === "click") {
    if (/go to cart|shopping cart|view cart/i.test(name) && !/add to cart/i.test(name)) return /opened the cart/i.test(kept) ? "Opened the cart." : "Clicked the cart control.";
    if (/add to cart/i.test(name)) return "Clicked Add to Cart.";
    if (/buy now/i.test(name)) return "Clicked Buy Now.";
    if (/^(search|find|go)$/i.test(name)) return "Submitted the search.";
    const title = bookTitleFromCard(name) || name;
    return title ? `Opened “${title}”.` : "Clicked the control.";
  }
  if (action === "open") return sentence(kept || "Opened the site as a first-time visitor");
  if (action === "suggestion") return sentence(kept || `Selected “${name}”`);
  return sentence(kept || "Continued");
}

/** Typing, a suggestion, and Enter that all stay on the same results URL are one search. */
export function sameResultsStep(prevUrl: string, nextUrl: string, action: string): boolean {
  if (!prevUrl || prevUrl !== nextUrl) return false;
  if (!/search-books|\/search\b/i.test(nextUrl)) return false;
  return action === "type" || action === "suggestion" || action === "press";
}

/** A search submit that does not leave a results page that is already open. */
export function redundantSearchStep(action: string, target: string, urlBefore: string, urlAfter: string, resultsAlreadyOpen: boolean): boolean {
  if (!resultsAlreadyOpen || urlBefore !== urlAfter) return false;
  return action === "press" || /\b(search|submit|enter)\b/i.test(`${action} ${target}`);
}

export const MISSING_COVER_RECOMMENDATION = "Show a real cover or photo for every result, and a clear fallback when the file is missing.";

/** The recommendation that belongs to this finding, matched on the issue itself. */
export function issueRecommendation(title: string, observation = ""): string {
  const blob = `${title}\n${observation}`;
  if (/did not stay in the cart|cart is empty/i.test(blob)) return "Keep the item in the cart after Add to Cart, and show it on the cart page.";
  if (/did not load/i.test(blob)) return "Load the book details, and offer another edition when this one fails.";
  if (/no cover|no image|missing .{0,40}(image|cover)|product image/i.test(blob)) return MISSING_COVER_RECOMMENDATION;
  if (/0\.0/.test(blob)) return "Hide a rating until the item has reviews, instead of showing 0.0.";
  if (/out of stock/i.test(blob)) return "Show which copies are available, and offer another edition that can be bought.";
  if (/changed the search|instead of/i.test(blob)) return "Search for the words the visitor typed, or say clearly that the query was changed.";
  if (/language|edition/i.test(blob)) return "Group or label other-language editions so the edition that matches the query is the obvious one.";
  return "Fix this so the visitor can finish the task from the page they are on.";
}

/** A model finding about a missing cover uses the measured title, wording, and recommendation. */
export function normalizeModelFinding<T extends { title: string; observation: string; recommendation?: string; why_it_matters?: string }>(finding: T): T {
  const blob = `${finding.title}\n${finding.observation}`;
  if (!/missing product image|no image available|cover image|product image is missing|image in cart|has no cover/i.test(blob)) return finding;
  const onResults = /search results|results page|result card/i.test(blob) && !/\bcart\b/i.test(blob);
  if (!onResults) return { ...finding, title: "The product image is missing", recommendation: MISSING_COVER_RECOMMENDATION };
  const quoted = [...blob.matchAll(/['"]([^'"]{3,80})['"]/g)].map((match) => match[1]).find((text) => !/no image/i.test(text));
  const name = quoted || "this search";
  return {
    ...finding,
    title: "A result has no product image",
    observation: `A result card for “${name}” says “No Image Available”, so the cover cannot be used to identify it. The title is still listed.`,
    recommendation: MISSING_COVER_RECOMMENDATION,
    why_it_matters: finding.why_it_matters ? "The cover is missing on the results page, so the book is harder to recognize." : finding.why_it_matters,
  };
}

export function unrelatedResult(query: string, title: string): boolean {
  if (!query.trim() || isMenuLabel(query)) return false;
  const words = query.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 4);
  if (!words.length) return false;
  const hay = title.toLowerCase();
  return !words.some((word) => hay.includes(word));
}

export function isProductUrl(url: string): boolean {
  const path = url.split("?")[0] || "";
  return /\/book\b|\/product\b/i.test(path);
}

/** A hotel or stay page. These do not use Add to Cart, so they are not product skeletons. */
export function isTravelListingUrl(url: string): boolean {
  const path = (url.split("?")[0] || "").toLowerCase();
  return /\/(hotel|hotels|listing|listings|stay|stays|rooms?|oyos?)\/|\/h\/\d|\d+-hotel\b/.test(path);
}

/**
 * A shop product URL that has not drawn its real content. Out of stock,
 * Notify Me, product details, or a title plus a price all count as loaded.
 * A travel listing is never pending.
 */
export function productPagePending(url: string, text: string, heading = ""): boolean {
  if (!isProductUrl(url) || isTravelListingUrl(url)) return false;
  if (productLoadError(text)) return false;
  if (/\b(add to cart|buy now|go to cart|out of stock|notify me|sold out|currently unavailable)\b/i.test(text)) return false;
  if (/\b(?:product|book) details\b/i.test(text)) return false;
  const title = heading.trim();
  const price = /(?:[₹$€£]\s?|\b(?:Rs\.?|INR)\s?)\d/.test(text);
  if (title.length >= 3 && price) return false;
  return true;
}

export type ProductShot = "capture" | "reload" | "capture-error" | "skip-skeleton";

/** What to do with a product page before taking the step screenshot. One reload, then stop. */
export function productShotDecision(input: { url: string; text: string; heading?: string; stillLoading: boolean; reloaded: boolean }): ProductShot {
  if (!isProductUrl(input.url) || isTravelListingUrl(input.url)) return "capture";
  const error = productLoadError(input.text);
  const pending = input.stillLoading || productPagePending(input.url, input.text, input.heading || "");
  if ((error || pending) && !input.reloaded) return "reload";
  if (error) return "capture-error";
  if (pending) return "skip-skeleton";
  return "capture";
}

/** The cart panel or page is showing an item, not a spinner. */
export function cartSurfaceReady(url: string, text: string, spinning: boolean): boolean {
  if (spinning) return false;
  return cartPageReady(text, url);
}

/** A model limitation about a spinner or skeleton that cleared. A loader that never finished stays. */
export function isTransientLoadingLimitation(text: string): boolean {
  if (/still (?:showing|spinning|loading)|after the wait|never (?:loaded|cleared|finished)|did not (?:load|finish)|didn't (?:load|finish)/i.test(text)) return false;
  return /\b(spinner|skeleton|shimmer|loading (?:state|indicator|spinner))\b/i.test(text);
}

/** When the cart click's step was recorded before the browser finished opening /cart. */
export function cartStepUrl(stepUrl: string, _finalUrl: string, _target: string): string {
  return stepUrl;
}

export function productFailureNote(query: string, error: string | null): string {
  const which = query.trim() ? ` for “${query.trim()}”` : "";
  const why = error ? ` (“${error}”)` : "";
  return `The product page${which} did not load${why}, and the item was not added to the cart.`;
}

/** A cart task leaving for the homepage before the cart shows the item. */
export function abandonsToHome(input: { cartTask: boolean; searched: boolean; cartDone: boolean; destination: string; startUrl: string }): boolean {
  if (!input.cartTask || !input.searched || input.cartDone) return false;
  if (!input.destination.trim() || !input.startUrl.trim()) return false;
  return normalizeAuditUrl(input.destination) === normalizeAuditUrl(input.startUrl);
}

/** Unknown English words are not a language. Only a language name or another script counts. */
export function foreignSubtitle(_titleLine: string, _query: string): boolean {
  return false;
}

/**
 * Another language on a product page. Uses the title line, its subtitle, the
 * Product Details block, and cover alt text. A menu that lists several
 * languages is ignored. Text after the title, such as the author, is not read.
 */
export function foreignEdition(
  text: string,
  query: string,
  extras?: { title?: string; alts?: readonly string[]; details?: string; embeddedLanguage?: string },
): string | null {
  if (!/[A-Za-z]{3}/.test(query) || isOtherLanguage(query)) return null;
  const embedded = (extras?.embeddedLanguage || "").trim();
  if (embedded && !/^english$/i.test(embedded)) {
    const known = LANGUAGE_NAMES.find((lang) => lang.toLowerCase() === embedded.toLowerCase());
    if (known) return known;
  }
  const details = extras?.details || text.match(/(?:product|book) details[\s\S]{0,1500}/i)?.[0] || "";
  const fields = [...details.matchAll(/\blanguage\b\s*[:\-]?\s*([A-Za-z]+)/gi)];
  for (const field of fields) {
    const value = field[1];
    const window = details.slice(Math.max(0, (field.index || 0) - 40), (field.index || 0) + 140);
    const many = LANGUAGE_NAMES.filter((lang) => new RegExp(`\\b${lang}\\b`, "i").test(window));
    if (many.length > 1) continue;
    if (/^english$/i.test(value)) continue;
    if (LANGUAGE_NAMES.some((lang) => lang.toLowerCase() === value.toLowerCase())) {
      return value[0].toUpperCase() + value.slice(1).toLowerCase();
    }
  }
  const titleLine = (extras?.title || "").split(/\n/)[0] || "";
  const namedOnTitle = LANGUAGE_NAMES.find((lang) => new RegExp(`\\b${lang}\\b`, "i").test(withLanguageTokens(titleLine)));
  if (namedOnTitle) return namedOnTitle;
  const visual = `${titleLine}\n${(extras?.alts || []).join("\n")}`;
  const script = SCRIPT_LANGUAGES.find(([pattern]) => pattern.test(visual));
  if (script) return script[1];
  return null;
}

export interface IssueStep {
  url: string;
  screenshotId: string | null;
  imagesReady: boolean;
  resultIssues: ResultIssue[];
}

/** Put each finding on the settled screenshot of that page. A loading shot does not keep an image finding. */
export function placeIssues(steps: IssueStep[], index: number, issues: readonly ResultIssue[]): void {
  const step = steps[index];
  if (!step?.screenshotId) return;
  const path = step.url.split("?")[0];
  for (const issue of issues) {
    if (/image/i.test(issue.title) && !step.imagesReady && !/no image available/i.test(issue.observation)) continue;
    if (step.imagesReady) {
      for (const prior of steps) {
        if (prior === step || prior.url.split("?")[0] !== path) continue;
        prior.resultIssues = prior.resultIssues.filter((item) => item.title !== issue.title);
      }
    }
    if (!step.resultIssues.some((item) => item.title === issue.title)) step.resultIssues.push({ ...issue });
  }
}

/** A missing cover, on the homepage or the results page, is minor. */
export function adjustedCoverSeverity(finding: { title: string; observation: string; severity: number }): number {
  const blob = `${finding.title} ${finding.observation}`;
  if (!/no image available|missing .{0,40}(cover|image)|cover images/i.test(blob)) return finding.severity;
  return Math.min(finding.severity, 2);
}

/** The homepage missing-cover sentence. One book uses "shows"; several use "show". */
export function homepageCoverObservation(names: readonly string[]): string {
  const unique = [...new Set(names.map((name) => name.trim()).filter((name) => name.length > 2))];
  if (!unique.length) return "A book card on the homepage shows “No Image Available”.";
  const verb = unique.length > 1 ? "show" : "shows";
  return `${joinAnd(unique)} on the homepage ${verb} “No Image Available”.`;
}

/** One homepage missing-cover finding. Names come from the cards whose titles were inside a landing shot. */
export function mergeHomepageCoverFindings<T extends { title: string; observation: string; severity: number; screenshot_id?: string }>(findings: T[], names: readonly string[] = []): T[] {
  const covers = findings.filter((finding) => finding.title === "Homepage cards have no cover");
  if (covers.length <= 1 && !names.length) return findings.map((finding) => finding.title === "Homepage cards have no cover" ? { ...finding, severity: 2 } : finding);
  if (!covers.length) return findings;
  const named = [...covers].reverse().find((finding) => / on the homepage shows? /.test(finding.observation) && !/^A book card /.test(finding.observation));
  const shot = named || covers[covers.length - 1];
  const observation = names.length ? homepageCoverObservation(names) : (named || shot).observation;
  const merged = { ...shot, observation, severity: 2, title: "Homepage cards have no cover" as const };
  return [...findings.filter((finding) => finding.title !== "Homepage cards have no cover"), merged as T];
}

/** @deprecated body-text helper kept for callers that pass a page blob. Prefer card titles. */
export function resultCardsFromText(text: string): string[] {
  return [...text.matchAll(/.{0,60}(?:[₹$€£]\s?\d[\d,]*|\bRs\.?\s?\d[\d,]*).{0,20}/g)].map((match) => match[0]);
}

export type PageStop = "results" | "product" | "cart";

export function pageStop(text: string, url: string, _startText = ""): PageStop {
  if (cartPageReady(text, url) || /\/cart\b/i.test(url)) return "cart";
  if (detailVisible(text, url)) return "product";
  return "results";
}

function cleanPlace(raw: string): string | null {
  const stop = /^(starting|upto|up|off|save|hotels?|oyos?|search|price|prices|rating|ratings|room|rooms|guest|guests|adults?|nights?)$/i;
  const small = /^(the|a|an|of|and)$/i;
  const words: string[] = [];
  for (const word of raw.replace(/[@₹$€£].*$/, "").trim().split(/\s+/)) {
    if (!word || /^\d/.test(word) || stop.test(word)) break;
    if (small.test(word) && words.length >= 6) break;
    words.push(word);
    if (words.filter((item) => !small.test(item)).length >= 6) break;
  }
  if (!words.length) return null;
  const place = words.join(" ");
  if (place.length < 2 || place.length > 60) return null;
  return place;
}

/** A result count such as "114 OYOs in" or "24 hotels". Room, guest, adult, and night numbers are not counts. */
export function resultCount(text: string): { n: string; noun: string; place: string | null } | null {
  const found = text.match(/\b(\d[\d,]*)\s+(titles?|items?|results?|products?|books?|listings?)\s+found\b/i);
  if (found) return { n: found[1], noun: `${found[2]} found`, place: null };
  const re = /\b(\d[\d,]*)\s+(OYOs?|hotels?|results?|properties|products?|items?|listings?|books?|titles?|stays)\b(?:\s+in\s+([^,.\n]+))?/gi;
  for (const match of text.matchAll(re)) {
    const noun = match[2];
    if (/^(rooms?|guests?|adults?|nights?|children|kids)$/i.test(noun)) continue;
    return { n: match[1], noun, place: match[3] ? cleanPlace(match[3]) : null };
  }
  return null;
}

/** "Mumbai results loaded with 114 OYOs, prices and ratings." The place keeps the typed casing. */
export function specificResultNote(
  endText: string,
  endTitle: string,
  searched = "",
  page: PageStop = "results",
  remembered: { n: string; noun: string } | null = null,
  endUrl = "",
): string | null {
  const sample = `${endTitle} ${endText}`.replace(/\s+/g, " ").trim();
  const here = resultCount(sample);
  const count = here && /found/i.test(here.noun) ? here : remembered && /found/i.test(remembered.noun) ? remembered : here || remembered;
  const place = placeLabel(searched) || here?.place || null;
  const prices = /(?:[₹$€£]\s?|\b(?:Rs\.?|INR)\s?)\d/.test(sample);
  const ratings = /\brating\b|\b\d\.\d\b|\/\s*5/i.test(sample);
  const extras = [prices ? "prices" : "", ratings ? "ratings" : ""].filter(Boolean);
  const listed = count && page !== "cart" ? ` The search listed ${count.n} ${count.noun}.` : "";
  if (cartPageReady(sample, endUrl)) {
    const items = itemQuantity(sample);
    const shown = items !== null ? ` The cart shows ${items} item${items === 1 ? "" : "s"}.` : "";
    return `Added ${place || "the item"} to the cart.${shown}`;
  }
  if (page === "product") return `Opened the ${place || "matching"} product page.${listed}`.replace("..", ".");
  if (place && count) return `${place} results loaded with ${joinAnd([`${count.n} ${count.noun}`, ...extras])}.`;
  if (place && extras.length) return `${place} results loaded with ${extras.join(" and ")}.`;
  if (place) return `${place} results loaded.`;
  if (count) {
    const tail = extras.length ? ` with ${extras.join(" and ")}` : "";
    return `${count.n} ${count.noun} loaded${tail}.`;
  }
  if (extras.length) return `Results loaded with ${extras.join(" and ")}.`;
  return null;
}

/** Keep a completed status only when the note matches the settled page. */
export function alignCompletedNote(
  note: string,
  endText: string,
  stillLoading: boolean,
  evidenced: boolean,
  endTitle = "",
  searched = "",
  page: PageStop = "results",
  remembered: { n: string; noun: string } | null = null,
  goal: TaskKind = "search",
  endUrl = "",
): { status: "completed" | "partial"; notes: string } {
  const cartDone = goal === "cart" && cartPageReady(`${endTitle}\n${endText}`, endUrl);
  if (cartDone && !stillLoading) {
    return { status: "completed", notes: specificResultNote(endText, endTitle, searched, "cart", null, endUrl) || `Added ${placeLabel(searched) || "the item"} to the cart.` };
  }
  if (!evidenced || stillLoading) {
    const unfinished =
      goal === "cart"
        ? "Not marked completed: the item is not in the cart yet."
        : goal === "details"
          ? "Not marked completed: a listing page with a price or rooms was not reached."
          : "Not marked completed: the settled page did not show the listings, prices, or ratings the task needed.";
    return {
      status: "partial",
      notes: stillLoading
        ? "Not marked completed: after waiting, the page was still showing placeholders rather than listings, prices, or ratings."
        : unfinished,
    };
  }
  const specific = specificResultNote(endText, endTitle, searched, page, remembered, endUrl);
  if (specific) return { status: "completed", notes: specific };
  const claimsPrices = /\bprices?\b/i.test(note);
  const claimsRatings = /\bratings?\b/i.test(note);
  const hasPrices = /[₹$€£]\s?\d/.test(endText);
  const hasRatings = /\brating\b|\b\d\.\d\b|\/\s*5|\bstars?\b/i.test(endText);
  if ((claimsPrices && !hasPrices) || (claimsRatings && !hasRatings)) {
    const seen = [resultsVisible(endText) ? "listings" : "", hasPrices ? "prices" : "", hasRatings ? "ratings" : ""].filter(Boolean);
    return { status: "completed", notes: `Completed. The settled page shows ${seen.join(" and ") || "the new screen"}.` };
  }
  return { status: "completed", notes: note };
}
