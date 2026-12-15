/**
 * Open Peeps Rig & Pose Normalization (#579, reduced scope).
 *
 * Structural facts (per apps/editor/public/peeps/VERIFICATION.md):
 * - Pose bodies are single merged compound paths with NO named layers and NO
 *   separable limbs. Body binds as ONE part to the root/torso chain
 *   (whole-body transforms only: position, rotation about hipAnchor, scale).
 * - Heads are separate components with a real neck registration point, bound
 *   to the skeleton's neck/head bones (packages/characters/src/skeleton.ts).
 * - Face, facial-hair, and accessory atoms are swap slots parented to head.
 */

import { sampleTrack } from "@finch-studio/motion";
import { type ActionName } from "./actions.js";
import { type BoneId, type BoneTransform, IDENTITY_TRANSFORM } from "./skeleton.js";

export const PEEP_COMPOSITION_SPACE = {
  width: 850,
  height: 1200,
} as const;

export const PEEP_ATOM_VIEWBOXES = {
  head: { width: 473, height: 567 },
  face: { width: 289, height: 293 },
  facialHair: { width: 280, height: 230 },
  accessories: { width: 392, height: 138 },
  standing: { width: 1645, height: 2500 },
  sitting: { width: 1534, height: 1856 },
} as const;

/** Neck pivot in head-atom local space (bottom-center of 473x567). */
export const PEEP_HEAD_NECK_PIVOT_LOCAL = {
  x: 236.5,
  y: 510,
} as const;

export type PeepPosture = "standing" | "sitting";

export interface PeepPoseRegistration {
  id: string;
  posture: PeepPosture;
  svgPath: string;
  viewBox: { width: number; height: number };
  scale: number;
  translate: { x: number; y: number };
  /** Neck registration point in 850x1200 composition space. */
  neckPivot: { x: number; y: number };
  /** Hip anchor in 850x1200 composition space for whole-body rotation. */
  hipAnchor: { x: number; y: number };
}

const STANDING_POSE_IDS = [
  "blazer-1",
  "blazer-2",
  "blazer-3",
  "blazer-4",
  "crossed-arms-1",
  "crossed-arms-2",
  "easing-1",
  "easing-2",
  "pointing-finger-1",
  "pointing-finger-2",
  "polka-dots",
  "resting-1",
  "resting-2",
  "robot-dance-1",
  "robot-dance-2",
  "robot-dance-3",
  "shirt-1",
  "shirt-2",
  "shirt-3",
  "shirt-4",
  "walking-1",
  "walking-2",
  "walking-3",
] as const;

const SITTING_POSE_IDS = [
  "bike",
  "closed-legs-1",
  "closed-legs-2",
  "crossed-legs",
  "hands-back-1",
  "hands-back-2",
  "mid-1",
  "mid-2",
  "one-leg-up-1",
  "one-leg-up-2",
  "wheelchair",
] as const;

const STANDING_SCALE = 0.48; // 2500 * 0.48 = 1200
const STANDING_TRANSLATE = {
  x: Number(((PEEP_COMPOSITION_SPACE.width - PEEP_ATOM_VIEWBOXES.standing.width * STANDING_SCALE) / 2).toFixed(2)),
  y: 0,
};

const SITTING_SCALE = 0.48; // keep consistent character proportion with standing
const SITTING_TRANSLATE = {
  x: Number(((PEEP_COMPOSITION_SPACE.width - PEEP_ATOM_VIEWBOXES.sitting.width * SITTING_SCALE) / 2).toFixed(2)),
  y: Number((PEEP_COMPOSITION_SPACE.height - PEEP_ATOM_VIEWBOXES.sitting.height * SITTING_SCALE).toFixed(2)),
};

export const PEEP_POSE_REGISTRATIONS: Record<string, PeepPoseRegistration> = {
  ...Object.fromEntries(
    STANDING_POSE_IDS.map((id) => [
      `standing/${id}`,
      {
        id: `standing/${id}`,
        posture: "standing" as const,
        svgPath: `/peeps/pose/standing/${id}.svg`,
        viewBox: { ...PEEP_ATOM_VIEWBOXES.standing },
        scale: STANDING_SCALE,
        translate: { ...STANDING_TRANSLATE },
        neckPivot: { x: 425, y: 260 },
        hipAnchor: { x: 425, y: 710 },
      },
    ]),
  ),
  ...Object.fromEntries(
    SITTING_POSE_IDS.map((id) => [
      `sitting/${id}`,
      {
        id: `sitting/${id}`,
        posture: "sitting" as const,
        svgPath: `/peeps/pose/sitting/${id}.svg`,
        viewBox: { ...PEEP_ATOM_VIEWBOXES.sitting },
        scale: SITTING_SCALE,
        translate: { ...SITTING_TRANSLATE },
        neckPivot: { x: 425, y: 420 },
        hipAnchor: { x: 425, y: 820 },
      },
    ]),
  ),
};

export interface PeepRigConfig {
  poseId: string;
  headId: string;
  faceId: string;
  facialHairId?: string | null;
  accessoryId?: string | null;
}

export interface PeepRigSample {
  pose: PeepPoseRegistration;
  /** Whole-body transform bound to root/torso chain, pivoted at pose.hipAnchor. */
  bodyTransform: BoneTransform;
  /** Head transform bound to neck/head bones, pivoted at pose.neckPivot. */
  headTransform: BoneTransform;
  /** Swap slots parented to head. */
  faceSlot: string;
  facialHairSlot: string | null;
  accessorySlot: string | null;
}

export type PeepActionStatus = "COVERED" | "APPROXIMATED" | "NOT_DRAWABLE";

export interface PeepActionCoverageEntry {
  action: ActionName;
  status: PeepActionStatus;
  reason: string;
}

/**
 * 24-action coverage matrix per VERIFICATION.md & #579 reduced scope:
 * - 7 COVERED by existing vendored poses
 * - 8 APPROXIMATED with head + whole-body motion (no limb art)
 * - 9 NOT_DRAWABLE (6 missing gap art per VERIFICATION.md + 3 requiring separable arms)
 */
export const PEEP_ACTION_COVERAGE: Record<ActionName, PeepActionCoverageEntry> = {
  stand: { action: "stand", status: "COVERED", reason: "Covered by standing pose atoms" },
  sit: { action: "sit", status: "COVERED", reason: "Covered by sitting pose atoms" },
  walk: { action: "walk", status: "COVERED", reason: "Covered by walking-1/2/3 pose atoms" },
  run: { action: "run", status: "COVERED", reason: "Covered by walking/easing pose atoms" },
  jump: { action: "jump", status: "COVERED", reason: "Covered by easing/standing pose atoms" },
  point: { action: "point", status: "COVERED", reason: "Covered by pointing-finger-1/2 pose atoms" },
  explain: { action: "explain", status: "COVERED", reason: "Covered by blazer/shirt/resting pose atoms" },

  idle: { action: "idle", status: "APPROXIMATED", reason: "Whole-body breath + gentle head sway" },
  talk: { action: "talk", status: "APPROXIMATED", reason: "Head-bob + face swap (no visemes)" },
  nod: { action: "nod", status: "APPROXIMATED", reason: "Head pitch/nod about neck pivot" },
  shake: { action: "shake", status: "APPROXIMATED", reason: "Head shake about neck pivot" },
  "look-around": { action: "look-around", status: "APPROXIMATED", reason: "Head pan/tilt about neck pivot" },
  laugh: { action: "laugh", status: "APPROXIMATED", reason: "Head-bob + whole-body bounce" },
  think: { action: "think", status: "APPROXIMATED", reason: "Head tilt + face swap (head/face version only)" },
  bow: { action: "bow", status: "APPROXIMATED", reason: "Whole-body forward pitch about hipAnchor + head bow" },

  wave: { action: "wave", status: "NOT_DRAWABLE", reason: "Requires separable arm/hand art; whole-body/head motion alone does not read" },
  shrug: { action: "shrug", status: "NOT_DRAWABLE", reason: "Requires separable shoulder/arm art; whole-body/head motion alone does not read" },
  celebrate: { action: "celebrate", status: "NOT_DRAWABLE", reason: "Requires separable raised-arm art; whole-body/head motion alone does not read" },
  clap: { action: "clap", status: "NOT_DRAWABLE", reason: "Missing gap art per VERIFICATION.md" },
  "thumbs-up": { action: "thumbs-up", status: "NOT_DRAWABLE", reason: "Missing gap art per VERIFICATION.md" },
  "handshake-right": { action: "handshake-right", status: "NOT_DRAWABLE", reason: "Missing gap art per VERIFICATION.md" },
  "handshake-left": { action: "handshake-left", status: "NOT_DRAWABLE", reason: "Missing gap art per VERIFICATION.md" },
  "high-five-right": { action: "high-five-right", status: "NOT_DRAWABLE", reason: "Missing gap art per VERIFICATION.md" },
  "high-five-left": { action: "high-five-left", status: "NOT_DRAWABLE", reason: "Missing gap art per VERIFICATION.md" },
};

export type PeepApproximatedAction =
  | "idle"
  | "talk"
  | "nod"
  | "shake"
  | "look-around"
  | "laugh"
  | "think"
  | "bow";

interface BoneKey {
  atMs: number;
  rotate?: number;
  dx?: number;
  dy?: number;
}

export interface PeepActionDef {
  name: PeepApproximatedAction;
  durationMs: number;
  loop: boolean;
  keys: Partial<Record<Extract<BoneId, "root" | "torso" | "neck" | "head">, BoneKey[]>>;
}

const K = (atMs: number, rotate = 0, dx = 0, dy = 0): BoneKey => ({ atMs, rotate, dx, dy });

export const PEEP_ACTIONS: Record<PeepApproximatedAction, PeepActionDef> = {
  idle: {
    name: "idle",
    durationMs: 2600,
    loop: true,
    keys: {
      root: [K(0, 0, 0, 0), K(1300, 0, 0, 3), K(2600, 0, 0, 0)],
      torso: [K(0, -1.5), K(1300, 1.5), K(2600, -1.5)],
      head: [K(0, -2.5), K(1300, 2.5), K(2600, -2.5)],
    },
  },
  talk: {
    name: "talk",
    durationMs: 900,
    loop: true,
    keys: {
      torso: [K(0, -1), K(450, 1), K(900, -1)],
      head: [K(0, -4, 0, 0), K(225, 3, 0, 2), K(450, -3, 0, 0), K(675, 4, 0, 2), K(900, -4, 0, 0)],
    },
  },
  nod: {
    name: "nod",
    durationMs: 800,
    loop: true,
    keys: {
      head: [K(0, -4, 0, 0), K(350, 12, 0, 4), K(800, -4, 0, 0)],
    },
  },
  shake: {
    name: "shake",
    durationMs: 900,
    loop: true,
    keys: {
      head: [K(0, 0, 0, 0), K(225, -10, -4, 0), K(450, 0, 0, 0), K(675, 10, 4, 0), K(900, 0, 0, 0)],
    },
  },
  "look-around": {
    name: "look-around",
    durationMs: 2400,
    loop: true,
    keys: {
      head: [K(0, 0, 0, 0), K(600, -12, -5, 0), K(1200, 0, 0, 0), K(1800, 12, 5, 0), K(2400, 0, 0, 0)],
    },
  },
  laugh: {
    name: "laugh",
    durationMs: 700,
    loop: true,
    keys: {
      root: [K(0, 0, 0, 0), K(175, 0, 0, -4), K(350, 0, 0, 0), K(525, 0, 0, -4), K(700, 0, 0, 0)],
      torso: [K(0, -2), K(350, 2), K(700, -2)],
      head: [K(0, -8, 0, -2), K(175, 4, 0, 2), K(350, -8, 0, -2), K(525, 4, 0, 2), K(700, -8, 0, -2)],
    },
  },
  think: {
    name: "think",
    durationMs: 2000,
    loop: true,
    keys: {
      head: [K(0, 8, 2, 0), K(1000, 11, 3, -1), K(2000, 8, 2, 0)],
    },
  },
  bow: {
    name: "bow",
    durationMs: 1600,
    loop: false,
    keys: {
      torso: [K(0, 0), K(500, 18, 0, 6), K(1100, 18, 0, 6), K(1600, 0)],
      head: [K(0, 0), K(500, 10, 0, 4), K(1100, 10, 0, 4), K(1600, 0)],
    },
  },
};

function sampleKeys(keys: BoneKey[] | undefined, timeMs: number, durationMs: number, loop: boolean): BoneTransform {
  if (!keys || keys.length === 0) return IDENTITY_TRANSFORM;
  const t = loop && durationMs > 0 ? ((timeMs % durationMs) + durationMs) % durationMs : Math.max(0, Math.min(timeMs, durationMs));
  const rotate = sampleTrack(
    { property: "rotation", keyframes: keys.map((k) => ({ atMs: k.atMs, value: k.rotate ?? 0 })) },
    t,
  );
  const dx = sampleTrack(
    { property: "x", keyframes: keys.map((k) => ({ atMs: k.atMs, value: k.dx ?? 0 })) },
    t,
  );
  const dy = sampleTrack(
    { property: "y", keyframes: keys.map((k) => ({ atMs: k.atMs, value: k.dy ?? 0 })) },
    t,
  );
  return { rotate, dx, dy };
}

export function samplePeepRig(
  config: PeepRigConfig,
  action: PeepApproximatedAction,
  timeMs: number,
): PeepRigSample {
  const pose = PEEP_POSE_REGISTRATIONS[config.poseId];
  if (!pose) {
    throw new Error(`Unknown Peep poseId: ${config.poseId}`);
  }
  const def = PEEP_ACTIONS[action];
  const root = sampleKeys(def.keys.root, timeMs, def.durationMs, def.loop);
  const torso = sampleKeys(def.keys.torso, timeMs, def.durationMs, def.loop);
  const neck = sampleKeys(def.keys.neck, timeMs, def.durationMs, def.loop);
  const head = sampleKeys(def.keys.head, timeMs, def.durationMs, def.loop);

  return {
    pose,
    bodyTransform: {
      rotate: root.rotate + torso.rotate,
      dx: root.dx + torso.dx,
      dy: root.dy + torso.dy,
    },
    headTransform: {
      rotate: neck.rotate + head.rotate,
      dx: neck.dx + head.dx,
      dy: neck.dy + head.dy,
    },
    faceSlot: config.faceId,
    facialHairSlot: config.facialHairId ?? null,
    accessorySlot: config.accessoryId ?? null,
  };
}
