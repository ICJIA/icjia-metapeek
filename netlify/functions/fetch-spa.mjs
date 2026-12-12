/**
 * @fileoverview Standalone Netlify function for SPA rendering via headless Chromium.
 * Separate from the Nitro server bundle. Uses @sparticuz/chromium-min: the
 * function bundles pure JS only; the Chromium binary pack downloads to /tmp
 * on cold start (see CHROMIUM_PACK_URL) and is reused while warm.
 *
 * POST /.netlify/functions/fetch-spa  { url: string }
 *
 * Security:
 * - Full SSRF validation before Chromium launches (private IP, hostname, protocol)
 * - Chromium DNS pinned: the target hostname maps to the IP validated here
 *   (closing the DNS-rebinding TOCTOU window) and every other hostname
 *   resolves to NOTFOUND (--host-resolver-rules)
 * - No credentials, no cookies, no local storage
 * - Page timeout (12s) + function timeout (26s on Netlify Pro)
 * - Rate limited in-function (shared/rate-limit-core.mjs, Supabase-backed)
 *   plus a coarse Netlify edge limit (3/min per IP)
 *
 * @module netlify/functions/fetch-spa
 */

import chromium from "@sparticuz/chromium-min";
import puppeteer from "puppeteer-core";
import dns from "node:dns/promises";
import { timingSafeEqual } from "node:crypto";
import {
  checkRateLimit,
  createMemoryStore,
  hashIp,
} from "../../shared/rate-limit-core.mjs";
import { RATE_LIMIT } from "../../shared/rate-limit-config.mjs";
import {
  persistError,
  redactUrlSecrets,
  classifyBlockReason,
} from "../../shared/error-log-core.mjs";
import { isPrivateIp, isPrivateIpv6 } from "../../shared/ssrf-core.mjs";
import { extractHead, extractBodySnippet } from "../../shared/html-extract.mjs";

// ═══════════════════════════════════════════════════════════
// CONFIGURATION
// ═══════════════════════════════════════════════════════════

const MAX_URL_LENGTH = 2048;
const PAGE_TIMEOUT_MS = 12_000;
const CONTENT_TIMEOUT_MS = 5_000;
const MAX_RESPONSE_BYTES = 5_242_880; // 5MB
const RATE_LIMIT_WINDOW = 60;
const RATE_LIMIT_MAX = 3;

// Chromium binary pack, downloaded to /tmp on cold start and reused while
// the instance stays warm. chromium-min ships no binaries, so the whole
// function (JS + deps) bundles cleanly under pnpm — shipping the 65MB
// brotli binaries inside the function zip is what broke this function
// after the pnpm migration. Keep the version pinned to the
// @sparticuz/chromium-min dependency version — tests/security/
// fetchSpaPinning.test.ts fails the build if the two drift. This binary
// renders attacker-chosen pages with --no-sandbox, so it must track
// upstream: bump the dependency and this URL together, at least quarterly.
const CHROMIUM_PACK_URL =
  process.env.CHROMIUM_PACK_URL ||
  "https://github.com/Sparticuz/chromium/releases/download/v158.0.1/chromium-v158.0.1-pack.x64.tar";

// Tiered limits come from shared/rate-limit-config.mjs — the same module
// metapeek.config.ts uses, so the two contexts cannot drift. esbuild bundles
// it into this function exactly like rate-limit-core.mjs (plain JS, no deps).

// Per-instance fallback shared across warm invocations
const memoryStore = createMemoryStore();

/**
 * The client IP, from the platform-set header only — same trust rule as the
 * Nitro getClientIp. Netlify's x-nf-client-connection-ip cannot be forged; a
 * client-supplied X-Forwarded-For is never consulted. TRUSTED_IP_HEADER lets
 * an off-Netlify host name its own trusted header instead.
 *
 * @param {Request} req
 * @returns {string | undefined}
 */
function clientIp(req) {
  const header = process.env.TRUSTED_IP_HEADER || "x-nf-client-connection-ip";
  return req.headers.get(header)?.trim() || undefined;
}

// ═══════════════════════════════════════════════════════════
// SSRF PROTECTION (no Nitro imports)
// Address classification is shared/ssrf-core.mjs — the same module
// server/utils/proxy.ts uses, so the two contexts cannot drift.
// ═══════════════════════════════════════════════════════════

const BLOCKED_HOSTNAMES = new Set([
  "localhost", "127.0.0.1", "0.0.0.0", "::1",
  "metadata.google.internal", "169.254.169.254",
]);

export async function validateUrlForSpa(input) {
  if (typeof input !== "string" || input.trim().length === 0) {
    return { ok: false, reason: "URL is required" };
  }
  if (input.length > MAX_URL_LENGTH) {
    return { ok: false, reason: `URL exceeds ${MAX_URL_LENGTH} characters` };
  }

  // Control characters (NUL, CR/LF, ESC…) have no place in a URL. The WHATWG
  // parser quietly strips or encodes them, so what gets validated would not
  // be what was typed — and they poison logs and stores downstream.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f]/.test(input)) {
    return { ok: false, reason: "URL contains control characters" };
  }

  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    return { ok: false, reason: "Invalid URL format" };
  }

  // HTTPS only in production
  const allowedProtocols = process.env.NODE_ENV === "production"
    ? ["https:"]
    : ["https:", "http:"];
  if (!allowedProtocols.includes(parsed.protocol)) {
    return { ok: false, reason: `Protocol not allowed: ${parsed.protocol}` };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (BLOCKED_HOSTNAMES.has(hostname)) {
    return { ok: false, reason: "Internal addresses are not allowed" };
  }

  // Block IP literals
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname) && isPrivateIp(hostname)) {
    return { ok: false, reason: "Internal addresses are not allowed" };
  }
  if (hostname.startsWith("[") || hostname.includes(":")) {
    return { ok: false, reason: "IP literal addresses are not allowed" };
  }

  // DNS resolution — block private IPs, keep the public ones for pinning
  let hasValid = false;
  const resolved = { ipv4: [], ipv6: [] };
  try {
    const addrs4 = await dns.resolve4(parsed.hostname);
    hasValid = true;
    for (const addr of addrs4) {
      if (isPrivateIp(addr)) {
        return { ok: false, reason: "URL resolves to a private address" };
      }
      resolved.ipv4.push(addr);
    }
  } catch { /* may be IPv6-only */ }

  try {
    const addrs6 = await dns.resolve6(parsed.hostname);
    hasValid = true;
    for (const addr of addrs6) {
      if (isPrivateIpv6(addr)) {
        return { ok: false, reason: "URL resolves to a private address" };
      }
      resolved.ipv6.push(addr);
    }
  } catch { /* may be IPv4-only */ }

  if (!hasValid) {
    return { ok: false, reason: `Could not resolve hostname '${parsed.hostname}'` };
  }

  return { ok: true, hostname: parsed.hostname, resolved };
}

/**
 * Picks the address Chromium should be pinned to: the first public IPv4,
 * else the first IPv6 in the [bracketed] form host-resolver-rules expects.
 *
 * @param {{ ipv4: string[], ipv6: string[] } | undefined} resolved
 * @returns {string | null}
 */
export function pickPinnedAddress(resolved) {
  if (!resolved) return null;
  if (resolved.ipv4.length > 0) return resolved.ipv4[0];
  if (resolved.ipv6.length > 0) return `[${resolved.ipv6[0]}]`;
  return null;
}

/**
 * Builds the --host-resolver-rules value that pins the target hostname to the
 * IP validated above and maps every other hostname to NOTFOUND. Chromium
 * applies MAP rules first-match-wins in listed order, so the pinned rule must
 * come before the wildcard. Pinning (rather than EXCLUDE-ing the target from
 * the wildcard) closes the DNS-rebinding TOCTOU window: without it, Chromium
 * would re-resolve the hostname at navigation time and a short-TTL attacker
 * could flip it to a private IP after validation.
 *
 * @param {string} hostname - Validated target hostname
 * @param {string} pinnedAddress - IP from pickPinnedAddress
 * @returns {string}
 */
export function buildHostResolverRules(hostname, pinnedAddress) {
  return `MAP ${hostname} ${pinnedAddress}, MAP * ~NOTFOUND`;
}

/**
 * Rejects with `message` if `promise` has not settled within `ms`.
 *
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @param {string} message
 * @returns {Promise<T>}
 */
export function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// ═══════════════════════════════════════════════════════════
// AUTHENTICATION HELPER
// ═══════════════════════════════════════════════════════════

function safeEqual(a, b) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    timingSafeEqual(bufA, bufA); // Normalize timing
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

// ═══════════════════════════════════════════════════════════
// FAILURE REPORTING
// ═══════════════════════════════════════════════════════════

/**
 * Reports one failure to the console AND the durable Supabase error_log.
 * This function's failures never traverse the Nitro server or its logger
 * (config.path claims /api/fetch-spa directly), so without this call a
 * production Chromium fault leaves no trace beyond Netlify's days-long
 * function-log retention. Awaited so the insert is not frozen with the
 * instance; a sink failure only ever costs its own timeout, never the
 * response. Raw IPs are hashed before they leave the process.
 *
 * @param {{
 *   level: "error" | "security", event: string, url: unknown,
 *   statusCode: number, error: string, stack?: string, timingMs?: number,
 *   req: Request,
 * }} args
 */
async function reportFailure({ level, event, url, statusCode, error, stack, timingMs, req }) {
  let targetHost;
  try {
    targetHost = new URL(String(url)).hostname.toLowerCase();
  } catch {
    targetHost = undefined;
  }
  const entry = {
    level,
    event,
    scope: "spa",
    path: "/api/fetch-spa",
    target_host: targetHost,
    // Redacted here (not just in the sink) so the console.error line below —
    // which lands in Netlify's function logs — never carries a target-site
    // token either. The Nitro logger does the same via sanitizeUrlForLogging.
    target_url: typeof url === "string" ? redactUrlSecrets(url) : undefined,
    status_code: statusCode,
    error,
    stack,
    timing_ms: timingMs,
    ip_hash: hashIp(clientIp(req)),
    user_agent: req.headers.get("user-agent") || undefined,
  };
  console.error(JSON.stringify({ at: new Date().toISOString(), ...entry }));
  await persistError(entry, {
    env: process.env,
    log: (e) => console.error(JSON.stringify(e)),
  });
}

// ═══════════════════════════════════════════════════════════
// HANDLER
// ═══════════════════════════════════════════════════════════

export default async (req) => {
  // Only accept POST
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  const startTime = Date.now();

  // Parse body
  let body;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "Invalid JSON body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const url = body?.url;

  // A valid bearer token rides the bypass lane. An INVALID one is ordinary
  // anonymous traffic — the same rule the Nitro middleware applies — so it
  // is rate-limited below (leaving a request_log row) before the 401:
  // key-guessing must be neither free nor invisible.
  const apiKey = process.env.METAPEEK_API_KEY;
  const authHeader = req.headers.get("authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  const authed = Boolean(apiKey && bearer && safeEqual(bearer, apiKey));

  // ── Rate limiting (tiered, Supabase-backed, memory fallback) ──
  // Placed before SSRF validation so denied requests cost no DNS work.
  if (!authed) {
    const verdict = await checkRateLimit({
      ip: clientIp(req),
      targetUrl: typeof url === "string" ? url : undefined,
      config: RATE_LIMIT,
      scope: "spa",
      env: process.env,
      memoryStore,
      log: (entry) => console.error(JSON.stringify(entry)),
      logMeta: {
        path: "/api/fetch-spa",
        userAgent: req.headers.get("user-agent") || undefined,
      },
    });

    if (!verdict.allowed) {
      const isGlobal =
        verdict.violatedKey?.startsWith("sg:") ||
        verdict.violatedKey?.startsWith("g:");
      return new Response(
        JSON.stringify({
          ok: false,
          error: isGlobal
            ? "MetaPeek is at its daily capacity. Please try again tomorrow."
            : `Rate limit exceeded. Try again in ${verdict.retryAfter}s.`,
          retryAfter: verdict.retryAfter,
        }),
        {
          status: isGlobal ? 503 : 429,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": String(verdict.retryAfter),
          },
        },
      );
    }
  }

  // ── Authentication (after limiting, mirroring the Nitro order) ──
  if (apiKey && !authed) {
    return new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  // ── SSRF Validation ───────────────────────────────────
  const validation = await validateUrlForSpa(url);
  if (!validation.ok) {
    await reportFailure({
      // A typo'd hostname persists as an error, a genuine block as security —
      // same classification the Nitro logger applies.
      level: classifyBlockReason(validation.reason),
      event: "request_blocked",
      url,
      statusCode: 400,
      error: validation.reason,
      req,
    });
    return new Response(JSON.stringify({ ok: false, error: validation.reason }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Pin Chromium to the address validated above. No public address at all
  // cannot normally happen after a successful validation, but stay defensive.
  const pinnedAddress = pickPinnedAddress(validation.resolved);
  if (!pinnedAddress) {
    await reportFailure({
      level: "security",
      event: "request_blocked",
      url,
      statusCode: 400,
      error: "Could not resolve a public address",
      req,
    });
    return new Response(
      JSON.stringify({ ok: false, error: "Could not resolve a public address" }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  // ── Headless Chromium Rendering ────────────────────────
  let browser = null;
  try {
    const executablePath = await chromium.executablePath(CHROMIUM_PACK_URL);

    browser = await puppeteer.launch({
      args: [
        ...chromium.args,
        // RT: Pin the target hostname to its validated IP and block
        // Chromium-level DNS for every other host. Prevents in-page JS from
        // fetching internal IPs / cloud metadata, and prevents DNS rebinding
        // on the target hostname itself (see buildHostResolverRules).
        `--host-resolver-rules=${buildHostResolverRules(validation.hostname, pinnedAddress)}`,
        "--disable-background-networking",
        "--disable-default-apps",
        "--disable-extensions",
        "--disable-sync",
        "--disable-translate",
        "--metrics-recording-only",
        "--no-first-run",
        "--mute-audio",
        // WebRTC is the one network path that ignores host-resolver-rules: an
        // ICE server given as an IP literal (stun:10.0.0.5:3478) gets a UDP
        // packet from this function. Forbid non-proxied UDP; RTCPeerConnection
        // itself is removed from the page below as a second layer.
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
        "--webrtc-ip-handling-policy=disable_non_proxied_udp",
      ],
      // chromium-min ≥ 138 no longer exports defaultViewport/headless; it
      // ships chrome-headless-shell only, so say so explicitly.
      defaultViewport: { width: 1280, height: 800 },
      executablePath,
      headless: "shell",
    });

    const page = await browser.newPage();

    // Remove the WebRTC entry points before any page script runs.
    await page.evaluateOnNewDocument(() => {
      for (const name of [
        "RTCPeerConnection",
        "webkitRTCPeerConnection",
        "RTCDataChannel",
        "RTCSessionDescription",
        "RTCIceCandidate",
      ]) {
        try {
          delete globalThis[name];
        } catch {
          /* non-configurable in some builds — the launch flags still apply */
        }
      }
    });

    // Block unnecessary resource types to speed up render and reduce attack surface
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      const type = request.resourceType();
      // Allow document, script, xhr/fetch, stylesheet (needed for rendering)
      // Block images, media, fonts, websockets (not needed for meta tags)
      if (["image", "media", "font", "websocket"].includes(type)) {
        request.abort();
      } else {
        request.continue();
      }
    });

    // Set a reasonable user agent
    await page.setUserAgent("MetaPeek/1.0 (+https://metapeek.icjia.app) SPA-Renderer");

    // Navigate and wait for JS to render
    await page.goto(url, {
      waitUntil: "networkidle0", // Wait until no network requests for 500ms
      timeout: PAGE_TIMEOUT_MS,
    });

    // Extra wait for late-rendering frameworks (Vue router, React hydration)
    await page.waitForFunction(
      () => document.querySelector("title")?.textContent || document.querySelector('meta[property="og:title"]'),
      { timeout: 3000 },
    ).catch(() => {
      // Some pages may never have these — that's fine, we'll extract what we can
    });

    // Extract the rendered HTML
    // page.content() has no timeout of its own: a page that busy-loops after
    // network idle would hang here until the platform killed the function,
    // skipping the finally block and the failure report below.
    const renderedHtml = await withTimeout(
      page.content(),
      CONTENT_TIMEOUT_MS,
      "Timeout: page.content() did not return",
    );

    // Size check — a failure exit like any other: persist it, or this class
    // of fault evaporates with Netlify's log retention.
    if (renderedHtml.length > MAX_RESPONSE_BYTES) {
      await reportFailure({
        level: "error",
        event: "render_too_large",
        url,
        statusCode: 413,
        error: `Rendered page too large (${renderedHtml.length} bytes > ${MAX_RESPONSE_BYTES})`,
        timingMs: Date.now() - startTime,
        req,
      });
      return new Response(JSON.stringify({ ok: false, error: "Rendered page too large" }), {
        status: 413,
        headers: { "Content-Type": "application/json" },
      });
    }

    // Same linear-time extractors as the Nitro proxy: scripts stripped
    // (JSON-LD kept), <html> tag preserved for lang, body as text only.
    const head = extractHead(renderedHtml);
    const bodySnippet = extractBodySnippet(renderedHtml);

    const timing = Date.now() - startTime;

    return new Response(JSON.stringify({
      ok: true,
      url,
      finalUrl: page.url(),
      head,
      bodySnippet,
      renderedWith: "chromium",
      timing,
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";

    // Map common errors to user-friendly messages
    let userMessage = "Failed to render page with JavaScript";
    let status = 502;

    if (message.includes("timeout") || message.includes("Timeout")) {
      userMessage = "Page took too long to render. The site's JavaScript may be too heavy.";
      status = 504;
    } else if (message.includes("net::ERR_NAME_NOT_RESOLVED")) {
      userMessage = "Could not resolve hostname";
      status = 400;
    } else if (message.includes("net::ERR_CONNECTION_REFUSED")) {
      userMessage = "Connection refused by target server";
      status = 502;
    }

    // The row keeps the real internal message + stack; the response keeps
    // the friendly one. This is the trace a production Chromium fault
    // leaves behind after Netlify's log retention has expired.
    await reportFailure({
      level: "error",
      event: "render_error",
      url,
      statusCode: status,
      error: message,
      stack: error instanceof Error ? error.stack : undefined,
      timingMs: Date.now() - startTime,
      req,
    });

    return new Response(JSON.stringify({ ok: false, error: userMessage }), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
};

// ═══════════════════════════════════════════════════════════
// NETLIFY FUNCTION CONFIG
// ═══════════════════════════════════════════════════════════

export const config = {
  path: "/api/fetch-spa",
  rateLimit: {
    windowLimit: RATE_LIMIT_MAX,
    windowSize: RATE_LIMIT_WINDOW,
    aggregateBy: ["ip"],
  },
};
