-- =============================================================================
-- PhysioResearch — Fase 6 Módulo E: Rate limiting atómico multi-instancia (RPC)
-- =============================================================================

create or replace function public.consume_api_rate_limit(
  p_bucket_key text,
  p_limit integer,
  p_window_ms integer
)
returns table (
  allowed boolean,
  remaining integer,
  retry_after_seconds integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.now();
  v_window interval := (greatest(p_window_ms, 1000)::double precision / 1000.0) * interval '1 second';
  v_count integer;
  v_reset_at timestamptz;
  v_retry integer;
begin
  if p_limit <= 0 then
    return query select
      false,
      0,
      greatest(1, pg_catalog.ceil(p_window_ms::double precision / 1000.0)::integer);
    return;
  end if;

  insert into public.api_rate_limits (bucket_key, count, reset_at)
  values (p_bucket_key, 1, v_now + v_window)
  on conflict (bucket_key) do update
  set
    count = case
      when public.api_rate_limits.reset_at <= v_now then 1
      else least(public.api_rate_limits.count + 1, p_limit + 1)
    end,
    reset_at = case
      when public.api_rate_limits.reset_at <= v_now then v_now + v_window
      else public.api_rate_limits.reset_at
    end
  returning public.api_rate_limits.count, public.api_rate_limits.reset_at
  into v_count, v_reset_at;

  v_retry := greatest(
    1,
    pg_catalog.ceil(pg_catalog.date_part('epoch', v_reset_at - v_now))::integer
  );

  if v_count > p_limit then
    return query select false, 0, v_retry;
  else
    return query select true, greatest(0, p_limit - v_count), v_retry;
  end if;
end;
$$;

revoke all on function public.consume_api_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_api_rate_limit(text, integer, integer) to service_role;
