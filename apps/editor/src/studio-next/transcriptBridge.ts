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
import { FILMCRAFT_FEATURE_FLAG_KEYS, isStudioNextFeatureEnabled } from "./featureFlags";
import type { CaptionCue } from "./nleState";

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
