# AI Usability Lab: Phase 0

Paste any public website address and get a usability report. A desktop browser actually performs a few tasks (search, filter, open a listing, add to cart) as 2–3 realistic personas. Each persona has 2–4 tasks. The report shows the journey, screenshots, findings with a 1–5 severity, and an overall score computed in code.

It stops before payment, card details, placing an order, or typing personal details such as a phone number or address. That is recorded as **stopped at boundary**, not as a failure. A captcha or bot wall is recorded as **blocked**, with a screenshot, and no findings are invented.

An accessibility audit is available at `/a11y` and `npm run a11y -- <url>`. It draws a WCAG-EM sample (structured pages plus a 10% random sample), runs axe-core, scripted checks, and optional Gemini judgement, then writes a partial conformance snapshot, the AIUL Accessibility Index v2.0 beside Lighthouse-style and axe-Monitor-style scores, EARL JSON-LD, EN 301 549 and Section 508 references, and a GOV.UK-style draft accessibility statement. The formula is in `docs/AIUL_ACCESSIBILITY_INDEX_v2.0.md`. Use `--sample-cap N` for a short run and `--baseline previous.json` to retest.

## Run it locally

Requirements: Node.js 22.6 or newer, and a Gemini API key (free tier is enough). Anthropic is optional.

```bash
git clone https://github.com/rohitvedula1/ai-usability-lab.git
cd ai-usability-lab
npm install
npx playwright install chromium
cp .env.example .env.local
# put your key in GEMINI_API_KEY
npm run dev
```

Open http://localhost:3000 and paste a URL.

Show it to someone else for a few minutes with a tunnel:

```bash
npx --yes cloudflared tunnel --url http://localhost:3000
```

Run a full audit from the terminal. The report is written under `.data/runs/<id>/` and the UI loads it from disk on request, at `/runs/<id>` (the older `/?run=<id>` link still works).

```bash
npm run audit -- https://www.example.com
npm run audit -- https://www.example.com --personas 1 --use-cases 1
npm run a11y -- https://www.example.com
npm run a11y -- https://www.example.com --sample-cap 3
npm run a11y -- https://www.example.com --baseline .data/a11y/previous.json
```

`npm run run-cli` is the same command.

Production mode: `npm run build && npm start`.

## How a run works

1. **Safety check (code, not prompts).** http/https only. The host must resolve to public addresses. Localhost, private ranges, link-local, and cloud-metadata addresses are refused, and every browser request is checked again so a redirect cannot slip through.
2. **Landing page.** Headless Chromium at 1440×900, with a normal Chrome user agent, locale `en-IN`, and timezone `Asia/Kolkata` (both configurable). Cookie banners are dismissed. Two screenshots are taken.
3. **Plan.** The cheap model proposes 2–3 personas and 2–4 tasks each. Code drops anything above those caps and does not invent personas to fill a gap.
4. **Journeys.** Each task runs in its own browser context. The model chooses the next click, search, date, or filter from the controls on the page. Code refuses payment, personal data, and account creation before the action happens, and again on the network request. Screenshots are taken at each meaningful step.
5. **Findings.** A model (the same one, or a stronger one if you set it) writes findings from the journey log and the screenshots. A finding without a real screenshot is dropped. HTTP 404/410/5xx observed by the browser are recorded directly.
6. **Score.** `lib/score.ts`, rubric `ux-score-v0.2`. Higher is worse. Severity-5 findings and failed tasks raise the score to at least 4. Stopped-at-boundary and blocked tasks are not treated as usability failures. If the browser never got onto the site, the score is withheld rather than shown as a 1.

Page text is wrapped in `<untrusted_page_content>` and the prompts tell the model not to follow instructions found there.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | none | Required for the default provider |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Cheap model that drives the journey |
| `GEMINI_FALLBACK_MODELS` | `gemini-3.5-flash`, `gemini-3.1-flash-lite`, `gemini-3.8-flash` | Tried, in order, when the current model keeps returning 503 or the network drops. A model that 404s is skipped. Gemini 2.5 is not in the default list |
| `GEMINI_FINDINGS_MODEL` | same as the journey model | Optional stronger model for findings |
| `GEMINI_FINDINGS_THINKING` | `LOW` | `MINIMAL`, `LOW`, or `MEDIUM` |
| `GEMINI_MIN_INTERVAL_MS` | `4000` | Spacing between Gemini calls. Lower it on a paid key |
| `LLM_PROVIDER` | `gemini` | Set to `anthropic` to use Claude instead |
| `ANTHROPIC_API_KEY` | none | Only when `LLM_PROVIDER=anthropic` |
| `CLAUDE_MODEL` | `claude-sonnet-5-5` | Journey model when using Anthropic |
| `CLAUDE_FINDINGS_MODEL` | same as `CLAUDE_MODEL` | Optional stronger Claude model |
| `TEST_ACCOUNT_EMAIL` / `TEST_ACCOUNT_PASSWORD` | none | Used only if a task reaches a login form |
| `TEST_ACCOUNTS_JSON` | none | Per-site override, keyed by hostname or registrable domain |
| `BROWSER_LOCALE` | `en-IN` | Browser locale |
| `BROWSER_TIMEZONE` | `Asia/Kolkata` | Browser timezone |
| `BROWSER_PACING` | on | Set to `0` to skip the pauses |
| `CHROMIUM_PATH` | Playwright's Chromium | Use an existing Chrome binary |
| `CHROMIUM_NO_SANDBOX` | off | Set to `1` in containers that cannot use the sandbox. The Docker image sets `DOCKER=1`, which does the same |
| `MAX_CONCURRENT_RUNS` | `3` | How many audits the server will run at once |
| `MAX_PERSONAS` | `3` | Cap for one run. Cannot exceed 3. `--personas` on the CLI sets it |
| `MAX_USE_CASES_PER_PERSONA` | `4` | Cap per persona. Cannot exceed 4. `--use-cases` on the CLI sets it |
| `SSRF_ALLOW_BENCHMARK_IPS` | off | Set to `1` only when a trusted proxy resolves public sites to `198.18.0.0/15` |
| `MAX_STEPS_PER_USE_CASE` | `12` | Actions per task |
| `USE_CASE_CONCURRENCY` | `2` | Tasks in parallel. Use `1` on a small host |
| `MAX_RUN_MS` | `270000` | Wall clock cap. Model retries stop before this, and a run that never gets findings is marked failed rather than shown as a finished report |
| `MAX_RUN_TOKENS` | `400000` | Stop spending once a run crosses this |
| `DATA_DIR` | `.data/runs` | Screenshots, `run.json`, and `report.json` |

Cost in the report is a list-price estimate. Gemini's free tier is $0 until the quota runs out. Calls back off on HTTP 429.

## Docker and Render

```bash
docker build -t ai-usability-lab .
docker run --rm -p 3000:3000 -e GEMINI_API_KEY=your-key -e DOCKER=1 ai-usability-lab
```

`render.yaml` describes a Render free web service. The free instance has little memory, so the file sets `USE_CASE_CONCURRENCY=1`. Reports are stored on the instance disk: they survive a process restart and are lost when the service is redeployed.

## Tests

```bash
npm test
npm run typecheck
```

`npm run verify-journey` launches Chromium, checks a local fixture (search, add to cart, refuse pay), then opens a few public sites. It does not call a model.

## Project layout

```
app/                 Next.js UI and API routes
lib/safety.ts        URL and SSRF checks
lib/boundary.ts      Payment, personal-data, and captcha guard
lib/browser.ts       Playwright session and request guard
lib/journey.ts       One task, step by step
lib/llm.ts           Gemini by default, Claude optional
lib/score.ts         Usability score, rubric ux-score-v0.2
lib/pipeline.ts      The full run
lib/runs.ts          Memory plus JSON files
scripts/run-cli.ts   npm run audit
tests/               Unit tests
Dockerfile           Playwright and Chromium
render.yaml          Render free plan
```

## Limits that are deliberate

- Desktop usability journeys only. The accessibility audit uses WCAG-EM sampling, axe, and scripted checks. It is not a full WCAG evaluation and does not open PDFs beyond recording them in the sample. No accounts for the people using this app.
- The browser does not solve captchas and does not pretend a blocked site was tested.
- DNS is checked before each request. Chromium resolves names again itself, so a determined DNS-rebinding attack could still get through. Do not point this at a network you need to protect.
- Service workers are blocked so a page cannot fetch around the request guard.
- Feedback buttons (thumbs up / down) are stored in the tester's browser. "Download my feedback" saves them.
