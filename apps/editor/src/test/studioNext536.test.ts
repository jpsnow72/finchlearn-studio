import { describe, expect, it, vi } from "vitest";
import { FILMCRAFT_FEATURE_FLAG_KEYS, resolveStudioNextFeatureFlags } from "../studio-next/featureFlags";
import {
  computeSegmentCacheKey,
  delegateFilmCraftServerRender,
} from "../studio-next/serverRenderBridge";

describe("studio-next #536 finch-render server export delegate", () => {
  it("computes deterministic scene-level segment cache keys and submits to finch-render", async () => {
    const key1 = computeSegmentCacheKey('{"id":"s1","clips":[]}');
    const key2 = computeSegmentCacheKey('{"id":"s1","clips":[]}');
    const keyChanged = computeSegmentCacheKey('{"id":"s1","clips":["c1"]}');
    expect(key1).toBe(key2);
    expect(key1).not.toBe(keyChanged);

    const submitJob = vi.fn(async () => ({
      jobId: "render-job-1",
      outputUrl: "https://cdn.example/out.mp4",
      cachedSegments: 1,
    }));

    const res = await delegateFilmCraftServerRender({
      projectId: "proj-1",
      scenes: [{ sceneId: "s1", sceneJson: '{"id":"s1","clips":[]}' }],
      submitJob,
    });

    expect(res.jobId).toBe("render-job-1");
    expect(res.segmentCacheKeys.s1).toBe(key1);
    expect(submitJob).toHaveBeenCalledTimes(1);
  });

  it("is inert when filmcraft-server-render flag is off", async () => {
    const flags = resolveStudioNextFeatureFlags({
      [FILMCRAFT_FEATURE_FLAG_KEYS.serverRender]: false,
    });
    const submitJob = vi.fn(async () => ({
      jobId: "render-job-1",
      outputUrl: "https://cdn.example/out.mp4",
      cachedSegments: 0,
    }));

    await expect(
      delegateFilmCraftServerRender({
        projectId: "proj-1",
        scenes: [{ sceneId: "s1", sceneJson: "{}" }],
        flags,
        submitJob,
      }),
    ).rejects.toThrow(/disabled/i);

    expect(submitJob).not.toHaveBeenCalled();
  });
});
