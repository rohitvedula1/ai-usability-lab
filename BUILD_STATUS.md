# Build status

**Current phase:** Phase 0 usability report, with tasks executed in the browser.

## Follow-up fixes (after the first Gemini runs)

- Gemini calls send the Zod schema as `responseJsonSchema`, and drop it if the API rejects that field.
- `npm run audit` no longer uses TypeScript parameter properties, so Node's strip-types mode can load it.
- Repeated actions that leave the page unchanged are skipped and the planner is told to try something else. The default step budget is 12.
- `target=_blank` links are opened in the same tab, and a same-site popup is adopted if one still appears.
- Timeouts, stale elements, and other agent errors are not published as site findings.
- A task is not marked completed unless the URL, title, or results text actually changed.
- Cookie dismissal also walks shadow roots and fixed banners, and waits briefly for a late banner.
- A 429/503 slows later calls and is retried; if the model stays down, the task note says so instead of ending on the first failure.
- `GET /api/runs/:id` re-reads the report file, so a CLI run shows up without a server restart.
- Reports open at `/runs/<id>`. `/?run=<id>` still works.
- `--personas` and `--use-cases` (or `MAX_PERSONAS` / `MAX_USE_CASES_PER_PERSONA`) lower the caps for a test run. They cannot exceed 3 and 4.
- `SSRF_ALLOW_BENCHMARK_IPS=1` allows `198.18.0.0/15` for a trusted proxy. The range stays blocked by default.

## Follow-up fixes (autocomplete and Gemini 503s)

- After typing into a search field, the browser waits for the suggestion list (network idle, then until the loading indicator is gone) and selects the matching row, or confirms it with ArrowDown and Enter. Search is not pressed until a suggestion is chosen.
- Alternating pairs (city link, Search, city link, Search) are rejected, and the planner is told to choose a suggestion instead.
- A finding that says a dropdown never opened is dropped when the cited screenshot is labeled as suggestions loading.
- Gemini retries also cover `fetch failed` and similar network errors, switch to another current Flash model after repeated 503s (`GEMINI_FALLBACK_MODELS`), and stop when the run deadline is reached.
- If the findings step does not run or fails, the run is marked failed and is not shown as a completed report. A `partial.json` file is kept for debugging.

## Follow-up fixes (OYO suggestion rows)

- Suggestion detection includes elements whose class or id contains suggestion/autocomplete, listbox roles, aria-controls targets, and nearby rows whose text contains the query. A suffix like ", Karnataka, India" no longer hides the full place name.
- Search tasks are instructed to type into the main box first. A control that does nothing or shows an error is not used again, and Search is not used to continue that failed attempt.
- A screenshotted message such as "Please select a destination from the list" is recorded as a finding on a partial journey. Agent skips are not findings.
- Skipped actions do not count toward the step budget. The journey allows 8 skips separately from real actions.
- Live check on 9 Dec 2026: typing Bangalore on oyorooms.com selected "Bangalore, Karnataka, India", and Search then opened `https://www.oyorooms.com/search?location=Bangalore%2C%20Karnataka%2C%20India&city=Bangalore...` with the title "Hotels in Bangalore...".

## Follow-up fixes (settled screenshots)

- Before each screenshot, and again before the completed check, the browser waits up to 12 seconds for network idle, for skeleton/shimmer/placeholder/spinner blocks to leave, and for the text length to stay the same across two checks.
- A task is completed only when that settled page shows the outcome. A search-style task needs listings, prices, or a result count. A new URL with grey placeholders is partial, and the status note is rewritten to match the settled page.
- A finding about a brief skeleton or spinner is dropped. A page that is still placeholders when the wait ends is recorded as a finding.

## Follow-up fixes (findings quality)

- A finding must name a visible element and what the persona could not do, was misled by, or had to work around. Opinions about density, clutter, or cognitive load are dropped. High confidence is kept only when the screenshot shows that failure.
- Zero findings is a valid report. A completed task with no findings scores 1.0.
- A completed search note cites the count and place from the settled page, for example "Chennai results loaded with 139 OYOs, prices and ratings." The place comes from the selected suggestion. The count is a phrase such as "114 OYOs in", not "1 Room" or the word "Starting" in the title.
- Completion looks at the task (title, scenario, hints, and success line) and the settled page. A search is complete when the page shows a result count, prices, or listings, including when the success line says "properties" or "stays" rather than "hotels". An add-to-cart task is complete when the cart count grows or the page says the item was added. A view-details task is complete on a listing or product page, not on the results grid. Discovery asks for a full goal ("find a book and add it to the cart", "open one listing"), not a search that stops on the results page, and not a UI path such as quick city buttons.
- Result notes keep the typed query's casing and include counts such as "193 titles found". A note describes the page the journey ended on: the results list, the product page, or the cart.
- With a one-task cap, a shop keeps an add-to-cart task and a travel site keeps an open-a-listing task. If the model only wrote a search, that task is rewritten. A cart task is not marked done on the product page. A click on another language, or on a longer title when "Atomic Habits (EXP)" is also listed, is skipped.
- The language click guard reads only the clicked control's own text and image alt. An English Atomic Habits card is not rejected because a neighbouring card is in another language. The same card is not rejected twice. A missing subject such as "a matching item" is filled from the typed query, or from "trending fiction book" when that is what the task said.
- A cart task is completed when the page says "Added to cart successfully", the button changes to "Go to Cart", or the cart page lists the item with a quantity and a price. The note is one sentence, for example "Added Atomic Habits to the cart. The cart shows 1 item." It does not also say the item is missing.
- If the opened product page says the language is not the query's language, the journey goes back and opens a different result before Add To Cart. A typed query such as "Atomic Habits" replaces a generic subject like "trending book" in the title, scenario, outcome, and success line.
- "No Image Available" is detected from the results page text, not only from a card title. A suggestion that adds an author ("atomic habits james clear") can still be selected; one extra word that changes the query ("barnes") is not. Limitations about the test agent are dropped; a note that the site repeats a pattern is kept. A suggestion that adds words ("barnes") is not selected when the typed title is the match. A guessed product URL is not opened. A dismissible sign-in modal is closed and is not a finding. Cover images are given a short extra wait, and an unloaded screenshot is not used for an image finding. "No Image Available" and a results set that is mostly out of stock are reported on product and results pages. Limitations that mention the agent are dropped.
- Result findings are taken from result cards, not from a language filter. Mixed editions are severity 2 when the matching edition is also listed, and the note names every language on those cards. A card that shows 0.0 next to a price is severity 2 and is worded as "shows 0.0". Agent limitations are removed from the report.
- Findings still skip layout opinions. They should include screenshot-visible task problems: results in the wrong language or edition, a "No Image Available" product image, and a broken 0.0 rating.

Owner decisions from 9 Dec 2026 override the earlier read-only prototype. Where the other spec files still describe static page views, two personas, or Claude as the only model, this file and the Phase 0 section of `claude_md_master_build_brief.md` are the ones to follow.

## Completed

- Usability report only. No accessibility engine.
- 2–3 personas, each a realistic scenario with evidence and assumptions. 2–4 task-based use cases per persona. Code drops extras and does not invent personas to fill a gap (`lib/limits.ts`).
- Each use case is attempted in Chromium: search, filters, dates, navigation, add to cart. Screenshots at meaningful steps. Journey log in the report.
- Interaction boundary in code (`lib/boundary.ts`), also on the network request. Payment, card data, orders, phone, address, OTP, and account creation stop the task as **stopped at boundary**. Captcha and bot walls are **blocked**. Login only with `TEST_ACCOUNT_EMAIL` / `TEST_ACCOUNT_PASSWORD`, or a per-site `TEST_ACCOUNTS_JSON`.
- Findings without a real screenshot are dropped. HTTP 404/410/5xx observed by the browser become findings without asking the model to guess.
- Severity 1–5. Overall score is rubric `ux-score-v0.2` in `lib/score.ts`. Failed tasks and severity-5 findings floor the score at 4. Extra moderate findings move the score. Stopped-at-boundary and blocked tasks are not scored as usability failures. If the browser never gets onto the site, the score is withheld.
- Thumbs up / down per finding, stored in the browser.
- Gemini Flash-Lite is the default (`GEMINI_API_KEY`, model `gemini-3.5-flash-lite`). An optional stronger model writes findings. Claude is optional. 429 responses back off. Token use and a list-price cost estimate are on the report.
- Browser profile: real Chrome user agent (HeadlessChrome renamed to Chrome, version matched to the binary), 1440×900, `en-IN`, `Asia/Kolkata`, `navigator.webdriver` unset, pauses between actions, cookie-banner selectors, retries on transient navigation failures. No captcha solver.
- SSRF checks remain, including on redirects. Navigation stays on the registrable domain. GET/HEAD/OPTIONS may load public subresources. Other methods must stay on-site and must not post payment, signup, or personal-data fields.
- Runs are written to `.data/runs/<id>/run.json` plus screenshots. A restart reloads finished reports. A run that was still going is marked failed.
- `npm run dev`, `npm run audit -- <url>`, Dockerfile, `render.yaml`.

## Follow-up fixes (Bookswagon product page, run 22e83137a0084245)

- A product URL waits until Add to Cart, Buy Now, or a load error is on the page. A grey shell is reloaded once. The error text is screenshotted and recorded as a severity-4 finding before the journey goes back to the results. A skeleton that never resolves is not saved as the step image.
- After that failure the journey returns to the results and is told to open another edition. A click or navigation back to the homepage is rejected while the cart task is unfinished.
- The status note names the failed product page. Agent sentences about the journey stopping or navigating home are dropped from limitations.
- “No Image Available” is read from image alt, aria-label, and title, because `innerText` never includes them. The language finding says which languages the page text shows and does not claim that list is every cover.
- A foreign edition is decided from the product title, the Product Details block, and cover alt text. A Latin subtitle or an author name is not enough, and a language menu that lists several languages is ignored.

## Follow-up fixes (Bookswagon missing cover, run facd507deaa9ca99)

- The fourth Atomic Habits card's alt is "Cover of Atomic Habits". The words "No Image Available" are painted into the image. That file is `image/gif` at `/api/cover/910/9781847943910.jpg`, then re-encoded by `/_next/image`, so neither innerText, alt, nor a no-image filename matches. Visible covers are checked with HEAD, and a GIF cover is recorded as the missing-image finding.
- After Shopping Cart, the journey waits until the spinner is gone and the cart lists the item. If the browser then lands on `/cart`, that URL is the last step's URL as well as `visitedUrl`. The note includes the cart count when the cart shows one.
- A model limitation about a brief suggestion spinner is dropped. A spinner that never finished is kept.
- Landing screenshots wait for in-view images to decode, and a landing shot that is still waiting is not saved.
- An out-of-stock product page (Out of Stock, Notify Me, product details, or a title plus a price) is loaded content. A hotel URL such as `/16064-hotel` is not treated as a shop skeleton.

## Follow-up fixes (Bookswagon Hindi edition, run ad2dc08341003016)

- The Hindi card's visible title and cover alt are both "Atomic Habits". Devanagari is only in the cover image. Tamil, Telugu, and Malayalam are in the link slug or the title attribute, and those are now part of the click check. The product heading "Atomic Habits: Chote Badlav, Asadharan Parinaam" is another language again, so Add To Cart is blocked and the journey goes back. If that edition is still in the cart, the run is partial and the note says so.
- Result-card findings stay on the results screenshot. The same finding is not repeated on the product page. Step notes for a skip are a short description; the longer instruction stays with the planner. A book click waits until the product URL is open before the screenshot, so the step URL matches that picture. The cart quantity is read from the stepper, "1 Move to Wishlist", or the cart badge. An Add To Cart button that is still spinning is not the step screenshot. Consecutive identical JPEGs are not saved twice. Cap notes such as "Dropped 1 persona(s)" are left out of the report. Evaluation retries once after a transient network error.

## Tests run

- `npm test`: 20/20 pass (SSRF, interaction boundary, persona/use-case caps, score rubric `ux-score-v0.2`).
- `npx tsc --noEmit`: clean. `next build`: compiles.

## What was verified in the browser

No Gemini key was available, so this was not a model-written audit. `npm run verify-journey` used the real Chromium build and a scripted plan.

Local fixture page (no network):

- Typed "Goa" into the search box.
- Clicked Add to cart. The page recorded the click.
- Pay now was classified as a stop and was not clicked.

Browser profile, confirmed on every public page below:

- User agent `Chrome/159.0.8154.6` on Linux, with no `HeadlessChrome` token. That is the Chromium Playwright downloaded.
- `navigator.webdriver` is `undefined`.
- `navigator.language` is `en-IN`.
- Time zone is `Asia/Calcutta`, which is the ICU name Chromium uses for `Asia/Kolkata`.

Public pages (9 Dec 2026, this environment):

| Site | Result |
|---|---|
| https://example.com | HTTP 200, title "Example Domain", screenshot taken. The "Learn more" link points off the site and was not followed. |
| https://www.oyorooms.com | HTTP 200, real OYO homepage title, 70 controls, screenshot taken. Typed "Goa" into the search control and pressed Enter. The URL stayed on the homepage, so a results page was not confirmed. Off-site POST requests (analytics) were refused and the page still rendered. |
| https://www.bookswagon.com | HTTP 200. Typed "notebook" and submitted. Landed on `https://www.bookswagon.com/search-books/notebook` with title "notebook - Books - 24x7 online bookstore Bookswagon.com". |
| https://www.grammarly.com | HTTP 200, title "Grammarly: Free AI Writing Assistance". Clicked "Grammarly Home" and stayed on `https://www.grammarly.com/`. Not a bot wall. |

UI, against `npm run dev`:

- Submitting `http://127.0.0.1` shows "Private or internal network addresses can't be tested."
- A report saved only on disk (personas, stopped-at-boundary journey, severity, score scale, screenshot) renders after a server restart.
- Thumbs up toggles `aria-pressed` and toggles off again.
- At a 390px-wide viewport the report does not scroll sideways.
- An unknown run id returns 404.

## What was not verified

- A full audit driven by Gemini. There is no `GEMINI_API_KEY` here. Persona quality, journey planning, and the findings pass need a key. `npm run audit -- <url>` is the command for that.
- OYO did not navigate to a Goa results page under the scripted plan. The live search box is not a plain input; a model-driven run can replan after the first attempt. That replanning was not executed.
- No live site in this pass presented a cookie banner, a captcha, a login form, or a checkout button, so those branches were not observed on a public site. The payment stop was checked on the local fixture and in unit tests. Checkout was not opened on a real store, on purpose.
- The Docker image was not built in this environment. `render.yaml` was not deployed.
- Anthropic was not called.

## Known limitations

- Desktop only. No accessibility report.
- Service workers are blocked so a page cannot fetch around the request guard.
- DNS is checked before each request. Chromium resolves names again itself, so DNS rebinding is still a residual risk. Do not point this at a network you need to protect.
- Render's free instance is short on memory. `render.yaml` sets `USE_CASE_CONCURRENCY=1`. Its disk is ephemeral across deploys.
- Cost figures are list prices. The Gemini free tier is $0 until the quota runs out.

## Next steps

1. Run `npm run audit` on OYO, an e-commerce site, and a SaaS site with a Gemini key. Record time, tokens, and whether the findings are specific.
2. If OYO's search widget needs a second action after the first type, that will show up in the journey log and the prompts can be tuned.
3. Deploy the Dockerfile only if the free instance can actually launch Chromium. If it is killed, run it locally or on a larger instance.
