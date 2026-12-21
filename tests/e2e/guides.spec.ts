import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/**
 * The guides (0.29.0): the index, a guide page, and the "How to fix this"
 * link that takes a check that did not pass to the guide explaining it.
 */

const scan = async (page: Page) =>
  (
    await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      // Nuxt's dev-only error badge, absent from the built site.
      .exclude("nuxt-error-overlay-badge")
      .analyze()
  ).violations;

async function scanBothThemes(page: Page) {
  expect(await scan(page)).toEqual([]);
  const before = await page.evaluate(() => document.documentElement.className);
  await page.getByRole("button", { name: /^Switch to (light|dark) mode$/ }).click();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.className))
    .not.toBe(before);
  expect(await scan(page)).toEqual([]);
}

test("the guides index lists every group and links to a guide", async ({ page }) => {
  await page.goto("/guides");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("What each check means");
  for (const group of ["Link previews", "Search results", "AI systems and agents"]) {
    await expect(page.getByRole("heading", { level: 2, name: group })).toBeVisible();
  }
  await scanBothThemes(page);

  await page.getByRole("link", { name: /Writing an llms\.txt that passes/ }).click();
  await expect(page).toHaveURL(/\/guides\/llms-txt$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Writing an llms.txt that passes");
});

test("a guide page has its sections, code and tables, and is accessible in both themes", async ({ page }) => {
  await page.goto("/guides/og-image");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("og:image");
  await expect(page.getByRole("navigation", { name: "On this page" })).toBeVisible();
  await expect(page.getByRole("table").first()).toBeVisible();
  await expect(page.locator("pre").first()).toContainText('property="og:image"');
  await expect(page).toHaveTitle(/og:image \| MetaPeek$/);
  await scanBothThemes(page);
});

test("an unknown guide is a 404, not a blank page", async ({ page }) => {
  const response = await page.goto("/guides/no-such-guide");
  expect(response?.status()).toBe(404);
});

test("a check that does not pass links to the guide that explains it", async ({ page }) => {
  await page.route("**/api/fetch", (route) =>
    route.fulfill({
      json: {
        ok: true,
        url: "https://example.org/report",
        finalUrl: "https://example.org/report",
        statusCode: 200,
        redirectChain: [],
        xRobotsTag: null,
        contentType: "text/html",
        // No og:image, no canonical, no JSON-LD.
        head: `<html lang="en"><head><meta charset="utf-8"><title>Annual Report</title>
<meta name="description" content="The agency's annual report, with funding totals and evaluation findings for the year.">
<meta property="og:title" content="Annual Report">
<meta property="og:description" content="The agency's annual report."></head></html>`,
        bodySnippet: "Annual report body text ".repeat(20),
        fetchedAt: new Date().toISOString(),
        timing: 120,
      },
    }),
  );
  await page.route("**/api/ai-check*", (route) =>
    route.fulfill({
      json: { ok: true, robotsTxt: "User-agent: *\nAllow: /\n", llmsTxt: "https://example.org/a\nhttps://example.org/b\n".repeat(3), ardJson: null, sitemap: null },
    }),
  );

  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.fill('input[type="url"]', "https://example.org/report");
  await page.getByRole("button", { name: "Fetch", exact: true }).click();
  await expect(page.getByTestId("indexability")).toBeVisible({ timeout: 15000 });

  const links = page.getByRole("link", { name: /^How to fix this/ });
  await expect(links.first()).toBeVisible();
  const targets = await links.evaluateAll((els) => els.map((el) => el.getAttribute("href")));
  expect(targets).toContain("/guides/og-image");
  expect(targets).toContain("/guides/llms-txt");
  expect(targets).toContain("/guides/structured-data");
  // A check that passed carries no link: the title is fine on this page.
  expect(targets).not.toContain("/guides/title-and-description");

  const llms = page.locator('a[href="/guides/llms-txt"]', { hasText: "How to fix this" });
  await expect(llms).toHaveAccessibleName(/How to fix this\s*: Writing an llms\.txt that passes/);
  await llms.click();
  await expect(page).toHaveURL(/\/guides\/llms-txt$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Writing an llms.txt that passes");
});
