import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "../accessibility";

/**
 * Placeholder contrast pins for issue #610.
 *
 * The browser default placeholder color #757575 on --bg2 (#1c1f28)
 * measured 3.57:1 in the legacy Studio rigging wizard, below the
 * 4.5:1 floor. Placeholder rules must bind to existing tokens that
 * clear 4.5:1 on the direct input backgrounds in every theme.
 */
const CSS = readFileSync(
  fileURLToPath(new URL("../studio.css", import.meta.url)),
  "utf8",
);

const rootBlock = CSS.slice(0, CSS.indexOf("/* FilmCraft studio-next"));
const frameLightBlock = CSS.slice(
  CSS.indexOf('.filmcraft-studio-frame[data-theme="light"] {'),
  CSS.indexOf("}", CSS.indexOf('.filmcraft-studio-frame[data-theme="light"] {')),
);
const fcDarkBlock = CSS.slice(
  CSS.indexOf(".fc-adv-root {"),
  CSS.indexOf('.fc-adv-root[data-theme="light"] {'),
);
const fcLightBlock = CSS.slice(
  CSS.indexOf('.fc-adv-root[data-theme="light"] {'),
  CSS.indexOf("/* Focus ring standard"),
);

function tokenIn(block: string, name: string): string {
  const m = block.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,6})\\s*;`));
  if (!m) throw new Error(`Missing token --${name}`);
  return m[1] as string;
}

function ruleAt(selector: string): string {
  const start = CSS.indexOf(selector);
  if (start < 0) throw new Error(`Missing rule starting ${selector}`);
  const open = CSS.indexOf("{", start);
  const close = CSS.indexOf("}", open);
  return CSS.slice(start, close);
}

function expectTokenOnlyPlaceholder(selector: string, token: string): void {
  const rule = ruleAt(selector);
  expect(rule).toContain(`color: var(--${token});`);
  expect(rule).not.toMatch(/#[0-9a-fA-F]{3,6}/);
  expect(rule).not.toMatch(/opacity\s*:\s*0?\.\d/);
}

function expectClear(fg: string, bg: string, label: string): void {
  const ratio = contrastRatio(fg, bg);
  expect(ratio, label).not.toBeNull();
  expect(ratio as number, label).toBeGreaterThanOrEqual(4.5);
}

describe("Studio #610: input placeholders clear 4.5:1 in legacy Studio and studio-next", () => {
  it("replaces the 3.57:1 browser default with --muted on the legacy input background", () => {
    const inputRule = ruleAt("input, select, textarea {");
    expect(inputRule).toContain("background: var(--bg2);");
    const muted = tokenIn(rootBlock, "muted");
    const bg2 = tokenIn(rootBlock, "bg2");
    expect(contrastRatio("#757575", bg2) as number).toBeLessThan(4.5);
    expect(contrastRatio(muted, bg2) as number).toBeCloseTo(6.32, 2);
    expectClear(muted, bg2, "--muted on --bg2");
  });

  it("defines scoped input/textarea/select placeholder rules for legacy Studio and shell", () => {
    for (const scope of [".studio", ".shell"]) {
      expect(CSS).toContain(`${scope} input::placeholder`);
      expect(CSS).toContain(`${scope} textarea::placeholder`);
      expect(CSS).toContain(`${scope} select::placeholder`);
      expectTokenOnlyPlaceholder(`${scope} input::placeholder`, "muted");
    }
  });

  it("studio-next Simple placeholders use --muted and clear 4.5:1 in both themes", () => {
    expect(CSS).toContain(".filmcraft-studio-frame input::placeholder,");
    expect(CSS).toContain(".filmcraft-studio-frame textarea::placeholder,");
    expect(CSS).toContain(".filmcraft-studio-frame select::placeholder {");
    expectTokenOnlyPlaceholder(".filmcraft-studio-frame input::placeholder", "muted");

    const darkMuted = tokenIn(rootBlock, "muted");
    const darkBg2 = tokenIn(rootBlock, "bg2");
    const lightMuted = tokenIn(frameLightBlock, "muted");
    const lightBg2 = tokenIn(frameLightBlock, "bg2");
    expect(ruleAt(".filmcraft-project-title-input")).toContain("background: var(--bg2);");
    expectClear(darkMuted, darkBg2, "dark --muted on --bg2");
    expectClear(lightMuted, lightBg2, "light --muted on --bg2");
  });

  it("studio-next Advanced placeholders use --fc-muted and clear 4.5:1 on all input surfaces in both themes", () => {
    expect(CSS).toContain(".fc-adv-root input::placeholder,");
    expect(CSS).toContain(".fc-adv-root textarea::placeholder,");
    expect(CSS).toContain(".fc-adv-root select::placeholder {");
    expectTokenOnlyPlaceholder(".fc-adv-root input::placeholder", "fc-muted");

    expect(ruleAt(".fc-project-title-input")).toContain("background: var(--fc-surface-2);");
    expect(ruleAt(".fc-search-box {")).toContain("background: var(--fc-surface-2);");
    expect(ruleAt(".fc-rail-text-input {")).toContain("background: var(--fc-surface-1);");
    expect(ruleAt(".fc-field-chip {")).toContain("background: var(--fc-surface-1);");

    for (const [name, block] of [["dark", fcDarkBlock], ["light", fcLightBlock]] as const) {
      const muted = tokenIn(block, "fc-muted");
      for (const surface of ["fc-surface-1", "fc-surface-2", "fc-surface-3"]) {
        expectClear(muted, tokenIn(block, surface), `${name} --fc-muted on --${surface}`);
      }
    }
  });
});
