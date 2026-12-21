<script setup lang="ts">
/**
 * @fileoverview /guides — the list of guides, grouped. Each guide explains
 * one or more of the analyzer's checks; the text is in shared/guide-content.ts.
 */
import { GUIDE_GROUPS, guidePath } from "#shared/guides";
import { GUIDES } from "#shared/guide-content";

const site = useSiteConfig();
const image = `${site.url}/og-image-v2.png`;
const description =
  "Short guides to what MetaPeek checks: link previews, search indexing and the files AI systems read. What each check looks for, and how to fix it.";

useSeoMeta({
  // The site-name suffix ("| MetaPeek") is added by @nuxtjs/seo.
  title: "Guides",
  description,
  ogTitle: "Guides — MetaPeek",
  ogDescription: description,
  ogType: "website",
  ogImage: image,
  ogImageAlt: "MetaPeek - Open Graph & Social Sharing Meta Tag Analyzer by ICJIA",
  ogImageWidth: 1200,
  ogImageHeight: 630,
  twitterCard: "summary_large_image",
  twitterImage: image,
  twitterImageAlt: "MetaPeek - Open Graph & Social Sharing Meta Tag Analyzer by ICJIA",
});

const groups = GUIDE_GROUPS.map((group) => ({
  ...group,
  guides: GUIDES.filter((guide) => guide.group === group.id),
}));
</script>

<template>
  <div class="min-h-screen bg-white text-gray-900 dark:bg-gray-950 dark:text-gray-100">
    <a href="#main-content" class="skip-link">Skip to main content</a>
    <GuideHeader />

    <main id="main-content" class="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-16">
      <p class="text-sm font-semibold uppercase tracking-widest text-blue-700 dark:text-blue-400">
        Guides
      </p>
      <h1 class="mt-3 text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl">
        What each check means, and how to fix it
      </h1>
      <p class="mt-5 max-w-3xl text-lg text-gray-700 dark:text-gray-300">
        Every guide here explains checks the analyzer runs, using the same rules
        the analyzer uses. When a check on your page does not pass, its
        “How to fix this” link brings you to the right one.
      </p>

      <section
        v-for="group in groups"
        :key="group.id"
        :aria-labelledby="`group-${group.id}`"
        class="mt-12"
      >
        <h2 :id="`group-${group.id}`" class="text-2xl font-bold tracking-tight">
          {{ group.title }}
        </h2>
        <p class="mt-1 text-gray-700 dark:text-gray-300">{{ group.blurb }}</p>
        <ul class="mt-5 grid gap-4 sm:grid-cols-2">
          <li v-for="guide in group.guides" :key="guide.slug">
            <NuxtLink
              :to="guidePath(guide.slug)"
              class="block h-full rounded-xl border border-gray-200 p-5 transition-colors hover:border-blue-400 hover:bg-blue-50/50 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-800 dark:hover:border-blue-500 dark:hover:bg-blue-950/30"
            >
              <span class="block text-lg font-semibold text-blue-700 dark:text-blue-400">
                {{ guide.title }}
              </span>
              <span class="mt-2 block text-sm text-gray-700 dark:text-gray-300">
                {{ guide.summary }}
              </span>
            </NuxtLink>
          </li>
        </ul>
      </section>

      <div
        class="mt-14 rounded-xl border border-gray-200 bg-gray-50 p-6 dark:border-gray-800 dark:bg-gray-900"
      >
        <h2 class="text-lg font-semibold">Not sure where to start?</h2>
        <p class="mt-1 text-gray-700 dark:text-gray-300">
          Run your page through the analyzer. Anything that needs attention links to its guide.
        </p>
        <NuxtLink
          to="/"
          class="mt-4 inline-flex min-h-[44px] items-center rounded-lg bg-blue-700 px-5 font-semibold text-white transition-colors hover:bg-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 dark:focus:ring-offset-gray-950"
        >
          Analyze a page
        </NuxtLink>
      </div>
    </main>
  </div>
</template>
