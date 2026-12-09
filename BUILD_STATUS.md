# Build status

**Current phase:** Phase 0 concept test prototype

## Completed
- Single-page Next.js app: URL input, Run Usability Test, live step progress, on-screen report.
- Safety gate: URL syntax + DNS check, private/loopback/link-local/metadata IPs blocked, re-checked on every browser request (covers redirects).
- Read-only Playwright capture at 1440×900: GET/HEAD/OPTIONS only, origin pinning after first load, no downloads, no service workers; visible text only.
- Honest blocked state for bot walls, 401/403/429 and error pages.
- Claude pipeline (`claude-sonnet-5-5` by default): discovery (product, 2 personas, 2–3 use cases) then evaluation (strengths, 5–8 findings with NN/g heuristic, severity 1–5, screenshot evidence). Zod-validated structured output; server-side refusal fallback enabled.
- Score computed in code (rubric `ux-score-v0.1`), findings without valid screenshot evidence are discarded.
- Per-finding 👍/👎 feedback with JSON download, for the Phase 0 user check.
- CLI runner (`npm run run-cli -- <url>`).

## Tests run
- `npm test`: 9/9 pass (SSRF/IP blocking, URL validation, score rules).
- `npx tsc --noEmit`: clean. `next build`: compiles.
- Browser smoke test against a local fixture: the guarded context refused `127.0.0.1` (SSRF block works). An unguarded context extracted the title, headings, CTAs, form fields and same-site links, and hidden text was excluded.

## Not yet verified
- **End-to-end run on 3 real public sites under 3 minutes.** The build machine's network can't reach arbitrary websites and has no Anthropic API key, so this has to run on a machine with internet access and a key.

## Known limitations
See README "Phase 0 limitations".

## Next steps
1. Run on 3 real sites, record time, cost and result quality here.
2. Tune prompts on any generic or wrong findings.
3. Host it (a container host that can run Chromium, such as Railway, Render or Fly.io) and share with 5–10 UX designers/PMs.
