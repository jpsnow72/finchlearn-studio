/**
 * Quadruped skeleton and proportion presets (Studio #360, Phase 1).
 *
 * Parallel to skeleton.ts: keeps the humanoid BoneId and PART_SLOTS
 * unions completely closed and untouched, while reusing the shared
 * BoneTransform, IDENTITY_TRANSFORM, SkeletonBone, and completePoseFor
 * primitives.
 *
 * Character space stays the shared 200 x 400 canvas (origin top left,
 * ground at y=392). Quadruped rest pose stands side-on facing right
 * (tail on the left, head on the right; left-facing flips cleanly).
 *
 * ONE generic 24-bone quadruped skeleton serves both dog and cat rigs;
 * proportion differences live in QUADRUPED_PRESETS as rest-pose joint
 * positions, far-leg offsets, and head scale.
 */
import {
  IDENTITY_TRANSFORM,
  completePoseFor,
  type BoneTransform,
  type SkeletonBone,
} from "./skeleton.js";

export type QuadrupedBoneId =
  | "root"
  | "hips"
  | "spine"
  | "chest"
  | "neck"
  | "head"
  | "jaw"
  | "earL"
  | "earR"
  | "tail1"
  | "tail2"
  | "tail3"
  | "frontNearLegUpper"
  | "frontNearLegLower"
  | "frontNearPaw"
  | "frontFarLegUpper"
  | "frontFarLegLower"
  | "frontFarPaw"
  | "hindNearLegUpper"
  | "hindNearLegLower"
  | "hindNearPaw"
  | "hindFarLegUpper"
  | "hindFarLegLower"
  | "hindFarPaw";

export type QuadrupedBone = SkeletonBone<QuadrupedBoneId>;

export type QuadrupedPresetId = "dog" | "cat";

/**
 * Dog rest-pose joints (24 bones) in 200 x 400 character space, ground at y=392.
 * Longer legs, level back, tail mid-carriage, side-on facing right.
 */
export const DOG_BONES: QuadrupedBone[] = [
  { id: "root", parent: null, x: 100, y: 290 },
  { id: "hips", parent: "root", x: 64, y: 290 },
  { id: "spine", parent: "hips", x: 98, y: 288 },
  { id: "chest", parent: "spine", x: 132, y: 286 },
  { id: "neck", parent: "chest", x: 146, y: 266 },
  { id: "head", parent: "neck", x: 162, y: 246 },
  { id: "jaw", parent: "head", x: 172, y: 256 },
  { id: "earL", parent: "head", x: 154, y: 232 },
  { id: "earR", parent: "head", x: 160, y: 230 },
  { id: "tail1", parent: "hips", x: 54, y: 286 },
  { id: "tail2", parent: "tail1", x: 38, y: 276 },
  { id: "tail3", parent: "tail2", x: 24, y: 268 },
  { id: "frontNearLegUpper", parent: "chest", x: 134, y: 300 },
  { id: "frontNearLegLower", parent: "frontNearLegUpper", x: 134, y: 344 },
  { id: "frontNearPaw", parent: "frontNearLegLower", x: 138, y: 386 },
  { id: "frontFarLegUpper", parent: "chest", x: 126, y: 298 },
  { id: "frontFarLegLower", parent: "frontFarLegUpper", x: 126, y: 342 },
  { id: "frontFarPaw", parent: "frontFarLegLower", x: 130, y: 384 },
  { id: "hindNearLegUpper", parent: "hips", x: 66, y: 302 },
  { id: "hindNearLegLower", parent: "hindNearLegUpper", x: 60, y: 346 },
  { id: "hindNearPaw", parent: "hindNearLegLower", x: 66, y: 386 },
  { id: "hindFarLegUpper", parent: "hips", x: 58, y: 300 },
  { id: "hindFarLegLower", parent: "hindFarLegUpper", x: 52, y: 344 },
  { id: "hindFarPaw", parent: "hindFarLegLower", x: 58, y: 384 },
];

/**
 * Cat rest-pose joints (24 bones) in 200 x 400 character space, ground at y=392.
 * Shorter legs, higher tail base and carriage, larger head ratio.
 */
export const CAT_BONES: QuadrupedBone[] = [
  { id: "root", parent: null, x: 100, y: 314 },
  { id: "hips", parent: "root", x: 66, y: 312 },
  { id: "spine", parent: "hips", x: 98, y: 314 },
  { id: "chest", parent: "spine", x: 128, y: 316 },
  { id: "neck", parent: "chest", x: 142, y: 298 },
  { id: "head", parent: "neck", x: 158, y: 280 },
  { id: "jaw", parent: "head", x: 166, y: 290 },
  { id: "earL", parent: "head", x: 152, y: 262 },
  { id: "earR", parent: "head", x: 158, y: 260 },
  { id: "tail1", parent: "hips", x: 58, y: 302 },
  { id: "tail2", parent: "tail1", x: 44, y: 278 },
  { id: "tail3", parent: "tail2", x: 34, y: 254 },
  { id: "frontNearLegUpper", parent: "chest", x: 130, y: 326 },
  { id: "frontNearLegLower", parent: "frontNearLegUpper", x: 130, y: 356 },
  { id: "frontNearPaw", parent: "frontNearLegLower", x: 134, y: 386 },
  { id: "frontFarLegUpper", parent: "chest", x: 122, y: 324 },
  { id: "frontFarLegLower", parent: "frontFarLegUpper", x: 122, y: 354 },
  { id: "frontFarPaw", parent: "frontFarLegLower", x: 126, y: 384 },
  { id: "hindNearLegUpper", parent: "hips", x: 68, y: 326 },
  { id: "hindNearLegLower", parent: "hindNearLegUpper", x: 62, y: 358 },
  { id: "hindNearPaw", parent: "hindNearLegLower", x: 68, y: 386 },
  { id: "hindFarLegUpper", parent: "hips", x: 60, y: 324 },
  { id: "hindFarLegLower", parent: "hindFarLegUpper", x: 54, y: 356 },
  { id: "hindFarPaw", parent: "hindFarLegLower", x: 60, y: 384 },
];

/** Canonical 24-bone topology (dog preset as default rest geometry). */
export const QUADRUPED_BONES: QuadrupedBone[] = DOG_BONES;

export const QUADRUPED_BONE_IDS: QuadrupedBoneId[] = QUADRUPED_BONES.map((b) => b.id);

/** Ground line in shared 200 x 400 character space. */
export const QUADRUPED_GROUND_Y = 392;

/**
 * The quadruped PART_SLOTS parity list every quadruped art set must provide
 * (in back-to-front draw order). Near legs split at real pivots (upper, lower,
 * paw) per the #371 pivot lesson; far legs and bodyFar sit behind the torso.
 */
export const QUADRUPED_PART_SLOTS = [
  "bodyFar",
  "tail",
  "hindLegFar",
  "frontLegFar",
  "torso",
  "hindLegNearUpper",
  "hindLegNearLower",
  "hindLegNearPaw",
  "frontLegNearUpper",
  "frontLegNearLower",
  "frontLegNearPaw",
  "neck",
  "head",
  "earFar",
  "earNear",
  "jaw",
  "face",
  "collar",
] as const;

export type QuadrupedPartSlot = (typeof QUADRUPED_PART_SLOTS)[number];

export interface QuadrupedProportionPreset {
  id: QuadrupedPresetId;
  name: string;
  /** All 24 rest-pose joints in character space. */
  bones: QuadrupedBone[];
  /** Head scale multiplier relative to body mass (cats run larger heads). */
  headScale: number;
  /** Offset applied when deriving far-side legs from near-side legs in character space. */
  farLegOffset: { dx: number; dy: number };
  /** Normalized pin-space offset for far legs relative to near legs. */
  farLegPinOffset: { dx: number; dy: number };
  /** Darkening multiplier for far-side legs so the figure reads as four-legged. */
  farLegDarken: number;
}

export const QUADRUPED_PRESETS: Record<QuadrupedPresetId, QuadrupedProportionPreset> = {
  dog: {
    id: "dog",
    name: "Dog",
    bones: DOG_BONES,
    headScale: 1.0,
    farLegOffset: { dx: -8, dy: -2 },
    farLegPinOffset: { dx: -0.04, dy: -0.01 },
    farLegDarken: 0.78,
  },
  cat: {
    id: "cat",
    name: "Cat",
    bones: CAT_BONES,
    headScale: 1.18,
    farLegOffset: { dx: -8, dy: -2 },
    farLegPinOffset: { dx: -0.04, dy: -0.01 },
    farLegDarken: 0.78,
  },
};

export const QUADRUPED_PRESET_IDS: QuadrupedPresetId[] = ["dog", "cat"];

export function quadrupedBonesForPreset(preset: QuadrupedPresetId): QuadrupedBone[] {
  return QUADRUPED_PRESETS[preset]?.bones ?? DOG_BONES;
}

export type QuadrupedPose = Partial<Record<QuadrupedBoneId, BoneTransform>>;

/** Fill a partial quadruped pose out to all 24 bones with identity transforms. */
export function completeQuadrupedPose(
  pose: QuadrupedPose,
): Record<QuadrupedBoneId, BoneTransform> {
  return completePoseFor(QUADRUPED_BONE_IDS, pose);
}

/** Add two bone transforms (used for expression and tail-wag overlays). */
export function addBoneTransforms(a: BoneTransform, b: BoneTransform): BoneTransform {
  return {
    rotate: a.rotate + b.rotate,
    dx: a.dx + b.dx,
    dy: a.dy + b.dy,
  };
}

export { IDENTITY_TRANSFORM, type BoneTransform };
