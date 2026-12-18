// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FilmCraftStudioFrame } from "../components/FilmCraftStudioFrame";
import { contrastRatio } from "../accessibility";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CSS = readFileSync(resolve(process.cwd(), "src/studio.css"), "utf8");

function tokenIn(block: string, name: string): string {
  const m = block.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,6})\\s*;`));
  if (!m) throw new Error(`Missing token --${name}`);
  return m[1] as string;
}

describe("Studio #600: embedded NLE top-bar layout, demo button clearance, and light theme", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("mounts the embedded NLE viewport full-width outside .filmcraft-frame-center with progressive disclosure", () => {
    act(() => {
      root.render(
        <FilmCraftStudioFrame
          hostOrigin="https://studio.finchlearn.com"
          frameBase="https://finchvideo.finchlearn.com/"
        />,
      );
    });
    const viewport = container.querySelector('[data-testid="craft-host-viewport"]');
    const center = container.querySelector(".filmcraft-frame-center");
    const scrollWrap = container.querySelector('[data-testid="craft-host-frame-scroll"]');
    const frame = container.querySelector<HTMLIFrameElement>('[data-testid="craft-host-frame"]');
    const toggle = container.querySelector<HTMLButtonElement>('[data-testid="craft-host-toggle"]');

    expect(viewport).not.toBeNull();
    expect(center).not.toBeNull();
    expect(center?.contains(viewport)).toBe(false);
    // Studio #603: embedded NLE frame defaults to collapsed in Simple mode.
    expect(scrollWrap?.classList.contains("is-collapsed")).toBe(true);
    expect(scrollWrap?.getAttribute("tabindex")).toBe("0");
    expect(frame).not.toBeNull();
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");

    act(() => toggle?.click());
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(scrollWrap?.classList.contains("is-collapsed")).toBe(false);
    // Iframe stays mounted so the WASM bridge does not tear down on collapse.
    expect(container.querySelector('[data-testid="craft-host-frame"]')).not.toBeNull();

    act(() => toggle?.click());
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(scrollWrap?.classList.contains("is-collapsed")).toBe(true);
  });

  it("pins non-overlapping NLE frame dimensions, scroll containment, and narrow-screen reset in studio.css", () => {
    expect(CSS).toContain(".craft-host-frame-scroll { width: 100%; max-width: 100%; overflow-x: auto;");
    expect(CSS).toContain(".craft-host-frame { display: block; width: 100%; min-width: 1360px; height: 440px;");
    const mobileStart = CSS.indexOf("@media (max-width: 720px)");
    expect(mobileStart).toBeGreaterThan(-1);
    const mobileBlock = CSS.slice(mobileStart, mobileStart + 700);
    expect(mobileBlock).toContain(".craft-host-frame { min-width: 0; width: 100%; height: 320px; }");
  });

  it("provides WCAG AA (>= 4.5:1) light-theme tokens for .filmcraft-studio-frame", () => {
    const start = CSS.indexOf('.filmcraft-studio-frame[data-theme="light"] {');
    expect(start).toBeGreaterThan(-1);
    const end = CSS.indexOf("}", start);
    const lightBlock = CSS.slice(start, end + 1);
    const text = tokenIn(lightBlock, "text");
    const muted = tokenIn(lightBlock, "muted");
    for (const bgName of ["bg", "bg2", "bg3"]) {
      const bg = tokenIn(lightBlock, bgName);
      expect(contrastRatio(text, bg) as number, `--text on --${bgName}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(muted, bg) as number, `--muted on --${bgName}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
