<script setup lang="ts">
/**
 * Guide text with its two inline marks, `code` and [links](url), rendered as
 * elements. No v-html: every segment is text.
 */
import { parseInline } from "#shared/guides";

const props = defineProps<{ text: string }>();
const segments = computed(() => parseInline(props.text));
</script>

<template>
  <span>
    <template v-for="(segment, index) in segments" :key="index">
      <code
        v-if="segment.kind === 'code'"
        class="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[0.9em] text-gray-900 dark:bg-gray-800 dark:text-gray-100"
      >{{ segment.text }}</code>
      <a
        v-else-if="segment.kind === 'link' && segment.external"
        :href="segment.href"
        target="_blank"
        rel="noopener noreferrer"
        class="font-medium text-blue-700 underline underline-offset-2 hover:text-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:text-blue-400 dark:hover:text-blue-200"
      >{{ segment.text }}<span class="sr-only"> (opens in a new tab)</span></a>
      <NuxtLink
        v-else-if="segment.kind === 'link'"
        :to="segment.href"
        class="font-medium text-blue-700 underline underline-offset-2 hover:text-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:text-blue-400 dark:hover:text-blue-200"
      >{{ segment.text }}</NuxtLink>
      <template v-else>{{ segment.text }}</template>
    </template>
  </span>
</template>
