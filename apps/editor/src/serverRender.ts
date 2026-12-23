import { jobAuth } from "./jobAuth";
/**
 * serverRender.ts — client for the finch-render service (issue #33).
 *
 * The server drives the same Studio app in headless Chrome and
 * finishes with FFmpeg (loudness + faststart), which suits long or
 * 1080p projects that would tie up a tab. Configured by build env:
 * VITE_RENDER_URL. When unconfigured the
 * feature hides and local export is the only path.
 *
 * Issue #638: failures reach the user only as plain language from
 * serverRenderFailureMessage(). Raw status codes and service detail
 * go to console.error for diagnostics, never into a message the UI
 * can show. The service contract (jobAuth headers, endpoints) is
 * unchanged.
 */
import type { VideoProject } from "@finch-studio/core";

const RENDER_URL = (import.meta.env.VITE_RENDER_URL as string | undefined) ?? "";

export const serverRenderConfigured = Boolean(RENDER_URL);

export type ServerRenderFailureKind =
  | "not-configured"
  | "unavailable"
  | "timeout"
  | "job-failed"
  | "download-failed";

const DOWNLOAD_POINTER =
  "You can still make your video here. Use the Download button below.";

function plainMessage(kind: ServerRenderFailureKind): string {
  if (kind === "timeout") {
    return `Server rendering took too long and stopped. ${DOWNLOAD_POINTER}`;
  }
  if (kind === "download-failed") {
    return `Your video finished on the server, but the file could not be downloaded. ${DOWNLOAD_POINTER}`;
  }
  return `Server rendering is not available right now. ${DOWNLOAD_POINTER}`;
}

/** A server render failure. Its message is the plain user wording,
 * so nothing that displays it can leak service internals. `detail`
 * is diagnostics only: logged with console.error, never shown. */
export class ServerRenderError extends Error {
  readonly kind: ServerRenderFailureKind;
  readonly detail?: string;
  constructor(kind: ServerRenderFailureKind, detail?: string) {
    super(plainMessage(kind));
    this.name = "ServerRenderError";
    this.kind = kind;
    this.detail = detail;
  }
}

/** The only server render failure wording the UI may show (#638).
 * Plain words, no status codes or service internals, and a pointer
 * to the local Download fallback in the same export panel. */
export function serverRenderFailureMessage(err: unknown): string {
  return plainMessage(err instanceof ServerRenderError ? err.kind : "unavailable");
}

function fail(kind: ServerRenderFailureKind, detail: string): never {
  console.error(`Server render failed (${kind}): ${detail}`);
  throw new ServerRenderError(kind, detail);
}

export async function requestServerRender(
  project: VideoProject,
  dimensions: { width: number; height: number },
  captions: boolean,
  onStatus: (text: string) => void,
): Promise<Blob> {
  if (!serverRenderConfigured) {
    fail("not-configured", "Server rendering is not configured in this build.");
  }
  const fetchRender = async (input: string, init?: RequestInit): Promise<Response> => {
    const auth = { ...init?.headers, ...await jobAuth() };
    try {
      return await fetch(input, { ...init, headers: auth, redirect: "error" });
    } catch (cause) {
      fail(
        "unavailable",
        `the render service could not be reached: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  };
  const begin = await fetchRender(`${RENDER_URL}/jobs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      project,
      width: dimensions.width,
      height: dimensions.height,
      captions,
    }),
  });
  if (!begin.ok) {
    let detail = "";
    try {
      detail = ((await begin.json()) as { error?: string }).error ?? "";
    } catch {
      // keep the status-based message
    }
    fail("unavailable", `the render service refused the job (${begin.status})${detail ? `: ${detail}` : ""}`);
  }
  const { jobId } = (await begin.json()) as { jobId: string };
  onStatus("Server render queued…");

  const deadline = Date.now() + 15 * 60_000;
  for (;;) {
    if (Date.now() > deadline) fail("timeout", "the server render timed out (15 minutes)");
    await new Promise((r) => setTimeout(r, 3000));
    const poll = await fetchRender(`${RENDER_URL}/jobs/${jobId}`);
    if (!poll.ok) continue;
    const state = (await poll.json()) as { state: string; error?: string | null };
    if (state.state === "done") break;
    if (state.state === "error") {
      fail("job-failed", state.error ?? "the server render failed");
    }
    onStatus(
      state.state === "processing"
        ? "Server is finishing the video (loudness + faststart)…"
        : "Server is rendering… keep this tab open or come back, the job continues either way.",
    );
  }

  const file = await fetchRender(`${RENDER_URL}/jobs/${jobId}/file`);
  if (!file.ok) fail("download-failed", `the finished video could not be downloaded (${file.status})`);
  return await file.blob();
}
