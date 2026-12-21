/**
 * @fileoverview Vue composable for AI readiness assessment.
 * Combines parsed meta tags with server-fetched robots.txt/llms.txt data.
 *
 * @module composables/useAiReadiness
 */

import { assessAiReadiness } from "#shared/ai-readiness";
import type {
  MetaTags,
  AiReadinessResult,
  AiCheckResponse,
  ImageProbeResponse,
} from "#shared/types";

export type { AiReadinessResult, AiReadinessCheck } from "#shared/types";

/**
 * Composable for AI readiness assessment.
 *
 * @returns Object with assess functions and reactive state
 */
export function useAiReadiness() {
  let runId = 0;
  const aiResult = ref<AiReadinessResult | null>(null);
  const aiLoading = ref(false);
  /**
   * robots.txt and the sitemap summary from the last /api/ai-check, for the
   * SEO checks that need them. Null until a URL-mode check has answered.
   */
  const siteFiles = shallowRef<{
    robotsTxt: string | null;
    sitemap: AiCheckResponse["sitemap"];
  } | null>(null);

  /**
   * The server's probe of the og:image: whether the URL answers, and with
   * what content type. It arrives with /api/ai-check in URL mode and from
   * /api/image-probe in paste mode. Null until it has answered and when
   * nothing definite was learned.
   */
  const imageProbe = shallowRef<AiCheckResponse["image"]>(null);
  let probeRunId = 0;

  /**
   * Paste mode: asks the server about the og:image alone. Only the image URL
   * is sent; the pasted HTML never leaves the browser. Any failure (offline,
   * rate limited) leaves the probe null, which never penalizes the page.
   */
  const probeImage = async (imageUrl: string | undefined) => {
    const run = ++probeRunId;
    imageProbe.value = null;
    if (!imageUrl) return;
    try {
      const response = await $fetch<ImageProbeResponse>("/api/image-probe", {
        params: { url: imageUrl },
      });
      if (run === probeRunId) imageProbe.value = response.image ?? null;
    } catch {
      // unknown: the browser's own verdict stands
    }
  };

  /**
   * Runs AI readiness assessment for paste HTML mode (no server fetch needed).
   */
  const assessFromHtml = (tags: MetaTags) => {
    siteFiles.value = null;
    aiResult.value = assessAiReadiness(tags, { pasteMode: true });
  };

  /**
   * Runs AI readiness assessment for URL fetch mode.
   * Fetches robots.txt and llms.txt via /api/ai-check, then combines with meta tags.
   *
   * @param imageUrl - The page's og:image as an absolute URL; probed by the
   *   same request, so it costs no extra call
   */
  const assessFromUrl = async (tags: MetaTags, url: string, imageUrl?: string) => {
    aiLoading.value = true;
    siteFiles.value = null;
    probeRunId++;
    imageProbe.value = null;
    const run = ++runId;

    try {
      const response = await $fetch<AiCheckResponse>("/api/ai-check", {
        params: imageUrl ? { url, image: imageUrl } : { url },
      });
      if (run !== runId) return; // superseded by a newer analysis or a reset
      imageProbe.value = response.image ?? null;
      siteFiles.value = {
        robotsTxt: response.robotsTxt,
        sitemap: response.sitemap ?? null,
      };

      aiResult.value = assessAiReadiness(tags, {
        robotsTxt: response.robotsTxt,
        llmsTxt: response.llmsTxt,
        ardJson: response.ardJson ?? null,
      });
    } catch {
      if (run !== runId) return;
      // If the ai-check endpoint fails, still run HTML-only checks
      aiResult.value = assessAiReadiness(tags, {
        robotsTxt: null,
        llmsTxt: null,
      });
    } finally {
      if (run === runId) aiLoading.value = false;
    }
  };

  const reset = () => {
    runId++;
    probeRunId++;
    siteFiles.value = null;
    imageProbe.value = null;
    aiResult.value = null;
    aiLoading.value = false;
  };

  return {
    aiResult: readonly(aiResult),
    aiLoading: readonly(aiLoading),
    siteFiles,
    imageProbe,
    probeImage,
    assessFromHtml,
    assessFromUrl,
    reset,
  };
}
