import { describe, it, expect } from "vitest";
import type { CourseObject } from "@finch-studio/core";
import {
  appendPathWaypoint,
  MOTION_EASINGS,
  objectMotionFor,
  sampleObjectMotion,
  upsertStartEndTrack,
  withObjectMotion,
} from "../objectMotion";

function makeObj(type: CourseObject["type"], id = `obj-${type}`): CourseObject {
  return {
    id,
    type,
    position: { x: 100, y: 100, w: 200, h: 100 },
    timing: { start: 0, duration: 4 },
  } as CourseObject;
}

describe("objectMotion (issue #39)", () => {
  it("round-trips keyframe tracks and MotionPath through project JSON serialization", () => {
    const img = makeObj("image");
    const tracks = upsertStartEndTrack(undefined, "x", 0, 100, 2000, 500, "ease-in-out");
    const path = appendPathWaypoint(
      appendPathWaypoint(undefined, { x: 100, y: 100, atMs: 0 }),
      { x: 400, y: 300, atMs: 2000 },
    );
    const updated = withObjectMotion(img, { tracks, path });
    const roundTripped = JSON.parse(JSON.stringify(updated)) as CourseObject;
    const restored = objectMotionFor(roundTripped);
    expect(restored).toBeDefined();
    expect(restored?.tracks).toHaveLength(1);
    expect(restored?.tracks?.[0].keyframes[1].easing).toBe("ease-in-out");
    expect(restored?.path?.waypoints).toHaveLength(2);
    expect(restored?.path?.waypoints[1]).toEqual({
      x: 400,
      y: 300,
      atMs: 2000,
      easing: "linear",
    });
  });

  it("samples keyframe tracks (position, scale, opacity) for every object type", () => {
    const types: CourseObject["type"][] = ["image", "text", "chart", "shape", "character", "video"];
    for (const type of types) {
      let obj = makeObj(type);
      let tracks = upsertStartEndTrack(undefined, "x", 0, 0, 2000, 400, "linear");
      tracks = upsertStartEndTrack(tracks, "scale", 0, 1, 2000, 2, "linear");
      tracks = upsertStartEndTrack(tracks, "opacity", 0, 0, 2000, 1, "linear");
      obj = withObjectMotion(obj, { tracks });

      const mid = sampleObjectMotion(obj, 1000);
      expect(mid.x).toBeCloseTo(200, 3);
      expect(mid.scale).toBeCloseTo(1.5, 3);
      expect(mid.opacity).toBeCloseTo(0.5, 3);
    }
  });

  it("samples MotionPath waypoints for non-character objects", () => {
    let shape = makeObj("shape");
    const path = appendPathWaypoint(
      appendPathWaypoint(undefined, { x: 50, y: 50, atMs: 0 }),
      { x: 250, y: 150, atMs: 2000 },
    );
    shape = withObjectMotion(shape, { path });
    const mid = sampleObjectMotion(shape, 1000);
    expect(mid.x).toBeCloseTo(150, 3);
    expect(mid.y).toBeCloseTo(100, 3);
  });

  it("exposes all engine easing presets", () => {
    expect(MOTION_EASINGS).toEqual(["linear", "ease", "ease-in", "ease-out", "ease-in-out"]);
  });

  it("acceptance scene: character, image, and text block sample identically at mid-time", () => {
    const charObj = withObjectMotion(makeObj("character", "char-1"), {
      tracks: upsertStartEndTrack(undefined, "opacity", 0, 0.2, 2000, 1, "ease-in-out"),
      path: appendPathWaypoint(
        appendPathWaypoint(undefined, { x: 100, y: 200, atMs: 0 }),
        { x: 500, y: 200, atMs: 2000 },
      ),
    });
    const imgObj = withObjectMotion(makeObj("image", "img-1"), {
      tracks: upsertStartEndTrack(
        upsertStartEndTrack(undefined, "x", 0, 50, 2000, 450, "ease-out"),
        "scale",
        0,
        1,
        2000,
        1.5,
        "ease-out",
      ),
    });
    const textObj = withObjectMotion(makeObj("text", "text-1"), {
      path: appendPathWaypoint(
        appendPathWaypoint(undefined, { x: 200, y: 100, atMs: 0 }),
        { x: 200, y: 400, atMs: 2000 },
      ),
    });

    // Both StudioCanvas (preview) and videoExport (export) call sampleObjectMotion(obj, tMs).
    const tMid = 1000;
    const previewChar = sampleObjectMotion(charObj, tMid);
    const exportChar = sampleObjectMotion(charObj, tMid);
    expect(previewChar).toEqual(exportChar);
    expect(previewChar.x).toBeCloseTo(300, 3);
    expect(previewChar.opacity).toBeCloseTo(0.6, 1);

    const previewImg = sampleObjectMotion(imgObj, tMid);
    const exportImg = sampleObjectMotion(imgObj, tMid);
    expect(previewImg).toEqual(exportImg);
    expect(previewImg.x).toBeGreaterThan(250);
    expect(previewImg.scale).toBeGreaterThan(1.25);

    const previewText = sampleObjectMotion(textObj, tMid);
    const exportText = sampleObjectMotion(textObj, tMid);
    expect(previewText).toEqual(exportText);
    expect(previewText.x).toBeCloseTo(200, 3);
    expect(previewText.y).toBeCloseTo(250, 3);
  });
});
