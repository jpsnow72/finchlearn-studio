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
vi.stubEnv("GEMINI_API_KEY", "fixture");
vi.stubEnv("JOB_DIR", "jobs");
const NO_FLAG = new Set(["basic", "plan-studio", "plan-creator"]);
const PLANS = { "plan-studio": "studio", "plan-creator": "creator" };
const auth = vi.fn(async (url, { headers, redirect }) => {
  expect(redirect).toBe("error");
  const id = headers.authorization.slice(7);
  if (String(url).includes("/rest/v1/rpc/effective_plan_level")) {
    return Response.json(PLANS[id] ?? "community");
  }
  expect(String(url)).toBe("https://auth.example/auth/v1/user");
  return Response.json({ id, app_metadata: { studio_render: !NO_FLAG.has(id) } });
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


async function callCapturing(handler, { user, url, method, origin, body, stream }) {
  const headers = {};
  if (user) headers.authorization = "Bearer " + user;
  if (origin) headers.origin = origin;
  if (body) {
    headers["content-type"] = "application/octet-stream";
    headers["x-job-metadata"] = encodeURIComponent(JSON.stringify(body));
  }
  const req = stream ?? Readable.from([Buffer.from("unused")]);
  Object.assign(req, { method, url, headers });
  let status;
  let responseHeaders = {};
  let data = null;
  await handler(req, {
    setHeader() {},
    writeHead(code, hdrs) { status = code; responseHeaders = hdrs ?? {}; },
    end(text) { data = text ? JSON.parse(text) : null; },
  });
  return { status, headers: responseHeaders, ...(data ?? {}) };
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
  it("auto-grants render at Studio plan tier without a manual flag (Studio #617)", async () => {
    const project = { project: { scenes: [{ durationMs: 10 }] } };
    // Studio plan, no app_metadata flag: admitted on both render queues.
    expect((await call(render, "plan-studio", "/matting/jobs", {})).status).toBe(202);
    // Creator plan (below Studio), no flag: still rejected.
    expect((await call(render, "plan-creator", "/jobs", project)).status).toBe(401);
    expect((await call(render, "plan-creator", "/matting/jobs", {})).status).toBe(401);
    // The plan path never applies to the other services' callers here:
    // ingest and ASR keep plain account auth (no render check at all).
    expect((await call(ingest, "plan-creator", "/jobs", media)).jobId).toBeTruthy();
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
  it("allows devstudio CORS preflight and omits unlisted origins (Studio #623)", async () => {
    const ok = await callCapturing(asr, { url: "/jobs", method: "OPTIONS", origin: "https://devstudio.finchlearn.com" });
    expect(ok.status).toBe(204);
    expect(ok.headers["access-control-allow-origin"]).toBe("https://devstudio.finchlearn.com");
    const no = await callCapturing(asr, { url: "/jobs", method: "OPTIONS", origin: "https://evil.example" });
    expect(no.status).toBe(204);
    expect(no.headers["access-control-allow-origin"]).toBeUndefined();
  });
  it("rejects a saturated render queue before reading the request body (Studio #623)", async () => {
    const project = { project: { scenes: [{ durationMs: 10 }] } };
    expect((await call(render, "render-cap", "/jobs", project)).status).toBe(202);
    expect((await call(render, "render-cap", "/matting/jobs", {})).status).toBe(202);
    for (const url of ["/jobs", "/matting/jobs"]) {
      let read = false;
      const stream = new Readable({
        read() {
          read = true;
          this.push(Buffer.from(JSON.stringify(project)));
          this.push(null);
        },
      });
      const third = await callCapturing(render, {
        user: "render-cap",
        url,
        method: "POST",
        stream,
      });
      expect(third.status).toBe(429);
      expect(read).toBe(false);
    }
  });
  it("rejects a saturated ASR queue before reading the upload body (Studio #623)", async () => {
    expect((await call(asr, "asr-cap", "/jobs", { clipId: "cap-1", contentHash: digest("cap-one") }, "cap-one")).status).toBe(202);
    expect((await call(asr, "asr-cap", "/jobs", { clipId: "cap-2", contentHash: digest("cap-two") }, "cap-two")).status).toBe(202);
    let read = false;
    const stream = new Readable({
      read() {
        read = true;
        this.push(Buffer.from("cap-three"));
        this.push(null);
      },
    });
    const third = await callCapturing(asr, {
      user: "asr-cap",
      url: "/jobs",
      method: "POST",
      body: { clipId: "cap-3", contentHash: digest("cap-three") },
      stream,
    });
    expect(third.status).toBe(429);
    expect(read).toBe(false);
  });
});
