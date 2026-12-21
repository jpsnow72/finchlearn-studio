/**
 * Studio #618 regression: the stored cloud base revision ends in Z
 * (client ISO from the insert) while PostgREST reads the same row
 * back with a +00:00 offset. String comparison read the same instant
 * as a newer cloud revision, so every post-insert edit
 * false-conflicted and no update was ever sent. Revision tokens must
 * compare as parsed instants; genuinely different instants must
 * still conflict.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  existing: null as { updated_at: string; user_id: string } | null,
  updatePayloads: [] as Array<Record<string, unknown>>,
  eqCalls: [] as Array<[string, unknown]>,
  updatedRows: [] as Array<{ updated_at: string }>,
}));

vi.mock("../supabase", () => ({
  supabaseEnabled: true,
  supabase: {
    auth: {
      getUser: async () => ({ data: { user: { id: "user-a" } } }),
      getSession: async () => ({ data: { session: null } }),
    },
    from: () => {
      let mode: "read" | "update" = "read";
      const builder = {
        select: () => {
          if (mode === "update") {
            return Promise.resolve({ data: mock.updatedRows, error: null });
          }
          return builder;
        },
        eq: (column: string, value: unknown) => {
          mock.eqCalls.push([column, value]);
          return builder;
        },
        maybeSingle: async () => ({ data: mock.existing, error: null }),
        update: (payload: Record<string, unknown>) => {
          mode = "update";
          mock.updatePayloads.push(payload);
          return builder;
        },
        insert: async () => ({ error: null }),
      };
      return builder;
    },
  },
}));

import {
  decideProjectOpen,
  revisionTokensEqual,
  syncProjectToCloud,
} from "../cloud.js";

const project = { id: "project-1", name: "Renamed video" } as never;
const storedZ = "2026-12-21T03:50:50.802Z";
const readBackOffset = "2026-12-21T03:50:50.802+00:00";

beforeEach(() => {
  mock.existing = null;
  mock.updatePayloads = [];
  mock.eqCalls = [];
  mock.updatedRows = [{ updated_at: "2026-12-21T03:55:00.000+00:00" }];
});

describe("Studio #618 revision token formats", () => {
  it("treats Z and +00:00 spellings of one instant as equal", () => {
    expect(revisionTokensEqual(storedZ, readBackOffset)).toBe(true);
    expect(revisionTokensEqual(readBackOffset, storedZ)).toBe(true);
    expect(revisionTokensEqual(null, null)).toBe(true);
    expect(revisionTokensEqual(storedZ, null)).toBe(false);
    expect(revisionTokensEqual(null, readBackOffset)).toBe(false);
  });

  it("still treats genuinely different instants as different", () => {
    expect(
      revisionTokensEqual(storedZ, "2026-12-21T03:50:51.802+00:00"),
    ).toBe(false);
    expect(
      revisionTokensEqual("2026-12-21T04:50:50.802Z", readBackOffset),
    ).toBe(false);
  });

  it("saves a post-insert edit instead of false-conflicting on format", async () => {
    mock.existing = { updated_at: readBackOffset, user_id: "user-a" };
    const result = await syncProjectToCloud(project, {
      expectedUpdatedAt: storedZ,
      expectedUserId: "user-a",
    });
    expect(result.status).toBe("saved");
    expect(mock.updatePayloads).toHaveLength(1);
    expect(mock.updatePayloads[0]?.name).toBe("Renamed video");
    // The conditional filter carries the cloud-returned spelling.
    expect(mock.eqCalls).toContainEqual(["updated_at", readBackOffset]);
    if (result.status === "saved") {
      expect(result.updatedAt).toBe("2026-12-21T03:55:00.000+00:00");
    }
  });

  it("conflicts and writes nothing when the cloud instant really moved", async () => {
    mock.existing = {
      updated_at: "2026-12-21T04:50:50.802+00:00",
      user_id: "user-a",
    };
    const result = await syncProjectToCloud(project, {
      expectedUpdatedAt: storedZ,
      expectedUserId: "user-a",
    });
    expect(result).toEqual({
      status: "conflict",
      cloudUpdatedAt: "2026-12-21T04:50:50.802+00:00",
    });
    expect(mock.updatePayloads).toHaveLength(0);
  });

  it("opens the local copy when cloud and base are one instant in two formats", () => {
    expect(
      decideProjectOpen({
        localUpdatedAt: "2026-12-21T03:52:00.000Z",
        localCloudBaseUpdatedAt: storedZ,
        cloudUpdatedAt: readBackOffset,
      }),
    ).toBe("local");
    expect(
      decideProjectOpen({
        localUpdatedAt: storedZ,
        localCloudBaseUpdatedAt: null,
        cloudUpdatedAt: readBackOffset,
      }),
    ).toBe("local");
  });

  it("still conflicts on open when the cloud instant is genuinely newer", () => {
    expect(
      decideProjectOpen({
        localUpdatedAt: "2026-12-21T03:52:00.000Z",
        localCloudBaseUpdatedAt: storedZ,
        cloudUpdatedAt: "2026-12-21T04:50:50.802+00:00",
      }),
    ).toBe("conflict");
    expect(
      decideProjectOpen({
        localUpdatedAt: storedZ,
        localCloudBaseUpdatedAt: storedZ,
        cloudUpdatedAt: "2026-12-21T04:50:50.802+00:00",
      }),
    ).toBe("cloud");
  });
});
