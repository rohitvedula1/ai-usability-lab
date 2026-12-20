import { failResult } from "./scripted-result.ts";
import type { ScriptedCheckResult, ScriptedFailure } from "./types.ts";

export interface HeadingSample {
  tag: string;
  text: string;
  selector: string;
  html: string;
}

export interface LabelSample {
  text: string;
  selector: string;
  html: string;
  formId: string;
}

const GENERIC = new Set([
  "heading",
  "title",
  "label",
  "input",
  "field",
  "text",
  "untitled",
  "click here",
  "click",
  "here",
  "n/a",
  "na",
  "none",
  "test",
  "lorem",
  "placeholder",
]);

export function normalizeLabel(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

export function isNonDescriptiveName(value: string): boolean {
  const text = normalizeLabel(value);
  if (!text) return true;
  if (GENERIC.has(text)) return true;
  if (/^[\p{P}\p{S}]+$/u.test(text)) return true;
  return false;
}

export function checkHeadingsAndLabels(input: {
  url: string;
  headings: HeadingSample[];
  labels: LabelSample[];
}): ScriptedCheckResult {
  const failures: ScriptedFailure[] = [];
  for (const heading of input.headings) {
    if (isNonDescriptiveName(heading.text)) {
      failures.push({
        selector: heading.selector,
        html: heading.html,
        detail: heading.text.trim()
          ? `Heading “${heading.text.trim()}” is empty of descriptive content or is a generic placeholder.`
          : "Heading is empty.",
      });
    }
  }

  const byForm = new Map<string, LabelSample[]>();
  for (const label of input.labels) {
    if (isNonDescriptiveName(label.text)) {
      failures.push({
        selector: label.selector,
        html: label.html,
        detail: label.text.trim()
          ? `Form label “${label.text.trim()}” is a generic placeholder or punctuation only.`
          : "Form control has an empty label.",
      });
    }
    const key = label.formId || "(page)";
    const list = byForm.get(key) ?? [];
    list.push(label);
    byForm.set(key, list);
  }

  for (const labels of byForm.values()) {
    const groups = new Map<string, LabelSample[]>();
    for (const label of labels) {
      const text = normalizeLabel(label.text);
      if (!text || isNonDescriptiveName(text)) continue;
      const list = groups.get(text) ?? [];
      list.push(label);
      groups.set(text, list);
    }
    for (const [text, group] of groups) {
      if (group.length < 2) continue;
      for (const label of group) {
        failures.push({
          selector: label.selector,
          html: label.html,
          detail: `Form label “${text}” is duplicated on the same form, so the controls are ambiguous.`,
        });
      }
    }
  }

  return failResult(
    "headings-labels",
    ["2.4.6"],
    input.url,
    failures,
    input.headings.length + input.labels.length,
    "Sampled headings and form labels were present, descriptive, and unique within each form.",
    "Empty, generic, or ambiguous headings or labels were found.",
    "moderate",
  );
}

export function collectHeadingsAndLabelsScript(): string {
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
    const visible = (el) => {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
      return el.getClientRects().length > 0;
    };
    const nameOf = (el) => {
      const labelledBy = el.getAttribute("aria-labelledby");
      if (labelledBy) {
        const text = labelledBy.split(/\\s+/).map((id) => document.getElementById(id)?.innerText || "").join(" ").trim();
        if (text) return text;
      }
      const aria = (el.getAttribute("aria-label") || "").trim();
      if (aria) return aria;
      if (el.id) {
        const lab = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lab) return (lab.innerText || "").replace(/\\s+/g, " ").trim();
      }
      const wrap = el.closest("label");
      if (wrap) return (wrap.innerText || "").replace(/\\s+/g, " ").trim();
      return (el.innerText || el.getAttribute("title") || "").replace(/\\s+/g, " ").trim();
    };
    const headings = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6, [role=heading]")].filter((el) => {
      const style = getComputedStyle(el);
      return style.display !== "none" && style.visibility !== "hidden" && el.getAttribute("aria-hidden") !== "true";
    }).slice(0, 40).map((el) => ({
      tag: el.tagName.toLowerCase(),
      text: (el.innerText || el.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim(),
      selector: cssPath(el),
      html: el.outerHTML.slice(0, 240),
    }));
    const labels = [...document.querySelectorAll("input, select, textarea")].filter((el) => {
      const type = (el.getAttribute("type") || "").toLowerCase();
      return visible(el) && !["hidden", "submit", "button", "reset", "image"].includes(type);
    }).slice(0, 40).map((el) => {
      const form = el.closest("form");
      return {
        text: nameOf(el),
        selector: cssPath(el),
        html: el.outerHTML.slice(0, 240),
        formId: form ? (form.id || cssPath(form)) : "(page)",
      };
    });
    return { headings, labels };
  })()`;
}
