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
import { fetchSiteFiles } from "../utils/site-files";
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

  // Reject a URL with no usable origin before any request is made
  try {
    new URL(url);
  } catch {
    throw createError({
      statusCode: 400,
      message: "Invalid URL format",
    });
  }

  // robots.txt, llms.txt and the sitemap summary — fetched in
  // server/utils/site-files.ts (shared with the CLI); every fetch soft-fails.
  const startedAt = Date.now();

  try {
    const { robotsTxt, llmsTxt, sitemap } = await fetchSiteFiles(
      url,
      validation.resolvedAddresses!,
    );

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
