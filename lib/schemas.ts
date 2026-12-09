// Shared, Zod-validated contracts. Kept free of server-only imports so the
// UI and a future Phase 1 `packages/shared` can reuse them unchanged.
import { z } from "zod";

export const NNG_HEURISTICS = [
  "H1 Visibility of system status",
  "H2 Match between system and the real world",
  "H3 User control and freedom",
  "H4 Consistency and standards",
  "H5 Error prevention",
  "H6 Recognition rather than recall",
  "H7 Flexibility and efficiency of use",
  "H8 Aesthetic and minimalist design",
  "H9 Help users recognize, diagnose, and recover from errors",
  "H10 Help and documentation",
] as const;

export const Confidence = z.enum(["high", "medium", "low"]);
export const TaskStatus = z.enum(["completed", "partial", "failed", "blocked", "not_attempted"]);

// ---- Claude step 1: discovery -------------------------------------------
export const DiscoveryOutput = z.object({
  product_summary: z.object({
    name: z.string(),
    category: z.string(),
    value_proposition: z.string(),
    likely_business_model: z.string(),
    core_flows: z.array(z.string()),
    unknowns: z.array(z.string()),
  }),
  personas: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      context: z.string(),
      primary_goal: z.string(),
      needs: z.array(z.string()),
      evidence: z.array(z.string()),
      assumptions: z.array(z.string()),
      confidence: Confidence,
    }),
  ),
  use_cases: z.array(
    z.object({
      id: z.string(),
      persona_id: z.string(),
      title: z.string(),
      scenario: z.string(),
      start_state: z.string(),
      expected_outcome: z.string(),
      success_criteria: z.string(),
      /** Index into the candidate link list to visit for this use case; -1 = landing page only. */
      page_to_visit_index: z.number().int(),
    }),
  ),
});
export type DiscoveryOutput = z.infer<typeof DiscoveryOutput>;

// ---- Claude step 2: evaluation ------------------------------------------
export const EvaluationOutput = z.object({
  use_case_results: z.array(
    z.object({
      use_case_id: z.string(),
      status: TaskStatus,
      evidence_screenshot_ids: z.array(z.string()),
      notes: z.string(),
    }),
  ),
  strengths: z.array(
    z.object({
      title: z.string(),
      detail: z.string(),
      screenshot_id: z.string(),
    }),
  ),
  findings: z.array(
    z.object({
      title: z.string(),
      persona_id: z.string(),
      use_case_id: z.string(),
      screenshot_id: z.string(),
      page_url: z.string(),
      evidence_type: z.enum(["observed", "ai_interpretation", "unverified_hypothesis"]),
      observation: z.string(),
      heuristic: z.enum(NNG_HEURISTICS),
      why_it_matters: z.string(),
      recommendation: z.string(),
      severity: z.number().int(),
      confidence: Confidence,
    }),
  ),
  limitations: z.array(z.string()),
});
export type EvaluationOutput = z.infer<typeof EvaluationOutput>;

// ---- Run record shown to the UI -----------------------------------------
export type Step =
  | "queued"
  | "preflight"
  | "loading_site"
  | "discovering"
  | "visiting_flows"
  | "evaluating"
  | "completed"
  | "blocked"
  | "failed";

export interface Screenshot {
  id: string;
  file: string;
  url: string;
  label: string;
  loadMs: number | null;
}

export interface Report {
  targetUrl: string;
  finalUrl: string;
  generatedAt: string;
  model: string;
  durationMs: number;
  viewport: string;
  product: DiscoveryOutput["product_summary"];
  personas: DiscoveryOutput["personas"];
  useCases: (DiscoveryOutput["use_cases"][number] & {
    status: z.infer<typeof TaskStatus>;
    statusNotes: string;
    visitedUrl: string | null;
  })[];
  score: { value: number; band: string; explanation: string };
  strengths: EvaluationOutput["strengths"];
  findings: (EvaluationOutput["findings"][number] & { id: string })[];
  limitations: string[];
  screenshots: Screenshot[];
  usage: { inputTokens: number; outputTokens: number; estimatedCostUsd: number };
}

export interface RunRecord {
  id: string;
  url: string;
  step: Step;
  stepLog: { step: Step; at: number; note?: string }[];
  startedAt: number;
  error?: string;
  report?: Report;
}
