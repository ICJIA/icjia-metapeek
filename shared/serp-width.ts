/**
 * @fileoverview Estimates how wide a title or description renders in a
 * Google search result, in pixels. Google truncates by rendered width, not
 * character count — "Illinois" and "WWWWWWWW" are both eight characters and
 * differ by a factor of two — so a character limit is only a rough proxy.
 *
 * Widths are Arial advance widths in 1/1000 em (the metrics Arial has always
 * shipped with), which is what Google's result pages render in on most
 * desktop systems. The result is an estimate: fonts, zoom, bolded query
 * terms and Google's own rewriting all move the real cut-off.
 *
 * @module shared/serp-width
 */

/** Arial advance widths per character, in 1/1000 em. */
const ARIAL_WIDTHS: Readonly<Record<string, number>> = (() => {
  const table: Record<string, number> = {};
  const assign = (chars: string, width: number) => {
    for (const ch of chars) table[ch] = width;
  };
  assign(" !,./:;I[\\]ft", 278);
  assign("ijl", 222);
  assign("'", 191);
  assign('"', 355);
  assign("()-`r{}", 333);
  assign("*", 389);
  assign("|", 260);
  assign("^", 469);
  assign("#$0123456789?L_abdeghnopqu", 556);
  assign("FTZ", 611);
  assign("ABEKPSVXY", 667);
  assign("CDHNRUw", 722);
  assign("GOQ", 778);
  assign("M", 833);
  assign("W", 944);
  assign("%", 889);
  assign("&", 667);
  assign("+<=>~", 584);
  assign("@", 1015);
  assign("J", 500);
  assign("cksvxyz", 500);
  assign("m", 833);
  // Typographic punctuation that titles commonly contain.
  assign("–", 556);
  assign("—", 1000);
  assign("‘’", 222);
  assign("“”", 333);
  assign("•", 350);
  assign("·", 278);
  assign("…", 1000);
  assign("»«", 556);
  return table;
})();

/** Used for characters outside the table (accented Latin, other scripts). */
const DEFAULT_WIDTH = 600;
/** CJK and other full-width characters occupy a full em. */
const WIDE_WIDTH = 1000;

function isWide(codePoint: number): boolean {
  return (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    codePoint >= 0x1f300
  );
}

/** Advance width of one character in 1/1000 em. */
function charUnits(ch: string): number {
  const known = ARIAL_WIDTHS[ch];
  if (known !== undefined) return known;
  return isWide(ch.codePointAt(0) ?? 0) ? WIDE_WIDTH : DEFAULT_WIDTH;
}

/**
 * Estimated rendered width of `text` in pixels at `fontSizePx`.
 */
export function estimatePixelWidth(text: string, fontSizePx: number): number {
  let units = 0;
  for (const ch of text) units += charUnits(ch);
  return Math.round((units * fontSizePx) / 1000);
}

/** Google desktop result title: 20px Arial, cut near 580px. */
export const SERP_TITLE = { fontSizePx: 20, maxWidthPx: 580 } as const;
/** Google desktop snippet: 14px Arial, about two lines ≈ 920px in total. */
export const SERP_DESCRIPTION = { fontSizePx: 14, maxWidthPx: 920 } as const;

export interface SerpFit {
  widthPx: number;
  maxWidthPx: number;
  truncated: boolean;
  /** The text as it would be cut, ending in "…"; equals the input when it fits. */
  displayed: string;
}

/**
 * Measures `text` against a pixel budget and, when it overflows, returns it
 * cut at the last word boundary that fits alongside an ellipsis.
 */
export function fitToSerp(
  text: string,
  spec: { fontSizePx: number; maxWidthPx: number },
): SerpFit {
  const clean = text.replace(/\s+/g, " ").trim();
  const widthPx = estimatePixelWidth(clean, spec.fontSizePx);
  if (widthPx <= spec.maxWidthPx) {
    return { widthPx, maxWidthPx: spec.maxWidthPx, truncated: false, displayed: clean };
  }

  const ellipsisUnits = charUnits("…");
  const budgetUnits = (spec.maxWidthPx * 1000) / spec.fontSizePx - ellipsisUnits;
  let units = 0;
  let cut = 0;
  let lastSpace = -1;
  let index = 0;
  for (const ch of clean) {
    const w = charUnits(ch);
    if (units + w > budgetUnits) break;
    units += w;
    if (ch === " ") lastSpace = index;
    index += ch.length;
    cut = index;
  }
  // Prefer a word boundary unless that would throw away most of the text.
  const end = lastSpace > cut * 0.6 ? lastSpace : cut;
  return {
    widthPx,
    maxWidthPx: spec.maxWidthPx,
    truncated: true,
    displayed: clean.slice(0, end).trimEnd() + "…",
  };
}
