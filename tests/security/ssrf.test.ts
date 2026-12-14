// tests/security/ssrf.test.ts
// Comprehensive SSRF protection tests

import { describe, it, expect, vi } from "vitest";
import {
  validateUrl,
  isPrivateIp,
  isPrivateIpv6,
} from "../../server/utils/proxy";
import { isAllowedPort } from "#shared/ssrf-core.mjs";

describe("SSRF Protection", () => {
  describe("isPrivateIp - IPv4 Private Ranges", () => {
    it("blocks 10.0.0.0/8 private network", () => {
      expect(isPrivateIp("10.0.0.1")).toBe(true);
      expect(isPrivateIp("10.255.255.255")).toBe(true);
      expect(isPrivateIp("10.123.45.67")).toBe(true);
    });

    it("blocks 172.16.0.0/12 private network", () => {
      expect(isPrivateIp("172.16.0.1")).toBe(true);
      expect(isPrivateIp("172.31.255.255")).toBe(true);
      expect(isPrivateIp("172.20.10.5")).toBe(true);
    });

    it("blocks 192.168.0.0/16 private network", () => {
      expect(isPrivateIp("192.168.0.1")).toBe(true);
      expect(isPrivateIp("192.168.255.255")).toBe(true);
      expect(isPrivateIp("192.168.1.1")).toBe(true);
    });

    it("blocks 127.0.0.0/8 loopback", () => {
      expect(isPrivateIp("127.0.0.1")).toBe(true);
      expect(isPrivateIp("127.255.255.255")).toBe(true);
      expect(isPrivateIp("127.1.2.3")).toBe(true);
    });

    it("blocks 169.254.0.0/16 link-local (AWS/Azure metadata)", () => {
      expect(isPrivateIp("169.254.169.254")).toBe(true);
      expect(isPrivateIp("169.254.0.1")).toBe(true);
      expect(isPrivateIp("169.254.255.255")).toBe(true);
    });

    it("blocks 0.0.0.0/8 invalid/reserved", () => {
      expect(isPrivateIp("0.0.0.0")).toBe(true);
      expect(isPrivateIp("0.255.255.255")).toBe(true);
    });

    it("blocks 224.0.0.0/4 multicast", () => {
      expect(isPrivateIp("224.0.0.1")).toBe(true);
      expect(isPrivateIp("239.255.255.255")).toBe(true);
    });

    it("blocks 240.0.0.0/4 reserved", () => {
      expect(isPrivateIp("240.0.0.1")).toBe(true);
      expect(isPrivateIp("255.255.255.255")).toBe(true);
    });

    it("allows public IPv4 addresses", () => {
      expect(isPrivateIp("8.8.8.8")).toBe(false); // Google DNS
      expect(isPrivateIp("1.1.1.1")).toBe(false); // Cloudflare DNS
      expect(isPrivateIp("93.184.216.34")).toBe(false); // example.com
    });

    it("blocks invalid IP formats", () => {
      expect(isPrivateIp("256.1.1.1")).toBe(true);
      expect(isPrivateIp("1.1.1")).toBe(true);
      expect(isPrivateIp("not-an-ip")).toBe(true);
    });
  });

  describe("isPrivateIpv6 - IPv6 Private Ranges", () => {
    it("blocks ::1 loopback", () => {
      expect(isPrivateIpv6("::1")).toBe(true);
      expect(isPrivateIpv6("::1/128")).toBe(true);
    });

    it("blocks fc00::/7 unique local addresses (ULA)", () => {
      expect(isPrivateIpv6("fc00::1")).toBe(true);
      expect(isPrivateIpv6("fd00::1")).toBe(true);
      expect(isPrivateIpv6("fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff")).toBe(
        true,
      );
    });

    it("blocks fe80::/10 link-local addresses", () => {
      expect(isPrivateIpv6("fe80::1")).toBe(true);
      expect(isPrivateIpv6("fe80::dead:beef")).toBe(true);
      expect(isPrivateIpv6("fe80::1%eth0")).toBe(true); // with zone
      expect(isPrivateIpv6("feb0::1")).toBe(true);
    });

    it("blocks ff00::/8 multicast", () => {
      expect(isPrivateIpv6("ff00::1")).toBe(true);
      expect(isPrivateIpv6("ff02::1")).toBe(true);
      expect(isPrivateIpv6("ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff")).toBe(
        true,
      );
    });

    it("blocks ::ffff:0:0/96 IPv4-mapped IPv6 addresses", () => {
      expect(isPrivateIpv6("::ffff:192.168.1.1")).toBe(true);
      expect(isPrivateIpv6("::ffff:10.0.0.1")).toBe(true);
      expect(isPrivateIpv6("::ffff:127.0.0.1")).toBe(true);
    });

    it("blocks :: unspecified address", () => {
      expect(isPrivateIpv6("::")).toBe(true);
      expect(isPrivateIpv6("::/128")).toBe(true);
    });

    it("allows public IPv6 addresses", () => {
      expect(isPrivateIpv6("2001:4860:4860::8888")).toBe(false); // Google DNS
      expect(isPrivateIpv6("2606:4700:4700::1111")).toBe(false); // Cloudflare
    });
  });

  describe("validateUrl - Hostname Blocking", () => {
    it("blocks localhost", async () => {
      const result = await validateUrl("http://localhost:3000");
      expect(result.ok).toBe(false);
      expect(result.reason).toContain("Internal");
    });

    it("blocks 127.0.0.1", async () => {
      const result = await validateUrl("http://127.0.0.1");
      expect(result.ok).toBe(false);
      expect(result.reason).toContain("Internal");
    });

    it("blocks ::1 (IPv6 loopback)", async () => {
      // Note: URL parsing extracts hostname without brackets
      // The DNS resolution will fail for [::1] as a hostname
      // but the actual IPv6 address ::1 is blocked in BLOCKED_HOSTNAMES
      const result = await validateUrl("http://[::1]:3000");
      expect(result.ok).toBe(false);
      // Blocked as internal hostname, IP literal, or DNS resolution fails
      expect(result.reason).toMatch(/Internal|Could not resolve|IP literal/);
    });

    it("blocks metadata.google.internal", async () => {
      const result = await validateUrl(
        "http://metadata.google.internal/computeMetadata/v1/",
      );
      expect(result.ok).toBe(false);
      expect(result.reason).toContain("Internal");
    });

    it("blocks 169.254.169.254 (AWS metadata)", async () => {
      const result = await validateUrl("http://169.254.169.254");
      expect(result.ok).toBe(false);
      expect(result.reason).toContain("Internal");
    });
  });

  describe("validateUrl - Input Validation", () => {
    it("rejects empty strings", async () => {
      const result = await validateUrl("");
      expect(result.ok).toBe(false);
      expect(result.reason).toContain("required");
    });

    it("rejects non-string inputs", async () => {
      const result = await validateUrl(null as unknown as string);
      expect(result.ok).toBe(false);
      expect(result.reason).toContain("required");
    });

    it("rejects invalid URL formats", async () => {
      const result = await validateUrl("not-a-url");
      expect(result.ok).toBe(false);
      expect(result.reason).toContain("Invalid URL");
    });

    it("rejects excessively long URLs", async () => {
      const longUrl = "https://example.com/" + "a".repeat(3000);
      const result = await validateUrl(longUrl);
      expect(result.ok).toBe(false);
      expect(result.reason).toContain("maximum length");
    });
  });

  describe("validateUrl - Protocol Validation", () => {
    it("allows HTTPS URLs", async () => {
      const result = await validateUrl("https://example.com");
      expect(result.ok).toBe(true);
    });

    it("blocks non-HTTP(S) protocols", async () => {
      const protocols = ["ftp://", "file://", "javascript:", "data:"];

      for (const proto of protocols) {
        const result = await validateUrl(proto + "example.com");
        expect(result.ok).toBe(false);
        expect(result.reason).toContain("Protocol not allowed");
      }
    });

    // Note: HTTP blocking in production is tested in integration tests
    // since it depends on NODE_ENV
  });

  describe("validateUrl - DNS Resolution", () => {
    it("allows domains that resolve to public IPs", async () => {
      const result = await validateUrl("https://example.com");
      expect(result.ok).toBe(true);
    });

    it("rejects domains that don't exist", async () => {
      const result = await validateUrl(
        "https://this-domain-definitely-does-not-exist-12345.com",
      );
      expect(result.ok).toBe(false);
      expect(result.reason).toContain("Could not resolve");
    });

    // Note: Testing domains that resolve to private IPs requires
    // either mocking DNS or using actual test domains, which is
    // covered in integration tests
  });
});

describe("SSRF address classification — ranges added in 0.19.0", () => {
  it("blocks carrier-grade NAT / shared address space (100.64.0.0/10)", () => {
    expect(isPrivateIp("100.64.0.1")).toBe(true);
    expect(isPrivateIp("100.127.255.255")).toBe(true);
    expect(isPrivateIp("100.63.255.255")).toBe(false);
    expect(isPrivateIp("100.128.0.1")).toBe(false);
  });

  it("blocks benchmarking, protocol-assignment and documentation ranges", () => {
    expect(isPrivateIp("198.18.0.1")).toBe(true);
    expect(isPrivateIp("198.19.255.255")).toBe(true);
    expect(isPrivateIp("198.20.0.1")).toBe(false);
    expect(isPrivateIp("192.0.0.1")).toBe(true);
    expect(isPrivateIp("192.0.2.1")).toBe(true);
    expect(isPrivateIp("198.51.100.1")).toBe(true);
    expect(isPrivateIp("203.0.113.1")).toBe(true);
    expect(isPrivateIp("192.88.99.1")).toBe(true);
  });

  it("rejects IPv4 strings that are not plain dotted quads", () => {
    expect(isPrivateIp("1.1.1.1 ")).toBe(true);
    expect(isPrivateIp("0x7f.0.0.1")).toBe(true);
    expect(isPrivateIp("1e1.1.1.1")).toBe(true);
    expect(isPrivateIp("")).toBe(true);
  });

  it("judges NAT64 addresses by their embedded IPv4", () => {
    expect(isPrivateIpv6("64:ff9b::7f00:1")).toBe(true); // 127.0.0.1
    expect(isPrivateIpv6("64:ff9b::a9fe:a9fe")).toBe(true); // 169.254.169.254
    expect(isPrivateIpv6("64:ff9b::10.0.0.1")).toBe(true);
    expect(isPrivateIpv6("64:ff9b::808:808")).toBe(false); // 8.8.8.8
    expect(isPrivateIpv6("64:ff9b:1::1")).toBe(true); // local-use NAT64
  });

  it("judges 6to4 addresses by their embedded IPv4", () => {
    expect(isPrivateIpv6("2002:7f00:1::1")).toBe(true); // 127.0.0.1
    expect(isPrivateIpv6("2002:c0a8:101::1")).toBe(true); // 192.168.1.1
    expect(isPrivateIpv6("2002:808:808::1")).toBe(false); // 8.8.8.8
  });

  it("blocks IPv4-compatible, IPv4-translated, Teredo, documentation and site-local", () => {
    expect(isPrivateIpv6("::127.0.0.1")).toBe(true);
    expect(isPrivateIpv6("::7f00:1")).toBe(true);
    expect(isPrivateIpv6("::ffff:0:127.0.0.1")).toBe(true);
    expect(isPrivateIpv6("2001:0:4136:e378:8000:63bf:3fff:fdd2")).toBe(true);
    expect(isPrivateIpv6("2001:db8::1")).toBe(true);
    expect(isPrivateIpv6("fec0::1")).toBe(true);
    expect(isPrivateIpv6("100::1")).toBe(true);
  });

  it("handles bracketed, zoned and hex-form IPv4-mapped addresses", () => {
    expect(isPrivateIpv6("[::1]")).toBe(true);
    expect(isPrivateIpv6("fe80::1%eth0")).toBe(true);
    expect(isPrivateIpv6("::ffff:7f00:1")).toBe(true);
    expect(isPrivateIpv6("::ffff:808:808")).toBe(false);
    expect(isPrivateIpv6("gggg::1")).toBe(true);
  });

  it("still allows ordinary public IPv6", () => {
    expect(isPrivateIpv6("2606:4700:4700::1111")).toBe(false);
    expect(isPrivateIpv6("2001:4860:4860::8888")).toBe(false);
    expect(isPrivateIpv6("2a00:1450:4001:81b::200e")).toBe(false);
  });
});

describe("validateUrl — control characters", () => {
  it.each(["https://example.com/\u0000", "https://example.com/a\u001b[2J", "https://exa\nmple.com/", "https://example.com/\u0085"])(
    "rejects a URL containing a control character (%#)",
    async (url) => {
      const result = await validateUrl(url);
      expect(result.ok).toBe(false);
      expect(result.reason).toBe("URL contains control characters");
    },
  );
});

describe("validateUrl — port allow-list", () => {
  it("accepts the default port and the common web ports", async () => {
    for (const url of [
      "https://example.com/",
      "https://example.com:443/",
      "https://example.com:8443/",
    ]) {
      expect((await validateUrl(url)).ok, url).toBe(true);
    }
    for (const port of ["", "80", "443", "8080", "8443", 443, undefined, null]) {
      expect(isAllowedPort(port), String(port)).toBe(true);
    }
  });

  it("refuses every other port — MetaPeek is not a port scanner", async () => {
    for (const port of [21, 22, 25, 110, 3306, 5432, 6379, 9200, 11211, 27017]) {
      const result = await validateUrl(`https://example.com:${port}/`);
      expect(result.ok, String(port)).toBe(false);
      expect(result.code).toBe("port");
      expect(result.reason).toMatch(/not allowed/);
      expect(isAllowedPort(port)).toBe(false);
    }
  });

  it("still reports an internal address as internal, whatever the port", async () => {
    const result = await validateUrl("https://127.0.0.1:6379/");
    expect(result.ok).toBe(false);
    expect(result.code).toBeUndefined();
    expect(result.reason).toBe("Internal addresses are not allowed");
  });
});

describe("validateUrl — allowHttp (og:image probe only)", () => {
  it("rejects http:// in production by default", async () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      const result = await validateUrl("http://example.com/card.png");
      expect(result.ok).toBe(false);
      expect(result.reason).toMatch(/Only HTTPS/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("accepts http:// in production when the caller opts in", async () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      const result = await validateUrl("http://example.com/card.png", { allowHttp: true });
      expect(result.ok).toBe(true);
      expect(result.resolvedAddresses).toBeDefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("opting in relaxes the scheme and nothing else", async () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      for (const url of [
        "http://169.254.169.254/latest/meta-data",
        "http://localhost/card.png",
        "http://10.0.0.1/card.png",
        "ftp://example.com/card.png",
        "file:///etc/passwd",
      ]) {
        expect((await validateUrl(url, { allowHttp: true })).ok, url).toBe(false);
      }
      const port = await validateUrl("http://example.com:6379/card.png", { allowHttp: true });
      expect(port.ok).toBe(false);
      expect(port.code).toBe("port");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
