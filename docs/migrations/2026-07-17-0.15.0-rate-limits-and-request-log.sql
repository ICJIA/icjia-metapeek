-- ═══════════════════════════════════════════════════════════════════
-- 0.15.0 / 0.17.x — rate-limit counters + request log
--
-- The record of what is deployed in the Supabase `metapeek` project
-- (ref yncuzxstzcnfhmfciwqz), captured from the live database on 2026-12-12
-- (pg_get_functiondef + information_schema) during the 0.19.0 audit.
--
-- Until then this schema existed only in the database and, partially, in
-- docs/plans/2026-07-17-rate-limiting-and-fixes-design.md — which describes
-- the original one-argument check_rate_limits(jsonb). The deployed function
-- takes two arguments (the second is the request_log row), so a project
-- rebuilt from the plan alone would reject every call the app makes.
--
-- Verified on 2026-12-12: only the two-argument overload exists; anon and
-- authenticated have no EXECUTE on it and no privileges on any table; RLS is
-- enabled on all three tables with no policies (service role only);
-- search_path is pinned on both SECURITY DEFINER functions.
--
-- Run this before 2026-08-24-0.18.0-error-log-and-status-summary.sql.
-- ═══════════════════════════════════════════════════════════════════

-- ── rate_limits: one row per bucket key, fixed window, reset in place ──
create table public.rate_limits (
  key text primary key,
  window_start timestamptz not null default now(),
  count integer not null default 1
);

alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

-- ── request_log: one row per rate-limited API request (allowed or denied) ──
-- target_url arrives already redacted and stripped of control characters
-- (shared/rate-limit-core.mjs, since 0.19.0); ip_hash is a truncated SHA-256,
-- raw addresses are never stored.
create table public.request_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  scope text not null,
  path text,
  target_host text,
  target_url text,
  tier text not null,
  allowed boolean not null,
  violated_key text,
  ip_hash text not null,
  user_agent text
);

alter table public.request_log enable row level security;
revoke all on public.request_log from anon, authenticated;

create index request_log_at_idx on public.request_log using btree (at);
create index request_log_target_host_idx on public.request_log using btree (target_host);

-- ── check_rate_limits: atomic check-and-increment, plus the log row ──
-- Buckets are consumed in order and the loop exits at the first violation,
-- so an abuser cannot drain the shared daily budget faster than their own
-- per-minute cap.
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
  for v_check in select * from jsonb_array_elements(p_checks) loop
    v_key    := v_check->>'key';
    v_window := (v_check->>'window_seconds')::int;
    v_max    := (v_check->>'max')::int;

    if v_key is null or v_window is null or v_max is null then
      raise exception 'malformed check entry: %', v_check;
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

-- New functions grant EXECUTE to PUBLIC by default — take it away.
revoke execute on function public.check_rate_limits(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.check_rate_limits(jsonb, jsonb) to service_role;

-- ── retention ──
select cron.schedule(
  'purge_rate_limits',
  '10 4 * * *',
  $$delete from public.rate_limits where window_start < now() - interval '2 days'$$
);
select cron.schedule(
  'purge_request_log',
  '20 4 * * *',
  $$delete from public.request_log where at < now() - interval '90 days'$$
);
