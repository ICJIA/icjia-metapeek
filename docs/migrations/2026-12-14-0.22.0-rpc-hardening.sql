-- MetaPeek 0.22.0 — the three RPCs, hardened against a caller who is not the app
--
-- Applied to the production project on 2026-12-14 as `rpc_hardening_v1`.
--
-- 0.21.0 let the `anon` role (the publishable key) execute these functions.
-- The 2026-12-14 red team then read them as an attacker holding that key
-- would, and found that "cannot touch a table" was true but not enough:
--
--   * check_rate_limits accepted the same key several times in one call and
--     up to 8 checks, so one request could take the site-wide row lock eight
--     times; keys were any 64 characters, so the table could be filled with
--     36^64 of them; `scope`, `tier` and `ip_hash` of the log row were
--     written uncapped, so one call could store megabytes for 90 days.
--   * Nothing bounded how many rows any of the three tables could hold.
--
-- After this migration:
--
--   * A call carries at most 3 checks — what the app sends — and no key twice.
--   * A key must be exactly what shared/rate-limit-core.mjs builds: a tier,
--     and a 16-hex-digit address hash or `anon`.
--   * Every column of the log row is capped or checked against a list.
--   * Each table has a ceiling. A full rate_limits skips NEW per-address
--     buckets (the site-wide bucket always exists and is still enforced); a
--     full request_log or error_log stops taking rows. Limiting keeps working.
--   * Counters stop at 2,000,000,000 instead of overflowing.
--   * Expired per-minute buckets are purged hourly, not daily.
--
-- What a key holder can still do, accepted: spend the site-wide budget (the
-- API answers 503 until the window resets), push one known address over its
-- daily limit, and write log rows up to the ceilings.

-- ── row ceilings ─────────────────────────────────────────────────────
-- pg_class.reltuples is the planner's estimate: free to read, refreshed by
-- autovacuum, and close enough for a ceiling that is orders of magnitude
-- above normal use (hundreds of rows).
create or replace function public.table_is_full(p_table regclass, p_ceiling bigint)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select coalesce((select reltuples from pg_class where oid = p_table), 0) > p_ceiling;
$function$;

revoke execute on function public.table_is_full(regclass, bigint) from public, anon, authenticated;

-- ── log_error ────────────────────────────────────────────────────────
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

  -- Full: drop the row quietly. The caller has nothing useful to do with an
  -- error about its error log.
  if table_is_full('public.error_log', 500000) then
    return;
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

-- ── check_rate_limits ────────────────────────────────────────────────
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
  v_seen text[] := '{}';
  v_full boolean;
begin
  if p_checks is null or jsonb_typeof(p_checks) <> 'array'
     or jsonb_array_length(p_checks) not between 1 and 3 then
    raise exception 'malformed checks: expected an array of 1 to 3 entries';
  end if;
  if p_log is not null and jsonb_typeof(p_log) <> 'object' then
    raise exception 'malformed log: expected a JSON object';
  end if;

  v_full := table_is_full('public.rate_limits', 200000);

  for v_check in select * from jsonb_array_elements(p_checks) loop
    v_key := v_check->>'key';
    v_max := (v_check->>'max')::int;

    if v_key is null or v_max is null then
      raise exception 'malformed check entry';
    end if;
    if v_max not between 0 and 1000000 then
      raise exception 'check entry out of bounds';
    end if;
    -- One increment per bucket per call.
    if v_key = any (v_seen) then
      raise exception 'duplicate rate-limit key';
    end if;
    v_seen := v_seen || v_key;

    -- The window is a property of the bucket, never of the request, and a
    -- key is exactly what the app builds: tier, then a 16-hex address hash.
    v_window := case
      when v_key ~ '^s?m:(trusted|default):([0-9a-f]{16}|anon)$' then 60
      when v_key ~ '^s?d:([0-9a-f]{16}|anon)$' then 86400
      when v_key in ('g:d', 'sg:d') then 86400
    end;
    if v_window is null then
      raise exception 'unknown rate-limit key';
    end if;

    -- Table full: do not create buckets for addresses not seen before. The
    -- site-wide bucket exists already, so the spend cap still holds.
    if v_full and not exists (select 1 from rate_limits where key = v_key) then
      continue;
    end if;

    insert into rate_limits as r (key, window_start, count)
    values (v_key, v_now, 1)
    on conflict (key) do update
      set count = case when r.window_start <= v_now - make_interval(secs => v_window)
                       then 1 else least(r.count + 1, 2000000000) end,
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

  if p_log is not null and not table_is_full('public.request_log', 2000000) then
    insert into request_log
      (scope, path, target_host, target_url, tier, allowed, violated_key, ip_hash, user_agent)
    values (
      case when p_log->>'scope' in ('api', 'spa') then p_log->>'scope' else 'api' end,
      left(p_log->>'path', 200),
      left(p_log->>'target_host', 255),
      left(p_log->>'target_url', 2048),
      case when p_log->>'tier' in ('trusted', 'default') then p_log->>'tier' else 'default' end,
      v_allowed,
      v_violated,
      left(coalesce(p_log->>'ip_hash', 'anon'), 64),
      left(p_log->>'user_agent', 300)
    );
  end if;

  return jsonb_build_object('allowed', v_allowed, 'violated_key', v_violated, 'retry_after', v_retry_out);
end;
$function$;

-- ── grants: unchanged, restated ──────────────────────────────────────
revoke execute on function public.log_error(jsonb) from public, authenticated;
revoke execute on function public.check_rate_limits(jsonb, jsonb) from public, authenticated;
grant execute on function public.log_error(jsonb) to anon, service_role;
grant execute on function public.check_rate_limits(jsonb, jsonb) to anon, service_role;
revoke all on public.rate_limits, public.request_log, public.error_log from anon, authenticated;

-- ── retention: expired per-minute buckets go hourly ──────────────────
select cron.schedule(
  'purge_minute_buckets',
  '5 * * * *',
  $$delete from public.rate_limits where key ~ '^s?m:' and window_start < now() - interval '10 minutes'$$
);

notify pgrst, 'reload schema';
