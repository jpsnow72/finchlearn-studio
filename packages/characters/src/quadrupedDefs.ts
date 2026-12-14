/**
 * Quadruped character definitions (Studio #360, Phase 1).
 *
 * Sibling to CharacterDef (defs.ts), which stays humanoid-specific.
 * Every quadruped carries bodyPlan: "quadruped" plus a proportion preset
 * ("dog" | "cat"), coat palette, ear/tail style, and accessory slot.
 */
import type { BodyPlan } from "./skeleton.js";
import type { QuadrupedPresetId } from "./quadrupedSkeleton.js";
import type { CharacterDef } from "./defs.js";

export type QuadrupedEarStyle = "pointed" | "floppy" | "tufted";
export type QuadrupedTailStyle = "long" | "curled" | "bob";
export type QuadrupedAccessory = "none" | "collar" | "bandana";

export interface QuadrupedCoatColors {
  primary: string;
  secondary: string;
  belly: string;
}

export interface QuadrupedCharacterDef {
  id: string;
  name: string;
  bodyPlan: "quadruped";
  preset: QuadrupedPresetId;
  coat: QuadrupedCoatColors;
  earStyle: QuadrupedEarStyle;
  tailStyle: QuadrupedTailStyle;
  accessory: QuadrupedAccessory;
  accessoryColor?: string;
}

export const QUADRUPED_COAT_PRESETS: Record<string, QuadrupedCoatColors> = {
  golden: { primary: "#D99B4E", secondary: "#B87A33", belly: "#F4DEC0" },
  husky: { primary: "#5B6675", secondary: "#39414D", belly: "#EAEFF5" },
  ginger: { primary: "#D97236", secondary: "#A94E1E", belly: "#F8E3CC" },
  slate: { primary: "#3E4652", secondary: "#252B33", belly: "#CBD2DC" },
};

export const STUDIO_QUADRUPEDS: QuadrupedCharacterDef[] = [
  {
    id: "biscuit",
    name: "Biscuit",
    bodyPlan: "quadruped",
    preset: "dog",
    coat: QUADRUPED_COAT_PRESETS.golden,
    earStyle: "floppy",
    tailStyle: "long",
    accessory: "bandana",
    accessoryColor: "#D95D39",
  },
  {
    id: "scout-dog",
    name: "Scout",
    bodyPlan: "quadruped",
    preset: "dog",
    coat: QUADRUPED_COAT_PRESETS.husky,
    earStyle: "pointed",
    tailStyle: "curled",
    accessory: "collar",
    accessoryColor: "#274690",
  },
  {
    id: "mochi",
    name: "Mochi",
    bodyPlan: "quadruped",
    preset: "cat",
    coat: QUADRUPED_COAT_PRESETS.ginger,
    earStyle: "pointed",
    tailStyle: "long",
    accessory: "collar",
    accessoryColor: "#2E6E6A",
  },
  {
    id: "shadow",
    name: "Shadow",
    bodyPlan: "quadruped",
    preset: "cat",
    coat: QUADRUPED_COAT_PRESETS.slate,
    earStyle: "tufted",
    tailStyle: "bob",
    accessory: "none",
  },
];

export function quadrupedById(id: string): QuadrupedCharacterDef {
  return STUDIO_QUADRUPEDS.find((q) => q.id === id) ?? STUDIO_QUADRUPEDS[0];
}

export interface QuadrupedCustomizationChoices {
  preset?: QuadrupedPresetId;
  coat?: Partial<QuadrupedCoatColors>;
  earStyle?: QuadrupedEarStyle;
  tailStyle?: QuadrupedTailStyle;
  accessory?: QuadrupedAccessory;
  accessoryColor?: string;
}

export function customizeQuadruped(
  base: QuadrupedCharacterDef,
  choices: QuadrupedCustomizationChoices,
): QuadrupedCharacterDef {
  return {
    ...base,
    ...(choices.preset !== undefined ? { preset: choices.preset } : {}),
    ...(choices.earStyle !== undefined ? { earStyle: choices.earStyle } : {}),
    ...(choices.tailStyle !== undefined ? { tailStyle: choices.tailStyle } : {}),
    ...(choices.accessory !== undefined ? { accessory: choices.accessory } : {}),
    ...(choices.accessoryColor !== undefined ? { accessoryColor: choices.accessoryColor } : {}),
    coat: {
      ...base.coat,
      ...(choices.coat ?? {}),
    },
  };
}

export function buildQuadruped(
  id: string,
  name: string,
  preset: QuadrupedPresetId = "dog",
  choices: Omit<QuadrupedCustomizationChoices, "preset"> = {},
): QuadrupedCharacterDef {
  const base: QuadrupedCharacterDef =
    preset === "cat"
      ? {
          id,
          name,
          bodyPlan: "quadruped",
          preset: "cat",
          coat: { ...QUADRUPED_COAT_PRESETS.ginger },
          earStyle: "pointed",
          tailStyle: "long",
          accessory: "none",
        }
      : {
          id,
          name,
          bodyPlan: "quadruped",
          preset: "dog",
          coat: { ...QUADRUPED_COAT_PRESETS.golden },
          earStyle: "floppy",
          tailStyle: "long",
          accessory: "collar",
          accessoryColor: "#274690",
        };
  return customizeQuadruped(base, choices);
}

export function isQuadrupedDef(
  def: CharacterDef | QuadrupedCharacterDef | null | undefined,
): def is QuadrupedCharacterDef {
  return (
    typeof def === "object" &&
    def !== null &&
    (def as { bodyPlan?: unknown }).bodyPlan === "quadruped"
  );
}

export function bodyPlanOfDef(
  def: CharacterDef | QuadrupedCharacterDef | null | undefined,
): BodyPlan {
  return isQuadrupedDef(def) ? "quadruped" : "humanoid";
}

// ---------------------------------------------------------------------------
// Generated base art sets (Studio #582, Phase 2): 2 presets x 2 coat variants
// ---------------------------------------------------------------------------

export interface QuadrupedBaseArtSet {
  id: string;
  preset: QuadrupedPresetId;
  coatId: "golden" | "spotted" | "tuxedo" | "calico";
  label: string;
  prompt: string;
}

export function quadrupedBaseArtPrompt(
  preset: QuadrupedPresetId,
  coatDescription: string,
): string {
  const species = preset === "dog" ? "friendly dog" : "sleek cat";
  return (
    `Flat 2D vector ${species} (${coatDescription}), strict flat side-view facing right, ` +
    `cleanly separated limbs (near and far front legs, near and far hind legs, tail, head, jaw, ears), ` +
    `plain solid transparent-ready background, no ground shadow, no text.`
  );
}

export const QUADRUPED_BASE_ART_SETS: QuadrupedBaseArtSet[] = [
  {
    id: "dog-golden",
    preset: "dog",
    coatId: "golden",
    label: "Dog - Golden coat",
    prompt: quadrupedBaseArtPrompt("dog", "warm golden coat with cream belly"),
  },
  {
    id: "dog-spotted",
    preset: "dog",
    coatId: "spotted",
    label: "Dog - Spotted coat",
    prompt: quadrupedBaseArtPrompt("dog", "white coat with dark brown spots"),
  },
  {
    id: "cat-tuxedo",
    preset: "cat",
    coatId: "tuxedo",
    label: "Cat - Tuxedo coat",
    prompt: quadrupedBaseArtPrompt("cat", "black tuxedo coat with white chest and paws"),
  },
  {
    id: "cat-calico",
    preset: "cat",
    coatId: "calico",
    label: "Cat - Calico coat",
    prompt: quadrupedBaseArtPrompt("cat", "white calico coat with orange and dark patches"),
  },
];
