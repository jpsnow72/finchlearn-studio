// @vitest-environment jsdom
/**
 * Issue #596 (KB review S35): three product findings.
 * 1. The export dialog must say when interactive cues (knowledge
 *    checks and branch points) will not be in a flat export file.
 * 2. The quick-start card must point at the panels as they are
 *    actually labelled and placed (Properties on the right, with the
 *    Dialogue section inside it), not at rail names that do not exist.
 * 3. The hub must not give a primary lane to a Templates placeholder
 *    that only says Coming soon.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TopBar } from "../components/TopBar.js";
import { FrontPage } from "../shell.js";
import { withSceneCueMarkers } from "../cuePoints.js";
import { makeStarterProject, useStudioStore } from "../store.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

// jsdom has no ResizeObserver; the hub card strips effect constructs one.
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

describe("KB S35 findings (issue #596)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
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

  async function openExportDialog() {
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
  }

  it("warns in the export dialog when the project has interactive cues", async () => {
    const project = makeStarterProject("Cue project");
    const scene = withSceneCueMarkers(project.scenes[0]!, [
      {
        id: "cue-check", atMs: 1000, type: "knowledge-check", label: "Quick check",
        question: {
          prompt: "What comes first?",
          choices: [{ id: "a", label: "One" }, { id: "b", label: "Two" }],
          correctChoiceIds: ["a"],
        },
      },
      {
        id: "cue-branch", atMs: 2000, type: "branch", label: "Pick a path",
        branchChoices: [{ id: "go", label: "Next", pageId: "page-2" }],
      },
      { id: "cue-chapter", atMs: 3000, type: "chapter", label: "Part two" },
    ]);
    useStudioStore.setState({ project: { ...project, scenes: [scene] } });

    await openExportDialog();

    const notice = container.querySelector(".export-cue-notice");
    expect(notice).toBeTruthy();
    expect(notice!.textContent).toContain("2 interactive cues");
    expect(notice!.textContent).toContain("1 knowledge check");
    expect(notice!.textContent).toContain("1 branch point");
    expect(notice!.textContent).toContain("cannot carry them");
    expect(notice!.textContent).toContain(
      "kept when the video is used in a FinchLearn course",
    );
  });

  it("shows no cue warning for a project without interactive cues", async () => {
    useStudioStore.setState({ project: makeStarterProject("Plain project") });
    await openExportDialog();
    expect(container.querySelector(".export-cue-notice")).toBeNull();
  });

  it("does not give the hub a Coming soon Templates lane", async () => {
    useStudioStore.getState().loadProject(makeStarterProject("Hub project"));
    await act(async () => {
      root.render(
        <FrontPage
          session={{ userId: "u1", email: "kavitest@example.com" }}
          onOpenEditor={vi.fn()}
          onSignOut={() => {}}
        />,
      );
    });
    const headings = Array.from(container.querySelectorAll("h2")).map((h) =>
      h.textContent?.trim(),
    );
    expect(headings).not.toContain("Templates");
    expect(container.textContent).not.toContain("No templates yet");
    expect(headings).toContain("Continue Editing");
    expect(headings).toContain("Recent Exports");
  });

  it("quick-start card names the Properties panel on the right, with Dialogue inside it", () => {
    const appSource = readFileSync(resolve(__dirname, "../App.tsx"), "utf8");
    expect(appSource).toContain(
      "In the Properties panel on the right, edit her line under Dialogue and change her action",
    );
    expect(appSource).not.toContain("edit her line in Dialogue</span>");
    expect(appSource).not.toContain("Change her action in Properties</span>");
  });
});
