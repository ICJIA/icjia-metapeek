import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/**
 * SEO insights added in 0.20.0: the indexability verdict and the checks fed
 * by response metadata (status, redirects, X-Robots-Tag), robots.txt and the
 * sitemap. The API is mocked so each state is deterministic.
 */

const HEAD = (extra = "") => `<html lang="en"><head>
<meta charset="utf-8">
<title>Annual Report</title>
<meta name="description" content="The agency's annual report.">
<link rel="canonical" href="https://www.example.org/report">
<meta property="og:title" content="Annual Report">
<meta property="og:description" content="The agency's annual report.">
<meta property="og:image" content="https://www.example.org/og.png">
${extra}
</head></html>`;

async function mockApi(
  page: Page,
  fetchBody: Record<string, unknown>,
  aiCheck: Record<string, unknown>,
) {
  await page.route("**/api/fetch", (route) =>
    route.fulfill({
      json: {
        ok: true,
        url: "https://example.org/report",
        finalUrl: "https://www.example.org/report",
        statusCode: 200,
        redirectChain: [],
        xRobotsTag: null,
        contentType: "text/html",
        bodySnippet: "Annual report body text ".repeat(20),
        fetchedAt: new Date().toISOString(),
        timing: 120,
        ...fetchBody,
      },
    }),
  );
  await page.route("**/api/ai-check*", (route) =>
    route.fulfill({ json: { ok: true, llmsTxt: null, ...aiCheck } }),
  );
}

/**
 * Scans the whole page as loaded, then the SEO Insights panel again in the
 * other colour mode. (Only the panel: the rest of the page has light-mode
 * contrast failures that predate this feature and are tracked separately.)
 */
async function expectNoViolationsInBothThemes(page: Page) {
  const scan = async (scope?: string) =>
    (
      await (scope ? new AxeBuilder({ page }).include(scope) : new AxeBuilder({ page }))
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze()
    ).violations;
  expect(await scan()).toEqual([]);
  const before = await page.evaluate(() => document.documentElement.className);
  await page.getByRole("button", { name: /^Switch to (light|dark) mode$/ }).click();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.className))
    .not.toBe(before);
  expect(await scan('[data-testid="seo-insights-panel"]')).toEqual([]);
}

async function analyze(page: Page) {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.fill('input[type="url"]', "https://example.org/report");
  await page.getByRole("button", { name: "Fetch", exact: true }).click();
  await expect(page.getByTestId("indexability")).toBeVisible({ timeout: 15000 });
}

test("an indexable page gets a clean verdict, with site-level checks filled in", async ({ page }) => {
  await mockApi(
    page,
    { head: HEAD() },
    {
      robotsTxt: "User-agent: *\nDisallow: /admin/\nSitemap: https://www.example.org/sitemap.xml",
      sitemap: {
        url: "https://www.example.org/sitemap.xml",
        declaredInRobots: true,
        status: "found",
        kind: "urlset",
        entryCount: 42,
        containsPage: true,
      },
    },
  );
  await analyze(page);

  const card = page.getByTestId("indexability");
  await expect(card.getByRole("heading")).toHaveText("Indexability: Indexable");
  await expect(card).toContainText("Googlebot may crawl this path");
  await expect(card).toContainText("Points to this page");
  await expect(page.getByText("42 URLs, including this page")).toBeVisible();
  await expect(page.getByText("The URL answers directly, with no redirect.")).toBeVisible();

  await expectNoViolationsInBothThemes(page);
});

test("a blocked page says what is blocking it", async ({ page }) => {
  await mockApi(
    page,
    {
      head: HEAD('<meta name="robots" content="noindex, nofollow">'),
      xRobotsTag: "noindex",
      redirectChain: [
        { status: 302, from: "https://example.org/report", to: "https://example.org/report/" },
        { status: 301, from: "https://example.org/report/", to: "https://www.example.org/report" },
      ],
    },
    {
      robotsTxt: "User-agent: *\nDisallow: /report",
      sitemap: { url: "https://www.example.org/sitemap.xml", declaredInRobots: false, status: "missing" },
    },
  );
  await analyze(page);

  const card = page.getByTestId("indexability");
  await expect(card.getByRole("heading")).toHaveText("Indexability: Not indexable");
  await expect(card).toContainText("tells search engines not to index this page");
  await expect(card).toContainText("X-Robots-Tag: noindex");
  await expect(card).toContainText("Googlebot is not allowed to crawl this path (Disallow: /report)");
  await expect(card).toContainText("never see the noindex");
  await expect(page.getByText("2 redirects before the page loads.", { exact: false })).toBeVisible();
  await expect(page.getByText("No sitemap found", { exact: false })).toBeVisible();

  await expectNoViolationsInBothThemes(page);
});

test("paste mode reports server-side signals as not checked", async ({ page }) => {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.click('button:has-text("Paste HTML")');
  await page.click('button:has-text("Load Example")');
  const card = page.getByTestId("indexability");
  await expect(card).toBeVisible({ timeout: 10000 });
  await expect(card).toContainText("Server-side signals were not checked");
  await expect(page.getByText("Checking the site's sitemap…")).toHaveCount(0);
});
