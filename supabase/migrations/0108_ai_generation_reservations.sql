-- Studio #620: atomic allowance reservation for AI image generation.
--
-- Before this migration the generate service checked the monthly
-- allowance, called the provider, then recorded usage. A completed
-- idempotency key bypassed the allowance check and re-ran the
-- provider for free, and concurrent requests could all observe the
-- same remaining balance before any of them recorded spend.
--
-- This migration adds a reservation ledger plus three RPCs the
-- service calls with the service role:
--   reserve_ai_generation  - atomically (per-user advisory lock)
--     returns a prior completed result for a duplicate key, reports
--     an in-flight duplicate, denies when usage plus active
--     reservations exhaust the allowance, or records a reservation
--     BEFORE any provider work.
--   settle_ai_generation   - marks the reservation completed with
--     its stored result and inserts the ai_usage charge in the same
--     transaction, so a key is charged exactly once.
--   release_ai_generation  - frees a reservation after a failed
--     generation so the same key may retry without being charged.
--
-- Apply BEFORE deploying the updated finch-generate service: the
-- service fails closed (503 metering_unavailable) when the reserve
-- RPC is missing, rather than generating unmetered. Do not apply
-- from a build lane; the coordinator applies with read-back.

create table if not exists public.ai_generation_reservations (
  user_id uuid not null,
  unit text not null,
  idempotency_key text not null,
  request_hash text not null,
  state text not null check (state in ('reserved', 'completed', 'released')),
  result jsonb,
  pool_funded boolean not null default false,
  period_start timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz,
  primary key (user_id, unit, idempotency_key)
);

alter table public.ai_generation_reservations enable row level security;
-- No policies: only the service role (which bypasses RLS) touches
-- this table, through the RPCs below.

create or replace function public.reserve_ai_generation(
  p_user_id uuid,
  p_unit text,
  p_idempotency_key text,
  p_request_hash text,
  p_units text[],
  p_allowance integer,
  p_pool_remaining integer,
  p_period_start timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  existing public.ai_generation_reservations%rowtype;
  used_count integer;
  reserved_count integer;
  pool_funded boolean := false;
begin
  -- Serialize admission per account so the count-and-reserve below
  -- cannot race a concurrent request for the same user.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 620));

  select * into existing
    from public.ai_generation_reservations
   where user_id = p_user_id
     and unit = p_unit
     and idempotency_key = p_idempotency_key
   for update;

  if found and existing.state = 'completed' then
    if existing.request_hash <> p_request_hash then
      return jsonb_build_object('outcome', 'conflict');
    end if;
    return jsonb_build_object(
      'outcome', 'completed',
      'result', existing.result,
      'pool_funded', existing.pool_funded
    );
  end if;

  if found and existing.state = 'reserved' and existing.expires_at > now() then
    if existing.request_hash <> p_request_hash then
      return jsonb_build_object('outcome', 'conflict');
    end if;
    return jsonb_build_object('outcome', 'in_progress');
  end if;

  -- A charge recorded before this migration (or by another path) for
  -- the same key has no stored result to replay. Refuse rather than
  -- re-running the provider uncharged; the caller uses a fresh key.
  if exists (
    select 1 from public.ai_usage
     where user_id = p_user_id
       and unit = p_unit
       and idempotency_key = p_idempotency_key
  ) then
    return jsonb_build_object('outcome', 'legacy_completed');
  end if;

  if p_allowance is not null then
    select count(*) into used_count
      from public.ai_usage
     where user_id = p_user_id
       and unit = any (p_units)
       and created_at >= p_period_start;

    select count(*) into reserved_count
      from public.ai_generation_reservations
     where user_id = p_user_id
       and unit = any (p_units)
       and state = 'reserved'
       and expires_at > now();

    if used_count + reserved_count >= p_allowance + greatest(coalesce(p_pool_remaining, 0), 0) then
      return jsonb_build_object('outcome', 'denied');
    end if;
    pool_funded := used_count + reserved_count >= p_allowance;
  end if;

  insert into public.ai_generation_reservations (
    user_id, unit, idempotency_key, request_hash, state, result,
    pool_funded, period_start, expires_at, updated_at
  ) values (
    p_user_id, p_unit, p_idempotency_key, p_request_hash, 'reserved',
    null, pool_funded, p_period_start, now() + interval '10 minutes', now()
  )
  on conflict (user_id, unit, idempotency_key) do update
     set request_hash = excluded.request_hash,
         state = 'reserved',
         result = null,
         pool_funded = excluded.pool_funded,
         period_start = excluded.period_start,
         expires_at = excluded.expires_at,
         updated_at = now();

  return jsonb_build_object('outcome', 'reserved', 'pool_funded', pool_funded);
end;
$$;

create or replace function public.settle_ai_generation(
  p_user_id uuid,
  p_unit text,
  p_idempotency_key text,
  p_request_hash text,
  p_result jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  existing public.ai_generation_reservations%rowtype;
begin
  select * into existing
    from public.ai_generation_reservations
   where user_id = p_user_id
     and unit = p_unit
     and idempotency_key = p_idempotency_key
   for update;

  if not found then
    return jsonb_build_object('outcome', 'missing');
  end if;
  -- Bound to the reserving request: a stale settler whose reservation
  -- expired and was reclaimed by a different request must not settle
  -- (or charge) the new reservation with its own result.
  if existing.request_hash <> p_request_hash then
    return jsonb_build_object('outcome', 'missing');
  end if;
  if existing.state = 'completed' then
    return jsonb_build_object(
      'outcome', 'completed',
      'result', existing.result,
      'pool_funded', existing.pool_funded
    );
  end if;
  if existing.state <> 'reserved' then
    return jsonb_build_object('outcome', 'missing');
  end if;

  insert into public.ai_usage (user_id, unit, idempotency_key)
  values (p_user_id, p_unit, p_idempotency_key)
  on conflict (user_id, unit, idempotency_key) do nothing;

  update public.ai_generation_reservations
     set state = 'completed',
         result = p_result,
         expires_at = null,
         updated_at = now()
   where user_id = p_user_id
     and unit = p_unit
     and idempotency_key = p_idempotency_key;

  return jsonb_build_object(
    'outcome', 'settled',
    'result', p_result,
    'pool_funded', existing.pool_funded
  );
end;
$$;

create or replace function public.release_ai_generation(
  p_user_id uuid,
  p_unit text,
  p_idempotency_key text,
  p_request_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.ai_generation_reservations
     set state = 'released',
         result = null,
         expires_at = null,
         updated_at = now()
   where user_id = p_user_id
     and unit = p_unit
     and idempotency_key = p_idempotency_key
     and request_hash = p_request_hash
     and state = 'reserved';
  return jsonb_build_object('outcome', 'released');
end;
$$;

revoke all on function public.reserve_ai_generation(uuid, text, text, text, text[], integer, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.settle_ai_generation(uuid, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.release_ai_generation(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.reserve_ai_generation(uuid, text, text, text, text[], integer, integer, timestamptz) to service_role;
grant execute on function public.settle_ai_generation(uuid, text, text, text, jsonb) to service_role;
grant execute on function public.release_ai_generation(uuid, text, text, text) to service_role;
