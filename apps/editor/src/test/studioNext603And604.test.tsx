// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaAsset } from "@finch-studio/media";
import { FilmCraftStudioFrame } from "../components/FilmCraftStudioFrame";
import {
  MAX_TIMELINE_PX_PER_SECOND,
  MIN_TIMELINE_PX_PER_SECOND,
  chooseTimelineTickStepSec,
  computeAutoFitPxPerSecond,
} from "../studio-next/nleAdvanced";
import { DEFAULT_PX_PER_SECOND, addClip, clipFromAsset, emptyNleState } from "../studio-next/nleState";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SHORT_CLIP_ASSET: MediaAsset = {
  id: "short-clip-1",
  name: "review-clip.webm",
  kind: "video",
  source: "user",
  durationMs: 3896,
  tags: ["uploaded"],
};

function parsePx(el: HTMLElement | null): number {
  if (!el) return 0;
  return parseFloat(el.style.width || "0");
}

describe("Studio #603: collapse embedded NLE frame by default in Studio Simple", () => {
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

  it("opens collapsed by default in Simple, toggles Show/Hide, preserves state across mode switch, and resets cleanly on reload", () => {
    const persistKey = "test.studio-next.603.persist";
    act(() => {
      root.render(
        <FilmCraftStudioFrame
          hostOrigin="https://studio.finchlearn.com"
          frameBase="https://finchvideo.finchlearn.com/"
          persistKey={persistKey}
          localLibraryItems={[SHORT_CLIP_ASSET]}
          theme="light"
        />,
      );
    });

    const toggle = () =>
      container.querySelector<HTMLButtonElement>('[data-testid="craft-host-toggle"]');
    const scrollWrap = () =>
      container.querySelector<HTMLElement>('[data-testid="craft-host-frame-scroll"]');
    const viewport = () =>
      container.querySelector<HTMLElement>('[data-testid="craft-host-viewport"]');

    // Collapsed by default on first open
    expect(toggle()?.textContent?.trim()).toBe("Show NLE frame");
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
    expect(scrollWrap()?.classList.contains("is-collapsed")).toBe(true);
    expect(viewport()?.classList.contains("is-collapsed")).toBe(true);

    // Click Show NLE frame -> reveals frame
    act(() => toggle()?.click());
    expect(toggle()?.textContent?.trim()).toBe("Hide NLE frame");
    expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
    expect(scrollWrap()?.classList.contains("is-collapsed")).toBe(false);
    expect(viewport()?.classList.contains("is-collapsed")).toBe(false);

    // Switch Simple -> Advanced -> Simple preserves expanded choice
    const toAdvanced = container.querySelector<HTMLButtonElement>(
      '[data-testid="open-in-advanced-btn"]',
    );
    expect(toAdvanced).not.toBeNull();
    act(() => toAdvanced?.click());
    expect(container.querySelector('[data-testid="filmcraft-advanced-editor"]')).not.toBeNull();

    const backToSimple = container.querySelector<HTMLButtonElement>(
      '[data-testid="back-to-simple-btn"]',
    );
    act(() => backToSimple?.click());
    expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
    expect(scrollWrap()?.classList.contains("is-collapsed")).toBe(false);

    // Click Hide NLE frame -> collapses again
    act(() => toggle()?.click());
    expect(toggle()?.textContent?.trim()).toBe("Show NLE frame");
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
    expect(scrollWrap()?.classList.contains("is-collapsed")).toBe(true);

    // Simulated page reload opens cleanly collapsed again per existing drawer pattern
    act(() => root.unmount());
    root = createRoot(container);
    act(() => {
      root.render(
        <FilmCraftStudioFrame
          hostOrigin="https://studio.finchlearn.com"
          frameBase="https://finchvideo.finchlearn.com/"
          persistKey={persistKey}
          theme="light"
        />,
      );
    });
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
    expect(scrollWrap()?.classList.contains("is-collapsed")).toBe(true);
  });

  it("keeps Simple split, Download MP4, Open in Advanced, and Save and Return working while NLE frame is collapsed", async () => {
    const onMp4Downloaded = vi.fn();
    const initialState = addClip(emptyNleState(), clipFromAsset(SHORT_CLIP_ASSET, 0, "c-short"));

    act(() => {
      root.render(
        <FilmCraftStudioFrame
          hostOrigin="https://studio.finchlearn.com"
          frameBase="https://finchvideo.finchlearn.com/"
          initialState={initialState}
          localLibraryItems={[SHORT_CLIP_ASSET]}
          onMp4Downloaded={onMp4Downloaded}
          embedContext={{
            courseId: "course-603",
            blockId: "block-603",
            mode: "edit",
            projectId: "proj-603",
            returnOrigin: "https://finchlearn.com",
            returnUrl: "https://finchlearn.com/courses/603",
            userId: "user-603",
            nonce: "nonce-603",
            issuedAt: 1700000000,
            expiresAt: 1700003600,
          }}
          theme="light"
        />,
      );
    });

    // Collapsed by default
    expect(
      container.querySelector('[data-testid="craft-host-toggle"]')?.getAttribute("aria-expanded"),
    ).toBe("false");

    // Split works
    const splitBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="simple-guided-split-btn"]',
    );
    expect(splitBtn).not.toBeNull();
    act(() => splitBtn?.click());
    expect(container.querySelectorAll(".nle-clip-label").length).toBe(2);

    // Download MP4 works
    const dlBtn = container.querySelector<HTMLButtonElement>('[data-testid="filmcraft-download-mp4-btn"]');
    expect(dlBtn).not.toBeNull();
    await act(async () => {
      dlBtn?.click();
      await new Promise((r) => setTimeout(r, 120));
    });
    expect(onMp4Downloaded).toHaveBeenCalledTimes(1);

    // Save and Return button is present and clickable
    const saveReturnBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="filmcraft-save-and-return-btn"]',
    );
    expect(saveReturnBtn).not.toBeNull();
    act(() => saveReturnBtn?.click());
    expect(container.querySelector('[data-testid="studio-next-note"]')?.textContent).toContain(
      "Course return handshake sent",
    );
  });
});

describe("Studio #604: auto-fit Advanced timeline zoom on initial clip placement/load", () => {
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

  it("computes readable auto-fit zoom scales and tick steps for short, medium, and long sequences", () => {
    const shortPx = computeAutoFitPxPerSecond(3896, 900);
    expect(shortPx).toBeGreaterThanOrEqual(150);
    expect(shortPx).toBeLessThanOrEqual(MAX_TIMELINE_PX_PER_SECOND);
    // Split half of 3.896s clip (~1.948s) renders > 300px wide instead of 36px sliver
    expect((1948 / 1000) * shortPx).toBeGreaterThan(300);

    expect(computeAutoFitPxPerSecond(0, 900)).toBe(MIN_TIMELINE_PX_PER_SECOND);
    expect(computeAutoFitPxPerSecond(500, 900)).toBe(MAX_TIMELINE_PX_PER_SECOND);
    expect(computeAutoFitPxPerSecond(600_000, 900)).toBe(MIN_TIMELINE_PX_PER_SECOND);

    expect(chooseTimelineTickStepSec(190)).toBe(1);
    expect(chooseTimelineTickStepSec(30)).toBe(2);
    expect(chooseTimelineTickStepSec(16)).toBe(5);
    expect(chooseTimelineTickStepSec(10)).toBe(10);
  });

  it("keeps sane default ruler on empty timeline and auto-fits once when first clip is placed", () => {
    act(() => {
      root.render(
        <FilmCraftStudioFrame
          hostOrigin="https://studio.finchlearn.com"
          frameBase="https://finchvideo.finchlearn.com/"
          initialMode="advanced"
          initialState={emptyNleState()}
          localLibraryItems={[SHORT_CLIP_ASSET]}
          theme="light"
        />,
      );
    });

    // Empty timeline keeps sane default (00:00.00 duration, ticks up to 00:45)
    expect(
      container.querySelector('[data-testid="advanced-sequence-duration"]')?.textContent?.trim(),
    ).toBe("00:00.00");
    const emptyTickTexts = Array.from(container.querySelectorAll(".fc-ruler-tick")).map((el) =>
      el.textContent?.trim(),
    );
    expect(emptyTickTexts).toContain("00:45");

    // Expand media browser if collapsed at jsdom 1024px width, then place 3.896s clip
    let assetCard = container.querySelector<HTMLElement>(
      `[data-testid="library-asset-${SHORT_CLIP_ASSET.id}"]`,
    );
    if (!assetCard) {
      const mediaRailBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="rail-category-media"]',
      );
      act(() => mediaRailBtn?.click());
      assetCard = container.querySelector<HTMLElement>(
        `[data-testid="library-asset-${SHORT_CLIP_ASSET.id}"]`,
      );
    }
    expect(assetCard).not.toBeNull();
    act(() => {
      assetCard?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });

    const clipEl = container.querySelector<HTMLElement>('[data-testid^="timeline-clip-"]');
    expect(clipEl).not.toBeNull();
    // Auto-fitted 3.896s clip is wide and readable (hundreds of px, not ~47px at 12 px/s)
    expect(parsePx(clipEl)).toBeGreaterThan(400);
    // Ruler ticks adapt to 1-second intervals for short sequence
    const fittedTicks = Array.from(container.querySelectorAll(".fc-ruler-tick")).map((el) =>
      el.textContent?.trim(),
    );
    expect(fittedTicks).toContain("00:01");
    expect(fittedTicks).toContain("00:02");
  });

  it("auto-fits on initial load with a short clip, supports right-click menu, and respects manual zoom afterwards", () => {
    const seeded = addClip(
      { ...emptyNleState(), pxPerSecond: DEFAULT_PX_PER_SECOND },
      clipFromAsset(SHORT_CLIP_ASSET, 0, "short-1"),
    );

    act(() => {
      root.render(
        <FilmCraftStudioFrame
          hostOrigin="https://studio.finchlearn.com"
          frameBase="https://finchvideo.finchlearn.com/"
          initialMode="advanced"
          initialState={seeded}
          localLibraryItems={[SHORT_CLIP_ASSET]}
          theme="light"
        />,
      );
    });

    const clipEl = () =>
      container.querySelector<HTMLElement>('[data-testid="timeline-clip-short-1"]');
    const fittedWidth = parsePx(clipEl());
    expect(fittedWidth).toBeGreaterThan(400);

    // Right-click on the clip opens the 7-item clip context menu
    act(() => {
      clipEl()?.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 180, clientY: 500 }),
      );
    });
    const menuItems = container.querySelectorAll('[role="menuitem"]');
    expect(menuItems.length).toBeGreaterThanOrEqual(6);

    // Manual Zoom Out decreases clip width and is NOT fought on subsequent edits
    const zoomOutBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="timeline-zoom-out-btn"]',
    );
    const zoomInBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="timeline-zoom-in-btn"]',
    );
    const fitBtn = container.querySelector<HTMLButtonElement>('[data-testid="timeline-fit-btn"]');
    expect(zoomOutBtn).not.toBeNull();
    expect(zoomInBtn).not.toBeNull();
    expect(fitBtn).not.toBeNull();

    act(() => zoomOutBtn?.click());
    const zoomedOutWidth = parsePx(clipEl());
    expect(zoomedOutWidth).toBeLessThan(fittedWidth);

    // Trigger another state update (add marker) and verify manual zoom is preserved
    const markerBtn = container.querySelector<HTMLButtonElement>('[data-testid="tool-marker-btn"]');
    act(() => markerBtn?.click());
    expect(parsePx(clipEl())).toBe(zoomedOutWidth);

    // Manual Zoom In increases clip width
    act(() => zoomInBtn?.click());
    expect(parsePx(clipEl())).toBeGreaterThan(zoomedOutWidth);

    // Explicit Fit restores auto-fit width
    act(() => fitBtn?.click());
    expect(parsePx(clipEl())).toBe(fittedWidth);
  });
});
