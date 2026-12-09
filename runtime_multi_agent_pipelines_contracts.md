# 03 — Runtime Multi-Agent Pipelines & JSON Contracts

## 1. Runtime Agent Roster (4 Specialized Agents)

> **Architectural Decision:** Commercial/GTM strategy is a *build-time* concern, not a *runtime* study agent. Every runtime agent below exists strictly to maximize research rigor, evidence accuracy, and report trustworthiness.

### Agent 1: Product Strategist & Discovery Agent (PM Agent)
- **Mission:** Inspect public discovery signals, understand the product's value proposition, map **Google HEART** goals, and generate evidence-grounded **Personas** and **Use Cases**.
- **Inputs:** Homepage/nav DOM summary, metadata, pricing/product/about copy, optional user-supplied context.
- **Outputs (`DiscoveryOutput` JSON):**
  - `product_summary` (category, value prop, business model, core flows, unknown areas).
  - `heart_goals` (relevant Happiness, Engagement, Adoption, Retention, Task Success goals + observable signals).
  - `personas[]` (2–3 concise personas; no fabricated demographics; each with `evidence[]`, `assumptions[]`, `confidence`).
  - `use_cases[]` (realistic, non-leading task scenarios per persona with explicit `success_criteria` and `risk_level`).
- **Guardrails:** Never present inferred personas as verified customer research. Avoid priming/leading task wording (NN/g Task Writing standard).

### Agent 2: Technical Execution & Accessibility Engine (Tech/A11y Agent)
- **Mission:** Execute permitted journeys deterministically in isolated Playwright contexts, capture immutable evidence, measure performance/latency, and run WCAG 2.2 automated + probe checks.
- **Inputs:** `use_cases[]`, safe-action policy, viewport matrix (`1440x900`, `390x844`).
- **Outputs (`ExecutionOutput` JSON):**
  - `task_runs[]` (step-by-step action log, interaction latency in ms for Doherty Threshold checks, console/network errors, final status: `completed | partial | failed | blocked | not_attempted`).
  - `evidence_assets[]` (S3 keys for screenshots, AXTree, DOM, HAR).
  - `a11y_raw_results` (`axe-core` violations/passes/incomplete + custom Playwright WCAG 2.2 probe results for focus-obscured, target size, reflow, keyboard traps).
- **Guardrails:** Never bypass CAPTCHA/MFA/paywalls. Enforce read-only/reversible safe-action policy in code. Redact any sensitive fields before saving screenshots/logs.

### Agent 3: UX Researcher & Accessibility Evaluator Agent
- **Mission:** Evaluate captured journeys and artifacts to produce structured Usability Findings (with Usability Strengths) and/or AI-assisted Accessibility evaluations.
- **Inputs:** `DiscoveryOutput`, `ExecutionOutput`, versioned `UX_TAXONOMY` and `WCAG_2_2_RUBRIC`.
- **Outputs (`EvaluationOutput` JSON):**
  - `usability_strengths[]` (positive patterns to preserve).
  - `usability_findings[]` (strictly following `Observation → Principle → Why it matters → Recommendation → Validation`).
  - `a11y_evaluated_findings[]` (mapped to WCAG 2.2 A/AA criteria, distinguishing `automated`, `ai_assisted`, and `manual_review_required`).
- **Guardrails:** Follow the 12 AI Model Guidance rules (see `docs/04_UX_AND_WCAG_FRAMEWORKS.md`). Do not assign a principle without concrete evidence. Do not claim simulated emotions as observed facts.

### Agent 4: QA & Synthesis Verifier Agent
- **Mission:** Act as an independent senior editor and epistemic gatekeeper before reports are finalized.
- **Responsibilities:**
  1. **Evidence Provenance Check:** Reject or downgrade any finding lacking a valid `evidence_id` (screenshot, DOM selector, or trace step).
  2. **Deduplication:** Merge duplicate findings across pages while preserving the full list of affected URLs/personas.
  3. **Severity & Score Calibration:** Verify 1–5 usability severity ratings against the rubric; verify 0–100 accessibility score math and ensure WCAG 5.2.5 Non-Interference blockers are flagged as Severity 5.
  4. **Disagreement Handling:** If Agent 2 (Tech) and Agent 3 (UX) conflict (e.g., task failed due to network timeout vs. confusing UI), record the disagreement, prefer reproducible technical evidence, and flag for human review—never silently average.
  5. **Report Assembly:** Generate the independent Usability Report JSON, independent Accessibility Report JSON, and (when `both` is selected) the 1-page **Executive Cover Letter**.

---

## 2. Core JSON Handoff Contracts (`packages/shared/src/schemas`)

All inter-agent payloads must be validated with **Zod** at runtime.

```json
// Example: UsabilityFinding Contract
{
  "id": "uf_001",
  "title": "Unlabelled icon-only filter button obscures product sorting",
  "persona_id": "p_first_time_buyer",
  "use_case_id": "uc_filter_catalog",
  "page_url": "https://example.com/catalog",
  "viewport": "390x844",
  "evidence_type": "observed",
  "evidence_ids": ["ev_img_04", "ev_ax_04"],
  "reproduction_steps": [
    "Navigate to /catalog on mobile viewport (390x844)",
    "Attempt to filter results by price"
  ],
  "observation": "The filter trigger renders as a 20x20px funnel icon with no visible text label or tooltip.",
  "principle_refs": ["NNg-6: Recognition rather than recall", "UX-11: Affordance"],
  "error_type": "slip_or_mistake_or_na",
  "why_it_matters": "First-time buyers may miss filtering entirely, increasing choice overload and abandonment.",
  "recommendation": "Add a visible 'Filter' label alongside the icon and increase touch target to at least 44x44px.",
  "validation_metric": "HEART Task Success: Filter usage rate & search-to-product-view conversion",
  "severity": 3,
  "confidence": "high",
  "needs_human_validation": false
}
```