import type { AxeImpact, AiulSeverity } from "./types.ts";

export const AIUL_SEVERITY_LABELS: Record<AiulSeverity, string> = {
  1: "Cosmetic",
  2: "Minor",
  3: "Moderate",
  4: "Critical",
  5: "Blocker",
};

/**
 * Deterministic mapping from AIUL's 1–5 scale to axe impact.
 * AIUL 4 is named "critical" on our scale; axe uses "critical" for the highest
 * impact, so AIUL 4 maps to axe "serious" and AIUL 5 maps to axe "critical".
 */
export const AIUL_TO_AXE: Record<AiulSeverity, AxeImpact> = {
  1: "minor",
  2: "minor",
  3: "moderate",
  4: "serious",
  5: "critical",
};

/** Reverse mapping used when an axe rule becomes an AIUL finding. */
export const AXE_TO_AIUL: Record<AxeImpact, AiulSeverity> = {
  minor: 2,
  moderate: 3,
  serious: 4,
  critical: 5,
};

export const SEVERITY_MAPPING_LEGEND: { aiul: AiulSeverity; aiulLabel: string; axe: AxeImpact }[] = [
  { aiul: 1, aiulLabel: AIUL_SEVERITY_LABELS[1], axe: AIUL_TO_AXE[1] },
  { aiul: 2, aiulLabel: AIUL_SEVERITY_LABELS[2], axe: AIUL_TO_AXE[2] },
  { aiul: 3, aiulLabel: AIUL_SEVERITY_LABELS[3], axe: AIUL_TO_AXE[3] },
  { aiul: 4, aiulLabel: AIUL_SEVERITY_LABELS[4], axe: AIUL_TO_AXE[4] },
  { aiul: 5, aiulLabel: AIUL_SEVERITY_LABELS[5], axe: AIUL_TO_AXE[5] },
];

export function clampAiulSeverity(n: number): AiulSeverity {
  const v = Math.min(5, Math.max(1, Math.round(n)));
  return v as AiulSeverity;
}

export function aiulToAxe(severity: number): AxeImpact {
  return AIUL_TO_AXE[clampAiulSeverity(severity)];
}

export function axeToAiul(impact: string | null | undefined): AiulSeverity {
  if (impact === "minor" || impact === "moderate" || impact === "serious" || impact === "critical") {
    return AXE_TO_AIUL[impact];
  }
  return 3;
}

export function normalizeAxeImpact(impact: string | null | undefined): AxeImpact {
  if (impact === "minor" || impact === "moderate" || impact === "serious" || impact === "critical") return impact;
  return "moderate";
}
