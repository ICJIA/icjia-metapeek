/**
 * @fileoverview AI readiness reads JSON-LD values inside an @graph wrapper.
 * Yoast SEO and many site generators put every entity in one block,
 * `{ "@context": …, "@graph": [ … ] }`, so the dates and the author are on the
 * graph's nodes. Content Freshness and Authorship used to read only a block's
 * own properties and reported such a page as having no dates.
 */

import { describe, it, expect } from "vitest";
import { parseMetaTags } from "#shared/parser";
import { assessAiReadiness } from "#shared/ai-readiness";

const page = (jsonLd: string, head = "") => `<!DOCTYPE html>
<html lang="en">
<head>
  <title>A page whose structured data is one @graph</title>
  <meta name="description" content="A description long enough for the description check to have something to read here.">
  <link rel="canonical" href="https://example.com/">
  ${head}
  <script type="application/ld+json">${jsonLd}</script>
</head>
<body><h1>Hello</h1></body>
</html>`;

const check = (html: string, id: string) => {
  const found = assessAiReadiness(parseMetaTags(html), { pasteMode: true }).checks.find(
    (c) => c.id === id,
  );
  if (!found) throw new Error(`no ${id} check`);
  return found;
};

// The shape drafter.dev serves: a site, an app, and a person, the dates on the first two.
const GRAPH = JSON.stringify({
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": "https://example.com/#website",
      url: "https://example.com/",
      datePublished: "2026-10-26",
      dateModified: "2026-12-12",
    },
    {
      "@type": "SoftwareApplication",
      "@id": "https://example.com/#app",
      dateModified: "2026-12-12",
      author: { "@id": "https://example.com/#author" },
    },
    { "@type": "Person", "@id": "https://example.com/#author", name: "A. Writer" },
  ],
});

describe("AI readiness and @graph", () => {
  it("Content Freshness finds both dates on a graph's nodes", () => {
    const freshness = check(page(GRAPH), "freshness");
    expect(freshness.status).toBe("pass");
    expect(freshness.detail).toContain('JSON-LD datePublished  = "2026-10-26"');
    expect(freshness.detail).toContain('JSON-LD dateModified   = "2026-12-12"');
  });

  it("warns, not fails, when a graph has only a modified date", () => {
    const only = JSON.stringify({
      "@context": "https://schema.org",
      "@graph": [{ "@type": "WebSite", dateModified: "2026-12-12" }],
    });
    expect(check(page(only), "freshness").status).toBe("warn");
  });

  it("Authorship finds an author on a graph's node", () => {
    const authorship = check(page(GRAPH), "authorship");
    expect(authorship.status).toBe("pass");
    expect(authorship.message).toBe("Author found in JSON-LD structured data.");
  });

  it("still fails a graph with no dates, and still reads a block's own properties first", () => {
    const none = JSON.stringify({
      "@context": "https://schema.org",
      "@graph": [{ "@type": "WebSite", url: "https://example.com/" }],
    });
    expect(check(page(none), "freshness").status).toBe("fail");

    const own = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Article",
      datePublished: "2026-01-02",
      dateModified: "2026-01-03",
      "@graph": [{ "@type": "WebSite", datePublished: "1999-01-01" }],
    });
    expect(check(page(own), "freshness").detail).toContain('datePublished  = "2026-01-02"');
  });

  it("follows a graph inside a graph, to a limit, and ignores what isn't an object", () => {
    const nested = JSON.stringify({
      "@graph": [null, 7, "x", [], { "@graph": [{ "@type": "Article", datePublished: "2026-03-04", dateModified: "2026-03-05" }] }],
    });
    expect(check(page(nested), "freshness").status).toBe("pass");

    // Ten graphs deep: past the limit, so not found, and no error.
    let deep: Record<string, unknown> = { "@type": "Article", datePublished: "2026-03-04", dateModified: "2026-03-05" };
    for (let i = 0; i < 10; i++) deep = { "@graph": [deep] };
    expect(check(page(JSON.stringify(deep)), "freshness").status).toBe("fail");
  });
});
