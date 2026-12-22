import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Studio #627 item 1: migration 0108 settled a pool-funded generation
// by inserting the ai_usage charge and marking the reservation
// completed, then swallowed promo_consume_topup errors, so a failed
// promo debit still completed the generation. Migration 0110 cannot
// run against a live database in a build lane, so pin its structure:
// the debit runs first, its failure returns debit_failed with no
// charge and no completion, and the attempt binding from #620 stays.
const MIGRATION = readFileSync(
  fileURLToPath(
    new URL(
      "../../../../supabase/migrations/0110_ai_generation_promo_debit.sql",
      import.meta.url,
    ),
  ),
  "utf8",
);

describe("ai generation promo debit migration (#627)", () => {
  it("runs the promo debit before the charge and the completion mark", () => {
    const debit = MIGRATION.indexOf(
      "perform public.promo_consume_topup(p_user_id, p_unit, p_idempotency_key)",
    );
    const charge = MIGRATION.indexOf("insert into public.ai_usage");
    const complete = MIGRATION.indexOf("set state = 'completed'");
    expect(debit).toBeGreaterThan(-1);
    expect(charge).toBeGreaterThan(debit);
    expect(complete).toBeGreaterThan(debit);
  });

  it("returns debit_failed on a debit error instead of swallowing it", () => {
    expect(MIGRATION).toContain("'outcome', 'debit_failed'");
    expect(MIGRATION).toContain("exception when others then");
    // The 0108 swallow (exception mapped to null, settle continues)
    // must not survive in the replacement function.
    expect(MIGRATION).not.toContain("then\n      null;");
    const failureReturn = MIGRATION.indexOf("'outcome', 'debit_failed'");
    const charge = MIGRATION.indexOf("insert into public.ai_usage");
    expect(failureReturn).toBeGreaterThan(-1);
    expect(failureReturn).toBeLessThan(charge);
  });

  it("keeps settle bound to the request hash and reservation attempt", () => {
    expect(MIGRATION).toContain("existing.request_hash <> p_request_hash");
    expect(MIGRATION).toContain(
      "existing.attempt_id is distinct from p_attempt_id",
    );
    expect(MIGRATION).toContain(
      "grant execute on function public.settle_ai_generation(uuid, text, text, text, jsonb, uuid) to service_role;",
    );
  });

  it("only debits pool-funded reservations", () => {
    const guard = MIGRATION.indexOf("if existing.pool_funded then");
    const debit = MIGRATION.indexOf(
      "perform public.promo_consume_topup(p_user_id, p_unit, p_idempotency_key)",
    );
    expect(guard).toBeGreaterThan(-1);
    expect(debit).toBeGreaterThan(guard);
  });
});
