/**
 * @fileoverview The CLI's analysis, written as the web page's own sequence
 * (app/pages/index.vue): fetch through the proxy code, keep the `<head>`,
 * parse, score, then the site-level checks. Every step calls the module the
 * web app calls — nothing here decides a verdict of its own.
 *
 * @module cli/analyze
 */

import { allowHttpTargets, validateUrl } from "../../../server/utils/proxy";
import { fetchWithRedirects } from "../../../server/utils/fetcher";
import { fetchSiteFiles, type SiteFiles } from "../../../server/utils/site-files";
import { extractHead, extractBodySnippet } from "../../../shared/html-extract.mjs";
import { parseMetaTags } from "../../../shared/parser";
import { generateDiagnostics } from "../../../shared/diagnostics";
import { computeScore } from "../../../shared/score";
import { assessAiReadiness } from "../../../shared/ai-readiness";
import { assessSeoInsights, type SeoInsightsOptions } from "../../../shared/seo-insights";
import { diffRenderedTags, type RenderDifference } from "../../../shared/render-diff";
import type { IndexabilityResult } from "../../../shared/indexability";
import type {
  MetaTags,
  Diagnostics,
  MetaScore,
  AiReadinessResult,
  SeoInsightCheck,
  SitemapCheckResult,
} from "../../../shared/types";
import { extractHeadSection } from "../../../app/utils/exporters";
import { normalizeUrlInput } from "../../../app/utils/urlInput";
import { analyzeImage, type CliImageAnalysis } from "./image";
import { renderWithJs } from "./render";
import { CliError, messageOf } from "./errors";

// NODE_ENV=production (common in CI) made the CLI refuse http:// pages.
allowHttpTargets();

export interface AnalyzeOptions {
  /** Fetch robots.txt, llms.txt and the sitemap (the web app always does). */
  siteChecks: boolean;
  /** Also render the page with JavaScript and compare (the web app's button). */
  render: boolean;
}

/** One analysis, in the field names /api/analyze uses. */
export interface CliResult {
  ok: true;
  cliVersion: string;
  /** `url`: fetched. `html`: read from a file (the web app's paste mode). */
  mode: "url" | "html";
  url: string | null;
  finalUrl: string | null;
  statusCode: number | null;
  redirectChain: Array<{ status: number; from: string; to: string }>;
  xRobotsTag: string | null;
  analyzedAt: string;
  timing: number;
  /** True when the tags below come from the JavaScript-rendered page. */
  renderedWithJs: boolean;
  /** True when the web app would suggest rendering with JavaScript. */
  spaHint: boolean;
  meta: MetaTags;
  image: CliImageAnalysis | null;
  diagnostics: Diagnostics;
  score: MetaScore;
  aiReadiness: AiReadinessResult | null;
  indexability: IndexabilityResult | null;
  seoInsights: {
    checks: readonly SeoInsightCheck[];
    summary: { pass: number; info: number; warn: number; na: number };
  };
  sitemap: SitemapCheckResult | null;
  renderDiff: RenderDifference[] | null;
  /** The HTML that was parsed (the web app's "raw head" view); not in JSON output. */
  sourceHtml: string;
}

/**
 * Resolves a possibly relative URL the way the web page does before handing
 * it to the image panel: http(s) results only.
 */
function resolveUrl(relative: string | undefined, base: string | undefined): string | undefined {
  if (!relative) return undefined;
  try {
    const resolved = base ? new URL(relative, base) : new URL(relative);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return undefined;
    return resolved.href;
  } catch {
    return undefined;
  }
}

/** Where the page's relative URLs resolve from: where it actually lives. */
function pageBaseUrl(finalUrl: string | undefined, tags: MetaTags): string | undefined {
  for (const candidate of [finalUrl, tags.og.url, tags.canonical]) {
    if (candidate && /^https?:\/\//i.test(candidate)) return candidate;
  }
  return undefined;
}

/** Adds the https:// a bare domain needs, as the web app's URL box does. */
export function normalizeUrl(raw: string): string {
  return normalizeUrlInput(raw).url;
}

async function loadSiteFiles(pageUrl: string): Promise<SiteFiles | null> {
  try {
    const validation = await validateUrl(pageUrl);
    if (!validation.ok) return null;
    return await fetchSiteFiles(pageUrl, validation.resolvedAddresses!);
  } catch {
    return null;
  }
}

/**
 * Analyzes a live URL: the web app's "Fetch URL" mode.
 *
 * @throws CliError when the URL is refused or cannot be fetched
 */
export async function analyzeUrl(
  inputUrl: string,
  options: AnalyzeOptions,
  cliVersion: string,
): Promise<CliResult> {
  const startedAt = Date.now();
  const url = normalizeUrl(inputUrl);

  const validation = await validateUrl(url);
  if (!validation.ok) throw new CliError(validation.reason || "Invalid URL");

  let fetched;
  try {
    fetched = await fetchWithRedirects(url, validation.resolvedAddresses!);
  } catch (error) {
    throw new CliError(messageOf(error));
  }

  // The web app parses the proxy's response: the <head>, scripts removed.
  const head = extractHead(fetched.html);
  if (!head) {
    throw new CliError(
      `No <head> found in the response from ${fetched.finalUrl} (HTTP ${fetched.statusCode}).`,
    );
  }
  const bodySnippet = extractBodySnippet(fetched.html);
  const plainTags = parseMetaTags(head);
  const plainUrl = fetched.finalUrl || url;

  const hasTitle = !!(plainTags.title || plainTags.og.title);
  const hasDescription = !!(plainTags.description || plainTags.og.description);
  const hasOgTags = !!(plainTags.og.title || plainTags.og.description || plainTags.og.image);
  const bodyLooksLikeSpa = bodySnippet.length < 100;
  const spaHint =
    (!hasTitle && !hasDescription) || (!hasOgTags && bodyLooksLikeSpa) || !hasOgTags;

  const pageContext: SeoInsightsOptions = {
    pageUrl: plainUrl,
    statusCode: fetched.statusCode,
    redirectChain: fetched.redirectChain,
    xRobotsTag: fetched.xRobotsTag ?? null,
  };

  let tags = plainTags;
  let pageUrl = plainUrl;
  let sourceHtml = head;
  let renderDiff: RenderDifference[] | null = null;
  if (options.render) {
    const rendered = await renderWithJs(url);
    tags = parseMetaTags(rendered.head);
    pageUrl = rendered.finalUrl || url;
    sourceHtml = rendered.head;
    renderDiff = diffRenderedTags(plainTags, tags);
  }

  const imageUrl = resolveUrl(tags.og.image, pageBaseUrl(pageUrl, tags));
  const [image, siteFiles] = await Promise.all([
    imageUrl ? analyzeImage(imageUrl) : Promise.resolve(undefined),
    options.siteChecks ? loadSiteFiles(pageUrl) : Promise.resolve(null),
  ]);

  const diagnostics = generateDiagnostics(tags, image);
  const score = computeScore(diagnostics);

  // robots.txt and llms.txt belong to the origin the page finally lives on.
  // When the lookup itself fails the web app still runs the HTML-only checks.
  const aiReadiness = options.siteChecks
    ? assessAiReadiness(tags, {
        robotsTxt: siteFiles?.robotsTxt ?? null,
        llmsTxt: siteFiles?.llmsTxt ?? null,
        ardJson: siteFiles?.ardJson ?? null,
      })
    : null;

  const seo = assessSeoInsights(tags, {
    urlMode: true,
    ...pageContext,
    pageUrl,
    ...(renderDiff ? { renderDiff } : {}),
    // undefined = not looked up; null = looked up, nothing usable came back.
    ...(siteFiles ? { robotsTxt: siteFiles.robotsTxt, sitemap: siteFiles.sitemap ?? null } : { sitemap: null }),
  });

  return {
    ok: true,
    cliVersion,
    mode: "url",
    url,
    finalUrl: pageUrl,
    statusCode: fetched.statusCode,
    redirectChain: fetched.redirectChain,
    xRobotsTag: fetched.xRobotsTag ?? null,
    analyzedAt: new Date().toISOString(),
    timing: Date.now() - startedAt,
    renderedWithJs: options.render,
    spaHint: spaHint && !options.render,
    meta: tags,
    image: image ?? null,
    diagnostics,
    score,
    aiReadiness,
    indexability: seo.indexability ?? null,
    seoInsights: { checks: seo.checks, summary: seo.summary },
    sitemap: siteFiles?.sitemap ?? null,
    renderDiff,
    sourceHtml,
  };
}

/**
 * Analyzes HTML that is already in hand: the web app's "Paste HTML" mode.
 * Nothing about the server is known, so the checks that need a response
 * (status, headers, robots.txt, sitemap) report "not checked", exactly as
 * they do for pasted HTML.
 *
 * @param html - The document (or just its head)
 * @param label - Optional URL shown in the report; it is not fetched
 */
export async function analyzeHtml(
  html: string,
  label: string | null,
  options: Pick<AnalyzeOptions, "siteChecks">,
  cliVersion: string,
): Promise<CliResult> {
  const startedAt = Date.now();
  const tags = parseMetaTags(html);

  const imageUrl = resolveUrl(tags.og.image, pageBaseUrl(undefined, tags));
  const image = imageUrl ? await analyzeImage(imageUrl) : undefined;

  const diagnostics = generateDiagnostics(tags, image);
  const score = computeScore(diagnostics);
  const aiReadiness = options.siteChecks
    ? assessAiReadiness(tags, { pasteMode: true })
    : null;
  const seo = assessSeoInsights(tags, {});

  return {
    ok: true,
    cliVersion,
    mode: "html",
    url: label,
    finalUrl: null,
    statusCode: null,
    redirectChain: [],
    xRobotsTag: null,
    analyzedAt: new Date().toISOString(),
    timing: Date.now() - startedAt,
    renderedWithJs: false,
    spaHint: false,
    meta: tags,
    image: image ?? null,
    diagnostics,
    score,
    aiReadiness,
    indexability: seo.indexability ?? null,
    seoInsights: { checks: seo.checks, summary: seo.summary },
    sitemap: null,
    renderDiff: null,
    sourceHtml: extractHeadSection(html),
  };
}
