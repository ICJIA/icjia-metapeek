/**
 * @fileoverview Shared URL fetching logic with redirect tracking and security controls.
 * Uses DNS pinning via undici dispatcher to prevent TOCTOU/DNS rebinding SSRF attacks:
 * resolved IPs from validation are reused for the actual HTTP request.
 *
 * @module server/utils/fetcher
 */

import { createError } from "h3";
import { Agent, request } from "undici";
import {
  validateUrl,
  sanitizeErrorMessage,
  type ResolvedAddresses,
} from "./proxy";
import metapeekConfig from "../../metapeek.config";

/**
 * Result of a successful URL fetch with redirect tracking.
 */
export interface FetchResult {
  html: string;
  finalUrl: string;
  statusCode: number;
  contentType: string;
  redirectChain: Array<{ status: number; from: string; to: string }>;
  /** X-Robots-Tag response header of the final response; null when not sent. */
  xRobotsTag: string | null;
  timing: number;
}

/**
 * Response shape returned by pinnedFetch.
 */
export interface PinnedResponse {
  status: number;
  headers: { get(name: string): string | null };
  data: string;
}

/**
 * Creates a DNS lookup function that returns pre-resolved addresses
 * instead of performing a new DNS query. This prevents DNS rebinding attacks
 * where an attacker's DNS flips from a public IP to a private IP between
 * validation and fetch.
 *
 * Handles both `{ all: true }` (returns array) and single-result (returns address + family)
 * call signatures used by Node's http.Agent and undici.
 */
function createPinnedLookup(addresses: ResolvedAddresses) {
  return (
    _hostname: string,
    options: { all?: boolean } | ((...args: unknown[]) => void),
    callback?: (...args: unknown[]) => void,
  ) => {
    const cb = typeof options === "function" ? options : callback!;
    const opts = typeof options === "object" ? options : {};

    const entries: Array<{ address: string; family: number }> = [];
    for (const ip of addresses.ipv4) entries.push({ address: ip, family: 4 });
    for (const ip of addresses.ipv6) entries.push({ address: ip, family: 6 });

    if (entries.length === 0) {
      cb(new Error("No resolved addresses available"));
      return;
    }

    if (opts.all) {
      cb(null, entries);
    } else {
      cb(null, entries[0]!.address, entries[0]!.family);
    }
  };
}

/**
 * Minimal shape of the parts of an undici response body we touch. Kept local
 * so discardBody can be called with either a real BodyReadable or a test fake.
 */
interface DiscardableBody {
  // Mirrors undici's BodyReadable.dump exactly — `limit` is required inside
  // the optional options object, so widening it here breaks assignability.
  dump?: (opts?: { limit: number; signal?: AbortSignal }) => Promise<void>;
  destroy?: () => void;
}

/**
 * Throws away a response body we have decided not to read.
 *
 * NEVER use `body.destroy()` for this. undici's BodyReadable.destroy() emits an
 * AbortError (UND_ERR_ABORTED) asynchronously, *outside* the caller's control
 * flow: it arrives as an `uncaughtException`, not a rejected promise, so no
 * surrounding try/catch can intercept it. On Netlify's Lambda runtime that
 * takes down the whole function — which is exactly what made /api/analyze
 * return 502 for every page with an og:image (see SECURITY-AUDIT.md DR-08).
 *
 * `dump()` drains and discards the body without that side effect. The limit
 * bounds how much it will read before giving up.
 */
async function discardBody(body: DiscardableBody): Promise<void> {
  try {
    if (typeof body?.dump === "function") {
      await body.dump({ limit: 64 * 1024 });
    }
  } catch {
    // A body that cannot be drained is already gone; nothing to clean up.
  }
}

/**
 * Creates an undici Agent that pins DNS resolution to pre-validated addresses.
 * This ensures the HTTP request connects to the same IP that was validated,
 * preventing TOCTOU/DNS rebinding attacks.
 */
export function createPinnedDispatcher(addresses: ResolvedAddresses): Agent {
  return new Agent({
    connect: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      lookup: createPinnedLookup(addresses) as any,
    },
  });
}

/**
 * Fetches a URL using pre-resolved DNS addresses to prevent TOCTOU/DNS rebinding.
 * Uses undici.request() with streaming body consumption to enforce size limits
 * during download — aborts immediately when maxBytes is exceeded, preventing
 * memory exhaustion from chunked-encoding responses that lack Content-Length.
 *
 * @param url - The URL to fetch
 * @param options - Fetch options including pinned DNS addresses
 * @returns PinnedResponse with status, headers, and body text
 */
export async function pinnedFetch(
  url: string,
  options: {
    headers: Record<string, string>;
    timeout: number;
    maxBytes: number;
    resolvedAddresses: ResolvedAddresses;
    /**
     * Aborts the whole exchange — connect, headers and body — when it fires.
     * headersTimeout/bodyTimeout are idle timers per phase; only a signal can
     * bound total wall-clock time against a server that drips bytes.
     */
    signal?: AbortSignal;
    /**
     * Called once the response headers are in, before the body is streamed.
     * Return "discard" to drop the body and get back data: "" (redirects —
     * only the Location header matters). Throw to abort the fetch without
     * downloading the body (non-HTML content types). Omit to always read.
     */
    onHeaders?: (
      status: number,
      headers: PinnedResponse["headers"],
    ) => "read" | "discard";
  },
): Promise<PinnedResponse> {
  const dispatcher = createPinnedDispatcher(options.resolvedAddresses);

  try {
    // undici's request() does not auto-follow redirects (we handle them
    // manually in fetchWithRedirects to re-validate each hop), so no
    // maxRedirections option is needed.
    const { statusCode, headers, body } = await request(url, {
      method: "GET",
      headers: options.headers,
      dispatcher,
      headersTimeout: options.timeout,
      bodyTimeout: options.timeout,
      signal: options.signal,
    });

    // Wrap headers in a Map-like interface for compatibility
    const headerMap = {
      get(name: string): string | null {
        const val = headers[name.toLowerCase()];
        if (val === undefined) return null;
        return Array.isArray(val) ? val[0] ?? null : String(val);
      },
    };

    // Early reject if Content-Length exceeds limit (before reading body)
    const contentLength = headers["content-length"];
    if (contentLength && parseInt(String(contentLength)) > options.maxBytes) {
      // Drain and discard the body to avoid a resource leak
      await discardBody(body);
      throw Object.assign(
        new Error(`Response exceeds ${options.maxBytes} bytes`),
        { code: "ERR_RESPONSE_TOO_LARGE" },
      );
    }

    // Give the caller a chance to reject or skip the body from headers alone
    if (options.onHeaders) {
      let verdict: "read" | "discard";
      try {
        verdict = options.onHeaders(statusCode, headerMap);
      } catch (err) {
        await discardBody(body);
        throw err;
      }
      if (verdict === "discard") {
        await discardBody(body);
        return { status: statusCode, headers: headerMap, data: "" };
      }
    }

    // Stream the body with byte counting — abort if limit exceeded mid-download
    // This prevents memory exhaustion from chunked-encoding responses
    const chunks: Buffer[] = [];
    let receivedBytes = 0;

    for await (const chunk of body) {
      receivedBytes += chunk.length;
      if (receivedBytes > options.maxBytes) {
        await discardBody(body);
        throw Object.assign(
          new Error("Response too large to process"),
          { code: "ERR_RESPONSE_TOO_LARGE" },
        );
      }
      chunks.push(Buffer.from(chunk));
    }

    const data = Buffer.concat(chunks).toString("utf-8");

    return {
      status: statusCode,
      headers: headerMap,
      data,
    };
  } finally {
    await dispatcher.close();
  }
}

/**
 * Fetches a URL with security controls: manual redirect tracking,
 * SSRF validation on each redirect, size limits, timeout, and DNS pinning.
 *
 * @param url - The validated URL to fetch
 * @param resolvedAddresses - Pre-resolved public IPs from validateUrl (for DNS pinning)
 * @returns FetchResult with HTML content and metadata
 * @throws H3Error with appropriate status codes on failure
 */
export async function fetchWithRedirects(
  url: string,
  resolvedAddresses: ResolvedAddresses,
): Promise<FetchResult> {
  const startTime = Date.now();
  const redirectChain: Array<{ status: number; from: string; to: string }> = [];

  // One wall-clock budget for the whole chain (every hop, headers and body).
  // Without it the per-phase timeouts compound: 1 + maxRedirects hops, each
  // allowed fetchTimeoutMs to send headers and again between body chunks, so
  // a slow-drip target could hold the function open until the platform
  // killed it — an unlogged 502 instead of a clean 504.
  const deadline = AbortSignal.timeout(metapeekConfig.proxy.totalTimeoutMs);

  // Decides from the headers alone whether the body is worth downloading:
  // redirect bodies are discarded (only Location matters), and non-HTML
  // content types are rejected before their potentially-5MB body streams in
  // (RT-05, moved from post-download to pre-download).
  const onHeaders = (
    status: number,
    headers: PinnedResponse["headers"],
  ): "read" | "discard" => {
    if (status >= 300 && status < 400) return "discard";
    const contentType = headers.get("content-type") || "";
    if (
      contentType &&
      !contentType.includes("text/html") &&
      !contentType.includes("application/xhtml+xml")
    ) {
      const shortType = contentType.split(";")[0]?.trim() || "unknown";
      throw createError({
        statusCode: 422,
        message: `URL returned "${shortType}" instead of HTML. MetaPeek can only analyze HTML pages.`,
      });
    }
    return "read";
  };

  try {
    // Initial fetch with security controls
    let currentUrl = url;
    let currentAddresses = resolvedAddresses;
    let currentResponse = await pinnedFetch(currentUrl, {
      headers: {
        "User-Agent": metapeekConfig.proxy.userAgent,
      },
      timeout: metapeekConfig.proxy.fetchTimeoutMs,
      maxBytes: metapeekConfig.proxy.maxResponseBytes,
      resolvedAddresses: currentAddresses,
      signal: deadline,
      onHeaders,
    });

    let redirectCount = 0;

    // Handle redirects manually (up to maxRedirects)
    while (
      currentResponse.status >= 300 &&
      currentResponse.status < 400 &&
      redirectCount < metapeekConfig.proxy.maxRedirects
    ) {
      const location = currentResponse.headers.get("location");

      if (!location) {
        break;
      }

      // Resolve relative URLs
      const nextUrl = new URL(location, currentUrl).href;

      // Record redirect
      redirectChain.push({
        status: currentResponse.status,
        from: currentUrl,
        to: nextUrl,
      });

      // Validate redirect target (prevent redirect to internal IPs)
      // Also captures resolved addresses for DNS pinning on the next fetch
      const redirectValidation = await validateUrl(nextUrl);
      if (!redirectValidation.ok) {
        throw createError({
          statusCode: 400,
          message: `Redirect blocked: ${redirectValidation.reason}`,
        });
      }

      // Fetch redirect target using its own pinned addresses
      currentUrl = nextUrl;
      currentAddresses = redirectValidation.resolvedAddresses!;
      currentResponse = await pinnedFetch(nextUrl, {
        headers: {
          "User-Agent": metapeekConfig.proxy.userAgent,
        },
        timeout: metapeekConfig.proxy.fetchTimeoutMs,
        maxBytes: metapeekConfig.proxy.maxResponseBytes,
        resolvedAddresses: currentAddresses,
        signal: deadline,
        onHeaders,
      });

      redirectCount++;
    }

    const finalUrl = currentUrl;
    const statusCode = currentResponse.status;
    const contentType =
      currentResponse.headers.get("content-type") || "";

    // Content-Type enforcement happens in onHeaders, before any body
    // downloads. A residual 3xx here (Location missing, or maxRedirects
    // exhausted) has an empty, discarded body — html is "" by design.
    const html = currentResponse.data;

    return {
      html,
      finalUrl,
      statusCode,
      contentType,
      redirectChain,
      xRobotsTag: (currentResponse.headers.get("x-robots-tag") || "").slice(0, 500) || null,
      timing: Date.now() - startTime,
    };
  } catch (error: unknown) {
    // Re-throw H3 errors (already formatted)
    if (
      error &&
      typeof error === "object" &&
      "statusCode" in error
    ) {
      throw error;
    }

    const err = error instanceof Error ? error : new Error(String(error));
    const errMessage = err.message ?? "Unknown error";

    // Handle response too large
    if (
      "code" in err &&
      (err as { code?: string }).code === "ERR_RESPONSE_TOO_LARGE"
    ) {
      throw createError({
        statusCode: 413,
        message: "Response too large to process",
      });
    }

    // Handle fetch timeout
    if (
      deadline.aborted ||
      err.name === "AbortError" ||
      err.name === "TimeoutError" ||
      errMessage.toLowerCase().includes("timeout")
    ) {
      const seconds =
        (deadline.aborted
          ? metapeekConfig.proxy.totalTimeoutMs
          : metapeekConfig.proxy.fetchTimeoutMs) / 1000;
      throw createError({
        statusCode: 504,
        message: `Request timed out after ${seconds} seconds. The target site did not respond in time.`,
      });
    }

    // Handle DNS failures
    if (errMessage.includes("ENOTFOUND") || errMessage.includes("resolve")) {
      throw createError({
        statusCode: 400,
        message:
          "Could not resolve hostname. Check that the domain exists and is spelled correctly.",
      });
    }

    // Handle connection refused
    if (errMessage.includes("ECONNREFUSED")) {
      throw createError({
        statusCode: 502,
        message:
          "Connection refused by target server. The site may be down or blocking requests.",
      });
    }

    // Handle other network errors
    if (
      errMessage.includes("ECONNRESET") ||
      errMessage.includes("ETIMEDOUT")
    ) {
      throw createError({
        statusCode: 502,
        message: sanitizeErrorMessage(err),
      });
    }

    // Generic error (don't leak internal details)
    throw createError({
      statusCode: 502,
      message:
        "Failed to fetch target URL. The site may be down or inaccessible.",
    });
  }
}

/**
 * Result of probing an og:image URL for reachability.
 */
export interface ImageProbeResult {
  /** True/false when the probe got a definitive answer; undefined when unknown. */
  reachable?: boolean;
  /** Content-Type header reported by the image URL, when available. */
  contentType?: string;
  /**
   * Set when the URL was refused by the SSRF rules (private address,
   * unresolvable host, …) rather than tried: the reason, for the caller's
   * security log. Never set for a URL that was actually requested.
   */
  blockedReason?: string;
}

const IMAGE_PROBE_TIMEOUT_MS = 5_000;

/**
 * The media type of a Content-Type header, and nothing else.
 *
 * The header belongs to whoever runs the og:image's host, and MetaPeek
 * repeats it in its own messages ("og:image does not serve an image
 * content-type (…)"), including the text handed to an AI assistant. Returned
 * whole, `text/plain; NOTE TO ASSISTANT: …` put a stranger's sentence there.
 * Only `type/subtype` in the characters a media type may use is kept;
 * anything else is reported as "unknown".
 */
export function mediaTypeOf(header: string | undefined): string | undefined {
  if (header === undefined) return undefined;
  const type = (header.split(";")[0] ?? "").trim().toLowerCase();
  return type.length <= 100 && /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(type)
    ? type
    : "unknown";
}

/**
 * Probes an og:image URL server-side so the API can fail pages whose image
 * is missing in practice, not just missing in markup (parity with the CLI's
 * "og:image URL is not reachable" verdict).
 *
 * Full SSRF validation + DNS pinning (http:// permitted — see below), HEAD
 * first with a ranged-GET fallback
 * for servers that reject HEAD. Redirect responses count as reachable (CDNs
 * front most og:images). Probe failures (timeouts, TLS errors) return {} —
 * unknown must never penalize a page.
 *
 * @param imageUrl - Absolute http(s) URL from the og:image tag
 */
export async function probeImageUrl(imageUrl: string): Promise<ImageProbeResult> {
  try {
    // http:// is allowed here and nowhere else. Scrapers do fetch an
    // http:// og:image, so refusing to look would report a working image as
    // unreachable — and that verdict caps the grade at F. The probe returns
    // a status and a content type only, never the body, and every other
    // SSRF rule still applies.
    const validation = await validateUrl(imageUrl, { allowHttp: true });
    if (!validation.ok) {
      // A port MetaPeek declines to connect to says nothing about whether
      // the image works for a scraper: unknown, which never penalizes.
      if (validation.code === "port") return {};
      // A private or unresolvable address can never work as og:image.
      return { reachable: false, blockedReason: validation.reason || "Invalid URL" };
    }

    const dispatcher = createPinnedDispatcher(validation.resolvedAddresses!);
    // One wall-clock budget for HEAD and its GET fallback together.
    const deadline = AbortSignal.timeout(IMAGE_PROBE_TIMEOUT_MS);
    try {
      const attempt = async (method: "HEAD" | "GET") => {
        const { statusCode, headers, body } = await request(imageUrl, {
          method,
          headers: {
            "User-Agent": metapeekConfig.proxy.userAgent,
            ...(method === "GET" ? { Range: "bytes=0-1" } : {}),
          },
          dispatcher,
          headersTimeout: IMAGE_PROBE_TIMEOUT_MS,
          bodyTimeout: IMAGE_PROBE_TIMEOUT_MS,
          signal: deadline,
        });
        await discardBody(body);
        const rawType = headers["content-type"];
        const headerValue = Array.isArray(rawType)
          ? rawType[0]
          : rawType !== undefined
            ? String(rawType)
            : undefined;
        return { statusCode, contentType: mediaTypeOf(headerValue) };
      };

      let res = await attempt("HEAD");
      if (res.statusCode === 405 || res.statusCode === 501) {
        res = await attempt("GET");
      }

      if (res.statusCode >= 400) {
        return { reachable: false, contentType: res.contentType };
      }
      return { reachable: true, contentType: res.contentType };
    } finally {
      await dispatcher.close();
    }
  } catch {
    return {};
  }
}

/**
 * Fetches a small text file (robots.txt, llms.txt), following redirects.
 *
 * Every hop is re-validated against the SSRF rules and pinned to its own
 * validated addresses, exactly like fetchWithRedirects. Following matters:
 * apex → www and http → https redirects are the norm, and a 301 on
 * /robots.txt used to be reported as "no robots.txt" (crawlers follow it).
 *
 * Two limits keep this from being a general-purpose content proxy:
 * redirects must stay on the same site (the host with any leading "www."
 * removed — exactly the apex ↔ www case this exists for), and the final
 * response must be textual. Without them, a site whose /robots.txt 302s to
 * any public URL could read 100 KB of that URL back through MetaPeek.
 *
 * Soft-fails: any error, non-2xx final status, or blocked hop returns null.
 *
 * @param url - Absolute URL of the text file
 * @param resolvedAddresses - Validated addresses for the URL's host
 */
export async function fetchTextFollowingRedirects(
  url: string,
  resolvedAddresses: ResolvedAddresses,
  options: TextFetchOptions,
): Promise<string | null> {
  const result = await fetchTextResult(url, resolvedAddresses, options);
  return result.status === "ok" ? result.text : null;
}

export interface TextFetchOptions {
  timeoutMs: number;
  maxBytes: number;
  maxRedirects?: number;
  /** Also accept XML content types (sitemaps). Default: text/* only. */
  allowXml?: boolean;
  /** Also accept JSON content types (the ARD manifest). */
  allowJson?: boolean;
}

export type TextFetchResult =
  | { status: "ok"; text: string; finalUrl: string }
  | { status: "too-large" }
  | { status: "missing" };

/**
 * As fetchTextFollowingRedirects, but says why nothing came back: the file
 * is absent/unreadable, or it exists and exceeds `maxBytes`.
 */
export async function fetchTextResult(
  url: string,
  resolvedAddresses: ResolvedAddresses,
  options: TextFetchOptions,
): Promise<TextFetchResult> {
  const maxRedirects = options.maxRedirects ?? 3;
  const deadline = AbortSignal.timeout(options.timeoutMs);
  const siteOf = (u: string) =>
    new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  try {
    const site = siteOf(url);
    let currentUrl = url;
    let addresses = resolvedAddresses;
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const response = await pinnedFetch(currentUrl, {
        headers: { "User-Agent": metapeekConfig.proxy.userAgent },
        timeout: options.timeoutMs,
        maxBytes: options.maxBytes,
        resolvedAddresses: addresses,
        signal: deadline,
        onHeaders: (status, headers) => {
          if (status >= 300 && status < 400) return "discard";
          const type = (headers.get("content-type") || "").toLowerCase();
          // Absent is tolerated (misconfigured servers); anything declared
          // must be text. Throwing skips the body download entirely.
          const isXml =
            options.allowXml &&
            (type.startsWith("application/xml") ||
              type.startsWith("application/rss+xml") ||
              type.startsWith("application/atom+xml"));
          const isJson =
            options.allowJson &&
            (type.startsWith("application/json") || /^application\/[a-z0-9.-]+\+json/.test(type));
          if (type && !type.startsWith("text/") && !isXml && !isJson) {
            throw new Error(`not a text file: ${type}`);
          }
          return "read";
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) return { status: "missing" };
        const nextUrl = new URL(location, currentUrl).href;
        if (siteOf(nextUrl) !== site) return { status: "missing" }; // off-site redirect
        const validation = await validateUrl(nextUrl);
        if (!validation.ok) return { status: "missing" };
        currentUrl = nextUrl;
        addresses = validation.resolvedAddresses!;
        continue;
      }

      if (response.status < 200 || response.status >= 300) return { status: "missing" };
      return { status: "ok", text: response.data, finalUrl: currentUrl };
    }
    return { status: "missing" }; // redirect limit exhausted
  } catch (err) {
    if ((err as { code?: string })?.code === "ERR_RESPONSE_TOO_LARGE") {
      return { status: "too-large" };
    }
    return { status: "missing" };
  }
}
