import { test } from "node:test";
import assert from "node:assert/strict";
import { completionSupported, isAgentProblem, isAgentSideFinding } from "../lib/evidence.ts";
import { actionKey, pageFingerprint, repeatRejection } from "../lib/progress.ts";
import { geminiResponseSchema } from "../lib/json-schema.ts";
import { DiscoveryOutput } from "../lib/schemas.ts";

test("completion needs a new url, results, or a genuinely different screen", () => {
  const home = {
    startUrl: "https://www.bookswagon.com/",
    endUrl: "https://www.bookswagon.com/",
    startTitle: "Buy Books Online",
    endTitle: "Buy Books Online",
    startText: "Search for books by title author",
    endText: "Search for books by title author",
  };
  assert.equal(completionSupported(home), false);
  assert.equal(completionSupported({ ...home, endUrl: "https://www.bookswagon.com/search-books/notebook" }), true);
  assert.equal(
    completionSupported({
      ...home,
      endTitle: "notebook - Books",
      endText: "Showing 24 results for notebook hardcover paperback fiction ".repeat(8),
    }),
    true,
  );
});

test("timeouts and agent loops are not site findings", () => {
  assert.equal(isAgentProblem("locator.click: Timeout 8000ms exceeded"), true);
  assert.equal(isAgentProblem("That control was no longer on the page."), true);
  assert.equal(isAgentProblem("HTTP 404"), false);
  assert.equal(
    isAgentSideFinding({
      title: "Click timeout on product list item",
      observation: "The click timed out after 8s on a stale target.",
    }),
    true,
  );
  assert.equal(
    isAgentSideFinding({
      title: "Search loop or step redundancy",
      observation: "The same city link and Search were clicked again.",
    }),
    true,
  );
  assert.equal(
    isAgentSideFinding({
      title: "City shortcuts do not fill the search box",
      observation: "Clicking Bangalore leaves the destination empty and the page says to select a destination, with no hint of how.",
    }),
    false,
  );
});

test("a repeated action from the same page state is rejected", () => {
  const home = pageFingerprint({ url: "https://www.oyorooms.com/", title: "OYO", bodyText: "Where to?" });
  const errored = pageFingerprint({
    url: "https://www.oyorooms.com/",
    title: "OYO",
    bodyText: "Please select a destination from the list",
  });
  const key = actionKey({ type: "click", targetId: "e4", label: "Search" });
  assert.equal(repeatRejection([], key, home), null);
  const tried = [{ key, before: home, after: errored }];
  assert.match(repeatRejection(tried, key, errored) || "", /different control/);
  assert.equal(repeatRejection(tried, actionKey({ type: "type", targetId: "e9", text: "Bangalore", label: "Where to?" }), errored), null);
});

test("gemini schema for discovery is an object and has no $schema wrapper", () => {
  const schema = geminiResponseSchema(DiscoveryOutput);
  assert.ok(schema);
  assert.equal(schema.$schema, undefined);
  assert.equal(schema.type, "object");
  assert.ok(schema.properties);
});
