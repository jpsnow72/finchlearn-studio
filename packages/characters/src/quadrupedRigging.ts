/**
 * Quadruped custom character rigging (Studio #360, Phase 1).
 *
 * Parallel to rigging.ts: reuses the #74 / #532 flow (auto-detect first
 * pass from image bounds, pin fine-tune on ghost overlay, bone lengths
 * derived from pins, segmented parts when art separates, honest
 * puppet-warp fallback when it does not) with the 18-pin side-view
 * quadruped pin set and dog/cat proportion presets.
 *
 * Far-side legs mirror the near legs with a small preset offset and
 * take no pins. Parts split at real pivots (shoulder/hip, elbow/stifle,
 * wrist/hock) per the #371 pivot lesson.
 */
import {
  QUADRUPED_BONES,
  QUADRUPED_PRESETS,
  quadrupedBonesForPreset,
  type QuadrupedBoneId,
  type QuadrupedPresetId,
} from "./quadrupedSkeleton.js";
import type { QuadrupedCharacterDef } from "./quadrupedDefs.js";
import {
  CHARACTER_SPACE,
  clampPin,
  type ImageBounds,
  type PinPoint,
  type RigPartImage,
  type RigQuality,
  type RigRenderMode,
  type RigSourceKind,
  type SegmentationDecision,
} from "./rigging.js";

// ---------------------------------------------------------------------------
// 18-pin quadruped pin set (side view, normalized 0 to 1)
// ---------------------------------------------------------------------------

export const QUADRUPED_PIN_IDS = [
  "nose",
  "jaw",
  "forehead",
  "earTipNear",
  "neckBase",
  "withers",
  "midBack",
  "hipTop",
  "tailBase",
  "tailMid",
  "tailTip",
  "frontShoulder",
  "frontElbow",
  "frontPaw",
  "hindHip",
  "hindStifle",
  "hindHock",
  "hindPaw",
] as const;

export type QuadrupedPinId = (typeof QUADRUPED_PIN_IDS)[number];

export const QUADRUPED_PIN_LABELS: Record<QuadrupedPinId, string> = {
  nose: "Nose",
  jaw: "Jaw",
  forehead: "Forehead",
  earTipNear: "Near ear tip",
  neckBase: "Neck base",
  withers: "Withers",
  midBack: "Mid back",
  hipTop: "Hip top",
  tailBase: "Tail base",
  tailMid: "Tail mid",
  tailTip: "Tail tip",
  frontShoulder: "Front shoulder",
  frontElbow: "Front elbow",
  frontPaw: "Front paw",
  hindHip: "Hind hip",
  hindStifle: "Hind stifle",
  hindHock: "Hind hock",
  hindPaw: "Hind paw",
};

export type QuadrupedPinSet = Record<QuadrupedPinId, PinPoint>;

/** Ghost skeleton segments drawn between pins in the quadruped wizard overlay. */
export const QUADRUPED_PIN_SEGMENTS: [QuadrupedPinId, QuadrupedPinId][] = [
  ["tailTip", "tailMid"],
  ["tailMid", "tailBase"],
  ["tailBase", "hipTop"],
  ["hipTop", "midBack"],
  ["midBack", "withers"],
  ["withers", "neckBase"],
  ["neckBase", "forehead"],
  ["forehead", "nose"],
  ["forehead", "jaw"],
  ["forehead", "earTipNear"],
  ["withers", "frontShoulder"],
  ["frontShoulder", "frontElbow"],
  ["frontElbow", "frontPaw"],
  ["hipTop", "hindHip"],
  ["hindHip", "hindStifle"],
  ["hindStifle", "hindHock"],
  ["hindHock", "hindPaw"],
];

// ---------------------------------------------------------------------------
// First-pass joint detection (side view, dog and cat presets)
// ---------------------------------------------------------------------------

/**
 * First-pass quadruped joint detection inside the measured image bounds,
 * mirroring detectJoints(bounds). Side-on facing right (tail left, nose right).
 *
 * Dog preset: longer legs, level back, tail mid-carriage.
 * Cat preset: shorter legs, higher tail base/carriage, larger head ratio.
 */
export function detectQuadrupedJoints(
  bounds: ImageBounds,
  preset: QuadrupedPresetId = "dog",
): QuadrupedPinSet {
  const box = bounds.content ?? { left: 0, top: 0, right: 1, bottom: 1 };
  const w = Math.max(0.05, box.right - box.left);
  const h = Math.max(0.05, box.bottom - box.top);
  const at = (fx: number, fy: number): PinPoint =>
    clampPin({ x: box.left + fx * w, y: box.top + fy * h });

  if (preset === "cat") {
    return {
      nose: at(0.92, 0.36),
      jaw: at(0.88, 0.43),
      forehead: at(0.81, 0.28),
      earTipNear: at(0.79, 0.14),
      neckBase: at(0.72, 0.42),
      withers: at(0.64, 0.48),
      midBack: at(0.49, 0.47),
      hipTop: at(0.34, 0.46),
      tailBase: at(0.28, 0.43),
      tailMid: at(0.18, 0.28),
      tailTip: at(0.10, 0.14),
      frontShoulder: at(0.66, 0.56),
      frontElbow: at(0.66, 0.77),
      frontPaw: at(0.68, 0.98),
      hindHip: at(0.34, 0.56),
      hindStifle: at(0.32, 0.70),
      hindHock: at(0.30, 0.83),
      hindPaw: at(0.34, 0.98),
    };
  }

  // Dog preset: longer legs (shoulder higher -> longer leg span), level back, mid-carriage tail.
  return {
    nose: at(0.95, 0.28),
    jaw: at(0.90, 0.35),
    forehead: at(0.83, 0.20),
    earTipNear: at(0.79, 0.10),
    neckBase: at(0.74, 0.34),
    withers: at(0.66, 0.39),
    midBack: at(0.49, 0.40),
    hipTop: at(0.32, 0.41),
    tailBase: at(0.26, 0.42),
    tailMid: at(0.16, 0.38),
    tailTip: at(0.07, 0.34),
    frontShoulder: at(0.67, 0.47),
    frontElbow: at(0.67, 0.72),
    frontPaw: at(0.70, 0.98),
    hindHip: at(0.33, 0.48),
    hindStifle: at(0.31, 0.64),
    hindHock: at(0.29, 0.79),
    hindPaw: at(0.34, 0.98),
  };
}

// ---------------------------------------------------------------------------
// Bone map: 18 pins -> 24 quadruped bones in 200 x 400 character space
// ---------------------------------------------------------------------------

export interface QuadrupedBoneMapEntry {
  bone: QuadrupedBoneId;
  x: number;
  y: number;
}

export interface QuadrupedBoneMap {
  preset: QuadrupedPresetId;
  /** One entry per quadruped bone, in QUADRUPED_BONES order (24 entries). */
  joints: QuadrupedBoneMapEntry[];
  /** Segment lengths in character space units, keyed by child bone. */
  lengths: Partial<Record<QuadrupedBoneId, number>>;
  /** Proportion scale per segment relative to the preset skeleton (1 = standard). */
  proportions: Partial<Record<QuadrupedBoneId, number>>;
}

function mid(a: PinPoint, b: PinPoint): PinPoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Derive all 24 quadruped bone joints in 200 x 400 character space from the
 * 18 side-view pins. Far-side legs mirror the near legs with the preset's
 * farLegOffset and take no pins.
 */
export function quadrupedBoneMapFromPins(
  pins: QuadrupedPinSet,
  preset: QuadrupedPresetId = "dog",
): QuadrupedBoneMap {
  const presetSpec = QUADRUPED_PRESETS[preset] ?? QUADRUPED_PRESETS.dog;
  const standardBones = quadrupedBonesForPreset(preset);
  const standardById = new Map(standardBones.map((b) => [b.id, { x: b.x, y: b.y }]));

  const minX = Math.min(pins.tailTip.x, pins.hindPaw.x, pins.hindHock.x);
  const maxX = Math.max(pins.nose.x, pins.frontPaw.x, pins.forehead.x);
  const minY = Math.min(pins.earTipNear.y, pins.forehead.y, pins.tailTip.y);
  const maxY = Math.max(pins.frontPaw.y, pins.hindPaw.y);

  const spanX = Math.max(0.05, maxX - minX);
  const spanY = Math.max(0.05, maxY - minY);
  const centreX = (minX + maxX) / 2;

  // Target horizontal span ~156 units inside 200 width, ground paw at y=386.
  const targetH = preset === "cat" ? 132 : 162;
  const scaleX = 156 / spanX;
  const scaleY = targetH / spanY;
  const toSpace = (p: PinPoint): { x: number; y: number } => ({
    x: CHARACTER_SPACE.width / 2 + (p.x - centreX) * scaleX,
    y: 386 - (maxY - p.y) * scaleY,
  });

  const hips = toSpace(mid(pins.hipTop, pins.hindHip));
  const spine = toSpace(pins.midBack);
  const chest = toSpace(mid(pins.withers, pins.frontShoulder));
  const root = { x: (hips.x + chest.x) / 2, y: (hips.y + chest.y) / 2 };
  const neck = toSpace(pins.neckBase);
  const head = toSpace(pins.forehead);
  const jaw = toSpace(pins.jaw);
  const earR = toSpace(pins.earTipNear);
  const earL = { x: earR.x - 6, y: earR.y + 2 };

  const tail1 = toSpace(pins.tailBase);
  const tail2 = toSpace(pins.tailMid);
  const tail3 = toSpace(pins.tailTip);

  const frontNearLegUpper = toSpace(pins.frontShoulder);
  const frontNearLegLower = toSpace(pins.frontElbow);
  const frontNearPaw = toSpace(pins.frontPaw);

  const hindNearLegUpper = toSpace(pins.hindHip);
  // Lower hind joint sits at the hock/stifle midpoint so upper/lower split at real pivot.
  const hindNearLegLower = toSpace(mid(pins.hindStifle, pins.hindHock));
  const hindNearPaw = toSpace(pins.hindPaw);

  const { dx: farDx, dy: farDy } = presetSpec.farLegOffset;

  const jointFor: Record<QuadrupedBoneId, { x: number; y: number }> = {
    root,
    hips,
    spine,
    chest,
    neck,
    head,
    jaw,
    earL,
    earR,
    tail1,
    tail2,
    tail3,
    frontNearLegUpper,
    frontNearLegLower,
    frontNearPaw,
    frontFarLegUpper: { x: frontNearLegUpper.x + farDx, y: frontNearLegUpper.y + farDy },
    frontFarLegLower: { x: frontNearLegLower.x + farDx, y: frontNearLegLower.y + farDy },
    frontFarPaw: { x: frontNearPaw.x + farDx, y: frontNearPaw.y + farDy },
    hindNearLegUpper,
    hindNearLegLower,
    hindNearPaw,
    hindFarLegUpper: { x: hindNearLegUpper.x + farDx, y: hindNearLegUpper.y + farDy },
    hindFarLegLower: { x: hindNearLegLower.x + farDx, y: hindNearLegLower.y + farDy },
    hindFarPaw: { x: hindNearPaw.x + farDx, y: hindNearPaw.y + farDy },
  };

  const joints: QuadrupedBoneMapEntry[] = QUADRUPED_BONES.map((b) => ({
    bone: b.id,
    x: Math.round(jointFor[b.id].x * 10) / 10,
    y: Math.round(jointFor[b.id].y * 10) / 10,
  }));

  const byBone = new Map(joints.map((j) => [j.bone, j]));
  const lengths: Partial<Record<QuadrupedBoneId, number>> = {};
  const proportions: Partial<Record<QuadrupedBoneId, number>> = {};

  for (const b of QUADRUPED_BONES) {
    if (!b.parent) continue;
    const child = byBone.get(b.id);
    const parent = byBone.get(b.parent);
    const stdChild = standardById.get(b.id);
    const stdParent = standardById.get(b.parent);
    if (!child || !parent || !stdChild || !stdParent) continue;
    const len = Math.hypot(child.x - parent.x, child.y - parent.y);
    const stdLen = Math.hypot(stdChild.x - stdParent.x, stdChild.y - stdParent.y);
    lengths[b.id] = Math.round(len * 10) / 10;
    proportions[b.id] = stdLen > 0 ? Math.round((len / stdLen) * 100) / 100 : 1;
  }

  return { preset, joints, lengths, proportions };
}

/**
 * Apply user proportion adjustments (segment scale factors) to a quadruped
 * bone map. Adjusting a parent segment shifts its subtree so the rig stays
 * connected. Pure: does not mutate the input map.
 */
export function withQuadrupedProportions(
  map: QuadrupedBoneMap,
  adjustments: Partial<Record<QuadrupedBoneId, number>>,
): QuadrupedBoneMap {
  const standardBones = quadrupedBonesForPreset(map.preset);
  const standardById = new Map(standardBones.map((b) => [b.id, { x: b.x, y: b.y }]));
  const pos = new Map<QuadrupedBoneId, { x: number; y: number }>(
    map.joints.map((j) => [j.bone, { x: j.x, y: j.y }]),
  );

  for (const b of QUADRUPED_BONES) {
    const factor = adjustments[b.id];
    if (!b.parent || factor === undefined || factor === 1) continue;
    const parent = pos.get(b.parent);
    const self = pos.get(b.id);
    if (!parent || !self) continue;
    const dx = (self.x - parent.x) * (factor - 1);
    const dy = (self.y - parent.y) * (factor - 1);
    const subtree: QuadrupedBoneId[] = [b.id];
    for (let i = 0; i < subtree.length; i += 1) {
      for (const child of QUADRUPED_BONES) {
        if (child.parent === subtree[i] && !subtree.includes(child.id)) {
          subtree.push(child.id);
        }
      }
    }
    for (const id of subtree) {
      const p = pos.get(id);
      if (p) pos.set(id, { x: p.x + dx, y: p.y + dy });
    }
  }

  const joints: QuadrupedBoneMapEntry[] = QUADRUPED_BONES.map((b) => {
    const p = pos.get(b.id) ?? { x: 0, y: 0 };
    return { bone: b.id, x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 };
  });
  const byBone = new Map(joints.map((j) => [j.bone, j]));
  const lengths: Partial<Record<QuadrupedBoneId, number>> = {};
  const proportions: Partial<Record<QuadrupedBoneId, number>> = {};

  for (const b of QUADRUPED_BONES) {
    if (!b.parent) continue;
    const child = byBone.get(b.id);
    const parent = byBone.get(b.parent);
    const stdChild = standardById.get(b.id);
    const stdParent = standardById.get(b.parent);
    if (!child || !parent || !stdChild || !stdParent) continue;
    const len = Math.hypot(child.x - parent.x, child.y - parent.y);
    const stdLen = Math.hypot(stdChild.x - stdParent.x, stdChild.y - stdParent.y);
    lengths[b.id] = Math.round(len * 10) / 10;
    proportions[b.id] = stdLen > 0 ? Math.round((len / stdLen) * 100) / 100 : 1;
  }

  return { preset: map.preset, joints, lengths, proportions };
}

/** Ghost skeleton segments in character space, for previews and tests. */
export function quadrupedBoneMapSegments(
  map: QuadrupedBoneMap,
): { from: QuadrupedBoneMapEntry; to: QuadrupedBoneMapEntry }[] {
  const byBone = new Map(map.joints.map((j) => [j.bone, j]));
  const out: { from: QuadrupedBoneMapEntry; to: QuadrupedBoneMapEntry }[] = [];
  for (const b of QUADRUPED_BONES) {
    if (!b.parent) continue;
    const from = byBone.get(b.parent);
    const to = byBone.get(b.id);
    if (from && to) out.push({ from, to });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Custom quadruped rig and def
// ---------------------------------------------------------------------------

export interface CustomQuadrupedRig {
  sourceKind: Exclude<RigSourceKind, "svg-template">;
  preset: QuadrupedPresetId;
  baseImageRef?: string;
  imageSize?: { width: number; height: number };
  parts?: RigPartImage[];
  pins: QuadrupedPinSet;
  detectedPins: QuadrupedPinSet;
  userAdjustedPins: QuadrupedPinId[];
  boneMap: QuadrupedBoneMap;
  mode: RigRenderMode;
  quality: RigQuality;
  qualityNote: string;
  derivedAt: string;
}

export interface CustomQuadrupedCharacterDef extends QuadrupedCharacterDef {
  customRig: CustomQuadrupedRig;
}

export function isCustomQuadrupedCharacter(
  def: QuadrupedCharacterDef | CustomQuadrupedCharacterDef | null | undefined,
): def is CustomQuadrupedCharacterDef {
  return (
    typeof def === "object" &&
    def !== null &&
    def.bodyPlan === "quadruped" &&
    typeof (def as CustomQuadrupedCharacterDef).customRig === "object" &&
    (def as CustomQuadrupedCharacterDef).customRig !== null
  );
}

export function buildQuadrupedRig(input: {
  sourceKind: Exclude<RigSourceKind, "svg-template">;
  preset: QuadrupedPresetId;
  pins: QuadrupedPinSet;
  detectedPins?: QuadrupedPinSet;
  userAdjustedPins?: QuadrupedPinId[];
  decision: SegmentationDecision;
  baseImageRef?: string;
  imageSize?: { width: number; height: number };
  parts?: RigPartImage[];
  derivedAt?: string;
}): CustomQuadrupedRig {
  const boneMap = quadrupedBoneMapFromPins(input.pins, input.preset);
  const rig: CustomQuadrupedRig = {
    sourceKind: input.sourceKind,
    preset: input.preset,
    pins: input.pins,
    detectedPins: input.detectedPins ?? input.pins,
    userAdjustedPins: input.userAdjustedPins ?? [],
    boneMap,
    mode: input.decision.mode,
    quality: input.decision.quality,
    qualityNote: input.decision.qualityNote,
    derivedAt: input.derivedAt ?? new Date(0).toISOString(),
  };
  if (input.baseImageRef !== undefined) rig.baseImageRef = input.baseImageRef;
  if (input.imageSize !== undefined) rig.imageSize = input.imageSize;
  if (input.parts !== undefined) rig.parts = input.parts;
  return rig;
}

export function withQuadrupedPins(
  rig: CustomQuadrupedRig,
  pins: QuadrupedPinSet,
): CustomQuadrupedRig {
  const adjusted = QUADRUPED_PIN_IDS.filter(
    (id) =>
      Math.abs(pins[id].x - rig.detectedPins[id].x) > 0.001 ||
      Math.abs(pins[id].y - rig.detectedPins[id].y) > 0.001,
  );
  return {
    ...rig,
    pins,
    userAdjustedPins: adjusted,
    boneMap: quadrupedBoneMapFromPins(pins, rig.preset),
  };
}

export function rederiveQuadrupedRig(
  previous: CustomQuadrupedRig,
  input: {
    detected: QuadrupedPinSet;
    decision: SegmentationDecision;
    baseImageRef: string;
    imageSize?: { width: number; height: number };
    derivedAt?: string;
  },
): CustomQuadrupedRig {
  const oldDetected = previous.detectedPins ?? previous.pins;
  const merged = {} as QuadrupedPinSet;
  for (const id of QUADRUPED_PIN_IDS) {
    if (previous.userAdjustedPins.includes(id)) {
      const delta = {
        x: previous.pins[id].x - oldDetected[id].x,
        y: previous.pins[id].y - oldDetected[id].y,
      };
      merged[id] = clampPin({
        x: input.detected[id].x + delta.x,
        y: input.detected[id].y + delta.y,
      });
    } else {
      merged[id] = { ...input.detected[id] };
    }
  }
  const boneMap = quadrupedBoneMapFromPins(merged, previous.preset);
  return {
    ...previous,
    pins: merged,
    detectedPins: input.detected,
    boneMap,
    mode: input.decision.mode,
    quality: input.decision.quality,
    qualityNote: input.decision.qualityNote,
    baseImageRef: input.baseImageRef,
    derivedAt: input.derivedAt ?? previous.derivedAt,
    ...(input.imageSize !== undefined ? { imageSize: input.imageSize } : {}),
  };
}

export function isValidQuadrupedCharacterDef(
  def: unknown,
): def is QuadrupedCharacterDef {
  if (!def || typeof def !== "object") return false;
  const d = def as QuadrupedCharacterDef;
  if (typeof d.id !== "string" || typeof d.name !== "string") return false;
  if (d.bodyPlan !== "quadruped") return false;
  if (d.preset !== "dog" && d.preset !== "cat") return false;
  if (!d.coat || typeof d.coat.primary !== "string") return false;
  return true;
}

export function isValidCustomQuadrupedDef(
  def: unknown,
): def is CustomQuadrupedCharacterDef {
  if (!isValidQuadrupedCharacterDef(def)) return false;
  const rig = (def as CustomQuadrupedCharacterDef).customRig;
  if (!rig || typeof rig !== "object") return false;
  if (!rig.pins || typeof rig.pins !== "object") return false;
  for (const id of QUADRUPED_PIN_IDS) {
    const p = rig.pins[id];
    if (!p || typeof p.x !== "number" || typeof p.y !== "number") return false;
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
  }
  if (!Array.isArray(rig.boneMap?.joints)) return false;
  if (rig.boneMap.joints.length !== QUADRUPED_BONES.length) return false;
  if (rig.mode !== "segmented" && rig.mode !== "puppet-warp") return false;
  return true;
}
