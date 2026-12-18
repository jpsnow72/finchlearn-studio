/**
 * projectPersistence.ts: durable local project save/restore for
 * /studio-next (issue #597).
 *
 * Wraps the shared Simple/Advanced NleState through OCF mapping
 * (ocfProjectMapping.ts) into localStorage and stores locally uploaded
 * media blobs in IndexedDB so edits, titles, captions, trims, and
 * uploaded clips survive a full page reload and export cleanly.
 */
import type { MediaAsset } from "@finch-studio/media";
import type { NleState } from "./nleState";
import {
  unwrapOcfToFilmCraft,
  wrapFilmCraftToOcf,
  type PersistedFilmCraftProject,
} from "./ocfProjectMapping";

export interface PersistedStudioNextEnvelope {
  version: 1;
  savedAt: string;
  mode: "simple" | "advanced";
  ocf: PersistedFilmCraftProject;
  localAssets: MediaAsset[];
}

export interface LoadedStudioNextProject {
  nleState: NleState;
  mode: "simple" | "advanced";
  localAssets: MediaAsset[];
  savedAt: string;
}

const IDB_NAME = "finch-studio-next-media-v1";
const IDB_STORE = "blobs";

function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function storeLocalMediaBlob(assetId: string, blob: Blob): Promise<void> {
  const db = await openMediaDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(blob, assetId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function loadLocalMediaBlobUrl(assetId: string): Promise<string | null> {
  const db = await openMediaDb();
  if (!db) return null;
  return new Promise<string | null>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(assetId);
      req.onsuccess = () => {
        db.close();
        const result = req.result;
        if (result instanceof Blob && typeof URL !== "undefined" && URL.createObjectURL) {
          resolve(URL.createObjectURL(result));
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function rehydrateLocalAssetUrls(assets: readonly MediaAsset[]): Promise<MediaAsset[]> {
  const out: MediaAsset[] = [];
  for (const asset of assets) {
    if (asset.remoteUrl && !asset.remoteUrl.startsWith("blob:")) {
      out.push(asset);
      continue;
    }
    const restoredUrl = await loadLocalMediaBlobUrl(asset.id);
    out.push(restoredUrl ? { ...asset, remoteUrl: restoredUrl } : asset);
  }
  return out;
}

export function saveStudioNextProject(
  persistKey: string,
  payload: {
    nleState: NleState;
    mode: "simple" | "advanced";
    localAssets?: readonly MediaAsset[];
  },
): boolean {
  if (typeof localStorage === "undefined" || !persistKey) return false;
  try {
    const title = payload.nleState.projectName?.trim() || "Untitled video";
    const ocf = wrapFilmCraftToOcf("studio-next-project", title, payload.nleState, {
      aspect: payload.nleState.aspect ?? "16:9",
    });
    const sanitizedAssets: MediaAsset[] = (payload.localAssets ?? []).map((asset) => ({
      ...asset,
      remoteUrl: asset.remoteUrl?.startsWith("blob:") ? undefined : asset.remoteUrl,
    }));
    const envelope: PersistedStudioNextEnvelope = {
      version: 1,
      savedAt: new Date().toISOString(),
      mode: payload.mode,
      ocf,
      localAssets: sanitizedAssets,
    };
    localStorage.setItem(persistKey, JSON.stringify(envelope));
    return true;
  } catch {
    return false;
  }
}

export function loadStudioNextProject(persistKey: string): LoadedStudioNextProject | null {
  if (typeof localStorage === "undefined" || !persistKey) return null;
  try {
    const raw = localStorage.getItem(persistKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedStudioNextEnvelope>;
    if (parsed.version !== 1 || !parsed.ocf) return null;
    const unwrapped = unwrapOcfToFilmCraft(parsed.ocf);
    const nleState: NleState = {
      ...unwrapped.nleState,
      projectName: unwrapped.nleState.projectName ?? unwrapped.title,
      aspect: unwrapped.nleState.aspect ?? unwrapped.aspect,
    };
    return {
      nleState,
      mode: parsed.mode === "advanced" ? "advanced" : "simple",
      localAssets: Array.isArray(parsed.localAssets) ? parsed.localAssets : [],
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function inferMediaKindFromFile(file: File): "video" | "audio" | "image" {
  const mime = (file.type || "").toLowerCase();
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  const lower = file.name.toLowerCase();
  if (/\.(mp3|wav|ogg|m4a|aac|flac)$/.test(lower)) return "audio";
  if (/\.(png|jpe?g|webp|gif|svg|bmp)$/.test(lower)) return "image";
  return "video";
}

/**
 * Create an object URL and inspect a local File's real duration/dimensions
 * with a bounded timeout so unit tests and unsupported containers never hang.
 */
export async function probeLocalMediaFile(file: File): Promise<{
  kind: "video" | "audio" | "image";
  durationMs: number;
  width?: number;
  height?: number;
  objectUrl: string;
}> {
  const kind = inferMediaKindFromFile(file);
  const objectUrl =
    typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
      ? URL.createObjectURL(file)
      : "";

  const isJsdom =
    typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent ?? "");
  if (!objectUrl || typeof document === "undefined" || isJsdom) {
    return { kind, durationMs: kind === "image" ? 5000 : 6000, objectUrl };
  }

  if (kind === "image") {
    const dims = await new Promise<{ width?: number; height?: number }>((resolve) => {
      const img = new Image();
      const timer = setTimeout(() => resolve({}), 1500);
      img.onload = () => {
        clearTimeout(timer);
        resolve({ width: img.naturalWidth || undefined, height: img.naturalHeight || undefined });
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve({});
      };
      img.src = objectUrl;
    });
    return { kind, durationMs: 5000, ...dims, objectUrl };
  }

  const meta = await new Promise<{ durationMs: number; width?: number; height?: number }>(
    (resolve) => {
      const el = document.createElement(kind === "audio" ? "audio" : "video");
      el.preload = "metadata";
      el.muted = true;
      const finish = (durSec: number, width?: number, height?: number) => {
        clearTimeout(timer);
        el.removeAttribute("src");
        const validMs =
          Number.isFinite(durSec) && durSec > 0 ? Math.max(500, Math.round(durSec * 1000)) : 6000;
        resolve({ durationMs: validMs, width, height });
      };
      const timer = setTimeout(() => finish(6), 2000);
      el.onloadedmetadata = () => {
        const v = el as HTMLVideoElement;
        finish(
          el.duration,
          kind === "video" ? v.videoWidth || undefined : undefined,
          kind === "video" ? v.videoHeight || undefined : undefined,
        );
      };
      el.onerror = () => finish(6);
      el.src = objectUrl;
    },
  );

  return { kind, ...meta, objectUrl };
}
