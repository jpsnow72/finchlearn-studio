import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Migration 0108 cannot run against a live database in a build lane.
// Pin the security-critical structure: settle/release bound to the
// reserving request hash AND a unique reservation attempt id, the
// attempt id rotating on reclaim, the promo pool draw inside settle,
// reservations counted across every allowance unit, and
// service-role-only execution.
const MIGRATION = readFileSync(
  fileURLToPath(
    new URL(
      "../../../../supabase/migrations/0108_ai_generation_reservations.sql",
      import.meta.url,
    ),
  ),
  "utf8",
);

describe("ai generation reservation migration (#620 review)", () => {
  it("binds settle and release to the request hash and a unique attempt id", () => {
    expect(MIGRATION).toContain("existing.request_hash <> p_request_hash");
    expect(MIGRATION).toContain("existing.attempt_id is distinct from p_attempt_id");
    expect(MIGRATION).toContain("and request_hash = p_request_hash");
    expect(MIGRATION).toContain("attempt_id is not distinct from p_attempt_id");
    expect(MIGRATION).toContain("attempt_id = excluded.attempt_id");
    expect(MIGRATION).toContain(
      "grant execute on function public.settle_ai_generation(uuid, text, text, text, jsonb, uuid) to service_role;",
    );
    expect(MIGRATION).toContain(
      "grant execute on function public.release_ai_generation(uuid, text, text, text, uuid) to service_role;",
    );
  });

  it("draws the promo pool atomically inside settle", () => {
    expect(MIGRATION).toContain("perform public.promo_consume_topup(p_user_id, p_unit, p_idempotency_key)");
    expect(MIGRATION).toContain("if existing.pool_funded then");
  });

  it("counts active reservations across every allowance unit", () => {
    const reservedCount = MIGRATION.slice(MIGRATION.indexOf("reserved_count"));
    expect(reservedCount).toContain("unit = any (p_units)");
  });
});
