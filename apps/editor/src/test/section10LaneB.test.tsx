/**
 * Section 10 Lane B (issues #516, #519).
 *
 * #516: scene action hit bounds are pinned in the stylesheet (jsdom has
 * no layout engine). #519: the playhead and clip boundaries gain
 * keyboard step controls and numeric time fields, so no timeline value
 * is reachable only by dragging (SC 2.5.7); these render tests drive
 * the real Timeline against the real store.
 */
// @vitest-environment jsdom
import { describe, expect, it, beforeEach } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { Timeline } from "../components/Timeline";
import { makeStudioText, timelineClipRange, useStudioStore } from "../store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setValue(input: HTMLInputElement, value: string) {
  const proto = Object.getPrototypeOf(input) as object;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

beforeEach(() => {
  useStudioStore.getState().newProject();
  document.body.innerHTML = "";
});

describe("section 10 lane B: playhead and clip keyboard controls (#519)", () => {
  it("steps the playhead and seeks from the numeric playhead field", () => {
    const seeks: (number | null)[] = [];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <Timeline playing={false} setPlaying={() => {}} tMs={1000} setTMs={(ms) => seeks.push(ms)} />,
      );
    });
    const forward = [...container.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label") === "Step forward playhead",
    );
    act(() => forward?.click());
    expect(seeks.at(-1)).toBe(1100);

    const field = container.querySelector<HTMLInputElement>(
      'input[aria-label="Playhead time in seconds"]',
    );
    expect(field).not.toBeNull();
    setValue(field!, "2.5");
    expect(seeks.at(-1)).toBe(2500);
    act(() => root.unmount());
    container.remove();
  });

  it("edits the selected clip boundaries from numeric fields and trim keys", () => {
    useStudioStore.getState().addObject(makeStudioText());
    const scene = useStudioStore.getState().project.scenes[0];
    const clip = scene.objects[0];
    useStudioStore.getState().selectTimelineClip(clip.id);
    const before = timelineClipRange(clip, scene.durationMs);

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <Timeline playing={false} setPlaying={() => {}} tMs={0} setTMs={() => {}} />,
      );
    });
    const startField = container.querySelector<HTMLInputElement>(
      'input[aria-label="Selected clip start in seconds"]',
    );
    expect(startField).not.toBeNull();
    setValue(startField!, String((before.startMs + 500) / 1000));
    const updated = useStudioStore
      .getState()
      .project.scenes[0].objects.find((o) => o.id === clip.id)!;
    expect(timelineClipRange(updated, scene.durationMs).startMs).toBe(before.startMs + 500);

    const trimEnd = container.querySelector<HTMLButtonElement>(
      `button[aria-label^="Trim end of"]`,
    );
    expect(trimEnd).not.toBeNull();
    act(() => {
      trimEnd!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
      );
    });
    const afterKey = useStudioStore
      .getState()
      .project.scenes[0].objects.find((o) => o.id === clip.id)!;
    expect(timelineClipRange(afterKey, scene.durationMs).durationMs).toBe(
      timelineClipRange(updated, scene.durationMs).durationMs - 100,
    );
    act(() => root.unmount());
    container.remove();
  });

  it("marks the selected clip in text, not color alone", () => {
    useStudioStore.getState().addObject(makeStudioText());
    const scene = useStudioStore.getState().project.scenes[0];
    const clip = scene.objects[0];
    useStudioStore.getState().selectTimelineClip(clip.id);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <Timeline playing={false} setPlaying={() => {}} tMs={0} setTMs={() => {}} />,
      );
    });
    const clipEl = container.querySelector(".timeline-clip.selected");
    // #551: the clip surface is no longer a toggle button (it held
    // focusable trim buttons, an axe nested-interactive violation), so
    // selection is carried by the selected class plus the check marker
    // in the label text itself, not by aria-pressed.
    expect(clipEl?.getAttribute("role")).toBeNull();
    expect(clipEl?.textContent).toContain("✓");
    act(() => root.unmount());
    container.remove();
  });
});
