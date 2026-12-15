import { describe, expect, it, vi } from "vitest";
import { FILMCRAFT_FEATURE_FLAG_KEYS, resolveStudioNextFeatureFlags } from "../studio-next/featureFlags";
import { computeMatteAssetKey, resolveFilmCraftMatte } from "../studio-next/mattingBridge";

describe("studio-next #545 RVM matting background removal bridge", () => {
  it("reuses stored matte asset keyed to source footage + model version", async () => {
    const key = computeMatteAssetKey("footage-1", "rvm-mobilenetv3-1.0");
    expect(key).toBe("matte:footage-1:rvm-mobilenetv3-1.0");

    const findStoredMatte = vi.fn(async () => "https://cdn.example/matte.webm");
    const submitMatteJob = vi.fn();

    const res = await resolveFilmCraftMatte({
      sourceAssetId: "footage-1",
      setting: { enabled: true, replacement: { kind: "color", color: "#00ff00" } },
      findStoredMatte,
      submitMatteJob,
    });

    expect(res.status).toBe("reused");
    expect(submitMatteJob).not.toHaveBeenCalled();
  });

  it("submits a finch-render matte job when no stored matte exists", async () => {
    const submitMatteJob = vi.fn(async () => ({
      matteUrl: "https://cdn.example/matte-new.webm",
    }));

    const res = await resolveFilmCraftMatte({
      sourceAssetId: "footage-2",
      setting: { enabled: true, replacement: { kind: "transparent" } },
      findStoredMatte: async () => undefined,
      submitMatteJob,
    });

    expect(res.status).toBe("generated");
    expect(submitMatteJob).toHaveBeenCalledTimes(1);
  });

  it("is inert when filmcraft-background-removal flag is off", async () => {
    const flags = resolveStudioNextFeatureFlags({
      [FILMCRAFT_FEATURE_FLAG_KEYS.backgroundRemoval]: false,
    });
    const submitMatteJob = vi.fn();

    const res = await resolveFilmCraftMatte({
      sourceAssetId: "footage-1",
      setting: { enabled: true, replacement: { kind: "transparent" } },
      flags,
      submitMatteJob,
    });

    expect(res.status).toBe("disabled");
    expect(submitMatteJob).not.toHaveBeenCalled();
  });
});
