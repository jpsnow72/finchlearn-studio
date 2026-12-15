import { describe, expect, it, vi } from "vitest";
import { FILMCRAFT_FEATURE_FLAG_KEYS, resolveStudioNextFeatureFlags } from "../studio-next/featureFlags";
import { ingestFilmCraftAsset } from "../studio-next/ingestBridge";

describe("studio-next #539 finch-ingest bridge", () => {
  it("submits file and URL imports to finch-ingest and returns proxy, peaks, and thumbnail strip", async () => {
    const artifacts = {
      assetId: "asset-1",
      proxyUrl: "https://cdn.example/proxy-720p.mp4",
      peaks: [0.1, 0.5, 0.8],
      thumbnailStripUrl: "https://cdn.example/thumbs.jpg",
    };
    const ingestFile = vi.fn(async () => artifacts);
    const ingestUrl = vi.fn(async () => artifacts);

    const fileRes = await ingestFilmCraftAsset({
      source: { kind: "file", file: new File(["v"], "clip.mp4", { type: "video/mp4" }) },
      ingestFile,
    });
    expect(fileRes.status).toBe("ready");
    if (fileRes.status === "ready") {
      expect(fileRes.artifacts.proxyUrl).toBe(artifacts.proxyUrl);
      expect(fileRes.artifacts.peaks).toEqual([0.1, 0.5, 0.8]);
    }

    const urlRes = await ingestFilmCraftAsset({
      source: { kind: "url", url: "https://example.com/video.mp4" },
      ingestUrl,
    });
    expect(urlRes.status).toBe("ready");
    expect(ingestUrl).toHaveBeenCalledWith("https://example.com/video.mp4");
  });

  it("is inert when filmcraft-ingest flag is off", async () => {
    const flags = resolveStudioNextFeatureFlags({
      [FILMCRAFT_FEATURE_FLAG_KEYS.ingest]: false,
    });
    const ingestUrl = vi.fn(async () => ({
      assetId: "a",
      proxyUrl: "p",
      peaks: [],
      thumbnailStripUrl: "t",
    }));

    const res = await ingestFilmCraftAsset({
      source: { kind: "url", url: "https://example.com/video.mp4" },
      flags,
      ingestUrl,
    });

    expect(res.status).toBe("disabled");
    expect(ingestUrl).not.toHaveBeenCalled();
  });
});
