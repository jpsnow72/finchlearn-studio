// @vitest-environment jsdom
vi.mock("../supabase", () => ({
  currentSession: async () => ({ access_token: "test-token" }),
}));

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClipTranscript, MediaAsset } from "@finch-studio/media";
import { FilmCraftStudioFrame } from "../components/FilmCraftStudioFrame";
import { FILMCRAFT_FEATURE_FLAG_KEYS } from "../studio-next/featureFlags";
import { addClip, clipFromAsset, emptyNleState } from "../studio-next/nleState";
import * as transcriptBridge from "../studio-next/transcriptBridge";
import {
  applyTranscriptCuesToNleState,
  createFinchAsrTranscriber,
} from "../studio-next/transcriptBridge";
import type { AsrServiceConfig } from "../transcription";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

function makeAsset(overrides: Partial<MediaAsset> = {}): MediaAsset {
  return {
    id: "asset-speech-1",
    name: "host-intro.mp4",
    kind: "video",
    source: "user",
    remoteUrl: "https://media.example/host-intro.mp4",
    durationMs: 10_000,
    tags: ["speech"],
    contentHash: "hash-speech-001",
    ...overrides,
  };
}

function makeTranscript(overrides: Partial<ClipTranscript> = {}): ClipTranscript {
  return {
    version: 1,
    clipId: "asset-speech-1",
    status: "ready",
    engine: "gemini-api",
    contentHash: "hash-speech-001",
    language: "en",
    text: "Welcome to FinchVideo. Let us edit your lesson.",
    updatedAt: "2026-12-25T12:00:00.000Z",
    words: [
      { word: "Welcome", startMs: 0, endMs: 400 },
      { word: "to", startMs: 420, endMs: 550 },
      { word: "FinchVideo.", startMs: 560, endMs: 1200 },
      { word: "Let", startMs: 1500, endMs: 1700 },
      { word: "us", startMs: 1720, endMs: 1850 },
      { word: "edit", startMs: 1860, endMs: 2100 },
      { word: "your", startMs: 2120, endMs: 2300 },
      { word: "lesson.", startMs: 2320, endMs: 2900 },
    ],
    segments: [
      {
        id: "seg-0",
        startMs: 0,
        endMs: 1200,
        text: "Welcome to FinchVideo.",
        wordStartIndex: 0,
        wordEndIndex: 3,
      },
      {
        id: "seg-1",
        startMs: 1500,
        endMs: 2900,
        text: "Let us edit your lesson.",
        wordStartIndex: 3,
        wordEndIndex: 8,
      },
    ],
    ...overrides,
  };
}

function makeMockAsrConfig(options: {
  transcript?: ClipTranscript;
  postStatus?: number;
  pollStates?: Array<{
    state: "queued" | "transcribing" | "done" | "error";
    error?: string | null;
    transcript?: ClipTranscript | null;
  }>;
  deferPoll?: { promise: Promise<void> };
} = {}): {
  config: AsrServiceConfig;
  postCalls: string[];
  pollCalls: string[];
} {
  const postCalls: string[] = [];
  const pollCalls: string[] = [];
  const pollStates = options.pollStates ?? [
    { state: "queued", error: null, transcript: null },
    { state: "done", error: null, transcript: options.transcript ?? makeTranscript() },
  ];
  let pollIdx = 0;

  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://media.example/")) {
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
      } as Response;
    }
    if (url === "https://asr.example/jobs" && init?.method === "POST") {
      postCalls.push(url);
      const status = options.postStatus ?? 202;
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => ({ jobId: "job-641" }),
      } as Response;
    }
    if (url.startsWith("https://asr.example/jobs/")) {
      pollCalls.push(url);
      if (options.deferPoll) {
        await options.deferPoll.promise;
      }
      const next = pollStates[Math.min(pollIdx, pollStates.length - 1)];
      pollIdx += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          jobId: "job-641",
          state: next.state,
          error: next.error ?? null,
          transcript: next.transcript ?? null,
        }),
      } as Response;
    }
    return { ok: false, status: 404, json: async () => ({}) } as Response;
  }) as typeof fetch;

  return {
    config: { baseUrl: "https://asr.example", fetchFn },
    postCalls,
    pollCalls,
  };
}

describe("Studio #641: FinchVideo Transcribe action wired to finch-asr", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("createFinchAsrTranscriber queues POST /jobs and polls GET /jobs/:id until done", async () => {
    const { config, postCalls, pollCalls } = makeMockAsrConfig();
    const transcribe = createFinchAsrTranscriber(config, { pollIntervalMs: 0 });
    const result = await transcribe(makeAsset(), "hash-speech-001");

    expect(postCalls).toEqual(["https://asr.example/jobs"]);
    expect(pollCalls).toHaveLength(2);
    expect(result.segments).toHaveLength(2);
    expect(result.segments[0].text).toBe("Welcome to FinchVideo.");
  });

  it("applyTranscriptCuesToNleState offsets cues to clip timeline placement and preserves hand-made cues", () => {
    const asset = makeAsset();
    const clip = {
      ...clipFromAsset(asset, 2000, "clip-v1"),
      sourceInMs: 0,
      sourceOutMs: 5000,
    };
    const base = {
      ...addClip(emptyNleState(), clip),
      captions: [{ id: "manual-1", startMs: 500, endMs: 1500, text: "Manual intro" }],
    };

    const { state, cueCount } = applyTranscriptCuesToNleState(base, clip, makeTranscript());
    expect(cueCount).toBe(2);
    expect(state.captions.map((c) => c.text)).toEqual([
      "Manual intro",
      "Welcome to FinchVideo.",
      "Let us edit your lesson.",
    ]);
    expect(state.captions[1].startMs).toBe(2000);
    expect(state.captions[1].endMs).toBe(3200);
  });

  it("Advanced inspector invokes transcribeFilmCraftClip, shows progress, places editable cues, and caches repeat clicks", async () => {
    const asset = makeAsset();
    const clip = clipFromAsset(asset, 0, "clip-speech");
    const initialState = addClip(emptyNleState(), clip);

    let releasePoll!: () => void;
    const deferPoll = {
      promise: new Promise<void>((resolve) => {
        releasePoll = resolve;
      }),
    };
    const { config, postCalls } = makeMockAsrConfig({ deferPoll });
    const bridgeSpy = vi.spyOn(transcriptBridge, "transcribeFilmCraftClip");

    await act(async () => {
      root.render(
        <FilmCraftStudioFrame
          initialMode="advanced"
          initialState={initialState}
          localLibraryItems={[asset]}
          asrConfig={config}
          asrPollIntervalMs={0}
          hostOrigin="https://studio.finchlearn.com"
        />,
      );
    });

    const btn = container.querySelector<HTMLButtonElement>(
      '[data-testid="inspector-transcribe-btn"]',
    );
    expect(btn).not.toBeNull();
    expect(btn?.textContent).toBe("Transcribe clip");

    // Start transcription and verify in-flight disabled / progress state.
    await act(async () => {
      btn?.click();
      await Promise.resolve();
    });

    const runningBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="inspector-transcribe-btn"]',
    );
    expect(runningBtn?.disabled).toBe(true);
    expect(runningBtn?.textContent).toBe("Transcribing...");

    // Complete poll and flush microtasks.
    await act(async () => {
      releasePoll();
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(bridgeSpy).toHaveBeenCalledTimes(1);
    expect(postCalls).toHaveLength(1);
    expect(
      container.querySelector('[data-testid="inspector-transcribe-status"]')?.textContent,
    ).toContain("Added 2 caption cues from speech.");

    // Switch to Captions tab and verify cues are rendered and editable.
    const captionsTab = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    ).find((el) => el.textContent === "Captions");
    expect(captionsTab).toBeDefined();
    await act(async () => {
      captionsTab?.click();
    });

    const cueInputs = Array.from(
      container.querySelectorAll<HTMLInputElement>(".fc-caption-cue-item input"),
    );
    expect(cueInputs.map((i) => i.value)).toEqual([
      "Welcome to FinchVideo.",
      "Let us edit your lesson.",
    ]);

    // Click Transcribe clip again on the unchanged clip -> should resolve as cached without a new POST.
    const transcribeAgainBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="inspector-transcribe-btn"]',
    );
    await act(async () => {
      transcribeAgainBtn?.click();
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(bridgeSpy).toHaveBeenCalledTimes(2);
    expect(postCalls).toHaveLength(1);
    expect(
      container.querySelector('[data-testid="inspector-transcribe-status"]')?.textContent,
    ).toContain("Already transcribed");
  });

  it("renders a plain-language failure message on ASR service error and empty transcript", async () => {
    const asset = makeAsset();
    const clip = clipFromAsset(asset, 0, "clip-err");
    const initialState = addClip(emptyNleState(), clip);

    const { config: errConfig } = makeMockAsrConfig({
      pollStates: [{ state: "error", error: "Audio track could not be decoded", transcript: null }],
    });

    await act(async () => {
      root.render(
        <FilmCraftStudioFrame
          initialMode="advanced"
          initialState={initialState}
          localLibraryItems={[asset]}
          asrConfig={errConfig}
          asrPollIntervalMs={0}
          hostOrigin="https://studio.finchlearn.com"
        />,
      );
    });

    const btn = container.querySelector<HTMLButtonElement>(
      '[data-testid="inspector-transcribe-btn"]',
    );
    await act(async () => {
      btn?.click();
      await new Promise((r) => setTimeout(r, 20));
    });

    const errEl = container.querySelector('[data-testid="inspector-transcribe-error"]');
    expect(errEl?.getAttribute("role")).toBe("alert");
    expect(errEl?.textContent).toContain("Audio track could not be decoded");
    expect(btn?.disabled).toBe(false);

    // Now test empty transcript (no segments).
    const { config: emptyConfig } = makeMockAsrConfig({
      transcript: makeTranscript({ segments: [], words: [], text: "" }),
    });

    await act(async () => {
      root.render(
        <FilmCraftStudioFrame
          initialMode="advanced"
          initialState={initialState}
          localLibraryItems={[asset]}
          asrConfig={emptyConfig}
          asrPollIntervalMs={0}
          hostOrigin="https://studio.finchlearn.com"
        />,
      );
    });

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[data-testid="inspector-transcribe-btn"]')
        ?.click();
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(
      container.querySelector('[data-testid="inspector-transcribe-error"]')?.textContent,
    ).toContain("No speech cues were found");
  });

  it("hides the Transcribe action when asrConfig is null or filmcraft-asr-service flag is off", async () => {
    const asset = makeAsset();
    const clip = clipFromAsset(asset, 0, "clip-gated");
    const initialState = addClip(emptyNleState(), clip);
    const { config } = makeMockAsrConfig();

    // Case 1: asrConfig is null (mirrors asrConfigFromEnv() === null).
    await act(async () => {
      root.render(
        <FilmCraftStudioFrame
          initialMode="advanced"
          initialState={initialState}
          localLibraryItems={[asset]}
          asrConfig={null}
          hostOrigin="https://studio.finchlearn.com"
        />,
      );
    });
    expect(container.querySelector('[data-testid="inspector-transcribe-btn"]')).toBeNull();

    // Case 2: flag is off even when asrConfig is provided.
    await act(async () => {
      root.render(
        <FilmCraftStudioFrame
          initialMode="advanced"
          initialState={initialState}
          localLibraryItems={[asset]}
          asrConfig={config}
          featureFlags={{ [FILMCRAFT_FEATURE_FLAG_KEYS.asrService]: false }}
          hostOrigin="https://studio.finchlearn.com"
        />,
      );
    });
    expect(container.querySelector('[data-testid="inspector-transcribe-btn"]')).toBeNull();
  });

  it("Simple mode inspector transcribes the selected clip and shows cues in Captions tab", async () => {
    const asset = makeAsset();
    const clip = clipFromAsset(asset, 0, "clip-simple");
    const initialState = addClip(emptyNleState(), clip);
    const { config } = makeMockAsrConfig();

    await act(async () => {
      root.render(
        <FilmCraftStudioFrame
          initialMode="simple"
          initialState={initialState}
          localLibraryItems={[asset]}
          asrConfig={config}
          asrPollIntervalMs={0}
          hostOrigin="https://studio.finchlearn.com"
        />,
      );
    });

    const btn = container.querySelector<HTMLButtonElement>(
      '[data-testid="simple-transcribe-btn"]',
    );
    expect(btn).not.toBeNull();

    await act(async () => {
      btn?.click();
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(
      container.querySelector('[data-testid="simple-transcribe-status"]')?.textContent,
    ).toContain("Added 2 caption cues from speech.");

    const captionsTab = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    ).find((el) => el.textContent === "Captions");
    await act(async () => {
      captionsTab?.click();
    });

    const inputs = Array.from(
      container.querySelectorAll<HTMLInputElement>('[data-testid="inspector-panel"] input[type="text"]'),
    );
    expect(inputs.map((i) => i.value)).toEqual([
      "Welcome to FinchVideo.",
      "Let us edit your lesson.",
    ]);
  });
});
