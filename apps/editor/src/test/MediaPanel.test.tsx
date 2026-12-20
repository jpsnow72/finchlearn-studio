// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MediaPanel } from "../components/MediaPanel.js";
import { makeStudioShape, useStudioStore } from "../store.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

describe("saved scene groups", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.removeItem("finch-studio.user-scene-groups.acct.guest");
    useStudioStore.getState().newProject();
    const first = makeStudioShape();
    const second = makeStudioShape();
    useStudioStore.getState().addObject(first);
    useStudioStore.getState().addObject(second);
    useStudioStore.getState().selectObject(first.id);
    useStudioStore.getState().selectObject(second.id, true);
    container = document.createElement("div");
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
  });

  it("saves selected objects, searches the group, and inserts it", () => {
    act(() => root.render(<MediaPanel />));
    const setInput = (input: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const clickButton = (label: string) => {
      const button = [...container.querySelectorAll("button")].find((item) =>
        item.textContent?.includes(label),
      );
      if (!button) throw new Error(`Missing ${label} button`);
      act(() => button.click());
    };

    clickButton("Groups");
    const nameInput = container.querySelector<HTMLInputElement>('[aria-label="Saved group name"]');
    if (!nameInput) throw new Error("Missing saved group name input");
    act(() => {
      setInput(nameInput, "Lower third");
    });
    clickButton("Save 2 selected");

    const saved = JSON.parse(localStorage.getItem("finch-studio.user-scene-groups.acct.guest") ?? "[]") as {
      name: string;
      objects: unknown[];
    }[];
    expect(saved[0].name).toBe("Lower third");
    expect(saved[0].objects).toHaveLength(2);

    const search = container.querySelector<HTMLInputElement>('[aria-label="Search saved groups"]');
    if (!search) throw new Error("Missing saved group search");
    act(() => {
      setInput(search, "shape");
    });
    expect(container.textContent).toContain("Lower third");
    const initialCount = useStudioStore.getState().project.scenes[0].objects.length;
    clickButton("Insert");
    expect(useStudioStore.getState().project.scenes[0].objects).toHaveLength(initialCount + 2);
  });
});

describe("video by URL", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    useStudioStore.getState().newProject();
    container = document.createElement("div");
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
  });

  it("adds a video object with the pasted URL as its resource", () => {
    act(() => root.render(<MediaPanel />));
    const clickButton = (label: string) => {
      const button = [...container.querySelectorAll("button")].find((item) =>
        item.textContent?.includes(label),
      );
      if (!button) throw new Error(`Missing ${label} button`);
      act(() => button.click());
    };
    clickButton("My media");
    const input = container.querySelector<HTMLInputElement>('[aria-label="Video URL"]');
    if (!input) throw new Error("Missing video URL input");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    act(() => {
      setter?.call(input, "https://cdn.example/media/intro.mp4");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    clickButton("Add video");
    const objects = useStudioStore.getState().project.scenes[0].objects as {
      type: string;
      resource?: string;
      name?: string;
    }[];
    const added = objects.find((o) => o.type === "video");
    expect(added?.resource).toBe("https://cdn.example/media/intro.mp4");
    expect(added?.name).toBe("intro.mp4");
    expect(container.textContent).toContain('Added "intro.mp4" to the scene.');
  });
});

describe("drag and drop upload", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.removeItem("finch-studio.user-media.acct.guest");
    useStudioStore.getState().newProject();
    container = document.createElement("div");
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
  });

  it("shows drag-over overlay on dragenter/dragleave and uploads dropped image files", async () => {
    act(() => root.render(<MediaPanel />));
    const panel = container.querySelector<HTMLElement>('[data-testid="media-panel"]');
    if (!panel) throw new Error("Missing media panel");

    act(() => {
      panel.dispatchEvent(new Event("dragenter", { bubbles: true }));
    });
    expect(panel.classList.contains("is-dragging")).toBe(true);
    expect(container.textContent).toContain("Drop files to upload them to your media library");

    act(() => {
      panel.dispatchEvent(new Event("dragleave", { bubbles: true }));
    });
    expect(panel.classList.contains("is-dragging")).toBe(false);

    const file = new File(["img-bytes"], "dropped-photo.png", { type: "image/png" });
    const dropEvent = new Event("drop", { bubbles: true }) as Event & {
      dataTransfer: { files: File[] };
    };
    Object.defineProperty(dropEvent, "dataTransfer", {
      value: { files: [file] },
    });

    await act(async () => {
      panel.dispatchEvent(dropEvent);
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    const objects = useStudioStore.getState().project.scenes[0].objects as {
      type: string;
      name?: string;
    }[];
    expect(objects.some((o) => o.name === "dropped-photo.png")).toBe(true);
    expect(container.textContent).toContain('Uploaded and added "dropped-photo.png".');
  });
});
