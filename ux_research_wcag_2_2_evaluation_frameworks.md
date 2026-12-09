# 04 — UX Research & WCAG 2.2 Evaluation Frameworks

Both frameworks are **versioned** (`rubric_version`, e.g., `ux-v1.0`, `wcag-2.2-v1.0`) so longitudinal retests can accurately compare results.

---

## 1. Usability Evaluation Framework (`ux-v1.0`)

### 1.1 Diagnostic Taxonomy (Loaded Selectively by Context)
Do not apply every principle to every screen. Select only principles relevant to the observed task and product category:

1. **Nielsen's 10 Usability Heuristics (NN/g):**
   - Visibility of system status, Match between system & real world, User control & freedom, Consistency & standards, Error prevention (**explicitly distinguish Slips [unconscious action errors → fix with constraints/defaults/undo] vs. Mistakes [conscious mental-model errors → fix with clearer copy/structure]**), Recognition rather than recall, Flexibility & efficiency, Aesthetic & minimalist design, Error recovery, Help & documentation.
2. **UX Design Principles Knowledge Base (10 Domains / 105 Principles):**
   - Core Usability, Interaction Design (Affordance, Signifiers, Mapping, Feedback, Constraints), Cognitive Psychology (Cognitive Load, Chunking, Attentional Hierarchy), IA & Navigation, Visual Design, Content & Microcopy (Clarity over cleverness, Useful empty states), Responsive & Performance.
   - **Domain 8 — Behavioral Design, Trust & Ethical UX:** Transparent pricing/conditions, Ethical persuasion (flag dark patterns like hidden cancellation or deceptive defaults), Privacy by design, User agency.
   - **Domain 10 — AI-Product UX (Auto-enabled when auditing AI SaaS/tools):** Explainability, Calibrated trust, Uncertainty communication, Human oversight, Safe failure (preserving drafts/prompts on error).
3. **Laws of UX (High-Signal Browser-Observable Laws):**
   - **Doherty Threshold:** Flag interactive state transitions >400ms without immediate progress feedback (measured deterministically via Playwright).
   - **Jakob's Law:** Flag unconventional navigation/checkout patterns that break mental models without clear benefit.
   - **Postel's Law:** Flag rigid form inputs that reject reasonable formats (e.g., phone numbers with spaces/dashes).
   - **Hick's Law & Choice Overload:** Flag cluttered decision points with excessive ungrouped options.
   - **Fitts's Law:** Flag small or poorly positioned primary CTAs.
   - **Peak-End Rule:** Pay special attention to onboarding completion, checkout confirmation, and error recovery moments.
   - **Paradox of the Active User, Tesler's Law, Von Restorff Effect, Goal-Gradient Effect.**
4. **Google HEART Framework (Goals–Signals–Metrics):**
   - Map every high-severity usability recommendation to a measurable post-fix validation metric (e.g., *Task Success: checkout error rate*, *Adoption: onboarding completion*, *Happiness: CSAT/confidence*).
5. **NN/g Expert Review Standard — Usability Strengths:**
   - Every Usability Report must include a dedicated **Usability Strengths** section highlighting well-executed patterns so teams do not accidentally regress them.

### 1.2 Mandatory 12 AI Model Guidance Rules (Inject into UX Agent Prompt)
1. Identify the user, goal, environment, and task first.
2. Inspect only supplied artifacts; never claim to have inspected unseen states.
3. Gather concrete evidence before assigning any principle.
4. Format every finding as: **Observation → Principle → Why it matters → Recommendation → Validation**.
5. Separate observed facts from hypotheses and assumptions.
6. Select only principles relevant to the task—never checklist-spam.
7. Treat psychological laws as tendencies, not guarantees; note trade-offs.
8. Weigh accessibility, privacy, inclusion, safety, and user agency alongside conversion.
9. For AI products, evaluate explainability, calibrated trust, uncertainty communication, human oversight, and safe failure.
10. Prioritize by severity, frequency, reach, user impact, and confidence; never invent metrics.
11. State unknowns explicitly rather than guessing.
12. Recommend measurable validation metrics.

---

## 2. Accessibility Evaluation Framework (`wcag-2.2-v1.0`)

### 2.1 Primary Standard: W3C WCAG 2.2 (Level A & AA)
- **Exclude Obsolete Criteria:** Do **not** test or penalize **4.1.1 Parsing** (removed in WCAG 2.2).
- **Mandatory WCAG 2.2 Differentiators (Dedicated Playwright Probes):**
  - `2.4.11 Focus Not Obscured (Minimum)` (AA) — Tab through interactive elements; verify sticky headers/banners/modals do not completely hide the focused element's bounding box.
  - `2.5.7 Dragging Movements` (AA) — Detect draggable controls and flag if no single-pointer alternative is evident (mark for manual verification if ambiguous).
  - `2.5.8 Target Size (Minimum)` (AA) — Measure interactive target bounding boxes (`>= 24×24 CSS px` or sufficient spacing exception).
  - `3.2.6 Consistent Help` (A) — Check relative DOM order of help/contact links across crawled pages.
  - `3.3.7 Redundant Entry` (A) — Flag multi-step flows requiring re-entry of previously supplied info.
  - `3.3.8 Accessible Authentication (Minimum)` (AA) — Flag login/signup forms that block paste (`onpaste="return false"`) or rely solely on cognitive puzzles without alternatives.
- **Section 5.2.5 Non-Interference Auto-Blockers (Automatic Severity 5):**
  - Any failure of `1.4.2 Audio Control`, `2.1.2 No Keyboard Trap`, `2.2.2 Pause, Stop, Hide`, or `2.3.1 Three Flashes` is automatically elevated to **Severity 5 (Critical Blocker)** and surfaced at the top of the report.
- **Cognitive Accessibility (COGA) Advisory:** Surface plain-language, layout-consistency, and cognitive-load observations as clearly labeled advisory notes (not formal WCAG A/AA failures).

### 2.2 Three-Tier Testing Method & Coverage Disclosure
1. **Automated Deterministic (`axe-core` + Playwright probes):** Semantic HTML, ARIA, contrast (`1.4.3`, `1.4.11`), labels, headings, landmarks, keyboard tab order, focus visibility (`2.4.7`), `2.4.11`, `2.5.8`, `1.4.10` Reflow at 320px/400% zoom, `prefers-reduced-motion`.
2. **AI-Assisted Inspection (Claude Vision/LLM):** Semantic quality of `alt` text (`1.1.1`), link purpose in context (`2.4.4`), clarity of error suggestions (`3.3.3`).
3. **Manual Review Required (Explicitly Flagged as `Not Tested`):** Live captions, complex screen-reader announcements, nuanced cognitive/audio checks. **Never silently count `Not Tested` criteria as passes.**

### 2.3 Deterministic Accessibility Score Formula (0–100)
- Evaluate only **applicable** WCAG 2.2 A/AA criteria on tested pages.
- Deduplicate repeated violations of the same underlying component/rule so one bad footer link doesn't zero out the score.
- Compute weighted pass ratio:
  $$\text{Accessibility Score} = \max\left(0, \; 100 - \sum_{i} w(\text{severity}_i) \cdot \text{impact\_factor}_i\right)$$
  *(Exact weights versioned in `packages/shared/src/scoring/a11yScore.ts` and disclosed in the report appendix.)*
- Always display **Coverage %** (`tested_applicable / total_applicable`) and **Confidence** (`High | Medium | Low`) alongside the 0–100 score.