import { describe, expect, it } from "vitest";
import { depthScaleForY } from "./staging.js";

describe("staging depth scaling", () => {
  it("returns 1 when disabled or undefined", () => {
    expect(depthScaleForY(100, 720, undefined)).toBe(1);
    expect(depthScaleForY(100, 720, false)).toBe(1);
    expect(depthScaleForY(100, 720, { enabled: false })).toBe(1);
  });

  it("scales linearly from horizon (top) to foreground (bottom)", () => {
    expect(depthScaleForY(0, 720, true)).toBeCloseTo(0.75, 5);
    expect(depthScaleForY(360, 720, true)).toBeCloseTo(0.95, 5);
    expect(depthScaleForY(720, 720, true)).toBeCloseTo(1.15, 5);
  });

  it("clamps y outside stage bounds", () => {
    expect(depthScaleForY(-100, 720, true)).toBeCloseTo(0.75, 5);
    expect(depthScaleForY(1000, 720, true)).toBeCloseTo(1.15, 5);
  });
});
