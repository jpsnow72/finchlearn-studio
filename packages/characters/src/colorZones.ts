/**
 * Named color zones on rigged characters and palette-by-reference resolution
 * (issue #37).
 *
 * Zones are derived directly from the segmented rig's own named parts
 * (PART_SLOTS in skeleton.ts) grouped by the color roles defined on
 * CharacterDef (defs.ts).
 */
import type { CharacterDef } from "./defs.js";
import type { PartSlot } from "./skeleton.js";

export type CharacterZoneId = "top" | "bottom" | "shoes" | "hair" | "skin";

export interface CharacterZoneSpec {
  id: CharacterZoneId;
  label: string;
  defField: keyof Pick<
    CharacterDef,
    "topColor" | "bottomColor" | "shoeColor" | "hairColor" | "skin"
  >;
  parts: readonly PartSlot[];
}

export const CHARACTER_ZONES: Record<CharacterZoneId, CharacterZoneSpec> = {
  top: {
    id: "top",
    label: "Top garment",
    defField: "topColor",
    parts: ["torso", "armUpperL", "armUpperR"],
  },
  bottom: {
    id: "bottom",
    label: "Bottom garment",
    defField: "bottomColor",
    parts: ["legUpperL", "legLowerL", "legUpperR", "legLowerR"],
  },
  shoes: {
    id: "shoes",
    label: "Shoes",
    defField: "shoeColor",
    parts: ["shoeL", "shoeR"],
  },
  hair: {
    id: "hair",
    label: "Hair",
    defField: "hairColor",
    parts: ["hairBack", "hairFront"],
  },
  skin: {
    id: "skin",
    label: "Skin",
    defField: "skin",
    parts: ["head", "neck", "armLowerL", "armLowerR", "handL", "handR"],
  },
};

export const CHARACTER_ZONE_IDS: readonly CharacterZoneId[] = [
  "top",
  "bottom",
  "shoes",
  "hair",
  "skin",
];

export type BrandPaletteSlot = "primary" | "secondary" | "accent";

export type BrandPaletteColors = Record<BrandPaletteSlot, string>;

export const DEFAULT_PALETTE_SLOT_TO_ZONE: Record<BrandPaletteSlot, CharacterZoneId> = {
  primary: "top",
  secondary: "bottom",
  accent: "shoes",
};

export interface CharacterPaletteReference {
  kitId: string;
  slotToZone: Partial<Record<BrandPaletteSlot, CharacterZoneId>>;
  overrides?: Partial<Record<CharacterZoneId, string>>;
}

/** Return the current color for every zone on a CharacterDef. */
export function getCharacterZoneColors(def: CharacterDef): Record<CharacterZoneId, string> {
  return {
    top: def.topColor,
    bottom: def.bottomColor,
    shoes: def.shoeColor,
    hair: def.hairColor,
    skin: def.skin,
  };
}

/**
 * Resolve a CharacterDef against a palette reference and live kit palette.
 * Manual per-zone overrides win over the kit reference.
 * Does not mutate the input def.
 */
export function resolveCharacterDefWithPalette(
  def: CharacterDef,
  ref?: CharacterPaletteReference,
  palette?: BrandPaletteColors,
): CharacterDef {
  if (!ref) return def;
  const next: CharacterDef = { ...def };

  if (palette) {
    for (const slot of ["primary", "secondary", "accent"] as const) {
      const zone = ref.slotToZone[slot];
      const color = palette[slot];
      if (zone && color && CHARACTER_ZONES[zone]) {
        const field = CHARACTER_ZONES[zone].defField;
        next[field] = color;
      }
    }
  }

  if (ref.overrides) {
    for (const zone of CHARACTER_ZONE_IDS) {
      const override = ref.overrides[zone];
      if (override) {
        const field = CHARACTER_ZONES[zone].defField;
        next[field] = override;
      }
    }
  }

  return next;
}
