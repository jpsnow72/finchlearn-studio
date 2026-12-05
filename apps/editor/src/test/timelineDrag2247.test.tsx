/**
 * Issue #2247: in the hosted FinchVideo app, dragging a timeline clip
 * scrubbed the playhead instead of moving the clip, and dragging a
 * clip edge did nothing. These tests drive real pointer drags against
 * both timeline surfaces (the per-scene Timeline and the studio-next
 * TimelineArea) and pin:
 * - a clip body drag moves the clip and does NOT seek the playhead,
 *   including the synthetic click the browser fires after the drag;
 * - an edge drag trims the clip (start and end);
 * - a plain click on the track background / ruler still seeks.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Timeline } from "../components/Timeline";
import { TimelineArea } from "../components/NlePanels";
import { makeStudioText, timelineClipRange, useStudioStore } from "../store";
import type { NleClip, NleState } from "../studio-next/nleState";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RECT = {
  x: 0, y: 0, left: 0, top: 0, right: 1070, bottom: 40,
  width: 1070, height: 40, toJSON: () => ({}),
} as DOMRect;

let rectSpy: ReturnType<typeof vi.spyOn> | null = null;
const roots: Root[] = [];
const containers: HTMLDivElement[] = [];

function render(node: React.ReactNode) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  containers.push(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => { root.render(node); });
  return container;
}

function pointer(target: Element | Window, type: string, clientX: number) {
  act(() => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX }));
  });
}

function drag(target: Element, fromX: number, toX: number) {
  pointer(target, "pointerdown", fromX);
  pointer(window, "pointermove", toX);
  pointer(window, "pointerup", toX);
}

beforeEach(() => {
  useStudioStore.getState().newProject();
  document.body.innerHTML = "";
  rectSpy = vi
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockImplementation(() => RECT);
});

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  for (const c of containers.splice(0)) c.remove();
  rectSpy?.mockRestore();
  rectSpy = null;
});

function seedClip() {
  useStudioStore.getState().addObject(makeStudioText());
  const scene = useStudioStore.getState().project.scenes[0];
  const clip = scene.objects[0];
  useStudioStore.getState().updateTimelineClip(clip.id, { startMs: 1000, durationMs: 2000 });
  const updated = useStudioStore.getState().project.scenes[0];
  return { clipId: clip.id, sceneDurationMs: updated.durationMs };
}

function rangeOf(clipId: string) {
  const state = useStudioStore.getState();
  const scene = state.project.scenes[0];
  const obj = scene.objects.find((o) => o.id === clipId)!;
  return timelineClipRange(obj, scene.durationMs);
}

describe("Timeline clip drag (#2247)", () => {
  it("moves the clip on a body drag and does not scrub the playhead", () => {
    const { clipId, sceneDurationMs } = seedClip();
    expect(sceneDurationMs).toBe(3000); // derived: clip end; 1000px track = 3 ms per px
    const seeks: (number | null)[] = [];
    const container = render(
      <Timeline playing={false} setPlaying={() => {}} tMs={0} setTMs={(ms) => seeks.push(ms)} />,
    );
    const clipEl = container.querySelector(".timeline-clip");
    expect(clipEl).not.toBeNull();
    drag(clipEl!, 300, 200); // -100px = -300ms
    expect(rangeOf(clipId)).toEqual({ startMs: 700, durationMs: 2000 });
    expect(seeks).toEqual([]);
    // The click fired after the drag must not seek; the next plain
    // click on the grid still scrubs.
    const grid = container.querySelector(".timeline-grid")!;
    pointer(grid, "click", 270);
    expect(seeks).toEqual([]);
    pointer(grid, "click", 270);
    expect(seeks.length).toBe(1);
  });

  it("trims the end edge on an edge drag", () => {
    const { clipId } = seedClip();
    const container = render(
      <Timeline playing={false} setPlaying={() => {}} tMs={0} setTMs={() => {}} />,
    );
    const handle = container.querySelector('button[aria-label^="Trim end of"]');
    expect(handle).not.toBeNull();
    drag(handle!, 500, 400); // -100px = -300ms (end cannot pass the scene end)
    expect(rangeOf(clipId)).toEqual({ startMs: 1000, durationMs: 1700 });
  });

  it("trims the start edge on an edge drag", () => {
    const { clipId } = seedClip();
    const container = render(
      <Timeline playing={false} setPlaying={() => {}} tMs={0} setTMs={() => {}} />,
    );
    const handle = container.querySelector('button[aria-label^="Trim start of"]');
    expect(handle).not.toBeNull();
    drag(handle!, 500, 400); // -100px = -300ms
    expect(rangeOf(clipId)).toEqual({ startMs: 700, durationMs: 2300 });
  });
});

describe("TimelineArea clip drag (#2247)", () => {
  const clip: NleClip = {
    id: "c1", assetId: "a1", name: "Clip One", trackId: "v1", kind: "video",
    startMs: 1000, durationMs: 2000, sourceInMs: 0, sourceOutMs: 2000, volume: 1,
  };
  const state: NleState = {
    clips: [clip], captions: [], playheadMs: 0, selectedClipId: null, pxPerSecond: 50,
  };

  function renderArea() {
    const onMoveClip = vi.fn();
    const onTrimClip = vi.fn();
    const onSeek = vi.fn();
    const container = render(
      <TimelineArea
        state={state}
        libraryItems={[]}
        onSelectClip={() => {}}
        onDropAsset={() => {}}
        onSplitAtPlayhead={() => {}}
        onSeek={onSeek}
        onMoveClip={onMoveClip}
        onTrimClip={onTrimClip}
      />,
    );
    const clipBtn = container.querySelector('button[aria-label^="Clip Clip One"]');
    expect(clipBtn).not.toBeNull();
    return { container, clipBtn: clipBtn!, onMoveClip, onTrimClip, onSeek };
  }

  it("moves the clip on a body drag and does not seek", () => {
    const { container, clipBtn, onMoveClip, onSeek } = renderArea();
    drag(clipBtn, 500, 550); // +50px at 50px/s = +1000ms
    expect(onMoveClip).toHaveBeenCalledWith("c1", 2000);
    expect(onSeek).not.toHaveBeenCalled();
    const lane = container.querySelector('[data-testid="track-v1"]')!;
    pointer(lane, "click", 300); // synthetic post-drag click: no seek
    expect(onSeek).not.toHaveBeenCalled();
    pointer(lane, "click", 300); // plain background click still seeks
    expect(onSeek).toHaveBeenCalledTimes(1);
  });

  it("trims the end edge on an edge drag", () => {
    const { clipBtn, onTrimClip, onMoveClip } = renderArea();
    drag(clipBtn, 1065, 1090); // right edge zone; +25px = +500ms
    expect(onTrimClip).toHaveBeenCalledWith("c1", "end", 3500);
    expect(onMoveClip).not.toHaveBeenCalled();
  });

  it("trims the start edge on an edge drag", () => {
    const { clipBtn, onTrimClip, onMoveClip } = renderArea();
    drag(clipBtn, 5, -20); // left edge zone; -25px = -500ms
    expect(onTrimClip).toHaveBeenCalledWith("c1", "start", 500);
    expect(onMoveClip).not.toHaveBeenCalled();
  });
});
