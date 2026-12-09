# 02 — Technical Architecture, Data Model & Unit Economics

## 1. Prescribed Engineering Stack (TypeScript Monorepo)

Optimize for developer velocity, type safety across web/API/workers, and clean Claude Code maintainability:

- **Monorepo:** `pnpm` workspaces + `Turborepo`
  - `apps/web` — Next.js (App Router), React, TypeScript, Tailwind CSS, `shadcn/ui` (WCAG-compliant primitives)
  - `apps/api` — Node.js + TypeScript (Fastify or Hono) REST/SSE API for study lifecycle, auth, billing, and live progress streaming
  - `apps/worker` — Isolated Playwright execution workers + evaluation engines
  - `packages/shared` — Shared Zod schemas, JSON agent contracts, scoring calculators, rubric definitions
  - `packages/db` — PostgreSQL + Prisma (or Drizzle ORM) with migrations
  - `packages/ai` — Claude-first LLM provider abstraction layer
  - `packages/fixtures` — Self-hosted golden test websites for automated regression testing
- **Queue & Orchestration:** Redis + BullMQ (durable jobs, retries, concurrency limits, resumable step checkpoints; clean interface to migrate to Temporal at Enterprise scale).
- **Storage:** S3-compatible object storage (AWS S3 or Cloudflare R2) for immutable screenshots, DOM snapshots, AXTree JSON, HAR logs, and generated PDFs.
- **PDF Generation:** Playwright-rendered print-optimized HTML templates (guarantees pixel-accurate visual parity with the interactive web report).
- **Auth & Billing:** Clerk or Auth.js (with RBAC/workspace support) + Stripe (subscriptions + credit metering).

---

## 2. Core Architectural Pattern: Shared Capture, Two Decoupled Engines

To keep SaaS unit economics healthy and maintain strict report independence, separate **evidence capture** from **report evaluation**:

```text
[URL + Radio Selection: Usability | Accessibility | Both]
                        │
                        ▼
         1. Pre-Flight Reachability & SSRF Gate (<5s)
                        │
                        ▼
         2. Discovery & Persona/Use-Case Planner (Agent A)
                        │
                        ▼
         3. Shared Playwright Capture Layer (Isolated Context)
            ├─ DOM + Accessibility Tree (AXTree)
            ├─ Desktop (1440x900) & Mobile (390x844) Screenshots
            ├─ HAR Network, Console Errors, Interaction Latency
            └─ Immutable Artifacts stored in S3/R2
                        │
          ┌─────────────┴─────────────┐
          ▼                           ▼
4A. Usability Engine           4B. Accessibility Engine
    (If Usability or Both)         (If Accessibility or Both)
    • AXTree-first navigation      • 80% Deterministic: axe-core +
    • Targeted Claude Vision         custom Playwright WCAG 2.2 probes
    • UX Taxonomy + Laws of UX     • 20% Claude LLM/Vision for nuanced
    • 1–5 Severity Scoring           criteria (alt text, link context)
          │                        • 0–100 Score + Coverage %
          ▼                           ▼
5. QA & Synthesis Verifier Agent (Provenance, Dedup, Calibration)
                        │
          ┌─────────────┴─────────────┐
          ▼                           ▼
[Independent Usability Report]  [Independent Accessibility Report]
          └─────────────┬─────────────┘
                        ▼ (Only if "Both" selected)
           [1-Page Combined Executive Cover Letter]
```

### Target Unit Economics (COGS Guardrails)
- **Accessibility Report:** **<$0.15/report**, runtime **<90 seconds** (80% deterministic Playwright/`axe-core`, 20% targeted Claude Haiku/Sonnet).
- **Standard Usability Report:** **$0.60–$1.50/report**, runtime **2–4 minutes** (navigate via structured AXTree + interactive element IDs; invoke Claude Vision selectively at key state transitions—initial load, form states, modals, errors, completion, mobile).
- **Enforced Execution Budgets:** Every study mode enforces hard caps on `max_pages`, `max_steps_per_task`, `max_vision_calls`, `max_tokens`, and `wall_clock_timeout`.

---

## 3. Pre-Flight Reachability & Anti-Bot Gate

Before provisioning heavy browser workers or spending LLM tokens, run a lightweight (<5s) pre-flight check:
1. Validate URL syntax and scheme (`http`/`https` only).
2. Resolve DNS and verify IP is **not** private, loopback, link-local, or cloud metadata (SSRF protection).
3. Probe reachability and detect WAF/bot challenges (Cloudflare Turnstile, Akamai, DataDome, 403/429 blocks).
4. **Honest Fallback:** If blocked by bot protection, do **not** attempt bypasses. Mark status as `blocked_by_bot_protection` and present: (a) a self-serve allowlist guide for the customer's staging environment, and (b) roadmap note for Phase 2 authenticated session bridge.

---

## 4. Claude-First Model Provider Interface (`packages/ai`)

Abstract all model calls behind a typed `LLMProvider` interface so Claude is the default in Phase 1 while allowing trivial future swaps:
- **Primary Reasoning / Multimodal:** `claude-sonnet` (product understanding, persona/scenario planning, visual UX critique, synthesis).
- **Fast Extraction / Classification:** `claude-haiku` (DOM summarization, deduplication pre-checks, alt-text semantic checks, JSON formatting).
- **Observability:** Log `model_id`, `prompt_version`, `input_tokens`, `output_tokens`, `latency_ms`, and `estimated_cost_usd` per agent step into the `agent_runs` table.

---

## 5. Study Lifecycle State Machine

Persist every state transition with timestamps and error metadata:
`draft` → `queued` → `preflight_check` → `discovering` → `planning_personas` → `awaiting_approval` *(optional)* → `executing_browser` → `evaluating_usability` / `evaluating_accessibility` → `verifying_findings` → `generating_reports` → `completed` | `completed_with_limitations` | `blocked` | `failed` | `cancelled`.

---

## 6. Core PostgreSQL Data Model (`packages/db`)

Design normalized, tenant-isolated (`workspace_id` on all tenant records) entities:
- `users`, `workspaces`, `workspace_members` (RBAC), `projects` (target websites)
- `studies` (`id`, `workspace_id`, `project_id`, `target_url`, `report_selection` enum: `usability_only | accessibility_only | both`, `depth_mode`, `status`, `rubric_version`, `created_at`)
- `personas` (`id`, `study_id`, `name`, `role`, `goal`, `evidence_json`, `assumptions_json`, `confidence`)
- `use_cases` (`id`, `study_id`, `persona_id`, `title`, `instructions`, `success_criteria`, `status`, `failure_reason`)
- `browser_sessions` & `evidence_assets` (`id`, `study_id`, `type`: `screenshot | dom | axtree | har | trace`, `storage_key`, `viewport`, `url`)
- `usability_findings` (`id`, `study_id`, `persona_id`, `use_case_id`, `title`, `observation`, `principle_id`, `why_it_matters`, `recommendation`, `validation_metric`, `severity_1_to_5`, `confidence`, `evidence_ids`)
- `accessibility_findings` (`id`, `study_id`, `wcag_criterion`, `wcag_level`, `principle_pour`, `is_non_interference_blocker`, `detection_method`: `automated | ai_assisted | manual_needed`, `severity_1_to_5`, `selector`, `remediation`, `evidence_ids`)
- `reports` (`id`, `study_id`, `report_type` enum: `usability | accessibility | executive_cover`, `score_value`, `coverage_pct`, `confidence`, `share_token`, `pdf_storage_key`, `version`)
- `agent_runs` (provenance, token/cost telemetry) & `usage_ledger` (credit metering) & `audit_events`.