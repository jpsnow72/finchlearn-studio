-- Studio #627 item 1: a failed promo debit must not complete a generation.
--
-- Migration 0108 settled a pool-funded generation by inserting the
-- ai_usage charge and marking the reservation completed BEFORE calling
-- promo_consume_topup, and it swallowed every error from that call
-- (exception when others then null). A pool-funded request whose debit
-- failed still returned the image, recorded monthly usage, and could
-- leave the promo credit unspent.
--
-- This replacement settles in the opposite order:
--   1. Validate the reservation (request hash and attempt id, exactly
--      as in 0108, so a stale attempt can never settle a reclaimed
--      reservation).
--   2. For a pool-funded reservation, call promo_consume_topup FIRST.
--      If it raises, return outcome 'debit_failed' and change nothing:
--      no ai_usage row, no completed reservation, no stored result.
--      The reservation stays 'reserved' under the SAME attempt id, so
--      a retry of the settle with that attempt re-runs the debit and
--      can then settle. promo_consume_topup is keyed by
--      (user, unit, idempotency_key), so re-running it for the same
--      reservation attempt cannot debit the pool twice, and the
--      exception subtransaction rolls back any partial debit work.
--   3. Only after a confirmed debit (or for a non-pool reservation)
--      insert the ai_usage charge and mark the reservation completed,
--      in the same transaction as before.
--
-- Apply BEFORE deploying a generate service that understands the
-- 'debit_failed' outcome; older services already treat any outcome
-- other than 'settled' or 'completed' as a meter write failure and do
-- not return the image, so applying this first is also safe. Do not
-- apply from a build lane; the coordinator applies with read-back.

create or replace function public.settle_ai_generation(
  p_user_id uuid,
  p_unit text,
  p_idempotency_key text,
  p_request_hash text,
  p_result jsonb,
  p_attempt_id uuid default null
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
  if existing.request_hash <> p_request_hash then
    return jsonb_build_object('outcome', 'missing');
  end if;
  if existing.attempt_id is distinct from p_attempt_id then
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

  -- Draw the promo pool BEFORE the charge and the completion mark
  -- (Studio #627): pool-funded settlement is conditional on a
  -- confirmed debit. A debit failure aborts the settle with
  -- 'debit_failed' and leaves the reservation reserved under the
  -- same attempt id, so the caller's retry reconciles against this
  -- attempt instead of completing an undebited generation.
  if existing.pool_funded then
    begin
      perform public.promo_consume_topup(p_user_id, p_unit, p_idempotency_key);
    exception when others then
      return jsonb_build_object(
        'outcome', 'debit_failed',
        'pool_funded', true
      );
    end;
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

revoke all on function public.settle_ai_generation(uuid, text, text, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.settle_ai_generation(uuid, text, text, text, jsonb, uuid) to service_role;
