// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FilmCraftStudioFrame } from "../components/FilmCraftStudioFrame";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
});

function mountFrame(props: Parameters<typeof FilmCraftStudioFrame>[0]) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(<FilmCraftStudioFrame {...props} />);
  });
  return container;
}

describe("studio-next #567: FilmCraft Simple host for existing-asset video scenes", () => {
  it("opens in Simple mode seeded with an existing course video asset and switches to Advanced", () => {
    const el = mountFrame({
      initialMode: "simple",
      initialAsset: {
        id: "course-vid-1",
        name: "Intro Lesson.mp4",
        kind: "video",
        remoteUrl: "https://cdn.example.com/intro.mp4",
        source: "user",
        tags: [],
        durationMs: 12_000,
      },
    });
    expect(el.querySelector('[data-testid="filmcraft-studio-frame"]')).not.toBeNull();
    expect(el.textContent).toContain("Intro Lesson.mp4");

    const switchEl = el.querySelector('[data-testid="simple-advanced-mode-switch"]');
    const advBtn = switchEl?.querySelector<HTMLButtonElement>("button");
    expect(advBtn).not.toBeNull();
    act(() => {
      advBtn!.click();
    });
    expect(el.querySelector('[data-testid="filmcraft-advanced-editor"]')).not.toBeNull();
  });
});
