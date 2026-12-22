/**
 * cloud.ts — Studio cloud save (issue #49).
 *
 * Two halves, both keyed to the signed-in FinchLearn account:
 *  - Projects: upserted into public.studio_projects (RLS owner-only)
 *    through the shared Supabase client. localStorage stays the working
 *    copy; the cloud row is the durable copy the hub lists and restores.
 *  - Exports: the rendered file goes to the finch-exports R2 bucket via
 *    the finch-media Worker's POST /v1/studio/exports (presigned PUT,
 *    keys s/{userId}/...), then a public.studio_exports row records it
 *    for the hub's Recent Exports lane. The worker returns a signed
 *    download URL good for 7 days; after that the file still exists in
 *    the bucket until its 30-day lifecycle, and a fresh link is a
 *    future worker addition.
 *
 * Everything no-ops (returns null / empty) when signed out or when the
 * build has no Supabase config, so local-only use never breaks.
 */
import type { VideoProject } from "@finch-studio/core";
import { supabase, supabaseEnabled } from "./supabase";

export const MEDIA_WORKER_URL = "https://finch-media.jpsnow72.workers.dev";

/** The media service accepts exactly these content types for Studio
 * export uploads and matches them as bare MIME strings. Blob types from
 * the export producers are NOT bare: MediaRecorder reports types like
 * "video/mp4;codecs=avc1.42E01E" (the realtime presets' first-choice
 * mime), and a server render inherits whatever Content-Type the render
 * service sent. Passing blob.type verbatim made every realtime-preset
 * export fail its cloud save with the service's 400 (issue #118).
 * Normalize to the bare type; anything the service does not store
 * returns null so the caller can say so plainly instead of relaying a
 * raw 400. */
const EXPORT_CONTENT_TYPES = new Set(["video/mp4", "video/webm", "application/zip"]);

export function exportContentType(blob: Blob): string | null {
  const bare = (blob.type || "video/mp4").split(";")[0]?.trim().toLowerCase() ?? "";
  return EXPORT_CONTENT_TYPES.has(bare) ? bare : null;
}

export interface CloudExport {
  id: string;
  name: string;
  objectKey: string;
  downloadUrl: string;
  kind: string;
  durationMs: number | null;
  savedAt: string;
}

/** Thrown when an export upload would land under a different account
 * than the one that started the export (Studio #618). Callers must
 * say the library save was skipped, never claim it saved. */
export class ExportAccountChangedError extends Error {
  constructor() {
    super("the signed-in account changed during export");
    this.name = "ExportAccountChangedError";
  }
}

export interface CloudProjectSummary {
  id: string;
  name: string;
  updatedAt: string;
}

async function accessToken(): Promise<string | null> {
  if (!supabaseEnabled || !supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export async function cloudSignedIn(): Promise<boolean> {
  return (await accessToken()) !== null;
}

/** Upload a rendered export to the user's media library. Throws with a
 * plain-language reason on failure; returns null when signed out. */
export async function uploadExportToCloud(
  blob: Blob,
  name: string,
  projectId: string,
  durationMs: number | null,
  options?: { expectedUserId?: string | null },
): Promise<CloudExport | null> {
  if (!supabaseEnabled || !supabase) return null;
  const token = await accessToken();
  if (!token) return null;
  const { data: userData } = await supabase.auth.getUser();
  const userId = userData.user?.id;
  if (!userId) return null;
  // Bind the whole upload to the account that started the export
  // (Studio #618). The stored session can already belong to the next
  // account while the app scope has not caught up, so compare against
  // the live auth user here, not only the caller's generation.
  if (options?.expectedUserId !== undefined && options.expectedUserId !== userId) {
    throw new ExportAccountChangedError();
  }
  const { data: sessionData } = await supabase.auth.getSession();
  if (sessionData.session?.user.id !== userId) {
    throw new ExportAccountChangedError();
  }

  const contentType = exportContentType(blob);
  if (!contentType) {
    throw new Error("this file type cannot be saved to the media library yet");
  }
  const begin = await fetch(`${MEDIA_WORKER_URL}/v1/studio/exports`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ byteSize: blob.size, contentType }),
  });
  if (!begin.ok) {
    let detail = "";
    try {
      const body = (await begin.json()) as { error?: string };
      detail = body.error ?? "";
    } catch {
      // keep the status-based message
    }
    throw new Error(`the media service refused the upload (${begin.status})${detail ? `: ${detail}` : ""}`);
  }
  const grant = (await begin.json()) as {
    objectKey: string;
    putUrl: string;
    downloadUrl: string;
  };
  const put = await fetch(grant.putUrl, {
    method: "PUT",
    headers: { "content-type": contentType },
    body: blob,
  });
  if (!put.ok) throw new Error(`the file upload failed (${put.status})`);

  // Re-verify immediately before the account-bound row insert: an
  // account switch during the file PUT must not record the export
  // under the new identity (Studio #618).
  const { data: latestUserData } = await supabase.auth.getUser();
  if (latestUserData.user?.id !== userId) {
    throw new ExportAccountChangedError();
  }
  const kind = contentType === "video/webm" ? "webm" : contentType === "application/zip" ? "zip" : "mp4";
  const row = {
    id: crypto.randomUUID(),
    user_id: userId,
    project_id: projectId,
    name,
    object_key: grant.objectKey,
    kind,
    duration_ms: durationMs,
  };
  const { error } = await supabase.from("studio_exports").insert(row);
  if (error) throw new Error(`the export record could not be saved: ${error.message}`);
  return {
    id: row.id,
    name,
    objectKey: grant.objectKey,
    downloadUrl: grant.downloadUrl,
    kind,
    durationMs,
    savedAt: new Date().toISOString(),
  };
}

export async function listCloudExports(
  options?: { expectedUserId?: string | null },
): Promise<CloudExport[]> {
  if (!supabaseEnabled || !supabase) return [];
  const { data: userData } = await supabase.auth.getUser();
  const userId = userData.user?.id;
  if (!userId) return [];
  if (options?.expectedUserId !== undefined && options.expectedUserId !== userId) return [];
  const { data, error } = await supabase
    .from("studio_exports")
    .select("id,name,object_key,kind,duration_ms,created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(12);
  if (error || !data) return [];
  return data.map((r) => ({
    id: r.id as string,
    name: r.name as string,
    objectKey: r.object_key as string,
    // Fresh download links need a new worker grant; rows listed from
    // the cloud carry no live URL (the upload-time URL lives in the
    // local record). Empty string = no link available right now.
    downloadUrl: "",
    kind: r.kind as string,
    durationMs: (r.duration_ms as number | null) ?? null,
    savedAt: r.created_at as string,
  }));
}

/**
 * Revision tokens are timestamps, and the same instant arrives in two
 * spellings: the client stores ISO strings ending in Z, PostgREST
 * reads the row back with a +00:00 offset (Studio #618). Comparing
 * the strings made every post-insert edit false-conflict and no
 * update was ever sent, so tokens compare as parsed instants.
 * Unparseable tokens fall back to exact string equality, and a
 * missing token only matches a missing token.
 */
export function revisionTokensEqual(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a || !b) return !a && !b;
  const ai = Date.parse(a);
  const bi = Date.parse(b);
  if (Number.isNaN(ai) || Number.isNaN(bi)) return a === b;
  return ai === bi;
}

/** Negative when a is the earlier instant, positive when later. */
function compareRevisionTokens(a: string, b: string): number {
  const ai = Date.parse(a);
  const bi = Date.parse(b);
  if (Number.isNaN(ai) || Number.isNaN(bi)) return a < b ? -1 : a > b ? 1 : 0;
  return ai - bi;
}

export type CloudSyncResult =
  | { status: "saved"; updatedAt: string }
  | { status: "signed-out" }
  | { status: "conflict"; cloudUpdatedAt: string | null }
  | { status: "error"; message: string };

/**
 * Which copy should open when a project exists locally and in the
 * cloud (Studio #618). The local entry records the cloud revision it
 * is based on: cloud newer than that base with no local edits since
 * means the cloud copy wins; both sides moved means a real conflict
 * the author must resolve explicitly; otherwise the local copy is
 * current. A local copy with no recorded base (pre-#618) is compared
 * by timestamp and never silently overwrites a newer cloud copy.
 */
export function decideProjectOpen(input: {
  localUpdatedAt: string;
  localCloudBaseUpdatedAt: string | null;
  cloudUpdatedAt: string | null;
}): "local" | "cloud" | "conflict" {
  const { localUpdatedAt, localCloudBaseUpdatedAt: base, cloudUpdatedAt } = input;
  if (!cloudUpdatedAt) return "local";
  if (base) {
    if (compareRevisionTokens(cloudUpdatedAt, base) <= 0) return "local";
    return compareRevisionTokens(localUpdatedAt, base) > 0 ? "conflict" : "cloud";
  }
  return compareRevisionTokens(cloudUpdatedAt, localUpdatedAt) > 0 ? "cloud" : "local";
}

/**
 * Conditional cloud write (Studio #618). The caller passes the cloud
 * revision its copy is based on; the write only lands when the cloud
 * row is still at that revision, using an update filtered on
 * updated_at so a newer save from another device is never silently
 * overwritten. A mismatch returns "conflict" and writes nothing, so
 * the author can recover explicitly. There is no server revision
 * column in this checkout, so updated_at is the revision token; the
 * residual risk is two writes inside the same timestamp tick from
 * clients that ignore this guard.
 */
export async function syncProjectToCloud(
  project: VideoProject,
  options?: { expectedUpdatedAt?: string | null; expectedUserId?: string | null },
): Promise<CloudSyncResult> {
  if (!supabaseEnabled || !supabase) return { status: "signed-out" };
  const { data: userData } = await supabase.auth.getUser();
  const userId = userData.user?.id;
  if (!userId) return { status: "signed-out" };
  if (options?.expectedUserId && options.expectedUserId !== userId) {
    return { status: "conflict", cloudUpdatedAt: null };
  }
  const expected = options?.expectedUpdatedAt ?? null;
  const { data: existing, error: readError } = await supabase
    .from("studio_projects")
    .select("updated_at,user_id")
    .eq("id", project.id)
    .maybeSingle();
  if (readError) return { status: "error", message: readError.message };
  const cloudUpdatedAt = (existing?.updated_at as string | undefined) ?? null;
  if (existing && existing.user_id !== userId) {
    return { status: "conflict", cloudUpdatedAt };
  }
  if (!revisionTokensEqual(cloudUpdatedAt, expected)) {
    return { status: "conflict", cloudUpdatedAt };
  }
  const updatedAt = new Date().toISOString();
  if (!existing) {
    const { error } = await supabase.from("studio_projects").insert({
      id: project.id,
      user_id: userId,
      name: project.name,
      data: project,
      updated_at: updatedAt,
    });
    if (error) return { status: "conflict", cloudUpdatedAt: null };
    return { status: "saved", updatedAt };
  }
  const { data: updated, error } = await supabase
    .from("studio_projects")
    .update({ name: project.name, data: project, updated_at: updatedAt })
    .eq("id", project.id)
    .eq("user_id", userId)
    .eq("updated_at", cloudUpdatedAt as string)
    .select("updated_at");
  if (error) return { status: "error", message: error.message };
  if (!updated || updated.length === 0) {
    return { status: "conflict", cloudUpdatedAt };
  }
  const savedAt = (updated[0]?.updated_at as string | undefined) ?? updatedAt;
  return { status: "saved", updatedAt: savedAt };
}

export async function listCloudProjects(
  options?: { expectedUserId?: string | null },
): Promise<CloudProjectSummary[]> {
  if (!supabaseEnabled || !supabase) return [];
  const { data: userData } = await supabase.auth.getUser();
  const userId = userData.user?.id;
  if (!userId) return [];
  if (options?.expectedUserId !== undefined && options.expectedUserId !== userId) return [];
  const { data, error } = await supabase
    .from("studio_projects")
    .select("id,name,updated_at")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(12);
  if (error || !data) return [];
  return data.map((r) => ({
    id: r.id as string,
    name: r.name as string,
    updatedAt: r.updated_at as string,
  }));
}

/** Delete a cloud project (issue #574; revocation added by #627).
 * Goes through the delete_studio_project RPC (migration 0111), which
 * revokes the project's share review links in the same server-side
 * operation as the row delete. Deleting the row directly would leave
 * those links live for anyone holding the URL, because the review
 * registry has no foreign key to the project row. Returns false when
 * signed out, unconfigured, or the RPC fails, so a caller never
 * claims a delete that left review links behind. */
export async function deleteCloudProject(
  id: string,
  options?: { expectedUserId?: string | null },
): Promise<boolean> {
  if (!supabaseEnabled || !supabase) return false;
  const { data: userData } = await supabase.auth.getUser();
  const userId = userData.user?.id;
  if (!userId) return false;
  if (options?.expectedUserId !== undefined && options.expectedUserId !== userId) return false;
  const { error } = await supabase.rpc("delete_studio_project", {
    p_project_id: id,
  });
  return !error;
}

export async function fetchCloudProjectRecord(
  id: string,
  options?: { expectedUserId?: string | null },
): Promise<{ project: VideoProject; updatedAt: string } | null> {
  if (!supabaseEnabled || !supabase) return null;
  const { data: userData } = await supabase.auth.getUser();
  const userId = userData.user?.id;
  if (!userId) return null;
  if (options?.expectedUserId !== undefined && options.expectedUserId !== userId) return null;
  const { data, error } = await supabase
    .from("studio_projects")
    .select("data,updated_at")
    .eq("id", id)
    .eq("user_id", userId)
    .single();
  if (error || !data) return null;
  return { project: data.data as VideoProject, updatedAt: data.updated_at as string };
}

export async function fetchCloudProject(
  id: string,
  options?: { expectedUserId?: string | null },
): Promise<VideoProject | null> {
  return (await fetchCloudProjectRecord(id, options))?.project ?? null;
}
