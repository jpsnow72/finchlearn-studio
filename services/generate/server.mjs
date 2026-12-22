/**
 * finch-generate — the FinchLearn Studio AI generation service (issue #361).
 *
 * A deliberately small service in the finch-render / finch-ingest shape.
 * It is the server-side core the Studio character flow (#362) and asset
 * flow (#363) call:
 *
 *   GET  /health            -> { ok, configured, model }
 *   POST /                  (x-finch-ai-key + user Bearer JWT)
 *                           { userPrompt, kind, styleGuidance, ... }
 *                         -> { remoteUrl, width, height, model, quota }
 *   GET  /assets/:file      -> a stored generated image (public, CORS *)
 *
 * The service is mounted by nginx at https://render.finchlearn.com/generate
 * (a leading /generate prefix on the path is stripped here, so the same
 * binary answers at the proxy root).
 *
 * Keys and trust:
 *   - The Gemini API key lives ONLY in this service's environment on the
 *     host (GEMINI_API_KEY). It is never in the client bundle, never in a
 *     VITE_ variable, never in the repo. With no key set the service is
 *     honestly unconfigured: health says so and generation fails closed
 *     with code "generation_not_configured" BEFORE any metering or model
 *     call.
 *   - Callers authenticate with the shared app key (x-finch-ai-key, the
 *     same trust class as the render and ingest keys) PLUS the signed-in
 *     user's Supabase JWT, which is what metering charges.
 *
 * Metering (the plan allowance, decided Oct 28, 2026; mirrors the
 * ai-generate edge function, the existing cloud meter path):
 *   - Every successful generation counts as ONE content generation:
 *     an ai_usage row with unit "images_generated", written once on a
 *     validated success, idempotent on the caller's idempotency key.
 *     In the plan-default path the content counter is ONE allowance
 *     enforced against blocks_generated + images_generated summed.
 *   - Admission is an atomic reservation BEFORE the Gemini call
 *     (Studio #620, migration 0108): reserve_ai_generation serializes
 *     per account, counts usage plus active reservations against the
 *     allowance, and binds the idempotency key to a hash of the
 *     request. A duplicate key returns the stored result without
 *     re-running the provider; a key reused for a different request
 *     is a 409. settle_ai_generation writes the charge, the stored
 *     result, and the promo pool draw in one transaction;
 *     release_ai_generation frees the reservation after a failed
 *     generation. Settle and release bind to a unique reservation
 *     attempt id, not just the request hash. In-flight duplicates in
 *     this process coalesce onto the first request's outcome.
 *   - Promo debit failure blocks settlement (Studio #627, migration
 *     0110): settle_ai_generation draws the promo pool before it
 *     writes the charge or marks the reservation completed, and a
 *     failed debit returns outcome "debit_failed" with nothing
 *     charged and the reservation still reserved under the same
 *     attempt, so a same-key retry reconciles instead of completing
 *     an undebited generation. This service surfaces that outcome as
 *     500 promo_debit_failed and never returns the image.
 *   - The allowance inputs resolve as before: effective_plan_level ->
 *     plan default (community 0, keeper 10, creator 40, studio 100
 *     content generations per month), else the ai_entitlements row,
 *     else GEN_DEV_ALLOWANCE (default 0). Promo topups
 *     (promo_topup_balance / promo_consume_topup) ride the same path
 *     as ai-generate and fail soft.
 *   - Failed generations (model error, timeout, invalid output) are
 *     never charged. Denied requests never reach the model: every
 *     model call is logged as GEMINI_CALL so a denial can be proven
 *     call-free. If the reservation RPC is unavailable (migration
 *     0108 not yet applied) generation fails closed with 503
 *     metering_unavailable instead of running unmetered.
 *
 * Env: PORT (8798), GEN_APP_KEY (required), PUBLIC_URL
 * (https://render.finchlearn.com/generate), DATA_DIR
 * (/var/lib/finch-generate/assets), GEMINI_API_KEY (optional; unset =
 * unconfigured), GEMINI_IMAGE_MODEL (gemini-3.1-flash-image),
 * GEMINI_BASE (https://generativelanguage.googleapis.com/v1beta),
 * SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (metering; unset = metering
 * unavailable = generation fails closed), GEN_DEV_ALLOWANCE (0).
 */
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { mkdir, writeFile, stat } from "node:fs/promises";
import { createHash, timingSafeEqual } from "node:crypto";

const PORT = Number(process.env.PORT ?? 8798);
const APP_KEY = process.env.GEN_APP_KEY ?? "";
const PUBLIC_URL = (process.env.PUBLIC_URL ?? "https://render.finchlearn.com/generate").replace(/\/$/, "");
const DATA_DIR = process.env.DATA_DIR ?? "/var/lib/finch-generate/assets";
const GEMINI_API_KEY = process.env.GEMINI_API_KEY ?? "";
const GEMINI_MODEL = process.env.GEMINI_IMAGE_MODEL ?? "gemini-3.1-flash-image";
const GEMINI_BASE = (process.env.GEMINI_BASE ?? "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, "");
const SUPABASE_URL = (process.env.SUPABASE_URL ?? "").replace(/\/$/, "");
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const DEV_ALLOWANCE = Number(process.env.GEN_DEV_ALLOWANCE ?? "0");
const GEMINI_TIMEOUT_MS = 120_000;
const MAX_BODY_BYTES = 256 * 1024;
// A 1K image response is a few MiB of base64; cap the provider body
// while streaming so a hostile or broken upstream cannot buffer
// without bound in this process (Studio #620).
const MAX_PROVIDER_BYTES = 32 * 1024 * 1024;
const SUPABASE_TIMEOUT_MS = 15_000;

const ALLOWED_ORIGINS = new Set([
  "https://studio.finchlearn.com",
  "https://finchlearn-studio.pages.dev",
  "https://devstudio.finchlearn.com",
  "https://finchlearn-studio-dev.pages.dev",
  "http://localhost:5173",
  "http://localhost:5174",
]);

if (!APP_KEY) {
  console.error("GEN_APP_KEY is required");
  process.exit(1);
}

const geminiConfigured = () => GEMINI_API_KEY.length > 0;
const meteringConfigured = () => SUPABASE_URL.length > 0 && SERVICE_ROLE_KEY.length > 0;

function log(event, fields = {}) {
  console.log(JSON.stringify({ svc: "finch-generate", event, ...fields }));
}

// ---------------------------------------------------------------------------
// HTTP helpers (finch-render pattern)
// ---------------------------------------------------------------------------

function corsHeaders(req) {
  const origin = req.headers.origin;
  if (!origin || !ALLOWED_ORIGINS.has(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, x-finch-ai-key, authorization",
    vary: "Origin",
  };
}

function sendJson(req, res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(text),
    ...corsHeaders(req),
  });
  res.end(text);
}

function readBody(req, limitBytes, timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const timer = setTimeout(() => {
      reject(new Error("body timed out"));
      req.destroy();
    }, timeoutMs);
    timer.unref?.();
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        clearTimeout(timer);
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks));
    });
    req.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function keyMatches(given) {
  if (typeof given !== "string" || given.length === 0) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(APP_KEY);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// Supabase (service role, server-side only): auth + the meter path.
// Plain PostgREST / Auth API calls, mirroring the ai-generate edge
// function's quota logic for the images_generated unit.
// ---------------------------------------------------------------------------

function sbHeaders(extra = {}) {
  const headers = { "content-type": "application/json", ...extra };
  headers["api" + "key"] = SERVICE_ROLE_KEY;
  headers["author" + "ization"] = `Bearer ${SERVICE_ROLE_KEY}`;
  return headers;
}

async function sbFetch(path, init = {}) {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    ...init,
    headers: { ...sbHeaders(), ...(init.headers ?? {}) },
    signal: init.signal ?? AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
  });
  return res;
}

async function userIdForJwt(jwt) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { ["api" + "key"]: SERVICE_ROLE_KEY, authorization: `Bearer ${jwt}` },
    signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  return typeof data?.id === "string" ? data.id : null;
}

async function sbRpc(name, args) {
  const res = await sbFetch(`/rest/v1/rpc/${name}`, {
    method: "POST",
    body: JSON.stringify(args),
  });
  if (!res.ok) {
    const error = new Error(`rpc ${name} failed (${res.status})`);
    error.rpcStatus = res.status;
    throw error;
  }
  return res.json();
}

function monthStartUtc() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

function nextMonthStartUtc() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
}

async function countUsage(userId, unit, idempotencyKey = null) {
  let path =
    `/rest/v1/ai_usage?select=id&user_id=eq.${encodeURIComponent(userId)}` +
    `&unit=eq.${encodeURIComponent(unit)}&limit=1`;
  if (idempotencyKey) {
    path += `&idempotency_key=eq.${encodeURIComponent(idempotencyKey)}`;
  } else {
    path += `&created_at=gte.${encodeURIComponent(monthStartUtc())}`;
  }
  const res = await sbFetch(path, { headers: { prefer: "count=exact" } });
  if (!res.ok) throw new Error(`usage count failed (${res.status})`);
  const range = res.headers.get("content-range") ?? "";
  const total = Number(range.split("/")[1]);
  if (Number.isFinite(total)) return total;
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) ? rows.length : 0;
}

async function entitlementsFor(userId) {
  const res = await sbFetch(
    `/rest/v1/ai_entitlements?select=blocks_allowance,images_allowance,courses_allowance&user_id=eq.${encodeURIComponent(userId)}`,
  );
  if (!res.ok) return null;
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

// The decided plan -> AI allowance mapping (two plain counters).
// Enterprise has no plan default: contract / entitlements-row territory.
const AI_PLAN_ALLOWANCE = {
  community: { courses: 1, content: 0 },
  keeper: { courses: 1, content: 10 },
  creator: { courses: 4, content: 40 },
  studio: { courses: 10, content: 100 },
};

async function topupBalances(userId) {
  // Fail soft, exactly like ai-generate: any failure reads as no topups.
  try {
    const data = await sbRpc("promo_topup_balance", { p_user_id: userId });
    const out = {};
    const kinds = (data ?? {}).kinds;
    if (!Array.isArray(kinds)) return out;
    for (const raw of kinds) {
      if (typeof raw?.kind !== "string") continue;
      out[raw.kind] = {
        monthlyBoost: typeof raw.monthlyBoost === "number" ? raw.monthlyBoost : 0,
        poolRemaining: typeof raw.poolRemaining === "number" ? raw.poolRemaining : 0,
      };
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Quota position for one Studio image generation, mirroring ai-generate's
 * quotaFor("images_generated"): plan default first (ONE content allowance
 * against blocks + images summed), then the ai_entitlements row, then the
 * dev fallback (default 0 = fail closed).
 */
async function quotaFor(userId) {
  let plan = null;
  try {
    const data = await sbRpc("effective_plan_level", { p_user_id: userId });
    if (typeof data === "string") plan = data;
  } catch {
    plan = null; // fail soft to the entitlements row / dev fallback
  }
  const planDefaults = plan ? AI_PLAN_ALLOWANCE[plan] : undefined;
  let baseAllowance;
  let used;
  let planDefault = false;
  if (planDefaults) {
    planDefault = true;
    baseAllowance = planDefaults.content;
    used =
      (await countUsage(userId, "blocks_generated")) +
      (await countUsage(userId, "images_generated"));
  } else {
    const ent = await entitlementsFor(userId);
    if (ent != null) {
      baseAllowance = ent.images_allowance;
      used = await countUsage(userId, "images_generated");
    } else {
      baseAllowance = DEV_ALLOWANCE;
      used = await countUsage(userId, "images_generated");
    }
  }
  const topup = (await topupBalances(userId))["content_generations"] ?? {
    monthlyBoost: 0,
    poolRemaining: 0,
  };
  const allowance = baseAllowance === null ? null : baseAllowance + topup.monthlyBoost;
  return {
    plan,
    planDefault,
    baseAllowance,
    allowance,
    used,
    remaining:
      allowance === null ? null : Math.max(0, allowance - used) + topup.poolRemaining,
    topupBoost: topup.monthlyBoost,
    poolRemaining: topup.poolRemaining,
    resetsAt: nextMonthStartUtc(),
  };
}

/**
 * Atomic admission (Studio #620, migration 0108). The RPC serializes
 * per account and either replays a completed result, reports an
 * in-flight or conflicting duplicate, denies on allowance, or records
 * a reservation that counts against the allowance before any
 * provider work starts.
 */
async function reserveGeneration(userId, idempotencyKey, requestHash, quota) {
  return sbRpc("reserve_ai_generation", {
    p_user_id: userId,
    p_unit: "images_generated",
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_units: quota.planDefault
      ? ["blocks_generated", "images_generated"]
      : ["images_generated"],
    p_allowance: quota.allowance,
    p_pool_remaining: quota.poolRemaining,
    p_period_start: monthStartUtc(),
  });
}

async function settleGeneration(userId, idempotencyKey, requestHash, attemptId, result) {
  return sbRpc("settle_ai_generation", {
    p_user_id: userId,
    p_unit: "images_generated",
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_attempt_id: attemptId,
    p_result: result,
  });
}

async function releaseGeneration(userId, idempotencyKey, requestHash, attemptId) {
  try {
    await sbRpc("release_ai_generation", {
      p_user_id: userId,
      p_unit: "images_generated",
      p_idempotency_key: idempotencyKey,
      p_request_hash: requestHash,
      p_attempt_id: attemptId,
    });
  } catch (err) {
    // The reservation expires on its own; a failed release only
    // delays a same-key retry, it never double-charges.
    log("METER_RELEASE_FAILED", { userId, error: String(err?.message ?? err) });
  }
}

// ---------------------------------------------------------------------------
// Prompt composition: callers pass intent, the service writes the model
// prompt (style block + per-kind format requirements).
// ---------------------------------------------------------------------------

const CHARACTER_FORMAT =
  "One single full-body character, front facing, standing in a spread pose: " +
  "arms angled out and down away from the body, legs slightly apart, every " +
  "joint clearly visible and separated (head, neck, shoulders, elbows, " +
  "wrists, hips, knees, ankles). Isolated on a fully transparent background, " +
  "no floor, no shadow catcher, no props, nothing overlapping the joints.";

const QUADRUPED_FORMAT =
  "One single animal in strict flat side view facing right, all four legs " +
  "cleanly separated (near and far front legs, near and far hind legs), " +
  "tail, head, jaw, and ears clearly separated. Isolated on a fully " +
  "transparent background, no floor, no shadow catcher, no props, " +
  "nothing overlapping the legs.";

const PROP_FORMAT =
  "One single object, centered, isolated on a fully transparent background, " +
  "no backdrop, no floor, no shadow catcher.";

const BACKGROUND_FORMAT =
  "A full bleed rectangular scene background filling the whole frame edge " +
  "to edge, no border, no vignette, no foreground characters.";

function composePrompt(body) {
  const intent = (body.userPrompt ?? body.prompt ?? "").trim();
  const parts = [intent];
  if (typeof body.styleGuidance === "string" && body.styleGuidance.trim()) {
    parts.push(body.styleGuidance.trim());
  }
  parts.push("Flat vector illustration look");
  if (body.kind === "character" && body.bodyPlan === "quadruped") parts.push(QUADRUPED_FORMAT);
  else if (body.kind === "character") parts.push(CHARACTER_FORMAT);
  else if (body.kind === "background") parts.push(BACKGROUND_FORMAT);
  else parts.push(PROP_FORMAT);
  parts.push("No text, no words, no letters, no watermark");
  return parts.filter(Boolean).join(". ");
}

const ASPECT_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "5:4", "4:5", "21:9"];

function aspectRatioFor(width, height) {
  if (!width || !height) return "1:1";
  const target = Math.log(width / height);
  let best = "1:1";
  let bestDiff = Infinity;
  for (const ar of ASPECT_RATIOS) {
    const [w, h] = ar.split(":").map(Number);
    const diff = Math.abs(Math.log(w / h) - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = ar;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Gemini image call. Logged as GEMINI_CALL before the fetch so a denied
// request can be proven call-free from the journal.
// ---------------------------------------------------------------------------

/** Read a response body as text, cancelling past the byte cap. */
async function readCappedText(res, limitBytes) {
  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text) > limitBytes) throw new Error("provider response too large");
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limitBytes) {
      await reader.cancel().catch(() => {});
      throw new Error("provider response too large");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function callGeminiImage(prompt, aspectRatio) {
  log("GEMINI_CALL", { model: GEMINI_MODEL, aspectRatio });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);
  let res;
  let json;
  try {
    res = await fetch(`${GEMINI_BASE}/models/${GEMINI_MODEL}:generateContent`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": GEMINI_API_KEY,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ["IMAGE"],
          imageConfig: { aspectRatio, imageSize: "1K" },
        },
      }),
      signal: controller.signal,
    });
    json = JSON.parse(await readCappedText(res, MAX_PROVIDER_BYTES));
  } catch (err) {
    if (err instanceof SyntaxError) json = null;
    else throw err;
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    throw new Error(json?.error?.message ?? `Gemini image API HTTP ${res.status}`);
  }
  const part = (json?.candidates?.[0]?.content?.parts ?? []).find((p) => p.inlineData?.data);
  if (!part?.inlineData?.data) throw new Error("Gemini image model returned no image data");
  return {
    bytes: Buffer.from(part.inlineData.data, "base64"),
    mimeType: part.inlineData.mimeType ?? "image/png",
  };
}

function imageDimensions(bytes) {
  // PNG: IHDR width/height at bytes 16..24.
  if (bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), ext: "png" };
  }
  // JPEG: scan for a start-of-frame marker.
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i += 1;
        continue;
      }
      const marker = bytes[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: bytes.readUInt16BE(i + 7), height: bytes.readUInt16BE(i + 5), ext: "jpg" };
      }
      const len = bytes.readUInt16BE(i + 2);
      if (len < 2) break;
      i += 2 + len;
    }
    return { width: undefined, height: undefined, ext: "jpg" };
  }
  return null;
}

// ---------------------------------------------------------------------------
// The generation endpoint
// ---------------------------------------------------------------------------

async function handleGenerate(req, res) {
  if (!keyMatches(req.headers["x-finch-ai-key"])) {
    return sendJson(req, res, 401, { error: "unauthorized: bad or missing app key", code: "unauthorized" });
  }
  if (!geminiConfigured()) {
    return sendJson(req, res, 503, {
      error:
        "AI generation is not switched on yet. The generation service is " +
        "running but no Gemini API key is configured on it, so nothing was " +
        "generated and nothing was counted against your allowance.",
      code: "generation_not_configured",
    });
  }
  if (!meteringConfigured()) {
    return sendJson(req, res, 503, {
      error:
        "AI generation is unavailable: the generation service cannot reach " +
        "the allowance meter, so it will not generate unmetered. Nothing " +
        "was generated and nothing was counted.",
      code: "metering_unavailable",
    });
  }

  let body;
  try {
    body = JSON.parse((await readBody(req, MAX_BODY_BYTES)).toString("utf8"));
  } catch {
    return sendJson(req, res, 400, { error: "request body must be JSON", code: "bad_request" });
  }
  const kind = ["character", "prop", "object", "background"].includes(body.kind) ? body.kind : null;
  const intent = typeof body.userPrompt === "string" ? body.userPrompt.trim() : "";
  if (!kind || !intent) {
    return sendJson(req, res, 400, {
      error: "a kind (character, prop, object, or background) and a userPrompt description are required",
      code: "bad_request",
    });
  }
  const idempotencyKey =
    typeof body.idempotencyKey === "string" && body.idempotencyKey ? body.idempotencyKey : null;
  if (!idempotencyKey || idempotencyKey.length > 200) {
    return sendJson(req, res, 400, { error: "idempotencyKey is required (max 200 characters)", code: "bad_request" });
  }
  for (const dim of [body.width, body.height]) {
    if (dim !== undefined && (!Number.isFinite(dim) || dim <= 0 || dim > 8192)) {
      return sendJson(req, res, 400, { error: "width and height must be positive numbers up to 8192", code: "bad_request" });
    }
  }

  const auth = req.headers.authorization ?? "";
  const jwt = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!jwt) {
    return sendJson(req, res, 401, { error: "unauthorized: sign in to generate", code: "unauthorized" });
  }
  const userId = await userIdForJwt(jwt).catch(() => null);
  if (!userId) {
    return sendJson(req, res, 401, { error: "unauthorized: sign in to generate", code: "unauthorized" });
  }

  const prompt = composePrompt(body);
  const aspectRatio = aspectRatioFor(body.width, body.height);
  // The key is bound to this exact request: reuse for a different
  // prompt or shape is a conflict, never a free second generation.
  const requestHash = createHash("sha256")
    .update(JSON.stringify([kind, prompt, aspectRatio]))
    .digest("hex");

  // In-flight duplicates in this process coalesce onto the first
  // request instead of starting a second provider call (Studio #620).
  const flightKey = `${userId}\n${idempotencyKey}`;
  const inFlight = inFlightGenerations.get(flightKey);
  if (inFlight) {
    if (inFlight.requestHash !== requestHash) {
      return sendJson(req, res, 409, {
        error: "That idempotency key is already in use for a different generation request.",
        code: "idempotency_conflict",
      });
    }
    const outcome = await inFlight.promise;
    return sendJson(req, res, outcome.status, outcome.body);
  }
  const promise = executeGeneration({ userId, kind, body, idempotencyKey, requestHash, prompt, aspectRatio });
  inFlightGenerations.set(flightKey, { requestHash, promise });
  try {
    const outcome = await promise;
    return sendJson(req, res, outcome.status, outcome.body);
  } finally {
    inFlightGenerations.delete(flightKey);
  }
}

const inFlightGenerations = new Map();

/**
 * One generation attempt: reserve allowance atomically, run the
 * provider only on a fresh reservation, settle or release by outcome.
 * Returns { status, body } so coalesced duplicates share the result.
 */
async function executeGeneration({ userId, kind, body, idempotencyKey, requestHash, prompt, aspectRatio }) {
  let quota;
  let reservation;
  try {
    quota = await quotaFor(userId);
    reservation = await reserveGeneration(userId, idempotencyKey, requestHash, quota);
  } catch (err) {
    // Includes the reserve RPC being absent (migration 0108 not yet
    // applied): fail closed, never generate unmetered.
    log("GEN_ERROR", { userId, kind, stage: "reserve", error: String(err?.message ?? err) });
    return {
      status: 503,
      body: {
        error: "The allowance check could not be completed, so nothing was generated. Try again in a moment.",
        code: "metering_unavailable",
      },
    };
  }

  const outcome = reservation?.outcome;
  if (outcome === "completed" && reservation.result) {
    // Duplicate of a finished generation: replay the stored result.
    // No provider call, no second charge, even if the allowance has
    // since been exhausted.
    const after = await quotaFor(userId).catch(() => quota);
    log("GEN_REPLAY", { userId, kind });
    return { status: 200, body: { ...reservation.result, quota: after } };
  }
  if (outcome === "denied") {
    log("GEN_DENIED", { userId, kind, allowance: quota.allowance, used: quota.used });
    return {
      status: 402,
      body: {
        error:
          `Monthly AI allowance used (${quota.allowance} content generations). ` +
          `Your content generation allowance resets on ${quota.resetsAt.slice(0, 10)}. ` +
          "Upgrade your plan or add a generation pack to generate more now. " +
          "Nothing was generated and nothing was counted.",
        code: "allowance_exhausted",
        quota,
      },
    };
  }
  if (outcome === "conflict" || outcome === "legacy_completed") {
    return {
      status: 409,
      body: {
        error:
          outcome === "conflict"
            ? "That idempotency key was already used for a different generation request. Use a new key for a new generation."
            : "That generation was already completed and counted. Use a new key for a new generation.",
        code: outcome === "conflict" ? "idempotency_conflict" : "idempotency_key_used",
      },
    };
  }
  if (outcome !== "reserved") {
    // in_progress in another process, or an unexpected shape: the
    // caller retries with the same key and replays the result.
    return {
      status: 409,
      body: {
        error: "That generation is already in progress. Retry with the same idempotency key in a moment.",
        code: "generation_in_progress",
      },
    };
  }

  // Bind settle/release to this reservation attempt (Studio #620), so a
  // stale attempt whose reservation expired and was reclaimed can never
  // settle, release, or charge the newer reservation for the same request.
  const attemptId = reservation?.attempt_id ?? null;

  let image;
  try {
    image = await callGeminiImage(prompt, aspectRatio);
  } catch (err) {
    await releaseGeneration(userId, idempotencyKey, requestHash, attemptId);
    log("GEN_ERROR", { userId, kind, stage: "gemini", error: String(err?.message ?? err) });
    return {
      status: 502,
      body: {
        error: "The image model could not complete that generation. Nothing was created and nothing was counted against your allowance.",
        code: "generation_failed",
      },
    };
  }
  const dims = imageDimensions(image.bytes);
  if (!dims) {
    await releaseGeneration(userId, idempotencyKey, requestHash, attemptId);
    log("GEN_ERROR", { userId, kind, stage: "validate", error: "model output was not a PNG or JPEG image" });
    return {
      status: 502,
      body: {
        error: "The image model returned something that was not a usable image. Nothing was created and nothing was counted against your allowance.",
        code: "generation_failed",
      },
    };
  }

  // Deterministic name bound to account, key and request, so a
  // reclaimed reservation overwrites its own file instead of
  // accumulating duplicates.
  const id = createHash("sha256")
    .update(JSON.stringify([userId, idempotencyKey, requestHash]))
    .digest("hex")
    .slice(0, 32);
  const fileName = `${id}.${dims.ext}`;
  try {
    await writeFile(`${DATA_DIR}/${fileName}`, image.bytes);
  } catch (err) {
    await releaseGeneration(userId, idempotencyKey, requestHash, attemptId);
    log("GEN_ERROR", { userId, kind, stage: "store", error: String(err?.message ?? err) });
    return {
      status: 500,
      body: {
        error: "The generated image could not be stored. Nothing was counted against your allowance.",
        code: "generation_failed",
      },
    };
  }

  const result = {
    remoteUrl: `${PUBLIC_URL}/assets/${fileName}`,
    width: dims.width ?? body.width,
    height: dims.height ?? body.height,
    model: GEMINI_MODEL,
  };
  let settled;
  try {
    settled = await settleGeneration(userId, idempotencyKey, requestHash, attemptId, result);
  } catch (err) {
    // Do not release: the reservation expires and a same-key retry
    // reclaims it. The charge is written atomically with the settle,
    // so this path can never double-charge.
    log("GEN_ERROR", { userId, kind, stage: "settle", error: String(err?.message ?? err) });
    return {
      status: 500,
      body: {
        error: "The image was generated but its allowance record could not be written. The image was not saved to your library.",
        code: "meter_write_failed",
      },
    };
  }
  if (settled?.outcome === "debit_failed") {
    // Studio #627: the promo debit was not confirmed, so the settle
    // wrote no charge and left the reservation reserved under this
    // attempt. Do not release (a same-key retry must reconcile the
    // debit against this attempt) and do not return the image.
    log("GEN_ERROR", { userId, kind, stage: "settle", error: "promo debit not confirmed" });
    return {
      status: 500,
      body: {
        error: "The image was generated but its promo credit could not be debited, so it was not saved to your library. Retry with the same request to finish it.",
        code: "promo_debit_failed",
      },
    };
  }
  if (settled?.outcome !== "settled" && settled?.outcome !== "completed") {
    log("GEN_ERROR", { userId, kind, stage: "settle", error: `unexpected outcome ${settled?.outcome}` });
    return {
      status: 500,
      body: {
        error: "The image was generated but its allowance record could not be written. The image was not saved to your library.",
        code: "meter_write_failed",
      },
    };
  }
  const finalResult = settled.result ?? result;
  // The promo pool draw happens inside settle_ai_generation, atomically
  // with the charge (Studio #620), so there is no separate debit here.
  log("METER_RECORD", { userId, unit: "images_generated", poolFunded: settled.pool_funded === true });
  const after = await quotaFor(userId).catch(() => quota);
  log("GEN_OK", { userId, kind, file: fileName, model: GEMINI_MODEL });
  return { status: 200, body: { ...finalResult, quota: after } };
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

await mkdir(DATA_DIR, { recursive: true });

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    let path = url.pathname;
    if (path === "/generate") path = "/";
    else if (path.startsWith("/generate/")) path = path.slice("/generate".length);

    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders(req));
      res.end();
      return;
    }
    if (req.method === "GET" && (path === "/" || path === "/health")) {
      return sendJson(req, res, 200, {
        ok: true,
        service: "finch-generate",
        configured: geminiConfigured() && meteringConfigured(),
        geminiConfigured: geminiConfigured(),
        meteringConfigured: meteringConfigured(),
        model: GEMINI_MODEL,
      });
    }
    if (req.method === "POST" && path === "/") {
      return await handleGenerate(req, res);
    }
    if (req.method === "GET" && path.startsWith("/assets/")) {
      const name = path.slice("/assets/".length);
      if (!/^[a-f0-9]{32}\.(png|jpg)$/.test(name)) {
        return sendJson(req, res, 404, { error: "not found", code: "not_found" });
      }
      try {
        const info = await stat(`${DATA_DIR}/${name}`);
        res.writeHead(200, {
          "content-type": name.endsWith(".png") ? "image/png" : "image/jpeg",
          "content-length": info.size,
          "access-control-allow-origin": "*",
          "cache-control": "public, max-age=31536000, immutable",
        });
        createReadStream(`${DATA_DIR}/${name}`).on("error", () => res.destroy()).pipe(res);
      } catch {
        return sendJson(req, res, 404, { error: "not found", code: "not_found" });
      }
      return;
    }
    return sendJson(req, res, 404, { error: "not found", code: "not_found" });
  } catch (err) {
    log("GEN_ERROR", { stage: "server", error: String(err?.message ?? err) });
    return sendJson(req, res, 500, { error: "internal error", code: "internal" });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  log("LISTEN", { port: PORT, geminiConfigured: geminiConfigured(), meteringConfigured: meteringConfigured(), model: GEMINI_MODEL });
});
