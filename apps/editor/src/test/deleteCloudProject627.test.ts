/**
 * Studio #627 item 2: deleteCloudProject must go through the
 * delete_studio_project RPC, which revokes the project's review
 * links in the same server-side operation, instead of deleting the
 * studio_projects row directly and leaving the links live.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  rpcCalls: [] as Array<{ fn: string; params: Record<string, unknown> }>,
  rpcError: null as { message: string } | null,
  fromCalls: [] as string[],
  userId: "user-a" as string | null,
}));

vi.mock("../supabase", () => ({
  supabaseEnabled: true,
  supabase: {
    auth: {
      getUser: async () => ({ data: { user: mock.userId ? { id: mock.userId } : null } }),
      getSession: async () => ({ data: { session: null } }),
    },
    rpc: async (fn: string, params: Record<string, unknown>) => {
      mock.rpcCalls.push({ fn, params });
      return { data: true, error: mock.rpcError };
    },
    from: (table: string) => {
      mock.fromCalls.push(table);
      throw new Error("deleteCloudProject must not touch tables directly");
    },
  },
}));

import { deleteCloudProject } from "../cloud.js";

beforeEach(() => {
  mock.rpcCalls = [];
  mock.rpcError = null;
  mock.fromCalls = [];
  mock.userId = "user-a";
});

describe("deleteCloudProject (#627)", () => {
  it("deletes through the revoking RPC and never deletes the row directly", async () => {
    await expect(
      deleteCloudProject("project-1", { expectedUserId: "user-a" }),
    ).resolves.toBe(true);
    expect(mock.rpcCalls).toEqual([
      { fn: "delete_studio_project", params: { p_project_id: "project-1" } },
    ]);
    expect(mock.fromCalls).toEqual([]);
  });

  it("reports failure when the RPC fails, so callers do not claim a delete that left links live", async () => {
    mock.rpcError = { message: "function does not exist" };
    await expect(
      deleteCloudProject("project-1", { expectedUserId: "user-a" }),
    ).resolves.toBe(false);
  });

  it("does not call the RPC when the account changed", async () => {
    await expect(
      deleteCloudProject("project-1", { expectedUserId: "user-b" }),
    ).resolves.toBe(false);
    expect(mock.rpcCalls).toEqual([]);
  });
});
