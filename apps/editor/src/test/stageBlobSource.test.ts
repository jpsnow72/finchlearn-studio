// @vitest-environment jsdom
/**
 * Issue #122: matted stage footage must composite from same-origin
 * frames. Hosts that serve no CORS headers fail the CORS-mode element
 * load and taint the canvas on the plain fallback. Route 1 fetches
 * the preview bytes into a same-origin blob URL. Route 2 asks the
 * ingest service to process uploaded bytes and plays its
 * CORS-served proxy artefact. A no-cors opaque fetch is not a route:
 * its body reads back as zero bytes to script (verified firsthand).
 */
import { describe, expect, it, vi } from "vitest";
import {
  fetchSameOriginBlobUrl,
  resolveReadableFootageSrc,
  fetchStageProxyUrl,
  hashSourceBytes,
  mattedStageBlobNeeded,
  type StageFetch,
  type StageProxyDeps,
} from "../stageBlobSource.js";

const okResponse = (body: string) => ({
  ok: true,
  blob: async () => new Blob([body], { type: "video/mp4" }),
});

describe("mattedStageBlobNeeded (issue #122)", () => {
  it("only fetches bytes for matted http(s) footage", () => {
    expect(mattedStageBlobNeeded(true, "https://a.example/v.mp4")).toBe(true);
    expect(mattedStageBlobNeeded(true, "http://a.example/v.mp4")).toBe(true);
    expect(mattedStageBlobNeeded(false, "https://a.example/v.mp4")).toBe(false);
    expect(mattedStageBlobNeeded(true, "media/clip.mp4")).toBe(false);
    expect(mattedStageBlobNeeded(true, "blob:https://x/1")).toBe(false);
  });
});

describe("fetchSameOriginBlobUrl (issue #122)", () => {
  it("builds a blob URL from a CORS fetch", async () => {
    const fetchImpl = vi.fn(async () => okResponse("cors-bytes"));
    const create = vi.fn((blob: Blob) => `blob:made-${blob.size}`);
    const url = await fetchSameOriginBlobUrl("https://a.example/v.mp4", fetchImpl as unknown as StageFetch, create);
    expect(url).toBe("blob:made-10");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith("https://a.example/v.mp4");
  });

  it("returns null when CORS is refused, the status is bad, or the body is empty", async () => {
    const refused = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
    expect(await fetchSameOriginBlobUrl("https://w.example/v.mp4", refused as unknown as StageFetch, () => "blob:x")).toBeNull();
    const badStatus = vi.fn(async () => ({ ok: false, blob: async () => new Blob(["no"]) }));
    expect(await fetchSameOriginBlobUrl("https://a.example/v.mp4", badStatus as unknown as StageFetch, () => "blob:x")).toBeNull();
    const empty = vi.fn(async () => ({ ok: true, blob: async () => new Blob([]) }));
    expect(await fetchSameOriginBlobUrl("https://a.example/v.mp4", empty as unknown as StageFetch, () => "blob:x")).toBeNull();
  });
});

describe("hashSourceBytes (issue #122)", () => {
  it("is the SHA-256 hex of the original bytes", async () => {
    expect(await hashSourceBytes(new Uint8Array([97, 98, 99]).buffer)).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("fetchStageProxyUrl (issue #122)", () => {
  const handle = { jobId: "ingest-abc", token: "tok", deduped: false };
  const deps = (patch: Partial<StageProxyDeps> = {}): StageProxyDeps => ({
    configured: true,
    source: async () => ({ contentHash: "ab12", bytes: new ArrayBuffer(1) }),
    request: vi.fn(async () => handle) as StageProxyDeps["request"],
    poll: vi.fn(async () => ({
      status: "done", attempts: 1, error: null,
      outputs: { proxy: { r2Key: "derived/ab/ab12/proxy-720p.mp4" } },
    })) as unknown as StageProxyDeps["poll"],
    artefactUrl: ((h: { jobId: string }, name: string) =>
      "https://ingest.example/jobs/" + h.jobId + "/file/" + name) as StageProxyDeps["artefactUrl"],
    ...patch,
  });

  it("requests a byte upload and returns the proxy artefact URL", async () => {
    const d = deps();
    const url = await fetchStageProxyUrl("https://w.example/v.mp4", d);
    expect(url).toBe("https://ingest.example/jobs/ingest-abc/file/proxy-720p.mp4");
    expect(d.request).toHaveBeenCalledWith({
      sourceR2Key: "url-source/ab12",
      contentHash: "ab12",
      kind: "video",
      bytes: new ArrayBuffer(1),
    });
  });

  it("returns null when unconfigured, not https, refused, or the job fails", async () => {
    expect(await fetchStageProxyUrl("https://w.example/v.mp4", deps({ configured: false }))).toBeNull();
    expect(await fetchStageProxyUrl("http://w.example/v.mp4", deps())).toBeNull();
    expect(await fetchStageProxyUrl("https://w.example/v.mp4", deps({
      request: vi.fn(async () => null) as StageProxyDeps["request"],
    }))).toBeNull();
    expect(await fetchStageProxyUrl("https://w.example/v.mp4", deps({
      poll: vi.fn(async () => ({ status: "failed", attempts: 3, error: "boom", outputs: null })) as unknown as StageProxyDeps["poll"],
    }))).toBeNull();
  });
});

describe("resolveReadableFootageSrc (issue #122)", () => {
  it("prefers the blob, then the proxy, then the original", async () => {
    const blob = vi.fn(async () => "blob:readable");
    const proxy = vi.fn(async () => "https://ingest.example/proxy.mp4");
    expect(await resolveReadableFootageSrc("https://w.example/v.mp4", true, { blob, proxy })).toBe("blob:readable");
    expect(proxy).not.toHaveBeenCalled();
    const noBlob = vi.fn(async () => null);
    expect(await resolveReadableFootageSrc("https://w.example/v.mp4", true, { blob: noBlob, proxy })).toBe("https://ingest.example/proxy.mp4");
    const noProxy = vi.fn(async () => null);
    expect(await resolveReadableFootageSrc("https://w.example/v.mp4", true, { blob: noBlob, proxy: noProxy })).toBe("https://w.example/v.mp4");
  });

  it("leaves unmatted footage and local sources untouched", async () => {
    const blob = vi.fn(async () => "blob:unused");
    const proxy = vi.fn(async () => "https://ingest.example/proxy.mp4");
    expect(await resolveReadableFootageSrc("https://w.example/v.mp4", false, { blob, proxy })).toBe("https://w.example/v.mp4");
    expect(await resolveReadableFootageSrc("media/clip.mp4", true, { blob, proxy })).toBe("media/clip.mp4");
    expect(blob).not.toHaveBeenCalled();
    expect(proxy).not.toHaveBeenCalled();
  });
});
