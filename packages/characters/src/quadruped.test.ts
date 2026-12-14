import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BONE_IDS, IDENTITY_TRANSFORM, PART_SLOTS } from "./skeleton.js";
import { ACTION_NAMES, groupedActionCatalogue } from "./actions.js";
import { EYE_PATHS } from "./expressions.js";
import { decideRigMode } from "./rigging.js";
import {
  CAT_BONES,
  DOG_BONES,
  QUADRUPED_BONES,
  QUADRUPED_BONE_IDS,
  QUADRUPED_GROUND_Y,
  QUADRUPED_PART_SLOTS,
  QUADRUPED_PRESETS,
  completeQuadrupedPose,
} from "./quadrupedSkeleton.js";
import {
  STUDIO_QUADRUPEDS,
  bodyPlanOfDef,
  buildQuadruped,
  customizeQuadruped,
  isQuadrupedDef,
  quadrupedById,
} from "./quadrupedDefs.js";
import {
  ANIMAL_EXPRESSIONS,
  ANIMAL_EXPRESSION_NAMES,
  EAR_POSES,
  TAIL_POSES,
  animalExpressionPoseOverlay,
  resolveAnimalExpression,
} from "./quadrupedExpressions.js";
import {
  QUADRUPED_ACTIONS,
  QUADRUPED_ACTION_NAMES,
  sampleQuadrupedAction,
} from "./quadrupedActions.js";
import { QUADRUPED_BASE_ART_SETS } from "./quadrupedDefs.js";
import {
  QUADRUPED_SVG_TEMPLATE_SVG,
  matchQuadrupedSvgTemplate,
  rigQuadrupedFromSvgTemplate,
} from "./svgTemplate.js";
import {
  QUADRUPED_PIN_IDS,
  QUADRUPED_PIN_LABELS,
  QUADRUPED_PIN_SEGMENTS,
  buildQuadrupedRig,
  detectQuadrupedJoints,
  isValidCustomQuadrupedDef,
  quadrupedBoneMapFromPins,
  quadrupedBoneMapSegments,
  rederiveQuadrupedRig,
  withQuadrupedPins,
  withQuadrupedProportions,
  type CustomQuadrupedCharacterDef,
} from "./quadrupedRigging.js";
import {
  QuadrupedCharacterFigure,
  QuadrupedRigPosePreview,
  darkenHex,
  quadrupedWorldJoints,
} from "./QuadrupedCharacterFigure.js";
import { characterById } from "./defs.js";

describe("quadruped skeleton and presets (#360)", () => {
  it("keeps the humanoid skeleton closed and untouched", () => {
    expect(BONE_IDS).toHaveLength(12);
    expect(PART_SLOTS).toHaveLength(18);
  });

  it("defines all 24 quadruped bones in valid parent-before-child order", () => {
    expect(QUADRUPED_BONES).toHaveLength(24);
    expect(QUADRUPED_BONE_IDS).toHaveLength(24);
    expect(new Set(QUADRUPED_BONE_IDS).size).toBe(24);

    const expectedBones = [
      "root", "hips", "spine", "chest", "neck", "head", "jaw", "earL", "earR",
      "tail1", "tail2", "tail3",
      "frontNearLegUpper", "frontNearLegLower", "frontNearPaw",
      "frontFarLegUpper", "frontFarLegLower", "frontFarPaw",
      "hindNearLegUpper", "hindNearLegLower", "hindNearPaw",
      "hindFarLegUpper", "hindFarLegLower", "hindFarPaw",
    ];
    expect([...QUADRUPED_BONE_IDS].sort()).toEqual([...expectedBones].sort());

    const seen = new Set<string>();
    for (const b of QUADRUPED_BONES) {
      if (b.parent !== null) {
        expect(seen.has(b.parent)).toBe(true);
      }
      seen.add(b.id);
    }
    expect(QUADRUPED_GROUND_Y).toBe(392);
  });

  it("fills missing bones with identity transforms in completeQuadrupedPose", () => {
    const pose = completeQuadrupedPose({
      tail1: { rotate: 15, dx: 1, dy: -2 },
      head: { rotate: -5, dx: 0, dy: 0 },
    });
    expect(Object.keys(pose)).toHaveLength(24);
    expect(pose.tail1).toEqual({ rotate: 15, dx: 1, dy: -2 });
    expect(pose.head).toEqual({ rotate: -5, dx: 0, dy: 0 });
    for (const id of QUADRUPED_BONE_IDS) {
      if (id !== "tail1" && id !== "head") {
        expect(pose[id]).toEqual(IDENTITY_TRANSFORM);
      }
    }
  });

  it("differentiates dog and cat presets over the one skeleton", () => {
    expect(DOG_BONES.map((b) => b.id)).toEqual(CAT_BONES.map((b) => b.id));
    const dogById = new Map(DOG_BONES.map((b) => [b.id, b]));
    const catById = new Map(CAT_BONES.map((b) => [b.id, b]));

    // Dog has longer legs than cat.
    const dogFrontLeg = dogById.get("frontNearPaw")!.y - dogById.get("frontNearLegUpper")!.y;
    const catFrontLeg = catById.get("frontNearPaw")!.y - catById.get("frontNearLegUpper")!.y;
    expect(dogFrontLeg).toBeGreaterThan(catFrontLeg);

    // Cat has higher tail carriage relative to hips than dog.
    const dogTailLift = dogById.get("hips")!.y - dogById.get("tail3")!.y;
    const catTailLift = catById.get("hips")!.y - catById.get("tail3")!.y;
    expect(catTailLift).toBeGreaterThan(dogTailLift);

    // Cat has a larger head scale ratio than dog.
    expect(QUADRUPED_PRESETS.cat.headScale).toBeGreaterThan(QUADRUPED_PRESETS.dog.headScale);
  });

  it("enforces quadruped PART_SLOTS parity and back-to-front draw order", () => {
    expect(QUADRUPED_PART_SLOTS).toEqual([
      "bodyFar",
      "tail",
      "hindLegFar",
      "frontLegFar",
      "torso",
      "hindLegNearUpper",
      "hindLegNearLower",
      "hindLegNearPaw",
      "frontLegNearUpper",
      "frontLegNearLower",
      "frontLegNearPaw",
      "neck",
      "head",
      "earFar",
      "earNear",
      "jaw",
      "face",
      "collar",
    ]);
    const idx = (slot: (typeof QUADRUPED_PART_SLOTS)[number]) => QUADRUPED_PART_SLOTS.indexOf(slot);
    expect(idx("hindLegFar")).toBeLessThan(idx("torso"));
    expect(idx("frontLegFar")).toBeLessThan(idx("torso"));
    expect(idx("tail")).toBeLessThan(idx("torso"));
    expect(idx("hindLegNearUpper")).toBeGreaterThan(idx("torso"));
    expect(idx("frontLegNearUpper")).toBeGreaterThan(idx("torso"));
  });
});

describe("quadruped character definitions (#360)", () => {
  it("provides dog and cat studio cast with bodyPlan discriminator", () => {
    expect(STUDIO_QUADRUPEDS.some((q) => q.preset === "dog")).toBe(true);
    expect(STUDIO_QUADRUPEDS.some((q) => q.preset === "cat")).toBe(true);
    for (const q of STUDIO_QUADRUPEDS) {
      expect(q.bodyPlan).toBe("quadruped");
      expect(isQuadrupedDef(q)).toBe(true);
      expect(bodyPlanOfDef(q)).toBe("quadruped");
    }
    const maya = characterById("maya");
    expect(isQuadrupedDef(maya)).toBe(false);
    expect(bodyPlanOfDef(maya)).toBe("humanoid");
  });

  it("builds and customizes quadruped defs without mutating base", () => {
    const base = quadrupedById("biscuit");
    const custom = customizeQuadruped(base, {
      earStyle: "pointed",
      tailStyle: "bob",
      accessory: "collar",
      coat: { primary: "#112233" },
    });
    expect(custom.earStyle).toBe("pointed");
    expect(custom.tailStyle).toBe("bob");
    expect(custom.coat.primary).toBe("#112233");
    expect(custom.coat.belly).toBe(base.coat.belly);
    expect(base.earStyle).toBe("floppy");

    const freshCat = buildQuadruped("cat-1", "Mittens", "cat", { earStyle: "tufted" });
    expect(freshCat.preset).toBe("cat");
    expect(freshCat.earStyle).toBe("tufted");
  });
});

describe("quadruped rigging and 18-pin detection (#360)", () => {
  it("defines the exact 18 quadruped pins with labels and segments", () => {
    expect(QUADRUPED_PIN_IDS).toHaveLength(18);
    expect(Object.keys(QUADRUPED_PIN_LABELS).sort()).toEqual([...QUADRUPED_PIN_IDS].sort());
    for (const [a, b] of QUADRUPED_PIN_SEGMENTS) {
      expect(QUADRUPED_PIN_IDS).toContain(a);
      expect(QUADRUPED_PIN_IDS).toContain(b);
    }
  });

  it("places all 18 detected pins inside content bounds with dog/cat preset differences", () => {
    const bounds = {
      width: 600,
      height: 400,
      content: { left: 0.1, top: 0.15, right: 0.9, bottom: 0.95 },
    };
    const dogPins = detectQuadrupedJoints(bounds, "dog");
    const catPins = detectQuadrupedJoints(bounds, "cat");

    for (const id of QUADRUPED_PIN_IDS) {
      for (const pins of [dogPins, catPins]) {
        expect(pins[id].x).toBeGreaterThanOrEqual(0.1);
        expect(pins[id].x).toBeLessThanOrEqual(0.9);
        expect(pins[id].y).toBeGreaterThanOrEqual(0.15);
        expect(pins[id].y).toBeLessThanOrEqual(0.95);
      }
    }

    // Side-view orientation: nose to the right of tailTip, paws below shoulders/hips.
    expect(dogPins.nose.x).toBeGreaterThan(dogPins.tailTip.x);
    expect(dogPins.frontPaw.y).toBeGreaterThan(dogPins.frontShoulder.y);
    expect(dogPins.hindPaw.y).toBeGreaterThan(dogPins.hindHip.y);

    // Preset difference: dog legs span more vertical height than cat; cat tail tip sits higher.
    const dogLegSpan = dogPins.frontPaw.y - dogPins.frontShoulder.y;
    const catLegSpan = catPins.frontPaw.y - catPins.frontShoulder.y;
    expect(dogLegSpan).toBeGreaterThan(catLegSpan);
    expect(catPins.tailTip.y).toBeLessThan(dogPins.tailTip.y);
  });

  it("derives all 24 bones from 18 pins with mirrored far legs and supports re-derivation", () => {
    const det = detectQuadrupedJoints({ width: 400, height: 400 }, "dog");
    const map = quadrupedBoneMapFromPins(det, "dog");
    expect(map.joints).toHaveLength(24);
    expect(quadrupedBoneMapSegments(map)).toHaveLength(23);

    const byId = new Map(map.joints.map((j) => [j.bone, j]));
    const fNear = byId.get("frontNearLegUpper")!;
    const fFar = byId.get("frontFarLegUpper")!;
    expect(fFar.x - fNear.x).toBeCloseTo(QUADRUPED_PRESETS.dog.farLegOffset.dx, 1);
    expect(fFar.y - fNear.y).toBeCloseTo(QUADRUPED_PRESETS.dog.farLegOffset.dy, 1);

    const scaled = withQuadrupedProportions(map, { frontNearLegLower: 1.25 });
    expect(scaled.lengths.frontNearLegLower!).toBeGreaterThan(map.lengths.frontNearLegLower!);

    const decision = decideRigMode({ sourceKind: "single", partCount: 0, jointSeparation: 0.2, hasTransparency: true });
    const rig = buildQuadrupedRig({
      sourceKind: "single-png",
      preset: "dog",
      pins: det,
      detectedPins: det,
      decision,
      baseImageRef: "data:image/png;base64,AAAA",
      imageSize: { width: 400, height: 400 },
    });
    const nudged = withQuadrupedPins(rig, {
      ...det,
      nose: { x: det.nose.x - 0.04, y: det.nose.y + 0.02 },
    });
    expect(nudged.userAdjustedPins).toContain("nose");

    const rederived = rederiveQuadrupedRig(nudged, {
      detected: det,
      decision,
      baseImageRef: "data:image/png;base64,BBBB",
    });
    expect(rederived.pins.nose.x).toBeCloseTo(nudged.pins.nose.x, 3);

    const customDef: CustomQuadrupedCharacterDef = {
      ...buildQuadruped("qp-custom", "Rex", "dog"),
      customRig: rederived,
    };
    expect(isValidCustomQuadrupedDef(customDef)).toBe(true);
  });
});

describe("quadruped Phase 1 actions, expressions, and bodyPlan menu filtering (#360)", () => {
  it("ships Phase 1 + Phase 2 quadruped actions (idle, sit, lie-down, tail-wag, walk, trot, bark-meow)", () => {
    expect(QUADRUPED_ACTION_NAMES).toEqual([
      "idle",
      "sit",
      "lie-down",
      "tail-wag",
      "walk",
      "trot",
      "bark-meow",
    ]);
    expect(Object.keys(QUADRUPED_ACTIONS).sort()).toEqual([...QUADRUPED_ACTION_NAMES].sort());
  });

  it("samples finite 24-bone poses for every Phase 1 action and supports tail-wag overlay", () => {
    for (const name of QUADRUPED_ACTION_NAMES) {
      const def = QUADRUPED_ACTIONS[name];
      for (const tMs of [0, def.durationMs / 2, def.durationMs]) {
        const pose = sampleQuadrupedAction(def, tMs);
        for (const bone of QUADRUPED_BONE_IDS) {
          expect(Number.isFinite(pose[bone].rotate)).toBe(true);
          expect(Number.isFinite(pose[bone].dx)).toBe(true);
          expect(Number.isFinite(pose[bone].dy)).toBe(true);
        }
      }
    }

    const sit = sampleQuadrupedAction(QUADRUPED_ACTIONS.sit, QUADRUPED_ACTIONS.sit.durationMs);
    const lie = sampleQuadrupedAction(QUADRUPED_ACTIONS["lie-down"], QUADRUPED_ACTIONS["lie-down"].durationMs);
    expect(sit.root.dy).toBeGreaterThan(10);
    expect(lie.root.dy).toBeGreaterThan(sit.root.dy);

    const idlePlain = sampleQuadrupedAction(QUADRUPED_ACTIONS.idle, 130);
    const idleWag = sampleQuadrupedAction(QUADRUPED_ACTIONS.idle, 130, { overlayTailWag: true });
    expect(Math.abs(idleWag.tail1.rotate - idlePlain.tail1.rotate)).toBeGreaterThan(5);
  });

  it("filters groupedActionCatalogue strictly by bodyPlan", () => {
    const defaultGroups = groupedActionCatalogue();
    const humanoidGroups = groupedActionCatalogue("humanoid");
    const quadrupedGroups = groupedActionCatalogue("quadruped");

    expect(defaultGroups).toEqual(humanoidGroups);

    const humanoidNames = humanoidGroups.flatMap((g) => g.entries.map((e) => e.name));
    const quadrupedNames = quadrupedGroups.flatMap((g) => g.entries.map((e) => e.name));

    expect(humanoidNames.sort()).toEqual([...ACTION_NAMES].sort());
    expect(quadrupedNames.sort()).toEqual([...QUADRUPED_ACTION_NAMES].sort());

    // Quadruped-only actions never appear in humanoid menu; humanoid-only never in quadruped menu.
    expect(humanoidNames).not.toContain("lie-down");
    expect(humanoidNames).not.toContain("tail-wag");
    expect(quadrupedNames).not.toContain("wave");
    expect(quadrupedNames).not.toContain("talk");
    expect(quadrupedNames).not.toContain("handshake-right");
  });

  it("models animal expressions with earPose, tailPose, and shared EYE_PATHS (no visemes)", () => {
    expect(EAR_POSES).toEqual(["perk", "relax", "flatten"]);
    expect(TAIL_POSES).toEqual(["neutral", "wag", "tuck", "puff"]);
    for (const name of ANIMAL_EXPRESSION_NAMES) {
      const expr = ANIMAL_EXPRESSIONS[name];
      expect(EYE_PATHS[expr.eyeStyle]).toBeTruthy();
      expect("mouth" in expr).toBe(false);
    }
    const happyOverlay = animalExpressionPoseOverlay(resolveAnimalExpression("happy"), 120);
    expect(happyOverlay.earR?.rotate).toBeLessThan(0);
    expect(happyOverlay.tail1?.rotate).not.toBe(0);
  });
});

describe("QuadrupedCharacterFigure segmented renderer (#360)", () => {
  it("renders far legs behind torso, darkened and offset, and near legs in front split at pivots", () => {
    for (const def of STUDIO_QUADRUPEDS) {
      const html = renderToStaticMarkup(
        createElement(QuadrupedCharacterFigure, { def, action: "idle", expression: "happy", tMs: 250 }),
      );
      expect(html).toContain("<svg");
      expect(html).toContain('viewBox="0 0 200 400"');
      expect(html).toContain('data-body-plan="quadruped"');
      expect(html).toContain(def.name);

      const farHindIdx = html.indexOf('data-slot="hindLegFar"');
      const farFrontIdx = html.indexOf('data-slot="frontLegFar"');
      const tailIdx = html.indexOf('data-slot="tail"');
      const torsoIdx = html.indexOf('data-slot="torso"');
      const nearHindUpperIdx = html.indexOf('data-slot="hindLegNearUpper"');
      const nearFrontUpperIdx = html.indexOf('data-slot="frontLegNearUpper"');

      expect(farHindIdx).toBeGreaterThan(-1);
      expect(farFrontIdx).toBeGreaterThan(-1);
      expect(tailIdx).toBeGreaterThan(-1);
      expect(torsoIdx).toBeGreaterThan(farHindIdx);
      expect(torsoIdx).toBeGreaterThan(farFrontIdx);
      expect(torsoIdx).toBeGreaterThan(tailIdx);
      expect(nearHindUpperIdx).toBeGreaterThan(torsoIdx);
      expect(nearFrontUpperIdx).toBeGreaterThan(torsoIdx);

      // Far legs use a darkened shade of the primary coat color.
      const expectedDark = darkenHex(def.coat.primary, QUADRUPED_PRESETS[def.preset].farLegDarken);
      expect(expectedDark).not.toBe(def.coat.primary);
      expect(html).toContain(`data-darkened="${expectedDark}"`);
    }
  });

  it("renders custom quadrupeds in both segmented and puppet-warp modes plus stick preview", () => {
    const det = detectQuadrupedJoints({ width: 400, height: 400 }, "cat");
    const warpRig = buildQuadrupedRig({
      sourceKind: "single-png",
      preset: "cat",
      pins: det,
      decision: decideRigMode({ sourceKind: "single", partCount: 0, jointSeparation: 0.2, hasTransparency: true }),
      baseImageRef: "data:image/png;base64,AAAA",
      imageSize: { width: 400, height: 400 },
    });
    const warpDef: CustomQuadrupedCharacterDef = {
      ...buildQuadruped("qp-warp", "Luna", "cat"),
      customRig: warpRig,
    };
    const warpHtml = renderToStaticMarkup(
      createElement(QuadrupedCharacterFigure, { def: warpDef, action: "sit", tMs: 450 }),
    );
    expect(warpHtml).toContain('data-render-mode="puppet-warp"');

    const previewHtml = renderToStaticMarkup(
      createElement(QuadrupedRigPosePreview, { map: warpRig.boneMap, action: "tail-wag", tMs: 130 }),
    );
    expect(previewHtml).toContain("<line");

    const joints = quadrupedWorldJoints(warpRig.boneMap, sampleQuadrupedAction(QUADRUPED_ACTIONS.idle, 0));
    expect(Object.keys(joints)).toHaveLength(24);
  });
});

describe("quadruped Phase 2 (#582): gaits, bark/meow, SVG auto-rig, base art sets", () => {
  it("hand-keyframes walk (8 keyframes, diagonal pairs in phase) and trot (6 keyframes, suspension beat)", () => {
    expect(QUADRUPED_ACTION_NAMES).toContain("walk");
    expect(QUADRUPED_ACTION_NAMES).toContain("trot");
    expect(QUADRUPED_ACTION_NAMES).toContain("bark-meow");

    // Walk: 8 keyframes + closing loop keyframe = 9 entries on root & legs
    expect(QUADRUPED_ACTIONS.walk.keys.root).toHaveLength(9);
    expect(QUADRUPED_ACTIONS.walk.keys.frontNearLegUpper).toHaveLength(9);
    // Diagonal pair A (frontNear + hindFar) move in phase at t=0
    const walkT0 = sampleQuadrupedAction(QUADRUPED_ACTIONS.walk, 0);
    expect(walkT0.frontNearLegUpper.rotate).toBeGreaterThan(0);
    expect(walkT0.hindFarLegUpper.rotate).toBeGreaterThan(0);
    expect(walkT0.frontFarLegUpper.rotate).toBeLessThan(0);
    expect(walkT0.hindNearLegUpper.rotate).toBeLessThan(0);

    // Trot: 6 keyframes + closing loop keyframe = 7 entries, suspension beat at 120ms & 480ms
    expect(QUADRUPED_ACTIONS.trot.keys.root).toHaveLength(7);
    const trotSusp = sampleQuadrupedAction(QUADRUPED_ACTIONS.trot, 120);
    expect(trotSusp.root.dy).toBeLessThan(-5);
  });

  it("samples bark-meow with per-preset head amplitude (dog thrust vs cat lift)", () => {
    const midMs = QUADRUPED_ACTIONS["bark-meow"].durationMs / 2;
    const dogPose = sampleQuadrupedAction(QUADRUPED_ACTIONS["bark-meow"], midMs, {
      presetId: "dog",
    });
    const catPose = sampleQuadrupedAction(QUADRUPED_ACTIONS["bark-meow"], midMs, {
      presetId: "cat",
    });

    expect(dogPose.jaw.rotate).toBeGreaterThan(0);
    expect(catPose.jaw.rotate).toBeGreaterThan(0);
    // Dog thrusts head forward (dx > 0); cat lifts head up (dy < 0, rotate < 0)
    expect(dogPose.head.dx).toBeGreaterThan(0);
    expect(catPose.head.dy).toBeLessThan(0);
    expect(catPose.head.rotate).toBeLessThan(0);
  });

  it("auto-rigs matching quadruped SVG template with zero manual pins and falls back on mismatch", () => {
    const match = matchQuadrupedSvgTemplate(QUADRUPED_SVG_TEMPLATE_SVG);
    expect(match.matches).toBe(true);
    expect(match.missing).toEqual([]);

    const rig = rigQuadrupedFromSvgTemplate(QUADRUPED_SVG_TEMPLATE_SVG, "cat", "2026-12-14T00:00:00.000Z");
    expect(rig).not.toBeNull();
    expect(rig!.sourceKind).toBe("svg-template");
    expect(rig!.mode).toBe("segmented");
    expect(rig!.quality).toBe("full-parts");
    expect(rig!.preset).toBe("cat");

    const badSvg = `<svg xmlns="http://www.w3.org/2000/svg"><g id="torso"/></svg>`;
    const badMatch = matchQuadrupedSvgTemplate(badSvg);
    expect(badMatch.matches).toBe(false);
    expect(badMatch.missing.length).toBeGreaterThan(0);
    expect(rigQuadrupedFromSvgTemplate(badSvg, "dog")).toBeNull();
  });

  it("defines 2x2 generated base art sets with flat side-view, separated limbs, plain background prompts", () => {
    expect(QUADRUPED_BASE_ART_SETS).toHaveLength(4);
    expect(QUADRUPED_BASE_ART_SETS.filter((s) => s.preset === "dog")).toHaveLength(2);
    expect(QUADRUPED_BASE_ART_SETS.filter((s) => s.preset === "cat")).toHaveLength(2);
    for (const set of QUADRUPED_BASE_ART_SETS) {
      expect(set.prompt).toContain("side-view");
      expect(set.prompt).toContain("separated limbs");
      expect(set.prompt).toContain("background");
    }
  });
});
