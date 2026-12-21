/**
 * @fileoverview Standalone Netlify function for SPA rendering via headless Chromium.
 * Separate from the Nitro server bundle. Uses @sparticuz/chromium-min: the
 * function bundles pure JS only; the Chromium binary pack downloads to /tmp
 * on cold start (see CHROMIUM_PACK_URL) and is reused while warm.
 *
 * POST /.netlify/functions/fetch-spa  { url: string }
 *
 * Security:
 * - Full SSRF validation before Chromium launches (private IP, hostname,
 *   protocol, port). HTTPS only, in every environment.
 * - Chromium resolves nothing and connects nowhere itself: every request
 *   goes through a loopback CONNECT proxy in this process
 *   (shared/egress-proxy.mjs) that applies the same validation to each
 *   hostname the page asks for and connects to the address it validated.
 *   That is what lets a real SPA load its bundle from a CDN host or follow
 *   an apex → www redirect without opening a path to internal addresses.
 * - Chromium is launched without this function's secrets in its environment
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
import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkRateLimit,
  isCrossSiteRequest,
  createMemoryStore,
  hashIp,
} from "../../shared/rate-limit-core.mjs";
import { RATE_LIMIT } from "../../shared/rate-limit-config.mjs";
import {
  persistError,
  redactUrlSecrets,
  classifyBlockReason,
} from "../../shared/error-log-core.mjs";
import { isPrivateIp, isPrivateIpv6, isAllowedPort } from "../../shared/ssrf-core.mjs";
import { startEgressProxy } from "../../shared/egress-proxy.mjs";
import { extractHead, extractBodySnippet } from "../../shared/html-extract.mjs";

// ═══════════════════════════════════════════════════════════
// CONFIGURATION
// ═══════════════════════════════════════════════════════════

const MAX_URL_LENGTH = 2048;
const PAGE_TIMEOUT_MS = 12_000;
const CONTENT_TIMEOUT_MS = 5_000;
const DNS_TIMEOUT_MS = 4_000;
const CLOSE_TIMEOUT_MS = 3_000;
const MAX_RESPONSE_BYTES = 5_242_880; // 5MB
// The platform refuses a response over 6 MB. <head> is measured in bytes,
// not characters: 5M non-ASCII characters is far more than 5 MB.
const MAX_HEAD_BYTES = 4_194_304;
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
// upstream: bump the dependency, this URL and the checksum together, at
// least quarterly.
//
// The URL names a release tag, and a release asset can be replaced under
// the same tag. The checksum is what pins the bytes: the pack is hashed
// before anything is unpacked, and a mismatch stops the render. There is no
// environment override — the function runs the binary this file names.
// To update: download the new pack and run `shasum -a 256` on it.
const CHROMIUM_PACK_URL =
  "https://github.com/Sparticuz/chromium/releases/download/v158.0.1/chromium-v158.0.1-pack.x64.tar";
export const CHROMIUM_PACK_SHA256 =
  "7974ca7a4afb807d6f83dbceb7f1635cd5d06bdff656c26a13f2c71c98a55801";
const CHROMIUM_PACK_MAX_BYTES = 200 * 1024 * 1024;
const CHROMIUM_PACK_TIMEOUT_MS = 60_000;

/**
 * Lists the regular files in a tar archive held in memory. The pack is four
 * flat `.br` files; anything else — a path, a link, an odd name — is refused
 * rather than written to disk.
 *
 * @param {Buffer} tar
 * @returns {Array<{ name: string, data: Buffer }>}
 */
export function readPackTar(tar) {
  const files = [];
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const nameEnd = header.indexOf(0);
    const name = header.subarray(0, nameEnd === -1 || nameEnd > 100 ? 100 : nameEnd).toString("latin1");
    const size = Number.parseInt(header.subarray(124, 136).toString("latin1").replace(/[\0 ]/g, ""), 8);
    const type = String.fromCharCode(header[156] || 48);
    if (!Number.isInteger(size) || size < 0) throw new Error("Chromium pack: malformed tar header");
    offset += 512;
    if (offset + size > tar.length) throw new Error("Chromium pack: truncated tar");
    if (type === "0") {
      if (!/^[a-z0-9]+(\.[a-z0-9]+)*\.br$/.test(name)) {
        throw new Error("Chromium pack: unexpected file name");
      }
      files.push({ name, data: tar.subarray(offset, offset + size) });
    } else if (type !== "x" && type !== "g" && type !== "5") {
      // Not a file, a directory or a pax header: links have no business here.
      throw new Error("Chromium pack: unexpected entry type");
    }
    offset += Math.ceil(size / 512) * 512;
  }
  return files;
}

/**
 * Path of the Chromium binary, downloading and verifying the pack on a cold
 * start. A warm instance already has /tmp/chromium and skips all of it.
 *
 * @returns {Promise<string>}
 */
async function verifiedChromiumPath() {
  const packDir = join(tmpdir(), "chromium-pack");
  if (existsSync(join(tmpdir(), "chromium"))) return chromium.executablePath(packDir);

  const response = await fetch(CHROMIUM_PACK_URL, {
    signal: AbortSignal.timeout(CHROMIUM_PACK_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Chromium pack download failed: HTTP ${response.status}`);
  const tar = Buffer.from(await response.arrayBuffer());
  if (tar.length > CHROMIUM_PACK_MAX_BYTES) throw new Error("Chromium pack is larger than expected");
  const digest = createHash("sha256").update(tar).digest("hex");
  if (digest !== CHROMIUM_PACK_SHA256) {
    throw new Error(`Chromium pack checksum mismatch: got ${digest}`);
  }

  await rm(packDir, { recursive: true, force: true });
  await mkdir(packDir, { recursive: true });
  for (const file of readPackTar(tar)) {
    await writeFile(join(packDir, file.name), file.data);
  }
  return chromium.executablePath(packDir);
}

/**
 * Flags @sparticuz/chromium turns on by default that MetaPeek must not run
 * with. They exist for scraping your own site; this browser loads pages a
 * stranger chose.
 *
 * - `--disable-web-security` switches off the same-origin policy. A page
 *   could then call any public HTTPS API with any method and headers, read
 *   the answer, and hand it back through the rendered <head> — an anonymous
 *   read-write HTTP client at MetaPeek's address.
 * - `--allow-running-insecure-content` lets an HTTPS page pull in plain HTTP.
 * - `--disable-site-isolation-trials` weakens process isolation between sites.
 */
const UNSAFE_CHROMIUM_FLAGS = new Set([
  "--disable-web-security",
  "--allow-running-insecure-content",
  "--disable-site-isolation-trials",
]);

/**
 * @param {string[]} args - chromium.args
 * @returns {string[]}
 */
export function hardenChromiumArgs(args) {
  return args.filter((arg) => !UNSAFE_CHROMIUM_FLAGS.has(arg.split("=")[0]));
}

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

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, reason: `Protocol not allowed: ${parsed.protocol}` };
  }

  // Address rules first, so a probe of an internal address is reported and
  // logged as exactly that, whatever scheme or port it names.
  const host = await validateHostForSpa(parsed.hostname);
  if (!host.ok) return host;

  // HTTPS only, in every environment: the egress proxy tunnels TLS and
  // refuses to forward plain HTTP, so an http:// page could never render.
  if (parsed.protocol !== "https:") {
    return {
      ok: false,
      reason: "Protocol not allowed: http:. The JavaScript renderer only loads HTTPS pages.",
    };
  }

  if (!isAllowedPort(parsed.port)) {
    return { ok: false, reason: `Port ${parsed.port} is not allowed` };
  }

  return { ok: true, hostname: parsed.hostname, resolved: host.resolved };
}

/**
 * The hostname half of the validation: blocked names, address literals, then
 * DNS with every answer classified. Used for the URL the visitor typed and,
 * through the egress proxy, for every other host the rendered page contacts
 * — one rule for both, so a sub-resource can reach nothing the page itself
 * could not.
 *
 * @param {string} rawHostname
 * @returns {Promise<{ ok: true, resolved: { ipv4: string[], ipv6: string[] } } | { ok: false, reason: string }>}
 */
export async function validateHostForSpa(rawHostname) {
  if (typeof rawHostname !== "string" || rawHostname.length === 0) {
    return { ok: false, reason: "URL is required" };
  }
  const hostname = rawHostname.toLowerCase();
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
    const addrs4 = await withTimeout(dns.resolve4(hostname), DNS_TIMEOUT_MS, "Timeout: DNS");
    hasValid = true;
    for (const addr of addrs4) {
      if (isPrivateIp(addr)) {
        return { ok: false, reason: "URL resolves to a private address" };
      }
      resolved.ipv4.push(addr);
    }
  } catch { /* may be IPv6-only */ }

  try {
    const addrs6 = await withTimeout(dns.resolve6(hostname), DNS_TIMEOUT_MS, "Timeout: DNS");
    hasValid = true;
    for (const addr of addrs6) {
      if (isPrivateIpv6(addr)) {
        return { ok: false, reason: "URL resolves to a private address" };
      }
      resolved.ipv6.push(addr);
    }
  } catch { /* may be IPv4-only */ }

  if (!hasValid) {
    return { ok: false, reason: `Could not resolve hostname '${hostname}'` };
  }

  return { ok: true, resolved };
}

/**
 * Picks the address a connection is pinned to: the first public IPv4, else
 * the first IPv6. IPv4 first because Lambda has no IPv6 route by default.
 *
 * @param {{ ipv4: string[], ipv6: string[] } | undefined} resolved
 * @returns {{ address: string, family: 4 | 6 } | null}
 */
export function pickPinnedAddress(resolved) {
  if (!resolved) return null;
  if (resolved.ipv4.length > 0) return { address: resolved.ipv4[0], family: 4 };
  if (resolved.ipv6.length > 0) return { address: resolved.ipv6[0], family: 6 };
  return null;
}

/**
 * The launch flags that take the network away from Chromium and hand it to
 * the egress proxy. Each one closes a specific way around the proxy:
 *
 * - `--proxy-server`: every scheme goes to the loopback proxy.
 * - `--proxy-bypass-list=<-loopback>`: Chromium sends localhost, 127.0.0.0/8,
 *   [::1] and link-local addresses DIRECT by default, skipping any proxy.
 *   This removes that exception, so a page asking for 127.0.0.1 or a
 *   link-local address (on Lambda the runtime API is at 169.254.100.1:9001)
 *   is judged by the proxy like any other host — and refused.
 * - `--host-resolver-rules`: Chromium resolves no name at all; only the
 *   proxy's own address is exempt, because Chromium must reach it. If
 *   something did slip past the proxy it would have nowhere to go.
 * - `--disable-quic`: HTTP/3 is UDP and does not go through an HTTP proxy.
 *
 * @param {number} proxyPort - Loopback port of the egress proxy
 * @returns {string[]}
 */
export function buildNetworkArgs(proxyPort) {
  return [
    `--proxy-server=http://127.0.0.1:${proxyPort}`,
    "--proxy-bypass-list=<-loopback>",
    "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
    "--disable-quic",
  ];
}

/**
 * The environment Chromium is launched with: this function's, minus anything
 * that looks like a credential. Chromium needs none of them, and a renderer
 * that is compromised by the page it was sent to should not find the
 * Supabase key, the API key or the Lambda role's AWS credentials in its own
 * environment block.
 *
 * This is a speed bump, not a boundary — code running as this user can still
 * read the parent process. The boundary is that the deployed key can do
 * almost nothing (see supabaseCredentials in shared/error-log-core.mjs).
 *
 * @param {Record<string, string | undefined>} env
 * @returns {Record<string, string>}
 */
export function chromiumEnv(env) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const [name, value] of Object.entries(env)) {
    if (typeof value !== "string") continue;
    if (/KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|SUPABASE|^NETLIFY_|^AWS_LAMBDA_RUNTIME_API$/i.test(name)) continue;
    out[name] = value;
  }
  return out;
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

  // A page on another site can POST here without a preflight (a form with
  // enctype="text/plain" can carry a JSON-shaped body), and every accepted
  // request starts a browser. Refused before anything is parsed or counted.
  if (
    isCrossSiteRequest({
      method: req.method,
      site: req.headers.get("sec-fetch-site"),
      mode: req.headers.get("sec-fetch-mode"),
      dest: req.headers.get("sec-fetch-dest"),
    })
  ) {
    return new Response(
      JSON.stringify({ ok: false, error: "Cross-site requests to this API are not allowed." }),
      { status: 403, headers: { "Content-Type": "application/json" } },
    );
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

  // The target is pinned to the address validated above. No public address
  // at all cannot normally happen after a successful validation, but stay
  // defensive.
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
  let proxy = null;
  try {
    // Chromium's only route out. The target keeps the address validated
    // above; every other host the page asks for is validated the same way,
    // once, and pinned to that answer for the life of this render.
    const targetHost = validation.hostname.toLowerCase();
    proxy = await startEgressProxy({
      resolveHost: async (hostname) => {
        if (hostname === targetHost) return pinnedAddress;
        const host = await validateHostForSpa(hostname);
        return host.ok ? pickPinnedAddress(host.resolved) : null;
      },
    });

    // A local Chromium (CHROMIUM_EXECUTABLE_PATH) makes the renderer
    // runnable off Lambda — the Sparticuz binary is Linux x64 only, and its
    // flags (single-process, no sandbox) are for that container.
    const localExecutable = process.env.CHROMIUM_EXECUTABLE_PATH;
    const executablePath =
      localExecutable || (await verifiedChromiumPath());

    browser = await puppeteer.launch({
      env: chromiumEnv(process.env),
      args: [
        ...(localExecutable ? [] : hardenChromiumArgs(chromium.args)),
        ...buildNetworkArgs(proxy.port),
        "--disable-background-networking",
        "--disable-default-apps",
        "--disable-extensions",
        "--disable-sync",
        "--disable-translate",
        "--metrics-recording-only",
        "--no-first-run",
        "--mute-audio",
        // A popup would be a second page with none of the request
        // interception or script removal applied to the first.
        "--block-new-web-contents",
        // WebRTC is the one network path that ignores both the proxy and
        // the resolver rules: an ICE server given as an IP literal
        // (stun:10.0.0.5:3478) gets a UDP packet from this function. Forbid
        // non-proxied UDP; RTCPeerConnection itself is removed from the page
        // below as a second layer.
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
        "--webrtc-ip-handling-policy=disable_non_proxied_udp",
      ],
      // chromium-min ≥ 138 no longer exports defaultViewport/headless; it
      // ships chrome-headless-shell only, so say so explicitly.
      defaultViewport: { width: 1280, height: 800 },
      executablePath,
      headless: "shell",
      // Talk to Chromium over a pipe, not a DevTools port on loopback: a
      // port is one more thing a page could try to reach.
      pipe: true,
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

    // The proxy answers a plain-HTTP request with an empty 405, which would
    // otherwise be "rendered" as a blank page with no tags. Say what
    // happened instead.
    if (!page.url().startsWith("https://")) {
      throw Object.assign(
        new Error(`Redirected to a non-HTTPS page: ${page.url().slice(0, 200)}`),
        { userMessage: "The page redirected to a non-HTTPS address, which the JavaScript renderer does not load.", status: 400 },
      );
    }

    // Measure the page where it lives before pulling it across. A script
    // can grow the DOM to hundreds of megabytes with no network at all, and
    // page.content() would copy every byte into this process before the
    // size check below could object.
    const renderedLength = await withTimeout(
      page.evaluate(() => document.documentElement.outerHTML.length),
      CONTENT_TIMEOUT_MS,
      "Timeout: page size check did not return",
    );
    if (renderedLength > MAX_RESPONSE_BYTES) {
      throw Object.assign(
        new Error(`Rendered page too large (${renderedLength} characters > ${MAX_RESPONSE_BYTES})`),
        { userMessage: "Rendered page too large", status: 413 },
      );
    }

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
    if (Buffer.byteLength(head, "utf8") > MAX_HEAD_BYTES) {
      throw Object.assign(
        new Error(`Rendered <head> too large (${Buffer.byteLength(head, "utf8")} bytes > ${MAX_HEAD_BYTES})`),
        { userMessage: "Rendered page too large", status: 413 },
      );
    }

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
    } else if (message.includes("net::ERR_TUNNEL_CONNECTION_FAILED")) {
      // The egress proxy refused the tunnel: the page (or a redirect from
      // it) pointed at an address MetaPeek does not connect to.
      userMessage = "The page redirected to an address MetaPeek does not connect to";
      status = 400;
    } else if (error && typeof error === "object" && "userMessage" in error) {
      userMessage = String(error.userMessage);
      status = Number(error.status) || 502;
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
      // A page that will not let go must not hold the function open until
      // the platform kills it: that skips the failure report above.
      const instance = browser;
      await withTimeout(instance.close(), CLOSE_TIMEOUT_MS, "Timeout: browser.close()").catch(() => {
        try {
          instance.process()?.kill("SIGKILL");
        } catch {
          /* already gone */
        }
      });
    }
    if (proxy) {
      await proxy.close().catch(() => {});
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
