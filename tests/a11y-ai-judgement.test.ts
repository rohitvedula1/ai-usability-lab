import { test } from "node:test";
import assert from "node:assert/strict";
import { looksLikePoorAlt, runAiJudgement } from "../lib/a11y/ai-judgement.ts";
import { assembleAccessibilityReport } from "../lib/a11y/assemble.ts";
import type { PageSnapshot } from "../lib/a11y/checks.ts";
import type { LLMProvider } from "../lib/llm.ts";

const snapshots: PageSnapshot[] = [
  {
    url: "https://example.com/",
    links: [{ href: "https://example.com/sale", text: "click here", selector: "a.sale", html: "<a>click here</a>", context: "Spring sale" }],
    inputs: [],
    groups: [],
    ids: [],
    tables: [],
    images: [
      { src: "https://example.com/hero-banner.jpg", alt: "hero-banner.jpg", nearbyText: "", selector: "img.hero", html: "<img alt=hero-banner.jpg>" },
      { src: "https://example.com/team.jpg", alt: "The support team in the Pune office", nearbyText: "Meet the team", selector: "img.team", html: "<img>" },
    ],
  },
];

test("filename and generic alt text look poor to the heuristic", () => {
  assert.equal(looksLikePoorAlt(snapshots[0].images[0]), true);
  assert.equal(looksLikePoorAlt(snapshots[0].images[1]), false);
});

test("AI judgement is skipped when GEMINI_API_KEY is not set", async () => {
  const result = await runAiJudgement({ snapshots, apiKey: "" });
  assert.equal(result.status, "skipped");
  assert.match(result.reason, /GEMINI_API_KEY is not set/);
  assert.equal(result.items.length, 0);
});

test("mocked Gemini responses become alt-text and link-purpose judgements", async () => {
  const client: Pick<LLMProvider, "structured"> = {
    async structured(call) {
      const parsed = call.schema.parse({
        items: [
          { id: "img-1", verdict: "poor", reason: "Alt text is the file name." },
          { id: "img-2", verdict: "meaningful", reason: "Alt names the people and place." },
          { id: "lnk-3", verdict: "poor", reason: "click here does not name the sale page." },
        ],
      });
      return {
        data: parsed,
        usage: { step: call.step, model: "mock", inputTokens: 1, outputTokens: 1, latencyMs: 1 },
      };
    },
  };
  const result = await runAiJudgement({ snapshots, client, apiKey: "test-key" });
  assert.equal(result.status, "evaluated");
  assert.equal(result.items.filter((i) => i.verdict === "poor").length, 2);

  const report = assembleAccessibilityReport({
    targetUrl: "https://example.com/",
    axeVersion: "4.14.1",
    pages: [
      {
        url: "https://example.com/",
        viewport: "desktop",
        violations: [],
        incomplete: [],
        passes: [{ id: "document-title", impact: "serious", tags: ["wcag2a", "wcag242"], nodes: [{}] }],
        inapplicable: [],
      },
    ],
    aiJudgement: result,
  });
  assert.ok(report.findings.some((f) => f.ruleId === "ai-alt-text-quality"));
  assert.ok(report.findings.some((f) => f.ruleId === "ai-link-purpose"));
  assert.equal(report.aiJudgement.status, "evaluated");
});

test("a model error marks AI judgement as not evaluated instead of failing the audit", async () => {
  const client: Pick<LLMProvider, "structured"> = {
    async structured() {
      throw new Error("quota");
    },
  };
  const result = await runAiJudgement({ snapshots, client, apiKey: "test-key" });
  assert.equal(result.status, "not evaluated");
  assert.match(result.reason, /quota/);
});
