/**
 * finch-ingest bridge for Studio-Next (#539).
 *
 * Routes file and URL imports through finch-ingest to produce the shared
 * 720p proxy, waveform peaks, and thumbnail strip.
 */

import { FILMCRAFT_FEATURE_FLAG_KEYS, isStudioNextFeatureEnabled } from "./featureFlags";

export interface IngestArtifacts {
  assetId: string;
  proxyUrl: string;
  peaks: number[];
  thumbnailStripUrl: string;
}

export type FilmCraftIngestSource =
  | { kind: "file"; file: File }
  | { kind: "url"; url: string };

export interface FilmCraftIngestRequest {
  source: FilmCraftIngestSource;
  flags?: Partial<Record<string, boolean>>;
  ingestFile?: (file: File) => Promise<IngestArtifacts>;
  ingestUrl?: (url: string) => Promise<IngestArtifacts>;
}

export type FilmCraftIngestResult =
  | { status: "disabled" }
  | { status: "ready"; artifacts: IngestArtifacts };

export async function ingestFilmCraftAsset(
  request: FilmCraftIngestRequest,
): Promise<FilmCraftIngestResult> {
  if (
    !isStudioNextFeatureEnabled(
      request.flags,
      FILMCRAFT_FEATURE_FLAG_KEYS.ingest,
    )
  ) {
    return { status: "disabled" };
  }

  if (request.source.kind === "file") {
    if (!request.ingestFile) {
      throw new Error("finch-ingest file endpoint is not configured.");
    }
    const artifacts = await request.ingestFile(request.source.file);
    return { status: "ready", artifacts };
  }

  if (!request.ingestUrl) {
    throw new Error("finch-ingest URL endpoint is not configured.");
  }
  const artifacts = await request.ingestUrl(request.source.url);
  return { status: "ready", artifacts };
}
