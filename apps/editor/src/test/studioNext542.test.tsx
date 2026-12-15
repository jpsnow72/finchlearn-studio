// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FilmCraftStudioFrame } from "../components/FilmCraftStudioFrame";
import type { EmbedContext } from "../embed";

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
  vi.restoreAllMocks();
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

const SAMPLE_CONTEXT: EmbedContext = {
  courseId: "course-1",
  blockId: "block-1",
  mode: "edit",
  projectId: "proj-1",
  returnOrigin: "https://finchlearn.com",
  returnUrl: "https://finchlearn.com/courses/1",
  userId: "user-1",
  nonce: "nonce-1",
  issuedAt: 1700000000,
  expiresAt: 1700003600,
};

describe("studio-next #542: signed embed mode", () => {
  it("shows Save and Return when embedContext is present and delivers finish payload", () => {
    const postMessage = vi.fn();
    vi.stubGlobal("opener", { postMessage });
    const el = mountFrame({ embedContext: SAMPLE_CONTEXT, embedEnabled: true });
    const btn = el.querySelector<HTMLButtonElement>('[data-testid="filmcraft-save-and-return-btn"]');
    expect(btn).not.toBeNull();
    act(() => {
      btn!.click();
    });
    expect(postMessage).toHaveBeenCalledTimes(1);
    const [payload, origin] = postMessage.mock.calls[0];
    expect(origin).toBe("https://finchlearn.com");
    expect(payload.courseId).toBe("course-1");
    expect(payload.blockId).toBe("block-1");
    expect(payload.renderState).toBe("rendering");
  });

  it("hides Save and Return when embedEnabled is false", () => {
    const el = mountFrame({ embedContext: SAMPLE_CONTEXT, embedEnabled: false });
    expect(el.querySelector('[data-testid="filmcraft-save-and-return-btn"]')).toBeNull();
  });
});
