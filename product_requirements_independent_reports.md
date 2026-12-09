# 01 — Product Requirements & Independent Report Specifications

## 1. Product Vision & Target Buyer Wedge

**Vision:** Anyone can paste a website URL into AI Usability Lab and receive a credible, evidence-backed Usability Report, Accessibility Report, or Both—without configuring a complex research workflow.

**Phase 1 Target Buyer Wedge:**
- **Primary:** UX Designers, Product Teams, and UX Agencies/Consultants (high willingness to pay for evidence-backed diagnostics, reproducible screenshots, and shareable/white-label client reports).
- **Expansion Path:** SaaS/e-commerce teams, QA/Accessibility teams, and Enterprise product organizations.

**Methodology Framing (NN/g Alignment):**
- AI Usability Lab performs **Qualitative Problem Discovery & Expert Inspection** (uncovering friction, heuristic violations, and accessibility barriers across realistic tasks).
- It is **not** a replacement for **Quantitative Benchmarking** with real human cohorts (statistically valid time-on-task or conversion rates) or formal legal WCAG certification.

---

## 2. Primary User Experience (URL-to-Report Flow)

### 2.1 URL Submission & Report Type Selection (CRITICAL)
The primary input bar must be dead simple:
1. **Target URL Input** + explicit checkbox confirming authorization to test the site.
2. **Report Type Radio Button Selector** (mutually exclusive radio group—*not* checkboxes):
   - `(*) Usability Report` — **Selected by default**
   - `( ) Accessibility Report`
   - `( ) Both Reports` *(Generates an Executive Cover Letter + Independent Usability Report + Independent Accessibility Report)*
3. **Study Depth** (defaults to `Standard`):
   - **Quick Audit:** Homepage + primary nav + 1–2 personas / 2–3 core use cases + desktop/mobile check.
   - **Standard Study (Default):** Multi-page core journeys + 2–3 personas / 4–6 use cases + desktop & mobile viewports.
   - **Deep Study:** Broader persona/edge-case coverage + error/recovery states + authenticated flows (Phase 2).
4. **Optional Context Drawer (Collapsed by default):** Target audience notes, key business goal, specific URLs/journeys to prioritize.

### 2.2 Progressive Streaming Study Feed
To minimize time-to-first-value, stream live study progress to the UI:
1. Pre-flight reachability & safety check (<5s).
2. Site discovery & Product Understanding summary (~15–30s).
3. **Identified User Personas & Planned Use Cases** displayed immediately (optional pause/edit in guided mode; auto-proceeds in autonomous mode).
4. Live browser journey snapshots & findings streaming in.
5. Final independent report artifact(s) ready with shareable link and PDF export.

---

## 3. Mandatory Report Artifacts & Structures

### Rule A: Mandatory Personas & Use Cases in EVERY Report
Regardless of whether the user selects **Usability Report**, **Accessibility Report**, or **Both**, **every report artifact must prominently include**:
1. **Identified User Personas:** Role label, context, primary goal, needs/constraints, observable evidence used to infer the persona, confidence level (`High` / `Medium` / `Low`), and explicit assumptions.
2. **Articulated Use Cases Tested per Persona:** Natural-language task scenario, starting state, expected outcome, success criteria, and execution status (`Completed`, `Partial`, `Failed`, `Blocked`, `Not Attempted`). *(For Accessibility Reports, also note the assistive/interaction lens applied to each use case—e.g., keyboard-only navigation, 200% zoom/reflow, screen-reader semantics.)*

### Rule B: Strict Separation of Reports
- **Usability Report** and **Accessibility Report** are generated, stored, viewed, shared, and exported as **independent artifacts**.
- When **Both Reports** is selected, the user receives a **Study Bundle** containing:
  1. **Executive Cover Letter** (1-page high-level summary of outcomes from both reports, keeping both scores distinct, plus top cross-cutting priorities).
  2. **Artifact 1: Independent Usability Report** (full interactive view + standalone PDF/share link).
  3. **Artifact 2: Independent Accessibility Report** (full interactive view + standalone PDF/share link).

---

### 3.1 Independent Usability Report Structure
1. **Executive Brief:** Overall Usability Score (**1–5 scale**, higher = worse), task completion summary, top 5 priority fixes, and scope/methodology disclosure.
2. **Product Understanding & HEART Goals:** Value proposition, likely business model, and mapped **Google HEART** goals (Happiness, Engagement, Adoption, Retention, Task Success).
3. **Identified User Personas & Tested Use Cases:** Full persona cards + task-by-task matrix with outcomes and failure attribution (UX defect vs. technical bug vs. access block).
4. **Usability Strengths (NN/g Expert Review Standard):** What works well and should be preserved during redesigns.
5. **Interactive Usability Issue Explorer:** Filterable by severity (`1–5`), persona, use case, and UX principle. Each finding follows: `Observation → Principle → Why it matters → Recommendation → Validation (HEART metric)` with annotated screenshot and reproducible steps.
6. **Prioritized Fix Roadmap & Human Validation Needs:** Quick wins vs. structural fixes, plus unverified hypotheses requiring human user testing.
7. **Methodology & Evidence Appendix:** Study date, viewports, browser version, rubric version, and limitations.

### 3.2 Independent Accessibility Report Structure
1. **Executive Brief:** **Accessibility Score (0–100, higher = better)**, **Coverage %**, **Confidence**, WCAG 2.2 Level A/AA scope, and prominent **Critical Blockers** (including any WCAG 5.2.5 Non-Interference failures).
2. **Identified User Personas & Tested Use Cases (Inclusive Lens):** Personas and journeys evaluated, plus keyboard, zoom/reflow, and assistive-technology contexts tested.
3. **Conformance & Coverage Breakdown:** Counts of criteria `Passed`, `Failed`, `Not Applicable`, and `Not Tested (Manual Review Required)`—clearly separating automated checks from AI-assisted and manual checks.
4. **Findings Grouped by WCAG 2.2 Principle (POUR):** Perceivable, Operable, Understandable, Robust—citing exact WCAG 2.2 criterion ID, level (A/AA), 1–5 priority severity, affected element/selector, screenshot, and code-level remediation.
5. **Prioritized Remediation Plan & Manual Audit Checklist:** What to fix first and what requires human screen-reader verification.
6. **Methodology & Tooling Appendix:** WCAG 2.2 reference, `axe-core` version, custom Playwright 2.2 probes, and legal non-certification disclaimer.

---

## 4. Scoring Scales (Distinct & Unmixed)

### 4.1 Usability Severity & Overall Usability Score (1–5 Scale, Higher = Worse)
| Score | Classification | Band Color | Meaning | Recommended Response |
| :---: | :--- | :--- | :--- | :--- |
| **1** | **Not Critical (Minor Hygiene)** | Green | Cosmetic or negligible friction; no task impact | Fix opportunistically |
| **2** | **Moderate (Low)** | Yellow | Small usability friction with limited task impact | Include in routine backlog |
| **3** | **Moderate** | Yellow | Noticeable friction or accumulating minor issues | Plan and prioritize in sprint |
| **4** | **Critical (High)** | Red | Significant friction harming core tasks or trust | Prioritize for near-term fix |
| **5** | **Critical (Blocker)** | Red | Core task blocked, severe failure, or major user harm | Immediate attention required |

- **Overall Usability Score (1.0–5.0):** Calculated via a transparent, versioned dimension-based rubric calibrated against task completion and critical blockers (never a naive average of issue counts).

### 4.2 Accessibility Score (0–100 Scale, Higher = Better)
- **0–100** calculated deterministically from applicable WCAG 2.2 A/AA criteria weighted by severity, deduplicated across tools, with `Coverage %` and `Confidence` displayed separately.
- **Bands (Product Interpretation, Not Official WCAG Ratings):** `90–100` Strong observed accessibility | `75–89` Good, with issues to address | `50–74` Significant improvements needed | `0–49` Serious barriers observed.
- **Anti-Masking Rule:** Any Severity 5 / WCAG 5.2.5 Non-Interference blocker must be surfaced in a red alert banner at the top of the report regardless of the aggregate 0–100 score.

---

## 5. SaaS-to-Enterprise Packaging & Product Analytics

### 5.1 Credit-Based Packaging (Build Metering Hooks in Phase 1)
- **Free / PLG Trial:** 2 Quick Audits/month (public URLs, watermarked shareable link).
- **Pro (Designers & PMs):** Monthly credit allowance (e.g., Quick A11y = 1 credit, Standard Usability = 5 credits, Both = 7 credits), full PDF exports, retest history.
- **Team / Agency:** Shared workspaces, white-label PDF reports, client share links, reusable persona/scenario templates.
- **Enterprise:** Domain-verified staging/auth testing, Jira/Linear/GitHub sync, CI/CD accessibility webhooks, SSO/RBAC, dedicated VPC runners.

### 5.2 Internal Product Analytics (Google HEART)
Track AI Usability Lab's own health using HEART—not just vanity pageviews:
- **Happiness:** Report usefulness rating, finding thumbs-up/false-positive rate.
- **Engagement:** Studies per active workspace/month, issue-explorer filter interactions, share-link views.
- **Adoption:** Signup → first completed report rate, time-to-first-report.
- **Retention:** 30/90-day workspace retention, retest comparison usage.
- **Task Success:** Study completion rate, pre-flight pass rate, COGS per study.