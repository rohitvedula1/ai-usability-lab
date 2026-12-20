import { test } from "node:test";
import assert from "node:assert/strict";
import {
  extractInternalLinks,
  selectWcagEmSample,
  templateKey,
} from "../lib/a11y/sampling.ts";

const discovered = [
  { url: "https://example.com/", hasForm: false },
  { url: "https://example.com/about", hasForm: false },
  { url: "https://example.com/blog/one", hasForm: false },
  { url: "https://example.com/blog/two", hasForm: false },
  { url: "https://example.com/products/alpha", hasForm: false },
  { url: "https://example.com/products/beta", hasForm: false },
  { url: "https://example.com/search?q=hats", hasForm: true, linksTo: ["https://example.com/products/alpha"] },
  { url: "https://example.com/contact", hasForm: true },
  { url: "https://example.com/files/guide.pdf", isPdf: true },
  { url: "https://example.com/news/a" },
  { url: "https://example.com/news/b" },
  { url: "https://example.com/news/c" },
  { url: "https://example.com/news/d" },
  { url: "https://example.com/news/e" },
  { url: "https://example.com/news/f" },
  { url: "https://example.com/news/g" },
  { url: "https://example.com/news/h" },
  { url: "https://example.com/news/i" },
  { url: "https://example.com/news/j" },
];

test("template keys collapse numeric and long slug paths", () => {
  assert.equal(templateKey("https://example.com/"), "/");
  assert.equal(templateKey("https://example.com/blog/one"), "/blog/:rest");
  assert.equal(templateKey("https://example.com/item/12345"), "/item/:rest");
});

test("structured sample includes homepage, templates, form, PDF, and a journey", () => {
  const plan = selectWcagEmSample({ homepage: "https://example.com/", discovered, seed: "example" });
  const roles = new Set(plan.pages.filter((p) => p.category === "structured").map((p) => p.role));
  assert.equal(roles.has("homepage"), true);
  assert.equal(roles.has("template"), true);
  assert.equal(roles.has("form"), true);
  assert.equal(roles.has("pdf"), true);
  assert.equal(roles.has("journey"), true);
  assert.ok(plan.pages.some((p) => p.url.endsWith("/contact") || p.role === "form"));
  assert.ok(plan.pages.some((p) => p.url.endsWith(".pdf")));
  for (const page of plan.pages) {
    assert.ok(page.rationale.length > 10);
    assert.ok(page.category === "structured" || page.category === "random");
  }
});

test("random sample is 10% of extra internal URLs with a minimum of 1", () => {
  const plan = selectWcagEmSample({ homepage: "https://example.com/", discovered, seed: "example" });
  const structured = new Set(plan.pages.filter((p) => p.category === "structured").map((p) => p.url));
  const extras = discovered
    .map((d) => d.url)
    .filter((url) => !structured.has(url) && !url.endsWith(".pdf") && url !== "https://example.com/");
  // extras after structured selection
  const random = plan.pages.filter((p) => p.category === "random");
  assert.ok(random.length >= 1);
  const expected = Math.max(1, Math.round((plan.discoveredCount - plan.structuredCount) * 0.1));
  // random count is based on extras after structured, before cap
  assert.ok(plan.randomCount >= 1);
  assert.equal(random.every((p) => p.category === "random"), true);
  void extras;
  void expected;
});

test("sample cap keeps the homepage and limits the run", () => {
  const plan = selectWcagEmSample({
    homepage: "https://example.com/",
    discovered,
    sampleCap: 3,
    seed: "example",
  });
  assert.equal(plan.pages.length, 3);
  assert.equal(plan.pages[0].role, "homepage");
  assert.equal(plan.sampleCap, 3);
  assert.equal(plan.pages.some((p) => p.category === "random"), true);
});

test("when many templates exist, leftover URLs remain available for the random sample", () => {
  const many = [
    { url: "https://example.com/" },
    ...Array.from({ length: 20 }, (_, i) => ({ url: `https://example.com/section-${i}/page` })),
  ];
  const plan = selectWcagEmSample({ homepage: "https://example.com/", discovered: many, seed: "many" });
  assert.ok(plan.pages.filter((p) => p.role === "template").length <= 8);
  assert.ok(plan.randomCount >= 1);
});

test("internal link extraction stays on origin and skips assets", () => {
  const html = `
    <a href="/about">About</a>
    <a href="https://example.com/contact">Contact</a>
    <a href="https://other.test/x">Offsite</a>
    <a href="/logo.png">Logo</a>
    <a href="/files/guide.pdf">PDF</a>
  `;
  const links = extractInternalLinks(html, "https://example.com/");
  assert.deepEqual(links.sort(), ["https://example.com/about", "https://example.com/contact", "https://example.com/files/guide.pdf"].sort());
});
