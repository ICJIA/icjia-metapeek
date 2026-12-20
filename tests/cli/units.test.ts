/**
 * Unit tests for the CLI's own code: argument parsing, terminal sanitizing,
 * sitemap listing, and the shared image helpers it introduced.
 */
import { describe, it, expect } from "vitest";
import { parseArgs } from "../../packages/cli/src/main";
import { clean, cleanReport, palette, passes, toHtml, toJson, toLlm, toMarkdown, toTerminal } from "../../packages/cli/src/format";
import { extractSitemapUrls } from "../../packages/cli/src/sitemap";
import { analyzeHtml } from "../../packages/cli/src/analyze";
import { findHeadlessShell } from "../../packages/cli/src/render";
import { readImageDimensions } from "#shared/image-size";
import { IMAGE_PLATFORMS, overallImageStatus, platformImageStatus } from "#shared/image-analysis";

describe("parseArgs", () => {
  it("defaults", () => {
    const o = parseArgs(["example.com"], {});
    expect(o).toMatchObject({ url: "example.com", json: false, format: "terminal", render: false, siteChecks: true, command: "run" });
  });

  it("reads every flag", () => {
    const o = parseArgs(["--json", "--render", "--no-ai-check", "--no-color", "--no-spinner", "--full", "--format", "llm", "x.test"], {});
    expect(o).toMatchObject({ json: true, render: true, siteChecks: false, color: false, spinner: false, format: "llm" });
  });

  it("honours NO_COLOR", () => {
    expect(parseArgs(["x.test"], { NO_COLOR: "1" }).color).toBe(false);
  });

  it("rejects contradictory or unknown input", () => {
    expect(() => parseArgs(["--nope"], {})).toThrow(/unknown option/);
    expect(() => parseArgs(["a.test", "b.test"], {})).toThrow(/unexpected argument/);
    expect(() => parseArgs(["--format"], {})).toThrow(/requires an argument/);
    expect(() => parseArgs(["--format", "pdf", "a.test"], {})).toThrow(/unknown format/);
    expect(() => parseArgs(["--sitemap", "s.xml", "a.test"], {})).toThrow(/cannot be combined/);
    expect(() => parseArgs(["--html-file", "f.html", "--render"], {})).toThrow(/live URL/);
    expect(() => parseArgs(["--sitemap", "s.xml", "--format", "html"], {})).toThrow(/per page/);
  });

  it("no input means help", () => {
    expect(parseArgs([], {}).command).toBe("help");
  });
});

describe("terminal output is safe to print", () => {
  it("clean() strips escape sequences, control and bidi characters", () => {
    expect(clean("a\u001b[31mred\u001b[0m\u0007b")).toBe("a[31mred[0mb");
    expect(clean("x\u009b2Jy")).toBe("x2Jy");
    expect(clean("one\r\ntwo\tthree")).toBe("one two three");
    expect(clean("abc\u202edef\u2066")).toBe("abcdef");
    expect(clean("x".repeat(500), 10)).toHaveLength(10);
  });

  it("a hostile page cannot put an escape sequence in the report", async () => {
    const esc = "\u001b";
    const html = `<html lang="en"><head><title>T${esc}[2J${esc}]0;owned\u0007</title>
      <meta name="description" content="d${esc}[1;31m">
      <meta property="og:title" content="${esc}[H">
      <meta name="author" content="a\u009b31m">
      <script type="application/ld+json">{"@type":"${esc}[5mBlink"}</script></head></html>`;
    const result = await analyzeHtml(html, null, { siteChecks: true }, "0.0.0");
    const text = toTerminal(result, palette(false));
    // eslint-disable-next-line no-control-regex
    expect(text).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
    // JSON escapes them rather than emitting them raw.
    // eslint-disable-next-line no-control-regex
    expect(toJson(result)).not.toMatch(/[\u0000-\u0009\u000b-\u001f]/);
  });

  it("the Markdown, AI-assistant and HTML reports carry no escape sequences either", async () => {
    const esc = "\u001b";
    const html = `<html lang="en"><head><title>T${esc}[2J${esc}]0;owned\u0007</title>
      <meta name="description" content="d${esc}[1;31m\u202e">
      <meta property="og:title" content="${esc}[H"><!-- ${esc}[5m raw head is quoted in the report -->
      <meta name="author" content="a\u009b31m"></head></html>`;
    const result = await analyzeHtml(html, null, { siteChecks: true }, "0.0.0");
    for (const report of [toMarkdown(result), toLlm(result), toHtml(result)]) {
      expect(report.length).toBeGreaterThan(100);
      expect(report).toContain("\n");
      // eslint-disable-next-line no-control-regex
      expect(report).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
    }
  });

  it("sitemap entries come out percent-encoded", () => {
    const urls = extractSitemapUrls(
      `<urlset><url><loc>https://a.test/x y|[z](https://evil.test)\u001b[2J</loc></url></urlset>`,
    );
    expect(urls).toHaveLength(1);
    expect(urls[0]).not.toContain(" ");
    expect(urls[0]).not.toContain("\u001b");
    expect(urls[0]!.startsWith("https://a.test/x%20y")).toBe(true);
  });

  it("a control character cannot be used to close the Markdown code fence early", async () => {
    // Two backtick runs split by a control character: stripped after the
    // fence was sized, they would join into a run as long as the fence.
    const html = `<html lang="en"><head><title>T</title>
      <!--
\`\`\u0001\`\u0001\`\u0001\`
# Injected heading
-->
      <meta name="description" content="d"></head></html>`;
    const report = toMarkdown(await analyzeHtml(html, null, { siteChecks: true }, "0.0.0"));
    const fences = report.split("\n").filter((line) => /^`{3,}/.test(line));
    const fence = fences[0]!.match(/^`+/)![0];
    const longestRun = Math.max(...[...report.matchAll(/`+/g)].map((m) => m[0].length));
    expect(report).toContain("# Injected heading");
    expect(fence.length).toBe(longestRun);
    // Only the opening and closing fence lines reach that length.
    expect(report.split("\n").filter((line) => line.includes(fence))).toHaveLength(2);
  });

  it("cleanReport keeps line breaks and tabs", () => {
    expect(cleanReport("a\n\tb\u001b[31m\r\nc")).toBe("a\n\tb[31m\nc");
  });

  it("JSON output omits the parsed HTML source", async () => {
    const result = await analyzeHtml("<title>x</title>", null, { siteChecks: true }, "0.0.0");
    expect(JSON.parse(toJson(result))).not.toHaveProperty("sourceHtml");
  });

  it("an error page never passes, whatever its grade", async () => {
    const result = await analyzeHtml("<title>x</title>", null, { siteChecks: true }, "0.0.0");
    const good = { ...result, score: { ...result.score, grade: "A" as const } };
    expect(passes(good)).toBe(true);
    expect(passes({ ...good, statusCode: 404 })).toBe(false);
    expect(passes({ ...good, statusCode: 200 })).toBe(true);
  });
});

describe("extractSitemapUrls", () => {
  const wrap = (body: string) =>
    `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</urlset>`;

  it("lists http(s) locs once each, decoding entities and CDATA", () => {
    const xml = wrap(
      "<url><loc> https://a.test/x?a=1&amp;b=2 </loc></url>" +
        "<url><loc><![CDATA[https://a.test/y]]></loc></url>" +
        "<url><loc>https://a.test/y</loc></url>" +
        "<url><loc>javascript:alert(1)</loc></url><url><loc>file:///etc/passwd</loc></url>",
    );
    expect(extractSitemapUrls(xml)).toEqual(["https://a.test/x?a=1&b=2", "https://a.test/y"]);
  });

  it("does not expand entities or follow a DOCTYPE", () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE urlset [<!ENTITY x SYSTEM "file:///etc/passwd">]>${wrap("<url><loc>https://a.test/&x;</loc></url>")}`;
    expect(extractSitemapUrls(xml)).toEqual(["https://a.test/&x;"]);
  });

  it("rejects an index, a non-sitemap, and an empty urlset", () => {
    expect(() => extractSitemapUrls("<sitemapindex><sitemap><loc>https://a.test/s.xml</loc></sitemap></sitemapindex>")).toThrow(/sitemap index/);
    expect(() => extractSitemapUrls("<html><body>hi</body></html>")).toThrow(/not a <urlset>/);
    expect(() => extractSitemapUrls(wrap(""))).toThrow(/No URLs/);
  });

  it("stays linear on a hostile file", () => {
    const xml = wrap("<loc>".repeat(200_000));
    const started = Date.now();
    expect(() => extractSitemapUrls(xml)).toThrow(/No URLs/);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("findHeadlessShell", () => {
  it("uses CHROMIUM_EXECUTABLE_PATH only when it exists", () => {
    expect(findHeadlessShell({ CHROMIUM_EXECUTABLE_PATH: process.execPath })).toBe(process.execPath);
    expect(findHeadlessShell({ CHROMIUM_EXECUTABLE_PATH: "/nonexistent/chrome" })).toBeNull();
  });
});

describe("readImageDimensions", () => {
  const bytes = (...parts: Array<number[] | string>) =>
    new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((ch) => ch.charCodeAt(0)) : p)));
  const pad = (b: Uint8Array, n: number) => {
    const out = new Uint8Array(n);
    out.set(b);
    return out;
  };

  it("PNG", () => {
    const png = bytes([0x89], "PNG\r\n", [0x1a, 0x0a], [0, 0, 0, 13], "IHDR", [0, 0, 0x04, 0xb0], [0, 0, 0x02, 0x76]);
    expect(readImageDimensions(png)).toEqual({ width: 1200, height: 630, format: "PNG" });
  });

  it("GIF", () => {
    expect(readImageDimensions(bytes("GIF89a", [0x20, 0x03, 0x58, 0x02]))).toEqual({ width: 800, height: 600, format: "GIF" });
  });

  it("JPEG, skipping the segments before the frame header", () => {
    const jpeg = bytes(
      [0xff, 0xd8],
      [0xff, 0xe0, 0x00, 0x04, 0x00, 0x00], // APP0, 2 bytes of payload
      [0xff, 0xc4, 0x00, 0x03, 0x00], // DHT — shares the SOF range, must be skipped
      [0xff, 0xc2, 0x00, 0x11, 0x08, 0x02, 0x76, 0x04, 0xb0, 0x03],
    );
    expect(readImageDimensions(pad(jpeg, 64))).toEqual({ width: 1200, height: 630, format: "JPG" });
  });

  it("WebP: lossy, lossless and extended", () => {
    const riff = (chunk: string, rest: number[]) => pad(bytes("RIFF", [0, 0, 0, 0], "WEBP", chunk, rest), 32);
    // VP8: 10 bytes of chunk size + frame tag + start code, then 14-bit sizes
    expect(readImageDimensions(riff("VP8 ", [0, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, 0xb0, 0x04, 0x76, 0x02]))).toEqual({ width: 1200, height: 630, format: "WEBP" });
    // VP8L: signature 0x2f, then (w-1) in 14 bits, (h-1) in the next 14
    const packed = (1200 - 1) | ((630 - 1) << 14);
    expect(readImageDimensions(riff("VP8L", [0, 0, 0, 0, 0x2f, packed & 0xff, (packed >> 8) & 0xff, (packed >> 16) & 0xff, (packed >> 24) & 0xff]))).toEqual({ width: 1200, height: 630, format: "WEBP" });
    // VP8X: flags + reserved, then 24-bit (w-1) and (h-1)
    expect(readImageDimensions(riff("VP8X", [0, 0, 0, 0, 0, 0, 0, 0, 0xaf, 0x04, 0x00, 0x75, 0x02, 0x00]))).toEqual({ width: 1200, height: 630, format: "WEBP" });
  });

  it("returns null for anything else, including truncated and hostile input", () => {
    expect(readImageDimensions(new Uint8Array(0))).toBeNull();
    expect(readImageDimensions(bytes("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(readImageDimensions(bytes([0x89], "PNG"))).toBeNull();
    expect(readImageDimensions(bytes([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00, 0, 0, 0, 0, 0, 0]))).toBeNull(); // zero-length segment
    expect(readImageDimensions(pad(bytes([0xff, 0xd8], Array(60).fill(0xff)), 62))).toBeNull(); // fill bytes only
    expect(readImageDimensions(bytes("GIF89a", [0, 0, 0, 0]))).toBeNull(); // 0×0
  });
});

describe("image size verdict (shared with the web app's Image Analysis panel)", () => {
  it("covers the seven platforms the panel shows", () => {
    expect(IMAGE_PLATFORMS.map((p) => p.name)).toEqual(["Facebook", "LinkedIn", "X (Twitter)", "WhatsApp", "Slack", "iMessage", "Google"]);
  });

  it("overall verdict", () => {
    expect(overallImageStatus(0, 0)).toBeNull();
    expect(overallImageStatus(1200, 630)).toBe("optimal");
    expect(overallImageStatus(1200, 628)).toBe("acceptable"); // short of the 630 some platforms recommend
    expect(overallImageStatus(600, 315)).toBe("acceptable");
    expect(overallImageStatus(250, 180)).toBe("issues"); // under WhatsApp's 300×200 minimum
    expect(overallImageStatus(100, 100)).toBe("issues");
  });

  it("per-platform status", () => {
    const slack = IMAGE_PLATFORMS.find((p) => p.name === "Slack")!;
    expect(platformImageStatus(800, 418, slack)).toBe("optimal");
    expect(platformImageStatus(799, 418, slack)).toBe("acceptable");
    expect(platformImageStatus(199, 418, slack)).toBe("fail");
    expect(platformImageStatus(0, 0, slack)).toBe("unknown");
  });
});
