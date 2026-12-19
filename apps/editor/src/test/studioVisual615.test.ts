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

function blockBodyIn(source: string, selector: string): string {
  const start = source.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`Missing rule ${selector}`);
  const open = source.indexOf("{", start);
  const close = source.indexOf("}", open);
  return source.slice(open + 1, close);
}

const mobileStart = CSS.lastIndexOf("@media (max-width: 720px) {");
const mobileSection = CSS.slice(
  mobileStart,
  CSS.indexOf("@media (max-width: 1180px)", mobileStart),
);

const fcDark = CSS.slice(
  CSS.indexOf(".fc-adv-root {"),
  CSS.indexOf('.fc-adv-root[data-theme="light"]'),
);
const fcLight = CSS.slice(CSS.indexOf('.fc-adv-root[data-theme="light"]'));

describe("Studio #615: FinchVideo Advanced 390px keeps workspace drawer toggle on the single icon rail row", () => {
  it("keeps desktop .fc-icon-rail vertical at 72px with no regression at wider widths", () => {
    const desktopRail = blockBodyIn(CSS.slice(0, mobileStart), ".fc-icon-rail");
    expect(desktopRail).toContain("width: 72px");
    expect(desktopRail).toContain("flex-direction: column");

    const desktopToggle = blockBodyIn(CSS.slice(0, mobileStart), ".fc-icon-rail-toggle");
    expect(desktopToggle).toContain("margin-top: auto");
  });

  it("keeps .fc-icon-rail single-row and shrinks category buttons to fit alongside the toggle at <= 720px", () => {
    const rail = blockBodyIn(mobileSection, ".fc-icon-rail");
    expect(rail).toContain("flex-direction: row");
    expect(rail).toContain("flex-wrap: nowrap");
    expect(rail).toContain("align-items: center");

    const btn = blockBodyIn(mobileSection, ".fc-icon-rail-btn");
    expect(btn).toContain("flex: 1 1 0");
    expect(btn).toContain("min-width: 0");
    expect(btn).toContain("width: auto");

    const toggle = blockBodyIn(mobileSection, ".fc-icon-rail-toggle");
    expect(toggle).toContain("margin-top: 0");
    expect(toggle).toContain("margin-left: auto");
    expect(toggle).not.toContain("display: none");
    expect(toggle).toContain("flex: 0 0 44px");
    expect(toggle).toContain("width: 44px");
    expect(toggle).toContain("height: 44px");
  });

  it("maintains >= 4.5:1 contrast for the icon rail toggle in dark and light themes", () => {
    for (const blk of [fcDark, fcLight]) {
      for (const surface of ["fc-surface-2", "fc-rail-bg"]) {
        const ratio = contrastRatio(tokenIn(blk, "fc-muted"), tokenIn(blk, surface));
        expect(ratio, `--fc-muted on --${surface}`).not.toBeNull();
        expect(ratio as number).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
