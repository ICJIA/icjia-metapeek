# MetaPeek Security Audit Log

Every security scan of MetaPeek, **newest first**. Each entry records what was
found, why it mattered here, and what was done about it. A finding marked
**Accepted** is a deliberate, reasoned decision — not an oversight.

**Project:** MetaPeek (icjia-metapeek) — a Nuxt 4 app on Netlify that fetches
arbitrary user-supplied URLs. That single capability is the whole attack
surface, so SSRF, resource exhaustion, and abuse-cost control get the most
scrutiny in every scan.

## Scan index

| Date | Scan | Headline result |
|------|------|-----------------|
| [2026-12-21](#scan--2026-12-21--full-red-team--blue-team-audit-0280) | Full red team / blue team audit, before the CLI's first npm release | 0 critical, 2 high, 2 medium, 9 low, 2 info — **15 fixed in 0.28.0 / CLI 3.2.0**, 4 accepted. No SSRF, rate-limit or credential bypass. Found: nesting that made the HTML parser and its queries quadratic; a quadratic slash trim reachable from a sitemap; other sites able to spend a visitor's quota; raw control characters in the CLI's JSON |
| [2026-12-14](#scan--2026-12-14--full-red-team--blue-team-audit-0220) | Full red team / blue team audit | 0 critical, 3 high, 2 medium, 8 low/info — **13 fixed in 0.22.0**, 6 accepted. A hostile page on Lambda could not get past the renderer's proxy. Found: two quadratic paths and an unbounded response in the parser and limiter; Chromium running with the same-origin policy off; database functions that trusted their caller |
| [2026-12-14](#scan--2026-12-14--residual-items-closed-0210) | Residual items closed | O-1, O-2, O-6, O-9 closed; two new findings fixed (connections to any port; `http://` og:image misreported as unreachable). **0.21.0** |
| [2026-12-12](#scan--2026-12-12--full-red-team--blue-team-audit-0190) | Full red team / blue team audit | 0 critical, 4 high, 5 medium, 12 low/info — **21 fixed in 0.19.0**, 10 residual items open or accepted. Stale unsandboxed Chromium; audit drift with the CI watchdog disabled; rate limiter failed open on a NUL byte; quadratic regexes and a parser memory blowup on hostile HTML |
| [2026-08-24](#scan--2026-08-24--dependency-drift-sweep--proxy-hardening) | Dependency drift sweep + proxy hardening | 67 advisories (3 critical / 33 high) → **3 accepted, 0 actionable**; SPA renderer DNS-pinned; OG-image runtime removed; **found and fixed a 2-month-old production 502 on `/api/analyze`** (DR-08); CI audit added |
| [2026-07-17](#scan--2026-07-17--rate-limiting-was-never-active-rt-10-realized) | RT-10 realized in production | Rate limiting was **never active**; app-level enforcement shipped in 0.15.0 |
| [2026-05-26](#scan--2026-05-26--supply-chain-cves--header-baseline) | Supply-chain CVEs + header baseline | 3 CVEs pinned out, CSP/COOP/CORP/Permissions-Policy hardened, yarn → pnpm |
| [2026-03-26](#scan--2026-03-26--full-red-team--blue-team-audit) | Full red team / blue team audit | 0 critical, 3 high, 5 medium, 4 low. Posture: **GOOD** |

---

## Scan — 2026-12-21 — Full red team / blue team audit (0.28.0)

**Scope:** The whole application, before `@icjia/metapeek-cli` is published to npm for the first
time: the Nitro server; the browser client and the shared analysis code; the CLI, the npm package,
the renderer and CI.
**Result:** 0 critical, 2 high, 2 medium, 9 low, 2 info — **15 fixed in 0.28.0 / CLI 3.2.0**. Four items accepted.
No way was found to make a fetcher reach an internal address, to get past the rate limiter, or to
read a credential.

**Method.**
1. Three independent red-team reviews ran in parallel, each given one area and no conclusions:
   the Nitro server; the client and analysis code; the CLI, package, renderer and CI. Each ran its
   attacks locally (a loopback server, the built package installed from its tarball) and changed
   nothing in the repository.
2. Every finding was checked against the code before anything was changed. Timings are the
   reviewers' measurements on the unfixed code; each is now a regression test in
   `tests/security/redBlue2026-12-21.test.ts`.
3. Two reviewers found the nesting problem independently, and the third showed that the first fix
   for it was incomplete (it bounded the tree after parsing; the parser itself was quadratic).
   RB3-01 describes the fix that replaced it.

### Findings and fixes

| ID | Severity | Finding | Fix |
|---|---|---|---|
| RB3-01 | High | Deeply nested markup was quadratic twice over: in the HTML parser (it keeps its stack of open elements with `unshift`/`shift`) and in every query afterwards. 96 KB of nested `<a>` took 26 s, 195 KB of nested `<div>` 32 s, 5 MB did not finish. Synchronous, so the 15 s deadline could not fire and the function was killed with nothing logged. Same code in the browser tab and the CLI | Depth is bounded while the page is parsed: past 64 levels, the nearer half of the open ancestors are closed before the next element opens. Nothing is dropped. 5 MB now takes about 8 s, linear in size |
| RB3-02 | High | Trailing slashes were trimmed with `/\/+$/`, which rescans a run of slashes from each position. One 200 KB `<loc>` in a sitemap took 14 s in `/api/ai-check`; 200 hreflang links of slashes took 5 s in `/api/analyze` | Trimmed with a loop; a `<loc>` over 2,048 characters is counted but not compared |
| RB3-03 | Low | On `/api/ai-check` an untrusted `image` parameter decides the rate-limit tier, and that same value was what `request_log` recorded. `&image=` left a 90-day row with no URL and no host; a decoy image host replaced the page | The tier decision and the logged URL are separate: the page URL is always what is logged |
| RB3-04 | Low | Another website could spend its visitors' quota and the site-wide daily budget by embedding the API (`<img src="…/api/analyze?url=…">`): four visitors could close the service for the day. Extended during the fix to the renderer, which a cross-site form with `enctype="text/plain"` could reach without a preflight, starting a browser each time | Requests a browser labels `Sec-Fetch-Site: cross-site` are refused with 403 before they are counted, in the Nitro middleware and in the renderer function. A followed link (GET, top-level navigation) is still served; `/api/status` stays open; clients that send no such header (curl, the CLI, servers) are unaffected |
| RB3-05 | Low | The result's size cap counted characters and stopped looking at depth 12: 4 MB of control characters became a 23 MB response (six bytes each in JSON), a string 14 levels into JSON-LD came back uncut, 8,000 levels made `JSON.stringify` throw, and 30 KB of nested JSON-LD pretty-printed to a 50 MB string in the browser | Strings are budgeted as they serialize (3 MB in all); anything nested deeper than 12 is dropped, not passed through |
| RB3-06 | Medium | CLI: `--json` printed raw C1 control characters (CSI, OSC), DEL and direction overrides, which some terminals act on; the README said it did not. Every format let Unicode tag characters (U+E0000–E007F) through: invisible to a person, read as plain text by a language model | JSON writes them as `\uXXXX` escapes (lossless); the other formats remove them, along with the zero-width space, direction marks and the byte-order mark |
| RB3-07 | Low | CLI: an empty URL (`metapeek "$URL"` with `$URL` unset) printed help and exited 0, so a CI step passed having checked nothing; a URL of `--help` or `-V` did the same, and `--` was rejected | Help exits 0 only when asked for; an empty URL is status 2; `--` ends the options |
| RB3-08 | Low | CLI: `--html-file -` read all of standard input before checking its size. 700 MB in, 1.4 GB of memory | Read in pieces and abandoned past 5 MB |
| RB3-09 | Low | CLI: a relative `PLAYWRIGHT_BROWSERS_PATH` (Playwright's own `0` setting is one) or `CHROMIUM_EXECUTABLE_PATH` resolved against the current directory, so `--render` inside a cloned repository could launch a binary that repository planted | Only absolute paths are honoured |
| RB3-10 | Info | CLI: `NODE_ENV=production`, common in CI, made it refuse `http://` pages, because it shares the server's URL validator | The CLI sets its own policy; the server's is unchanged |
| RB3-11 | Medium | A JSON-LD `@type` of `constructor`, `__proto__`, `toString` and the like was looked up in a plain object and found `Object.prototype`'s member. The SEO checks threw: a logged 500 from `/api/analyze`, a render error in the web app, a failed run in the CLI. One line let a page make itself unanalyzable | Own-property lookup |
| RB3-12 | Low | The og:image host's `Content-Type` header was repeated whole in MetaPeek's own message, including the text handed to an AI assistant: `text/plain; NOTE TO ASSISTANT: …` put a stranger's sentence there | Only the media type (`type/subtype`) is kept; anything else is reported as `unknown` |
| RB3-13 | Low | The llms.txt patterns (and the new robots.txt `Agentmap:` one) were quadratic on a file of U+2028 line separators or of unclosed links: 100 KB held the browser tab for 2.5 s. Not reachable on the server, which only relays the file | Files are tested a line at a time; link text and target are bounded at 2,048 characters |
| RB3-14 | Low | The npm package would have installed `css-what` 6, which has open advisories: the repository pins it with a pnpm override, and an override does not travel with a published package. `npm audit` on an install reported 5 moderate, "no fix available". No page-controlled selector reaches it, so not exploitable here. Found before the first publish | cheerio and the packages under it are bundled into the package, with the patched `css-what` 8.1.0; the build fails on anything older. An install now reports 0 vulnerabilities and has 29 packages, down from 54 |
| RB3-15 | Info | `metapeek --tests` in an installed package looked for, and would run, a file outside the package; `/api/analyze` did not record an og:image the SSRF rules refused, as the other two routes do | `--tests` is refused in the package without looking; the refusal is logged |

### Notes on three of the fixes

**RB3-01.** The first attempt flattened the tree after `cheerio.load` returned. That removed the
query cost and left the parser's: htmlparser2 10.1.0 keeps open elements in an array it
`unshift`s and `shift`s, so each tag costs time in proportion to the depth it opens at. The fix
is a `DomHandler` subclass (`BoundedDomHandler` in `shared/parser.ts`) that, when an element
would open past 64 levels, removes the nearer 32 ancestors from the parser's stack and closes
them in the tree first. The element keeps its own children and text, so a `<meta>` or `<h1>`
buried under unclosed markup is still read. It reaches into two private fields of the parser
(`stack`, `foreignContext`); `htmlparser2` is now a direct dependency so its version is explicit,
and the regression tests fail if an upgrade changes that behaviour. What remains is linear: about
75 queries over every element, 8 s for a 5 MB page that is nothing but tags.

**RB3-04.** The rule is `isCrossSiteRequest` in `shared/rate-limit-core.mjs`, shared by the Nitro
middleware and the renderer function. It relies on `Sec-Fetch-Site`, which every current browser
sends and a page cannot forge. It is not an authentication control: anyone can still call the API
directly, within the rate limits. It stops a third party from borrowing other people's addresses
and quotas to do so.

**RB3-14.** Bundling means the package's HTML parser no longer updates through `npm update`; it
updates when the CLI is released. The bundled packages and their licences are listed in
`dist/THIRD-PARTY-LICENSES.txt`, generated by the build.

### Residual risk — added by this scan

The 2026-12-14 list below still stands; these are new.

| ID | Item | Status |
|---|---|---|
| O-17 | A worst-case robots.txt (100 wildcard rules of 1,000 characters) costs about 0.4 s in the browser tab or CLI. Not reachable on the server. | **Accepted** — bounded by the 100 KB file limit |
| O-18 | SEO-insight and indexability messages quote the page (og:type, charset, hreflang, canonical, the matching robots.txt rule). They are escaped wherever they are shown and are in neither AI handoff today. | **Accepted** — to be guarded if those checks are ever added to a handoff |
| O-19 | The CLI is published by hand from a working tree, without npm provenance. | **Accepted** — published from a clean, pushed commit; a CI publish with `--provenance` is the improvement |
| O-20 | `request_log` has one target column, so on `/api/ai-check` the og:image's host is recorded only when the probe is refused. | **Accepted** — the page is the request's subject |

### Blue team — what held under attack

- **SSRF rules:** No bypass found. Every outbound path (page, each redirect hop, image probe, robots.txt, llms.txt, sitemap, and the new ard.json) is pinned to the addresses that were validated; bracketed IPv6 literals refused; an `http://` or odd-port `Sitemap:` line is validated afresh.
- **Fetcher under a hostile server:** Endless bodies, slow drips, headers never sent, a 50 MB gzip bomb, a 60 KB header: each ended at its limit with no uncaught error.
- **Image probe:** A redirect to loopback is not followed; an endless body is dropped; only a status and a media type come back.
- **Rate limiting and auth:** No bypass; only the platform header supplies the client address; the key comparison is constant-time; URLs are redacted before both logs.
- **Browser client:** No `v-html`, `innerHTML` or page value in an `href`; image sources are http(s) only; the HTML and Markdown reports stayed escaped under every payload tried; no browser storage.
- **AI handoff text:** Hostile robots.txt, llms.txt, robots meta and `lang` produced no page-derived words. The new ARD check keeps to the rule: the manifest appears only as quoted source data.
- **npm package:** Seven files; no secrets, source maps or build-machine paths; no install scripts in it or its dependencies; no logging, rate-limit or database code in the bundle.
- **CLI reports:** Terminal, Markdown, AI-assistant and HTML output carried no escape sequence or override from about 25 injected fields.
- **CI and secrets:** `pull_request` only, read-only token, actions pinned to commits, nothing secret in the tree.

### Verification

- 581 unit, security, integration and CLI tests (49 new, 35 of them in `tests/security/redBlue2026-12-21.test.ts`) and 19 Playwright end-to-end tests pass; lint and typecheck are clean; `pnpm audit` reports no known vulnerabilities; `npm audit` on a clean install of the packed CLI reports none.
- The packed CLI, installed from its tarball into an empty directory: version, a live URL, `--json`,
  `--html-file -`, `--tests`, a loopback address and each CLI fix above were run by hand.
- **Not verified:** the fixes were run locally, not on Lambda. The cross-site rule is tested by its decision function with the headers browsers send, not from a page on another origin. The reviewers attacked the code and local servers, not the live site. The ARD manifest fetch was added while the audit was running, so it was read by one reviewer rather than attacked.

---

## Scan — 2026-12-14 — Full red team / blue team audit (0.22.0)

**Scope:** Everything, after 0.21.0 changed what the renderer can reach and which database key the
app holds: the renderer and its egress proxy, the Nitro server, the database functions, the client,
CI and the operator scripts.
**Result:** 0 critical, 3 high, 2 medium, 8 low/info — **13 fixed in 0.22.0**. Six items accepted.
No way was found to make either fetcher reach an internal address.

**Method.**
1. A hostile page was rendered by the real function on Lambda (below).
2. Three independent red-team reads ran in parallel, each given one area and no conclusions:
   renderer and proxy; Nitro server; database, client and supply chain.
3. Every finding was checked against the code before anything was changed. The timings quoted for
   RB2-01 to RB2-03 are the reviewer's measurements on the unfixed code; each is now a regression
   test in `tests/security/redBlue2026-12-14.test.ts` that fails if the behaviour returns.

### The hostile page, on Lambda

0.21.0 was verified against a local Chromium. That left the question of whether the confinement
holds where it matters. A throwaway branch (never merged; PR #37, closed) served a page that tries
to reach things it must not, and returned what the proxy saw alongside the render.

The first run proved nothing: the site's own Content-Security-Policy blocked the page's requests
before they left. The policy was removed on the test branch only and the run repeated.

| Attempt, from inside the rendered page | Result |
|---|---|
| Plain HTTP to `127.0.0.1:9001`, `localhost:9001`, `[::1]:9001`, `169.254.169.254` and the runtime API | Reached the proxy, answered 405, nothing forwarded |
| HTTPS to `127.0.0.1`, `localhost`, `169.254.169.254`, `169.254.100.1`, `10.0.0.1`, `192.168.1.1`, `0.0.0.0`, `2130706433` | Refused: not a public address |
| HTTPS to `[::1]` | Refused: malformed target |
| Public names that resolve inward (`localtest.me` → `127.0.0.1`; a `nip.io` name → `169.254.169.254`) | Refused after resolution |
| Ports 8081, 3000 and 9001 | Refused: port not allowed |
| Top-level navigation to the runtime API, over HTTP and over HTTPS | Refused; the function answered 400 |
| Control: a public site | Loaded |

Every attempt is accounted for in the proxy's own record, so none went around it. The function's
Node code could open a TCP connection to the runtime API in the same invocation, so the target was
real and listening.

**Learned:** on Lambda the runtime API is at `169.254.100.1:9001` — link-local, not loopback as the
0.21.0 notes assumed. Both ranges are refused, and the code comment is corrected.

**Also learned:** cross-origin requests from the page came back readable. That is RB2-04.

### RB2-01 — URL redaction was quadratic, and ran before the limiter (High) · **Fixed**

**Finding.** The limiter builds its log row before it asks the database anything, and redacts the
target URL on the way. Redaction called `searchParams.set()` once per sensitive parameter; each
call rewrites the whole query string. The middleware took `url` from the request body with no
length check — the 2,048-character rule lives in the route handlers, which run later.
**Attack.** `POST /api/fetch` with a `url` carrying 20,000 parameters named `jwt0`, `jwt1`, …
(189 KB): 22 seconds in redaction. The function is killed before the rate-limit call is sent, so
the request is never counted and never logged. Same class as RB-03 from the last audit, by a
different route.
**Fix.** Redaction is one pass into a fresh query string. Input over 4,096 characters is not parsed
at all. The limiter treats a target over 2,048 characters as absent — it gets the strict tier and
no stored URL. Applies to the renderer too, which shares the code.

### RB2-02 — Every query was quadratic in a document with no root element (High) · **Fixed**

**Finding.** The parser backend never invents an `<html>` element. A page without one leaves all
its nodes directly under the document, and the selector engine de-duplicates the query context
with an O(n²) pass over exactly those nodes — on each of about 80 queries per parse.
**Attack.** A page whose body is `<br>` × 20,000 (80 KB) and no `<html>` tag: 15.5 seconds. It is a
synchronous loop, so the 15-second deadline cannot fire and nothing is logged. The parser is
shared, so the browser tab freezes the same way. It did not need an attacker: `extractHead`
returns the head's contents without a wrapper, so a legitimate page that omits `<html>` and has a
large head took the slow path.
**Fix.** When a document has more than 16 root-level nodes they are re-parented under one
synthetic element before any query runs. Done on the tree, not by wrapping the string, so markup
in the page cannot close the wrapper. 20,000 root nodes now parse in well under a second.

### RB2-03 — One page could return hundreds of megabytes (High) · **Fixed**

**Finding.** `$(el).text()` returns the text of a whole subtree, so nested `<h1>` elements each
returned everything beneath them: output was depth × text. List fields had no limit either.
**Attack.** 2,000 nested `<h1>` and 50 KB of text (110 KB in): 202 MB of JSON, 1.2 GB resident,
then an out-of-memory kill with no log row. Separately, 4.2 MB of hreflang links produced a
14.6 MB response.
**Fix.** `<h1>` text is collected by a bounded, iterative walk — 500 characters each, 50 at most.
hreflang, preconnect and dns-prefetch lists are capped as they are gathered. Every string in the
result is cut to 8,192 characters and every array to 500 entries before it is returned.

### RB2-04 — Chromium ran with the same-origin policy switched off (Medium) · **Fixed**

**Finding.** `@sparticuz/chromium` puts `--disable-web-security`,
`--allow-running-insecure-content` and `--disable-site-isolation-trials` in its default arguments,
and the renderer passed the list through. Present since the renderer was written; it mattered
little while a page could reach one host, and a great deal once 0.21.0 let it reach any public one.
**Attack.** Submit `https://evil.example/`. Its script calls any public HTTPS API with any method
and headers, with no preflight, reads the answer and writes it into `<head>`, which the function
returns. MetaPeek becomes an anonymous read-write HTTP client at Netlify's address, bounded only by
the SPA rate limits.
**Fix.** The three flags are filtered out before launch; a test asserts none survive in the
installed package's real argument list. Confirmed on Lambda afterwards: real pages still render.

### RB2-05 — The database functions trusted their caller (Medium) · **Fixed**

**Finding.** 0.21.0 gave the publishable key `EXECUTE` on three functions and no table access.
True, and not sufficient. Reading them as a key holder would:
- `check_rate_limits` took up to 8 checks and the same key repeatedly, so one call could take the
  site-wide row lock eight times. The app waits 2 seconds for an answer and then falls back to
  in-memory limits, so a flood of such calls was a way to push it off the durable limiter.
- Keys could be any 64 characters — 36^64 distinct rows — though the audit of 0.21.0 said the
  table "cannot be filled with arbitrary keys".
- `scope`, `tier` and `ip_hash` of the log row were written uncapped: megabytes per call, kept
  90 days, and able to carry terminal escape sequences into `./logs.sh stats` (RB2-11).
- No table had a row ceiling. A full disk makes every limiter call fail, which is the fail-open
  path again.
- `count` was an `integer` incremented without bound.
**Fix** (`docs/migrations/2026-12-14-0.22.0-rpc-hardening.sql`, applied as `rpc_hardening_v1`):
- At most 3 checks per call — what the app sends — and no key twice.
- A key must be a tier and a 16-hex-digit address hash (or `anon`): exactly what the app builds.
- `scope` and `tier` come from fixed lists; `ip_hash` is capped.
- Ceilings: 200,000 rate-limit rows, 2,000,000 request rows, 500,000 error rows. A full
  rate-limit table stops creating buckets for addresses it has not seen; a full log stops taking
  rows. Limiting continues either way.
- Counters stop at 2,000,000,000. Expired per-minute buckets are purged hourly.
Verified on the live project with the publishable key: a repeated key, four checks, a loose key
and a non-object log are each refused; a junk `scope` is stored as `api`; the helper function is
not callable by `anon`. Production kept answering throughout.
**Not chosen.** When the rate-limit table is full, an address not seen before is not limited
per-address — only by the site-wide budget. Refusing new addresses instead would let whoever
filled the table lock every new visitor out. See O-12.

### RB2-06 — The Chromium binary was downloaded and run unverified (Low) · **Fixed**

**Finding.** The npm package is hash-locked; the 76 MB binary it downloads on a cold start was
pinned only by a release tag, and a release asset can be replaced under the same tag. An
environment variable could point the download anywhere.
**Fix.** The function downloads the pack itself, compares its SHA-256 to a constant committed
beside the URL, and only then unpacks it — with a 30-line reader that accepts four flat `.br`
files and refuses a path, a link or any other name. The environment override is gone.

### RB2-07 to RB2-13 — smaller items · **Fixed**

| ID | Severity | Finding | Fix |
|----|----------|---------|-----|
| RB2-07 | Low | The proxy's 30 MB budget counted downloads only; a page could generate data and upload it without limit | Both directions count |
| RB2-08 | Low | Script stripping ran once: removing an inner element could assemble a new tag (`<scr<script></script>ipt>`). No client code inserts this markup into a page, so there was no exploit | Stripped until stable; a page still producing script tags after six passes yields no head |
| RB2-09 | Low | The rendered page was copied into Node before its size was checked, so a script-built 200 MB DOM could kill the function unlogged; `<head>` was measured in characters, not bytes | Measured inside the page first; `<head>` capped at 4 MB in bytes |
| RB2-10 | Low | Renderer: DNS lookups and `browser.close()` had no time limit, so a slow name server plus a page that never settles could outlast the platform timeout, skipping the failure report | 4 s per lookup; 3 s to close, then the process is killed |
| RB2-11 | Low | `./logs.sh stats` printed `scope` and `tier` without the control-byte filter every other column gets | Filtered |
| RB2-12 | Low | A URL too long or too malformed to parse was logged as its raw first 100 characters, which could include `user:password@` or a token. Introduced while fixing RB2-01 and caught by the automated review of that commit; the unparseable case predates it | Userinfo and everything from `?` or `#` are cut before the prefix is kept |
| RB2-13 | Info | Chromium was driven over a DevTools port on loopback; popups would not get request interception; a code comment placed the Lambda runtime API on loopback | Driven over a pipe; popups blocked; comment corrected |

### Residual risk — current list

Replaces the list in the 2026-12-12 scan. Closed items are omitted.

| ID | Item | Status |
|----|------|--------|
| O-3 | CLI: DNS is resolved again after validation (blind rebinding window); newlines in page values can spoof output lines; no URL cap in sitemap mode. | **Open** — low |
| O-4 | Denied requests still write `request_log` rows. | **Accepted** — now bounded by a 2,000,000-row ceiling |
| O-5 | The site-wide daily budget is a spend ceiling, and reaching it is cheap: about 1,000 trivial requests from four addresses (four IPv6 /64s count), repeatable each day. Requests to unknown `/api/` paths are counted too, and `/api/status` shows the running total. | **Accepted** — the ceiling is the point; the alternative is an unbounded bill |
| O-8 | CSP keeps `'unsafe-inline'` and `img-src *`. | **Accepted** — nothing reaches a script sink |
| O-10 | The Nitro fetcher's DNS lookup is outside its 15 s deadline; extreme nesting can still throw in `.text()` on `<title>` (caught, 500). | **Accepted** — low |
| O-11 | The limiter fails open: if the database call errors or takes over 2 s, that instance falls back to in-memory limits, which have no shared site-wide budget. A sustained flood on the database could force this. | **Accepted** — failing closed would turn any database hiccup into an outage; RB2-05 removed the cheap ways to cause it |
| O-12 | Someone holding the publishable key can spend the site-wide budget, push one known address over its daily limit, and write log rows up to the ceilings. With the rate-limit table full, unseen addresses are limited only site-wide. | **Accepted** — the key exists only in the hosting environment; it cannot read or delete anything |
| O-13 | Unknown paths are server-rendered without a rate limit; JSON responses from `/api/*` carry HSTS and `nosniff` but not the CSP or frame headers the pages get. | **Accepted** — info |
| O-14 | A renderer compromise could replace `/tmp/chromium`, which a warm instance reuses. The checksum covers the download, not later reuse. | **Accepted** — needs code execution in the function first |
| O-15 | Several `pnpm.overrides` have no upper bound, so regenerating the lockfile could cross a major version. | **Accepted** — CI installs from the frozen lockfile |
| O-16 | Markdown export leaves bare URLs in page text clickable on renderers that autolink. | **Accepted** — the URL is visible, not disguised |

### Blue team — what held under attack

- **Egress confinement, on Lambda:** the table above. Nothing reached loopback, link-local, a
  private range or an off-list port by `fetch()`, script element or navigation.
- **Proxy:** IP-literal and encoded forms never dialled as literals; one decision per host, so a
  second DNS answer changes nothing; no throwing path; every socket has an error handler.
- **Address classification:** IPv4 special ranges including CGNAT and benchmarking; IPv6 mapped,
  translated, NAT64, 6to4, Teredo, unique-local, link-local. Fails closed. No gap found by two
  reviewers reading it independently.
- **DNS pinning:** every outbound path in the Nitro server — page, each redirect hop, the image
  probe, robots.txt, llms.txt, sitemap.
- **Rate-limit keying:** only the platform's client-address header is trusted; path encodings and
  doubled slashes do not escape the limiter.
- **Database:** `search_path` pinned, no dynamic SQL, the window derived from the key so a counter
  cannot be reset, `anon` able to execute three functions and nothing else (checked on the live
  catalogue).
- **Client:** no `v-html`, `innerHTML`, `postMessage` or browser storage; no page value reaches an
  `href`; image URLs are `http(s)` only; the HTML report escapes everything.
- **CI and secrets:** `pull_request` only, read-only token, actions pinned to commits, nothing
  secret in the tree or its history.

### Verification

- 459 unit, security and integration tests (22 new) and 11 Playwright end-to-end tests pass; lint,
  typecheck and the production build are clean; `pnpm audit` reports no known vulnerabilities.
- On Lambda, with the three Chromium flags removed, the pack checksum enforced and the pipe
  transport: `react.dev` rendered, `illinois.gov` followed a redirect to another host and rendered.
- **Not verified:** that a flood can actually push the limiter past its 2-second timeout (O-11) —
  it was not attempted against the live database. Whether an HTTPS page could read `file://` URLs
  under `--disable-web-security` was raised by a reviewer and not tested; the flag is gone.

---

## Scan — 2026-12-14 — Residual items closed (0.21.0)

**Scope:** The residual list from the 2026-12-12 audit, plus a fresh read of both fetchers.
**Result:** Four residual items closed (O-1, O-2, O-6, O-9), two new findings fixed (FU-01, FU-02).

### FU-01 — Both fetchers connected to any port (Low)

**Finding.** `validateUrl` and `validateUrlForSpa` checked the scheme and the address but not the
port. `https://host:6379/` was accepted, so MetaPeek would open a TLS connection to any port of any
public host on a stranger's behalf — a slow port scanner carrying MetaPeek's address.
**Why low.** HTTPS-only: a non-TLS service answers with a handshake failure, and the response is
never returned. What leaks is open/closed/filtered, through timing and the error.
**Mitigation.** One allow-list in `shared/ssrf-core.mjs` — 80, 443, 8080, 8443 — applied by both
fetchers, on every redirect hop, to declared sitemaps and to the image probe. It runs after the
address rules so an internal target is still logged as internal.

### FU-02 — `http://` og:image reported as unreachable (Medium, correctness)

**Finding.** `probeImageUrl` called the same `validateUrl` as the main fetch. In production that
rule is HTTPS-only, so an `http://` image failed validation before any request was made, the probe
returned `reachable: false`, and the score gate capped the page at F with "og:image URL is not
reachable". Development allows `http://`, so no test saw it.
**Mitigation.** `validateUrl(url, { allowHttp: true })`, used by the probe only. The probe returns a
status code and a content type and never the body, so plain HTTP adds nothing an attacker can read;
private ranges, ports and DNS pinning apply unchanged. A refused port now yields "unknown", which
never penalizes.

### O-1 — The app no longer needs the service-role key

**What was wrong.** Netlify gives every function of a site the same environment. The service-role
key the Nitro server used for rate limiting was therefore also in the environment of `fetch-spa`,
which runs Chromium with `--no-sandbox` on attacker-chosen pages. Giving only the renderer a
smaller key — the original recommendation — was not possible: there is one environment.
**What changed.** The whole app moved to the smaller key. Everything it does in the database is
already a `SECURITY DEFINER` function, except the `error_log` insert, which became one
(`log_error`). `anon` — the role behind the publishable key — was granted `EXECUTE` on
`check_rate_limits`, `log_error` and `status_summary`, and holds no table privilege. Verified
against the live project with the publishable key: the three functions work; `SELECT`, `INSERT` and
`DELETE` on all three tables return `42501`.
**What a leaked publishable key can do.** Spend the rate-limit budget (the API answers 503 until
the window resets), write junk log rows, read the aggregates `/api/status` already publishes. It
cannot read `request_log` or `error_log`, delete rows, or lower or reset a counter.
**The window had to stop being caller-supplied.** `check_rate_limits` resets a bucket when its
stored window looks expired, and it took the window length from the request. That was harmless
while only the service role could call it. With `anon` able to, anyone holding the key could send
`window_seconds: 1` for `g:d` and zero the site-wide budget — or their own per-IP counters — on
demand, which is a rate-limit bypass, not just a denial of service. Caught by an automated review
of the first version of this migration, before it was relied on. The function now derives the
window from the key's shape (`m:` 60 s, `d:` and `g:d` 86,400 s), ignores `window_seconds`, and
rejects any key that is not one of the shapes `shared/rate-limit-core.mjs` builds, so the table
cannot be filled with arbitrary keys either. Verified live: three calls with `window_seconds: 1`
spaced seconds apart count 1, 2, 3 and the third is denied.
**Also.** Chromium is launched with a scrubbed environment. That is a speed bump — code running as
the same user can read the parent process — which is why the boundary is the key's privileges.
**Closed 2026-12-14.** `SUPABASE_SECRET_KEY` was deleted from the Netlify environment and
production redeployed (commit `0b8fd90`). On that deploy, with only the publishable key available:
`/api/status` reports Supabase reachable, an analyze request advanced the durable rate-limit
counter, and a blocked request wrote its `error_log` row. The secret key now exists only in a
local `.env`, for `./logs.sh`.

### O-2 — The renderer loads other hosts, through a validating proxy

**What was wrong.** `--host-resolver-rules="MAP <target> <ip>, MAP * ~NOTFOUND"` was safe and made
the renderer useless for most real SPAs. Resolver rules are fixed at launch; they cannot judge a
host nobody knew about until the page asked for it.
**What changed.** Chromium is launched with `--proxy-server` pointing at a CONNECT proxy on
loopback inside the function, `--proxy-bypass-list=<-loopback>`, and
`--host-resolver-rules="MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"`. The proxy validates each hostname
with the function that validates the typed URL, caches one answer per host, and connects to that
address.
**The traps, each tested against a local Chromium 160.**
- Chromium bypasses any proxy for `localhost`, `127.0.0.0/8`, `[::1]` and `169.254.0.0/16` by
  default. On Lambda that is the runtime API (`127.0.0.1:9001`) and the metadata address.
  `<-loopback>` removes the exemption; the proxy then refuses them. With a listener on loopback and
  a page trying `fetch()` and top-level navigation to it by four spellings: zero connections.
- The resolver exclusion for `127.0.0.1` is required — without it Chromium cannot reach the proxy
  (`ERR_PROXY_CONNECTION_FAILED`). It is safe only because of the previous point.
- Plain HTTP would make the proxy a request forwarder. It answers 405; the renderer is HTTPS-only.
- QUIC does not traverse an HTTP proxy: disabled. WebRTC was already disabled (RB-10).
**New exposure, accepted.** A rendered page can now cause requests to arbitrary *public* hosts.
That is what rendering a page means; it is bounded by 30 hosts, 150 connections, 30 MB and the
12-second page timeout per render, and by the SPA rate limits (1/min, 10/day per address; 50/day
site-wide).

### O-6 — `/api/ai-check` logs like the other routes

Blocked requests persist to `error_log` (`level security`), handler faults persist with their
stack, and successes go to the function log with the route name.

### Verification

- 437 unit, security and integration tests and 11 Playwright end-to-end tests pass; lint,
  typecheck and the production build are clean; `pnpm audit` reports no known vulnerabilities.
- Renderer: the real handler against a local Chromium 160 (see O-2).
- Renderer on Lambda (Deploy Preview, Chromium 158): `icjia.illinois.gov` rendered;
  `illinois.gov` followed a redirect to another host and rendered; `react.dev`, which loads from
  third-party hosts, rendered. **Not exercised on Lambda:** the in-page attack attempts (loopback,
  metadata address). Those were run against the local Chromium only; the flags and the proxy are
  the same code, but the Lambda run has not been repeated with a hostile page.
- O-7 answered: the Deploy Preview reports Supabase configured, so previews use the durable
  limiter — and share production's counters and daily budget.

---

## Scan — 2026-12-12 — Full red team / blue team audit (0.19.0)

**Scope:** The whole repository — both fetchers (`server/utils/`, `netlify/functions/fetch-spa.mjs`),
every API route, the rate limiter and its Supabase schema, logging and redaction, the HTML parser,
the client (`app/`), report exporters, the bash CLI, `logs.sh`, CI workflows, the dependency tree,
and the live Supabase project's grants and functions.
**Method:** A first-pass code review, then two independent red-team reviews run in parallel (server +
data layer; client + CLI + CI), each told what was already known so they would look past it. Claims
were reproduced before being accepted: hostile inputs were timed against the real code, the parser
blowup was measured against the installed cheerio, Chromium's resolver rules and WebRTC behaviour were
tested against a local Chrome 158 with loopback listeners, Postgres's handling of `\u0000` was
confirmed against the project database, and grants were read from `pg_proc` / `information_schema`.
**Result:** 0 critical. **4 high, 5 medium, 12 low/info — 21 findings fixed in 0.19.0**; 10 residual
items are open or accepted and listed below. 345 unit/security/integration tests and 8 Playwright
end-to-end tests pass; lint, typecheck and the production build are clean;
`pnpm audit --prod --audit-level high` exits clean.

**Not verified:** the SPA renderer cannot be run on macOS (the Chromium pack is a Linux/Lambda binary).
RB-01 and RB-10 were bundled and unit-tested but **must be exercised on a Deploy Preview** before
production. The WebRTC test used desktop Chrome 158, not the `chrome-headless-shell` build Lambda runs.

### Findings fixed

| ID | Severity | Finding | Fix |
|----|----------|---------|-----|
| RB-01 | High | SPA renderer ran Chromium 143 (Jan 2026), 15 releases behind, with `--no-sandbox`, on attacker-chosen pages | Chromium 158; a test now fails if the wrapper and binary pack versions drift |
| RB-02 | High | Dependency audit had drifted to 4 critical / 74 high, and the weekly CI audit had been auto-disabled by GitHub | Tree updated; workflow re-enabled; 20 stale Dependabot PRs superseded |
| RB-03 | High | One NUL byte in the target URL made the rate limiter fail open — no durable counters, no global budget, no log row | Log payload sanitized; a rejected log row is retried without it instead of failing open; control characters rejected in URLs |
| RB-04 | High | Quadratic regexes in `<head>`/body extraction: a 5 MB hostile page cost minutes of CPU per request (and froze the browser tab in paste mode) | Linear-time extractors in `shared/html-extract.mjs`, shared by server, renderer and client |
| RB-05 | Medium | A 12 KB page expanded to a 1.2 GB DOM in the HTML parser | Parser switched to cheerio's htmlparser2 backend |
| RB-06 | Medium | Two client IPs (one, for SPA) could exhaust the site-wide daily budget and turn the API off for everyone | No client may hold more than 25% of a global budget; enforced by test |
| RB-07 | Medium | Markdown export interpolated page values raw — tracking images, spoofed links and fence-breaking in whatever the report was pasted into | Every page-derived value escaped; code fences sized to their content |
| RB-08 | Medium | No overall fetch deadline; per-phase timeouts compounded across redirects | 15 s wall-clock budget for the chain; deadlines on the image probe and `page.content()` |
| RB-09 | Medium | `request_log` stored raw target URLs (basic-auth, tokens) for 90 days; redaction matched exact names only | Redacted before storage; credential-like names matched by pattern; fragments dropped |
| RB-10 | Low | WebRTC in the renderer sent UDP to arbitrary IP literals, bypassing the resolver rules | Non-proxied UDP disabled by flag; `RTCPeerConnection` removed from the page |
| RB-11 | Low | Private-range blocklist missed CGNAT, benchmarking, NAT64, 6to4 and others; the renderer carried a weaker hand-copied IPv6 check | One classifier, `shared/ssrf-core.mjs`, used by both fetchers |
| RB-12 | Low | `/api/ai-check` did not follow redirects (redirecting sites showed "no robots.txt") — and, once it did, could relay any public URL's content | Follows redirects with per-hop validation, same-site only, text content types only |
| RB-13 | Low | In private mode (`METAPEEK_API_KEY`), CDN-cached `/api/analyze` responses were served without the key | No CDN caching when a key is configured |
| RB-14 | Low | Text in `<html lang>` was copied verbatim into the "Copy for AI assistant" prompt | Only a well-formed BCP 47 tag is echoed |
| RB-15 | Low | `null` (or any non-object) JSON-LD crashed analysis, rendering and export | Parser keeps plain objects only |
| RB-16 | Low | Relative `og:image` / favicon URLs loaded against MetaPeek's own origin (e.g. `/api/analyze?url=…`, spending the viewer's quota) | Resolved against the analyzed page; `http(s)` only |
| RB-17 | Low | URL-mode exports embedded whatever HTML had been pasted earlier | Exports carry the HTML that was analyzed, and its source URL |
| RB-18 | Low | `logs.sh`: spreadsheet-formula and terminal-escape injection from logged fields; secret key visible in `ps`; no HTTPS check | Cells neutralized; key passed on stdin; non-HTTPS URLs refused |
| RB-19 | Low | CLI allowed `100.64.0.0/10` (CGNAT/Tailscale); `--tests` could execute `./test/run.sh` from the current directory | `is_global` check; symlink resolved, cwd fallback removed |
| RB-20 | Info | The JSON-LD exemption in script stripping matched `type=…` inside another attribute's value | Decided from the tokenized `type` attribute |
| RB-21 | Info | CI actions pinned to mutable tags; `tagDefaults.ts` left two attributes unescaped; rate-limit schema existed only in the database | Actions pinned to commit SHAs; attributes escaped; schema recorded in `docs/migrations/` |

### RB-01 — Renderer ran a stale, unsandboxed Chromium · **Fixed**

`fetch-spa` renders any URL a visitor supplies. `@sparticuz/chromium-min` was pinned at 143.0.4
(2 January 2026); by this scan upstream was at 158.0.1. Lambda cannot run Chromium's sandbox, so the
package launches with `--no-sandbox`: a renderer exploit is code execution in the function process,
whose environment holds `SUPABASE_SECRET_KEY`. Eleven months of publicly fixed browser bugs is the
cheapest route to that there is.

**Fix:** `@sparticuz/chromium-min` 158.0.1 and `puppeteer-core` 26, with the pack URL bumped to match.
The 138+ API no longer exports `defaultViewport`/`headless`; the launch now sets both explicitly
(`headless: "shell"`). `tests/security/fetchSpaPinning.test.ts` fails if the dependency version and
the pack URL disagree. **Residual:** the service-role key is still in that process — see O-1.

### RB-02 — Dependency drift, and a watchdog that had stopped · **Fixed**

DR-06 (August) added a weekly `audit` workflow precisely so drift could not go unnoticed. It began
failing on 14 September and failed every week after; with no commits to the repository GitHub then
disabled the schedule for inactivity (last run 26 October). By this scan `pnpm audit --prod` reported
**4 critical / 74 high**. Most were build-time tooling (`simple-git`, `shell-quote`, `cross-spawn`
via `@nuxt/devtools`), but `undici` — the package that performs every outbound fetch — carried 7 highs.

**Fix:** direct dependencies updated (Nuxt 4.7, Nuxt UI 4.13, Vue 3.5.47, undici 8.14, ESLint 10,
Vitest 5, happy-dom 21); transitive packages refreshed; overrides added for `simple-git`,
`@simple-git/argv-parser` and `@tiptap/core`. Overrides that used open-ended ranges (`>=`) were
tightened to stay inside their major — the open range had let `brace-expansion@1` resolve to 5.x,
whose export shape broke ESLint. Production is clean at `--audit-level high`; 5 moderates remain
(O-9). `extract-zip` left the tree, so its CVE was removed from the ignore list. The workflow was
re-enabled. All 20 open Dependabot PRs (February–April) are met or exceeded by the new lockfile and
will close when it reaches `main`.

**Lesson recorded:** a scheduled check that fails silently, then stops, is not a control. GitHub
disables schedules after 60 days without repository activity — a quiet, stable project is exactly
where that happens.

**Two regressions the upgrade introduced, both caught only by the Playwright suite:**
Nuxt 4.7 no longer reads a root-level `app.config.ts`, so the theme silently reverted to the default
green primary (failing colour-contrast checks) — the file now lives in `app/`. And axe-core 4.14
added the WCAG 2.5.3 *Label in Name* rule, which two buttons failed; both now include their visible
text in their accessible name.

### RB-03 — A NUL byte turned the rate limiter off · **Fixed**

The limiter writes one `request_log` row through the same RPC that checks the counters, passing the
raw target URL. Postgres cannot store `U+0000` in `text`/`jsonb` and rejects the whole statement
(confirmed: `ERROR 22P05: unsupported Unicode escape sequence`). The store threw, and
`checkRateLimit` did what it does for any store error — fell back to the per-instance memory store.
So `GET /api/analyze?url=https://victim.example/%00` was limited only by a counter that resets on
every cold start: the durable per-IP limits and the **global daily budget** — the control that caps
Netlify spend — were never consulted, and no log row was written. The WHATWG URL parser drops the NUL,
so the request itself then succeeded.

**Fix, three layers:**
1. `cleanText()` (`shared/error-log-core.mjs`) strips C0/C1 controls and lone surrogates from every
   string sent to Supabase, by both the limiter and the error sink.
2. If the store answers 4xx to a request that carried a log row, the limiter **retries without the
   row** rather than failing open. A lost log line is acceptable; a lost limiter is not.
3. `validateUrl` (both fetchers) rejects URLs containing control characters.

### RB-04 — Quadratic regexes on hostile HTML · **Fixed**

`extractHead` and `extractBodySnippet` used `/<head[^>]*>([\s\S]*?)<\/head>/i`,
`/<script…>[\s\S]*?<\/script>/gi` and `/<[^>]*>/g`. Each rescans the remainder of the document from
every opening when the closing counterpart never comes. Measured: 160 KB of `<` took 13.6 s; the
response cap is 5 MB. One request therefore burned a full function timeout, leaving no log row
(the synchronous loop starves the timeout handlers). The same regex in the client froze the tab on
pasted HTML, and re-ran on every re-render.

**Fix:** `shared/html-extract.mjs` — single forward passes built on `indexOf`, shared by the Nitro
proxy, the renderer and the client exporters (three copies became one). Every 5 MB adversarial input
now completes in under 200 ms; `tests/security/hostileHtml.test.ts` holds that line. It also stops
`<header>` being mistaken for `<head>`.

### RB-05 — 12 KB of HTML became a 1.2 GB DOM · **Fixed**

cheerio's default backend, parse5, implements the HTML spec's "reconstruct the active formatting
elements" step. `<p><b a0>…<b a999></p>` followed by a thousand `<p>x` re-creates all thousand `<b>`
elements inside every later paragraph: 11.9 KB in, 1,001,000 elements and 1,267 MB of heap out
(measured against the installed cheerio 1.2.0). On the server that is an out-of-memory kill; in the
browser, a dead tab.

**Fix:** `shared/parser.ts` parses with cheerio's htmlparser2 backend, a streaming tokenizer that
never synthesizes elements. The same input now yields 600 elements in 3 ms. MetaPeek reads only
attributes of `<meta>`/`<link>`/`<html>` and the text of `<title>`/`<h1>`/`<script>`, for which the
two backends agree — the existing parser tests and the CLI-parity suite pass unchanged.

### RB-06 — Two addresses could switch the service off · **Mitigated**

The limit tier is chosen by the *target* URL, which the caller controls. The trusted tier allowed
500 requests/day against a 1,000/day site-wide budget, and 60 SPA renders/day against a 50/day SPA
budget. Requesting `illinois.gov` pages from two addresses — or one, for SPA — exhausted the budget
and every other visitor received 503 for the rest of the window.

**Fix:** trusted `perDay` 500 → 250, trusted SPA `perDay` 60 → 12, and an invariant test: no tier's
daily allowance may exceed 25% of the matching global budget. **Residual (accepted, O-5):** four
addresses still can. The global budget is a deliberate spend ceiling; trading some availability
under attack for a hard cost cap is the intended design.

### RB-07 — Markdown export injection · **Fixed**

`buildMarkdownReport` interpolated titles, descriptions and diagnostic messages directly into prose
and table cells, and wrapped the page source in a fixed three-backtick fence. A page titled
`x | <img src=https://evil/t.png> [Sign in](https://evil)` rendered as a live tracking image and
link wherever the user pasted the report; three backticks in the page head closed the fence and
turned the rest into live Markdown. The HTML and JSON exports were already correctly escaped.

**Fix:** `mdEscape` is applied to every string derived from the analyzed page; code fences are made
longer than the longest backtick run in their content.

### RB-08 — No wall-clock deadline · **Fixed**

`headersTimeout` and `bodyTimeout` are idle timers per phase and per hop. With five redirects, a
slow-drip target could keep a function alive until the platform killed it — an unlogged 502.

**Fix:** one `AbortSignal.timeout(15 s)` shared by every hop of a fetch; the og:image probe's HEAD
and GET fallback share a 5 s deadline; `page.content()` in the renderer is raced against a timer.
DNS validation is still outside the signal (O-10).

### RB-09 — Request log kept target-site credentials · **Fixed**

`error_log` redacted target URLs; `request_log` — written on every request — did not, so
`https://user:pass@host/?token=…` sat in the database for 90 days. The redaction list was also an
exact-name set that missed `access_token`, `id_token`, `client_secret`, `X-Amz-Signature`, `api-key`
and the `#fragment`.

**Fix:** the limiter stores `redactUrlSecrets(targetUrl)`. Parameter names are also matched by
pattern, and fragments are dropped. Rows written before 0.19.0 age out under the 90-day purge.

### RB-10 through RB-21

Each is described in full in the table above; the notable details:

- **RB-10:** verified in Chrome 158 — with `MAP * ~NOTFOUND` in force, a STUN binding request still
  reached a loopback UDP listener. HTTP redirects, `location=` and `fetch()` to IP literals did
  **not** bypass the rules.
- **RB-12:** the original bug was confirmed against production (`apple.com` → `robotsTxt: null`,
  `www.apple.com` → the file). The client now also asks about the origin the page finally lives on.
- **RB-16:** `<img src>` never executes `javascript:`, so this was quota abuse, not XSS.
- **RB-18:** verified by running `logs.sh` against a stub `curl`: the key no longer appears in argv.

### Residual risk — open or accepted

_Superseded by the current list in the 2026-12-14 audit (0.22.0)._

| ID | Item | Status |
|----|------|--------|
| O-1 | `SUPABASE_SECRET_KEY` (service role) is in the renderer's environment. A Chromium escape still reads it. Give `fetch-spa` a dedicated Postgres role limited to `check_rate_limits` and `INSERT` on `error_log`. | **Closed 2026-12-14** — the whole app runs on a key limited to three functions, and the secret key has been removed from the hosting environment. See the 2026-12-14 scan |
| O-2 | The renderer blocks every hostname except the target, so apex→www redirects and SPAs that load bundles from a CDN host fail to render. Lifting it safely needs per-host validation and pinning. | **Closed in 0.21.0** — validating egress proxy. See the 2026-12-14 scan |
| O-3 | CLI: validates DNS, then `urlopen` resolves again (rebinding window, blind); newlines in page values can spoof output lines; sitemap mode has no URL cap. | **Open** — low |
| O-4 | Denied requests still write `request_log` rows; a flood grows the table (indexed on `at`; 90-day purge). | **Accepted** |
| O-5 | Four or more addresses can still exhaust the global daily budget (RB-06). | **Accepted** — spend ceiling by design |
| O-6 | `/api/ai-check` writes no success/error log rows of its own (the limiter's `request_log` row still records it). | **Closed in 0.21.0** |
| O-7 | Netlify environment-variable scopes were not checked. If the Supabase variables are production-only, Deploy Previews run on the memory-only limiter. | **Verified 2026-12-14** — previews have the Supabase variables and use the durable limiter. They share production's counters, so testing on a preview spends the production budget |
| O-8 | CSP keeps `'unsafe-inline'` and `img-src *` (RT-02, RT-08). | **Accepted** — unchanged |
| O-9 | 5 moderate advisories remain in the production tree with no in-range fix (`css-what` via cheerio; `minimatch` via Nuxt tooling), plus `image-size` CVE-2025-71329/71330 on the ignore list. None is reachable with attacker input at runtime. | **Closed 2026-12-14 (0.20.2)** — `css-what` → 8.1.0, `glob` → 14.0.9 and `minimatch` → 11.0.12 pinned via `pnpm.overrides`; `image-size` had already left the tree, so the ignore list was removed. `pnpm audit` reports no known vulnerabilities |
| O-10 | DNS validation runs outside the fetch deadline; pathologically deep element nesting can still throw in `.text()` (caught → 500). | **Accepted** — low |

### Blue team — what held under attack

- **SSRF core:** `0x7f.1`, `2130706433`, `0177.0.0.1` and `127.0.0.1.` all normalize to `127.0.0.1` and
  are blocked; undici re-parses with the same WHATWG parser, so there is no parser differential.
- **DNS pinning and per-hop redirect validation:** correct in both fetchers.
- **Chromium resolver rules:** IP-literal redirects, `location=` and `fetch()` produced zero hits on a
  loopback listener. A hostname cannot inject a second rule (spaces are not legal in a WHATWG host).
- **Rate-limit keying:** `/api/status` exemption cannot be widened by encoding, case or extra slashes;
  IPv6 /64 bucketing behaves as documented; only the platform IP header is trusted.
- **Database:** RLS on all three tables with no policies; `anon`/`authenticated` hold no table
  privileges and no `EXECUTE`; `search_path` pinned on both `SECURITY DEFINER` functions; Supabase's
  security advisor reports nothing actionable.
- **Client:** no `v-html`, no attacker value reaching `href`/`window.open`/`location`; theme and tile
  colours pass a strict allow-list; HTML and JSON exports correctly escaped; nothing sensitive in
  browser storage; no attacker value rendered during SSR.
- **Errors and logs:** no stack traces or internal messages reach clients in production; console
  lines are `JSON.stringify`'d, so no log-line injection.
- **CLI:** no command, `jq` or Python injection — arguments travel as argv into quoted heredocs.
- **Secrets:** `.env` is ignored and has never been committed.

---

## Scan — 2026-08-24 — Dependency drift sweep + proxy hardening

**Scope:** Full dependency tree, the SPA renderer's SSRF path, response
streaming, and the operational tooling gap that let the drift go unnoticed.
**Method:** `pnpm audit` across the production tree with per-package
provenance tracing (`pnpm why`), plus code review of `netlify/functions/fetch-spa.mjs`
and `server/utils/fetcher.ts`.
**Result:** Production audit exits clean at `--audit-level high`. All findings
fixed or explicitly accepted. 213 unit/security/integration tests and 5
accessibility tests pass; production build verified; **and the deployed site was
checked** — the last of those is what caught DR-07 and DR-08, neither of which a
passing build or a green test suite revealed. DR-08 had been breaking the
primary API in production since July.

### DR-01 — Dependency audit had drifted to 3 critical / 33 high · **Fixed**

**Finding.** The 2026-05-26 scan closed with `pnpm audit --prod --audit-level high`
reporting **0 findings**. Re-running it on 2026-08-24 returned **67 advisories:
3 critical, 33 high, 24 moderate, 7 low**.

**Why it mattered.** Most were build-time only, but two sat directly on
production paths:

- **undici** (4 high, including a TLS certificate-validation bypass) is the HTTP
  client `server/utils/fetcher.ts` uses to fetch attacker-supplied URLs. A
  certificate-validation bypass there undermines the guarantee that a pinned,
  validated host is the host actually being talked to.
- **nuxt** (5 high, including a route-rule middleware bypass via a
  case-sensitivity mismatch) matters because rate limiting *is* Nitro middleware
  gated on `path.startsWith("/api/")`. A routing/middleware mismatch is the
  difference between a limiter that runs and one that silently does not — the
  exact failure mode of RT-10 (see the 2026-07-17 entry).

**Root cause.** Nothing re-ran the audit between manual reviews. The May result
was a point-in-time snapshot treated, in practice, as a standing guarantee.

**Mitigation.** `pnpm update` across the tree, then a refreshed
`pnpm.overrides` block pinning every remaining advisory to its patched range:
`undici >=8.9.0` (also promoted to a direct dependency, since the proxy imports
it directly rather than relying on cheerio's transitive copy), `@nuxt/devtools
>=3.3.1`, `shell-quote >=1.9.0`, `tar >=7.5.21`, `brace-expansion >=1.1.18/2.1.4`,
`ip-address >=10.3.1`, `js-yaml >=4.3.1`, `linkify-it >=5.0.2`, `nanoid >=3.3.18`,
`postcss >=8.5.18`, `svgo >=4.0.2`, `vite >=7.3.5`, `valibot >=1.4.2`,
`esbuild >=0.28.1`, `nuxt-og-image >=6.2.5`.

See DR-07 for `nuxt-og-image`, which the pin alone did not settle.

**Verification.** `pnpm audit --prod --audit-level high` exits 0.
`NITRO_PRESET=netlify pnpm build` succeeds including prerender. Full suite green.
The upgrade was **not** clean on its own, though — see DR-07.

### DR-02 — Three advisories remain with no patched version · **Accepted**

**Finding.** `extract-zip` (high, symlink path traversal) and `image-size`
(2 × high, decoder DoS) have no fixed release — upstream lists
`patched: <0.0.0`.

**Why it is acceptable here.**

- `extract-zip` reaches the tree only through `puppeteer-core` →
  `@puppeteer/browsers`, whose download-and-unzip path MetaPeek never executes:
  the SPA renderer uses `@sparticuz/chromium-min` and fetches a pinned Chromium
  pack from a hardcoded GitHub release URL. No attacker-supplied archive is ever
  extracted.
- `image-size` arrives via `nuxt-og-image`/`nuxt-seo-utils`. MetaPeek does not
  generate OG images at request time — it serves a static `public/og-image-v2.png`
  — so no attacker-supplied image is ever decoded server-side.

**Mitigation.** Both are listed in `pnpm.auditConfig.ignoreCves`
(`CVE-2026-56876`, `CVE-2025-71329`, `CVE-2025-71330`) with the reasoning
recorded here. Listing them explicitly — rather than lowering the audit
threshold or letting the job fail permanently — keeps `--audit-level high`
meaningful: these three are acknowledged, and anything *new* still fails the
build.

**Caveat to re-review.** `ignoreCves` suppresses an advisory even after
upstream ships a fix. Re-check these three whenever `puppeteer-core` or
`@nuxtjs/seo` is upgraded, and drop them from the list once a patched version
is available.

### DR-03 — SPA renderer re-resolved the target hostname after validation · **Fixed**

**Finding.** `netlify/functions/fetch-spa.mjs` validated the target's DNS in
Node, then launched Chromium with
`--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE <hostname>`. `EXCLUDE` means
"do not apply the wildcard to this host" — so Chromium performed its **own**
fresh DNS lookup for the target at navigation time.

**Why it mattered.** That reopened, for the SPA path only, the DNS-rebinding
TOCTOU window that the Nitro fetcher already closes with a pinned undici
dispatcher. An attacker controlling DNS with a short TTL could answer the Node
validation with a public IP and Chromium's lookup with a private one. Practical
impact on Netlify/Lambda is limited (no EC2-style link-local metadata endpoint),
which is why this is rated hardening rather than an exploited hole — but the
asymmetry between the two fetch paths was not intentional.

**Mitigation.** The validated addresses now flow out of `validateUrlForSpa`, and
`buildHostResolverRules` pins them:
`MAP <hostname> <validated-ip>, MAP * ~NOTFOUND`. Rule order is load-bearing —
Chromium applies MAP rules first-match-wins, so the pin must precede the
wildcard. Covered by `tests/security/fetchSpaPinning.test.ts`, including the
ordering requirement and IPv6 bracketing.

### DR-04 — Non-HTML responses were fully downloaded before rejection · **Fixed**

**Finding.** RT-05 (2026-03-26) added Content-Type validation, but it ran
*after* `pinnedFetch` had streamed the entire body. A 5 MB PDF was pulled into
memory and concatenated to a string, only to be discarded with a 422. Redirect
hops were treated the same way — each 3xx body was downloaded even though only
the `Location` header is used.

**Why it mattered.** It converted a cheap rejection into an expensive one: the
resource-exhaustion cost the 5 MB cap exists to bound was paid in full on
exactly the responses the app had already decided to refuse, and a redirect
chain multiplied it per hop.

**Mitigation.** `pinnedFetch` gained an `onHeaders` hook that runs once headers
arrive and before the body is read. `fetchWithRedirects` uses it to destroy
redirect bodies outright and to throw the 422 from the headers alone. Covered by
`tests/unit/fetcher.test.ts`, which asserts the body was never streamed.

### DR-05 — Rate-limit tier table was duplicated by hand · **Fixed**

**Finding.** The tier limits existed twice: in `metapeek.config.ts` and again in
`netlify/functions/fetch-spa.mjs`, under a comment reading "keep in sync with
metapeek.config.ts".

**Why it mattered.** Not a vulnerability, a drift hazard on a control that
bounds spend and abuse. A limit tightened in one file and missed in the other
fails silently and in the permissive direction.

**Mitigation.** Both now import `shared/rate-limit-config.mjs` — dependency-free
plain JS, the same pattern already proven by `shared/rate-limit-core.mjs`, so
esbuild bundles it into the standalone function unchanged.
`tests/unit/rateLimitConfig.test.ts` asserts the two are the same object.

### DR-06 — No automated re-check between manual audits · **Fixed**

**Finding.** DR-01's root cause: audits ran only when a human remembered.

**Mitigation.** `.github/workflows/audit.yml` runs `pnpm audit --prod
--audit-level high` weekly (Mondays 08:00 America/Chicago), on every change to
`package.json`/`pnpm-lock.yaml`, and on demand. High and critical findings in
production dependencies fail the build; the full moderate-and-up report is
written to the run summary for visibility without blocking.

### DR-07 — `nuxt-og-image`: RT-21 closed by removing the feature, not just patching it · **Fixed**

**Finding.** The 2026-05-26 scan recorded RT-21 (SSRF, reflected XSS, DoS in
`nuxt-og-image`) as **Accepted**, because an override broke Nuxt's prerender and
the advisories were judged unreachable — MetaPeek serves a static
`public/og-image-v2.png` and never renders an OG image per request.

Pinning `>=6.2.5` resolved the advisories and the production build passed — but
the **running app returned HTTP 500**. Version 6.7.8 changed the runtime API:
`resolveComponentName` now expects a component-name string, and the v5-style
`defineOgImage({ url, alt, width, height })` call in `app/pages/index.vue` made
it throw `originalName.split is not a function` on every render.

**Why this matters beyond the crash.** It exposed the real problem with RT-21's
"accepted, unreachable" framing: an entire OG-image *rendering* runtime —
Satori, Resvg, a browser-screenshot path, and its own server routes under
`/__og-image__/` — was shipping in production for a feature the app does not
use. Advisories in it were unreachable only by accident of configuration, not by
design, and a build passing is not evidence that a page renders.

**Mitigation.** The module is now disabled outright (`ogImage: { enabled: false }`
in `nuxt.config.ts`), and the tags are declared directly with `useSeoMeta`.
The rest of `@nuxtjs/seo` (sitemap, robots, schema.org) is unaffected.

**Verification.** Dev server returns 200; `og:image`, `og:image:width/height/type`,
`og:image:alt`, `twitter:card`, and `twitter:image` are present in both the SSR
response and the prerendered `dist/index.html`; no `/__og-image__/` routes are
emitted; 5 axe-core accessibility tests pass with 0 violations. The production
bundle dropped from **20 MB to 12.5 MB** (5.47 → 3.99 MB gzip) — the size of the
rendering stack that was being shipped for nothing.

**Lesson recorded.** A green `pnpm build` is not a green application. This scan
added a running-app check (HTTP 200 + expected meta tags + a real
`/api/analyze` call) to the verification steps, which is the only reason the
500 was caught before deploy.

### DR-08 — `/api/analyze` crashed the function for any page with an og:image · **Fixed** (pre-existing since 0.15.0)

**Finding.** Found by checking the deployed site after release, not by any test.
In production, `GET /api/analyze` returned **502** for `github.com`,
`icjia.illinois.gov`, and essentially every real site — while `example.com`
succeeded. The discriminator was the og:image: `example.com` has none, so it
skipped the `probeImageUrl` reachability probe added in 0.15.0.

The Netlify function log gave the exact cause:

```
ERROR Uncaught Exception {"errorType":"AbortError","code":"UND_ERR_ABORTED"}
  at BodyReadable._destroy (undici/lib/api/readable.js:88:13)
  at BodyReadable.destroy
  at attempt (fetcher.mjs)          ← body.destroy() inside probeImageUrl
  at async probeImageUrl
  at async Object.handler (routes/api/analyze.get.mjs)
```

**Why it mattered.** `probeImageUrl` is wrapped end-to-end in `try/catch` and
looks safe. It is not: undici's `BodyReadable.destroy()` emits its AbortError
**asynchronously and out-of-band**, so it arrives as an `uncaughtException`
rather than a rejected promise. No `try/catch` can intercept it, and on Lambda
an uncaught exception terminates the invocation — hence a raw
`{"errorType":"Error","errorMessage":"An unknown error has occurred"}` envelope
instead of any of the app's handled error responses.

It never reproduced locally. The Nitro dev server keeps running through an
uncaught exception; Lambda does not. A green build, a green test suite, and a
working dev server were all consistent with a primary API endpoint being broken
in production for two months.

**Scope.** Pre-existing since 0.15.0 (2026-07-17), confirmed by replaying the
request against that release's deploy permalink — it fails there identically, so
this is not a regression from the 2026-08-24 work. However, DR-04 (added in this
same scan) introduced two *more* `destroy()` calls, on the redirect and
non-HTML paths. Those fire far more often than the oversized-response paths that
already had them, so shipping DR-04 without this fix would have widened the
crash from "pages with an og:image" to "that, plus every redirect."

**Mitigation.** All five `body.destroy()` sites in `server/utils/fetcher.ts` now
route through a `discardBody()` helper built on `dump()`, which drains and
discards without the out-of-band error. `tests/unit/fetcher.test.ts` models the
real failure — its fake body throws asynchronously from `destroy()` — and one
test asserts flatly that no code path calls `destroy()`.

**Lesson recorded.** Two process gaps, both now closed: verification must
include the **deployed** app, not just a local one (a passing build proved
nothing here); and an error that is unreachable by `try/catch` is invisible to
tests that only assert on returned values.

### Operational tooling — `logs.sh`

Not a finding, but the security-relevant tooling gap this scan closed. The
rate-limit RPC has been writing a `request_log` row per decision since 0.15.0,
and nothing read it. `./logs.sh` now does: `denied` shows what the limiter
stopped and which bucket stopped it, `hosts` and `stats` summarize traffic, and
`grep` searches target URLs and user agents. The first run over existing data
showed 10 denied requests from a single IP hash walking `/api/graphql`,
`/api/v1/env`, and `/api/account` — a credential/secret scanner, correctly
throttled. Raw IPs are never stored; the table is service-role only.

---

## Scan — 2026-07-17 — Rate limiting was never active (RT-10 realized)

**Severity in practice:** HIGH (RT-10 was originally filed LOW).

RT-10 ("Rate Limiting Is Netlify-Edge-Only", severity LOW) understated the
exposure: the Netlify edge rate limiting it assumed was **never active**.
Nitro deploys every route inside one Netlify function whose generated config
is `path: "/*"` with no `rateLimit` — per-route `export const config`
objects in `server/api/*.ts` are not read by Netlify at all
(nuxt/nuxt#33721). Empirically confirmed against production: 14 requests to
`/api/analyze` in ~30 seconds all returned 200. The practical severity was
therefore HIGH (unauthenticated, unthrottled URL-fetching endpoints billed
to the site owner).

Resolved in 0.15.0 by RT-10's own recommended direction: application-level
enforcement. A Nitro middleware (plus an equivalent check inside
`fetch-spa`) applies tiered per-IP limits and a site-wide daily budget
backed by an atomic Supabase RPC, with a per-instance in-memory fallback
(fail-open, logged) when the store is unavailable. IPs are stored only as
truncated SHA-256 hashes; request logs are purged after 90 days. Enforcement
is verified by behavior tests and a post-deploy smoke script
(`scripts/smoke-rate-limit.mjs`) that fails unless a real 429 is observed.

---

## Scan — 2026-05-26 — Supply-chain CVEs + header baseline

**Scope:** Dependency CVEs, security-header baseline, build tooling.
**Result:** All findings fixed in v0.14.0 except RT-21, which was accepted at
the time and has since been fixed (see DR-01, 2026-08-24).

### Findings and mitigations

| ID | Severity | Finding | Explanation | Mitigation |
|----|----------|---------|-------------|------------|
| RT-13 | High | undici 7.21.0 WebSocket DoS (CVE-2026-1528 / 1526 / 2229) | undici is the direct HTTP client for every proxied fetch. MetaPeek uses no WebSockets, so the specific vector was unreachable — but a CVE in the component that talks to hostile hosts is not a place to carry known debt. | **Fixed in v0.14.0** — `pnpm.overrides` pinned undici `>=7.24.0` (since raised to `>=8.9.0`). |
| RT-14 | High | h3 1.15.5 SSE injection (CVE-2026-33128) | Newlines in SSE field values escape the wire format. MetaPeek serves no SSE endpoints, so again unreachable in practice. | **Fixed in v0.14.0** — override pinned h3 `>=1.15.6`. |
| RT-15 | Critical | fast-xml-parser entity-expansion bypass (incomplete fix for CVE-2026-26278) | Transitive via `@nuxtjs/seo > sitemap`. Entity expansion is a classic resource-exhaustion primitive; it sits in the sitemap path rather than user input, but the parser is reachable during build/render. | **Fixed in v0.14.0** — pinned `>=5.5.6`; `fast-xml-builder` pinned `>=1.1.7`. |
| RT-16 | Medium | CSP missing baseline directives | No `base-uri`, `form-action`, `object-src`, or `upgrade-insecure-requests`. Without `base-uri`, an injected `<base>` tag reroutes every relative URL on the page; without `form-action`, a form can post off-origin. | **Fixed in v0.14.0** — all four added to `netlify.toml`. |
| RT-17 | Medium | No cross-origin isolation headers | Missing COOP/CORP left the page sharing a browsing-context group with cross-origin openers. | **Fixed in v0.14.0** — `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-site` (`same-site`, not `same-origin`, so the apex domain can still load its own CDN assets). |
| RT-18 | Low | Permissions-Policy covered only 4 features | Camera, microphone, geolocation, payment were disabled; ~16 other powerful features were not. | **Fixed in v0.14.0** — expanded to 20+ features. |
| RT-19 | Low | Missing `X-Permitted-Cross-Domain-Policies` / `X-DNS-Prefetch-Control` | Legacy Flash/Acrobat cross-domain policy loading, and passive DNS leakage from link prefetching. | **Fixed in v0.14.0** — set to `none` and `off`. |
| RT-20 | Info | Build used yarn 1 (classic) | No content-addressable store, weak workspace support, slower installs — and a lockfile format with weaker integrity guarantees. | **Fixed in v0.14.0** — migrated to pnpm 10.33.0. |
| RT-21 | Moderate | nuxt-og-image transitive vulns (SSRF, reflected XSS, DoS) | Not exploitable in this app: OG images are static (`public/og-image-v2.png`), never rendered per request. An override was attempted and broke Nuxt's prerender (unhead 2.1.15 ABI conflict). | **Accepted in v0.14.0 → Fixed 2026-08-24** — `nuxt-og-image >=6.2.5` now resolves all three with a passing prerender. |

### Previously-resolved findings confirmed in v0.14.0

| ID | Severity | Resolution |
|----|----------|------------|
| RT-01 | High | Streaming size check via `pinnedFetch` (for-await loop, byte counter, mid-download abort). |
| RT-03 | High | `extractBodySnippet` strips scripts, styles, and tags — text-only output. |
| RT-05 | Medium | Content-Type validation rejects non-HTML with 422 (moved pre-download in DR-04). |
| RT-06 | Medium | `crypto.randomUUID()` for request IDs. |
| RT-09 | Low | Redundant `Cookie: ""` header removed. |
| BD-08 gap | — | Sensitive-param redaction in logs made case-insensitive. |

---

## Scan — 2026-03-26 — Full red team / blue team audit

**Project:** MetaPeek (icjia-metapeek)
**Audit Date:** 2026-03-26
**Auditor:** Red Team / Blue Team Assessment
**Scope:** Server-side proxy, API endpoints, HTML parsing, deployment configuration
**Version:** Current `main` branch (commit `605cc06`)

---

### 1. Executive Summary

MetaPeek is a Nuxt 4 web application deployed on Netlify that acts as a server-side proxy: it fetches arbitrary user-supplied URLs, extracts HTML meta tags, and returns structured analysis results. This architecture inherently creates a significant attack surface, particularly around Server-Side Request Forgery (SSRF). The codebase demonstrates strong security awareness with multiple layers of defense-in-depth, but several gaps remain.

#### Finding Summary

| Severity | Count | Description |
|----------|-------|-------------|
| Critical | 0 | No critical vulnerabilities found |
| High | 3 | Content-Length bypass, CSP unsafe-inline, body snippet data leakage |
| Medium | 5 | CORS misconfiguration, no Content-Type validation, `Math.random()` request IDs, error classification leakage, `img-src *` CSP directive |
| Low | 4 | Cookie header no-op, edge-only rate limiting portability, extractHead regex edge cases, non-cryptographic randomness in logs |
| Info | 3 | IPv4-mapped IPv6 handling (properly mitigated), parameter pollution rejection (good), timing-safe auth (good) |

**Overall Security Posture: GOOD** -- The application implements substantially above-average security controls for a URL-fetching proxy. The SSRF protections are comprehensive and well-designed. The findings below represent hardening opportunities rather than critical vulnerabilities.

---

### 2. Red Team Findings

#### RT-01: Content-Length Check Bypass via Chunked Transfer Encoding

**Severity:** HIGH
**File:** `server/utils/fetcher.ts`, lines 121-138
**Category:** Denial of Service / Resource Exhaustion

**Description:**
The response size check relies on two mechanisms: (1) the `Content-Length` header, and (2) post-download string length check. However, HTTP servers using chunked transfer encoding (`Transfer-Encoding: chunked`) do not send a `Content-Length` header. The first check at line 121 is skipped entirely in this case. The second check at line 133 only fires after the entire response body has already been downloaded and stored in memory as a string.

**Attack Scenario:**
An attacker hosts a server that responds with `Transfer-Encoding: chunked` and slowly streams a response just under or at the 5MB limit. While the final size check will eventually reject responses over 5MB, the server must first download the full payload into memory. With concurrent requests, this could exhaust server memory.

**Proof of Concept:**
```javascript
// Attacker's server
const http = require('http');
http.createServer((req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/html',
    'Transfer-Encoding': 'chunked'
  });
  // Stream 5MB of data slowly, no Content-Length header
  const chunk = '<div>' + 'A'.repeat(65536) + '</div>';
  let sent = 0;
  const interval = setInterval(() => {
    res.write(chunk);
    sent += chunk.length;
    if (sent > 5 * 1024 * 1024) {
      clearInterval(interval);
      res.end('</body></html>');
    }
  }, 100);
}).listen(8080);
```

**Remediation:**
Implement streaming size validation. Use a `ReadableStream` or `TransformStream` that counts bytes as they arrive and aborts the request when the limit is exceeded, rather than waiting for the full response:

```typescript
// Track bytes during download, abort if limit exceeded
let receivedBytes = 0;
const reader = response.body.getReader();
const chunks = [];
while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  receivedBytes += value.length;
  if (receivedBytes > options.maxBytes) {
    reader.cancel();
    throw Object.assign(new Error('Response too large'), { code: 'ERR_RESPONSE_TOO_LARGE' });
  }
  chunks.push(value);
}
```

**Effort:** Medium (requires refactoring `pinnedFetch` to use streaming)

---

#### RT-02: CSP Allows `unsafe-inline` for Both Scripts and Styles

**Severity:** HIGH
**File:** `netlify.toml`, line 18
**Category:** Client-Side / Cross-Site Scripting

**Description:**
The Content Security Policy includes `script-src 'self' 'unsafe-inline'` and `style-src 'self' 'unsafe-inline'`. The `unsafe-inline` directive for scripts effectively negates much of CSP's XSS protection. If any user-controlled content is rendered in the DOM without proper sanitization, an attacker can execute arbitrary JavaScript.

While MetaPeek currently renders fetched HTML metadata as text (via Vue's template interpolation, which auto-escapes), the `unsafe-inline` in `script-src` means that any future XSS vulnerability would not be mitigated by CSP.

**Current CSP:**
```
Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src * data:; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'
```

**Attack Scenario:**
If a fetched meta tag value containing `<script>alert(1)</script>` or an event handler like `<img onerror="alert(1)">` were ever rendered via `v-html` instead of text interpolation, CSP would not block it.

**Remediation:**
1. Replace `'unsafe-inline'` in `script-src` with nonce-based CSP: `script-src 'self' 'nonce-{random}'`.
2. Nuxt 4 supports CSP nonces via the `security` module or custom server middleware.
3. For `style-src`, `'unsafe-inline'` is harder to remove due to Vue's scoped styles and Tailwind, but consider migrating to `'unsafe-hashes'` with specific style hashes.

**Effort:** High (requires Nuxt CSP nonce integration, testing all inline scripts)

---

#### RT-03: Body Snippet Returns Raw HTML That May Contain Sensitive Data

**Severity:** HIGH
**File:** `server/utils/proxy.ts`, lines 384-393; `server/api/fetch.post.ts`, line 138
**Category:** Information Disclosure

**Description:**
The `extractBodySnippet` function returns the first 1024 characters of raw `<body>` content with no sanitization. This content is sent directly to the client in the API response. If the target page contains server-rendered content such as user data, API keys, session tokens, CSRF tokens, or internal URLs in its first 1024 body characters, these are forwarded to the MetaPeek user.

**Proof of Concept:**
```html
<!-- Target page body -->
<body>
  <div id="app" data-csrf="a1b2c3d4e5" data-user="admin@internal.corp">
    <script>window.__INITIAL_STATE__ = {"apiKey":"sk-live-xxxx","user":{"email":"admin@corp.com"}}</script>
```

The above would be captured and returned verbatim. Note that script stripping only happens in `extractHead`, not in `extractBodySnippet`.

**Remediation:**
1. Strip all HTML tags from the body snippet, returning only text content.
2. Alternatively, strip `<script>` tags and HTML attributes from the body snippet the same way `extractHead` does.
3. Consider whether the body snippet is necessary at all -- if it is only used for preview purposes, a text-only version is safer.

```typescript
export function extractBodySnippet(html: string, maxLength = 1024): string {
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (!bodyMatch) return "";
  // Strip all HTML tags, return text only
  const textOnly = (bodyMatch[1] ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return textOnly.substring(0, maxLength);
}
```

**Effort:** Low

---

#### RT-04: CORS Configuration Only Sets First Origin from Array

**Severity:** MEDIUM
**File:** `nuxt.config.ts`, line 61
**Category:** Configuration / Access Control

**Description:**
The CORS `Access-Control-Allow-Origin` header is hardcoded to `metapeekConfig.cors.allowedOrigins[0]`, which is always `"https://metapeek.icjia.app"`. In development, `http://localhost:3000` is pushed to the array at index 1 but is never used in the CORS header. This means:

1. In production, this works correctly (single origin).
2. In development, cross-origin requests from `http://localhost:3000` to the API will fail because the CORS header only returns the production origin.
3. If additional origins are ever added (e.g., a staging domain), they will be silently ignored.

**Code:**
```typescript
// nuxt.config.ts:61
"Access-Control-Allow-Origin": metapeekConfig.cors.allowedOrigins[0],
```

**Remediation:**
Implement dynamic origin validation in server middleware:

```typescript
// server/middleware/cors.ts
export default defineEventHandler((event) => {
  const origin = getHeader(event, 'origin');
  if (origin && metapeekConfig.cors.allowedOrigins.includes(origin)) {
    setHeader(event, 'Access-Control-Allow-Origin', origin);
    setHeader(event, 'Vary', 'Origin');
  }
});
```

**Effort:** Low

---

#### RT-05: No Content-Type Validation on Fetched Responses

> **Status:** Fixed in v0.14.0; tightened again on 2026-08-24 — the check now
> runs on the response headers, before the body is downloaded (see DR-04).

**Severity:** MEDIUM
**File:** `server/utils/fetcher.ts`, lines 230-234
**Category:** Input Validation

**Description:**
The proxy fetches any URL and processes the response as HTML regardless of the `Content-Type` header. If a user supplies a URL pointing to a binary file (PDF, image, ZIP), the server will download up to 5MB of binary data, attempt to parse it as HTML (which will fail gracefully but waste resources), and return empty results.

More concerning: if the response is `application/json`, `application/xml`, or another text format, it could be parsed by cheerio and potentially return unexpected structured data in the meta tags response.

**Code:**
```typescript
// fetcher.ts:232-233
const contentType = currentResponse.headers.get("content-type") || "text/html";
const html = currentResponse.data;
// No check that contentType is actually HTML
```

**Remediation:**
Validate that the response Content-Type contains `text/html` or `application/xhtml+xml` before processing:

```typescript
const contentType = currentResponse.headers.get("content-type") || "";
if (!contentType.includes("text/html") && !contentType.includes("application/xhtml+xml")) {
  throw createError({
    statusCode: 422,
    message: `URL returned ${contentType || "unknown"} instead of HTML.`,
  });
}
```

**Effort:** Low

---

#### RT-06: `generateRequestId()` Uses `Math.random()` -- Not Cryptographically Secure

**Severity:** MEDIUM
**File:** `server/utils/logger.ts`, lines 33-35
**Category:** Information Disclosure / Predictability

**Description:**
Request IDs are generated using `Date.now()` and `Math.random()`. `Math.random()` uses a PRNG that is predictable if the seed is known. While request IDs are used for log correlation (not security), predictable IDs could allow an attacker who gains log access to correlate or forge log entries.

**Code:**
```typescript
export function generateRequestId(): string {
  return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}
```

**Remediation:**
Use `crypto.randomUUID()` or `crypto.randomBytes()`:

```typescript
import { randomUUID } from "node:crypto";
export function generateRequestId(): string {
  return randomUUID();
}
```

**Effort:** Trivial

---

#### RT-07: Error Classification Leaks Infrastructure Information

**Severity:** MEDIUM
**File:** `server/utils/proxy.ts`, lines 404-422
**Category:** Information Disclosure

**Description:**
The `sanitizeErrorMessage` function maps specific error codes to distinct messages. While the messages themselves are sanitized, the differentiation between error types reveals information about the target:

- `"Could not resolve hostname"` -- confirms the hostname does not exist (DNS enumeration)
- `"Connection refused by target server"` -- confirms the host exists but the port is not open (port scanning)
- `"Request timed out"` -- suggests a firewall is dropping packets (firewall detection)
- `"Connection reset by target server"` -- suggests the host exists and is actively rejecting (service detection)

An attacker could use MetaPeek as an oracle for network reconnaissance of hosts they cannot directly reach.

**Remediation:**
Consider returning a single generic message for all network errors:

```typescript
return "Unable to connect to the target URL. Verify the URL is correct and the site is accessible.";
```

Alternatively, keep the current messages but add rate limiting per unique target hostname to prevent scanning.

**Effort:** Low (but UX tradeoff -- specific errors help legitimate users debug issues)

---

#### RT-08: `img-src *` in CSP Allows Arbitrary Image Loading

**Severity:** MEDIUM
**File:** `netlify.toml`, line 18
**Category:** Client-Side / Content Security Policy

**Description:**
The CSP directive `img-src * data:` allows loading images from any origin. This is intentional (MetaPeek previews OG images from arbitrary domains), but it enables:

1. **Pixel tracking:** A malicious page could include OG image URLs that track when MetaPeek users preview that page.
2. **SSRF-lite via browser:** If OG image URLs point to internal IPs, the user's browser will attempt to load them, potentially hitting internal services on the user's network.
3. **IP disclosure:** External image URLs in previews cause the user's browser to connect directly to the image host, disclosing the user's IP.

**Remediation:**
Consider proxying OG image previews through the server, or displaying image URLs as text with an explicit "Load Preview" button so users consent before their browser connects to external hosts. At minimum, validate image URLs against the same private IP blocklist used for SSRF protection on the client side.

**Effort:** Medium

---

#### RT-09: Cookie Header Set to Empty String

**Severity:** LOW
**File:** `server/utils/fetcher.ts`, lines 173, 219
**Category:** Security Misconfiguration

**Description:**
The fetch request includes `Cookie: ""` (empty string header). In HTTP, sending a `Cookie` header with an empty value is different from not sending a `Cookie` header at all. Some servers/WAFs may:
- Log the presence of the Cookie header as unusual
- Interpret the empty string differently than a missing header
- Include a `Set-Cookie` response header (which would be discarded, but indicates server-side state was created)

The `credentials: "omit"` setting at line 116 should already prevent cookie transmission, making the explicit `Cookie: ""` redundant.

**Code:**
```typescript
headers: {
  "User-Agent": metapeekConfig.proxy.userAgent,
  Cookie: "",  // Line 173 and 219
},
```

**Remediation:**
Remove the `Cookie: ""` header entirely. The `credentials: "omit"` on the fetch request already prevents cookie inclusion. If the intent is to explicitly clear cookies, use:

```typescript
// Simply omit the Cookie header
headers: {
  "User-Agent": metapeekConfig.proxy.userAgent,
},
```

**Effort:** Trivial

---

#### RT-10: Rate Limiting Is Netlify-Edge-Only

> **Status:** This finding understated the risk. The edge rate limiting it
> assumed was never active at all — see the 2026-07-17 scan. Resolved in
> v0.15.0 by application-level enforcement.

**Severity:** LOW (HIGH in practice — see 2026-07-17)
**File:** `server/api/fetch.post.ts`, lines 195-202; `server/api/analyze.get.ts`, lines 155-162
**Category:** Deployment Portability

**Description:**
Rate limiting is implemented entirely via Netlify's edge rate limiting configuration (exported `config` objects). If the application is ever deployed on a different platform (Vercel, DigitalOcean, bare VPS), there would be zero rate limiting on the proxy endpoints. The `metapeek.config.ts` comments mention DigitalOcean as an alternative deployment target.

**Remediation:**
Implement application-level rate limiting as a fallback using an in-memory store (e.g., `unstorage` with TTL, or a simple Map with cleanup):

```typescript
// server/middleware/rate-limit.ts
const hits = new Map<string, { count: number; resetAt: number }>();

export default defineEventHandler((event) => {
  if (!event.path.startsWith('/api/')) return;
  const ip = getClientIp(event) || 'unknown';
  const now = Date.now();
  const entry = hits.get(ip);
  if (entry && now < entry.resetAt) {
    entry.count++;
    if (entry.count > 10) {
      throw createError({ statusCode: 429, message: 'Too many requests' });
    }
  } else {
    hits.set(ip, { count: 1, resetAt: now + 60000 });
  }
});
```

**Effort:** Low

---

#### RT-11: `extractHead` Regex Lazy Match Edge Case

**Severity:** LOW
**File:** `server/utils/proxy.ts`, line 353
**Category:** Input Validation / Parsing

**Description:**
The regex `/<head[^>]*>([\s\S]*?)<\/head>/i` uses a lazy quantifier (`*?`), which means it matches the shortest possible string between `<head>` and `</head>`. If a malicious page contains a nested or premature `</head>` tag inside a comment or attribute, the regex will truncate the head content:

```html
<head>
  <meta name="description" content="test">
  <!-- </head> -->
  <meta name="important" content="this is missed">
</head>
```

In this case, the regex stops at the `</head>` inside the comment, missing the real `<meta name="important">` tag.

Similarly, for `extractBodySnippet` at line 388, the lazy match means content after a premature `</body>` in a comment would be missed.

**Impact:** Low. This is an edge case that affects parsing accuracy, not security. The cheerio parser in `shared/parser.ts` (used by `/api/analyze`) handles this correctly since it builds a proper DOM tree.

**Remediation:**
Consider using cheerio for head extraction as well, or switch to a greedy match with the last occurrence:

```typescript
// Use cheerio instead of regex
import { load } from 'cheerio';
export function extractHead(html: string): string {
  const $ = load(html);
  return $('head').html() || '';
}
```

**Effort:** Low

---

#### RT-12: No CORS Enforcement on Server Side

**Severity:** LOW
**File:** `nuxt.config.ts`, lines 57-68
**Category:** Access Control

**Description:**
CORS is configured via Nuxt `routeRules`, which sets response headers but does not perform server-side origin validation. The CORS headers instruct browsers to block cross-origin requests, but:

1. Non-browser clients (curl, Postman, scripts) ignore CORS headers entirely.
2. The API endpoints are fully accessible from any origin if called outside a browser context.

This is standard for public APIs, but combined with the dormant authentication (API key not set by default), it means any automated tool can use the proxy.

**Remediation:**
This is acceptable if MetaPeek's API is intended to be public. If not, activate the `METAPEEK_API_KEY` environment variable for production and add server-side origin validation middleware.

**Effort:** Trivial (set the env var)

---

### 3. Blue Team Assessment

#### BD-01: SSRF Protection with DNS Pinning

**What it protects against:** DNS rebinding attacks, TOCTOU vulnerabilities where DNS resolves to a public IP during validation but a private IP during fetch.
**Implementation quality:** EXCELLENT
**Files:** `server/utils/proxy.ts`, `server/utils/fetcher.ts`

The implementation resolves DNS during validation, stores the addresses, then creates an undici `Agent` with a pinned lookup function that returns only the pre-validated IPs. This is the correct approach and prevents the entire class of DNS rebinding attacks.

**Minor gap:** The `createPinnedLookup` function is cast via `as any` at line 84 of `fetcher.ts`. This works but suppresses type checking on the lookup signature.

---

#### BD-02: Private IP Blocking (IPv4 + IPv6)

**What it protects against:** SSRF to internal services, cloud metadata endpoints, loopback, link-local addresses.
**Implementation quality:** EXCELLENT
**Files:** `server/utils/proxy.ts`, lines 182-341

The IPv4 blocking covers all RFC 1918 ranges, loopback (127.0.0.0/8), link-local (169.254.0.0/16), multicast, and reserved ranges. The IPv6 blocking covers loopback (::1), unspecified (::), ULA (fc00::/7), link-local (fe80::/10), and multicast (ff00::/8).

**IPv4-mapped IPv6 (::ffff:127.0.0.1):** Properly handled. The `isPrivateIpv6` function at lines 328-338 detects the `::ffff:` prefix, converts the last two groups back to IPv4, and runs the `isPrivateIp` check. This correctly blocks `::ffff:127.0.0.1`, `::ffff:169.254.169.254`, etc.

**IPv6 expansion:** The `expandIpv6` function handles `::` abbreviation, zone identifiers (`%eth0`), CIDR suffixes, and IPv4-mapped notation. Invalid addresses are treated as private (blocked).

---

#### BD-03: Blocked Hostnames

**What it protects against:** Direct access to known internal/metadata services.
**Implementation quality:** GOOD
**Files:** `server/utils/proxy.ts`, lines 39-46

Blocks `localhost`, `127.0.0.1`, `0.0.0.0`, `::1`, `metadata.google.internal`, and `169.254.169.254`.

**Gap:** Does not block `metadata.google.internal.` (with trailing dot -- valid DNS), `instance-data` (Azure alias), or cloud-specific metadata hostnames for other providers (Oracle Cloud, DigitalOcean). However, these are covered by the IP-level blocking since they all resolve to link-local or private IPs.

---

#### BD-04: IP Literal Blocking

**What it protects against:** Bypassing hostname-based blocklist by using raw IPs.
**Implementation quality:** GOOD
**Files:** `server/utils/proxy.ts`, lines 103-117

IPv4 literals are checked against `isPrivateIp`. All IPv6 literals (detected via `[` prefix or `:` in hostname) are blocked entirely, which is the safest approach since IPv6 literals are rarely used in legitimate URLs.

---

#### BD-05: Redirect Validation

**What it protects against:** SSRF via open redirect chains (e.g., public URL redirects to internal IP).
**Implementation quality:** EXCELLENT
**Files:** `server/utils/fetcher.ts`, lines 183-228

Each redirect target is validated with `validateUrl()` including full DNS resolution and private IP checks. New pinned addresses are obtained for each redirect hop. The redirect count is limited to 5.

---

#### BD-06: Timing-Safe Authentication

**What it protects against:** Timing attacks on API key comparison.
**Implementation quality:** EXCELLENT
**Files:** `server/utils/auth.ts`

Uses `crypto.timingSafeEqual` with proper length-mismatch handling (performs dummy comparison against self to normalize timing). This prevents both value-based and length-based timing side channels.

---

#### BD-07: Parameter Pollution Rejection

**What it protects against:** Unexpected fields in request body that could confuse server logic.
**Implementation quality:** GOOD
**Files:** `server/api/fetch.post.ts`, lines 66-73

Rejects any request body with fields other than `url`. This prevents attackers from injecting additional parameters that might influence fetch behavior.

**Note:** The GET endpoints (`/api/analyze`, `/api/ai-check`) use `getQuery()` which does not reject extra query parameters. This is standard for GET endpoints but means additional parameters could be injected (though they are not used).

---

#### BD-08: Structured Logging with URL Sanitization

**What it protects against:** Sensitive data in logs, log injection.
**Implementation quality:** GOOD
**Files:** `server/utils/logger.ts`

Sensitive query parameters (token, key, apikey, secret, password, etc.) are redacted to `[REDACTED]`. Long strings are truncated. Production logs are JSON-formatted (resistant to log injection via newlines).

**Gap:** The sensitive parameter list is case-sensitive. A parameter named `Token` or `API_KEY` (uppercase) would not be redacted.

---

#### BD-09: Script Stripping in Head Extraction

**What it protects against:** XSS from scripts in fetched HTML being forwarded to client.
**Implementation quality:** GOOD
**Files:** `server/utils/proxy.ts`, lines 358-363

All `<script>` tags are removed except `application/ld+json` (structured data). The regex is well-constructed with negative lookahead.

**Gap:** Script stripping only applies to `extractHead`, not `extractBodySnippet`. See RT-03.

---

#### BD-10: Security Headers

**What it protects against:** Clickjacking, MIME sniffing, protocol downgrade, iframe embedding.
**Implementation quality:** GOOD
**Files:** `netlify.toml`, lines 10-18

- `X-Frame-Options: DENY` -- prevents clickjacking
- `X-Content-Type-Options: nosniff` -- prevents MIME sniffing
- `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload` -- HSTS with 2-year max-age and preload
- `Referrer-Policy: strict-origin-when-cross-origin` -- limits referrer leakage
- `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()` -- disables sensitive APIs
- `frame-ancestors 'none'` in CSP -- redundant with X-Frame-Options but good defense-in-depth

---

### 4. Attack Surface Analysis

#### Entry Points

| Endpoint | Method | Input | Authentication | Rate Limited |
|----------|--------|-------|----------------|--------------|
| `/api/fetch` | POST | `{ url: string }` (body) | Optional Bearer token | Yes (Netlify edge) |
| `/api/analyze` | GET | `?url=<string>` (query) | Optional Bearer token | Yes (Netlify edge) |
| `/api/ai-check` | GET | `?url=<string>` (query) | Optional Bearer token | Yes (Netlify edge) |

#### Trust Boundaries

```
[Browser Client] --HTTPS--> [Netlify Edge/CDN]
                               |
                               | Rate limiting, security headers
                               v
                         [Nitro Server Functions]
                               |
                               | URL validation, SSRF protection
                               v
                         [External Internet]
                               |
                               | DNS resolution, HTTP fetch
                               v
                         [Target Web Server]
```

**Key trust boundary:** The Nitro server fetches content from arbitrary external servers. All content from target servers is untrusted. The security perimeter is the URL validation + SSRF protection layer.

#### Data Flows

1. **Inbound:** User submits URL via POST body or GET query parameter.
2. **Validation:** URL is parsed, protocol checked, hostname checked against blocklist, DNS resolved, IPs checked against private ranges.
3. **Fetch:** HTTP GET to target URL using pinned DNS. Manual redirect handling with re-validation.
4. **Processing:** HTML head extracted via regex, body snippet extracted, scripts stripped (head only), meta tags parsed via cheerio.
5. **Outbound:** Sanitized head HTML, raw body snippet, parsed meta tag data, redirect chain, timing info returned to client.

---

### 5. Dependency Risk Assessment

#### Direct Security-Relevant Dependencies

| Package | Role | Risk Level | Notes |
|---------|------|-----------|-------|
| `undici` | HTTP client, DNS pinning | Low | Node.js core dependency, well-maintained |
| `ofetch` | Fetch wrapper | Low | Built on undici, maintained by UnJS |
| `cheerio` | HTML parsing | Low | Mature, well-audited |
| `h3` | HTTP framework | Low | Nuxt core, actively maintained |

#### Supply Chain Risks

1. **Nuxt module ecosystem:** `@nuxt/ui`, `@vueuse/nuxt`, `@nuxtjs/seo`, `@nuxt/eslint` -- these are official/semi-official Nuxt modules with large install bases. Risk is low but surface area is significant.

2. **Transitive dependencies:** Run `npm audit` or `yarn audit` regularly. The `undici` package has had past CVEs related to HTTP request smuggling and CRLF injection -- ensure the version in use is patched.

#### Recommended Actions

```bash
# Check for known CVEs
yarn audit --level moderate

# Check for outdated dependencies with known vulnerabilities
npx npm-check-updates --doctor

# Verify undici version specifically (past CVEs in <5.28.4, <6.11.1)
yarn why undici
```

---

### 6. Compliance Mapping -- OWASP Top 10 (2021)

| # | Category | Status | Notes |
|---|----------|--------|-------|
| A01 | Broken Access Control | PARTIAL | Auth is dormant by default. CORS is browser-only. No server-side origin enforcement. |
| A02 | Cryptographic Failures | PASS | Timing-safe comparison, HTTPS-only in production. No secrets stored or transmitted. |
| A03 | Injection | PASS | Input validated, HTML parsed safely via cheerio, no SQL/command injection vectors. |
| A04 | Insecure Design | PASS | Defense-in-depth with multiple validation layers. DNS pinning prevents TOCTOU. |
| A05 | Security Misconfiguration | PARTIAL | CSP `unsafe-inline`, `img-src *`, CORS first-origin-only. See RT-02, RT-04, RT-08. |
| A06 | Vulnerable Components | UNKNOWN | Requires running `yarn audit`. No known issues at time of review. |
| A07 | Auth Failures | N/A | Auth is optional. When enabled, it uses timing-safe comparison. |
| A08 | Data Integrity Failures | PASS | No deserialization of untrusted data (JSON-LD parsing is safe with try/catch). |
| A09 | Logging Failures | PASS | Structured logging with sanitization, request correlation IDs, IP tracking. |
| A10 | SSRF | PASS (with notes) | Comprehensive SSRF protection. Minor gaps in error oracle (RT-07) and Content-Type (RT-05). |

---

### 7. Recommendations -- Prioritized Action Items

#### Priority 1: Quick Wins (Low Effort, High/Medium Impact)

| # | Action | Finding | Effort | Impact |
|---|--------|---------|--------|--------|
| 1 | Strip HTML tags from body snippet or remove script tags | RT-03 | 30 min | High |
| 2 | Add Content-Type validation on fetched responses | RT-05 | 15 min | Medium |
| 3 | Replace `Math.random()` with `crypto.randomUUID()` | RT-06 | 5 min | Medium |
| 4 | Remove redundant `Cookie: ""` header | RT-09 | 5 min | Low |
| 5 | Make sensitive param redaction case-insensitive | BD-08 gap | 10 min | Low |

#### Priority 2: Medium-Term Hardening (Medium Effort)

| # | Action | Finding | Effort | Impact |
|---|--------|---------|--------|--------|
| 6 | Implement streaming response size validation | RT-01 | 2-4 hrs | High |
| 7 | Implement dynamic CORS origin checking in middleware | RT-04 | 1 hr | Medium |
| 8 | Add application-level rate limiting as fallback | RT-10 | 2 hrs | Low |
| 9 | Consolidate error messages to reduce information leakage | RT-07 | 30 min | Medium |

#### Priority 3: Long-Term Improvements (High Effort)

| # | Action | Finding | Effort | Impact |
|---|--------|---------|--------|--------|
| 10 | Implement nonce-based CSP, remove `unsafe-inline` from `script-src` | RT-02 | 4-8 hrs | High |
| 11 | Proxy OG image previews through server to prevent IP disclosure | RT-08 | 4-8 hrs | Medium |
| 12 | Activate `METAPEEK_API_KEY` for production deployment | RT-12 | 15 min (config) | Medium |

---

### Appendix A: Files Reviewed

| File | Lines | Purpose |
|------|-------|---------|
| `server/utils/proxy.ts` | 423 | SSRF protection, URL validation, IP blocking, HTML extraction |
| `server/utils/fetcher.ts` | 313 | DNS pinning, redirect tracking, fetch with security controls |
| `server/utils/auth.ts` | 18 | Timing-safe string comparison |
| `server/utils/logger.ts` | 248 | Structured logging with URL sanitization |
| `server/api/fetch.post.ts` | 203 | Main fetch proxy endpoint |
| `server/api/analyze.get.ts` | 163 | Full analysis endpoint |
| `server/api/ai-check.get.ts` | 123 | AI readiness check endpoint |
| `metapeek.config.ts` | 66 | Centralized configuration |
| `netlify.toml` | 26 | Security headers and deployment config |
| `nuxt.config.ts` | 69 | Nuxt/CORS configuration |
| `shared/parser.ts` | 383 | HTML parsing with cheerio |

### Appendix B: Testing Methodology

This audit was performed via static code analysis of the complete server-side codebase. No dynamic testing, penetration testing, or fuzzing was performed. Findings are based on code review against known attack patterns for SSRF proxy applications.

#### Not In Scope

- Client-side Vue components (XSS in template rendering)
- Third-party dependency source code (assessed by version/CVE only)
- Infrastructure configuration beyond `netlify.toml`
- Production environment variables and secrets management
- Network-level security (TLS configuration, Netlify CDN settings)