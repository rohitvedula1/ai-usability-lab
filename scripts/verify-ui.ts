// Exercises the report UI against a saved run. The dev server must already be up.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const base = process.env.APP_URL || "http://localhost:3000";
const id = "a1b2c3d4e5f60789";
const jpeg = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCwAA//2Q==",
  "base64",
);

const report = {
  targetUrl: "https://www.example.com",
  finalUrl: "https://www.example.com/",
  generatedAt: "2026-12-09T12:00:00.000Z",
  model: "fixture",
  durationMs: 12000,
  viewport: "1440x900",
  locale: "en-IN",
  timezone: "Asia/Kolkata",
  userAgent: "fixture",
  product: {
    name: "Example Stay",
    category: "Travel",
    value_proposition: "Find a place to stay.",
    likely_business_model: "Commission",
    core_flows: ["Search", "Open a listing"],
    unknowns: [],
  },
  personas: [
    {
      id: "p1",
      name: "Rahul",
      label: "First-time leisure traveller",
      context: "Rahul, an Indian citizen in Hyderabad, is planning a 2-night Goa trip. He has never used this site, heard about it from a friend, and landed from a Google search.",
      primary_goal: "Find a stay in Goa for two nights.",
      needs: ["Clear prices"],
      evidence: ["The homepage asks where the guest is going."],
      assumptions: ["He is booking for himself."],
      confidence: "medium",
    },
  ],
  useCases: [
    {
      id: "p1u1",
      persona_id: "p1",
      title: "Search for a stay in Goa",
      scenario: "Rahul searches for stays in Goa for the coming weekend.",
      start_state: "Logged out, on the homepage.",
      expected_outcome: "A list of Goa stays.",
      success_criteria: "Results mention Goa.",
      task_hints: ["search Goa"],
      status: "stopped_at_boundary",
      statusNotes: "Reached checkout and stopped before payment.",
      visitedUrl: "https://www.example.com/checkout",
      worstSeverity: 3,
      steps: [
        {
          index: 1,
          action: "type",
          target: "Search",
          note: 'Typed "Goa".',
          url: "https://www.example.com/",
          screenshotId: "S1",
          problem: null,
        },
        {
          index: 2,
          action: "click",
          target: "Checkout",
          note: "Stopped at the payment boundary.",
          url: "https://www.example.com/checkout",
          screenshotId: "S1",
          problem: "Stopped at boundary",
        },
      ],
    },
  ],
  score: {
    value: 2.4,
    band: "Minor",
    explanation: "Scale: 1 cosmetic, 2 minor, 3 moderate friction, 4 critical, 5 blocker. Rubric ux-score-v0.2.",
    rubric: "ux-score-v0.2",
    applicable: true,
  },
  strengths: [{ title: "Search is on the homepage", detail: "The destination field is visible.", screenshot_id: "S1" }],
  findings: [
    {
      id: "F1",
      title: "Dates are easy to miss",
      persona_id: "p1",
      use_case_id: "p1u1",
      screenshot_id: "S1",
      page_url: "https://www.example.com/",
      evidence_type: "observed",
      observation: "The date control is below the fold in the screenshot.",
      heuristic: "H6 Recognition rather than recall",
      why_it_matters: "Rahul can search the wrong dates.",
      recommendation: "Show the dates next to the destination.",
      severity: 3,
      confidence: "medium",
    },
  ],
  limitations: ["Fixture report used to exercise the UI."],
  screenshots: [{ id: "S1", file: "S1.jpg", url: "https://www.example.com/", label: "Search results", loadMs: 800 }],
  usage: { inputTokens: 10, outputTokens: 5, estimatedCostUsd: 0, priceNote: "Fixture.", calls: [] },
};

const rec = {
  id,
  url: "https://www.example.com",
  step: "completed",
  stepLog: [{ step: "completed", at: Date.now() }],
  startedAt: Date.now() - 12000,
  report,
};

const dir = path.join(process.cwd(), ".data", "runs", id);
await mkdir(dir, { recursive: true });
await writeFile(path.join(dir, "run.json"), JSON.stringify(rec, null, 2));
await writeFile(path.join(dir, "S1.jpg"), jpeg);

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const problems: string[] = [];
try {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByLabel("Website address").fill("http://127.0.0.1");
  await Promise.all([
    page.waitForResponse((response) => response.url().includes("/api/runs") && response.request().method() === "POST", { timeout: 15000 }),
    page.getByRole("button", { name: "Run Usability Test" }).click(),
  ]);
  const alert = page.locator("p[role=alert]");
  await alert.waitFor({ timeout: 10000 });
  const alertText = await alert.innerText();
  if (!/private|internal/i.test(alertText)) problems.push(`private-url alert was: ${alertText}`);

  await page.goto(`${base}/?run=${id}`);
  await page.getByRole("heading", { name: "Usability Report: Example Stay" }).waitFor({ timeout: 10000 });
  const body = await page.locator("body").innerText();
  for (const expected of [
    "Rahul",
    "Hyderabad",
    "Stopped at boundary",
    "Typed \"Goa\"",
    "Severity 3",
    "1.",
    "cosmetic",
    "ux-score-v0.2",
    "Accurate and useful?",
  ]) {
    if (!body.includes(expected)) problems.push(`missing text: ${expected}`);
  }
  const shot = page.getByRole("img", { name: /Search results/ }).first();
  const shotResponse = await page.request.get(`${base}/api/runs/${id}/shots/S1.jpg`);
  if (shotResponse.status() !== 200) problems.push(`screenshot status ${shotResponse.status()}`);
  if (!(await shot.count())) problems.push("screenshot image not in the report");

  const yes = page.getByRole("button", { name: "👍 Yes" });
  await yes.click();
  if ((await yes.getAttribute("aria-pressed")) !== "true") problems.push("thumbs up did not press");
  await yes.click();
  if ((await yes.getAttribute("aria-pressed")) !== "false") problems.push("thumbs up did not clear");

  await page.setViewportSize({ width: 390, height: 800 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
  if (overflow) problems.push("mobile viewport overflows horizontally");

  const missing = await page.request.get(`${base}/api/runs/0123456789abcdef`);
  if (missing.status() !== 404) problems.push(`missing run status ${missing.status()}`);
} catch (error) {
  problems.push((error as Error).message.split("\n")[0]);
} finally {
  await browser.close();
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("UI checks passed: private-url error, report content, screenshot, feedback toggle, mobile width, missing run.");
