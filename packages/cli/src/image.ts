/**
 * @fileoverview og:image analysis for the CLI. The web app learns an image's
 * size by loading it in the browser; the CLI has no browser, so it asks the
 * server-side probe whether the URL serves an image at all (the same probe
 * /api/analyze uses) and then reads the dimensions from the first bytes of
 * the file. Both answers feed the same shared verdict the web app computes.
 *
 * @module cli/image
 */

import { request } from "undici";
import { validateUrl } from "../../../server/utils/proxy";
import { probeImageUrl, createPinnedDispatcher } from "../../../server/utils/fetcher";
import { readImageDimensions } from "../../../shared/image-size";
import {
  IMAGE_PLATFORMS,
  overallImageStatus,
  platformImageStatus,
  type PlatformImageStatus,
} from "../../../shared/image-analysis";
import type { ImageAnalysisResult } from "../../../shared/types";
import metapeekConfig from "../../../metapeek.config";

export interface CliImageAnalysis extends ImageAnalysisResult {
  /** The absolute URL that was checked. */
  url: string;
  format?: string;
  /** How the image fares on each platform; absent when its size is unknown. */
  platforms?: Array<{ name: string; status: PlatformImageStatus }>;
}

const HEADER_BYTES = 65_536;
const TIMEOUT_MS = 5_000;
const MAX_REDIRECTS = 3;

/**
 * Downloads at most the first 64 KB of an image, following redirects with the
 * same per-hop validation and DNS pinning as every other request.
 *
 * @returns The bytes, or null on any failure (unknown never penalizes)
 */
async function fetchImageHeader(imageUrl: string): Promise<Uint8Array | null> {
  const deadline = AbortSignal.timeout(TIMEOUT_MS);
  let currentUrl = imageUrl;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      // http:// is allowed for an og:image, as in the server-side probe.
      const validation = await validateUrl(currentUrl, { allowHttp: true });
      if (!validation.ok) return null;
      const dispatcher = createPinnedDispatcher(validation.resolvedAddresses!);
      try {
        const { statusCode, headers, body } = await request(currentUrl, {
          method: "GET",
          headers: {
            "User-Agent": metapeekConfig.proxy.userAgent,
            Range: `bytes=0-${HEADER_BYTES - 1}`,
          },
          dispatcher,
          headersTimeout: TIMEOUT_MS,
          bodyTimeout: TIMEOUT_MS,
          signal: deadline,
        });
        // Stopping early aborts the body, and undici reports that as an
        // "error" event; without a listener it would be an uncaught exception.
        body.on("error", () => {});

        if (statusCode >= 300 && statusCode < 400) {
          await body.dump({ limit: HEADER_BYTES }).catch(() => {});
          const location = headers.location;
          if (typeof location !== "string") return null;
          currentUrl = new URL(location, currentUrl).href;
          continue;
        }
        if (statusCode < 200 || statusCode >= 300) {
          await body.dump({ limit: HEADER_BYTES }).catch(() => {});
          return null;
        }

        const chunks: Buffer[] = [];
        let received = 0;
        for await (const chunk of body) {
          chunks.push(Buffer.from(chunk));
          received += chunk.length;
          if (received >= HEADER_BYTES) break; // a server that ignored Range
        }
        return new Uint8Array(Buffer.concat(chunks).subarray(0, HEADER_BYTES));
      } finally {
        await dispatcher.close().catch(() => {});
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * @param imageUrl - Absolute http(s) URL of the og:image
 * @returns The analysis to hand to generateDiagnostics, or undefined when
 *   nothing definite could be learned (which never penalizes the page)
 */
export async function analyzeImage(
  imageUrl: string,
): Promise<CliImageAnalysis | undefined> {
  const probe = await probeImageUrl(imageUrl);
  if (probe.reachable === undefined) return undefined;

  const base = {
    url: imageUrl,
    width: 0,
    height: 0,
    overallStatus: null,
    reachable: probe.reachable,
    contentType: probe.contentType,
  } satisfies CliImageAnalysis;
  if (!probe.reachable) return base;
  if (probe.contentType && !probe.contentType.toLowerCase().startsWith("image/")) {
    return base;
  }

  const bytes = await fetchImageHeader(imageUrl);
  const size = bytes ? readImageDimensions(bytes) : null;
  if (!size) return base;

  return {
    ...base,
    width: size.width,
    height: size.height,
    format: size.format,
    overallStatus: overallImageStatus(size.width, size.height),
    platforms: IMAGE_PLATFORMS.map((p) => ({
      name: p.name,
      status: platformImageStatus(size.width, size.height, p),
    })),
  };
}
