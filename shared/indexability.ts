/**
 * @fileoverview Indexability verdict: can a search engine index this page,
 * and if not, what is stopping it? Combines the signals that each block
 * indexing on their own — HTTP status, robots meta, the X-Robots-Tag header,
 * robots.txt and the canonical link — into one answer with its reasons.
 *
 * Pure function; every input except the parsed tags is optional, so the same
 * code serves paste mode (HTML only) and URL mode (everything).
 *
 * @module shared/indexability
 */

import type { MetaTags } from "./types";
import { isPathAllowed } from "./robots-txt";
import { comparableUrl } from "./sitemap";

export interface IndexabilityInput {
  tags: MetaTags;
  /** The URL the page was finally served from. */
  pageUrl?: string;
  /** The target's HTTP status. */
  statusCode?: number;
  /** Value of the X-Robots-Tag response header, if any. */
  xRobotsTag?: string | null;
  /** robots.txt contents; null = the site has none; undefined = not checked. */
  robotsTxt?: string | null;
}

export interface IndexabilitySignal {
  id: "status" | "meta-robots" | "x-robots-tag" | "robots-txt" | "canonical";
  /** blocker: prevents indexing. risk: may. ok: clear. unknown: not checked. */
  status: "ok" | "risk" | "blocker" | "unknown";
  label: string;
  message: string;
}

export interface IndexabilityResult {
  verdict: "indexable" | "at-risk" | "blocked";
  summary: string;
  signals: readonly IndexabilitySignal[];
}

const NON_DIRECTIVE_PREFIXES = new Set([
  "unavailable_after",
  "max-snippet",
  "max-image-preview",
  "max-video-preview",
]);

/**
 * True when an X-Robots-Tag header forbids indexing for every crawler or for
 * Googlebot. Handles `noindex`, `none`, and agent-scoped forms such as
 * `googlebot: noindex, nofollow` or `otherbot: noindex` (which is ignored).
 */
export function headerBlocksIndexing(header: string): boolean {
  let scope: string | null = null;
  for (const part of header.toLowerCase().split(",")) {
    let token = part.trim();
    const colon = token.indexOf(":");
    if (colon !== -1) {
      const prefix = token.slice(0, colon).trim();
      if (NON_DIRECTIVE_PREFIXES.has(prefix)) continue;
      scope = prefix;
      token = token.slice(colon + 1).trim();
    }
    const applies = scope === null || scope === "googlebot";
    if (applies && (token === "noindex" || token === "none")) return true;
  }
  return false;
}

/** True when a robots meta value forbids indexing. */
function metaBlocksIndexing(content: string): boolean {
  return content
    .toLowerCase()
    .split(",")
    .some((d) => {
      const directive = d.trim();
      return directive === "noindex" || directive === "none";
    });
}

/**
 * @param input - Parsed tags plus whatever is known about the response
 */
export function assessIndexability(input: IndexabilityInput): IndexabilityResult {
  const { tags, pageUrl, statusCode, xRobotsTag, robotsTxt } = input;
  const signals: IndexabilitySignal[] = [];

  // 1. HTTP status
  if (statusCode === undefined) {
    signals.push({
      id: "status",
      status: "unknown",
      label: "HTTP status",
      message: "Not checked — analyze by URL to see the server's response.",
    });
  } else if (statusCode >= 200 && statusCode < 300) {
    signals.push({
      id: "status",
      status: "ok",
      label: "HTTP status",
      message: `The page answers ${statusCode}.`,
    });
  } else {
    signals.push({
      id: "status",
      status: "blocker",
      label: "HTTP status",
      message:
        statusCode >= 500
          ? `The page answers ${statusCode}. Server errors are not indexed, and repeated ones get a page dropped.`
          : statusCode === 401 || statusCode === 403
            ? `The page answers ${statusCode}. Either it requires a login or the site is refusing automated requests — search engines may get the same refusal.`
            : statusCode >= 400
              ? `The page answers ${statusCode}. Pages that return a client error are not indexed.`
              : `The page answers ${statusCode} without a usable redirect target.`,
    });
  }

  // 2. Robots meta
  const metaNoindex = !!tags.robots && metaBlocksIndexing(tags.robots);
  signals.push(
    metaNoindex
      ? {
          id: "meta-robots",
          status: "blocker",
          label: "Robots meta tag",
          message: `<meta name="robots" content="${tags.robots}"> tells search engines not to index this page.`,
        }
      : {
          id: "meta-robots",
          status: "ok",
          label: "Robots meta tag",
          message: tags.robots
            ? `"${tags.robots}" allows indexing.`
            : "None present — indexing is allowed by default.",
        },
  );

  // 3. X-Robots-Tag header
  if (xRobotsTag === undefined) {
    signals.push({
      id: "x-robots-tag",
      status: "unknown",
      label: "X-Robots-Tag header",
      message: "Not checked — response headers are only available when analyzing by URL.",
    });
  } else if (xRobotsTag && headerBlocksIndexing(xRobotsTag)) {
    signals.push({
      id: "x-robots-tag",
      status: "blocker",
      label: "X-Robots-Tag header",
      message: `The server sends "X-Robots-Tag: ${xRobotsTag}", which forbids indexing. This header is set in server or CDN configuration, not in the page.`,
    });
  } else {
    signals.push({
      id: "x-robots-tag",
      status: "ok",
      label: "X-Robots-Tag header",
      message: xRobotsTag ? `"${xRobotsTag}" allows indexing.` : "Not sent.",
    });
  }

  // 4. robots.txt
  let crawlBlocked = false;
  if (robotsTxt === undefined || !pageUrl) {
    signals.push({
      id: "robots-txt",
      status: "unknown",
      label: "robots.txt",
      message: "Not checked.",
    });
  } else if (robotsTxt === null) {
    signals.push({
      id: "robots-txt",
      status: "ok",
      label: "robots.txt",
      message: "The site has no readable robots.txt, so nothing is disallowed.",
    });
  } else {
    let path = "/";
    try {
      const u = new URL(pageUrl);
      path = u.pathname + u.search;
    } catch {
      // keep "/"
    }
    const verdict = isPathAllowed(robotsTxt, "Googlebot", path);
    crawlBlocked = !verdict.allowed;
    signals.push(
      verdict.allowed
        ? {
            id: "robots-txt",
            status: "ok",
            label: "robots.txt",
            message: verdict.rule
              ? `Googlebot may crawl this path (${verdict.rule}).`
              : "Googlebot may crawl this path.",
          }
        : {
            id: "robots-txt",
            status: "blocker",
            label: "robots.txt",
            message: `Googlebot is not allowed to crawl this path (${verdict.rule}). The URL can still appear in results if other sites link to it, but with no title or description of its own.`,
          },
    );
  }

  // 5. Canonical
  if (!tags.canonical) {
    signals.push({
      id: "canonical",
      status: "ok",
      label: "Canonical",
      message: "No canonical link — search engines choose the preferred URL themselves.",
    });
  } else if (!pageUrl) {
    signals.push({
      id: "canonical",
      status: "unknown",
      label: "Canonical",
      message: `Points to ${tags.canonical}. Analyze by URL to check whether that is this page.`,
    });
  } else {
    const canonical = comparableUrl(tags.canonical, pageUrl);
    const self = comparableUrl(pageUrl);
    if (!canonical) {
      signals.push({
        id: "canonical",
        status: "risk",
        label: "Canonical",
        message: `"${tags.canonical}" is not a valid http(s) URL, so it will be ignored.`,
      });
    } else if (canonical === self) {
      signals.push({
        id: "canonical",
        status: "ok",
        label: "Canonical",
        message: "Points to this page.",
      });
    } else {
      signals.push({
        id: "canonical",
        status: "risk",
        label: "Canonical",
        message: `Points to a different URL (${tags.canonical}). Search engines will usually index that URL instead of this one.`,
      });
    }
  }

  const blockers = signals.filter((s) => s.status === "blocker");
  const risks = signals.filter((s) => s.status === "risk");
  const unknowns = signals.filter((s) => s.status === "unknown");

  let verdict: IndexabilityResult["verdict"];
  let summary: string;
  if (blockers.length) {
    verdict = "blocked";
    summary =
      blockers.length === 1
        ? `Not indexable: ${blockers[0]!.label.toLowerCase()}.`
        : `Not indexable: ${blockers.map((b) => b.label.toLowerCase()).join(", ")}.`;
    if (crawlBlocked && (metaNoindex || (xRobotsTag && headerBlocksIndexing(xRobotsTag)))) {
      summary +=
        " Note: because robots.txt blocks crawling, search engines never see the noindex — to remove a page from results, allow crawling and keep the noindex.";
    }
  } else if (risks.length) {
    verdict = "at-risk";
    summary = "Indexable, but another URL is likely to be indexed in its place.";
  } else {
    verdict = "indexable";
    summary = unknowns.length
      ? "Nothing in the HTML blocks indexing. Server-side signals were not checked."
      : "Indexable — nothing blocks search engines from crawling or indexing this page.";
  }

  return { verdict, summary, signals };
}
