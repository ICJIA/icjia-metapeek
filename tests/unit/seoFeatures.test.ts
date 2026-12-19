/**
 * Tests for the 0.20.0 SEO features: robots.txt rule evaluation, structured
 * data validation, pixel-width truncation, sitemap summaries, the
 * indexability verdict, raw-vs-rendered comparison, and the insight checks
 * built on them.
 */
import { describe, it, expect } from "vitest";
import { parseMetaTags } from "../../shared/parser";
import {
  parseRobotsTxt,
  matchesPattern,
  isPathAllowed,
  extractSitemaps,
} from "../../shared/robots-txt";
import { validateStructuredData } from "../../shared/structured-data";
import {
  estimatePixelWidth,
  fitToSerp,
  SERP_TITLE,
  SERP_DESCRIPTION,
} from "../../shared/serp-width";
import { summarizeSitemap, comparableUrl } from "../../shared/sitemap";
import { assessIndexability, headerBlocksIndexing } from "../../shared/indexability";
import { diffRenderedTags } from "../../shared/render-diff";
import { assessSeoInsights } from "../../shared/seo-insights";

const page = (head: string) => parseMetaTags(`<html lang="en"><head>${head}</head><body></body></html>`);
const check = (result: ReturnType<typeof assessSeoInsights>, id: string) =>
  result.checks.find((c) => c.id === id);

describe("robots.txt", () => {
  it("groups consecutive user-agent lines and ignores comments", () => {
    const parsed = parseRobotsTxt(
      "# hi\nUser-agent: a\nUser-agent: b # two\nDisallow: /x\n\nUser-agent: *\nAllow: /\nSitemap: https://e.com/s.xml",
    );
    expect(parsed.groups).toHaveLength(2);
    expect(parsed.groups[0]!.agents).toEqual(["a", "b"]);
    expect(parsed.groups[0]!.rules).toEqual([{ allow: false, pattern: "/x" }]);
    expect(parsed.sitemaps).toEqual(["https://e.com/s.xml"]);
  });

  it("matches prefixes, wildcards and end anchors", () => {
    expect(matchesPattern("/private", "/private/a")).toBe(true);
    expect(matchesPattern("/private", "/public")).toBe(false);
    expect(matchesPattern("/*.pdf$", "/docs/a.pdf")).toBe(true);
    expect(matchesPattern("/*.pdf$", "/docs/a.pdf?x=1")).toBe(false);
    expect(matchesPattern("/a*/c", "/abbb/c/d")).toBe(true);
    expect(matchesPattern("/$", "/")).toBe(true);
    expect(matchesPattern("/$", "/a")).toBe(false);
    expect(matchesPattern("*", "/anything")).toBe(true);
  });

  it("lets the longest matching rule win, and Allow win a tie", () => {
    const txt = "User-agent: *\nDisallow: /a/\nAllow: /a/b/\nDisallow: /t\nAllow: /t";
    expect(isPathAllowed(txt, "Googlebot", "/a/x").allowed).toBe(false);
    expect(isPathAllowed(txt, "Googlebot", "/a/b/c").allowed).toBe(true);
    expect(isPathAllowed(txt, "Googlebot", "/t").allowed).toBe(true);
    expect(isPathAllowed(txt, "Googlebot", "/other")).toEqual({ allowed: true, group: "wildcard" });
  });

  it("prefers the crawler's own group over *", () => {
    const txt = "User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nDisallow: /private/";
    expect(isPathAllowed(txt, "Googlebot", "/page").allowed).toBe(true);
    expect(isPathAllowed(txt, "Googlebot", "/private/x")).toMatchObject({
      allowed: false,
      rule: "Disallow: /private/",
      group: "specific",
    });
    expect(isPathAllowed(txt, "Bingbot", "/page").allowed).toBe(false);
  });

  it("treats an empty Disallow and an absent file as allow-all", () => {
    expect(isPathAllowed("User-agent: *\nDisallow:", "Googlebot", "/x").allowed).toBe(true);
    expect(isPathAllowed("", "Googlebot", "/x")).toEqual({ allowed: true, group: "none" });
  });

  it("extracts absolute http(s) sitemaps only, deduplicated", () => {
    expect(
      extractSitemaps(
        "Sitemap: https://e.com/a.xml\nsitemap: https://e.com/a.xml\nSitemap: /relative.xml\nSitemap: ftp://e.com/x",
      ),
    ).toEqual(["https://e.com/a.xml"]);
  });

  it("stays fast on a hostile wildcard pattern", () => {
    const pattern = "/" + "*a".repeat(500);
    const path = "/" + "a".repeat(20_000) + "b";
    const start = performance.now();
    matchesPattern(pattern + "$", path);
    isPathAllowed(`User-agent: *\nDisallow: ${pattern}`, "Googlebot", path);
    expect(performance.now() - start).toBeLessThan(1500);
  });

  it("caps the number of rules and ignores oversized patterns", () => {
    const many = "User-agent: *\n" + "Disallow: /x\n".repeat(20_000);
    expect(parseRobotsTxt(many).groups[0]!.rules.length).toBe(5000);
    const long = "User-agent: *\nDisallow: /" + "a".repeat(5000);
    expect(parseRobotsTxt(long).groups[0]!.rules).toHaveLength(0);
  });
});

describe("structured data validation", () => {
  it("reports missing required and recommended properties", () => {
    const [finding] = validateStructuredData([{ "@type": "Article", image: "x.png" }]);
    expect(finding).toMatchObject({ type: "Article", known: true, missingRequired: ["headline"] });
    expect(finding!.missingRecommended).toContain("author");
    expect(finding!.missingRecommended).not.toContain("image");
  });

  it("accepts a complete item and treats empty strings as missing", () => {
    expect(validateStructuredData([{ "@type": "Organization", name: "ICJIA", url: "u", logo: "l" }])[0])
      .toMatchObject({ missingRequired: [], missingRecommended: [], problems: [] });
    expect(validateStructuredData([{ "@type": "Organization", name: "  " }])[0]!.missingRequired).toEqual(["name"]);
  });

  it("descends into @graph, handles type arrays and schema.org URLs", () => {
    const findings = validateStructuredData([
      {
        "@context": "https://schema.org",
        "@graph": [
          { "@type": ["WebSite"], name: "n", url: "u" },
          { "@type": "https://schema.org/Person", name: "p" },
          { "@type": "Thing" },
        ],
      },
    ]);
    expect(findings.map((f) => f.type)).toEqual(["WebSite", "Person", "Thing"]);
    expect(findings[2]!.known).toBe(false);
  });

  it("applies one-of rules and structural checks", () => {
    expect(validateStructuredData([{ "@type": "Product", name: "p" }])[0]!.missingRequired).toEqual([
      "offers or review or aggregateRating",
    ]);
    const crumbs = validateStructuredData([
      { "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", name: "Home" }, "x"] },
    ])[0]!;
    expect(crumbs.problems).toEqual([
      "itemListElement[0] has no position",
      "itemListElement[1] is not an object",
    ]);
    const faq = validateStructuredData([
      { "@type": "FAQPage", mainEntity: [{ "@type": "Question", name: "Q?" }] },
    ])[0]!;
    expect(faq.problems).toEqual(["mainEntity[0] has no acceptedAnswer.text"]);
    expect(
      validateStructuredData([{ "@type": "Article", headline: "h", datePublished: "last tuesday" }])[0]!.problems,
    ).toEqual(["datePublished is not a valid ISO 8601 date"]);
  });

  it("survives hostile shapes and caps the number of items", () => {
    const graph = Array.from({ length: 5000 }, () => ({ "@type": "Thing" }));
    expect(validateStructuredData([{ "@graph": graph }]).length).toBe(100);
    expect(validateStructuredData([{ "@type": 7 }, { "@type": { a: 1 } }, { "@graph": "x" }] as never)).toEqual([]);
  });
});

describe("pixel width", () => {
  it("measures wide letters wider than narrow ones", () => {
    expect(estimatePixelWidth("WWWWWWWW", 20)).toBeGreaterThan(estimatePixelWidth("iiiiiiii", 20) * 3);
    expect(estimatePixelWidth("", 20)).toBe(0);
  });

  it("is close to Arial's real metrics", () => {
    // "Hello" in Arial = 722+556+222+222+556 = 2278 units → 45.56px at 20px.
    expect(estimatePixelWidth("Hello", 20)).toBe(46);
    // "MetaPeek | ICJIA" — checks capitals, the pipe and spaces.
    expect(estimatePixelWidth("|", 1000)).toBe(260);
  });

  it("leaves short text alone and cuts long text at a word with an ellipsis", () => {
    expect(fitToSerp("Short  title", SERP_TITLE)).toMatchObject({ truncated: false, displayed: "Short title" });
    const long = "Illinois Criminal Justice Information Authority Research and Analysis Unit Publications";
    const fit = fitToSerp(long, SERP_TITLE);
    expect(fit.truncated).toBe(true);
    expect(fit.displayed.endsWith("…")).toBe(true);
    expect(long.startsWith(fit.displayed.slice(0, -1))).toBe(true);
    expect(estimatePixelWidth(fit.displayed, SERP_TITLE.fontSizePx)).toBeLessThanOrEqual(SERP_TITLE.maxWidthPx);
  });

  it("truncates by width, not by character count", () => {
    const narrow = "i".repeat(70);
    const wide = "W".repeat(40);
    expect(fitToSerp(narrow, SERP_TITLE).truncated).toBe(false);
    expect(fitToSerp(wide, SERP_TITLE).truncated).toBe(true);
  });

  it("handles astral characters without splitting them", () => {
    const fit = fitToSerp("😀".repeat(200), SERP_DESCRIPTION);
    expect(fit.truncated).toBe(true);
    expect(fit.displayed).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});

describe("sitemap summary", () => {
  const urlset = (locs: string[]) =>
    `<?xml version="1.0"?><urlset xmlns="x">${locs.map((l) => `<url><loc>${l}</loc></url>`).join("")}</urlset>`;

  it("counts entries and finds the page regardless of trailing slash or case of host", () => {
    const xml = urlset(["https://Example.com/a/", "https://example.com/b?x=1&amp;y=2"]);
    expect(summarizeSitemap(xml, "https://example.com/a")).toEqual({ kind: "urlset", entryCount: 2, containsPage: true });
    expect(summarizeSitemap(xml, "https://example.com/b?x=1&y=2").containsPage).toBe(true);
    expect(summarizeSitemap(xml, "https://example.com/c").containsPage).toBe(false);
  });

  it("recognises an index and does not claim to have looked the page up", () => {
    const xml = `<sitemapindex><sitemap><loc>https://e.com/1.xml</loc></sitemap></sitemapindex>`;
    expect(summarizeSitemap(xml, "https://e.com/1.xml")).toEqual({ kind: "index", entryCount: 1, containsPage: null });
  });

  it("handles CDATA, junk and unterminated entries", () => {
    expect(summarizeSitemap(urlset(["<![CDATA[https://e.com/p]]>"]), "https://e.com/p").containsPage).toBe(true);
    expect(summarizeSitemap("<html><body>nope</body></html>", "https://e.com/")).toEqual({
      kind: "unknown", entryCount: 0, containsPage: false,
    });
    expect(summarizeSitemap("<urlset><loc>https://e.com/p").entryCount).toBe(0);
  });

  it("is linear on a large hostile file", () => {
    const start = performance.now();
    summarizeSitemap("<urlset>" + "<loc>".repeat(400_000), "https://e.com/");
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("normalises URLs for comparison", () => {
    expect(comparableUrl("HTTPS://E.com/a/#frag")).toBe("https://e.com/a");
    expect(comparableUrl("/x", "https://e.com/y")).toBe("https://e.com/x");
    expect(comparableUrl("javascript:alert(1)")).toBeNull();
    expect(comparableUrl("not a url")).toBeNull();
  });
});

describe("indexability", () => {
  const ok = { pageUrl: "https://e.com/p", statusCode: 200, xRobotsTag: null, robotsTxt: null };

  it("is indexable when nothing blocks", () => {
    const result = assessIndexability({ tags: page('<link rel="canonical" href="https://e.com/p/">'), ...ok });
    expect(result.verdict).toBe("indexable");
    expect(result.signals.every((s) => s.status === "ok")).toBe(true);
  });

  it.each([
    ["meta noindex", { tags: page('<meta name="robots" content="NOINDEX, follow">') }, "meta-robots"],
    ["meta none", { tags: page('<meta name="robots" content="none">') }, "meta-robots"],
    ["header", { tags: page(""), xRobotsTag: "noindex" }, "x-robots-tag"],
    ["404", { tags: page(""), statusCode: 404 }, "status"],
    ["503", { tags: page(""), statusCode: 503 }, "status"],
    ["robots.txt", { tags: page(""), robotsTxt: "User-agent: *\nDisallow: /p" }, "robots-txt"],
  ])("is blocked by %s", (_name, overrides, signalId) => {
    const result = assessIndexability({ ...ok, ...overrides });
    expect(result.verdict).toBe("blocked");
    expect(result.signals.find((s) => s.id === signalId)!.status).toBe("blocker");
  });

  it("does not mistake other directives for noindex", () => {
    const result = assessIndexability({ tags: page('<meta name="robots" content="index, nofollow, noarchive">'), ...ok });
    expect(result.verdict).toBe("indexable");
  });

  it("parses agent-scoped X-Robots-Tag values", () => {
    expect(headerBlocksIndexing("noindex")).toBe(true);
    expect(headerBlocksIndexing("NONE")).toBe(true);
    expect(headerBlocksIndexing("googlebot: noindex, nofollow")).toBe(true);
    expect(headerBlocksIndexing("otherbot: noindex")).toBe(false);
    expect(headerBlocksIndexing("otherbot: nofollow, googlebot: noindex")).toBe(true);
    expect(headerBlocksIndexing("nofollow, max-snippet: 50, unavailable_after: 25 Jun 2030 15:00:00 PST")).toBe(false);
    expect(headerBlocksIndexing("")).toBe(false);
  });

  it("flags a canonical pointing elsewhere as a risk, not a block", () => {
    const result = assessIndexability({ tags: page('<link rel="canonical" href="https://e.com/other">'), ...ok });
    expect(result.verdict).toBe("at-risk");
    expect(result.signals.find((s) => s.id === "canonical")!.status).toBe("risk");
  });

  it("resolves a relative canonical against the page", () => {
    const result = assessIndexability({ tags: page('<link rel="canonical" href="/p">'), ...ok });
    expect(result.signals.find((s) => s.id === "canonical")!.status).toBe("ok");
  });

  it("explains that robots.txt hides a noindex", () => {
    const result = assessIndexability({
      tags: page('<meta name="robots" content="noindex">'),
      ...ok,
      robotsTxt: "User-agent: *\nDisallow: /",
    });
    expect(result.summary).toMatch(/never see the noindex/);
  });

  it("marks server-side signals as not checked in paste mode", () => {
    const result = assessIndexability({ tags: page('<link rel="canonical" href="https://e.com/p">') });
    expect(result.verdict).toBe("indexable");
    expect(result.summary).toMatch(/not checked/);
    expect(result.signals.filter((s) => s.status === "unknown").map((s) => s.id)).toEqual([
      "status", "x-robots-tag", "robots-txt", "canonical",
    ]);
  });

  it("uses the query string when matching robots.txt", () => {
    const result = assessIndexability({
      tags: page(""), ...ok, pageUrl: "https://e.com/search?q=1",
      robotsTxt: "User-agent: *\nDisallow: /*?q=",
    });
    expect(result.verdict).toBe("blocked");
  });
});

describe("raw vs rendered", () => {
  it("reports tags that only exist after JavaScript", () => {
    const raw = page("<title>App</title>");
    const rendered = page('<title>App</title><meta property="og:title" content="Real"><meta name="description" content="d">');
    expect(diffRenderedTags(raw, rendered)).toEqual([
      { field: "meta description", change: "added", raw: undefined, rendered: "d" },
      { field: "og:title", change: "added", raw: undefined, rendered: "Real" },
    ]);
  });

  it("reports changed and removed tags and ignores whitespace", () => {
    const raw = page('<title>A  b</title><link rel="canonical" href="https://e.com/a"><meta name="robots" content="noindex">');
    const rendered = page('<title>A b</title><link rel="canonical" href="https://e.com/b">');
    expect(diffRenderedTags(raw, rendered).map((d) => [d.field, d.change])).toEqual([
      ["canonical", "changed"],
      ["robots", "removed"],
    ]);
    expect(diffRenderedTags(raw, raw)).toEqual([]);
  });
});

describe("SEO insight checks", () => {
  it("includes the indexability verdict and the always-on checks", () => {
    const result = assessSeoInsights(page("<title>Hi</title>"));
    expect(result.indexability?.verdict).toBe("indexable");
    const ids = result.checks.map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(["serp-title", "serp-description", "structured-data", "hreflang"]));
    expect(ids).not.toContain("redirects");
    expect(ids).not.toContain("sitemap");
    expect(ids).not.toContain("render-diff");
    const total = Object.values(result.summary).reduce((a, b) => a + b, 0);
    expect(total).toBe(result.checks.length);
  });

  it("warns when the title or description will be cut", () => {
    const result = assessSeoInsights(
      page(`<title>${"Wide Words Matter ".repeat(6)}</title><meta name="description" content="${"word ".repeat(80)}">`),
    );
    expect(check(result, "serp-title")).toMatchObject({ status: "warn" });
    expect(check(result, "serp-title")!.detail).toMatch(/…$/);
    expect(check(result, "serp-description")!.status).toBe("warn");
    expect(check(assessSeoInsights(page("")), "serp-title")!.status).toBe("na");
  });

  it("grades redirect chains", () => {
    const hop = (status: number, n: number) => ({ status, from: `https://e.com/${n}`, to: `https://e.com/${n + 1}` });
    const run = (chain: ReturnType<typeof hop>[]) =>
      check(assessSeoInsights(page(""), { urlMode: true, redirectChain: chain }), "redirects")!;
    expect(run([]).status).toBe("pass");
    expect(run([hop(301, 1)]).status).toBe("info");
    expect(run([hop(302, 1)])).toMatchObject({ status: "warn", message: expect.stringContaining("temporary") });
    expect(run([hop(301, 1), hop(301, 2)]).status).toBe("warn");
    expect(run([hop(301, 1)]).detail).toContain("https://e.com/2");
  });

  it("validates structured data", () => {
    const ld = (obj: unknown) => `<script type="application/ld+json">${JSON.stringify(obj)}</script>`;
    expect(check(assessSeoInsights(page("")), "structured-data")!.status).toBe("info");
    expect(check(assessSeoInsights(page(ld({ "@type": "Article" }))), "structured-data")).toMatchObject({
      status: "warn",
      detail: expect.stringContaining("missing required: headline"),
    });
    expect(
      check(assessSeoInsights(page(ld({ "@type": "Organization", name: "n" }))), "structured-data")!.status,
    ).toBe("pass");
  });

  it("validates hreflang", () => {
    const link = (lang: string, href: string) => `<link rel="alternate" hreflang="${lang}" href="${href}">`;
    const run = (head: string, pageUrl?: string) =>
      check(assessSeoInsights(page(head), { urlMode: true, pageUrl }), "hreflang")!;

    expect(run(link("en", "https://e.com/") + link("es", "https://e.com/es") + link("x-default", "https://e.com/"), "https://e.com/"))
      .toMatchObject({ status: "pass", message: expect.stringContaining("self-reference") });
    expect(run(link("en-UK", "https://e.com/")).message).toMatch(/GB/);
    expect(run(link("english", "https://e.com/")).message).toMatch(/not a valid language code/);
    expect(run(link("en", "/en")).message).toMatch(/must be absolute/);
    expect(run(link("en", "https://e.com/a") + link("en", "https://e.com/b")).message).toMatch(/more than once/);
    expect(run(link("es", "https://e.com/es"), "https://e.com/")).toMatchObject({
      status: "warn",
      message: expect.stringContaining("points back to this page"),
    });
    expect(run(link("zh-Hant-TW", "https://e.com/tw")).status).toBe("pass");
  });

  it("reports the sitemap lookup", () => {
    const run = (sitemap: Parameters<typeof assessSeoInsights>[1] extends infer O ? O extends { sitemap?: infer S } ? S : never : never) =>
      check(assessSeoInsights(page(""), { urlMode: true, sitemap }), "sitemap")!;
    const base = { url: "https://e.com/sitemap.xml", declaredInRobots: true };
    expect(run(undefined).status).toBe("na");
    expect(run(null).status).toBe("na");
    expect(run({ ...base, status: "missing" }).status).toBe("warn");
    expect(run({ ...base, declaredInRobots: false, status: "missing" }).message).toMatch(/No sitemap found/);
    expect(run({ ...base, status: "too-large" }).status).toBe("info");
    expect(run({ ...base, status: "not-checked", reason: "it is gzip-compressed" }).message).toMatch(/gzip/);
    expect(run({ ...base, status: "found", kind: "urlset", entryCount: 12, containsPage: true }))
      .toMatchObject({ status: "pass", message: expect.stringContaining("12 URLs, including this page") });
    expect(run({ ...base, status: "found", kind: "urlset", entryCount: 1, containsPage: false }).status).toBe("warn");
    // The warning is about the page, not the sitemap: it must lead with that,
    // and say outright that the sitemap was found (misread on icjia.illinois.gov).
    expect(run({ ...base, status: "found", kind: "urlset", entryCount: 2476, containsPage: false }).message)
      .toMatch(/^This page is not listed in the sitemap\. The sitemap itself was found .* 2476 URLs\.$/);
    expect(run({ ...base, status: "found", kind: "index", entryCount: 3, containsPage: null }).status).toBe("pass");
    expect(run({ ...base, declaredInRobots: false, status: "found", kind: "urlset", entryCount: 2, containsPage: true }).suggestion)
      .toMatch(/Sitemap:/);
  });

  it("reports JavaScript dependence only when a comparison exists", () => {
    const raw = page("<title>t</title>");
    const rendered = page('<title>t</title><meta property="og:image" content="https://e.com/i.png">');
    const result = assessSeoInsights(rendered, { urlMode: true, renderDiff: diffRenderedTags(raw, rendered) });
    expect(check(result, "render-diff")).toMatchObject({
      status: "warn",
      message: expect.stringContaining("og:image"),
    });
    expect(check(assessSeoInsights(raw, { urlMode: true, renderDiff: [] }), "render-diff")!.status).toBe("pass");
  });
});
