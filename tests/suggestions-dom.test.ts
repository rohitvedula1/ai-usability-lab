import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { settleSuggestions } from "../lib/journey.ts";

test("a div/span dropdown is selected after the loading dots clear", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><body>
      <label>Where to? <input id="q" type="text" /></label>
      <div class="d-popup geoSuggestionsList" id="list"></div>
      <script>
        const q = document.getElementById("q");
        q.addEventListener("input", () => {
          const list = document.getElementById("list");
          list.textContent = "●●●";
          setTimeout(() => {
            list.innerHTML = "";
            for (const name of ["Bangalore, Karnataka, India", "Mangalore, Karnataka, India", "Majestic, Bengaluru"]) {
              const row = document.createElement("div");
              row.className = "oyo-row";
              const text = document.createElement("div");
              text.className = "geoSuggestionsList__locationText";
              const span = document.createElement("span");
              span.className = "geoSuggestionsList__locationName";
              span.textContent = name;
              text.appendChild(span);
              row.appendChild(text);
              row.addEventListener("click", () => { document.body.dataset.picked = name; });
              span.addEventListener("click", () => { document.body.dataset.picked = name; });
              list.appendChild(row);
            }
          }, 700);
        });
      </script>
    </body>`);
    await page.locator("#q").click();
    await page.locator("#q").fill("Bangalore");
    await page.locator("#q").dispatchEvent("input");
    const result = await settleSuggestions(page, "Bangalore");
    const picked = await page.evaluate(() => document.body.dataset.picked || "");
    assert.equal(picked, "Bangalore, Karnataka, India");
    assert.equal(result.picked, "Bangalore, Karnataka, India");
    assert.equal(result.loadingSeen, true);
  } finally {
    await browser.close();
  }
});
