-- ═══════════════════════════════════════════════════════════════════
-- 0.21.0 — the deployed app stops holding the service-role key
-- (applied 2026-12-14 to the Supabase `metapeek` project,
-- ref yncuzxstzcnfhmfciwqz, as migration `restricted_app_key_v1`)
--
-- Why. Netlify gives every function of a site one environment, so the
-- service-role key the Nitro server used was also in the environment of
-- fetch-spa — the function that runs an unsandboxed Chromium on
-- attacker-chosen pages. A renderer escape would have read a key that
-- bypasses RLS on every table (SECURITY-AUDIT.md O-1).
--
-- What. The app needs three operations and nothing else: count a request
-- against the limits, record a failure, read the status aggregates. All
-- three are SECURITY DEFINER functions, so the app can run as `anon`
-- (the role behind the publishable key) with EXECUTE on exactly those and
-- no table privilege whatsoever. SUPABASE_SECRET_KEY then leaves the
-- hosting environment and lives only in the operator's local .env, where
-- ./logs.sh reads the tables with it.
--
-- What a leaked publishable key can do after this: spend the rate-limit
-- budget (a denial of service that lasts until the window resets), write
-- junk log rows, and read the same aggregates /api/status already
-- publishes. It cannot read request_log or error_log, delete anything, or
-- lower or reset a counter (the window is fixed per bucket — see below). Treat it as a secret anyway: nothing in the browser
-- needs it, and it must never be put in client code.
--
-- Rollback: revoke the three anon grants at the bottom (and set
-- SUPABASE_SECRET_KEY in the hosting environment again).
-- ═══════════════════════════════════════════════════════════════════

-- ── log_error: the error_log insert, as a function ─────────────────
-- Replaces the direct PostgREST insert into error_log, which needed a
-- table privilege. Takes the row shared/error-log-core.mjs already builds
-- (allow-listed keys only) and re-applies the same caps server-side, so
-- the limits hold whoever the caller is.
create or replace function public.log_error(p_row jsonb)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_status numeric;
  v_timing numeric;
begin
  if p_row is null or jsonb_typeof(p_row) <> 'object' then
    raise exception 'log_error: p_row must be a JSON object';
  end if;
  if coalesce(p_row->>'level', '') not in ('error', 'security') then
    raise exception 'log_error: level must be error or security';
  end if;

  if jsonb_typeof(p_row->'status_code') = 'number' then
    v_status := (p_row->>'status_code')::numeric;
  end if;
  if jsonb_typeof(p_row->'timing_ms') = 'number' then
    v_timing := (p_row->>'timing_ms')::numeric;
  end if;

  insert into error_log
    (level, event, scope, path, target_host, target_url, status_code,
     error, stack, timing_ms, ip_hash, user_agent, request_id)
  values (
    p_row->>'level',
    left(coalesce(p_row->>'event', 'unknown'), 100),
    case when p_row->>'scope' in ('api', 'spa') then p_row->>'scope' end,
    left(p_row->>'path', 200),
    left(p_row->>'target_host', 255),
    left(p_row->>'target_url', 2048),
    case when v_status between 0 and 999 then v_status::int end,
    left(p_row->>'error', 500),
    left(p_row->>'stack', 2000),
    case when v_timing between 0 and 86400000 then round(v_timing)::int end,
    left(coalesce(p_row->>'ip_hash', 'anon'), 64),
    left(p_row->>'user_agent', 300),
    left(p_row->>'request_id', 64)
  );
end;
$function$;

-- ── check_rate_limits: the caller names a bucket, the database owns its rules ──
-- Unchanged in behaviour for the app. What changed is what is trusted,
-- because the caller is no longer assumed to be the service role:
--
-- * The window comes from the key, not from the request. A bucket's key
--   says what kind it is (per-minute, per-day, site-wide day) and the
--   window follows from that here. If the caller chose the window, anyone
--   holding the key could send window_seconds = 1 for `g:d` and reset the
--   site-wide budget — or their own per-IP counters — at will: the reset
--   branch below fires whenever the stored window looks expired.
--   `window_seconds` in the payload is accepted and ignored.
-- * Only keys of the shapes shared/rate-limit-core.mjs builds are accepted,
--   so the table cannot be filled with arbitrary keys.
-- * At most 8 checks per call, and a sane `max`.
--
-- `max` stays caller-supplied: it only decides the verdict returned to that
-- caller, so lying about it changes nothing for anyone else.
-- (Applied as migrations `restricted_app_key_v1` and `_v2`; this file is
-- the combined result.)
create or replace function public.check_rate_limits(p_checks jsonb, p_log jsonb default null::jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_now timestamptz := now();
  v_check jsonb;
  v_key text;
  v_window int;
  v_max int;
  v_row rate_limits;
  v_retry int;
  v_allowed boolean := true;
  v_violated text := null;
  v_retry_out int := 0;
begin
  if p_checks is null or jsonb_typeof(p_checks) <> 'array'
     or jsonb_array_length(p_checks) not between 1 and 8 then
    raise exception 'malformed checks: expected an array of 1 to 8 entries';
  end if;

  for v_check in select * from jsonb_array_elements(p_checks) loop
    v_key := v_check->>'key';
    v_max := (v_check->>'max')::int;

    if v_key is null or v_max is null then
      raise exception 'malformed check entry: %', v_check;
    end if;
    if v_max not between 0 and 1000000 then
      raise exception 'check entry out of bounds';
    end if;

    -- The window is a property of the bucket, never of the request.
    v_window := case
      when v_key ~ '^s?m:(trusted|default):[0-9a-z]{1,64}$' then 60
      when v_key ~ '^s?d:[0-9a-z]{1,64}$' then 86400
      when v_key in ('g:d', 'sg:d') then 86400
    end;
    if v_window is null then
      raise exception 'unknown rate-limit key';
    end if;

    insert into rate_limits as r (key, window_start, count)
    values (v_key, v_now, 1)
    on conflict (key) do update
      set count = case when r.window_start <= v_now - make_interval(secs => v_window)
                       then 1 else r.count + 1 end,
          window_start = case when r.window_start <= v_now - make_interval(secs => v_window)
                              then v_now else r.window_start end
    returning * into v_row;

    if v_row.count > v_max then
      v_retry := greatest(1, ceil(extract(epoch from
        (v_row.window_start + make_interval(secs => v_window) - v_now)))::int);
      v_allowed := false;
      v_violated := v_key;
      v_retry_out := v_retry;
      exit;
    end if;
  end loop;

  if p_log is not null then
    insert into request_log
      (scope, path, target_host, target_url, tier, allowed, violated_key, ip_hash, user_agent)
    values (
      coalesce(p_log->>'scope', 'api'),
      left(p_log->>'path', 200),
      left(p_log->>'target_host', 255),
      left(p_log->>'target_url', 2048),
      coalesce(p_log->>'tier', 'default'),
      v_allowed,
      v_violated,
      coalesce(p_log->>'ip_hash', 'anon'),
      left(p_log->>'user_agent', 300)
    );
  end if;

  return jsonb_build_object('allowed', v_allowed, 'violated_key', v_violated, 'retry_after', v_retry_out);
end;
$function$;

-- ── Grants: three functions for anon, no tables ────────────────────
-- New functions grant EXECUTE to PUBLIC by default — take it away first.
revoke execute on function public.log_error(jsonb) from public, anon, authenticated;
grant execute on function public.log_error(jsonb) to anon, service_role;
grant execute on function public.check_rate_limits(jsonb, jsonb) to anon;
grant execute on function public.status_summary() to anon;

-- Unchanged, restated because the whole design rests on it: RLS stays on
-- with no policies, and neither API role has any table privilege.
revoke all on public.rate_limits, public.request_log, public.error_log from anon, authenticated;

notify pgrst, 'reload schema';
