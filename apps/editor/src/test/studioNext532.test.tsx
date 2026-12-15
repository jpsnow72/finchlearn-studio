// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, beforeEach } from "vitest";
import { SVG_TEMPLATE_SVG } from "@finch-studio/characters";
import {
  DEFAULT_STUDIO_NEXT_FEATURE_FLAGS,
  FILMCRAFT_FEATURE_FLAG_KEYS,
  isStudioNextFeatureEnabled,
} from "../studio-next/featureFlags";
import {
  adjustPin,
  bindPartToJoint,
  createRiggingStateFromBounds,
  createRiggingStateFromSvgTemplate,
  emitRiggedCharacterPayload,
  loadStudioNextCustomCharacters,
  resetPose,
  resolvePoseAtTime,
  saveStudioNextCustomCharacter,
  setJointPoseRotation,
  upsertPoseKeyframe,
} from "../studio-next/customRigging";
import { wrapFilmCraftToOcf } from "../studio-next/ocfProjectMapping";
import type { NleState } from "../studio-next/nleState";
import { FilmCraftStudioFrame } from "../components/FilmCraftStudioFrame";

describe("studio-next custom character rigging (#532)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("gates behind filmcraft-custom-rigging with default OFF", () => {
    expect(FILMCRAFT_FEATURE_FLAG_KEYS.customRigging).toBe("filmcraft-custom-rigging");
    expect(DEFAULT_STUDIO_NEXT_FEATURE_FLAGS["filmcraft-custom-rigging"]).toBe(false);
    expect(isStudioNextFeatureEnabled(undefined, "filmcraft-custom-rigging")).toBe(false);
    expect(
      isStudioNextFeatureEnabled({ "filmcraft-custom-rigging": true }, "filmcraft-custom-rigging"),
    ).toBe(true);
  });

  it("leaves FilmCraftStudioFrame surface unchanged when flag is off", () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    act(() => {
      root.render(<FilmCraftStudioFrame />);
    });
    expect(container.querySelector('[data-testid="filmcraft-custom-rigging-btn"]')).toBeNull();
    expect(container.querySelector('[data-testid="studio-next-custom-rigging-panel"]')).toBeNull();
    act(() => root.unmount());
  });

  it("exposes custom rigging surface when filmcraft-custom-rigging is enabled", () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    act(() => {
      root.render(<FilmCraftStudioFrame featureFlags={{ "filmcraft-custom-rigging": true }} />);
    });
    const btn = container.querySelector(
      '[data-testid="filmcraft-custom-rigging-btn"]',
    ) as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    act(() => {
      btn!.click();
    });
    expect(container.querySelector('[data-testid="studio-next-custom-rigging-panel"]')).not.toBeNull();
    act(() => root.unmount());
  });

  it("places/adjusts joints and binds parts to joints", () => {
    let state = createRiggingStateFromBounds({
      defId: "rig-1",
      name: "Segmented Hero",
      sourceItemId: "media-item-1",
      bounds: { width: 200, height: 400 },
      parts: [
        { slot: "torso", ref: "part-torso" },
        { slot: "head", ref: "part-head" },
      ],
    });
    state = adjustPin(state, "headTop", { x: 0.5, y: 0.05 });
    expect(state.rig.pins.headTop.y).toBe(0.05);

    state = bindPartToJoint(state, "head", "neck");
    const payload = emitRiggedCharacterPayload(state);
    const headPart = payload.parts.find((p) => p.name === "head");
    expect(headPart?.joint).toBe("neck");
  });

  it("rigs a named-layer SVG template with zero pins", () => {
    const res = createRiggingStateFromSvgTemplate({
      defId: "svg-1",
      name: "Template Char",
      sourceItemId: "media-svg-1",
      svgText: SVG_TEMPLATE_SVG,
    });
    expect(res.match.matches).toBe(true);
    expect(res.state).not.toBeNull();
    expect(res.state!.rig.sourceKind).toBe("svg-template");
    expect(res.state!.rig.mode).toBe("segmented");
    expect(res.state!.rig.parts?.length).toBeGreaterThanOrEqual(10);
  });

  it("emits FilmCraft ItemKind::RiggedCharacter payload field-for-field", () => {
    let state = createRiggingStateFromBounds({
      defId: "emit-1",
      name: "Emit Char",
      sourceItemId: "media-emit-1",
      bounds: { width: 200, height: 400 },
      parts: [{ slot: "torso", ref: "torso-ref" }],
      paletteZones: { skin: "#FFDFC4", top: "#274690" },
    });
    state = setJointPoseRotation(state, "torso", 15);
    const payload = emitRiggedCharacterPayload(state);

    expect(payload.parts[0]).toEqual({
      name: "torso",
      source: "media-emit-1",
      source_rect: { x: 0, y: 0, width: 200, height: 400 },
      pivot: expect.any(Array),
      z_order: 0,
      joint: "torso",
    });
    expect(payload.joints[0]).toEqual({
      name: "root",
      pivot: expect.any(Array),
      rest_rotation: 0,
    });
    expect(payload.palette_zones.skin).toBe("#FFDFC4");
    expect(payload.pose.torso).toBe(15);

    state = resetPose(state);
    expect(state.pose).toEqual({});
  });

  it("round-trips custom character through local library and OCF project mapping", () => {
    let state = createRiggingStateFromBounds({
      defId: "persist-1",
      name: "Persist Char",
      sourceItemId: "media-persist-1",
      bounds: { width: 200, height: 400 },
    });
    state = setJointPoseRotation(state, "head", -12);
    expect(saveStudioNextCustomCharacter(state)).toBe(true);

    const loaded = loadStudioNextCustomCharacters();
    expect(loaded.some((d) => d.id === "persist-1")).toBe(true);

    const nle: NleState = {
      clips: [],
      captions: [],
      selectedClipId: null,
      playheadMs: 0,
      pxPerSecond: 40,
    };
    nle.clips.push({
      id: "clip-rig-1",
      assetId: "media-persist-1",
      name: "Persist Char",
      trackId: "v1",
      kind: "rigged-character",
      startMs: 0,
      durationMs: 3000,
      sourceInMs: 0,
      sourceOutMs: 3000,
      volume: 1,
      riggedCharacter: emitRiggedCharacterPayload(state),
    });

    const wrapped = wrapFilmCraftToOcf("proj-1", "Rigged Project", nle);
    expect(wrapped.format).toBe("ocf");
    if (wrapped.format === "ocf") {
      const ext = wrapped.document.scenes[0].objects[0].extensions["x-finch-studio"];
      expect(ext.riggedCharacter?.pose.head).toBe(-12);
    }
  });

  it("resolves pose keyframes by linear interpolation between keyframes", () => {
    let state = createRiggingStateFromBounds({
      defId: "kf-1",
      name: "Keyframe Char",
      sourceItemId: "media-kf-1",
      bounds: { width: 200, height: 400 },
    });
    state = upsertPoseKeyframe(state, 0, { armUpperL: 0 });
    state = upsertPoseKeyframe(state, 1000, { armUpperL: 90 });

    const mid = resolvePoseAtTime(state.pose, state.poseKeyframes, 500);
    expect(mid.armUpperL).toBeCloseTo(45, 5);
  });
});
