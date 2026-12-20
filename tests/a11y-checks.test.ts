import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkDuplicateIds,
  checkFieldGrouping,
  checkLinkText,
  checkPlaceholderLabels,
  checkTableHeaders,
  type PageSnapshot,
} from "../lib/a11y/checks.ts";
import { analyzeKeyboardTrace } from "../lib/a11y/keyboard.ts";

function snapshot(partial: Partial<PageSnapshot>): PageSnapshot {
  return {
    url: "https://example.com/",
    links: [],
    inputs: [],
    groups: [],
    ids: [],
    tables: [],
    images: [],
    ...partial,
  };
}

test("non-descriptive and identical link text are detected", () => {
  const result = checkLinkText(
    snapshot({
      links: [
        { href: "https://example.com/a", text: "click here", selector: "a.one", html: "<a>click here</a>", context: "" },
        { href: "https://example.com/b", text: "Read more", selector: "a.two", html: "<a>Read more</a>", context: "" },
        { href: "https://example.com/x", text: "Pricing", selector: "a.three", html: "<a>Pricing</a>", context: "" },
        { href: "https://example.com/y", text: "Pricing", selector: "a.four", html: "<a>Pricing</a>", context: "" },
        { href: "https://example.com/about", text: "About the team", selector: "a.five", html: "<a>About the team</a>", context: "" },
      ],
    }),
  );
  assert.equal(result.passed, false);
  assert.ok((result.failures ?? []).some((f) => /click here/i.test(f.detail)));
  assert.ok((result.failures ?? []).some((f) => /different destinations/i.test(f.detail)));
});

test("placeholder-only inputs fail when no programmatic label exists", () => {
  const result = checkPlaceholderLabels(
    snapshot({
      inputs: [
        { type: "text", id: "", name: "q", placeholder: "Search", labelled: false, selector: "input.q", html: "<input placeholder=Search>" },
        { type: "email", id: "email", name: "email", placeholder: "Email", labelled: true, selector: "#email", html: "<input id=email>" },
      ],
    }),
  );
  assert.equal(result.passed, false);
  assert.equal(result.failures?.length, 1);
});

test("related radios without a fieldset or grouping role fail", () => {
  const result = checkFieldGrouping(
    snapshot({
      groups: [
        { type: "radio", name: "plan", count: 3, grouped: false, selector: "input.plan", html: "<input type=radio name=plan>" },
        { type: "checkbox", name: "topping", count: 2, grouped: true, selector: "input.top", html: "<input type=checkbox name=topping>" },
      ],
    }),
  );
  assert.equal(result.passed, false);
  assert.match(result.failures?.[0].detail ?? "", /plan/);
});

test("duplicate IDs on referenced or interactive elements fail", () => {
  const result = checkDuplicateIds(
    snapshot({
      ids: [
        { id: "email", count: 2, referenced: true, interactive: true, selector: "#email", html: "<input id=email>" },
        { id: "note", count: 2, referenced: false, interactive: false, selector: "#note", html: "<div id=note>" },
      ],
    }),
  );
  assert.equal(result.passed, false);
  assert.equal(result.failures?.length, 1);
});

test("data tables without headers or associations fail", () => {
  const missing = checkTableHeaders(
    snapshot({
      tables: [{ dataLike: true, headerCells: 0, scopedHeaders: 0, associatedCells: 0, selector: "table.data", html: "<table>" }],
    }),
  );
  assert.equal(missing.passed, false);
  const ok = checkTableHeaders(
    snapshot({
      tables: [{ dataLike: true, headerCells: 3, scopedHeaders: 3, associatedCells: 0, selector: "table.ok", html: "<table>" }],
    }),
  );
  assert.equal(ok.passed, true);
});

test("keyboard analysis flags traps, unreachable widgets, and broken tab order", () => {
  const trapped = analyzeKeyboardTrace({
    url: "https://example.com/",
    widgets: [],
    focusableCount: 4,
    stops: [
      { selector: "#trap", tag: "button", role: "", name: "Open", tabIndex: 0, domIndex: 1 },
      { selector: "#trap", tag: "button", role: "", name: "Open", tabIndex: 0, domIndex: 1 },
      { selector: "#trap", tag: "button", role: "", name: "Open", tabIndex: 0, domIndex: 1 },
    ],
  });
  assert.equal(trapped.find((c) => c.id === "keyboard-trap")?.passed, false);

  const single = analyzeKeyboardTrace({
    url: "https://example.com/",
    widgets: [],
    focusableCount: 1,
    stops: Array.from({ length: 8 }, () => ({
      selector: "html > body > a",
      tag: "a",
      role: "",
      name: "Learn more",
      tabIndex: 0,
      domIndex: 0,
    })),
  });
  assert.equal(single.find((c) => c.id === "keyboard-trap")?.passed, true);

  const unreachable = analyzeKeyboardTrace({
    url: "https://example.com/",
    widgets: [{ selector: "#tab-2", role: "tab", name: "Billing", visible: true, tabIndex: 0 }],
    stops: [{ selector: "#home", tag: "a", role: "", name: "Home", tabIndex: 0, domIndex: 0 }],
  });
  assert.equal(unreachable.find((c) => c.id === "keyboard-unreachable")?.passed, false);

  const roving = analyzeKeyboardTrace({
    url: "https://example.com/",
    widgets: [
      { selector: "#tablist", role: "tablist", name: "Plans", visible: true, tabIndex: 0 },
      { selector: "#tab-1", role: "tab", name: "Monthly", visible: true, tabIndex: 0 },
      { selector: "#tab-2", role: "tab", name: "Yearly", visible: true, tabIndex: -1 },
    ],
    stops: [{ selector: "#tab-1", tag: "button", role: "tab", name: "Monthly", tabIndex: 0, domIndex: 1 }],
  });
  assert.equal(roving.find((c) => c.id === "keyboard-unreachable")?.passed, true);

  const order = analyzeKeyboardTrace({
    url: "https://example.com/",
    widgets: [],
    stops: [
      { selector: "#late", tag: "button", role: "", name: "Late", tabIndex: 2, domIndex: 8 },
      { selector: "#early", tag: "a", role: "", name: "Early", tabIndex: 0, domIndex: 1 },
    ],
  });
  assert.equal(order.find((c) => c.id === "keyboard-tab-order")?.passed, false);

  const unknown = analyzeKeyboardTrace({
    url: "https://example.com/",
    widgets: [],
    stops: [
      { selector: "#known", tag: "a", role: "", name: "Home", tabIndex: 0, domIndex: 4 },
      { selector: "#custom", tag: "div", role: "button", name: "Open", tabIndex: 0, domIndex: -1 },
    ],
  });
  assert.equal(unknown.find((c) => c.id === "keyboard-tab-order")?.passed, true);
});
