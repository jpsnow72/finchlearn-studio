/**
 * Brand kit v1 (issue #37): logo, colours, and fonts stored additively under
 * project.extensions["x-finch-studio"].brandKit and applied across text,
 * shape, and chart objects in the project.
 */
import type { CourseObject, VideoProject } from "@finch-studio/core";
import {
  DEFAULT_PALETTE_SLOT_TO_ZONE,
  type BrandPaletteColors,
  type CharacterPaletteReference,
  type CharacterZoneId,
} from "@finch-studio/characters";

const STUDIO_EXTENSION = "x-finch-studio";

export type BrandKitSlotName =
  | "logo"
  | "primary"
  | "secondary"
  | "accent"
  | "headingFont"
  | "bodyFont";

export type BrandSlotBindings = Partial<
  Record<"color" | "fill" | "stroke" | "fontFamily" | "logoUrl", BrandKitSlotName>
>;

export interface BrandKit {
  id?: string;
  logoUrl?: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  headingFont: string;
  bodyFont: string;
}

export const DEFAULT_BRAND_KIT: BrandKit = {
  primaryColor: "#1e293b",
  secondaryColor: "#475569",
  accentColor: "#2563eb",
  headingFont: "Inter, sans-serif",
  bodyFont: "Inter, sans-serif",
};

function getStudioExt(project: VideoProject): Record<string, unknown> {
  return (project.extensions?.[STUDIO_EXTENSION] as Record<string, unknown> | undefined) ?? {};
}

export function getProjectBrandKit(project: VideoProject): BrandKit {
  const saved = getStudioExt(project).brandKit as Partial<BrandKit> | undefined;
  return { ...DEFAULT_BRAND_KIT, ...(saved ?? {}) };
}

export function setProjectBrandKit(project: VideoProject, brandKit: BrandKit): VideoProject {
  return {
    ...project,
    extensions: {
      ...(project.extensions ?? {}),
      [STUDIO_EXTENSION]: {
        ...getStudioExt(project),
        brandKit,
      },
    },
  };
}

export function getAppliedBrandKitId(project: VideoProject): string | undefined {
  const val = getStudioExt(project).appliedBrandKitId;
  return typeof val === "string" ? val : undefined;
}

export function brandKitPalette(kit: BrandKit): BrandPaletteColors {
  return {
    primary: kit.primaryColor,
    secondary: kit.secondaryColor,
    accent: kit.accentColor,
  };
}

export function resolveBrandKitSlot(
  kit: BrandKit,
  slot: BrandKitSlotName,
): string | undefined {
  switch (slot) {
    case "logo":
      return kit.logoUrl;
    case "primary":
      return kit.primaryColor;
    case "secondary":
      return kit.secondaryColor;
    case "accent":
      return kit.accentColor;
    case "headingFont":
      return kit.headingFont;
    case "bodyFont":
      return kit.bodyFont;
  }
}

export function getCharacterPaletteRef(
  obj: CourseObject,
): CharacterPaletteReference | undefined {
  const ext = (obj as unknown as { extensions?: Record<string, unknown> }).extensions?.[
    STUDIO_EXTENSION
  ] as Record<string, unknown> | undefined;
  return ext?.paletteRef as CharacterPaletteReference | undefined;
}

export function setCharacterZoneOverride(
  project: VideoProject,
  objectId: string,
  zone: CharacterZoneId,
  color: string | undefined,
): VideoProject {
  return {
    ...project,
    scenes: project.scenes.map((scene) => ({
      ...scene,
      objects: scene.objects.map((obj) => {
        if (obj.id !== objectId || obj.type !== "character") return obj;
        const anyObj = obj as unknown as Record<string, unknown>;
        const exts = (anyObj.extensions as Record<string, unknown> | undefined) ?? {};
        const studioExt = (exts[STUDIO_EXTENSION] as Record<string, unknown> | undefined) ?? {};
        const existingRef = (studioExt.paletteRef as CharacterPaletteReference | undefined) ?? {
          kitId: getProjectBrandKit(project).id ?? "default",
          slotToZone: { ...DEFAULT_PALETTE_SLOT_TO_ZONE },
        };
        const nextOverrides = { ...(existingRef.overrides ?? {}) };
        if (color) {
          nextOverrides[zone] = color;
        } else {
          delete nextOverrides[zone];
        }
        return {
          ...obj,
          extensions: {
            ...exts,
            [STUDIO_EXTENSION]: {
              ...studioExt,
              paletteRef: {
                ...existingRef,
                overrides: Object.keys(nextOverrides).length > 0 ? nextOverrides : undefined,
              },
            },
          },
        } as CourseObject;
      }),
    })),
  };
}

/**
 * Apply a brand kit's palette to all character objects by reference (#37).
 * Stores kitId, slotToZone mapping, and preserves any manual per-zone overrides
 * without baking colours into character part data.
 */
export function applyBrandKitToCharacters(
  project: VideoProject,
  kit: BrandKit,
): VideoProject {
  const withKit = setProjectBrandKit(project, kit);
  const kitId = kit.id ?? "default";
  return {
    ...withKit,
    scenes: withKit.scenes.map((scene) => ({
      ...scene,
      objects: scene.objects.map((obj) => {
        if (obj.type !== "character") return obj;
        const anyObj = obj as unknown as Record<string, unknown>;
        const exts = (anyObj.extensions as Record<string, unknown> | undefined) ?? {};
        const studioExt = (exts[STUDIO_EXTENSION] as Record<string, unknown> | undefined) ?? {};
        const prevRef = studioExt.paletteRef as CharacterPaletteReference | undefined;
        const nextRef: CharacterPaletteReference = {
          kitId,
          slotToZone: { ...DEFAULT_PALETTE_SLOT_TO_ZONE },
          ...(prevRef?.overrides ? { overrides: prevRef.overrides } : {}),
        };
        return {
          ...obj,
          extensions: {
            ...exts,
            [STUDIO_EXTENSION]: {
              ...studioExt,
              paletteRef: nextRef,
            },
          },
        } as CourseObject;
      }),
    })),
  };
}

function applyBrandToObject(obj: CourseObject, kit: BrandKit): CourseObject {
  const anyObj = obj as unknown as Record<string, unknown>;
  const exts = anyObj.extensions as Record<string, unknown> | undefined;
  const studioExt = exts?.[STUDIO_EXTENSION] as Record<string, unknown> | undefined;
  const brandSlots = studioExt?.brandSlots as BrandSlotBindings | undefined;

  if (brandSlots) {
    const patch: Record<string, unknown> = {};
    for (const [prop, slot] of Object.entries(brandSlots)) {
      if (!slot) continue;
      const val = resolveBrandKitSlot(kit, slot);
      if (val !== undefined) {
        patch[prop] = val;
      }
    }
    return { ...obj, ...patch } as CourseObject;
  }

  if (obj.type === "text") {
    const fontSize = typeof anyObj.fontSize === "number" ? anyObj.fontSize : 16;
    return {
      ...obj,
      fontFamily: fontSize >= 24 ? kit.headingFont : kit.bodyFont,
      color: kit.primaryColor,
    } as CourseObject;
  }
  if (obj.type === "shape") {
    return {
      ...obj,
      fill: kit.accentColor,
      stroke: kit.secondaryColor,
    } as CourseObject;
  }
  if (obj.type === "chart") {
    return {
      ...obj,
      color: kit.accentColor,
    } as CourseObject;
  }
  return obj;
}

export function applyBrandKitToProject(project: VideoProject, kit: BrandKit): VideoProject {
  const withKit = setProjectBrandKit(project, kit);
  const kitId = kit.id ?? "default";
  return {
    ...withKit,
    extensions: {
      ...(withKit.extensions ?? {}),
      [STUDIO_EXTENSION]: {
        ...getStudioExt(withKit),
        appliedBrandKitId: kitId,
      },
    },
    scenes: withKit.scenes.map((scene) => ({
      ...scene,
      objects: scene.objects.map((obj) => applyBrandToObject(obj, kit)),
    })),
  };
}
