/**
 * @fileoverview Address classification for SSRF protection — the single
 * source shared by the Nitro proxy (server/utils/proxy.ts) and the standalone
 * fetch-spa Netlify function. Plain JS with zero dependencies so esbuild can
 * bundle it into either context unchanged, exactly like rate-limit-core.mjs.
 *
 * Until 0.19.0 fetch-spa carried a hand-copied, weaker IPv6 check (string
 * prefixes, no expansion). Two copies of a security rule drift; one cannot.
 *
 * Both functions fail closed: anything that does not parse is "private".
 *
 * @module shared/ssrf-core
 */

/**
 * Checks if an IPv4 address is in a private, reserved, or otherwise
 * non-public range.
 *
 * @param {string} ip - dotted-quad IPv4 (e.g. "192.168.1.1")
 * @returns {boolean} true if the address must not be fetched
 */
export function isPrivateIp(ip) {
  if (typeof ip !== "string" || !/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
    return true; // not a plain dotted quad — block
  }
  const parts = ip.split(".").map(Number);
  if (parts.some((p) => p > 255)) return true;

  const [a, b, c] = parts;

  if (a === 0) return true; // 0.0.0.0/8 — "this network"
  if (a === 10) return true; // 10.0.0.0/8 — private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 — CGNAT / shared address space
  if (a === 127) return true; // 127.0.0.0/8 — loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 — link-local (cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 — private
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 — IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 — TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 — deprecated 6to4 relay
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 — private
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 — benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 — TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 — TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + broadcast

  return false;
}

/**
 * Fully expands an IPv6 address to 8 groups of 4 hex digits. Handles "::",
 * zone identifiers, CIDR suffixes, brackets, and a trailing dotted-quad.
 *
 * @param {string} ip
 * @returns {string[] | null} 8 lowercase 4-digit groups, or null if invalid
 */
export function expandIpv6(ip) {
  if (typeof ip !== "string") return null;
  let addr = ip.toLowerCase().trim().replace(/^\[|\]$/g, "");
  addr = addr.split("%")[0] ?? addr; // zone id
  addr = addr.split("/")[0] ?? addr; // CIDR suffix

  // A trailing dotted quad (::ffff:1.2.3.4, 64:ff9b::1.2.3.4) is two groups.
  const v4 = addr.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4) {
    const parts = v4[2].split(".").map(Number);
    if (parts.some((p) => p > 255)) return null;
    const hi = ((parts[0] << 8) | parts[1]).toString(16);
    const lo = ((parts[2] << 8) | parts[3]).toString(16);
    addr = `${v4[1]}${hi}:${lo}`;
  }

  const halves = addr.split("::");
  if (halves.length > 2) return null;

  let groups;
  if (halves.length === 2) {
    const left = halves[0] ? halves[0].split(":") : [];
    const right = halves[1] ? halves[1].split(":") : [];
    const fill = 8 - left.length - right.length;
    if (fill < 1) return null;
    groups = [...left, ...Array(fill).fill("0"), ...right];
  } else {
    groups = addr.split(":");
  }

  if (groups.length !== 8) return null;
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
  }
  return groups.map((g) => g.padStart(4, "0"));
}

/** Dotted quad from two expanded hex groups. */
function v4FromGroups(hiGroup, loGroup) {
  const hi = parseInt(hiGroup, 16);
  const lo = parseInt(loGroup, 16);
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

/**
 * Checks if an IPv6 address is private, reserved, or a wrapper around a
 * non-public IPv4 address.
 *
 * @param {string} ip - IPv6 address (any textual form)
 * @returns {boolean} true if the address must not be fetched
 */
export function isPrivateIpv6(ip) {
  const g = expandIpv6(ip);
  if (!g) return true; // unparseable — block

  const first = parseInt(g[0], 16);
  const allZero = (from, to) => g.slice(from, to).every((x) => x === "0000");

  // ::/128 unspecified, ::1/128 loopback, and the rest of the deprecated
  // IPv4-compatible block ::/96 (::a.b.c.d) — never a legitimate public target.
  if (allZero(0, 6)) return true;

  // ::ffff:0:0/96 — IPv4-mapped: judge the embedded IPv4 address.
  if (allZero(0, 5) && g[5] === "ffff") {
    return isPrivateIp(v4FromGroups(g[6], g[7]));
  }

  // ::ffff:0:0:0/96 — IPv4-translated (SIIT): judge the embedded IPv4.
  if (allZero(0, 4) && g[4] === "ffff" && g[5] === "0000") {
    return isPrivateIp(v4FromGroups(g[6], g[7]));
  }

  // 64:ff9b::/96 — NAT64 well-known prefix: a NAT64 gateway would forward to
  // the embedded IPv4, so judge that. 64:ff9b:1::/48 (local-use NAT64) is
  // blocked outright.
  if (g[0] === "0064" && g[1] === "ff9b") {
    if (g[2] === "0001") return true;
    if (allZero(2, 6)) return isPrivateIp(v4FromGroups(g[6], g[7]));
    return true;
  }

  // 2002::/16 — 6to4: the next 32 bits are an IPv4 address a relay routes to.
  if (g[0] === "2002") return isPrivateIp(v4FromGroups(g[1], g[2]));

  // 2001::/32 — Teredo (tunnels to an obfuscated IPv4 endpoint).
  if (g[0] === "2001" && g[1] === "0000") return true;

  // 2001:db8::/32 — documentation.
  if (g[0] === "2001" && g[1] === "0db8") return true;

  // 100::/64 — discard-only.
  if (g[0] === "0100" && allZero(1, 4)) return true;

  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 — unique local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 — link-local
  if ((first & 0xffc0) === 0xfec0) return true; // fec0::/10 — deprecated site-local
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 — multicast

  return false;
}

/**
 * Ports MetaPeek will connect to. A web page lives on a web port; without
 * this list the proxy and the renderer would open a TLS connection to any
 * port of any public host on a stranger's behalf — a port scanner with
 * MetaPeek's address on it. `""` is the scheme's default port (the WHATWG
 * parser reports 443 on https and 80 on http that way).
 */
export const ALLOWED_PORTS = Object.freeze(["", "80", "443", "8080", "8443"]);

/**
 * @param {string | number | undefined | null} port - `URL.port`, or a number
 * @returns {boolean} true when a connection to this port is permitted
 */
export function isAllowedPort(port) {
  return ALLOWED_PORTS.includes(port === undefined || port === null ? "" : String(port));
}
