// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import type { AudioObject } from "@finch-studio/core";
import { AudioPanel } from "../components/AudioPanel";
import {
  buildFinchSoundUrl,
  carryableAudioUrl,
  finchLearnOriginForStudioOrigin,
} from "../finchSoundLink";
import { useStudioStore } from "../store";

describe("finchSoundLink (Studio #598)", () => {
  it("pairs the dev Studio host with dev FinchLearn and everything else with production", () => {
    expect(finchLearnOriginForStudioOrigin("https://devstudio.finchlearn.com")).toBe(
      "https://dev.finchlearn.com",
    );
    expect(finchLearnOriginForStudioOrigin("https://studio.finchlearn.com")).toBe(
      "https://finchlearn.com",
    );
    expect(finchLearnOriginForStudioOrigin("http://localhost:5174")).toBe(
      "https://finchlearn.com",
    );
    expect(finchLearnOriginForStudioOrigin("not a url")).toBe("https://finchlearn.com");
  });

  it("carries only a public https audio URL with no credentials and no query string", () => {
    expect(carryableAudioUrl("https://cdn.example.com/voice.wav")).toBe(
      "https://cdn.example.com/voice.wav",
    );
    // Signed URL: the query token must never ride in the link.
    expect(carryableAudioUrl("https://cdn.example.com/voice.wav?sig=secret")).toBeNull();
    expect(carryableAudioUrl("https://user:pass@cdn.example.com/voice.wav")).toBeNull();
    expect(carryableAudioUrl("http://cdn.example.com/voice.wav")).toBeNull();
    // R2 key, blob, and data references carry nothing.
    expect(carryableAudioUrl("u/owner-id/assets/voice.wav")).toBeNull();
    expect(carryableAudioUrl("blob:https://studio.finchlearn.com/abc")).toBeNull();
    expect(carryableAudioUrl("data:audio/wav;base64,AAAA")).toBeNull();
    expect(carryableAudioUrl(undefined)).toBeNull();
    expect(carryableAudioUrl("  ")).toBeNull();
  });

  it("builds the FinchLearn app door link with intent and safe clip identity", () => {
    const url = new URL(
      buildFinchSoundUrl({
        studioOrigin: "https://devstudio.finchlearn.com",
        clipName: "  Scene narration  ",
        resource: "https://cdn.example.com/voice.wav",
      }),
    );
    expect(url.origin).toBe("https://dev.finchlearn.com");
    expect(url.hash).toBe("#/app");
    expect(url.searchParams.get("finchsound")).toBe("1");
    expect(url.searchParams.get("source")).toBe("studio");
    expect(url.searchParams.get("clip")).toBe("Scene narration");
    expect(url.searchParams.get("audio")).toBe("https://cdn.example.com/voice.wav");
  });

  it("omits unsafe identity instead of faking a seeded asset", () => {
    const url = new URL(
      buildFinchSoundUrl({
        studioOrigin: "https://studio.finchlearn.com",
        resource: "u/owner-id/assets/voice.wav",
      }),
    );
    expect(url.origin).toBe("https://finchlearn.com");
    expect(url.searchParams.get("finchsound")).toBe("1");
    expect(url.searchParams.has("clip")).toBe(false);
    expect(url.searchParams.has("audio")).toBe(false);
    expect(url.toString()).not.toContain("owner-id");
  });
});

describe("AudioPanel FinchSound entry (Studio #598)", () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    if (root) act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
  });

  function renderPanel(clip?: AudioObject): HTMLDivElement {
    const store = useStudioStore.getState();
    store.newProject();
    if (clip) store.addObject(clip);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(<AudioPanel tMs={0} />);
    });
    return container;
  }

  it("shows a per-clip FinchSound link beside the existing controls", () => {
    const clip: AudioObject = {
      id: "clip-598",
      type: "audio",
      name: "Scene narration",
      resource: "u/owner-id/assets/voice.wav",
      timing: { start: 0, duration: 5 },
      extensions: {
        "x-finch-studio": { waveformPeaks: [0.2, 0.5, 0.8], fadeInMs: 100 },
      },
    };
    const el = renderPanel(clip);
    const link = el.querySelector<HTMLAnchorElement>("a.finchsound-link");
    expect(link).not.toBeNull();
    expect(link?.textContent).toContain("Open in FinchSound");
    expect(link?.getAttribute("aria-label")).toContain("Scene narration");
    expect(link?.target).toBe("_blank");
    expect(link?.rel).toContain("noopener");
    const href = new URL(link?.href ?? "");
    expect(href.searchParams.get("finchsound")).toBe("1");
    expect(href.searchParams.get("clip")).toBe("Scene narration");
    // The R2 key never rides in the link.
    expect(href.searchParams.has("audio")).toBe(false);
    expect(link?.href).not.toContain("owner-id");
    // Honest copy: no promise that the clip loads seeded.
    expect(el.textContent).toContain("cannot load this clip from Studio yet");
    // Existing controls still render: role, fades, keyframes, Clean Voice.
    expect(el.textContent).toContain("Role");
    expect(el.textContent).toContain("Fade in (ms)");
    expect(el.textContent).toContain("Add keyframe at playhead");
    expect(el.textContent).toContain("Clean Voice");
  });

  it("shows a panel-level FinchSound entry when the scene has no clips", () => {
    const el = renderPanel();
    const link = el.querySelector<HTMLAnchorElement>("a.finchsound-link");
    expect(link).not.toBeNull();
    expect(link?.textContent).toContain("Open in FinchSound");
    expect(el.textContent).toContain("No audio clips in this scene yet.");
  });
});
