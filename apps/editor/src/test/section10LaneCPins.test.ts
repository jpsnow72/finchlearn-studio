import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Section 10 Lane C stylesheet and source pins (issues #515, #518,
 * #521, #522). jsdom has no layout engine, so the grid conversion,
 * contrast, and label rules are pinned against the shipped files;
 * behavior tests live in section10LaneC.test.tsx.
 */
const CSS = readFileSync(
  fileURLToPath(new URL("../studio.css", import.meta.url)),
  "utf8",
);
const APP = readFileSync(
  fileURLToPath(new URL("../App.tsx", import.meta.url)),
  "utf8",
);
const TOPBAR = readFileSync(
  fileURLToPath(new URL("../components/TopBar.tsx", import.meta.url)),
  "utf8",
);

describe("section 10 lane C: workspace strips (#515, #522)", () => {
  it("converts card strips to a responsive grid at and below 1024px", () => {
    const start = CSS.indexOf("@media (max-width: 1024px)");
    expect(start).toBeGreaterThan(-1);
    const block = CSS.slice(start, start + 500);
    expect(block).toContain(".shell-cards { display: grid;");
    expect(block).toContain("overflow-x: visible;");
    expect(block).toContain(".shell-card { min-width: 0; max-width: none; }");
  });

  it("keeps card metadata text at AA on the white card", () => {
    expect(CSS).toContain(".shell-card .shell-empty { color: #52525b; }");
  });

  it("softens card elevation and adds snap alignment (#521)", () => {
    expect(CSS).toContain("box-shadow: 0 1px 3px rgba(16, 24, 40, 0.08); scroll-snap-align: start;");
    expect(CSS).toContain(".shell-card-thumb {");
  });
});

describe("section 10 lane C: category labels and shortcut help (#518)", () => {
  it("gives every rail category a visible text label", () => {
    for (const label of ["Characters", "Media", "Templates", "Script", "Captions", "Rigging"]) {
      expect(APP).toContain(`<span className="rail-label">${label}</span>`);
    }
    expect(CSS).toContain(".rail-label { font-size: 10px;");
  });

  it("exposes a keyboard shortcut help toggle in the top bar", () => {
    expect(TOPBAR).toContain('aria-controls="shortcuts-help"');
    expect(TOPBAR).toContain("Keyboard shortcuts");
    expect(TOPBAR).toContain("J and L: shuttle playback backward and forward. K: pause.");
  });
});
