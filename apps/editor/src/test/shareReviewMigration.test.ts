import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// The concurrency and revocation fixes for issue #621 live in SQL, which this
// lane cannot run against a live database. These assertions pin the security
// critical structure of the migration so a future edit cannot silently drop
// the advisory locks or the revoked-token guard.
const MIGRATION = readFileSync(
  fileURLToPath(
    new URL(
      "../../../../supabase/migrations/0046_share_review_revocation_and_rate_limit.sql",
      import.meta.url,
    ),
  ),
  "utf8",
);

describe("share review migration hardening (#621)", () => {
  it("serializes comment admission with advisory locks taken before the rate-limit counts", () => {
    const tokenLock = MIGRATION.indexOf("pg_advisory_xact_lock(1, hashtext(v_hash))");
    const ipLock = MIGRATION.indexOf("pg_advisory_xact_lock(2, hashtext(v_ip_hash))");
    const tokenCount = MIGRATION.indexOf("select count(*) into v_token_recent");
    const ipCount = MIGRATION.indexOf("select count(*) into v_ip_recent");

    expect(tokenLock).toBeGreaterThan(-1);
    expect(ipLock).toBeGreaterThan(-1);
    expect(tokenCount).toBeGreaterThan(-1);
    expect(ipCount).toBeGreaterThan(-1);

    // Locks must be acquired before either count to close the race.
    expect(tokenLock).toBeLessThan(tokenCount);
    expect(tokenLock).toBeLessThan(ipCount);
    expect(ipLock).toBeLessThan(tokenCount);
    expect(ipLock).toBeLessThan(ipCount);
  });

  it("serializes enable/disable per token and revalidates the link under a row lock", () => {
    expect(MIGRATION).toContain("pg_advisory_xact_lock(3, hashtext(v_hash))");
    expect(MIGRATION).toContain("for update;");
    expect(MIGRATION).toContain(
      "grant execute on function public.post_share_review_comment(text, text, text, integer, text) to anon, authenticated;",
    );
  });

  it("refuses to re-enable a previously revoked token", () => {
    expect(MIGRATION).toContain("v_existing_revoked_at");
    expect(MIGRATION).toContain("p_enabled and v_existing_revoked_at is not null");
    expect(MIGRATION).toContain("raise exception 'revoked_share_token'");
  });

  it("prefers the trusted Cloudflare IP over client-forged x-forwarded-for (#621)", () => {
    const cfIdx = MIGRATION.indexOf("v_headers->>'cf-connecting-ip'");
    const xffIdx = MIGRATION.indexOf("v_headers->>'x-forwarded-for'");
    expect(cfIdx).toBeGreaterThan(-1);
    expect(xffIdx).toBeGreaterThan(-1);
    // The Cloudflare-set header must win when both are present.
    expect(cfIdx).toBeLessThan(xffIdx);
  });
});

it("serializes project revocation and rotation, retiring prior tokens before insert", () => {
  const sql = readFileSync(fileURLToPath(new URL(
    "../../../../supabase/migrations/0109_project_review_links.sql", import.meta.url,
  )), "utf8");
  const [rotate, revoke] = sql.split("create or replace function public.revoke_project_review_links");
  for (const body of [rotate, revoke]) {
    expect(body).toMatch(/pg_advisory_xact_lock\(4, hashtext\(v_uid::text \|\| ':' \|\| trim\(p_project_id\)\)\);[\s\S]*update public.studio_share_links set revoked_at = now\(\)\s+where owner_id = v_uid and project_id = trim\(p_project_id\)\s+and revoked_at is null/);
  }
  expect(rotate).toMatch(/if p_enabled then\s+update[^;]+token_hash <> v_hash;[\s\S]*insert into public.studio_share_links/);
});
