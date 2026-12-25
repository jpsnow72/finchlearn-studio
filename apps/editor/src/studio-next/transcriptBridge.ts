/**
 * finch-asr transcript contract bridge for Studio-Next (#534).
 *
 * Routes clip transcription through the finch-asr contract (@finch-studio/media),
 * keying re-runs by clip content hash so unchanged clips never re-run, and
 * exposing caption cue conversion for the studio-next Text/Captions surfaces.
 */

import {
  getAssetTranscript,
  planTranscription,
  TRANSCRIPT_EXTENSION,
  type ClipTranscript,
  type MediaAsset,
} from "@finch-studio/media";
import {
  pollTranscription,
  requestTranscription,
  type AsrServiceConfig,
} from "../transcription";
import { FILMCRAFT_FEATURE_FLAG_KEYS, isStudioNextFeatureEnabled } from "./featureFlags";
import type { CaptionCue, NleClip, NleState } from "./nleState";

export interface ClipTranscriptionUiState {
  clipId: string | null;
  status: "idle" | "running" | "ready" | "cached" | "error";
  message: string | null;
}

export interface FinchAsrTranscriberOptions {
  pollIntervalMs?: number;
  maxPollAttempts?: number;
  fetchMediaBytes?: (asset: MediaAsset) => Promise<ArrayBuffer>;
}

export interface FilmCraftTranscribeRequest {
  asset: MediaAsset;
  contentHash: string;
  flags?: Partial<Record<string, boolean>>;
  transcribe: (asset: MediaAsset, contentHash: string) => Promise<ClipTranscript>;
}

export type FilmCraftTranscribeResult =
  | { status: "disabled"; transcript?: ClipTranscript }
  | { status: "cached"; transcript: ClipTranscript }
  | { status: "ready"; transcript: ClipTranscript };

export async function fetchAssetMediaBytes(
  asset: MediaAsset,
  fetchFn: typeof fetch = fetch,
): Promise<ArrayBuffer> {
  const url = asset.remoteUrl ?? (asset.r2Key ? `/api/media/${asset.r2Key}` : null);
  if (!url) {
    throw new Error("This clip has no media file available to transcribe.");
  }
  const res = await fetchFn(url);
  if (!res.ok) {
    throw new Error(`Could not load clip media (${res.status}).`);
  }
  return await res.arrayBuffer();
}

export async function hashBytesHex(bytes: ArrayBuffer): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle && typeof crypto.subtle.digest === "function") {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  const view = new Uint8Array(bytes);
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < view.length; i += 1) {
    h1 ^= view[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= view[view.length - 1 - i];
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

export async function resolveClipContentHash(
  asset: MediaAsset,
  loadBytes: () => Promise<ArrayBuffer>,
): Promise<{ contentHash: string; bytes?: ArrayBuffer }> {
  if (asset.contentHash && asset.contentHash.trim().length > 0) {
    return { contentHash: asset.contentHash.trim() };
  }
  const bytes = await loadBytes();
  const contentHash = await hashBytesHex(bytes);
  return { contentHash, bytes };
}

function waitMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createFinchAsrTranscriber(
  config: AsrServiceConfig,
  options: FinchAsrTranscriberOptions = {},
): (asset: MediaAsset, contentHash: string) => Promise<ClipTranscript> {
  const pollIntervalMs = options.pollIntervalMs ?? 1500;
  const maxPollAttempts = options.maxPollAttempts ?? 120;
  const loadBytes =
    options.fetchMediaBytes ??
    ((asset: MediaAsset) => fetchAssetMediaBytes(asset, config.fetchFn ?? fetch));

  return async (asset: MediaAsset, contentHash: string): Promise<ClipTranscript> => {
    const bytes = await loadBytes(asset);
    const { jobId } = await requestTranscription(config, {
      clipId: asset.id,
      contentHash,
      bytes,
    });

    for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
      const job = await pollTranscription(config, jobId);
      if (job.state === "done") {
        if (!job.transcript) {
          throw new Error("Transcription finished without transcript data.");
        }
        return job.transcript;
      }
      if (job.state === "error") {
        throw new Error(job.error || "Transcription failed on the ASR service.");
      }
      if (attempt + 1 < maxPollAttempts) {
        await waitMs(pollIntervalMs);
      }
    }

    throw new Error("Transcription timed out. Please try again.");
  };
}

export async function transcribeFilmCraftClip(
  request: FilmCraftTranscribeRequest,
): Promise<FilmCraftTranscribeResult> {
  const existing = getAssetTranscript(request.asset) ?? undefined;

  if (
    !isStudioNextFeatureEnabled(
      request.flags,
      FILMCRAFT_FEATURE_FLAG_KEYS.asrService,
    )
  ) {
    return { status: "disabled", transcript: existing };
  }

  const plan = planTranscription(
    {
      id: request.asset.id,
      kind: request.asset.kind,
      contentHash: request.contentHash,
      r2Key: request.asset.r2Key,
    },
    existing ?? null,
  );
  if (plan.action === "skip" && plan.reason === "unchanged" && existing) {
    return { status: "cached", transcript: existing };
  }

  const transcript = await request.transcribe(request.asset, request.contentHash);
  return { status: "ready", transcript };
}

export function attachTranscriptToExtension(
  extensions: Record<string, Record<string, unknown>> | undefined,
  transcript: ClipTranscript,
): Record<string, Record<string, unknown>> {
  const base = extensions ?? {};
  const studioExt =
    typeof base[TRANSCRIPT_EXTENSION] === "object" && base[TRANSCRIPT_EXTENSION] !== null
      ? base[TRANSCRIPT_EXTENSION]
      : {};
  return {
    ...base,
    [TRANSCRIPT_EXTENSION]: {
      ...studioExt,
      transcript,
    },
  };
}

export function transcriptToCaptionCues(transcript: ClipTranscript): CaptionCue[] {
  if (!transcript.segments || transcript.segments.length === 0) {
    return [];
  }
  return transcript.segments.map((seg, idx) => ({
    id: `asr-cue-${idx + 1}`,
    startMs: seg.startMs,
    endMs: seg.endMs,
    text: seg.text,
  }));
}

export function applyTranscriptCuesToNleState(
  state: NleState,
  clip: NleClip,
  transcript: ClipTranscript,
): { state: NleState; cueCount: number } {
  const rawCues = transcriptToCaptionCues(transcript);
  if (rawCues.length === 0) {
    return { state, cueCount: 0 };
  }

  const speed = clip.speed && clip.speed > 0 ? clip.speed : 1;
  const sourceIn = Math.max(0, clip.sourceInMs);
  const sourceOut =
    clip.sourceOutMs > sourceIn ? clip.sourceOutMs : sourceIn + clip.durationMs * speed;
  const idPrefix = `asr-${clip.id}-`;

  const mapped: CaptionCue[] = [];
  for (const cue of rawCues) {
    const text = cue.text.trim();
    if (!text) continue;
    const clippedStart = Math.max(cue.startMs, sourceIn);
    const clippedEnd = Math.min(cue.endMs, sourceOut);
    if (clippedEnd <= clippedStart) continue;
    const startMs = Math.max(
      0,
      Math.round(clip.startMs + (clippedStart - sourceIn) / speed),
    );
    const endMs = Math.max(
      startMs + 100,
      Math.round(clip.startMs + (clippedEnd - sourceIn) / speed),
    );
    mapped.push({
      id: `${idPrefix}${cue.id}`,
      startMs,
      endMs,
      text,
    });
  }

  if (mapped.length === 0) {
    return { state, cueCount: 0 };
  }

  const preserved = state.captions.filter((cue) => !cue.id.startsWith(idPrefix));
  const captions = [...preserved, ...mapped].sort((a, b) => a.startMs - b.startMs);
  return {
    state: { ...state, captions },
    cueCount: mapped.length,
  };
}
