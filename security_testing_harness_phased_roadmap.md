# 05 — Security, Golden Test Harness & Phased Roadmap

## 1. Security & Responsible Testing

Security controls must be enforced **deterministically in code**, never solely via LLM instructions. *(In Phase 0 Concept Testing, enforce basic URL/SSRF validation and read-only browsing; harden full container isolation and domain verification in Phase 1–2.)*

### 1.1 Network & SSRF Protection

* Validate URLs (`http`/`https` only) and resolve DNS **before** launching Playwright and **on every redirect** (prevents DNS rebinding).

* Block loopback (`127.0.0.0/8`, `::1`), RFC1918 private ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local, and cloud metadata IPs (`169.254.169.254`).

* Run Playwright workers in isolated, ephemeral contexts/containers with strict egress rules and no access to internal cluster services or local files.

### 1.2 Prompt Injection Defense

* Treat all target website HTML, text, ARIA labels, and URLs as **untrusted input**.

* Strip hidden/zero-opacity prompt-like text where appropriate and wrap all extracted page content in strict untrusted-data XML delimiters (`<untrusted_page_content>...</untrusted_page_content>`) before passing to Claude.

* Enforce origin pinning and safe-action policies in the Playwright controller so even a compromised LLM output cannot navigate to unauthorized domains or submit consequential forms.

### 1.3 Safe Action & Authorization Policy

* **Phase 0 & Phase 1 (Public URLs):** Default strictly to **Read-Only** and **Reversible Interactions** (navigation, menus, filters, non-sensitive search queries). Block/skip purchases, lead submissions, account deletions, and messaging.

* **Phase 2 (Authenticated Flows):** Require **Domain Ownership Verification** (DNS TXT record or HTML meta tag) before enabling test-account creation or credentialed testing. Store credentials in a secrets manager, redact all sensitive values from screenshots/HAR/logs, and never bypass CAPTCHA, MFA, or paywalls.

## 2. Golden Fixture Evaluation Harness (`packages/fixtures`)

Introduced in **Phase 1** to regression-test Playwright workers, scoring math, and Claude prompts automatically in CI:

1. **Fixture A — Broken E-Commerce Store:** Intentional usability bugs (unlabelled icon buttons, >600ms lag without spinner, rigid phone input rejecting dashes, hidden shipping fees) + WCAG 2.2 failures (keyboard trap modal, sticky header obscuring focus `2.4.11`, 16×16px targets `2.5.8`).

2. **Fixture B — Accessible SaaS Dashboard:** Clean WCAG 2.2 AA implementation and clear UX (verifies low false-positive rate and high Accessibility Score).

3. **Fixture C — Blocked / Auth-Gated Site:** Simulated login wall and 403 bot-challenge page (verifies honest `blocked` reporting with zero hallucinated task completions).

## 3. Phased Delivery Roadmap (Concept-Test-First)

### Phase 0 — Concept Test Prototype (Validate Core Value Fast)

**Goal:** Prove that pasting a public URL produces a genuinely useful, credible **basic Usability Report** before investing in full platform infrastructure.

**Strict Scope (Only What Is Needed):**

* **Single-Page Web App:** One clean input bar to paste a public URL + a "Run Usability Test" button. *(No auth, no billing, no workspaces, no accessibility report, no PDF export yet.)*

* **Basic Safety Gate:** Basic `http`/`https` + SSRF IP-block check and read-only Playwright browsing.

* **Lightweight Usability Flow:**

  1. Launch Playwright (desktop viewport) to inspect the landing page and 1–2 key public flows.

  2. Identify **2 basic User Personas** and **2–3 core Use Cases** tested.

  3. Capture key screenshots and run a **basic Usability Evaluation** (core NN/g heuristics + 1–5 severity ratings).

* **Simple On-Screen Report:** Displays Product Summary, Identified Personas & Tested Use Cases, Overall Usability Score (1–5), Usability Strengths, and Top 5–8 Evidence-Backed Findings with screenshots.

**Exit Criteria (Go / No-Go Gate):**

* You and 5–10 target users (UX designers/PMs) can paste real public URLs, receive a basic usability report in <3 minutes, and confirm the findings are accurate, non-generic, and worth paying for.

### Phase 1 — Core Product Expansion (Independent Usability & Accessibility Reports)

**Goal:** Evolve the validated prototype into the full dual-report SaaS product.

* Add the **Report Type Radio Selector** (`Usability Report` default | `Accessibility Report` | `Both Reports`).

* Introduce the **Shared Capture Layer** (Desktop + Mobile viewports, AXTree, HAR, latency) and the **Independent Accessibility Engine** (`axe-core` + WCAG 2.2 AA probes + 0–100 Accessibility Score + Coverage %).

* Add the **Executive Cover Letter** when `Both Reports` is selected, keeping Usability and Accessibility as independent artifacts.

* Upgrade to the full 4-agent runtime pipeline (adding the **QA & Synthesis Verifier Agent**), full UX Taxonomy (105 Principles, Laws of UX, Google HEART), and **Golden Test Fixtures**.

* Add **User Auth**, **Study History**, **Shareable Links**, and **PDF Export**.

**Exit Criteria:** A user can sign up, choose any of the 3 radio options, and receive accurate, reproducible, independent report(s) verified against the Golden Fixtures.

### Phase 2 — SaaS Commercialization, Authenticated Flows & Agency Polish

**Goal:** Monetize with UX Designers, Product Teams, and Agencies and support deeper testing.

* **Billing & Metering:** Stripe subscriptions, credit usage ledger, and internal cost/operations dashboard.

* **Agency & Team Features:** Shared workspaces, white-label PDF exports, and client-sharing permissions.

* **Authenticated Testing:** Domain ownership verification, secure test-identity/credential vault, and human-assisted OTP/CAPTCHA hand-off.

* **Longitudinal Retesting:** Retest & Diff Comparison (resolved, recurring, and new issues with scope-difference disclosure).

### Phase 3 — Enterprise Readiness

**Goal:** Expand into enterprise product, QA, and accessibility teams.

* Jira, Linear, and GitHub issue sync (1-click ticket creation with screenshot & repro steps).

* CI/CD webhook triggers for automated Accessibility regression gating.

* Enterprise SSO (SAML/OIDC), advanced RBAC, custom UX/brand heuristic packs, and private VPC browser runners.