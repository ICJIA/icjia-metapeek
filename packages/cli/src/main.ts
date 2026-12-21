/**
 * @fileoverview Command-line entry: arguments, the three modes (URL, HTML
 * file, sitemap), output, and the exit status.
 *
 * Exit status: 0 = grade A or B, 1 = grade C/D/F (or any failure in sitemap
 * mode), 2 = the analysis could not run.
 *
 * @module cli/main
 */

import { existsSync, readFileSync, readSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeUrl, analyzeHtml, normalizeUrl, type CliResult } from "./analyze";
import { fetchSitemapUrls } from "./sitemap";
import { clean, jsonSafe, palette, passes, toHtml, toJson, toLlm, toMarkdown, toTerminal, type Palette } from "./format";
import { mdEscape } from "../../../app/utils/exporters";
import { CliError, messageOf } from "./errors";

const CLI_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_DIR = resolve(CLI_DIR, "../..");
/** True in the npm package (dist/main.mjs); false in the repository (src/main.ts). */
const PACKAGED = !fileURLToPath(import.meta.url).endsWith(".ts");
export const VERSION: string = JSON.parse(
  readFileSync(join(CLI_DIR, "package.json"), "utf-8"),
).version;

const FORMATS = ["terminal", "markdown", "llm", "html"] as const;
type Format = (typeof FORMATS)[number];

/** Largest HTML file read by --html-file: the proxy's own response limit. */
/** Set when -h/--help was typed, as opposed to help shown for want of a URL. */
let helpAsked = false;
const MAX_HTML_FILE_BYTES = 5_242_880;

export interface Options {
  url: string;
  sitemap: string;
  htmlFile: string;
  json: boolean;
  format: Format;
  render: boolean;
  siteChecks: boolean;
  color: boolean;
  spinner: boolean;
  command: "run" | "help" | "version" | "tests";
}

export function usage(c: Palette): string {
  return `
  ${c.cyan}┌┬┐┌─┐┌┬┐┌─┐┌─┐┌─┐┌─┐┬┌─${c.reset}
  ${c.cyan}│││├┤  │ ├─┤├─┘├┤ ├┤ ├┴┐${c.reset}
  ${c.cyan}┴ ┴└─┘ ┴ ┴ ┴┴  └─┘└─┘┴ ┴${c.reset}  ${c.bold}v${VERSION}${c.reset}
  ${c.dim}meta tag analyzer — the MetaPeek web app's analysis, in a terminal${c.reset}

  Usage: metapeek <url> [options]
         metapeek --html-file <path> [url-label] [options]
         metapeek --sitemap <sitemap-url> [options]

  Options:
    --json              Print the full result as JSON (best for scripts and LLMs)
    --format <type>     terminal (default), markdown, llm, or html
                          markdown  the web app's Markdown export, plus the
                                    indexability and SEO checks
                          llm       the web app's "Copy for AI assistant" text
                          html      the web app's standalone HTML report
    --render            Also load the page in headless Chromium and report the
                        tags after JavaScript runs, with what changed
                        (the web app's "Render with JavaScript")
    --html-file <path>  Analyze HTML from a file instead of fetching (the web
                        app's "Paste HTML" mode); use - for standard input
    --sitemap <url>     Analyze every URL listed in a sitemap.xml
    --no-ai-check       Skip robots.txt, llms.txt and the sitemap lookup, and
                        with them the AI readiness assessment
    --no-color          Disable colored output
    --no-spinner        Disable the progress line
    --tests             Run the CLI's test suite
    -V, --version       Show version
    -h, --help          Show help
    --                  End of options: in a script, write  metapeek -- "$URL"

  What is checked — the same code the web app at https://metapeek.icjia.app runs:
    score (A–F)      title, description, Open Graph, og:image, X/Twitter card,
                     canonical, robots; a missing or broken og:image caps it at F
    indexability     HTTP status, robots meta, X-Robots-Tag, robots.txt, canonical
    SEO insights     search-result width, redirects, structured data, sitemap,
                     charset, viewport, image alt text, duplicates, hreflang, …
    AI readiness     10 checks, including robots.txt AI-bot access, llms.txt
                     and the ARD manifest

  Exit status: 0 = grade A or B · 1 = grade C, D or F · 2 = could not analyze

  Only public http(s) addresses are fetched. For a local or private page, save
  its HTML and use --html-file.
`;
}

/** @throws CliError for anything the user typed wrong */
export function parseArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): Options {
  const options: Options = {
    url: "",
    sitemap: "",
    htmlFile: "",
    json: false,
    format: "terminal",
    render: false,
    siteChecks: true,
    color: !env.NO_COLOR,
    spinner: true,
    command: "run",
  };
  const valueOf = (flag: string, index: number): string => {
    const value = argv[index + 1];
    if (value === undefined) throw new CliError(`${flag} requires an argument`);
    return value;
  };

  // After "--" nothing is an option. A script writes `metapeek -- "$URL"` so
  // that a URL it does not control cannot be read as --help or -V and end
  // the run with exit status 0.
  let positionalOnly = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--" && !positionalOnly) {
      positionalOnly = true;
      continue;
    }
    if (positionalOnly) {
      if (options.url) throw new CliError(`unexpected argument "${clean(arg, 80)}"`);
      if (arg === "") throw new CliError("the URL is empty");
      options.url = arg;
      continue;
    }
    switch (arg) {
      case "-h":
      case "--help":
        helpAsked = true;
        return { ...options, command: "help" };
      case "-V":
      case "--version":
        return { ...options, command: "version" };
      case "--tests":
        return { ...options, command: "tests" };
      case "--json":
        options.json = true;
        break;
      case "--full": // accepted for 2.x scripts: everything is always shown
        break;
      case "--render":
        options.render = true;
        break;
      case "--no-ai-check":
        options.siteChecks = false;
        break;
      case "--no-color":
        options.color = false;
        break;
      case "--no-spinner":
        options.spinner = false;
        break;
      case "--format": {
        const value = valueOf(arg, i++);
        if (!(FORMATS as readonly string[]).includes(value)) {
          throw new CliError(`unknown format "${clean(value, 40)}" (expected: ${FORMATS.join(", ")})`);
        }
        options.format = value as Format;
        break;
      }
      case "--sitemap":
        options.sitemap = valueOf(arg, i++);
        break;
      case "--html-file":
        options.htmlFile = valueOf(arg, i++);
        break;
      default:
        if (arg.startsWith("-") && arg !== "-") {
          throw new CliError(`unknown option "${clean(arg, 40)}"\nRun 'metapeek --help' for usage.`);
        }
        if (options.url) throw new CliError(`unexpected argument "${clean(arg, 80)}"`);
        options.url = arg;
    }
  }

  if (options.sitemap && options.url) {
    throw new CliError("--sitemap and a positional URL cannot be combined");
  }
  if (options.sitemap && options.htmlFile) {
    throw new CliError("--sitemap and --html-file cannot be combined");
  }
  if (options.htmlFile && options.render) {
    throw new CliError("--render needs a live URL; it cannot be combined with --html-file");
  }
  if (options.sitemap && (options.format === "llm" || options.format === "html")) {
    throw new CliError(`--format ${options.format} is per page; with --sitemap use terminal, markdown or --json`);
  }
  if (!options.url && !options.sitemap && !options.htmlFile) {
    return { ...options, command: "help" };
  }
  return options;
}

/**
 * Standard input, read in pieces and abandoned once it passes the limit.
 * Reading it whole first (readFileSync) let `curl … | metapeek --html-file -`
 * buffer whatever the other end sent: 700 MB in, 1.4 GB of memory, before
 * the size was looked at.
 */
function readStdin(): string {
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const chunk = Buffer.alloc(65_536);
    let read: number;
    try {
      read = readSync(0, chunk, 0, chunk.length, null);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EOF") break;
      if (code === "EAGAIN") {
        // A non-blocking pipe with nothing in it yet: wait a moment, retry.
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
        continue;
      }
      throw error;
    }
    if (read === 0) break;
    total += read;
    if (total > MAX_HTML_FILE_BYTES) throw new CliError("HTML input is larger than 5 MB");
    chunks.push(chunk.subarray(0, read));
  }
  return Buffer.concat(chunks).toString("utf-8");
}

function readHtmlFile(path: string): string {
  try {
    if (path === "-") return readStdin();
    const stat = statSync(path);
    if (!stat.isFile()) throw new CliError(`"${clean(path, 200)}" is not a file`);
    if (stat.size > MAX_HTML_FILE_BYTES) throw new CliError("HTML file is larger than 5 MB");
    return readFileSync(path, "utf-8");
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError(`cannot read HTML file "${clean(path, 200)}"`);
  }
}

/** A one-line progress indicator on stderr, only when stderr is a terminal. */
function progress(enabled: boolean) {
  const active = enabled && process.stderr.isTTY;
  let timer: NodeJS.Timeout | undefined;
  let text = "";
  const frames = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
  let frame = 0;
  return {
    set(next: string) {
      if (!active) return;
      text = next;
      timer ??= setInterval(() => {
        process.stderr.write(`\r\u001b[K  ${frames[frame++ % frames.length]} ${text}`);
      }, 80);
    },
    stop() {
      if (timer) {
        clearInterval(timer);
        timer = undefined;
        process.stderr.write("\r\u001b[K");
      }
    },
  };
}

function render(result: CliResult, options: Options, c: Palette): string {
  if (options.json) return toJson(result);
  if (options.format === "markdown") return toMarkdown(result);
  if (options.format === "llm") return toLlm(result);
  if (options.format === "html") return toHtml(result);
  return toTerminal(result, c);
}

async function runSitemap(options: Options, c: Palette): Promise<number> {
  const sitemapUrl = normalizeUrl(options.sitemap);
  const spin = progress(options.spinner && !options.json);
  const startedAt = Date.now();
  type Row = CliResult | { ok: false; url: string; message: string };
  const results: Row[] = [];
  try {
    spin.set(`Fetching sitemap ${clean(sitemapUrl, 100)}`);
    const urls = await fetchSitemapUrls(sitemapUrl);
    for (const [index, url] of urls.entries()) {
      spin.set(`[${index + 1}/${urls.length}] ${clean(url, 100)}`);
      try {
        results.push(await analyzeUrl(url, { siteChecks: options.siteChecks, render: options.render }, VERSION));
      } catch (error) {
        results.push({ ok: false, url, message: messageOf(error) });
      }
    }
  } finally {
    spin.stop();
  }

  const pass = results.filter((r) => r.ok && passes(r)).length;
  const error = results.filter((r) => !r.ok).length;
  const fail = results.length - pass - error;
  const timing = Date.now() - startedAt;

  if (options.json) {
    const rows = results.map((r) => (r.ok ? JSON.parse(toJson(r)) : r));
    process.stdout.write(
      jsonSafe(
        JSON.stringify(
          { ok: true, sitemap: sitemapUrl, count: results.length, summary: { pass, fail, error }, timing, results: rows },
          null,
          2,
        ),
      ) + "\n",
    );
  } else if (options.format === "markdown") {
    // URLs come from another site's sitemap and messages can quote them:
    // escaped like every other page-derived value in a Markdown report.
    const md = (value: unknown) => mdEscape(clean(value));
    const lines = [
      "# metapeek — sitemap audit",
      "",
      `**Sitemap:** ${md(sitemapUrl)}`,
      "",
      `**Total URLs:** ${results.length}`,
      "",
      "| Result | Grade | Score | Indexability | AI readiness | URL |",
      "|--------|-------|------:|--------------|--------------|-----|",
    ];
    for (const r of results) {
      if (!r.ok) {
        lines.push(`| ❌ | ERR | -- | -- | -- | ${md(r.url)} — ${md(r.message)} |`);
        continue;
      }
      const emoji = passes(r) ? "✅" : r.score.grade === "C" ? "⚠️" : "❌";
      lines.push(
        `| ${emoji} | ${r.score.grade} | ${r.score.overall} | ${r.indexability?.verdict ?? "--"} | ${r.aiReadiness?.verdict ?? "--"} | ${md(r.finalUrl ?? r.url)} |`,
      );
    }
    lines.push("", `**Summary:** ${results.length} analyzed, ${pass} pass, ${fail} fail, ${error} error`, "", `*Analyzed in ${timing}ms*`, "");
    process.stdout.write(lines.join("\n") + "\n");
  } else {
    const lines = [
      `${c.bold}metapeek${c.reset} — ${c.cyan}${clean(sitemapUrl)}${c.reset}`,
      `  ${c.dim}${results.length} URLs analyzed${c.reset}`,
      "",
    ];
    for (const r of results) {
      if (!r.ok) {
        lines.push(`  ${c.red}✗ ERR${c.reset}   --  ${clean(r.url)}  ${c.dim}(${clean(r.message)})${c.reset}`);
        continue;
      }
      const mark = passes(r) ? `${c.green}✓` : r.score.grade === "C" ? `${c.yellow}⚠` : `${c.red}✗`;
      const notes = [
        r.indexability && r.indexability.verdict !== "indexable" ? r.indexability.verdict : "",
        r.aiReadiness && r.aiReadiness.verdict !== "ready" ? `AI ${r.aiReadiness.verdict}` : "",
        r.seoInsights.summary.warn ? `${r.seoInsights.summary.warn} SEO warn` : "",
      ].filter(Boolean);
      lines.push(
        `  ${mark} ${r.score.grade}${c.reset}   ${String(r.score.overall).padStart(3)}  ${clean(r.finalUrl ?? r.url)}${notes.length ? `  ${c.dim}(${notes.join(", ")})${c.reset}` : ""}`,
      );
    }
    lines.push(
      "",
      `  ${c.bold}Summary:${c.reset} ${results.length} analyzed, ${c.green}${pass} pass${c.reset}, ${c.yellow}${fail} fail${c.reset}, ${c.red}${error} error${c.reset}`,
      `  ${c.dim}Analyzed in ${timing}ms${c.reset}`,
      "",
    );
    process.stdout.write(lines.join("\n") + "\n");
  }
  return fail === 0 && error === 0 ? 0 : 1;
}

/**
 * Runs the CLI.
 *
 * @param argv - Arguments after the program name
 * @returns The process exit status
 */
export async function main(argv: string[]): Promise<number> {
  let options: Options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`Error: ${messageOf(error)}\n`);
    return 2;
  }
  const c = palette(options.color && !options.json && process.stdout.isTTY === true);

  if (options.command === "version") {
    process.stdout.write(`metapeek ${VERSION}\n`);
    return 0;
  }
  if (options.command === "help") {
    process.stdout.write(usage(c));
    // Help that was asked for is a success. Help shown because there was
    // nothing to analyze (no arguments, or an empty "$URL") is not: a CI
    // step must not pass having checked nothing.
    if (helpAsked) return 0;
    if (argv.length > 0) process.stderr.write("Error: no URL given.\n");
    return 2;
  }
  if (options.command === "tests") {
    const vitest = join(REPO_DIR, "node_modules", "vitest", "vitest.mjs");
    // In the package REPO_DIR is whatever directory sits two above it, so
    // nothing there is looked for, let alone run.
    if (PACKAGED || !existsSync(vitest)) {
      // The npm package carries no tests: they compare the CLI with the web
      // app's modules, which live in the repository.
      process.stderr.write(
        "Error: --tests runs from a checkout of https://github.com/ICJIA/icjia-metapeek (after pnpm install).\n",
      );
      return 2;
    }
    const run = spawnSync(
      process.execPath,
      [vitest, "run", "tests/cli"],
      { cwd: REPO_DIR, stdio: "inherit" },
    );
    return run.status ?? 2;
  }

  try {
    if (options.sitemap) return await runSitemap(options, c);

    const spin = progress(options.spinner && !options.json);
    let result: CliResult;
    try {
      if (options.htmlFile) {
        const html = readHtmlFile(options.htmlFile);
        spin.set("Analyzing HTML");
        result = await analyzeHtml(
          html,
          options.url ? normalizeUrl(options.url) : null,
          { siteChecks: options.siteChecks },
          VERSION,
        );
      } else {
        spin.set(`Analyzing ${clean(options.url, 100)}`);
        result = await analyzeUrl(
          options.url,
          { siteChecks: options.siteChecks, render: options.render },
          VERSION,
        );
      }
    } finally {
      spin.stop();
    }
    process.stdout.write(render(result, options, c) + "\n");
    return passes(result) ? 0 : 1;
  } catch (error) {
    if (error instanceof CliError) {
      process.stderr.write(`Error: ${clean(error.message, 600)}\n`);
    } else {
      process.stderr.write(`Error: analysis failed unexpectedly: ${clean(messageOf(error), 600)}\n`);
    }
    return 2;
  }
}
