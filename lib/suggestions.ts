// Deciding when a typed field is a search box, and which autocomplete row matches.

export function isSearchField(field: { name?: string; role?: string; type?: string; formText?: string }): boolean {
  if (field.role === "searchbox" || (field.type || "").toLowerCase() === "search") return true;
  const blob = `${field.name || ""} ${field.formText || ""}`.toLowerCase();
  if (/\b(password|e-?mail|phone|mobile|otp|address)\b/.test(blob)) return false;
  return /\b(where to|where\b|destination|search|location|city|going|check-?in|hotel)\b/.test(blob);
}

/** Index of the suggestion a person would pick for this query, or -1. */
export function pickSuggestion(options: readonly string[], query: string): number {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return -1;
  let best = -1;
  let bestScore = 0;
  options.forEach((option, index) => {
    const text = option.trim().toLowerCase();
    if (!text || text.length > 120) return;
    let score = 0;
    if (text === wanted) score = 100;
    else if (text.startsWith(wanted)) score = 80;
    else if (text.includes(wanted)) score = 60;
    else return;
    if (text.length <= 40) score += 5;
    if (score > bestScore) {
      bestScore = score;
      best = index;
    }
  });
  return best;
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
