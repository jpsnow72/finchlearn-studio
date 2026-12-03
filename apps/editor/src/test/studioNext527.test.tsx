// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaAsset } from "@finch-studio/media";
import {
  addTimelineMarker,
  applyTrimMode,
  commitNleHistory,
  createDemoAdvancedState,
  createNestedSequence,
  createNleHistory,
  exitNestedSequence,
  getActiveClips,
  hasAdvancedEdits,
  historyStepCount,
  openNestedSequence,
  rateStretchClip,
  redoNleHistory,
  rippleTrimClip,
  rollTrimClip,
  slideClip,
  slipClip,
  snapTimeMs,
  splitClipWithLinks,
  threePointInsert,
  threePointOverwrite,
  toggleTrackSyncLock,
  undoNleHistory,
  type SerializedFilmCraftProject,
} from "../studio-next/nleAdvanced.js";
import { addClip, clipFromAsset, emptyNleState, type NleState } from "../studio-next/nleState.js";
import { FilmCraftStudioFrame } from "../components/FilmCraftStudioFrame.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

const CLIP_A: MediaAsset = {
  id: "asset-a",
  source: "user",
  kind: "video",
  name: "Intro_Campus.mp4",
  durationMs: 8000,
  tags: ["1080p"],
};
const CLIP_B: MediaAsset = {
  id: "asset-b",
  source: "user",
  kind: "video",
  name: "Lab_Demo_4K.mp4",
  durationMs: 10000,
  tags: ["4K", "Source"],
};
const VO_ASSET: MediaAsset = {
  id: "asset-vo",
  source: "user",
  kind: "audio",
  name: "Module1_VO.wav",
  durationMs: 18000,
  tags: ["48kHz"],
};
const TEST_LIBRARY = [CLIP_A, CLIP_B, VO_ASSET];

function seededState(): NleState {
  let state = emptyNleState();
  state = addClip(state, {
    ...clipFromAsset(CLIP_A, 0, "v1-a"),
    durationMs: 6000,
    sourceOutMs: 6000,
    sourceTotalMs: 12000,
    linkGroupId: "grp-1",
  });
  state = addClip(state, {
    ...clipFromAsset(CLIP_B, 6000, "v1-b"),
    durationMs: 6000,
    sourceOutMs: 6000,
    sourceTotalMs: 12000,
  });
  state = addClip(state, {
    ...clipFromAsset(VO_ASSET, 0, "a1-a"),
    trackId: "a1",
    durationMs: 6000,
    sourceOutMs: 6000,
    sourceTotalMs: 18000,
    linkGroupId: "grp-1",
  });
  state = addClip(state, {
    ...clipFromAsset(VO_ASSET, 6000, "a2-bed"),
    trackId: "a2",
    durationMs: 10000,
    sourceOutMs: 10000,
    sourceTotalMs: 18000,
  });
  return {
    ...state,
    captions: [
      { id: "q1", startMs: 0, endMs: 5000, text: "Intro line." },
      { id: "q2", startMs: 6000, endMs: 11000, text: "Second line." },
    ],
  };
}

describe("Advanced NLE timeline manipulation engine (#527)", () => {
  it("performs Ripple Trim (B) with Sync Locks and Linked V1+A1", () => {
    const base = seededState();
    // Extend v1-a end from 6000ms to 7500ms (+1500ms).
    const rippled = rippleTrimClip(base, "v1-a", "end", 7500);
    expect(rippled.clips.find((c) => c.id === "v1-a")?.durationMs).toBe(7500);
    // Linked A1 partner extended together.
    expect(rippled.clips.find((c) => c.id === "a1-a")?.durationMs).toBe(7500);
    // Downstream clip on V1 shifted by +1500ms.
    expect(rippled.clips.find((c) => c.id === "v1-b")?.startMs).toBe(7500);
    // Downstream clip on sync-locked A2 shifted by +1500ms.
    expect(rippled.clips.find((c) => c.id === "a2-bed")?.startMs).toBe(7500);
    // Downstream caption cue on sync-locked V3 shifted by +1500ms.
    expect(rippled.captions.find((q) => q.id === "q2")?.startMs).toBe(7500);

    // Turning off Sync Lock on A2 keeps A2 fixed during ripple trim.
    const unlockedA2 = toggleTrackSyncLock(base, "a2");
    const rippledUnlocked = rippleTrimClip(unlockedA2, "v1-a", "end", 7500);
    expect(rippledUnlocked.clips.find((c) => c.id === "v1-b")?.startMs).toBe(7500);
    expect(rippledUnlocked.clips.find((c) => c.id === "a2-bed")?.startMs).toBe(6000);
  });

  it("performs Roll (N), Slip (Y), Slide (U), and Rate Stretch (R)", () => {
    const base = seededState();

    // Roll: moves cut between v1-a and v1-b from 6000 to 7000, keeping total 12000ms.
    const rolled = rollTrimClip(base, "v1-a", "end", 7000);
    const rA = rolled.clips.find((c) => c.id === "v1-a")!;
    const rB = rolled.clips.find((c) => c.id === "v1-b")!;
    expect(rA.durationMs).toBe(7000);
    expect(rB.startMs).toBe(7000);
    expect(rB.durationMs).toBe(5000);

    // Slip: shifts source window by +1500ms without moving timeline placement.
    const slipped = slipClip(base, "v1-a", 1500);
    const sA = slipped.clips.find((c) => c.id === "v1-a")!;
    expect(sA.startMs).toBe(0);
    expect(sA.durationMs).toBe(6000);
    expect(sA.sourceInMs).toBe(1500);
    expect(sA.sourceOutMs).toBe(7500);

    // Slide: add a third clip so middle clip slides between neighbors.
    const withThird = addClip(base, {
      ...clipFromAsset(CLIP_A, 12000, "v1-c"),
      durationMs: 6000,
      sourceOutMs: 6000,
    });
    const slid = slideClip(withThird, "v1-b", 1000);
    expect(slid.clips.find((c) => c.id === "v1-a")?.durationMs).toBe(7000);
    expect(slid.clips.find((c) => c.id === "v1-b")?.startMs).toBe(7000);
    expect(slid.clips.find((c) => c.id === "v1-c")?.startMs).toBe(13000);

    // Rate stretch: double duration -> 0.5x speed while preserving source span.
    const stretched = rateStretchClip(base, "v1-a", "end", 12000);
    const stA = stretched.clips.find((c) => c.id === "v1-a")!;
    expect(stA.durationMs).toBe(12000);
    expect(stA.speed).toBe(0.5);
    expect(stA.sourceOutMs - stA.sourceInMs).toBe(6000);

    // Dispatcher routes all 5 trim modes.
    expect(applyTrimMode(base, "rate-stretch", "v1-a", "end", 3000).clips[0].speed).toBe(2);
  });

  it("performs Razor Split (C) across linked V1+A1, Magnetic Snapping (S), Markers (M), and 3-Point Editing", () => {
    const base = seededState();
    const split = splitClipWithLinks(base, "v1-a", 3000);
    const v1Clips = split.clips.filter((c) => c.trackId === "v1");
    const a1Clips = split.clips.filter((c) => c.trackId === "a1");
    expect(v1Clips).toHaveLength(3);
    expect(a1Clips).toHaveLength(2);
    expect(a1Clips[0].durationMs).toBe(3000);
    expect(a1Clips[1].startMs).toBe(3000);

    // Markers & Magnetic Snapping.
    const withMarker = addTimelineMarker(base, 9000, "M1 Key");
    const snap = snapTimeMs(withMarker, 9120);
    expect(snap.snappedMs).toBe(9000);
    expect(snap.snapTarget?.label).toBe("M1 Key");

    // Three-point Insert ripples downstream clips.
    const inserted = threePointInsert(base, CLIP_B, 1000, 4000, "v1", 6000);
    expect(inserted.clips.find((c) => c.id === "v1-b")?.startMs).toBe(9000);

    // Three-point Overwrite replaces [2000, 5000] inside v1-a without shifting v1-b.
    const overwritten = threePointOverwrite(base, CLIP_B, 0, 3000, "v1", 2000);
    expect(overwritten.clips.find((c) => c.id === "v1-b")?.startMs).toBe(6000);
    expect(overwritten.clips.filter((c) => c.trackId === "v1").length).toBe(4);
  });

  it("supports Nested Sequences and Unlimited Undo / Redo", () => {
    const base = seededState();
    const nested = createNestedSequence(base, ["v1-a", "a1-a"], "Intro Nest");
    expect(nested.nestedSequences).toHaveLength(1);
    const seqId = nested.nestedSequences![0].id;
    expect(hasAdvancedEdits(nested)).toBe(true);

    // Step inside the nested sequence and ripple-trim its internal video clip to 4000ms.
    let inside = openNestedSequence(nested, seqId);
    expect(getActiveClips(inside)).toHaveLength(2);
    inside = rippleTrimClip(inside, "v1-a", "end", 4000);

    // Exit back to Main Sequence: parent compound clip duration matches edited nested sequence.
    const back = exitNestedSequence(inside);
    expect(back.activeSequenceId).toBeNull();
    const parentClip = back.clips.find((c) => c.nestedSequenceId === seqId);
    expect(parentClip?.durationMs).toBe(4000);

    // Unlimited Undo / Redo over 50 sequential steps.
    let hist = createNleHistory(base);
    for (let i = 1; i <= 50; i += 1) {
      hist = commitNleHistory(hist, addTimelineMarker(hist.present, i * 1000, `M${i}`));
    }
    expect(historyStepCount(hist)).toBe(50);
    for (let i = 0; i < 50; i += 1) hist = undoNleHistory(hist);
    expect(historyStepCount(hist)).toBe(0);
    expect(hist.present.markers ?? []).toHaveLength(0);
    hist = redoNleHistory(hist);
    expect(historyStepCount(hist)).toBe(1);
    expect(hist.present.markers).toHaveLength(1);
  });
});

describe("FilmCraft Simple <-> Advanced shared workflow & export acceptance (#527)", () => {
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

  it("builds a timeline in Simple, opens in Advanced, ripple trims and edits a nested sequence, preserves state on Back to Simple, and exports matching dual artifacts", async () => {
    const written = new Map<string, Blob | string>();
    const onExported = vi.fn();

    await act(async () => {
      root.render(
        <FilmCraftStudioFrame
          localLibraryItems={TEST_LIBRARY}
          hostOrigin="https://studio.finchlearn.com"
          frameBase="https://filmcraft.finchlearn.com/"
          ownerId="user-527"
          artifactWriter={{
            put: async (key, body) => {
              written.set(key, body);
            },
          }}
          onExported={onExported}
        />,
      );
      await new Promise((r) => setTimeout(r, 0));
    });

    // 1. Build a short timeline in Simple surface (2 clips).
    const insertClipA = container.querySelector<HTMLButtonElement>(
      '[aria-label="Insert Intro_Campus.mp4 on the timeline"]',
    );
    const insertClipB = container.querySelector<HTMLButtonElement>(
      '[aria-label="Insert Lab_Demo_4K.mp4 on the timeline"]',
    );
    expect(insertClipA).not.toBeNull();
    expect(insertClipB).not.toBeNull();
    act(() => insertClipA!.click());
    act(() => insertClipB!.click());

    // 2. Open in Advanced directly (no export or conversion step).
    const openAdvancedBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="open-in-advanced-btn"]',
    );
    expect(openAdvancedBtn).not.toBeNull();
    act(() => openAdvancedBtn!.click());

    expect(container.querySelector('[data-testid="filmcraft-advanced-editor"]')).not.toBeNull();
    expect(container.textContent).toContain("Intro_Campus.mp4");
    expect(container.textContent).toContain("Lab_Demo_4K.mp4");

    // 3. Perform a Ripple Trim on the first clip via Trim tab.
    const firstClipEl = [...container.querySelectorAll<HTMLElement>('[data-testid^="timeline-clip-"]')].find(
      (el) => el.textContent?.includes("Intro_Campus.mp4"),
    );
    expect(firstClipEl).not.toBeNull();
    act(() => {
      firstClipEl!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const trimTab = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
      (btn) => btn.textContent === "Trim",
    );
    expect(trimTab).not.toBeNull();
    act(() => trimTab!.click());

    const trimPlusBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="trim-end-plus-btn"]',
    );
    expect(trimPlusBtn).not.toBeNull();
    act(() => trimPlusBtn!.click());

    // 4. Perform a Nested Sequence edit: Nest Selected Clip -> Open -> trim inside -> Back to Main.
    const nestBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="create-nested-sequence-btn"]',
    );
    expect(nestBtn).not.toBeNull();
    act(() => nestBtn!.click());

    const openNestBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="open-nested-nested-seq-1"]',
    );
    expect(openNestBtn).not.toBeNull();
    act(() => openNestBtn!.click());

    // Trim the clip inside the nested sequence (-1.0s).
    const trimMinusInside = container.querySelector<HTMLButtonElement>(
      '[data-testid="trim-end-minus-btn"]',
    );
    expect(trimMinusInside).not.toBeNull();
    act(() => trimMinusInside!.click());

    // Step back to Main Sequence.
    const backToMainBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="inspector-exit-nest-btn"]',
    );
    expect(backToMainBtn).not.toBeNull();
    act(() => backToMainBtn!.click());

    // 5. Switch Back to Simple and verify shared state + "Advanced edits preserved" badge.
    const backToSimpleBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="back-to-simple-btn"]',
    );
    expect(backToSimpleBtn).not.toBeNull();
    act(() => backToSimpleBtn!.click());

    expect(container.querySelector('[data-testid="filmcraft-studio-frame"]')).not.toBeNull();
    expect(
      container.querySelector('[data-testid="advanced-edits-preserved-badge"]')?.textContent,
    ).toContain("Advanced edits preserved");
    expect(container.textContent).toContain("Nested Sequence 01");

    // 6. Re-open Advanced and click Save & Export; verify exported source.fcproj matches edits!
    act(() => {
      container
        .querySelector<HTMLButtonElement>('[data-testid="open-in-advanced-btn"]')!
        .click();
    });
    const exportBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="advanced-save-export-btn"]',
    );
    expect(exportBtn).not.toBeNull();
    await act(async () => {
      exportBtn!.click();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(onExported).toHaveBeenCalledTimes(1);
    const sourceKey = [...written.keys()].find((k) => k.endsWith("/source.fcproj"));
    const deliveryKey = [...written.keys()].find((k) => k.endsWith("/delivery.mp4"));
    const captionsKey = [...written.keys()].find((k) => k.endsWith("/captions.vtt"));
    const metaKey = [...written.keys()].find((k) => k.endsWith("/metadata.json"));
    expect(sourceKey).toBeDefined();
    expect(deliveryKey).toBeDefined();
    expect(captionsKey).toBeDefined();
    expect(metaKey).toBeDefined();

    const sourceBlob = written.get(sourceKey!) as Blob;
    const sourceText = await new Promise<string>((resolveText, rejectText) => {
      const reader = new FileReader();
      reader.onload = () => resolveText(String(reader.result ?? ""));
      reader.onerror = () => rejectText(reader.error);
      reader.readAsText(sourceBlob);
    });
    const exported = JSON.parse(sourceText) as SerializedFilmCraftProject;
    expect(exported.nestedSequences).toHaveLength(1);
    // Original 8000ms + 800ms ripple - 1000ms nested trim = 7800ms!
    expect(exported.nestedSequences[0].durationMs).toBe(7800);
    const nestedClip = exported.clips.find((c) => c.kind === "nested");
    expect(nestedClip?.durationMs).toBe(7800);
    // Second clip was shifted by the +800ms ripple trim from 8000ms to 8800ms.
    const secondClip = exported.clips.find((c) => c.name === "Lab_Demo_4K.mp4");
    expect(secondClip?.startMs).toBe(8800);
  });

  it("supports keyboard-only navigation, F6 focus escape, fail-closed origin policy, and light/dark themes", async () => {
    await act(async () => {
      root.render(
        <FilmCraftStudioFrame
          initialMode="advanced"
          initialState={createDemoAdvancedState()}
          localLibraryItems={TEST_LIBRARY}
          hostOrigin="https://studio.finchlearn.com"
          frameBase="https://filmcraft.finchlearn.com/"
          theme="light"
        />,
      );
      await new Promise((r) => setTimeout(r, 0));
    });

    const editor = container.querySelector<HTMLElement>('[data-testid="filmcraft-advanced-editor"]');
    expect(editor?.getAttribute("data-theme")).toBe("light");

    // F6 focus escape jumps from viewport into FinchMediaSourceRail and back.
    const viewport = container.querySelector<HTMLElement>('[data-testid="craft-host-viewport"]')!;
    const rail = container.querySelector<HTMLElement>('[data-testid="finch-media-source-rail"]')!;
    const vpButton = viewport.querySelector<HTMLButtonElement>("button")!;
    act(() => vpButton.focus());
    expect(viewport.contains(document.activeElement)).toBe(true);

    act(() => {
      vpButton.dispatchEvent(new KeyboardEvent("keydown", { key: "F6", bubbles: true }));
    });
    expect(rail.contains(document.activeElement)).toBe(true);

    act(() => {
      (document.activeElement as HTMLElement).dispatchEvent(
        new KeyboardEvent("keydown", { key: "F6", bubbles: true }),
      );
    });
    expect(viewport.contains(document.activeElement)).toBe(true);

    // Keyboard shortcuts: M adds marker, B/N/Y/U/R switch trim modes, Ctrl+Z undoes.
    const beforeMarkers = container.querySelectorAll('[data-testid^="marker-"]').length;
    act(() => {
      editor!.dispatchEvent(new KeyboardEvent("keydown", { key: "m", bubbles: true }));
    });
    expect(container.querySelectorAll('[data-testid^="marker-"]').length).toBe(beforeMarkers + 1);

    act(() => {
      editor!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }),
      );
    });
    expect(container.querySelectorAll('[data-testid^="marker-"]').length).toBe(beforeMarkers);

    // Every rendered button has an accessible name (text content or aria-label).
    const unnamedButtons = [...container.querySelectorAll("button")].filter((btn) => {
      const text = (btn.textContent ?? "").trim();
      const label = (btn.getAttribute("aria-label") ?? "").trim();
      return !text && !label;
    });
    expect(unnamedButtons).toHaveLength(0);

    // No nested interactive controls (WCAG 2.2 AA / axe nested-interactive).
    const interactiveSel = 'button, a[href], input, select, textarea, [role="button"], [role="slider"]';
    const nestedInteractive = [...container.querySelectorAll(interactiveSel)].filter((el) =>
      Boolean(el.parentElement?.closest(interactiveSel)),
    );
    expect(nestedInteractive).toHaveLength(0);
  });

  it("fails closed in Advanced mode when hostOrigin is untrusted", async () => {
    await act(async () => {
      root.render(
        <FilmCraftStudioFrame
          initialMode="advanced"
          localLibraryItems={TEST_LIBRARY}
          hostOrigin="https://evil.example"
          frameBase="https://filmcraft.finchlearn.com/"
        />,
      );
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "cannot be hosted from this origin",
    );
    expect(container.querySelector('[data-testid="craft-host-frame"]')).toBeNull();
  });
});

describe("WCAG 2.2 AA contrast & token pin checks (#527, #2080)", () => {
  function hexToRgb(hex: string): [number, number, number] {
    const clean = hex.replace("#", "");
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  function luminance(hex: string): number {
    const [r, g, b] = hexToRgb(hex).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  function contrastRatio(fg: string, bg: string): number {
    const l1 = luminance(fg);
    const l2 = luminance(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  it("locks semantic trim tokens and 2px #2563EB focus ring in studio.css", () => {
    const localPath = resolve(process.cwd(), "src/studio.css");
    const rootPath = resolve(process.cwd(), "apps/editor/src/studio.css");
    const css = readFileSync(existsSync(localPath) ? localPath : rootPath, "utf8");
    expect(css).toContain("--nle-ripple: #fbbf24");
    expect(css).toContain("--nle-split: #f87171");
    expect(css).toContain("--nle-snap: #38bdf8");
    expect(css).toContain("--nle-focus: #2563eb");
    expect(css).toContain("outline: 2px solid var(--nle-focus)");
  });

  it("meets WCAG 2.2 AA (>= 4.5:1) for key Dark and Light text/surface pairs", () => {
    const darkPairs: [string, string][] = [
      ["#f8fafc", "#14171d"], // primary text on glass panel
      ["#94a3b8", "#14171d"], // muted text on glass panel
      ["#090b0e", "#b7abff"], // Save & Export CTA
      ["#e5deff", "#2d263f"], // active plum pill
      ["#8ad7b6", "#133129"], // Section 508 passed pill
      ["#fde68a", "#451a03"], // ripple trim callout
      ["#fecaca", "#450a0a"], // razor split callout
      ["#bae6fd", "#083344"], // magnetic snap callout
    ];
    for (const [fg, bg] of darkPairs) {
      expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
    }

    const lightPairs: [string, string][] = [
      ["#0f172a", "#ffffff"], // primary text on light panel
      ["#475569", "#ffffff"], // muted text on light panel
      ["#ffffff", "#5b21b6"], // Save & Export CTA light
      ["#4c1d95", "#ede9fe"], // active plum pill light
      ["#14532d", "#dcfce7"], // Section 508 passed pill light
      ["#78350f", "#fef3c7"], // ripple trim callout light
      ["#7f1d1d", "#fee2e2"], // razor split callout light
      ["#0c4a6e", "#e0f2fe"], // magnetic snap callout light
    ];
    for (const [fg, bg] of lightPairs) {
      expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
