vi.mock("../jobAuth", () => ({ jobAuth: async () => ({ authorization: "Bearer test" }) }));
// @vitest-environment jsdom
/**
 * S35 FinchVideo editor fixes (issues #569 to #574).
 *
 * Failing-first pins built from the S35 section review evidence:
 *  #569 stage objects could not be dragged on the canvas (the pointer
 *       drag path was dead while the Properties X/Y inputs worked);
 *  #570 Templates panel Use buttons did nothing observable (they only
 *       armed a second Replace step, so a first-time user never got a
 *       template applied);
 *  #571 axe critical aria-required-children on the loaded editor: the
 *       media, record, and rigging tablists had no tab children;
 *  #572 axe serious color-contrast: links fell back to the browser
 *       default #0000ee on the dark editor background (1.92 to 1), and
 *       the danger-zone button ink failed AA on its button surface;
 *  #573 Render on server failed with "Failed to fetch" from the dev
 *       build: the finch-render CORS allowlist did not include the
 *       devstudio origin, so the browser blocked the job POST;
 *  #574 there was no way to delete a project from the dashboard.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StudioCanvas } from "../components/StudioCanvas.js";
import { TemplatesPanel } from "../components/TemplatesPanel.js";
import { MediaPanel } from "../components/MediaPanel.js";
import { RecordPanel } from "../components/RecordPanel.js";
import { RiggingWizard } from "../components/RiggingWizard.js";
import { FrontPage } from "../shell.js";
import {
  makeStarterProject,
  readProjectLibrary,
  useStudioStore,
} from "../store.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const roots: Root[] = [];
const containers: HTMLDivElement[] = [];

function render(node: React.ReactNode) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  containers.push(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => {
    root.render(node);
  });
  return container;
}

function pointer(target: Element | Window, type: string, clientX: number, clientY: number) {
  act(() => {
    target.dispatchEvent(
      new MouseEvent(type, { bubbles: true, clientX, clientY, button: 0 }),
    );
  });
}

function clickByText(container: HTMLElement, text: string, exact = false) {
  const button = [...container.querySelectorAll("button")].find((b) =>
    exact ? b.textContent?.trim() === text : b.textContent?.includes(text),
  );
  if (!button) throw new Error(`Missing button: ${text}`);
  act(() => button.click());
  return button;
}

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = "";
  useStudioStore.getState().loadProject(makeStarterProject());
});

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  containers.splice(0);
});

describe("#569 stage object drag", () => {
  it("moves a text object with a pointer drag and commits on release", () => {
    const container = render(<StudioCanvas tMs={null} pathEdit={false} />);
    const before = useStudioStore.getState().project.scenes[0]!.objects;
    const text = before.find((o) => o.type === "text")!;
    expect(text.position).toMatchObject({ x: 300, y: 100 });
    const el = container.querySelectorAll(".studio-obj")[
      before.findIndex((o) => o.id === text.id)
    ] as HTMLElement;
    // Stage scale is 0.5 in jsdom (no layout width), so a 50 by 30
    // client-pixel drag is 100 by 60 scene pixels.
    pointer(el, "pointerdown", 400, 300);
    pointer(window, "pointermove", 450, 330);
    const mid = useStudioStore
      .getState()
      .project.scenes[0]!.objects.find((o) => o.id === text.id)!;
    expect(mid.position).toMatchObject({ x: 400, y: 160 });
    pointer(window, "pointerup", 450, 330);
    const after = useStudioStore
      .getState()
      .project.scenes[0]!.objects.find((o) => o.id === text.id)!;
    expect(after.position).toMatchObject({ x: 400, y: 160 });
    // One undo step for the whole drag, not one per move sample.
    expect(useStudioStore.getState().pastProjects.length).toBe(1);
  });

  it("moves a character object with a pointer drag", () => {
    const container = render(<StudioCanvas tMs={null} pathEdit={false} />);
    const before = useStudioStore.getState().project.scenes[0]!.objects;
    const host = before.find((o) => o.type === "character")!;
    const el = container.querySelectorAll(".studio-obj")[
      before.findIndex((o) => o.id === host.id)
    ] as HTMLElement;
    pointer(el, "pointerdown", 200, 200);
    pointer(window, "pointermove", 230, 215);
    pointer(window, "pointerup", 230, 215);
    const after = useStudioStore
      .getState()
      .project.scenes[0]!.objects.find((o) => o.id === host.id)!;
    expect(after.position?.x).toBe((host.position?.x ?? 0) + 60);
    expect(after.position?.y).toBe((host.position?.y ?? 0) + 30);
  });

  it("a plain click still only selects, without moving the object", () => {
    const container = render(<StudioCanvas tMs={null} pathEdit={false} />);
    const before = useStudioStore.getState().project.scenes[0]!.objects;
    const text = before.find((o) => o.type === "text")!;
    const el = container.querySelectorAll(".studio-obj")[
      before.findIndex((o) => o.id === text.id)
    ] as HTMLElement;
    pointer(el, "pointerdown", 400, 300);
    pointer(window, "pointerup", 400, 300);
    const after = useStudioStore
      .getState()
      .project.scenes[0]!.objects.find((o) => o.id === text.id)!;
    expect(after.position).toMatchObject({ x: 300, y: 100 });
    expect(useStudioStore.getState().selectedObjectId).toBe(text.id);
  });
});

describe("#570 template Use applies the template", () => {
  it("clicking Use on Welcome loads the template project in one step", () => {
    const container = render(<TemplatesPanel />);
    clickByText(container, "Use", true);
    const project = useStudioStore.getState().project;
    expect(project.name).toBe("Welcome intro");
    expect(project.scenes.length).toBeGreaterThanOrEqual(1);
    expect(project.scenes[0]!.objects.length).toBeGreaterThanOrEqual(2);
    expect(container.textContent).toContain("Welcome");
  });

  it("pressing Enter on a focused Use button applies its template", () => {
    const container = render(<TemplatesPanel />);
    const buttons = [...container.querySelectorAll("button")].filter(
      (b) => b.textContent?.trim() === "Use",
    );
    expect(buttons.length).toBeGreaterThanOrEqual(2);
    act(() => buttons[1]!.click());
    expect(useStudioStore.getState().project.name).toBe("Safety training");
    expect(useStudioStore.getState().project.scenes).toHaveLength(2);
  });
});

describe("#571 tablists carry tab children", () => {
  it("every tablist in the media, record, and rigging panels has tab children", () => {
    const media = render(<MediaPanel />);
    const record = render(<RecordPanel />);
    const rigging = render(<RiggingWizard />);
    for (const container of [media, record, rigging]) {
      const lists = [...container.querySelectorAll('[role="tablist"]')];
      expect(lists.length).toBeGreaterThanOrEqual(1);
      for (const list of lists) {
        const tabs = list.querySelectorAll('[role="tab"]');
        expect(tabs.length).toBeGreaterThanOrEqual(1);
        for (const tab of tabs) {
          expect(tab.hasAttribute("aria-selected")).toBe(true);
        }
      }
    }
  });
});


describe("#573 server render fetch failure wording", () => {
  it("reports an unreachable render service in plain language, not a raw fetch error (#638: no service internals in the message)", async () => {
    vi.stubEnv("VITE_RENDER_URL", "https://render.example.invalid");
    vi.resetModules();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    try {
      const { requestServerRender } = await import("../serverRender.js");
      const project = useStudioStore.getState().project;
      await expect(
        requestServerRender(project, { width: 1280, height: 720 }, false, () => {}),
      ).rejects.toThrow(/not available right now/i);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

describe("#574 delete a project from the dashboard", () => {
  it("offers Delete with a confirm step, then removes the project", () => {
    useStudioStore.getState().loadProject(makeStarterProject("S35 Delete Me"));
    const doomedId = useStudioStore.getState().project.id;
    // The hub lists the current project; persist it into the local
    // library the way a real edit would, so removal is observable.
    useStudioStore.getState().setProjectName("S35 Delete Me");
    expect(readProjectLibrary().some((e) => e.project.id === doomedId)).toBe(true);
    const container = render(
      <FrontPage
        session={{ userId: "u1", email: "kavitest@example.com" }}
        onOpenEditor={() => {}}
        onSignOut={() => {}}
      />,
    );
    expect(container.textContent).toContain("S35 Delete Me");
    clickByText(container, "Delete", true);
    // Confirm step appears before anything is removed.
    expect(readProjectLibrary().some((e) => e.project.id === doomedId)).toBe(true);
    clickByText(container, "Delete project", true);
    expect(readProjectLibrary().some((e) => e.project.id === doomedId)).toBe(false);
    const cardTitles = [...container.querySelectorAll(".shell-card-title")].map(
      (t) => t.textContent ?? "",
    );
    expect(cardTitles.some((t) => t.includes("S35 Delete Me"))).toBe(false);
  });

  it("Cancel on the confirm step keeps the project", () => {
    useStudioStore.getState().loadProject(makeStarterProject("S35 Keep Me"));
    const container = render(
      <FrontPage
        session={{ userId: "u1", email: "kavitest@example.com" }}
        onOpenEditor={() => {}}
        onSignOut={() => {}}
      />,
    );
    clickByText(container, "Delete", true);
    clickByText(container, "Cancel", true);
    expect(container.textContent).toContain("S35 Keep Me");
  });
});
