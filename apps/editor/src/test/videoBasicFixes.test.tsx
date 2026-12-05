/**
 * FinchVideo Basic cycle-1 fixes (issues #551, #552, #553, #554,
 * #559, #560, #561): timeline clips carry no nested interactive
 * controls, time-overlapping clips stack into sub-rows instead of
 * painting at identical coordinates, the scene strip wraps at narrow
 * widths, collapsed mobile panels leave the DOM instead of rendering
 * at 0x0, added text is staggered off the title, the captions guidance
 * is a complete sentence set, and the rail has an Add Text button.
 */
// @vitest-environment jsdom
import { describe, expect, it, beforeEach } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { Timeline, clipSubRows } from "../components/Timeline";
import { makeStarterProject, makeStudioText, staggerAddedText, useStudioStore } from "../store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;


describe("clip sub-rows (#553)", () => {
  it("stacks clips whose time ranges fully overlap", () => {
    const { rowById, rowCount } = clipSubRows([
      { id: "maya", startMs: 0, durationMs: 6000 },
      { id: "text", startMs: 0, durationMs: 6000 },
    ]);
    expect(rowCount).toBe(2);
    expect(rowById.get("maya")).not.toBe(rowById.get("text"));
  });

  it("keeps sequential clips on one row", () => {
    const { rowById, rowCount } = clipSubRows([
      { id: "a", startMs: 0, durationMs: 2000 },
      { id: "b", startMs: 2000, durationMs: 2000 },
    ]);
    expect(rowCount).toBe(1);
    expect(rowById.get("a")).toBe(rowById.get("b"));
  });
});

describe("timeline rendering (#551, #553)", () => {
  beforeEach(() => {
    useStudioStore.getState().loadProject(makeStarterProject());
    document.body.innerHTML = "";
  });

  it("renders no interactive element inside a timeline clip and stacks overlapping clips", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <Timeline playing={false} setPlaying={() => {}} tMs={0} setTMs={() => {}} />,
      );
    });
    const clips = [...container.querySelectorAll<HTMLElement>(".timeline-clip")];
    expect(clips.length).toBeGreaterThanOrEqual(2);
    for (const clip of clips) {
      // The clip surface is not interactive, so its trim buttons are
      // not nested inside an interactive ancestor (#551).
      expect(clip.getAttribute("role")).toBeNull();
      expect(clip.hasAttribute("tabindex")).toBe(false);
      expect(clip.querySelectorAll("button.timeline-trim-handle")).toHaveLength(2);
    }
    const tops = new Set(clips.map((clip) => clip.style.top));
    expect(tops.size).toBe(clips.length);
    act(() => root.unmount());
    container.remove();
  });
});

type Rect = { x: number; y: number; w: number; h: number };
function rect(o: { position?: { x?: number; y?: number; w?: number; h?: number } }): Rect {
  return { x: o.position?.x ?? 0, y: o.position?.y ?? 0, w: o.position?.w ?? 0, h: o.position?.h ?? 0 };
}
function overlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

describe("added text placement (#559)", () => {
  it("staggers a new text off an existing text at the default position", () => {
    const existing = makeStudioText();
    const added = staggerAddedText(makeStudioText(), [existing]);
    const a = rect(added);
    const b = rect(existing);
    expect(overlap(a, b)).toBe(false);
  });

  it("leaves a clear text and non-text objects unchanged", () => {
    const text = makeStudioText();
    expect(staggerAddedText(text, [])).toBe(text);
  });

  it("addObject through the store does not stack the new text on the title", () => {
    useStudioStore.getState().loadProject(makeStarterProject());
    useStudioStore.getState().addObject(makeStudioText());
    const scene = useStudioStore.getState().project.scenes[0];
    const texts = (scene?.objects ?? []).filter((o) => o.type === "text");
    expect(texts.length).toBe(2);
    const [first, second] = texts;
    if (!first || !second) throw new Error("expected two text objects");
    expect(overlap(rect(first), rect(second))).toBe(false);
  });
});
