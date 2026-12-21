/**
 * Backend persistence for external share-link reviewer comments (issue #35).
 * Talks to Supabase RPCs (for anonymous token-scoped list/post) and RLS-protected
 * tables (for authenticated owner moderation). Tolerates unconfigured Supabase or
 * missing migration objects by failing soft so local review keeps working.
 */
import type { ReviewComment } from "./shareReview";
import { supabase } from "./supabase";

export const MAX_COMMENT_BODY_LENGTH = 2000;
export const MAX_AUTHOR_NAME_LENGTH = 80;

export interface ShareReviewRpcResult<T = unknown> {
  data: T | null;
  error: { message: string; code?: string } | null;
}

export interface ShareReviewTableQuery {
  select: (cols: string) => ShareReviewTableQuery;
  update: (values: Record<string, unknown>) => ShareReviewTableQuery;
  eq: (col: string, val: unknown) => ShareReviewTableQuery;
  is: (col: string, val: unknown) => ShareReviewTableQuery;
  order: (col: string, opts?: { ascending?: boolean }) => Promise<ShareReviewRpcResult<Record<string, unknown>[]>>;
  then?: Promise<ShareReviewRpcResult<Record<string, unknown>[]>>["then"];
}

export interface ShareReviewBackendClient {
  rpc: (fn: string, params?: Record<string, unknown>) => Promise<ShareReviewRpcResult>;
  from: (table: string) => ShareReviewTableQuery;
}

interface RawCommentRow {
  id: string;
  scene_id?: string | null;
  time_ms?: number | null;
  author_name: string;
  body: string;
  created_at: string;
  resolved?: boolean;
}

function mapRowToComment(row: RawCommentRow): ReviewComment {
  return {
    id: row.id,
    timeMs: row.time_ms ?? 0,
    sceneId: row.scene_id ?? undefined,
    authorName: row.author_name,
    body: row.body,
    createdAt: row.created_at,
    resolved: Boolean(row.resolved),
  };
}

function resolveClient(client?: ShareReviewBackendClient | null): ShareReviewBackendClient | null {
  if (client !== undefined) return client;
  return supabase as unknown as ShareReviewBackendClient | null;
}

export async function syncShareLinkRegistry(
  projectId: string,
  token: string,
  enabled: boolean,
  expiresAt: string | null = null,
  client?: ShareReviewBackendClient | null,
): Promise<void> {
  const c = resolveClient(client);
  if (!c) return;
  const { error } = await c.rpc("upsert_share_review_link", {
    p_token: token,
    p_project_id: projectId,
    p_enabled: enabled,
    p_expires_at: expiresAt,
  });
  if (error) {
    throw new Error(error.message);
  }
}

export async function listTokenReviewComments(
  token: string,
  client?: ShareReviewBackendClient | null,
): Promise<ReviewComment[]> {
  const c = resolveClient(client);
  if (!c) return [];
  const { data, error } = await c.rpc("list_share_review_comments", {
    p_token: token,
  });
  if (error) {
    throw new Error(error.message);
  }
  const rows = Array.isArray(data) ? (data as RawCommentRow[]) : [];
  return rows.map(mapRowToComment);
}

export async function postTokenReviewComment(
  token: string,
  input: {
    authorName: string;
    body: string;
    timeMs?: number;
    sceneId?: string;
  },
  client?: ShareReviewBackendClient | null,
): Promise<ReviewComment> {
  const author = input.authorName.trim() || "Reviewer";
  if (author.length > MAX_AUTHOR_NAME_LENGTH) {
    throw new Error(`Author name must be ${MAX_AUTHOR_NAME_LENGTH} characters or fewer.`);
  }
  const body = input.body.trim();
  if (!body) {
    throw new Error("Comment body is required.");
  }
  if (body.length > MAX_COMMENT_BODY_LENGTH) {
    throw new Error(`Comment must be ${MAX_COMMENT_BODY_LENGTH} characters or fewer.`);
  }

  const c = resolveClient(client);
  if (!c) {
    throw new Error("Backend review comments are not configured in this build.");
  }

  const { data, error } = await c.rpc("post_share_review_comment", {
    p_token: token,
    p_author_name: author,
    p_body: body,
    p_time_ms: input.timeMs !== undefined ? Math.max(0, Math.round(input.timeMs)) : null,
    p_scene_id: input.sceneId ?? null,
  });
  if (error) {
    throw new Error(error.message);
  }
  const rows = Array.isArray(data) ? (data as RawCommentRow[]) : data ? [data as RawCommentRow] : [];
  if (rows.length === 0) {
    throw new Error("Comment could not be saved.");
  }
  return mapRowToComment(rows[0]!);
}

export async function listOwnerProjectReviewComments(
  projectId: string,
  client?: ShareReviewBackendClient | null,
): Promise<ReviewComment[]> {
  const c = resolveClient(client);
  if (!c) return [];
  const { data, error } = await c
    .from("studio_share_comments")
    .select("id,scene_id,time_ms,author_name,body,created_at,resolved")
    .eq("project_id", projectId)
    .is("deleted_at", null)
    .order("time_ms", { ascending: true });
  if (error) {
    throw new Error(error.message);
  }
  const rows = Array.isArray(data) ? (data as unknown as RawCommentRow[]) : [];
  return rows.map(mapRowToComment);
}

export async function resolveOwnerReviewComment(
  commentId: string,
  resolved: boolean,
  client?: ShareReviewBackendClient | null,
): Promise<void> {
  const c = resolveClient(client);
  if (!c) return;
  const query = c
    .from("studio_share_comments")
    .update({ resolved })
    .eq("id", commentId) as unknown as Promise<ShareReviewRpcResult>;
  const { error } = await query;
  if (error) {
    throw new Error(error.message);
  }
}

export async function deleteOwnerReviewComment(
  commentId: string,
  client?: ShareReviewBackendClient | null,
): Promise<void> {
  const c = resolveClient(client);
  if (!c) return;
  const query = c
    .from("studio_share_comments")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", commentId) as unknown as Promise<ShareReviewRpcResult>;
  const { error } = await query;
  if (error) {
    throw new Error(error.message);
  }
}

export async function activeProjectReviewLink(projectId: string) {
  const c = resolveClient();
  if (!c) throw new Error("Review registry unavailable.");
  const { data, error } = await c.from("studio_share_links")
    .select("expires_at")
    .eq("project_id", projectId.trim())
    .is("revoked_at", null)
    .order("expires_at", { ascending: false });
  if (error) throw new Error(error.message);
  for (const row of data ?? []) {
    const expiry = row.expires_at;
    if (expiry === null || (typeof expiry === "string" && Date.parse(expiry) > Date.now())) {
      return { expiresAt: expiry };
    }
  }
  return null;
}

export async function revokeProjectReviewLinks(projectId: string) {
  const c = resolveClient();
  if (!c) throw new Error("Review registry unavailable.");
  const { error } = await c.rpc("revoke_project_review_links", { p_project_id: projectId });
  if (error) throw new Error(error.message);
}
