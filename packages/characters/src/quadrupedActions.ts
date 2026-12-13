/**
 * Quadruped actions as data (Studio #360, Phase 1).
 *
 * Parallel to actions.ts, using the exact same ActionDef shape
 * (name, durationMs, loop, keys) over QuadrupedBoneId. Phase 1 ships
 * ONLY the four approved Phase 1 actions:
 *   - idle (breathing + ear twitches, procedural phase-driven refinement)
 *   - sit
 *   - lie-down
 *   - tail-wag (loop, procedural phase-driven wave, also usable as an overlay on idle)
 *
 * Walk/trot gaits, bark/meow, and head-tilt are Phase 2 (#582) and
 * intentionally excluded here.
 */
import { sampleTrack, type KeyframeTrack } from "@finch-studio/motion";
import {
  QUADRUPED_BONE_IDS,
  addBoneTransforms,
  completeQuadrupedPose,
  type BoneTransform,
  type QuadrupedBoneId,
  type QuadrupedPose,
} from "./quadrupedSkeleton.js";

export type QuadrupedActionName = "idle" | "sit" | "lie-down" | "tail-wag";

export const QUADRUPED_ACTION_NAMES: QuadrupedActionName[] = [
  "idle",
  "sit",
  "lie-down",
  "tail-wag",
];

export interface QuadrupedBoneKey {
  atMs: number;
  rotate?: number;
  dx?: number;
  dy?: number;
}

export interface QuadrupedActionDef {
  name: QuadrupedActionName;
  durationMs: number;
  loop: boolean;
  keys: Partial<Record<QuadrupedBoneId, QuadrupedBoneKey[]>>;
}

const K = (atMs: number, rotate = 0, dx = 0, dy = 0): QuadrupedBoneKey => ({
  atMs,
  rotate,
  dx,
  dy,
});

export const QUADRUPED_ACTIONS: Record<QuadrupedActionName, QuadrupedActionDef> = {
  idle: {
    name: "idle",
    durationMs: 2800,
    loop: true,
    keys: {
      root: [K(0, 0, 0, 0), K(1400, 0, 0, 2.5), K(2800, 0, 0, 0)],
      spine: [K(0, -1.2), K(1400, 1.2), K(2800, -1.2)],
      chest: [K(0, -1.5, 0, 0), K(1400, 1.5, 0, 1.5), K(2800, -1.5, 0, 0)],
      neck: [K(0, 1.5), K(1400, -1.5), K(2800, 1.5)],
      head: [K(0, -2), K(1400, 2), K(2800, -2)],
      earR: [K(0, 0), K(1900, 0), K(2050, -14), K(2200, 4), K(2350, 0), K(2800, 0)],
      earL: [K(0, 0), K(1960, 0), K(2110, -10), K(2260, 3), K(2400, 0), K(2800, 0)],
      tail1: [K(0, -4), K(1400, 4), K(2800, -4)],
      tail2: [K(0, -6), K(1400, 6), K(2800, -6)],
    },
  },
  sit: {
    name: "sit",
    durationMs: 900,
    loop: false,
    keys: {
      root: [K(0, 0, 0, 0), K(900, 0, 0, 22)],
      hips: [K(0, 0, 0, 0), K(900, -32, -4, 18)],
      spine: [K(0, 0), K(900, -12)],
      chest: [K(0, 0), K(900, 14)],
      neck: [K(0, 0), K(900, 18)],
      head: [K(0, 0), K(900, 10)],
      hindNearLegUpper: [K(0, 0), K(900, 68)],
      hindNearLegLower: [K(0, 0), K(900, -76)],
      hindNearPaw: [K(0, 0), K(900, 40)],
      hindFarLegUpper: [K(0, 0), K(900, 66)],
      hindFarLegLower: [K(0, 0), K(900, -74)],
      hindFarPaw: [K(0, 0), K(900, 40)],
      frontNearLegUpper: [K(0, 0), K(900, 16)],
      frontNearLegLower: [K(0, 0), K(900, 10)],
      frontFarLegUpper: [K(0, 0), K(900, 16)],
      frontFarLegLower: [K(0, 0), K(900, 10)],
      tail1: [K(0, 0), K(900, 26)],
      tail2: [K(0, 0), K(900, 12)],
    },
  },
  "lie-down": {
    name: "lie-down",
    durationMs: 1100,
    loop: false,
    keys: {
      root: [K(0, 0, 0, 0), K(1100, 0, 0, 56)],
      hips: [K(0, 0), K(1100, -4)],
      spine: [K(0, 0), K(1100, 2)],
      chest: [K(0, 0), K(1100, 4)],
      neck: [K(0, 0), K(1100, 10)],
      head: [K(0, 0), K(1100, -8)],
      frontNearLegUpper: [K(0, 0), K(1100, -78)],
      frontNearLegLower: [K(0, 0), K(1100, -10)],
      frontNearPaw: [K(0, 0), K(1100, 12)],
      frontFarLegUpper: [K(0, 0), K(1100, -74)],
      frontFarLegLower: [K(0, 0), K(1100, -10)],
      frontFarPaw: [K(0, 0), K(1100, 12)],
      hindNearLegUpper: [K(0, 0), K(1100, 82)],
      hindNearLegLower: [K(0, 0), K(1100, -86)],
      hindNearPaw: [K(0, 0), K(1100, 16)],
      hindFarLegUpper: [K(0, 0), K(1100, 80)],
      hindFarLegLower: [K(0, 0), K(1100, -84)],
      hindFarPaw: [K(0, 0), K(1100, 16)],
      tail1: [K(0, 0), K(1100, -14)],
      tail2: [K(0, 0), K(1100, 10)],
      tail3: [K(0, 0), K(1100, 8)],
    },
  },
  "tail-wag": {
    name: "tail-wag",
    durationMs: 520,
    loop: true,
    keys: {
      tail1: [K(0, -18), K(260, 18), K(520, -18)],
      tail2: [K(0, -24), K(260, 24), K(520, -24)],
      tail3: [K(0, -28), K(260, 28), K(520, -28)],
      hips: [K(0, -2), K(260, 2), K(520, -2)],
    },
  },
};

function channelTrack(
  keys: QuadrupedBoneKey[],
  pick: (k: QuadrupedBoneKey) => number,
): KeyframeTrack {
  return {
    property: "x",
    keyframes: keys.map((k) => ({
      atMs: k.atMs,
      value: pick(k),
      easing: "ease-in-out" as const,
    })),
  };
}

/** Procedural phase-driven tail-wag overlay, composable onto idle or other poses. */
export function proceduralTailWagPose(tMs: number): QuadrupedPose {
  const phase = (tMs / 520) * Math.PI * 2;
  return {
    tail1: { rotate: Math.sin(phase) * 20, dx: 0, dy: 0 },
    tail2: { rotate: Math.sin(phase - 0.55) * 26, dx: 0, dy: 0 },
    tail3: { rotate: Math.sin(phase - 1.1) * 30, dx: 0, dy: 0 },
    hips: { rotate: Math.sin(phase) * 2.5, dx: 0, dy: 0 },
  };
}

/** Compose a base complete pose with a partial overlay pose. */
export function composeQuadrupedPoses(
  base: Record<QuadrupedBoneId, BoneTransform>,
  overlay: QuadrupedPose,
): Record<QuadrupedBoneId, BoneTransform> {
  const out = { ...base };
  for (const id of QUADRUPED_BONE_IDS) {
    const delta = overlay[id];
    if (delta) out[id] = addBoneTransforms(base[id], delta);
  }
  return out;
}

/**
 * Sample a quadruped action at tMs into a complete 24-bone pose.
 * Idle breathing and tail-wag include smooth procedural phase-driven
 * modulation, and tail-wag can be overlaid onto idle via opts.overlayTailWag.
 */
export function sampleQuadrupedAction(
  action: QuadrupedActionDef,
  tMs: number,
  opts?: { overlayTailWag?: boolean },
): Record<QuadrupedBoneId, BoneTransform> {
  if (action.name === "tail-wag") {
    return completeQuadrupedPose(proceduralTailWagPose(tMs));
  }

  const t = action.loop
    ? ((tMs % action.durationMs) + action.durationMs) % action.durationMs
    : Math.min(Math.max(tMs, 0), action.durationMs);

  const pose: QuadrupedPose = {};
  (Object.keys(action.keys) as QuadrupedBoneId[]).forEach((bone) => {
    const keys = action.keys[bone];
    if (!keys || keys.length === 0) return;
    const sorted = [...keys].sort((a, b) => a.atMs - b.atMs);
    pose[bone] = {
      rotate: sampleTrack(channelTrack(sorted, (k) => k.rotate ?? 0), t),
      dx: sampleTrack(channelTrack(sorted, (k) => k.dx ?? 0), t),
      dy: sampleTrack(channelTrack(sorted, (k) => k.dy ?? 0), t),
    };
  });

  let complete = completeQuadrupedPose(pose);

  if (action.name === "idle") {
    // Subtle phase-driven breathing shimmer on chest.
    const breathPhase = (tMs / 2800) * Math.PI * 2;
    complete = composeQuadrupedPoses(complete, {
      chest: { rotate: Math.sin(breathPhase) * 0.8, dx: 0, dy: Math.sin(breathPhase) * 0.8 },
    });
  }

  if (opts?.overlayTailWag) {
    complete = composeQuadrupedPoses(complete, proceduralTailWagPose(tMs));
  }

  return complete;
}

export function isQuadrupedActionName(name: string | undefined): name is QuadrupedActionName {
  return (
    name === "idle" ||
    name === "sit" ||
    name === "lie-down" ||
    name === "tail-wag"
  );
}

/** Map any scene action string safely onto a valid quadruped Phase 1 action. */
export function quadrupedActionFor(name: string | undefined): QuadrupedActionName {
  return isQuadrupedActionName(name) ? name : "idle";
}

// ---------------------------------------------------------------------------
// Quadruped action picker catalogue (filtered by bodyPlan in actions.ts)
// ---------------------------------------------------------------------------

export type QuadrupedActionGroupId = "basics" | "reactions";

export const QUADRUPED_ACTION_GROUP_ORDER: QuadrupedActionGroupId[] = [
  "basics",
  "reactions",
];

export const QUADRUPED_ACTION_GROUP_LABELS: Record<QuadrupedActionGroupId, string> = {
  basics: "Basics",
  reactions: "Reactions",
};

export interface QuadrupedActionCatalogueEntry {
  name: QuadrupedActionName;
  label: string;
  hint: string;
  group: QuadrupedActionGroupId;
  loops: boolean;
}

export const QUADRUPED_ACTION_CATALOGUE: QuadrupedActionCatalogueEntry[] = [
  {
    name: "idle",
    label: "Idle",
    hint: "Gentle breathing and ear twitches",
    group: "basics",
    loops: true,
  },
  {
    name: "sit",
    label: "Sit",
    hint: "Seated side-view pose",
    group: "basics",
    loops: false,
  },
  {
    name: "lie-down",
    label: "Lie down",
    hint: "Resting low on the ground",
    group: "basics",
    loops: false,
  },
  {
    name: "tail-wag",
    label: "Tail wag",
    hint: "Happy wagging tail cycle",
    group: "reactions",
    loops: true,
  },
];

export function groupedQuadrupedActionCatalogue(): {
  group: QuadrupedActionGroupId;
  label: string;
  entries: QuadrupedActionCatalogueEntry[];
}[] {
  return QUADRUPED_ACTION_GROUP_ORDER.map((group) => ({
    group,
    label: QUADRUPED_ACTION_GROUP_LABELS[group],
    entries: QUADRUPED_ACTION_CATALOGUE.filter((e) => e.group === group),
  }));
}
