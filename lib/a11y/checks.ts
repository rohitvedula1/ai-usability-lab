import type { AxeImpact, ScriptedCheckResult, ScriptedFailure } from "./types.ts";

export interface SnapshotLink {
  href: string;
  text: string;
  selector: string;
  html: string;
  context: string;
}

export interface SnapshotInput {
  type: string;
  id: string;
  name: string;
  placeholder: string;
  labelled: boolean;
  selector: string;
  html: string;
}

export interface SnapshotGroup {
  type: string;
  name: string;
  count: number;
  grouped: boolean;
  selector: string;
  html: string;
}

export interface SnapshotId {
  id: string;
  count: number;
  referenced: boolean;
  interactive: boolean;
  selector: string;
  html: string;
}

export interface SnapshotTable {
  dataLike: boolean;
  headerCells: number;
  scopedHeaders: number;
  associatedCells: number;
  selector: string;
  html: string;
}

export interface SnapshotImage {
  src: string;
  alt: string | null;
  nearbyText: string;
  selector: string;
  html: string;
}

export interface PageSnapshot {
  url: string;
  links: SnapshotLink[];
  inputs: SnapshotInput[];
  groups: SnapshotGroup[];
  ids: SnapshotId[];
  tables: SnapshotTable[];
  images: SnapshotImage[];
}

export const NONDESCRIPTIVE_LINK_TEXT = new Set([
  "click here",
  "click",
  "here",
  "read more",
  "more",
  "learn more",
  "details",
  "continue",
  "go",
  "link",
  "this",
  "info",
  "more info",
  "more information",
  "see more",
  "view",
  "view more",
]);

function result(
  id: string,
  criterionIds: string[],
  url: string,
  failures: ScriptedFailure[],
  tested: number,
  passDetail: string,
  failDetail: string,
  impact: AxeImpact,
): ScriptedCheckResult {
  return {
    id,
    criterionIds,
    passed: failures.length === 0,
    detail: failures.length === 0 ? passDetail : `${failDetail} ${failures.length} instance(s).`,
    url,
    impact,
    failures,
    elementsTested: Math.max(tested, 1),
    elementsFailed: failures.length,
  };
}

function normText(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

export function checkLinkText(snapshot: PageSnapshot): ScriptedCheckResult {
  const failures: ScriptedFailure[] = [];
  const byText = new Map<string, SnapshotLink[]>();
  for (const link of snapshot.links) {
    const text = normText(link.text);
    if (!text) continue;
    const list = byText.get(text) ?? [];
    list.push(link);
    byText.set(text, list);
    if (NONDESCRIPTIVE_LINK_TEXT.has(text)) {
      failures.push({
        selector: link.selector,
        html: link.html,
        detail: `Link text “${link.text.trim()}” does not describe the destination.`,
      });
    }
  }
  for (const [text, links] of byText) {
    const hrefs = new Set(links.map((l) => l.href));
    if (hrefs.size < 2) continue;
    if (NONDESCRIPTIVE_LINK_TEXT.has(text)) continue;
    for (const link of links) {
      failures.push({
        selector: link.selector,
        html: link.html,
        detail: `Identical link text “${link.text.trim()}” points to different destinations.`,
      });
    }
  }
  return result(
    "link-text",
    ["2.4.4"],
    snapshot.url,
    failures,
    snapshot.links.length,
    "Sampled links used descriptive text, and identical names did not point at different destinations.",
    "Non-descriptive or ambiguous link text was found.",
    "serious",
  );
}

export function checkPlaceholderLabels(snapshot: PageSnapshot): ScriptedCheckResult {
  const candidates = snapshot.inputs.filter((input) => !["hidden", "submit", "button", "reset", "image"].includes(input.type));
  const failures = candidates
    .filter((input) => input.placeholder.trim() && !input.labelled)
    .map((input) => ({
      selector: input.selector,
      html: input.html,
      detail: "This field uses a placeholder as its only visible name and has no programmatic label.",
    }));
  return result(
    "placeholder-label",
    ["3.3.2", "4.1.2"],
    snapshot.url,
    failures,
    candidates.length,
    "Form fields that used a placeholder also had a programmatic label or accessible name.",
    "Placeholder-only form fields were found.",
    "critical",
  );
}

export function checkFieldGrouping(snapshot: PageSnapshot): ScriptedCheckResult {
  const related = snapshot.groups.filter((g) => g.count >= 2);
  const failures = related
    .filter((g) => !g.grouped)
    .map((g) => ({
      selector: g.selector,
      html: g.html,
      detail: `Related ${g.type} controls named “${g.name}” are not grouped with fieldset/legend or role=group/radiogroup.`,
    }));
  return result(
    "field-grouping",
    ["1.3.1", "3.3.2"],
    snapshot.url,
    failures,
    related.length,
    "Related radio and checkbox groups were wrapped in a fieldset, legend, or grouping role.",
    "Related form controls were missing a group.",
    "moderate",
  );
}

export function checkDuplicateIds(snapshot: PageSnapshot): ScriptedCheckResult {
  const relevant = snapshot.ids.filter((row) => row.count > 1 && (row.referenced || row.interactive));
  const failures = relevant.map((row) => ({
    selector: row.selector,
    html: row.html,
    detail: `ID “${row.id}” is duplicated and is used by an accessibility attribute or an interactive element.`,
  }));
  return result(
    "duplicate-id",
    ["4.1.2", "1.3.1"],
    snapshot.url,
    failures,
    snapshot.ids.length,
    "No duplicated IDs were referenced by accessibility attributes or interactive elements.",
    "Duplicate IDs were found.",
    "serious",
  );
}

export function checkTableHeaders(snapshot: PageSnapshot): ScriptedCheckResult {
  const tables = snapshot.tables.filter((t) => t.dataLike);
  const failures = tables
    .filter((t) => t.headerCells === 0 || (t.scopedHeaders === 0 && t.associatedCells === 0))
    .map((t) => ({
      selector: t.selector,
      html: t.html,
      detail:
        t.headerCells === 0
          ? "This data table has no <th> header cells."
          : "This data table has header cells without scope or header associations.",
    }));
  return result(
    "table-headers",
    ["1.3.1"],
    snapshot.url,
    failures,
    tables.length,
    "Data tables exposed header cells with scope or header associations.",
    "Data tables were missing proper headers.",
    "serious",
  );
}

export function runDetectionChecks(snapshot: PageSnapshot): ScriptedCheckResult[] {
  return [
    checkLinkText(snapshot),
    checkPlaceholderLabels(snapshot),
    checkFieldGrouping(snapshot),
    checkDuplicateIds(snapshot),
    checkTableHeaders(snapshot),
  ];
}

/** Collect a snapshot from a live document. Runs inside the browser. */
export function collectPageSnapshotScript(): string {
  return `(() => {
    const cssPath = (el) => {
      if (!(el instanceof Element)) return "";
      if (el.id) return "#" + CSS.escape(el.id);
      const parts = [];
      let node = el;
      while (node && node.nodeType === 1 && parts.length < 4) {
        let part = node.tagName.toLowerCase();
        const parent = node.parentElement;
        if (parent) {
          const same = [...parent.children].filter((c) => c.tagName === node.tagName);
          if (same.length > 1) part += ":nth-of-type(" + (same.indexOf(node) + 1) + ")";
        }
        parts.unshift(part);
        node = parent;
      }
      return parts.join(" > ");
    };
    const visibleText = (el) => (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim();
    const labelled = (el) => {
      if (el.getAttribute("aria-label")?.trim()) return true;
      const labelledBy = el.getAttribute("aria-labelledby");
      if (labelledBy && labelledBy.split(/\\s+/).some((id) => document.getElementById(id))) return true;
      if (el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]')) return true;
      if (el.closest("label")) return true;
      return false;
    };
    const links = [...document.querySelectorAll("a[href]")].slice(0, 80).map((a) => ({
      href: a.href,
      text: visibleText(a) || a.getAttribute("aria-label") || a.getAttribute("title") || "",
      selector: cssPath(a),
      html: a.outerHTML.slice(0, 240),
      context: (a.closest("p, li, td, article, section")?.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 180),
    }));
    const inputs = [...document.querySelectorAll("input, textarea, select")].slice(0, 60).map((el) => ({
      type: (el.getAttribute("type") || el.tagName.toLowerCase()).toLowerCase(),
      id: el.id || "",
      name: el.getAttribute("name") || "",
      placeholder: el.getAttribute("placeholder") || "",
      labelled: labelled(el),
      selector: cssPath(el),
      html: el.outerHTML.slice(0, 240),
    }));
    const groupMap = new Map();
    for (const el of document.querySelectorAll("input[type=radio], input[type=checkbox]")) {
      const name = el.getAttribute("name") || "";
      if (!name) continue;
      const type = (el.getAttribute("type") || "checkbox").toLowerCase();
      const key = type + ":" + name;
      const row = groupMap.get(key) || { type, name, count: 0, grouped: false, selector: cssPath(el), html: el.outerHTML.slice(0, 240) };
      row.count += 1;
      const group = el.closest("fieldset, [role=group], [role=radiogroup]");
      if (group) {
        const legend = group.querySelector("legend");
        const named = group.getAttribute("aria-label") || group.getAttribute("aria-labelledby") || (legend && visibleText(legend));
        if (named) row.grouped = true;
      }
      groupMap.set(key, row);
    }
    const idCounts = new Map();
    for (const el of document.querySelectorAll("[id]")) {
      const id = el.id;
      if (!id) continue;
      idCounts.set(id, (idCounts.get(id) || 0) + 1);
    }
    const referenced = new Set();
    for (const el of document.querySelectorAll("[for], [headers], [aria-labelledby], [aria-describedby], [aria-controls], [aria-owns], [aria-activedescendant]")) {
      for (const attr of ["for", "headers", "aria-labelledby", "aria-describedby", "aria-controls", "aria-owns", "aria-activedescendant"]) {
        const value = el.getAttribute(attr);
        if (!value) continue;
        for (const id of value.split(/\\s+/)) if (id) referenced.add(id);
      }
    }
    const ids = [...idCounts.entries()].map(([id, count]) => {
      const el = document.getElementById(id);
      const interactive = Boolean(el && el.matches("a, button, input, select, textarea, [tabindex], [role=button], [role=link]"));
      return { id, count, referenced: referenced.has(id), interactive, selector: el ? cssPath(el) : "#" + id, html: el ? el.outerHTML.slice(0, 240) : "" };
    });
    const tables = [...document.querySelectorAll("table")].slice(0, 20).map((table) => {
      const rows = table.querySelectorAll("tr").length;
      const cells = table.querySelectorAll("td, th").length;
      const headerCells = table.querySelectorAll("th").length;
      const scopedHeaders = table.querySelectorAll("th[scope]").length;
      const associatedCells = table.querySelectorAll("td[headers], th[headers]").length;
      const presentation = table.getAttribute("role") === "presentation" || table.getAttribute("role") === "none";
      return {
        dataLike: !presentation && rows >= 2 && cells >= 4,
        headerCells,
        scopedHeaders,
        associatedCells,
        selector: cssPath(table),
        html: table.outerHTML.slice(0, 240),
      };
    });
    const images = [...document.querySelectorAll("img")].slice(0, 40).map((img) => ({
      src: img.currentSrc || img.src || "",
      alt: img.getAttribute("alt"),
      nearbyText: (img.closest("figure, p, li, article, a")?.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 180),
      selector: cssPath(img),
      html: img.outerHTML.slice(0, 240),
    }));
    return { url: location.href, links, inputs, groups: [...groupMap.values()], ids, tables, images };
  })()`;
}
