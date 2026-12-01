import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";

type CaptureResult = {
  mode: string;
  price?: string;
  items?: Array<{ asin: string; price: string }>;
};

async function loadScraper(page: import("@playwright/test").Page) {
  const source = await readFile(
    path.resolve(process.cwd(), "extensions/aitrade-assistant/scraper-amazon.js"),
    "utf8",
  );
  await page.addScriptTag({ content: source.replace("(function () {", "window.__capture = (function () {") });
  return page.evaluate(() => (window as unknown as { __capture: CaptureResult }).__capture);
}

test.describe("Chrome 扩展 Amazon 价格采集", () => {
  test("详情页主售价不被旁边单价或划线原价误伤", async ({ page }) => {
    await page.setContent(`
      <div id="corePriceDisplay_desktop_feature_div">
        <div class="a-section a-spacing-small">
          <span class="priceToPay">
            <span class="a-price" data-a-size="l">
              <span class="a-offscreen">$29.99</span>
              <span aria-hidden="true"><span class="a-price-symbol">$</span><span class="a-price-whole">29<span class="a-price-decimal">.</span></span><span class="a-price-fraction">99</span></span>
            </span>
          </span>
          <span class="pricePerUnit">(<span class="a-price" data-a-size="mini"><span class="a-offscreen">$1.00</span></span>/count)</span>
          <span class="basisPrice"><span class="a-text-price" data-a-strike="true"><span class="a-offscreen">$59.99</span></span></span>
        </div>
      </div>
      <span id="productTitle">E2E Fixture Product</span>
    `);
    const capture = await loadScraper(page);
    expect(capture.mode).toBe("detail");
    expect(capture.price).toBe("29.99");
  });

  test("搜索页卡片主售价可采集且去重上限 20", async ({ page }) => {
    const cards = Array.from({ length: 22 }, (_, index) => {
      const asin = `B0E2EFX${String(index).padStart(3, "0")}`;
      return `
        <div data-component-type="s-search-result" data-asin="${asin}">
          <h2><span>Fixture Product ${index}</span></h2>
          <div class="a-section">
            <span class="priceToPay"><span class="a-price"><span class="a-price-whole">${19 + index}</span><span class="a-price-fraction">99</span></span></span>
            <span class="pricePerUnit">($0.50/count)</span>
          </div>
        </div>
      `;
    }).join("");
    await page.setContent(cards);
    const capture = await loadScraper(page);
    expect(capture.mode).toBe("serp");
    expect(capture.items?.length).toBe(20);
    expect(capture.items?.[0]?.price).toBe("19.99");
    expect(capture.items?.[1]?.price).toBe("20.99");
  });
});