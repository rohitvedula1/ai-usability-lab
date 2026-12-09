# AI Usability Lab — Master Build Brief (`CLAUDE.md`)

**Product:** AI Usability Lab — Autonomous AI-Powered UX & Accessibility Research Platform  
**Commercial Model:** SaaS subscription-first (UX Designers, Product Teams, UX Agencies), evolving to Enterprise  
**Current Active Milestone:** **Phase 0 — Concept Test Prototype** *(Build ONLY Phase 0 first; do not build Phase 1–3 features until Phase 0 is validated.)*

---

## 1. Documentation Map (Read in Order)

Before writing code, read all six specification files:
1. `CLAUDE.md` (this file) — Operating rules, active Phase 0 instructions, and non-negotiable principles.
2. `docs/05_SECURITY_AND_ROADMAP.md` — **Start here for Phase 0 scope**, safety gates, and the Phase 0 → Phase 3 iterative roadmap.
3. `docs/01_PRD_AND_REPORTS.md` — Full target product experience, radio-button report selection, independent report schemas, personas/use cases, and scoring scales.
4. `docs/02_TECHNICAL_ARCHITECTURE.md` — TypeScript monorepo stack, shared capture layer, decoupled engines, data model, and Claude-first provider interface.
5. `docs/03_AGENT_PIPELINES.md` — Runtime multi-agent roles, JSON hand-off contracts, epistemic guardrails, and verification rules.
6. `docs/04_UX_AND_WCAG_FRAMEWORKS.md` — Versioned UX diagnostic taxonomy (NN/g, 105 UX Principles, Laws of UX, HEART) and WCAG 2.2 AA evaluation rubric.

---

## 2. Immediate Directive: Build Phase 0 Concept Test First

Do **not** build auth, billing, workspaces, accessibility reports, PDF exports, or multi-tenant infrastructure yet.

Your **only** goal right now is to ship a working, credible **Phase 0 Concept Test Prototype**:
1. **Single-Page Web App:** One clean input bar to paste a public URL + a **"Run Usability Test"** button.
2. **Basic Safety Gate:** Validate `http`/`https`, block private/loopback/metadata IPs (SSRF protection), and enforce read-only Playwright browsing.
3. **Lightweight Usability Pipeline:**
   - Launch Playwright (desktop viewport `1440×900`) to inspect the landing page and 1–2 key public flows.
   - Generate **2 evidence-grounded User Personas** and **2–3 core Use Cases** tested.
   - Capture screenshots and run a **basic Usability Evaluation** (core NN/g heuristics + `1–5` severity ratings via the Claude-first provider interface).
4. **Simple On-Screen Report:** Render Product Summary, Identified Personas & Tested Use Cases, Overall Usability Score (`1–5`), Usability Strengths, and Top 5–8 Evidence-Backed Findings with screenshots.

**Stop and verify** Phase 0 against 2–3 real public websites in <3 minutes per run before proceeding to Phase 1.

---

## 3. Non-Negotiable Product & Engineering Principles (All Phases)

1. **Two Independent Reports (Phase 1+):** Usability and Accessibility are separate report artifacts with separate scores, dashboards, shareable links, and PDFs. Never merge them into one combined score. When a user selects **Both**, deliver a **Combined Executive Cover Letter** followed by the **Usability Report** and the **Accessibility Report** as distinct artifacts.
2. **Personas & Use Cases in Every Report:** Every generated report (including Phase 0) **must** prominently list the **Identified User Personas** (with evidence & confidence) and the **Articulated Use Cases / Task Scenarios** tested for each persona.
3. **Distinct, Unmixed Scoring Scales:**
   - **Usability Report:** **1–5 Severity Scale** (`1` = Not critical / Minor hygiene, `2–3` = Moderate, `4–5` = Critical; higher = worse).
   - **Accessibility Report (Phase 1+):** **0–100 Accessibility Score** (higher = better) + explicit **Coverage %** and **Confidence**.
4. **Epistemic Honesty:** Strictly separate **Observed Evidence**, **Measured Results**, **AI Interpretation**, and **Unverified Hypotheses**.
5. **No Fabricated Claims:** Never call automated simulation "human usability testing," never claim WCAG legal compliance from automated scans, and never fake completion of blocked flows.
6. **Deterministic-First Execution:** Never ask an LLM to guess measurements that Playwright or `axe-core` can measure deterministically.
7. **Security in Code, Not Prompts:** Enforce SSRF protection, origin pinning, safe-action policies, and secret redaction in the Playwright worker controller—never rely solely on LLM prompts.
8. **Dogfooding:** AI Usability Lab itself must meet clean UX and WCAG 2.2 AA standards.

---

## 4. Build Workflow & Progress Tracking

1. **Inspect Environment:** Check existing files, Node/TypeScript versions, Playwright setup, and env vars (never log secrets).
2. **Keep Phase 0 Lean:** Build the minimal Next.js + Node/TypeScript + Playwright + Claude vertical slice cleanly so it can naturally expand into the Phase 1 monorepo without throwing code away.
3. **Track Progress:** Maintain `BUILD_STATUS.md` at the repo root with: Current Phase, Completed Work, In Progress, Tests Run (with actual pass/fail output), Known Limitations, and Next Steps.