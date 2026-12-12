// Lives in app/ (Nuxt 4's srcDir). Nuxt 4.7 stopped reading a root-level
// app.config.ts: left at the repo root this file was silently ignored and the
// whole UI fell back to the default green primary — caught only by the
// Playwright colour-contrast checks, not by the build or the unit tests.
export default defineAppConfig({
  ui: {
    // Clean, neutral primary color for Swiss design aesthetic
    colors: {
      primary: 'neutral',
      secondary: 'blue',
      success: 'emerald',
      warning: 'amber',
      error: 'red'
    }
    // The Nuxt UI v2-style `card` / `button` overrides (rounded, shadow, ring,
    // font) that used to follow were never valid Nuxt UI v4 theme keys — v4
    // themes components through `slots` — so they had no effect and are gone.
  }
})
