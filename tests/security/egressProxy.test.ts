/**
 * @fileoverview Tests for shared/egress-proxy.mjs — the loopback CONNECT proxy
 * that is the SPA renderer's only route to the network.
 *
 * The renderer runs attacker-chosen pages, so the proxy is a security
 * boundary: a page must be able to reach public hosts (that is what lets a
 * real single-page app load its bundle from a CDN) and must not be able to
 * reach anything else — loopback, link-local metadata, private ranges, odd
 * ports — by any spelling. These tests drive the proxy over real sockets with
 * the policy (`resolveHost`) and the outbound connection (`connectImpl`)
 * injected, so nothing leaves the machine.
 */

import { describe, it, expect, afterEach } from "vitest";
import net from "node:net";
import http from "node:http";
import {
  startEgressProxy,
  parseConnectTarget,
  CONNECT_PORTS,
} from "#shared/egress-proxy.mjs";

type Proxy = Awaited<ReturnType<typeof startEgressProxy>>;

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

/** A TCP server standing in for "the site": echoes with a prefix. */
async function startUpstream(reply = (data: Buffer) => Buffer.concat([Buffer.from("echo:"), data])) {
  const seen: string[] = [];
  const server = net.createServer((socket) => {
    socket.on("data", (data) => {
      seen.push(data.toString());
      socket.write(reply(data));
    });
    socket.on("error", () => {});
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const port = (server.address() as net.AddressInfo).port;
  return { port, seen };
}

/**
 * Starts a proxy whose outbound connections all land on `upstreamPort`,
 * recording the address and port the proxy *asked* to connect to.
 */
async function startProxy(
  upstreamPort: number,
  options: Partial<Parameters<typeof startEgressProxy>[0]> = {},
) {
  const dialed: Array<{ host: string; port: number; family?: number }> = [];
  const resolved: string[] = [];
  const proxy: Proxy = await startEgressProxy({
    resolveHost: async (host: string) => {
      resolved.push(host);
      return { address: "203.0.113.10", family: 4 as const };
    },
    connectImpl: ((opts: net.TcpNetConnectOpts) => {
      dialed.push({ host: String(opts.host), port: opts.port, family: opts.family });
      return net.connect({ host: "127.0.0.1", port: upstreamPort });
    }) as typeof net.connect,
    ...options,
  });
  cleanups.push(() => proxy.close());
  return { proxy, dialed, resolved };
}

/** Sends one CONNECT and returns the status line plus the raw socket. */
function connectThrough(proxyPort: number, authority: string) {
  return new Promise<{ status: string; socket: net.Socket }>((resolve, reject) => {
    const socket = net.connect({ host: "127.0.0.1", port: proxyPort });
    cleanups.push(() => socket.destroy());
    socket.once("error", reject);
    socket.once("connect", () => {
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
    });
    let buffer = "";
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString();
      if (buffer.includes("\r\n\r\n")) {
        socket.off("data", onData);
        resolve({ status: buffer.split("\r\n")[0]!, socket });
      }
    };
    socket.on("data", onData);
  });
}

describe("parseConnectTarget", () => {
  it("parses host:port and lowercases the host", () => {
    expect(parseConnectTarget("Example.COM:443")).toEqual({ host: "example.com", port: 443 });
    expect(parseConnectTarget("cdn.example.com:8443")).toEqual({
      host: "cdn.example.com",
      port: 8443,
    });
  });

  it("refuses bracketed IPv6 literals — they skip the DNS step the policy is built on", () => {
    expect(parseConnectTarget("[::1]:443")).toBeNull();
    expect(parseConnectTarget("[fd00::1]:443")).toBeNull();
    expect(parseConnectTarget("[::ffff:127.0.0.1]:443")).toBeNull();
  });

  it("refuses anything that is not exactly host:port", () => {
    for (const bad of [
      undefined,
      "",
      "example.com",
      "example.com:",
      ":443",
      "example.com:0",
      "example.com:65536",
      "example.com:443/path",
      "user@example.com:443",
      "example.com:443 extra",
      "example.com.:443",
      "exa mple.com:443",
      "http://example.com:443",
      "a".repeat(400) + ":443",
    ]) {
      expect(parseConnectTarget(bad as string), String(bad)).toBeNull();
    }
  });
});

describe("startEgressProxy", () => {
  it("tunnels to the address resolveHost returned, never to the hostname", async () => {
    const upstream = await startUpstream();
    const { proxy, dialed } = await startProxy(upstream.port);

    const { status, socket } = await connectThrough(proxy.port, "cdn.example.com:443");
    expect(status).toContain("200");

    const reply = new Promise<string>((resolve) => socket.once("data", (d) => resolve(d.toString())));
    socket.write("hello");
    expect(await reply).toBe("echo:hello");

    // The connection went to the validated address — a second DNS answer
    // (rebinding) has no way to influence where the bytes go.
    expect(dialed).toEqual([{ host: "203.0.113.10", port: 443, family: 4 }]);
  });

  it("refuses a host the policy rejects, without opening any connection", async () => {
    const upstream = await startUpstream();
    const { proxy, dialed } = await startProxy(upstream.port, {
      resolveHost: async () => null,
    });

    const { status } = await connectThrough(proxy.port, "169.254.169.254:443");
    expect(status).toContain("403");
    expect(dialed).toHaveLength(0);
    expect(proxy.stats().denied).toEqual([
      { host: "169.254.169.254", reason: "not a public address" },
    ]);
  });

  it("treats a throwing policy as a refusal", async () => {
    const upstream = await startUpstream();
    const { proxy, dialed } = await startProxy(upstream.port, {
      resolveHost: async () => {
        throw new Error("dns exploded");
      },
    });
    const { status } = await connectThrough(proxy.port, "example.com:443");
    expect(status).toContain("403");
    expect(dialed).toHaveLength(0);
  });

  it("only opens tunnels to TLS web ports, and never consults the policy for others", async () => {
    const upstream = await startUpstream();
    const { proxy, dialed, resolved } = await startProxy(upstream.port);

    expect([...CONNECT_PORTS]).toEqual([443, 8443]);
    for (const port of [22, 25, 80, 3306, 6379, 9001]) {
      const { status } = await connectThrough(proxy.port, `example.com:${port}`);
      expect(status, `port ${port}`).toContain("403");
    }
    expect(dialed).toHaveLength(0);
    expect(resolved).toHaveLength(0);
  });

  it("refuses to forward plain HTTP — the renderer is HTTPS-only", async () => {
    const upstream = await startUpstream();
    const { proxy, dialed } = await startProxy(upstream.port);

    // What Chromium sends for http://127.0.0.1:9001/ once loopback is no
    // longer exempt from the proxy: an absolute-URI GET. It must die here.
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        { host: "127.0.0.1", port: proxy.port, method: "GET", path: "http://127.0.0.1:9001/2018-06-01/runtime/invocation/next" },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.once("error", reject);
      req.end();
    });
    expect(status).toBe(405);
    expect(dialed).toHaveLength(0);
  });

  it("asks the policy once per hostname and reuses the answer", async () => {
    const upstream = await startUpstream();
    const { proxy, resolved, dialed } = await startProxy(upstream.port);

    await connectThrough(proxy.port, "example.com:443");
    await connectThrough(proxy.port, "example.com:443");
    await connectThrough(proxy.port, "EXAMPLE.com:443");

    expect(resolved).toEqual(["example.com"]);
    expect(dialed).toHaveLength(3);
    expect(new Set(dialed.map((d) => d.host))).toEqual(new Set(["203.0.113.10"]));
  });

  it("stops at the distinct-host ceiling: one render cannot become a crawler", async () => {
    const upstream = await startUpstream();
    const { proxy, resolved } = await startProxy(upstream.port, { maxHosts: 2 });

    expect((await connectThrough(proxy.port, "a.example.com:443")).status).toContain("200");
    expect((await connectThrough(proxy.port, "b.example.com:443")).status).toContain("200");
    expect((await connectThrough(proxy.port, "c.example.com:443")).status).toContain("403");
    // An already-admitted host still works.
    expect((await connectThrough(proxy.port, "a.example.com:443")).status).toContain("200");
    expect(resolved).toEqual(["a.example.com", "b.example.com"]);
  });

  it("stops at the connection ceiling", async () => {
    const upstream = await startUpstream();
    const { proxy } = await startProxy(upstream.port, { maxConnections: 2 });

    expect((await connectThrough(proxy.port, "example.com:443")).status).toContain("200");
    expect((await connectThrough(proxy.port, "example.com:443")).status).toContain("200");
    expect((await connectThrough(proxy.port, "example.com:443")).status).toContain("403");
  });

  it("cuts the tunnel once the byte budget is spent, and refuses new ones", async () => {
    const upstream = await startUpstream(() => Buffer.alloc(4096, 0x61));
    const { proxy } = await startProxy(upstream.port, { maxBytes: 1024 });

    const { status, socket } = await connectThrough(proxy.port, "example.com:443");
    expect(status).toContain("200");
    const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
    socket.write("go");
    await closed;

    expect(proxy.stats().bytes).toBeGreaterThan(1024);
    expect((await connectThrough(proxy.port, "example.com:443")).status).toContain("403");
  });

  it("counts uploads against the same budget, so it cannot relay data out", async () => {
    // An upstream that answers nothing: every byte counted here went UP.
    const upstream = await startUpstream(() => Buffer.alloc(0));
    const { proxy } = await startProxy(upstream.port, { maxBytes: 1024 });

    const { status, socket } = await connectThrough(proxy.port, "example.com:443");
    expect(status).toContain("200");
    const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
    socket.write(Buffer.alloc(4096, 0x62));
    await closed;

    expect(proxy.stats().bytes).toBeGreaterThan(1024);
    expect((await connectThrough(proxy.port, "example.com:443")).status).toContain("403");
  });

  it("reports a failed upstream connection as 502 rather than hanging", async () => {
    const { proxy } = await startProxy(1, {
      connectImpl: (() => {
        const socket = new net.Socket();
        setImmediate(() => socket.destroy(new Error("ECONNREFUSED")));
        return socket;
      }) as unknown as typeof net.connect,
    });
    const { status } = await connectThrough(proxy.port, "example.com:443");
    expect(status).toContain("502");
  });

  it("listens on loopback only", async () => {
    const upstream = await startUpstream();
    const { proxy } = await startProxy(upstream.port);
    expect(proxy.port).toBeGreaterThan(0);
    // Reachable on 127.0.0.1 (proved by every test above); bound to nothing
    // else, so no other host can use this function as an open proxy.
    const { readFile } = await import("node:fs/promises");
    const { resolve } = await import("node:path");
    const source = await readFile(
      resolve(import.meta.dirname, "../../shared/egress-proxy.mjs"),
      "utf8",
    );
    expect(source).toContain('server.listen(0, "127.0.0.1"');
  });

  it("close() tears down open tunnels", async () => {
    const upstream = await startUpstream();
    const { proxy } = await startProxy(upstream.port);
    const { socket } = await connectThrough(proxy.port, "example.com:443");
    const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
    await proxy.close();
    await closed;
    expect(socket.destroyed).toBe(true);
  });
});
