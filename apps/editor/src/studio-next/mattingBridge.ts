/**
 * Footage background removal (RVM matting) bridge for Studio-Next (#545).
 *
 * Wraps the existing RVM matting pipeline (apps/editor/src/videoMatting.ts)
 * behind the `filmcraft-background-removal` admin flag.
 */

import type { BackgroundRemovalSetting } from "@finch-studio/schema";
import { FILMCRAFT_FEATURE_FLAG_KEYS, isStudioNextFeatureEnabled } from "./featureFlags";

export interface MatteJobResult {
  matteAssetId: string;
  modelVersion: string;
  reusedCache: boolean;
}

export interface FilmCraftMatteRequest {
  sourceAssetId: string;
  setting?: BackgroundRemovalSetting;
  runMatteJob?: (sourceAssetId: string, setting: BackgroundRemovalSetting) => Promise<MatteJobResult>;
  flags?: Partial<Record<string, boolean>>;
}

export async function requestFilmCraftMatte(
  request: FilmCraftMatteRequest,
): Promise<MatteJobResult | null> {
  if (
    !isStudioNextFeatureEnabled(
      request.flags,
      FILMCRAFT_FEATURE_FLAG_KEYS.backgroundRemoval,
    )
  ) {
    throw new Error("Footage background removal is disabled by admin flag.");
  }

  if (!request.setting || !request.setting.enabled) {
    return null;
  }

  if (!request.runMatteJob) {
    throw new Error("Matte job runner is not configured.");
  }

  return request.runMatteJob(request.sourceAssetId, request.setting);
}
