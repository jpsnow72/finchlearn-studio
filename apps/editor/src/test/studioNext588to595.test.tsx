// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaAsset } from "@finch-studio/media";
import { CraftHostIframeViewport } from "../components/CraftHostIframeViewport.js";
import { FilmCraftStudioFrame } from "../components/FilmCraftStudioFrame.js";
import { TimelineArea } from "../components/NlePanels.js";
import {
  addClip,
  clipFromAsset,
  emptyNleState,
  type NleState,
} from "../studio-next/nleState.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

const CLIP_ASSET: MediaAsset = {
  id: "asset-clip-1",
  source: "user",
  kind: "video",
  name: "A very long clip name that will not fit in the chip.mp4",
  durationMs: 8000,
  tags: [],
};

function stateWithClip(): NleState {
  return addClip(emptyNleState(), clipFromAsset(CLIP_ASSET, 0));
}

describe("FinchVideo frame group #588 to #595", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it("#588 Simple mode Play actually advances the playhead and stops at the end", () => {
    vi.useFakeTimers();
    act(() => {
      root.render(
        <FilmCraftStudioFrame
          hostOrigin="https://studio.finchlearn.com"
          frameBase="https://filmcraft.finchlearn.com/"
          initialState={stateWithClip()}
        />,
      );
    });
    const playButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="Play preview"]',
    );
    if (!playButton) throw new Error("Missing Play preview button");
    act(() => playButton.click());
    expect(
      container.querySelector('[aria-label="Pause preview"]'),
    ).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    const stage = container.querySelector('[data-testid="preview-stage"]');
    expect(stage?.textContent).toContain("00:01 / 00:08");
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(stage?.textContent).toContain("00:08 / 00:08");
    expect(
      container.querySelector('[aria-label="Play preview"]'),
    ).not.toBeNull();
  });

  it("#588 ruler click seeks without selecting, and one click selects a clip", () => {
    const onSeek = vi.fn();
    const onSelectClip = vi.fn();
    const state: NleState = {
      ...stateWithClip(),
      captions: [{ id: "cue-1", startMs: 0, endMs: 2000, text: "Hello caption" }],
    };
    act(() => {
      root.render(
        <TimelineArea
          state={state}
          libraryItems={[]}
          onSelectClip={onSelectClip}
          onDropAsset={() => {}}
          onSplitAtPlayhead={() => {}}
          onSeek={onSeek}
        />,
      );
    });
    const ruler = container.querySelector('[data-testid="timeline-ruler"]');
    if (!ruler) throw new Error("Missing timeline ruler");
    act(() => {
      ruler.dispatchEvent(
        new MouseEvent("click", { bubbles: true, clientX: 142 }),
      );
    });
    // (142 - 70 lane offset) / 12 px per second = 6000 ms.
    expect(onSeek).toHaveBeenCalledWith(6000);
    expect(onSelectClip).not.toHaveBeenCalled();

    const clipButton = container.querySelector<HTMLButtonElement>(
      "button.timeline-clip",
    );
    if (!clipButton) throw new Error("Missing clip button");
    act(() => clipButton.click());
    expect(onSelectClip).toHaveBeenCalledTimes(1);
    expect(onSelectClip).toHaveBeenCalledWith(state.clips[0]?.id);
  });

  it("#594 timeline clips and caption chips carry the full label as a tooltip with ellipsis", () => {
    const state: NleState = {
      ...stateWithClip(),
      captions: [{ id: "cue-1", startMs: 0, endMs: 2000, text: "Hello caption" }],
    };
    act(() => {
      root.render(
        <TimelineArea
          state={state}
          libraryItems={[]}
          onSelectClip={() => {}}
          onDropAsset={() => {}}
          onSplitAtPlayhead={() => {}}
          onSeek={() => {}}
        />,
      );
    });
    const clipButton = container.querySelector<HTMLButtonElement>(
      "button.timeline-clip",
    );
    expect(clipButton?.getAttribute("title")).toBe(CLIP_ASSET.name);
    expect(
      clipButton?.querySelector(".nle-clip-label")?.textContent,
    ).toBe(CLIP_ASSET.name);
    const captionChip = container.querySelector(
      '[data-testid="track-cc1"] .nle-caption-clip',
    );
    expect(captionChip?.getAttribute("title")).toBe("Hello caption");
  });

  it("#590 the hosted frame viewport is a named region and documents the keyboard model", () => {
    act(() => {
      root.render(
        <CraftHostIframeViewport
          frameBase="https://finchvideo.finchlearn.com/"
          hostOrigin="https://studio.finchlearn.com"
        />,
      );
    });
    const viewport = container.querySelector('[data-testid="craft-host-viewport"]');
    expect(viewport?.getAttribute("role")).toBe("region");
    expect(viewport?.getAttribute("aria-label")).toBe("FinchVideo editor frame");
    const frame = container.querySelector<HTMLIFrameElement>(
      '[data-testid="craft-host-frame"]',
    );
    expect(frame?.getAttribute("title")).toBe("FinchVideo editor");
    expect(container.textContent).toContain("Space plays or pauses");
    expect(container.textContent).toContain("F6");
  });

  it("#595 a completed library export leaves a persistent history entry that names the caption state", async () => {
    act(() => {
      root.render(
        <FilmCraftStudioFrame
          hostOrigin="https://studio.finchlearn.com"
          frameBase="https://filmcraft.finchlearn.com/"
          initialState={stateWithClip()}
          artifactWriter={{ put: async () => {} }}
        />,
      );
    });
    const exportButton = [...container.querySelectorAll("button")].find((item) =>
      item.textContent?.includes("Export to library"),
    );
    if (!exportButton) throw new Error("Missing Export to library button");
    act(() => exportButton.click());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const history = container.querySelector(
      '[data-testid="filmcraft-export-history"]',
    );
    expect(history).not.toBeNull();
    expect(history?.textContent).toContain("Export saved to the shared library");
    expect(history?.textContent).toContain("No captions in this sequence.");
  });
});
