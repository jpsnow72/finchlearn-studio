/**
 * Google Cloud TTS production voices bridge for Studio-Next (#533).
 *
 * Routes dialogue narration requests through the existing Finch narration stack
 * (Google Cloud TTS + Kokoro + voice catalogue) and stores generated audio in
 * the shared media library.
 */

import { voiceById, type NarrationVoice } from "@finch-studio/audio";
import type { MediaAsset } from "@finch-studio/media";
import { FILMCRAFT_FEATURE_FLAG_KEYS, isStudioNextFeatureEnabled } from "./featureFlags";
import type { LineAudio } from "../narration";

export interface FilmCraftNarrationLibraryPort {
  uploadAsset: (file: File) => Promise<MediaAsset | undefined>;
}

export interface FilmCraftNarrationRequest {
  text: string;
  voiceId: string;
  flags?: Partial<Record<string, boolean>>;
  synthesize?: (text: string, voiceId: string) => Promise<LineAudio>;
  libraryClient?: FilmCraftNarrationLibraryPort;
}

export interface FilmCraftNarrationResult {
  voice: NarrationVoice | undefined;
  audio: LineAudio;
  libraryAsset?: MediaAsset;
}

export function resolveFilmCraftVoice(voiceId: string): NarrationVoice | undefined {
  return voiceById(voiceId);
}

export function isGoogleProductionVoice(voiceId: string): boolean {
  const spec = voiceById(voiceId);
  return spec?.engine === "google";
}

export async function generateFilmCraftNarration(
  request: FilmCraftNarrationRequest,
): Promise<FilmCraftNarrationResult> {
  const voice = resolveFilmCraftVoice(request.voiceId);
  const googleEnabled = isStudioNextFeatureEnabled(
    request.flags,
    FILMCRAFT_FEATURE_FLAG_KEYS.googleVoices,
  );

  if (!googleEnabled && voice?.engine === "google") {
    throw new Error("Google Cloud production voices are disabled by admin flag.");
  }

  const synthesize = request.synthesize;
  if (!synthesize) {
    throw new Error("Narration synthesizer is not configured.");
  }

  const audio = await synthesize(request.text, request.voiceId);

  let libraryAsset: MediaAsset | undefined;
  if (request.libraryClient?.uploadAsset) {
    const file = new File([audio.blob], `narration-${request.voiceId}.mp3`, {
      type: audio.blob.type || "audio/mpeg",
    });
    const uploaded = await request.libraryClient.uploadAsset(file);
    if (uploaded) libraryAsset = uploaded;
  }

  return { voice, audio, libraryAsset };
}
