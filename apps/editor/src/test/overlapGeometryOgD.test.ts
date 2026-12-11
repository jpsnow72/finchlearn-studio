import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * OG-D Studio scene editor CSS regression pins (lane agy-overlap-studio).
 *
 * jsdom has no layout engine, so these pins lock the stylesheet rules
 * that resolve the surviving OG-D geometry and spacing defects.
 */
const CSS = readFileSync(
  fileURLToPath(new URL("../studio.css", import.meta.url)),
  "utf8",
);

describe("OG-D #120: right panel pos-grid and desktop timeline-controls containment", () => {
  const desktop = CSS.slice(0, CSS.lastIndexOf("@media (max-width: 820px)"));

  it("constrains .pos-grid tracks and inputs inside .studio-right so Y/W/H cannot clip", () => {
    expect(desktop).toContain(
      ".pos-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin-bottom: 8px; }",
    );
    expect(desktop).toContain(".pos-grid .field { min-width: 0; }");
    expect(desktop).toContain(".pos-grid input { width: 100%; min-width: 0; }");
  });

  it("wraps .timeline-controls at desktop widths so playhead controls cannot spill into .studio-right", () => {
    expect(desktop).toContain(
      ".timeline-controls { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }",
    );
    expect(desktop).toContain(
      '.timeline-controls input[type="range"] { flex: 1 1 120px; min-width: 0; }',
    );
  });
});

describe("OG-D #494: topbar padding on the 4px spacing scale", () => {
  it("uses 12px 16px padding on .topbar instead of off-scale 10px", () => {
    expect(CSS).toContain("padding: 12px 16px;");
    expect(CSS).not.toMatch(/\.topbar\s*\{[^}]*padding:\s*10px\s+16px/);
  });
});

describe("OG-D #495: timeline padding on the 4px spacing scale", () => {
  it("uses 12px padding on .timeline instead of off-scale 10px 12px", () => {
    expect(CSS).toContain("border-radius: var(--radius); padding: 12px;");
    expect(CSS).not.toMatch(/\.timeline\s*\{[^}]*padding:\s*10px\s+12px/);
  });
});

describe("OG-D #496: cue-points padding on the 4px spacing scale", () => {
  it("uses 12px top padding on .cue-points instead of off-scale 10px", () => {
    expect(CSS).toContain(
      ".cue-points { margin-top: 12px; border-top: 1px solid var(--line); padding-top: 12px; }",
    );
  });
});

describe("OG-D #506: scene-actions interactive target spacing", () => {
  it("separates .scene-actions buttons by 8px instead of 4px", () => {
    expect(CSS).toContain(
      ".scene-actions { display: flex; flex-wrap: wrap; gap: 8px; padding: 0 8px 8px; }",
    );
  });
});
