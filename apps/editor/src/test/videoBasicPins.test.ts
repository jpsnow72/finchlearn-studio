/**
 * FinchVideo Basic cycle-1 CSS and source pins (issues #552, #554,
 * #560, #561). Node environment: these read the shipped stylesheet and
 * sources, like layoutResponsive.test.ts.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(
  fileURLToPath(new URL("../studio.css", import.meta.url)),
  "utf8",
);
const APP = readFileSync(
  fileURLToPath(new URL("../App.tsx", import.meta.url)),
  "utf8",
);
const CAPTIONS = readFileSync(
  fileURLToPath(new URL("../components/CaptionsPanel.tsx", import.meta.url)),
  "utf8",
);

function narrowBlock(): string {
  return CSS.slice(CSS.lastIndexOf("@media (max-width: 820px)"));
}

describe("narrow viewport rules (#552, #554)", () => {
  it("wraps scene cards at narrow widths so none paints past the edge", () => {
    const block = narrowBlock();
    expect(block).toContain(".scene-list { flex-wrap: wrap;");
    expect(block).toContain(".scene-item { flex: 1 1 150px; max-width: 100%; }");
  });

  it("gives open rail buttons a real target height at narrow widths", () => {
    expect(narrowBlock()).toContain(
      ".studio-rail button { flex: none; width: 64px; min-height: 44px; }",
    );
  });

  it("does not render the rail or flyout while panels are collapsed on mobile", () => {
    expect(APP).toContain("const showPanels = !narrowViewport || panelsOpen;");
    expect(APP).toContain("{showPanels && flyout && (");
  });
});

describe("rail Add Text button (#561, #584, #587)", () => {
  it("adds a text object from the rail in one click and keeps visible label in accessible name", () => {
    expect(APP).toContain(
      'onClick={() => addObject(makeStudioText())} title="Add text to scene"><span aria-hidden="true">T</span><span className="rail-label">Add Text</span></button>',
    );
    expect(APP).not.toContain('aria-label="Add text to scene"');
  });
});

describe("captions guidance (#560)", () => {
  it("ends the import guidance with a complete sentence", () => {
    expect(CAPTIONS).toContain("To bring in a transcript, paste it");
    expect(CAPTIONS).toContain("through Dialogue or Script import.");
    expect(CAPTIONS).not.toContain("goes in through Dialogue");
  });
});
