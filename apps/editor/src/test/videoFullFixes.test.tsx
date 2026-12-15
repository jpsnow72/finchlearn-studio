/**
 * FinchVideo Full cycle-1 fixes (issues #555, #556, #557, #558,
 * #562, #563).
 *
 * #555/#556 are the Full-surface twins of Basic #551/#553: the Full
 * review fell back to the same reachable editor surface and the same
 * shared Timeline component, and the base commit 39b59cc already
 * fixed that component. The first two describes are the verification
 * evidence for resolved-by-base: on this tree the clips carry no
 * interactive wrapper and time-overlapping clips stack into sub-rows.
 *
 * #557: a cue marker chip's accessible name starts with its visible
 * text. #558: collapsed mobile panels leave the DOM and open drawer
 * targets keep minimum sizes (CSS pins in videoFullPins.test.ts).
 * #562: the rail Add Text button is a first-class rail control with
 * the full name, outside the Characters flyout. #563: a visible
 * FinchVideo Advanced link (the studio-next entry) exists in the
 * editor and on the hub; the frame loading itself is issue #550.
 */
// @vitest-environment jsdom
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Timeline } from "../components/Timeline";
import { CuePoints } from "../components/CuePoints";
import { App } from "../App";
import { FrontPage } from "../shell";
import { makeStarterProject, useStudioStore } from "../store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom has no ResizeObserver; StudioCanvas and the shell cards a11y
// effect construct one on mount, so stub the no-op shape they use.
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

describe("Full timeline twins, resolved by base 39b59cc (#555, #556)", () => {
  beforeEach(() => {
    useStudioStore.getState().loadProject(makeStarterProject());
    document.body.innerHTML = "";
  });

  it("renders no interactive element wrapping a timeline clip (#555)", () => {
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
      expect(clip.getAttribute("role")).toBeNull();
      expect(clip.hasAttribute("tabindex")).toBe(false);
      // Trim handles are buttons inside a plain container, never
      // nested inside another interactive element.
      expect(clip.closest("button, a, [role='button']")).toBeNull();
      expect(clip.querySelectorAll("button.timeline-trim-handle")).toHaveLength(2);
    }
    act(() => root.unmount());
    container.remove();
  });

  it("stacks the fully overlapping Maya and Text clips on distinct rows (#556)", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <Timeline playing={false} setPlaying={() => {}} tMs={0} setTMs={() => {}} />,
      );
    });
    const clips = [...container.querySelectorAll<HTMLElement>(".timeline-clip")];
    const byName = new Map(clips.map((c) => [c.textContent?.trim(), c]));
    const maya = byName.get("Maya");
    const text = byName.get("Text");
    expect(maya).toBeTruthy();
    expect(text).toBeTruthy();
    // Same time range, different vertical sub-row: no 100% overlap.
    expect(maya!.style.top).not.toBe(text!.style.top);
    act(() => root.unmount());
    container.remove();
  });
});

describe("cue marker accessible name (#557)", () => {
  beforeEach(() => {
    useStudioStore.getState().newProject();
    document.body.innerHTML = "";
  });

  it("starts the marker chip accessible name with its visible text", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(<CuePoints tMs={2000} setTMs={() => {}} />);
    });
    const add = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Add marker at playhead"),
    );
    act(() => add?.click());
    const chip = container.querySelector<HTMLButtonElement>(
      ".cue-marker-list > li > button",
    );
    expect(chip).not.toBeNull();
    const visible = chip!.textContent?.trim() ?? "";
    expect(visible).toContain("Knowledge check");
    const name = chip!.getAttribute("aria-label") ?? "";
    // axe label-content-name-mismatch: visible text inside the name.
    expect(name.startsWith(visible)).toBe(true);
    expect(name).toContain("Knowledge check");
    act(() => root.unmount());
    container.remove();
  });
});

describe("editor at a narrow viewport (#558, #562, #563)", () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    useStudioStore.getState().loadProject(makeStarterProject());
    document.body.innerHTML = "";
    window.matchMedia = ((query: string) => ({
      matches: query.includes("max-width: 820px"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.matchMedia = originalMatchMedia;
  });

  it("leaves collapsed panel buttons out of the DOM at mobile width (#558)", () => {
    act(() => {
      root.render(<App />);
    });
    // Panels start collapsed on a narrow viewport: no rail buttons
    // and no character cards exist to measure at 0x0.
    expect(container.querySelectorAll(".studio-rail button")).toHaveLength(0);
    expect(container.querySelectorAll(".char-card")).toHaveLength(0);
  });

  it("shows a first-class Add Text rail button outside the Characters flyout (#562)", () => {
    act(() => {
      root.render(<App />);
    });
    const toggle = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Editor panels"),
    );
    act(() => toggle?.click());
    const addText = container.querySelector<HTMLButtonElement>(
      'button[title="Add text to scene"]',
    );
    expect(addText).not.toBeNull();
    // Studio #584 / #587 (WCAG label-in-name / axe label-content-name-mismatch):
    // accessible name computes from content ("Add Text"), decorative glyph is aria-hidden.
    expect(addText!.getAttribute("aria-label")).toBeNull();
    expect(addText!.querySelector('[aria-hidden="true"]')?.textContent).toBe("T");
    expect(addText!.querySelector(".rail-label")?.textContent).toBe("Add Text");
    expect(addText!.textContent).toContain("Add Text");
    expect(addText!.closest(".studio-flyout")).toBeNull();
    expect(addText!.closest(".studio-rail")).not.toBeNull();
    const before = useStudioStore.getState().project.scenes[0]?.objects.length ?? 0;
    act(() => addText!.click());
    const objects = useStudioStore.getState().project.scenes[0]?.objects ?? [];
    expect(objects.length).toBe(before + 1);
    expect(objects[objects.length - 1]?.type).toBe("text");
  });

  it("shows a visible FinchVideo Advanced entry link in the editor (#563)", () => {
    act(() => {
      root.render(<App />);
    });
    const link = [...container.querySelectorAll<HTMLAnchorElement>("a")].find(
      (a) => a.textContent?.trim() === "FinchVideo Advanced",
    );
    expect(link).toBeTruthy();
    expect(link!.getAttribute("href")).toBe("/studio-next");
  });
});

describe("hub FinchVideo Advanced entry (#563)", () => {
  it("links the studio-next workspace from the hub by its FinchVideo name", () => {
    localStorage.clear();
    useStudioStore.getState().loadProject(makeStarterProject());
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <FrontPage
          session={{ userId: "u1", email: "kavitest@example.com" }}
          onOpenEditor={() => {}}
          onSignOut={() => {}}
        />,
      );
    });
    const link = [...container.querySelectorAll<HTMLAnchorElement>("a")].find(
      (a) => a.textContent?.trim() === "FinchVideo Advanced",
    );
    expect(link).toBeTruthy();
    expect(link!.getAttribute("href")).toBe("/studio-next");
    act(() => root.unmount());
    container.remove();
  });
});
