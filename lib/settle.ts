// Wait until a navigation has finished drawing. Screenshots and the
// completed check both use this, so a two-second skeleton is not the evidence.

import type { Page } from "playwright";
import { resultsVisible } from "./evidence.ts";

export interface SettleState {
  settled: boolean;
  stillLoading: boolean;
  textLength: number;
}

const MAX_WAIT_MS = 12_000;

export async function settlePage(page: Page, maxMs = MAX_WAIT_MS): Promise<SettleState> {
  const started = Date.now();
  await page.waitForLoadState("networkidle", { timeout: Math.min(2_500, maxMs) }).catch(() => {});
  let previous = -1;
  let stable = 0;
  let last = await probe(page);
  while (Date.now() - started < maxMs) {
    const loading = isLoading(last);
    if (!loading && last.textLength > 40 && last.textLength === previous) {
      stable += 1;
      if (stable >= 2) return { settled: true, stillLoading: false, textLength: last.textLength };
    } else {
      stable = 0;
    }
    previous = last.textLength;
    const remaining = maxMs - (Date.now() - started);
    if (remaining <= 0) break;
    await page.waitForTimeout(Math.min(450, remaining));
    last = await probe(page);
  }
  const loading = isLoading(last);
  return { settled: !loading, stillLoading: loading, textLength: last.textLength };
}

function isLoading(state: { skeletonCount: number; text: string }): boolean {
  return state.skeletonCount >= 2 && !resultsVisible(state.text);
}

async function probe(page: Page): Promise<{ skeletonCount: number; text: string; textLength: number }> {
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
    let skeletonCount = 0;
    for (const el of document.querySelectorAll(selector)) {
      if (!visible(el)) continue;
      const text = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (text.length > 80 && /[₹$€£]\s?\d/.test(text)) continue;
      skeletonCount += 1;
    }
    const text = (document.body?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 8000);
    return { skeletonCount, text };
  });
  return { ...data, textLength: data.text.length };
}
