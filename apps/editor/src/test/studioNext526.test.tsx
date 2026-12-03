// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaAsset } from "@finch-studio/media";
import {
  buildFilmCraftFrameUrl,
  isTrustedHostOrigin,
  parseFilmCraftMessage,
} from "../studio-next/filmcraftHost.js";
import {
  addClip,
  captionsToVtt,
  clipFromAsset,
  emptyNleState,
  splitClipAt,
  trimClip,
} from "../studio-next/nleState.js";
import {
  buildProducedAssetMetadata,
  buildSavePlan,
  classifySavedFile,
  writeDualArtifacts,
} from "../studio-next/dualArtifacts.js";
import {
  filterLibraryItems,
  listSharedLibrary,
  parseLibraryAssetDragData,
} from "../studio-next/sharedLibrary.js";
import { FilmCraftStudioFrame } from "../components/FilmCraftStudioFrame.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

const COURSE_CLIP: MediaAsset = {
  id: "asset-course-1",
  source: "user",
  kind: "video",
  name: "Lesson intro.mp4",
  durationMs: 8000,
  tags: ["lesson"],
};
const STOCK_CLIP: MediaAsset = {
  id: "asset-stock-1",
  source: "finch-stock",
  kind: "video",
  name: "Office b-roll.mp4",
  durationMs: 6000,
  tags: ["office"],
  credit: "Finch Stock",
};
const UNSPLASH_CLIP: MediaAsset = {
  id: "asset-unsplash-1",
  source: "unsplash",
  kind: "image",
  name: "Mountain lake",
  tags: ["nature"],
  credit: "Photo via Unsplash",
};
const ALL = [COURSE_CLIP, STOCK_CLIP, UNSPLASH_CLIP];

describe("FilmCraft bridge origin policy (#2066 fix, host side)", () => {
  it("builds the frame URL with host=parent and the host origin", () => {
    const url = buildFilmCraftFrameUrl(
      "https://filmcraft.finchlearn.com/",
      "https://studio.finchlearn.com",
    );
    expect(url).toContain("host=parent");
    expect(url).toContain(
      `hostOrigin=${encodeURIComponent("https://studio.finchlearn.com")}`,
    );
  });

  it("trusts allowlisted and localhost origins and rejects lookalikes", () => {
    expect(isTrustedHostOrigin("https://devstudio.finchlearn.com")).toBe(true);
    expect(isTrustedHostOrigin("http://localhost:5174")).toBe(true);
    expect(isTrustedHostOrigin("https://finchlearn.com.evil.example")).toBe(false);
    expect(isTrustedHostOrigin("https://evil.example")).toBe(false);
    expect(
      buildFilmCraftFrameUrl("https://filmcraft.finchlearn.com/", "https://evil.example"),
    ).toBeNull();
  });

  it("accepts messages only from the frame origin and window", () => {
    const frameWindow = {};
    const base = {
      origin: "https://filmcraft.finchlearn.com",
      source: frameWindow,
    };
    expect(
      parseFilmCraftMessage(
        { ...base, data: { type: "filmcraft:ready", version: "1.0", file: false } },
        "https://filmcraft.finchlearn.com",
        frameWindow,
      ),
    ).toEqual({ kind: "ready", version: "1.0", file: false });
    expect(
      parseFilmCraftMessage(
        { ...base, origin: "https://evil.example", data: { type: "filmcraft:ready" } },
        "https://filmcraft.finchlearn.com",
        frameWindow,
      ),
    ).toBeNull();
    expect(
      parseFilmCraftMessage(
        { ...base, source: {}, data: { type: "filmcraft:ready" } },
        "https://filmcraft.finchlearn.com",
        frameWindow,
      ),
    ).toBeNull();
    expect(
      parseFilmCraftMessage(
        {
          ...base,
          data: { type: "filmcraft:save", name: "cut.mp4", saveAs: false, bytes: new Uint8Array([1]) },
        },
        "https://filmcraft.finchlearn.com",
        frameWindow,
      )?.kind,
    ).toBe("save");
  });
});

describe("shared library rail model", () => {
  it("filters the three sources and searches within one source", () => {
    expect(filterLibraryItems(ALL, "user", "").map((a) => a.id)).toEqual(["asset-course-1"]);
    expect(filterLibraryItems(ALL, "finch-stock", "").map((a) => a.id)).toEqual(["asset-stock-1"]);
    expect(filterLibraryItems(ALL, "unsplash", "nature").map((a) => a.id)).toEqual(["asset-unsplash-1"]);
  });

  it("lists server first and falls back honestly", async () => {
    const server = await listSharedLibrary(
      { list: async () => ALL, upload: async () => COURSE_CLIP },
      [],
    );
    expect(server.source).toBe("server");
    expect(server.items).toHaveLength(3);
    const local = await listSharedLibrary(
      {
        list: async () => {
          throw new Error("offline");
        },
        upload: async () => COURSE_CLIP,
      },
      ALL,
    );
    expect(local.source).toBe("local");
    expect(local.items).toHaveLength(3);
  });

  it("round trips the drag payload by asset id", () => {
    const data = JSON.stringify({ assetId: "asset-stock-1" });
    expect(parseLibraryAssetDragData(data, ALL)?.id).toBe("asset-stock-1");
    expect(parseLibraryAssetDragData("not json", ALL)).toBeNull();
    expect(parseLibraryAssetDragData(JSON.stringify({ assetId: "nope" }), ALL)).toBeNull();
  });
});

describe("NLE presentation state", () => {
  it("adds a clip from each source, trims it and splits it", () => {
    let state = emptyNleState();
    state = addClip(state, clipFromAsset(COURSE_CLIP, 0, "c1"));
    state = addClip(state, clipFromAsset(STOCK_CLIP, 8000, "c2"));
    state = addClip(state, clipFromAsset(UNSPLASH_CLIP, 14000, "c3"));
    expect(state.clips).toHaveLength(3);

    state = trimClip(state, "c1", "end", 6000);
    expect(state.clips[0].durationMs).toBe(6000);
    expect(state.clips[0].sourceOutMs).toBe(6000);
    state = trimClip(state, "c1", "start", 1000);
    expect(state.clips[0].startMs).toBe(1000);
    expect(state.clips[0].sourceInMs).toBe(1000);
    expect(state.clips[0].durationMs).toBe(5000);

    state = splitClipAt(state, "c1", 3000, "c1-right");
    const left = state.clips.find((clip) => clip.id === "c1");
    const right = state.clips.find((clip) => clip.id === "c1-right");
    expect(left?.durationMs).toBe(2000);
    expect(right?.startMs).toBe(3000);
    expect(right?.sourceInMs).toBe(3000);
    expect(right?.durationMs).toBe(3000);
    // A split outside the clip is a no-op.
    expect(splitClipAt(state, "c1", 99999).clips).toHaveLength(state.clips.length);
  });

  it("renders caption cues as WebVTT", () => {
    const vtt = captionsToVtt([
      { id: "q1", startMs: 0, endMs: 2500, text: "Hello." },
      { id: "q2", startMs: 2500, endMs: 5000, text: "World." },
    ]);
    expect(vtt.startsWith("WEBVTT")).toBe(true);
    expect(vtt).toContain("00:00:00.000 --> 00:00:02.500");
    expect(vtt).toContain("Hello.");
  });
});

describe("dual-artifact save and export", () => {
  it("builds the layout and classifies frame saves", () => {
    const metadata = buildProducedAssetMetadata({
      ownerId: "user-1",
      assetId: "asset-9",
      name: "Cut",
      deliveryExt: "mp4",
      sourceExt: "fcproj",
      hasCaptions: true,
      durationMs: 12000,
      createdAt: "2026-12-02T00:00:00.000Z",
    });
    expect(metadata.artifacts.delivery).toBe("u/user-1/assets/asset-9/delivery.mp4");
    expect(metadata.artifacts.source).toBe("u/user-1/assets/asset-9/source.fcproj");
    expect(metadata.artifacts.captions).toBe("u/user-1/assets/asset-9/captions.vtt");
    expect(metadata.artifacts.metadata).toBe("u/user-1/assets/asset-9/metadata.json");
    expect(buildSavePlan(metadata).map((entry) => entry.slot)).toEqual([
      "delivery",
      "source",
      "captions",
      "metadata",
    ]);
    expect(classifySavedFile("cut.mp4")).toBe("delivery");
    expect(classifySavedFile("project.fcproj")).toBe("source");
    expect(classifySavedFile("caps.vtt")).toBe("captions");
  });

  it("writes delivery, source, captions and metadata in order", async () => {
    const puts: string[] = [];
    const metadata = buildProducedAssetMetadata({
      ownerId: "user-1",
      assetId: "asset-9",
      name: "Cut",
      deliveryExt: "mp4",
      sourceExt: "fcproj",
      hasCaptions: true,
      durationMs: 12000,
    });
    await writeDualArtifacts(
      {
        put: async (key) => {
          puts.push(key);
        },
      },
      {
        metadata,
        delivery: new Blob(["v"], { type: "video/mp4" }),
        deliveryContentType: "video/mp4",
        source: new Blob(["p"]),
        captionsVtt: "WEBVTT\n",
      },
    );
    expect(puts).toEqual([
      "u/user-1/assets/asset-9/delivery.mp4",
      "u/user-1/assets/asset-9/source.fcproj",
      "u/user-1/assets/asset-9/captions.vtt",
      "u/user-1/assets/asset-9/metadata.json",
    ]);
  });
});

describe("FilmCraftStudioFrame surface", () => {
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
  });

  const renderFrame = (extra: Record<string, unknown> = {}) => {
    act(() => {
      root.render(
        <FilmCraftStudioFrame
          localLibraryItems={ALL}
          hostOrigin="https://studio.finchlearn.com"
          frameBase="https://filmcraft.finchlearn.com/"
          {...extra}
        />,
      );
    });
  };

  const clickButton = (label: string) => {
    const button = [...container.querySelectorAll("button")].find((item) =>
      item.textContent?.includes(label),
    );
    if (!button) throw new Error(`Missing button ${label}`);
    act(() => button.click());
  };

  it("renders the rail, the hosted frame, the monitor, the inspector and 4 tracks", () => {
    renderFrame();
    expect(container.querySelector('[data-testid="finch-media-source-rail"]')).not.toBeNull();
    const frame = container.querySelector<HTMLIFrameElement>('[data-testid="craft-host-frame"]');
    expect(frame?.getAttribute("src")).toContain("host=parent");
    expect(frame?.getAttribute("src")).toContain("hostOrigin=");
    expect(container.querySelector('[data-testid="preview-stage"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="inspector-panel"]')).not.toBeNull();
    for (const track of ["v2", "v1", "a1", "cc1"]) {
      expect(container.querySelector(`[data-testid="track-${track}"]`)).not.toBeNull();
    }
    // The caption overlay shows the cue under the playhead.
    expect(container.querySelector('[data-testid="caption-overlay"]')?.textContent).toContain(
      "Welcome to the lesson.",
    );
  });

  it("inserts from all three sources through the rail tabs", () => {
    renderFrame();
    const insertByAria = (name: string) => {
      const button = container.querySelector<HTMLButtonElement>(
        `[aria-label="Insert ${name} on the timeline"]`,
      );
      if (!button) throw new Error(`Missing insert for ${name}`);
      act(() => button.click());
    };
    insertByAria("Lesson intro.mp4");
    const clickTab = (label: string) => {
      const tab = container.querySelector<HTMLButtonElement>(
        `[role="tab"][aria-label="${label}"]`,
      );
      if (!tab) throw new Error(`Missing tab ${label}`);
      act(() => tab.click());
    };
    clickTab("Finch Stock");
    insertByAria("Office b-roll.mp4");
    clickTab("Unsplash");
    insertByAria("Mountain lake");
    const clips = container.querySelectorAll(".nle-lane .timeline-clip");
    expect(clips.length).toBeGreaterThanOrEqual(3);
    expect(container.textContent).toContain("Lesson intro.mp4");
    expect(container.textContent).toContain("Office b-roll.mp4");
  });

  it("exports the dual artifacts through the writer port", async () => {
    const puts: string[] = [];
    const onExported = vi.fn();
    renderFrame({
      artifactWriter: {
        put: async (key: string) => {
          puts.push(key);
        },
      },
      ownerId: "user-1",
      onExported,
    });
    clickButton("Export to library");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(puts.some((key) => key.endsWith("/delivery.mp4"))).toBe(true);
    expect(puts.some((key) => key.endsWith("/captions.vtt"))).toBe(true);
    expect(puts.some((key) => key.endsWith("/metadata.json"))).toBe(true);
    expect(onExported).toHaveBeenCalled();
    expect(container.textContent).toContain("pickable from the course editor");
  });

  it("fails closed when the host origin is not trusted", () => {
    renderFrame({ hostOrigin: "https://evil.example" });
    expect(container.textContent).toContain("cannot be hosted from this origin");
    expect(container.querySelector('[data-testid="craft-host-frame"]')).toBeNull();
  });
});
