/**
 * @fileoverview Output for the CLI: the terminal report, and the web app's
 * own exports (Markdown, the AI-assistant handoff, the HTML report, JSON).
 *
 * Everything a page says about itself is untrusted. Terminal text is stripped
 * of control characters so a title cannot carry an escape sequence that
 * rewrites the screen; Markdown goes through the web app's escaping.
 *
 * @module cli/format
 */

import {
  buildMarkdownReport,
  buildLlmIssuesReport,
  buildAiReadinessReport,
  buildHtmlReport,
  mdEscape,
  type ExportSnapshot,
} from "../../../app/utils/exporters";
import type { Diagnostics, MetaScore } from "../../../shared/types";
import type { CliResult } from "./analyze";

export interface Palette {
  bold: string;
  dim: string;
  red: string;
  green: string;
  yellow: string;
  cyan: string;
  reset: string;
}

export function palette(color: boolean): Palette {
  if (!color) return { bold: "", dim: "", red: "", green: "", yellow: "", cyan: "", reset: "" };
  return {
    bold: "\u001b[1m",
    dim: "\u001b[2m",
    red: "\u001b[31m",
    green: "\u001b[32m",
    yellow: "\u001b[33m",
    cyan: "\u001b[36m",
    reset: "\u001b[0m",
  };
}

/**
 * Characters a page can use to act on, or hide from, whoever reads a report:
 * - C0/C1 controls and DEL (ESC, CSI, OSC, BEL…): they drive a terminal;
 * - direction overrides, isolates and marks: they reorder what is shown;
 * - the zero-width space, word joiner, byte-order mark and the line and
 *   paragraph separators: invisible, or a line break no escaping expects;
 * - Unicode tag characters (U+E0000–E007F): invisible to a person and read
 *   as plain ASCII by a language model, so a title could carry instructions
 *   nobody reviewing the report would see.
 * Tab, line feed and carriage return are not in the set. Nor are the
 * zero-width joiner and non-joiner, which emoji and several scripts need.
 */
const UNSAFE_SOURCE =
  "\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f\\u061c\\u200b\\u200e\\u200f\\u2028-\\u202e\\u2060\\u2066-\\u2069\\ufeff\\u{e0000}-\\u{e007f}";
const UNSAFE_RE = new RegExp(`[${UNSAFE_SOURCE}]`, "gu");
/** The same set less C0, which JSON.stringify has already escaped. */
const JSON_UNSAFE_RE =
  /[\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2060\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]/gu;

/**
 * One line of page-derived text made safe for a terminal: the characters
 * above removed, line breaks and tabs collapsed to a space.
 */
export function clean(value: unknown, max = 400): string {
  const text = String(value ?? "")
    .replace(UNSAFE_RE, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * A whole report made safe to print: the same characters clean() removes,
 * but line breaks and tabs are kept. The Markdown, AI-assistant and HTML
 * reports quote the page (and, in Markdown, its raw `<head>`), and their
 * escaping is for Markdown and HTML, not for a terminal.
 *
 * Applied to the data before a report is built (see scrub), and once more to
 * the finished text as a backstop.
 */
export function cleanReport(text: string): string {
  return text.replace(UNSAFE_RE, "");
}

/**
 * JSON text made safe to print. JSON.stringify escapes only U+0000–001F, so
 * a title holding U+009B (CSI) or U+202E (right-to-left override) reached
 * the terminal raw through `--json`. Each such character becomes its \uXXXX
 * escape: nothing is lost, and a JSON parser returns the original string.
 */
export function jsonSafe(json: string): string {
  return json.replace(JSON_UNSAFE_RE, (ch) => {
    let out = "";
    for (let i = 0; i < ch.length; i++) {
      out += `\\u${ch.charCodeAt(i).toString(16).padStart(4, "0")}`;
    }
    return out;
  });
}

/** The result without the parsed HTML source, for `--json`. */
export function toJson(result: CliResult): string {
  const { sourceHtml: _sourceHtml, ...rest } = result;
  return jsonSafe(JSON.stringify(rest, null, 2));
}

/**
 * A copy of the result with cleanReport() applied to every string in it.
 *
 * The reports are built from this copy, never from the raw result: the
 * exporters size a code fence from the backtick runs in the text and escape
 * Markdown character by character, so removing a character afterwards could
 * join two runs (`` ` `` + control + `` `` ``) and close the fence early.
 */
function scrub<T>(value: T): T {
  if (typeof value === "string") return cleanReport(value) as T;
  if (Array.isArray(value)) return value.map(scrub) as T;
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) out[key] = scrub(entry);
    return out as T;
  }
  return value;
}

function snapshot(result: CliResult): ExportSnapshot {
  return {
    tags: result.meta,
    diagnostics: result.diagnostics,
    score: result.score,
    aiResult: result.aiReadiness,
    originalHtml: result.sourceHtml,
    sourceUrl: result.mode === "url" ? result.finalUrl : null,
  };
}

const INDEX_EMOJI = { ok: "✅", risk: "⚠️", blocker: "❌", unknown: "➖" } as const;
const SEO_EMOJI = { pass: "✅", info: "ℹ️", warn: "⚠️", na: "➖" } as const;

/** The checks the web app shows on screen but leaves out of its Markdown export. */
function markdownAppendix(result: CliResult): string {
  let md = "";
  if (result.statusCode !== null && result.statusCode >= 400) {
    md += `\n> **The target answered HTTP ${result.statusCode}.** These results describe an error or bot-challenge page, not the real page.\n`;
  }
  if (result.indexability) {
    md += `\n---\n\n## Indexability\n\n**Verdict:** ${result.indexability.verdict} — ${mdEscape(result.indexability.summary)}\n\n`;
    md += "| Signal | Status | Details |\n|--------|--------|---------|\n";
    for (const s of result.indexability.signals) {
      md += `| ${mdEscape(s.label)} | ${INDEX_EMOJI[s.status]} | ${mdEscape(s.message)} |\n`;
    }
  }
  const { summary, checks } = result.seoInsights;
  md += `\n---\n\n## SEO Insights\n\n*Advisory — these do not affect the score.* ${summary.pass} pass · ${summary.info} info · ${summary.warn} warn · ${summary.na} n/a\n\n`;
  md += "| Check | Status | Details |\n|-------|--------|---------|\n";
  for (const c of checks) {
    md += `| ${mdEscape(c.label)} | ${SEO_EMOJI[c.status]} | ${mdEscape(c.message)} |\n`;
  }
  const advice = checks.filter((c) => c.status === "warn" && c.suggestion);
  if (advice.length) {
    md += "\n### SEO Suggestions\n\n";
    for (const c of advice) md += `- **${mdEscape(c.label)}:** ${mdEscape(c.suggestion!)}\n`;
  }
  return md;
}

/** The web app's Markdown export, followed by the indexability and SEO checks. */
export function toMarkdown(raw: CliResult): string {
  const result = scrub(raw);
  return cleanReport((buildMarkdownReport(snapshot(result)) ?? "") + markdownAppendix(result));
}

/** The web app's "Copy for AI assistant" texts: issues, then AI readiness. */
export function toLlm(raw: CliResult): string {
  const result = scrub(raw);
  const parts = [buildLlmIssuesReport(snapshot(result))];
  const ai = buildAiReadinessReport(result.aiReadiness);
  if (ai) parts.push(ai);
  return cleanReport(parts.join("\n"));
}

/** The web app's standalone HTML report. */
export function toHtml(raw: CliResult): string {
  const result = scrub(raw);
  return cleanReport(buildHtmlReport(snapshot(result)) ?? "");
}

/**
 * Exit status 0: grade A or B, on a page the server actually served. An
 * error page (HTTP 4xx/5xx) is still analyzed and reported, as in the web
 * app, but it never counts as a pass.
 */
export function passes(result: CliResult): boolean {
  if (result.statusCode !== null && result.statusCode >= 400) return false;
  return result.score.grade === "A" || result.score.grade === "B";
}

/** The human-readable report. */
export function toTerminal(result: CliResult, c: Palette): string {
  const out: string[] = [];
  const line = (text = "") => out.push(text);
  const icon = (status: string) =>
    status === "pass" || status === "green" || status === "ok" || status === "optimal"
      ? `${c.green}✓${c.reset}`
      : status === "fail" || status === "red" || status === "blocker"
        ? `${c.red}✗${c.reset}`
        : status === "warning" || status === "warn" || status === "yellow" || status === "risk" || status === "acceptable"
          ? `${c.yellow}⚠${c.reset}`
          : status === "info"
            ? `${c.cyan}ℹ${c.reset}`
            : `${c.dim}○${c.reset}`;
  const tone = (grade: string) =>
    grade === "A" || grade === "B" ? c.green : grade === "C" ? c.yellow : c.red;

  const shown = result.finalUrl ?? result.url ?? "(HTML file)";
  line(`${c.bold}metapeek${c.reset} — ${c.cyan}${clean(shown)}${c.reset}`);
  if (result.mode === "html") {
    line(`  ${c.dim}Analyzed from a file — server signals (status, headers, robots.txt, sitemap) are not checked.${c.reset}`);
  }
  if (result.url && result.finalUrl && result.url !== result.finalUrl) {
    line(`  ${c.dim}Requested ${clean(result.url)} (${result.redirectChain.length} redirect${result.redirectChain.length === 1 ? "" : "s"})${c.reset}`);
  }
  if (result.renderedWithJs) line(`  ${c.dim}Tags read after JavaScript ran (headless Chromium).${c.reset}`);
  if (result.statusCode !== null && result.statusCode >= 400) {
    line(`  ${c.yellow}⚠ Target returned HTTP ${result.statusCode}: these results describe an error or bot-challenge page, not the real page.${c.reset}`);
  }
  line();

  const { score, diagnostics } = result;
  line(`  Score: ${c.bold}${score.overall}${c.reset}/100 (${tone(score.grade)}${score.grade}${c.reset})`);
  if (score.gated && score.gateReason) line(`  ${c.red}${score.gateReason}${c.reset}`);
  line();

  const rows: Array<[keyof MetaScore["categories"], Exclude<keyof Diagnostics, "overall">]> = [
    ["title", "title"],
    ["description", "description"],
    ["openGraph", "ogTags"],
    ["ogImage", "ogImage"],
    ["twitterCard", "twitterCard"],
    ["canonical", "canonical"],
    ["robots", "robots"],
  ];
  for (const [key, diagKey] of rows) {
    const cat = score.categories[key];
    const diag = diagnostics[diagKey];
    line(`  ${icon(cat.status)} ${cat.name.padEnd(17)} ${String(cat.score).padStart(3)}  ${c.dim}${clean(diag.message)}${c.reset}`);
    if (diag.suggestion) line(`      ${c.cyan}→${c.reset} ${clean(diag.suggestion, 700)}`);
  }
  line();

  if (result.image) {
    const img = result.image;
    const size = img.width ? `${img.width}×${img.height}${img.format ? ` ${img.format}` : ""}` : "size not read";
    line(`  ${c.bold}og:image${c.reset} ${c.dim}${clean(img.url, 120)}${c.reset}`);
    line(`    ${img.reachable ? "reachable" : "NOT reachable"}${img.contentType ? `, ${clean(img.contentType, 60)}` : ""}, ${size}`);
    if (img.platforms) {
      line(`    ${img.platforms.map((p) => `${icon(p.status)} ${p.name}`).join("  ")}`);
    }
    line();
  }

  if (result.indexability) {
    const idx = result.indexability;
    const idxTone = idx.verdict === "indexable" ? c.green : idx.verdict === "at-risk" ? c.yellow : c.red;
    line(`  ${c.bold}Indexability:${c.reset} ${idxTone}${idx.verdict}${c.reset} — ${clean(idx.summary, 600)}`);
    for (const s of idx.signals) {
      line(`  ${icon(s.status)} ${s.label.padEnd(20)} ${c.dim}${clean(s.message)}${c.reset}`);
    }
    line();
  }

  const { summary, checks } = result.seoInsights;
  line(`  ${c.bold}SEO insights${c.reset} ${c.dim}(advisory, not scored)${c.reset}: ${summary.pass} pass · ${summary.info} info · ${summary.warn} warn · ${summary.na} n/a`);
  for (const check of checks) {
    line(`  ${icon(check.status)} ${clean(check.label, 60)} ${c.dim}— ${clean(check.message, 600)}${c.reset}`);
    if (check.status === "warn" && check.suggestion) {
      line(`      ${c.cyan}→${c.reset} ${clean(check.suggestion, 600)}`);
    }
  }
  line();

  if (result.aiReadiness) {
    const ai = result.aiReadiness;
    const aiTone = ai.verdict === "ready" ? c.green : ai.verdict === "partial" ? c.yellow : c.red;
    line(`  ${c.bold}AI readiness:${c.reset} ${aiTone}${ai.verdict}${c.reset} ${c.dim}(not scored)${c.reset}`);
    for (const check of ai.checks) {
      line(`  ${icon(check.status)} ${check.label.padEnd(26)} ${c.dim}${clean(check.message)}${c.reset}`);
      if ((check.status === "fail" || check.status === "warn") && check.suggestion) {
        line(`      ${c.cyan}→${c.reset} ${clean(check.suggestion, 600)}`);
      }
    }
    line();
  }

  const m = result.meta;
  const meta: Array<[string, string | undefined]> = [
    ["title", m.title],
    ["description", m.description],
    ["canonical", m.canonical],
    ["robots", m.robots],
    ["html lang", m.htmlLang],
    ["viewport", m.viewport],
    ["author", m.author],
    ["generator", m.generator],
    ["theme-color", m.themeColor],
    ["favicon", m.favicon],
    ["og:title", m.og.title],
    ["og:description", m.og.description],
    ["og:image", m.og.image],
    ["og:image:alt", m.og.imageAlt],
    ["og:url", m.og.url],
    ["og:type", m.og.type],
    ["og:site_name", m.og.siteName],
    ["og:locale", m.og.locale],
    ["twitter:card", m.twitter.card],
    ["twitter:site", m.twitter.site],
    ["twitter:creator", m.twitter.creator],
    ["twitter:title", m.twitter.title],
    ["twitter:description", m.twitter.description],
    ["twitter:image", m.twitter.image],
    ["twitter:image:alt", m.twitter.imageAlt],
    ["article:published", m.article.publishedTime],
    ["article:modified", m.article.modifiedTime],
    ["apple-touch-icon", m.apple.touchIcon],
  ];
  line(`  ${c.bold}Metadata${c.reset}`);
  for (const [label, value] of meta) {
    if (value) line(`  ${c.dim}${label.padEnd(20)}${c.reset} ${clean(value, 110)}`);
  }
  if (m.structuredData.length) {
    const types = m.structuredData
      .flatMap((item) => {
        const graph = item["@graph"];
        const nodes = Array.isArray(graph) ? (graph as Array<Record<string, unknown>>) : [item];
        return nodes.map((node) => node["@type"]);
      })
      .filter((t) => typeof t === "string")
      .slice(0, 12);
    line(`  ${c.dim}${"structured data".padEnd(20)}${c.reset} ${m.structuredData.length} JSON-LD block(s)${types.length ? `: ${clean(types.join(", "), 110)}` : ""}`);
  }
  line();

  if (result.spaHint) {
    line(`  ${c.yellow}⚠ This page may build its tags with JavaScript. Re-run with --render to read them after the page's scripts have run.${c.reset}`);
    line();
  }

  const issues = score.totalIssues;
  line(`  ${issues === 0 ? c.green : c.yellow}${issues} issue${issues === 1 ? "" : "s"} found${c.reset} ${c.dim}· analyzed in ${result.timing}ms${c.reset}`);
  line(
    passes(result)
      ? `  ${c.green}✓ Pass (exit 0) — grade ${score.grade}${c.reset}`
      : `  ${c.red}✗ Fail (exit 1) — ${result.statusCode !== null && result.statusCode >= 400 ? `HTTP ${result.statusCode}` : `grade ${score.grade}`}${c.reset}`,
  );
  line();
  return out.join("\n");
}
