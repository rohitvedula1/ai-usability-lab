// Pure checks shared by the journey and the report. Agent mistakes must not
// become site findings, and "completed" needs a page that actually moved on.

/** A short validation or error sentence that appeared on the page, such as "Please select a destination from the list". */
export function visibleSiteError(text: string): string | null {
  const match = text.match(/please (?:select|choose|enter|pick) [^.\n]{0,90}/i);
  if (!match) return null;
  const phrase = match[0].replace(/\s+/g, " ").trim();
  if (phrase.length < 12 || phrase.length > 110) return null;
  return phrase;
}

/** The error only counts when this action introduced it. */
export function newSiteError(before: string, after: string): string | null {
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

export function isAgentSideFinding(parts: { title: string; observation: string; why_it_matters?: string }): boolean {
  const blob = `${parts.title}\n${parts.observation}\n${parts.why_it_matters ?? ""}`;
  return /click timeout|timeout on|stale (target|element|node)|locator\.|playwright|step redundancy|search loop|repeated (click|action|attempt)|agent (repeated|clicked|looped|failed)|automation (error|timeout)|test (harness|agent)|our (browser|automation)|element is not (stable|attached)/i.test(
    blob,
  );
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
  const prices = sample.match(/[₹$€£]\s?\d[\d,]*/g) || [];
  const counts =
    /\b\d[\d,]*\s+(?:oyo|hotels?|results?|rooms?|properties|products?|items?|listings?|books?)\b/i.test(sample) ||
    /\b(?:showing|we found|found)\s+\d[\d,]*/i.test(sample);
  return prices.length >= 2 || counts;
}

const LISTING_TASK = /price|rating|result|hotel|listing|product|room|item|book|oyo|search/i;

export interface CompletionInput {
  startUrl: string;
  endUrl: string;
  startTitle: string;
  endTitle: string;
  startText: string;
  endText: string;
  successCriteria?: string;
  stillLoading?: boolean;
}

/**
 * Completed needs the settled page to show the outcome, not only a new URL.
 * A search-style task needs listings, prices, or a result count.
 */
export function completionSupported(input: CompletionInput): boolean {
  if (input.stillLoading) return false;
  const moved = normalizeAuditUrl(input.startUrl) !== normalizeAuditUrl(input.endUrl);
  const shifted = textShifted(input.startText, input.endText);
  const endHasResults = resultsVisible(input.endText);
  const startHasResults = resultsVisible(input.startText.slice(0, 2500));
  const newResults = endHasResults && (!startHasResults || moved || shifted);
  const criteria = (input.successCriteria || "").trim();
  if (LISTING_TASK.test(criteria)) return newResults;
  if (!moved && !shifted && !newResults) return false;
  if (criteria) {
    const overlap = criteriaOverlap(criteria, `${input.endTitle}\n${input.endText}`);
    return overlap >= 2 && input.endText.length > 280;
  }
  return newResults || (moved && shifted && input.endText.length > 800);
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
  const aboutLoading = /skeleton|shimmer|placeholder|spinner|loading state|lacks status visibility|grey (?:box|card|placeholder)|still loading/i.test(blob);
  if (!aboutLoading) return false;
  const persistent = /never (?:loaded|rendered|appeared)|did not (?:load|render|appear)|didn't (?:load|render)|after the wait|remained (?:blank|empty|a skeleton)|still showing skeleton/i.test(blob);
  return !persistent;
}

/** Keep a completed status only when the note matches the settled page. */
export function alignCompletedNote(
  note: string,
  endText: string,
  stillLoading: boolean,
  evidenced: boolean,
): { status: "completed" | "partial"; notes: string } {
  if (!evidenced || stillLoading) {
    return {
      status: "partial",
      notes: stillLoading
        ? "Not marked completed: after waiting, the page was still showing placeholders rather than listings, prices, or ratings."
        : "Not marked completed: the address changed, but the settled page did not show the listings, prices, or ratings the task needed.",
    };
  }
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
