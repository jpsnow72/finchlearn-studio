/**
 * Video matting editor glue (issue #122): metadata round trip through
 * the x-finch-studio extension and shared compositing.
 */
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { VideoObject } from "@finch-studio/core";
import { createFakeMattingAdapter, computeMatteFrames } from "@finch-studio/media";
import {
  getBackgroundRemoval,
  registerMatteAlphaProvider,
  matteAlphaProviderFor,
  matteJobConfigured,
  withBackgroundRemoval,
  type BackgroundRemovalSetting,
} from "../videoMatting";

const clip = (): VideoObject => ({
  id: "footage-1",
  type: "video",
  name: "Lesson footage",
  resource: "media/clip.mp4",
  position: { x: 0, y: 0, w: 1280, h: 720 },
  timing: { start: 0, duration: 6 },
  extensions: { "x-finch-studio": { timelineLane: "main" } },
});

const setting: BackgroundRemovalSetting = {
  matteAssetId: "matte:footage-1:abc:rvm-mobilenetv3-1.0.0",
  matteR2Key: "mattes/matte/footage-1/abc/rvm-mobilenetv3-1.0.0.mp4",
  matteJobId: "job-1",
  matteJobToken: "tok-1",
  modelVersion: "rvm-mobilenetv3-1.0.0",
  replacement: { kind: "color", color: "#224466" },
  status: "ready",
};

describe("background removal metadata", () => {
  it("round trips and preserves other extension keys, and clears cleanly", () => {
    const updated = withBackgroundRemoval(clip(), setting);
    expect(getBackgroundRemoval(updated)).toEqual(setting);
    expect(updated.extensions?.["x-finch-studio"]?.timelineLane).toBe("main");
    const cleared = withBackgroundRemoval(updated, null);
    expect(getBackgroundRemoval(cleared)).toBeNull();
    expect(getBackgroundRemoval(clip())).toBeNull();
  });

  it("registers and clears a matte alpha provider per object", () => {
    const provider = { alphaAt: () => new Uint8ClampedArray(4) };
    registerMatteAlphaProvider("footage-1", provider);
    expect(matteAlphaProviderFor("footage-1")).toBe(provider);
    registerMatteAlphaProvider("footage-1", null);
    expect(matteAlphaProviderFor("footage-1")).toBeUndefined();
  });
});

describe("matte pipeline with a fake adapter", () => {
  it("produces alpha frames the shared composite consumes", async () => {
    const adapter = createFakeMattingAdapter((_f, i) => (i === 0 ? 255 : 0));
    const frames = [{ width: 2, height: 1, data: new Uint8ClampedArray([200, 0, 0, 255, 0, 200, 0, 255]) }];
    const alphas = await computeMatteFrames(adapter, frames);
    expect(Array.from(alphas[0])).toEqual([255, 0]);
  });
});

it("disables unsupported server matte submissions", () => {
  expect(matteJobConfigured).toBe(false);
});
describe("stored matte loader", () => {
  it("turns matte luminance into alpha and picks the nearest frame", async () => {
    const { alphaFromMattePixels, matteFrameIndexAt, createStoredMatteProvider, loadMatteAlphaProvider, registerMatteAlphaProvider: reg } = await import("../videoMatting");
    const px = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]);
    expect(Array.from(alphaFromMattePixels(px, 2, 1))).toEqual([255, 0]);
    expect(matteFrameIndexAt(0, 10, 30)).toBe(0);
    expect(matteFrameIndexAt(1050, 10, 30)).toBe(11);
    expect(matteFrameIndexAt(999999, 10, 30)).toBe(29);
    const provider = createStoredMatteProvider(
      { fps: 10, frameCount: 2, width: 2, height: 1 },
      [new Uint8ClampedArray([255, 0]), new Uint8ClampedArray([0, 255])],
    );
    expect(Array.from(provider.alphaAt(0, 2, 1) ?? [])).toEqual([255, 0]);
    expect(Array.from(provider.alphaAt(100, 2, 1) ?? [])).toEqual([0, 255]);
    // Resampling to a wider target repeats the nearest source pixel.
    expect(Array.from(provider.alphaAt(0, 4, 1) ?? [])).toEqual([255, 255, 0, 0]);
    reg("loader-clip", null);
    const descriptor = {
      id: "matte:loader-clip", kind: "matte" as const, sourceAssetId: "loader-clip",
      modelVersion: "rvm-mobilenetv3-1.0.0", r2Key: "https://example.test/matte.mp4",
      width: 2, height: 1, fps: 10, durationMs: 200, frameCount: 2,
    };
    const progresses: number[] = [];
    const loaded = await loadMatteAlphaProvider("loader-clip", descriptor, {
      grabFrames: async (_url, _plan, onProgress) => {
        onProgress?.(0.5);
        onProgress?.(1);
        return { frames: [new Uint8ClampedArray([255, 0]), new Uint8ClampedArray([0, 255])], width: 2, height: 1 };
      },
      onProgress: (p) => progresses.push(p),
    });
    expect(progresses).toEqual([0.5, 1]);
    const { matteAlphaProviderFor: lookup } = await import("../videoMatting");
    expect(lookup("loader-clip")).toBe(loaded);
    expect(Array.from(loaded.alphaAt(100, 2, 1) ?? [])).toEqual([0, 255]);
    reg("loader-clip", null);
  });

  it("fails honestly and registers nothing when the matte has no readable address", async () => {
    const { loadMatteAlphaProvider, matteAlphaProviderFor: lookup } = await import("../videoMatting");
    const descriptor = {
      id: "matte:orphan", kind: "matte" as const, sourceAssetId: "orphan",
      modelVersion: "rvm-mobilenetv3-1.0.0", r2Key: "mattes/matte/orphan.mp4",
      width: 2, height: 1, fps: 10, durationMs: 200, frameCount: 2,
    };
    await expect(loadMatteAlphaProvider("orphan", descriptor, {})).rejects.toThrow(/no readable address/);
    expect(lookup("orphan")).toBeUndefined();
  });

  it("shares one decode between concurrent loads of the same object", async () => {
    const { loadMatteAlphaProvider, registerMatteAlphaProvider: reg } = await import("../videoMatting");
    reg("dedupe-clip", null);
    const descriptor = {
      id: "job-dedupe", kind: "matte" as const, sourceAssetId: "dedupe-clip",
      modelVersion: "rvm-mobilenetv3-1.0.0", r2Key: "https://example.test/matte.mp4",
      width: 2, height: 1, fps: 10, durationMs: 200, frameCount: 2,
    };
    let grabs = 0;
    const grabFrames = async () => {
      grabs += 1;
      await new Promise((r) => setTimeout(r, 20));
      return { frames: [new Uint8ClampedArray([255, 0])], width: 2, height: 1 };
    };
    const [a, b] = await Promise.all([
      loadMatteAlphaProvider("dedupe-clip", descriptor, { grabFrames }),
      loadMatteAlphaProvider("dedupe-clip", descriptor, { grabFrames }),
    ]);
    expect(grabs).toBe(1);
    expect(b).toBe(a);
    reg("dedupe-clip", null);
  });

  it("clears a failed load so a later retry can succeed", async () => {
    const { loadMatteAlphaProvider, matteAlphaProviderFor: lookup, registerMatteAlphaProvider: reg } = await import("../videoMatting");
    reg("retry-clip", null);
    const descriptor = {
      id: "job-retry", kind: "matte" as const, sourceAssetId: "retry-clip",
      modelVersion: "rvm-mobilenetv3-1.0.0", r2Key: "https://example.test/matte.mp4",
      width: 2, height: 1, fps: 10, durationMs: 200, frameCount: 2,
    };
    await expect(loadMatteAlphaProvider("retry-clip", descriptor, {
      grabFrames: async () => { throw new Error("the stored matte video stalled (no seeked within 10s)"); },
    })).rejects.toThrow(/stalled/);
    expect(lookup("retry-clip")).toBeUndefined();
    const loaded = await loadMatteAlphaProvider("retry-clip", descriptor, {
      grabFrames: async () => ({ frames: [new Uint8ClampedArray([255, 0])], width: 2, height: 1 }),
    });
    expect(lookup("retry-clip")).toBe(loaded);
    reg("retry-clip", null);
  });

  it("loads a matte from a direct asset without forwarding legacy job credentials", async () => {
    const { loadMatteAlphaProvider, registerMatteAlphaProvider: reg } = await import("../videoMatting");
    reg("job-clip", null);
    const descriptor = {
      id: "job-9", kind: "matte" as const, sourceAssetId: "job-clip",
      modelVersion: "rvm-mobilenetv3-1.0.0", r2Key: "https://cdn.example/asset.mp4",
      jobId: "job-9", jobToken: "tok-9",
      width: 2, height: 1, fps: 10, durationMs: 200, frameCount: 2,
    };
    const seenUrls: string[] = [];
    const loaded = await loadMatteAlphaProvider("job-clip", descriptor, {
      grabFrames: async (url) => {
        seenUrls.push(url);
        return { frames: [new Uint8ClampedArray([255, 0])], width: 2, height: 1 };
      },
    });
    expect(seenUrls).toEqual(["https://cdn.example/asset.mp4"]);
    expect(Array.from(loaded.alphaAt(0, 2, 1) ?? [])).toEqual([255, 0]);
    reg("job-clip", null);
  });
});
