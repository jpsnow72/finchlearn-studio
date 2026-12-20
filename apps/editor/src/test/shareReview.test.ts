import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { VideoProject } from "@finch-studio/core";
import {
  addReviewComment,
  buildShareReviewUrl,
  deleteReviewComment,
  disableShareLink,
  enableShareLink,
  formatTimestampMs,
  getProjectReview,
  parseShareReviewToken,
  SHARE_REVIEW_LINK_TTL_DAYS,
  shareReviewExpiryFrom,
  toggleResolveReviewComment,
} from "../shareReview";
import {
  deleteOwnerReviewComment,
  listOwnerProjectReviewComments,
  listTokenReviewComments,
  MAX_COMMENT_BODY_LENGTH,
  postTokenReviewComment,
  resolveOwnerReviewComment,
  syncShareLinkRegistry,
  type ShareReviewBackendClient,
  type ShareReviewTableQuery,
} from "../shareReviewBackend";
import { ShareReviewPanel } from "../components/ShareReviewPanel";
import { useStudioStore } from "../store";

function makeProject(name = "Demo"): VideoProject {
  return {
    id: "p1",
    name,
    scenes: [],
  };
}

describe("shareReview (#35)", () => {
  it("enables and disables a shareable review link without requiring an account", () => {
    const p0 = makeProject("Demo");
    const p1 = enableShareLink(p0);
    const rev1 = getProjectReview(p1);
    expect(rev1.share?.enabled).toBe(true);
    expect(rev1.share?.token).toBeTruthy();

    const url = buildShareReviewUrl("https://studio.finchlearn.com/", rev1.share!.token);
    expect(url).toBe(`https://studio.finchlearn.com/?review=${rev1.share!.token}`);
    expect(parseShareReviewToken(`?review=${rev1.share!.token}`)).toBe(rev1.share!.token);

    const p2 = disableShareLink(p1);
    expect(getProjectReview(p2).share?.enabled).toBe(false);
    expect(getProjectReview(p2).share?.token).toBe(rev1.share?.token);
  });

  it("mints a bounded, expiring link instead of an open-ended grant (#621)", () => {
    const exp = shareReviewExpiryFrom(1_800_000_000_000);
    expect(exp).toBe(new Date(1_800_000_000_000 + SHARE_REVIEW_LINK_TTL_DAYS * 86_400_000).toISOString());
    const p = enableShareLink(makeProject("Demo"));
    const share = getProjectReview(p).share;
    expect(share?.enabled).toBe(true);
    expect(share?.expiresAt).toBeTruthy();
    expect(Date.parse(share!.expiresAt!)).toBeGreaterThan(Date.parse(share!.createdAt));
  });

  it("rotates the token when a disabled link is re-enabled so former holders stay locked out (#621)", () => {
    const p0 = makeProject("Demo");
    const p1 = enableShareLink(p0);
    const firstToken = getProjectReview(p1).share!.token;

    const p2 = disableShareLink(p1);
    expect(getProjectReview(p2).share?.token).toBe(firstToken);

    const p3 = enableShareLink(p2);
    const secondToken = getProjectReview(p3).share!.token;
    expect(secondToken).toBeTruthy();
    expect(secondToken).not.toBe(firstToken);
    expect(getProjectReview(p3).share?.enabled).toBe(true);
  });

  it("adds, sorts, resolves, and deletes timestamped comments", () => {
    let p = makeProject("Demo");
    p = addReviewComment(p, { timeMs: 5200, body: "Second note" });
    p = addReviewComment(p, { timeMs: 1200, authorName: "Alex", body: "First note" });

    const comments = getProjectReview(p).comments ?? [];
    expect(comments).toHaveLength(2);
    expect(comments[0].body).toBe("First note");
    expect(comments[0].authorName).toBe("Alex");
    expect(comments[1].authorName).toBe("Reviewer");

    p = toggleResolveReviewComment(p, comments[0].id);
    expect(getProjectReview(p).comments?.[0].resolved).toBe(true);

    p = deleteReviewComment(p, comments[0].id);
    expect(getProjectReview(p).comments).toHaveLength(1);
  });

  it("formats timestamps as mm:ss", () => {
    expect(formatTimestampMs(0)).toBe("00:00");
    expect(formatTimestampMs(65000)).toBe("01:05");
  });
});

function createMockBackendClient() {
  const links = new Map<string, { projectId: string; enabled: boolean }>();
  const rows: Array<{
    id: string;
    token: string;
    project_id: string;
    scene_id: string | null;
    time_ms: number | null;
    author_name: string;
    body: string;
    created_at: string;
    resolved: boolean;
    deleted_at: string | null;
  }> = [];

  const client: ShareReviewBackendClient = {
    async rpc(fn, params = {}) {
      if (fn === "upsert_share_review_link") {
        links.set(String(params.p_token), {
          projectId: String(params.p_project_id),
          enabled: Boolean(params.p_enabled),
        });
        return { data: "link-1", error: null };
      }
      if (fn === "list_share_review_comments") {
        const link = links.get(String(params.p_token));
        if (!link || !link.enabled) {
          return { data: null, error: { message: "invalid_or_revoked_share_token" } };
        }
        return {
          data: rows.filter((r) => r.token === params.p_token && r.deleted_at === null),
          error: null,
        };
      }
      if (fn === "post_share_review_comment") {
        const link = links.get(String(params.p_token));
        if (!link || !link.enabled) {
          return { data: null, error: { message: "invalid_or_revoked_share_token" } };
        }
        const row = {
          id: `c_${rows.length + 1}`,
          token: String(params.p_token),
          project_id: link.projectId,
          scene_id: (params.p_scene_id as string | null) ?? null,
          time_ms: (params.p_time_ms as number | null) ?? null,
          author_name: String(params.p_author_name),
          body: String(params.p_body),
          created_at: new Date().toISOString(),
          resolved: false,
          deleted_at: null,
        };
        rows.push(row);
        return { data: [row], error: null };
      }
      return { data: null, error: { message: `unknown rpc: ${fn}` } };
    },
    from() {
      let mode: "select" | "update" = "select";
      let updatePatch: Record<string, unknown> = {};
      let filterProjectId: string | null = null;
      let filterId: string | null = null;
      let onlyActive = false;

      const query: ShareReviewTableQuery = {
        select() {
          mode = "select";
          return query;
        },
        update(values) {
          mode = "update";
          updatePatch = values;
          return query;
        },
        eq(col, val) {
          if (col === "project_id") filterProjectId = String(val);
          if (col === "id") filterId = String(val);
          return query;
        },
        is(col, val) {
          if (col === "deleted_at" && val === null) onlyActive = true;
          return query;
        },
        async order() {
          const filtered = rows.filter(
            (r) =>
              (!filterProjectId || r.project_id === filterProjectId) &&
              (!onlyActive || r.deleted_at === null),
          );
          return { data: filtered, error: null };
        },
        then(onfulfilled, onrejected) {
          const run = async () => {
            if (mode === "update" && filterId) {
              for (const r of rows) {
                if (r.id === filterId) Object.assign(r, updatePatch);
              }
            }
            return { data: null, error: null };
          };
          return run().then(onfulfilled, onrejected);
        },
      };
      return query;
    },
  };

  return { client };
}

describe("shareReviewBackend (#35)", () => {
  it("scopes list and post to a live share token and rejects revoked tokens", async () => {
    const { client } = createMockBackendClient();
    await syncShareLinkRegistry("proj-1", "tok-live", true, null, client);

    const posted = await postTokenReviewComment(
      "tok-live",
      { authorName: "Pat", body: "Trim intro by 1s", timeMs: 1500, sceneId: "s1" },
      client,
    );
    expect(posted.authorName).toBe("Pat");
    expect(posted.body).toBe("Trim intro by 1s");

    const listed = await listTokenReviewComments("tok-live", client);
    expect(listed).toHaveLength(1);
    expect(listed[0].id).toBe(posted.id);

    await syncShareLinkRegistry("proj-1", "tok-live", false, null, client);
    await expect(listTokenReviewComments("tok-live", client)).rejects.toThrow(
      "invalid_or_revoked_share_token",
    );
    await expect(
      postTokenReviewComment("tok-live", { authorName: "Pat", body: "After revoke" }, client),
    ).rejects.toThrow("invalid_or_revoked_share_token");
  });

  it("keeps a revoked token revoked after a fresh re-enable (#621)", async () => {
    const { client } = createMockBackendClient();
    await syncShareLinkRegistry("proj-1", "tok-old", true, null, client);
    await syncShareLinkRegistry("proj-1", "tok-old", false, null, client);

    // Re-enable mints a fresh token (see enableShareLink); the old URL dies.
    await syncShareLinkRegistry("proj-1", "tok-new", true, null, client);
    await expect(listTokenReviewComments("tok-old", client)).rejects.toThrow(
      "invalid_or_revoked_share_token",
    );
    await expect(listTokenReviewComments("tok-new", client)).resolves.toEqual([]);
  });

  it("enforces the 2000-character comment body cap", async () => {
    const { client } = createMockBackendClient();
    await syncShareLinkRegistry("proj-1", "tok-cap", true, null, client);

    const tooLong = "x".repeat(MAX_COMMENT_BODY_LENGTH + 1);
    await expect(
      postTokenReviewComment("tok-cap", { authorName: "Pat", body: tooLong }, client),
    ).rejects.toThrow(`Comment must be ${MAX_COMMENT_BODY_LENGTH} characters or fewer.`);
  });

  it("sends an explicit expiry to the registry instead of an open-ended grant (#621)", async () => {
    const seen: { fn: string; params: Record<string, unknown> }[] = [];
    const client = {
      async rpc(fn: string, params: Record<string, unknown> = {}) {
        seen.push({ fn, params });
        return { data: "link-1", error: null };
      },
      from: () => {
        throw new Error("not used");
      },
    } as unknown as ShareReviewBackendClient;
    await syncShareLinkRegistry("proj-1", "tok-exp", true, "2026-12-31T00:00:00.000Z", client);
    expect(seen).toEqual([
      {
        fn: "upsert_share_review_link",
        params: {
          p_token: "tok-exp",
          p_project_id: "proj-1",
          p_enabled: true,
          p_expires_at: "2026-12-31T00:00:00.000Z",
        },
      },
    ]);
  });

  it("supports owner moderation listing, resolve, and soft delete", async () => {
    const { client } = createMockBackendClient();
    await syncShareLinkRegistry("proj-1", "tok-mod", true, null, client);
    const c1 = await postTokenReviewComment("tok-mod", { authorName: "A", body: "Note 1" }, client);
    const c2 = await postTokenReviewComment("tok-mod", { authorName: "B", body: "Note 2" }, client);

    await resolveOwnerReviewComment(c1.id, true, client);
    await deleteOwnerReviewComment(c2.id, client);

    const ownerList = await listOwnerProjectReviewComments("proj-1", client);
    expect(ownerList).toHaveLength(1);
    expect(ownerList[0].id).toBe(c1.id);
    expect(ownerList[0].resolved).toBe(true);
  });

  it("renders comment bodies as plain text without HTML injection", () => {
    const xssPayload = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    const project = addReviewComment(makeProject("XSS Check"), {
      timeMs: 1000,
      authorName: "Reviewer",
      body: xssPayload,
    });
    const initial = useStudioStore.getInitialState();
    const prevProject = initial.project;
    initial.project = project;
    try {
      const html = renderToStaticMarkup(createElement(ShareReviewPanel, { reviewToken: null }));
      expect(html).not.toContain("<script>");
      expect(html).not.toContain("<img ");
      expect(html).toContain("&lt;script&gt;alert(2)&lt;/script&gt;");
    } finally {
      initial.project = prevProject;
    }
  });
});
