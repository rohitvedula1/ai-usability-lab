import type { PourPrinciple, WcagCriterion, WcagLevel } from "./types.ts";

function c(
  id: string,
  name: string,
  level: WcagLevel,
  principle: PourPrinciple,
  wcag20: boolean,
  wcag21: boolean,
): WcagCriterion {
  return { id, name, level, principle, wcag20, wcag21 };
}

/**
 * WCAG 2.2 Level A and AA. 4.1.1 Parsing is omitted because WCAG 2.2 removed it.
 * 31 Level A + 24 Level AA = 55 criteria.
 */
export const WCAG_22_AA: WcagCriterion[] = [
  c("1.1.1", "Non-text Content", "A", "Perceivable", true, true),
  c("1.2.1", "Audio-only and Video-only (Prerecorded)", "A", "Perceivable", true, true),
  c("1.2.2", "Captions (Prerecorded)", "A", "Perceivable", true, true),
  c("1.2.3", "Audio Description or Media Alternative (Prerecorded)", "A", "Perceivable", true, true),
  c("1.3.1", "Info and Relationships", "A", "Perceivable", true, true),
  c("1.3.2", "Meaningful Sequence", "A", "Perceivable", true, true),
  c("1.3.3", "Sensory Characteristics", "A", "Perceivable", true, true),
  c("1.4.1", "Use of Color", "A", "Perceivable", true, true),
  c("1.4.2", "Audio Control", "A", "Perceivable", true, true),
  c("2.1.1", "Keyboard", "A", "Operable", true, true),
  c("2.1.2", "No Keyboard Trap", "A", "Operable", true, true),
  c("2.1.4", "Character Key Shortcuts", "A", "Operable", false, true),
  c("2.2.1", "Timing Adjustable", "A", "Operable", true, true),
  c("2.2.2", "Pause, Stop, Hide", "A", "Operable", true, true),
  c("2.3.1", "Three Flashes or Below Threshold", "A", "Operable", true, true),
  c("2.4.1", "Bypass Blocks", "A", "Operable", true, true),
  c("2.4.2", "Page Titled", "A", "Operable", true, true),
  c("2.4.3", "Focus Order", "A", "Operable", true, true),
  c("2.4.4", "Link Purpose (In Context)", "A", "Operable", true, true),
  c("2.5.1", "Pointer Gestures", "A", "Operable", false, true),
  c("2.5.2", "Pointer Cancellation", "A", "Operable", false, true),
  c("2.5.3", "Label in Name", "A", "Operable", false, true),
  c("2.5.4", "Motion Actuation", "A", "Operable", false, true),
  c("3.1.1", "Language of Page", "A", "Understandable", true, true),
  c("3.2.1", "On Focus", "A", "Understandable", true, true),
  c("3.2.2", "On Input", "A", "Understandable", true, true),
  c("3.2.6", "Consistent Help", "A", "Understandable", false, false),
  c("3.3.1", "Error Identification", "A", "Understandable", true, true),
  c("3.3.2", "Labels or Instructions", "A", "Understandable", true, true),
  c("3.3.7", "Redundant Entry", "A", "Understandable", false, false),
  c("4.1.2", "Name, Role, Value", "A", "Robust", true, true),
  c("1.2.4", "Captions (Live)", "AA", "Perceivable", true, true),
  c("1.2.5", "Audio Description (Prerecorded)", "AA", "Perceivable", true, true),
  c("1.3.4", "Orientation", "AA", "Perceivable", false, true),
  c("1.3.5", "Identify Input Purpose", "AA", "Perceivable", false, true),
  c("1.4.3", "Contrast (Minimum)", "AA", "Perceivable", true, true),
  c("1.4.4", "Resize Text", "AA", "Perceivable", true, true),
  c("1.4.5", "Images of Text", "AA", "Perceivable", true, true),
  c("1.4.10", "Reflow", "AA", "Perceivable", false, true),
  c("1.4.11", "Non-text Contrast", "AA", "Perceivable", false, true),
  c("1.4.12", "Text Spacing", "AA", "Perceivable", false, true),
  c("1.4.13", "Content on Hover or Focus", "AA", "Perceivable", false, true),
  c("2.4.5", "Multiple Ways", "AA", "Operable", true, true),
  c("2.4.6", "Headings and Labels", "AA", "Operable", true, true),
  c("2.4.7", "Focus Visible", "AA", "Operable", true, true),
  c("2.4.11", "Focus Not Obscured (Minimum)", "AA", "Operable", false, false),
  c("2.5.7", "Dragging Movements", "AA", "Operable", false, false),
  c("2.5.8", "Target Size (Minimum)", "AA", "Operable", false, false),
  c("3.1.2", "Language of Parts", "AA", "Understandable", true, true),
  c("3.2.3", "Consistent Navigation", "AA", "Understandable", true, true),
  c("3.2.4", "Consistent Identification", "AA", "Understandable", true, true),
  c("3.3.3", "Error Suggestion", "AA", "Understandable", true, true),
  c("3.3.4", "Error Prevention (Legal, Financial, Data)", "AA", "Understandable", true, true),
  c("3.3.8", "Accessible Authentication (Minimum)", "AA", "Understandable", false, false),
  c("4.1.3", "Status Messages", "AA", "Robust", false, true),
];

export const WCAG_22_AA_IDS = WCAG_22_AA.map((row) => row.id);

const BY_ID = new Map(WCAG_22_AA.map((row) => [row.id, row]));

export function criterionById(id: string): WcagCriterion | undefined {
  return BY_ID.get(id);
}

/** Media criteria that are Not applicable when the tested pages have no audio or video. */
export const MEDIA_CRITERIA = new Set(["1.2.1", "1.2.2", "1.2.3", "1.2.4", "1.2.5", "1.4.2"]);

/** Criteria this automated/scripted pipeline can attempt. Everything else is Not evaluated. */
export const PIPELINE_CRITERIA: Record<string, "axe rule" | "scripted check"> = {
  "1.1.1": "axe rule",
  "1.2.2": "axe rule",
  "1.3.1": "axe rule",
  "1.3.2": "scripted check",
  "1.3.4": "scripted check",
  "1.3.5": "axe rule",
  "1.4.2": "axe rule",
  "1.4.3": "axe rule",
  "1.4.4": "axe rule",
  "1.4.10": "scripted check",
  "1.4.11": "scripted check",
  "1.4.12": "scripted check",
  "1.4.13": "scripted check",
  "2.1.1": "scripted check",
  "2.1.2": "scripted check",
  "2.1.4": "scripted check",
  "2.2.1": "axe rule",
  "2.2.2": "axe rule",
  "2.3.1": "scripted check",
  "2.4.1": "axe rule",
  "2.4.2": "axe rule",
  "2.4.3": "scripted check",
  "2.4.4": "scripted check",
  "2.4.5": "scripted check",
  "2.4.6": "scripted check",
  "2.4.7": "scripted check",
  "2.4.11": "scripted check",
  "2.5.3": "axe rule",
  "2.5.8": "axe rule",
  "3.1.1": "axe rule",
  "3.1.2": "axe rule",
  "3.2.1": "scripted check",
  "3.2.3": "scripted check",
  "3.2.4": "scripted check",
  "3.2.6": "scripted check",
  "3.3.1": "scripted check",
  "3.3.2": "scripted check",
  "3.3.3": "scripted check",
  "3.3.8": "scripted check",
  "4.1.2": "axe rule",
  "4.1.3": "scripted check",
};

/** Criteria that stay Not evaluated because they need a person, vision, or AT. */
export const HUMAN_ONLY_CRITERIA = new Set([
  "1.3.3",
  "1.4.5",
  "2.5.1",
  "2.5.2",
  "2.5.4",
  "2.5.7",
  "3.2.2",
  "3.3.4",
  "3.3.7",
]);

/**
 * axe tags such as wcag111, wcag143, wcag1410, wcag258.
 * wcag2a / wcag21aa / wcag22aa are level tags, not criteria.
 */
export function criteriaFromAxeTags(tags: readonly string[]): string[] {
  const ids = new Set<string>();
  for (const tag of tags) {
    const m = /^wcag(\d)(\d)(\d+)$/.exec(tag);
    if (!m) continue;
    const id = `${m[1]}.${m[2]}.${m[3]}`;
    if (BY_ID.has(id)) ids.add(id);
  }
  return [...ids];
}

export function isWcagTagged(tags: readonly string[]): boolean {
  return tags.some((t) => /^wcag2/.test(t) || /^wcag\d{3,}$/.test(t));
}
