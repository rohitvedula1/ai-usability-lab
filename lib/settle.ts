// Wait until a navigation has finished drawing. Screenshots and the
// completed check both use this, so a two-second skeleton is not the evidence.

import type { Page } from "playwright";
import { productPagePending, resultsVisible } from "./evidence.ts";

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
    const loading = isLoading(last) || productPagePending(page.url(), last.text);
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
  const loading = isLoading(last) || productPagePending(page.url(), last.text);
  return { settled: !loading, stillLoading: loading, textLength: last.textLength, imagesReady: last.imagesPending === 0 };
}

function isLoading(state: { skeletonCount: number; text: string }): boolean {
  return state.skeletonCount >= 2 && !resultsVisible(state.text);
}

async function probe(page: Page): Promise<{ skeletonCount: number; text: string; textLength: number; imagesPending: number }> {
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
    ].join(",");
    let imagesPending = 0;
    for (const img of Array.from(document.images)) {
      const rect = img.getBoundingClientRect();
      const inView = rect.bottom > 0 && rect.top < window.innerHeight && rect.width > 24 && rect.height > 24;
      if (!inView || !img.getAttribute("src")) continue;
      if (!img.complete) imagesPending += 1;
    }
    let skeletonCount = 0;
    for (const el of document.querySelectorAll(selector)) {
      if (!visible(el)) continue;
      const text = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (text.length > 80 && /[₹$€£]\s?\d/.test(text)) continue;
      skeletonCount += 1;
    }
    const text = (document.body?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 8000);
    return { skeletonCount, text, imagesPending };
  });
  return { ...data, textLength: data.text.length };
}
