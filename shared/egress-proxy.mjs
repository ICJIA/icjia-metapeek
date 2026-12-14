/**
 * @fileoverview A loopback CONNECT proxy that is the SPA renderer's only way
 * out to the network. Node-only (node:http, node:net); bundled into the
 * standalone fetch-spa function by esbuild like the other shared .mjs cores.
 *
 * Why it exists. Until 0.21.0 Chromium was launched with
 * `--host-resolver-rules="MAP <target> <ip>, MAP * ~NOTFOUND"`: the target
 * hostname pinned to its validated address and every other name unresolvable.
 * That was safe and it was also why the renderer failed on most real
 * single-page apps — a bundle on a CDN host, an API on a sibling subdomain or
 * an apex → www redirect all resolved to nothing (SECURITY-AUDIT.md O-2).
 * Resolver rules are fixed at launch, so they cannot answer "is this *other*
 * host public?" for hosts nobody knows about until the page asks for them.
 *
 * A proxy can. Chromium is told to send everything here and to resolve
 * nothing itself; each CONNECT is then judged in Node by the same rules as
 * the URL the visitor typed, and the tunnel is opened to the address that
 * was judged — not to whatever the name resolves to a moment later.
 *
 * What it guarantees:
 * - Every destination is validated by `resolveHost` before any byte leaves.
 * - The connection goes to the validated address, and that answer is cached
 *   per hostname for the proxy's lifetime: no DNS-rebinding window.
 * - CONNECT only, to TLS web ports only. Plain-HTTP forwarding is refused, so
 *   the proxy never parses or relays a request it could be tricked with.
 * - Hard ceilings on distinct hosts, connections and bytes: one render cannot
 *   become a crawler or a download relay.
 *
 * TLS stays end to end between Chromium and the site — the proxy sees only
 * ciphertext, so certificate checks are exactly as strict as without it.
 *
 * @module shared/egress-proxy
 */

import http from "node:http";
import net from "node:net";

/** TLS web ports a tunnel may be opened to. */
export const CONNECT_PORTS = Object.freeze([443, 8443]);

/**
 * Parses the authority of a CONNECT request line ("host:port").
 *
 * Bracketed IPv6 literals are refused outright, matching the rule for URLs a
 * visitor types: an address literal skips the DNS step the validation is
 * built around, and nothing legitimate needs one here.
 *
 * @param {string | undefined} authority
 * @returns {{ host: string, port: number } | null}
 */
export function parseConnectTarget(authority) {
  if (typeof authority !== "string" || authority.length === 0 || authority.length > 300) {
    return null;
  }
  const match = /^([a-z0-9]([a-z0-9._-]*[a-z0-9])?):(\d{1,5})$/i.exec(authority);
  if (!match) return null;
  const port = Number(match[3]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host: match[1].toLowerCase(), port };
}

/**
 * @typedef {{ address: string, family: 4 | 6 }} PinnedAddress
 * @typedef {{
 *   resolveHost: (hostname: string) => Promise<PinnedAddress | null>,
 *   maxHosts?: number,
 *   maxConnections?: number,
 *   maxBytes?: number,
 *   connectTimeoutMs?: number,
 *   connectImpl?: typeof net.connect,
 * }} EgressProxyOptions
 * @typedef {{
 *   port: number,
 *   stats: () => { hosts: string[], connections: number, bytes: number, denied: Array<{ host: string, reason: string }> },
 *   close: () => Promise<void>,
 * }} EgressProxy
 */

/**
 * Starts the proxy on an ephemeral loopback port.
 *
 * `resolveHost` is the whole policy: it returns the address to connect to
 * for a hostname that may be reached, or null for one that may not. It is
 * called at most once per hostname.
 *
 * @param {EgressProxyOptions} options
 * @returns {Promise<EgressProxy>}
 */
export async function startEgressProxy({
  resolveHost,
  maxHosts = 30,
  maxConnections = 150,
  maxBytes = 30 * 1024 * 1024,
  connectTimeoutMs = 8_000,
  connectImpl = net.connect,
}) {
  /** @type {Map<string, Promise<PinnedAddress | null>>} */
  const decisions = new Map();
  /** @type {Set<import("node:net").Socket>} */
  const sockets = new Set();
  /** @type {Array<{ host: string, reason: string }>} */
  const denied = [];
  let connections = 0;
  let bytes = 0;
  let closed = false;

  const track = (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    // A tunnel end that resets must never surface as an uncaughtException —
    // on Lambda that takes the whole function down (see DR-08).
    socket.on("error", () => socket.destroy());
    return socket;
  };

  const refuse = (socket, status, host, reason) => {
    if (denied.length < 50) denied.push({ host, reason });
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  };

  /** One cached decision per hostname; a rejected lookup is a refusal. */
  const decide = (host) => {
    let decision = decisions.get(host);
    if (!decision) {
      if (decisions.size >= maxHosts) return Promise.resolve(undefined);
      decision = Promise.resolve()
        .then(() => resolveHost(host))
        .catch(() => null);
      decisions.set(host, decision);
    }
    return decision;
  };

  // Anything that is not CONNECT is a plain-HTTP request Chromium wants
  // forwarded. Refused: the renderer is HTTPS-only.
  const server = http.createServer((_req, res) => {
    res.writeHead(405, { Connection: "close", "Content-Length": "0" });
    res.end();
  });

  server.on("connect", (req, clientSocket, head) => {
    track(clientSocket);
    const target = parseConnectTarget(req.url);
    if (!target) return refuse(clientSocket, "400 Bad Request", String(req.url).slice(0, 100), "malformed target");
    if (closed) return refuse(clientSocket, "503 Service Unavailable", target.host, "proxy closed");
    if (!CONNECT_PORTS.includes(target.port)) {
      return refuse(clientSocket, "403 Forbidden", target.host, `port ${target.port} not allowed`);
    }
    if (bytes > maxBytes) return refuse(clientSocket, "403 Forbidden", target.host, "byte budget spent");
    if (connections >= maxConnections) {
      return refuse(clientSocket, "403 Forbidden", target.host, "connection budget spent");
    }
    connections += 1;

    decide(target.host).then((pinned) => {
      if (clientSocket.destroyed) return;
      if (pinned === undefined) return refuse(clientSocket, "403 Forbidden", target.host, "host budget spent");
      if (!pinned) return refuse(clientSocket, "403 Forbidden", target.host, "not a public address");

      // Connect to the address that was validated, never to the name.
      const upstream = track(
        connectImpl({ host: pinned.address, port: target.port, family: pinned.family }),
      );
      const timer = setTimeout(() => upstream.destroy(), connectTimeoutMs);
      upstream.once("connect", () => {
        clearTimeout(timer);
        clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head && head.length > 0) upstream.write(head);
        upstream.on("data", (chunk) => {
          bytes += chunk.length;
          if (bytes > maxBytes) {
            upstream.destroy();
            clientSocket.destroy();
          }
        });
        // Uploads count too: a page can generate data and POST it, and an
        // uncounted direction would make this an upload relay.
        clientSocket.on("data", (chunk) => {
          bytes += chunk.length;
          if (bytes > maxBytes) {
            upstream.destroy();
            clientSocket.destroy();
          }
        });
        upstream.pipe(clientSocket);
        clientSocket.pipe(upstream);
      });
      upstream.once("close", () => {
        clearTimeout(timer);
        if (!clientSocket.destroyed) {
          // Closed before the tunnel was up: tell Chromium, don't just hang up.
          if (clientSocket.bytesWritten === 0) refuse(clientSocket, "502 Bad Gateway", target.host, "connect failed");
          else clientSocket.destroy();
        }
      });
      clientSocket.once("close", () => upstream.destroy());
    });
  });

  server.on("clientError", (_err, socket) => socket.destroy());

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    // Loopback only: nothing outside this function instance can reach it.
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  return {
    port,
    stats: () => ({
      hosts: [...decisions.keys()],
      connections,
      bytes,
      denied: [...denied],
    }),
    close: () =>
      new Promise((resolve) => {
        closed = true;
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}
