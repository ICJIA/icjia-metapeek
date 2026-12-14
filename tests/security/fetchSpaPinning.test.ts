/**
 * @fileoverview Tests for the fetch-spa network confinement helpers. The SPA
 * renderer must not let Chromium decide where a connection goes: a rebinding
 * attacker could flip DNS to a private IP between the Node-side check and the
 * request. Chromium is therefore launched resolving nothing and routing
 * everything through the egress proxy (tests/security/egressProxy.test.ts),
 * which connects to the address it validated — the same guarantee the Nitro
 * fetcher gets from its pinned undici dispatcher.
 */

import { describe, it, expect } from "vitest";
import {
  pickPinnedAddress,
  buildNetworkArgs,
  chromiumEnv,
  validateUrlForSpa,
  validateHostForSpa,
} from "../../netlify/functions/fetch-spa.mjs";

describe("pickPinnedAddress", () => {
  it("prefers the first IPv4 address when both families resolved", () => {
    expect(
      pickPinnedAddress({
        ipv4: ["93.184.216.34", "93.184.216.35"],
        ipv6: ["2606:2800:220:1:248:1893:25c8:1946"],
      }),
    ).toEqual({ address: "93.184.216.34", family: 4 });
  });

  it("falls back to IPv6 when that is all there is", () => {
    expect(
      pickPinnedAddress({
        ipv4: [],
        ipv6: ["2606:2800:220:1:248:1893:25c8:1946"],
      }),
    ).toEqual({ address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 });
  });

  it("returns null when nothing resolved", () => {
    expect(pickPinnedAddress({ ipv4: [], ipv6: [] })).toBeNull();
    expect(pickPinnedAddress(undefined)).toBeNull();
  });
});

describe("buildNetworkArgs", () => {
  const args = buildNetworkArgs(41234);

  it("sends every request to the loopback egress proxy", () => {
    expect(args).toContain("--proxy-server=http://127.0.0.1:41234");
  });

  it("removes Chromium's implicit loopback/link-local proxy bypass", () => {
    // Without this flag Chromium connects DIRECT to localhost, 127.0.0.0/8,
    // [::1] and 169.254.0.0/16 — the Lambda runtime API and the metadata
    // address — no matter what proxy is configured.
    expect(args).toContain("--proxy-bypass-list=<-loopback>");
  });

  it("leaves Chromium unable to resolve any name itself", () => {
    // Only the proxy's own address is exempt. Verified against a local
    // Chromium: without the EXCLUDE the proxy is unreachable
    // (ERR_PROXY_CONNECTION_FAILED), with it nothing else resolves.
    expect(args).toContain("--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1");
  });

  it("turns off QUIC, which does not go through an HTTP proxy", () => {
    expect(args).toContain("--disable-quic");
  });
});

describe("chromiumEnv", () => {
  it("keeps what Chromium needs and drops anything credential-shaped", () => {
    const env = chromiumEnv({
      HOME: "/tmp",
      PATH: "/usr/bin",
      LD_LIBRARY_PATH: "/tmp/al2023/lib",
      FONTCONFIG_PATH: "/tmp/fonts",
      SUPABASE_URL: "https://x.supabase.co",
      SUPABASE_SECRET_KEY: "sb_secret_x",
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x",
      METAPEEK_API_KEY: "k",
      AWS_ACCESS_KEY_ID: "AKIA",
      AWS_SECRET_ACCESS_KEY: "s",
      AWS_SESSION_TOKEN: "t",
      AWS_LAMBDA_RUNTIME_API: "127.0.0.1:9001",
      NETLIFY_PURGE_API_TOKEN: "t",
      DB_PASSWORD: "p",
      UNSET: undefined,
    });
    expect(env).toEqual({
      HOME: "/tmp",
      PATH: "/usr/bin",
      LD_LIBRARY_PATH: "/tmp/al2023/lib",
      FONTCONFIG_PATH: "/tmp/fonts",
    });
  });
});

describe("validateUrlForSpa", () => {
  it("rejects non-http(s) protocols", async () => {
    const result = await validateUrlForSpa("ftp://example.com/");
    expect(result.ok).toBe(false);
  });

  it("rejects private IPv4 literals", async () => {
    const result = await validateUrlForSpa("https://192.168.1.1/");
    expect(result.ok).toBe(false);
  });

  it("rejects blocked hostnames", async () => {
    const result = await validateUrlForSpa("https://localhost/admin");
    expect(result.ok).toBe(false);
  });

  it("reports an internal address as internal even over http or on an odd port", async () => {
    // The address rule runs first so the durable log records a metadata
    // probe as a security event, not as a protocol or port complaint.
    for (const url of [
      "http://169.254.169.254/latest/meta-data",
      "https://127.0.0.1:9001/",
      "http://10.0.0.5:6379/",
    ]) {
      const result = await validateUrlForSpa(url);
      expect(result.ok, url).toBe(false);
      expect(result.reason, url).toBe("Internal addresses are not allowed");
    }
  });

  it("is HTTPS-only in every environment", async () => {
    const result = await validateUrlForSpa("http://example.com/");
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/only loads HTTPS/);
  });

  it("rejects ports outside the web allow-list", async () => {
    const blocked = await validateUrlForSpa("https://example.com:6379/");
    expect(blocked.ok).toBe(false);
    expect(blocked.reason).toMatch(/Port 6379 is not allowed/);
    expect((await validateUrlForSpa("https://example.com:8443/")).ok).toBe(true);
  });

  it("returns the resolved public addresses for DNS pinning", async () => {
    const result = await validateUrlForSpa("https://example.com/");
    expect(result.ok).toBe(true);
    expect(result.hostname).toBe("example.com");
    const total =
      (result.resolved?.ipv4.length ?? 0) + (result.resolved?.ipv6.length ?? 0);
    expect(total).toBeGreaterThan(0);
    expect(pickPinnedAddress(result.resolved)).toBeTruthy();
  });
});

describe("validateHostForSpa — the rule the egress proxy applies to every host", () => {
  it("accepts a public hostname and returns its addresses", async () => {
    const result = await validateHostForSpa("example.com");
    expect(result.ok).toBe(true);
  });

  it("rejects internal names and address literals in any spelling", async () => {
    for (const host of [
      "localhost",
      "LOCALHOST",
      "127.0.0.1",
      "169.254.169.254",
      "10.0.0.1",
      "192.168.1.1",
      "100.64.0.1",
      "0.0.0.0",
      "metadata.google.internal",
      "::1",
      "[::1]",
      "",
    ]) {
      expect((await validateHostForSpa(host)).ok, host).toBe(false);
    }
  });
});

describe("Chromium binary pin", () => {
  // The renderer runs attacker-chosen pages with --no-sandbox. The JS wrapper
  // (@sparticuz/chromium-min) and the binary pack it downloads are versioned
  // separately; if only one is bumped, the launch flags and the binary
  // disagree — or worse, the binary silently stays on an old Chromium.
  it("downloads the pack that matches the installed @sparticuz/chromium-min", async () => {
    const { readFile } = await import("node:fs/promises");
    const { resolve } = await import("node:path");
    const root = resolve(import.meta.dirname, "../..");
    const pkg = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
    const source = await readFile(
      resolve(root, "netlify/functions/fetch-spa.mjs"),
      "utf8",
    );
    const wanted = String(pkg.dependencies["@sparticuz/chromium-min"]).replace(
      /^[^\d]*/,
      "",
    );
    expect(source).toContain(
      `/download/v${wanted}/chromium-v${wanted}-pack.x64.tar`,
    );
  });

  it("uses one SSRF address classifier for both fetchers", async () => {
    const { readFile } = await import("node:fs/promises");
    const { resolve } = await import("node:path");
    const source = await readFile(
      resolve(import.meta.dirname, "../../netlify/functions/fetch-spa.mjs"),
      "utf8",
    );
    expect(source).toContain('from "../../shared/ssrf-core.mjs"');
    expect(source).not.toMatch(/function isPrivateIp/);
  });

  it("launches Chromium behind the proxy, with a scrubbed environment", async () => {
    const { readFile } = await import("node:fs/promises");
    const { resolve } = await import("node:path");
    const source = await readFile(
      resolve(import.meta.dirname, "../../netlify/functions/fetch-spa.mjs"),
      "utf8",
    );
    expect(source).toContain("...buildNetworkArgs(proxy.port)");
    expect(source).toContain("env: chromiumEnv(process.env)");
    // The pre-0.21.0 rule let exactly one hostname resolve inside Chromium.
    expect(source).not.toMatch(/MAP \$\{/);
  });
});
