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

## 2. Immediate Directive: Phase 0 (owner decisions, 9 Dec 2026)

Do **not** build auth, billing, workspaces, accessibility reports, PDF exports, or multi-tenant infrastructure yet.

This section overrides any conflicting Phase 0 wording elsewhere in this file or the other spec files. Phase 0 is a **usability report only**.

1. **Single-page web app.** One public URL and a **Run Usability Test** button.
2. **Safety in code.** `http`/`https` only. Block private, loopback, link-local, and metadata addresses (SSRF), including on redirects. Page content is untrusted. Navigation stays on the target site and its subdomains.
3. **Tasks are executed, not judged from a screenshot of the homepage.** Identify **2–3 personas**, each a realistic scenario with context, evidence, and assumptions (for example: "Rahul, an Indian citizen in Hyderabad, planning a 2-night Goa trip, has never used the site, heard about it from a friend, and lands from a Google search"). Each persona gets **2–4 use cases, never more**. The agent performs the journey: land as a first-time visitor, search, filter, choose dates, open a listing or product, add to cart.
4. **Interaction boundary.** Clicking, typing into search and filters, choosing dates, navigation, and add-to-cart are allowed. Login is allowed only with a test account from the environment (`TEST_ACCOUNT_EMAIL` / `TEST_ACCOUNT_PASSWORD`, plus `TEST_ACCOUNTS_JSON` so per-site credentials can be added later). Hard stop before payment, card details, placing an order, or submitting personal details (address, phone, real identity). Record that as **stopped at boundary**, not as a failure, and say how far the task got. Do not create accounts. If sign-up or login asks for a phone, OTP, or captcha, stop. A captcha or bot wall on the page itself is **blocked**, with a screenshot, and no invented findings.
5. **Evidence.** Screenshot every meaningful step, especially problems. Drop findings that do not cite a real screenshot. Keep the step-by-step journey in the report.
6. **Severity and score.** 1 cosmetic, 2 minor, 3 moderate friction, 4 critical, 5 blocker (broken link, dead control, page that does not load, or anything that stops the task). Each use case has a status (completed / partial / failed / blocked / stopped at boundary) and its worst severity. The overall score is computed in code (rubric `ux-score-v0.2`), not by the model.
7. **A normal desktop browser.** Realistic Chrome user agent, 1440×900, locale and timezone defaulting to `en-IN` / `Asia/Kolkata`, no obvious automation flags, human-like pacing, cookie banners dismissed, transient failures retried. Do not integrate a captcha-solving service.
8. **Cost.** Gemini Flash-Lite (`GEMINI_API_KEY`, model `gemini-3.5-flash-lite`) drives the journey by default. An optional stronger model writes the findings. Anthropic is optional. Back off on HTTP 429. Cap steps and tokens. Log tokens and estimated cost. Aim for a full report in about five minutes, with use cases in parallel when rate limits allow.
9. **Report.** Personas (evidence and assumptions), use cases with status, journey steps, findings with severity and screenshots, the score with the scale explained, and thumbs up/down on each finding.
10. **Run it.** `npm run dev` locally, a tunnel such as cloudflared when you need to show it, a Dockerfile and `render.yaml` for Render's free plan, JSON files so a restart does not drop finished reports, and `npm run audit -- <url>` for a headless run.

Verify the browser mechanics on a travel site, an e-commerce site, and a SaaS site before calling the phase done. A full model run needs a Gemini key and is a separate check.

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