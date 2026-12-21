<script setup lang="ts">
/**
 * "How to fix this" under a check that did not pass: a link to the guide
 * that explains it, when there is one.
 */
import { guidePath, guideSlugFor, type GuidePanel } from "#shared/guides";
import { getGuide } from "#shared/guide-content";

const props = defineProps<{ panel: GuidePanel; checkId: string }>();
const guide = computed(() => {
  const slug = guideSlugFor(props.panel, props.checkId);
  return slug ? getGuide(slug) : undefined;
});
</script>

<template>
  <p v-if="guide" class="mt-1.5 text-xs">
    <NuxtLink
      :to="guidePath(guide.slug)"
      class="inline-flex items-center gap-1 font-medium text-blue-700 underline underline-offset-2 hover:text-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:text-blue-400 dark:hover:text-blue-200"
    >
      <UIcon name="i-heroicons-book-open" class="h-3.5 w-3.5" aria-hidden="true" />
      How to fix this<span class="sr-only">: {{ guide.title }}</span>
    </NuxtLink>
  </p>
</template>
