/**
 * customRigging.ts: Custom character rigging port for studio-next (issue #532).
 *
 * Ports the segmented rigging, pin/joint placement, named-layer SVG template
 * auto-rig, part-to-joint binding, and static/keyframed pose model from
 * @finch-studio/characters into studio-next, gated behind
 * `filmcraft-custom-rigging` (default: false).
 *
 * Emits the FilmCraft `ItemKind::RiggedCharacter` payload shape:
 * - parts: name, source (media ItemId), source_rect { x, y, width, height },
 *   pivot [x, y], z_order, joint (optional joint name)
 * - joints: name, parent (optional joint name), pivot [x, y], rest_rotation (degrees)
 * - palette_zones: map of zone name to hex color (compatible with defs.ts)
 * - pose: map of joint name to rotation offset in degrees
 */
import {
  BONES,
  PIN_IDS,
  PIN_LABELS,
  PIN_SEGMENTS,
  buildRig,
  clampPin,
  decideRigMode,
  detectJoints,
  matchSvgTemplate,
  rigFromSvgTemplate,
  type BoneId,
  type CustomCharacterDef,
  type CustomRig,
  type ImageBounds,
  type PinId,
  type PinPoint,
  type PinSet,
  type SvgTemplateMatch,
} from "@finch-studio/characters";
import {
  loadCustomCharacters,
  saveCustomCharacters,
  upsertCustomCharacter,
} from "../customCharacters";
import { isStudioNextFeatureEnabled, type StudioNextFlagOverrides } from "./featureFlags";

export const CUSTOM_RIGGING_FLAG = "filmcraft-custom-rigging" as const;

export function isCustomRiggingEnabled(
  flags?: StudioNextFlagOverrides | Partial<Record<string, boolean>> | null,
): boolean {
  return isStudioNextFeatureEnabled(flags, CUSTOM_RIGGING_FLAG);
}

// ---------------------------------------------------------------------------
// FilmCraft ItemKind::RiggedCharacter payload types
// ---------------------------------------------------------------------------

export interface RiggedCharacterSourceRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RiggedCharacterPartPayload {
  name: string;
  source: string;
  source_rect: RiggedCharacterSourceRect;
  pivot: [number, number];
  z_order: number;
  joint?: string;
}

export interface RiggedCharacterJointPayload {
  name: string;
  parent?: string;
  pivot: [number, number];
  rest_rotation: number;
}

export type RiggedCharacterPaletteZones = Record<string, string>;
export type RiggedCharacterPose = Record<string, number>;

export interface RiggedCharacterClipPayload {
  parts: RiggedCharacterPartPayload[];
  joints: RiggedCharacterJointPayload[];
  palette_zones: RiggedCharacterPaletteZones;
  pose: RiggedCharacterPose;
}

export interface PoseKeyframe {
  timeMs: number;
  pose: RiggedCharacterPose;
}

// ---------------------------------------------------------------------------
// Studio-next rigging editor state
// ---------------------------------------------------------------------------

export interface StudioNextRiggingState {
  defId: string;
  name: string;
  sourceItemId: string;
  rig: CustomRig;
  /** Part-to-joint bindings: part name -> joint name. */
  partJoints: Record<string, string | undefined>;
  /** Palette zones compatible with packages/characters/src/defs.ts. */
  paletteZones: RiggedCharacterPaletteZones;
  /** Static pose: joint name -> rotation offset in degrees. */
  pose: RiggedCharacterPose;
  /** Optional pose keyframes in ms. */
  poseKeyframes: PoseKeyframe[];
}

export const DEFAULT_PALETTE_ZONES: RiggedCharacterPaletteZones = {
  skin: "#D9A066",
  hair: "#1F2430",
  top: "#274690",
  bottom: "#274690",
  shoes: "#1F2430",
};

const SLOT_TO_DEFAULT_JOINT: Record<string, BoneId> = {
  hairBack: "head",
  head: "head",
  face: "head",
  hairFront: "head",
  neck: "neck",
  torso: "torso",
  armUpperL: "armUpperL",
  armLowerL: "armLowerL",
  handL: "armLowerL",
  armUpperR: "armUpperR",
  armLowerR: "armLowerR",
  handR: "armLowerR",
  legUpperL: "legUpperL",
  legLowerL: "legLowerL",
  shoeL: "legLowerL",
  legUpperR: "legUpperR",
  legLowerR: "legLowerR",
  shoeR: "legLowerR",
};

function defaultPartJointsForRig(rig: CustomRig): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  const parts = rig.parts ?? [];
  if (parts.length > 0) {
    for (const part of parts) {
      out[part.slot] = SLOT_TO_DEFAULT_JOINT[part.slot] ?? "torso";
    }
  } else {
    out["body"] = "root";
  }
  return out;
}

export function createRiggingStateFromBounds(options: {
  defId: string;
  name: string;
  sourceItemId: string;
  bounds: ImageBounds;
  parts?: Array<{ slot: string; ref: string }>;
  paletteZones?: RiggedCharacterPaletteZones;
}): StudioNextRiggingState {
  const pins = detectJoints(options.bounds);
  const parts = options.parts ?? [];
  const decision = decideRigMode({
    sourceKind: parts.length > 0 ? "parts" : "single",
    partCount: parts.length,
    hasTransparency: true,
  });
  const rig = buildRig({
    sourceKind: parts.length > 0 ? "part-pngs" : "single-png",
    pins,
    detectedPins: pins,
    decision,
    baseImageRef: options.sourceItemId,
    imageSize: { width: options.bounds.width, height: options.bounds.height },
    ...(parts.length > 0 ? { parts } : {}),
  });
  return {
    defId: options.defId,
    name: options.name,
    sourceItemId: options.sourceItemId,
    rig,
    partJoints: defaultPartJointsForRig(rig),
    paletteZones: { ...DEFAULT_PALETTE_ZONES, ...options.paletteZones },
    pose: {},
    poseKeyframes: [],
  };
}

export function createRiggingStateFromSvgTemplate(options: {
  defId: string;
  name: string;
  sourceItemId: string;
  svgText: string;
  paletteZones?: RiggedCharacterPaletteZones;
}): { state: StudioNextRiggingState; match: SvgTemplateMatch } | { state: null; match: SvgTemplateMatch } {
  const match = matchSvgTemplate(options.svgText);
  const rig = rigFromSvgTemplate(options.svgText);
  if (!rig) {
    return { state: null, match };
  }
  return {
    state: {
      defId: options.defId,
      name: options.name,
      sourceItemId: options.sourceItemId,
      rig,
      partJoints: defaultPartJointsForRig(rig),
      paletteZones: { ...DEFAULT_PALETTE_ZONES, ...options.paletteZones },
      pose: {},
      poseKeyframes: [],
    },
    match,
  };
}

export function adjustPin(
  state: StudioNextRiggingState,
  pinId: PinId,
  point: PinPoint,
): StudioNextRiggingState {
  const nextPins: PinSet = {
    ...state.rig.pins,
    [pinId]: clampPin(point),
  };
  const nextRig = buildRig({
    sourceKind: state.rig.sourceKind,
    pins: nextPins,
    detectedPins: state.rig.detectedPins,
    decision: {
      mode: state.rig.mode,
      quality: state.rig.quality,
      qualityNote: state.rig.qualityNote,
      reason: "",
    },
    baseImageRef: state.rig.baseImageRef,
    imageSize: state.rig.imageSize,
    ...(state.rig.parts ? { parts: state.rig.parts } : {}),
  });
  return {
    ...state,
    rig: nextRig,
  };
}

export function bindPartToJoint(
  state: StudioNextRiggingState,
  partName: string,
  jointName: string | undefined,
): StudioNextRiggingState {
  return {
    ...state,
    partJoints: {
      ...state.partJoints,
      [partName]: jointName,
    },
  };
}

export function setJointPoseRotation(
  state: StudioNextRiggingState,
  jointName: string,
  degrees: number,
): StudioNextRiggingState {
  const normalized = Number.isFinite(degrees) ? degrees : 0;
  return {
    ...state,
    pose: {
      ...state.pose,
      [jointName]: normalized,
    },
  };
}

export function resetPose(state: StudioNextRiggingState): StudioNextRiggingState {
  return {
    ...state,
    pose: {},
  };
}

// ---------------------------------------------------------------------------
// Pose keyframes & resolution
// ---------------------------------------------------------------------------

export function upsertPoseKeyframe(
  state: StudioNextRiggingState,
  timeMs: number,
  pose: RiggedCharacterPose,
): StudioNextRiggingState {
  const clampedTime = Math.max(0, Math.round(timeMs));
  const next = state.poseKeyframes.filter((kf) => kf.timeMs !== clampedTime);
  next.push({ timeMs: clampedTime, pose: { ...pose } });
  next.sort((a, b) => a.timeMs - b.timeMs);
  return {
    ...state,
    poseKeyframes: next,
  };
}

export function resolvePoseAtTime(
  staticPose: RiggedCharacterPose,
  keyframes: PoseKeyframe[] | undefined,
  timeMs: number,
): RiggedCharacterPose {
  if (!keyframes || keyframes.length === 0) {
    return { ...staticPose };
  }
  const sorted = [...keyframes].sort((a, b) => a.timeMs - b.timeMs);
  if (timeMs <= sorted[0].timeMs) {
    return { ...sorted[0].pose };
  }
  const last = sorted[sorted.length - 1];
  if (timeMs >= last.timeMs) {
    return { ...last.pose };
  }
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (timeMs >= a.timeMs && timeMs <= b.timeMs) {
      const span = b.timeMs - a.timeMs;
      const t = span > 0 ? (timeMs - a.timeMs) / span : 0;
      const joints = new Set([...Object.keys(a.pose), ...Object.keys(b.pose)]);
      const out: RiggedCharacterPose = {};
      for (const j of joints) {
        const va = a.pose[j] ?? 0;
        const vb = b.pose[j] ?? 0;
        out[j] = va + (vb - va) * t;
      }
      return out;
    }
  }
  return { ...staticPose };
}

// ---------------------------------------------------------------------------
// Emission to FilmCraft ItemKind::RiggedCharacter payload
// ---------------------------------------------------------------------------

export function emitRiggedCharacterPayload(
  state: StudioNextRiggingState,
  atTimeMs?: number,
): RiggedCharacterClipPayload {
  const joints: RiggedCharacterJointPayload[] = BONES.map((bone) => {
    const boneMap = state.rig.boneMap as Partial<Record<BoneId, { x: number; y: number }>>;
    const mapped = boneMap[bone.id];
    const pivot: [number, number] = mapped ? [mapped.x, mapped.y] : [bone.x, bone.y];
    return {
      name: bone.id,
      ...(bone.parent ? { parent: bone.parent } : {}),
      pivot,
      rest_rotation: 0,
    };
  });

  const { width, height } = state.rig.imageSize ?? { width: 200, height: 400 };
  const rigParts = state.rig.parts ?? [];
  const parts: RiggedCharacterPartPayload[] =
    rigParts.length > 0
      ? rigParts.map((part, index) => {
          const jointName = state.partJoints[part.slot];
          const joint = joints.find((j) => j.name === jointName);
          return {
            name: part.slot,
            source: state.sourceItemId,
            source_rect: { x: 0, y: 0, width, height },
            pivot: joint ? [...joint.pivot] : [width / 2, height / 2],
            z_order: index,
            ...(jointName ? { joint: jointName } : {}),
          };
        })
      : [
          {
            name: "body",
            source: state.sourceItemId,
            source_rect: { x: 0, y: 0, width, height },
            pivot: [width / 2, height / 2],
            z_order: 0,
            ...(state.partJoints["body"] ? { joint: state.partJoints["body"] } : {}),
          },
        ];

  const resolvedPose =
    typeof atTimeMs === "number" && state.poseKeyframes.length > 0
      ? resolvePoseAtTime(state.pose, state.poseKeyframes, atTimeMs)
      : { ...state.pose };

  return {
    parts,
    joints,
    palette_zones: { ...state.paletteZones },
    pose: resolvedPose,
  };
}

// ---------------------------------------------------------------------------
// Persistence via existing customCharacters.ts library
// ---------------------------------------------------------------------------

export function toCustomCharacterDef(state: StudioNextRiggingState): CustomCharacterDef {
  return {
    id: state.defId,
    name: state.name,
    family: "A",
    skin: state.paletteZones.skin ?? DEFAULT_PALETTE_ZONES.skin,
    hairColor: state.paletteZones.hair ?? DEFAULT_PALETTE_ZONES.hair,
    hairStyle: "short",
    topColor: state.paletteZones.top ?? DEFAULT_PALETTE_ZONES.top,
    bottomColor: state.paletteZones.bottom ?? DEFAULT_PALETTE_ZONES.bottom,
    shoeColor: state.paletteZones.shoes ?? DEFAULT_PALETTE_ZONES.shoes,
    accessory: "none",
    customRig: state.rig,
  };
}

export function saveStudioNextCustomCharacter(state: StudioNextRiggingState): boolean {
  const def = toCustomCharacterDef(state);
  const existing = loadCustomCharacters();
  const next = upsertCustomCharacter(existing, def);
  return saveCustomCharacters(next);
}

export function loadStudioNextCustomCharacters(): CustomCharacterDef[] {
  return loadCustomCharacters();
}

export function removeStudioNextCustomCharacter(defId: string): boolean {
  const existing = loadCustomCharacters();
  const next = existing.filter((d) => d.id !== defId);
  return saveCustomCharacters(next);
}

export { PIN_IDS, PIN_LABELS, PIN_SEGMENTS };
