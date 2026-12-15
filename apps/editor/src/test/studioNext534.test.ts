import { describe, expect, it, vi } from "vitest";
import type { ClipTranscript, MediaAsset } from "@finch-studio/media";
import { FILMCRAFT_FEATURE_FLAG_KEYS, resolveStudioNextFeatureFlags } from "../studio-next/featureFlags";
import {
  attachTranscriptToExtension,
  transcribeFilmCraftClip,
  transcriptToCaptionCues,
} from "../studio-next/transcriptBridge";

const makeTranscript = (contentHash: string): ClipTranscript => ({
  version: 1,
  clipId: "clip-1",
  status: "ready",
  engine: "finch-asr",
  contentHash,
  language: "en",
  text: "Hello world",
  updatedAt: "2026-12-12T00:00:00.000Z",
  words: [
    { word: "Hello", startMs: 0, endMs: 400 },
    { word: "world", startMs: 450, endMs: 900 },
  ],
  segments: [
    { id: "seg-1", startMs: 0, endMs: 900, text: "Hello world", wordStartIndex: 0, wordEndIndex: 1 },
  ],
});

describe("studio-next #534 finch-asr transcript contract bridge", () => {
  it("transcribes a new clip and converts segments to NleCaptionCue[]", async () => {
    const asset: MediaAsset = {
      id: "clip-1",
      name: "intro.mp4",
      kind: "video",
      source: "user",
      r2Key: "u/1/assets/intro.mp4",
      tags: [],
    };
    const transcript = makeTranscript("hash-abc");
    const transcribe = vi.fn(async () => transcript);

    const res = await transcribeFilmCraftClip({
      asset,
      contentHash: "hash-abc",
      transcribe,
    });

    expect(res.status).toBe("ready");
    expect(transcribe).toHaveBeenCalledTimes(1);
    const cues = transcriptToCaptionCues(transcript);
    expect(cues).toEqual([{ id: "asr-cue-1", startMs: 0, endMs: 900, text: "Hello world" }]);
  });

  it("skips re-running transcription when contentHash matches existing transcript", async () => {
    const transcript = makeTranscript("hash-abc");
    const asset: MediaAsset = {
      id: "clip-1",
      name: "intro.mp4",
      kind: "video",
      source: "user",
      r2Key: "u/1/assets/intro.mp4",
      tags: [],
      extensions: attachTranscriptToExtension(undefined, transcript),
    };
    const transcribe = vi.fn(async () => transcript);

    const res = await transcribeFilmCraftClip({
      asset,
      contentHash: "hash-abc",
      transcribe,
    });

    expect(res.status).toBe("cached");
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("is inert when filmcraft-asr-service flag is off", async () => {
    const flags = resolveStudioNextFeatureFlags({
      [FILMCRAFT_FEATURE_FLAG_KEYS.asrService]: false,
    });
    const asset: MediaAsset = {
      id: "clip-1",
      name: "intro.mp4",
      kind: "video",
      source: "user",
      r2Key: "u/1/assets/intro.mp4",
      tags: [],
    };
    const transcribe = vi.fn(async () => makeTranscript("hash-abc"));

    const res = await transcribeFilmCraftClip({
      asset,
      contentHash: "hash-abc",
      flags,
      transcribe,
    });

    expect(res.status).toBe("disabled");
    expect(transcribe).not.toHaveBeenCalled();
  });
});
