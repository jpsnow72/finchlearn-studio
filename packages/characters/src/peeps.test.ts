import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ACTION_NAMES } from "./actions.js";
import {
  PEEP_ACTIONS,
  PEEP_ACTION_COVERAGE,
  PEEP_ATOM_VIEWBOXES,
  PEEP_COMPOSITION_SPACE,
  PEEP_HEAD_NECK_PIVOT_LOCAL,
  PEEP_POSE_REGISTRATIONS,
  samplePeepRig,
  type PeepApproximatedAction,
  type PeepRigConfig,
} from "./peeps.js";

const PEEPS_DIR = path.resolve(__dirname, "../../../apps/editor/public/peeps");

describe("Open Peeps pose normalization & rig (#579)", () => {
  it("registers every vendored standing and sitting pose into 850x1200 composition space", () => {
    const standingFiles = fs
      .readdirSync(path.join(PEEPS_DIR, "pose/standing"))
      .filter((f) => f.endsWith(".svg"))
      .map((f) => `standing/${f.replace(/\.svg$/, "")}`);
    const sittingFiles = fs
      .readdirSync(path.join(PEEPS_DIR, "pose/sitting"))
      .filter((f) => f.endsWith(".svg"))
      .map((f) => `sitting/${f.replace(/\.svg$/, "")}`);

    const allVendored = [...standingFiles, ...sittingFiles];
    expect(allVendored.length).toBe(34);

    for (const id of allVendored) {
      const reg = PEEP_POSE_REGISTRATIONS[id];
      expect(reg, `missing registration for ${id}`).toBeDefined();
      expect(reg.scale).toBeGreaterThan(0);
      expect(reg.translate.x).toBeGreaterThanOrEqual(0);
      expect(reg.translate.y).toBeGreaterThanOrEqual(0);
      expect(reg.viewBox.width * reg.scale + reg.translate.x).toBeLessThanOrEqual(
        PEEP_COMPOSITION_SPACE.width + 0.01,
      );
      expect(reg.viewBox.height * reg.scale + reg.translate.y).toBeLessThanOrEqual(
        PEEP_COMPOSITION_SPACE.height + 0.01,
      );
    }
  });

  it("verifies every head atom shares the composition viewBox and neck pivot", () => {
    const headFiles = fs
      .readdirSync(path.join(PEEPS_DIR, "head"))
      .filter((f) => f.endsWith(".svg"));
    expect(headFiles.length).toBe(46);

    const expectedViewBox = `0 0 ${PEEP_ATOM_VIEWBOXES.head.width} ${PEEP_ATOM_VIEWBOXES.head.height}`;
    for (const file of headFiles) {
      const svg = fs.readFileSync(path.join(PEEPS_DIR, "head", file), "utf8");
      expect(svg).toContain(expectedViewBox);
    }
    expect(PEEP_HEAD_NECK_PIVOT_LOCAL.x).toBe(236.5);
    expect(PEEP_HEAD_NECK_PIVOT_LOCAL.y).toBe(510);
  });

  it("samples head swap slots and neck/hip pivots cleanly", () => {
    const config: PeepRigConfig = {
      poseId: "standing/shirt-1",
      headId: "short-1",
      faceId: "smile",
      facialHairId: "chin",
      accessoryId: "glasses",
    };
    const sample = samplePeepRig(config, "nod", 350);
    expect(sample.pose.neckPivot).toEqual({ x: 425, y: 260 });
    expect(sample.pose.hipAnchor).toEqual({ x: 425, y: 710 });
    expect(sample.faceSlot).toBe("smile");
    expect(sample.facialHairSlot).toBe("chin");
    expect(sample.accessorySlot).toBe("glasses");
    expect(sample.headTransform.rotate).toBeCloseTo(12, 1);
  });

  it("samples all 8 shipped action clips without error and produces expected motion", () => {
    const config: PeepRigConfig = {
      poseId: "sitting/mid-1",
      headId: "short-1",
      faceId: "smile",
    };
    const actions = Object.keys(PEEP_ACTIONS) as PeepApproximatedAction[];
    expect(actions).toHaveLength(8);

    for (const action of actions) {
      const def = PEEP_ACTIONS[action];
      const s0 = samplePeepRig(config, action, 0);
      const sMid = samplePeepRig(config, action, def.durationMs / 2);
      expect(Number.isFinite(s0.headTransform.rotate)).toBe(true);
      expect(Number.isFinite(sMid.bodyTransform.rotate)).toBe(true);
    }

    // Bow pitches whole body forward about hipAnchor
    const bowMid = samplePeepRig(config, "bow", 800);
    expect(bowMid.bodyTransform.rotate).toBeCloseTo(18, 1);
    expect(bowMid.headTransform.rotate).toBeCloseTo(10, 1);
  });

  it("records all 24 actions in PEEP_ACTION_COVERAGE", () => {
    expect(Object.keys(PEEP_ACTION_COVERAGE).sort()).toEqual([...ACTION_NAMES].sort());
    const entries = Object.values(PEEP_ACTION_COVERAGE);
    expect(entries.filter((e) => e.status === "COVERED")).toHaveLength(7);
    expect(entries.filter((e) => e.status === "APPROXIMATED")).toHaveLength(8);
    expect(entries.filter((e) => e.status === "NOT_DRAWABLE")).toHaveLength(9);
  });
});
