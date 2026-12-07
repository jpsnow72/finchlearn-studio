import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "../accessibility.js";

/**
 * S35 source pins (issues #572 and #573), node environment like
 * editorContrast.test.ts so import.meta.url stays a file URL.
 */

describe("#572 editor link and danger-zone contrast", () => {
  const CSS = readFileSync(
    fileURLToPath(new URL("../studio.css", import.meta.url)),
    "utf8",
  );
  const rootVar = (name: string) => {
    const m = CSS.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,6})\\s*;`));
    if (!m) throw new Error(`missing --${name}`);
    return m[1]!;
  };
  const ruleBody = (selector: string) => {
    const start = CSS.indexOf(`${selector} {`);
    if (start < 0) throw new Error(`missing rule ${selector}`);
    return CSS.slice(start, CSS.indexOf("}", start));
  };

  it("styles links with an ink that passes AA on the editor background", () => {
    const rule = ruleBody("a");
    const color = rule.match(/color:\s*var\(--([a-z0-9-]+)\)/);
    expect(color, "global link color binding").not.toBeNull();
    const ratio = contrastRatio(rootVar(color![1]), rootVar("bg"));
    expect(ratio).not.toBeNull();
    expect(ratio!).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps the danger-zone button ink at AA on its button surface", () => {
    const rule = ruleBody(".danger-zone button");
    expect(rule).toContain("color: var(--danger)");
    const ratio = contrastRatio(rootVar("danger"), rootVar("bg3"));
    expect(ratio).not.toBeNull();
    expect(ratio!).toBeGreaterThanOrEqual(4.5);
  });
});

describe("#573 finch-render accepts the devstudio origin", () => {
  it("allows the devstudio origin in the render service CORS set", () => {
    const server = readFileSync(
      fileURLToPath(
        new URL("../../../../services/render/server.mjs", import.meta.url),
      ),
      "utf8",
    );
    expect(server).toContain('"https://devstudio.finchlearn.com"');
    expect(server).toContain('"https://studio.finchlearn.com"');
  });
});
