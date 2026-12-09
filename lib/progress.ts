// Detects an action the journey already tried from the same page state.

export interface TriedAction {
  key: string;
  before: string;
  after: string;
}

export function actionKey(action: { type: string; targetId?: string; text?: string; label?: string }): string {
  return [action.type, action.targetId || "", (action.text || "").trim().toLowerCase(), (action.label || "").trim().toLowerCase().slice(0, 80)].join("|");
}

export function pageFingerprint(page: { url: string; title: string; bodyText: string }): string {
  let url = page.url;
  try {
    const parsed = new URL(page.url);
    parsed.hash = "";
    url = parsed.toString();
  } catch {
    /* keep the raw url */
  }
  const text = page.bodyText.replace(/\s+/g, " ").trim().slice(0, 500);
  return `${url}\n${page.title}\n${text}`;
}

/** A reason to skip the action, or null when it is worth trying. */
export function repeatRejection(tried: readonly TriedAction[], key: string, fingerprint: string): string | null {
  const same = tried.filter((item) => item.key === key);
  if (same.some((item) => item.before === fingerprint || item.after === fingerprint)) {
    return "That action already ran from this page. The page did not move on, so a different control is required.";
  }
  if (same.length >= 2) return "That action was already tried twice. A different control is required.";
  return null;
}
