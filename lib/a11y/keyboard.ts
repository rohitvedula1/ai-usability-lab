import type { ScriptedCheckResult, ScriptedFailure } from "./types.ts";

export interface TabStop {
  selector: string;
  tag: string;
  role: string;
  name: string;
  tabIndex: number;
  domIndex: number;
  url?: string;
  dialogCount?: number;
  obscured?: boolean;
}

export interface KeyboardWidget {
  selector: string;
  role: string;
  name: string;
  visible: boolean;
  tabIndex?: number;
}

export interface KeyboardTrace {
  url: string;
  stops: TabStop[];
  widgets: KeyboardWidget[];
  focusableCount?: number;
}

/**
 * Analyse a recorded Tab sequence.
 * Failures: focus trap (same stop repeating), unreachable menus/tabs/dialogs,
 * and broken tab order (positive tabindex jumps or large reverse DOM jumps).
 */
export function analyzeKeyboardTrace(trace: KeyboardTrace): ScriptedCheckResult[] {
  return [
    checkFocusTrap(trace),
    checkUnreachableWidgets(trace),
    checkTabOrder(trace),
    checkFocusNotObscured(trace),
    checkOnFocus(trace),
  ];
}

function checkFocusTrap(trace: KeyboardTrace): ScriptedCheckResult {
  const failures: ScriptedFailure[] = [];
  const stops = trace.stops;
  const focusable = trace.focusableCount ?? new Set(stops.map((s) => s.selector).filter(Boolean)).size;
  for (let i = 2; i < stops.length; i++) {
    if (
      focusable > 1 &&
      stops[i].selector &&
      stops[i].selector === stops[i - 1].selector &&
      stops[i].selector === stops[i - 2].selector
    ) {
      failures.push({
        selector: stops[i].selector,
        html: "",
        detail: `Tab stayed on ${stops[i].selector} for three presses, which is a keyboard trap.`,
      });
      break;
    }
  }
  if (stops.length >= 6) {
    const unique = new Set(stops.map((s) => s.selector).filter(Boolean));
    const focusable = trace.focusableCount ?? unique.size;
    if (unique.size === 1 && focusable > 1) {
      failures.push({
        selector: stops[0].selector,
        html: "",
        detail: "Tab never left a single control.",
      });
    }
  }
  return {
    id: "keyboard-trap",
    criterionIds: ["2.1.2"],
    passed: failures.length === 0,
    detail:
      failures.length === 0
        ? "Tab traversal moved focus without sticking on one control."
        : failures[0].detail,
    url: trace.url,
    impact: "critical",
    failures,
    elementsTested: Math.max(stops.length, 1),
    elementsFailed: failures.length,
  };
}

function checkUnreachableWidgets(trace: KeyboardTrace): ScriptedCheckResult {
  const reached = new Set(trace.stops.map((s) => s.selector));
  // ARIA tabs and menus use a roving tabindex: only the active item is in the
  // Tab sequence (tabindex 0); the rest are reached with arrow keys (tabindex -1).
  // tablist/menu containers are not themselves Tab stops.
  const targets = trace.widgets.filter((w) => {
    if (!w.visible) return false;
    if ((w.tabIndex ?? 0) < 0) return false;
    return /^(tab|menuitem|dialog)$/i.test(w.role);
  });
  const failures = targets
    .filter((w) => !reached.has(w.selector))
    .map((w) => ({
      selector: w.selector,
      html: "",
      detail: `Visible ${w.role} “${w.name || w.selector}” never received keyboard focus during Tab traversal.`,
    }));
  return {
    id: "keyboard-unreachable",
    criterionIds: ["2.1.1"],
    passed: failures.length === 0,
    detail:
      failures.length === 0
        ? "Visible tabs, menus, and dialogs were reachable with Tab, or none were present."
        : `${failures.length} interactive widget(s) were not reached by Tab.`,
    url: trace.url,
    impact: "serious",
    failures,
    elementsTested: Math.max(targets.length, 1),
    elementsFailed: failures.length,
  };
}

function checkTabOrder(trace: KeyboardTrace): ScriptedCheckResult {
  const failures: ScriptedFailure[] = [];
  const stops = trace.stops.filter((s) => s.selector);
  for (const stop of stops) {
    if (stop.tabIndex > 0) {
      failures.push({
        selector: stop.selector,
        html: "",
        detail: `Positive tabindex ${stop.tabIndex} on ${stop.selector} pulls the control out of document order.`,
      });
    }
  }
  for (let i = 1; i < stops.length; i++) {
    const prev = stops[i - 1];
    const cur = stops[i];
    if (cur.tabIndex > 0 || prev.tabIndex > 0) continue;
    if (cur.domIndex < 0 || prev.domIndex < 0) continue;
    if (cur.domIndex + 8 < prev.domIndex && cur.domIndex !== 0) {
      failures.push({
        selector: cur.selector,
        html: "",
        detail: `Focus jumped backward from DOM index ${prev.domIndex} to ${cur.domIndex}.`,
      });
    }
  }
  return {
    id: "keyboard-tab-order",
    criterionIds: ["2.4.3"],
    passed: failures.length === 0,
    detail:
      failures.length === 0
        ? "Tab order followed document order, and no positive tabindex values were used."
        : `${failures.length} tab-order issue(s) were found.`,
    url: trace.url,
    impact: "serious",
    failures,
    elementsTested: Math.max(stops.length, 1),
    elementsFailed: failures.length,
  };
}

function checkFocusNotObscured(trace: KeyboardTrace): ScriptedCheckResult {
  const measured = trace.stops.filter((s) => s.selector && typeof s.obscured === "boolean");
  if (measured.length === 0) {
    return {
      id: "focus-not-obscured",
      criterionIds: ["2.4.11"],
      passed: true,
      outcome: "unevaluated",
      detail: "The Tab walk did not record whether focused controls were covered.",
      url: trace.url,
      impact: "serious",
      elementsTested: 1,
      elementsFailed: 0,
    };
  }
  const failures: ScriptedFailure[] = measured
    .filter((s) => s.obscured)
    .map((s) => ({
      selector: s.selector,
      html: "",
      detail: `Focused control ${s.selector} was completely covered by author-created content.`,
    }));
  return {
    id: "focus-not-obscured",
    criterionIds: ["2.4.11"],
    passed: failures.length === 0,
    outcome: failures.length === 0 ? "passed" : "failed",
    detail:
      failures.length === 0
        ? "Focused controls in the Tab walk were not completely covered by sticky headers, footers, or overlays."
        : `${failures.length} focused control(s) were completely obscured.`,
    url: trace.url,
    impact: "serious",
    failures,
    elementsTested: measured.length,
    elementsFailed: failures.length,
  };
}

function checkOnFocus(trace: KeyboardTrace): ScriptedCheckResult {
  const measured = trace.stops.filter((s) => s.url);
  if (measured.length === 0) {
    return {
      id: "on-focus",
      criterionIds: ["3.2.1"],
      passed: true,
      outcome: "unevaluated",
      detail: "The Tab walk did not record URL or dialog state after focus changes.",
      url: trace.url,
      impact: "serious",
      elementsTested: 1,
      elementsFailed: 0,
    };
  }
  const failures: ScriptedFailure[] = [];
  const startUrl = measured[0].url;
  const startDialogs = measured[0].dialogCount ?? 0;
  for (const stop of measured) {
    if (stop.url && startUrl && stop.url !== startUrl) {
      failures.push({
        selector: stop.selector,
        html: "",
        detail: `Focusing ${stop.selector || "a control"} changed the URL from ${startUrl} to ${stop.url}.`,
      });
      break;
    }
    if ((stop.dialogCount ?? 0) > startDialogs) {
      failures.push({
        selector: stop.selector,
        html: "",
        detail: `Focusing ${stop.selector || "a control"} opened a dialog or modal.`,
      });
      break;
    }
  }
  return {
    id: "on-focus",
    criterionIds: ["3.2.1"],
    passed: failures.length === 0,
    outcome: failures.length === 0 ? "passed" : "failed",
    detail:
      failures.length === 0
        ? "Tab focus did not change the URL or open an unexpected dialog."
        : failures[0].detail,
    url: trace.url,
    impact: "serious",
    failures,
    elementsTested: measured.length,
    elementsFailed: failures.length,
  };
}

export function collectKeyboardWidgetsScript(): string {
  return `(() => {
    const cssPath = (el) => {
      if (!(el instanceof Element)) return "";
      if (el.id) return "#" + CSS.escape(el.id);
      const parts = [];
      let node = el;
      while (node && node.nodeType === 1 && parts.length < 5) {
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
    const widgets = [...document.querySelectorAll('[role="tab"], [role="menuitem"], [role="dialog"], [role="menu"], [role="tablist"], [aria-haspopup]')].slice(0, 30).map((el) => {
      const style = getComputedStyle(el);
      const visible = style.display !== "none" && style.visibility !== "hidden" && el.getClientRects().length > 0;
      return {
        selector: cssPath(el),
        role: el.getAttribute("role") || (el.hasAttribute("aria-haspopup") ? "menu" : ""),
        name: (el.getAttribute("aria-label") || el.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 80),
        tabIndex: Number(el.getAttribute("tabindex") || 0),
        visible,
      };
    });
    return widgets;
  })()`;
}

export function activeTabStopScript(): string {
  return `(() => {
    const el = document.activeElement;
    if (!el || el === document.body || el === document.documentElement) {
      return { selector: "", tag: "", role: "", name: "", tabIndex: 0, domIndex: -1, url: location.href, dialogCount: 0, obscured: false };
    }
    const cssPath = (node) => {
      if (!(node instanceof Element)) return "";
      if (node.id) return "#" + CSS.escape(node.id);
      const parts = [];
      let cur = node;
      while (cur && cur.nodeType === 1 && parts.length < 5) {
        let part = cur.tagName.toLowerCase();
        const parent = cur.parentElement;
        if (parent) {
          const same = [...parent.children].filter((c) => c.tagName === cur.tagName);
          if (same.length > 1) part += ":nth-of-type(" + (same.indexOf(cur) + 1) + ")";
        }
        parts.unshift(part);
        cur = parent;
      }
      return parts.join(" > ");
    };
    const all = [...document.querySelectorAll("a, button, input, select, textarea, [tabindex], [role=button], [role=link], [role=tab], [role=menuitem]")];
    const obscured = (() => {
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return false;
      const points = [
        [rect.left + rect.width / 2, rect.top + rect.height / 2],
        [rect.left + 2, rect.top + 2],
        [rect.right - 2, rect.top + 2],
        [rect.left + 2, rect.bottom - 2],
        [rect.right - 2, rect.bottom - 2],
      ];
      let sampled = 0;
      let visible = 0;
      for (const [x, y] of points) {
        if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
        sampled += 1;
        const stack = document.elementsFromPoint(x, y);
        if (stack.some((node) => node === el || el.contains(node))) visible += 1;
      }
      return sampled > 0 && visible === 0;
    })();
    const dialogCount = [...document.querySelectorAll("[role=dialog], [role=alertdialog], dialog[open], [aria-modal=true]")].filter((node) => {
      const style = getComputedStyle(node);
      return style.display !== "none" && style.visibility !== "hidden" && node.getClientRects().length > 0;
    }).length;
    return {
      selector: cssPath(el),
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute("role") || "",
      name: (el.getAttribute("aria-label") || el.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 80),
      tabIndex: Number(el.getAttribute("tabindex") || 0),
      domIndex: all.indexOf(el),
      url: location.href,
      dialogCount,
      obscured,
    };
  })()`;
}
