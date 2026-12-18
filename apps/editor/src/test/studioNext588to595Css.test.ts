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

describe("FinchVideo frame group CSS pins", () => {
  it("#591 muted text tokens clear 4.5:1 on the surfaces they sit on", () => {
    const rootBlock = CSS.slice(0, CSS.indexOf("/* FilmCraft studio-next"));
    const muted = tokenIn(rootBlock, "muted");
    for (const bgName of ["bg", "bg2", "bg3"]) {
      const ratio = contrastRatio(muted, tokenIn(rootBlock, bgName));
      expect(ratio, `--muted on --${bgName}`).not.toBeNull();
      expect(ratio as number).toBeGreaterThanOrEqual(4.5);
    }
    const fcDark = CSS.slice(
      CSS.indexOf(".fc-adv-root {"),
      CSS.indexOf('.fc-adv-root[data-theme="light"]'),
    );
    const fcMuted = tokenIn(fcDark, "fc-muted");
    for (const surface of ["fc-surface-1", "fc-surface-2", "fc-bar"]) {
      const ratio = contrastRatio(fcMuted, tokenIn(fcDark, surface));
      expect(ratio, `--fc-muted on --${surface}`).not.toBeNull();
      expect(ratio as number).toBeGreaterThanOrEqual(4.5);
    }
    const fcLight = CSS.slice(CSS.indexOf('.fc-adv-root[data-theme="light"]'));
    const lightMuted = tokenIn(fcLight, "fc-muted");
    for (const surface of ["fc-surface-1", "fc-rail-bg"]) {
      const ratio = contrastRatio(lightMuted, tokenIn(fcLight, surface));
      expect(ratio, `light --fc-muted on --${surface}`).not.toBeNull();
      expect(ratio as number).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("#592 narrow screens stack the workspace and show the wider-screen note", () => {
    expect(CSS).toContain(".filmcraft-narrow-note { display: none; }");
    const start = CSS.indexOf("@media (max-width: 720px)");
    expect(start).toBeGreaterThan(-1);
    const block = CSS.slice(start, start + 700);
    expect(block).toContain(".filmcraft-narrow-note { display: block; }");
    expect(block).toContain(".filmcraft-frame-main { flex-direction: column;");
    expect(block).toContain(".filmcraft-frame-center { min-width: 0;");
  });

  it("#594 clip labels and rail item names ellipsize instead of cutting mid word", () => {
    expect(CSS).toContain(".nle-clip-label { overflow: hidden; text-overflow: ellipsis;");
    expect(CSS).toContain(
      ".finch-media-card-name { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
    );
  });
});
