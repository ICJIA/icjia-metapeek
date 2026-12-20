/**
 * @fileoverview `--sitemap`: lists the page URLs in an XML sitemap so each
 * can be analyzed. The file is another site's, so it is fetched under the
 * same rules as a page and scanned with indexOf — never parsed into a tree
 * (no entity expansion, no external entities).
 *
 * @module cli/sitemap
 */

import { validateUrl } from "../../../server/utils/proxy";
import { fetchTextResult } from "../../../server/utils/fetcher";
import { CliError } from "./errors";

const MAX_SITEMAP_BYTES = 10_485_760; // 10 MB
const MAX_URLS = 50_000; // the sitemap protocol's own per-file limit

function decodeXml(value: string): string {
  if (!value.includes("&")) return value;
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

/** The http(s) `<loc>` entries of a urlset, in order, without duplicates. */
export function extractSitemapUrls(xml: string): string[] {
  const head = xml.slice(0, 4096).toLowerCase();
  if (head.includes("<sitemapindex")) {
    throw new CliError(
      "This is a sitemap index, not a urlset. Pass one of the child sitemap URLs instead.",
    );
  }
  if (!head.includes("<urlset")) {
    throw new CliError("The sitemap is not a <urlset> document.");
  }

  const urls = new Set<string>();
  let from = 0;
  while (urls.size < MAX_URLS) {
    const open = xml.indexOf("<loc>", from);
    if (open === -1) break;
    const close = xml.indexOf("</loc>", open + 5);
    if (close === -1) break;
    let loc = xml.slice(open + 5, close).trim();
    if (loc.startsWith("<![CDATA[") && loc.endsWith("]]>")) loc = loc.slice(9, -3).trim();
    loc = decodeXml(loc);
    if (/^https?:\/\//i.test(loc)) {
      // Kept in its parsed form: spaces, control characters and the like
      // come out percent-encoded, so an entry is a URL and nothing else.
      try {
        urls.add(new URL(loc).href);
      } catch {
        // not a URL: skipped
      }
    }
    from = close + 6;
  }
  if (urls.size === 0) throw new CliError("No URLs found in the sitemap.");
  return [...urls];
}

/** Fetches a sitemap and returns the page URLs it lists. */
export async function fetchSitemapUrls(sitemapUrl: string): Promise<string[]> {
  const validation = await validateUrl(sitemapUrl);
  if (!validation.ok) throw new CliError(validation.reason || "Invalid sitemap URL");
  const result = await fetchTextResult(sitemapUrl, validation.resolvedAddresses!, {
    timeoutMs: 15_000,
    maxBytes: MAX_SITEMAP_BYTES,
    allowXml: true,
  });
  if (result.status === "too-large") throw new CliError("The sitemap is larger than 10 MB.");
  if (result.status !== "ok") {
    throw new CliError("Could not fetch the sitemap (missing, not XML, or redirected to another site).");
  }
  return extractSitemapUrls(result.text);
}
