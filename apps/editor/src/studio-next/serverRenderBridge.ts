/**
 * finch-render server export delegate for Studio-Next (#536).
 *
 * Submits heavy or headless renders to finch-render with scene-split
 * segment cache keys hashed from scene JSON, while leaving local export
 * as the default for standard timelines.
 */

import { FILMCRAFT_FEATURE_FLAG_KEYS, isStudioNextFeatureEnabled } from "./featureFlags";

export interface ServerRenderSceneInput {
  sceneId: string;
  sceneJson: string;
}

export interface ServerRenderJobPayload {
  projectId: string;
  scenes: Array<ServerRenderSceneInput & { segmentCacheKey: string }>;
  resolution?: "720p" | "1080p";
}

export interface ServerRenderJobResult {
  jobId: string;
  outputUrl: string;
  cachedSegments: number;
}

export interface FilmCraftServerRenderRequest {
  projectId: string;
  scenes: ServerRenderSceneInput[];
  resolution?: "720p" | "1080p";
  flags?: Partial<Record<string, boolean>>;
  submitJob?: (payload: ServerRenderJobPayload) => Promise<ServerRenderJobResult>;
}

export function computeSegmentCacheKey(sceneJson: string): string {
  let hash = 2166136261;
  for (let i = 0; i < sceneJson.length; i += 1) {
    hash ^= sceneJson.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `seg-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export async function delegateFilmCraftServerRender(
  request: FilmCraftServerRenderRequest,
): Promise<ServerRenderJobResult & { segmentCacheKeys: Record<string, string> }> {
  if (
    !isStudioNextFeatureEnabled(
      request.flags,
      FILMCRAFT_FEATURE_FLAG_KEYS.serverRender,
    )
  ) {
    throw new Error("Server render delegate is disabled by admin flag.");
  }

  if (!request.submitJob) {
    throw new Error("finch-render client is not configured.");
  }

  const segmentCacheKeys: Record<string, string> = {};
  const scenes = request.scenes.map((scene) => {
    const key = computeSegmentCacheKey(scene.sceneJson);
    segmentCacheKeys[scene.sceneId] = key;
    return {
      ...scene,
      segmentCacheKey: key,
    };
  });

  const result = await request.submitJob({
    projectId: request.projectId,
    scenes,
    resolution: request.resolution ?? "1080p",
  });

  return {
    ...result,
    segmentCacheKeys,
  };
}
