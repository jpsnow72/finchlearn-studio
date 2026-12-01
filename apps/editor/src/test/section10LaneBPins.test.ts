import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Section 10 Lane B stylesheet pins (issues #516, #519). jsdom has no
 * layout engine, so hit bounds and state styling are pinned against
 * the shipped stylesheet; the behavior tests live in
 * section10LaneB.test.tsx.
 */
const CSS = readFileSync(
  fileURLToPath(new URL("../studio.css", import.meta.url)),
  "utf8",
);

describe("section 10 lane B: target sizes (#516)", () => {
  it("gives scene actions at least 24x24 CSS px hit bounds", () => {
    expect(CSS).toContain(
      ".scene-actions button { padding: 6px 8px; min-width: 36px; min-height: 36px; }",
    );
    expect(CSS).toContain("min-height: 44px; display: flex;");
    expect(CSS).toContain(".scene-seam select { width: 88px; padding: 4px; min-height: 36px; }");
  });

  it("widens trim handle hit bounds while keeping the 8px visible bar", () => {
    expect(CSS).toContain("width: 16px; min-height: 24px;");
    expect(CSS).toContain(".timeline-trim-handle::after");
    expect(CSS).toContain("max-width: 110px; min-height: 24px;");
  });

  it("marks the selected clip with outline and bold label, not color alone (#519)", () => {
    expect(CSS).toContain(".timeline-clip.selected .timeline-clip-label { font-weight: 700; }");
    expect(CSS).toContain("outline: 2px solid var(--accent); outline-offset: -2px;");
  });
});
