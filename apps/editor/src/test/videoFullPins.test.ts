/**
 * FinchVideo Full cycle-1 CSS and source pins (issues #558, #562,
 * #563). Node environment: these read the shipped stylesheet and
 * sources, like videoBasicPins.test.ts.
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
const SHELL = readFileSync(
  fileURLToPath(new URL("../shell.tsx", import.meta.url)),
  "utf8",
);
const SWITCH = readFileSync(
  fileURLToPath(
    new URL("../components/SimpleAdvancedModeSwitch.tsx", import.meta.url),
  ),
  "utf8",
);

function narrowBlock(): string {
  return CSS.slice(CSS.lastIndexOf("@media (max-width: 820px)"));
}

describe("open mobile drawer targets (#558)", () => {
  it("keeps character cards and flyout buttons at real heights at narrow widths", () => {
    const block = narrowBlock();
    expect(block).toContain(".char-card { min-height: 48px; }");
    expect(block).toContain(".studio-flyout button { min-height: 44px; }");
  });
});

describe("Add Text rail button (#562, #584, #587)", () => {
  it("computes the Add Text accessible name from its visible content in the rail", () => {
    expect(APP).toContain(
      'title="Add text to scene"><span aria-hidden="true">T</span><span className="rail-label">Add Text</span></button>',
    );
    expect(APP).not.toContain('aria-label="Add text to scene"');
  });
});

describe("FinchVideo Advanced entry (#563)", () => {
  it("is a visible link in the editor and on the hub", () => {
    expect(APP).toContain('className="studio-advanced-link" href="/studio-next"');
    expect(APP).toContain("FinchVideo Advanced");
    expect(SHELL).toContain('href="/studio-next"');
    expect(SHELL).toContain("FinchVideo Advanced");
  });

  it("names the Advanced mode switch with the FinchVideo name", () => {
    expect(SWITCH).toContain("Open in Advanced (FinchVideo NLE)");
    expect(SWITCH).toContain("FinchVideo Advanced NLE");
  });
});
