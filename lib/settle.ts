// Wait until a navigation has finished drawing. Screenshots and the
// completed check both use this, so a two-second skeleton is not the evidence.

import type { Page } from "playwright";
import { cartSurfaceReady, productPagePending, resultsVisible } from "./evidence.ts";

export interface SettleState {
  settled: boolean;
  stillLoading: boolean;
  textLength: number;
  /** False when cover images in the viewport were still loading. */
  imagesReady: boolean;
}

const MAX_WAIT_MS = 12_000;

export async function settlePage(page: Page, maxMs = MAX_WAIT_MS): Promise<SettleState> {
  const started = Date.now();
  await page.waitForLoadState("networkidle", { timeout: Math.min(2_500, maxMs) }).catch(() => {});
  let previous = -1;
  let stable = 0;
  let stableSince = 0;
  let last = await probe(page);
  while (Date.now() - started < maxMs) {
    const loading = isLoading(last) || productPagePending(page.url(), last.text, last.heading);
    if (!loading && last.textLength > 40 && last.textLength === previous) {
      stable += 1;
      if (stable === 2) stableSince = Date.now();
      const imagesWaited = stableSince > 0 && Date.now() - stableSince > 4_000;
      if (stable >= 2 && (last.imagesPending === 0 || imagesWaited)) {
        return { settled: true, stillLoading: false, textLength: last.textLength, imagesReady: last.imagesPending === 0 };
      }
    } else {
      stable = 0;
      stableSince = 0;
    }
    previous = last.textLength;
    const remaining = maxMs - (Date.now() - started);
    if (remaining <= 0) break;
    await page.waitForTimeout(Math.min(450, remaining));
    last = await probe(page);
  }
  const loading = isLoading(last) || productPagePending(page.url(), last.text, last.heading);
  return { settled: !loading, stillLoading: loading, textLength: last.textLength, imagesReady: last.imagesPending === 0 };
}

function isLoading(state: { skeletonCount: number; text: string }): boolean {
  return state.skeletonCount >= 2 && !resultsVisible(state.text);
}

async function probe(page: Page): Promise<{ skeletonCount: number; text: string; textLength: number; imagesPending: number; heading: string }> {
  const data = await page.evaluate(() => {
    const visible = (el: Element) => {
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) < 0.05) return false;
      const rect = (el as HTMLElement).getBoundingClientRect();
      return rect.width >= 40 && rect.height >= 16;
    };
    const selector = [
      "[aria-busy='true']",
      "[class*='skeleton' i]",
      "[class*='shimmer' i]",
      "[class*='placeholder' i]",
      "[class*='spinner' i]",
      "[class*='skel' i]",
      "[class*='pulse' i]",
    ].join(",");
    let imagesPending = 0;
    for (const img of Array.from(document.images)) {
      const rect = img.getBoundingClientRect();
      const inView = rect.bottom > 0 && rect.top < window.innerHeight && rect.width > 24 && rect.height > 24;
      if (!inView) continue;
      const src = img.currentSrc || img.getAttribute("src") || img.getAttribute("data-src") || "";
      if (!src && !img.getAttribute("srcset")) continue;
      if (!img.complete || img.naturalWidth === 0) imagesPending += 1;
    }
    let skeletonCount = 0;
    for (const el of document.querySelectorAll(selector)) {
      if (!visible(el)) continue;
      const text = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (text.length > 80 && /[₹$€£]\s?\d/.test(text)) continue;
      skeletonCount += 1;
    }
    const text = (document.body?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 8000);
    const heading = (document.querySelector("h1")?.textContent || "").replace(/\s+/g, " ").trim();
    return { skeletonCount, text, imagesPending, heading };
  });
  return { ...data, textLength: data.text.length };
}

/** Stop a homepage hero that is sliding between banners before the screenshot. */
export async function pauseHero(page: Page): Promise<void> {
  await page
    .evaluate(() => {
      const styleId = "aul-hero-lock";
      if (!document.getElementById(styleId)) {
        const style = document.createElement("style");
        style.id = styleId;
        style.textContent = "[data-slot='carousel-content'] > div, [aria-roledescription='carousel'] .flex { transform: translate3d(0px, 0px, 0px) !important; transition: none !important; animation: none !important; }";
        document.head.appendChild(style);
      }
      document.querySelectorAll("[data-slot='carousel-content'] > div, [aria-roledescription='carousel'] .flex").forEach((node) => {
        const el = node as HTMLElement;
        el.style.setProperty("transition", "none", "important");
        el.style.setProperty("transform", "translate3d(0px, 0px, 0px)", "important");
      });
    })
    .catch(() => {});
}

/** A suggestion popup that is still grey bars, not real options. */
export async function skeletonSuggestionOpen(page: Page): Promise<boolean> {
  return page
    .evaluate(() => {
      const input = (document.querySelector("input[type='search'], input[placeholder*='Search' i], input") as HTMLElement | null);
      if (!input) return false;
      const box = input.getBoundingClientRect();
      let bars = 0;
      for (const el of Array.from(document.querySelectorAll("div, span, li"))) {
        const rect = el.getBoundingClientRect();
        const near = rect.top >= box.bottom - 12 && rect.top < box.bottom + 420 && rect.left > box.left - 40 && rect.left < box.right;
        if (!near || rect.height < 2 || rect.height > 48 || rect.width < 80) continue;
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const text = (el.textContent || "").replace(/\s+/g, " ").trim();
        if (text.length < 2) bars += 1;
      }
      return bars >= 3;
    })
    .catch(() => false);
}

export async function dismissSkeletonSuggestion(page: Page): Promise<void> {
  if (!(await skeletonSuggestionOpen(page))) return;
  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(150);
  if (!(await skeletonSuggestionOpen(page))) return;
  await page.mouse.click(8, 8).catch(() => {});
  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(150);
}

/** In-view covers that are still a blank or pulse placeholder. */
export async function blankCoversInView(page: Page): Promise<number> {
  return page
    .evaluate(() => {
      let count = 0;
      for (const img of Array.from(document.images)) {
        const rect = img.getBoundingClientRect();
        if (rect.width < 40 || rect.height < 40 || rect.bottom <= 0 || rect.top >= window.innerHeight) continue;
        if (!img.complete || img.naturalWidth === 0) count += 1;
      }
      return count;
    })
    .catch(() => 0);
}

/** Add To Cart is still busy, or the button has not yet become Go to Cart. */
export async function addToCartControl(page: Page): Promise<{ busy: boolean; goToCart: boolean }> {
  return page
    .evaluate(() => {
      const visible = (el: Element) => {
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) < 0.05) return false;
        const rect = (el as HTMLElement).getBoundingClientRect();
        return rect.width > 8 && rect.height > 8 && rect.bottom > 0 && rect.top < window.innerHeight;
      };
      const glyph = /[\u25CC\u25D0-\u25D5\u25E6\u27F3\u21BB\u23F3]/;
      const spinnerClass = (el: Element) => {
        const cls = typeof el.className === "string" ? el.className : "";
        return /spinner|(?:^|\s)spin(?:\s|$)|animate-spin/i.test(cls);
      };
      let busy = false;
      let goToCart = false;
      for (const button of Array.from(document.querySelectorAll("button, a, [role='button']"))) {
        if (!visible(button)) continue;
        const shown = ((button as HTMLElement).innerText || "").replace(/\s+/g, " ").trim();
        const name = shown || (button.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
        const disabled = (button as HTMLButtonElement).disabled || button.getAttribute("aria-disabled") === "true" || button.getAttribute("aria-busy") === "true";
        const marked = spinnerClass(button);
        const childSpin = Array.from(button.querySelectorAll("[class*='spinner' i], [class*='spin' i], [class*='loading' i]")).some((el) => visible(el) && spinnerClass(el));
        const spinning = disabled || marked || glyph.test(name) || childSpin;
        if (/go to cart/i.test(name) && !/add to cart/i.test(name)) {
          if (!spinning) goToCart = true;
          continue;
        }
        if (/add to cart/i.test(name) && spinning) busy = true;
      }
      return { busy, goToCart };
    })
    .catch(() => ({ busy: false, goToCart: false }));
}

/** The Add To Cart control is still showing a spinner, or it is disabled while the add is in progress. */
export async function addToCartSpinning(page: Page): Promise<boolean> {
  return (await addToCartControl(page)).busy;
}

/** The button has switched to Go to Cart and is not spinning or disabled. */
export async function addToCartReady(page: Page): Promise<boolean> {
  const state = await addToCartControl(page);
  return state.goToCart && !state.busy;
}

async function chromeBusy(page: Page): Promise<boolean> {
  const busy = await page
    .evaluate(() => {
      const shown = (el: Element, minW: number, minH: number) => {
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) < 0.05) return false;
        const rect = el.getBoundingClientRect();
        return rect.width >= minW && rect.height >= minH && rect.bottom > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth && rect.right > 0;
      };
      const skeleton = Array.from(document.querySelectorAll("[class*='skeleton' i], [class*='shimmer' i], [class*='pulse' i]")).some((el) => {
        if (!shown(el, 40, 12)) return false;
        const text = (el.textContent || "").replace(/\s+/g, " ").trim();
        return text.length < 2;
      });
      const widget = (el: Element) => Boolean(el.closest("[role='alert'], [role='status'], [class*='toast' i], [class*='chat' i], [id*='chat' i]"));
      const spin = Array.from(document.querySelectorAll("[class*='spinner' i], [class*='spin' i], [aria-busy='true']")).some((el) => {
        if (!shown(el, 8, 8) || widget(el)) return false;
        if (el.getAttribute("aria-busy") === "true") {
          const label = ((el as HTMLElement).innerText || "").replace(/\s+/g, " ");
          return /add to cart/i.test(label);
        }
        const cls = typeof el.className === "string" ? el.className : "";
        return /spinner|(?:^|\s)spin(?:\s|$)|animate-spin/i.test(cls);
      });
      return skeleton || spin;
    })
    .catch(() => false);
  return busy || (await addToCartSpinning(page));
}

async function waitForQuiet(page: Page, maxMs: number): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < maxMs) {
    if (!(await chromeBusy(page))) return true;
    const remaining = maxMs - (Date.now() - started);
    if (remaining <= 0) break;
    await page.waitForTimeout(Math.min(250, remaining));
  }
  return false;
}

/** Grey cards and button spinners in view. Returns true when they have cleared. */
export async function settleChrome(page: Page, maxMs = 4_000): Promise<boolean> {
  if (await waitForQuiet(page, maxMs)) return true;
  const scrollMs = Math.min(3_000, maxMs);
  await page.evaluate(() => window.scrollBy(0, Math.round(window.innerHeight * 0.8))).catch(() => {});
  await waitForQuiet(page, scrollMs);
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
  return waitForQuiet(page, scrollMs);
}

/** Wait until Add To Cart has become Go to Cart. Returns false if the button is still busy or unchanged. */
export async function settleAddToCart(page: Page, maxMs = 6_000): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < maxMs) {
    if (await addToCartReady(page)) return true;
    const remaining = maxMs - (Date.now() - started);
    if (remaining <= 0) break;
    await page.waitForTimeout(Math.min(300, remaining));
  }
  return false;
}

/** Wait out a cart drawer spinner so the screenshot shows the item, not the spin. */
export async function settleCart(page: Page, maxMs = 8_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < maxMs) {
    const state = await page
      .evaluate(() => {
        const visible = (el: Element) => {
          const style = getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) < 0.05) return false;
          const rect = (el as HTMLElement).getBoundingClientRect();
          return rect.width > 10 && rect.height > 10 && rect.bottom > 0 && rect.top < window.innerHeight;
        };
        const spinning = Array.from(document.querySelectorAll("[class*='spinner' i], [class*='spin' i], [aria-busy='true']")).some(visible);
        const text = (document.body?.innerText || "").replace(/\s+/g, " ");
        return { spinning, text, url: location.href };
      })
      .catch(() => null);
    if (state && cartSurfaceReady(state.url, state.text, state.spinning)) return;
    const remaining = maxMs - (Date.now() - started);
    if (remaining <= 0) break;
    await page.waitForTimeout(Math.min(350, remaining));
  }
}
