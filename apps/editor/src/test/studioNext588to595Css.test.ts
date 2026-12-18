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

describe("#607 disabled zoom + transport buttons hold 4.5:1", () => {
  const rootBlock = CSS.slice(0, CSS.indexOf("/* FilmCraft studio-next"));
  const lightFrame = CSS.slice(
    CSS.indexOf('.filmcraft-studio-frame[data-theme="light"] {'),
    CSS.indexOf("a { color: var(--accent); }"),
  );
  const fcDark = CSS.slice(
    CSS.indexOf(".fc-adv-root {"),
    CSS.indexOf('.fc-adv-root[data-theme="light"]'),
  );
  const fcLight = CSS.slice(CSS.indexOf('.fc-adv-root[data-theme="light"]'));

  it("disabled rules no longer dim with opacity", () => {
    expect(CSS).not.toMatch(/:disabled\s*\{[^}]*opacity:\s*0\.45/);
  });

  it("global button:disabled uses --muted on --bg3 (dark + light)", () => {
    expect(CSS).toMatch(/button:disabled,[^{]*\{[^}]*opacity:\s*1;[^}]*color:\s*var\(--muted\);[^}]*background:\s*var\(--bg3\)/);
    expect(contrastRatio(tokenIn(rootBlock, "muted"), tokenIn(rootBlock, "bg3")) as number).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(tokenIn(lightFrame, "muted"), tokenIn(lightFrame, "bg3")) as number).toBeGreaterThanOrEqual(4.5);
  });

  it(".fc-zoom-btn:disabled uses --fc-muted on --fc-surface-1 (dark + light)", () => {
    const m = CSS.match(/\.fc-zoom-btn:disabled\s*\{([^}]*)\}/);
    expect(m).not.toBeNull();
    const body = m![1] as string;
    expect(body).toMatch(/opacity:\s*1;/);
    expect(body).toContain("color: var(--fc-muted)");
    expect(body).toContain("background: var(--fc-surface-1)");
    for (const blk of [fcDark, fcLight]) {
      expect(contrastRatio(tokenIn(blk, "fc-muted"), tokenIn(blk, "fc-surface-1")) as number).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("#607 disabled hover/active cannot override disabled background", () => {
  it("global disabled:hover covers primary/active/seg-active with disabled tokens", () => {
    expect(CSS).toMatch(/button:disabled:hover,\s*button\.primary:disabled:hover,\s*button\.active:disabled:hover,\s*\.seg-active:disabled:hover\s*\{\s*background:\s*var\(--bg3\);\s*color:\s*var\(--muted\);/);
  });

  it("light theme disabled hover rules come after the light primary/active hover rule", () => {
    const hoverAt = CSS.indexOf('[data-theme="light"] button.active:hover { background: #1e40af; }');
    const disAt = CSS.indexOf('[data-theme="light"] button.active:disabled:hover');
    expect(hoverAt).toBeGreaterThan(-1);
    expect(disAt).toBeGreaterThan(hoverAt);
    expect(CSS).toMatch(/\[data-theme="light"\] button\.primary:disabled:hover,[^{]*\{\s*background:\s*var\(--bg3\);\s*color:\s*var\(--muted\);/);
  });

  it(".fc-zoom-btn:disabled:hover/:active keep the disabled surface token", () => {
    const m = CSS.match(/button\.fc-zoom-btn\.fc-zoom-btn:disabled:hover,\s*button\.fc-zoom-btn\.fc-zoom-btn:disabled:active\s*\{([^}]*)\}/);
    expect(m).not.toBeNull();
    expect(m![1]).toContain("background: var(--fc-surface-1)");
    expect(m![1]).toContain("color: var(--fc-muted)");
    expect(m![1].replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/#[0-9a-fA-F]{3,6}/);
  });

  it("zoom disabled hover rule is at least as specific as the light frame disabled:hover and comes later", () => {
    expect(CSS.indexOf("button.fc-zoom-btn.fc-zoom-btn:disabled:hover")).toBeGreaterThan(
      CSS.indexOf('[data-theme="light"] button:disabled:hover'),
    );
  });
});
