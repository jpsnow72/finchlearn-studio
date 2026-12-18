import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "../accessibility";

const CSS = readFileSync(
  fileURLToPath(new URL("../studio.css", import.meta.url)),
  "utf8",
);

function tokenIn(block: string, name: string): string {
  const m = block.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,6})\\s*;`));
  if (!m) throw new Error(`Missing token --${name}`);
  return m[1] as string;
}

function blockBody(selector: string): string {
  const start = CSS.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`Missing rule ${selector}`);
  const open = CSS.indexOf("{", start);
  const close = CSS.indexOf("}", open);
  return CSS.slice(open + 1, close);
}

const fcDark = CSS.slice(
  CSS.indexOf(".fc-adv-root {"),
  CSS.indexOf('.fc-adv-root[data-theme="light"]'),
);
const fcLight = CSS.slice(CSS.indexOf('.fc-adv-root[data-theme="light"]'));

describe("Studio #609: Advanced enabled hover ink resolves against theme surface tokens", () => {
  it("global button:hover resolves through a token, never a hardcoded hex", () => {
    const m = CSS.match(/\nbutton:hover\s*\{([^}]*)\}/);
    expect(m).not.toBeNull();
    expect(m![1]).toContain("background: var(--btn-hover)");
    expect(m![1]).not.toMatch(/#[0-9a-fA-F]{3,6}/);
  });

  it("Advanced root defines --btn-hover from --fc-surface-3 in both themes", () => {
    expect(fcDark).toContain("--btn-hover: var(--fc-surface-3)");
    expect(fcLight).toContain("--btn-hover: var(--fc-surface-3)");
  });

  it("hover surface --fc-surface-3 clears 4.5:1 against muted and text ink in both themes", () => {
    for (const blk of [fcDark, fcLight]) {
      for (const ink of ["fc-muted", "fc-text"]) {
        const ratio = contrastRatio(tokenIn(blk, ink), tokenIn(blk, "fc-surface-3"));
        expect(ratio, `--${ink} on --fc-surface-3`).not.toBeNull();
        expect(ratio as number).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("Save & Export hover keeps primary surface and on-primary ink (both themes >= 4.5:1)", () => {
    const body = blockBody(".fc-save-export-btn:hover");
    expect(body).toContain("background: var(--fc-primary)");
    expect(body).toContain("color: var(--fc-on-primary)");
    expect(body).not.toMatch(/#[0-9a-fA-F]{3,6}/);
    expect(body).not.toContain("filter");
    for (const blk of [fcDark, fcLight]) {
      const ratio = contrastRatio(tokenIn(blk, "fc-on-primary"), tokenIn(blk, "fc-primary"));
      expect(ratio, `--fc-on-primary on --fc-primary`).not.toBeNull();
      expect(ratio as number).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("Play program monitor hover keeps primary surface and on-primary ink", () => {
    const body = blockBody(".fc-transport-play-btn:hover");
    expect(body).toContain("background: var(--fc-primary)");
    expect(body).toContain("color: var(--fc-on-primary)");
    expect(body).not.toMatch(/#[0-9a-fA-F]{3,6}/);
  });

  it("Auto-Duck switch ON ink uses on-primary and clears 4.5:1 against primary in both themes", () => {
    const body = blockBody(".fc-switch.is-on");
    expect(body).toContain("color: var(--fc-on-primary)");
    for (const blk of [fcDark, fcLight]) {
      const ratio = contrastRatio(tokenIn(blk, "fc-on-primary"), tokenIn(blk, "fc-primary"));
      expect(ratio).not.toBeNull();
      expect(ratio as number).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("switch thumb resolves from a theme token in both states (no hardcoded white)", () => {
    expect(blockBody(".fc-switch-thumb")).toContain("background: var(--fc-text)");
    expect(blockBody(".fc-switch-thumb")).not.toMatch(/#[0-9a-fA-F]{3,6}/);
  });

  it("disabled hover keeps its own surface and ink tokens, never --btn-hover", () => {
    const start = CSS.indexOf("\nbutton:disabled:hover,");
    expect(start).toBeGreaterThan(-1);
    const body = CSS.slice(CSS.indexOf("{", start) + 1, CSS.indexOf("}", start));
    expect(body).toContain("background: var(--bg3)");
    expect(body).toContain("color: var(--muted)");
    expect(body).not.toContain("--btn-hover");
    const rootBlock = CSS.slice(0, CSS.indexOf("/* FilmCraft studio-next"));
    const lightFrame = CSS.slice(
      CSS.indexOf('.filmcraft-studio-frame[data-theme="light"] {'),
      CSS.indexOf("a { color: var(--accent); }"),
    );
    for (const blk of [rootBlock, lightFrame]) {
      const ratio = contrastRatio(tokenIn(blk, "muted"), tokenIn(blk, "bg3"));
      expect(ratio, "disabled --muted on --bg3").not.toBeNull();
      expect(ratio as number).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("Studio #608: Advanced transport buttons keep a 24px target and fit the monitor row", () => {
  it("transport buttons are 24px tall with flex-shrink 0 so they never shrink below target", () => {
    const icon = blockBody(".fc-transport-icon-btn");
    expect(icon).toContain("height: 24px");
    expect(icon).toContain("flex-shrink: 0");
    const play = blockBody(".fc-transport-play-btn");
    expect(play).toContain("height: 24px");
    expect(play).toContain("flex-shrink: 0");
  });

  it("source preview chart is capped so dual monitors fit inside the desktop row clamp", () => {
    const bars = blockBody(".fc-source-bars");
    expect(bars).toContain("height: 52px");
    expect(bars).toContain("margin-top: 8px");
    expect(CSS).toContain(".fc-monitors-inspector-row {\n    max-height: 368px;");
  });

  it("monitor row clamp lifts at tablet widths so dual cards cannot overflow under the timeline", () => {
    const tablet = CSS.slice(CSS.indexOf("@media (max-width: 1180px) {"));
    expect(tablet).toContain(".fc-monitors-inspector-row {\n    flex-wrap: nowrap;\n");
    expect(tablet.slice(0, 900)).toContain("max-height: none;");
  });

  it("transport play hover never swaps its primary surface for the hover token", () => {
    expect(blockBody(".fc-transport-play-btn:hover")).toContain("background: var(--fc-primary)");
  });
});
