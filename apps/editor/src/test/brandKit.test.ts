import { describe, expect, it } from "vitest";
import type { VideoProject } from "@finch-studio/core";
import {
  applyBrandKitToProject,
  DEFAULT_BRAND_KIT,
  getProjectBrandKit,
  setProjectBrandKit,
} from "../brandKit";

function makeProject(): VideoProject {
  return {
    id: "p1",
    name: "Brand Demo",
    scenes: [
      {
        id: "s1",
        name: "Scene 1",
        durationMs: 5000,
        objects: [
          {
            id: "t1",
            type: "text",
            text: "Heading",
            x: 100,
            y: 100,
            fontSize: 32,
          } as unknown as VideoProject["scenes"][number]["objects"][number],
          {
            id: "sh1",
            type: "shape",
            shape: "rect",
            x: 200,
            y: 200,
            width: 100,
            height: 100,
          } as unknown as VideoProject["scenes"][number]["objects"][number],
        ],
      },
    ],
  };
}

describe("brandKit (#37)", () => {
  it("stores and reads brand kit additively on project extensions", () => {
    const p0 = makeProject();
    expect(getProjectBrandKit(p0)).toEqual(DEFAULT_BRAND_KIT);

    const p1 = setProjectBrandKit(p0, {
      ...DEFAULT_BRAND_KIT,
      logoUrl: "u/org/logo.png",
      primaryColor: "#111111",
    });
    expect(getProjectBrandKit(p1).logoUrl).toBe("u/org/logo.png");
    expect(getProjectBrandKit(p1).primaryColor).toBe("#111111");
  });

  it("applies fonts and colours across text and shape objects", () => {
    const p0 = makeProject();
    const p1 = applyBrandKitToProject(p0, {
      ...DEFAULT_BRAND_KIT,
      primaryColor: "#222222",
      accentColor: "#ff0000",
      headingFont: "Georgia, serif",
    });

    const objs = p1.scenes[0].objects as unknown as Record<string, unknown>[];
    expect(objs[0].fontFamily).toBe("Georgia, serif");
    expect(objs[0].color).toBe("#222222");
    expect(objs[1].fill).toBe("#ff0000");
  });
});
