/**
 * @fileoverview Linear-time extraction of the <head> and a text snippet of
 * the <body> from untrusted HTML. Shared by the Nitro proxy
 * (server/utils/proxy.ts), the standalone fetch-spa function, and the
 * client-side exporters. Plain JS, zero dependencies.
 *
 * Why not regexes: until 0.19.0 this was done with patterns like
 * `/<head[^>]*>([\s\S]*?)<\/head>/i`, `/<script[^>]*>[\s\S]*?<\/script>/gi`
 * and `/<[^>]*>/g`. Each is quadratic on hostile input — a 5 MB response made
 * of "<script>" (or just "<") with no closing counterpart makes the engine
 * rescan the rest of the document from every opening, which is minutes of
 * CPU: a function-timeout-per-request denial of service on the server and a
 * frozen tab in the browser. Everything here is a single forward pass built
 * on indexOf.
 *
 * @module shared/html-extract
 */

/**
 * Finds the next opening tag `<name ...>` at or after `from`. The character
 * after the name must end the tag name, so `<head` never matches `<header>`.
 *
 * @param {string} html
 * @param {string} name - lowercase tag name
 * @param {number} from
 * @returns {{ start: number, end: number } | null} end is one past the ">"
 */
function findOpenTag(html, name, from) {
  const re = new RegExp(`<${name}(?=[\\s>/])`, "gi");
  re.lastIndex = from;
  const m = re.exec(html);
  if (!m) return null;
  const gt = html.indexOf(">", m.index);
  if (gt === -1) return null;
  return { start: m.index, end: gt + 1 };
}

/**
 * Finds the next closing tag `</name>` at or after `from`.
 *
 * @returns {{ start: number, end: number } | null}
 */
function findCloseTag(html, name, from) {
  const re = new RegExp(`</${name}\\s*>`, "gi");
  re.lastIndex = from;
  const m = re.exec(html);
  if (!m) return null;
  return { start: m.index, end: m.index + m[0].length };
}

/**
 * Slices the first `<name>…</name>` element out of the document.
 *
 * @param {string} html
 * @param {string} name - lowercase tag name
 * @returns {{ inner: string, outer: string } | null}
 */
export function sliceElement(html, name) {
  if (typeof html !== "string") return null;
  const open = findOpenTag(html, name, 0);
  if (!open) return null;
  const close = findCloseTag(html, name, open.end);
  if (!close) return null;
  return {
    inner: html.slice(open.end, close.start),
    outer: html.slice(open.start, close.end),
  };
}

/**
 * Removes every `<name>…</name>` element, optionally keeping the ones whose
 * opening tag satisfies `keep`. An element that is never closed swallows the
 * rest of the input, as it would in a browser.
 *
 * @param {string} html
 * @param {string} name - lowercase tag name
 * @param {(openTag: string) => boolean} [keep]
 * @param {string} [replacement] - text inserted where an element was removed
 * @returns {string}
 */
export function stripElements(html, name, keep, replacement = "") {
  let out = "";
  let pos = 0;
  for (;;) {
    const open = findOpenTag(html, name, pos);
    if (!open) {
      out += html.slice(pos);
      break;
    }
    const close = findCloseTag(html, name, open.end);
    if (!close) {
      // Unclosed: everything from here on is inside the element.
      out += html.slice(pos, open.start);
      break;
    }
    if (keep && keep(html.slice(open.start, open.end))) {
      out += html.slice(pos, close.end);
    } else {
      out += html.slice(pos, open.start) + replacement;
    }
    pos = close.end;
  }
  return out;
}

/**
 * Replaces every `<…>` tag with a space. An unterminated "<" drops the rest.
 *
 * @param {string} html
 * @returns {string}
 */
export function stripTags(html) {
  let out = "";
  let pos = 0;
  for (;;) {
    const lt = html.indexOf("<", pos);
    if (lt === -1) {
      out += html.slice(pos);
      break;
    }
    out += html.slice(pos, lt) + " ";
    const gt = html.indexOf(">", lt + 1);
    if (gt === -1) break;
    pos = gt + 1;
  }
  return out;
}

/**
 * Reads one attribute's value from an opening tag by tokenizing its
 * attributes, the way a browser would. A regex over the raw tag cannot tell
 * a real `type` attribute from the text `type=…` inside another attribute's
 * quoted value (`<script data-x=" type=application/ld+json ">`).
 *
 * @param {string} openTag - e.g. `<script type="application/ld+json">`
 * @param {string} name - lowercase attribute name
 * @returns {string | null} the first matching attribute's value ("" if bare)
 */
export function getAttribute(openTag, name) {
  const len = openTag.length;
  const isSpace = (c) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f";
  let i = 1;
  // Skip the tag name.
  while (i < len && !isSpace(openTag[i]) && openTag[i] !== ">" && openTag[i] !== "/") i++;
  while (i < len) {
    while (i < len && (isSpace(openTag[i]) || openTag[i] === "/")) i++;
    if (i >= len || openTag[i] === ">") break;
    const nameStart = i;
    while (i < len && !isSpace(openTag[i]) && openTag[i] !== "=" && openTag[i] !== ">" && openTag[i] !== "/") i++;
    const attr = openTag.slice(nameStart, i).toLowerCase();
    while (i < len && isSpace(openTag[i])) i++;
    let value = "";
    if (openTag[i] === "=") {
      i++;
      while (i < len && isSpace(openTag[i])) i++;
      const quote = openTag[i];
      if (quote === '"' || quote === "'") {
        const end = openTag.indexOf(quote, i + 1);
        if (end === -1) return attr === name ? openTag.slice(i + 1) : null;
        value = openTag.slice(i + 1, end);
        i = end + 1;
      } else {
        const valueStart = i;
        while (i < len && !isSpace(openTag[i]) && openTag[i] !== ">") i++;
        value = openTag.slice(valueStart, i);
      }
    }
    if (attr === name) return value;
  }
  return null;
}

/** True for a `<script>` opening tag declaring JSON-LD structured data. */
function isJsonLdScript(openTag) {
  const type = getAttribute(openTag, "type");
  return type !== null && type.trim().toLowerCase() === "application/ld+json";
}

const MAX_STRIP_PASSES = 6;

/**
 * Extracts the contents of `<head>` with every executable script removed
 * (JSON-LD structured data is kept), prefixed with the document's `<html …>`
 * opening tag so the parser can still read the `lang` attribute.
 *
 * @param {string} html - full HTML document
 * @returns {string} "" when the document has no closed <head>
 */
export function extractHead(html) {
  const headEl = sliceElement(html, "head");
  if (!headEl) return "";

  // One pass is not enough: removing an element can join the text on either
  // side of it into a new tag (`<scr<script></script>ipt>`). Strip until the
  // text stops changing. Each pass is linear and a page gets a fixed number
  // of them; one that is still producing script tags after that is hostile
  // and yields no head at all.
  let head = headEl.inner;
  let stable = false;
  for (let pass = 0; pass < MAX_STRIP_PASSES; pass++) {
    const next = stripElements(head, "script", isJsonLdScript);
    if (next.length === head.length) {
      stable = true;
      break;
    }
    head = next;
  }
  if (!stable) return "";

  const htmlTag = findOpenTag(html, "html", 0);
  if (htmlTag) {
    head = html.slice(htmlTag.start, htmlTag.end) + head;
  }
  return head;
}

/**
 * Extracts the first `maxLength` characters of the `<body>` as plain text:
 * scripts and styles removed, all tags stripped, whitespace collapsed. No
 * markup or attribute values (CSRF tokens, keys, session ids) survive.
 *
 * @param {string} html - full HTML document
 * @param {number} [maxLength=1024]
 * @returns {string} "" when the document has no closed <body>
 */
export function extractBodySnippet(html, maxLength = 1024) {
  const bodyEl = sliceElement(html, "body");
  if (!bodyEl) return "";

  let body = stripElements(bodyEl.inner, "script", undefined, " ");
  body = stripElements(body, "style", undefined, " ");
  return stripTags(body).replace(/\s+/g, " ").trim().substring(0, maxLength);
}
