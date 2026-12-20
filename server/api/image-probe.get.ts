/**
 * @fileoverview Asks whether an og:image URL answers, and with what content type.
 *
 * GET /api/image-probe?url=https://example.com/card.png
 *
 * For Paste HTML mode, which has no page URL to hand to /api/ai-check: the
 * pasted HTML stays in the browser, and only its og:image URL is sent here.
 * The probe is the one /api/analyze, /api/ai-check and the CLI use — full
 * SSRF validation, a pinned connection, a status and a content type, never a
 * body.
 *
 * `image` is null when nothing definite was learned (timeout, TLS failure,
 * a port MetaPeek does not connect to); the caller must not treat that as a
 * failure.
 *
 * @module server/api/image-probe.get
 */

import { defineEventHandler, getQuery, getHeader, createError } from "h3";
import {
  generateRequestId,
  logSuccess,
  logBlocked,
  getClientIp,
  getUserAgent,
} from "../utils/logger";
import { probeImageUrl } from "../utils/fetcher";
import { safeEqual } from "../utils/auth";
import metapeekConfig from "../../metapeek.config";

export default defineEventHandler(async (event) => {
  const requestId = generateRequestId();
  const clientIp = getClientIp(event);
  const userAgent = getUserAgent(event);
  const url = getQuery(event).url;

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

  // Optional: Bearer token authentication (same as the other API routes)
  const API_KEY = process.env.METAPEEK_API_KEY;
  if (API_KEY) {
    const authHeader = getHeader(event, "authorization");
    const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token || !safeEqual(token, API_KEY)) {
      throw createError({
        statusCode: 401,
        message: "Unauthorized. Invalid or missing API key.",
      });
    }
  }

  let imageUrl: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("scheme");
    }
    imageUrl = parsed.href;
  } catch {
    throw createError({
      statusCode: 400,
      message: "The image URL must be an absolute http(s) URL.",
    });
  }

  const startedAt = Date.now();
  // Never throws: every failure inside is reported as "could not tell".
  const probe = await probeImageUrl(imageUrl);

  if (probe.blockedReason) {
    await logBlocked({
      requestId,
      url: imageUrl,
      path: "/api/image-probe",
      reason: `${probe.blockedReason} (og:image probe)`,
      statusCode: 200,
      ip: clientIp,
      userAgent,
    });
  } else {
    logSuccess({
      requestId,
      url: imageUrl,
      path: "/api/image-probe",
      finalUrl: imageUrl,
      statusCode: 200,
      timing: Date.now() - startedAt,
      redirectCount: 0,
      responseSize: 0,
      ip: clientIp,
      userAgent,
    });
  }

  return {
    ok: true,
    image:
      probe.reachable !== undefined
        ? { reachable: probe.reachable, contentType: probe.contentType }
        : null,
  };
});

// Rate limiting is enforced by server/middleware/rate-limit.ts, on the image's
// host (the `url` parameter), like every other /api/ route.
