/**
 * @fileoverview Endpoint to fetch robots.txt and llms.txt for AI readiness checks.
 *
 * GET /api/ai-check?url=https://example.com/page
 *
 * Derives origin from the URL, fetches {origin}/robots.txt and {origin}/llms.txt
 * in parallel, following redirects. Returns null for either if they 404 or fail.
 *
 * @module server/api/ai-check.get
 */

import { defineEventHandler, getQuery, getHeader, createError } from "h3";
import { validateUrl } from "../utils/proxy";
import {
  generateRequestId,
  logSuccess,
  logError,
  logBlocked,
  getClientIp,
  getUserAgent,
} from "../utils/logger";
import { fetchTextFollowingRedirects, fetchTextResult } from "../utils/fetcher";
import { extractSitemaps } from "#shared/robots-txt";
import { summarizeSitemap } from "#shared/sitemap";
import type { SitemapCheckResult } from "#shared/types";
import { safeEqual } from "../utils/auth";
import metapeekConfig from "../../metapeek.config";

export default defineEventHandler(async (event) => {
  const requestId = generateRequestId();
  const clientIp = getClientIp(event);
  const userAgent = getUserAgent(event);
  const query = getQuery(event);
  const url = query.url;

  if (typeof url !== "string" || !url.trim()) {
    throw createError({
      statusCode: 400,
      message: 'Missing or invalid "url" query parameter.',
    });
  }

  if (url.length > metapeekConfig.proxy.maxUrlLength) {
    throw createError({
      statusCode: 400,
      message: `URL exceeds maximum length of ${metapeekConfig.proxy.maxUrlLength} characters`,
    });
  }

  // Optional: Bearer token authentication (same as /api/analyze and /api/fetch)
  const API_KEY = process.env.METAPEEK_API_KEY;
  if (API_KEY) {
    const authHeader = getHeader(event, "authorization");
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.slice(7)
      : "";

    if (!token || !safeEqual(token, API_KEY)) {
      throw createError({
        statusCode: 401,
        message: "Unauthorized. Invalid or missing API key.",
      });
    }
  }

  // Validate URL and SSRF protection
  const validation = await validateUrl(url);
  if (!validation.ok) {
    // Same durable trail as /api/fetch and /api/analyze: this route makes up
    // to three outbound requests, so a blocked probe here is the same signal.
    await logBlocked({
      requestId,
      url,
      path: "/api/ai-check",
      reason: validation.reason || "Invalid URL",
      statusCode: 400,
      ip: clientIp,
      userAgent,
    });
    throw createError({
      statusCode: 400,
      message: validation.reason || "Invalid URL",
    });
  }

  // Derive origin
  let origin: string;
  try {
    const parsed = new URL(url);
    origin = parsed.origin;
  } catch {
    throw createError({
      statusCode: 400,
      message: "Invalid URL format",
    });
  }

  // Fetch robots.txt and llms.txt in parallel, soft-fail on errors
  const MAX_TEXT_SIZE = 102_400; // 100KB
  const TOTAL_BUDGET_MS = 8000;
  const startedAt = Date.now();

  const fetchText = async (targetUrl: string): Promise<string | null> => {
    // Follows redirects (apex → www, http → https) with per-hop SSRF
    // validation — a 301 on /robots.txt is not a missing robots.txt.
    const text = await fetchTextFollowingRedirects(
      targetUrl,
      validation.resolvedAddresses!,
      { timeoutMs: 5000, maxBytes: MAX_TEXT_SIZE },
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

  try {
    const [robotsTxt, llmsTxt] = await Promise.all([
      fetchText(`${origin}/robots.txt`),
      fetchText(`${origin}/llms.txt`),
    ]);

    // Sitemap: the one robots.txt declares, else the conventional location.
    // Only a summary leaves this function — never the file's contents.
    const MAX_SITEMAP_SIZE = 2_097_152; // 2MB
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
        let addresses = validation.resolvedAddresses!;
        if (new URL(sitemapUrl).origin !== origin) {
          const check = await validateUrl(sitemapUrl);
          if (!check.ok) return { url: sitemapUrl, declaredInRobots, status: "missing" };
          addresses = check.resolvedAddresses!;
        }

        // The whole endpoint stays inside one budget: robots.txt and llms.txt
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

    logSuccess({
      requestId,
      url,
      path: "/api/ai-check",
      finalUrl: url,
      statusCode: 200,
      timing: Date.now() - startedAt,
      redirectCount: 0,
      responseSize: (robotsTxt?.length ?? 0) + (llmsTxt?.length ?? 0),
      ip: clientIp,
      userAgent,
    });

    return {
      ok: true,
      robotsTxt,
      llmsTxt,
      sitemap,
    };
  } catch (error: unknown) {
    // The fetches above soft-fail, so reaching here is a fault in this
    // handler, not an unreachable site — exactly what must not vanish.
    const err = error instanceof Error ? error : new Error(String(error));
    await logError({
      requestId,
      url,
      path: "/api/ai-check",
      error: err.message ?? "Unknown error",
      stack: err.stack,
      statusCode: (err as { statusCode?: number }).statusCode,
      timing: Date.now() - startedAt,
      ip: clientIp,
      userAgent,
    });
    throw error;
  }
});

// Rate limiting is enforced by server/middleware/rate-limit.ts. A Netlify
// `export const config` here would be dead code: Nitro bundles all routes
// into one function, so Netlify never reads per-route configs (nuxt/nuxt#33721).
