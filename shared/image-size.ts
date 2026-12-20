/**
 * @fileoverview Reads an image's pixel dimensions from the first bytes of the
 * file — PNG, JPEG, GIF and WebP — without decoding it. Used by the CLI,
 * which has no browser to load the image in. Every read is bounds-checked:
 * the bytes come from whatever URL a page names as its og:image.
 * Isomorphic — no browser or framework dependencies.
 *
 * @module shared/image-size
 */

export interface ImageDimensions {
  width: number;
  height: number;
  format: "PNG" | "JPG" | "GIF" | "WEBP";
}

const u16be = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!;
const u16le = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8);
const u24le = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);
const u32be = (b: Uint8Array, i: number) =>
  b[i]! * 0x1000000 + ((b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!);
const ascii = (b: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...b.subarray(from, to));

function readPng(b: Uint8Array): ImageDimensions | null {
  if (b.length < 24 || ascii(b, 1, 4) !== "PNG" || b[0] !== 0x89) return null;
  return { width: u32be(b, 16), height: u32be(b, 20), format: "PNG" };
}

function readGif(b: Uint8Array): ImageDimensions | null {
  if (b.length < 10) return null;
  const magic = ascii(b, 0, 6);
  if (magic !== "GIF87a" && magic !== "GIF89a") return null;
  return { width: u16le(b, 6), height: u16le(b, 8), format: "GIF" };
}

function readJpeg(b: Uint8Array): ImageDimensions | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  // Walk the segments to the first start-of-frame marker. Each step moves
  // forward by at least two bytes, so the loop is bounded by the input.
  while (i + 9 <= b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1]!;
    if (marker === 0xff) {
      i += 1; // fill byte
      continue;
    }
    // SOF0–SOF15, except DHT (C4), JPG (C8) and DAC (CC), which share the range.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { width: u16be(b, i + 7), height: u16be(b, i + 5), format: "JPG" };
    }
    const length = u16be(b, i + 2);
    if (length < 2) return null;
    i += 2 + length;
  }
  return null;
}

function readWebp(b: Uint8Array): ImageDimensions | null {
  if (b.length < 30 || ascii(b, 0, 4) !== "RIFF" || ascii(b, 8, 12) !== "WEBP") return null;
  const chunk = ascii(b, 12, 16);
  if (chunk === "VP8 ") {
    return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff, format: "WEBP" };
  }
  if (chunk === "VP8L") {
    const b0 = b[21]!, b1 = b[22]!, b2 = b[23]!, b3 = b[24]!;
    return {
      width: (((b1 & 0x3f) << 8) | b0) + 1,
      height: (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) + 1,
      format: "WEBP",
    };
  }
  if (chunk === "VP8X") {
    return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1, format: "WEBP" };
  }
  return null;
}

/**
 * @param bytes - The start of the file; 64 KB is enough for any of the formats
 * @returns The dimensions, or null when the format is not one of the four or
 *   the bytes do not reach the header that carries the size
 */
export function readImageDimensions(bytes: Uint8Array): ImageDimensions | null {
  for (const read of [readPng, readJpeg, readGif, readWebp]) {
    const found = read(bytes);
    if (found && found.width > 0 && found.height > 0) return found;
  }
  return null;
}
