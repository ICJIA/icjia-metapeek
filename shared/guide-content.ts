/**
 * @fileoverview The text of every guide.
 *
 * ACCURACY RULE: a guide describes what MetaPeek's checks do, so each number
 * and rule here must match the code that enforces it. The source is named
 * above each guide. When a rule changes, change its guide in the same commit
 * and bump `updated`. tests/unit/guides.test.ts ties the numbers that matter
 * most to the constants they come from.
 *
 * Text takes two inline marks: `code` in backticks and [text](url).
 *
 * @module shared/guide-content
 */

import type { Guide } from "./guides";

const UPDATED = "2026-12-21";

/* Source: shared/diagnostics.ts (checkOGTags, checkTwitterCard), og-type in shared/seo-insights.ts */
const openGraphTags: Guide = {
  slug: "open-graph-tags",
  group: "sharing",
  title: "The Open Graph tags every page needs",
  summary:
    "Three tags decide what a shared link looks like. What each one does, where it goes, and how MetaPeek scores a page that is missing one.",
  explains: ["Open Graph Tags", "X/Twitter Card", "og:type"],
  updated: UPDATED,
  related: ["og-image", "title-and-description", "javascript-rendered-tags"],
  blocks: [
    {
      kind: "p",
      text: "When someone pastes a link into Facebook, LinkedIn, Slack, a text message or almost anything else, that service fetches the page and builds a card from tags in its `<head>`. It does not look at the visible page. If the tags are absent the service guesses, and the guess is usually the wrong image or no image at all.",
    },
    { kind: "h2", id: "the-three-tags", text: "The three tags MetaPeek requires" },
    {
      kind: "table",
      head: ["Tag", "What it becomes", "If it is missing"],
      rows: [
        ["`og:title`", "The bold line of the card", "The service falls back to `<title>`, site suffix and all"],
        ["`og:description`", "The one or two lines under it", "A fragment of body text, or nothing"],
        ["`og:image`", "The picture", "No picture, or whichever image the service finds first"],
      ],
    },
    {
      kind: "p",
      text: "MetaPeek marks the check yellow when one of the three is missing and red when two or more are. A missing or broken `og:image` is treated more severely than the other two: see [the og:image guide](/guides/og-image).",
    },
    {
      kind: "code",
      label: "Plain HTML, inside <head>",
      code: `<meta property="og:title" content="Annual Report 2026">
<meta property="og:description" content="What the agency funded this year, and what it found.">
<meta property="og:image" content="https://example.gov/images/annual-report-2026.png">
<meta property="og:url" content="https://example.gov/reports/annual-2026">
<meta property="og:type" content="article">`,
    },
    {
      kind: "code",
      label: "Nuxt, in a page's <script setup>",
      code: `useSeoMeta({
  ogTitle: "Annual Report 2026",
  ogDescription: "What the agency funded this year, and what it found.",
  ogImage: "https://example.gov/images/annual-report-2026.png",
  ogUrl: "https://example.gov/reports/annual-2026",
  ogType: "article",
});`,
    },
    { kind: "h2", id: "property-not-name", text: "Write property, not name" },
    {
      kind: "p",
      text: "Open Graph tags use the `property` attribute. `<meta name=\"og:title\">` is a common slip, and some services ignore it. The X tags below are the opposite: they use `name`.",
    },
    { kind: "h2", id: "og-type", text: "og:type" },
    {
      kind: "p",
      text: "`og:type` says what kind of thing the page is. Leave it out and services assume `website`. Use `article` for a report, news item or blog post: that is also what makes the `article:published_time` and `article:author` tags meaningful. MetaPeek reports a missing or unrecognized type as an advisory, not as part of the score.",
    },
    { kind: "h2", id: "x-cards", text: "Do I need the twitter: tags too?" },
    {
      kind: "p",
      text: "Not strictly. X reads `twitter:title`, `twitter:description` and `twitter:image` first and falls back to the Open Graph tags when they are absent, so MetaPeek reports them as optional. The one worth adding is the card type, which has no Open Graph equivalent and decides whether the image is shown large:",
    },
    {
      kind: "code",
      label: "Large-image card",
      code: `<meta name="twitter:card" content="summary_large_image">`,
    },
    { kind: "h2", id: "check", text: "After you change them" },
    {
      kind: "steps",
      items: [
        "Deploy the change. A local build proves nothing, because the services fetch the public URL.",
        "Run the page through [the analyzer](/) and look at the Open Graph and og:image rows.",
        "If a platform still shows the old card, it is showing a copy it saved earlier. That is the platform's cache, not your page.",
      ],
    },
  ],
};

/* Source: shared/diagnostics.ts (checkOGImage), IMAGE_SPECS in shared/constants.ts, og-image-alt in shared/seo-insights.ts */
const ogImage: Guide = {
  slug: "og-image",
  group: "sharing",
  title: "Fixing a missing, broken or undersized og:image",
  summary:
    "The image is the part of a link preview people notice, and the part that most often fails. Each way it fails, in the order MetaPeek checks them.",
  explains: ["og:image", "og:image:alt", "twitter:image:alt"],
  updated: UPDATED,
  related: ["open-graph-tags", "javascript-rendered-tags", "title-and-description"],
  blocks: [
    {
      kind: "p",
      text: "MetaPeek does more than look for the tag: it requests the image the way a platform would and measures it. A page whose `og:image` is missing or cannot be loaded is graded F whatever else is right, because that is the failure a reader sees.",
    },
    { kind: "h2", id: "in-order", text: "What is checked, in order" },
    {
      kind: "table",
      head: ["MetaPeek says", "What it means", "Fix"],
      rows: [
        ["og:image missing", "There is no `og:image` tag in the HTML the server sends", "Add one. If you can see it in the browser's inspector but MetaPeek cannot, it is being added by JavaScript: see [tags added by JavaScript](/guides/javascript-rendered-tags)"],
        ["og:image is a relative path", "The value is `/images/card.png`, not a full URL", "Use the absolute URL, starting with `https://`. Platforms do not resolve relative paths reliably"],
        ["og:image URL is not reachable", "The server answered with an error, or did not answer", "Open the URL in a private window. Fix the path, or remove the login, firewall rule or hotlink protection in front of it"],
        ["does not serve an image content-type", "The URL returns something that is not an image, usually an HTML error page with status 200", "Serve the file itself, with `Content-Type: image/png` or `image/jpeg`"],
        ["Image too small", "It is below the minimum some platform accepts", "Replace it with a 1200×630 image"],
        ["meets minimums but could be larger", "It will show, but may look soft on large cards", "Same: 1200×630"],
      ],
    },
    { kind: "h2", id: "size", text: "The size to make it" },
    {
      kind: "p",
      text: "Make one image of 1200×630 pixels, PNG or JPEG. That ratio (about 1.91 to 1) is the large card on Facebook, LinkedIn and X, and other services crop to it or scale it down. The smallest sizes MetaPeek accepts per platform are far lower, 200×200 for Facebook and LinkedIn and 300×157 for X's large card, but an image at the minimum is shown as a small thumbnail beside the text rather than as a card.",
    },
    {
      kind: "list",
      items: [
        "Keep the subject and any text away from the edges; previews crop differently.",
        "Keep the file small. A few hundred kilobytes is plenty, and some messaging apps skip large images.",
        "Give it a stable URL. If the filename changes on every deploy, links shared last month lose their picture.",
      ],
    },
    { kind: "h2", id: "declare", text: "Declare its size and describe it" },
    {
      kind: "p",
      text: "Stating the dimensions lets a platform lay the card out before it has downloaded the image, which avoids the first share of a new page appearing with no picture. The alt text is read by screen readers when the card is shown; MetaPeek reports a missing `og:image:alt` as an advisory.",
    },
    {
      kind: "code",
      label: "Plain HTML",
      code: `<meta property="og:image" content="https://example.gov/images/annual-report-2026.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Cover of the 2026 annual report: a bar chart of grants by region">`,
    },
    {
      kind: "code",
      label: "Nuxt",
      code: `useSeoMeta({
  ogImage: "https://example.gov/images/annual-report-2026.png",
  ogImageWidth: 1200,
  ogImageHeight: 630,
  ogImageAlt: "Cover of the 2026 annual report: a bar chart of grants by region",
});`,
    },
    {
      kind: "note",
      text: "MetaPeek only fetches public addresses over ports 80, 443, 8080 and 8443. An image on a staging server, an intranet host or another port is reported as unverified, which says nothing about whether the public page will work.",
    },
  ],
};

/* Source: LIMITS in shared/constants.ts, checkTitle/checkDescription in shared/diagnostics.ts, checkDescriptionQuality in shared/ai-readiness.ts */
const titleAndDescription: Guide = {
  slug: "title-and-description",
  group: "search",
  title: "Writing a title and description that fit",
  summary:
    "The title and meta description are what a search result shows. The lengths MetaPeek checks, and how to write within them.",
  explains: ["Title Tag", "Meta Description", "Search result title", "Search result description", "Description Quality"],
  updated: UPDATED,
  related: ["open-graph-tags", "indexability", "structured-data"],
  blocks: [
    {
      kind: "p",
      text: "A search result is built from two things you control: the `<title>` element and `<meta name=\"description\">`. Search engines may rewrite either, but they start from yours, and a page with neither gets whatever text the engine can scrape.",
    },
    { kind: "h2", id: "lengths", text: "The lengths MetaPeek checks" },
    {
      kind: "table",
      head: ["", "Missing", "Too long", "Too short"],
      rows: [
        ["Title", "Red", "Over 60 characters: yellow", "Not checked"],
        ["Description", "Red", "Over 160 characters: yellow", "Under 50 characters: yellow"],
      ],
    },
    {
      kind: "p",
      text: "These are character counts because they are easy to act on. What search engines actually limit is width on screen, so a title of wide letters can be cut short of 60 and a narrow one can run past it. The SEO Insights panel measures the rendered width as well and tells you when a title or description would be truncated; treat that as the more exact of the two.",
    },
    { kind: "h2", id: "ai-threshold", text: "Why AI readiness wants a longer description" },
    {
      kind: "p",
      text: "The AI readiness check uses the same tag with a different question: is there enough here for a system to summarize or cite the page without reading all of it? It passes a description of 80 characters or more, warns between 50 and 79, and fails below 50. Aim for 120 to 160 characters and both checks are satisfied.",
    },
    { kind: "h2", id: "writing", text: "Writing them" },
    {
      kind: "list",
      items: [
        "Put the specific thing first. \"2026 Annual Report\" before the agency name, because the end is what gets cut.",
        "Make every page's title different. Twenty pages called \"Home | Agency\" cannot be told apart in results or in browser tabs.",
        "Write the description as a sentence a person would say about the page, not a list of keywords.",
        "Do not repeat the title in the description. They are shown together.",
      ],
    },
    {
      kind: "code",
      label: "Plain HTML",
      code: `<title>2026 Annual Report | Example Agency</title>
<meta name="description" content="What the agency funded in 2026, who received it, and what the evaluations found. Includes county-level tables and the full methodology.">`,
    },
    {
      kind: "code",
      label: "Nuxt",
      code: `useSeoMeta({
  title: "2026 Annual Report",
  description:
    "What the agency funded in 2026, who received it, and what the evaluations found. Includes county-level tables and the full methodology.",
});`,
    },
    {
      kind: "note",
      text: "`og:title` and `og:description` are separate tags with separate jobs. A link preview has more room than a search result, so they do not have to match the title and description word for word, but they should describe the same page.",
    },
  ],
};

/* Source: shared/indexability.ts */
const indexability: Guide = {
  slug: "indexability",
  group: "search",
  title: "Reading the indexability verdict",
  summary:
    "Five things can keep a page out of search results, and they live in four places. What the verdict combines, and where to fix each.",
  explains: ["Indexability verdict", "HTTP status", "Robots meta tag", "X-Robots-Tag header", "robots.txt", "Robots (score)"],
  updated: UPDATED,
  related: ["canonical-url", "ai-crawlers", "title-and-description"],
  blocks: [
    {
      kind: "p",
      text: "\"Can this page appear in search results?\" has one answer and five inputs. MetaPeek reads all five and gives a single verdict: Indexable, Indexable with a caveat, or Not indexable, with the reason. The inputs are checked for Googlebot, which is the strictest reader most sites care about.",
    },
    { kind: "h2", id: "five-signals", text: "The five signals, and where each one lives" },
    {
      kind: "table",
      head: ["Signal", "Blocks indexing when", "Where to fix it"],
      rows: [
        ["HTTP status", "The page answers with an error (4xx or 5xx)", "The server or the route. An error page is never indexed, however good its tags"],
        ["Robots meta tag", "`<meta name=\"robots\">` contains `noindex` or `none`", "The page's `<head>`, or the CMS setting that writes it"],
        ["`X-Robots-Tag` header", "The response header contains `noindex` or `none`", "Server or CDN configuration. It is not in the page at all, which is why it gets missed"],
        ["robots.txt", "A rule disallows this path for Googlebot", "`/robots.txt` at the root of the site"],
        ["Canonical link", "It names a different URL", "The page's `<head>`. See [the canonical guide](/guides/canonical-url)"],
      ],
    },
    { kind: "h2", id: "noindex-vs-robots", text: "noindex and robots.txt are not the same thing" },
    {
      kind: "p",
      text: "`noindex` says \"you may read this page, but do not list it\". A robots.txt `Disallow` says \"do not read this page\". They are often combined, and the combination defeats itself: a crawler that is not allowed to read the page never sees the `noindex` on it. A disallowed URL can still be listed if other sites link to it, shown with no title or description of its own.",
    },
    {
      kind: "list",
      items: [
        "To remove a page from results: allow crawling and add `noindex`.",
        "To keep crawlers off a section that was never meant to be public: protect it with a login. robots.txt is a request, and it is a public list of the paths you would rather nobody looked at.",
      ],
    },
    { kind: "h2", id: "left-on", text: "The usual cause: a staging setting left on" },
    {
      kind: "p",
      text: "Most accidental `noindex` tags come from a \"discourage search engines\" switch that was right for the staging site and was copied to production with everything else. If the verdict is Not indexable on a page that should be public, check the CMS or framework setting before editing templates.",
    },
    {
      kind: "code",
      label: "What blocks a page",
      code: `<!-- in the page -->
<meta name="robots" content="noindex, nofollow">

# in the response headers
X-Robots-Tag: noindex

# in /robots.txt
User-agent: *
Disallow: /reports/`,
    },
    {
      kind: "note",
      text: "The HTTP status and the `X-Robots-Tag` header exist only in a server's response, so they are checked when you analyze by URL and reported as not checked when you paste HTML.",
    },
  ],
};

/* Source: checkCanonical in shared/diagnostics.ts and shared/ai-readiness.ts, canonical in shared/indexability.ts */
const canonicalUrl: Guide = {
  slug: "canonical-url",
  group: "search",
  title: "Setting the canonical URL",
  summary:
    "One page is usually reachable at several addresses. The canonical link says which one counts. How to set it, and the mistakes MetaPeek looks for.",
  explains: ["Canonical URL", "Canonical (indexability)", "Canonical URL (AI readiness)"],
  updated: UPDATED,
  related: ["indexability", "open-graph-tags", "structured-data"],
  blocks: [
    {
      kind: "p",
      text: "`/report`, `/report/`, `/report?utm_source=newsletter` and `http://` versus `https://` can all return the same page. Without direction, a search engine picks one itself and may split the page's standing across several. The canonical link is how you choose.",
    },
    {
      kind: "code",
      label: "Plain HTML",
      code: `<link rel="canonical" href="https://example.gov/reports/annual-2026">`,
    },
    {
      kind: "code",
      label: "Nuxt",
      code: `useHead({
  link: [{ rel: "canonical", href: "https://example.gov/reports/annual-2026" }],
});`,
    },
    { kind: "h2", id: "what-is-checked", text: "What MetaPeek checks" },
    {
      kind: "table",
      head: ["Finding", "What it means"],
      rows: [
        ["Canonical URL missing", "Search engines choose the preferred URL themselves. Not an error, but you have given up the choice"],
        ["Points to this page", "Correct. A page should name itself"],
        ["Points to a different URL", "Search engines will usually index that URL instead of this one. Right for a true duplicate; a serious mistake anywhere else"],
        ["Not a valid http(s) URL", "It will be ignored, as if it were missing"],
        ["Trailing slash inconsistency with og:url", "The canonical and `og:url` disagree about the final `/`. They are two addresses as far as a crawler is concerned"],
      ],
    },
    { kind: "h2", id: "rules", text: "Rules that avoid all of them" },
    {
      kind: "list",
      items: [
        "Use the full URL, scheme and host included. A relative canonical is easy to resolve wrongly.",
        "Point each page at itself, without tracking parameters.",
        "Decide once whether the site's URLs end in a slash, and use that form in the canonical, in `og:url`, in the sitemap and in internal links.",
        "Never set the same canonical on every page from a shared layout. It tells search engines the whole site is one page, and the others are dropped. This is the most damaging canonical mistake and the easiest to make in a template.",
      ],
    },
    {
      kind: "note",
      text: "When you analyze by URL, MetaPeek compares the canonical with the address the page was finally served from, after redirects. With pasted HTML there is no address to compare, so it reports where the canonical points and leaves the comparison to you.",
    },
  ],
};

/* Source: checkJsonLd/checkAuthorship/checkFreshness in shared/ai-readiness.ts, TYPE_SPECS in shared/structured-data.ts */
const structuredData: Guide = {
  slug: "structured-data",
  group: "ai",
  title: "Adding structured data: type, author and dates",
  summary:
    "JSON-LD tells search engines and AI systems what a page is, who wrote it and when. The minimum that passes, and what each part is for.",
  explains: ["JSON-LD Structured Data", "Authorship", "Content Freshness", "Structured data (SEO)"],
  updated: UPDATED,
  related: ["ai-crawlers", "llms-txt", "canonical-url"],
  blocks: [
    {
      kind: "p",
      text: "Structured data is a block of JSON in the page that states facts about it in a vocabulary machines share ([schema.org](https://schema.org)). A person never sees it. A search engine uses it for rich results, and an AI system uses it to decide what the page is, whether it is current, and who to attribute it to.",
    },
    { kind: "h2", id: "minimum", text: "A block that passes" },
    {
      kind: "code",
      label: "In <head> or <body>",
      code: `<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Article",
  "headline": "2026 Annual Report",
  "image": "https://example.gov/images/annual-report-2026.png",
  "datePublished": "2026-03-01",
  "dateModified": "2026-04-12",
  "author": { "@type": "Organization", "name": "Example Agency" }
}
</script>`,
    },
    { kind: "h2", id: "three-checks", text: "The three AI readiness checks it satisfies" },
    {
      kind: "table",
      head: ["Check", "Passes when", "Also accepted"],
      rows: [
        ["JSON-LD Structured Data", "A JSON-LD block is present and has an `@type`", "Nothing else. Microdata and RDFa are not read"],
        ["Authorship", "An author is named", "`<meta name=\"author\">`, `article:author`, or `author` in JSON-LD"],
        ["Content Freshness", "Both a published and a modified date are present. One of the two is a warning", "`article:published_time`, `article:modified_time`, `og:updated_time`, or `datePublished` / `dateModified` in JSON-LD"],
      ],
    },
    { kind: "h2", id: "required", text: "What each type needs" },
    {
      kind: "p",
      text: "The SEO Insights panel goes one step further and checks the properties of the types it knows. A type it does not know is reported as such and not marked down.",
    },
    {
      kind: "table",
      head: ["Type", "Required", "Recommended"],
      rows: [
        ["`Article`, `NewsArticle`, `BlogPosting`, `Report`", "`headline`", "`image`, `datePublished`, `dateModified`, `author`"],
        ["`Organization`, `GovernmentOrganization`", "`name`", "`url`, `logo`"],
        ["`WebSite`", "`name`, `url`", "`potentialAction`"],
        ["`WebPage`", "`name`", "`description`, `url`"],
      ],
    },
    { kind: "h2", id: "honest", text: "Keep it true" },
    {
      kind: "list",
      items: [
        "Structured data must describe what is on the page. Markup for content the visitor cannot see is treated as spam.",
        "Use real dates in ISO form (`2026-04-12`). Set `dateModified` when the content changes, not on every build: a site whose every page was \"modified today\" teaches readers to ignore the field.",
        "Name the real author. For agency publications that is usually the organization.",
        "One block per thing. Several can be combined in one script with `@graph`.",
      ],
    },
    {
      kind: "note",
      text: "JSON is unforgiving: a trailing comma or a stray quote makes the whole block unreadable, and it fails silently. MetaPeek shows the block it parsed, so an empty result on a page that has a script tag means the JSON is invalid.",
    },
  ],
};

/* Source: AI_BOTS, isBotBlocked, checkAiCrawlDirectives, checkRobotsTxt in shared/ai-readiness.ts */
const aiCrawlers: Guide = {
  slug: "ai-crawlers",
  group: "ai",
  title: "Letting AI crawlers in, or keeping them out",
  summary:
    "robots.txt and one meta tag decide whether AI systems may read a site. Which crawlers MetaPeek checks, and how to allow or block them.",
  explains: ["robots.txt AI Bot Access", "AI Crawl Directives"],
  updated: UPDATED,
  related: ["llms-txt", "indexability", "structured-data"],
  blocks: [
    {
      kind: "p",
      text: "This is a policy decision before it is a technical one. A public agency that wants its publications cited accurately by AI assistants has reason to allow their crawlers; a site with licensed or sensitive material has reason not to. MetaPeek reports which you have done. A block is flagged because it is often accidental, not because it is wrong.",
    },
    { kind: "h2", id: "the-bots", text: "The crawlers MetaPeek checks" },
    {
      kind: "table",
      head: ["User-agent", "Operator"],
      rows: [
        ["`GPTBot`, `ChatGPT-User`", "OpenAI"],
        ["`ClaudeBot`, `Anthropic-AI`", "Anthropic"],
        ["`Google-Extended`", "Google (AI training; separate from Googlebot and search)"],
        ["`PerplexityBot`", "Perplexity"],
        ["`CCBot`", "Common Crawl"],
        ["`Bytespider`", "ByteDance"],
      ],
    },
    {
      kind: "p",
      text: "A crawler counts as blocked when robots.txt has a group for it, or for `*`, containing `Disallow: /`. Rules that disallow part of a site are not counted as a block. With none blocked the check passes; with some blocked it warns and lists them; with all eight blocked it fails.",
    },
    { kind: "h2", id: "allow", text: "To allow them" },
    {
      kind: "p",
      text: "Do nothing special. A crawler with no rule of its own follows the `*` group, so the usual cause of an accidental block is a blanket rule, often left from a staging site:",
    },
    {
      kind: "code",
      label: "/robots.txt — this blocks every crawler, search engines included",
      code: `User-agent: *
Disallow: /`,
    },
    { kind: "h2", id: "block", text: "To block them deliberately" },
    {
      kind: "code",
      label: "/robots.txt — search engines allowed, two AI crawlers refused",
      code: `User-agent: GPTBot
Disallow: /

User-agent: Google-Extended
Disallow: /

User-agent: *
Allow: /`,
    },
    {
      kind: "list",
      items: [
        "Name each crawler. There is no single rule that means \"all AI\".",
        "`Google-Extended` controls use in Google's AI products only. Blocking it does not remove the site from Google Search; blocking `Googlebot` does.",
        "robots.txt is a request. Well-behaved crawlers honour it, and nothing enforces it. Material that must not be read needs a login.",
      ],
    },
    { kind: "h2", id: "meta", text: "The meta tag" },
    {
      kind: "p",
      text: "The second check looks in the page's robots meta tag for `noai` and `noimageai`. These are an informal convention some services honour, not part of any standard. MetaPeek warns when it finds them, for the same reason as above: they are easy to inherit from a template without anyone having decided.",
    },
    {
      kind: "code",
      label: "Asks AI systems not to use the page",
      code: `<meta name="robots" content="noai, noimageai">`,
    },
  ],
};

/* Source: checkLlmsTxt and the LLMS_* constants in shared/ai-readiness.ts */
const llmsTxt: Guide = {
  slug: "llms-txt",
  group: "ai",
  title: "Writing an llms.txt that passes",
  summary:
    "llms.txt is a short Markdown file that tells AI systems what a site is and where its key pages are. The format, how files fail, a template.",
  explains: ["llms.txt"],
  updated: UPDATED,
  related: ["ard-manifest", "ai-crawlers", "structured-data"],
  blocks: [
    {
      kind: "p",
      text: "`/llms.txt` is to an AI assistant roughly what a sitemap is to a search engine, except that it is written for reading: a title, a sentence or two about the site, and a list of links to the pages that matter, each with a note. The format is described at [llmstxt.org](https://llmstxt.org). It is a proposal, not a standard, and adoption is uneven; it is cheap to add and one of the few signals a site can send deliberately.",
    },
    { kind: "h2", id: "template", text: "A file that passes" },
    {
      kind: "code",
      label: "/llms.txt",
      code: `# Example Agency

> The state agency that administers criminal justice grants and publishes
> research on the justice system. This file lists the pages most useful for
> understanding what the agency does.

## Publications

- [Annual Report 2026](https://example.gov/reports/annual-2026): funding totals, recipients and evaluation findings
- [Research Hub](https://example.gov/research): peer-reviewed studies and data briefs

## Grants

- [Open funding opportunities](https://example.gov/grants): current notices and deadlines
- [How to apply](https://example.gov/grants/apply): eligibility and the application steps`,
    },
    { kind: "h2", id: "rules", text: "What MetaPeek checks" },
    {
      kind: "p",
      text: "The rules are the ones Lighthouse's Agentic Browsing audit applies, so a file that passes here passes there.",
    },
    {
      kind: "table",
      head: ["MetaPeek says", "Cause", "Fix"],
      rows: [
        ["No llms.txt found", "Nothing at `/llms.txt`, or it is empty", "Add the file at the root of the site, served as plain text"],
        ["returned an HTML page", "The site answers every unknown path with its app shell or a styled 404", "Serve a real file. In Nuxt and most static builds, put it in `public/`"],
        ["no H1 heading", "No line starts with one `#` followed by a space", "Make the first line `# Site name`. `#Site name` with no space is not a heading, and `## Section` is not an H1"],
        ["no Markdown links", "The file lists bare URLs, or `Name: https://…`", "Write each as `- [Name](https://…): note`. A plain URL does not count as a link"],
        ["very short", "Under 50 characters", "Add the summary and the link list"],
      ],
    },
    {
      kind: "p",
      text: "A file that exists but breaks the format is a warning, not a failure, and the warning says what to change: for a file of bare URLs it tells you how many there are.",
    },
    { kind: "h2", id: "what-to-put", text: "What to put in it" },
    {
      kind: "list",
      items: [
        "The pages you would send a new colleague to, not every page. Ten good links beat two hundred.",
        "A note after each link saying what is there. The note is what lets a system choose the right page.",
        "Absolute URLs.",
        "Nothing you would not publish. The file is public.",
      ],
    },
    {
      kind: "note",
      text: "Keep it current the way you keep a sitemap current. A link to a page that has moved is worse than no file, because it is stated with confidence.",
    },
  ],
};

/* Source: checkArd in shared/ai-readiness.ts */
const ardManifest: Guide = {
  slug: "ard-manifest",
  group: "ai",
  title: "The ARD manifest (ard.json): what it is and whether you need one",
  summary:
    "Agentic Resource Discovery lets a site list what it offers AI agents. Most sites do not need a manifest yet. What is checked if you publish one.",
  explains: ["ARD Manifest (ard.json)"],
  updated: UPDATED,
  related: ["llms-txt", "ai-crawlers", "structured-data"],
  blocks: [
    {
      kind: "p",
      text: "An ARD manifest is a JSON file at `/.well-known/ard.json` that catalogs the resources a site makes available to AI agents: APIs, tools, datasets and the like. The specification is at [agenticresourcediscovery.org/spec](https://agenticresourcediscovery.org/spec). Lighthouse audits it in its experimental Agentic Browsing category, as `ard-schema`.",
    },
    { kind: "h2", id: "need-one", text: "Do I need one?" },
    {
      kind: "p",
      text: "Probably not. A site with no manifest is reported as \"not applicable\", in MetaPeek and in Lighthouse, and it does not affect the AI readiness verdict. The format is a proposal and few agents read it today. It becomes worth adding when the site has something an agent could use beyond reading pages, such as a public API or a dataset, and you want that to be discoverable. For describing pages, [llms.txt](/guides/llms-txt) is the simpler tool.",
    },
    { kind: "h2", id: "if-you-publish", text: "If you publish one, it is held to the format" },
    {
      kind: "table",
      head: ["MetaPeek says", "Cause", "Fix"],
      rows: [
        ["not valid JSON", "A syntax error: usually a trailing comma, a missing quote or a truncated file", "Run the file through a JSON validator"],
        ["top level is not a JSON object", "The file is an array or a bare value", "Wrap it in an object with an `entries` array"],
        ["has no \"entries\" array", "`entries` is missing or is not an array", "Add it. It is the one required member"],
        ["no \"specVersion\"", "The manifest passes, with a note", "Add a `specVersion` string naming the version of the format you followed"],
        ["robots.txt advertises a manifest, but none was found", "robots.txt has an `Agentmap:` line and `/.well-known/ard.json` is absent", "Serve the manifest there, or remove the line"],
      ],
    },
    {
      kind: "code",
      label: "/.well-known/ard.json — the shape MetaPeek checks",
      code: `{
  "specVersion": "<the version of the specification you followed>",
  "entries": [
    {
      "identifier": "urn:example:grants-api",
      "displayName": "Grants API"
    }
  ]
}`,
    },
    {
      kind: "p",
      text: "MetaPeek checks the outer shape and counts the entries. It does not validate what is inside each one. The specification defines the members an entry needs, and Lighthouse's audit validates them in full; use it before relying on a manifest.",
    },
    {
      kind: "note",
      text: "MetaPeek reads the manifest only from `/.well-known/ard.json` on the page's own site. A manifest hosted elsewhere and pointed to from robots.txt is reported, not fetched.",
    },
  ],
};

/* Source: render-diff in shared/seo-insights.ts, shared/render-diff.ts */
const javascriptRenderedTags: Guide = {
  slug: "javascript-rendered-tags",
  group: "sharing",
  title: "Tags added by JavaScript: why the preview is blank",
  summary:
    "The tags are in the browser's inspector, yet the shared link is blank. Preview fetchers do not run JavaScript. How to tell, and the fix.",
  explains: ["JavaScript rendering", "Render with JavaScript"],
  updated: UPDATED,
  related: ["open-graph-tags", "og-image", "indexability"],
  blocks: [
    {
      kind: "p",
      text: "A browser downloads a page's HTML and then runs its scripts, and many sites use those scripts to set the title and meta tags. The services that build link previews do the first step only. They read the HTML the server sent and stop. If the tags were not in it, the preview has nothing to show, however correct the page looks in a browser.",
    },
    { kind: "h2", id: "tell", text: "How to tell" },
    {
      kind: "steps",
      items: [
        "Analyze the URL. MetaPeek reads the HTML as the server sends it, the way a preview fetcher does.",
        "If tags you expected are reported missing, use Render with JavaScript. MetaPeek loads the page in a browser and compares the tags before and after scripts ran.",
        "Tags listed as added by JavaScript are the ones preview fetchers never see.",
      ],
    },
    {
      kind: "p",
      text: "The same comparison is available from the command line as `metapeek <url> --render`. You can also check by hand: View Source in a browser shows the server's HTML, while the inspector shows the page after scripts ran. Search View Source for `og:title`.",
    },
    { kind: "h2", id: "fix", text: "The fix: put the tags in the server's HTML" },
    {
      kind: "table",
      head: ["Setup", "What to do"],
      rows: [
        ["Nuxt", "Keep server-side rendering on (the default) or prerender the route, and set tags with `useSeoMeta` or `useHead` in the page. Tags set only inside `onMounted`, or in a `<ClientOnly>` block, are added in the browser"],
        ["Astro", "Write the tags in the layout's `<head>`. Astro renders them to HTML at build time unless they are inside a client-only component"],
        ["A single-page app with no server rendering", "Prerender the public routes to static HTML at build time, or move to a framework mode that renders on the server. Setting tags from a client-side head library cannot fix this by itself"],
        ["A CMS", "Use its SEO or social settings, which write the tags into the template. Tags injected by a tag manager are added by JavaScript"],
      ],
    },
    {
      kind: "code",
      label: "Nuxt: rendered on the server, so it is in the HTML",
      code: `<script setup lang="ts">
const { data: report } = await useFetch("/api/reports/annual-2026");

useSeoMeta({
  title: () => report.value?.title,
  ogTitle: () => report.value?.title,
  ogImage: () => report.value?.image,
});
</script>`,
    },
    {
      kind: "note",
      text: "Search engines are different: Google does run JavaScript, though later and less reliably than it reads HTML. A page can therefore be indexed correctly and still preview blank. Getting the tags into the server's HTML fixes both.",
    },
  ],
};

/** Every guide, in the order they are listed. */
export const GUIDES: readonly Guide[] = [
  openGraphTags,
  ogImage,
  javascriptRenderedTags,
  titleAndDescription,
  indexability,
  canonicalUrl,
  aiCrawlers,
  llmsTxt,
  ardManifest,
  structuredData,
];

/** The guide with this slug, or undefined. */
export function getGuide(slug: string): Guide | undefined {
  return GUIDES.find((guide) => guide.slug === slug);
}
