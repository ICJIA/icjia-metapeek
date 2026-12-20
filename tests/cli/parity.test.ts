/**
 * Parity between the web app and the CLI.
 *
 * The CLI no longer has an analysis of its own: it calls the modules the web
 * app calls. What can still drift is the wiring — which HTML is parsed, which
 * options each assessment is given, what reaches the output — so this suite
 * runs the real CLI on fixtures and compares its JSON, field for field, with
 * what the web app's "Paste HTML" mode computes from the same file.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { parseMetaTags } from "#shared/parser";
import { generateDiagnostics } from "#shared/diagnostics";
import { computeScore } from "#shared/score";
import { assessAiReadiness } from "#shared/ai-readiness";
import { assessSeoInsights } from "#shared/seo-insights";
import type { ImageAnalysisResult } from "#shared/types";
import {
  buildMarkdownReport,
  buildLlmIssuesReport,
  extractHeadSection,
} from "~/utils/exporters";

const FIXTURES = resolve(__dirname, "../../packages/cli/test/fixtures");
const CLI = resolve(__dirname, "../../packages/cli/metapeek");
const fixtures = readdirSync(FIXTURES).filter((f) => f.endsWith(".html"));

const read = (name: string) => readFileSync(resolve(FIXTURES, name), "utf-8");

/** Runs the CLI; a failing grade exits 1, so stdout is recovered either way. */
const runCli = (args: string[], input?: string) => {
  try {
    return {
      status: 0,
      stdout: execFileSync(process.execPath, [CLI, ...args], {
        encoding: "utf-8",
        timeout: 60_000,
        input,
        stdio: ["pipe", "pipe", "pipe"],
      }),
      stderr: "",
    };
  } catch (error) {
    const e = error as { status?: number; stdout?: string; stderr?: string };
    return { status: e.status ?? -1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
  }
};

/** JSON round trip: drops undefined, exactly as the CLI's output does. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/**
 * What the web app computes for pasted HTML. Every fixture's og:image is
 * either absent or on the reserved .test TLD (RFC 6761), which never
 * resolves: the image check answers "unreachable" without real traffic.
 */
const expected = (html: string) => {
  const tags = parseMetaTags(html);
  let image: ImageAnalysisResult | undefined;
  const base = [tags.og.url, tags.canonical].find((u) => u && /^https?:\/\//i.test(u));
  if (tags.og.image && (base || /^https?:\/\//i.test(tags.og.image))) {
    image = { width: 0, height: 0, overallStatus: null, reachable: false };
  }
  const diagnostics = generateDiagnostics(tags, image);
  const score = computeScore(diagnostics);
  const aiReadiness = assessAiReadiness(tags, { pasteMode: true });
  const seo = assessSeoInsights(tags, {});
  return { tags, diagnostics, score, aiReadiness, seo };
};

describe("CLI output equals the web app's analysis", () => {
  it("has fixtures to compare", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(6);
  });

  it.each(fixtures)("%s", (name) => {
    const want = expected(read(name));
    const run = runCli(["--html-file", resolve(FIXTURES, name), "--json"]);
    const got = JSON.parse(run.stdout);

    expect(got.meta).toEqual(plain(want.tags));
    expect(got.diagnostics).toEqual(plain(want.diagnostics));
    expect(got.score).toEqual(plain(want.score));
    expect(got.aiReadiness).toEqual(plain(want.aiReadiness));
    expect(got.seoInsights).toEqual(
      plain({ checks: want.seo.checks, summary: want.seo.summary }),
    );
    expect(got.indexability).toEqual(plain(want.seo.indexability));

    const passing = want.score.grade === "A" || want.score.grade === "B";
    expect(run.status).toBe(passing ? 0 : 1);
  });

  it("no-ogimage.html: gated to F", () => {
    const got = JSON.parse(runCli(["--html-file", resolve(FIXTURES, "no-ogimage.html"), "--json"]).stdout);
    expect(got.score.categories.ogImage.status).toBe("fail");
    expect(got.score.gated).toBe(true);
    expect(got.score.grade).toBe("F");
  });

  it("broken-ogimage.html: an unreachable image gates to F", () => {
    const got = JSON.parse(runCli(["--html-file", resolve(FIXTURES, "broken-ogimage.html"), "--json"]).stdout);
    expect(got.image.reachable).toBe(false);
    expect(got.diagnostics.ogImage.message).toContain("not reachable");
    expect(got.score.gated).toBe(true);
    expect(got.score.grade).toBe("F");
  });

  it("the cases the 2.x Python analyzer got wrong", () => {
    const grade = (name: string) => {
      const got = JSON.parse(runCli(["--html-file", resolve(FIXTURES, name), "--json"]).stdout);
      return [got.score.grade, got.aiReadiness.verdict];
    };
    // og:* written with name=, twitter:card with property=: not recognised.
    expect(grade("wrong-attributes.html")).toEqual(["F", "not-ready"]);
    // JSON-LD outside <head>, and author/dates inside an @graph wrapper.
    expect(grade("jsonld-in-body.html")).toEqual(["A", "ready"]);
    expect(grade("jsonld-graph.html")).toEqual(["A", "ready"]);
    // First duplicate wins; NOINDEX in capitals is not the lower-case directive.
    expect(grade("duplicates-and-noindex.html")).toEqual(["A", "partial"]);
  });
});

describe("CLI exports are the web app's exports", () => {
  const name = "duplicates-and-noindex.html";
  const html = read(name);
  const want = expected(html);
  const snapshot = {
    tags: want.tags,
    diagnostics: want.diagnostics,
    score: want.score,
    aiResult: want.aiReadiness,
    originalHtml: extractHeadSection(html),
    sourceUrl: null,
  };
  /** The export carries a wall-clock timestamp. */
  const undated = (text: string) => text.replace(/^\*\*Exported:\*\*.*$/m, "");

  it("--format markdown starts with the web app's Markdown export", () => {
    const run = runCli(["--html-file", resolve(FIXTURES, name), "--format", "markdown"]);
    const web = undated(buildMarkdownReport(snapshot)!);
    expect(undated(run.stdout).startsWith(web)).toBe(true);
    expect(run.stdout).toContain("## Indexability");
    expect(run.stdout).toContain("## SEO Insights");
  });

  it("--format llm starts with the web app's AI-assistant handoff", () => {
    const run = runCli(["--html-file", resolve(FIXTURES, name), "--format", "llm"]);
    expect(run.stdout.startsWith(buildLlmIssuesReport(snapshot))).toBe(true);
    expect(run.stdout).toContain("# AI Readiness Assessment");
  });

  it("--format html is a standalone report", () => {
    const run = runCli(["--html-file", resolve(FIXTURES, name), "--format", "html"]);
    expect(run.stdout.startsWith("<!DOCTYPE html>")).toBe(true);
  });
});

describe("CLI behaviour", () => {
  it("reads HTML from standard input", () => {
    const run = runCli(["--html-file", "-", "--json"], read("jsonld-graph.html"));
    expect(JSON.parse(run.stdout).mode).toBe("html");
  });

  it("--no-ai-check leaves the AI readiness assessment out", () => {
    const run = runCli(["--html-file", resolve(FIXTURES, "jsonld-graph.html"), "--json", "--no-ai-check"]);
    expect(JSON.parse(run.stdout).aiReadiness).toBeNull();
  });

  it("the terminal report carries every section, without colour when piped", () => {
    const run = runCli(["--html-file", resolve(FIXTURES, "jsonld-graph.html")]);
    for (const heading of ["Score:", "Indexability:", "SEO insights", "AI readiness:", "Metadata"]) {
      expect(run.stdout).toContain(heading);
    }
    expect(run.stdout).not.toContain("\u001b[");
  });

  it("refuses private and loopback addresses (exit 2)", () => {
    for (const target of ["http://localhost:3000", "http://127.0.0.1", "http://169.254.169.254/latest/meta-data/", "http://10.0.0.1"]) {
      const run = runCli([target, "--json"]);
      expect(run.status).toBe(2);
      expect(run.stdout).toBe("");
      expect(run.stderr).toMatch(/not allowed|private/i);
    }
  });

  it("refuses non-http schemes (exit 2)", () => {
    for (const target of ["file:///etc/passwd", "ftp://example.com/x"]) {
      expect(runCli([target, "--json"]).status).toBe(2);
    }
  });

  it("rejects bad arguments with exit 2", () => {
    expect(runCli(["--bogus"]).status).toBe(2);
    expect(runCli(["--format", "pdf", "https://example.com"]).status).toBe(2);
    expect(runCli(["--html-file", "/nonexistent/file.html"]).status).toBe(2);
    expect(runCli(["--sitemap", "https://a.test/s.xml", "https://a.test"]).status).toBe(2);
    expect(runCli([]).status).toBe(2);
  });

  it("--version and --help exit 0", () => {
    expect(runCli(["--version"]).stdout).toMatch(/^metapeek \d+\.\d+\.\d+/);
    const help = runCli(["--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("--render");
  });
});
