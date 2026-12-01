// @vitest-environment jsdom
/**
 * Section 10 Lane C (issues #515, #521, #522, #518).
 *
 * Workspace: project cards gain a thumbnail block and a real heading
 * whose accessible text distinguishes duplicate titles by date, and
 * the card strip becomes a grid at and below 1024px (stylesheet pins
 * live in section10LaneCPins.test.ts). Editor: the Captions panel
 * names its SRT and VTT entry point in the primary UI.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FrontPage } from "../shell.js";
import { CaptionsPanel } from "../components/CaptionsPanel.js";
import { makeStarterProject, useStudioStore } from "../store.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

// jsdom has no ResizeObserver; the shell cards a11y effect constructs
// one on mount, so stub the no-op shape it uses.
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

describe("section 10 lane C: workspace cards (#515, #521, #522)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    useStudioStore.getState().loadProject(makeStarterProject("Untitled video"));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        <FrontPage
          session={{ userId: "u1", email: "kavitest@example.com" }}
          onOpenEditor={() => {}}
          onSignOut={() => {}}
        />,
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("renders a thumbnail block and a heading on each project card", () => {
    const card = container.querySelector(".shell-card");
    expect(card).not.toBeNull();
    expect(card!.querySelector(".shell-card-thumb")).not.toBeNull();
    const heading = card!.querySelector("h3.shell-card-title");
    expect(heading?.textContent).toContain("Untitled video");
    expect(heading?.querySelector(".sr-only")?.textContent).toContain("edited");
  });
});

describe("section 10 lane C: captions entry point (#518)", () => {
  it("names the SRT and VTT caption file path in the Captions panel", () => {
    useStudioStore.getState().newProject();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(<CaptionsPanel />);
    });
    expect(container.textContent).toContain("Caption files (SRT and VTT)");
    expect(container.textContent).toContain("SRT or VTT sidecar");
    act(() => root.unmount());
    container.remove();
  });
});
