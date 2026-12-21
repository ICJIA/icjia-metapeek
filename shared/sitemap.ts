/**
 * @fileoverview Summarizes an XML sitemap: what kind it is, how many URLs it
 * lists, and whether it lists a given page. Pure and linear-time — the input
 * is another site's file, so it is scanned with indexOf, never a backtracking
 * regex, and never parsed into a tree.
 *
 * @module shared/sitemap
 */

export interface SitemapSummary {
  /** `urlset` lists pages; `index` lists other sitemaps. */
  kind: "urlset" | "index" | "unknown";
  /** Number of <loc> entries found (capped). */
  entryCount: number;
  /** Whether the page URL is listed. Null for an index (not followed). */
  containsPage: boolean | null;
}

const MAX_ENTRIES = 50_000; // the sitemap protocol's own per-file limit

/** Decodes the five XML entities a <loc> may legally contain. */
function decodeXml(value: string): string {
  if (!value.includes("&")) return value;
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

/** Longest <loc> compared with the page's URL (the proxy's own URL limit). */
const MAX_LOC_LENGTH = 2048;

/**
 * Canonical form for comparing two URLs that should mean the same page:
 * lower-case scheme and host, no fragment, no trailing slash on the path.
 * Returns null when the URL cannot be parsed.
 */
export function comparableUrl(url: string, base?: string): string | null {
  try {
    const u = new URL(url, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    // Trailing slashes are cut by hand. /\/+$/ rescans a run of slashes from
    // each of its positions when the run does not end the string: one
    // 200 KB <loc> of slashes took 14 s.
    let end = u.pathname.length;
    while (end > 1 && u.pathname.charCodeAt(end - 1) === 47) end--;
    const path = u.pathname.length > 1 ? (end === 1 ? "" : u.pathname.slice(0, end)) : "";
    return `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}`;
  } catch {
    return null;
  }
}

/**
 * @param xml - Sitemap file contents
 * @param pageUrl - The analyzed page, to look for among the entries
 */
export function summarizeSitemap(xml: string, pageUrl?: string): SitemapSummary {
  const lower = xml.slice(0, 4096).toLowerCase();
  const kind = lower.includes("<sitemapindex")
    ? "index"
    : lower.includes("<urlset")
      ? "urlset"
      : "unknown";

  const target = pageUrl ? comparableUrl(pageUrl) : null;
  let entryCount = 0;
  let containsPage = false;
  let from = 0;

  while (entryCount < MAX_ENTRIES) {
    const open = xml.indexOf("<loc>", from);
    if (open === -1) break;
    const close = xml.indexOf("</loc>", open + 5);
    if (close === -1) break;
    entryCount++;
    if (target && !containsPage && kind !== "index") {
      // No page URL is this long; a longer <loc> is counted, not compared.
      if (close - open - 5 > MAX_LOC_LENGTH) {
        from = close + 6;
        continue;
      }
      let loc = xml.slice(open + 5, close).trim();
      if (loc.startsWith("<![CDATA[") && loc.endsWith("]]>")) {
        loc = loc.slice(9, -3).trim();
      }
      if (comparableUrl(decodeXml(loc)) === target) containsPage = true;
    }
    from = close + 6;
  }

  return {
    kind,
    entryCount,
    containsPage: kind === "index" || !target ? null : containsPage,
  };
}
