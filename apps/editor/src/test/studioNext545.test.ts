import { describe, expect, it, vi } from "vitest";
import { FILMCRAFT_FEATURE_FLAG_KEYS, resolveStudioNextFeatureFlags } from "../studio-next/featureFlags";
import { requestFilmCraftMatte } from "../studio-next/mattingBridge";

describe("studio-next #545 footage background removal bridge", () => {
  it("returns null without running a job when setting is absent or disabled", async () => {
    const runMatteJob = vi.fn();
    const res = await requestFilmCraftMatte({
      sourceAssetId: "asset-1",
      runMatteJob,
    });
    expect(res).toBeNull();
    expect(runMatteJob).not.toHaveBeenCalled();
  });

  it("runs matte job when enabled and returns cached/computed matte asset", async () => {
    const runMatteJob = vi.fn(async () => ({
      matteAssetId: "matte-asset-1-rvm-v1",
      modelVersion: "rvm-v1",
      reusedCache: true,
    }));

    const res = await requestFilmCraftMatte({
      sourceAssetId: "asset-1",
      setting: { enabled: true, replacement: { kind: "color", color: "#00ff00" } },
      runMatteJob,
    });

    expect(res?.matteAssetId).toBe("matte-asset-1-rvm-v1");
    expect(res?.reusedCache).toBe(true);
    expect(runMatteJob).toHaveBeenCalledTimes(1);
  });

  it("is inert when filmcraft-background-removal flag is off", async () => {
    const flags = resolveStudioNextFeatureFlags({
      [FILMCRAFT_FEATURE_FLAG_KEYS.backgroundRemoval]: false,
    });
    const runMatteJob = vi.fn();

    await expect(
      requestFilmCraftMatte({
        sourceAssetId: "asset-1",
        setting: { enabled: true, replacement: { kind: "color", color: "#000000" } },
        runMatteJob,
        flags,
      }),
    ).rejects.toThrow(/disabled/i);

    expect(runMatteJob).not.toHaveBeenCalled();
  });
});
