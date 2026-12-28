<script setup lang="ts">
/** The header of the guide pages: logo, Analyzer, Guides, colour mode. */
const colorMode = useColorMode();
const navLink =
  "rounded-lg px-3 py-2.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:text-gray-300 dark:hover:bg-gray-800";
</script>

<template>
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
        <NuxtLink to="/" :class="navLink">Analyzer</NuxtLink>
        <NuxtLink to="/guides" :class="navLink">Guides</NuxtLink>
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
</template>
