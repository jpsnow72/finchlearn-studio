// @vitest-environment jsdom
import { expect, it } from "vitest";
import { svgGroupInner } from "../../../../packages/characters/src/CustomCharacterFigure";

it("reconstructs only allowed template geometry", () => {
  const svg = '<svg><g id="head"><circle r="5" onclick="bad()" fill="url(bad)"/><script>bad()</script><foreignObject/><path d="M0 0" fill="#abc"/></g></svg>';
  expect(svgGroupInner(svg, "head")).toBe('<circle r="5"></circle><path d="M0 0" fill="#abc"></path>');
  expect(svgGroupInner(svg, ".*")).toBeNull();
});
