import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { readProductDetails, watchProductPayloads } from "../lib/browser.ts";
import { foreignEdition, languageFromEmbedded } from "../lib/evidence.ts";
import { addToCartReady, addToCartSpinning, settleAddToCart, settleCart, settleChrome, settlePage } from "../lib/settle.ts";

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

test("an Add To Cart button with a spinner is not settled until it says Go to Cart", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><body>
      <button id="add" disabled style="width:180px;height:44px">\u25CC Add To Cart</button>
      <p>Added to cart successfully!</p>
      <script>
        setTimeout(() => {
          const button = document.getElementById("add");
          button.disabled = false;
          button.textContent = "Go to Cart";
        }, 700);
      </script>
    </body>`);
    assert.equal(await addToCartSpinning(page), true);
    assert.equal(await addToCartReady(page), false);
    const started = Date.now();
    const ready = await settleAddToCart(page, 3_000);
    const elapsed = Date.now() - started;
    assert.equal(ready, true);
    assert.equal(await addToCartReady(page), true);
    assert.match(await page.locator("#add").innerText(), /Go to Cart/);
    assert.ok(elapsed >= 500, `settled while the button was still spinning (${elapsed}ms)`);
    await page.setContent(`<!doctype html><body>
      <button disabled style="width:180px;height:44px">\u25CC Add To Cart</button>
      <p>Added to cart successfully!</p>
    </body>`);
    const stuck = await settleAddToCart(page, 600);
    assert.equal(stuck, false);
    assert.equal(await addToCartSpinning(page), true);
  } finally {
    await browser.close();
  }
});

test("Go to Cart is settled even when a hidden spinner and a chat widget remain", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><body>
      <button id="add" style="width:180px;height:44px">
        <span style="display:none">Add To Cart</span>
        <span class="spinner" style="display:none;width:16px;height:16px"></span>
        Go to Cart
      </button>
      <span>1</span>
      <div class="chat-widget" style="position:fixed;right:12px;bottom:12px">
        <div class="spinner" aria-busy="true" style="width:28px;height:28px;background:#6c5ce7"></div>
      </div>
      <div role="status" class="toast">Added to cart successfully!</div>
    </body>`);
    assert.equal(await addToCartSpinning(page), false);
    assert.equal(await addToCartReady(page), true);
    const started = Date.now();
    const quiet = await settleChrome(page, 1_200);
    assert.equal(quiet, true);
    assert.ok(Date.now() - started < 1_000, "a chat spinner kept the page unsettled");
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

test("client navigation reads the book language from the response, then from the Product Details tab", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const payloads = watchProductPayloads(page);
    const record = JSON.stringify({ iSBN13: "9789390085255", publisherName: "Manjul Publishing House Pvt Ltd", language: "Hindi" });
    await page.route("**/api/product/9789390085255", (route) => route.fulfill({ status: 200, contentType: "application/json", body: record }));
    await page.route("**/book/atomic-habits-james-clear/9789390085255", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html",
        body: `<!doctype html><body>
          <h1>Atomic Habits: Chote Badlav, Asadharan Parinaam</h1>
          <button>Add To Cart</button>
          <script>fetch("/api/product/9789390085255").then(() => { document.body.dataset.loaded = "1"; });</script>
        </body>`,
      }),
    );
    await page.goto("https://www.bookswagon.com/book/atomic-habits-james-clear/9789390085255");
    await page.waitForFunction(() => document.body.dataset.loaded === "1");
    const scripts = await page.evaluate(() => Array.from(document.scripts).map((script) => script.textContent || "").join("\n"));
    assert.equal(/"language"\s*:\s*"Hindi"/.test(scripts), false);
    let heard = "";
    for (let attempt = 0; attempt < 20 && !heard; attempt += 1) {
      heard = languageFromEmbedded(payloads.read(), "9789390085255") || "";
      if (!heard) await page.waitForTimeout(50);
    }
    assert.equal(heard, "Hindi");
    assert.equal(foreignEdition("Add To Cart", "Atomic Habits", { title: "Atomic Habits: Chote Badlav, Asadharan Parinaam", embeddedLanguage: heard }), "Hindi");

    await page.setContent(`<!doctype html><body>
      <h1>Atomic Habits: Chote Badlav, Asadharan Parinaam</h1>
      <div role="tablist"><button role="tab">Product Details</button></div>
      <dl id="details" hidden></dl>
      <script>
        document.querySelector("[role=tab]").addEventListener("click", () => {
          const list = document.getElementById("details");
          list.hidden = false;
          list.innerHTML = "<dt>Language</dt><dd>Hindi</dd>";
        });
      </script>
    </body>`);
    const details = await readProductDetails(page);
    assert.match(details, /Language Hindi/);
    assert.equal(foreignEdition("Add To Cart", "Atomic Habits", { title: "Atomic Habits: Chote Badlav, Asadharan Parinaam", details }), "Hindi");
  } finally {
    await browser.close();
  }
});
