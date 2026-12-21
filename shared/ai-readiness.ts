/**
 * @fileoverview Core AI readiness assessment logic. Evaluates 10 checks to
 * determine how well a page is prepared for AI crawlers and LLM consumption.
 * Isomorphic — no browser or framework dependencies.
 *
 * @module shared/ai-readiness
 */

import type { MetaTags, AiReadinessCheck, AiReadinessResult } from "./types";

/**
 * Known AI bot user-agent names used by major LLM providers.
 */
export const AI_BOTS = [
  "GPTBot",
  "ChatGPT-User",
  "Google-Extended",
  "Anthropic-AI",
  "ClaudeBot",
  "CCBot",
  "PerplexityBot",
  "Bytespider",
] as const;

/* -------------------------------------------------------------------------- */
/*  Helpers                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Parses a robots.txt string and determines whether a specific bot is blocked.
 *
 * Looks for a User-agent section matching `botName` (or `*`) that contains
 * `Disallow: /` — meaning the entire site is disallowed.
 *
 * @param robotsTxt - Raw robots.txt content
 * @param botName  - The bot user-agent name to check
 * @returns `true` if the bot is blocked
 */
function isBotBlocked(robotsTxt: string, botName: string): boolean {
  const lines = robotsTxt.split(/\r?\n/);
  let currentGroupMatches = false;
  let inAgentLines = true;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;

    const agentMatch = trimmed.match(/^user-agent:\s*(.+)$/i);
    if (agentMatch) {
      if (!inAgentLines) {
        // Starting a new group
        currentGroupMatches = false;
        inAgentLines = true;
      }
      const agent = agentMatch[1]!.trim().toLowerCase();
      if (agent === "*" || agent === botName.toLowerCase()) {
        currentGroupMatches = true;
      }
      continue;
    }

    inAgentLines = false;
    const disallowMatch = trimmed.match(/^disallow:\s*(.*)$/i);
    if (disallowMatch && currentGroupMatches) {
      const path = disallowMatch[1]!.trim();
      if (path === "/") return true;
    }
  }

  return false;
}

/** How deep an @graph inside an @graph is followed, and how many nodes are read in all. */
const JSON_LD_MAX_DEPTH = 4;
const JSON_LD_MAX_NODES = 200;

/**
 * Extracts a value from JSON-LD structured data objects: the first node that
 * has `key`, reading each block's own properties and then the nodes of its
 * `@graph` (the wrapper Yoast SEO and many site generators emit, where the
 * dates and the author are on the nodes, not on the block). Bounded, since the
 * data comes from the page under inspection.
 */
function getJsonLdValue(
  structuredData: Array<Record<string, unknown>>,
  key: string,
): unknown {
  let read = 0;
  const visit = (node: unknown, depth: number): unknown => {
    if (
      depth > JSON_LD_MAX_DEPTH ||
      read >= JSON_LD_MAX_NODES ||
      typeof node !== "object" ||
      node === null ||
      Array.isArray(node)
    ) {
      return undefined;
    }
    read++;
    const item = node as Record<string, unknown>;
    if (item[key] !== undefined) return item[key];
    const graph = item["@graph"];
    if (Array.isArray(graph)) {
      for (const child of graph) {
        const found = visit(child, depth + 1);
        if (found !== undefined) return found;
      }
    }
    return undefined;
  };
  for (const item of structuredData) {
    const found = visit(item, 0);
    if (found !== undefined) return found;
  }
  return undefined;
}

/* -------------------------------------------------------------------------- */
/*  Individual checks                                                          */
/* -------------------------------------------------------------------------- */

function checkJsonLd(tags: MetaTags): AiReadinessCheck {
  const id = "json-ld";
  const label = "JSON-LD Structured Data";
  const detail =
    tags.structuredData.length > 0
      ? JSON.stringify(tags.structuredData, null, 2)
      : undefined;

  if (tags.structuredData.length === 0) {
    return {
      id,
      label,
      status: "fail",
      message: "No JSON-LD structured data found.",
      suggestion:
        "Add a <script type=\"application/ld+json\"> block with Schema.org markup (e.g. Article, WebPage).",
    };
  }

  const hasType = tags.structuredData.some((item) => {
    if (item["@type"] !== undefined) return true;
    // Check @graph wrapper (common in WordPress/Yoast SEO)
    if (Array.isArray(item["@graph"])) {
      return (item["@graph"] as Array<Record<string, unknown>>).some(
        (g) => g["@type"] !== undefined,
      );
    }
    return false;
  });

  if (!hasType) {
    return {
      id,
      label,
      status: "warn",
      message: "JSON-LD present but missing @type.",
      detail,
      suggestion:
        "Add an @type property (e.g. \"Article\", \"WebPage\") so AI systems can identify the content type.",
    };
  }

  return {
    id,
    label,
    status: "pass",
    message: "JSON-LD with @type found.",
    detail,
  };
}

function checkAuthorship(tags: MetaTags): AiReadinessCheck {
  const id = "authorship";
  const label = "Authorship";

  // Check meta author tag
  if (tags.author) {
    return {
      id,
      label,
      status: "pass",
      message: "Author found in meta tags.",
      detail: `<meta name="author" content="${tags.author}">`,
    };
  }

  // Check article:author
  if (tags.article.author) {
    return {
      id,
      label,
      status: "pass",
      message: "Author found in article:author.",
      detail: `<meta property="article:author" content="${tags.article.author}">`,
    };
  }

  // Check JSON-LD for author
  const jsonLdAuthor = getJsonLdValue(tags.structuredData, "author");
  if (jsonLdAuthor) {
    return {
      id,
      label,
      status: "pass",
      message: "Author found in JSON-LD structured data.",
      detail: JSON.stringify({ author: jsonLdAuthor }, null, 2),
    };
  }

  return {
    id,
    label,
    status: "fail",
    message: "No authorship information found.",
    suggestion:
      "Add <meta name=\"author\" content=\"...\"> or include author in JSON-LD to help AI attribute content.",
  };
}

function checkFreshness(tags: MetaTags): AiReadinessCheck {
  const id = "freshness";
  const label = "Content Freshness";

  // Gather all available date signals
  const publishedDate =
    tags.article.publishedTime ||
    (getJsonLdValue(tags.structuredData, "datePublished") as
      | string
      | undefined);

  const modifiedDate =
    tags.article.modifiedTime ||
    tags.og.updatedTime ||
    (getJsonLdValue(tags.structuredData, "dateModified") as
      | string
      | undefined);

  const hasPublished = !!publishedDate;
  const hasModified = !!modifiedDate;

  // Build detail showing all found date signals
  const dateLines: string[] = [];
  if (tags.article.publishedTime) dateLines.push(`article:published_time = "${tags.article.publishedTime}"`);
  if (tags.article.modifiedTime) dateLines.push(`article:modified_time  = "${tags.article.modifiedTime}"`);
  if (tags.og.updatedTime) dateLines.push(`og:updated_time        = "${tags.og.updatedTime}"`);
  const jsonLdPub = getJsonLdValue(tags.structuredData, "datePublished") as string | undefined;
  const jsonLdMod = getJsonLdValue(tags.structuredData, "dateModified") as string | undefined;
  if (jsonLdPub) dateLines.push(`JSON-LD datePublished  = "${jsonLdPub}"`);
  if (jsonLdMod) dateLines.push(`JSON-LD dateModified   = "${jsonLdMod}"`);
  const detail = dateLines.length > 0 ? dateLines.join("\n") : undefined;

  if (hasPublished && hasModified) {
    return {
      id,
      label,
      status: "pass",
      message: "Both published and modified dates found.",
      detail,
    };
  }

  if (hasPublished || hasModified) {
    return {
      id,
      label,
      status: "warn",
      message: hasPublished
        ? "Published date found but no modified date."
        : "Modified date found but no published date.",
      detail,
      suggestion:
        "Add both datePublished and dateModified to help AI assess content freshness.",
    };
  }

  return {
    id,
    label,
    status: "fail",
    message: "No published or modified date found.",
    suggestion:
      "Add article:published_time / article:modified_time or datePublished / dateModified in JSON-LD.",
  };
}

function checkCanonical(tags: MetaTags): AiReadinessCheck {
  const id = "canonical";
  const label = "Canonical URL";

  if (tags.canonical) {
    return {
      id,
      label,
      status: "pass",
      message: "Canonical URL present.",
      detail: `<link rel="canonical" href="${tags.canonical}">`,
    };
  }

  return {
    id,
    label,
    status: "fail",
    message: "Canonical URL missing.",
    suggestion:
      "Add <link rel=\"canonical\" href=\"...\"> so AI systems reference the correct URL.",
  };
}

/** A well-formed BCP 47 language tag: "en", "en-US", "zh-Hant-TW". */
const BCP47_TAG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/;

function checkLanguage(tags: MetaTags): AiReadinessCheck {
  const id = "language";
  const label = "Language Declaration";

  if (tags.htmlLang || tags.language) {
    // These strings are copied verbatim into the "Copy for AI assistant"
    // handoff. A lang attribute is attacker-controlled free text, so only a
    // well-formed BCP 47 tag is ever echoed — anything else could smuggle
    // instructions into the prompt the user pastes into an LLM.
    const lang =
      tags.htmlLang && BCP47_TAG.test(tags.htmlLang) ? tags.htmlLang : null;
    if (tags.htmlLang && !lang) {
      return {
        id,
        label,
        status: "warn",
        message: "The html lang attribute is present but is not a valid language tag.",
        suggestion: 'Use a BCP 47 language tag, e.g. <html lang="en"> or <html lang="en-US">.',
      };
    }
    return {
      id,
      label,
      status: "pass",
      message: lang
        ? `Language declared via html lang="${lang}".`
        : "Language declared via meta tag.",
      detail: lang ? `<html lang="${lang}">` : '<meta name="language">',
    };
  }

  return {
    id,
    label,
    status: "fail",
    message: "No language declaration found.",
    suggestion:
      "Add lang attribute to the <html> tag (e.g. <html lang=\"en\">) so AI systems know the content language.",
  };
}

function checkDescriptionQuality(tags: MetaTags): AiReadinessCheck {
  const id = "description-quality";
  const label = "Description Quality";

  const description = tags.description || tags.og.description;

  if (!description) {
    return {
      id,
      label,
      status: "fail",
      message: "No meta description found.",
      suggestion:
        "Add a meta description of at least 80 characters to give AI systems a clear page summary.",
    };
  }

  const source = tags.description ? "name=\"description\"" : "property=\"og:description\"";
  const detail = `<meta ${source} content="${description}">`;

  if (description.length >= 80) {
    return {
      id,
      label,
      status: "pass",
      message: `Description is ${description.length} characters.`,
      detail,
    };
  }

  if (description.length >= 50) {
    return {
      id,
      label,
      status: "warn",
      message: `Description is only ${description.length} characters.`,
      detail,
      suggestion:
        "Aim for at least 80 characters to give AI systems enough context to summarize the page.",
    };
  }

  return {
    id,
    label,
    status: "fail",
    message: `Description is too short (${description.length} characters).`,
    detail,
    suggestion:
      "Expand the description to at least 80 characters for meaningful AI summarization.",
  };
}

function checkAiCrawlDirectives(tags: MetaTags): AiReadinessCheck {
  const id = "ai-crawl-directives";
  const label = "AI Crawl Directives";

  const robots = (tags.robots ?? "").toLowerCase();
  const detail = tags.robots
    ? `<meta name="robots" content="${tags.robots}">`
    : undefined;

  if (robots.includes("noai") || robots.includes("noimageai")) {
    const directives: string[] = [];
    if (robots.includes("noai")) directives.push("noai");
    if (robots.includes("noimageai")) directives.push("noimageai");

    return {
      id,
      label,
      status: "fail",
      message: `Robots meta contains ${directives.join(", ")}.`,
      detail,
      suggestion:
        "These directives block AI systems from using your content. Remove them if you want AI visibility.",
    };
  }

  return {
    id,
    label,
    status: "pass",
    message: "No AI-blocking directives found in robots meta.",
    detail,
  };
}

function checkRobotsTxt(robotsTxt: string | null): AiReadinessCheck {
  const id = "robots-txt";
  const label = "robots.txt AI Bot Access";

  if (robotsTxt === null) {
    return {
      id,
      label,
      status: "na",
      message: "robots.txt not available.",
    };
  }

  const detail = robotsTxt.trim() || undefined;
  const blocked = AI_BOTS.filter((bot) => isBotBlocked(robotsTxt, bot));

  if (blocked.length === 0) {
    return {
      id,
      label,
      status: "pass",
      message: "No AI bots blocked in robots.txt.",
      detail,
    };
  }

  if (blocked.length === AI_BOTS.length) {
    return {
      id,
      label,
      status: "fail",
      message: `All ${AI_BOTS.length} AI bots are blocked in robots.txt.`,
      detail,
      suggestion:
        "Remove Disallow rules for AI bots if you want your content to appear in AI-generated answers.",
    };
  }

  return {
    id,
    label,
    status: "warn",
    message: `${blocked.length} of ${AI_BOTS.length} AI bots blocked: ${blocked.join(", ")}.`,
    detail,
    suggestion:
      "Some AI crawlers are blocked. Review your robots.txt if you want broader AI coverage.",
  };
}

/**
 * True when any line of `text` matches `pattern`, which is anchored with `^`
 * and has no `m` flag.
 *
 * The line patterns used to carry the `m` flag and run over the whole file.
 * With `m`, `^` also matches after U+2028 and U+2029, and the patterns'
 * leading "any spaces" also consumes those two characters: a run of them is
 * a line start at every position, each one scanning the rest. A 100 KB
 * llms.txt of U+2028 held the browser tab for 2.5 s. Tested a line at a
 * time, a pattern starts once per line and the cost is linear. The lines are
 * the ones `m` saw, so the answers are the same.
 */
function anyLine(text: string, pattern: RegExp): boolean {
  for (const line of text.split(/\r\n|[\r\n\u2028\u2029]/)) {
    if (pattern.test(line)) return true;
  }
  return false;
}

/** An HTML document where a Markdown file should be. */
const LLMS_HTML_DOCUMENT_RE = /^\s*<(!doctype\s+html|html)\b/i;
/** A line that is an H1: "# Title", not "## Title" and not "#tag". */
const LLMS_H1_RE = /^[^\S\r\n]*#[^\S\r\n]+.+/;
/** A Markdown link, "[text](target)", on one line. */
const LLMS_LINK_RE = /\[[^[\]\r\n]{1,2048}\]\([^)\r\n]{1,2048}\)/;
const LLMS_MIN_LENGTH = 50;
/** "#Title": an H1 written without the space Markdown needs. */
const LLMS_UNSPACED_H1_RE = /^[^\S\r\n]*#[^#\s]/;
/** "## Section" or deeper. */
const LLMS_SUBHEADING_RE = /^[^\S\r\n]*#{2,6}[^\S\r\n]+\S/;
const LLMS_BARE_URL_RE = /https?:\/\/[^\s<>()[\]]+/g;

function checkLlmsTxt(llmsTxt: string | null): AiReadinessCheck {
  const id = "llms-txt";
  const label = "llms.txt";

  if (llmsTxt === null || llmsTxt.trim() === "") {
    return {
      id,
      label,
      status: "fail",
      message: llmsTxt === null ? "No llms.txt found." : "llms.txt is empty.",
      suggestion:
        "Add a /llms.txt file describing your site for LLM consumption. See llmstxt.org for the specification.",
    };
  }

  const detail = llmsTxt.trim();

  // A server that answers every unknown path with its app shell, or a bot
  // challenge page, is not an llms.txt.
  if (LLMS_HTML_DOCUMENT_RE.test(llmsTxt)) {
    return {
      id,
      label,
      status: "fail",
      message: "/llms.txt returned an HTML page, not an llms.txt file.",
      suggestion:
        "The server answered /llms.txt with HTML: a fallback page for a missing file, or a bot-protection challenge. Serve a Markdown file there. See llmstxt.org for the specification.",
      detail,
    };
  }

  // The same three tests, with the same patterns, as Lighthouse's Agentic
  // Browsing "llms-txt" audit, so a file that is green here is green there.
  // Each fix says what to add, from what the file already has. It reports
  // counts and never quotes the file: `suggestion` is MetaPeek's own text, and
  // a stranger's llms.txt must not be able to put words in it.
  const problems: string[] = [];
  const fixes: string[] = [];
  if (!anyLine(llmsTxt, LLMS_H1_RE)) {
    problems.push("no H1 heading");
    if (anyLine(llmsTxt, LLMS_UNSPACED_H1_RE)) {
      fixes.push('Put a space after the "#" of the title line ("# Site name", not "#Site name").');
    } else if (anyLine(llmsTxt, LLMS_SUBHEADING_RE)) {
      fixes.push(
        'The file has "##" headings but no title. Add a first line with one "#": "# Your site name".',
      );
    } else {
      fixes.push('Add a first line that names the site: "# Your site name".');
    }
  }
  if (!LLMS_LINK_RE.test(llmsTxt)) {
    problems.push("no Markdown links");
    const bareUrls = llmsTxt.match(LLMS_BARE_URL_RE)?.length ?? 0;
    if (bareUrls > 0) {
      fixes.push(
        `The file has ${bareUrls} plain-text URL${bareUrls === 1 ? "" : "s"}, and a plain URL does not count as a link. Rewrite each as a Markdown link: "- About: https://example.com/about" becomes "- [About](https://example.com/about)".`,
      );
    } else {
      fixes.push(
        'Add a list of links to your key pages under a "##" heading, one per line: "- [About](https://example.com/about): what the page covers".',
      );
    }
  }
  if (llmsTxt.length < LLMS_MIN_LENGTH) {
    problems.push(`very short (${llmsTxt.length} characters)`);
    fixes.push(
      'Add a one-paragraph summary of the site under the title (a line starting with ">") and links to its key pages.',
    );
  }

  if (problems.length > 0) {
    return {
      id,
      label,
      status: "warn",
      message: `llms.txt found, but it does not follow the llmstxt.org format: ${problems.join(", ")}.`,
      suggestion: `To fix: ${fixes.join(" ")} Lighthouse's Agentic Browsing audit fails an llms.txt for the same reasons; the format is described at llmstxt.org.`,
      detail,
    };
  }

  return {
    id,
    label,
    status: "pass",
    message: "llms.txt found, with an H1 and Markdown links.",
    detail,
  };
}

/** `Agentmap: <url>` in robots.txt: the site says it has an ARD manifest. */
const ARD_AGENTMAP_RE = /^\s*Agentmap:\s*\S+/i;
/** How much of a manifest is shown as the check's source data. */
const ARD_DETAIL_MAX = 2000;

/**
 * Agentic Resource Discovery: a JSON catalog at /.well-known/ard.json that
 * tells AI agents what a site offers them. A proposed standard, audited by
 * Lighthouse's Agentic Browsing category as "ard-schema".
 *
 * Having none is not a fault: the check is `na`, as it is in Lighthouse, and
 * does not count toward the verdict. A site that publishes or advertises one
 * is held to it: a manifest that is missing, not JSON, or has no `entries`
 * array is a warning. Entries are counted, not validated — Lighthouse's
 * `ard-schema` audit does the full schema check.
 *
 * The messages are MetaPeek's own words; the manifest appears only in `detail`.
 */
function checkArd(ardJson: string | null, robotsTxt: string | null): AiReadinessCheck {
  const id = "ard-manifest";
  const label = "ARD Manifest (ard.json)";
  const advertised = robotsTxt !== null && anyLine(robotsTxt, ARD_AGENTMAP_RE);

  if (ardJson === null || ardJson.trim() === "") {
    if (advertised) {
      return {
        id,
        label,
        status: "warn",
        message:
          'robots.txt advertises an ARD manifest ("Agentmap:"), but none was found at /.well-known/ard.json.',
        suggestion:
          "Serve the manifest as JSON at /.well-known/ard.json on this site, or remove the Agentmap line. MetaPeek reads the well-known location only; a manifest hosted elsewhere is not fetched.",
      };
    }
    return {
      id,
      label,
      status: "na",
      message:
        "No ARD manifest at /.well-known/ard.json. This is optional: Agentic Resource Discovery is a proposed standard for listing what a site offers AI agents.",
    };
  }

  const trimmed = ardJson.trim();
  const detail =
    trimmed.length > ARD_DETAIL_MAX ? `${trimmed.slice(0, ARD_DETAIL_MAX)}\n… (truncated)` : trimmed;
  const broken = (message: string, suggestion: string): AiReadinessCheck => ({
    id,
    label,
    status: "warn",
    message,
    suggestion: `${suggestion} The format is described at agenticresourcediscovery.org/spec; Lighthouse's Agentic Browsing audit ("ard-schema") validates it in full.`,
    detail,
  });

  let data: unknown;
  try {
    data = JSON.parse(ardJson);
  } catch {
    return broken(
      "/.well-known/ard.json was found, but it is not valid JSON.",
      "Fix the JSON syntax (a trailing comma, a missing quote, or a truncated file are the usual causes).",
    );
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return broken(
      "/.well-known/ard.json was found, but its top level is not a JSON object.",
      'Wrap the catalog in an object with an "entries" array: { "specVersion": "…", "entries": [ … ] }.',
    );
  }
  const entriesValue = Object.hasOwn(data, "entries") ? (data as { entries: unknown }).entries : undefined;
  if (!Array.isArray(entriesValue)) {
    return broken(
      '/.well-known/ard.json was found, but it has no "entries" array.',
      'Add the required "entries" array listing the resources the site offers agents.',
    );
  }

  const count = entriesValue.length;
  const entries = `${count} ${count === 1 ? "entry" : "entries"}`;
  const specVersion = Object.hasOwn(data, "specVersion")
    ? (data as { specVersion: unknown }).specVersion
    : undefined;
  if (typeof specVersion !== "string") {
    return {
      id,
      label,
      status: "pass",
      message: `ARD manifest found with ${entries}. It has no "specVersion", which the specification recommends.`,
      suggestion: 'Add a "specVersion" string naming the version of the format the manifest follows.',
      detail,
    };
  }
  return { id, label, status: "pass", message: `ARD manifest found with ${entries}.`, detail };
}

/* -------------------------------------------------------------------------- */
/*  Verdict                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Computes the overall AI readiness verdict from check results.
 *
 * - **ready**: 0 fails and at most 1 warn
 * - **partial**: 1-2 fails or 2+ warns
 * - **not-ready**: 3+ fails
 *
 * Checks with status `na` are skipped.
 */
function computeVerdict(
  checks: AiReadinessCheck[],
): AiReadinessResult["verdict"] {
  const active = checks.filter((c) => c.status !== "na");
  const fails = active.filter((c) => c.status === "fail").length;
  const warns = active.filter((c) => c.status === "warn").length;

  if (fails >= 3) return "not-ready";
  if (fails >= 1 || warns >= 2) return "partial";
  return "ready";
}

/* -------------------------------------------------------------------------- */
/*  Public API                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Options for `assessAiReadiness`.
 */
export interface AiReadinessOptions {
  /** When true, robots.txt and llms.txt checks return 'na' (paste mode). */
  pasteMode?: boolean;
  /** Raw robots.txt content (null if unavailable). */
  robotsTxt?: string | null;
  /** Raw llms.txt content (null if unavailable). */
  llmsTxt?: string | null;
  /** Raw /.well-known/ard.json content (null if the site has none). */
  ardJson?: string | null;
}

/**
 * Runs all 10 AI readiness checks against the given meta tags and returns
 * a verdict with detailed per-check results.
 *
 * @param tags    - Parsed meta tags from parseMetaTags
 * @param options - Optional configuration for paste mode and external file contents
 * @returns AI readiness result with verdict and check details
 */
export function assessAiReadiness(
  tags: MetaTags,
  options?: AiReadinessOptions,
): AiReadinessResult {
  const pasteMode = options?.pasteMode ?? false;
  const robotsTxt = options?.robotsTxt ?? null;
  const llmsTxt = options?.llmsTxt ?? null;
  const ardJson = options?.ardJson ?? null;

  const checks: AiReadinessCheck[] = [
    checkJsonLd(tags),
    checkAuthorship(tags),
    checkFreshness(tags),
    checkCanonical(tags),
    checkLanguage(tags),
    checkDescriptionQuality(tags),
    checkAiCrawlDirectives(tags),
    pasteMode
      ? { id: "robots-txt", label: "robots.txt AI Bot Access", status: "na", message: "Not available in paste mode." }
      : checkRobotsTxt(robotsTxt),
    pasteMode
      ? { id: "llms-txt", label: "llms.txt", status: "na", message: "Not available in paste mode." }
      : checkLlmsTxt(llmsTxt),
    pasteMode
      ? { id: "ard-manifest", label: "ARD Manifest (ard.json)", status: "na", message: "Not available in paste mode." }
      : checkArd(ardJson, robotsTxt),
  ];

  const verdict = computeVerdict(checks);

  return { verdict, checks };
}
