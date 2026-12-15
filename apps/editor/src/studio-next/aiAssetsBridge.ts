/**
 * AI asset generation bridge for Studio-Next (#544).
 *
 * Routes Generate tab requests through @finch-studio/ai-assets with
 * FinchLearn AI allowance checks, provenance stamping, and shared library
 * persistence. Round 3 holds (video clips, voice cloning, AI avatars) are
 * excluded.
 */

import {
  generateAndSaveAsset,
  type AiAllowancePort,
  type AssetGenerationProvider,
  type AssetKind,
  type GeneratedAssetResult,
} from "@finch-studio/ai-assets";
import { FILMCRAFT_FEATURE_FLAG_KEYS, isStudioNextFeatureEnabled } from "./featureFlags";

export interface FilmCraftGenerateAssetRequest {
  prompt: string;
  kind: AssetKind;
  styleFamily?: string;
  provider: AssetGenerationProvider;
  allowance: AiAllowancePort;
  saveToLibrary: (asset: GeneratedAssetResult["asset"]) => Promise<void> | void;
  flags?: Partial<Record<string, boolean>>;
}

export async function generateFilmCraftAiAsset(
  request: FilmCraftGenerateAssetRequest,
): Promise<GeneratedAssetResult> {
  if (
    !isStudioNextFeatureEnabled(
      request.flags,
      FILMCRAFT_FEATURE_FLAG_KEYS.aiGeneration,
    )
  ) {
    throw new Error("AI asset generation is disabled by admin flag.");
  }

  return generateAndSaveAsset(
    {
      description: request.prompt,
      kind: request.kind,
    },
    {
      provider: request.provider,
      allowance: request.allowance,
      library: {
        save: async (asset) => {
          await request.saveToLibrary(asset);
          return asset;
        },
      },
    },
  );
}
