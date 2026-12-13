/**
 * mediaLibraryBridge.ts: binds the hosted FilmCraft editor's media
 * operations (bin contents, pick, insert, relink) to the shared R2
 * library (#538), extending the #526 rail.
 *
 * One library, never a per-tool store:
 * - Bin contents are a live view over SharedLibraryIndexClient.
 * - Assets are referenced by R2 key only; no media bytes or data URIs
 *   are stored in project documents.
 * - Admin switch: `filmcraft-media-library` (default: on). When off,
 *   the bridge is inert and returns an empty bin view.
 */
import type { MediaAsset } from "@finch-studio/media";
import { isStudioNextFeatureEnabled, type StudioNextFlagOverrides } from "./featureFlags";
import { listSharedLibrary, type SharedLibraryIndexClient } from "./sharedLibrary";
import type { NleClip } from "./nleState";

export interface EditorBinView {
  enabled: boolean;
  source: "server" | "local" | "disabled";
  items: MediaAsset[];
}

export async function getEditorBinView(
  client: SharedLibraryIndexClient | null,
  localItems: MediaAsset[],
  flags?: StudioNextFlagOverrides,
): Promise<EditorBinView> {
  if (!isStudioNextFeatureEnabled(flags, "filmcraft-media-library")) {
    return { enabled: false, source: "disabled", items: [] };
  }
  const listing = await listSharedLibrary(client, localItems);
  return {
    enabled: true,
    source: listing.source,
    items: listing.items,
  };
}

/**
 * Validates that an asset reference is an R2 key (never inline bytes
 * or a data: URI) before persisting in a project document.
 */
export function isR2KeyOnlyReference(assetIdOrKey: string): boolean {
  if (!assetIdOrKey || assetIdOrKey.trim().length === 0) return false;
  if (assetIdOrKey.startsWith("data:") || assetIdOrKey.startsWith("blob:")) return false;
  return true;
}

/**
 * Relinks a clip in the hosted editor to a shared library asset by R2 key.
 * Returns null if the feature flag is off or the asset key is invalid.
 */
export function relinkClipToSharedAsset(
  clip: NleClip,
  asset: MediaAsset,
  flags?: StudioNextFlagOverrides,
): NleClip | null {
  if (!isStudioNextFeatureEnabled(flags, "filmcraft-media-library")) {
    return null;
  }
  if (!isR2KeyOnlyReference(asset.id)) {
    return null;
  }
  return {
    ...clip,
    assetId: asset.id,
    name: asset.name,
  };
}
