<script setup lang="ts">
/**
 * @fileoverview /guides/<slug> — one guide. The text is data
 * (shared/guide-content.ts) rendered block by block; nothing is inserted as
 * HTML. Every guide is prerendered (see nuxt.config.ts).
 */
import { guidePath } from "#shared/guides";
import { getGuide } from "#shared/guide-content";

const route = useRoute();
const found = getGuide(String(route.params.slug));
if (!found) {
  throw createError({ statusCode: 404, statusMessage: "Guide not found", fatal: true });
}
const guide = found;

const site = useSiteConfig();
const image = `${site.url}/og-image-v2.png`;
const url = `${site.url}${guidePath(guide.slug)}`;

useSeoMeta({
  // The site-name suffix ("| MetaPeek") is added by @nuxtjs/seo.
  title: guide.title,
  description: guide.summary,
  ogTitle: `${guide.title} — MetaPeek`,
  ogDescription: guide.summary,
  ogType: "article",
  ogImage: image,
  ogImageAlt: "MetaPeek - Open Graph & Social Sharing Meta Tag Analyzer by ICJIA",
  ogImageWidth: 1200,
  ogImageHeight: 630,
  articlePublishedTime: guide.updated,
  articleModifiedTime: guide.updated,
  twitterCard: "summary_large_image",
  twitterImage: image,
  twitterImageAlt: "MetaPeek - Open Graph & Social Sharing Meta Tag Analyzer by ICJIA",
});

// The guides ask for a type, an author and dates; this page states its own.
useHead({
  script: [
    {
      type: "application/ld+json",
      innerHTML: JSON.stringify({
        "@context": "https://schema.org",
        "@type": "TechArticle",
        headline: guide.title,
        description: guide.summary,
        url,
        image,
        datePublished: guide.updated,
        dateModified: guide.updated,
        author: {
          "@type": "GovernmentOrganization",
          name: "Illinois Criminal Justice Information Authority",
          url: "https://icjia.illinois.gov",
        },
      }),
    },
  ],
});

const sections = guide.blocks.flatMap((block) => (block.kind === "h2" ? [block] : []));
const related = guide.related.flatMap((slug) => {
  const other = getGuide(slug);
  return other ? [other] : [];
});
const updated = new Date(`${guide.updated}T12:00:00Z`).toLocaleDateString("en-US", {
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});
</script>

<template>
  <div class="min-h-screen bg-white text-gray-900 dark:bg-gray-950 dark:text-gray-100">
    <a href="#main-content" class="skip-link">Skip to main content</a>
    <GuideHeader />

    <main id="main-content" class="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
      <nav aria-label="Breadcrumb" class="text-sm text-gray-600 dark:text-gray-400">
        <NuxtLink
          to="/guides"
          class="font-medium text-blue-700 underline underline-offset-2 hover:text-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:text-blue-400 dark:hover:text-blue-200"
        >Guides</NuxtLink>
        <span aria-hidden="true" class="mx-2">/</span>
        <span aria-current="page">{{ guide.title }}</span>
      </nav>

      <article>
        <h1 class="mt-5 text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl">
          {{ guide.title }}
        </h1>
        <p class="mt-4 text-lg text-gray-700 dark:text-gray-300">{{ guide.summary }}</p>

        <dl class="mt-5 space-y-1 text-sm text-gray-600 dark:text-gray-400">
          <div class="flex flex-wrap gap-x-2">
            <dt class="font-semibold">Explains these checks:</dt>
            <dd>{{ guide.explains.join(" · ") }}</dd>
          </div>
          <div class="flex flex-wrap gap-x-2">
            <dt class="font-semibold">Checked against the analyzer:</dt>
            <dd><time :datetime="guide.updated">{{ updated }}</time></dd>
          </div>
        </dl>

        <nav
          v-if="sections.length > 1"
          aria-label="On this page"
          class="mt-8 rounded-xl border border-gray-200 bg-gray-50 p-5 dark:border-gray-800 dark:bg-gray-900"
        >
          <h2 class="text-sm font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-400">
            On this page
          </h2>
          <ul class="mt-2 space-y-1.5">
            <li v-for="section in sections" :key="section.id">
              <a
                :href="`#${section.id}`"
                class="text-blue-700 underline underline-offset-2 hover:text-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:text-blue-400 dark:hover:text-blue-200"
              >{{ section.text }}</a>
            </li>
          </ul>
        </nav>

        <div class="mt-8 space-y-5 text-[1.0625rem] leading-relaxed text-gray-800 dark:text-gray-200">
          <template v-for="(block, index) in guide.blocks" :key="index">
            <h2
              v-if="block.kind === 'h2'"
              :id="block.id"
              class="scroll-mt-24 pt-5 text-2xl font-bold tracking-tight text-gray-900 dark:text-white"
            >
              {{ block.text }}
            </h2>

            <p v-else-if="block.kind === 'p'"><GuideInline :text="block.text" /></p>

            <ul v-else-if="block.kind === 'list'" class="list-disc space-y-2 pl-6">
              <li v-for="(item, i) in block.items" :key="i"><GuideInline :text="item" /></li>
            </ul>

            <ol v-else-if="block.kind === 'steps'" class="list-decimal space-y-2 pl-6">
              <li v-for="(item, i) in block.items" :key="i"><GuideInline :text="item" /></li>
            </ol>

            <figure v-else-if="block.kind === 'code'">
              <figcaption class="mb-1.5 text-sm font-semibold text-gray-700 dark:text-gray-300">
                {{ block.label }}
              </figcaption>
              <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
              <pre
                tabindex="0"
                :aria-label="`Code: ${block.label}`"
                class="overflow-x-auto rounded-lg border border-gray-200 bg-gray-50 p-4 font-mono text-sm leading-6 text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-100"
              ><code>{{ block.code }}</code></pre>
            </figure>

            <div
              v-else-if="block.kind === 'table'"
              tabindex="0"
              role="region"
              :aria-label="`Table: ${block.head.filter(Boolean).join(', ')}`"
              class="overflow-x-auto rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-800"
            >
              <table class="w-full min-w-[32rem] border-collapse text-left text-[0.95rem]">
                <thead class="bg-gray-50 dark:bg-gray-900">
                  <tr>
                    <th
                      v-for="(cell, i) in block.head"
                      :key="i"
                      scope="col"
                      class="border-b border-gray-200 px-4 py-2.5 font-semibold dark:border-gray-800"
                    >
                      <template v-if="cell">{{ cell }}</template>
                      <span v-else class="sr-only">Item</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(row, r) in block.rows"
                    :key="r"
                    class="border-b border-gray-200 last:border-b-0 dark:border-gray-800"
                  >
                    <template v-for="(cell, c) in row" :key="c">
                      <th v-if="c === 0" scope="row" class="px-4 py-2.5 align-top font-medium">
                        <GuideInline :text="cell" />
                      </th>
                      <td v-else class="px-4 py-2.5 align-top"><GuideInline :text="cell" /></td>
                    </template>
                  </tr>
                </tbody>
              </table>
            </div>

            <aside
              v-else-if="block.kind === 'note'"
              aria-label="Note"
              class="rounded-lg border-l-4 border-blue-600 bg-blue-50 p-4 text-[0.975rem] text-gray-800 dark:border-blue-400 dark:bg-blue-950/40 dark:text-gray-200"
            >
              <GuideInline :text="block.text" />
            </aside>
          </template>
        </div>
      </article>

      <div
        class="mt-12 rounded-xl border border-gray-200 bg-gray-50 p-6 dark:border-gray-800 dark:bg-gray-900"
      >
        <h2 class="text-lg font-semibold">Changed something? Check it.</h2>
        <p class="mt-1 text-gray-700 dark:text-gray-300">
          The analyzer reads the page the way a crawler does and tells you whether the fix took.
        </p>
        <NuxtLink
          to="/"
          class="mt-4 inline-flex min-h-[44px] items-center rounded-lg bg-blue-700 px-5 font-semibold text-white transition-colors hover:bg-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 dark:focus:ring-offset-gray-950"
        >
          Analyze a page
        </NuxtLink>
      </div>

      <section v-if="related.length > 0" aria-labelledby="related-guides" class="mt-12">
        <h2 id="related-guides" class="text-xl font-bold tracking-tight">Related guides</h2>
        <ul class="mt-4 space-y-3">
          <li v-for="other in related" :key="other.slug">
            <NuxtLink
              :to="guidePath(other.slug)"
              class="font-semibold text-blue-700 underline underline-offset-2 hover:text-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:text-blue-400 dark:hover:text-blue-200"
            >{{ other.title }}</NuxtLink>
            <span class="block text-sm text-gray-700 dark:text-gray-300">{{ other.summary }}</span>
          </li>
        </ul>
      </section>
    </main>
  </div>
</template>
