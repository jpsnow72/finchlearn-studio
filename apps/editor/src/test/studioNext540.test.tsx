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

describe("studio-next #540: screen and webcam recording", () => {
  it("opens RecordPanel from the Record button when recordingEnabled is true", () => {
    const el = mountFrame({ recordingEnabled: true });
    expect(el.querySelector('[data-testid="filmcraft-record-drawer"]')).toBeNull();
    const btn = el.querySelector<HTMLButtonElement>('[data-testid="filmcraft-record-btn"]');
    expect(btn).not.toBeNull();
    act(() => {
      btn!.click();
    });
    expect(el.querySelector('[data-testid="filmcraft-record-drawer"]')).not.toBeNull();
  });

  it("hides the Record entry point when recordingEnabled is false", () => {
    const el = mountFrame({ recordingEnabled: false });
    expect(el.querySelector('[data-testid="filmcraft-record-btn"]')).toBeNull();
    expect(el.querySelector('[data-testid="filmcraft-record-drawer"]')).toBeNull();
  });
});
