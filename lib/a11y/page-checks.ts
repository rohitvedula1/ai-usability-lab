import type { Page } from "playwright";
import { contrastRatio, flattenOn, NON_TEXT_CONTRAST_MIN, parseCssColor, type Rgba } from "./contrast.ts";
import { checkHeadingsAndLabels, collectHeadingsAndLabelsScript, type HeadingSample, type LabelSample } from "./headings-labels.ts";
import { failResult, scriptedResult } from "./scripted-result.ts";
import type { ScriptedCheckResult, ScriptedFailure } from "./types.ts";

const UNSAFE_FORM = /checkout|payment|pay now|credit card|card number|cvv|cvc|delete|place order|billing|password|sign[\s-]?in|log[\s-]?in|otp|account/i;

export async function runPageLevelChecks(page: Page, url: string): Promise<ScriptedCheckResult[]> {
  const results: ScriptedCheckResult[] = [];
  results.push(await checkMeaningfulSequence(page, url));
  results.push(await checkNonTextContrast(page, url));
  results.push(await checkHoverFocusContent(page, url));
  results.push(await checkHeadingsLabels(page, url));
  results.push(await checkCharacterShortcuts(page, url));
  results.push(await checkFlashes(page, url));
  results.push(...(await checkFormErrors(page, url)));
  results.push(await checkAccessibleAuth(page, url));
  results.push(await checkStatusMessages(page, url));
  return results;
}

export async function checkOrientation(page: Page, url: string): Promise<ScriptedCheckResult> {
  const original = page.viewportSize() ?? { width: 1440, height: 900 };
  const measure = async () =>
    page.evaluate(() => {
      const text = (document.body?.innerText || "").replace(/\s+/g, " ").trim();
      const lockCopy = /please rotate|rotate your (device|phone|screen)|landscape only|portrait only|this site works only in/i.test(text);
      const overlay = [...document.querySelectorAll("body *")].some((el) => {
        const style = getComputedStyle(el);
        if (style.position !== "fixed" && style.position !== "sticky") return false;
        const rect = el.getBoundingClientRect();
        if (rect.width < innerWidth * 0.75 || rect.height < innerHeight * 0.75) return false;
        return /rotate|orientation|landscape|portrait/i.test((el as HTMLElement).innerText || "");
      });
      const main = document.querySelector("main, [role=main]") || document.body;
      const style = main ? getComputedStyle(main) : null;
      const mainVisible = Boolean(
        main &&
          style &&
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          Number(style.opacity) !== 0 &&
          ((main as HTMLElement).innerText || "").trim().length > 20,
      );
      const rotated = (value: string) => {
        const m = /^matrix\(\s*([-\d.]+),\s*([-\d.]+),\s*([-\d.]+),\s*([-\d.]+)/.exec(value);
        if (!m) return false;
        const a = Number(m[1]);
        const b = Number(m[2]);
        const c = Number(m[3]);
        const d = Number(m[4]);
        return Math.abs(a) < 0.2 && Math.abs(d) < 0.2 && Math.abs(b) > 0.8 && Math.abs(c) > 0.8;
      };
      const pageRotated = rotated(getComputedStyle(document.documentElement).transform) || rotated(getComputedStyle(document.body).transform);
      return { lockCopy, overlay, mainVisible, pageRotated, textLen: text.length };
    });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);
  const portrait = await measure();
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(150);
  const landscape = await measure();
  await page.setViewportSize(original);

  const failures: ScriptedFailure[] = [];
  if (portrait.overlay || portrait.lockCopy) {
    failures.push({ selector: "body", html: "", detail: "Portrait viewport showed an orientation-lock overlay or rotate instruction." });
  }
  if (landscape.overlay || landscape.lockCopy) {
    failures.push({ selector: "body", html: "", detail: "Landscape viewport showed an orientation-lock overlay or rotate instruction." });
  }
  if (portrait.mainVisible && !landscape.mainVisible) {
    failures.push({ selector: "main", html: "", detail: "Main content was visible in portrait and hidden in landscape." });
  }
  if (landscape.mainVisible && !portrait.mainVisible) {
    failures.push({ selector: "main", html: "", detail: "Main content was visible in landscape and hidden in portrait." });
  }
  if (portrait.pageRotated || landscape.pageRotated) {
    failures.push({ selector: "html", html: "", detail: "The page applied a 90-degree rotation transform that hides the intended orientation." });
  }
  return failResult(
    "orientation",
    ["1.3.4"],
    url,
    failures,
    2,
    "Portrait (390×844) and landscape (844×390) both showed main content without an orientation lock.",
    "Content was restricted or hidden in one display orientation.",
    "serious",
  );
}

async function checkMeaningfulSequence(page: Page, url: string): Promise<ScriptedCheckResult> {
  const failures = (await page.evaluate(() => {
    const cssPath = (el: Element) => {
      if (el.id) return "#" + CSS.escape(el.id);
      return el.tagName.toLowerCase();
    };
    const visible = (el: Element) => {
      const style = getComputedStyle(el);
      return style.display !== "none" && style.visibility !== "hidden" && el.getClientRects().length > 0;
    };
    const meaningful = (el: Element) => {
      const text = ((el as HTMLElement).innerText || "").replace(/\s+/g, " ").trim();
      return text.length >= 2 || el.matches("a, button, input, select, textarea, [role=button], [role=link]");
    };
    const found: { selector: string; html: string; detail: string }[] = [];
    const parents = [...document.querySelectorAll("body *")].slice(0, 400);
    for (const parent of parents) {
      const style = getComputedStyle(parent);
      const kids = [...parent.children].filter((c) => visible(c) && meaningful(c));
      if (kids.length < 2) continue;
      const reverseFlex =
        (style.display === "flex" || style.display === "inline-flex") &&
        (style.flexDirection === "row-reverse" || style.flexDirection === "column-reverse");
      const ordered = kids.some((k) => Number(getComputedStyle(k).order) !== 0);
      if (!reverseFlex && !ordered) continue;
      const visual = [...kids].sort((a, b) => {
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        if (Math.abs(ra.top - rb.top) > 8) return ra.top - rb.top;
        return ra.left - rb.left;
      });
      const inverted = visual.some((el, i) => el !== kids[i]);
      if (!inverted) continue;
      found.push({
        selector: cssPath(parent),
        html: parent.outerHTML.slice(0, 240),
        detail: reverseFlex
          ? `Visible sibling blocks are reversed by flex-direction: ${style.flexDirection}.`
          : "Visible sibling blocks are reordered with CSS order, so visual order does not match DOM order.",
      });
      if (found.length >= 8) break;
    }
    return found;
  })) as ScriptedFailure[];
  return failResult(
    "meaningful-sequence",
    ["1.3.2"],
    url,
    failures,
    1,
    "No high-confidence flex-reverse or CSS order inversions of visible sibling blocks were found.",
    "DOM order and visual reading order diverged.",
    "moderate",
  );
}

interface ContrastSample {
  selector: string;
  html: string;
  border: string;
  background: string;
  adjacent: string;
  borderWidth: number;
  measurable: boolean;
}

async function checkNonTextContrast(page: Page, url: string): Promise<ScriptedCheckResult> {
  const samples = (await page.evaluate(() => {
    const cssPath = (el: Element) => {
      if ((el as HTMLElement).id) return "#" + CSS.escape((el as HTMLElement).id);
      return el.tagName.toLowerCase();
    };
    const visible = (el: Element) => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0 && rect.width >= 8 && rect.height >= 8;
    };
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const toRgb = (color: string) => {
      if (!ctx) return color;
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000000";
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const pixel = ctx.getImageData(0, 0, 1, 1).data;
      return `rgba(${pixel[0]}, ${pixel[1]}, ${pixel[2]}, ${pixel[3] / 255})`;
    };
    const bgChain = (el: Element | null): string[] => {
      const colors: string[] = [];
      let node: Element | null = el;
      while (node) {
        const style = getComputedStyle(node);
        if (style.backgroundImage && style.backgroundImage !== "none") return [];
        colors.push(toRgb(style.backgroundColor));
        node = node.parentElement;
      }
      colors.push("rgb(255, 255, 255)");
      return colors;
    };
    const controls = [
      ...document.querySelectorAll("input, select, textarea, button, [role=button], [role=checkbox], [role=radio]"),
    ]
      .filter((el) => {
        const type = (el.getAttribute("type") || "").toLowerCase();
        const disabled = el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true";
        return visible(el) && !disabled && !["hidden", "submit", "image"].includes(type);
      })
      .slice(0, 24);
    return controls.map((el) => {
      const style = getComputedStyle(el);
      const borderWidth = Math.max(
        parseFloat(style.borderTopWidth) || 0,
        parseFloat(style.borderRightWidth) || 0,
        parseFloat(style.borderBottomWidth) || 0,
        parseFloat(style.borderLeftWidth) || 0,
      );
      const parentColors = bgChain(el.parentElement);
      return {
        selector: cssPath(el),
        html: el.outerHTML.slice(0, 240),
        border: toRgb(style.borderTopColor || style.borderColor),
        background: toRgb(style.backgroundColor),
        adjacent: parentColors.join("|"),
        borderWidth,
        measurable: parentColors.length > 0 && style.backgroundImage === "none",
      };
    });
  })) as ContrastSample[];

  const failures: ScriptedFailure[] = [];
  let tested = 0;
  for (const sample of samples) {
    if (!sample.measurable) continue;
    const adjacent = flattenStack(sample.adjacent);
    if (!adjacent) continue;
    const fill = parseCssColor(sample.background);
    const border = parseCssColor(sample.border);
    let ratio: number | null = null;
    if (sample.borderWidth >= 1 && border && border.a > 0.2) {
      ratio = contrastRatio(flattenOn(border, adjacent), adjacent);
    } else if (fill && fill.a > 0.2) {
      const flatFill = flattenOn(fill, adjacent);
      if (contrastRatio(flatFill, adjacent) >= 1.05) ratio = contrastRatio(flatFill, adjacent);
    }
    if (ratio == null) continue;
    tested += 1;
    if (ratio + 1e-6 < NON_TEXT_CONTRAST_MIN) {
      failures.push({
        selector: sample.selector,
        html: sample.html,
        detail: `UI control contrast is ${ratio.toFixed(2)}:1 against the adjacent background, below 3:1.`,
      });
    }
  }
  if (tested === 0) {
    return scriptedResult({
      id: "non-text-contrast",
      criterionIds: ["1.4.11"],
      url,
      outcome: "unevaluated",
      detail: "No visible UI controls had solid colours that could be measured reliably.",
    });
  }
  return failResult(
    "non-text-contrast",
    ["1.4.11"],
    url,
    failures,
    tested,
    `Sampled UI controls met 3:1 non-text contrast (${tested} measured).`,
    "UI controls fell below 3:1 non-text contrast.",
    "serious",
  );
}

function flattenStack(joined: string): Rgba | null {
  const parts = joined.split("|").map(parseCssColor).filter((c): c is Rgba => Boolean(c));
  if (parts.length === 0) return null;
  let bg: Rgba = { r: 255, g: 255, b: 255, a: 1 };
  for (let i = parts.length - 1; i >= 0; i--) bg = flattenOn(parts[i], bg);
  return bg.a >= 0.99 ? bg : flattenOn(bg, { r: 255, g: 255, b: 255, a: 1 });
}

async function checkHoverFocusContent(page: Page, url: string): Promise<ScriptedCheckResult> {
  const triggers = (await page.evaluate(() => {
    const cssPath = (el: Element) => ((el as HTMLElement).id ? "#" + CSS.escape((el as HTMLElement).id) : el.tagName.toLowerCase());
    const visible = (el: Element) => {
      const style = getComputedStyle(el);
      return style.display !== "none" && style.visibility !== "hidden" && el.getClientRects().length > 0;
    };
    const nodes = [
      ...document.querySelectorAll("[aria-haspopup], [aria-describedby], [data-tooltip], [aria-expanded], .tooltip, [class*='tooltip' i]"),
    ].filter(visible);
    return nodes.slice(0, 8).map((el) => cssPath(el));
  })) as string[];

  if (triggers.length === 0) {
    return scriptedResult({
      id: "hover-focus-content",
      criterionIds: ["1.4.13"],
      url,
      outcome: "inapplicable",
      detail: "No hover or focus popup triggers were found on the sampled page.",
    });
  }

  const failures: ScriptedFailure[] = [];
  let probed = 0;
  for (const selector of triggers) {
    const handle = await page.$(selector);
    if (!handle) continue;
    const before = await visiblePopupCount(page);
    try {
      await handle.hover({ timeout: 1500 });
    } catch {
      continue;
    }
    await page.waitForTimeout(200);
    const afterHover = await visiblePopupCount(page);
    if (afterHover <= before) {
      try {
        await handle.focus();
        await page.waitForTimeout(150);
      } catch {
        continue;
      }
    }
    const shown = await visiblePopupCount(page);
    if (shown <= before) continue;
    probed += 1;
    await page.keyboard.press("Escape");
    await page.waitForTimeout(120);
    const afterEsc = await visiblePopupCount(page);
    if (afterEsc >= shown) {
      failures.push({
        selector,
        html: "",
        detail: "Additional content appeared on hover or focus and was not dismissed with Escape.",
      });
    }
    try {
      await handle.hover({ timeout: 1500 });
      await page.waitForTimeout(150);
      const popup = await page.$("[role=tooltip], .tooltip, [class*='tooltip' i], [role=menu], [role=dialog]");
      if (popup) {
        await popup.hover({ timeout: 1500 });
        await page.waitForTimeout(150);
        const persisted = await visiblePopupCount(page);
        if (persisted <= before) {
          failures.push({
            selector,
            html: "",
            detail: "Hover content disappeared when the pointer moved onto it, so it is not hoverable.",
          });
        }
      }
    } catch {
      /* pointer path not available */
    }
    await page.keyboard.press("Escape");
  }

  if (probed === 0) {
    return scriptedResult({
      id: "hover-focus-content",
      criterionIds: ["1.4.13"],
      url,
      outcome: "inapplicable",
      detail: "Candidate triggers were present, but none revealed additional hover or focus content.",
    });
  }
  return failResult(
    "hover-focus-content",
    ["1.4.13"],
    url,
    failures,
    probed,
    "Hover or focus content could be dismissed with Escape and remained hoverable.",
    "Hover or focus content failed dismissibility or hover persistence.",
    "moderate",
  );
}

async function visiblePopupCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    return [...document.querySelectorAll("[role=tooltip], [role=menu], [role=dialog], .tooltip, [class*='tooltip' i], [aria-expanded=true] + *")].filter(
      (el) => {
        const style = getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden" && el.getClientRects().length > 0;
      },
    ).length;
  });
}

async function checkHeadingsLabels(page: Page, url: string): Promise<ScriptedCheckResult> {
  const data = (await page.evaluate(collectHeadingsAndLabelsScript())) as { headings: HeadingSample[]; labels: LabelSample[] };
  return checkHeadingsAndLabels({ url, headings: data.headings, labels: data.labels });
}

async function checkCharacterShortcuts(page: Page, url: string): Promise<ScriptedCheckResult> {
  const accesskeys = (await page.evaluate(() => {
    return [...document.querySelectorAll("[accesskey]")].map((el) => ({
      key: (el.getAttribute("accesskey") || "").trim(),
      selector: (el as HTMLElement).id ? "#" + CSS.escape((el as HTMLElement).id) : el.tagName.toLowerCase(),
      html: el.outerHTML.slice(0, 240),
    }));
  })) as { key: string; selector: string; html: string }[];

  const failures: ScriptedFailure[] = [];
  for (const row of accesskeys) {
    if (row.key.length === 1) {
      failures.push({
        selector: row.selector,
        html: row.html,
        detail: `Single-character accesskey “${row.key}” is active and no remap/disable control was verified.`,
      });
    }
  }

  let inspectedListeners = false;
  try {
    const session = await page.context().newCDPSession(page);
    const sources: string[] = [];
    for (const expression of ["document", "window"]) {
      const evaluated = await session.send("Runtime.evaluate", { expression });
      const objectId = evaluated.result?.objectId;
      if (!objectId) continue;
      const listeners = await session.send("DOMDebugger.getEventListeners", { objectId });
      for (const listener of listeners.listeners ?? []) {
        if (!/^(keydown|keyup|keypress)$/i.test(listener.type)) continue;
        if (!listener.handler?.objectId) continue;
        const src = await session.send("Runtime.callFunctionOn", {
          objectId: listener.handler.objectId,
          functionDeclaration: "function() { return this.toString(); }",
          returnByValue: true,
        });
        if (typeof src.result?.value === "string") sources.push(src.result.value);
      }
    }
    inspectedListeners = true;
    await session.detach();
    for (const src of sources) {
      if (isUnmodifiedCharacterShortcut(src)) {
        failures.push({
          selector: "document",
          html: "",
          detail: "A keydown/keypress handler appears to trigger on an unmodified single character key.",
        });
        break;
      }
    }
  } catch {
    inspectedListeners = false;
  }

  if (!inspectedListeners && accesskeys.length === 0) {
    return scriptedResult({
      id: "character-shortcuts",
      criterionIds: ["2.1.4"],
      url,
      outcome: "unevaluated",
      detail: "Keyboard shortcut listeners could not be inspected, and no accesskey attributes were present.",
    });
  }
  return failResult(
    "character-shortcuts",
    ["2.1.4"],
    url,
    failures,
    Math.max(accesskeys.length, 1),
    "No single-character accesskey or unmodified character-key shortcut handler was found.",
    "Character key shortcuts were found.",
    "serious",
  );
}

export function isUnmodifiedCharacterShortcut(source: string): boolean {
  const text = source.replace(/\s+/g, " ");
  if (/ctrlKey|metaKey|altKey/.test(text) && /&&/.test(text)) return false;
  if (/\.key\s*===?\s*['"][A-Za-z0-9]['"]/.test(text) && !/ctrlKey|metaKey|altKey/.test(text)) return true;
  if (/keyCode\s*===?\s*(?:6[5-9]|[7-8][0-9]|90|4[8-9]|5[0-7])/.test(text) && !/ctrlKey|metaKey|altKey/.test(text)) return true;
  return false;
}

async function checkFlashes(page: Page, url: string): Promise<ScriptedCheckResult> {
  const data = (await page.evaluate(() => {
    const flashing: { selector: string; html: string; detail: string }[] = [];
    const area = innerWidth * innerHeight;
    const animations = typeof document.getAnimations === "function" ? document.getAnimations() : [];
    for (const anim of animations) {
      const effect = anim.effect;
      if (!effect || !("getTiming" in effect)) continue;
      const timing = effect.getTiming();
      const duration = typeof timing.duration === "number" ? timing.duration : Number.POSITIVE_INFINITY;
      const target = "target" in effect ? (effect.target as Element | null) : null;
      if (!target) continue;
      const computed = getComputedStyle(target);
      const infiniteCss = computed.animationIterationCount.split(",").some((v) => v.trim() === "infinite");
      const iterations = timing.iterations;
      if (!(infiniteCss || iterations === Infinity || (typeof iterations === "number" && iterations > 8))) continue;
      if (!(duration > 0 && duration < 340)) continue;
      const rect = target.getBoundingClientRect();
      if (rect.width * rect.height < area * 0.1 && rect.width * rect.height < 21824) continue;
      flashing.push({
        selector: target.tagName.toLowerCase(),
        html: target.outerHTML.slice(0, 240),
        detail: `Infinite animation duration ${Math.round(duration)}ms can flash more than three times per second on a large element.`,
      });
    }
    const videos = [...document.querySelectorAll("video")].filter((v) => v.autoplay || !v.paused);
    return { flashing, videoCount: videos.length, animationCount: animations.length };
  })) as { flashing: ScriptedFailure[]; videoCount: number; animationCount: number };

  if (data.flashing.length > 0) {
    return failResult(
      "three-flashes",
      ["2.3.1"],
      url,
      data.flashing,
      Math.max(data.animationCount, 1),
      "",
      "High-frequency flashing animation was found.",
      "critical",
    );
  }
  if (data.videoCount > 0) {
    return scriptedResult({
      id: "three-flashes",
      criterionIds: ["2.3.1"],
      url,
      outcome: "unevaluated",
      detail: "No flashing CSS animation was found, but autoplaying video needs frame-level review.",
    });
  }
  return scriptedResult({
    id: "three-flashes",
    criterionIds: ["2.3.1"],
    url,
    outcome: "passed",
    detail: "No large infinite CSS animation faster than 3 flashes per second was found, and no autoplaying video was present.",
    elementsTested: Math.max(data.animationCount, 1),
    elementsFailed: 0,
  });
}

async function checkFormErrors(page: Page, url: string): Promise<ScriptedCheckResult[]> {
  const info = (await page.evaluate((unsafeSource: string) => {
    const unsafe = new RegExp(unsafeSource, "i");
    const forms = [...document.querySelectorAll("form")];
    const rows = forms.map((form) => {
      const text = `${form.id} ${form.getAttribute("name") || ""} ${form.getAttribute("action") || ""} ${form.innerText || ""}`;
      const fields = [...form.querySelectorAll("input, select, textarea")].filter((el) => {
        const type = (el.getAttribute("type") || "").toLowerCase();
        return !["hidden", "submit", "button", "reset", "image"].includes(type);
      });
      const constrained = fields.filter((el) => {
        const type = (el.getAttribute("type") || "").toLowerCase();
        return el.hasAttribute("required") || type === "email" || type === "tel" || el.hasAttribute("pattern") || el.hasAttribute("minlength");
      });
      const wired = fields.some(
        (el) => el.hasAttribute("aria-describedby") || el.hasAttribute("aria-errormessage") || el.hasAttribute("aria-invalid"),
      );
      return {
        unsafe: unsafe.test(text) || Boolean(form.querySelector("input[type=password]")),
        noValidate: form.hasAttribute("novalidate"),
        constrained: constrained.length,
        wired,
        selector: form.id ? "#" + CSS.escape(form.id) : "form",
        html: form.outerHTML.slice(0, 240),
      };
    });
    return rows;
  }, UNSAFE_FORM.source)) as {
    unsafe: boolean;
    noValidate: boolean;
    constrained: number;
    wired: boolean;
    selector: string;
    html: string;
  }[];

  const safe = info.filter((f) => !f.unsafe && f.constrained > 0);
  if (safe.length === 0) {
    const anyConstrained = info.some((f) => f.constrained > 0);
    const outcome = anyConstrained ? "unevaluated" : "inapplicable";
    const detail = anyConstrained
      ? "Constrained forms were present, but none were safe to inspect without risking login, checkout, or account actions."
      : "No form with automatically detectable required, email, or tel constraints was present.";
    return [
      scriptedResult({ id: "error-identification", criterionIds: ["3.3.1"], url, outcome, detail }),
      scriptedResult({ id: "error-suggestion", criterionIds: ["3.3.3"], url, outcome, detail }),
    ];
  }

  const identFails: ScriptedFailure[] = [];
  const suggestFails: ScriptedFailure[] = [];
  for (const form of safe) {
    if (form.noValidate && !form.wired) {
      identFails.push({
        selector: form.selector,
        html: form.html,
        detail: "Form uses novalidate and has no aria-describedby, aria-errormessage, or aria-invalid wiring for detected errors.",
      });
      suggestFails.push({
        selector: form.selector,
        html: form.html,
        detail: "Form uses novalidate without an accessible error suggestion associated with the fields.",
      });
    }
  }

  const native = await page.evaluate(() => {
    const forms = [...document.querySelectorAll("form")].filter((form) => !form.hasAttribute("novalidate"));
    const messages: string[] = [];
    for (const form of forms) {
      const fields = [...form.querySelectorAll("input, select, textarea")] as HTMLInputElement[];
      for (const field of fields) {
        if (field.disabled) continue;
        if (!(field.required || field.type === "email" || field.type === "tel" || field.pattern)) continue;
        if (typeof field.checkValidity === "function" && !field.checkValidity()) {
          messages.push(field.validationMessage || "");
        }
      }
    }
    return messages;
  });

  if (native.some((m) => !m.trim())) {
    identFails.push({
      selector: "form",
      html: "",
      detail: "A constrained field failed native validation without a text validation message.",
    });
  }

  return [
    failResult(
      "error-identification",
      ["3.3.1"],
      url,
      identFails,
      safe.length,
      "Safe constrained forms exposed native validation messages or accessible error wiring. No form was submitted.",
      "Automatically detectable errors were not identified in text.",
      "serious",
    ),
    failResult(
      "error-suggestion",
      ["3.3.3"],
      url,
      suggestFails,
      safe.length,
      "Safe constrained forms provided a validation message or suggestion path. No form was submitted.",
      "Detected errors did not expose a correction suggestion.",
      "moderate",
    ),
  ];
}

async function checkAccessibleAuth(page: Page, url: string): Promise<ScriptedCheckResult> {
  const auth = (await page.evaluate(() => {
    const passwords = [...document.querySelectorAll("input[type=password]")] as HTMLInputElement[];
    if (passwords.length === 0) return { present: false, issues: [] as { selector: string; html: string; detail: string }[] };
    const issues: { selector: string; html: string; detail: string }[] = [];
    for (const input of passwords) {
      const selector = input.id ? "#" + CSS.escape(input.id) : "input[type=password]";
      const html = input.outerHTML.slice(0, 240);
      const paste = (input.getAttribute("onpaste") || "").toLowerCase();
      if (/return\s+false|preventdefault/.test(paste)) {
        issues.push({ selector, html, detail: "Password field blocks paste with an onpaste handler." });
      }
      const auto = (input.getAttribute("autocomplete") || "").toLowerCase();
      if (auto === "off") {
        issues.push({ selector, html, detail: "Password field sets autocomplete=off, which can block password managers." });
      }
    }
    const captcha = document.querySelector("iframe[src*='recaptcha'], iframe[src*='hcaptcha'], .g-recaptcha, .h-captcha, [data-sitekey]");
    if (captcha) {
      const alt = document.querySelector("[href*='audio' i], button[aria-label*='audio' i], .recaptcha-audio, #audio-response");
      if (!alt) {
        issues.push({
          selector: "captcha",
          html: captcha.outerHTML.slice(0, 240),
          detail: "Authentication page shows a CAPTCHA without a detected accessible alternative.",
        });
      }
    }
    return { present: true, issues, selector: passwords[0].id ? "#" + CSS.escape(passwords[0].id) : "input[type=password]" };
  })) as { present: boolean; issues: ScriptedFailure[]; selector?: string };

  if (!auth.present) {
    return scriptedResult({
      id: "accessible-auth",
      criterionIds: ["3.3.8"],
      url,
      outcome: "inapplicable",
      detail: "No login or password form appeared on the sampled page.",
    });
  }

  if (auth.selector) {
    try {
      const blocked = await page.evaluate(async (selector) => {
        const input = document.querySelector(selector) as HTMLInputElement | null;
        if (!input) return false;
        const paste = new Event("paste", { bubbles: true, cancelable: true });
        const allowed = input.dispatchEvent(paste);
        return !allowed || paste.defaultPrevented;
      }, auth.selector);
      if (blocked) {
        auth.issues.push({
          selector: auth.selector,
          html: "",
          detail: "Pasting into the password field was cancelled.",
        });
      }
    } catch {
      /* keep attribute checks */
    }
  }

  return failResult(
    "accessible-auth",
    ["3.3.8"],
    url,
    auth.issues,
    1,
    "Password fields allowed paste, did not set autocomplete=off, and no CAPTCHA without an alternative was found.",
    "Authentication relies on a cognitive test or blocks paste/password managers.",
    "serious",
  );
}

async function checkStatusMessages(page: Page, url: string): Promise<ScriptedCheckResult> {
  const data = (await page.evaluate(() => {
    const visible = (el: Element) => {
      const style = getComputedStyle(el);
      return style.display !== "none" && style.visibility !== "hidden" && el.getClientRects().length > 0;
    };
    const live = [...document.querySelectorAll("[role=status], [role=alert], [role=log], [aria-live]")].filter(visible);
    const toasts = [...document.querySelectorAll("[class*='toast' i], [class*='snackbar' i], [id*='toast' i], [class*='notification' i]")].filter(
      visible,
    );
    const missing = toasts.filter((el) => {
      const role = (el.getAttribute("role") || "").toLowerCase();
      return !["status", "alert", "log"].includes(role) && !el.hasAttribute("aria-live") && !el.closest("[aria-live], [role=status], [role=alert]");
    });
    return {
      live: live.length,
      toasts: toasts.length,
      missing: missing.slice(0, 8).map((el) => ({
        selector: (el as HTMLElement).id ? "#" + CSS.escape((el as HTMLElement).id) : el.tagName.toLowerCase(),
        html: el.outerHTML.slice(0, 240),
        detail: "Visible toast or notification container has no role=status, role=alert, or aria-live.",
      })),
    };
  })) as { live: number; toasts: number; missing: ScriptedFailure[] };

  if (data.live === 0 && data.toasts === 0) {
    return scriptedResult({
      id: "status-messages",
      criterionIds: ["4.1.3"],
      url,
      outcome: "unevaluated",
      detail: "No visible status, alert, toast, or live-region patterns were present to verify.",
    });
  }
  return failResult(
    "status-messages",
    ["4.1.3"],
    url,
    data.missing,
    Math.max(data.live + data.toasts, 1),
    "Visible status or toast containers exposed role=status, role=alert, or aria-live.",
    "Status containers were missing a live-region role.",
    "moderate",
  );
}
