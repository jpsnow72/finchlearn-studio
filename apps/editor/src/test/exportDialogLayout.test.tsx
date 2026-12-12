// @vitest-environment jsdom
/**
 * Studio #374: the export dialog footer (Download, Close) must stay
 * reachable on many-scene projects (e.g. 17 scenes) instead of being
 * pushed below the viewport. The scrollable body (.export-dialog-body)
 * holds the per-scene PNG buttons while .export-footer stays pinned
 * outside the scroll container.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TopBar } from "../components/TopBar.js";
import { makeStarterProject, useStudioStore } from "../store.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

describe("export dialog layout on many-scene projects (#374)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    const project = makeStarterProject("17-scene project");
    const baseScene = project.scenes[0]!;
    project.scenes = Array.from({ length: 17 }, (_, index) => ({
      ...baseScene,
      id: `scene-${index + 1}`,
      name: `Scene ${index + 1}`,
    }));
    useStudioStore.setState({ project });

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("keeps Download and Close in a non-scrolling footer outside the scrollable scene list", async () => {
    await act(async () => {
      root.render(<TopBar />);
    });

    const exportButton = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Export",
    );
    expect(exportButton).toBeTruthy();

    await act(async () => {
      exportButton!.click();
    });

    const dialog = container.querySelector('[role="dialog"].export-dialog');
    expect(dialog).toBeTruthy();

    const body = dialog!.querySelector(".export-dialog-body");
    expect(body).toBeTruthy();
    expect(body!.parentElement).toBe(dialog);

    const sceneButtons = Array.from(body!.querySelectorAll("button")).filter((btn) =>
      btn.textContent?.startsWith("PNG: Scene "),
    );
    expect(sceneButtons).toHaveLength(17);

    const footer = dialog!.querySelector(".export-footer");
    expect(footer).toBeTruthy();
    expect(footer!.parentElement).toBe(dialog);
    expect(body!.contains(footer)).toBe(false);

    const footerButtons = Array.from(footer!.querySelectorAll("button")).map((btn) =>
      btn.textContent?.trim(),
    );
    expect(footerButtons).toContain("Close");
    expect(footerButtons).toContain("Download");

    const closeButton = Array.from(footer!.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Close",
    );
    await act(async () => {
      closeButton!.click();
    });
    expect(container.querySelector('[role="dialog"].export-dialog')).toBeNull();
  });

  it("constrains .export-dialog height and scrolls .export-dialog-body in studio.css", () => {
    const css = readFileSync(resolve(__dirname, "../studio.css"), "utf8");
    expect(css).toMatch(/\.export-dialog\s*\{[^}]*max-height:\s*calc\(100vh - 32px\)/s);
    expect(css).toMatch(/\.export-dialog\s*\{[^}]*display:\s*flex;\s*flex-direction:\s*column/s);
    expect(css).toMatch(/\.export-dialog-body\s*\{[^}]*overflow-y:\s*auto/s);
    expect(css).toMatch(/\.export-dialog-body\s*\{[^}]*min-height:\s*0/s);
    expect(css).toMatch(/\.export-footer\s*\{[^}]*flex-shrink:\s*0/s);
  });
});
