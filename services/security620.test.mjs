// Studio #620 regression tests: resource exhaustion bounds across the
// ingest, generate and render services. No live services: Supabase,
// the Gemini provider and Puppeteer are in-memory fixtures. The
// reserve/settle/release fixture mirrors migration 0108 semantics so
// the service behaviour around the RPCs is pinned here; the SQL
// itself is reviewed and applied by the coordinator, never by tests.
import { describe, expect, it, vi, beforeEach } from "vitest";
import { Readable, Writable } from "node:stream";
import { createPeakAggregator, digest, receive } from "./jobAccess.mjs";

const handlers = [];
vi.mock("node:http", () => ({
  createServer(handler) {
    handlers.push(handler);
    return { listen() {} };
  },
}));
vi.mock("node:fs", () => ({
  createWriteStream: () => new Writable({ write(_chunk, _enc, done) { done(); } }),
  createReadStream: () => Readable.from([]),
}));
vi.mock("node:fs/promises", () => ({
  mkdir: async () => {},
  rm: async () => {},
  rename: async () => {},
  writeFile: async () => {},
  stat: async () => ({ size: 10 }),
  readFile: async () => Buffer.alloc(0),
}));

const renderPage = { token: null, finish: null };
vi.mock("puppeteer-core", () => ({
  default: {
    launch: async () => ({
      newPage: async () => ({
        evaluateOnNewDocument: async () => {},
        goto: async () => {},
        waitForFunction: async () => {},
        evaluate: async (_fn, arg) => {
          renderPage.token = arg.token;
          return new Promise((resolve) => {
            renderPage.finish = () => resolve({ ok: true });
          });
        },
      }),
      close: async () => {},
    }),
  },
}));
vi.mock("./render/matting.mjs", () => ({
  validateMatteRequest: () => null,
  runMatteJob: () => new Promise(() => {}),
}));

vi.stubEnv("SUPABASE_URL", "https://sb.example");
vi.stubEnv("SUPABASE_ANON_KEY", "fixture");
vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture");
vi.stubEnv("GEN_APP_KEY", "test-app-key");
vi.stubEnv("GEMINI_API_KEY", "fixture");
vi.stubEnv("GEMINI_BASE", "https://gemini.example/v1beta");
vi.stubEnv("DATA_DIR", "gen-data");
vi.stubEnv("JOB_DIR", "jobs");
vi.stubEnv("PUBLIC_URL", "https://gen.example/generate");

// --- In-memory Supabase + Gemini fixture -------------------------------
const PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";
const state = {
  plan: "keeper",
  geminiCalls: 0,
  geminiDelayMs: 0,
  geminiFail: false,
  usage: [], // { user, unit, key }
  reservations: new Map(), // user|key -> { state, requestHash, attemptId, result }
  attemptSeq: 0,
};

function resetState() {
  state.plan = "keeper";
  state.geminiCalls = 0;
  state.geminiDelayMs = 0;
  state.geminiFail = false;
  state.usage = [];
  state.reservations = new Map();
  state.attemptSeq = 0;
}

// Mirrors reserve_ai_generation in migration 0108. Runs synchronously
// inside the fetch fixture, like the advisory-locked SQL function. Each
// reservation carries a unique attempt id; settle/release bind to it.
function reserveFixture(args) {
  const key = `${args.p_user_id}|${args.p_idempotency_key}`;
  const existing = state.reservations.get(key);
  if (existing?.state === "completed") {
    return existing.requestHash !== args.p_request_hash
      ? { outcome: "conflict" }
      : { outcome: "completed", result: existing.result, pool_funded: false };
  }
  if (existing?.state === "reserved") {
    return existing.requestHash !== args.p_request_hash
      ? { outcome: "conflict" }
      : { outcome: "in_progress", attempt_id: existing.attemptId };
  }
  if (state.usage.some((u) => u.user === args.p_user_id && u.key === args.p_idempotency_key)) {
    return { outcome: "legacy_completed" };
  }
  if (args.p_allowance !== null) {
    const used = state.usage.filter(
      (u) => u.user === args.p_user_id && args.p_units.includes(u.unit),
    ).length;
    const reserved = [...state.reservations.entries()].filter(
      ([k, r]) => k.startsWith(`${args.p_user_id}|`) && r.state === "reserved",
    ).length;
    if (used + reserved >= args.p_allowance + Math.max(0, args.p_pool_remaining ?? 0)) {
      return { outcome: "denied" };
    }
  }
  state.attemptSeq += 1;
  const attemptId = `attempt-${state.attemptSeq}`;
  state.reservations.set(key, { state: "reserved", requestHash: args.p_request_hash, attemptId });
  return { outcome: "reserved", pool_funded: false, attempt_id: attemptId };
}

const fetchFixture = vi.fn(async (url, init = {}) => {
  const href = String(url);
  if (href.includes("/auth/v1/user")) {
    const id = init.headers.authorization.slice(7);
    return Response.json({ id, app_metadata: { studio_render: true } });
  }
  if (href.includes("gemini.example")) {
    state.geminiCalls++;
    if (state.geminiDelayMs) {
      await new Promise((r) => setTimeout(r, state.geminiDelayMs));
    }
    if (state.geminiFail) {
      return Response.json({ error: { message: "fixture failure" } }, { status: 500 });
    }
    return Response.json({
      candidates: [
        { content: { parts: [{ inlineData: { data: PNG_B64, mimeType: "image/png" } }] } },
      ],
    });
  }
  if (href.includes("/rest/v1/rpc/")) {
    const name = href.split("/rpc/")[1];
    const args = JSON.parse(init.body ?? "{}");
    if (name === "effective_plan_level") return Response.json(state.plan);
    if (name === "promo_topup_balance") return Response.json({ kinds: [] });
    if (name === "reserve_ai_generation") return Response.json(reserveFixture(args));
    if (name === "settle_ai_generation") {
      const key = `${args.p_user_id}|${args.p_idempotency_key}`;
      const existing = state.reservations.get(key);
      if (!existing || existing.requestHash !== args.p_request_hash) {
        return Response.json({ outcome: "missing" });
      }
      // A stale settler whose attempt was reclaimed must not settle the
      // newer reservation (migration 0108 attempt id binding).
      if (existing.attemptId !== args.p_attempt_id) {
        return Response.json({ outcome: "missing" });
      }
      if (existing.state === "completed") {
        return Response.json({ outcome: "completed", result: existing.result, pool_funded: false });
      }
      existing.state = "completed";
      existing.result = args.p_result;
      if (!state.usage.some((u) => u.user === args.p_user_id && u.key === args.p_idempotency_key)) {
        state.usage.push({ user: args.p_user_id, unit: args.p_unit, key: args.p_idempotency_key });
      }
      return Response.json({ outcome: "settled", result: args.p_result, pool_funded: false });
    }
    if (name === "release_ai_generation") {
      const existing = state.reservations.get(`${args.p_user_id}|${args.p_idempotency_key}`);
      if (existing?.state === "reserved" && existing.requestHash === args.p_request_hash && existing.attemptId === args.p_attempt_id) {
        existing.state = "released";
      }
      return Response.json({ outcome: "released" });
    }
    return Response.json({ ok: true });
  }
  if (href.includes("/rest/v1/ai_usage")) {
    const params = new URL(href).searchParams;
    const user = (params.get("user_id") ?? "").replace("eq.", "");
    const unit = (params.get("unit") ?? "").replace("eq.", "");
    const count = state.usage.filter((u) => u.user === user && u.unit === unit).length;
    return new Response("[]", { headers: { "content-range": `0-0/${count}` } });
  }
  return Response.json({}, { status: 404 });
});
vi.stubGlobal("fetch", fetchFixture);

await import("./render/server.mjs");
await import("./ingest/server.mjs");
await import("./generate/server.mjs");
const [render, ingest, generate] = handlers;

function call(handler, { method = "POST", url, headers = {}, body = null, stream = null }) {
  const req = stream ?? Readable.from(body === null ? [] : [Buffer.from(body)]);
  Object.assign(req, { method, url, headers });
  let status;
  let data;
  const promise = handler(req, {
    setHeader() {},
    writeHead(code) { status = code; },
    end(text) { data = text ? JSON.parse(text) : null; },
  }).then(() => ({ status, ...data }));
  return promise;
}

function generateCall(user, key, prompt = "a fox") {
  return call(generate, {
    url: "/",
    headers: {
      "x-finch-ai-key": "test-app-key",
      authorization: `Bearer ${user}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ kind: "prop", userPrompt: prompt, idempotencyKey: key }),
  });
}

const tick = () => new Promise((r) => setTimeout(r, 10));

describe("bounded upload receive (#620 finding 1)", () => {
  it("rejects over-limit and declared over-limit bodies with 413 while reading", async () => {
    const over = Readable.from([Buffer.alloc(10)]);
    over.headers = {};
    await expect(receive(over, "jobs", 5)).rejects.toMatchObject({ status: 413 });
    const declared = Readable.from([Buffer.from("x")]);
    declared.headers = { "content-length": "9999" };
    await expect(receive(declared, "jobs", 5)).rejects.toMatchObject({ status: 413 });
  });

  it("aborts a stalled upload on the idle deadline", async () => {
    const stalled = new Readable({ read() {} });
    stalled.headers = {};
    stalled.push(Buffer.from("partial"));
    await expect(
      receive(stalled, "jobs", 1024, { timeoutMs: 5000, idleTimeoutMs: 30 }),
    ).rejects.toMatchObject({ status: 408 });
  });

  it("aggregates waveform peaks incrementally across chunk splits", () => {
    const samples = Buffer.alloc(16);
    [0.5, -1, 0.25, 1].forEach((v, i) => samples.writeFloatLE(v, i * 4));
    const agg = createPeakAggregator(2, 4, 100);
    agg.pushBytes(samples.subarray(0, 3));
    agg.pushBytes(samples.subarray(3));
    expect(agg.finish()).toEqual([
      { min: -1, max: 0.5 },
      { min: 0.25, max: 1 },
    ]);
    const capped = createPeakAggregator(2, 4, 2);
    expect(() => capped.pushBytes(samples)).toThrow(/duration limit/);
  });

  it("caps concurrent ingest uploads per account before a job exists", async () => {
    const media = { sourceR2Key: "clip", contentHash: digest("movie"), kind: "video" };
    const headers = {
      authorization: "Bearer ingest-a",
      "content-type": "application/octet-stream",
      "x-job-metadata": encodeURIComponent(JSON.stringify(media)),
    };
    const hanging = () => {
      const req = new Readable({ read() {} });
      req.push(Buffer.from("partial"));
      return req;
    };
    const first = call(ingest, { url: "/jobs", headers, stream: hanging() });
    const second = call(ingest, { url: "/jobs", headers, stream: hanging() });
    await tick();
    const third = await call(ingest, { url: "/jobs", headers, body: "movie" });
    expect(third.status).toBe(429);
    // Declared oversize is refused before the body is read.
    const oversized = await call(ingest, {
      url: "/jobs",
      headers: { ...headers, authorization: "Bearer ingest-b", "content-length": String(3 * 1024 ** 3) },
      body: "x",
    });
    expect(oversized.status).toBe(413);
    // Cleanup: ending the hanging bodies lets their handlers settle.
    // (They fail the hash check; admission slots are released.)
    for (const pending of [first, second]) {
      void pending.catch(() => {});
    }
  });
});

describe("generate allowance reservation (#620 finding 2)", () => {
  beforeEach(resetState);

  it("replays a completed key without re-running the provider, even when exhausted", async () => {
    const first = await generateCall("gen-a", "k1");
    expect(first.status).toBe(200);
    state.plan = "community"; // allowance now zero
    const replay = await generateCall("gen-a", "k1");
    expect(replay.status).toBe(200);
    expect(replay.remoteUrl).toBe(first.remoteUrl);
    expect(state.geminiCalls).toBe(1);
    expect(state.usage).toHaveLength(1);
  });

  it("rejects the same key for a different request", async () => {
    await generateCall("gen-b", "k1", "a fox");
    const conflict = await generateCall("gen-b", "k1", "a wolf");
    expect(conflict.status).toBe(409);
    expect(conflict.code).toBe("idempotency_conflict");
    expect(state.geminiCalls).toBe(1);
  });

  it("coalesces concurrent duplicates onto one provider call", async () => {
    state.geminiDelayMs = 60;
    const [a, b] = await Promise.all([
      generateCall("gen-c", "k1"),
      generateCall("gen-c", "k1"),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(b.remoteUrl).toBe(a.remoteUrl);
    expect(state.geminiCalls).toBe(1);
    expect(state.usage).toHaveLength(1);
  });

  it("admits only one of two concurrent requests at the allowance edge", async () => {
    for (let i = 0; i < 9; i++) {
      state.usage.push({ user: "gen-d", unit: "images_generated", key: `seed-${i}` });
    }
    state.geminiDelayMs = 30;
    const results = await Promise.all([
      generateCall("gen-d", "k1"),
      generateCall("gen-d", "k2"),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 402]);
    expect(state.geminiCalls).toBe(1);
  });

  it("denies an exhausted allowance without calling the provider", async () => {
    state.plan = "community";
    const denied = await generateCall("gen-e", "k1");
    expect(denied.status).toBe(402);
    expect(state.geminiCalls).toBe(0);
  });

  it("releases the reservation on provider failure so a retry can succeed once", async () => {
    state.geminiFail = true;
    const failed = await generateCall("gen-f", "k1");
    expect(failed.status).toBe(502);
    expect(state.usage).toHaveLength(0);
    state.geminiFail = false;
    const retried = await generateCall("gen-f", "k1");
    expect(retried.status).toBe(200);
    expect(state.usage).toHaveLength(1);
    expect(state.geminiCalls).toBe(2);
  });

  it("a stale attempt cannot settle or release a reclaimed reservation (#620)", async () => {
    // A reservation reclaimed by a newer attempt (attempt-b) must not be
    // touched by a stale settler/releaser carrying the older attempt-a.
    state.reservations.set("gen-z|k1", {
      state: "reserved",
      requestHash: "hash-1",
      attemptId: "attempt-b",
    });
    const settleStale = await fetchFixture("https://sb.example/rest/v1/rpc/settle_ai_generation", {
      method: "POST",
      body: JSON.stringify({
        p_user_id: "gen-z",
        p_unit: "images_generated",
        p_idempotency_key: "k1",
        p_request_hash: "hash-1",
        p_attempt_id: "attempt-a",
        p_result: { remoteUrl: "https://gen.example/assets/x.png" },
      }),
    }).then((r) => r.json());
    expect(settleStale.outcome).toBe("missing");
    expect(state.reservations.get("gen-z|k1").state).toBe("reserved");
    expect(state.usage.some((u) => u.user === "gen-z" && u.key === "k1")).toBe(false);

    await fetchFixture("https://sb.example/rest/v1/rpc/release_ai_generation", {
      method: "POST",
      body: JSON.stringify({
        p_user_id: "gen-z",
        p_unit: "images_generated",
        p_idempotency_key: "k1",
        p_request_hash: "hash-1",
        p_attempt_id: "attempt-a",
      }),
    });
    expect(state.reservations.get("gen-z|k1").state).toBe("reserved");
  });
});

describe("render result upload credential (#620 finding 4)", () => {
  it("accepts one streamed upload, rejects wrong, concurrent and repeat uploads", async () => {
    const begin = await call(render, {
      url: "/jobs",
      headers: { authorization: "Bearer render-a", "content-type": "application/json" },
      body: JSON.stringify({ project: { scenes: [{ durationMs: 1000 }] } }),
    });
    expect(begin.status).toBe(202);
    for (let i = 0; i < 50 && !renderPage.token; i++) await tick();
    expect(renderPage.token).toBeTruthy();
    const resultUrl = `/jobs/${begin.jobId}/result`;

    const wrong = await call(render, {
      url: resultUrl,
      headers: { "x-render-token": "not-the-token" },
      body: "video-bytes",
    });
    expect(wrong.status).toBe(401);

    // First upload streams slowly; a concurrent second upload with
    // the same credential is refused while the first is in flight.
    const slow = new Readable({ read() {} });
    slow.push(Buffer.from("first-"));
    const first = call(render, {
      url: resultUrl,
      headers: { "x-render-token": renderPage.token, "x-render-format": "webm" },
      stream: slow,
    });
    await tick();
    const concurrent = await call(render, {
      url: resultUrl,
      headers: { "x-render-token": renderPage.token },
      body: "second-upload",
    });
    expect(concurrent.status).toBe(409);
    slow.push(Buffer.from("bytes"));
    slow.push(null);
    const accepted = await first;
    expect(accepted.status).toBe(200);
    expect(accepted.bytes).toBe("first-bytes".length);

    // The credential is single-use: after acceptance it is revoked.
    const repeat = await call(render, {
      url: resultUrl,
      headers: { "x-render-token": renderPage.token },
      body: "again",
    });
    expect(repeat.status).toBe(401);

    renderPage.finish?.();
    await tick();
  });
});
