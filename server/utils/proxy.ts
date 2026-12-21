/**
 * @fileoverview SSRF protection and security utilities for the MetaPeek proxy.
 * Validates URLs before fetching, blocks private/internal addresses, and extracts
 * safe HTML snippets from fetched responses.
 *
 * @module server/utils/proxy
 */

import { URL } from "node:url";
import dns from "node:dns/promises";
import { isPrivateIp, isPrivateIpv6, isAllowedPort } from "#shared/ssrf-core.mjs";
import { extractHead, extractBodySnippet } from "#shared/html-extract.mjs";
import metapeekConfig from "../../metapeek.config";

/**
 * Public IP addresses resolved during validation, used for DNS pinning.
 * Prevents TOCTOU/DNS rebinding attacks by reusing validated addresses.
 */
export interface ResolvedAddresses {
  /** Public IPv4 addresses that the hostname resolved to */
  ipv4: string[];
  /** Public IPv6 addresses that the hostname resolved to */
  ipv6: string[];
}

/**
 * Result of URL validation. Contains success flag and optional failure reason.
 */
export interface ValidationResult {
  /** Whether the URL passed all security checks */
  ok: boolean;
  /** Human-readable reason when validation fails */
  reason?: string;
  /**
   * Set when the failure says nothing about whether the URL works for anyone
   * else: "port" means MetaPeek declines to connect, not that the address is
   * private or dead. Callers that report reachability must treat it as unknown.
   */
  code?: "port";
  /** Resolved public IP addresses, available when validation succeeds (used for DNS pinning) */
  resolvedAddresses?: ResolvedAddresses;
}

/**
 * Hostnames blocked for security. Prevents access to internal/cloud metadata services.
 */
const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "metadata.google.internal", // Google Cloud metadata
  "169.254.169.254", // AWS/Azure metadata endpoint
]);

let httpTargetsAllowed = false;

/**
 * Lets http:// targets through whatever NODE_ENV says. For the CLI: it runs
 * on the user's own machine, where NODE_ENV belongs to their shell or CI job
 * and is no statement about MetaPeek. The server never calls this.
 */
export function allowHttpTargets(): void {
  httpTargetsAllowed = true;
}

/**
 * Validates a URL for security before fetching. Protects against SSRF attacks.
 *
 * @param input - The URL string to validate
 * @returns Promise resolving to ValidationResult with ok/reason
 *
 * Checks performed:
 * 1. URL format and structure (must parse as valid URL)
 * 2. Protocol whitelist (HTTPS only in production, HTTP allowed in dev)
 * 3. Blocked hostnames (localhost, metadata endpoints, etc.)
 * 4. Port allow-list (web ports only)
 * 5. DNS resolution to detect private IPs (RFC 1918, loopback, link-local)
 */
export async function validateUrl(
  input: string,
  options: {
    /**
     * Accept http:// even in production. Only for requests whose response
     * never reaches the caller — the og:image reachability probe, which
     * reports a status and a content type and nothing else. Every other
     * rule (private ranges, ports, DNS pinning) still applies.
     */
    allowHttp?: boolean;
  } = {},
): Promise<ValidationResult> {
  // Must be a non-empty string
  if (typeof input !== "string" || input.trim().length === 0) {
    return { ok: false, reason: "URL is required" };
  }

  // Reject excessively long URLs (potential DoS)
  if (input.length > metapeekConfig.proxy.maxUrlLength) {
    return {
      ok: false,
      reason: `URL exceeds maximum length of ${metapeekConfig.proxy.maxUrlLength} characters`,
    };
  }

  // Control characters (NUL, CR/LF, ESC…) have no place in a URL. The WHATWG
  // parser quietly strips or encodes them, so what gets validated would not
  // be what was typed — and they poison logs and stores downstream.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f]/.test(input)) {
    return { ok: false, reason: "URL contains control characters" };
  }

  // Must parse as valid URL
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return { ok: false, reason: "Invalid URL format" };
  }

  // Protocol whitelist - HTTPS only in production, allow HTTP in dev
  const allowedProtocols = options.allowHttp || httpTargetsAllowed
    ? ["https:", "http:"]
    : process.env.NODE_ENV === "production"
      ? ["https:"]
      : metapeekConfig.proxy.allowHttpInDev
        ? ["https:", "http:"]
        : ["https:"];

  if (!allowedProtocols.includes(parsed.protocol)) {
    return {
      ok: false,
      reason: `Protocol not allowed: ${parsed.protocol}. ${allowedProtocols.includes("http:") ? "Only HTTP and HTTPS are permitted." : "Only HTTPS is permitted in production."}`,
    };
  }

  // Block known internal/metadata hostnames
  const hostname = parsed.hostname.toLowerCase();
  if (BLOCKED_HOSTNAMES.has(hostname)) {
    return { ok: false, reason: "Internal addresses are not allowed" };
  }

  // Block IP-literal hostnames (bare IPs and bracketed IPv6)
  // These bypass DNS resolution and could reach internal services
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
    if (isPrivateIp(hostname)) {
      return { ok: false, reason: "Internal addresses are not allowed" };
    }
  }
  if (hostname.startsWith("[") || hostname.includes(":")) {
    // IPv6 literal in URL (brackets stripped by URL parser)
    return {
      ok: false,
      reason:
        "IP literal addresses are not allowed. Please use a hostname.",
    };
  }

  // Web ports only. Checked after the address rules so an internal target
  // is still reported (and logged) as internal, whatever port it names.
  if (!isAllowedPort(parsed.port)) {
    return {
      ok: false,
      code: "port",
      reason: `Port ${parsed.port} is not allowed. MetaPeek only connects to ports 80, 443, 8080 and 8443.`,
    };
  }

  // DNS resolution with private IP check (both IPv4 and IPv6)
  // This prevents DNS rebinding attacks and access to internal services
  let hasValidAddress = false;
  const resolved: ResolvedAddresses = { ipv4: [], ipv6: [] };

  // Check IPv4 addresses
  try {
    const addresses4 = await dns.resolve4(parsed.hostname);
    hasValidAddress = true;

    for (const addr of addresses4) {
      if (isPrivateIp(addr)) {
        return {
          ok: false,
          reason:
            "URL resolves to a private or reserved address. MetaPeek can only fetch public URLs.",
        };
      }
      resolved.ipv4.push(addr);
    }
  } catch (_err) {
    // IPv4 resolution failed - might be IPv6-only, continue checking
  }

  // Check IPv6 addresses
  try {
    const addresses6 = await dns.resolve6(parsed.hostname);
    hasValidAddress = true;

    for (const addr of addresses6) {
      if (isPrivateIpv6(addr)) {
        return {
          ok: false,
          reason:
            "URL resolves to a private or reserved address. MetaPeek can only fetch public URLs.",
        };
      }
      resolved.ipv6.push(addr);
    }
  } catch (_err) {
    // IPv6 resolution failed - might be IPv4-only
  }

  // If both IPv4 and IPv6 resolution failed, hostname doesn't exist
  if (!hasValidAddress) {
    return {
      ok: false,
      reason: `Could not resolve hostname '${parsed.hostname}'. Check that the domain exists and is spelled correctly.`,
    };
  }

  // All checks passed — return resolved addresses for DNS pinning
  return { ok: true, resolvedAddresses: resolved };
}

// Address classification lives in shared/ssrf-core.mjs — one implementation
// for this module and the standalone fetch-spa function. Re-exported here so
// existing importers (and tests) keep their import path.
export { isPrivateIp, isPrivateIpv6 };

// <head> / body-snippet extraction lives in shared/html-extract.mjs — a
// linear-time implementation shared with the fetch-spa function and the
// client exporters. (The regexes that used to live here were quadratic on
// hostile input: see the module header.)
export { extractHead, extractBodySnippet };

/**
 * Sanitizes error messages before sending to the client.
 *
 * @param error - Caught error (Error instance or unknown)
 * @returns Safe, generic message suitable for client display
 *
 * Maps internal error codes (ENOTFOUND, ECONNREFUSED, etc.) to user-friendly
 * messages. Prevents leakage of stack traces, file paths, or internal details.
 */
export function sanitizeErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    // Don't expose internal stack traces or file paths
    const message = error.message;

    // Generic network errors
    if (message.includes("ENOTFOUND")) return "Could not resolve hostname";
    if (message.includes("ECONNREFUSED"))
      return "Connection refused by target server";
    if (message.includes("ETIMEDOUT")) return "Request timed out";
    if (message.includes("ECONNRESET"))
      return "Connection reset by target server";

    // Return generic message for anything else
    return "Failed to fetch target URL";
  }

  return "An unexpected error occurred";
}
