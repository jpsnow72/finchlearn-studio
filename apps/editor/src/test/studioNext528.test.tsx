// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FilmCraftTourOverlay } from "../studio-next/tour/FilmCraftTourOverlay.js";
import { endTour, startTour } from "../studio-next/tour/controller.js";
import { FILMCRAFT_TOUR_STEPS } from "../studio-next/tour/steps.js";
import {
  clearTourSeen,
  hasSeenTour,
  markTourSeen,
  shouldShowTourOffer,
} from "../studio-next/tour/storage.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

describe("FilmCraft first-run tour (#528)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    clearTourSeen();
    clearTourSeen("user-1");
    endTour();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    endTour();
  });

  it("shows first-run offer once and suppresses re-offer when seen", () => {
    expect(shouldShowTourOffer("user-1")).toBe(true);
    act(() => root.render(<FilmCraftTourOverlay userId="user-1" />));
    const offer = container.querySelector('[data-testid="filmcraft-tour-offer"]');
    expect(offer).not.toBeNull();

    const dismiss = container.querySelector<HTMLButtonElement>(
      '[data-testid="filmcraft-tour-dismiss"]',
    );
    act(() => dismiss?.click());

    expect(hasSeenTour("user-1")).toBe(true);
    expect(shouldShowTourOffer("user-1")).toBe(false);

    // Remounting does not re-offer
    act(() => root.unmount());
    root = createRoot(container);
    act(() => root.render(<FilmCraftTourOverlay userId="user-1" />));
    expect(container.querySelector('[data-testid="filmcraft-tour-offer"]')).toBeNull();
  });

  it("walks through all 6 steps and marks seen on finish", () => {
    act(() => root.render(<FilmCraftTourOverlay userId="user-1" />));
    const accept = container.querySelector<HTMLButtonElement>(
      '[data-testid="filmcraft-tour-accept"]',
    );
    act(() => accept?.click());

    expect(FILMCRAFT_TOUR_STEPS).toHaveLength(6);
    for (let i = 0; i < FILMCRAFT_TOUR_STEPS.length; i += 1) {
      const overlay = container.querySelector('[data-testid="filmcraft-tour-overlay"]');
      expect(overlay).not.toBeNull();
      expect(overlay?.textContent).toContain(`Step ${i + 1} of 6`);
      const next = container.querySelector<HTMLButtonElement>(
        '[data-testid="filmcraft-tour-next"]',
      );
      act(() => next?.click());
    }

    expect(container.querySelector('[data-testid="filmcraft-tour-overlay"]')).toBeNull();
    expect(hasSeenTour("user-1")).toBe(true);
  });

  it("skip works at any step and marks tour seen", () => {
    markTourSeen("user-1");
    expect(shouldShowTourOffer("user-1")).toBe(false);

    // Replay works even after seen
    act(() => root.render(<FilmCraftTourOverlay userId="user-1" />));
    act(() => startTour());
    expect(container.querySelector('[data-testid="filmcraft-tour-overlay"]')).not.toBeNull();

    const skip = container.querySelector<HTMLButtonElement>(
      '[data-testid="filmcraft-tour-skip"]',
    );
    act(() => skip?.click());
    expect(container.querySelector('[data-testid="filmcraft-tour-overlay"]')).toBeNull();
    expect(hasSeenTour("user-1")).toBe(true);
  });
});
