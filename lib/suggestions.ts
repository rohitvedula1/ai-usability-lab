// Deciding when a typed field is a search box, and which autocomplete row matches.

export function isSearchField(field: { name?: string; role?: string; type?: string; formText?: string }): boolean {
  if (field.role === "searchbox" || (field.type || "").toLowerCase() === "search") return true;
  const blob = `${field.name || ""} ${field.formText || ""}`.toLowerCase();
  if (/\b(password|e-?mail|phone|mobile|otp|address)\b/.test(blob)) return false;
  return /\b(where to|where\b|destination|search|location|city|going|check-?in|hotel)\b/.test(blob);
}

export interface SuggestionCandidate {
  id: string;
  text: string;
  hint: string;
  role: string;
  tag: string;
  nearInput: boolean;
  ancestorHint: string;
}

const STRUCTURAL = /suggest|autocomplete|typeahead|listbox|pac-item|combobox|geoSuggest/i;
const POPUP = /popup|dropdown/i;

/**
 * Rows that look like autocomplete suggestions. Parents that merely wrap
 * those rows are dropped, so a div/span popup (no role=option, no li) still
 * yields one clickable row per place.
 */
export function suggestionRows(candidates: readonly SuggestionCandidate[], query: string): SuggestionCandidate[] {
  const wanted = query.trim().toLowerCase();
  const matched = candidates.filter((candidate) => {
    const text = candidate.text.trim();
    if (!text || text.length > 160) return false;
    if (/^[●•⋯….\s]+$/.test(text)) return false;
    if (candidate.tag === "input" || candidate.tag === "textarea") return false;
    const hint = `${candidate.hint} ${candidate.ancestorHint} ${candidate.role}`;
    const structural = candidate.role === "option" || STRUCTURAL.test(hint) || (POPUP.test(hint) && text.length <= 80);
    if (structural) return true;
    return Boolean(candidate.nearInput && wanted && text.toLowerCase().includes(wanted));
  });
  return matched.filter((row) => {
    const deeperSameText = matched.some(
      (other) => other.id !== row.id && other.text === row.text && other.ancestorHint.length > row.ancestorHint.length,
    );
    if (deeperSameText) return false;
    const wrapsAnotherRow = matched.some((other) => {
      if (other.id === row.id || other.text.length >= row.text.length || !row.text.includes(other.text)) return false;
      // A suffix such as ", Karnataka, India" must not discard "Bangalore, Karnataka, India".
      if (wanted && row.text.toLowerCase().includes(wanted) && !other.text.toLowerCase().includes(wanted)) return false;
      return other.text.length >= 12;
    });
    return !wrapsAnotherRow;
  });
}

function normSuggestion(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Prefer the suggestion that is the typed query. A row that adds words
 * ("barnes") is not selected when the query itself is a match. A comma-separated
 * place ("Bangalore, Karnataka, India") is still selected.
 */
export function pickSuggestion(options: readonly string[], query: string): number {
  const wanted = normSuggestion(query);
  if (!wanted) return -1;
  let exact = -1;
  let place = -1;
  let placeExtra = Number.POSITIVE_INFINITY;
  let loose = -1;
  let looseScore = 0;
  options.forEach((option, index) => {
    const text = normSuggestion(option);
    if (!text || text.length > 120) return;
    if (text === wanted) {
      exact = index;
      return;
    }
    if (text.startsWith(`${wanted} `)) {
      const rest = option.slice(option.toLowerCase().indexOf(wanted) + wanted.length);
      const placeLike = /,/.test(option) && !/\b(barnes|noble|paperback|hardcover|edition|exp)\b/i.test(option);
      if (placeLike && rest.trim().length < placeExtra) {
        place = index;
        placeExtra = rest.trim().length;
      }
      return;
    }
    if (text.includes(wanted)) {
      const score = 60 - Math.min(20, text.length / 10);
      if (score > looseScore) {
        looseScore = score;
        loose = index;
      }
    }
  });
  if (exact >= 0) return exact;
  if (place >= 0) return place;
  let author = -1;
  let authorExtra = 99;
  options.forEach((option, index) => {
    const text = normSuggestion(option);
    if (!text.startsWith(`${wanted} `)) return;
    const extra = text.slice(wanted.length).trim().split(/\s+/).filter(Boolean);
    if (extra.length >= 2 && extra.length <= 3 && extra.length < authorExtra) {
      author = index;
      authorExtra = extra.length;
    }
  });
  if (author >= 0) return author;
  if (options.some((option) => normSuggestion(option).startsWith(`${wanted} `))) return -1;
  return loose;
}

export function isSearchSubmit(action: { type: string; key?: string }, name: string): boolean {
  if (action.type === "press" && (action.key || "Enter").toLowerCase() === "enter") return true;
  if (action.type !== "click") return false;
  const label = name.trim();
  if (!label || label.length > 40) return false;
  return /^(search|find|go)$/i.test(label) || /\bsearch\b/i.test(label);
}

/** A finding that denies a dropdown the screenshot label says was loading or open. */
export function findingContradictsScreenshot(
  finding: { title: string; observation: string; screenshot_id?: string },
  shots: readonly { id: string; label: string }[],
): boolean {
  const shot = shots.find((item) => item.id === finding.screenshot_id);
  if (!shot) return false;
  const claimsClosed = /dropdown (did not|didn't|does not|doesn't|never) (open|appear)|suggestions? (did not|didn't|never) (open|appear)|no suggestion list/i.test(
    `${finding.title} ${finding.observation}`,
  );
  const showsList = /suggestion|dropdown|loading/i.test(shot.label);
  return claimsClosed && showsList;
}
