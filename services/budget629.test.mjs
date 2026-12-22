// Studio #629 regression tests: retained artefact disk budgets and
// encoder output caps for the ingest service. The budget decisions are
// pure functions in jobAccess.mjs (the ingest server measures the real
// job directories, feeds entries in, and applies the evictions), so
// they are pinned here without a live service or ffmpeg.
import { describe, expect, it } from "vitest";
import {
  retainedUsage,
  selectEvictions,
  overRetainedBudget,
  withOutputSizeLimit,
  assertOutputWithinCap,
  MAX_RETAINED_PER_ACCOUNT_BYTES,
  MAX_RETAINED_PER_PROCESS_BYTES,
  MAX_PROXY_OUTPUT_BYTES,
  MAX_THUMBNAIL_OUTPUT_BYTES,
  FAILED_JOB_RETENTION_MS,
  DONE_JOB_RETENTION_MS,
} from "./jobAccess.mjs";

const GB = 1024 ** 3;
const NOW = 100 * 3600_000;
const entry = (id, owner, status, bytes, ageMs = 0) => ({
  id,
  owner,
  status,
  bytes,
  updatedAtMs: NOW - ageMs,
});
const budgets = { perAccountBytes: 10, perProcessBytes: 25 };

describe("retained artefact budgets (#629)", () => {
  it("configures a per account budget below the per process budget", () => {
    expect(MAX_RETAINED_PER_ACCOUNT_BYTES).toBe(8 * GB);
    expect(MAX_RETAINED_PER_PROCESS_BYTES).toBe(32 * GB);
    expect(MAX_PROXY_OUTPUT_BYTES).toBe(2 * GB);
    expect(MAX_THUMBNAIL_OUTPUT_BYTES).toBe(64 * 1024 ** 2);
    expect(FAILED_JOB_RETENTION_MS).toBeLessThan(DONE_JOB_RETENTION_MS);
  });

  it("sums retained bytes per owner and in total, retained artefacts included", () => {
    const usage = retainedUsage([
      entry("a", "u1", "done", 7),
      entry("b", "u1", "failed", 3),
      entry("c", "u2", "done", 5),
    ]);
    expect(usage.total).toBe(15);
    expect(usage.byOwner.get("u1")).toBe(10);
    expect(usage.byOwner.get("u2")).toBe(5);
  });

  it("normal under-budget ingest: nothing evicted, admission allowed", () => {
    const entries = [
      entry("a", "u1", "done", 4, 1000),
      entry("b", "u1", "queued", 3),
      entry("c", "u2", "running", 2),
    ];
    expect(selectEvictions(entries, { ...budgets, now: NOW })).toEqual([]);
    expect(overRetainedBudget(entries, "u1", budgets)).toBe(false);
    expect(overRetainedBudget(entries, "u2", budgets)).toBe(false);
  });

  it("evicts a retained done job oldest first when the account is over budget", () => {
    const entries = [
      entry("newer", "u1", "done", 6, 1000),
      entry("older", "u1", "done", 6, 5000),
      entry("other", "u2", "done", 6, 9000),
    ];
    // u1 holds 12 of a 10 byte account budget: only u1's oldest goes.
    expect(selectEvictions(entries, { ...budgets, now: NOW })).toEqual(["older"]);
  });

  it("evicts across owners, oldest first, when the process is over budget", () => {
    const entries = [
      entry("a", "u1", "done", 9, 1000),
      entry("b", "u2", "failed", 9, 4000),
      entry("c", "u3", "done", 9, 2000),
    ];
    // Total 27 of 25: the single oldest retained job (b) is evicted.
    expect(selectEvictions(entries, { ...budgets, now: NOW })).toEqual(["b"]);
  });

  it("never evicts queued or running jobs, and admission refuses when only active jobs hold the volume", () => {
    const entries = [
      entry("a", "u1", "running", 20),
      entry("b", "u1", "queued", 10),
    ];
    expect(selectEvictions(entries, { ...budgets, now: NOW })).toEqual([]);
    expect(overRetainedBudget(entries, "u1", budgets)).toBe(true);
  });

  it("admission is allowed when evicting retained artefacts brings the owner under budget", () => {
    const entries = [
      entry("old", "u1", "done", 9, 9000),
      entry("live", "u1", "running", 5),
    ];
    expect(overRetainedBudget(entries, "u1", budgets)).toBe(false);
    expect(selectEvictions(entries, { ...budgets, now: NOW })).toEqual(["old"]);
  });

  it("expires failed jobs after the short retention and done jobs after 24 hours", () => {
    const entries = [
      entry("failed-old", "u1", "failed", 1, FAILED_JOB_RETENTION_MS + 1),
      entry("failed-new", "u1", "failed", 1, 1000),
      entry("done-old", "u1", "done", 1, DONE_JOB_RETENTION_MS + 1),
      entry("done-new", "u1", "done", 1, 3600_000),
    ];
    const evicted = selectEvictions(entries, { ...budgets, now: NOW });
    expect(evicted).toContain("failed-old");
    expect(evicted).toContain("done-old");
    expect(evicted).not.toContain("failed-new");
    expect(evicted).not.toContain("done-new");
  });
});

describe("encoder output caps (#629)", () => {
  it("inserts the ffmpeg -fs limit before the output path without mutating the input", () => {
    const args = ["-y", "-i", "in.mp4", "out.mp4"];
    const capped = withOutputSizeLimit(args, 1234);
    expect(capped).toEqual(["-y", "-i", "in.mp4", "-fs", "1234", "out.mp4"]);
    expect(args).toEqual(["-y", "-i", "in.mp4", "out.mp4"]);
  });

  it("accepts output at or under the cap and rejects output over it", () => {
    expect(() => assertOutputWithinCap(100, 100, "proxy")).not.toThrow();
    expect(() => assertOutputWithinCap(101, 100, "proxy")).toThrow(/encoder limit/);
  });
});
