<script setup lang="ts">
/**
 * @fileoverview /why — "Why do I need this?" An infographic-style page for
 * non-technical managers (and new ICJIA web developers) explaining why
 * MetaPeek exists.
 *
 * ACCURACY RULE: every number on this page comes from a source listed in
 * `sources` below, quoted as published (year and device noted). If you update
 * a figure, update its source entry in the same commit. Figures were checked
 * against the source pages on 2026-12-14.
 */

useSeoMeta({
  // The site-name suffix ("| MetaPeek") is added by @nuxtjs/seo.
  title: "Why do I need this?",
  description:
    "Why every link ICJIA shares needs working preview and search tags — the numbers, the sources, and what MetaPeek checks.",
  ogTitle: "Why do I need this? — MetaPeek",
  ogDescription:
    "Half the web shares links with no chosen image. One in three pages has no search description. Here's why that matters, and how MetaPeek catches it.",
  ogImage: "https://metapeek.icjia.app/og-image-v2.png",
  ogImageAlt:
    "MetaPeek - Open Graph & Social Sharing Meta Tag Analyzer by ICJIA",
  ogImageWidth: 1200,
  ogImageHeight: 630,
  twitterCard: "summary_large_image",
  twitterImage: "https://metapeek.icjia.app/og-image-v2.png",
  twitterImageAlt:
    "MetaPeek - Open Graph & Social Sharing Meta Tag Analyzer by ICJIA",
});

const colorMode = useColorMode();

interface Source {
  id: number;
  label: string;
  url: string;
}

const sources: Source[] = [
  {
    id: 1,
    label:
      "Pew Research Center, “Social Media and News Fact Sheet” (survey of 5,166 U.S. adults, Aug. 24–30, 2026)",
    url: "https://www.pewresearch.org/journalism/fact-sheet/social-media-and-news-fact-sheet/",
  },
  {
    id: 2,
    label:
      "HTTP Archive, Web Almanac 2024, “Structured Data” chapter (Figures 3.15–3.17)",
    url: "https://almanac.httparchive.org/en/2024/structured-data",
  },
  {
    id: 3,
    label: "HTTP Archive, Web Almanac 2025, “SEO” chapter (Figures 5.8, 5.15, 5.27, 5.50)",
    url: "https://almanac.httparchive.org/en/2025/seo",
  },
  {
    id: 4,
    label: "Meta for Developers, “Images in Link Shares”",
    url: "https://developers.facebook.com/docs/sharing/webmasters/images",
  },
  {
    id: 5,
    label:
      "IndieWeb wiki, “Twitter Cards” (X removed the preview from its Card Validator on Aug. 2, 2022)",
    url: "https://indieweb.org/Twitter_Cards",
  },
];

/** Share of web pages carrying each tag, as published. */
const adoption = [
  { tag: "Page title", code: "<title>", pct: 98.6, note: "desktop, 2025", src: 3 },
  { tag: "Search description", code: "meta description", pct: 67.7, note: "desktop, 2025", src: 3 },
  { tag: "Canonical address", code: "rel=canonical", pct: 66, note: "desktop, 2025", src: 3 },
  { tag: "Share image", code: "og:image", pct: 48, note: "desktop, 2024", src: 2 },
  { tag: "X / Twitter card", code: "twitter:card", pct: 44.2, note: "2024", src: 2 },
  { tag: "Structured data", code: "JSON-LD", pct: 43, note: "home pages, 2025", src: 3 },
  { tag: "Share-image description", code: "og:image:alt", pct: 5.6, note: "desktop, 2024", src: 2 },
];

/** Waffle cells: 100 squares, the first `filled` highlighted. */
const waffle = (filled: number) =>
  Array.from({ length: 100 }, (_, i) => ({
    x: (i % 10) * 11,
    y: Math.floor(i / 10) * 11,
    on: i < filled,
  }));

const platforms = [
  { name: "Facebook", icon: "i-simple-icons-facebook", oldWay: "Sharing Debugger — Facebook login required" },
  { name: "LinkedIn", icon: "i-simple-icons-linkedin", oldWay: "Post Inspector — LinkedIn login required" },
  { name: "X (Twitter)", icon: "i-simple-icons-x", oldWay: "No preview tool since Aug. 2022 — post it and look" },
  { name: "WhatsApp", icon: "i-simple-icons-whatsapp", oldWay: "No public preview tool — send it and look" },
  { name: "Slack", icon: "i-simple-icons-slack", oldWay: "No public preview tool — post it and look" },
  { name: "iMessage", icon: "i-simple-icons-imessage", oldWay: "No public preview tool — text it and look" },
  { name: "Google", icon: "i-simple-icons-google", oldWay: "Shows the live result only after Google indexes it" },
];

const steps = [
  {
    icon: "i-heroicons-link",
    title: "Someone shares a link",
    body: "A partner, a reporter, or our own staff pastes an ICJIA page into a post, a chat, or a text message.",
  },
  {
    icon: "i-heroicons-cpu-chip",
    title: "A robot reads hidden tags",
    body: "The platform's robot fetches the page and reads tags people never see: title, description, image. Most read only the raw page, so tags added later by JavaScript can be missed.",
  },
  {
    icon: "i-heroicons-rectangle-group",
    title: "A preview card is built",
    body: "Those tags become the card: picture, headline, summary. Missing tags mean a guessed headline, a random image, or no image at all.",
  },
  {
    icon: "i-heroicons-lock-closed",
    title: "The card is saved",
    body: "Facebook caches what it finds the first time a link is shared. Updating the image later does not update the preview on earlier shares.",
  },
];

const moments = [
  {
    icon: "i-heroicons-rocket-launch",
    when: "Before launch",
    what: "Paste the page's HTML. Works on pages that are not public yet, such as a local build or a staging copy.",
  },
  {
    icon: "i-heroicons-globe-alt",
    when: "Right after a deploy",
    what: "Enter the live address. See all seven previews, a 0–100 score, and a search-indexability verdict in one screen.",
  },
  {
    icon: "i-heroicons-wrench-screwdriver",
    when: "When a share looks wrong",
    what: "Each problem is explained in plain language, with copy-and-paste code to fix it.",
  },
  {
    icon: "i-heroicons-document-arrow-down",
    when: "When a manager asks",
    what: "Export the full report as an HTML, Markdown, or JSON file to attach to a ticket or a status update.",
  },
];
</script>

<template>
  <div class="min-h-screen bg-white text-gray-900 dark:bg-gray-950 dark:text-gray-100">
    <a href="#main-content" class="skip-link">Skip to main content</a>

    <header
      class="sticky top-0 z-50 border-b border-gray-200 bg-white/90 backdrop-blur dark:border-gray-800 dark:bg-gray-950/90"
    >
      <div class="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <NuxtLink
          to="/"
          class="-m-1 flex items-center gap-1.5 rounded-lg p-1 sm:gap-3 focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          <img
            src="~/assets/images/icjia-logo.png"
            alt="ICJIA Logo"
            width="250"
            height="175"
            class="h-9 w-auto"
          >
          <span class="text-lg font-extrabold tracking-tight sm:text-xl">MetaPeek</span>
        </NuxtLink>
        <nav aria-label="Main" class="flex items-center sm:gap-1">
          <NuxtLink
            to="/"
            class="rounded-lg px-3 py-2.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:text-gray-300 dark:hover:bg-gray-800"
          >
            Analyzer
          </NuxtLink>
          <NuxtLink
            to="/guides"
            class="rounded-lg px-3 py-2.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:text-gray-300 dark:hover:bg-gray-800"
          >
            Guides
          </NuxtLink>
          <ClientOnly>
            <button
              type="button"
              class="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg p-2.5 transition-colors hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:hover:bg-gray-800"
              :aria-label="colorMode.value === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'"
              @click="colorMode.preference = colorMode.value === 'dark' ? 'light' : 'dark'"
            >
              <UIcon
                :name="colorMode.value === 'dark' ? 'i-heroicons-sun' : 'i-heroicons-moon'"
                class="h-5 w-5 text-gray-600 dark:text-gray-400"
                aria-hidden="true"
              />
            </button>
            <template #fallback><div class="h-11 w-11" aria-hidden="true" /></template>
          </ClientOnly>
        </nav>
      </div>
    </header>

    <main id="main-content">
      <!-- ── Hero ─────────────────────────────────────────────── -->
      <section class="relative overflow-hidden border-b border-gray-200 dark:border-gray-800">
        <div
          class="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(59,130,246,0.15),transparent_60%)]"
          aria-hidden="true"
        />
        <div class="relative mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 sm:px-6 sm:py-24 lg:grid-cols-[1.4fr_1fr]">
          <div>
            <p class="text-sm font-semibold uppercase tracking-widest text-blue-700 dark:text-blue-400">
              Why do I need this?
            </p>
            <h1 class="mt-4 text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl lg:text-6xl">
              Every link we share is a
              <span class="text-blue-700 dark:text-blue-400">first impression.</span>
            </h1>
            <p class="mt-6 max-w-2xl text-lg text-gray-700 dark:text-gray-300 sm:text-xl">
              When an ICJIA page is shared on Facebook, LinkedIn, X, Slack, or in a
              text message, the platform builds a preview card from tags hidden in the
              page. When those tags are missing or wrong, the card comes out blank,
              broken, or misleading, and nobody at the agency sees it happen.
            </p>
            <p class="mt-4 max-w-2xl text-lg font-semibold sm:text-xl">
              MetaPeek shows us the card before the public sees it.
            </p>
          </div>

          <figure
            class="rounded-3xl border border-gray-200 bg-gray-50 p-8 text-center shadow-xl dark:border-gray-800 dark:bg-gray-900"
          >
            <p class="text-8xl font-black tracking-tight text-blue-700 dark:text-blue-400 sm:text-9xl">
              59%
            </p>
            <figcaption class="mt-4 text-lg text-gray-700 dark:text-gray-300">
              of U.S. adults get news from social media at least sometimes.
              <a href="#source-1" class="ml-0.5 inline-block min-w-5 rounded-md bg-blue-100 px-1.5 text-center align-super text-[0.7rem] font-bold leading-5 text-blue-800 no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-blue-400/20 dark:text-blue-200" aria-label="Source 1">1</a>
            </figcaption>
            <p class="mt-3 text-sm text-gray-600 dark:text-gray-400">
              That feed is where most people first meet our work, and the preview card is
              all they see before deciding whether to click.
            </p>
          </figure>
        </div>
      </section>

      <!-- ── The web gets it wrong ────────────────────────────── -->
      <section class="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
        <h2 class="text-3xl font-extrabold tracking-tight sm:text-4xl">
          Most of the web gets this wrong
        </h2>
        <p class="mt-3 max-w-3xl text-lg text-gray-700 dark:text-gray-300">
          HTTP Archive scans millions of websites every year. Here is what it finds.
        </p>

        <div class="mt-10 grid gap-6 md:grid-cols-2">
          <!-- og:image waffle -->
          <figure class="rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
            <div class="flex flex-col items-center gap-8 sm:flex-row">
              <svg
                viewBox="0 0 109 109"
                class="h-40 w-40 shrink-0"
                role="img"
                aria-label="Waffle chart: 48 of 100 squares filled"
              >
                <rect
                  v-for="(c, i) in waffle(48)"
                  :key="i"
                  :x="c.x"
                  :y="c.y"
                  width="9"
                  height="9"
                  rx="2"
                  :class="c.on ? 'fill-blue-600 dark:fill-blue-400' : 'fill-gray-200 dark:fill-gray-800'"
                />
              </svg>
              <div>
                <p class="text-5xl font-black leading-none tracking-tight sm:text-6xl">48%</p>
                <figcaption class="mt-2 text-gray-700 dark:text-gray-300">
                  of desktop web pages name a share image (<code>og:image</code>).
                  <a href="#source-2" class="ml-0.5 inline-block min-w-5 rounded-md bg-blue-100 px-1.5 text-center align-super text-[0.7rem] font-bold leading-5 text-blue-800 no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-blue-400/20 dark:text-blue-200" aria-label="Source 2">2</a>
                  On the other half, the platform guesses, or shows no picture at all.
                </figcaption>
              </div>
            </div>
          </figure>

          <!-- og:image:alt waffle -->
          <figure class="rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
            <div class="flex flex-col items-center gap-8 sm:flex-row">
              <svg
                viewBox="0 0 109 109"
                class="h-40 w-40 shrink-0"
                role="img"
                aria-label="Waffle chart: 6 of 100 squares filled"
              >
                <rect
                  v-for="(c, i) in waffle(6)"
                  :key="i"
                  :x="c.x"
                  :y="c.y"
                  width="9"
                  height="9"
                  rx="2"
                  :class="c.on ? 'fill-amber-500 dark:fill-amber-400' : 'fill-gray-200 dark:fill-gray-800'"
                />
              </svg>
              <div>
                <p class="text-5xl font-black leading-none tracking-tight sm:text-6xl">~6 in 100</p>
                <figcaption class="mt-2 text-gray-700 dark:text-gray-300">
                  pages describe their share image in text (<code>og:image:alt</code>)
                  for people who use screen readers: 5.6% of desktop pages in 2024.
                  <a href="#source-2" class="ml-0.5 inline-block min-w-5 rounded-md bg-blue-100 px-1.5 text-center align-super text-[0.7rem] font-bold leading-5 text-blue-800 no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-blue-400/20 dark:text-blue-200" aria-label="Source 2">2</a>
                  Accessibility is a legal duty for Illinois state agencies, and MetaPeek flags this gap.
                </figcaption>
              </div>
            </div>
          </figure>
        </div>

        <!-- Adoption bars: the visible values double as the table view -->
        <figure class="rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900 mt-6">
          <figcaption>
            <h3 class="text-xl font-bold">Share of web pages that include each tag</h3>
            <p class="mt-1 text-sm text-gray-600 dark:text-gray-400">
              Higher is better. Every tag below is checked by MetaPeek.
            </p>
          </figcaption>
          <ul class="mt-8 space-y-5">
            <li v-for="row in adoption" :key="row.code">
              <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <p class="font-semibold">
                  {{ row.tag }}
                  <code class="ml-1 text-sm font-normal text-gray-600 dark:text-gray-400">{{ row.code }}</code>
                </p>
                <p class="text-sm text-gray-600 dark:text-gray-400">
                  <span class="text-2xl font-black tabular-nums text-gray-900 dark:text-white">{{ row.pct }}%</span>
                  · {{ row.note }}
                  <a :href="`#source-${row.src}`" class="ml-0.5 inline-block min-w-5 rounded-md bg-blue-100 px-1.5 text-center align-super text-[0.7rem] font-bold leading-5 text-blue-800 no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-blue-400/20 dark:text-blue-200" :aria-label="`Source ${row.src}`">{{ row.src }}</a>
                </p>
              </div>
              <div class="mt-2 h-3 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-800" aria-hidden="true">
                <div
                  class="h-full rounded-full bg-blue-600 dark:bg-blue-400"
                  :style="{ width: `${row.pct}%` }"
                />
              </div>
            </li>
          </ul>
          <p class="mt-6 text-xs text-gray-600 dark:text-gray-400">
            Figures are from two HTTP Archive Web Almanac editions (2024 and 2025) and are shown as
            published, with the year and page type each one measures.
          </p>
        </figure>
      </section>

      <!-- ── How a share works ────────────────────────────────── -->
      <section class="border-y border-gray-200 bg-gray-50 dark:border-gray-800 dark:bg-gray-900/50">
        <div class="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <h2 class="text-3xl font-extrabold tracking-tight sm:text-4xl">
            What happens when someone hits “Share”
          </h2>
          <ol class="mt-10 grid gap-6 md:grid-cols-2 lg:grid-cols-4">
            <li
              v-for="(step, i) in steps"
              :key="step.title"
              class="relative rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-950"
            >
              <div class="flex items-center gap-3">
                <span
                  class="flex h-10 w-10 items-center justify-center rounded-full bg-blue-600 text-lg font-black text-white"
                  aria-hidden="true"
                >{{ i + 1 }}</span>
                <UIcon :name="step.icon" class="h-7 w-7 text-blue-700 dark:text-blue-400" aria-hidden="true" />
              </div>
              <h3 class="mt-4 text-lg font-bold">{{ step.title }}</h3>
              <p class="mt-2 text-gray-700 dark:text-gray-300">
                {{ step.body }}
                <a v-if="i === 3" href="#source-4" class="ml-0.5 inline-block min-w-5 rounded-md bg-blue-100 px-1.5 text-center align-super text-[0.7rem] font-bold leading-5 text-blue-800 no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-blue-400/20 dark:text-blue-200" aria-label="Source 4">4</a>
              </p>
            </li>
          </ol>

          <div
            class="mt-10 flex flex-col items-start gap-4 rounded-2xl border-2 border-amber-500 bg-amber-50 p-6 dark:bg-amber-950/30 sm:flex-row sm:items-center"
          >
            <UIcon name="i-heroicons-exclamation-triangle" class="h-10 w-10 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
            <p class="text-lg">
              <strong>We get one first share.</strong>
              If the tags are wrong when a press release or report first goes out, the broken card is what
              circulates. Checking before we publish costs seconds; fixing it afterward may not be possible.
            </p>
          </div>

          <!-- Facebook image spec -->
          <div class="mt-10 grid items-center gap-8 lg:grid-cols-2">
            <figure>
              <div
                class="relative flex aspect-[1200/630] w-full items-center justify-center rounded-2xl border-2 border-dashed border-blue-500 bg-blue-50 dark:bg-blue-950/30"
                role="img"
                aria-label="Diagram of a 1200 by 630 pixel share image, a 1.91 to 1 rectangle"
              >
                <span class="absolute left-1/2 top-3 -translate-x-1/2 text-sm font-bold text-blue-800 dark:text-blue-300">1200 px</span>
                <span class="absolute left-3 top-1/2 -translate-y-1/2 -rotate-90 text-sm font-bold text-blue-800 dark:text-blue-300">630 px</span>
                <span class="text-4xl font-black text-blue-800 dark:text-blue-300 sm:text-5xl">1.91 : 1</span>
              </div>
            </figure>
            <div>
              <h3 class="text-2xl font-bold">The right picture has exact rules</h3>
              <ul class="mt-4 space-y-3 text-gray-700 dark:text-gray-300">
                <li><strong class="text-gray-900 dark:text-white">1200 × 630 px</strong>: Facebook's recommended size for sharp previews.</li>
                <li><strong class="text-gray-900 dark:text-white">1.91 : 1</strong>: the shape to aim for. Other shapes get cropped.</li>
                <li><strong class="text-gray-900 dark:text-white">200 × 200 px</strong>: the smallest image Facebook accepts.</li>
                <li><strong class="text-gray-900 dark:text-white">8 MB</strong>: the largest file allowed.</li>
              </ul>
              <p class="mt-4 text-sm text-gray-600 dark:text-gray-400">
                Source: Meta for Developers.
                <a href="#source-4" class="ml-0.5 inline-block min-w-5 rounded-md bg-blue-100 px-1.5 text-center align-super text-[0.7rem] font-bold leading-5 text-blue-800 no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-blue-400/20 dark:text-blue-200" aria-label="Source 4">4</a>
                Every platform crops a little differently. MetaPeek checks the image against all seven and
                can show each platform's crop.
              </p>
            </div>
          </div>
        </div>
      </section>

      <!-- ── SEO ──────────────────────────────────────────────── -->
      <section class="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
        <h2 class="text-3xl font-extrabold tracking-tight sm:text-4xl">
          Search is the other half
        </h2>
        <p class="mt-3 max-w-3xl text-lg text-gray-700 dark:text-gray-300">
          The same hidden tags decide how ICJIA pages appear on Google, and sometimes whether they appear
          at all.
        </p>

        <div class="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          <div class="rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
            <p class="text-5xl font-black leading-none tracking-tight sm:text-6xl">1 in 3</p>
            <p class="mt-2 text-gray-700 dark:text-gray-300">
              web pages have <strong>no search description</strong>. Only 67.7% of desktop pages had one in 2025.
              <a href="#source-3" class="ml-0.5 inline-block min-w-5 rounded-md bg-blue-100 px-1.5 text-center align-super text-[0.7rem] font-bold leading-5 text-blue-800 no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-blue-400/20 dark:text-blue-200" aria-label="Source 3">3</a>
              Without one, Google writes its own summary from whatever text it finds.
            </p>
          </div>
          <div class="rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
            <p class="text-5xl font-black leading-none tracking-tight sm:text-6xl">1 in 3</p>
            <p class="mt-2 text-gray-700 dark:text-gray-300">
              pages have <strong>no canonical tag</strong> (66% have one).
              <a href="#source-3" class="ml-0.5 inline-block min-w-5 rounded-md bg-blue-100 px-1.5 text-center align-super text-[0.7rem] font-bold leading-5 text-blue-800 no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-blue-400/20 dark:text-blue-200" aria-label="Source 3">3</a>
              That tag tells Google which address is the real one when the same page can be reached
              more than one way.
            </p>
          </div>
          <div class="rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
            <p class="text-5xl font-black leading-none tracking-tight sm:text-6xl">98.6%</p>
            <p class="mt-2 text-gray-700 dark:text-gray-300">
              of desktop pages have a title.
              <a href="#source-3" class="ml-0.5 inline-block min-w-5 rounded-md bg-blue-100 px-1.5 text-center align-super text-[0.7rem] font-bold leading-5 text-blue-800 no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-blue-400/20 dark:text-blue-200" aria-label="Source 3">3</a>
              Having one is easy; making it fit is harder. Google cuts titles that run too wide, so
              MetaPeek measures yours in pixels, the way Google does.
            </p>
          </div>
          <div class="rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
            <p class="text-5xl font-black leading-none tracking-tight sm:text-6xl">3.5%</p>
            <p class="mt-2 text-gray-700 dark:text-gray-300">
              of desktop pages tell search engines <strong>“don't list me”</strong> (<code>noindex</code>).
              <a href="#source-3" class="ml-0.5 inline-block min-w-5 rounded-md bg-blue-100 px-1.5 text-center align-super text-[0.7rem] font-bold leading-5 text-blue-800 no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-blue-400/20 dark:text-blue-200" aria-label="Source 3">3</a>
              Sometimes on purpose; sometimes it's a leftover from a test site. MetaPeek gives a one-line
              verdict: indexable or not, and why.
            </p>
          </div>
          <div class="rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
            <p class="text-5xl font-black leading-none tracking-tight sm:text-6xl">43%</p>
            <p class="mt-2 text-gray-700 dark:text-gray-300">
              of home pages include <strong>structured data</strong> (JSON-LD), the labels that help search
              engines and AI tools understand who published a page and what it is.
              <a href="#source-3" class="ml-0.5 inline-block min-w-5 rounded-md bg-blue-100 px-1.5 text-center align-super text-[0.7rem] font-bold leading-5 text-blue-800 no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-blue-400/20 dark:text-blue-200" aria-label="Source 3">3</a>
              MetaPeek validates 28 common types.
            </p>
          </div>
          <div class="rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
            <UIcon name="i-heroicons-arrows-right-left" class="h-12 w-12 text-blue-700 dark:text-blue-400" aria-hidden="true" />
            <p class="mt-2 text-gray-700 dark:text-gray-300">
              <strong>Social tags now feed search, too.</strong> Since 2024, Google's documentation lists
              <code>og:title</code> as one of the sources it uses for the headline in search results.
              <a href="#source-2" class="ml-0.5 inline-block min-w-5 rounded-md bg-blue-100 px-1.5 text-center align-super text-[0.7rem] font-bold leading-5 text-blue-800 no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-blue-400/20 dark:text-blue-200" aria-label="Source 2">2</a>
              Fixing the share card helps the search listing as well.
            </p>
          </div>
        </div>
      </section>

      <!-- ── Old way vs MetaPeek ──────────────────────────────── -->
      <section class="border-y border-gray-200 bg-gray-50 dark:border-gray-800 dark:bg-gray-900/50">
        <div class="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <h2 class="text-3xl font-extrabold tracking-tight sm:text-4xl">
            Seven places a link shows up. One check.
          </h2>

          <dl class="mt-10 grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div class="rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900 text-center">
              <dt class="text-sm font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-400">Platforms</dt>
              <dd class="text-5xl font-black leading-none tracking-tight sm:text-6xl mt-1">7</dd>
            </div>
            <div class="rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900 text-center">
              <dt class="text-sm font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-400">Accounts needed</dt>
              <dd class="text-5xl font-black leading-none tracking-tight sm:text-6xl mt-1">0</dd>
            </div>
            <div class="rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900 text-center">
              <dt class="text-sm font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-400">Cost</dt>
              <dd class="text-5xl font-black leading-none tracking-tight sm:text-6xl mt-1">$0</dd>
            </div>
            <div class="rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900 text-center">
              <dt class="text-sm font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-400">Ads or tracking</dt>
              <dd class="text-5xl font-black leading-none tracking-tight sm:text-6xl mt-1">None</dd>
            </div>
          </dl>

          <div class="relative mt-10 overflow-x-auto rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-950">
            <table class="w-full min-w-[560px] text-left">
              <caption class="sr-only">Checking a link preview: without MetaPeek and with it</caption>
              <thead class="border-b border-gray-200 text-sm uppercase tracking-wider text-gray-600 dark:border-gray-800 dark:text-gray-400">
                <tr>
                  <th scope="col" class="px-5 py-4">Platform</th>
                  <th scope="col" class="px-5 py-4">Without MetaPeek</th>
                  <th scope="col" class="px-5 py-4">With MetaPeek</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-200 dark:divide-gray-800">
                <tr v-for="p in platforms" :key="p.name">
                  <th scope="row" class="px-5 py-4 font-semibold">
                    <span class="flex items-center gap-3">
                      <UIcon :name="p.icon" class="h-5 w-5 text-gray-600 dark:text-gray-400" aria-hidden="true" />
                      {{ p.name }}
                    </span>
                  </th>
                  <td class="px-5 py-4 text-gray-700 dark:text-gray-300">
                    {{ p.oldWay }}
                    <a v-if="p.name === 'X (Twitter)'" href="#source-5" class="ml-0.5 inline-block min-w-5 rounded-md bg-blue-100 px-1.5 text-center align-super text-[0.7rem] font-bold leading-5 text-blue-800 no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-blue-400/20 dark:text-blue-200" aria-label="Source 5">5</a>
                  </td>
                  <td class="px-5 py-4">
                    <span class="flex items-center gap-2 font-medium text-emerald-700 dark:text-emerald-400">
                      <UIcon name="i-heroicons-check-circle" class="h-5 w-5 shrink-0" aria-hidden="true" />
                      Previewed on the same screen
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <!-- ── For a new ICJIA web developer ────────────────────── -->
      <section class="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
        <h2 class="text-3xl font-extrabold tracking-tight sm:text-4xl">
          When a new ICJIA web developer reaches for it
        </h2>
        <p class="mt-3 max-w-3xl text-lg text-gray-700 dark:text-gray-300">
          No training and no sign-up: open the page, enter an address, read the results.
        </p>
        <div class="mt-10 grid gap-6 sm:grid-cols-2">
          <div v-for="m in moments" :key="m.when" class="rounded-2xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900 flex gap-5">
            <UIcon :name="m.icon" class="h-10 w-10 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
            <div>
              <h3 class="text-xl font-bold">{{ m.when }}</h3>
              <p class="mt-1 text-gray-700 dark:text-gray-300">{{ m.what }}</p>
            </div>
          </div>
        </div>

        <div
          class="mt-12 rounded-3xl bg-gradient-to-br from-blue-700 to-blue-900 p-8 text-white shadow-xl sm:p-12"
        >
          <p class="text-2xl font-extrabold leading-snug sm:text-3xl">
            Built by ICJIA, for the people who publish ICJIA's work: open source, free, and private.
          </p>
          <p class="mt-4 max-w-3xl text-lg text-blue-50">
            Our own <code class="text-white">illinois.gov</code> sites get more generous usage limits. A quick
            check before publishing protects every press release, report, and grant notice we share.
          </p>
          <NuxtLink
            to="/"
            class="mt-8 inline-flex items-center gap-2 rounded-xl bg-white px-6 py-3 text-lg font-bold text-blue-900 transition-colors hover:bg-blue-50 focus:outline-none focus:ring-4 focus:ring-white/60"
          >
            Check a page now
            <UIcon name="i-heroicons-arrow-right" class="h-5 w-5" aria-hidden="true" />
          </NuxtLink>
        </div>
      </section>

      <!-- ── Sources ──────────────────────────────────────────── -->
      <section
        id="sources"
        class="mx-auto max-w-6xl border-t border-gray-200 px-4 py-12 dark:border-gray-800 sm:px-6"
      >
        <h2 class="text-xl font-bold">Sources</h2>
        <p class="mt-1 text-sm text-gray-600 dark:text-gray-400">
          Every figure on this page is quoted from these sources as published. Checked December 14, 2026.
        </p>
        <ol class="mt-4 space-y-2 text-sm text-gray-700 dark:text-gray-300">
          <li v-for="s in sources" :id="`source-${s.id}`" :key="s.id" class="flex gap-3">
            <span class="font-bold tabular-nums">{{ s.id }}.</span>
            <a :href="s.url" target="_blank" rel="noopener noreferrer" class="underline hover:text-gray-900 dark:hover:text-white">
              {{ s.label }}
            </a>
          </li>
        </ol>
      </section>
    </main>
  </div>
</template>
