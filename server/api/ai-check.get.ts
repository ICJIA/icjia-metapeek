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
import { fetchTextFollowingRedirects } from "../utils/fetcher";
import { safeEqual } from "../utils/auth";
import metapeekConfig from "../../metapeek.config";

export default defineEventHandler(async (event) => {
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

  const [robotsTxt, llmsTxt] = await Promise.all([
    fetchText(`${origin}/robots.txt`),
    fetchText(`${origin}/llms.txt`),
  ]);

  return {
    ok: true,
    robotsTxt,
    llmsTxt,
  };
});

// Rate limiting is enforced by server/middleware/rate-limit.ts. A Netlify
// `export const config` here would be dead code: Nitro bundles all routes
// into one function, so Netlify never reads per-route configs (nuxt/nuxt#33721).
