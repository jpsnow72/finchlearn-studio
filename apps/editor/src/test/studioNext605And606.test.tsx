// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MediaAsset } from "@finch-studio/media";
import { FilmCraftStudioFrame } from "../components/FilmCraftStudioFrame";
import {
  addClip,
  clipFromAsset,
  emptyNleState,
  splitClipAt,
} from "../studio-next/nleState";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TWO_SEC_CLIP: MediaAsset = {
  id: "clip-605-2s",
  name: "render-webcodecs-2000.webm",
  kind: "video",
  source: "user",
  durationMs: 2000,
  tags: ["uploaded"],
};

describe("Studio #605: Advanced 36px clip trim handles preserve WCAG 2.2 AA target-size and trim drag", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.clear();
  });

  it("nests trim handles inside .fc-clip and prevents zoomed-out 36px split clips from overlapping", () => {
    let seeded = emptyNleState();
    const initial = clipFromAsset(TWO_SEC_CLIP, 0, "c-605");
    seeded = addClip(seeded, initial);
    seeded = splitClipAt(seeded, initial.id, 1000);
    expect(seeded.clips.length).toBe(2);
    const [clipA, clipB] = seeded.clips;

    act(() => {
      root.render(
        <FilmCraftStudioFrame
          hostOrigin="https://studio.finchlearn.com"
          frameBase="https://finchvideo.finchlearn.com/"
          initialMode="advanced"
          initialState={seeded}
          localLibraryItems={[TWO_SEC_CLIP]}
          theme="dark"
        />,
      );
    });

    const zoomOutBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="timeline-zoom-out-btn"]',
    );
    expect(zoomOutBtn).not.toBeNull();

    const clipAEl = container.querySelector<HTMLElement>(
      `[data-testid="timeline-clip-${clipA.id}"]`,
    )!;
    const clipBEl = container.querySelector<HTMLElement>(
      `[data-testid="timeline-clip-${clipB.id}"]`,
    )!;

    for (let step = 0; step < 15 && clipAEl.style.width !== "36px"; step += 1) {
      if (zoomOutBtn!.disabled) break;
      act(() => zoomOutBtn!.click());
    }

    expect(clipAEl.style.width).toBe("36px");
    expect(clipBEl.style.width).toBe("36px");

    // Trim handles must be descendants of .fc-clip (not sibling overlays obscuring the clip button)
    const startHandleA = container.querySelector<HTMLElement>(
      `[data-testid="trim-handle-start-${clipA.id}"]`,
    )!;
    const endHandleA = container.querySelector<HTMLElement>(
      `[data-testid="trim-handle-end-${clipA.id}"]`,
    )!;
    expect(clipAEl.contains(startHandleA)).toBe(true);
    expect(clipAEl.contains(endHandleA)).toBe(true);
    // Handles stay non-interactive aria-hidden overlays (no nested-interactive violation)
    expect(startHandleA.getAttribute("aria-hidden")).toBe("true");
    expect(startHandleA.getAttribute("role")).toBeNull();
    expect(startHandleA.getAttribute("tabindex")).toBeNull();
    expect(endHandleA.getAttribute("aria-hidden")).toBe("true");
    expect(endHandleA.getAttribute("role")).toBeNull();
    expect(endHandleA.getAttribute("tabindex")).toBeNull();

    // Adjacent 36px clips must not overlap each other (full 36px >= 24px unobscured width)
    const leftA = parseFloat(clipAEl.style.left || "0");
    const widthA = parseFloat(clipAEl.style.width || "0");
    const leftB = parseFloat(clipBEl.style.left || "0");
    expect(widthA).toBeGreaterThanOrEqual(24);
    expect(leftB).toBeGreaterThanOrEqual(leftA + widthA);
  });

  it("preserves pointer trim drag on nested trim handles without moving clip start", () => {
    let seeded = emptyNleState();
    const initial = clipFromAsset(TWO_SEC_CLIP, 1000, "c-trim");
    seeded = addClip(seeded, initial);

    act(() => {
      root.render(
        <FilmCraftStudioFrame
          hostOrigin="https://studio.finchlearn.com"
          frameBase="https://finchvideo.finchlearn.com/"
          initialMode="advanced"
          initialState={seeded}
          localLibraryItems={[TWO_SEC_CLIP]}
          theme="dark"
        />,
      );
    });

    const clipEl = container.querySelector<HTMLElement>(
      `[data-testid="timeline-clip-${initial.id}"]`,
    )!;
    const endHandle = container.querySelector<HTMLElement>(
      `[data-testid="trim-handle-end-${initial.id}"]`,
    )!;
    const widthBefore = parseFloat(clipEl.style.width || "0");
    const leftBefore = parseFloat(clipEl.style.left || "0");

    act(() => {
      endHandle.dispatchEvent(
        new MouseEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: 200,
        }),
      );
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent("pointermove", {
          bubbles: true,
          clientX: 140,
        }),
      );
    });
    act(() => {
      window.dispatchEvent(
        new MouseEvent("pointerup", {
          bubbles: true,
          clientX: 140,
        }),
      );
    });

    const widthAfter = parseFloat(clipEl.style.width || "0");
    const leftAfter = parseFloat(clipEl.style.left || "0");
    expect(widthAfter).toBeLessThan(widthBefore);
    expect(leftAfter).toBe(leftBefore);
  });
});

describe("Studio #606: Simple-to-Advanced switch keeps one persistent WASM iframe without teardown", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.clear();
  });

  it("reuses the exact same iframe DOM node across Simple -> Advanced -> Simple switches with zero duplicate iframes", () => {
    act(() => {
      root.render(
        <FilmCraftStudioFrame
          hostOrigin="https://studio.finchlearn.com"
          frameBase="https://finchvideo.finchlearn.com/"
          localLibraryItems={[TWO_SEC_CLIP]}
          theme="dark"
        />,
      );
    });

    const framesSimple = container.querySelectorAll<HTMLIFrameElement>(
      'iframe[data-testid="craft-host-frame"]',
    );
    expect(framesSimple.length).toBe(1);
    const originalIframe = framesSimple[0];

    // Switch Simple -> Advanced while iframe is still in loading state (mid-WASM fetch)
    const toAdvanced = container.querySelector<HTMLButtonElement>(
      '[data-testid="open-in-advanced-btn"]',
    );
    expect(toAdvanced).not.toBeNull();
    act(() => toAdvanced!.click());

    expect(container.querySelector('[data-testid="filmcraft-advanced-editor"]')).not.toBeNull();
    const framesAdvanced = container.querySelectorAll<HTMLIFrameElement>(
      'iframe[data-testid="craft-host-frame"]',
    );
    expect(framesAdvanced.length).toBe(1);
    expect(framesAdvanced[0]).toBe(originalIframe);
    const bridgeSlot = container.querySelector<HTMLElement>(
      '[data-testid="craft-host-bridge-slot"]',
    );
    expect(bridgeSlot?.getAttribute("aria-hidden")).toBe("true");

    // Switch Advanced -> Simple: still the exact same iframe DOM node
    const backToSimple = container.querySelector<HTMLButtonElement>(
      '[data-testid="back-to-simple-btn"]',
    );
    expect(backToSimple).not.toBeNull();
    act(() => backToSimple!.click());

    expect(container.querySelector('[data-testid="filmcraft-studio-frame"]')).not.toBeNull();
    const framesBackSimple = container.querySelectorAll<HTMLIFrameElement>(
      'iframe[data-testid="craft-host-frame"]',
    );
    expect(framesBackSimple.length).toBe(1);
    expect(framesBackSimple[0]).toBe(originalIframe);
  });

  it("fails closed with 0 iframes on untrusted hostOrigin in both Simple and Advanced", () => {
    act(() => {
      root.render(
        <FilmCraftStudioFrame
          hostOrigin="https://evil.example"
          frameBase="https://finchvideo.finchlearn.com/"
          localLibraryItems={[TWO_SEC_CLIP]}
          theme="dark"
        />,
      );
    });

    expect(container.querySelector('[data-testid="craft-host-frame"]')).toBeNull();
    expect(container.textContent).toContain("cannot be hosted from this origin");

    const toAdvanced = container.querySelector<HTMLButtonElement>(
      '[data-testid="open-in-advanced-btn"]',
    );
    act(() => toAdvanced!.click());

    expect(container.querySelector('[data-testid="filmcraft-advanced-editor"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="craft-host-frame"]')).toBeNull();
    expect(container.querySelector(".fc-bridge-alert")?.textContent).toContain(
      "cannot be hosted from this origin",
    );
  });
});
