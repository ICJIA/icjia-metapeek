import { test, expect, type Page } from "@playwright/test";

/**
 * The page asks the server whether the og:image answers (0.25.0), so a dead
 * image fails here as it does in /api/analyze and the CLI. Before, the page
 * knew only that the image had not loaded in the browser, and could only warn.
 */

const IMAGE = "https://www.example.org/og.png";

const HEAD = `<html lang="en"><head>
<meta charset="utf-8">
<title>Annual Report</title>
<meta name="description" content="The agency's annual report.">
<link rel="canonical" href="https://www.example.org/report">
<meta property="og:title" content="Annual Report">
<meta property="og:description" content="The agency's annual report.">
<meta property="og:image" content="${IMAGE}">
</head></html>`;

/** Mocks the API; the image itself never loads in the browser. */
async function analyze(page: Page, image: unknown) {
  const aiCheckUrls: string[] = [];
  await page.route(IMAGE, (route) => route.abort());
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
        head: HEAD,
        bodySnippet: "Annual report body text ".repeat(20),
        fetchedAt: new Date().toISOString(),
        timing: 120,
      },
    }),
  );
  await page.route("**/api/ai-check*", (route) => {
    aiCheckUrls.push(route.request().url());
    return route.fulfill({
      json: { ok: true, robotsTxt: null, llmsTxt: null, sitemap: null, image },
    });
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.fill('input[type="url"]', "https://example.org/report");
  await page.getByRole("button", { name: "Fetch", exact: true }).click();
  await expect(page.getByTestId("indexability")).toBeVisible({ timeout: 15000 });
  return aiCheckUrls;
}

test("an og:image the server cannot reach fails the page", async ({ page }) => {
  const aiCheckUrls = await analyze(page, { reachable: false });

  await expect(page.getByText("og:image URL is not reachable").first()).toBeVisible();
  await expect(page.getByText("Grade: F", { exact: true })).toBeVisible();
  // The image was sent along with the site check, not in a call of its own.
  expect(aiCheckUrls).toHaveLength(1);
  expect(new URL(aiCheckUrls[0]!).searchParams.get("image")).toBe(IMAGE);
});

test("an og:image URL that serves a web page fails the page", async ({ page }) => {
  await analyze(page, { reachable: true, contentType: "text/html; charset=utf-8" });

  await expect(
    page.getByText("og:image does not serve an image content-type").first(),
  ).toBeVisible();
  await expect(page.getByText("Grade: F", { exact: true })).toBeVisible();
});

test("an image only the browser could not load is still just a warning", async ({ page }) => {
  // The server reached it: hotlink protection, not a dead link.
  await analyze(page, { reachable: true, contentType: "image/png" });

  await expect(page.getByText("og:image URL is not reachable")).toHaveCount(0);
  await expect(page.getByText("Grade: F", { exact: true })).toHaveCount(0);
});

test("with no answer from the probe, the browser's warning stands", async ({ page }) => {
  await analyze(page, null);

  await expect(page.getByText(/og:image could not be verified/).first()).toBeVisible();
  await expect(page.getByText("Grade: F", { exact: true })).toHaveCount(0);
});

/**
 * Paste HTML mode (0.26.0): the HTML stays in the browser; only the og:image
 * URL is sent, to /api/image-probe.
 */
async function paste(page: Page, image: unknown, status = 200) {
  const probeUrls: string[] = [];
  const otherApiCalls: string[] = [];
  await page.route(IMAGE, (route) => route.abort());
  await page.route("**/api/image-probe*", (route) => {
    probeUrls.push(route.request().url());
    return route.fulfill({ status, json: { ok: true, image } });
  });
  page.on("request", (request) => {
    const url = request.url();
    if (/\/api\/(fetch|ai-check|analyze)/.test(url)) otherApiCalls.push(url);
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.click('button:has-text("Paste HTML")');
  await page.locator("textarea").first().fill(HEAD);
  await expect(page.getByTestId("indexability")).toBeVisible({ timeout: 10000 });
  await expect.poll(() => probeUrls.length, { timeout: 10000 }).toBeGreaterThan(0);
  return { probeUrls, otherApiCalls };
}

test("paste mode: a dead og:image fails the page, and only its URL is sent", async ({ page }) => {
  const { probeUrls, otherApiCalls } = await paste(page, { reachable: false });

  await expect(page.getByText("og:image URL is not reachable").first()).toBeVisible();
  await expect(page.getByText("Grade: F", { exact: true })).toBeVisible();
  expect(probeUrls).toHaveLength(1);
  const sent = new URL(probeUrls[0]!);
  expect([...sent.searchParams.keys()]).toEqual(["url"]);
  expect(sent.searchParams.get("url")).toBe(IMAGE);
  expect(otherApiCalls).toEqual([]);
});

test("paste mode: when the probe is refused, the browser's warning stands", async ({ page }) => {
  await paste(page, null, 429);

  await expect(page.getByText(/og:image could not be verified/).first()).toBeVisible();
  await expect(page.getByText("Grade: F", { exact: true })).toHaveCount(0);
});
