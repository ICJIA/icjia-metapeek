# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## Security Audit Summary

Security scans, **newest first**. Each entry links to the full write-up —
finding, why it mattered in this codebase, and what was done about it — in
[SECURITY-AUDIT.md](SECURITY-AUDIT.md).

| Date | Scan | Result |
|------|------|--------|
| **2026-12-21** | [Full red team / blue team audit](SECURITY-AUDIT.md#scan--2026-12-21--full-red-team--blue-team-audit-0280) | 0 critical, 2 high, 2 medium, 9 low, 2 info — **15 fixed in 0.28.0 / CLI 3.2.0**, 4 accepted. Run before the CLI's first npm release. No SSRF, rate-limit or credential bypass |
| **2026-12-14** | [Full red team / blue team audit](SECURITY-AUDIT.md#scan--2026-12-14--full-red-team--blue-team-audit-0220) | 0 critical, 3 high, 2 medium, 8 low/info — **13 fixed in 0.22.0**, 6 accepted. A hostile page rendered on Lambda could not get past the egress proxy |
| **2026-12-14** | [Residual items closed](SECURITY-AUDIT.md#scan--2026-12-14--residual-items-closed-0210) | O-1, O-2, O-6 and O-9 closed, two new findings fixed (any-port connections; `http://` og:image misreported as unreachable). The app no longer needs the service-role key; the SPA renderer reaches the network only through a validating egress proxy. Shipped in 0.21.0 |
| **2026-12-12** | [Full red team / blue team audit](SECURITY-AUDIT.md#scan--2026-12-12--full-red-team--blue-team-audit-0190) | 0 critical, 4 high, 5 medium, 12 low/info — **21 fixed in 0.19.0**; 10 residual items open or accepted. Chromium 143 → 158; audit drift (4 critical / 74 high) cleared and the disabled CI watchdog re-enabled; rate limiter no longer fails open on a NUL byte; hostile-HTML CPU and memory blowups removed |
| **2026-08-24** | [Dependency drift sweep + proxy hardening](SECURITY-AUDIT.md#scan--2026-08-24--dependency-drift-sweep--proxy-hardening) | 67 advisories found (3 critical / 33 high) after 3 months of unwatched drift. All fixed via refreshed `pnpm.overrides`; 3 remain with no upstream patch and are listed in `auditConfig.ignoreCves` (unreachable code paths). Also: SPA renderer DNS-pinned (DR-03), non-HTML responses rejected pre-download (DR-04), rate-limit table de-duplicated (DR-05), weekly CI audit added (DR-06), OG-image runtime removed (DR-07), and **a 2-month-old production 502 on `/api/analyze` found and fixed** (DR-08). |
| **2026-07-17** | [RT-10 realized in production](SECURITY-AUDIT.md#scan--2026-07-17--rate-limiting-was-never-active-rt-10-realized) | Rate limiting was **never active** — Nitro deploys all routes as one function, so Netlify never read the per-route configs (nuxt/nuxt#33721). Practical severity HIGH, not the LOW originally filed. Application-level enforcement shipped in 0.15.0. |
| **2026-05-26** | [Supply-chain CVEs + header baseline](SECURITY-AUDIT.md#scan--2026-05-26--supply-chain-cves--header-baseline) | 3 dependency CVEs pinned out (undici, h3, fast-xml-parser); CSP gained `base-uri`/`form-action`/`object-src`/`upgrade-insecure-requests`; COOP/CORP added; Permissions-Policy expanded to 20+ features; yarn → pnpm. All fixed in v0.14.0. |
| **2026-03-26** | [Full red team / blue team audit](SECURITY-AUDIT.md#scan--2026-03-26--full-red-team--blue-team-audit) | 0 critical, 3 high, 5 medium, 4 low. **Posture: GOOD.** SSRF protections (DNS pinning, IPv4/IPv6 private-range blocking, per-hop redirect re-validation, timing-safe auth) rated EXCELLENT. High findings fixed in v0.9.0. |

### Current status

- `pnpm audit --prod --audit-level high` → **exits clean**
- `pnpm audit` (all severities, production and development) → **no known vulnerabilities** as of 0.28.0; nothing is on an ignore list
- **598** unit, security, integration and CLI tests pass (plus 23 Playwright e2e)
- Production build succeeds with the Nitro netlify preset, prerender included
- Re-checked automatically: `.github/workflows/audit.yml`, weekly and on every dependency change

---

## Accessibility Audit Summary

A full axe-core (WCAG 2.1 AA) accessibility audit was performed on 2026-03-26 using Playwright + @axe-core/playwright across multiple page states (initial load, analyzed content, code editor, keyboard navigation).

**Result: 0 violations** — all issues found during the audit were fixed in v0.8.0.

| Category | Status | Details |
|----------|--------|---------|
| Color contrast (WCAG 1.4.3) | PASS | Fixed 7+ elements: export buttons, char count, image text, iMessage preview |
| Keyboard accessibility (WCAG 2.1.1) | PASS | All interactive elements reachable; scrollable regions now focusable |
| Skip navigation (WCAG 2.4.1) | PASS | Skip link present and functional |
| Focus order (WCAG 2.4.3) | PASS | 32 focusable elements in logical tab order |
| ARIA landmarks | PASS | Live regions properly nested in landmarks |

**Tests:** 5 Playwright tests (3 axe-core scans + 2 keyboard navigation) — all passing with 0 violations.

---

## [0.30.0] - 2026-12-28

### Security

- **cheerio is gone, and with it seven open advisories, three of them high** (one in `parse5`, six in `domutils`; all denial of service). No cheerio release works with the fixed versions. `shared/parser.ts` was the only file that used it, and now uses `htmlparser2` 12 and `css-select` 7 directly. The published attacks were run against the old parser as well: none succeeded, because 0.28.0 already limited depth and width. They are now tests.
- The page's elements are listed once, and each lookup tests that list. No lookup walks the tree, so none can be slow because of a page's shape.

### Changed

- The parser gives the same result as before: compared on 20 public home pages and 20,000 generated pages, without a difference. The code sent to the browser no longer carries cheerio.

## [0.29.2] - 2026-12-28

### Fixed

- The Why page fits a 320-pixel window too. It has its own copy of the header that 0.29.1 corrected on the guide pages. The hidden title of its table now stays inside the box that scrolls the table (WCAG 1.4.10).

## [0.29.1] - 2026-12-28

### Fixed

- The header of the guide pages fits a 320-pixel window (a small phone, or 400% zoom). It was 4 pixels wider, so that the page scrolled sideways (WCAG 1.4.10).

### Tests

- The timing tests of deeply nested markup failed on GitHub's slower machines since 0.28.0, so `verify` did too. They are allowed three times as long there, which is still far below what the fault took.

## [0.29.0] - 2026-12-21

### Added

- **Guides.** Ten pages at `/guides` that explain what the analyzer's checks look for and how to fix a page that does not pass: Open Graph tags, og:image, tags added by JavaScript, title and description, the indexability verdict, the canonical URL, AI crawlers, llms.txt, the ARD manifest and structured data. Each is written from the rules in `shared/`, with snippets for plain HTML and Nuxt.
- **"How to fix this" links.** A check that does not pass, in the score, SEO Insights or AI readiness panels and on the indexability verdict, links to the guide that explains it. `shared/guides.ts` holds the mapping; a check with no guide has no link.
- "Guides" in the header of the analyzer and the Why page; `/guides` in `llms.txt`. The pages are prerendered and appear in the sitemap.

### Tests

- `tests/unit/guides.test.ts` (17): the registry is whole, every mapped check exists, the numbers the guides quote are the analyzer's constants, and each guide's examples pass the checks they describe. `tests/e2e/guides.spec.ts` (4), with axe scans in both themes. 598 unit tests and 23 end-to-end tests pass.

## [0.28.0] - 2026-12-21

### Added

- **ARD manifest check.** A tenth AI readiness check reads `/.well-known/ard.json` (Agentic Resource Discovery, the manifest Lighthouse's Agentic Browsing category audits as `ard-schema`). A site without one is "not applicable", as in Lighthouse, and the verdict is unaffected. A site that publishes one is held to it: a manifest that is not JSON, is not an object, or has no `entries` array is a warning that says what to add, as is a robots.txt `Agentmap:` line with no manifest behind it. Entries are counted, not validated; Lighthouse does the full schema check. `/api/ai-check` returns the file as `ardJson`.

### Security

Full red team / blue team audit of the whole application: 0 critical, 2 high, 2 medium, 9 low, 2 info, all 15 fixed. Write-up in [SECURITY-AUDIT.md](SECURITY-AUDIT.md#scan--2026-12-21--full-red-team--blue-team-audit-0280). In the web app:

- **RB3-01 (high).** Deeply nested markup made the HTML parser and every query after it quadratic: 96 KB took 26 s, and the request was killed unlogged. Depth is now bounded while the page is parsed; nothing is dropped.
- **RB3-02 (high).** A run of slashes in a sitemap `<loc>` or an hreflang link took up to 14 s to compare. Linear now.
- **RB3-04.** Requests another website causes a visitor's browser to make (`Sec-Fetch-Site: cross-site`) are refused with 403 before they are counted, on the API and the renderer. A followed link still works; so do curl, the CLI and other servers.
- **RB3-03.** `request_log` always records the page URL; an `image` parameter can no longer blank or replace it.
- **RB3-05.** The result's size is budgeted as it will be serialized, and JSON-LD nested deeper than 12 levels is dropped rather than passed through uncut.
- **RB3-11.** A JSON-LD `@type` of `constructor` or `__proto__` no longer crashes the SEO checks.
- **RB3-12.** Only the media type of the og:image's `Content-Type` is kept, so the header cannot carry a sentence into the AI-assistant text.
- **RB3-13.** llms.txt and robots.txt are tested a line at a time; a 100 KB file of line separators held the tab for 2.5 s.
- `/api/analyze` records an og:image the SSRF rules refused, as the other routes do.

### Changed

- `htmlparser2` is a direct dependency (it was already installed through cheerio), because the parser's depth limit builds on it.

### Tests

- `tests/security/redBlue2026-12-21.test.ts` (35), `tests/unit/aiReadinessArd.test.ts` (9), `tests/cli/package.test.ts` (5). 581 unit tests and 19 end-to-end tests pass.

## [0.27.1] - 2026-12-21

### Changed

- **The llms.txt warning says what to add.** The fix text added in 0.27.0 was the same whatever the file looked like. It now reads the file: a file with plain-text URLs is told how many it has and how to rewrite one as a Markdown link; a file with no URLs is told to add a list of links; a missing title is told apart as `#Title` without its space, `##` headings with no `#` title, or no heading at all. The text starts with "To fix:" and appears in the AI readiness panel, every export and the CLI. It reports counts and never quotes the file, so a stranger's llms.txt cannot put words in MetaPeek's advice.

### Tests

- `tests/unit/aiReadinessLlmsTxt.test.ts` (+3, 11 in all). 532 unit tests pass.

## [0.27.0] - 2026-12-21

### Changed

- **The llms.txt check reads the file's format, not just its presence.** Any non-empty `/llms.txt` used to pass, so a file that Lighthouse's Agentic Browsing audit fails ("File does not appear to contain any links.") was green here. The check now applies that audit's three tests with the same patterns: an H1 (`# Site name`), at least one Markdown link (`[About](https://example.com/about)`; a bare URL does not count), and a length of 50 characters or more. A file that misses one is a warning that names what is missing and how to write it; an HTML page served at `/llms.txt` (a fallback page or a bot challenge) is a failure. Applies to the web app and the CLI, which share the check. A site with such a file can move from "ready" to "partial" if it already had another warning.
- MetaPeek's own `public/llms.txt` wrote its links as bare URLs and would have failed the same audit; they are Markdown links now.

### Tests

- `tests/unit/aiReadinessLlmsTxt.test.ts` (8). 529 unit tests pass.

## [0.26.1] - 2026-12-20

### Security

- **The request log no longer stores query strings.** Each rate-limited request writes a `request_log` row with the request path, and on the GET routes (`/api/analyze`, `/api/ai-check`, and the new `/api/image-probe`) the path carried the whole query string: the target URL as sent, with any credentials or signed-URL tokens in it, up to 200 characters. That sidestepped the redaction applied to the `target_url` column of the same row. Only the route is stored now. This predates 0.26.0 for the two older routes; it was found by the automated review of the 0.26.0 commit. Rows already written keep their old paths until the 90-day purge removes them. Test: `tests/unit/rateLimitCore.test.ts`.

## [0.26.0] - 2026-12-20

### Changed

- **Paste HTML mode checks the og:image with the server too.** 0.25.0 did this for Fetch URL; pasted HTML still knew only whether the image loaded in the browser. It now asks a new endpoint, `GET /api/image-probe?url=<og:image URL>`, so a dead image fails the page (grade F) in both modes, as it does in the CLI's `--html-file` mode. The image is looked up when its URL changes and after a short pause, not on every keystroke.
- **What paste mode sends.** Until now it made no request to MetaPeek's server at all. It now sends one thing: the og:image URL. The pasted HTML itself still never leaves the browser, and the analysis is still never rate limited. If the lookup is refused (rate limit) or the browser is offline, nothing changes: the browser's own "could not be verified" warning stands.

### Security

- `/api/image-probe` runs the existing probe (`probeImageUrl`): SSRF validation, a pinned connection, a status and a content type returned, never a body. Only absolute http(s) URLs of permitted length are accepted. It is rate limited like every `/api/` route, on the image's host; a refused URL is logged as a blocked request.

### Tests

- `tests/e2e/og-image-probe.spec.ts`: two paste-mode tests (a dead image fails and only the image URL is sent; a refused probe leaves the warning). 520 unit and 19 end-to-end tests pass.

## [0.25.1] - 2026-12-20

### Security

Two gaps in the `image` parameter added to `/api/ai-check` in 0.25.0, found by the automated review of that commit.

- **Rate-limit tier.** The limiter chose the tier from `url` alone, so a request naming a trusted page (`*.illinois.gov`, `*.icjia.app`) and any other `image` host got trusted-tier volume for probes of that host. The request now earns the trusted tier only when both hosts are trusted; otherwise it is limited on the image's host, at the default tier. A page on a trusted domain whose og:image lives on an outside CDN is therefore limited at the default tier for this call.
- **Audit trail.** An `image` URL refused by the SSRF rules (private address, unresolvable host) was reported to the caller as unreachable but left no log entry, unlike a refused `url`. It is now logged as a blocked request, marked "(og:image probe)".

### Changed

- **README: the full-analysis screenshot is current.** It was from February and predated the AI readiness and SEO panels. `scripts/take-screenshot.js` now analyzes audit.icjia.app (the page in the CLI screenshot) and writes `public/screenshot.jpg`, the file the README shows; it used to write a file the README did not use.

### Tests

- `tests/unit/rateLimitMiddleware.test.ts`: six tests for the two-host tier rule. 520 unit tests pass.

## [0.25.0] - 2026-12-20

### Changed

- **A dead og:image now fails the page in the web app, as it already did in the CLI and `/api/analyze`.** The page used to know only that the image had not loaded in the visitor's browser, which might be hotlink protection, so it showed a yellow "could not be verified". It now asks the server too: `/api/ai-check` accepts the og:image URL (`&image=…`) and probes it alongside robots.txt and the sitemap, in the request the page was already making. An image URL that answers 4xx/5xx, points at a private address, or serves something other than an image is red and caps the grade at F. An image the server reaches but the browser could not load is no longer a warning at all; with no answer from the probe, the browser's warning stands as before. This closes the "Known difference" listed under 0.24.0.
- Paste HTML mode is unchanged: it makes no server request, so a broken image there is still a warning.

### Security

- The new `image` parameter goes through `probeImageUrl`, the probe `/api/analyze` already uses: full SSRF validation and DNS pinning, a status and a content type returned, never a body. Anything that is not an http(s) URL of permitted length is ignored. It adds no route and no rate-limit path; the request is counted as the `/api/ai-check` call it rides on.

### Tests

- `tests/e2e/og-image-probe.spec.ts` (4): unreachable image fails; a URL serving HTML fails; reachable-but-blocked-in-browser does not; no probe answer keeps the warning. 514 unit and 17 end-to-end tests pass.

## [0.24.2] - 2026-12-20

### Security

- **CLI 3.0.2: control characters are removed before a report is built, not after.** The 3.0.1 fix stripped them from the finished Markdown, which could join two backtick runs into one as long as the code fence around the quoted `<head>` and let the text after it out of the code block. Found by the automated review of the 0.24.1 commit. The web app is not affected. Test: `tests/cli/units.test.ts`.

## [0.24.1] - 2026-12-20

### Security

- **CLI 3.0.1: the Markdown, AI-assistant and HTML reports are stripped of terminal control characters, and sitemap-mode Markdown escapes URLs and error messages.** 3.0.0 sanitized only the terminal report; a hostile page could put escape sequences into the other formats, and a hostile sitemap could put Markdown into the batch report. Found by the automated review of the 0.24.0 commit. Details in [packages/cli/CHANGELOG.md](packages/cli/CHANGELOG.md). The web app is not affected. Tests: `tests/cli/units.test.ts`.

## [0.24.0] - 2026-12-20

### Changed

- **The CLI now runs the web app's analysis instead of a copy of it** (CLI 3.0.0 — see [packages/cli/CHANGELOG.md](packages/cli/CHANGELOG.md)). Until now `packages/cli/metapeek` carried its own Python reimplementation of the parser, the scoring and the AI checks. It had none of the indexability or SEO checks, and it disagreed with the web app on real pages: `og:*` tags written with `name=` passed in the CLI and failed in the app (92/A against 55/F on the same file), and JSON-LD in an `@graph` wrapper or in the `<body>` was missed. The CLI is now TypeScript that imports `shared/`, `server/utils/` and `app/utils/exporters.ts` directly, so the two cannot drift. It gains everything it lacked: indexability, SEO insights, the sitemap check, JavaScript rendering (`--render`), per-platform image sizes, and the Markdown, HTML and AI-assistant exports. It needs Node.js 22.18+ and `pnpm install`; Python and `jq` are no longer used. Its JSON output changed shape to match `/api/analyze`.

To make that possible without a second copy of anything, three pieces moved to where both can use them. **The web app's behaviour is unchanged**:

- `shared/image-analysis.ts` — the per-platform og:image size table and verdict, previously inside `ImageAnalysis.vue`. The component now imports it.
- `server/utils/site-files.ts` — the robots.txt, llms.txt and sitemap lookup, previously inline in `/api/ai-check`. The endpoint now calls it.
- `shared/image-size.ts` (new) — reads PNG, JPEG, GIF and WebP dimensions from a file's first bytes, for the CLI, which has no browser to load an image in.
- `createPinnedDispatcher` in `server/utils/fetcher.ts` is exported.

### Security

- **CLI: the DNS-rebinding window is closed.** The Python analyzer validated a hostname and then let `urllib` resolve it again to connect. The CLI now uses the server's fetcher: one resolution, checked, and the connection pinned to that address on every hop.
- **CLI: web ports only, IPv6 literals refused, redirects of robots.txt / llms.txt / sitemap confined to the same site** — the server's rules, because it is the server's code.
- **CLI: sitemaps are no longer parsed as XML** (`ElementTree` expands entities); they are scanned as text.
- **CLI: terminal output also strips C1 control characters and Unicode direction overrides.**
- **CLI: the background update check (`git ls-remote` against GitHub) is removed**, and `--tests` no longer executes a shell script.
- **`--render` runs the hosted renderer locally, behind the same egress proxy.** Its error reporting is disabled first, so a local run cannot write to the production log. It is off by default, and the CLI README says plainly what a local run lacks: the hosted service's throwaway container.

### Known difference

- **A broken og:image is judged more strictly by the CLI and `/api/analyze` than by the web page.** The page only knows that the image failed to load in the visitor's browser, which may be hotlink protection, so it warns. The CLI and the API ask the image's server and can fail it (grade F). Closing this would mean the web page calling the server-side probe as well.

### Tests

- `tests/cli/parity.test.ts` (replaces `tests/integration/cli-parity.test.ts`): the real CLI on six fixtures, its JSON compared field for field with the shared modules' output; the exports compared with the web app's; refusal of private addresses and non-http schemes.
- `tests/cli/units.test.ts`: argument parsing, terminal sanitizing against a hostile page, sitemap listing, image-size reading, the image verdict.
- 510 unit, security, integration and CLI tests and 13 Playwright end-to-end tests pass; lint, typecheck (now including the CLI) and the production build are clean.

## [0.23.5] - 2026-12-19

### Fixed

- **A shared link (`/?url=…`) fills the URL field again.** On the deployed site the field stayed empty. The home page is prerendered, and Nuxt hydrates a prerendered page on the route it was rendered at (`/`, no query string), restoring the real route only after the page has mounted; the parameter was read once, in `onMounted`, before it existed. It is now watched until it arrives. As before, the link only fills the field: the visitor still presses Fetch. The dev server does not prerender, which is why this was never seen locally. Test: `tests/e2e/url-param.spec.ts` (fails against a production build without the fix).

## [0.23.4] - 2026-12-19

### Changed

- **The "page not in the sitemap" warning is harder to misread.** The XML sitemap row used to say "Sitemap found (…) with 2476 URLs, but this page is not in it", and with its orange icon it read as "no sitemap". It now leads with the actual finding: "This page is not listed in the sitemap. The sitemap itself was found (…), with 2476 URLs." Prompted by a report on icjia.illinois.gov, whose sitemap omits the homepage.

## [0.23.3] - 2026-12-19

### Fixed

- **Plausible is no longer missed when there is no `plausible.io` script tag.** Analytics & Tracking reported "No analytics or tracking scripts detected" for sites that do run Plausible, because the check looked only for `plausible.io` in a script or link URL. It now also recognises: the `@nuxtjs/plausible` module, which bundles the tracker into the site's own JavaScript and leaves only its runtime config in the page (reported when that config says `enabled: true`, not when it is switched off); a self-hosted or proxied Plausible script (`<script data-domain="…" src="…/js/script.js">` on any host, extension variants included); and the inline `window.plausible` queue stub. Found on metaincognita.com. Tests: `tests/unit/analyticsDetection.test.ts`.

## [0.23.2] - 2026-12-15

### Added

- **Plausible analytics.** Pageviews are tracked with ICJIA's self-hosted Plausible (v1) at `plausible.icjia.cloud`, site `metapeek.icjia.app`. Cookieless; no personal data is collected. The script is added in `nuxt.config.ts` (`app.head.script`), and the CSP in `netlify.toml` now allows `https://plausible.icjia.cloud` in `script-src` (to load `/js/script.js`) and `connect-src` (to send events to `/api/event`).

## [0.23.1] - 2026-12-14

### Changed

- **Site-wide daily API budget halved: 1,000 → 500 requests.** The SPA render budget stays at 50. The `*.illinois.gov` / `*.icjia.app` per-client allowance is halved with it (250 → 125/day) so that no single client can hold more than a quarter of the budget (`tests/unit/rateLimitConfig.test.ts`).

### Fixed

- **`/why` no longer redirects to `/why/`.** Prerendered pages are now written as `why.html` rather than `why/index.html` (`nitro.prerender.autoSubfolderIndex: false`), so Netlify serves `/why` directly and the page's canonical no longer points at a 301. The same applies to `/status`.
- **Page titles no longer say "MetaPeek" twice.** `/why` and `/status` added "— MetaPeek" themselves on top of the "| MetaPeek" that @nuxtjs/seo appends.
- **AI readiness reads JSON-LD inside `@graph`.** A page whose structured data is one block of the form `{ "@context": …, "@graph": [ … ] }` (what Yoast SEO and many site generators emit) has its dates and author on the graph's nodes. Content Freshness and Authorship read only a block's own properties, so such a page was told "No published or modified date found" while having both. The lookup now reads each block and then its graph's nodes (a graph inside a graph too, to a depth of 4 and 200 nodes in all, since the data is the inspected page's). A block's own properties still come first. Found on drafter.dev. Tests: `tests/unit/aiReadinessGraph.test.ts`.
## [0.23.0] - 2026-12-14

### Added

- **"Why do I need this?" page (`/why`)**, linked from the header (a "?" icon on small screens) and the footer. An infographic-style explainer for non-technical managers and new ICJIA web developers: how a link preview is built and cached, how much of the web is missing share and search tags, and where MetaPeek fits. Every figure is cited to its source (Pew Research, HTTP Archive Web Almanac 2024/2025, Meta for Developers). Dark by default, prerendered, and covered by an axe test in both color modes.

### Changed

- Header on small screens: smaller logo and wordmark, Beta badge hidden below `sm`, so the new link fits at 360 px.

## [0.22.0] - 2026-12-14

Fixes from the red team / blue team audit of 2026-12-14. Full write-up: [SECURITY-AUDIT.md](SECURITY-AUDIT.md#scan--2026-12-14--full-red-team--blue-team-audit-0220).

### Security

- **A long URL could make a request invisible to the rate limiter.** Redacting the target URL for the log was quadratic in the number of sensitive-looking parameters and ran before the limiter: 20,000 parameters took 22 seconds, the function was killed, and the request was never counted. Redaction is now one pass, and a target over 2,048 characters is dropped before it is parsed or stored.
- **A page with no `<html>` element made every parser query quadratic** — 80 KB of `<br>` took 15 seconds, on the server and in the browser. Such a document is now given a single root before it is queried.
- **Bounded output.** Nested `<h1>` elements multiplied their text (110 KB in, 200 MB out); list fields had no limit. Heading text, lists and every string in the result are now capped.
- **Chromium no longer runs with the same-origin policy off.** The bundled package enables `--disable-web-security` and two related flags by default; with them a rendered page could use MetaPeek as an HTTP client for any public API and read the answers. They are filtered out.
- **The Chromium binary is verified.** The pack is checked against a committed SHA-256 before it is unpacked. The `CHROMIUM_PACK_URL` environment override is removed.
- **Database functions hardened** against a caller holding the publishable key: at most three checks and no repeated key per call, exact key shapes, capped log columns, row ceilings on all three tables. Schema: `docs/migrations/2026-12-14-0.22.0-rpc-hardening.sql` (applied).
- Renderer: uploads count against the proxy's byte budget; the page is measured before it is copied out; DNS and browser shutdown are time-limited; Chromium is driven over a pipe and popups are blocked.
- Script stripping repeats until stable, so removing one element cannot assemble another.
- A URL that cannot be parsed is logged without its userinfo, query or fragment.
- `./logs.sh stats` strips control bytes from the values it prints.

### Verified

- A hostile page rendered by the real function on Lambda tried loopback, link-local, private ranges, names resolving inward, off-list ports and top-level navigation to the Lambda runtime API. Every attempt reached the proxy and was refused.

### Changed

- 22 new tests; 459 unit, security and integration tests in all.

---

## [0.21.0] - 2026-12-14

### Fixed

- **The JavaScript renderer now renders real single-page apps.** It used to let Chromium resolve exactly one hostname — the one typed — so a bundle on a CDN host, an API on a sibling subdomain or an apex → `www` redirect all failed, and most SPAs came back unrendered (SECURITY-AUDIT.md O-2). Chromium now resolves nothing and sends every request to a loopback CONNECT proxy inside the function (`shared/egress-proxy.mjs`). The proxy applies the same validation to each host the page asks for, connects to the address it validated, tunnels TLS only (ports 443 and 8443), and caps a render at 30 hosts, 150 connections and 30 MB. Loopback and link-local addresses are no longer exempt from the proxy, and QUIC is off.
- **An `http://` og:image is no longer reported as unreachable.** In production the image probe reused the HTTPS-only rule, so it never made the request, reported "og:image URL is not reachable", and that verdict capped the grade at F. The probe now accepts `http://` — it returns a status and a content type, never the body — with every other SSRF rule unchanged. A port MetaPeek declines to connect to is reported as unknown, which does not penalize.

### Security

- **The deployed app no longer needs the Supabase service-role key** (O-1). It authenticates with `SUPABASE_PUBLISHABLE_KEY`, which in this project can execute three functions — `check_rate_limits`, `log_error`, `status_summary` — and cannot read or write any table. Error rows are written through the new `log_error` function instead of a table insert, and `check_rate_limits` now derives each bucket's window from its key instead of trusting the request (a caller-chosen window could reset a counter), accepts only the key shapes the app builds, and caps the number of checks per call. Schema: `docs/migrations/2026-12-14-0.21.0-restricted-app-key.sql` (applied). `SUPABASE_SECRET_KEY` still works as a fallback so the switch can be staged; **remove it from the Netlify environment once this release is live** — it is then needed only in a local `.env` for `./logs.sh`.
- Chromium is launched without the function's credentials in its environment (Supabase keys, the API key, the Lambda role's AWS credentials).
- **Web ports only.** Both fetchers connected to any port of a public host. They now accept 80, 443, 8080 and 8443; anything else is a `400`. The rule applies to redirects, sitemaps and the image probe as well.
- The renderer is HTTPS-only in every environment (it was already in production), and reports a redirect to a non-HTTPS page instead of returning an empty result.
- `/api/ai-check` now logs blocked requests, successes and faults like `/api/fetch` and `/api/analyze` (O-6).
- Repository: GitHub secret scanning with push protection, and CodeQL code scanning, are enabled.

### Added

- `CHROMIUM_EXECUTABLE_PATH` (local only) points the renderer at an installed Chromium or Chrome, so it can be run and tested off Lambda.
- 42 tests: the egress proxy over real sockets, the launch flags, the port rule, the image probe and the credential resolver. 437 unit, security and integration tests in all.

### Operator steps after deploying

1. In Netlify, add `SUPABASE_PUBLISHABLE_KEY` (Supabase → Project Settings → API Keys → publishable key) for all deploy contexts.
2. Check `/api/status` reports `checks.supabase.ok: true`.
3. Remove `SUPABASE_SECRET_KEY` from Netlify. Keep it in your local `.env`.

All three were completed for metapeek.icjia.app on 2026-12-14; O-1 is closed.

---

## [0.20.2] - 2026-12-14

### Security

- **All 7 open Dependabot alerts cleared.** `pnpm audit` now reports no known vulnerabilities at any severity. Each package was a transitive dependency with no in-range fix, so each is pinned forward in `pnpm.overrides`:
  - `css-what` 6.2.2 → 8.1.0 (via `cheerio`; 3 advisories). Not reachable before the fix either: every selector MetaPeek passes to cheerio is a literal in `shared/parser.ts`, never page or user input.
  - `glob` 13.0.7 → 14.0.9 and `minimatch` 10.2.6 → 11.0.12 (via `@vue/test-utils` → `js-beautify`; 4 advisories). Development-only.
- **Vite GHSA-p4f5-76q4-ffq7** (critical, dev-server remote code execution when the server is exposed with `--host`): not affected — the tree resolves a single `vite` 8.4.2, and 8.4.0 onward carries the fix. The `pnpm.overrides` floors now sit at the patched releases (`vite@7` → `>=7.3.8`, and any 8.x below 8.3.7 → `>=8.3.7`) so a transitive dependency cannot pull a vulnerable one back in.
- Removed `pnpm.auditConfig.ignoreCves`: `image-size` has left the dependency tree, so the two ignored CVEs no longer apply to anything. SECURITY-AUDIT.md O-9 is closed.

### Documentation

- README brought up to date: TypeScript 6.0, VueUse 15, `@nuxtjs/seo` 6.2 and pnpm (not Yarn) as the prerequisite; the `meta.og.*` shape in the API examples; `413`/`422` in the error table; the 503 window described as rolling; current project structure and test counts; the post-deploy rate-limit check.
- Corrected the header comments in `server/api/fetch.post.ts` and `analyze.get.ts`, which still said rate limiting was done by Netlify.

---

## [0.20.1] - 2026-12-12

### Changed

- **Dependencies:** `@nuxtjs/seo` 3.4 → 6.2, `@vueuse/core` and `@vueuse/nuxt` 14 → 15, `@nuxt/test-utils` 3 → 4, `typescript` 5.9 → 6.0. TypeScript 7 is held back until `typescript-eslint` supports it.
- `@nuxtjs/seo` 6 bundles AI Ready and Skew Protection; both are disabled in `nuxt.config.ts`, so `public/llms.txt` stays hand-written.
- `.nvmrc` 22.20 → 22.22 (`@nuxtjs/seo` 6 needs Node 22.22.3 or later).
- Removed the `nuxt-og-image` override; the module is now on 7.x (still disabled).

### Page output

- The home page gains `og:site_name` and `og:url`.
- The schema.org graph script, previously emitted empty, now carries `WebSite` and `WebPage`.
- `/sitemap.xml` no longer references an XSL stylesheet.

---

## [0.20.0] - 2026-12-12

SEO features: an indexability verdict and six new or deepened checks. All of
it is advisory — nothing here changes the A–F score.

### Added

- **Indexability verdict.** One answer (*Indexable* / *Indexable, with a
  caveat* / *Not indexable*) and the reason, from the five signals that each
  decide it: HTTP status, robots meta, the `X-Robots-Tag` header, robots.txt
  and the canonical link. Calls out a `noindex` that robots.txt hides from
  crawlers. Shown at the top of SEO Insights; returned by `/api/analyze` as
  `indexability`.
- **robots.txt path rules** (`shared/robots-txt.ts`): RFC 9309 group
  selection and longest-match precedence with `*` and `$`, so the verdict
  knows whether *this page's path* is disallowed — not only whether the whole
  site is.
- **Pixel-width truncation.** Title and description are measured the way
  Google cuts them — by rendered width (Arial metrics), not characters — and
  the Google preview card now truncates the same way.
- **Redirect check.** Chains of two or more hops and temporary (302/307)
  redirects are flagged, with each hop listed.
- **JavaScript dependence.** After "Render with JavaScript", the rendered
  tags are compared with the server's HTML; tags that exist only after
  rendering are listed, since social scrapers and most AI crawlers never see
  them.
- **Structured data validation.** JSON-LD items are checked for the
  properties search engines require and recommend, for 28 schema.org types,
  plus malformed breadcrumbs, FAQ entries and dates.
- **Sitemap check.** `/api/ai-check` now looks for the site's sitemap
  (declared in robots.txt, else `/sitemap.xml`) and reports whether it
  exists, how many URLs it lists and whether the analyzed page is among them.
  Only a summary is returned, never the file. Same-site only, 2 MB cap,
  per-hop SSRF validation; sitemap indexes are recognised but not followed.
- **Hreflang validation**: invalid codes (`en-UK`), relative URLs,
  duplicates and a missing self-reference, in addition to `x-default`.
- API: `/api/analyze` returns `xRobotsTag`, `indexability` and
  `seoInsights`; `/api/fetch` returns `xRobotsTag`; `/api/ai-check` returns
  `sitemap`.

### Changed

- The Playwright suite honours `PLAYWRIGHT_BASE_URL`, so it can target this
  app's server when another project already holds port 3000.
- Tests: 345 → 395 unit/security/integration; 8 → 11 Playwright e2e.

### Known limitations

- Pixel widths are estimates; Google's cut-off also depends on device, bolded
  query terms and its own title rewriting.
- `/api/analyze` makes a single request, so its verdict does not include
  robots.txt; the web UI does.
- Structured-data validation covers required/recommended properties for the
  listed types. It is not a substitute for Google's Rich Results Test.
- The SEO Insights panel's light-mode scan is clean, but the rest of the page
  has light-mode colour-contrast failures that predate this release (the
  existing suite scans the default dark mode only).

---

## [0.19.0] - 2026-12-12

A full red team / blue team audit and everything it found. 21 findings fixed
(4 high, 5 medium, 12 low/info); 10 residual items are open or accepted. Full
write-up: [SECURITY-AUDIT.md](SECURITY-AUDIT.md#scan--2026-12-12--full-red-team--blue-team-audit-0190).

**Before deploying:** the SPA renderer changes (Chromium 158, WebRTC lockdown)
cannot be run on macOS. Exercise `/api/fetch-spa` on the Deploy Preview first.

### Security

- **SPA renderer: Chromium 143 → 158** (`@sparticuz/chromium-min` 158.0.1,
  `puppeteer-core` 26). The pinned binary was eleven months old and runs
  attacker-chosen pages with `--no-sandbox`. A test now fails if the wrapper
  and the binary pack URL drift apart. (RB-01)
- **Dependency audit: 4 critical / 74 high → clean** at
  `--prod --audit-level high`. The weekly `audit` workflow had failed since
  14 September and was then disabled by GitHub for repository inactivity; it
  is re-enabled. All 20 open Dependabot PRs are superseded. (RB-02)
- **The rate limiter no longer fails open on a NUL byte.** `?url=…/%00` made
  the Supabase RPC reject the log row, and the limiter fell back to the
  per-instance memory store — bypassing the durable limits and the global
  daily budget. Log fields are now sanitized, a rejected log row is retried
  without it, and URLs with control characters are refused. (RB-03)
- **Hostile HTML can no longer burn CPU or memory.** Head/body extraction is
  linear-time (`shared/html-extract.mjs`; the old regexes took 13.6 s on
  160 KB), and the parser uses cheerio's htmlparser2 backend (12 KB of markup
  used to become a 1.2 GB DOM). (RB-04, RB-05)
- **No client may hold more than 25% of a global daily budget.** Trusted
  `perDay` 500 → 250; trusted SPA `perDay` 60 → 12. Two addresses (one, for
  SPA) could previously exhaust the site-wide budget. (RB-06)
- **Markdown export escapes every page-derived value** and sizes code fences
  to their content. (RB-07)
- **15-second wall-clock deadline** for a fetch and its redirects; deadlines
  on the og:image probe and on `page.content()`. (RB-08)
- **`request_log` stores redacted target URLs.** Credential-like parameter
  names are matched by pattern, and fragments are dropped. (RB-09)
- **WebRTC disabled in the renderer** — it could send UDP to IP literals
  despite DNS pinning. (RB-10)
- **One SSRF address classifier** (`shared/ssrf-core.mjs`) for both fetchers,
  now also blocking CGNAT, benchmarking and documentation ranges, NAT64, 6to4,
  Teredo and site-local. (RB-11)
- `/api/analyze` is not CDN-cached when `METAPEEK_API_KEY` is set. (RB-13)
- Only a well-formed language tag is echoed into the AI handoff text. (RB-14)
- `logs.sh`: spreadsheet-formula and terminal-escape neutralization; the
  secret key is passed to curl on stdin, not argv; non-HTTPS URLs refused.
  (RB-18)
- CLI: `100.64.0.0/10` blocked; `--tests` no longer falls back to a script in
  the current directory. (RB-19)
- CI actions pinned to commit SHAs. (RB-21)

### Fixed

- **robots.txt / llms.txt were reported missing on redirecting sites.**
  `/api/ai-check` did not follow redirects, so an apex → www redirect read as
  "no robots.txt". It now follows them (per-hop SSRF validation, same site,
  text only), and the client asks about the origin the page finally lives on.
  (RB-12)
- **A target that answers 4xx/5xx is called out.** `/api/analyze` returns
  `statusCode` and `redirectChain`; the web UI warns that the results describe
  an error or bot-challenge page.
- Non-object JSON-LD (`null`, numbers, arrays of them) no longer crashes
  analysis, rendering or export. (RB-15)
- Relative `og:image`, `twitter:image` and favicon URLs resolve against the
  analyzed page instead of MetaPeek's own origin; `/api/analyze` probes a
  relative `og:image` too. (RB-16)
- URL-mode exports contain the HTML that was analyzed (they used to embed
  whatever had been pasted earlier) and record the source URL. (RB-17)
- `app.config.ts` moved to `app/`: Nuxt 4.7 no longer reads it from the repo
  root, which silently reverted the theme to the default green. The dead
  Nuxt UI v2-style `card`/`button` keys were removed.
- Accessibility: two buttons now include their visible text in their
  accessible name (WCAG 2.5.3, newly checked by axe-core 4.14).

### Changed

- Nuxt 4.5 → 4.7, Nuxt UI 4.11 → 4.13, Vue 3.5.47, undici 8.14, ESLint 10,
  Vitest 5, happy-dom 21, Playwright 1.66.
- pnpm overrides stay inside their major version (an open-ended `>=` had let
  `brace-expansion@1` resolve to 5.x).
- The deployed rate-limit schema (`rate_limits`, `request_log`,
  `check_rate_limits`) is recorded in `docs/migrations/`.
- Tests: 292 → 345 unit/security/integration; 8 Playwright e2e.

---

## [0.18.2] - 2026-08-24

Two rate-limit hardening fixes from a verification pass on the limiter (the
core cost ceiling — the global daily budget — was confirmed sound; these
close per-IP evasion gaps).

### Security

- **Per-IP limits now bucket IPv6 by /64.** `hashIp` hashed the full IPv6
  address, so an attacker with a single /64 allocation (2^64 addresses) got a
  fresh per-IP minute+day allowance per address — a complete bypass of the
  per-IP tier, leaving only the global daily budget. Addresses in one /64 now
  share a bucket. IPv4 is unchanged (still per-host; existing buckets and
  logged hashes are byte-identical), and IPv4-mapped IPv6 (`::ffff:a.b.c.d`)
  is keyed as its embedded IPv4 host, not collapsed.
- **The limiter no longer trusts a client-supplied `X-Forwarded-For`.**
  `getClientIp` fell back to the leftmost XFF (and `X-Real-IP`) when the
  platform header was absent — both are whatever the client typed, so an
  attacker could rotate the value to fragment their bucket or set a victim's
  IP. On Netlify the platform always sets `x-nf-client-connection-ip` (written
  from the real TCP peer, unforgeable), so the fallback never fired in
  production — but it was a latent bypass one deploy-target change away from
  active. Now only the platform header is trusted; with none present the IP is
  unknown (→ the shared `anon` bucket), never an attacker-chosen key. A new
  `TRUSTED_IP_HEADER` env var lets a non-Netlify host name its own trusted
  header (e.g. `x-do-connecting-ip`) rather than re-enabling a client one, and
  the standalone `fetch-spa` function now reads the IP the same way — the two
  enforcement points had diverged.

## [0.18.1] - 2026-08-24

### Changed

- **Site-wide daily budgets halved: API 2,000 → 1,000, SPA 100 → 50
  requests/day** as an extra credit-burn safety margin. Two values in
  `shared/rate-limit-config.mjs` — both enforcement points (Nitro middleware
  and the fetch-spa function) and the `/status` budget meters read them from
  there, so the shown limits update with the enforced ones. No migration:
  limits ride along with each `check_rate_limits` call, so the new ceilings
  bind from the first request after deploy, mid-window included.

## [0.18.0] - 2026-08-24

Durable error logging and a public status page. Netlify keeps function logs
for days at most, so an unnoticed production fault used to evaporate before
anyone could read it — the two-month 502 in DR-08 was diagnosable only from
its symptom. Failures now persist for 90 days, and the health of the whole
service is one page.

### Added

- **Durable error log (Supabase `error_log`).** When an allowed analysis
  fails (`level error`) or a request is blocked before any fetch
  (`level security` — SSRF and the like), the API writes one row with the
  reason — and for Chromium render faults, the internal message plus stack
  trace. The sink (`shared/error-log-core.mjs`) is shared by the Nitro server
  and the standalone `fetch-spa` function, whose failures previously left
  **no trace at all** (its catch block returned a response without logging
  anything, and it never traverses the Nitro logger). Only allowed columns
  leave the process, text fields are truncated, raw IPs are never stored, and
  a sink failure can never break the request it reports on — it only ever
  costs its own 1.5s timeout. RLS with no policies (service-role only);
  purged after 90 days by pg_cron (`purge_error_log`, 4:30, after the two
  existing purges).
- **`./logs.sh errors [DATE] [FMT]`** reads it back — failures newest first
  with level, event, scope, host, path, status, reason, and stack (truncated
  in `--table`; full via `--csv`). `stats` now appends a persisted-failure
  count. Internals: the PostgREST helper takes the table as an argument.
- **`/status` (HTML) + `/api/status` (JSON).** Version/commit/deploy
  identity, a live Supabase reachability check with latency, request totals
  over 24h/30d from `request_log`, the **site-wide daily budget meters**
  (API 2,000/day, SPA 100/day — the credit-burn number the rate limiter
  exists to protect, with the live window's start time), and persisted
  failure counts. One `status_summary` RPC round-trip, aggregates only —
  no hosts, URLs, or hashes, and the payload is rebuilt field-by-field so
  nothing else can leak through. The JSON is CDN-cached 60s (SWR 5 min) and
  exempt from rate limiting, so a poller can never eat a visitor's budget
  and the page still answers while the daily budget is returning 503. The
  page shell is prerendered and `noindex`; a status check never invokes
  Chromium. The header nav gains a **Status** link wearing a live green/red
  up/down beacon (fed client-side by the same cached endpoint; green when the
  service reports ok, red when it reports not-ok, neutral while checking or
  when the visitor's own fetch fails), and the footer a **Status** link.

### Fixed

- **The footer version is single-sourced from package.json** through
  `runtimeConfig.public` (shared with `/api/status`). It had been hardcoded —
  and stuck — at v0.12.0 for five releases.
- **`logError` was recording the epoch timestamp as `timing`**
  (`Date.now()` instead of elapsed milliseconds) in both API routes' catch
  paths. Now measured from request start.

### Audited

Before release, the change set went through a security review (clean — no
findings; the exemption, sink, RPC grants, and payload assembly were each
traced and the applied Supabase state verified) and an adversarial
correctness review, whose confirmed findings were fixed in place:

- **Cache-busting could have made status polling expensive.** Netlify keys
  the CDN cache on the query string, and the rate-limit exemption covered
  every `/api/status?…` variant — so `?x=<random>` would have bought
  unlimited uncached function invocations and `status_summary` RPCs. The
  exemption is now exact (query variants pay normal per-IP limits) and the
  handler sends `Netlify-Vary` so all variants collapse onto one cached
  object.
- **Basic-auth credentials in an analyzed URL were persisted verbatim.**
  `https://user:pass@host/` carries a credential for the *target* site;
  redaction only covered query params. Userinfo is now stripped everywhere a
  URL is logged or persisted (shared sink + Nitro sanitizer + fetch-spa).
- **A typo'd hostname was persisted as a security event.** NXDOMAIN
  failures now classify as `level error`, so `./logs.sh errors` keeps real
  SSRF signal (private-address probes) readable instead of drowning it in
  fat-fingered domains.
- **The oversized-render exit (413) left no durable trace** — the one
  Chromium failure path the new logging missed. Now persisted like every
  other render fault.
- **Budget meters could report `aria-valuenow` beyond `aria-valuemax`**
  (the counter keeps counting denied attempts after the cap trips). The
  meter clamps to its range; the visible number stays raw with a
  "cap reached" note.
- **The header beacon cried wolf.** A visitor whose own `/api/status`
  fetch failed (privacy extension, proxy) saw a red "degraded" dot on a
  healthy service. Red now means the service *said* not-ok; a failed client
  fetch stays neutral.
- **`buildStatus` swallowed the reason its Supabase check failed.** The
  cause (timeout vs HTTP status vs network) now reaches the function log;
  the public payload is unchanged.
- **The `/status` a11y test only accepted the healthy verdict**, so a
  correctly-rendered degraded page would have failed CI as an
  "accessibility" failure — and the degraded UI was never scanned. The test
  now accepts either verdict.

The review's second pass (cross-file tracing, empirical router and Python
repros, live schema introspection) surfaced a further round, also fixed:

- **Invalid-bearer probes against `fetch-spa` were free and invisible.**
  With `METAPEEK_API_KEY` set, a wrong token 401'd before rate limiting —
  unmetered, unlogged key guessing. Auth now mirrors the Nitro middleware:
  only a *valid* bearer rides the bypass lane; invalid ones are ordinary
  anonymous traffic — rate-limited (leaving `request_log` rows) before the
  401. (Dormant in current production, where the key is unset.)
- **Puppeteer error text defeated the URL redaction.** `net::` messages and
  stacks quote the full target URL, so a `?token=…` scrubbed from
  `target_url` survived verbatim in `error`/`stack`. The sink now redacts
  URLs embedded in free text too.
- **A trailing-slash poller (`/api/status/`) dodged the exemption** while
  the router still served it — silently eating the daily budget the
  exemption protects. Trailing slashes are now exempt; query variants
  still pay.
- **`pnpm test` could write fake rows into the production `error_log`** —
  the pre-existing logger tests called the (now network-writing)
  `logError`/`logBlocked` with the developer's real shell env. The tests
  now blank the credentials and stub `fetch`.
- **The sitemap would have advertised `/status` while the page says
  `noindex`.** The sitemap module reads route rules, not runtime meta —
  `robots: false` added to the `/status` rule.
- **`./logs.sh stats` crashed with a Python traceback** when the
  `error_log` fetch failed (empty stdin escaped the `or []` guard), and its
  dateless failure count silently covered a different time window than the
  request totals. Both fixed; each line now names its window.
- **API-side `error_log` rows lacked `status_code`** (the SPA writer set
  it), and one duplicated redaction implementation remained. Call sites now
  pass the outbound status; `sanitizeUrlForLogging` delegates to the shared
  `redactUrlSecrets`.
- **A JSON-`null` RPC body would have read as an outage**; `/api/status`
  now treats it as empty data. Cross-origin dashboards can read the JSON
  (`Access-Control-Allow-Origin: *` — public aggregates). The applied
  Supabase DDL now lives in the repo:
  `docs/migrations/2026-08-24-0.18.0-error-log-and-status-summary.sql`.

Accepted (documented, not changed): persisting a failure awaits the insert
inline — up to 1.5s added to *failing* responses only — rather than a
`waitUntil` migration; and the three small hand-rolled PostgREST callers
(rate-limit RPC, error sink, status RPC) stay separate rather than growing
a shared helper. Both are tracked as follow-ups.

## [0.17.2] - 2026-08-24

Three fixes from the adversarial review of the same day's work.

### Fixed

- **A reset during an in-flight fetch no longer resurrects the results.**
  `handleFetchUrl`/`handleFetchSpa` wrote their state unconditionally after the
  await, so clicking "Start over" (or switching input modes) while a slow site
  was still fetching let the late response repopulate the page that had just
  been cleared — with the URL box empty but results present. An `analysisEpoch`
  counter now bumps on every reset and mode switch; each fetch captures it
  before awaiting and bails if it changed. Reproduced first with a Playwright
  test that delays `/api/fetch` by 1.5s and resets mid-flight: on the old code
  the stale title reappeared in 11 elements.
- **The top "Start over" bar no longer appears on the first keystroke.** It was
  keyed on "anything typed", and it sits *above* the input — so typing one
  character inserted the band and shoved the focused field ~140px down the
  page. It now appears only once an analysis exists; the typed-but-unanalyzed
  state keeps the small Clear link in the Step 1 header.
- **Function logs no longer contain raw IP addresses.** The request_log table
  has only ever stored hashes, but `logSuccess`/`logError`/`logBlocked` were
  writing the raw address into Netlify's retained function logs — making the
  "raw IPs are never stored" claim true for the database and false for the
  logs. Every log entry now carries `ipHash`, the same truncated SHA-256 the
  rate limiter keys its buckets on, so the two stores correlate.

### Tests

- 233 unit/security/integration (+4 logger) and 7 Playwright e2e (+2 behavior:
  the mid-flight reset race and the top-bar gating), alongside the 5
  accessibility tests, all passing.

---

## [0.17.1] - 2026-08-24

### Changed

- **Export buttons fill their row.** The download and copy buttons were
  auto-width in a left-aligned flex row, so on a wide screen they clustered at
  the left with a stretch of empty panel to their right. They are now a
  responsive grid — three across for downloads, two for copy, collapsing to one
  column below the `sm` breakpoint — at `size="xl"`. Measured: 343x56 each at
  1440px (grid spans the full 1054px panel), 233x56 at 820px, and full-width
  308x56 single column at 390px, with no horizontal overflow at any width and
  every button comfortably above the 44px touch-target minimum.
- `AppTooltip` gained a `block` prop. Its wrapper is `inline-flex`, which is
  correct around an inline control but prevents a wrapped button from filling a
  grid cell; `block` stretches the wrapper and the trigger.
- The "copied!" confirmation moved to its own row with reserved height and
  `aria-live="polite"`, so it is announced to screen readers and can no longer
  reflow the button grid when it appears.

### Fixed

- **"https:// prefix added" could appear on a URL that already had a scheme.**
  The check was `!/^https?:\/\//` → prepend, which is right for a bare domain
  but wrong for a mistyped one: `https:/example.com` (one slash) failed the
  test and became `https://https:/example.com`, reported as a prefix merely
  being "added". Also affected `https//example.com`, `https:///example.com`,
  and similar. Input now goes through `normalizeUrlInput`, which repairs a
  malformed http(s) scheme instead of stacking another one in front, leaves
  valid and non-http schemes untouched, and distinguishes "URL corrected" from
  "https:// prefix added" in the toast. 8 new tests.

---

## [0.17.0] - 2026-08-24

### Added

- **Large "Start over" button, above the steps and again below the results.**
  Clearing everything previously meant finding a small ghost "Clear" link in the
  Step 1 header, clicking the logo, or scrolling to the very bottom of an
  ~11,800px page. The new control appears in both places, so it is reachable
  without scrolling from either end, and both are the same `ResetButton`
  component rather than two hand-styled buttons that can drift.

  It is deliberately achromatic — high-contrast near-black in light mode, white
  in dark. Every hue on the page is already assigned to a numbered step (blue,
  purple, violet, cyan, teal, emerald, indigo, orange) or to a score badge
  (red/amber/emerald), so a coloured reset would read as one more step. Neutral
  is the one register left, it matches the app's Swiss `primary: 'neutral'`
  token, and being the only achromatic block among pastel bands is what makes
  it easy to find. Replaces the previous violet bottom button, which collided
  with the violet step marker.

  The top bar only renders once there is something to clear, so an untouched
  page is not fronted by a button that does nothing. A "Cleared" toast confirms
  the action, since the page empties and scrolls away under the click.

### Fixed

- **5 TypeScript errors that 0.16.1 shipped with.** The `DiscardableBody`
  interface added in that release declared `dump(opts?: { limit?: number })`,
  but undici's real signature requires `limit` inside the optional object, so
  every call site failed to typecheck. It went unnoticed because that release
  was verified with tests, lint, and a production build — and `nuxt build` does
  not typecheck. Only `pnpm typecheck` catches it.

- **`vitest.config.ts` did not compile.** Two Vite majors are installed —
  vitest 3.2 brings Vite 7, Nuxt 4.5 is built on Vite 8 — so `defineConfig`
  (from vitest) rejected the plugin returned by `@vitejs/plugin-vue` (hoisted
  from Nuxt). The two are structurally compatible and the tests always ran; only
  the types disagreed. Now cast to vitest's own `Plugin` type, with a note to
  drop the cast once the two agree on a Vite major.
- **`@vitejs/plugin-vue` was imported but never declared.** `vitest.config.ts`
  relied on `shamefully-hoist=true` putting it in scope. Added to
  `devDependencies` so the import is honest and does not break if hoisting
  changes. (`playwright.config.ts`, reported alongside this, typechecks clean —
  the errors were coming from `vitest.config.ts`.)
- **`pnpm typecheck` did not cover the root config files.** Nuxt's generated
  tsconfig includes `app/`, `shared/`, and `server/`, but not
  `vitest.config.ts` or `playwright.config.ts` — which is how a config that
  failed to compile sat unnoticed behind a green typecheck. `typecheck` now
  also runs `tsconfig.tools.json` over them. Verified by reintroducing the
  error and confirming the check fails.

  Deliberately scoped to the root config files. Covering `tests/` and
  `scripts/` needs Nuxt's auto-import and `.mjs` resolution; a config that only
  half-replicates that reports false positives, which is worse than no check.
  Those remain uncovered, and are called out here rather than papered over.

### Added

- **`.github/workflows/verify.yml`** — runs lint, typecheck, and the test suite
  on every push and PR. Directly closes the gap above: nothing was running
  `pnpm typecheck` automatically, so a green build read as a green change.
- **`postinstall: nuxt prepare`** — `eslint.config.mjs` imports the generated
  `.nuxt/eslint.config.mjs`, so lint and typecheck fail on any clean checkout
  until Nuxt has prepared. The first CI run failed on exactly this; the
  conventional Nuxt postinstall hook fixes it for CI and fresh clones alike.

### Tests

- 221 passing (+7): `tests/unit/ResetButton.test.ts` covers the label, the
  `reset` event, the accessible name, the optional hint, and the 44px touch
  target. Accessibility suite still reports 0 WCAG 2.1 AA violations.

---

## [0.16.1] - 2026-08-24

### Fixed

- **`/api/analyze` returned 502 in production for any page with an og:image.**
  Found by testing the deployed site after releasing 0.16.0. `probeImageUrl`
  called `body.destroy()` on the undici response; undici emits that AbortError
  (`UND_ERR_ABORTED`) asynchronously and out-of-band, so it lands as an
  `uncaughtException` that no `try/catch` can reach and that terminates the
  Lambda. `example.com` worked only because it has no og:image to probe.

  Pre-existing since 0.15.0 (2026-07-17) — confirmed by replaying the request
  against that release's deploy permalink, where it fails identically. It never
  reproduced locally: the Nitro dev server survives an uncaught exception and
  Lambda does not, so a green build, green tests, and a working dev server were
  all consistent with the primary API being broken for two months.

  All five `body.destroy()` sites in `server/utils/fetcher.ts` now go through a
  `discardBody()` helper built on `dump()`. This also covers the two additional
  `destroy()` calls that 0.16.0 introduced on the redirect and non-HTML paths,
  which fire far more often and would have widened the crash.

### Tests

- 214 passing. `tests/unit/fetcher.test.ts` now models the real failure — the
  fake body throws asynchronously from `destroy()` — and asserts that no code
  path calls `destroy()` at all.

---

## [0.16.0] - 2026-08-24

### Security

- **Dependency drift closed.** `pnpm audit --prod --audit-level high` had gone
  from 0 findings (2026-05-26) to 67 advisories — 3 critical, 33 high — because
  nothing re-ran it between manual audits. Two sat on production paths: an
  **undici** TLS certificate-validation bypass (the HTTP client every proxied
  fetch uses) and a **nuxt** route-rule middleware bypass (rate limiting *is*
  Nitro middleware). Resolved by `pnpm update` plus a refreshed
  `pnpm.overrides` block; `undici` is now a direct dependency, since the proxy
  imports it directly. Three advisories remain with no upstream fix
  (`extract-zip`, `image-size` ×2) and are documented as accepted — neither code
  path is reachable here — they are listed in `pnpm.auditConfig.ignoreCves` so
  the exception is reviewable and a new finding still fails the audit.
- **OG-image rendering runtime removed (RT-21 closed).** v0.14.0 accepted RT-21
  (SSRF, reflected XSS, DoS in `nuxt-og-image`) as unreachable, since MetaPeek
  serves a static image. Pinning `>=6.2.5` fixed the advisories and the build
  passed — but the **running app returned HTTP 500**: v6 changed the runtime API
  and the v5-style `defineOgImage({ url, … })` call threw on every render. Rather
  than adapt the call, the module is now disabled (`ogImage: { enabled: false }`)
  and the tags are declared with `useSeoMeta`. An entire OG-rendering stack
  (Satori, Resvg, `/__og-image__/` routes) is no longer shipped for a feature the
  app does not use. The rest of `@nuxtjs/seo` is unaffected.
- **SPA renderer DNS-pinned.** `fetch-spa` validated DNS in Node, then let
  Chromium re-resolve the target itself (`EXCLUDE <hostname>`), reopening the
  rebinding window the Nitro fetcher already closes. Chromium is now pinned to
  the validated address: `MAP <hostname> <ip>, MAP * ~NOTFOUND`. Rule order is
  load-bearing (first match wins) and is asserted by tests.
- **Non-HTML responses rejected before download.** The Content-Type check ran
  after the whole body streamed in, so a 5 MB PDF was fetched just to be 422'd,
  and every redirect hop's body was downloaded although only `Location` is used.
  `pinnedFetch` gained an `onHeaders` hook; both now cost nothing.

### Added

- **`logs.sh`** — reads the Supabase `request_log` the rate limiter has been
  writing since 0.15.0 and nothing had ever read. `recent`, `day`, `denied`,
  `hosts`, `stats`, `grep`, and `tail`, with `--table/--csv/--tsv/--md/--copy`
  output and Chicago-local timestamps. Its first run surfaced 10 denied
  requests from one IP hash walking `/api/graphql`, `/api/v1/env`, and
  `/api/account` — a credential scanner, correctly throttled.
- **`.github/workflows/audit.yml`** — `pnpm audit --prod --audit-level high`
  weekly, on every `package.json`/`pnpm-lock.yaml` change, and on demand. This
  is the control that would have caught the drift above.
- **`shared/rate-limit-config.mjs`** — the tier table, previously duplicated by
  hand in `metapeek.config.ts` and `fetch-spa.mjs` under a "keep in sync"
  comment. Both now import it; a test asserts they are the same object.

### Changed

- **`app/pages/index.vue` reduced from 2,991 to 1,934 lines.** The report
  builders (JSON, Markdown, LLM handoff, standalone HTML) moved to
  `app/utils/exporters.ts` as pure functions over an `ExportSnapshot`. Behavior
  is unchanged; they are now unit-testable, and 17 tests cover them — including
  HTML escaping and CSS-color sanitization of hostile tag values.
- Dependencies updated within their ranges: Nuxt 4.4.6 → 4.5.2, Nuxt UI 4.4 →
  4.11, Vue 3.5.34 → 3.5.41, puppeteer-core, Playwright, ESLint, and others.

### Fixed

- `coverage/` was committed to the repository (22 stale HTML files from
  February) and missing from `.gitignore`. Untracked and ignored.
- README badges showed Nuxt 4.3.0 and a hand-maintained "100%" coverage claim
  that measured only part of the codebase.

### Performance

- Production bundle **20 MB → 12.5 MB** (5.47 → 3.99 MB gzip), from dropping the
  unused OG-image rendering stack.

### Tests

- 173 → **213** passing: exporters (17), fetch-spa DNS pinning (8), fetcher
  streaming discipline (3), shared rate-limit config (2), `logs.sh` query
  building (10). Plus 5 Playwright/axe-core accessibility tests, still at 0
  WCAG 2.1 AA violations.
- Verification now includes a **running-app check** (HTTP 200, expected `og:`
  and `twitter:` meta tags, a live `/api/analyze` call, and an SSRF rejection),
  not just a green build. That check is the only reason the 500 above was found
  before deploy.

---

## [0.15.1] - 2026-07-17

### Documentation

- README Authentication section and `.env.example` now explain that
  `METAPEEK_API_KEY` is self-generated (`openssl rand -base64 32`) — it
  does not come from any service — and that setting it switches the API
  into private mode: keyless requests (including the web UI's own
  fetches) get 401, while valid-key requests bypass rate limiting.

## [0.15.0] - 2026-07-17

### Fixed

- **Rate limiting was silently unenforced in production.** The per-route
  `export const config` rate limits in `server/api/*.ts` were dead code —
  Nitro bundles all routes into one Netlify function (`path: "/*"`), so
  Netlify never read them (nuxt/nuxt#33721). Verified live: 14 requests in
  ~30s, all 200. Replaced with application-level enforcement (below).
- **`/api/fetch-spa` returned 500 on every production request.** The pnpm
  migration (0.14.0) left `node_modules/@sparticuz/chromium` as a symlink
  into `.pnpm/`, and the function bundle lost the package — the import
  crashed at init before any logging. `included_files` now covers both the
  symlink path and the `.pnpm` real path.
- **A broken `og:image` scored green.** A browser load failure emitted a
  null status that diagnostics treated as success. The client now reports
  `loadFailed` (yellow "could not be verified"), and `/api/analyze` probes
  the image URL server-side (SSRF-validated HEAD, ranged-GET fallback) so
  an unreachable image is red — matching the CLI's existing verdict.

### Added

- **Tiered, Supabase-backed rate limiting** enforced in a Nitro middleware
  for all `/api/*` routes and inside `fetch-spa`: trusted targets
  (`*.illinois.gov`, `*.icjia.app`) 30/min · 500/day per IP (SPA renders
  3/min · 60/day); all other targets 5/min · 50/day (SPA 1/min · 10/day);
  plus a site-wide daily budget (2,000 standard + 100 SPA) that returns 503
  when exhausted. Atomic Postgres RPC with fixed windows, hashed IPs only,
  in-memory per-instance fallback (fail-open) when Supabase is absent or
  erroring, `Retry-After` on 429/503, and a `METAPEEK_API_KEY` bearer
  bypass. Env: `SUPABASE_URL` + `SUPABASE_SECRET_KEY` (see `.env.example`).
- **Request logging** piggybacked on the same rate-limit RPC (zero extra
  round-trips): target URL/host, tier, allow/deny verdict, hashed IP, user
  agent. 90-day retention via pg_cron; raw IPs never stored.
- **og:image grade gate:** a missing or unreachable image caps the score at
  55 (grade F) with `score.gated` + `score.gateReason` in API responses and
  an explanatory banner in the UI. Applied identically in web, API, and CLI.
- **CDN caching for `/api/analyze`** — successful responses cached 60s per
  URL (`Netlify-CDN-Cache-Control` + `Netlify-Vary: query=url`).
- **CLI ↔ shared scorer parity tests** (`tests/integration/cli-parity.test.ts`)
  run the CLI's fixtures through both implementations.
- **Deployed smoke test** (`scripts/smoke-rate-limit.mjs <base-url> [--spa]`)
  bursts a deploy until it sees a 429 — the test class that would have
  caught the unenforced configs.

### Changed

- `tests/unit/rateLimit.test.ts` (config-shape assertions) replaced by
  behavior tests: `rateLimitCore.test.ts` + `rateLimitMiddleware.test.ts`.
- CLI 2.4.0: same og:image grade gate + `gated`/`gateReason` JSON fields.

## [0.14.1] - 2026-06-06

### Fixed

- **Icons bundled offline; no runtime Iconify API calls.** `@nuxt/icon` was
  resolving Heroicons from `api.iconify.design` at runtime, which the strict
  CSP (`connect-src 'self'`) correctly blocked — breaking icons in the browser
  console. Added `icon.clientBundle.scan` (bundles the 38 statically-used icons
  from the already-installed `@iconify-json/heroicons` and
  `@iconify-json/simple-icons` collections into the client) plus
  `icon.fallbackToApi: "server-only"` (the browser never calls the Iconify API;
  the server resolves any stray icon from the local collections). The CSP is
  unchanged. (`nuxt.config.ts`.)

## [0.14.0] - 2026-05-26

### Security

- **Supply-chain CVE patches** — pinned undici `>=7.24.0`, h3 `>=1.15.6`,
  fast-xml-parser `>=5.5.6`, fast-xml-builder `>=1.1.7` via
  `pnpm.overrides`. Resolves CVE-2026-1528 / 1526 / 2229 (undici
  WebSocket DoS), CVE-2026-33128 (h3 SSE injection), and the
  fast-xml-parser entity-expansion bypass (incomplete fix for
  CVE-2026-26278).
- **CSP hardening** — added `base-uri 'self'`, `form-action 'self'`,
  `object-src 'none'`, and `upgrade-insecure-requests` to the
  `Content-Security-Policy` header. Blocks `<base>` injection,
  off-origin form posts, legacy plugin loading, and mixed-content
  downgrades.
- **Cross-origin isolation** — added `Cross-Origin-Opener-Policy:
  same-origin` and `Cross-Origin-Resource-Policy: same-site`.
- **Expanded Permissions-Policy** — from 4 disabled features to 20+
  (camera, microphone, geolocation, payment, USB, serial, bluetooth,
  midi, accelerometer, gyroscope, magnetometer, autoplay,
  display-capture, encrypted-media, picture-in-picture,
  screen-wake-lock, sync-xhr, web-share, xr-spatial-tracking,
  publickey-credentials-get, fullscreen=self).
- **Additional defense-in-depth headers** —
  `X-Permitted-Cross-Domain-Policies: none` (blocks legacy
  Flash/Acrobat cross-domain) and `X-DNS-Prefetch-Control: off`
  (reduces passive network leak).
- **Dependency upgrade** — Nuxt 4.3.0 → 4.4.6 (closes navigateTo
  reflected-XSS advisory GHSA-fx6j-w5w5-h468).

### Changed

- **Package manager: yarn 1 → pnpm 10.33.0.** `yarn.lock` removed,
  `pnpm-lock.yaml` committed. `packageManager` field added to
  `package.json` so Corepack installs the exact version on every
  machine and in CI. `pnpm-workspace.yaml` replaces the
  `package.json:workspaces` field. Disk usage is much smaller
  (content-addressable store) and installs are faster.
- **Netlify build command:** `yarn build` → `pnpm build`.
  `PNPM_FLAGS = "--shamefully-hoist"` added to `[build.environment]`
  per Netlify's documented Nuxt + pnpm requirement so SSR modules
  (unhead, `@nuxtjs/seo`) resolve consistently. `.npmrc` mirrors this
  locally with `shamefully-hoist=true`.

### Added

- **`pnpm start-dev-server`** — kills stale `nuxt dev` / `netlify dev` /
  `vite` / `nitro` processes (and frees ports 3000 / 8888), then runs
  `netlify dev` so the local environment mirrors prod: `/api/*` hits
  the Nitro server, `/.netlify/functions/fetch-spa` hits the standalone
  Chromium lambda, and the `netlify.toml` headers/redirects apply at
  the edge. Script at `scripts/start-dev-server.sh`.
- **`[dev]` block in `netlify.toml`** — explicit `targetPort = 3000`,
  `port = 8888`, `framework = "#auto"`, `autoLaunch = false` so
  `netlify dev` behaves deterministically.
- **`pnpm audit` script** — wraps `pnpm audit --prod --audit-level high`
  for CI/local checks.

### Verified

- `pnpm audit --prod --audit-level high`: **0 vulnerabilities**
- `pnpm test`: **139 / 139 pass** (unit + security)
- `pnpm build`: succeeds with Nitro `netlify` preset
- See full audit table above for status of every previous + new finding

---

## [0.13.1] - 2026-05-26

### Performance

- Enabled Nuxt 4's `features.inlineStyles` so the prerendered landing
  page no longer waits on the 200 KB `entry.css` round-trip before
  first paint. The page's used CSS is inlined directly into the SSR'd
  HTML; the external CSS bundle shrinks to 743 B (only dynamic chunks
  remain). HTML grows from ~30 KB to ~228 KB (~45 KB gzipped) but the
  saved roundtrip dominates on mobile latency.

### Fixed

- Header ICJIA logo had no explicit `width`/`height` attributes,
  contributing to Cumulative Layout Shift. Added `width="250"
  height="175"` (the PNG's natural size); CSS classes
  (`h-12 sm:h-14 w-auto`) continue to control display size.

### Verified

- Mobile Lighthouse Performance: **93 → 100** ✓
- Mobile Lighthouse Accessibility: **100** ✓
- Desktop Lighthouse Performance / Accessibility: **100 / 100** ✓
- axe-core WCAG 2.1 AA: **0 violations** ✓

---

## CLI [2.3.0] - 2026-05-26

### Added

- AI readiness assessment ported from the web app — 9 parallel checks
  (JSON-LD, authorship, freshness, canonical, language, description
  quality, AI crawl directives, robots.txt AI-bot access, llms.txt)
  with a `ready` / `partial` / `not-ready` verdict.
- `--no-ai-check` to skip the assessment when the two extra HTTP
  requests aren't wanted.

### Important

- AI readiness is a **parallel verdict** and does NOT affect the A-F
  weighted score or the exit code — CI pipelines built on 2.2.x keep
  working unchanged. See [packages/cli/CHANGELOG.md](packages/cli/CHANGELOG.md).

---

## CLI [2.2.0] - 2026-05-26

The bundled CLI tool at `packages/cli/` is versioned independently. The
standalone [icjia-metapeek-cli](https://github.com/ICJIA/icjia-metapeek-cli)
repository has been archived; this monorepo is now the single source of
truth. See [packages/cli/CHANGELOG.md](packages/cli/CHANGELOG.md) for the
full CLI changelog.

### Added

- `--sitemap <url>` — crawl every URL in a sitemap.xml in one pass; emits
  per-URL summary, markdown table, or aggregated JSON.
- `--html-file <path>` — analyze HTML on disk instead of fetching a live
  URL. Mutually exclusive with `--sitemap`.

### Fixed

- og:image scoring no longer awards 100 when the image URL is unreachable
  (CSP/hotlink/4xx/DNS). Failed fetches now score 0/fail; unrecognized
  formats now score 60/warning.

### Tests

- 13 new test cases backed by two HTML fixtures. The broken-og:image
  fixture uses an RFC 6761 `.test` TLD so tests stay deterministic and
  fully offline. Suite: 92 pass / 0 fail.

---

## [0.13.0] - 2026-04-24

### Fixed

- `app.vue` was at the project root but Nuxt 4's default `srcDir` is `app/`, so the custom root component was silently ignored in favor of Nuxt's built-in default template. `<UToaster />` never mounted, meaning toast notifications from `useToast()` were not displayed. Moved to `app/app.vue`.

### Added

- Full-screen centered "Loading" indicator, rendered in SSR output and faded out after client hydration. Accessible (`role="status"`, `aria-live="polite"`), respects `prefers-reduced-motion`. Matches the dark theme used by the existing `spa-loading-template.html`.
- `<NuxtLoadingIndicator>` progress bar for client-side route transitions.

### Performance

- Landing page (`/`) now prerendered at build time via `routeRules: { "/": { prerender: true } }`. Served as static HTML from Netlify's CDN — eliminates the ~1–3 s Netlify Function cold start for first-time visitors. `/api/*` routes continue to run as serverless functions.

## [0.12.0] - 2026-03-26

### Fixed

- SPA detection heuristic broadened — now triggers when Open Graph tags are missing (not just when title/description are absent), catching sites like `icjia.illinois.gov` that have basic meta tags but rely on JavaScript to inject OG tags

## [0.11.0] - 2026-03-26

### Added

- SPA rendering support via headless Chromium (`@sparticuz/chromium` + `puppeteer-core`)
- Standalone Netlify function (`/api/fetch-spa`) with isolated Chromium binary bundle
- SPA auto-detection — banner appears when Open Graph tags are missing from static HTML
- "Render with JavaScript" button to re-analyze using headless browser
- Success state shows "(rendered with JavaScript)" when SPA renderer was used

### Security

- Chromium DNS restricted to target hostname only (`--host-resolver-rules`) to prevent in-page JS from reaching internal IPs
- SSRF validation runs before Chromium launch (mirrors existing `validateUrl` logic)
- Timing-safe bearer token auth on SPA endpoint
- Request interception blocks images, media, fonts, WebSockets during render (reduced attack surface)
- Tighter rate limiting (3/min vs 10/min for standard fetch)

## [0.10.0] - 2026-03-26

### Added

- JSON-LD structured data (`WebApplication` schema with author, dates, license, pricing)
- Author meta tag (`Illinois Criminal Justice Information Authority`)
- Content freshness meta tags (`article:published_time`, `article:modified_time`)
- Auto-fetch on "Load Example" in URL mode (no need to click "Fetch" separately)

### Changed

- Description lengthened from 63 to 123 characters for better AI summarization

## [0.9.0] - 2026-03-26

### Security

- **RT-01 FIXED:** Streaming response size validation — replaced `ofetch` buffered download with `undici.request()` streaming that counts bytes during download and aborts immediately when the 5MB limit is exceeded, preventing memory exhaustion from chunked-encoding responses
- **RT-03 FIXED:** Body snippet sanitization — `extractBodySnippet` now strips all HTML tags, `<script>`, and `<style>` elements, returning text-only content to prevent leaking CSRF tokens, API keys, or session data from target sites
- **RT-05 FIXED:** Content-Type validation — rejects non-HTML responses (`application/pdf`, `image/*`, etc.) with a 422 error before processing, preventing wasted resources on binary files
- **RT-06 FIXED:** Cryptographic request IDs — replaced `Math.random()` with `crypto.randomUUID()` for unpredictable log correlation IDs
- **RT-09 FIXED:** Removed redundant `Cookie: ""` header from fetch requests (already handled by `credentials: "omit"`)
- **BD-08 FIXED:** Log URL sanitization now uses case-insensitive parameter matching (catches `Token`, `API_KEY`, `SECRET`, etc.)

## [0.8.0] - 2026-03-26

### Added

- Security audit document ([SECURITY-AUDIT.md](SECURITY-AUDIT.md)) with red/blue team findings
- Changelog ([CHANGELOG.md](CHANGELOG.md)) following Keep a Changelog format
- GitHub link and version number in footer (version links to changelog)

### Fixed

- WCAG 2.1 AA color contrast violations on export buttons, char count, and image recommendation text
- Scrollable `<pre>` regions now keyboard-accessible (`tabindex="0"`)
- iMessage preview domain text contrast on dark backgrounds
- Accessibility tests updated for URL-default input mode

## [0.7.0] - 2026-03-09

### Added

- SEO insights panel with tech stack and analytics detection
- `llms.txt` support for AI crawler discoverability
- MetaPeek CLI as a monorepo workspace package

### Changed

- UX improvements across analysis and results panels

### Security

- Hardened SSRF, IPv6, authentication timing, CSS injection, and CLI protections

## [0.6.0] - 2026-02-23

### Added

- AI readiness assessment with 9 automated checks
- AI readiness panel UI component and composable
- `htmlLang` extraction and AI readiness types in meta parser
- API endpoint for AI readiness checks

### Changed

- Improved security hardening and AI readiness detail display

### Security

- Hardened XSS, SSRF, authentication timing, and HTTP headers
- Preserve `<html>` tag in `extractHead` for safer parsing

## [0.5.0] - 2026-02-12

### Added

- `GET /api/analyze` endpoint for server-side URL fetching
- Isomorphic shared core for client and server analysis
- SPA detection warning in Step 1

### Fixed

- Background color consistency across sections
- Reset button placement

## [0.4.0] - 2026-02-04

### Added

- Meta tag scoring system with detailed diagnostics
- MIT License
- ESLint configuration with zero warnings
- Nuxt SEO module and Open Graph image

### Changed

- Redesigned image analysis with per-platform compatibility checks
- Step 4 renamed to "Meta Results" with actual tag values in diagnostics
- Character overage highlighting for title and description fields

### Security

- Rate limiting implementation

## [0.3.0] - 2026-02-02

### Added

- Step 5: Export results (JSON, Markdown, HTML report, clipboard, original HTML)
- Comprehensive meta tag parsing and display
- Image analysis for Open Graph and social previews

### Changed

- Redesigned hero section into two-column layout
- Clarified Step 1 instructions to emphasize `<head>` section
- Enlarged MetaPeek title and ICJIA logo in navbar
- Distinct high-contrast colors for export buttons

### Fixed

- CORS errors for external image analysis
- Tooltip viewport boundary handling

## [0.2.0] - 2026-02-01

### Added

- LinkedIn preview card
- Custom `AppTooltip` component with smart auto-positioning and mobile responsiveness
- ICJIA logo and favicon in header
- GitHub icon in header navigation

### Changed

- Renamed Twitter preview to X/Twitter
- Improved textarea placeholder text

### Fixed

- Tooltip z-index layering issues
- Info icon contrast for better visibility
- UNotifications provider placement in `app.vue`
- ARIA live region landmark structure for accessibility

## [0.1.0] - 2026-02-01

### Added

- Initial client-side MVP for meta tag analysis
- Swiss design-inspired modern UI
- Social media preview cards (Open Graph, X/Twitter)
- Character count validation for title and description
- Accessibility optimizations (96% Lighthouse score, WCAG AA contrast)
- Tailwind CSS integration
- Unit tests, accessibility tests, and Netlify deployment configuration
- Sample HTML loader for quick testing
