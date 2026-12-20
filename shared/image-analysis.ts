/**
 * @fileoverview Per-platform og:image size rules and the verdict derived from
 * them. One table for the web app's Image Analysis panel and the CLI, so an
 * image that is "too small" in one is "too small" in the other.
 * Isomorphic — no browser or framework dependencies.
 *
 * @module shared/image-analysis
 */

/** Minimum and recommended og:image dimensions for one platform. */
export interface ImagePlatform {
  name: string;
  minWidth: number;
  minHeight: number;
  recWidth: number;
  recHeight: number;
  description: string;
}

export const IMAGE_PLATFORMS: readonly ImagePlatform[] = [
  { name: "Facebook", minWidth: 200, minHeight: 200, recWidth: 1200, recHeight: 630, description: "Feed & link shares" },
  { name: "LinkedIn", minWidth: 200, minHeight: 200, recWidth: 1200, recHeight: 627, description: "Post shares" },
  { name: "X (Twitter)", minWidth: 300, minHeight: 157, recWidth: 1200, recHeight: 628, description: "Summary large image" },
  { name: "WhatsApp", minWidth: 300, minHeight: 200, recWidth: 1200, recHeight: 630, description: "Link previews" },
  { name: "Slack", minWidth: 200, minHeight: 200, recWidth: 800, recHeight: 418, description: "Link unfurls" },
  { name: "iMessage", minWidth: 300, minHeight: 200, recWidth: 1200, recHeight: 630, description: "Link previews" },
  { name: "Google", minWidth: 200, minHeight: 200, recWidth: 1200, recHeight: 630, description: "Discover & News" },
];

export type PlatformImageStatus = "optimal" | "acceptable" | "fail" | "unknown";

/**
 * How an image of the given size fares on one platform. A width of 0 means
 * the size is not known.
 */
export function platformImageStatus(
  width: number,
  height: number,
  platform: ImagePlatform,
): PlatformImageStatus {
  if (!width) return "unknown";
  if (width >= platform.recWidth && height >= platform.recHeight) return "optimal";
  if (width >= platform.minWidth && height >= platform.minHeight) return "acceptable";
  return "fail";
}

/**
 * The verdict across every platform: `optimal` when all are, `issues` when
 * any platform's minimum is missed, `acceptable` otherwise. Null when the
 * size is not known.
 */
export function overallImageStatus(
  width: number,
  height: number,
): "optimal" | "acceptable" | "issues" | null {
  if (!width) return null;
  const statuses = IMAGE_PLATFORMS.map((p) => platformImageStatus(width, height, p));
  if (statuses.every((s) => s === "optimal")) return "optimal";
  if (statuses.every((s) => s !== "fail")) return "acceptable";
  return "issues";
}
