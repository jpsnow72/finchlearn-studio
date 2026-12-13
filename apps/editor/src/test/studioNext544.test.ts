import { describe, expect, it, vi } from "vitest";
import type { AllowancePort, AssetGenerationProvider } from "@finch-studio/ai-assets";
import { FILMCRAFT_FEATURE_FLAG_KEYS, resolveStudioNextFeatureFlags } from "../studio-next/featureFlags";
import { generateFilmCraftAiAsset } from "../studio-next/aiAssetsBridge";

describe("studio-next #544 AI asset generation bridge", () => {
  it("checks allowance, generates asset with provenance, and saves to library", async () => {
    const allowance: AllowancePort = {
      checkAllowance: vi.fn(async () => ({ allowed: true })),
    };
    const provider: AssetGenerationProvider = {
      id: "test-gemini",
      isConfigured: true,
      generate: vi.fn(async () => ({
        url: "data:image/png;base64,AAA",
        mimeType: "image/png",
      })),
    };
    const saveToLibrary = vi.fn();

    const asset = await generateFilmCraftAiAsset({
      prompt: "A clean flat-vector microscope",
      kind: "prop",
      provider,
      allowance,
      saveToLibrary,
    });

    expect(allowance.checkAllowance).toHaveBeenCalledTimes(1);
    expect(provider.generate).toHaveBeenCalledTimes(1);
    expect(saveToLibrary).toHaveBeenCalledTimes(1);
    expect(asset.source).toBe("user");
    expect(asset.generated.prompt).toBe("A clean flat-vector microscope");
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
        provider: { id: "test", isConfigured: true, generate },
        allowance: { checkAllowance: async () => ({ allowed: true }) },
        saveToLibrary: () => {},
      }),
    ).rejects.toThrow(/disabled/i);

    expect(generate).not.toHaveBeenCalled();
  });
});
