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

/** True when the page shows a new address, a results list, or a substantially different screen. */
export function completionSupported(input: {
  startUrl: string;
  endUrl: string;
  startTitle: string;
  endTitle: string;
  startText: string;
  endText: string;
}): boolean {
  if (normalizeAuditUrl(input.startUrl) !== normalizeAuditUrl(input.endUrl)) return true;
  const results = /\b(\d+\s+results|search results|showing\s+\d|results for|we found\s+\d|no results found)\b/i;
  if (results.test(input.endText) && !results.test(input.startText.slice(0, 2500))) return true;
  const startTitle = input.startTitle.trim();
  const endTitle = input.endTitle.trim();
  if (endTitle && startTitle && endTitle !== startTitle && textShifted(input.startText, input.endText)) return true;
  return false;
}
