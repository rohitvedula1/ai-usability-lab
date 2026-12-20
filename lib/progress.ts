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

/**
 * Reject the action that would complete an A, B, A, B loop.
 * `recentKeys` is the actions already performed, oldest first.
 */
export function alternatingRejection(recentKeys: readonly string[], nextKey: string): string | null {
  if (recentKeys.length >= 3) {
    const a = recentKeys[recentKeys.length - 3];
    const b = recentKeys[recentKeys.length - 2];
    const a2 = recentKeys[recentKeys.length - 1];
    if (a !== b && a === a2 && nextKey === b) {
      return "Those two actions are alternating and the task is not moving. Stop that pair. Choose a suggestion from the list, or use a different control.";
    }
  }
  if (recentKeys.length >= 4) {
    const w = recentKeys.slice(-4);
    if (w[0] === w[2] && w[1] === w[3] && w[0] !== w[1] && (nextKey === w[0] || nextKey === w[1])) {
      return "That pair of actions already repeated without progress. Choose a suggestion from the list, or use a different control.";
    }
  }
  return null;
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
