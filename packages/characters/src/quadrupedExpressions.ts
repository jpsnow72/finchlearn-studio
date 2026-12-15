/**
 * Quadruped expression channels (Studio #360, Phase 1).
 *
 * Unlike humanoid expressions (eyes + brows + mouth + viseme lip sync),
 * quadruped animals express emotion through earPose, tailPose, and
 * eyeStyle (reusing EYE_PATHS from expressions.ts). There are NO mouth
 * shapes and NO viseme track: dialogue scenes with an animal character
 * show text with ear/tail/eye acting.
 */
import { EYE_PATHS, type EyeStyle } from "./expressions.js";
import type { BoneTransform, QuadrupedBoneId, QuadrupedPose } from "./quadrupedSkeleton.js";

export type EarPose = "perk" | "relax" | "flatten";
export type TailPose = "neutral" | "wag" | "tuck" | "puff";

export const EAR_POSES: EarPose[] = ["perk", "relax", "flatten"];
export const TAIL_POSES: TailPose[] = ["neutral", "wag", "tuck", "puff"];

export interface AnimalExpressionDef {
  earPose: EarPose;
  tailPose: TailPose;
  /** Reuses EYE_PATHS from expressions.ts (open, happy, wide, soft, closed). */
  eyeStyle: EyeStyle;
}

export type AnimalExpressionName =
  | "neutral"
  | "happy"
  | "alert"
  | "relaxed"
  | "shy"
  | "startled";

export const ANIMAL_EXPRESSION_NAMES: AnimalExpressionName[] = [
  "neutral",
  "happy",
  "alert",
  "relaxed",
  "shy",
  "startled",
];

export const ANIMAL_EXPRESSIONS: Record<AnimalExpressionName, AnimalExpressionDef> = {
  neutral: { earPose: "relax", tailPose: "neutral", eyeStyle: "open" },
  happy: { earPose: "perk", tailPose: "wag", eyeStyle: "happy" },
  alert: { earPose: "perk", tailPose: "neutral", eyeStyle: "wide" },
  relaxed: { earPose: "relax", tailPose: "neutral", eyeStyle: "soft" },
  shy: { earPose: "flatten", tailPose: "tuck", eyeStyle: "soft" },
  startled: { earPose: "flatten", tailPose: "puff", eyeStyle: "wide" },
};

/**
 * Resolve an animal expression by name or partial override. Also maps
 * common humanoid expression names cleanly onto animal equivalents so
 * scene metadata never breaks.
 */
export function resolveAnimalExpression(
  expression?: AnimalExpressionName | string | AnimalExpressionDef,
): AnimalExpressionDef {
  if (!expression) return ANIMAL_EXPRESSIONS.neutral;
  if (typeof expression === "object") return expression;
  if (expression in ANIMAL_EXPRESSIONS) {
    return ANIMAL_EXPRESSIONS[expression as AnimalExpressionName];
  }
  switch (expression) {
    case "laughing":
      return ANIMAL_EXPRESSIONS.happy;
    case "surprised":
      return ANIMAL_EXPRESSIONS.startled;
    case "concerned":
    case "sad":
      return ANIMAL_EXPRESSIONS.shy;
    case "angry":
      return { earPose: "flatten", tailPose: "puff", eyeStyle: "open" };
    case "confused":
      return ANIMAL_EXPRESSIONS.alert;
    default:
      return ANIMAL_EXPRESSIONS.neutral;
  }
}

/** Bone transform deltas contributed by an earPose channel. */
export function earPoseTransforms(earPose: EarPose): Partial<Record<QuadrupedBoneId, BoneTransform>> {
  switch (earPose) {
    case "perk":
      return {
        earL: { rotate: -14, dx: 0, dy: -2 },
        earR: { rotate: -12, dx: 0, dy: -2 },
      };
    case "flatten":
      return {
        earL: { rotate: 34, dx: -2, dy: 3 },
        earR: { rotate: 38, dx: -2, dy: 3 },
      };
    case "relax":
    default:
      return {};
  }
}

/**
 * Bone transform deltas contributed by a tailPose channel at time tMs.
 * "wag" applies a smooth phase-driven wag across tail1..tail3; "tuck"
 * curls the tail downward beneath the hips; "puff" lifts the tail high.
 */
export function tailPoseTransforms(
  tailPose: TailPose,
  tMs = 0,
): Partial<Record<QuadrupedBoneId, BoneTransform>> {
  switch (tailPose) {
    case "wag": {
      const phase = (tMs / 480) * Math.PI * 2;
      return {
        tail1: { rotate: Math.sin(phase) * 16, dx: 0, dy: 0 },
        tail2: { rotate: Math.sin(phase - 0.6) * 20, dx: 0, dy: 0 },
        tail3: { rotate: Math.sin(phase - 1.2) * 22, dx: 0, dy: 0 },
      };
    }
    case "tuck":
      return {
        tail1: { rotate: -58, dx: 2, dy: 4 },
        tail2: { rotate: -32, dx: 0, dy: 0 },
        tail3: { rotate: -24, dx: 0, dy: 0 },
      };
    case "puff":
      return {
        tail1: { rotate: 32, dx: 0, dy: -3 },
        tail2: { rotate: 18, dx: 0, dy: 0 },
        tail3: { rotate: 10, dx: 0, dy: 0 },
      };
    case "neutral":
    default:
      return {};
  }
}

/** Combine earPose and tailPose into a partial pose overlay. */
export function animalExpressionPoseOverlay(
  expr: AnimalExpressionDef,
  tMs = 0,
): QuadrupedPose {
  return {
    ...earPoseTransforms(expr.earPose),
    ...tailPoseTransforms(expr.tailPose, tMs),
  };
}

/** Re-export EYE_PATHS so quadruped renderers consume the single shared eye set. */
export { EYE_PATHS, type EyeStyle };
