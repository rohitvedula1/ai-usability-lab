// Shared contracts for the Phase 0 usability report. No server-only imports.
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
export const TaskStatus = z.enum([
  "completed",
  "partial",
  "failed",
  "blocked",
  "stopped_at_boundary",
  "not_attempted",
]);
export type TaskStatus = z.infer<typeof TaskStatus>;

export const SEVERITY_SCALE = [
  { level: 1, label: "Cosmetic / visual hygiene" },
  { level: 2, label: "Minor" },
  { level: 3, label: "Moderate friction. Many of these mean many hindrances users work around." },
  { level: 4, label: "Critical" },
  { level: 5, label: "Blocker. Broken link, dead control, or a page that does not load." },
] as const;

const Persona = z.object({
  id: z.string(),
  name: z.string(),
  label: z.string(),
  context: z.string(),
  primary_goal: z.string(),
  needs: z.array(z.string()),
  evidence: z.array(z.string()),
  assumptions: z.array(z.string()),
  confidence: Confidence,
});

const UseCasePlan = z.object({
  id: z.string(),
  persona_id: z.string(),
  title: z.string(),
  scenario: z.string(),
  start_state: z.string(),
  expected_outcome: z.string(),
  success_criteria: z.string(),
  /** Goal-level hints for the journey ("search for Goa"), not CSS selectors. */
  task_hints: z.array(z.string()).optional(),
});

export const DiscoveryOutput = z.object({
  product_summary: z.object({
    name: z.string(),
    category: z.string(),
    value_proposition: z.string(),
    likely_business_model: z.string(),
    core_flows: z.array(z.string()),
    unknowns: z.array(z.string()),
  }),
  personas: z.array(Persona),
  use_cases: z.array(UseCasePlan),
});
export type DiscoveryOutput = z.infer<typeof DiscoveryOutput>;

export const ActionBatch = z.object({
  actions: z.array(
    z.object({
      type: z.enum(["click", "type", "select", "press", "scroll", "navigate", "wait", "done", "stop"]),
      targetId: z.string().optional(),
      text: z.string().optional(),
      key: z.string().optional(),
      url: z.string().optional(),
      reason: z.string().optional(),
      status: TaskStatus.optional(),
      note: z.string().optional(),
    }),
  ),
});
export type ActionBatch = z.infer<typeof ActionBatch>;

export const EvaluationOutput = z.object({
  use_case_results: z.array(
    z.object({
      use_case_id: z.string(),
      status: TaskStatus,
      notes: z.string(),
    }),
  ),
  strengths: z.array(
    z.object({
      title: z.string(),
      detail: z.string(),
      screenshot_id: z.string().optional(),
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

export type Step =
  | "queued"
  | "preflight"
  | "loading_site"
  | "discovering"
  | "running_journeys"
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

export interface JourneyStep {
  index: number;
  action: string;
  target: string;
  note: string;
  url: string;
  screenshotId: string | null;
  problem: string | null;
  /** True when the problem is our browser or planner, not a defect in the site. */
  agentIssue?: boolean;
  /** Error text the site showed on this step, copied from the page. */
  siteError?: string | null;
  /** Result-page problems read from the page text, such as a missing image. */
  resultIssues?: { title: string; observation: string; severity: number }[];
  /** False when this screenshot was taken while cover images were still loading. */
  imagesReady?: boolean;
  /** False when a skeleton or spinner was still in view after the wait. */
  settled?: boolean;
}

export type ReportUseCase = DiscoveryOutput["use_cases"][number] & {
  status: TaskStatus;
  statusNotes: string;
  visitedUrl: string | null;
  worstSeverity: number | null;
  steps: JourneyStep[];
};

export interface Report {
  targetUrl: string;
  finalUrl: string;
  generatedAt: string;
  model: string;
  durationMs: number;
  viewport: string;
  locale: string;
  timezone: string;
  userAgent: string;
  product: DiscoveryOutput["product_summary"];
  personas: DiscoveryOutput["personas"];
  useCases: ReportUseCase[];
  score: { value: number; band: string; explanation: string; rubric: string; applicable: boolean };
  strengths: EvaluationOutput["strengths"];
  findings: (EvaluationOutput["findings"][number] & { id: string })[];
  limitations: string[];
  screenshots: Screenshot[];
  usage: {
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
    priceNote: string;
    calls: { step: string; model: string; inputTokens: number; outputTokens: number; latencyMs: number }[];
  };
}

export interface RunRecord {
  id: string;
  url: string;
  step: Step;
  stepDetail?: string;
  stepLog: { step: Step; at: number; note?: string }[];
  startedAt: number;
  error?: string;
  report?: Report;
  /** Planner decisions and action results for this run. Not part of the report. */
  journeyTrace?: { useCaseId: string; entries: { call: number; url: string; decided: string; result: string }[] }[];
}
