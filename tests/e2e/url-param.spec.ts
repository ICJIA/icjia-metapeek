import { test, expect } from "@playwright/test";

/**
 * Shareable links: /?url=<address> fills the URL field (and does not fetch;
 * the visitor still presses the button).
 *
 * This only failed on the deployed site, where "/" is prerendered: Nuxt
 * hydrates a prerendered page without its query string and restores it after
 * mount, so reading route.query in onMounted found nothing. The dev server
 * does not prerender, so to see the original failure run this against a
 * production build: `pnpm build`, serve ./.output/public, and point
 * PLAYWRIGHT_BASE_URL at it.
 */
test("?url= fills the URL field without fetching", async ({ page }) => {
  let fetched = false;
  await page.route("**/api/fetch", (route) => {
    fetched = true;
    return route.abort();
  });

  await page.goto("/?url=https%3A%2F%2Fexample.org%2Freport");

  await expect(page.locator("#url-input")).toHaveValue(
    "https://example.org/report",
  );
  expect(fetched).toBe(false);
});
