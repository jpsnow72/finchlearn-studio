/**
 * QuadrupedCharacterFigure: segmented side-view renderer for quadruped
 * animal characters (Studio #360, Phase 1), parallel to RiggedCharacter
 * and CustomCharacterFigure.
 *
 * Shared 200 x 400 SVG stage space, ground at y=392, facing right at rest
 * (left-facing flips cleanly via scaleX(-1)).
 *
 * Layering contract (BRIEF-DESIGN.md):
 *  - Far-side legs (hindLegFar, frontLegFar) and tail base render BEHIND
 *    the torso, slightly darkened and offset so the figure reads as
 *    four-legged rather than two-legged.
 *  - Near-side legs split into three real pivoted segments (upper, lower,
 *    paw) rotating at shoulder/hip, elbow/stifle, and wrist/hock per #371.
 *  - Face reuses EYE_PATHS from expressions.ts; no mouth viseme shapes.
 */
import type { CSSProperties, ReactNode } from "react";
import {
  QUADRUPED_ACTIONS,
  composeQuadrupedPoses,
  sampleQuadrupedAction,
  type QuadrupedActionName,
} from "./quadrupedActions.js";
import type { QuadrupedCharacterDef } from "./quadrupedDefs.js";
import {
  EYE_PATHS,
  animalExpressionPoseOverlay,
  resolveAnimalExpression,
  type AnimalExpressionDef,
  type AnimalExpressionName,
} from "./quadrupedExpressions.js";
import {
  isCustomQuadrupedCharacter,
  type CustomQuadrupedCharacterDef,
  type QuadrupedBoneMap,
} from "./quadrupedRigging.js";
import {
  QUADRUPED_BONES,
  QUADRUPED_PART_SLOTS,
  QUADRUPED_PRESETS,
  quadrupedBonesForPreset,
  type BoneTransform,
  type QuadrupedBone,
  type QuadrupedBoneId,
  type QuadrupedPartSlot,
} from "./quadrupedSkeleton.js";
import type { WorldJoint } from "./CustomCharacterFigure.js";

/** Forward kinematics over all 24 quadruped bones. */
export function quadrupedWorldJoints(
  restSource: QuadrupedBoneMap | QuadrupedBone[],
  pose: Record<QuadrupedBoneId, BoneTransform>,
): Record<QuadrupedBoneId, WorldJoint> {
  const rest = new Map<QuadrupedBoneId, { x: number; y: number }>(
    Array.isArray(restSource)
      ? restSource.map((b) => [b.id, { x: b.x, y: b.y }])
      : restSource.joints.map((j) => [j.bone, { x: j.x, y: j.y }]),
  );
  const out = {} as Record<QuadrupedBoneId, WorldJoint>;
  for (const b of QUADRUPED_BONES) {
    const joint = rest.get(b.id) ?? { x: b.x, y: b.y };
    const tr = pose[b.id] ?? { rotate: 0, dx: 0, dy: 0 };
    if (!b.parent) {
      out[b.id] = { x: joint.x + tr.dx, y: joint.y + tr.dy, angle: tr.rotate };
      continue;
    }
    const parentRest = rest.get(b.parent) ?? { x: 100, y: 290 };
    const parent = out[b.parent];
    const localX = joint.x - parentRest.x + tr.dx;
    const localY = joint.y - parentRest.y + tr.dy;
    const rad = (parent.angle * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    out[b.id] = {
      x: parent.x + localX * cos - localY * sin,
      y: parent.y + localX * sin + localY * cos,
      angle: parent.angle + tr.rotate,
    };
  }
  return out;
}

/** Darken a #RRGGBB hex color by a 0..1 multiplier for far-side limbs. */
export function darkenHex(hex: string, factor: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const r = Math.max(0, Math.min(255, Math.round(((n >> 16) & 255) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(((n >> 8) & 255) * factor)));
  const b = Math.max(0, Math.min(255, Math.round((n & 255) * factor)));
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

const QUADRUPED_SLOT_BONE: Record<QuadrupedPartSlot, QuadrupedBoneId> = {
  bodyFar: "hips",
  tail: "tail1",
  hindLegFar: "hindFarLegUpper",
  frontLegFar: "frontFarLegUpper",
  torso: "spine",
  hindLegNearUpper: "hindNearLegUpper",
  hindLegNearLower: "hindNearLegLower",
  hindLegNearPaw: "hindNearPaw",
  frontLegNearUpper: "frontNearLegUpper",
  frontLegNearLower: "frontNearLegLower",
  frontLegNearPaw: "frontNearPaw",
  neck: "neck",
  head: "head",
  earFar: "earL",
  earNear: "earR",
  jaw: "jaw",
  face: "head",
  collar: "neck",
};

const FAR_SLOTS = new Set<string>(["bodyFar", "hindLegFar", "frontLegFar", "earFar"]);

function segmentAngleDeg(from: WorldJoint, to: WorldJoint): number {
  return (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
}

function segmentLen(from: WorldJoint, to: WorldJoint): number {
  return Math.max(4, Math.hypot(to.x - from.x, to.y - from.y));
}

function LimbCapsule({
  from,
  to,
  thickness,
  fill,
}: {
  from: WorldJoint;
  to: WorldJoint;
  thickness: number;
  fill: string;
}) {
  const len = segmentLen(from, to);
  const deg = segmentAngleDeg(from, to);
  const r = thickness / 2;
  return (
    <g transform={`translate(${from.x} ${from.y}) rotate(${deg})`}>
      <rect x={-r * 0.4} y={-r} width={len + r * 0.8} height={thickness} rx={r} fill={fill} />
    </g>
  );
}

function PawShape({
  joint,
  fill,
  radiusX,
  radiusY,
}: {
  joint: WorldJoint;
  fill: string;
  radiusX: number;
  radiusY: number;
}) {
  return (
    <g transform={`translate(${joint.x} ${joint.y}) rotate(${joint.angle})`}>
      <ellipse cx={radiusX * 0.35} cy={2} rx={radiusX} ry={radiusY} fill={fill} />
    </g>
  );
}

function EarShape({
  joint,
  earStyle,
  fill,
  innerFill,
  scale,
}: {
  joint: WorldJoint;
  earStyle: QuadrupedCharacterDef["earStyle"];
  fill: string;
  innerFill: string;
  scale: number;
}) {
  return (
    <g transform={`translate(${joint.x} ${joint.y}) rotate(${joint.angle}) scale(${scale})`}>
      {earStyle === "floppy" ? (
        <path d="M-4 -2 C-12 2 -14 18 -6 22 C2 24 6 12 4 -2 Z" fill={fill} />
      ) : earStyle === "tufted" ? (
        <>
          <path d="M-7 4 L-2 -18 L7 2 Z" fill={fill} />
          <path d="M-3 -16 L-5 -23 L1 -17 Z" fill={innerFill} />
          <path d="M-4 1 L-1 -12 L4 1 Z" fill={innerFill} opacity={0.55} />
        </>
      ) : (
        <>
          <path d="M-7 4 L-1 -17 L7 3 Z" fill={fill} />
          <path d="M-4 1 L-1 -11 L4 1 Z" fill={innerFill} opacity={0.5} />
        </>
      )}
    </g>
  );
}

export interface QuadrupedCharacterFigureProps {
  def: QuadrupedCharacterDef | CustomQuadrupedCharacterDef;
  action?: QuadrupedActionName;
  expression?: AnimalExpressionName | AnimalExpressionDef | string;
  /** Optional tail-wag overlay composable onto idle or sit. */
  overlayTailWag?: boolean;
  tMs?: number;
  style?: CSSProperties;
}

export function QuadrupedCharacterFigure({
  def,
  action = "idle",
  expression = "neutral",
  overlayTailWag = false,
  tMs = 0,
  style,
}: QuadrupedCharacterFigureProps) {
  const presetSpec = QUADRUPED_PRESETS[def.preset] ?? QUADRUPED_PRESETS.dog;
  const expr = resolveAnimalExpression(expression);

  const actionDef = QUADRUPED_ACTIONS[action] ?? QUADRUPED_ACTIONS.idle;
  let pose = sampleQuadrupedAction(actionDef, tMs, { overlayTailWag, presetId: def.preset });

  // Compose expression overlay (avoid double tail-wag when action or overlay already wags).
  const exprForOverlay: AnimalExpressionDef =
    (action === "tail-wag" || overlayTailWag) && expr.tailPose === "wag"
      ? { ...expr, tailPose: "neutral" }
      : expr;
  pose = composeQuadrupedPoses(pose, animalExpressionPoseOverlay(exprForOverlay, tMs));

  const isCustom = isCustomQuadrupedCharacter(def);
  const restSource = isCustom ? def.customRig.boneMap : quadrupedBonesForPreset(def.preset);
  const world = quadrupedWorldJoints(restSource, pose);

  // Custom rigged quadruped rendering (segmented parts or honest puppet-warp fallback).
  if (isCustom) {
    const rig = def.customRig;
    const partBySlot = new Map((rig.parts ?? []).map((p) => [p.slot, p]));
    let body: ReactNode = null;

    if (rig.mode === "segmented" && rig.parts && rig.parts.length > 0) {
      body = (
        <>
          {QUADRUPED_PART_SLOTS.map((slot) => {
            const part = partBySlot.get(slot);
            if (!part) return null;
            const bone = QUADRUPED_SLOT_BONE[slot];
            const w = world[bone];
            const len = rig.boneMap.lengths[bone] ?? 36;
            const isFar = FAR_SLOTS.has(slot);
            const width = slot === "torso" ? 84 : slot === "head" ? 48 : 22;
            const height = slot === "torso" ? 44 : slot === "head" ? 44 : len + 10;
            return (
              <g
                key={slot}
                data-slot={slot}
                data-layer={isFar ? "far" : "near"}
                transform={`translate(${w.x} ${w.y}) rotate(${w.angle})`}
                style={isFar ? { filter: `brightness(${presetSpec.farLegDarken})` } : undefined}
              >
                <image
                  href={part.ref}
                  x={-width / 2}
                  y={-height / 2}
                  width={width}
                  height={height}
                  preserveAspectRatio="none"
                />
              </g>
            );
          })}
        </>
      );
    } else if (rig.baseImageRef) {
      // Honest puppet-warp fallback: clipped bands rotating around real pivots.
      const restMap = new Map(rig.boneMap.joints.map((j) => [j.bone, j]));
      const hipRest = restMap.get("hindNearLegUpper") ?? { x: 66, y: 302 };
      const shoulderRest = restMap.get("frontNearLegUpper") ?? { x: 134, y: 300 };
      const neckRest = restMap.get("neck") ?? { x: 146, y: 266 };
      const tailRest = restMap.get("tail1") ?? { x: 54, y: 286 };
      const rootDy = pose.root.dy;
      const band = (clipId: string, transform: string) => (
        <g key={clipId} clipPath={`url(#q-${clipId}-${def.id})`} transform={transform}>
          <image
            href={rig.baseImageRef}
            x={0}
            y={0}
            width={200}
            height={400}
            preserveAspectRatio="xMidYMid meet"
          />
        </g>
      );
      body = (
        <>
          <defs>
            <clipPath id={`q-tail-${def.id}`}>
              <rect x={0} y={0} width={Math.max(1, tailRest.x)} height={400} />
            </clipPath>
            <clipPath id={`q-hind-${def.id}`}>
              <rect x={0} y={hipRest.y} width={100} height={400 - hipRest.y} />
            </clipPath>
            <clipPath id={`q-front-${def.id}`}>
              <rect x={100} y={shoulderRest.y} width={100} height={400 - shoulderRest.y} />
            </clipPath>
            <clipPath id={`q-torso-${def.id}`}>
              <rect
                x={tailRest.x}
                y={0}
                width={Math.max(1, neckRest.x - tailRest.x)}
                height={Math.max(hipRest.y, shoulderRest.y)}
              />
            </clipPath>
            <clipPath id={`q-head-${def.id}`}>
              <rect x={neckRest.x} y={0} width={Math.max(1, 200 - neckRest.x)} height={shoulderRest.y} />
            </clipPath>
          </defs>
          <g transform={`translate(0 ${rootDy})`} data-render-mode="puppet-warp">
            {band("tail", `rotate(${world.tail1.angle} ${tailRest.x} ${tailRest.y})`)}
            {band("hind", `rotate(${world.hindNearLegUpper.angle} ${hipRest.x} ${hipRest.y})`)}
            {band("front", `rotate(${world.frontNearLegUpper.angle} ${shoulderRest.x} ${shoulderRest.y})`)}
            {band("torso", `rotate(${world.spine.angle * 0.6} ${hipRest.x} ${hipRest.y})`)}
            {band("head", `rotate(${world.head.angle} ${neckRest.x} ${neckRest.y})`)}
          </g>
        </>
      );
    }

    return (
      <svg viewBox="0 0 200 400" style={style} role="img" aria-label={def.name} data-body-plan="quadruped">
        {body}
      </svg>
    );
  }

  // Built-in vector quadruped renderer (strict back-to-front PART_SLOTS order).
  const farPrimary = darkenHex(def.coat.primary, presetSpec.farLegDarken);
  const farSecondary = darkenHex(def.coat.secondary, presetSpec.farLegDarken);
  const headScale = presetSpec.headScale;
  const isCat = def.preset === "cat";
  const limbThickness = isCat ? 11 : 13;
  const lowerThickness = isCat ? 9 : 10.5;
  const pawRx = isCat ? 7 : 9;
  const pawRy = isCat ? 4.5 : 5;
  const accessoryFill = def.accessoryColor ?? "#D95D39";

  // Eye blinking on a gentle cycle.
  const blinking = tMs % 3600 < 120 && expr.eyeStyle !== "closed";
  const activeEye = blinking ? "closed" : expr.eyeStyle;

  // Tail geometry depending on tailStyle ("long" | "curled" | "bob").
  const tailStrokeW = isCat ? 9 : 11;
  const renderTail = () => {
    if (def.tailStyle === "bob") {
      return (
        <g data-slot="tail">
          <circle cx={world.tail1.x - 4} cy={world.tail1.y - 2} r={8.5} fill={def.coat.secondary} />
        </g>
      );
    }
    if (def.tailStyle === "curled") {
      const cx1 = world.tail2.x + 4;
      const cy1 = world.tail2.y - 16;
      return (
        <g data-slot="tail">
          <path
            d={`M ${world.tail1.x} ${world.tail1.y} Q ${cx1} ${cy1} ${world.tail3.x + 10} ${world.tail3.y - 8}`}
            fill="none"
            stroke={def.coat.secondary}
            strokeWidth={tailStrokeW}
            strokeLinecap="round"
          />
        </g>
      );
    }
    return (
      <g data-slot="tail">
        <path
          d={`M ${world.tail1.x} ${world.tail1.y} Q ${world.tail2.x} ${world.tail2.y} ${world.tail3.x} ${world.tail3.y}`}
          fill="none"
          stroke={def.coat.secondary}
          strokeWidth={tailStrokeW}
          strokeLinecap="round"
        />
      </g>
    );
  };

  // Torso centerline from hips -> spine -> chest.
  const torsoAngle = segmentAngleDeg(world.hips, world.chest);
  const torsoLength = segmentLen(world.hips, world.chest);
  const torsoMidX = (world.hips.x + world.chest.x) / 2;
  const torsoMidY = (world.hips.y + world.chest.y) / 2;
  const torsoH = isCat ? 30 : 34;

  return (
    <svg
      viewBox="0 0 200 400"
      style={style}
      role="img"
      aria-label={def.name}
      data-body-plan="quadruped"
      data-preset={def.preset}
    >
      {/* 1. bodyFar + tail (behind torso) */}
      <g data-slot="bodyFar" data-layer="far">
        {renderTail()}
      </g>

      {/* 2. hindLegFar (behind torso, darkened & offset) */}
      <g data-slot="hindLegFar" data-layer="far" data-darkened={farPrimary}>
        <LimbCapsule from={world.hindFarLegUpper} to={world.hindFarLegLower} thickness={limbThickness} fill={farPrimary} />
        <LimbCapsule from={world.hindFarLegLower} to={world.hindFarPaw} thickness={lowerThickness} fill={farPrimary} />
        <PawShape joint={world.hindFarPaw} fill={farSecondary} radiusX={pawRx} radiusY={pawRy} />
      </g>

      {/* 3. frontLegFar (behind torso, darkened & offset) */}
      <g data-slot="frontLegFar" data-layer="far" data-darkened={farPrimary}>
        <LimbCapsule from={world.frontFarLegUpper} to={world.frontFarLegLower} thickness={limbThickness} fill={farPrimary} />
        <LimbCapsule from={world.frontFarLegLower} to={world.frontFarPaw} thickness={lowerThickness} fill={farPrimary} />
        <PawShape joint={world.frontFarPaw} fill={farSecondary} radiusX={pawRx} radiusY={pawRy} />
      </g>

      {/* 4. torso */}
      <g data-slot="torso" transform={`translate(${torsoMidX} ${torsoMidY}) rotate(${torsoAngle})`}>
        <rect
          x={-torsoLength / 2 - 14}
          y={-torsoH / 2}
          width={torsoLength + 28}
          height={torsoH}
          rx={torsoH / 2}
          fill={def.coat.primary}
        />
        <ellipse
          cx={2}
          cy={torsoH * 0.24}
          rx={torsoLength * 0.42}
          ry={torsoH * 0.26}
          fill={def.coat.belly}
        />
      </g>

      {/* 5. hindLegNear (three real pivoted slots: upper, lower, paw) */}
      <g data-slot="hindLegNearUpper" data-layer="near">
        <LimbCapsule from={world.hindNearLegUpper} to={world.hindNearLegLower} thickness={limbThickness + 1} fill={def.coat.primary} />
      </g>
      <g data-slot="hindLegNearLower" data-layer="near">
        <LimbCapsule from={world.hindNearLegLower} to={world.hindNearPaw} thickness={lowerThickness} fill={def.coat.primary} />
      </g>
      <g data-slot="hindLegNearPaw" data-layer="near">
        <PawShape joint={world.hindNearPaw} fill={def.coat.belly} radiusX={pawRx} radiusY={pawRy} />
      </g>

      {/* 6. frontLegNear (three real pivoted slots: upper, lower, paw) */}
      <g data-slot="frontLegNearUpper" data-layer="near">
        <LimbCapsule from={world.frontNearLegUpper} to={world.frontNearLegLower} thickness={limbThickness} fill={def.coat.primary} />
      </g>
      <g data-slot="frontLegNearLower" data-layer="near">
        <LimbCapsule from={world.frontNearLegLower} to={world.frontNearPaw} thickness={lowerThickness} fill={def.coat.primary} />
      </g>
      <g data-slot="frontLegNearPaw" data-layer="near">
        <PawShape joint={world.frontNearPaw} fill={def.coat.belly} radiusX={pawRx} radiusY={pawRy} />
      </g>

      {/* 7. neck */}
      <g data-slot="neck">
        <LimbCapsule from={world.chest} to={world.head} thickness={isCat ? 16 : 18} fill={def.coat.primary} />
      </g>

      {/* 8. collar / bandana accessory */}
      {def.accessory !== "none" && (
        <g data-slot="collar" transform={`translate(${world.neck.x} ${world.neck.y}) rotate(${world.neck.angle})`}>
          {def.accessory === "collar" ? (
            <>
              <rect x={-11} y={-4} width={22} height={7} rx={3.5} fill={accessoryFill} />
              <circle cx={9} cy={5} r={3.2} fill="#F2B134" />
            </>
          ) : (
            <path d="M-11 -3 L12 -2 L14 14 L-3 8 Z" fill={accessoryFill} />
          )}
        </g>
      )}

      {/* 9. earFar (behind head, darkened) */}
      <g data-slot="earFar" data-layer="far">
        <EarShape
          joint={world.earL}
          earStyle={def.earStyle}
          fill={farSecondary}
          innerFill={farPrimary}
          scale={headScale * 0.92}
        />
      </g>

      {/* 10. head + muzzle */}
      <g
        data-slot="head"
        transform={`translate(${world.head.x} ${world.head.y}) rotate(${world.head.angle}) scale(${headScale})`}
      >
        <circle cx={0} cy={0} r={17} fill={def.coat.primary} />
        {/* Side-view muzzle */}
        <ellipse
          cx={isCat ? 14 : 18}
          cy={4}
          rx={isCat ? 8 : 11}
          ry={isCat ? 6.5 : 7.5}
          fill={def.coat.belly}
        />
      </g>

      {/* 11. jaw */}
      <g
        data-slot="jaw"
        transform={`translate(${world.jaw.x} ${world.jaw.y}) rotate(${world.jaw.angle}) scale(${headScale})`}
      >
        <ellipse cx={isCat ? 2 : 5} cy={2} rx={isCat ? 5 : 7} ry={3.2} fill={def.coat.belly} />
      </g>

      {/* 12. face (reusing EYE_PATHS; no mouth viseme shapes) */}
      <g
        data-slot="face"
        transform={`translate(${world.head.x} ${world.head.y}) rotate(${world.head.angle}) scale(${headScale})`}
      >
        {/* Eye mapped from shared EYE_PATHS.right (centred at 43,30 in 64x64 face space) */}
        <g transform="translate(7 -4) scale(0.72) translate(-43 -30)">
          <path
            d={EYE_PATHS[activeEye].right}
            stroke="#2B2320"
            strokeWidth={3}
            strokeLinecap="round"
            fill={activeEye === "open" || activeEye === "wide" ? "#2B2320" : "none"}
          />
        </g>
        {/* Nose tip */}
        <ellipse cx={isCat ? 20 : 26} cy={1} rx={isCat ? 2.8 : 3.6} ry={2.4} fill="#2B2320" />
      </g>

      {/* 13. earNear (in front of head) */}
      <g data-slot="earNear" data-layer="near">
        <EarShape
          joint={world.earR}
          earStyle={def.earStyle}
          fill={def.coat.secondary}
          innerFill={def.coat.belly}
          scale={headScale}
        />
      </g>
    </svg>
  );
}

/**
 * Stick-figure 24-bone pose preview over a quadruped bone map, used in the
 * RiggingWizard so users can preview idle, sit, lie-down, and tail-wag
 * before saving.
 */
export function QuadrupedRigPosePreview({
  map,
  action = "idle",
  tMs = 0,
  style,
}: {
  map: QuadrupedBoneMap;
  action?: QuadrupedActionName;
  tMs?: number;
  style?: CSSProperties;
}) {
  const pose = sampleQuadrupedAction(QUADRUPED_ACTIONS[action] ?? QUADRUPED_ACTIONS.idle, tMs);
  const world = quadrupedWorldJoints(map, pose);
  const lines: { from: WorldJoint; to: WorldJoint; key: string; isFar: boolean }[] = [];
  for (const b of QUADRUPED_BONES) {
    if (!b.parent) continue;
    lines.push({
      from: world[b.parent],
      to: world[b.id],
      key: b.id,
      isFar: b.id.includes("Far") || b.id === "earL",
    });
  }
  const head = world.head;
  return (
    <svg viewBox="0 0 200 400" style={style} role="img" aria-label={`Quadruped ${action} pose preview`}>
      {lines.map((l) => (
        <line
          key={l.key}
          x1={l.from.x}
          y1={l.from.y}
          x2={l.to.x}
          y2={l.to.y}
          stroke="currentColor"
          strokeWidth={l.isFar ? 3.5 : 5}
          strokeLinecap="round"
          opacity={l.isFar ? 0.35 : 0.8}
        />
      ))}
      <circle cx={head.x} cy={head.y} r={12} fill="none" stroke="currentColor" strokeWidth={3.5} />
      {lines.map((l) => (
        <circle
          key={`j-${l.key}`}
          cx={l.to.x}
          cy={l.to.y}
          r={2.8}
          fill="currentColor"
          opacity={l.isFar ? 0.4 : 0.9}
        />
      ))}
    </svg>
  );
}
