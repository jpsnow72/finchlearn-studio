import { describe, expect, it, vi } from "vitest";
import type { AiAllowancePort, AssetGenerationProvider } from "@finch-studio/ai-assets";
import { FILMCRAFT_FEATURE_FLAG_KEYS, resolveStudioNextFeatureFlags } from "../studio-next/featureFlags";
import { generateFilmCraftAiAsset } from "../studio-next/aiAssetsBridge";

describe("studio-next #544 AI asset generation bridge", () => {
  it("checks allowance, generates asset with provenance, and saves to library", async () => {
    const allowance: AiAllowancePort = {
      checkAllowance: vi.fn(async () => ({ allowed: true })),
    };
    const provider: AssetGenerationProvider = {
      providerId: "test-gemini",
      isConfigured: true,
      generate: vi.fn(async () => ({
        r2Key: "u/1/assets/microscope.png",
        mimeType: "image/png",
      })),
    };
    const saveToLibrary = vi.fn();

    const result = await generateFilmCraftAiAsset({
      prompt: "A clean flat-vector microscope",
      kind: "prop",
      provider,
      allowance,
      saveToLibrary,
    });

    expect(allowance.checkAllowance).toHaveBeenCalledTimes(1);
    expect(provider.generate).toHaveBeenCalledTimes(1);
    expect(saveToLibrary).toHaveBeenCalledTimes(1);
    expect(result.asset.source).toBe("user");
    expect(result.asset.generated.prompt).toBe("A clean flat-vector microscope");
  });

  it("is inert when filmcraft-ai-generation flag is off", async () => {
    const flags = resolveStudioNextFeatureFlags({
      [FILMCRAFT_FEATURE_FLAG_KEYS.aiGeneration]: false,
    });
    const generate = vi.fn();

    await expect(
      generateFilmCraftAiAsset({
        prompt: "A tree",
        kind: "prop",
        flags,
        provider: { providerId: "test", isConfigured: true, generate },
        allowance: { checkAllowance: async () => ({ allowed: true }) },
        saveToLibrary: () => {},
      }),
    ).rejects.toThrow(/disabled/i);

    expect(generate).not.toHaveBeenCalled();
  });
});
