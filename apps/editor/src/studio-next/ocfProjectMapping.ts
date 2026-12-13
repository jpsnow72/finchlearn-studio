/**
 * ocfProjectMapping.ts: OCF project mapping and x-finch-studio sidecar
 * for the studio-next host (issue #531).
 *
 * Wraps FilmCraft / NleState project JSON into an OCF-mapped document on save
 * and unwraps it on open, preserving Finch-only metadata (tracks, grades,
 * markers, captions, sidecar) under `extensions["x-finch-studio"]`.
 *
 * Admin switch: `filmcraft-ocf-projects` (default: on). When off, save/open
 * stays in native FilmCraft form without OCF wrapping.
 */
import { isStudioNextFeatureEnabled, type StudioNextFlagOverrides } from "./featureFlags";
import type { PoseKeyframe, RiggedCharacterClipPayload } from "./customRigging";
import type { NleClip, NleState } from "./nleState";

export const FINCH_STUDIO_EXTENSION_KEY = "x-finch-studio" as const;

export interface FilmCraftSidecar {
  schemaVersion: 1;
  mode: "filmcraft-nle";
  projectId: string;
  title: string;
  aspect: "16:9" | "9:16" | "1:1";
  nleState: NleState;
  nativeFilmCraftJson?: Record<string, unknown>;
}

export interface OcfMappedFilmCraftDocument {
  id: string;
  title: string;
  aspect: "16:9" | "9:16" | "1:1";
  scenes: Array<{
    id: string;
    name: string;
    durationMs: number;
    objects: Array<{
      id: string;
      type: "footage" | "audio" | "image" | "nested" | "rigged-character";
      assetId: string;
      startMs: number;
      durationMs: number;
      extensions: {
        [FINCH_STUDIO_EXTENSION_KEY]: {
          trackId: NleClip["trackId"];
          sourceInMs: number;
          sourceOutMs: number;
          volume: number;
          colorGrade?: NleClip["colorGrade"];
          riggedCharacter?: RiggedCharacterClipPayload;
          poseKeyframes?: PoseKeyframe[];
        };
      };
    }>;
  }>;
  extensions: {
    [FINCH_STUDIO_EXTENSION_KEY]: FilmCraftSidecar;
  };
}

export type PersistedFilmCraftProject =
  | { format: "ocf"; document: OcfMappedFilmCraftDocument }
  | { format: "native"; raw: Record<string, unknown> };

export function wrapFilmCraftToOcf(
  projectId: string,
  title: string,
  nleState: NleState,
  options?: {
    aspect?: "16:9" | "9:16" | "1:1";
    nativeFilmCraftJson?: Record<string, unknown>;
    flags?: StudioNextFlagOverrides;
  },
): PersistedFilmCraftProject {
  if (!isStudioNextFeatureEnabled(options?.flags, "filmcraft-ocf-projects")) {
    return {
      format: "native",
      raw: options?.nativeFilmCraftJson ?? {
        id: projectId,
        title,
        nleState,
      },
    };
  }

  const aspect = options?.aspect ?? "16:9";
  const maxEndMs = nleState.clips.reduce(
    (max, clip) => Math.max(max, clip.startMs + clip.durationMs),
    0,
  );

  const document: OcfMappedFilmCraftDocument = {
    id: projectId,
    title,
    aspect,
    scenes: [
      {
        id: `${projectId}-scene-1`,
        name: title || "Main Sequence",
        durationMs: Math.max(500, maxEndMs),
        objects: nleState.clips.map((clip) => ({
          id: clip.id,
          type: clip.kind === "video" ? "footage" : clip.kind,
          assetId: clip.assetId,
          startMs: clip.startMs,
          durationMs: clip.durationMs,
          extensions: {
            [FINCH_STUDIO_EXTENSION_KEY]: {
              trackId: clip.trackId,
              sourceInMs: clip.sourceInMs,
              sourceOutMs: clip.sourceOutMs,
              volume: clip.volume,
              colorGrade: clip.colorGrade,
              ...(clip.riggedCharacter ? { riggedCharacter: clip.riggedCharacter } : {}),
              ...(clip.poseKeyframes ? { poseKeyframes: clip.poseKeyframes } : {}),
            },
          },
        })),
      },
    ],
    extensions: {
      [FINCH_STUDIO_EXTENSION_KEY]: {
        schemaVersion: 1,
        mode: "filmcraft-nle",
        projectId,
        title,
        aspect,
        nleState,
        nativeFilmCraftJson: options?.nativeFilmCraftJson,
      },
    },
  };

  return { format: "ocf", document };
}

export function unwrapOcfToFilmCraft(
  persisted: PersistedFilmCraftProject | OcfMappedFilmCraftDocument,
): {
  projectId: string;
  title: string;
  aspect: "16:9" | "9:16" | "1:1";
  nleState: NleState;
  nativeFilmCraftJson?: Record<string, unknown>;
} {
  if ("format" in persisted) {
    if (persisted.format === "native") {
      const raw = persisted.raw;
      return {
        projectId: String(raw.id ?? "native-project"),
        title: String(raw.title ?? "Untitled"),
        aspect: "16:9",
        nleState: (raw.nleState as NleState) ?? {
          clips: [],
          captions: [],
          playheadMs: 0,
          selectedClipId: null,
          pxPerSecond: 40,
        },
        nativeFilmCraftJson: raw,
      };
    }
    persisted = persisted.document;
  }

  const sidecar = persisted.extensions?.[FINCH_STUDIO_EXTENSION_KEY];
  if (sidecar && sidecar.mode === "filmcraft-nle") {
    return {
      projectId: sidecar.projectId,
      title: sidecar.title,
      aspect: sidecar.aspect,
      nleState: sidecar.nleState,
      nativeFilmCraftJson: sidecar.nativeFilmCraftJson,
    };
  }

  // Fallback: reconstruct from OCF scenes if sidecar is absent
  const firstScene = persisted.scenes[0];
  const clips: NleClip[] = (firstScene?.objects ?? []).map((obj) => {
    const ext = obj.extensions?.[FINCH_STUDIO_EXTENSION_KEY];
    return {
      id: obj.id,
      assetId: obj.assetId,
      name: obj.id,
      trackId: ext?.trackId ?? "v1",
      kind: obj.type === "footage" ? "video" : obj.type,
      startMs: obj.startMs,
      durationMs: obj.durationMs,
      sourceInMs: ext?.sourceInMs ?? 0,
      sourceOutMs: ext?.sourceOutMs ?? obj.durationMs,
      volume: ext?.volume ?? 1,
      colorGrade: ext?.colorGrade,
    };
  });

  return {
    projectId: persisted.id,
    title: persisted.title,
    aspect: persisted.aspect ?? "16:9",
    nleState: {
      clips,
      captions: [],
      playheadMs: 0,
      selectedClipId: null,
      pxPerSecond: 40,
    },
  };
}
