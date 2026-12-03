/**
 * sharedLibrary.ts: the one shared media library as the studio-next
 * surface reads it (issue #526).
 *
 * The library is the server-true collection from the Media Studios
 * foundation (open-course-format #2063): Course Media in R2, Finch
 * Stock and Unsplash, one list for every surface. In this repo the
 * three sources are the @finch-studio/media source model
 * (user, finch-stock, unsplash). Listing goes through an injected
 * index client with the same contract as the #2063 shared library
 * (list scoped to the signed-in caller over the key-checked media
 * Worker path); when no client is configured, or the call fails, the
 * surface falls back to the caller's local items and says so through
 * the returned source, never silently.
 *
 * Drag to upload lands here too: an upload port (the existing Worker
 * upload path in the live wiring) stores the file, and the returned
 * asset joins the list without a reload.
 */
import type { MediaAsset, MediaSource } from "@finch-studio/media";

export type SharedLibrarySource = MediaSource;

/** The rail sections, in frame order. The labels are the user facing
 * names for the three library sources. */
export const SHARED_LIBRARY_SECTIONS: {
  source: SharedLibrarySource;
  label: string;
}[] = [
  { source: "user", label: "Course Media" },
  { source: "finch-stock", label: "Finch Stock" },
  { source: "unsplash", label: "Unsplash" },
];

export interface SharedLibraryIndexClient {
  list(): Promise<MediaAsset[]>;
  upload(file: File): Promise<MediaAsset>;
}

export interface SharedLibraryListing {
  items: MediaAsset[];
  /** server when the index answered, local when the fallback ran. */
  source: "server" | "local";
}

export function filterLibraryItems(
  items: MediaAsset[],
  source: SharedLibrarySource,
  query: string,
): MediaAsset[] {
  const q = query.trim().toLowerCase();
  return items.filter((item) => {
    if (item.source !== source) return false;
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      item.tags.some((tag) => tag.toLowerCase().includes(q))
    );
  });
}

/**
 * List the shared library, server first. A missing client, a signed
 * out session or an unreachable index all fall back to the local
 * items the caller already holds, reported as source "local".
 */
export async function listSharedLibrary(
  client: SharedLibraryIndexClient | null,
  localItems: MediaAsset[],
): Promise<SharedLibraryListing> {
  if (client) {
    try {
      const items = await client.list();
      return { items: [...items].sort((a, b) => a.name.localeCompare(b.name)), source: "server" };
    } catch {
      // Endpoint unavailable: the local list is the honest fallback.
    }
  }
  return { items: [...localItems], source: "local" };
}

/** Upload one dropped file into the library through the port. */
export async function uploadToSharedLibrary(
  client: SharedLibraryIndexClient,
  file: File,
): Promise<MediaAsset> {
  return client.upload(file);
}

/** The drag payload key the rail writes and the timeline reads. */
export const LIBRARY_ASSET_DRAG_TYPE = "application/x-finch-library-asset";

export function libraryAssetDragData(asset: MediaAsset): string {
  return JSON.stringify({ assetId: asset.id });
}

export function parseLibraryAssetDragData(
  data: string,
  items: MediaAsset[],
): MediaAsset | null {
  try {
    const parsed = JSON.parse(data) as { assetId?: unknown };
    if (typeof parsed.assetId !== "string") return null;
    return items.find((item) => item.id === parsed.assetId) ?? null;
  } catch {
    return null;
  }
}
