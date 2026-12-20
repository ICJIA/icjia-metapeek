/**
 * @fileoverview Vue composable for AI readiness assessment.
 * Combines parsed meta tags with server-fetched robots.txt/llms.txt data.
 *
 * @module composables/useAiReadiness
 */

import { assessAiReadiness } from "#shared/ai-readiness";
import type { MetaTags, AiReadinessResult, AiCheckResponse } from "#shared/types";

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
   * The server's probe of the og:image from the last /api/ai-check: whether
   * the URL answers, and with what content type. Null until it has answered,
   * in paste mode, and when nothing definite was learned.
   */
  const imageProbe = shallowRef<AiCheckResponse["image"]>(null);

  /**
   * Runs AI readiness assessment for paste HTML mode (no server fetch needed).
   */
  const assessFromHtml = (tags: MetaTags) => {
    siteFiles.value = null;
    imageProbe.value = null;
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
    assessFromHtml,
    assessFromUrl,
    reset,
  };
}
