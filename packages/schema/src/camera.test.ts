import { describe, expect, it } from "vitest";
import {
  NEUTRAL_CAMERA_FRAME,
  cameraFrameToCssTransform,
  isNeutralCameraFrame,
  resolveSceneCamera,
} from "./camera.js";

describe("scene camera", () => {
  it("returns neutral frame when camera is undefined or none", () => {
    expect(resolveSceneCamera(undefined, 0.5, 1280, 720)).toEqual(NEUTRAL_CAMERA_FRAME);
    expect(resolveSceneCamera({ preset: "none" }, 0.5, 1280, 720)).toEqual(NEUTRAL_CAMERA_FRAME);
    expect(cameraFrameToCssTransform(NEUTRAL_CAMERA_FRAME)).toBeUndefined();
    expect(isNeutralCameraFrame(NEUTRAL_CAMERA_FRAME)).toBe(true);
  });

  it("interpolates zoom-in preset from 1 to 1.2", () => {
    const start = resolveSceneCamera({ preset: "zoom-in" }, 0, 1280, 720);
    const mid = resolveSceneCamera({ preset: "zoom-in" }, 0.5, 1280, 720);
    const end = resolveSceneCamera({ preset: "zoom-in" }, 1, 1280, 720);
    expect(start.zoom).toBeCloseTo(1, 5);
    expect(mid.zoom).toBeCloseTo(1.1, 5);
    expect(end.zoom).toBeCloseTo(1.2, 5);
  });

  it("interpolates pan-left preset across stage width", () => {
    const start = resolveSceneCamera({ preset: "pan-left" }, 0, 1280, 720);
    const end = resolveSceneCamera({ preset: "pan-left" }, 1, 1280, 720);
    expect(start.x).toBeGreaterThan(0);
    expect(end.x).toBeLessThan(0);
    expect(start.zoom).toBeCloseTo(1.12, 5);
  });

  it("interpolates custom start and end frames and clamps zoom", () => {
    const camera = {
      preset: "custom" as const,
      startFrame: { x: -40, y: 20, zoom: 1.1 },
      endFrame: { x: 60, y: -10, zoom: 1.5 },
    };
    const start = resolveSceneCamera(camera, 0, 1280, 720);
    const end = resolveSceneCamera(camera, 1, 1280, 720);
    expect(start).toEqual({ x: -40, y: 20, zoom: 1.1 });
    expect(end).toEqual({ x: 60, y: -10, zoom: 1.5 });
    expect(cameraFrameToCssTransform(start)).toBe("translate(-40px, 20px) scale(1.1)");
  });
});
