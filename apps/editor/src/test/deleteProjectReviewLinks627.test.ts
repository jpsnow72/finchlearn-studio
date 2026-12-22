import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Studio #627 item 2: deleting a project used to delete only the
// studio_projects row, leaving its studio_share_links review links
// active for anyone holding the URL. Migration 0111 cannot run
// against a live database in a build lane, so pin its structure: one
// server-side function revokes the project's links and deletes the
// row in the same operation, under the same per-project advisory
// lock as migration 0109, owner-scoped throughout.
const MIGRATION = readFileSync(
  fileURLToPath(
    new URL(
      "../../../../supabase/migrations/0111_delete_project_revokes_review_links.sql",
      import.meta.url,
    ),
  ),
  "utf8",
);

describe("delete project revokes review links migration (#627)", () => {
  it("revokes the project's links before deleting the project row, in one function", () => {
    const revoke = MIGRATION.indexOf(
      "update public.studio_share_links set revoked_at = now()",
    );
    const del = MIGRATION.indexOf("delete from public.studio_projects");
    expect(revoke).toBeGreaterThan(-1);
    expect(del).toBeGreaterThan(revoke);
    expect(MIGRATION).toContain(
      "create or replace function public.delete_studio_project(",
    );
  });

  it("scopes both writes to the authenticated owner", () => {
    expect(MIGRATION).toContain("v_uid uuid := auth.uid()");
    expect(MIGRATION).toContain(
      "where owner_id = v_uid and project_id = trim(p_project_id)",
    );
    expect(MIGRATION).toContain("and user_id = v_uid");
    expect(MIGRATION).toContain("raise exception 'authentication_required'");
  });

  it("serializes against link enable and rotate with the 0109 project lock", () => {
    expect(MIGRATION).toContain(
      "pg_advisory_xact_lock(4, hashtext(v_uid::text || ':' || trim(p_project_id)))",
    );
  });

  it("is executable only by authenticated users", () => {
    expect(MIGRATION).toContain(
      "revoke all on function public.delete_studio_project(text) from public, anon;",
    );
    expect(MIGRATION).toContain(
      "grant execute on function public.delete_studio_project(text) to authenticated;",
    );
  });
});
