# metapeek-cli changelog

The CLI is versioned independently from the web app. Web-app changes
are tracked in the root [CHANGELOG.md](../../CHANGELOG.md).

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the CLI follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [3.2.1] - 2026-12-28

### Security

- **The bundled HTML parser no longer contains cheerio, `parse5` or `domutils` 3**, which have open advisories (denial of service). It uses `htmlparser2` 12 and `css-select` 7. The published attacks did not succeed against 3.2.0 either. The output is unchanged.

---

## [3.2.0] - 2026-12-21

### Added

- **Published to npm as `@icjia/metapeek-cli`.** `npm install -g @icjia/metapeek-cli`, or `npx @icjia/metapeek-cli example.com`. The package is this repository's code, bundled by `build.mjs` when it is published; the launcher runs the bundle when there is no `src/` beside it and the TypeScript in place when there is. `--tests` needs a checkout.
- **ARD manifest check.** AI readiness has a tenth check, `ard-manifest`, for `/.well-known/ard.json`. Status `na` when the site has none; it never changes the verdict for such a site. See the web app's 0.28.0.
- **`--` ends the options.** In a script, write `metapeek --json -- "$URL"` so that a URL you do not control cannot be read as an option.

### Security

From the 2026-12-21 audit ([SECURITY-AUDIT.md](../../SECURITY-AUDIT.md#scan--2026-12-21--full-red-team--blue-team-audit-0280)), all found before the first publish:

- **`--json` no longer prints raw control characters.** C1 controls, DEL and direction overrides are written as `\uXXXX` escapes; a JSON parser returns the same strings as before.
- **Invisible characters are removed from the other formats:** Unicode tag characters (U+E0000–E007F), the zero-width space, direction marks, line and paragraph separators and the byte-order mark. Zero-width joiners are kept.
- **An empty URL is exit status 2**, not help with status 0. Help exits 0 only when `-h` or `--help` was typed.
- **Standard input is limited to 5 MB while it is read**, not after.
- **`CHROMIUM_EXECUTABLE_PATH` and `PLAYWRIGHT_BROWSERS_PATH` must be absolute**; a relative value is ignored.
- **`NODE_ENV=production` no longer makes the CLI refuse `http://` pages.**
- **The HTML parser is bundled into the package**, with `css-what` 8.1.0. Installed as a dependency, npm resolved `css-what` 6, which has open advisories. `cheerio` is therefore no longer in `dependencies`; the bundled packages' licences are in `dist/THIRD-PARTY-LICENSES.txt`.
- Shared with the web app: deeply nested markup, slash runs in URLs, a JSON-LD `@type` naming a built-in, and llms.txt files of line separators no longer stall or crash a run.

---

## [3.1.1] - 2026-12-21

### Changed

- **The llms.txt warning says what to add.** The `suggestion` of the
  `llms-txt` check now depends on the file: how many plain-text URLs to
  rewrite as Markdown links, or that a list of links is missing; and which
  kind of title is missing. It starts with "To fix:", stays under the 600
  characters the terminal report prints, and never quotes the file.

---

## [3.1.0] - 2026-12-21

### Changed

- **The llms.txt check reads the file's format, not just its presence.**
  Any non-empty `/llms.txt` used to pass. The check, shared with the web app
  (0.27.0), now applies the three tests of Lighthouse's Agentic Browsing
  `llms-txt` audit: an H1, at least one Markdown link (a bare URL does not
  count), and 50 or more characters. A file that misses one is reported as
  `warn` in `aiReadiness.checks`, with what is missing in `message` and how
  to fix it in `suggestion`; an HTML page served at `/llms.txt` is `fail`.
  A site with such a file can move from `ready` to `partial`.

---

## [3.0.2] - 2026-12-20

### Security

- **Control characters are removed before a report is built, not after.**
  3.0.1 stripped them from the finished Markdown. The exporter sizes its
  code fence from the backtick runs in the page's `<head>`, so two runs
  separated by a control character became one run as long as the fence once
  the character was removed, and the text after it left the code block. The
  data is now cleaned first; the pass over the finished text stays as a
  backstop. Found by the automated review of the 3.0.1 commit.

---

## [3.0.1] - 2026-12-20

### Security

- **`--format markdown`, `llm` and `html` are stripped of terminal control
  characters too.** 3.0.0 sanitized the terminal report only. The other
  formats escape for Markdown and HTML, not for a terminal, and the Markdown
  report quotes the page's raw `<head>`, so a page could put escape
  sequences into a report printed to the screen. Line breaks and tabs are
  kept; everything else `clean()` removes is removed.
- **`--sitemap --format markdown` escapes URLs and error messages** with the
  web app's `mdEscape`, like every other page-derived value. A sitemap entry
  could previously carry Markdown (a link, an image) into the report.
- **Sitemap entries are kept in parsed form** (`new URL(loc).href`), so
  spaces and control characters arrive percent-encoded; an entry that does
  not parse is skipped.

Found by the automated review of the 3.0.0 commit.

---

## [3.0.0] - 2026-12-20

The CLI now runs the web app's own analysis code instead of a separate
Python reimplementation of it. Results match the web app, and stay matched.

### Changed (breaking)

- **Rebuilt on the web app's modules.** The embedded Python analyzer is
  gone. The CLI loads `shared/` (parser, diagnostics, score, AI readiness,
  SEO insights, indexability), `server/utils/` (the fetcher and its SSRF
  rules) and the web app's exporters directly from the repository.
- **Requirements:** Node.js 22.18+ and the repository's dependencies
  (`pnpm install`). Python and `jq` are no longer used.
- **JSON shape** now follows `/api/analyze`: camelCase tag names
  (`meta.og.siteName`, not `site_name`), `diagnostics.*.status` is
  `green` / `yellow` / `red`, score categories carry `name`, `weight` and
  `maxScore`, and image data moved from `meta.og.image_dimensions` to a
  top-level `image` object. `diagnostics.*.suggestion` is absent rather than
  `null` when there is nothing to suggest.
- **Verdicts changed where 2.x was wrong.** Pages with `og:*` written as
  `name=` or `twitter:card` as `property=` no longer pass (2.x accepted
  either attribute; the web app and the platforms do not). JSON-LD inside an
  `@graph` wrapper is read for author and dates. The first of two duplicate
  tags is used, not the last. An invalid `lang` attribute is a warning.
- **An HTTP 4xx/5xx page is analyzed and reported** (2.x stopped with exit
  2). The report says it describes an error page, and the exit status is 1
  whatever the grade.
- **og:image:** an image below the recommended 1200×630 is judged per
  platform, as in the web app's Image Analysis panel: a warning when it
  clears every platform's minimum, a failure (grade F) when it does not.
  A URL that serves something other than an image is a failure.
- `--format markdown` prints the web app's Markdown export, followed by the
  indexability and SEO checks. The 2.x table layout is gone.
- The test suite is `tests/cli/` (vitest); `test/run.sh` is removed.
  `--tests` runs the new suite.

### Added

- **Indexability verdict** — HTTP status, robots meta, `X-Robots-Tag`,
  robots.txt (Googlebot) and canonical, combined into `indexable` /
  `at-risk` / `blocked`.
- **SEO insights** — search-result pixel width, redirect chain,
  structured-data validity, XML sitemap (found, declared, lists this page),
  charset, favicon, viewport, og:type, image alt text, duplicate tags,
  hreflang, resource hints, detected technologies and analytics.
- **`--render`** — loads the page in headless Chromium and reports the tags
  after JavaScript runs, with what changed. Runs the hosted renderer's code
  unchanged, including its validating egress proxy.
- **`--format llm`** (the web app's "Copy for AI assistant" text) and
  **`--format html`** (its standalone HTML report).
- **`--html-file -`** reads standard input.
- Per-platform og:image size results; the full set of extracted tags
  (Facebook, article, Pinterest, Apple, Microsoft).
- A hint when a page appears to build its tags with JavaScript.

### Security

- **DNS rebinding window closed.** 2.x validated a hostname, then let
  `urllib` resolve it again for the request. Connections are now pinned to
  the address that was validated, on every hop.
- **Web ports only** (80, 443, 8080, 8443); IPv6 literals refused.
- **Sitemaps are no longer parsed as XML.** 2.x used `ElementTree`, which
  expands entities; the file is now scanned as text.
- **Terminal output** also strips C1 control characters and Unicode
  direction overrides, in addition to the C0 set 2.x removed.
- **No background network activity.** The update check that ran
  `git ls-remote` against GitHub is removed.
- **`--tests` no longer executes a shell script.**
- robots.txt, llms.txt and sitemap redirects must stay on the same site.

### Removed

- The update notice, the `python3`/`jq` dependency check, and the stale
  help screenshot (`metapeek-help.png`).

---

## [2.4.0] - 2026-07-17

### Changed

- **Grade gate (parity with the web app/API):** a missing or unreachable
  `og:image` now caps the overall score at 55 (grade F). The JSON output
  gains `score.gated` (boolean) and `score.gateReason` (string | null).
  Previously an imageless page could still score 70/C.

---

## [2.3.0] - 2026-05-26

### Added

- **AI readiness assessment** — the CLI now runs the same 9-check AI
  readiness assessment as the web app: JSON-LD structured data,
  authorship, content freshness, canonical URL, language declaration,
  description quality, AI crawl directives (noai / noimageai),
  robots.txt AI-bot access (GPTBot, ClaudeBot, Google-Extended, etc.),
  and llms.txt. Emits a `ready` / `partial` / `not-ready` verdict.

  Runs as a **parallel verdict** — does NOT affect the existing A-F
  weighted score or the exit code, so CI quality gates built on
  metapeek 2.2.x keep working unchanged. The 7-category SEO score and
  the AI verdict are reported side-by-side.

  In `--html-file` mode the robots.txt and llms.txt checks fall back
  to `n/a` (no live origin to fetch from).

- `--no-ai-check` — skips the entire AI readiness assessment. Useful
  when the two extra HTTP fetches (`/robots.txt` and `/llms.txt`)
  matter for total runtime or when running fully offline.

- Terminal output now includes an "AI Readiness" section with a
  color-coded verdict and per-check status icons.
- Markdown output includes a "## AI Readiness" table with emoji
  status indicators.
- JSON output includes a top-level `aiReadiness` field with
  `{verdict, checks: [...]}`. Each check has `id`, `label`, `status`
  (pass/warn/fail/na), `message`, and optionally `suggestion` and
  `detail`.

### Changed

- Parser now extracts the `<html lang="...">` attribute (exposed as
  `meta.htmlLang` in JSON) and `article:published_time` /
  `article:modified_time` / `og:updated_time` (exposed under
  `meta.article` and `meta.og.updated_time`). These are used by the
  AI freshness and language checks but are also useful for any
  consumer of the JSON output.

### Tests

- 12 new test cases covering AI readiness arg parsing, JSON shape,
  per-check ids and statuses, `n/a` fallback in html-file mode,
  `--no-ai-check` short-circuit, and terminal-output sections. All
  offline-safe. Suite: **104 pass / 0 fail / 0 skip** in `--offline`
  mode.

---

## [2.2.0] - 2026-05-26

### Added

- `--sitemap <url>` — analyze every URL in a sitemap.xml in one pass.
  Aggregates per-URL results into a compact terminal table, a markdown
  table, or a single JSON object (`{ok, sitemap, count, summary,
  results: [...]}`). Sitemap-index documents are rejected with a clear
  message asking for one of the child sitemaps. Same SSRF guards as
  the single-URL path. Exit code 0 only if every URL grades A or B
  with no fetch errors.
- `--html-file <path>` — read the HTML to analyze from a local file
  instead of fetching `<url>` over HTTP. The positional URL becomes a
  label only. Mutually exclusive with `--sitemap`. Useful for
  pre-deploy checks of static-site output and for deterministic tests.

### Fixed

- og:image scoring no longer awards 100 when the image URL is present
  and absolute but the fetcher can't reach it. The category now
  differentiates:
  - `fetch failed`        → score 0, status fail (CSP/hotlink/4xx/DNS)
  - `unrecognized format` → score 60, status warning (got bytes,
    not a recognized image)
  - dimensions known      → existing 1200×630 logic
  - dimensions truly unavailable → existing 100 fallback

  Previously a broken social card looked identical to a healthy one
  in the report.

### Changed

- The CLI is now distributed inside the
  [icjia-metapeek](https://github.com/ICJIA/icjia-metapeek) monorepo
  at `packages/cli/`. The previous standalone
  [icjia-metapeek-cli](https://github.com/ICJIA/icjia-metapeek-cli)
  repository has been archived; old clones and curl downloads keep
  resolving read-only.
- `REPO_URL` and User-Agent strings repointed at the monorepo. The
  update-prompt now references the monorepo path.

### Tests

- Two HTML fixtures (`test/fixtures/no-ogimage.html`,
  `test/fixtures/broken-ogimage.html`) and 13 new test cases covering
  `--html-file` argument parsing, disk-read behavior, and the
  og:image-unreachable scoring path. All tests run offline (the
  broken-image fixture uses an RFC 6761 `.test` TLD so `getaddrinfo`
  fails locally without hitting external DNS).
- Full suite: 92 pass / 0 fail / 0 skip in `--offline` mode.

---

## [2.1.0] - earlier

Initial standalone release in `icjia-metapeek-cli`. Single-URL
analysis, terminal/markdown/JSON output, OG image dimension parsing
for PNG/JPEG/GIF/WebP, SSRF protection, and a self-running test
suite (`metapeek --tests`).
