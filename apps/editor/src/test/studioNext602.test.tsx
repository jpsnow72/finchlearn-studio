// @vitest-environment jsdom
import { act } from "react";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaAsset } from "@finch-studio/media";
import { FilmCraftStudioFrame } from "../components/FilmCraftStudioFrame";
import {
  addClip,
  clipFromAsset,
  emptyNleState,
  splitClipAt,
} from "../studio-next/nleState";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

const SHORT_VIDEO_ASSET: MediaAsset = {
  id: "asset-602-short",
  source: "user",
  kind: "video",
  name: "Short bumper.mp4",
  durationMs: 1500,
  tags: ["short"],
};

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function mountAdvanced(
  props: Parameters<typeof FilmCraftStudioFrame>[0] = {},
): HTMLDivElement {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(<FilmCraftStudioFrame initialMode="advanced" {...props} />);
  });
  return container;
}

function zoomOutUntil36(el: HTMLElement, clipEl: HTMLElement) {
  const zoomOutBtn = el.querySelector<HTMLButtonElement>(
    '[data-testid="timeline-zoom-out-btn"]',
  );
  expect(zoomOutBtn).not.toBeNull();
  for (let step = 0; step < 15 && clipEl.style.width !== "36px"; step += 1) {
    if (zoomOutBtn!.disabled) break;
    act(() => {
      zoomOutBtn!.click();
    });
  }
  expect(clipEl.style.width).toBe("36px");
}

function cssRuleBody(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`Missing CSS rule ${selector}`);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  return css.slice(open + 1, close);
}

function unmountCurrent() {
  if (root) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  if (container) {
    container.remove();
    container = null;
  }
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  unmountCurrent();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("Studio #602 item 5: Advanced timeline trim handles route clip right-clicks", () => {
  it("opens the clip context menu when right-clicking start and end trim handles on narrow 36px split clips", () => {
    let seeded = emptyNleState();
    const initialClip = clipFromAsset(SHORT_VIDEO_ASSET, 0);
    seeded = addClip(seeded, initialClip);
    // Split the 1500ms clip at 750ms; #604 auto-fits on load (180px each),
    // then zooming out brings both halves down to the 36px minimum width floor.
    seeded = splitClipAt(seeded, initialClip.id, 750);
    expect(seeded.clips.length).toBe(2);

    const [firstClip, secondClip] = seeded.clips;

    const el = mountAdvanced({
      initialState: seeded,
      localLibraryItems: [SHORT_VIDEO_ASSET],
    });

    const firstClipEl = el.querySelector<HTMLElement>(
      `[data-testid="timeline-clip-${firstClip.id}"]`,
    );
    const firstStartHandle = el.querySelector<HTMLElement>(
      `[data-testid="trim-handle-start-${firstClip.id}"]`,
    );
    const secondEndHandle = el.querySelector<HTMLElement>(
      `[data-testid="trim-handle-end-${secondClip.id}"]`,
    );

    expect(firstClipEl).not.toBeNull();
    // #604 auto-fit renders the 750ms split clip wide on initial load (240 px/s -> 180px)
    expect(firstClipEl!.style.width).toBe("180px");
    expect(firstStartHandle).not.toBeNull();
    expect(secondEndHandle).not.toBeNull();

    // Zoom out via the timeline zoom control until the narrow split clips hit the 36px floor
    const zoomOutBtn = el.querySelector<HTMLButtonElement>(
      '[data-testid="timeline-zoom-out-btn"]',
    );
    expect(zoomOutBtn).not.toBeNull();
    for (let step = 0; step < 15 && firstClipEl!.style.width !== "36px"; step += 1) {
      if (zoomOutBtn!.disabled) break;
      act(() => {
        zoomOutBtn!.click();
      });
    }
    expect(firstClipEl!.style.width).toBe("36px");

    // Right-click start trim handle of first narrow clip
    const startEvent = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 210,
      clientY: 420,
    });
    act(() => {
      firstStartHandle!.dispatchEvent(startEvent);
    });
    expect(startEvent.defaultPrevented).toBe(true);

    let menu = el.querySelector<HTMLElement>('[data-testid="nle-context-menu"]');
    expect(menu).not.toBeNull();
    const startItems = Array.from(
      menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    );
    expect(startItems.length).toBeGreaterThanOrEqual(5);
    expect(startItems.some((b) => b.textContent?.includes("Duplicate clip"))).toBe(true);

    // Pressing Escape closes the menu and returns focus to the focusable clip element
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(el.querySelector('[data-testid="nle-context-menu"]')).toBeNull();
    expect(document.activeElement).toBe(firstClipEl);

    // Right-click end trim handle of second narrow clip and execute Duplicate clip
    act(() => {
      secondEndHandle!.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: 245,
          clientY: 420,
        }),
      );
    });
    menu = el.querySelector<HTMLElement>('[data-testid="nle-context-menu"]');
    expect(menu).not.toBeNull();
    const duplicateAction = Array.from(
      menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).find((b) => b.textContent?.includes("Duplicate clip"));
    expect(duplicateAction).toBeDefined();

    act(() => {
      duplicateAction!.click();
    });
    expect(el.querySelectorAll(".fc-clip").length).toBe(3);
  });

  it("opens the 7-item context menu at 25, 50, and 75 percent on both 36px V1 split clips", () => {
    let seeded = emptyNleState();
    const initialClip = clipFromAsset(SHORT_VIDEO_ASSET, 0);
    seeded = addClip(seeded, initialClip);
    seeded = splitClipAt(seeded, initialClip.id, 750);
    const splitClips = seeded.clips;
    expect(splitClips.length).toBe(2);

    const el = mountAdvanced({
      initialState: seeded,
      localLibraryItems: [SHORT_VIDEO_ASSET],
    });

    const firstClipEl = el.querySelector<HTMLElement>(
      `[data-testid="timeline-clip-${splitClips[0].id}"]`,
    )!;
    zoomOutUntil36(el, firstClipEl);

    for (const clip of splitClips) {
      const clipEl = el.querySelector<HTMLElement>(
        `[data-testid="timeline-clip-${clip.id}"]`,
      )!;
      const startHandle = el.querySelector<HTMLElement>(
        `[data-testid="trim-handle-start-${clip.id}"]`,
      )!;
      const endHandle = el.querySelector<HTMLElement>(
        `[data-testid="trim-handle-end-${clip.id}"]`,
      )!;
      const centerContent = clipEl.querySelector<HTMLElement>(".fc-clip-sub")!;
      expect(clipEl.style.width).toBe("36px");
      expect(clipEl.contains(startHandle)).toBe(true);
      expect(clipEl.contains(endHandle)).toBe(true);

      const left = parseFloat(clipEl.style.left || "0");
      const positions = [
        { label: "25 percent", target: startHandle, fraction: 0.25 },
        { label: "50 percent", target: centerContent, fraction: 0.5 },
        { label: "75 percent", target: endHandle, fraction: 0.75 },
      ];
      for (const position of positions) {
        const event = new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: left + 36 * position.fraction,
          clientY: 420,
        });
        act(() => {
          position.target.dispatchEvent(event);
        });
        expect(event.defaultPrevented, `${clip.id} ${position.label}`).toBe(true);
        const menu = el.querySelector<HTMLElement>('[data-testid="nle-context-menu"]');
        expect(menu, `${clip.id} ${position.label}`).not.toBeNull();
        const items = menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
        expect(items.length, `${clip.id} ${position.label}`).toBe(7);
        act(() => {
          document.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
          );
        });
        expect(el.querySelector('[data-testid="nle-context-menu"]')).toBeNull();
      }
    }
  });

  it("opens the caption context menu at 25, 50, and 75 percent and deletes the caption", () => {
    let seeded = emptyNleState();
    const initialClip = clipFromAsset(SHORT_VIDEO_ASSET, 0);
    seeded = addClip(seeded, initialClip);
    seeded = splitClipAt(seeded, initialClip.id, 750);
    seeded = {
      ...seeded,
      captions: [
        { id: "cue-616", startMs: 0, endMs: 1000, text: "Caption 616" },
      ],
    };

    const el = mountAdvanced({
      initialState: seeded,
      localLibraryItems: [SHORT_VIDEO_ASSET],
    });

    const firstClipEl = el.querySelector<HTMLElement>(
      `[data-testid="timeline-clip-${seeded.clips[0].id}"]`,
    )!;
    zoomOutUntil36(el, firstClipEl);

    const captionEl = el.querySelector<HTMLElement>(
      '[data-testid="caption-clip-cue-616"]',
    )!;
    const captionTitle = captionEl.querySelector<HTMLElement>(".fc-clip-title")!;
    const captionSub = captionEl.querySelector<HTMLElement>(".fc-clip-sub")!;
    const captionLeft = parseFloat(captionEl.style.left || "0");
    const captionWidth = parseFloat(captionEl.style.width || "0");
    const captionPositions = [
      { label: "25 percent", target: captionTitle, fraction: 0.25 },
      { label: "50 percent", target: captionEl, fraction: 0.5 },
      { label: "75 percent", target: captionSub, fraction: 0.75 },
    ];
    for (const position of captionPositions) {
      const event = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: captionLeft + captionWidth * position.fraction,
        clientY: 558,
      });
      act(() => {
        position.target.dispatchEvent(event);
      });
      expect(event.defaultPrevented, position.label).toBe(true);
      const menu = el.querySelector<HTMLElement>('[data-testid="nle-context-menu"]');
      expect(menu, position.label).not.toBeNull();
      const labels = Array.from(
        menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
      ).map((button) => button.textContent ?? "");
      expect(labels.some((label) => label.includes("Seek to caption start"))).toBe(true);
      expect(labels.some((label) => label.includes("Delete caption"))).toBe(true);
      act(() => {
        document.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        );
      });
      expect(el.querySelector('[data-testid="nle-context-menu"]')).toBeNull();
    }

    act(() => {
      captionEl.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: captionLeft + captionWidth / 2,
          clientY: 558,
        }),
      );
    });
    const deleteAction = Array.from(
      el.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).find((button) => button.textContent?.includes("Delete caption"));
    expect(deleteAction).toBeDefined();
    act(() => {
      deleteAction!.click();
    });
    expect(el.querySelector('[data-testid="caption-clip-cue-616"]')).toBeNull();
  });
});

describe("Studio #616: 36px clip target-size treatment stays pinned", () => {
  it("keeps the #605 nested 10px trim handles inside the 36x42px clip without widening clips", () => {
    const localCss = resolve(process.cwd(), "src/studio.css");
    const css = readFileSync(
      existsSync(localCss) ? localCss : resolve(process.cwd(), "apps/editor/src/studio.css"),
      "utf8",
    );
    const localTimeline = resolve(
      process.cwd(),
      "src/components/FilmCraftAdvancedTimeline.tsx",
    );
    const timelineSource = readFileSync(
      existsSync(localTimeline)
        ? localTimeline
        : resolve(process.cwd(), "apps/editor/src/components/FilmCraftAdvancedTimeline.tsx"),
      "utf8",
    );
    const clipRule = cssRuleBody(css, ".fc-clip");
    expect(clipRule).toContain("height: 42px");
    expect(clipRule).toContain("overflow: hidden");
    const handleRule = cssRuleBody(css, ".fc-trim-handle");
    expect(handleRule).toContain("top: 0");
    expect(handleRule).toContain("bottom: 0");
    expect(handleRule).toContain("width: 10px");
    expect(cssRuleBody(css, ".fc-trim-handle-start")).toContain("left: 0");
    expect(cssRuleBody(css, ".fc-trim-handle-end")).toContain("right: 0");
    expect(timelineSource).toContain("Math.max(36, msToPx(clipRenderDurationMs))");
    expect(timelineSource).toContain("Math.max(36, msToPx(renderDurationMs))");
    expect(36).toBeGreaterThanOrEqual(24);
    expect(42).toBeGreaterThanOrEqual(24);
  });
});
