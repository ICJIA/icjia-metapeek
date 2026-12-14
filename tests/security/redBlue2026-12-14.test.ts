/**
 * @fileoverview Regression tests for the 2026-12-14 red team / blue team
 * audit (SECURITY-AUDIT.md). Each one reproduces an attack that worked
 * before the fix. Timing bounds are loose: they separate linear from
 * quadratic, they do not benchmark the machine.
 */

import { describe, it, expect, vi } from "vitest";
import { parseMetaTags } from "#shared/parser";
import { extractHead } from "#shared/html-extract.mjs";
import { redactUrlSecrets } from "#shared/error-log-core.mjs";
import { checkRateLimit, createMemoryStore } from "#shared/rate-limit-core.mjs";
import { RATE_LIMIT } from "#shared/rate-limit-config.mjs";

function timed<T>(fn: () => T): { result: T; ms: number } {
  const start = performance.now();
  const result = fn();
  return { result, ms: performance.now() - start };
}

describe("RB2-02 — a document with no root element", () => {
  it("parses 20,000 root-level nodes in linear time (was 15 s)", () => {
    const html = "<title>Root level</title><meta name=\"description\" content=\"d\">" + "<br>".repeat(20_000);
    const { result, ms } = timed(() => parseMetaTags(html));
    expect(ms).toBeLessThan(2500);
    expect(result.title).toBe("Root level");
    expect(result.description).toBe("d");
  });

  it("still reads a <head> slice that has no <html> tag", () => {
    const html = "<title>T</title>" + "<meta name=\"x\" content=\"y\">".repeat(5000) + "<link rel=\"canonical\" href=\"https://example.com/\">";
    const { result, ms } = timed(() => parseMetaTags(html));
    expect(ms).toBeLessThan(2500);
    expect(result.canonical).toBe("https://example.com/");
  });

  it("cannot be escaped by closing the wrapper from inside the page", () => {
    const html = "</metapeek-root><title>Still found</title>" + "<br>".repeat(100);
    expect(parseMetaTags(html).title).toBe("Still found");
  });
});

describe("RB2-03 — output is bounded whatever the page contains", () => {
  it("does not multiply nested <h1> text (110 KB in was 200 MB out)", () => {
    const html = "<html><body>" + "<h1>a".repeat(2000) + "x".repeat(50_000) + "</body></html>";
    const { result, ms } = timed(() => parseMetaTags(html));
    expect(ms).toBeLessThan(2500);
    const h1 = result.seoInsights.h1Tags;
    expect(h1.length).toBeLessThanOrEqual(50);
    for (const text of h1) expect(text.length).toBeLessThanOrEqual(500);
    expect(JSON.stringify(result).length).toBeLessThan(200_000);
  });

  it("caps list-valued fields and long strings", () => {
    const links = "<link rel=\"alternate\" hreflang=\"en\" href=\"https://example.com/a\">".repeat(5000);
    const html = `<html><head><title>${"t".repeat(50_000)}</title>${links}</head></html>`;
    const result = parseMetaTags(html);
    expect(result.seoInsights.hreflangLinks.length).toBeLessThanOrEqual(200);
    expect(result.title!.length).toBeLessThanOrEqual(8192);
    expect(JSON.stringify(result).length).toBeLessThan(400_000);
  });
});

describe("RB2-01 — URL redaction on raw request input", () => {
  it("redacts in one pass and collapses repeats", () => {
    const out = redactUrlSecrets("https://a.example/p?token=one&x=1&token=two&y=2");
    expect(out).not.toContain("one");
    expect(out).not.toContain("two");
    expect(out.match(/token=/g)?.length).toBe(1);
    expect(out).toContain("x=1");
    expect(out).toContain("y=2");
  });

  it("leaves a URL with nothing to redact untouched", () => {
    expect(redactUrlSecrets("https://a.example/p?b=2&a=1")).toBe("https://a.example/p?b=2&a=1");
  });

  it("does not parse an over-long URL at all (20,000 params took 22 s)", () => {
    const url = "https://a.example/?" + Array.from({ length: 20_000 }, (_, i) => `jwt${i}=`).join("&");
    const { result, ms } = timed(() => redactUrlSecrets(url));
    expect(ms).toBeLessThan(200);
    expect(result.length).toBeLessThan(200);
  });

  it("keeps no credential from a URL it could not parse", () => {
    const long = "https://alice:hunter2@a.example/path?token=abc&" + "x=1&".repeat(3000);
    const kept = redactUrlSecrets(long);
    expect(kept).not.toContain("hunter2");
    expect(kept).not.toContain("alice");
    expect(kept).not.toContain("abc");
    expect(kept).toContain("a.example/path");

    const broken = redactUrlSecrets("https://bob:pw@exa mple.com/p?api_key=zzz");
    expect(broken).not.toContain("pw@");
    expect(broken).not.toContain("zzz");
  });

  it("is linear below the cap too", () => {
    const url = "https://a.example/?" + Array.from({ length: 400 }, (_, i) => `jwt${i}=`).join("&");
    const { ms } = timed(() => redactUrlSecrets(url));
    expect(ms).toBeLessThan(200);
  });

  it("the limiter drops an over-long target instead of storing or parsing it", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ allowed: true, violated_key: null, retry_after: 0 }), { status: 200 }),
    );
    const url = "https://x.illinois.gov/?" + "token=a&".repeat(30_000);
    const start = performance.now();
    await checkRateLimit({
      ip: "203.0.113.7",
      targetUrl: url,
      config: RATE_LIMIT,
      scope: "api",
      env: { SUPABASE_URL: "https://p.supabase.co", SUPABASE_PUBLISHABLE_KEY: "k" },
      memoryStore: createMemoryStore(),
      fetchImpl,
      logMeta: { path: "/api/fetch" },
    });
    expect(performance.now() - start).toBeLessThan(500);
    const body = JSON.parse(fetchImpl.mock.calls[0]![1].body);
    expect(body.p_log.target_url).toBeUndefined();
    // An unreadable target gets the strict tier, never the trusted one.
    expect(body.p_log.tier).toBe("default");
  });
});

describe("RB2-08 — script stripping survives reassembly", () => {
  it("removes a script that only exists after another one is removed", () => {
    const html = "<html><head><title>t</title><scr<script></script>ipt>alert(1)</script></head><body></body></html>";
    const head = extractHead(html);
    expect(head.toLowerCase()).not.toContain("<script");
    expect(head).toContain("<title>t</title>");
  });

  it("keeps JSON-LD, which is data", () => {
    const html = '<html><head><script type="application/ld+json">{"a":1}</script><script>x()</script></head></html>';
    const head = extractHead(html);
    expect(head).toContain('{"a":1}');
    expect(head).not.toContain("x()");
  });

  it("gives up on a page that keeps producing script tags", () => {
    const html = "<html><head>" + "<scr".repeat(12) + "<script></script>" + "ipt>".repeat(12) + "alert(1)</script></head></html>";
    expect(extractHead(html).toLowerCase()).not.toContain("<script>alert");
  });
});
