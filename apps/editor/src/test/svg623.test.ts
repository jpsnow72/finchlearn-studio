// @vitest-environment jsdom
import { expect, it } from "vitest";
import { svgGroupInner } from "../../../../packages/characters/src/CustomCharacterFigure";

it("reconstructs only allowed template geometry", () => {
  const svg = '<svg><g id="head"><circle r="5" onclick="bad()" fill="url(bad)"/><script>bad()</script><foreignObject/><path d="M0 0" fill="#abc"/></g></svg>';
  expect(svgGroupInner(svg, "head")).toBe('<circle r="5"></circle><path d="M0 0" fill="#abc"></path>');
  expect(svgGroupInner(svg, ".*")).toBeNull();
});

it("rejects a group with more than the element bound", () => {
  const circles = Array.from({ length: 5000 }, () => '<circle r="5"/>').join("");
  const svg = `<svg><g id="head">${circles}</g></svg>`;
  expect(svgGroupInner(svg, "head")).toBeNull();
});

it("keeps a group at the element bound", () => {
  const circles = Array.from({ length: 4096 }, () => '<circle r="5"/>').join("");
  const svg = `<svg><g id="head">${circles}</g></svg>`;
  expect(svgGroupInner(svg, "head")).toContain("<circle");
});

it("drops attribute values past the length bound instead of copying them", () => {
  const long = "M" + "0 ".repeat(20000);
  const svg = `<svg><g id="head"><path d="${long}"/></g></svg>`;
  expect(svgGroupInner(svg, "head")).toBe("<path></path>");
});

it("rejects input past the total size bound", () => {
  const svg = `<svg><g id="head"><!--${"x".repeat(2000001)}--><circle r="5"/></g></svg>`;
  expect(svgGroupInner(svg, "head")).toBeNull();
});
