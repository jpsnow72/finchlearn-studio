import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Section 10 Lane A pins (issues #512, #513, #517, #520, #514, and the
 * #448 defect family).
 *
 * jsdom has no layout engine, so these pins read the shipped stylesheet
 * and the App source and lock the layout rules the Section 10 design
 * decisions require: at 375px the editor stacks in normal flow with no
 * overlapping layers (scene strip as a horizontal scroller above the
 * canvas, category toolbar behind one labeled toggle, asset drawer as
 * an in-flow sheet), and at 1024px the inspector reflows in layout as
 * a full-width row under the timeline instead of painting over it.
 */
const CSS = readFileSync(
  fileURLToPath(new URL("../studio.css", import.meta.url)),
  "utf8",
);
const APP = readFileSync(
  fileURLToPath(new URL("../App.tsx", import.meta.url)),
  "utf8",
);

function narrowBlock(): string {
  return CSS.slice(CSS.lastIndexOf("@media (max-width: 820px)"));
}

describe("section 10 lane A: mobile editor stacking (#512, #517)", () => {
  it("puts the category toolbar and flyout behind one labeled toggle at 375px", () => {
    expect(APP).toContain('className="studio-panels-toggle"');
    expect(APP).toContain("Editor panels");
    expect(APP).toContain("aria-expanded={panelsOpen}");
    const block = narrowBlock();
    expect(block).toContain(".studio-panels-toggle { display: block;");
    expect(block).toContain(
      ".studio-main:not(.panels-open) .studio-rail, .studio-main:not(.panels-open) .studio-flyout { display: none; }",
    );
    expect(CSS).toContain(".studio-panels-toggle { display: none; }");
  });

  it("keeps the scene strip a horizontal scroller in flow at 375px", () => {
    const block = narrowBlock();
    expect(block).toContain(".scene-list { flex-wrap: nowrap; overflow-x: auto;");
    expect(block).toContain("scroll-snap-type: x proximity;");
    expect(block).toContain(".scene-item { flex: 0 0 190px; scroll-snap-align: start; }");
  });

  it("keeps the flyout a displacing in-flow sheet, not an overlay, at 375px", () => {
    const block = narrowBlock();
    expect(block).toContain(".studio-flyout { max-height: 50vh; overflow-y: auto; }");
    expect(block).not.toContain("position: absolute");
    expect(block).not.toContain("position: fixed");
  });
});

describe("section 10 lane A: tablet inspector reflow (#513, #520, #448 family)", () => {
  it("reflows the inspector as a full-width row under the timeline at 1024px", () => {
    const start = CSS.indexOf("@media (max-width: 1180px) and (min-width: 821px)");
    expect(start).toBeGreaterThan(-1);
    const block = CSS.slice(start, CSS.indexOf("/* Narrow viewports", start));
    expect(block).toContain(".studio-main { flex-wrap: wrap; overflow-y: auto; }");
    expect(block).toContain("order: 3; flex: 1 1 100%; width: auto;");
    expect(block).not.toContain("position: absolute");
    expect(block).not.toContain("position: fixed");
  });

  it("never layers the inspector over timeline controls with z-index", () => {
    const start = CSS.indexOf("@media (max-width: 1180px) and (min-width: 821px)");
    const block = CSS.slice(start, CSS.indexOf("/* Narrow viewports", start));
    expect(block).not.toContain("z-index");
  });
});

describe("section 10 lane A: cue hint text (#514)", () => {
  it("wraps the cue type hint instead of clipping it on one nowrap line", () => {
    expect(CSS).toContain(
      ".cue-points-head .tl-time { white-space: normal; overflow-wrap: break-word; flex: 1 1 220px; min-width: 0; }",
    );
  });
});
