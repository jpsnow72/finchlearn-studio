import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "../accessibility";

const CSS = readFileSync(
  fileURLToPath(new URL("../studio.css", import.meta.url)),
  "utf8",
);

const NLE_PANELS = readFileSync(
  fileURLToPath(new URL("../components/NlePanels.tsx", import.meta.url)),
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

describe("Studio #611: Simple transport Seek label aligns vertically with Play and scrubber", () => {
  it("styles .nle-transport label as centered inline-flex", () => {
    const body = blockBody(".nle-transport label");
    expect(body).toContain("display: inline-flex");
    expect(body).toContain("align-items: center");
  });
});

describe("Studio #612: Simple empty timeline lanes fill full panel width", () => {
  it("uses minWidth + 100% width on .nle-timeline-inner instead of fixed widthPx", () => {
    expect(NLE_PANELS).toContain('className="nle-timeline-inner"');
    expect(NLE_PANELS).toContain('style={{ minWidth: widthPx, width: "100%" }}');
    expect(NLE_PANELS).not.toContain("style={{ width: widthPx }}");
  });
});

describe("Studio #613: Advanced playhead badge clears ruler tick labels", () => {
  it("separates .fc-ruler-tick (top band) and .fc-playhead-badge (bottom band) inside 40px ruler", () => {
    const rulerRow = blockBody(".fc-timeline-ruler-row");
    expect(rulerRow).toContain("height: 40px");

    const tick = blockBody(".fc-ruler-tick");
    expect(tick).toContain("padding-top: 3px");

    const badge = blockBody(".fc-playhead-badge");
    expect(badge).toContain("bottom: 2px");
    expect(badge).not.toContain("top: 6px");
  });
});

describe("Studio #614: Advanced Light disabled secondary buttons use theme tokens and >= 4.5:1 contrast", () => {
  it("maps legacy --bg3/--line/--muted inside .fc-adv-root to --fc-* tokens", () => {
    expect(fcDark).toContain("--bg3: var(--fc-surface-2)");
    expect(fcDark).toContain("--line: var(--fc-border)");
    expect(fcDark).toContain("--muted: var(--fc-muted)");
  });

  it("scopes .fc-adv-root disabled buttons to Advanced surface and ink tokens with no hardcoded hex", () => {
    const start = CSS.indexOf(".fc-adv-root button:disabled,");
    expect(start).toBeGreaterThan(-1);
    const body = CSS.slice(CSS.indexOf("{", start) + 1, CSS.indexOf("}", start));
    expect(body).toContain("opacity: 1");
    expect(body).toContain("background: var(--fc-surface-2)");
    expect(body).toContain("border-color: var(--fc-border)");
    expect(body).toContain("color: var(--fc-muted)");
    expect(body).not.toMatch(/#[0-9a-fA-F]{3,6}/);
  });

  it("clears 4.5:1 contrast for all Advanced disabled button surfaces in both dark and light modes", () => {
    for (const blk of [fcDark, fcLight]) {
      for (const surface of ["fc-surface-2", "fc-surface-1"]) {
        const ratio = contrastRatio(tokenIn(blk, "fc-muted"), tokenIn(blk, surface));
        expect(ratio, `--fc-muted on --${surface}`).not.toBeNull();
        expect(ratio as number).toBeGreaterThanOrEqual(4.5);
      }
      const pillRatio = contrastRatio(
        tokenIn(blk, "fc-pill-text"),
        tokenIn(blk, "fc-pill-bg"),
      );
      expect(pillRatio, "--fc-pill-text on --fc-pill-bg").not.toBeNull();
      expect(pillRatio as number).toBeGreaterThanOrEqual(4.5);
    }
  });
});
