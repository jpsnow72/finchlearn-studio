/**
 * Same-origin stage preview sources for matted footage (issue #122).
 *
 * The stage composite reads footage pixels back through a canvas
 * (drawMattedFrame calls getImageData), so the footage frame must be
 * same-origin or CORS-clean. Verified live in session 69 against the
 * "S64 Matte Check" project: the MDN flower host serves
 * Access-Control-Allow-Origin *, but the w3schools mov_bbb host
 * serves no CORS headers at all, so the session 68 CORS-mode element
 * load fails there, the plain fallback plays, and the composite
 * readback throws a SecurityError on the tainted canvas.
 *
 * Two readable routes, tried in order for footage with a ready matte:
 *
 * 1. Blob: fetch the preview bytes with a normal CORS fetch and play
 *    them through a blob object URL. A blob URL is same-origin, so
 *    its frames are always canvas-readable.
 * 2. Ingest can transcode readable uploads. A host that denies CORS
 *    requires a local import before the user can request a proxy.
 *
 * A no-cors opaque fetch is NOT a route: verified firsthand in
 * headless Chromium (session 69) that an opaque response body reads
 * back as zero bytes to script, so no blob can be built from it.
 *
 * When neither route yields a readable source, the caller keeps the
 * direct-URL chain (CORS mode, then plain), so playback is never
 * worse than before and the composite failure stays honest.
 */
import {
  ingestArtefactUrl, proxyBlobUrl,
  ingestConfigured,
  pollIngestJob,
  requestIngestJob,
} from "./ingestClient";

export type StageFetch = (input: string, init?: RequestInit) => Promise<Response>;

export function mattedStageBlobNeeded(matteReady: boolean, src: string): boolean {
  return matteReady && /^https?:\/\//i.test(src);
}

export async function fetchSameOriginBlobUrl(
  src: string,
  fetchImpl: StageFetch = (input, init) => fetch(input, init),
  createObjectUrl: (blob: Blob) => string = (blob) => URL.createObjectURL(blob),
): Promise<string | null> {
  try {
    const res = await fetchImpl(src);
    if (!res.ok) return null;
    const blob = await res.blob();
    return blob.size > 0 ? createObjectUrl(blob) : null;
  } catch {
    return null;
  }
}

export async function hashSourceBytes(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * One-shot readable-source resolution for the export path, which
 * preloads every footage element before its frame loop: for footage
 * with a ready matte, resolve the blob route, then the ingest
 * proxy, then the original URL. Non-matted footage and
 * non-http sources keep the original untouched, exactly as before.
 */
export async function resolveReadableFootageSrc(
  resource: string,
  matteReady: boolean,
  deps: {
    blob?: typeof fetchSameOriginBlobUrl;
    proxy?: typeof fetchStageProxyUrl;
  } = {},
): Promise<string> {
  if (!mattedStageBlobNeeded(matteReady, resource)) return resource;
  const blob = await (deps.blob ?? fetchSameOriginBlobUrl)(resource);
  if (blob) return blob;
  const proxy = await (deps.proxy ?? fetchStageProxyUrl)(resource);
  return proxy ?? resource;
}

export interface StageProxyDeps {
  configured: boolean;
  source: (url: string) => Promise<{ contentHash: string; bytes: ArrayBuffer }>;
  request: typeof requestIngestJob;
  poll: typeof pollIngestJob;
  artefactUrl: (...args: Parameters<typeof ingestArtefactUrl>) => string | Promise<string>;
}

const defaultStageProxyDeps: StageProxyDeps = {
  configured: ingestConfigured,
  source: async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error("Source unavailable");
    const bytes = await response.arrayBuffer();
    return { bytes, contentHash: await hashSourceBytes(bytes) };
  },
  request: requestIngestJob,
  poll: pollIngestJob,
  artefactUrl: (...args) => proxyBlobUrl(ingestArtefactUrl(...args)),
};

export async function fetchStageProxyUrl(
  src: string,
  deps: StageProxyDeps = defaultStageProxyDeps,
): Promise<string | null> {
  if (!deps.configured || !src.startsWith("https://")) return null;
  try {
    const { contentHash, bytes } = await deps.source(src);
    const handle = await deps.request({
      sourceR2Key: `url-source/${contentHash}`,
      contentHash,
      kind: "video",
      bytes,
    });
    if (!handle) return null;
    const final = await deps.poll(handle, { intervalMs: 2000, timeoutMs: 180_000 });
    if (final.status !== "done" || !final.outputs?.proxy) return null;
    return await deps.artefactUrl(handle, "proxy-720p.mp4");
  } catch {
    return null;
  }
}
