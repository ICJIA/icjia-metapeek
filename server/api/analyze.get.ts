/**
 * @fileoverview API endpoint for full meta tag analysis. Fetches a URL,
 * parses meta tags, runs diagnostics, and computes a quality score.
 *
 * GET /api/analyze?url=<encoded-url>
 * Rate limited in the application (server/middleware/rate-limit.ts).
 *
 * @module server/api/analyze.get
 */

import {
  defineEventHandler,
  getQuery,
  createError,
  getHeader,
  setResponseHeader,
} from "h3";
import { validateUrl } from "../utils/proxy";
import {
  generateRequestId,
  logSuccess,
  logError,
  logBlocked,
  getClientIp,
  getUserAgent,
} from "../utils/logger";
import { fetchWithRedirects, probeImageUrl } from "../utils/fetcher";
import { safeEqual } from "../utils/auth";
import { parseMetaTags } from "../../shared/parser";
import { generateDiagnostics } from "../../shared/diagnostics";
import { computeScore } from "../../shared/score";
import { assessSeoInsights } from "../../shared/seo-insights";
import type { ImageAnalysisResult } from "../../shared/types";
import metapeekConfig from "../../metapeek.config";

export default defineEventHandler(async (event) => {
  const requestId = generateRequestId();
  const startedAt = Date.now();
  const clientIp = getClientIp(event);
  const userAgent = getUserAgent(event);

  // ═══════════════════════════════════════════════════════════
  // 1. QUERY PARAMETER VALIDATION
  // ═══════════════════════════════════════════════════════════

  const query = getQuery(event);
  const url = query.url;

  if (typeof url !== "string" || !url.trim()) {
    throw createError({
      statusCode: 400,
      message: 'Missing required "url" query parameter.',
    });
  }

  if (url.length > metapeekConfig.proxy.maxUrlLength) {
    throw createError({
      statusCode: 400,
      message: `URL exceeds maximum length of ${metapeekConfig.proxy.maxUrlLength} characters`,
    });
  }

  // ═══════════════════════════════════════════════════════════
  // 2. OPTIONAL: BEARER TOKEN AUTHENTICATION
  // ═══════════════════════════════════════════════════════════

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

  // ═══════════════════════════════════════════════════════════
  // 3. SSRF PROTECTION
  // ═══════════════════════════════════════════════════════════

  const validation = await validateUrl(url);

  if (!validation.ok) {
    await logBlocked({
      requestId,
      url,
      path: "/api/analyze",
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

  // ═══════════════════════════════════════════════════════════
  // 4. FETCH + PARSE + DIAGNOSE + SCORE
  // ═══════════════════════════════════════════════════════════

  try {
    const result = await fetchWithRedirects(url, validation.resolvedAddresses!);

    // Parse meta tags from full HTML
    const meta = parseMetaTags(result.html);

    // Probe the og:image URL so a present-but-broken image fails here the
    // same way it fails in the CLI. Probe errors leave imageAnalysis
    // undefined — unknown never penalizes.
    let imageAnalysis: ImageAnalysisResult | undefined;
    // Resolved against the final URL: a relative og:image ("/card.png") is
    // invalid per the Open Graph spec, but several platforms resolve it
    // anyway, so reachability is still worth knowing. Anything that does not
    // resolve to http(s) (data:, javascript:, garbage) is simply not probed.
    let ogImage: string | undefined;
    if (meta.og.image) {
      try {
        const resolved = new URL(meta.og.image, result.finalUrl);
        if (resolved.protocol === "http:" || resolved.protocol === "https:") {
          ogImage = resolved.href;
        }
      } catch {
        ogImage = undefined;
      }
    }
    if (ogImage) {
      const probe = await probeImageUrl(ogImage);
      // The page chose this URL. One the SSRF rules refused is recorded, as
      // /api/ai-check and /api/image-probe record theirs.
      if (probe.blockedReason) {
        await logBlocked({
          requestId,
          url: ogImage,
          path: "/api/analyze",
          reason: `${probe.blockedReason} (og:image probe)`,
          statusCode: 200,
          ip: clientIp,
          userAgent,
        });
      }
      if (probe.reachable !== undefined) {
        imageAnalysis = {
          width: 0,
          height: 0,
          overallStatus: null,
          reachable: probe.reachable,
          contentType: probe.contentType,
        };
      }
    }

    const diagnostics = generateDiagnostics(meta, imageAnalysis);

    // Compute quality score
    const score = computeScore(diagnostics);
    const seo = assessSeoInsights(meta, {
      urlMode: true,
      pageUrl: result.finalUrl,
      statusCode: result.statusCode,
      redirectChain: result.redirectChain,
      xRobotsTag: result.xRobotsTag,
      // sitemap: null → the check reports "could not be checked" rather than
      // a perpetual "checking…"; it is dropped from the response below.
      sitemap: null,
    });
    seo.checks = seo.checks.filter((c) => c.id !== "sitemap");
    seo.summary = { pass: 0, info: 0, warn: 0, na: 0 };
    for (const c of seo.checks) seo.summary[c.status]++;

    // Log success
    logSuccess({
      requestId,
      url,
      finalUrl: result.finalUrl,
      statusCode: result.statusCode,
      timing: result.timing,
      redirectCount: result.redirectChain.length,
      responseSize: result.html.length,
      ip: clientIp,
      userAgent,
    });

    // Serve repeat checks of the same URL from the Netlify CDN instead of
    // invoking the function again. Keyed on the `url` query param.
    //
    // Never in private mode (METAPEEK_API_KEY set): the CDN answers before
    // this handler runs, so a cached copy would be served to callers with no
    // bearer token at all for the next 60 seconds.
    if (!API_KEY) {
      setResponseHeader(
        event,
        "Netlify-CDN-Cache-Control",
        "public, s-maxage=60",
      );
      setResponseHeader(event, "Netlify-Vary", "query=url");
    } else {
      setResponseHeader(event, "Cache-Control", "private, no-store");
    }

    return {
      ok: true,
      url,
      finalUrl: result.finalUrl,
      // The target's own HTTP status. A 403/404/5xx body is still parsed and
      // scored (that is what a crawler would see), but callers must be able
      // to tell an error page or bot challenge from the real page.
      statusCode: result.statusCode,
      redirectChain: result.redirectChain,
      xRobotsTag: result.xRobotsTag,
      analyzedAt: new Date().toISOString(),
      timing: result.timing,
      meta,
      diagnostics,
      score,
      // Advisory, non-scoring. robots.txt and the sitemap are site-level and
      // need further requests — /api/ai-check reports those.
      indexability: seo.indexability,
      seoInsights: { checks: seo.checks, summary: seo.summary },
    };
  } catch (error: unknown) {
    const err = error instanceof Error ? error : new Error(String(error));

    await logError({
      requestId,
      url,
      path: "/api/analyze",
      error: err.message ?? "Unknown error",
      stack: err.stack,
      statusCode: (err as { statusCode?: number }).statusCode,
      timing: Date.now() - startedAt,
      ip: clientIp,
      userAgent,
    });

    // Re-throw (already formatted by fetchWithRedirects)
    throw error;
  }
});

// Rate limiting is enforced by server/middleware/rate-limit.ts. A Netlify
// `export const config` here would be dead code: Nitro bundles all routes
// into one function, so Netlify never reads per-route configs (nuxt/nuxt#33721).
