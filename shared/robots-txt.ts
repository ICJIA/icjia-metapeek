/**
 * @fileoverview robots.txt evaluation per RFC 9309: which group applies to a
 * crawler, and whether a given path may be crawled. Also extracts `Sitemap:`
 * declarations. Pure and dependency-free (browser + Node).
 *
 * The input is attacker-controlled (any site's robots.txt, up to 100 KB), so
 * nothing here builds a RegExp from a rule: patterns are matched with an
 * explicit two-pointer wildcard matcher, and the number of rules and the
 * length of each pattern are capped.
 *
 * @module shared/robots-txt
 */

/** One Allow/Disallow line. */
export interface RobotsRule {
  allow: boolean;
  /** Path pattern, may contain `*` and end in `$`. */
  pattern: string;
}

/** A group: one or more user-agent lines followed by their rules. */
export interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
}

export interface ParsedRobots {
  groups: RobotsGroup[];
  sitemaps: string[];
}

const MAX_RULES = 5000;
const MAX_PATTERN_LENGTH = 1024;

/**
 * Parses robots.txt into groups and sitemap declarations.
 *
 * @param robotsTxt - Raw file contents
 */
export function parseRobotsTxt(robotsTxt: string): ParsedRobots {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let current: RobotsGroup | null = null;
  let lastWasAgent = false;
  let ruleCount = 0;

  for (const rawLine of robotsTxt.split(/\r\n|\r|\n/)) {
    const hash = rawLine.indexOf("#");
    const line = (hash === -1 ? rawLine : rawLine.slice(0, hash)).trim();
    if (!line) continue;

    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }

    if (field === "sitemap") {
      if (value && sitemaps.length < 50) sitemaps.push(value);
      continue; // Sitemap is global: it neither starts nor ends a group.
    }

    if (field === "allow" || field === "disallow") {
      lastWasAgent = false;
      if (!current) continue; // rule before any user-agent line: ignored
      if (ruleCount >= MAX_RULES) continue;
      // An empty Disallow means "nothing is disallowed" — it is not a rule.
      if (!value) continue;
      if (value.length > MAX_PATTERN_LENGTH) continue;
      current.rules.push({ allow: field === "allow", pattern: value });
      ruleCount++;
      continue;
    }

    // Any other field (crawl-delay, host, …) ends a run of user-agent lines.
    lastWasAgent = false;
  }

  return { groups, sitemaps };
}

/**
 * Wildcard match of a robots.txt pattern against a path. `*` matches any
 * run of characters; a trailing `$` anchors the end; otherwise the pattern
 * is a prefix. Iterative with single backtrack point — O(path × pattern)
 * worst case, no recursion, no RegExp.
 */
export function matchesPattern(pattern: string, path: string): boolean {
  let anchored = false;
  let p = pattern;
  if (p.endsWith("$")) {
    anchored = true;
    p = p.slice(0, -1);
  }

  let pi = 0;
  let si = 0;
  let starPi = -1;
  let starSi = 0;

  while (si < path.length) {
    if (pi < p.length && p[pi] === "*") {
      starPi = pi++;
      starSi = si;
    } else if (pi < p.length && p[pi] === path[si]) {
      pi++;
      si++;
    } else if (pi === p.length && !anchored) {
      return true; // pattern consumed: prefix match
    } else if (starPi !== -1) {
      pi = starPi + 1;
      si = ++starSi;
    } else {
      return false;
    }
  }

  while (pi < p.length && p[pi] === "*") pi++;
  return pi === p.length;
}

/** Specificity of a pattern: its length, as RFC 9309 uses for precedence. */
function specificity(pattern: string): number {
  return pattern.length;
}

/**
 * Selects the rules that apply to `userAgent`: every group naming the
 * crawler's product token, else every `*` group. Groups for the same agent
 * are merged, as the RFC requires.
 */
function rulesFor(parsed: ParsedRobots, userAgent: string): RobotsRule[] | null {
  const token = userAgent.toLowerCase();
  const specific = parsed.groups.filter((g) =>
    g.agents.some((a) => a !== "*" && a !== "" && token.includes(a)),
  );
  const chosen = specific.length
    ? specific
    : parsed.groups.filter((g) => g.agents.includes("*"));
  if (!chosen.length) return null;
  return chosen.flatMap((g) => g.rules);
}

export interface CrawlVerdict {
  allowed: boolean;
  /** The rule that decided, e.g. "Disallow: /private/" — absent when no rule matched. */
  rule?: string;
  /** Which group applied: the crawler's own, or the `*` fallback. */
  group: "specific" | "wildcard" | "none";
}

/**
 * Decides whether `userAgent` may crawl `path` (path + query, starting "/").
 * The most specific (longest) matching rule wins; Allow wins a tie.
 *
 * @param robotsTxt - Raw file contents
 * @param userAgent - Crawler product token, e.g. "Googlebot"
 * @param path - URL path with query string, e.g. "/a/b?c=1"
 */
export function isPathAllowed(
  robotsTxt: string,
  userAgent: string,
  path: string,
): CrawlVerdict {
  const parsed = parseRobotsTxt(robotsTxt);
  const token = userAgent.toLowerCase();
  const hasSpecific = parsed.groups.some((g) =>
    g.agents.some((a) => a !== "*" && a !== "" && token.includes(a)),
  );
  const rules = rulesFor(parsed, userAgent);
  if (!rules) return { allowed: true, group: "none" };

  const group = hasSpecific ? "specific" : "wildcard";
  let best: RobotsRule | null = null;
  for (const rule of rules) {
    if (!matchesPattern(rule.pattern, path)) continue;
    if (
      !best ||
      specificity(rule.pattern) > specificity(best.pattern) ||
      (specificity(rule.pattern) === specificity(best.pattern) && rule.allow && !best.allow)
    ) {
      best = rule;
    }
  }

  if (!best) return { allowed: true, group };
  return {
    allowed: best.allow,
    rule: `${best.allow ? "Allow" : "Disallow"}: ${best.pattern}`,
    group,
  };
}

/**
 * `Sitemap:` URLs declared in robots.txt (absolute http(s) only, deduplicated).
 */
export function extractSitemaps(robotsTxt: string): string[] {
  const out: string[] = [];
  for (const candidate of parseRobotsTxt(robotsTxt).sitemaps) {
    try {
      const url = new URL(candidate);
      if (url.protocol !== "http:" && url.protocol !== "https:") continue;
      if (!out.includes(url.href)) out.push(url.href);
    } catch {
      // not an absolute URL — ignored, as crawlers do
    }
  }
  return out;
}
