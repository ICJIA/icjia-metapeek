/**
 * @fileoverview The guides: which exist, which check each one explains, and
 * the small text format they are written in. The words are in
 * ./guide-content.ts; this file is the part the analyzer needs.
 *
 * A guide is linked from the checks it explains ("How to fix this"), so the
 * advice a visitor reads starts from what their page got wrong. The mapping
 * below is the single place that connects a check to a guide; the tests fail
 * if it names a check or a guide that does not exist.
 *
 * Isomorphic — no browser or framework dependencies.
 *
 * @module shared/guides
 */

export type GuideGroup = "sharing" | "search" | "ai";

export const GUIDE_GROUPS: ReadonlyArray<{ id: GuideGroup; title: string; blurb: string }> = [
  {
    id: "sharing",
    title: "Link previews",
    blurb: "What a page needs so that a shared link shows the right title, text and image.",
  },
  {
    id: "search",
    title: "Search results",
    blurb: "Whether a page can be indexed, and how it is described when it is.",
  },
  {
    id: "ai",
    title: "AI systems and agents",
    blurb: "The files and markup that AI crawlers, assistants and agents read.",
  },
];

/**
 * One block of a guide. Text fields take two inline marks and nothing else:
 * `code` in backticks and [link text](url). See parseInline.
 */
export type GuideBlock =
  | { kind: "h2"; id: string; text: string }
  | { kind: "p"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "steps"; items: string[] }
  | { kind: "code"; label: string; code: string }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "note"; text: string };

export interface Guide {
  slug: string;
  group: GuideGroup;
  /** Page title and H1. */
  title: string;
  /** One or two sentences: the meta description and the index card. */
  summary: string;
  /** The MetaPeek checks this guide explains, as a visitor sees them named. */
  explains: string[];
  /** ISO date the guide was last checked against the analyzer's rules. */
  updated: string;
  blocks: GuideBlock[];
  /** Slugs of guides to read next. */
  related: string[];
}

/** Which panel a check belongs to; ids are only unique within one. */
export type GuidePanel = "diagnostics" | "seo" | "ai" | "indexability";

/**
 * Check → guide. Keys are the ids the analyzer gives its checks
 * (shared/diagnostics.ts keys, and the `id` of SEO, AI readiness and
 * indexability checks). A check with no entry has no guide.
 */
export const GUIDE_FOR_CHECK: Readonly<Record<GuidePanel, Readonly<Record<string, string>>>> = {
  diagnostics: {
    title: "title-and-description",
    description: "title-and-description",
    ogTags: "open-graph-tags",
    ogImage: "og-image",
    twitterCard: "open-graph-tags",
    canonical: "canonical-url",
    robots: "indexability",
  },
  seo: {
    "serp-title": "title-and-description",
    "serp-description": "title-and-description",
    "og-type": "open-graph-tags",
    "og-image-alt": "og-image",
    "twitter-image-alt": "og-image",
    "structured-data": "structured-data",
    "render-diff": "javascript-rendered-tags",
  },
  ai: {
    "json-ld": "structured-data",
    authorship: "structured-data",
    freshness: "structured-data",
    canonical: "canonical-url",
    "description-quality": "title-and-description",
    "ai-crawl-directives": "ai-crawlers",
    "robots-txt": "ai-crawlers",
    "llms-txt": "llms-txt",
    "ard-manifest": "ard-manifest",
  },
  indexability: {
    status: "indexability",
    "meta-robots": "indexability",
    "x-robots-tag": "indexability",
    "robots-txt": "indexability",
    canonical: "canonical-url",
  },
};

/** The guide for a check, or null when it has none. */
export function guideSlugFor(panel: GuidePanel, checkId: string): string | null {
  const map = GUIDE_FOR_CHECK[panel];
  return Object.hasOwn(map, checkId) ? (map[checkId] ?? null) : null;
}

/** Site-relative path of a guide. */
export function guidePath(slug: string): string {
  return `/guides/${slug}`;
}

export type InlineSegment =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "link"; text: string; href: string; external: boolean };

/**
 * Splits guide text into plain text, `code` and [links](url).
 *
 * Guides are written by hand in this repository, but they are rendered
 * without `v-html` like everything else here, so the format is parsed into
 * segments and each segment is rendered as text. A link whose target is not
 * `https://…` or a site-relative path is left as plain text.
 */
export function parseInline(text: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  const pattern = /`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    if (match.index > last) segments.push({ kind: "text", text: text.slice(last, match.index) });
    if (match[1] !== undefined) {
      segments.push({ kind: "code", text: match[1] });
    } else {
      const href = match[3] as string;
      const external = href.startsWith("https://");
      const internal = href.startsWith("/") && !href.startsWith("//");
      if (external || internal) {
        segments.push({ kind: "link", text: match[2] as string, href, external });
      } else {
        segments.push({ kind: "text", text: match[0] });
      }
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) segments.push({ kind: "text", text: text.slice(last) });
  return segments;
}
