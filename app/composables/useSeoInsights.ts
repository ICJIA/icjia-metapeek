/**
 * @fileoverview Vue composable for SEO insights assessment.
 * Wraps the shared seo-insights logic with reactive state.
 *
 * The result is derived: page-level inputs arrive with the fetch, site-level
 * ones (robots.txt, sitemap) arrive later from /api/ai-check, and a
 * JavaScript render adds a raw-vs-rendered comparison. Each can be set
 * independently and the result recomputes.
 *
 * @module composables/useSeoInsights
 */

import { assessSeoInsights } from "#shared/seo-insights";
import type { SeoInsightsOptions } from "#shared/seo-insights";
import type { MetaTags, SeoInsightsResult } from "#shared/types";

export type { SeoInsightsResult, SeoInsightCheck } from "#shared/types";

/** What is known about the response the page came from. */
export type SeoPageContext = Pick<
  SeoInsightsOptions,
  "pageUrl" | "statusCode" | "redirectChain" | "xRobotsTag" | "renderDiff"
>;

/** Site-level files, fetched separately from the page. */
export type SeoSiteContext = Pick<SeoInsightsOptions, "robotsTxt" | "sitemap">;

/**
 * Composable for SEO insights (advisory, non-scoring checks).
 *
 * @returns Object with assess functions and reactive state
 */
export function useSeoInsights() {
  const tags = shallowRef<MetaTags | null>(null);
  const urlMode = ref(false);
  const page = shallowRef<SeoPageContext>({});
  const site = shallowRef<SeoSiteContext>({});

  const seoInsightsResult = computed<SeoInsightsResult | null>(() =>
    tags.value
      ? assessSeoInsights(tags.value, {
          urlMode: urlMode.value,
          ...page.value,
          ...site.value,
        })
      : null,
  );

  const assessFromHtml = (parsed: MetaTags) => {
    urlMode.value = false;
    page.value = {};
    site.value = {};
    tags.value = parsed;
  };

  const assessFromUrl = (parsed: MetaTags, context: SeoPageContext = {}) => {
    urlMode.value = true;
    page.value = context;
    site.value = {};
    tags.value = parsed;
  };

  /** Supplies robots.txt and the sitemap summary once /api/ai-check answers. */
  const setSiteContext = (context: SeoSiteContext) => {
    site.value = context;
  };

  const reset = () => {
    tags.value = null;
    page.value = {};
    site.value = {};
  };

  return {
    seoInsightsResult,
    assessFromHtml,
    assessFromUrl,
    setSiteContext,
    reset,
  };
}
