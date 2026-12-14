/**
 * @fileoverview Durable error sink shared by the Nitro server (via
 * server/utils/logger.ts) and the standalone fetch-spa Netlify function.
 * Plain JS with zero dependencies so esbuild can bundle it into either
 * context unchanged, exactly like rate-limit-core.mjs.
 *
 * Why it exists: structured error entries go to Netlify's function logs,
 * which are retained for at most days — too short to diagnose a slow-burning
 * production fault after the fact. persistError writes the same entry to the
 * Supabase `error_log` table (RLS, no table privileges for the app's key,
 * written through the log_error RPC, 90-day pg_cron purge)
 * so `./logs.sh errors` can read it weeks later.
 *
 * The sink must never hurt the request it is reporting on: every path out of
 * persistError resolves — false on missing credentials, HTTP errors, network
 * failures, and timeouts. Callers await it (a dropped promise may be frozen
 * with the serverless instance before the insert lands), but a failed insert
 * only ever costs its own timeout.
 *
 * @module shared/error-log-core
 */

/**
 * The Supabase URL and the key the deployed app authenticates with.
 *
 * SUPABASE_PUBLISHABLE_KEY is preferred. It maps to the `anon` role, which
 * can do exactly three things in this project: execute check_rate_limits,
 * log_error and status_summary. It cannot read or write a table. The app
 * needs nothing more, and both functions share one environment with a
 * Chromium that renders attacker-chosen pages — so whatever key is here is
 * the key a renderer escape would get.
 *
 * SUPABASE_SECRET_KEY (service role, bypasses RLS) is the fallback for a
 * deployment that has not switched yet. It belongs in the operator's local
 * .env for ./logs.sh, not in the hosting environment.
 *
 * @param {Record<string, string | undefined> | undefined} env
 * @returns {{ url: string, key: string, restricted: boolean } | null}
 */
export function supabaseCredentials(env) {
  const url = env?.SUPABASE_URL;
  if (!url) return null;
  if (env.SUPABASE_PUBLISHABLE_KEY) {
    return { url, key: env.SUPABASE_PUBLISHABLE_KEY, restricted: true };
  }
  if (env.SUPABASE_SECRET_KEY) {
    return { url, key: env.SUPABASE_SECRET_KEY, restricted: false };
  }
  return null;
}

/**
 * The error_log columns a caller may set. Anything else a caller passes is
 * dropped before the row leaves the process — the table must never receive a
 * raw IP or a stray secret through an over-wide object spread. `ip_hash`
 * arrives pre-hashed (hashIp in rate-limit-core.mjs); raw addresses are
 * never stored.
 *
 * @typedef {{
 *   level: "error" | "security",
 *   event: string,
 *   scope?: "api" | "spa",
 *   path?: string,
 *   target_host?: string,
 *   target_url?: string,
 *   status_code?: number,
 *   error?: string,
 *   stack?: string,
 *   timing_ms?: number,
 *   ip_hash?: string,
 *   user_agent?: string,
 *   request_id?: string,
 * }} ErrorLogEntry
 */

/**
 * Query-param names whose values are redacted from target_url before a row
 * leaves the process. Mirrors sanitizeUrlForLogging in server/utils/logger.ts;
 * kept here too because fetch-spa passes raw target URLs and the sink is the
 * last line of defense — a token for the TARGET site must never be stored.
 */
const SENSITIVE_PARAMS = new Set([
  "token", "key", "apikey", "api_key", "secret", "password", "pass", "pwd",
  "auth", "authorization", "session", "sid", "jwt", "bearer", "oauth",
  "code", "sig", "state",
]);

/**
 * Names that merely *contain* a credential word are redacted too: an exact
 * list misses access_token, id_token, client_secret, X-Amz-Signature,
 * api-key, sessionid and every vendor variant not yet thought of.
 */
const SENSITIVE_PARAM_PATTERN =
  /token|secret|signature|passw|credential|session|apikey|api[-_]key|auth|jwt/i;

/**
 * Makes a string safe to store and to print: drops C0/C1 control characters
 * (NUL included) and lone surrogates.
 *
 * This is a correctness requirement, not tidiness. Postgres cannot store
 * U+0000 in text/jsonb and rejects the whole statement, so one NUL in an
 * attacker-supplied URL used to make the rate-limit RPC fail — and the
 * limiter then fell back to the per-instance memory store: no durable
 * counters, no global daily budget, no request_log row. The same bytes also
 * silently dropped error_log rows, and ESC sequences in a stored path or
 * user agent would later drive the operator's terminal in ./logs.sh.
 *
 * @param {unknown} value
 * @param {number} [cap] - maximum length in UTF-16 code units
 * @returns {string | undefined} undefined for non-strings and empty results
 */
export function cleanText(value, cap) {
  if (typeof value !== "string") return undefined;
  let s = value.replace(
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f-\u009f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
    "",
  );
  if (typeof cap === "number" && s.length > cap) s = s.slice(0, cap);
  return s.length > 0 ? s : undefined;
}

/**
 * What is kept of a URL that could not be parsed or was too long to parse:
 * the start of it, as signal, with the two places a credential can sit —
 * userinfo and the query/fragment — cut away without parsing.
 *
 * @param {string} url
 * @returns {string}
 */
function safePrefix(url) {
  let prefix = url.slice(0, 200);
  const cut = prefix.search(/[?#]/);
  if (cut !== -1) prefix = prefix.slice(0, cut);
  prefix = prefix.replace(/\/\/[^/]*@/, "//");
  return prefix.slice(0, 100) + (url.length > prefix.length ? "..." : "");
}

/** Longest input redactUrlSecrets will parse; longer input is truncated. */
const MAX_REDACT_INPUT = 4096;

/**
 * Redacts sensitive query-param values in a URL. Unparseable input is
 * returned truncated rather than dropped — a malformed URL is still signal.
 *
 * @param {string} url
 * @returns {string}
 */
export function redactUrlSecrets(url) {
  // No valid target is longer than 2,048 characters; this function runs on
  // raw request input, before any length check, so it bounds its own work.
  if (url.length > MAX_REDACT_INPUT) return safePrefix(url);
  try {
    const parsed = new URL(url);
    // Basic-auth userinfo is a credential for the TARGET site — never store
    // any of it, not even the username.
    parsed.username = "";
    parsed.password = "";
    // The fragment never reaches a server, but OAuth implicit flows put
    // access tokens there (#access_token=…) — it has no diagnostic value.
    parsed.hash = "";
    // One pass into a fresh query string. searchParams.set() rewrites the
    // whole query each time it is called, so redacting n parameters one by
    // one was O(n²): 20,000 of them took 22 seconds, before the limiter ran.
    const rebuilt = new URLSearchParams();
    const redacted = new Set();
    for (const [key, value] of parsed.searchParams) {
      const sensitive =
        SENSITIVE_PARAMS.has(key.toLowerCase()) ||
        SENSITIVE_PARAM_PATTERN.test(key);
      if (!sensitive) {
        rebuilt.append(key, value);
      } else if (!redacted.has(key)) {
        // Repeats of a sensitive name collapse to one entry, as before.
        redacted.add(key);
        rebuilt.append(key, "[REDACTED]");
      }
    }
    if (redacted.size > 0) parsed.search = rebuilt.toString();
    return parsed.toString();
  } catch {
    return safePrefix(url);
  }
}

/**
 * Redacts every URL embedded in free text. Puppeteer/undici error messages
 * and stacks quote the full target URL ("net::ERR_CONNECTION_REFUSED at
 * https://…?token=…"), which would defeat target_url redaction if stored
 * verbatim — the sink scrubs the text fields too, covering every writer.
 *
 * @param {string} text
 * @returns {string}
 */
export function redactUrlsInText(text) {
  return text.replace(/https?:\/\/[^\s"'<>()[\]]+/g, (u) => redactUrlSecrets(u));
}

/**
 * Level for a blocked request, by its block reason. A hostname that simply
 * does not resolve is a typo, not an attack — persisting it as "security"
 * would drown the real SSRF signal (private-address probes, blocked internal
 * hostnames) in fat-fingered domains. Anything unrecognized stays "security":
 * under-alarming is the failure mode to avoid.
 *
 * @param {string | undefined} reason
 * @returns {"error" | "security"}
 */
export function classifyBlockReason(reason) {
  if (typeof reason === "string" && /^could not resolve hostname/i.test(reason)) {
    return "error";
  }
  return "security";
}

/** Caps mirror the left() truncation check_rate_limits applies to request_log. */
const TEXT_CAPS = {
  event: 100,
  path: 200,
  target_host: 255,
  target_url: 2048,
  error: 500,
  stack: 2000,
  ip_hash: 64,
  user_agent: 300,
  request_id: 64,
};

/**
 * Builds the insert row: allowed columns only, text fields truncated.
 *
 * @param {ErrorLogEntry} entry
 * @returns {Record<string, string | number>}
 */
function toRow(entry) {
  /** @type {Record<string, string | number>} */
  const row = {};
  row.level = entry.level;
  if (entry.scope) row.scope = entry.scope;
  if (typeof entry.status_code === "number") row.status_code = entry.status_code;
  if (typeof entry.timing_ms === "number") row.timing_ms = Math.round(entry.timing_ms);
  for (const [key, cap] of Object.entries(TEXT_CAPS)) {
    let value = /** @type {Record<string, unknown>} */ (entry)[key];
    if (typeof value === "string" && value.length > 0) {
      if (key === "target_url") value = redactUrlSecrets(value);
      if (key === "error" || key === "stack") value = redactUrlsInText(value);
      // Stack traces are the one multi-line field; keep their line breaks.
      const cleaned =
        key === "stack"
          ? value
              .split("\n")
              .map((line) => cleanText(line) ?? "")
              .join("\n")
              .slice(0, cap)
          : cleanText(value, cap);
      if (cleaned) row[key] = cleaned;
    }
  }
  return row;
}

/**
 * Inserts one error_log row through the log_error RPC. Resolves true when
 * the row landed, false otherwise; never throws and never rejects.
 *
 * An RPC rather than a table insert so the restricted key needs no table
 * privilege at all: the function is SECURITY DEFINER, takes the same
 * allow-listed columns toRow() builds, and re-applies the length caps.
 *
 * @param {ErrorLogEntry} entry
 * @param {{
 *   env: Record<string, string | undefined>,
 *   fetchImpl?: typeof fetch,
 *   timeoutMs?: number,
 *   log?: (entry: Record<string, unknown>) => void,
 * }} deps
 * @returns {Promise<boolean>}
 */
export async function persistError(entry, { env, fetchImpl = globalThis.fetch, timeoutMs = 1500, log }) {
  const credentials = supabaseCredentials(env);
  if (!credentials) return false;
  const { url, key } = credentials;

  const endpoint = `${url.replace(/\/+$/, "")}/rest/v1/rpc/log_error`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: key,
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({ p_row: toRow(entry) }),
      signal: controller.signal,
    });
    if (!res.ok) {
      log?.({
        level: "error",
        event: "error_log_store_error",
        error: `log_error returned HTTP ${res.status}`,
      });
      return false;
    }
    return true;
  } catch (error) {
    log?.({
      level: "error",
      event: "error_log_store_error",
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  } finally {
    clearTimeout(timer);
  }
}
