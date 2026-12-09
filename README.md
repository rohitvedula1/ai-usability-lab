# AI Usability Lab: Phase 0 concept prototype

Paste any public website address and get a basic, evidence-backed **usability report** in about 2–3 minutes:

- Product summary
- 2 inferred user personas (with evidence, assumptions and confidence)
- 2–3 use cases, each with a status (completed / partial / failed / blocked / not attempted)
- Overall Usability Score from 1 to 5 (**higher = more severe problems**), calculated in code with a disclosed rule
- Usability strengths
- Top 5–8 findings in the form Observation → Nielsen heuristic → Why it matters → Recommendation, each with a 1–5 severity and a screenshot

Phase 0 exists to test one hypothesis: *a UX designer or PM who pastes a URL gets findings they judge accurate, specific to the site and worth paying for.* Everything else (auth, billing, accessibility report, PDF, mobile, history) is deliberately left out until that is proven.

## Run it locally

Requirements: Node.js 22.6 or newer, and an Anthropic API key.

```bash
git clone https://github.com/vedularahul/ai-usability-lab.git
cd ai-usability-lab
npm install
npx playwright install chromium      # downloads the headless browser
cp .env.example .env.local           # then put your key in ANTHROPIC_API_KEY
npm run dev                          # open http://localhost:3000
```

You can also sign in with `ant auth login` instead of setting `ANTHROPIC_API_KEY`.

Run one test from the terminal without the UI:

```bash
npm run run-cli -- https://www.example.com
```

Production mode: `npm run build && npm start`.

## How a run works

1. **Safety check (code, not prompts).** http/https only; the host's DNS must resolve to public addresses. Localhost, private ranges (10.x, 172.16–31.x, 192.168.x), link-local and cloud-metadata addresses are refused. This is not a restriction on which websites you can test. It stops the tool from being pointed at the server it runs on.
2. **Landing page.** Headless Chromium at 1440×900 loads the page and takes two screenshots (first screen and one screen down). Only visible text is extracted, so hidden prompt-injection text isn't passed to the model.
3. **Discovery (Claude).** Product summary, 2 personas, 2–3 use cases. For each use case Claude picks one same-site page a user would go to next.
4. **Flows.** The browser visits up to 2 of those pages, read-only.
5. **Evaluation (Claude).** Heuristic evaluation over the screenshots and page text. Findings that don't cite a real screenshot are discarded.
6. **Score.** Calculated in `lib/score.ts`: 60% from the average of the 3 most severe findings, 40% from task outcomes, at least 4.0 if there is a severity-5 blocker.

Browser guardrails enforced in `lib/browser.ts`: every request is re-checked against the private-address block (this covers redirects too); only GET/HEAD/OPTIONS requests are allowed, so no forms are submitted and nothing is bought or signed up for; after the first page loads, navigation is pinned to that site; downloads and service workers are off. Sites that answer with a bot check, 401/403/429 or an error page are reported as **blocked**, with no made-up findings.

All page content is wrapped in `<untrusted_page_content>` tags and the prompts instruct Claude never to follow instructions found there.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | none | Required unless you're signed in with `ant auth login` |
| `CLAUDE_MODEL` | `claude-sonnet-5-5` | Model for both Claude steps |
| `CHROMIUM_PATH` | Playwright's Chromium | Use an existing Chrome binary instead |
| `MAX_CONCURRENT_RUNS` | `3` | Simple guard against overload |
| `DATA_DIR` | `.data/runs` | Where screenshots and `report.json` are written |

## Phase 0 limitations (by design)

- Runs live in memory and their files on local disk. Restarting the server forgets them, although `.data/runs/<id>/report.json` stays.
- Desktop viewport only, no logged-in areas, no form submission, no accessibility report.
- DNS is checked by the server before each request. Chromium resolves names again on its own, so a determined DNS-rebinding attacker could slip past. Phase 1 moves browsers into an egress-restricted container.
- Feedback buttons (👍/👎) are saved in the tester's browser. Use "Download my feedback" to collect them.

## Project layout

```
app/                 Next.js UI (single page) and API routes
lib/safety.ts        URL + SSRF validation
lib/browser.ts       Read-only Playwright capture with request guard
lib/llm.ts           Claude provider interface (swappable)
lib/prompts.ts       Versioned prompts
lib/schemas.ts       Zod contracts for model output and the report
lib/score.ts         Overall usability score (versioned rubric)
lib/pipeline.ts      The end-to-end run
scripts/run-cli.ts   Run a study from the terminal
tests/               Unit tests (npm test)
```
