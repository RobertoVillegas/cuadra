import { chromium } from "@playwright/test";

// Draws the image shown when the calculator is shared. Run it after changing scripts/og/iva-7.html.
const source = new URL("og/iva-7.html", import.meta.url);
const output = new URL("../public/og/iva-7.png", import.meta.url);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.goto(source.href);
await page.evaluate(async () => {
  await document.fonts.ready;
});
await page.screenshot({ path: output.pathname });
await browser.close();
