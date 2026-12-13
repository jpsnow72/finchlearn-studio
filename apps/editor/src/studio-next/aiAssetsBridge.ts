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
  type AllowancePort,
  type AssetGenerationProvider,
  type AssetKind,
  type GeneratedLibraryAsset,
} from "@finch-studio/ai-assets";
import { FILMCRAFT_FEATURE_FLAG_KEYS, isStudioNextFeatureEnabled } from "./featureFlags";

export interface FilmCraftGenerateAssetRequest {
  prompt: string;
  kind: AssetKind;
  styleFamily?: string;
  provider: AssetGenerationProvider;
  allowance: AllowancePort;
  saveToLibrary: (asset: GeneratedLibraryAsset) => Promise<void> | void;
  flags?: Partial<Record<string, boolean>>;
}

export async function generateFilmCraftAiAsset(
  request: FilmCraftGenerateAssetRequest,
): Promise<GeneratedLibraryAsset> {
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
      prompt: request.prompt,
      kind: request.kind,
    },
    {
      provider: request.provider,
      allowance: request.allowance,
      saveToLibrary: request.saveToLibrary,
    },
  );
}
