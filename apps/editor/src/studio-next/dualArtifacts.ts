/**
 * dualArtifacts.ts: save and export for the studio-next workspace
 * (issue #526) write the dual-artifact layout from the Media Studios
 * blueprint (open-course-format #2057, foundation #2063):
 *
 *   u/{ownerId}/assets/{assetId}/delivery.<ext>
 *   u/{ownerId}/assets/{assetId}/source.<ext>     (when a source is kept)
 *   u/{ownerId}/assets/{assetId}/captions.vtt     (when captions exist)
 *   u/{ownerId}/assets/{assetId}/metadata.json
 *
 * The layout is recorded in the shared library index record only,
 * never in a course document. This module builds the layout, the
 * metadata record and the save plan (which artifact bodies go to
 * which keys), and classifies the files the hosted FilmCraft frame
 * hands back over the bridge (filmcraft:save) into the same slots:
 * a project file is the source, a rendered video is the delivery,
 * and a .vtt is the captions artifact.
 */

export interface DualArtifactLayout {
  delivery: string;
  source?: string;
  captions?: string;
  metadata: string;
}

function cleanSegment(value: string, label: string): string {
  const seg = value.trim().replace(/^\/+|\/+$/g, "");
  if (!seg || seg.includes("/") || seg.includes("..")) {
    throw new Error(`Invalid ${label} for a dual-artifact path.`);
  }
  return seg;
}

function cleanExtension(ext: string): string {
  const clean = ext.trim().replace(/^\./, "").toLowerCase();
  if (!/^[a-z0-9]{1,10}$/.test(clean)) {
    throw new Error("Invalid file extension for a dual-artifact path.");
  }
  return clean;
}

export function dualArtifactLayout(
  ownerId: string,
  assetId: string,
  deliveryExt: string,
  opts: { sourceExt?: string; hasCaptions?: boolean } = {},
): DualArtifactLayout {
  const base = `u/${cleanSegment(ownerId, "owner id")}/assets/${cleanSegment(assetId, "asset id")}`;
  const layout: DualArtifactLayout = {
    delivery: `${base}/delivery.${cleanExtension(deliveryExt)}`,
    metadata: `${base}/metadata.json`,
  };
  if (opts.sourceExt) layout.source = `${base}/source.${cleanExtension(opts.sourceExt)}`;
  if (opts.hasCaptions) layout.captions = `${base}/captions.vtt`;
  return layout;
}

export interface ProducedAssetMetadata {
  assetId: string;
  name: string;
  kind: "video";
  createdAt: string;
  durationMs: number;
  artifacts: DualArtifactLayout;
  /** The hosted editor that produced the asset. */
  producedBy: "filmcraft-studio-next";
}

export function buildProducedAssetMetadata(input: {
  ownerId: string;
  assetId: string;
  name: string;
  deliveryExt: string;
  sourceExt?: string;
  hasCaptions?: boolean;
  durationMs: number;
  createdAt?: string;
}): ProducedAssetMetadata {
  return {
    assetId: input.assetId,
    name: input.name,
    kind: "video",
    createdAt: input.createdAt ?? new Date().toISOString(),
    durationMs: input.durationMs,
    artifacts: dualArtifactLayout(input.ownerId, input.assetId, input.deliveryExt, {
      ...(input.sourceExt ? { sourceExt: input.sourceExt } : {}),
      hasCaptions: input.hasCaptions === true,
    }),
    producedBy: "filmcraft-studio-next",
  };
}

export type SaveArtifactSlot = "delivery" | "source" | "captions" | "other";

/**
 * Classify one file the frame saved (filmcraft:save) into its
 * dual-artifact slot, by name and type. Project files (.fcproj) are
 * the kept source, rendered media is the delivery, .vtt is captions.
 */
export function classifySavedFile(name: string): SaveArtifactSlot {
  const lower = name.toLowerCase();
  if (lower.endsWith(".vtt")) return "captions";
  if (lower.endsWith(".fcproj") || lower.endsWith(".json")) return "source";
  if (/\.(mp4|webm|mov|m4v)$/.test(lower)) return "delivery";
  return "other";
}

export interface SavePlanEntry {
  slot: SaveArtifactSlot | "metadata";
  key: string;
}

/**
 * The write plan for one export: the layout keys in write order
 * (delivery, source, captions, metadata last so the index record
 * lands after the bodies it points at).
 */
export function buildSavePlan(metadata: ProducedAssetMetadata): SavePlanEntry[] {
  const { artifacts } = metadata;
  const plan: SavePlanEntry[] = [{ slot: "delivery", key: artifacts.delivery }];
  if (artifacts.source) plan.push({ slot: "source", key: artifacts.source });
  if (artifacts.captions) plan.push({ slot: "captions", key: artifacts.captions });
  plan.push({ slot: "metadata", key: artifacts.metadata });
  return plan;
}

/** The port the live wiring binds to the media Worker upload path. */
export interface DualArtifactWriter {
  put(key: string, body: Blob | string, contentType: string): Promise<void>;
}

/**
 * Write one export through the port: delivery and source bodies,
 * the captions.vtt body when cues exist, and metadata.json last.
 * Returns the metadata record that was written.
 */
export async function writeDualArtifacts(
  writer: DualArtifactWriter,
  input: {
    metadata: ProducedAssetMetadata;
    delivery: Blob;
    deliveryContentType: string;
    source?: Blob;
    sourceContentType?: string;
    captionsVtt?: string;
  },
): Promise<ProducedAssetMetadata> {
  const { artifacts } = input.metadata;
  await writer.put(artifacts.delivery, input.delivery, input.deliveryContentType);
  if (artifacts.source && input.source) {
    await writer.put(artifacts.source, input.source, input.sourceContentType ?? "application/octet-stream");
  }
  if (artifacts.captions && input.captionsVtt) {
    await writer.put(artifacts.captions, input.captionsVtt, "text/vtt");
  }
  await writer.put(artifacts.metadata, JSON.stringify(input.metadata, null, 2), "application/json");
  return input.metadata;
}
