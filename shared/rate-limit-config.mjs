/**
 * @fileoverview The rate-limit tier table — single source of truth, imported
 * by metapeek.config.ts (Nitro middleware) AND netlify/functions/fetch-spa.mjs
 * (standalone function). Plain JS with zero dependencies so esbuild can bundle
 * it into either context unchanged, exactly like rate-limit-core.mjs.
 *
 * Enforced application-level (server/middleware/rate-limit.ts + Supabase;
 * in-memory fallback without credentials). Netlify's per-route rateLimit
 * config is never read for Nitro routes (nuxt/nuxt#33721), so these are
 * the values that actually bind.
 *
 * @module shared/rate-limit-config
 */

/** @typedef {import("./rate-limit-core.mjs").RateLimitConfig} RateLimitConfig */

/** @type {RateLimitConfig} */
export const RATE_LIMIT = {
  // Targets whose host equals a suffix or ends with ".{suffix}" get the
  // lenient "trusted" tier. Everything else is "default" (strict).
  trustedSuffixes: ["illinois.gov", "icjia.app"],
  tiers: {
    trusted: { perMinute: 30, perDay: 125 },
    default: { perMinute: 5, perDay: 50 },
  },
  // Chromium renders are ~100× the cost of a plain fetch — much tighter.
  spa: {
    trusted: { perMinute: 3, perDay: 12 },
    default: { perMinute: 1, perDay: 10 },
  },
  // Site-wide daily ceilings across ALL clients — the Netlify-credit
  // backstop that per-IP limits can't provide. Hitting these returns 503.
  // Both halved in 0.18.1 (perDay 2000 → 1000, spaPerDay 100 → 50) as an
  // extra safety margin. perDay halved again in 0.23.1 (1000 → 500), with the
  // trusted per-client allowance halved with it (250 → 125) to keep the
  // quarter-of-the-budget invariant below.
  //
  // Invariant (enforced by tests/unit/rateLimitConfig.test.ts): no single
  // client's daily allowance may exceed 25% of the matching global budget.
  // The tier is chosen by the *target* URL, which the caller controls, so
  // the trusted allowance is what an abuser gets. Before 0.19.0 it was
  // 500/day against a 1000/day budget (and 60/day against a 50/day SPA
  // budget): two addresses — or one, for SPA — could turn the site off for
  // everyone until the window reset.
  global: { perDay: 500, spaPerDay: 50 },
};
