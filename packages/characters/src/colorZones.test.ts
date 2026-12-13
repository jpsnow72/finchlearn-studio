import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CHARACTER_ZONES,
  DEFAULT_PALETTE_SLOT_TO_ZONE,
  getCharacterZoneColors,
  resolveCharacterDefWithPalette,
  type BrandPaletteColors,
  type CharacterPaletteReference,
} from "./colorZones.js";
import { characterById } from "./defs.js";
import { RiggedCharacter } from "./RiggedCharacter.js";

describe("character color zones & palette reference (#37)", () => {
  it("derives zones from rig def and exposes current color per zone", () => {
    const maya = characterById("maya");
    const zones = getCharacterZoneColors(maya);
    expect(zones).toEqual({
      top: maya.topColor,
      bottom: maya.bottomColor,
      shoes: maya.shoeColor,
      hair: maya.hairColor,
      skin: maya.skin,
    });
    expect(CHARACTER_ZONES.top.parts).toContain("torso");
    expect(CHARACTER_ZONES.bottom.parts).toContain("legUpperL");
    expect(CHARACTER_ZONES.shoes.parts).toContain("shoeL");
    expect(CHARACTER_ZONES.hair.parts).toContain("hairFront");
    expect(CHARACTER_ZONES.skin.parts).toContain("head");
  });

  it("resolves palette reference without mutating base def and updates when kit palette changes", () => {
    const maya = characterById("maya");
    const ref: CharacterPaletteReference = {
      kitId: "brand-kit-1",
      slotToZone: DEFAULT_PALETTE_SLOT_TO_ZONE,
    };
    const paletteA: BrandPaletteColors = {
      primary: "#112233",
      secondary: "#445566",
      accent: "#778899",
    };
    const paletteB: BrandPaletteColors = {
      primary: "#aa0000",
      secondary: "#00aa00",
      accent: "#0000aa",
    };

    const resolvedA = resolveCharacterDefWithPalette(maya, ref, paletteA);
    expect(resolvedA.topColor).toBe("#112233");
    expect(resolvedA.bottomColor).toBe("#445566");
    expect(resolvedA.shoeColor).toBe("#778899");
    // Original def is not mutated
    expect(maya.topColor).not.toBe("#112233");

    const svgA = renderToStaticMarkup(
      createElement(RiggedCharacter, { def: maya, paletteRef: ref, palette: paletteA }),
    );
    const svgB = renderToStaticMarkup(
      createElement(RiggedCharacter, { def: maya, paletteRef: ref, palette: paletteB }),
    );
    expect(svgA).toContain("#112233");
    expect(svgB).toContain("#aa0000");
    expect(svgB).not.toContain("#112233");
  });

  it("per-zone manual override wins over kit reference", () => {
    const maya = characterById("maya");
    const ref: CharacterPaletteReference = {
      kitId: "brand-kit-1",
      slotToZone: DEFAULT_PALETTE_SLOT_TO_ZONE,
      overrides: {
        top: "#ff00ff",
      },
    };
    const palette: BrandPaletteColors = {
      primary: "#112233",
      secondary: "#445566",
      accent: "#778899",
    };

    const resolved = resolveCharacterDefWithPalette(maya, ref, palette);
    expect(resolved.topColor).toBe("#ff00ff");
    expect(resolved.bottomColor).toBe("#445566");
    expect(resolved.shoeColor).toBe("#778899");
  });
});
