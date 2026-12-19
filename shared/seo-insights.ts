/**
 * @fileoverview SEO Insights — advisory, non-scoring checks for developers.
 * These surface useful SEO signals that don't affect the meta tag quality score.
 *
 * @module shared/seo-insights
 */

import type {
  MetaTags,
  SeoInsightCheck,
  SeoInsightsResult,
  SitemapCheckResult,
} from "./types";
import { assessIndexability } from "./indexability";
import { validateStructuredData } from "./structured-data";
import { fitToSerp, SERP_TITLE, SERP_DESCRIPTION } from "./serp-width";
import { comparableUrl } from "./sitemap";
import type { RenderDifference } from "./render-diff";

/** Known valid Open Graph types per the OGP spec. */
const VALID_OG_TYPES = new Set([
  "website",
  "article",
  "book",
  "profile",
  "music.song",
  "music.album",
  "music.playlist",
  "music.radio_station",
  "video.movie",
  "video.episode",
  "video.tv_show",
  "video.other",
  "product",
  "place",
  "business.business",
  "restaurant.restaurant",
]);

export interface SeoInsightsOptions {
  /** True when analyzing from URL fetch mode (H1 detection is limited to head snippet). */
  urlMode?: boolean;
  /** The URL the page was finally served from. */
  pageUrl?: string;
  /** The target's HTTP status. */
  statusCode?: number;
  /** Redirect hops followed to reach the page. */
  redirectChain?: ReadonlyArray<{ status: number; from: string; to: string }>;
  /** X-Robots-Tag response header; null = not sent; undefined = not checked. */
  xRobotsTag?: string | null;
  /** robots.txt contents; null = none; undefined = not (yet) checked. */
  robotsTxt?: string | null;
  /** Sitemap lookup result; undefined = not (yet) checked. */
  sitemap?: SitemapCheckResult | null;
  /** Differences between raw and JavaScript-rendered tags, when both were fetched. */
  renderDiff?: readonly RenderDifference[];
}

// ---------------------------------------------------------------------------
// Individual check functions
// ---------------------------------------------------------------------------

function checkCharset(tags: MetaTags): SeoInsightCheck {
  const charset = tags.seoInsights.charset;
  if (charset) {
    const isUtf8 = charset.toLowerCase().replace("-", "") === "utf8";
    return {
      id: "charset",
      label: "Character Encoding",
      status: isUtf8 ? "pass" : "warn",
      message: isUtf8
        ? `UTF-8 charset declared.`
        : `Charset is "${charset}" — UTF-8 is strongly recommended for modern web pages.`,
      detail: `<meta charset="${charset}">`,
      suggestion: isUtf8
        ? undefined
        : 'Add <meta charset="UTF-8"> as the first element in <head> to prevent rendering issues in search results.',
    };
  }
  return {
    id: "charset",
    label: "Character Encoding",
    status: "warn",
    message: "No charset declaration found.",
    suggestion:
      'Add <meta charset="UTF-8"> as the first element in <head>. Missing charset can cause garbled text in search result snippets.',
  };
}

function checkFavicon(tags: MetaTags): SeoInsightCheck {
  if (tags.favicon) {
    return {
      id: "favicon",
      label: "Favicon",
      status: "pass",
      message: "Favicon is declared.",
      detail: `<link rel="icon" href="${tags.favicon}">`,
    };
  }
  return {
    id: "favicon",
    label: "Favicon",
    status: "warn",
    message: "No favicon link tag found.",
    suggestion:
      "Add a <link rel=\"icon\"> tag. Favicons appear in browser tabs, bookmarks, and Google search results — they improve trust and brand recognition.",
  };
}

function checkViewport(tags: MetaTags): SeoInsightCheck {
  if (tags.viewport) {
    return {
      id: "viewport",
      label: "Viewport Meta",
      status: "pass",
      message: "Viewport meta tag is configured.",
      detail: `<meta name="viewport" content="${tags.viewport}">`,
    };
  }
  return {
    id: "viewport",
    label: "Viewport Meta",
    status: "warn",
    message: "No viewport meta tag found.",
    suggestion:
      'Add <meta name="viewport" content="width=device-width, initial-scale=1">. Google uses mobile-first indexing — without viewport, your page may render poorly on mobile and rank lower.',
  };
}

function checkOgType(tags: MetaTags): SeoInsightCheck {
  const ogType = tags.og.type;
  if (ogType) {
    const isValid = VALID_OG_TYPES.has(ogType.toLowerCase());
    return {
      id: "og-type",
      label: "Open Graph Type",
      status: isValid ? "pass" : "warn",
      message: isValid
        ? `og:type is set to "${ogType}".`
        : `og:type "${ogType}" is not a standard OGP type. Platforms may not handle it correctly.`,
      detail: `<meta property="og:type" content="${ogType}">`,
      suggestion: isValid
        ? undefined
        : `Valid types: ${[...VALID_OG_TYPES].slice(0, 6).join(", ")}, etc. Use "article" for blog posts, "website" for home pages, "product" for product pages.`,
    };
  }
  return {
    id: "og-type",
    label: "Open Graph Type",
    status: "info",
    message: 'No og:type declared — platforms will default to "website".',
    suggestion:
      'Add <meta property="og:type" content="article"> (or "website", "product", etc.) for more precise social sharing behavior.',
  };
}

function checkOgImageAlt(tags: MetaTags): SeoInsightCheck {
  if (!tags.og.image) {
    return {
      id: "og-image-alt",
      label: "OG Image Alt Text",
      status: "na",
      message: "No og:image present — alt text check not applicable.",
    };
  }
  if (tags.og.imageAlt) {
    return {
      id: "og-image-alt",
      label: "OG Image Alt Text",
      status: "pass",
      message: "og:image:alt is set.",
      detail: `<meta property="og:image:alt" content="${tags.og.imageAlt}">`,
    };
  }
  return {
    id: "og-image-alt",
    label: "OG Image Alt Text",
    status: "info",
    message: "og:image exists but og:image:alt is missing.",
    suggestion:
      "Add <meta property=\"og:image:alt\" content=\"...\"> to describe your OG image. This improves accessibility for screen readers and helps AI systems understand the image context.",
  };
}

function checkTwitterImageAlt(tags: MetaTags): SeoInsightCheck {
  if (!tags.twitter.image) {
    return {
      id: "twitter-image-alt",
      label: "Twitter Image Alt Text",
      status: "na",
      message: "No twitter:image present — alt text check not applicable.",
    };
  }
  if (tags.twitter.imageAlt) {
    return {
      id: "twitter-image-alt",
      label: "Twitter Image Alt Text",
      status: "pass",
      message: "twitter:image:alt is set.",
      detail: `<meta name="twitter:image:alt" content="${tags.twitter.imageAlt}">`,
    };
  }
  return {
    id: "twitter-image-alt",
    label: "Twitter Image Alt Text",
    status: "info",
    message: "twitter:image exists but twitter:image:alt is missing.",
    suggestion:
      'Add <meta name="twitter:image:alt" content="..."> to describe your Twitter card image for accessibility and AI understanding.',
  };
}

function checkDuplicateMeta(tags: MetaTags): SeoInsightCheck {
  const { title, description, canonical } = tags.seoInsights.duplicates;
  const issues: string[] = [];

  if (title > 1) issues.push(`${title} <title> tags`);
  if (description > 1)
    issues.push(`${description} <meta name="description"> tags`);
  if (canonical > 1)
    issues.push(`${canonical} <link rel="canonical"> tags`);

  if (issues.length > 0) {
    return {
      id: "duplicate-meta",
      label: "Duplicate Meta Tags",
      status: "warn",
      message: `Found duplicates: ${issues.join(", ")}. Search engines may use an unpredictable value.`,
      detail: issues
        .map((i) => `Duplicate: ${i}`)
        .join("\n"),
      suggestion:
        "Remove duplicate tags so each critical meta element appears exactly once. Multiple title or description tags cause unpredictable SERP behavior.",
    };
  }
  return {
    id: "duplicate-meta",
    label: "Duplicate Meta Tags",
    status: "pass",
    message: "No duplicate title, description, or canonical tags found.",
  };
}

const HREFLANG_CODE = /^(x-default|[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?)$/i;

function checkHreflang(tags: MetaTags, opts: SeoInsightsOptions): SeoInsightCheck {
  const links = tags.seoInsights.hreflangLinks;
  if (links.length === 0) {
    return {
      id: "hreflang",
      label: "Hreflang (Internationalization)",
      status: "info",
      message: "No hreflang tags found.",
      suggestion:
        "If your site serves content in multiple languages or regions, add hreflang tags to help search engines serve the correct version to users.",
    };
  }

  const problems: string[] = [];
  const seen = new Set<string>();
  let selfReferenced = false;
  const self = opts.pageUrl ? comparableUrl(opts.pageUrl) : null;

  for (const link of links) {
    const code = link.lang.trim();
    const lower = code.toLowerCase();
    if (!HREFLANG_CODE.test(code)) {
      problems.push(`"${code}" is not a valid language code (use ISO 639-1, optionally with an ISO 3166-1 region: "en", "es-MX").`);
    } else if (lower.endsWith("-uk")) {
      problems.push(`"${code}": the region code for the United Kingdom is GB ("en-GB"); "uk" is the language code for Ukrainian, not a region.`);
    }
    if (seen.has(lower)) problems.push(`"${code}" is declared more than once.`);
    seen.add(lower);
    if (!/^https?:\/\//i.test(link.href.trim())) {
      problems.push(`"${code}" has a relative URL (${link.href}); hreflang URLs must be absolute.`);
    }
    if (self && comparableUrl(link.href) === self) selfReferenced = true;
  }

  if (self && !selfReferenced) {
    problems.push("None of the hreflang links points back to this page. Each page must list itself, or the whole set is ignored.");
  }

  const hasXDefault = seen.has("x-default");
  const detail = links
    .map((l) => `<link rel="alternate" hreflang="${l.lang}" href="${l.href}">`)
    .join("\n");
  const count = `${links.length} hreflang link${links.length > 1 ? "s" : ""}`;

  if (problems.length) {
    return {
      id: "hreflang",
      label: "Hreflang (Internationalization)",
      status: "warn",
      message: `${count} found, with ${problems.length} problem${problems.length > 1 ? "s" : ""}: ${problems.join(" ")}`,
      detail,
      suggestion:
        "Hreflang only works when every version lists every other version and itself, with valid codes and absolute URLs.",
    };
  }

  return {
    id: "hreflang",
    label: "Hreflang (Internationalization)",
    status: "pass",
    message: `${count} found${hasXDefault ? " (includes x-default)" : ""}${self ? ", including a self-reference" : ""}.`,
    detail,
    suggestion: hasXDefault
      ? undefined
      : "Consider adding an x-default hreflang for users whose language doesn't match any declared variant.",
  };
}

function checkMultipleH1(
  tags: MetaTags,
  opts: SeoInsightsOptions,
): SeoInsightCheck {
  if (opts.urlMode) {
    return {
      id: "h1-tags",
      label: "H1 Heading Tags",
      status: "na",
      message:
        "H1 detection requires full page HTML — not available in URL fetch mode (only <head> is retrieved).",
    };
  }

  const h1s = tags.seoInsights.h1Tags;
  if (h1s.length === 1) {
    return {
      id: "h1-tags",
      label: "H1 Heading Tags",
      status: "pass",
      message: "Exactly one H1 tag found.",
      detail: `<h1>${h1s[0]}</h1>`,
    };
  }
  if (h1s.length === 0) {
    return {
      id: "h1-tags",
      label: "H1 Heading Tags",
      status: "info",
      message: "No H1 tag found in the provided HTML.",
      suggestion:
        "Every page should have exactly one H1 tag that describes the main topic. It helps search engines and screen readers understand your page structure.",
    };
  }
  return {
    id: "h1-tags",
    label: "H1 Heading Tags",
    status: "warn",
    message: `${h1s.length} H1 tags found — best practice is exactly one per page.`,
    detail: h1s.map((h) => `<h1>${h}</h1>`).join("\n"),
    suggestion:
      "Use a single H1 for the main page heading. Use H2–H6 for subheadings. Multiple H1s can confuse search engine topic analysis.",
  };
}

function checkResourceHints(tags: MetaTags): SeoInsightCheck {
  const preconnect = tags.seoInsights.preconnectHints;
  const dnsPrefetch = tags.seoInsights.dnsPrefetchHints;
  const total = preconnect.length + dnsPrefetch.length;

  if (total > 0) {
    const parts: string[] = [];
    preconnect.forEach((h) =>
      parts.push(`<link rel="preconnect" href="${h}">`),
    );
    dnsPrefetch.forEach((h) =>
      parts.push(`<link rel="dns-prefetch" href="${h}">`),
    );
    return {
      id: "resource-hints",
      label: "Resource Hints (Preconnect / DNS Prefetch)",
      status: "pass",
      message: `${total} resource hint${total > 1 ? "s" : ""} found (${preconnect.length} preconnect, ${dnsPrefetch.length} dns-prefetch).`,
      detail: parts.join("\n"),
    };
  }
  return {
    id: "resource-hints",
    label: "Resource Hints (Preconnect / DNS Prefetch)",
    status: "info",
    message: "No preconnect or dns-prefetch hints found.",
    suggestion:
      "If your page loads resources from third-party domains (fonts, CDNs, analytics), add <link rel=\"preconnect\"> or <link rel=\"dns-prefetch\"> to reduce connection latency and improve Core Web Vitals.",
  };
}

function checkDetectedTech(tags: MetaTags): SeoInsightCheck {
  const tech = tags.seoInsights.detectedTech;
  if (tech.length > 0) {
    const grouped: Record<string, string[]> = {};
    for (const t of tech) {
      const bucket = grouped[t.category] ?? (grouped[t.category] = []);
      bucket.push(t.name);
    }
    const detail = tech
      .map((t) => `${t.name} (${t.category}) — ${t.evidence}`)
      .join("\n");
    const summary = Object.entries(grouped)
      .map(([cat, names]) => `${cat}: ${names.join(", ")}`)
      .join(" · ");
    return {
      id: "detected-tech",
      label: "Detected Technologies",
      status: "info",
      message: `${tech.length} technolog${tech.length === 1 ? "y" : "ies"} detected. ${summary}`,
      detail,
    };
  }
  return {
    id: "detected-tech",
    label: "Detected Technologies",
    status: "info",
    message: "No frameworks, libraries, or platforms detected from HTML signatures.",
  };
}

function checkDetectedAnalytics(tags: MetaTags): SeoInsightCheck {
  const analytics = tags.seoInsights.detectedAnalytics;
  if (analytics.length > 0) {
    const names = analytics.map((a) => a.name).join(", ");
    const detail = analytics
      .map((a) => `${a.name} — ${a.evidence}`)
      .join("\n");
    return {
      id: "detected-analytics",
      label: "Analytics & Tracking",
      status: "info",
      message: `${analytics.length} analytics/tracking tool${analytics.length === 1 ? "" : "s"} detected: ${names}`,
      detail,
    };
  }
  return {
    id: "detected-analytics",
    label: "Analytics & Tracking",
    status: "info",
    message: "No analytics or tracking scripts detected.",
  };
}

function checkSerpTitle(tags: MetaTags): SeoInsightCheck {
  const label = "Search result title width";
  if (!tags.title) {
    return { id: "serp-title", label, status: "na", message: "No <title> to measure." };
  }
  const fit = fitToSerp(tags.title, SERP_TITLE);
  if (!fit.truncated) {
    return {
      id: "serp-title",
      label,
      status: "pass",
      message: `About ${fit.widthPx}px of the ~${fit.maxWidthPx}px Google shows — the whole title fits.`,
    };
  }
  return {
    id: "serp-title",
    label,
    status: "warn",
    message: `About ${fit.widthPx}px wide; Google cuts titles near ${fit.maxWidthPx}px, so this one is likely to be truncated.`,
    detail: fit.displayed,
    suggestion:
      "Google measures pixels, not characters — wide letters (W, M, capitals) use the space up faster. Put the words that matter first.",
  };
}

function checkSerpDescription(tags: MetaTags): SeoInsightCheck {
  const label = "Search result description width";
  if (!tags.description) {
    return { id: "serp-description", label, status: "na", message: "No meta description to measure." };
  }
  const fit = fitToSerp(tags.description, SERP_DESCRIPTION);
  if (!fit.truncated) {
    return {
      id: "serp-description",
      label,
      status: "pass",
      message: `About ${fit.widthPx}px of the ~${fit.maxWidthPx}px Google shows on desktop — it fits.`,
    };
  }
  return {
    id: "serp-description",
    label,
    status: "warn",
    message: `About ${fit.widthPx}px wide; desktop snippets are cut near ${fit.maxWidthPx}px, so the end is likely to be dropped.`,
    detail: fit.displayed,
    suggestion: "Lead with the sentence you most want read; anything past the cut is only seen on the page itself.",
  };
}

function checkRedirects(opts: SeoInsightsOptions): SeoInsightCheck | null {
  const chain = opts.redirectChain;
  if (!chain) return null;
  const label = "Redirects";
  if (chain.length === 0) {
    return { id: "redirects", label, status: "pass", message: "The URL answers directly, with no redirect." };
  }
  const detail = chain.map((hop) => `${hop.status}  ${hop.from}\n  →  ${hop.to}`).join("\n");
  const temporary = chain.filter((hop) => hop.status === 302 || hop.status === 303 || hop.status === 307);
  const hops = `${chain.length} redirect${chain.length > 1 ? "s" : ""}`;

  if (chain.length >= 2) {
    return {
      id: "redirects",
      label,
      status: "warn",
      message: `${hops} before the page loads. Each hop adds delay, and crawlers give up on long chains.`,
      detail,
      suggestion: "Point the first URL straight at the final one, and link to the final URL in your own pages and sitemap.",
    };
  }
  if (temporary.length) {
    return {
      id: "redirects",
      label,
      status: "warn",
      message: `1 redirect, and it is temporary (${temporary[0]!.status}). Search engines keep the old URL indexed for a temporary redirect.`,
      detail,
      suggestion: "If the move is permanent, use a 301 or 308 so ranking signals transfer to the new URL.",
    };
  }
  return {
    id: "redirects",
    label,
    status: "info",
    message: "1 permanent redirect. Fine — but link to the final URL directly where you can.",
    detail,
  };
}

function checkStructuredDataQuality(tags: MetaTags): SeoInsightCheck {
  const label = "Structured data validity";
  const findings = validateStructuredData(tags.structuredData);
  if (findings.length === 0) {
    return {
      id: "structured-data",
      label,
      status: "info",
      message: "No JSON-LD structured data found.",
      suggestion:
        "Structured data lets search engines show rich results (breadcrumbs, article dates, organization details) and helps AI systems identify what the page is.",
    };
  }

  const lines: string[] = [];
  let missingRequired = 0;
  let structural = 0;
  for (const finding of findings) {
    if (!finding.known) {
      lines.push(`${finding.type}: present (not a type MetaPeek validates)`);
      continue;
    }
    missingRequired += finding.missingRequired.length;
    structural += finding.problems.length;
    const parts: string[] = [];
    if (finding.missingRequired.length) parts.push(`missing required: ${finding.missingRequired.join(", ")}`);
    if (finding.problems.length) parts.push(finding.problems.join("; "));
    if (finding.missingRecommended.length) parts.push(`missing recommended: ${finding.missingRecommended.join(", ")}`);
    lines.push(`${finding.type}: ${parts.length ? parts.join(" · ") : "all required and recommended properties present"}`);
  }

  const types = [...new Set(findings.map((f) => f.type))].join(", ");
  if (missingRequired || structural) {
    const total = missingRequired + structural;
    return {
      id: "structured-data",
      label,
      status: "warn",
      message: `${findings.length} item${findings.length > 1 ? "s" : ""} (${types}) with ${total} problem${total > 1 ? "s" : ""} that can make search engines ignore the markup.`,
      detail: lines.join("\n"),
      suggestion: "Add the missing required properties. Confirm with Google's Rich Results Test before relying on it.",
    };
  }
  return {
    id: "structured-data",
    label,
    status: "pass",
    message: `${findings.length} item${findings.length > 1 ? "s" : ""} (${types}) — every required property is present.`,
    detail: lines.join("\n"),
  };
}

function checkSitemap(opts: SeoInsightsOptions): SeoInsightCheck | null {
  if (!opts.urlMode) return null;
  const label = "XML sitemap";
  const sitemap = opts.sitemap;
  if (sitemap === undefined) {
    return { id: "sitemap", label, status: "na", message: "Checking the site's sitemap…" };
  }
  if (sitemap === null) {
    return { id: "sitemap", label, status: "na", message: "The sitemap could not be checked." };
  }
  const where = sitemap.declaredInRobots ? "(declared in robots.txt)" : "(at /sitemap.xml, not declared in robots.txt)";

  if (sitemap.status === "not-checked") {
    return {
      id: "sitemap",
      label,
      status: "info",
      message: `A sitemap exists ${where} at ${sitemap.url} but was not read: ${sitemap.reason ?? "unsupported"}.`,
    };
  }
  if (sitemap.status === "too-large") {
    return {
      id: "sitemap",
      label,
      status: "info",
      message: `A sitemap exists ${where} at ${sitemap.url} but is too large for MetaPeek to read.`,
    };
  }
  if (sitemap.status === "missing") {
    return {
      id: "sitemap",
      label,
      status: "warn",
      message: sitemap.declaredInRobots
        ? `robots.txt declares a sitemap at ${sitemap.url}, but it could not be read as XML.`
        : "No sitemap found: none is declared in robots.txt and /sitemap.xml does not exist.",
      suggestion:
        "Publish an XML sitemap and declare it in robots.txt with a \"Sitemap:\" line so crawlers can discover every page.",
    };
  }

  const entries = `${sitemap.entryCount ?? 0} ${sitemap.kind === "index" ? "child sitemap" : "URL"}${sitemap.entryCount === 1 ? "" : "s"}`;
  const undeclared = sitemap.declaredInRobots
    ? undefined
    : "Add a \"Sitemap:\" line to robots.txt so every crawler finds it, not only those that guess /sitemap.xml.";

  if (sitemap.kind === "index") {
    return {
      id: "sitemap",
      label,
      status: "pass",
      message: `Sitemap index found ${where}, listing ${entries}. Child sitemaps are not followed, so this page was not looked up.`,
      detail: sitemap.url,
      suggestion: undeclared,
    };
  }
  if (sitemap.containsPage === false) {
    return {
      id: "sitemap",
      label,
      status: "warn",
      message: `This page is not listed in the sitemap. The sitemap itself was found ${where}, with ${entries}.`,
      detail: sitemap.url,
      suggestion:
        "Pages missing from the sitemap are discovered only through links. Add this URL — exactly as it is served — if it should be indexed.",
    };
  }
  return {
    id: "sitemap",
    label,
    status: "pass",
    message: `Sitemap found ${where} with ${entries}${sitemap.containsPage ? ", including this page" : ""}.`,
    detail: sitemap.url,
    suggestion: undeclared,
  };
}

function checkRenderDiff(opts: SeoInsightsOptions): SeoInsightCheck | null {
  const diff = opts.renderDiff;
  if (!diff) return null;
  const label = "JavaScript dependence";
  if (diff.length === 0) {
    return {
      id: "render-diff",
      label,
      status: "pass",
      message: "The tags in the server's HTML match the tags after JavaScript runs.",
    };
  }
  const added = diff.filter((d) => d.change === "added");
  const detail = diff
    .map((d) =>
      d.change === "added"
        ? `+ ${d.field}: ${d.rendered}   (only after JavaScript)`
        : d.change === "removed"
          ? `- ${d.field}: ${d.raw}   (removed by JavaScript)`
          : `~ ${d.field}\n    HTML: ${d.raw}\n    JS:   ${d.rendered}`,
    )
    .join("\n");
  return {
    id: "render-diff",
    label,
    status: "warn",
    message: added.length
      ? `${added.length} tag${added.length > 1 ? "s" : ""} exist only after JavaScript runs (${added.map((d) => d.field).join(", ")}). Facebook, LinkedIn, Slack and most AI crawlers do not run JavaScript and will not see them.`
      : `${diff.length} tag${diff.length > 1 ? "s" : ""} differ between the server's HTML and the rendered page. Crawlers that do not run JavaScript see the HTML version.`,
    detail,
    suggestion:
      "Put these tags in the HTML the server sends — server-side rendering, static generation or prerendering.",
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Runs all SEO insight checks and returns an advisory (non-scoring) result.
 *
 * @param tags - Parsed meta tags
 * @param options - Assessment options (e.g. urlMode)
 * @returns SeoInsightsResult with checks and summary counts
 */
export function assessSeoInsights(
  tags: MetaTags,
  options: SeoInsightsOptions = {},
): SeoInsightsResult {
  const optional = (check: SeoInsightCheck | null) => (check ? [check] : []);
  const checks: SeoInsightCheck[] = [
    checkSerpTitle(tags),
    checkSerpDescription(tags),
    ...optional(checkRedirects(options)),
    ...optional(checkRenderDiff(options)),
    checkStructuredDataQuality(tags),
    ...optional(checkSitemap(options)),
    checkCharset(tags),
    checkFavicon(tags),
    checkViewport(tags),
    checkOgType(tags),
    checkOgImageAlt(tags),
    checkTwitterImageAlt(tags),
    checkDuplicateMeta(tags),
    checkHreflang(tags, options),
    checkMultipleH1(tags, options),
    checkResourceHints(tags),
    checkDetectedTech(tags),
    checkDetectedAnalytics(tags),
  ];

  const summary = { pass: 0, info: 0, warn: 0, na: 0 };
  for (const c of checks) {
    summary[c.status]++;
  }

  const indexability = assessIndexability({
    tags,
    pageUrl: options.pageUrl,
    statusCode: options.statusCode,
    xRobotsTag: options.xRobotsTag,
    robotsTxt: options.robotsTxt,
  });

  return { checks, summary, indexability };
}
