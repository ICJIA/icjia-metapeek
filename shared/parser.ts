/**
 * @fileoverview Parses HTML and extracts meta tags, Open Graph, Twitter Card,
 * and structured data. Uses htmlparser2 and css-select, in the browser and in Node.
 *
 * @module shared/parser
 */

import { compile } from "css-select";
import { DomHandler, isTag, isText, type AnyNode, type Document, type Element } from "domhandler";
import { Parser } from "htmlparser2";
import type { MetaTags } from "./types";

/**
 * Parse with htmlparser2, not a parser that builds the tree a browser would.
 *
 * parse5 implements the HTML spec's tree-construction rules in full,
 * including "reconstruct the active formatting elements": a 12 KB page of
 * `<p><b a0><b a1>…</p><p>x<p>x…` becomes a million-node, 1.2 GB DOM. On the
 * server that is an out-of-memory kill mid-request (no log row, a full
 * function timeout billed); in the browser it is a dead tab. htmlparser2 is
 * a forgiving streaming tokenizer that never synthesizes such copies, so the
 * tree is always linear in the input. MetaPeek only reads attributes of
 * <meta>/<link>/<html> and the text of <title>/<h1>/<script>, for which the
 * two agree (see tests/security/hostileHtml.test.ts).
 */
const PARSER_OPTIONS = {
  xmlMode: false,
  decodeEntities: true,
  lowerCaseTags: true,
  lowerCaseAttributeNames: true,
  recognizeSelfClosing: false,
} as const;

/** Limits on what one page may put into the result (see capResult). */
const MAX_H1 = 50;
const MAX_H1_CHARS = 500;
const MAX_HREFLANG = 200;
const MAX_HINTS = 100;
const MAX_STRING_CHARS = 8192;
const MAX_ARRAY_ITEMS = 500;
/** Element nesting below which elements are closed as they open (see boundDepth). */
const MAX_TREE_DEPTH = 64;
/** JSON-LD nesting kept in the result; anything deeper is dropped. */
const MAX_RESULT_DEPTH = 12;
/** Ceiling on the result's strings, measured as they will be serialized. */
const MAX_RESULT_CHARS = 3_000_000;

interface DomNode {
  type?: string;
  data?: string;
  children?: DomNode[];
}

/** The parts of htmlparser2's Parser that boundDepth reaches into. */
interface ParserInternals {
  /** Open elements, the innermost first. */
  stack: string[];
  isVoidElement(name: string): boolean;
  emitOpenTag(name: string): void;
  popElement(implied: boolean): void;
}

/**
 * Bounds how deep the tree goes, while it is parsed.
 *
 * Depth costs time. htmlparser2 keeps its stack of open elements with
 * unshift/shift, so every tag costs time in proportion to the depth it opens
 * at: 32,000 nested `<a>` (96 KB) took 26 s to parse.
 *
 * When an element would open below MAX_TREE_DEPTH, the nearer half of its
 * open ancestors are closed first, so it opens half-way up instead. The
 * parser closes them itself, as if their end tags were there, which keeps
 * its stack, its record of <svg>/<math> and the tree in step. The element
 * keeps its own children and text, nothing in the page is lost — a tag buried
 * under unclosed markup is still found — and no stack grows past the limit.
 * Closing half at a time keeps the work per tag constant on average.
 *
 * These are internals: tests/security fails if an htmlparser2 update moves them.
 */
function boundDepth(parser: Parser): Parser {
  const inner = parser as unknown as ParserInternals;
  const open = inner.emitOpenTag;
  inner.emitOpenTag = function (this: ParserInternals, name: string) {
    if (this.stack.length >= MAX_TREE_DEPTH && !this.isVoidElement(name)) {
      for (let i = MAX_TREE_DEPTH >> 1; i > 0; i--) this.popElement(true);
    }
    open.call(this, name);
  };
  return parser;
}

/** Parses HTML into a document no deeper than MAX_TREE_DEPTH. */
function parseBounded(html: string): Document {
  const handler = new DomHandler(undefined, PARSER_OPTIONS);
  boundDepth(new Parser(handler, PARSER_OPTIONS)).end(html);
  return handler.root;
}

/** Every element of a document, in the order of the page. */
function elementsOf(root: Document): Element[] {
  const out: Element[] = [];
  const stack = [...root.children].reverse();
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (isTag(node)) out.push(node);
    if ("children" in node) for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
  }
  return out;
}

/**
 * Text of a node, stopping at `max` characters. The text of the whole
 * subtree would be too much: 2,000 nested `<h1>` each returned everything below
 * them: 110 KB in, 200 MB out. Iterative, so depth cannot overflow the stack.
 */
function boundedText(node: DomNode, max = Infinity): string {
  let out = "";
  const stack: DomNode[] = [node];
  while (stack.length > 0 && out.length < max) {
    const current = stack.pop() as DomNode;
    if (current.type === "text") {
      out += current.data ?? "";
    } else if (current.children) {
      for (let i = current.children.length - 1; i >= 0; i--) {
        stack.push(current.children[i] as DomNode);
      }
    }
  }
  return out.slice(0, max);
}

/**
 * The code of a <script>: the text directly in it, and not that of elements
 * below it. Inside <svg> a <script> is read as an ordinary element, so scripts
 * can nest; with all the text below, 62 nested ones around 4 MB gave 250 MB.
 */
function scriptText(script: Element): string {
  let out = "";
  for (const child of script.children) if (isText(child)) out += child.data;
  return out;
}

/**
 * Truncates every string and array in the result. The parser's output goes
 * straight into an API response; without a ceiling a 4 MB page of hreflang
 * links became a 14 MB response.
 *
 * Three limits, each of which a page has got past before:
 * - a string is cut at MAX_STRING_CHARS;
 * - an object or array nested deeper than MAX_RESULT_DEPTH is dropped (null).
 *   It used to be passed through whole, so a string 14 levels into JSON-LD
 *   came back uncut, and 8,000 levels made JSON.stringify of the result throw;
 * - all strings together stay under MAX_RESULT_CHARS as serialized. A control
 *   character is one character here and six in JSON ("\u0001"), so 4 MB of
 *   them became a 23 MB response. Once the budget is spent, strings are empty.
 */
function capResult<T>(value: T, depth = 0, budget = { left: MAX_RESULT_CHARS }): T {
  if (typeof value === "string") {
    const cut = value.length > MAX_STRING_CHARS ? value.slice(0, MAX_STRING_CHARS) : value;
    const cost = JSON.stringify(cut).length;
    if (cost > budget.left) return "" as T;
    budget.left -= cost;
    return cut as T;
  }
  if (value === null || typeof value !== "object") return value;
  if (depth > MAX_RESULT_DEPTH) return null as T;
  if (Array.isArray(value)) {
    const items = value.length > MAX_ARRAY_ITEMS ? value.slice(0, MAX_ARRAY_ITEMS) : value;
    return items.map((item) => capResult(item, depth + 1, budget)) as T;
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    out[key] = capResult(item, depth + 1, budget);
  }
  return out as T;
}

/**
 * Parses HTML string and extracts all meta tags into a structured object.
 *
 * @param html - HTML string (full document or head section)
 * @returns MetaTags object with title, description, og, twitter, etc.
 */
export function parseMetaTags(html: string): MetaTags {
  const elements = elementsOf(parseBounded(html));
  // The elements are listed once, and each selector is a yes or no for one of
  // them: no query walks the tree, so none can be slow because of its shape.
  const all = (selector: string): Element[] => elements.filter(compile<AnyNode, Element>(selector));
  const first = (selector: string): Element | undefined => elements.find(compile<AnyNode, Element>(selector));

  // Helper to get meta content by selector
  const getMeta = (selector: string): string | undefined => {
    const val = first(selector)?.attribs.content;
    return val || undefined;
  };

  // Helper to get all values for a meta tag (for article:tag which can have multiple)
  const getMetaAll = (selector: string): string[] => {
    return all(selector)
      .map((el) => el.attribs.content)
      .filter((v): v is string => !!v);
  };

  const textOf = (el: Element | undefined): string => (el ? boundedText(el as unknown as DomNode) : "");

  // Extract title
  const title = textOf(first("title")) || undefined;

  // Extract html lang attribute
  const htmlLang = first("html")?.attribs.lang || undefined;

  // Extract basic meta tags
  const description = getMeta('meta[name="description"]');
  const viewport = getMeta('meta[name="viewport"]');
  const robots = getMeta('meta[name="robots"]');
  const themeColor = getMeta('meta[name="theme-color"]');

  // Additional SEO meta tags
  const author = getMeta('meta[name="author"]');
  const keywords = getMeta('meta[name="keywords"]');
  const language =
    getMeta('meta[name="language"]') ||
    getMeta('meta[http-equiv="content-language"]');
  const generator = getMeta('meta[name="generator"]');

  // Extract canonical
  const canonical =
    first('link[rel="canonical"]')?.attribs.href || undefined;

  // Extract favicon
  const favicon =
    first('link[rel="icon"], link[rel="shortcut icon"]')?.attribs.href ||
    undefined;

  // Extract Open Graph tags
  const og = {
    title: getMeta('meta[property="og:title"]'),
    description: getMeta('meta[property="og:description"]'),
    type: getMeta('meta[property="og:type"]'),
    url: getMeta('meta[property="og:url"]'),
    image: getMeta('meta[property="og:image"]'),
    imageAlt: getMeta('meta[property="og:image:alt"]'),
    imageWidth: getMeta('meta[property="og:image:width"]'),
    imageHeight: getMeta('meta[property="og:image:height"]'),
    imageType: getMeta('meta[property="og:image:type"]'),
    siteName: getMeta('meta[property="og:site_name"]'),
    locale: getMeta('meta[property="og:locale"]'),
    updatedTime: getMeta('meta[property="og:updated_time"]'),
    video: getMeta('meta[property="og:video"]'),
    audio: getMeta('meta[property="og:audio"]'),
  };

  // Extract Facebook-specific tags
  const facebook = {
    appId: getMeta('meta[property="fb:app_id"]'),
    admins: getMeta('meta[property="fb:admins"]'),
  };

  // Extract Article tags (for og:type="article")
  const article = {
    author: getMeta('meta[property="article:author"]'),
    publishedTime: getMeta('meta[property="article:published_time"]'),
    modifiedTime: getMeta('meta[property="article:modified_time"]'),
    section: getMeta('meta[property="article:section"]'),
    tags: getMetaAll('meta[property="article:tag"]'),
  };

  // Extract Twitter Card tags
  const twitter = {
    card: getMeta('meta[name="twitter:card"]'),
    site: getMeta('meta[name="twitter:site"]'),
    creator: getMeta('meta[name="twitter:creator"]'),
    title: getMeta('meta[name="twitter:title"]'),
    description: getMeta('meta[name="twitter:description"]'),
    image: getMeta('meta[name="twitter:image"]'),
    imageAlt: getMeta('meta[name="twitter:image:alt"]'),
    label1: getMeta('meta[name="twitter:label1"]'),
    data1: getMeta('meta[name="twitter:data1"]'),
    label2: getMeta('meta[name="twitter:label2"]'),
    data2: getMeta('meta[name="twitter:data2"]'),
  };

  // Extract Pinterest tags
  const pinterest = {
    description:
      getMeta('meta[name="pinterest-rich-pin-description"]') ||
      getMeta('meta[name="pinterest:description"]'),
  };

  // Extract Apple/iOS tags
  const apple = {
    mobileWebAppCapable: getMeta(
      'meta[name="apple-mobile-web-app-capable"]',
    ),
    mobileWebAppTitle: getMeta('meta[name="apple-mobile-web-app-title"]'),
    mobileWebAppStatusBarStyle: getMeta(
      'meta[name="apple-mobile-web-app-status-bar-style"]',
    ),
    touchIcon:
      first('link[rel="apple-touch-icon"]')?.attribs.href || undefined,
  };

  // Extract Microsoft tags
  const microsoft = {
    tileImage: getMeta('meta[name="msapplication-TileImage"]'),
    tileColor: getMeta('meta[name="msapplication-TileColor"]'),
  };

  // Extract JSON-LD structured data
  const structuredData: Array<Record<string, unknown>> = [];
  for (const script of all('script[type="application/ld+json"]')) {
    try {
      // JSON-LD is attacker-controlled: `null`, a number, a string or an
      // array of such are all valid JSON, and every consumer dereferences
      // these as objects (schema["@type"]). Keep plain objects only —
      // flattening a top-level array and dropping non-object @graph entries —
      // so one hostile <script> cannot crash the analysis.
      const data: unknown = JSON.parse(scriptText(script) || "");
      for (const item of Array.isArray(data) ? data : [data]) {
        // The result keeps no more than this (see capResult).
        if (structuredData.length >= MAX_ARRAY_ITEMS) break;
        if (!isPlainObject(item)) continue;
        if (Array.isArray(item["@graph"])) {
          item["@graph"] = item["@graph"].filter(isPlainObject);
        }
        structuredData.push(item);
      }
    } catch {
      // Invalid JSON - skip silently (expected for malformed pages)
    }
  }

  // SEO Insights — additional data for advisory checks
  const charset =
    first("meta[charset]")?.attribs.charset ||
    (() => {
      const ct = first('meta[http-equiv="Content-Type"]')?.attribs.content;
      return ct?.match(/charset=([^\s;]+)/i)?.[1];
    })() ||
    undefined;

  const hreflangLinks: Array<{ lang: string; href: string }> = [];
  for (const el of all('link[rel="alternate"][hreflang]')) {
    const lang = el.attribs.hreflang;
    const href = el.attribs.href;
    if (lang && href) hreflangLinks.push({ lang, href });
    if (hreflangLinks.length >= MAX_HREFLANG) break;
  }

  const preconnectHints: string[] = [];
  for (const el of all('link[rel="preconnect"]')) {
    const href = el.attribs.href;
    if (href) preconnectHints.push(href);
    if (preconnectHints.length >= MAX_HINTS) break;
  }

  const dnsPrefetchHints: string[] = [];
  for (const el of all('link[rel="dns-prefetch"]')) {
    const href = el.attribs.href;
    if (href) dnsPrefetchHints.push(href);
    if (dnsPrefetchHints.length >= MAX_HINTS) break;
  }

  const h1Tags: string[] = [];
  for (const el of all("h1")) {
    const text = boundedText(el as unknown as DomNode, MAX_H1_CHARS).trim();
    if (text) h1Tags.push(text);
    if (h1Tags.length >= MAX_H1) break;
  }

  const duplicates = {
    title: all("title").length,
    description: all('meta[name="description"]').length,
    canonical: all('link[rel="canonical"]').length,
  };

  // Technology & analytics detection from scripts, links, and meta tags
  const scriptSrcs: string[] = [];
  const inlineScripts: string[] = [];
  for (const el of all("script")) {
    const src = el.attribs.src;
    if (src) scriptSrcs.push(src);
    const inline = scriptText(el);
    if (inline) inlineScripts.push(inline);
  }

  const linkHrefs: string[] = [];
  for (const el of all("link[href]")) {
    const href = el.attribs.href;
    if (href) linkHrefs.push(href);
  }

  const allSources = [...scriptSrcs, ...linkHrefs].join("\n");
  const allInline = inlineScripts.join("\n");

  // --- Technology detection ---
  const detectedTech: Array<{ name: string; category: string; evidence: string }> = [];
  const addTech = (name: string, category: string, evidence: string) => {
    if (!detectedTech.some((t) => t.name === name)) {
      detectedTech.push({ name, category, evidence });
    }
  };

  // Generator meta tag
  if (generator) {
    const gl = generator.toLowerCase();
    if (gl.includes("wordpress")) addTech("WordPress", "CMS", `<meta name="generator" content="${generator}">`);
    else if (gl.includes("drupal")) addTech("Drupal", "CMS", `<meta name="generator" content="${generator}">`);
    else if (gl.includes("joomla")) addTech("Joomla", "CMS", `<meta name="generator" content="${generator}">`);
    else if (gl.includes("hugo")) addTech("Hugo", "Static Site Generator", `<meta name="generator" content="${generator}">`);
    else if (gl.includes("jekyll")) addTech("Jekyll", "Static Site Generator", `<meta name="generator" content="${generator}">`);
    else if (gl.includes("ghost")) addTech("Ghost", "CMS", `<meta name="generator" content="${generator}">`);
    else if (gl.includes("wix")) addTech("Wix", "Website Builder", `<meta name="generator" content="${generator}">`);
    else if (gl.includes("squarespace")) addTech("Squarespace", "Website Builder", `<meta name="generator" content="${generator}">`);
    else if (gl.includes("webflow")) addTech("Webflow", "Website Builder", `<meta name="generator" content="${generator}">`);
    else addTech(generator, "Generator", `<meta name="generator" content="${generator}">`);
  }

  // Framework detection from scripts/links
  if (allSources.includes("/_next/") || allSources.includes("__next"))
    addTech("Next.js", "Framework", "Script/link pattern: /_next/");
  if (allSources.includes("/_nuxt/") || allSources.includes("/__nuxt"))
    addTech("Nuxt", "Framework", "Script/link pattern: /_nuxt/");
  if (allSources.includes("/gatsby-") || allSources.includes("gatsby.js"))
    addTech("Gatsby", "Framework", "Script pattern: gatsby");
  if (allSources.includes("astro"))
    addTech("Astro", "Framework", "Script/link pattern: astro");
  if (allSources.includes("svelte") || allSources.includes("sveltekit"))
    addTech("SvelteKit", "Framework", "Script pattern: svelte");
  if (allSources.includes("remix") && allSources.includes("__remix"))
    addTech("Remix", "Framework", "Script pattern: __remix");
  if (allSources.includes("angular") || first("app-root") !== undefined)
    addTech("Angular", "Framework", "Script/element pattern: angular");

  // CDN / hosting detection
  if (allSources.includes("cdn.shopify.com") || allSources.includes("shopify"))
    addTech("Shopify", "E-Commerce", "CDN: cdn.shopify.com");
  if (allSources.includes("cdn.jsdelivr.net"))
    addTech("jsDelivr CDN", "CDN", "Link: cdn.jsdelivr.net");
  if (allSources.includes("cdnjs.cloudflare.com"))
    addTech("Cloudflare CDN", "CDN", "Link: cdnjs.cloudflare.com");
  if (allSources.includes("unpkg.com"))
    addTech("unpkg", "CDN", "Link: unpkg.com");

  // UI libraries
  if (allSources.includes("bootstrap"))
    addTech("Bootstrap", "CSS Framework", "Script/link pattern: bootstrap");
  if (allSources.includes("tailwindcss") || allSources.includes("tailwind"))
    addTech("Tailwind CSS", "CSS Framework", "Script/link pattern: tailwind");
  if (allSources.includes("jquery") || allInline.includes("jQuery"))
    addTech("jQuery", "Library", "Script pattern: jquery");
  if (allSources.includes("react") || first('[data-reactroot]') !== undefined || first('[id="__next"]') !== undefined)
    addTech("React", "Library", "Script/element pattern: react");
  if (allSources.includes("vue") || first('[id="__nuxt"]') !== undefined || first('[id="app"][data-v-]') !== undefined)
    addTech("Vue.js", "Library", "Script/element pattern: vue");

  // Fonts
  if (allSources.includes("fonts.googleapis.com") || allSources.includes("fonts.gstatic.com"))
    addTech("Google Fonts", "Fonts", "Link: fonts.googleapis.com");
  if (allSources.includes("use.typekit.net") || allSources.includes("p.typekit.net"))
    addTech("Adobe Fonts (Typekit)", "Fonts", "Link: use.typekit.net");

  // --- Analytics & tracking detection ---
  const detectedAnalytics: Array<{ name: string; evidence: string }> = [];
  const addAnalytics = (name: string, evidence: string) => {
    if (!detectedAnalytics.some((a) => a.name === name)) {
      detectedAnalytics.push({ name, evidence });
    }
  };

  // Google Analytics / GA4
  if (allSources.includes("googletagmanager.com/gtag") || allInline.includes("gtag("))
    addAnalytics("Google Analytics (GA4)", "Script: googletagmanager.com/gtag");
  else if (allSources.includes("google-analytics.com") || allInline.includes("ga("))
    addAnalytics("Google Analytics (Universal)", "Script: google-analytics.com");

  // Google Tag Manager
  if (allSources.includes("googletagmanager.com/gtm") || allInline.includes("GTM-"))
    addAnalytics("Google Tag Manager", "Script: googletagmanager.com/gtm");

  // Facebook Pixel
  if (allSources.includes("connect.facebook.net") || allInline.includes("fbq("))
    addAnalytics("Meta Pixel (Facebook)", "Script: connect.facebook.net / fbq()");

  // Hotjar
  if (allSources.includes("static.hotjar.com") || allInline.includes("hotjar") || allInline.includes("hj("))
    addAnalytics("Hotjar", "Script: static.hotjar.com");

  // Segment
  if (allSources.includes("cdn.segment.com") || allInline.includes("analytics.identify"))
    addAnalytics("Segment", "Script: cdn.segment.com");

  // Plausible
  // A site can ship Plausible without a plausible.io script tag: @nuxtjs/plausible
  // (and the plausible-tracker package) bundle the tracker into the site's own
  // JavaScript, leaving only the module's runtime config in the page.
  const plausibleModule = allInline.match(
    /["']?plausible["']?\s*:\s*\{[^{}]{0,400}?["']?enabled["']?\s*:\s*(true|false|!0|!1)/,
  );
  // Self-hosted Plausible serves the same script from the site's own host:
  // <script data-domain="…" src="https://stats.example.org/js/script.js">.
  const selfHostedPlausible = all("script[data-domain][src]")
    .map((el) => el.attribs.src ?? "")
    .find((src) => /\/js\/(script|plausible)(\.[a-z-]+)*\.js(\?|$)/.test(src));
  if (allSources.includes("plausible.io"))
    addAnalytics("Plausible Analytics", "Script: plausible.io");
  else if (selfHostedPlausible)
    addAnalytics(
      "Plausible Analytics",
      `Script: ${selfHostedPlausible.slice(0, 200)} (self-hosted or proxied Plausible)`,
    );
  else if (plausibleModule) {
    if (plausibleModule[1] === "true" || plausibleModule[1] === "!0")
      addAnalytics(
        "Plausible Analytics",
        "Nuxt runtime config: plausible module enabled (tracker bundled into the site's own JavaScript)",
      );
  } else if (allInline.includes("window.plausible") || allInline.includes("plausible.io/js/"))
    addAnalytics("Plausible Analytics", "Inline script: window.plausible / plausible.io");

  // Fathom
  if (allSources.includes("cdn.usefathom.com") || allSources.includes("usefathom.com"))
    addAnalytics("Fathom Analytics", "Script: usefathom.com");

  // Matomo / Piwik
  if (allSources.includes("matomo") || allInline.includes("_paq") || allSources.includes("piwik"))
    addAnalytics("Matomo (Piwik)", "Script pattern: matomo / _paq");

  // Clarity
  if (allSources.includes("clarity.ms") || allInline.includes("clarity"))
    addAnalytics("Microsoft Clarity", "Script: clarity.ms");

  // HubSpot
  if (allSources.includes("js.hs-scripts.com") || allSources.includes("js.hs-analytics.net") || allSources.includes("hubspot"))
    addAnalytics("HubSpot", "Script: js.hs-scripts.com");

  // LinkedIn Insight
  if (allSources.includes("snap.licdn.com") || allInline.includes("_linkedin_partner_id"))
    addAnalytics("LinkedIn Insight Tag", "Script: snap.licdn.com");

  // Twitter/X Pixel
  if (allSources.includes("static.ads-twitter.com") || allInline.includes("twq("))
    addAnalytics("X (Twitter) Pixel", "Script: ads-twitter.com / twq()");

  // Pinterest Tag
  if (allSources.includes("pintrk") || allInline.includes("pintrk"))
    addAnalytics("Pinterest Tag", "Script pattern: pintrk");

  // TikTok Pixel
  if (allSources.includes("analytics.tiktok.com") || allInline.includes("ttq"))
    addAnalytics("TikTok Pixel", "Script: analytics.tiktok.com");

  // Vercel Analytics
  if (allSources.includes("vercel-analytics") || allSources.includes("_vercel/insights"))
    addAnalytics("Vercel Analytics", "Script: _vercel/insights");

  // Google Ads
  if (allSources.includes("googleads") || allInline.includes("google_conversion_id"))
    addAnalytics("Google Ads", "Script pattern: googleads");

  const seoInsights = {
    charset,
    hreflangLinks,
    preconnectHints,
    dnsPrefetchHints,
    h1Tags,
    duplicates,
    detectedTech,
    detectedAnalytics,
  };

  return capResult({
    title,
    description,
    viewport,
    robots,
    canonical,
    favicon,
    themeColor,
    author,
    keywords,
    language,
    generator,
    htmlLang,
    og,
    facebook,
    article,
    twitter,
    pinterest,
    apple,
    microsoft,
    structuredData,
    seoInsights,
  });
}

/** True for a non-null, non-array object — the only shape a schema can be. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
