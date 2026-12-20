import { defineConfig, type Plugin } from "vitest/config";
import vue from "@vitejs/plugin-vue";
import { resolve } from "path";

export default defineConfig({
  // Two Vite identities can be installed side by side (vitest's and the one
  // Nuxt and the hoisted @vitejs/plugin-vue are built on). The
  // plugin is structurally fine in both — tests run green — but TypeScript
  // sees two distinct Plugin identities and rejects the assignment. The cast
  // reconciles the identities only; drop it once vitest and Nuxt agree on a
  // Vite major.
  plugins: [vue() as Plugin],
  resolve: {
    alias: {
      "~": resolve(import.meta.dirname, "./app"),
      "@": resolve(import.meta.dirname, "./app"),
      "#shared": resolve(import.meta.dirname, "./shared"),
    },
  },
  test: {
    environment: "happy-dom",
    include: [
      "tests/unit/**/*.{test,spec}.ts",
      "tests/security/**/*.{test,spec}.ts",
      "tests/integration/**/*.{test,spec}.ts",
      "tests/cli/**/*.{test,spec}.ts",
    ],
    exclude: ["tests/e2e/**"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
      include: ["app/composables/**", "app/utils/**", "server/utils/**", "shared/**", "packages/cli/src/**"],
      exclude: ["node_modules/", ".nuxt/", "tests/"],
    },
  },
});
