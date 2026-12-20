import { describe, expect, it, vi } from "vitest";
import { Readable, Writable } from "node:stream";
import { digest, full } from "./jobAccess.mjs";

const handlers = [];
vi.mock("node:http", () => ({
  createServer(handler) {
    handlers.push(handler);
    return { listen() {} };
  },
}));
vi.mock("node:fs", () => ({
  createWriteStream: () => new Writable({ write(_chunk, _encoding, done) { done(); } }),
}));
vi.mock("node:fs/promises", () => ({
  mkdir: async path => { if (path !== "jobs") await new Promise(() => {}); },
  rm: async () => {},
}));
vi.mock("puppeteer-core", () => ({ default: {} }));
vi.mock("./render/matting.mjs", () => ({
  validateMatteRequest: () => null,
  runMatteJob: () => new Promise(() => {}),
}));
vi.stubEnv("SUPABASE_URL", "https://auth.example");
vi.stubEnv("SUPABASE_ANON_KEY", "fixture");
vi.stubEnv("OPENAI_API_KEY", "fixture");
vi.stubEnv("JOB_DIR", "jobs");
const auth = vi.fn(async (url, { headers, redirect }) => {
  expect(String(url)).toBe("https://auth.example/auth/v1/user");
  expect(redirect).toBe("error");
  const id = headers.authorization.slice(7);
  return Response.json({ id, app_metadata: { studio_render: id !== "basic" } });
});
vi.stubGlobal("fetch", auth);
await import("./render/server.mjs");
await import("./ingest/server.mjs");
await import("./asr/server.mjs");
const [render, ingest, asr] = handlers;
const media = { sourceR2Key: "clip", clipId: "clip", contentHash: digest("movie"), kind: "video" };
async function call(handler, user, url, body, bytes = "movie") {
  const headers = { "x-render-key": "old", "x-ingest-key": "old", "x-asr-key": "old" };
  if (user) headers.authorization = "Bearer " + user;
  if (handler !== render) {
    headers["content-type"] = "application/octet-stream";
    headers["x-job-metadata"] = encodeURIComponent(JSON.stringify(body));
  }
  const req = Readable.from([Buffer.from(handler === render ? JSON.stringify(body ?? {}) : bytes)]);
  Object.assign(req, { method: body ? "POST" : "GET", url, headers });
  let status;
  let data;
  await handler(req, {
    setHeader() {},
    writeHead(code) { status = code; },
    end(text) { data = JSON.parse(text); },
  });
  return { status, ...data };
}

describe("account job authorization", () => {
  it("rejects shared keys at all admissions", async () => {
    for (const service of handlers) expect((await call(service, null, "/jobs", media)).status).toBe(401);
  });
  it("checks render entitlement and shares capacity across both queues", async () => {
    const project = { project: { scenes: [{ durationMs: 10 }] } };
    expect((await call(render, "basic", "/jobs", project)).status).toBe(401);
    expect((await call(render, "basic", "/matting/jobs", {})).status).toBe(401);
    const job = await call(render, "a", "/jobs", project);
    expect(job.status).toBe(202);
    expect((await call(render, "a", "/matting/jobs", {})).status).toBe(202);
    expect((await call(render, "a", "/jobs", project)).status).toBe(429);
    expect((await call(render, "a", "/matting/jobs", {})).status).toBe(429);
    expect((await call(render, "a", "/jobs/" + job.jobId)).status).toBe(200);
    for (const suffix of ["", "/file"]) {
      expect((await call(render, "b", "/jobs/" + job.jobId + suffix)).status).toBe(404);
    }
    expect(full(Array.from({length: 16}, (_, owner) => ({owner, state: "queued"})), "new")).toBe(true);
  });
  it("checks actual bytes before ingest deduplication and isolates files", async () => {
    const a = await call(ingest, "a", "/jobs", media);
    expect(a.jobId).toBeTruthy();
    expect((await call(ingest, "a", "/jobs", media, "different")).status).toBe(400);
    expect((await call(ingest, "a", "/jobs", media)).deduped).toBe(true);
    expect((await call(ingest, "b", "/jobs", media)).jobId).not.toBe(a.jobId);
    for (const suffix of ["", "/file/peaks.json?token=old"]) {
      expect((await call(ingest, "b", "/jobs/" + a.jobId + suffix)).status).toBe(404);
    }
  });
  it("refuses caller URLs on both media services before processing", async () => {
    for (const service of [ingest, asr]) {
      auth.mockClear();
      expect((await call(service, "a", "/jobs", { ...media, sourceUrl: "https://other.example" })).status).toBe(400);
      expect(auth).toHaveBeenCalledTimes(1);
    }
  });
  it("scopes transcription dedupe and polling to the uploader", async () => {
    const a = await call(asr, "a", "/jobs", media);
    expect(a.jobId).toBeTruthy();
    expect((await call(asr, "a", "/jobs", media)).jobId).toBe(a.jobId);
    expect((await call(asr, "b", "/jobs", media)).jobId).not.toBe(a.jobId);
    expect((await call(asr, "b", "/jobs/" + a.jobId)).status).toBe(404);
    expect((await call(asr, "a", "/jobs/" + a.jobId)).status).toBe(200);
  });
  it("rejects a declared clip hash that does not match the uploaded bytes", async () => {
    expect((await call(asr, "a", "/jobs", { ...media, contentHash: digest("other") })).status).toBe(400);
  });
});
