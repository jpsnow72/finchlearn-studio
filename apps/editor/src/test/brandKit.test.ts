import { describe, expect, it } from "vitest";
import type { VideoProject } from "@finch-studio/core";
import {
  characterById,
  resolveCharacterDefWithPalette,
} from "@finch-studio/characters";
import {
  applyBrandKitToCharacters,
  applyBrandKitToProject,
  brandKitPalette,
  DEFAULT_BRAND_KIT,
  getAppliedBrandKitId,
  getCharacterPaletteRef,
  getProjectBrandKit,
  setCharacterZoneOverride,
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
    expect(getAppliedBrandKitId(p1)).toBe("default");
  });

  it("applies palette to characters by reference without baking colors, and resolves kit updates", () => {
    const p0: VideoProject = {
      ...makeProject(),
      scenes: [
        {
          id: "s1",
          name: "Scene 1",
          durationMs: 5000,
          objects: [
            {
              id: "c1",
              type: "character",
              characterId: "businesswoman",
              x: 100,
              y: 100,
            } as unknown as VideoProject["scenes"][number]["objects"][number],
          ],
        },
      ],
    };

    const kit1 = {
      ...DEFAULT_BRAND_KIT,
      id: "acme-kit",
      primaryColor: "#112233",
      secondaryColor: "#445566",
      accentColor: "#778899",
    };
    const p1 = applyBrandKitToCharacters(p0, kit1);
    const charObj1 = p1.scenes[0].objects[0];
    expect((charObj1 as unknown as Record<string, unknown>).colors).toBeUndefined();

    const ref = getCharacterPaletteRef(charObj1);
    expect(ref?.kitId).toBe("acme-kit");
    expect(ref?.slotToZone).toEqual({
      primary: "top",
      secondary: "bottom",
      accent: "shoes",
    });

    const maya = characterById("maya");
    const resolved1 = resolveCharacterDefWithPalette(maya, ref, brandKitPalette(getProjectBrandKit(p1)));
    expect(resolved1.topColor).toBe("#112233");
    expect(resolved1.bottomColor).toBe("#445566");
    expect(resolved1.shoeColor).toBe("#778899");

    // Updating the kit's palette updates resolved colors without touching the character
    const p2 = setProjectBrandKit(p1, { ...kit1, primaryColor: "#abcdef" });
    const resolved2 = resolveCharacterDefWithPalette(
      maya,
      getCharacterPaletteRef(p2.scenes[0].objects[0]),
      brandKitPalette(getProjectBrandKit(p2)),
    );
    expect(resolved2.topColor).toBe("#abcdef");
  });

  it("per-zone manual override wins over kit reference", () => {
    const p0: VideoProject = {
      ...makeProject(),
      scenes: [
        {
          id: "s1",
          name: "Scene 1",
          durationMs: 5000,
          objects: [
            {
              id: "c1",
              type: "character",
              characterId: "businesswoman",
              x: 100,
              y: 100,
            } as unknown as VideoProject["scenes"][number]["objects"][number],
          ],
        },
      ],
    };

    const p1 = applyBrandKitToCharacters(p0, {
      ...DEFAULT_BRAND_KIT,
      id: "acme-kit",
      primaryColor: "#112233",
      secondaryColor: "#445566",
    });
    const p2 = setCharacterZoneOverride(p1, "c1", "top", "#ff00ff");
    const resolved = resolveCharacterDefWithPalette(
      characterById("maya"),
      getCharacterPaletteRef(p2.scenes[0].objects[0]),
      brandKitPalette(getProjectBrandKit(p2)),
    );
    expect(resolved.topColor).toBe("#ff00ff");
    expect(resolved.bottomColor).toBe("#445566");
  });

  it("resolves template brandSlots at apply time and records appliedBrandKitId", () => {
    const p0: VideoProject = {
      ...makeProject(),
      scenes: [
        {
          id: "s1",
          name: "Scene 1",
          durationMs: 5000,
          objects: [
            {
              id: "t-slot",
              type: "text",
              text: "Template Title",
              x: 100,
              y: 100,
              fontSize: 18,
              extensions: {
                "x-finch-studio": {
                  brandSlots: {
                    color: "accent",
                    fontFamily: "headingFont",
                  },
                },
              },
            } as unknown as VideoProject["scenes"][number]["objects"][number],
            {
              id: "logo-slot",
              type: "image",
              x: 20,
              y: 20,
              extensions: {
                "x-finch-studio": {
                  brandSlots: {
                    logoUrl: "logo",
                  },
                },
              },
            } as unknown as VideoProject["scenes"][number]["objects"][number],
          ],
        },
      ],
    };

    const p1 = applyBrandKitToProject(p0, {
      ...DEFAULT_BRAND_KIT,
      id: "brand-v2",
      logoUrl: "u/org/brand-logo.png",
      accentColor: "#00aa88",
      headingFont: "Playfair Display, serif",
    });

    expect(getAppliedBrandKitId(p1)).toBe("brand-v2");
    const objs = p1.scenes[0].objects as unknown as Record<string, unknown>[];
    expect(objs[0].color).toBe("#00aa88");
    expect(objs[0].fontFamily).toBe("Playfair Display, serif");
    expect(objs[1].logoUrl).toBe("u/org/brand-logo.png");
  });
});
