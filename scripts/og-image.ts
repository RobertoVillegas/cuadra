import { chromium } from "@playwright/test";

// Draws the image shown when each page is shared. Run it after changing anything in scripts/og.
const IMAGES = ["portada", "iva-7"];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
for (const name of IMAGES) {
  await page.goto(new URL(`og/${name}.html`, import.meta.url).href);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.screenshot({ path: new URL(`../public/og/${name}.png`, import.meta.url).pathname });
}
await browser.close();
