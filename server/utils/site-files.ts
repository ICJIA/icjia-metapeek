/**
 * @fileoverview Fetches the site-level files a page's analysis needs —
 * robots.txt, llms.txt and a summary of the XML sitemap. This is the whole of
 * what /api/ai-check does once the request has been validated; it lives here
 * so the CLI runs the identical lookup instead of a copy of it.
 *
 * @module server/utils/site-files
 */

import { validateUrl, type ResolvedAddresses } from "./proxy";
import { fetchTextFollowingRedirects, fetchTextResult } from "./fetcher";
import { extractSitemaps } from "#shared/robots-txt";
import { summarizeSitemap } from "#shared/sitemap";
import type { SitemapCheckResult } from "#shared/types";

export interface SiteFiles {
  robotsTxt: string | null;
  llmsTxt: string | null;
  /** Raw /.well-known/ard.json (Agentic Resource Discovery), null if absent. */
  ardJson: string | null;
  sitemap: SitemapCheckResult | null;
}

const MAX_TEXT_SIZE = 102_400; // 100KB
const MAX_SITEMAP_SIZE = 2_097_152; // 2MB
const TOTAL_BUDGET_MS = 8000;

/**
 * @param url - The analyzed page (already validated by the caller)
 * @param resolvedAddresses - Validated addresses for the page's host
 * @returns Each file's text, or null where it is missing or unreadable.
 *   Every fetch soft-fails; this function does not throw for an unreachable
 *   site.
 */
export async function fetchSiteFiles(
  url: string,
  resolvedAddresses: ResolvedAddresses,
): Promise<SiteFiles> {
  const origin = new URL(url).origin;
  const startedAt = Date.now();

  const fetchText = async (targetUrl: string, allowJson = false): Promise<string | null> => {
    // Follows redirects (apex → www, http → https) with per-hop SSRF
    // validation — a 301 on /robots.txt is not a missing robots.txt.
    const text = await fetchTextFollowingRedirects(
      targetUrl,
      resolvedAddresses,
      { timeoutMs: 5000, maxBytes: MAX_TEXT_SIZE, allowJson },
    );
    if (text === null) return null;
    const body = text.length > MAX_TEXT_SIZE ? text.slice(0, MAX_TEXT_SIZE) : text;
    // Many SPAs return their index HTML for unknown routes instead of 404.
    // Reject responses that look like HTML rather than plain text files.
    const trimmed = body.trimStart().toLowerCase();
    if (trimmed.startsWith("<!") || trimmed.startsWith("<html")) {
      return null;
    }
    return body;
  };

  // The ARD manifest is read only from its well-known place on the page's
  // own origin, through the same validated, pinned fetch as the other two.
  // A manifest advertised elsewhere (robots.txt "Agentmap:") is reported by
  // the check, never fetched.
  const [robotsTxt, llmsTxt, ardJson] = await Promise.all([
    fetchText(`${origin}/robots.txt`),
    fetchText(`${origin}/llms.txt`),
    fetchText(`${origin}/.well-known/ard.json`, true),
  ]);

  // Sitemap: the one robots.txt declares, else the conventional location.
  // Only a summary leaves this function — never the file's contents.
  const siteOf = (u: string) =>
    new URL(u).hostname.toLowerCase().replace(/^www\./, "");

  const checkSitemap = async (): Promise<SitemapCheckResult | null> => {
    try {
      const declared = robotsTxt ? extractSitemaps(robotsTxt) : [];
      const sameSite = declared.find((s) => siteOf(s) === siteOf(origin));
      const declaredInRobots = declared.length > 0;
      const sitemapUrl = sameSite ?? declared[0] ?? `${origin}/sitemap.xml`;

      if (declaredInRobots && !sameSite) {
        return { url: sitemapUrl, declaredInRobots, status: "not-checked", reason: "it is hosted on another site" };
      }
      if (/\.gz($|\?)/i.test(sitemapUrl)) {
        return { url: sitemapUrl, declaredInRobots, status: "not-checked", reason: "it is gzip-compressed" };
      }

      // A declared sitemap may sit on a sibling host (www vs apex): it gets
      // its own SSRF validation and its own pinned addresses.
      // Anything but the page's own origin — another host, port or scheme —
      // is validated afresh, so an http:// or odd-port declaration is held
      // to the same rules as a URL the user typed.
      let addresses = resolvedAddresses;
      if (new URL(sitemapUrl).origin !== origin) {
        const check = await validateUrl(sitemapUrl);
        if (!check.ok) return { url: sitemapUrl, declaredInRobots, status: "missing" };
        addresses = check.resolvedAddresses!;
      }

      // The whole lookup stays inside one budget: robots.txt and llms.txt
      // may already have used up to 5 s of it.
      const remaining = TOTAL_BUDGET_MS - (Date.now() - startedAt);
      if (remaining < 1000) return null;
      const result = await fetchTextResult(sitemapUrl, addresses, {
        timeoutMs: Math.min(remaining, 4000),
        maxBytes: MAX_SITEMAP_SIZE,
        allowXml: true,
      });
      if (result.status !== "ok") {
        return { url: sitemapUrl, declaredInRobots, status: result.status };
      }
      const summary = summarizeSitemap(result.text, url);
      if (summary.kind === "unknown") {
        // An SPA's index.html served for /sitemap.xml, or some other non-sitemap.
        return { url: sitemapUrl, declaredInRobots, status: "missing" };
      }
      return { url: sitemapUrl, declaredInRobots, status: "found", ...summary };
    } catch {
      return null;
    }
  };

  const sitemap = await checkSitemap();
  return { robotsTxt, llmsTxt, ardJson, sitemap };
}
