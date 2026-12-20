// Regenerates the README's full-analysis screenshot (public/screenshot.jpg).
//
//   pnpm dev                      # in another terminal (localhost:3000)
//   node scripts/take-screenshot.js
//
// SCREENSHOT_BASE_URL  the running app        (default http://localhost:3000)
// SCREENSHOT_TARGET    the page it analyzes   (default https://audit.icjia.app,
//                      the page in the CLI screenshot, so the two can be compared)
import { chromium } from 'playwright';

const BASE_URL = process.env.SCREENSHOT_BASE_URL || 'http://localhost:3000';
const TARGET = process.env.SCREENSHOT_TARGET || 'https://audit.icjia.app';
const OUTPUT = 'public/screenshot.jpg';

async function takeScreenshot() {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
  });
  const page = await context.newPage();

  await page.goto(BASE_URL, { waitUntil: 'networkidle' });

  // Analyze the target the way a visitor would: type the URL, press Fetch.
  await page.fill('input[type="url"]', TARGET);
  await page.getByRole('button', { name: 'Fetch', exact: true }).click();

  // The indexability card appears once the page has been analyzed; the site
  // checks (robots.txt, sitemap, og:image probe) and the image follow.
  await page.getByTestId('indexability').waitFor({ timeout: 30000 });
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(3000);

  // Scroll through the page so everything below the fold is rendered
  await page.evaluate(() => {
    return new Promise((resolve) => {
      let totalHeight = 0;
      const distance = 500;
      const timer = setInterval(() => {
        const scrollHeight = document.body.scrollHeight;
        window.scrollBy(0, distance);
        totalHeight += distance;

        if (totalHeight >= scrollHeight) {
          clearInterval(timer);
          window.scrollTo(0, 0);
          resolve();
        }
      }, 100);
    });
  });
  await page.waitForTimeout(2000);

  await page.screenshot({ path: OUTPUT, fullPage: true, type: 'jpeg', quality: 82 });

  await browser.close();
  console.log(`Screenshot saved to ${OUTPUT}`);
}

takeScreenshot().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
