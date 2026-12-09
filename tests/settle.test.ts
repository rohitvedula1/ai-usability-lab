import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { settleCart, settlePage } from "../lib/settle.ts";

test("a skeleton screen is not captured as the result once listings render", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><body>
      <div id="skel">
        ${Array.from({ length: 4 }, () => '<div class="skeleton-card" style="width:220px;height:140px;background:#ddd;margin:8px"></div>').join("")}
      </div>
      <div id="results" hidden>
        <h1>288 OYOs in Delhi, India</h1>
        <p>Hotel One rating 4.2 ₹529</p>
        <p>Hotel Two rating 4.6 ₹799</p>
      </div>
      <script>
        setTimeout(() => {
          document.getElementById("skel").remove();
          document.getElementById("results").hidden = false;
        }, 2000);
      </script>
    </body>`);
    const started = Date.now();
    const state = await settlePage(page);
    const elapsed = Date.now() - started;
    const text = await page.locator("body").innerText();
    assert.equal(state.stillLoading, false);
    assert.equal(state.settled, true);
    assert.match(text, /288 OYOs in Delhi/);
    assert.match(text, /₹529/);
    assert.ok(elapsed >= 1_800, `settled too early (${elapsed}ms)`);
    assert.ok(elapsed < 12_000, `settled too late (${elapsed}ms)`);
  } finally {
    await browser.close();
  }
});

test("a product url with no add-to-cart control stays unsettled", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.route("**/*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html",
        body: `<!doctype html><body>
          <div style="width:480px;height:640px;background:#d0d0d0"></div>
          <div style="width:280px;height:28px;background:#e4e4e4;margin-top:12px"></div>
        </body>`,
      }),
    );
    await page.goto("https://www.bookswagon.com/book/atomic-habits/9781847941831");
    const state = await settlePage(page, 900);
    assert.equal(state.stillLoading, true);
    const text = await page.locator("body").innerText();
    assert.equal(/add to cart/i.test(text), false);
  } finally {
    await browser.close();
  }
});

test("a spinning cart panel is not treated as ready until the item replaces the spinner", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.route("**/*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html",
        body: `<!doctype html><body>
          <div class="spinner" aria-busy="true" style="width:48px;height:48px;background:#ccc"></div>
          <p>Added to cart successfully!</p>
          <script>
            setTimeout(() => {
              document.body.innerHTML = "<h1>Shopping Cart</h1><p>Atomic Habits Rs 1908 1 Proceed to Checkout</p>";
            }, 900);
          </script>
        </body>`,
      }),
    );
    await page.goto("https://www.bookswagon.com/cart");
    const started = Date.now();
    await settleCart(page, 3_000);
    const elapsed = Date.now() - started;
    const text = await page.locator("body").innerText();
    assert.match(text, /Proceed to Checkout/);
    assert.ok(elapsed >= 700, `returned while the spinner was still up (${elapsed}ms)`);
  } finally {
    await browser.close();
  }
});

test("placeholders that never clear stay marked as still loading", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><body>
      <div class="skeleton-card" style="width:220px;height:140px;background:#ddd"></div>
      <div class="shimmer-card" style="width:220px;height:140px;background:#eee"></div>
      <p>Loading hotels</p>
    </body>`);
    const state = await settlePage(page, 1_200);
    assert.equal(state.stillLoading, true);
    assert.equal(state.settled, false);
  } finally {
    await browser.close();
  }
});
