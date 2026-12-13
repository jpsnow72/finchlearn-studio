import { describe, expect, it, vi } from "vitest";
import { VOICE_CATALOGUE } from "@finch-studio/audio";
import {
  FILMCRAFT_FEATURE_FLAG_KEYS,
  isStudioNextFeatureEnabled,
  resolveStudioNextFeatureFlags,
} from "../studio-next/featureFlags";
import {
  generateFilmCraftNarration,
  isGoogleProductionVoice,
  resolveFilmCraftVoice,
} from "../studio-next/narrationBridge";

const googleVoice = VOICE_CATALOGUE.find((v) => v.engine === "google")!;
const kokoroVoice = VOICE_CATALOGUE.find((v) => v.engine === "kokoro")!;

describe("studio-next #533 Google Cloud TTS narration bridge", () => {
  it("resolves Studio voice catalogue bindings for Google production voices", () => {
    const voice = resolveFilmCraftVoice(googleVoice.id);
    expect(voice).toBeDefined();
    expect(voice?.engine).toBe("google");
    expect(isGoogleProductionVoice(googleVoice.id)).toBe(true);
    expect(isGoogleProductionVoice(kokoroVoice.id)).toBe(false);
  });

  it("synthesizes through the Finch narration stack and lands audio in the shared library", async () => {
    const blob = new Blob(["mp3-bytes"], { type: "audio/mpeg" });
    const synthesize = vi.fn(async () => ({ blob, durationSec: 2.5 }));
    const uploadAsset = vi.fn(async (file: File) => ({
      id: "asset-narration-1",
      name: file.name,
      kind: "audio" as const,
      source: "user" as const,
      url: "https://cdn.example/narration.mp3",
      durationMs: 2500,
      tags: [],
    }));

    const result = await generateFilmCraftNarration({
      text: "Welcome to the lesson.",
      voiceId: googleVoice.id,
      synthesize,
      libraryClient: { uploadAsset },
    });

    expect(synthesize).toHaveBeenCalledWith("Welcome to the lesson.", googleVoice.id);
    expect(uploadAsset).toHaveBeenCalledTimes(1);
    expect(result.audio.durationSec).toBe(2.5);
    expect(result.libraryAsset?.id).toBe("asset-narration-1");
  });

  it("is inert and rejects Google voice synthesis when filmcraft-google-voices flag is off", async () => {
    const flags = resolveStudioNextFeatureFlags({
      [FILMCRAFT_FEATURE_FLAG_KEYS.googleVoices]: false,
    });
    expect(isStudioNextFeatureEnabled(flags, FILMCRAFT_FEATURE_FLAG_KEYS.googleVoices)).toBe(false);

    const synthesize = vi.fn(async () => ({
      blob: new Blob(["x"], { type: "audio/mpeg" }),
      durationSec: 1,
    }));

    await expect(
      generateFilmCraftNarration({
        text: "Hello",
        voiceId: googleVoice.id,
        flags,
        synthesize,
      }),
    ).rejects.toThrow(/disabled/i);

    expect(synthesize).not.toHaveBeenCalled();
  });
});
