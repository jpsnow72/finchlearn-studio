import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Migration 0108 cannot run against a live database in a build lane.
// Pin the security-critical structure: settle/release bound to the
// reserving request hash, reservations counted across every allowance
// unit, and service-role-only execution.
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
  it("binds settle and release to the reserving request hash", () => {
    expect(MIGRATION).toContain("existing.request_hash <> p_request_hash");
    expect(MIGRATION).toContain("and request_hash = p_request_hash");
    expect(MIGRATION).toContain(
      "grant execute on function public.settle_ai_generation(uuid, text, text, text, jsonb) to service_role;",
    );
  });

  it("counts active reservations across every allowance unit", () => {
    const reservedCount = MIGRATION.slice(MIGRATION.indexOf("reserved_count"));
    expect(reservedCount).toContain("unit = any (p_units)");
  });
});
