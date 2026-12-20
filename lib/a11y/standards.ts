import { criterionById } from "./wcag22.ts";
import type { StandardRefs } from "./types.ts";

/**
 * EN 301 549 v3.2.1 clause 9 reuses WCAG 2.1 numbering:
 * WCAG 1.1.1 → 9.1.1.1, WCAG 1.4.10 → 9.1.4.10.
 * WCAG 2.2-only criteria are not in v3.2.1.
 */
export function en301549Ref(wcagId: string): string {
  const criterion = criterionById(wcagId);
  if (!criterion) return `No EN 301 549 mapping for WCAG ${wcagId}`;
  if (!criterion.wcag21) {
    return `Not in EN 301 549 v3.2.1 (WCAG 2.2 success criterion ${wcagId} is outside clause 9, which reuses WCAG 2.1 A/AA)`;
  }
  return `EN 301 549 v3.2.1 clause 9.${wcagId}`;
}

/**
 * Revised Section 508 incorporates WCAG 2.0 Level A and AA by reference
 * (E205.4 / WCAG 2.0). Later WCAG criteria are outside that incorporation.
 */
export function section508Ref(wcagId: string): string {
  const criterion = criterionById(wcagId);
  if (!criterion) return `No Revised Section 508 mapping for WCAG ${wcagId}`;
  if (!criterion.wcag20) {
    return `Not incorporated in Revised Section 508 (WCAG 2.0 A/AA scope; ${wcagId} is later)`;
  }
  return `Revised Section 508 §E205.4 (WCAG 2.0 SC ${wcagId} ${criterion.name})`;
}

export function standardRefs(wcagId: string): StandardRefs {
  return {
    wcag: `WCAG 2.2 SC ${wcagId}`,
    en301549: en301549Ref(wcagId),
    section508: section508Ref(wcagId),
  };
}

export function standardRefsFor(wcagIds: readonly string[]): StandardRefs {
  const primary = wcagIds[0] ?? "";
  if (!primary) {
    return {
      wcag: "Best practice; no WCAG 2.2 A/AA success criterion",
      en301549: "Not applicable: EN 301 549 v3.2.1 clause 9 applies to WCAG 2.1 A/AA criteria, and this finding has none",
      section508: "Not applicable: Revised Section 508 incorporates WCAG 2.0 A/AA, and this finding has no WCAG criterion",
    };
  }
  const refs = standardRefs(primary);
  if (wcagIds.length === 1) return refs;
  return {
    wcag: wcagIds.map((id) => `WCAG 2.2 SC ${id}`).join("; "),
    en301549: wcagIds.map(en301549Ref).join("; "),
    section508: wcagIds.map(section508Ref).join("; "),
  };
}
