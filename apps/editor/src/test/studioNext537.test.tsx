// @vitest-environment jsdom
import { describe, expect, it, afterEach, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FilmCraftStudioFrame } from "../components/FilmCraftStudioFrame";
import { buildFilmCraftStandalonePackage } from "../studio-next/standaloneExport";
import { emptyNleState } from "../studio-next/nleState";

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(element: React.ReactElement): HTMLDivElement {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(element);
  });
  return container;
}

afterEach(() => {
  if (root) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  if (container) {
    container.remove();
    container = null;
  }
  vi.restoreAllMocks();
});

describe("studio-next standalone export (#537)", () => {
  it("builds valid SCORM 1.2, SCORM 2004, PowerPoint, and PNG zip packages from NleState", () => {
    const base = emptyNleState();
    const nle = {
      ...base,
      projectName: "Course Intro",
      clips: [
        {
          id: "clip-1",
          assetId: "asset-1",
          trackId: "v1" as const,
          kind: "video" as const,
          name: "Opening",
          startMs: 0,
          durationMs: 4000,
          sourceInMs: 0,
          sourceOutMs: 4000,
          sourceDurationMs: 4000,
          volume: 1,
          muted: false,
        },
      ],
      captions: [
        { id: "cap-1", startMs: 0, endMs: 2000, text: "Welcome to the course." },
      ],
    };
    const videoBytes = new Uint8Array([0x00, 0x00, 0x00, 0x18]);

    const scorm12 = buildFilmCraftStandalonePackage("scorm-1.2", { nle, videoBytes });
    expect(scorm12.fileName).toMatch(/scorm12\.zip$/);
    expect(scorm12.bytes[0]).toBe(0x50); // 'P'
    expect(scorm12.bytes[1]).toBe(0x4b); // 'K'

    const scorm2004 = buildFilmCraftStandalonePackage("scorm-2004", { nle, videoBytes });
    expect(scorm2004.fileName).toMatch(/scorm2004\.zip$/);
    expect(scorm2004.bytes[0]).toBe(0x50);

    const pptx = buildFilmCraftStandalonePackage("pptx", { nle });
    expect(pptx.fileName).toMatch(/\.pptx$/);
    expect(pptx.bytes[0]).toBe(0x50);

    const pngZip = buildFilmCraftStandalonePackage("png-zip", { nle });
    expect(pngZip.fileName).toMatch(/-scenes\.zip$/);
    expect(pngZip.bytes[0]).toBe(0x50);
  });

  it("renders Standalone Export drawer when enabled and exports a package", () => {
    const el = mount(<FilmCraftStudioFrame />);

    const btn = el.querySelector<HTMLButtonElement>('[data-testid="filmcraft-standalone-export-btn"]');
    expect(btn).toBeTruthy();
    act(() => {
      btn!.click();
    });

    const drawer = el.querySelector('[data-testid="filmcraft-standalone-export-drawer"]');
    expect(drawer).toBeTruthy();

    const pptxBtn = el.querySelector<HTMLButtonElement>('[data-testid="filmcraft-export-pptx"]');
    act(() => {
      pptxBtn!.click();
    });
    expect(el.textContent).toContain("Standalone package ready:");
  });

  it("hides Standalone Export UI when standaloneExportEnabled is false", () => {
    const el = mount(<FilmCraftStudioFrame standaloneExportEnabled={false} />);
    expect(el.querySelector('[data-testid="filmcraft-standalone-export-btn"]')).toBeNull();
    expect(el.querySelector('[data-testid="filmcraft-standalone-export-drawer"]')).toBeNull();
  });
});
