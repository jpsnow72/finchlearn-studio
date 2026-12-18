// @vitest-environment jsdom
import { act } from "react";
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
});
