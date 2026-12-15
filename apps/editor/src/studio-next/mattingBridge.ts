/**
 * Footage background removal (RVM matting) bridge for Studio-Next (#545).
 *
 * Carries non-destructive BackgroundRemoval metadata in the sidecar,
 * keys stored matte assets to (sourceFootageId + modelVersion), and
 * delegates export matting to finch-render's POST /matting/jobs.
 */

import { FILMCRAFT_FEATURE_FLAG_KEYS, isStudioNextFeatureEnabled } from "./featureFlags";

export const RVM_MODEL_VERSION = "rvm-mobilenetv3-1.0";

export interface FilmCraftBackgroundRemovalSetting {
  enabled: boolean;
  replacement:
    | { kind: "transparent" }
    | { kind: "color"; color: string }
    | { kind: "image"; assetId: string }
    | { kind: "scene" };
}

export interface MatteJobRequest {
  sourceAssetId: string;
  modelVersion?: string;
  setting: FilmCraftBackgroundRemovalSetting;
  flags?: Partial<Record<string, boolean>>;
  findStoredMatte?: (matteKey: string) => Promise<string | undefined>;
  submitMatteJob?: (payload: {
    sourceAssetId: string;
    matteKey: string;
    modelVersion: string;
  }) => Promise<{ matteUrl: string }>;
}

export type MatteJobResult =
  | { status: "disabled" }
  | { status: "reused"; matteKey: string; matteUrl: string }
  | { status: "generated"; matteKey: string; matteUrl: string };

export function computeMatteAssetKey(
  sourceAssetId: string,
  modelVersion: string = RVM_MODEL_VERSION,
): string {
  return `matte:${sourceAssetId}:${modelVersion}`;
}

export async function resolveFilmCraftMatte(
  request: MatteJobRequest,
): Promise<MatteJobResult> {
  if (
    !isStudioNextFeatureEnabled(
      request.flags,
      FILMCRAFT_FEATURE_FLAG_KEYS.backgroundRemoval,
    )
  ) {
    return { status: "disabled" };
  }

  const modelVersion = request.modelVersion ?? RVM_MODEL_VERSION;
  const matteKey = computeMatteAssetKey(request.sourceAssetId, modelVersion);

  if (request.findStoredMatte) {
    const existingUrl = await request.findStoredMatte(matteKey);
    if (existingUrl) {
      return { status: "reused", matteKey, matteUrl: existingUrl };
    }
  }

  if (!request.submitMatteJob) {
    throw new Error("finch-render matting job client is not configured.");
  }

  const { matteUrl } = await request.submitMatteJob({
    sourceAssetId: request.sourceAssetId,
    matteKey,
    modelVersion,
  });

  return { status: "generated", matteKey, matteUrl };
}
