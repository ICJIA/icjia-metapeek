/**
 * @fileoverview Compares the tags in a page's raw HTML with the tags present
 * after JavaScript has run. Anything that only exists after rendering is
 * invisible to crawlers that do not execute JavaScript — which is most social
 * link-preview scrapers and most AI crawlers.
 *
 * @module shared/render-diff
 */

import type { MetaTags } from "./types";

export interface RenderDifference {
  field: string;
  /** added: only after JS. removed: only before. changed: both, different. */
  change: "added" | "removed" | "changed";
  raw?: string;
  rendered?: string;
}

const FIELDS: ReadonlyArray<[string, (t: MetaTags) => string | undefined]> = [
  ["title", (t) => t.title],
  ["meta description", (t) => t.description],
  ["canonical", (t) => t.canonical],
  ["robots", (t) => t.robots],
  ["og:title", (t) => t.og.title],
  ["og:description", (t) => t.og.description],
  ["og:image", (t) => t.og.image],
  ["og:url", (t) => t.og.url],
  ["og:type", (t) => t.og.type],
  ["twitter:card", (t) => t.twitter.card],
  ["twitter:title", (t) => t.twitter.title],
  ["twitter:description", (t) => t.twitter.description],
  ["twitter:image", (t) => t.twitter.image],
  [
    "JSON-LD structured data",
    (t) => (t.structuredData.length ? `${t.structuredData.length} block(s)` : undefined),
  ],
];

const norm = (value: string | undefined) => value?.replace(/\s+/g, " ").trim() || undefined;

/**
 * @param raw - Tags parsed from the server's HTML
 * @param rendered - Tags parsed after headless-browser rendering
 */
export function diffRenderedTags(raw: MetaTags, rendered: MetaTags): RenderDifference[] {
  const differences: RenderDifference[] = [];
  for (const [field, read] of FIELDS) {
    const before = norm(read(raw));
    const after = norm(read(rendered));
    if (before === after) continue;
    differences.push({
      field,
      change: before === undefined ? "added" : after === undefined ? "removed" : "changed",
      raw: before,
      rendered: after,
    });
  }
  return differences;
}
