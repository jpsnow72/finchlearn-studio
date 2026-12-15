/**
 * Editor object motion authoring & sampling (issue #39).
 *
 * Stores keyframe tracks (position x/y, scale, opacity) and polyline
 * MotionPath on any scene object under `extensions["x-finch-studio"].objectMotion`.
 * Both the stage preview (StudioCanvas) and the export renderer (videoExport)
 * sample through `sampleObjectMotion`, which delegates to `@finch-studio/motion`
 * (`sampleTracks` and `samplePath`), so preview and export agree frame for frame.
 */

import type { CourseObject } from "@finch-studio/core";
import {
  samplePath as sampleMotionPath,
  sampleTracks,
  type EasingName,
  type KeyframeTrack,
  type MotionPath,
  type PathWaypoint,
} from "@finch-studio/motion";

export const STUDIO_EXTENSION = "x-finch-studio";

export const MOTION_EASINGS: EasingName[] = [
  "linear",
  "ease",
  "ease-in",
  "ease-out",
  "ease-in-out",
];

export interface ObjectMotion {
  /** Keyframe tracks for position (x, y), scale, and opacity. */
  tracks?: KeyframeTrack[];
  /** Polyline motion path (waypoints + smooth flag). */
  path?: MotionPath;
}

export interface SampledObjectMotion {
  x?: number;
  y?: number;
  scale?: number;
  opacity?: number;
}

/** Read `extensions["x-finch-studio"].objectMotion` from any CourseObject. */
export function objectMotionFor(obj: CourseObject): ObjectMotion | undefined {
  const ext = (obj as { extensions?: Record<string, unknown> }).extensions;
  const studio = ext?.[STUDIO_EXTENSION] as Record<string, unknown> | undefined;
  const motion = studio?.objectMotion as ObjectMotion | undefined;
  if (!motion || typeof motion !== "object") return undefined;
  return motion;
}

/** Return a shallow-cloned CourseObject with updated `objectMotion` in `x-finch-studio`. */
export function withObjectMotion(
  obj: CourseObject,
  motion: ObjectMotion | undefined,
): CourseObject {
  const ext = {
    ...((obj as { extensions?: Record<string, unknown> }).extensions ?? {}),
  };
  const studio = {
    ...((ext[STUDIO_EXTENSION] as Record<string, unknown> | undefined) ?? {}),
  };
  if (
    !motion ||
    ((!motion.tracks || motion.tracks.length === 0) &&
      (!motion.path || motion.path.waypoints.length === 0))
  ) {
    delete studio.objectMotion;
  } else {
    studio.objectMotion = motion;
  }
  if (Object.keys(studio).length === 0) {
    delete ext[STUDIO_EXTENSION];
  } else {
    ext[STUDIO_EXTENSION] = studio;
  }
  const clone = { ...obj } as CourseObject & {
    extensions?: Record<string, unknown>;
  };
  if (Object.keys(ext).length === 0) {
    delete clone.extensions;
  } else {
    clone.extensions = ext as never;
  }
  return clone;
}

/**
 * Sample authored object motion at `tMs` using `@finch-studio/motion`.
 * If a `path` with waypoints is present, `samplePath` provides `x` and `y`
 * (overriding any `x`/`y` keyframe tracks).
 */
export function sampleObjectMotion(
  obj: CourseObject,
  tMs: number,
): SampledObjectMotion {
  const motion = objectMotionFor(obj);
  if (!motion) return {};
  const out: SampledObjectMotion = {};
  if (motion.tracks && motion.tracks.length > 0) {
    const sampled = sampleTracks(motion.tracks, tMs);
    if (sampled.x !== undefined) out.x = sampled.x;
    if (sampled.y !== undefined) out.y = sampled.y;
    if (sampled.scale !== undefined) out.scale = sampled.scale;
    if (sampled.opacity !== undefined) out.opacity = sampled.opacity;
  }
  if (motion.path && motion.path.waypoints.length > 0) {
    const pt = sampleMotionPath(motion.path, tMs);
    out.x = pt.x;
    out.y = pt.y;
  }
  return out;
}

/** Helper to build or update a start/end keyframe track for a property. */
export function upsertStartEndTrack(
  tracks: KeyframeTrack[] | undefined,
  property: "x" | "y" | "scale" | "opacity",
  startMs: number,
  startValue: number,
  endMs: number,
  endValue: number,
  easing: EasingName,
): KeyframeTrack[] {
  const next = (tracks ?? []).filter((t) => t.property !== property);
  next.push({
    property,
    keyframes: [
      { atMs: startMs, value: startValue, easing },
      { atMs: endMs, value: endValue, easing },
    ],
  });
  return next;
}

/** Helper to add a waypoint to an object's MotionPath. */
export function appendPathWaypoint(
  path: MotionPath | undefined,
  wp: Omit<PathWaypoint, "atMs"> & { atMs?: number },
): MotionPath {
  const existing = path?.waypoints ?? [];
  const atMs =
    wp.atMs ??
    (existing.length > 0
      ? Math.max(...existing.map((w) => w.atMs)) + 2000
      : 0);
  return {
    smooth: path?.smooth ?? true,
    waypoints: [...existing, { x: wp.x, y: wp.y, atMs, easing: wp.easing ?? "linear" }],
  };
}
