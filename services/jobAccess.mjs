import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { pipeline } from "node:stream/promises";

// Exclude playlist and concatenation demuxers that can reference other files.
export const inputOptions = [
  "-protocol_whitelist", "file",
  "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,flv,ogg,wav,flac,aac,mp3,aiff,opus,gif,png_pipe,jpeg_pipe,webp_pipe,bmp_pipe",
];

// Queue bounds from Studio #617, shared by every private job service:
// at most 2 active jobs per account and 16 active jobs per process.
// Upload admission uses the same numbers so in-flight uploads cannot
// bypass the queue bound by parking bytes on disk before a job exists.
export const MAX_ACTIVE_PER_ACCOUNT = 2;
export const MAX_ACTIVE_PER_PROCESS = 16;

export async function account(req, service, env = process.env, request = fetch) {
  const authorization = req.headers.authorization;
  if (!/^Bearer [^\s]+$/i.test(authorization ?? "") || !env.SUPABASE_ANON_KEY) return null;
  try {
    const url = new URL("/auth/v1/user", env.SUPABASE_URL);
    if (url.protocol !== "https:") return null;
    const response = await request(url, {
      headers: { authorization, apikey: env.SUPABASE_ANON_KEY },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const user = await response.json();
    if (user.is_anonymous || typeof user.id !== "string" || !user.id) return null;
    if (service === "render" && user.app_metadata?.studio_render !== true
        && !(await planGrantsRender(env, authorization, user.id, request))) return null;
    return user.id;
  } catch {
    return null;
  }
}

// Auto-grant (Studio #617, Justin approved 2026-12-24): Studio tier and
// above carry render access by plan, with no manual app_metadata grant.
// The caller's effective plan is resolved through the same
// effective_plan_level() RPC the editor uses, presented with the
// caller's own bearer token, so the answer can only ever describe the
// caller. A manual studio_render flag remains an additional grant path
// (ops and test accounts). Fail closed on any error.
const RENDER_PLAN_LEVELS = new Set(["studio", "enterprise"]);

export async function planGrantsRender(env, authorization, userId, request = fetch) {
  try {
    const url = new URL("/rest/v1/rpc/effective_plan_level", env.SUPABASE_URL);
    if (url.protocol !== "https:") return false;
    const response = await request(url, {
      method: "POST",
      headers: {
        authorization,
        apikey: env.SUPABASE_ANON_KEY,
        "content-type": "application/json",
      },
      body: JSON.stringify({ p_user_id: userId }),
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return false;
    const level = await response.json();
    return typeof level === "string" && RENDER_PLAN_LEVELS.has(level);
  } catch {
    return false;
  }
}

export function full(jobs, owner) {
  let total = 0;
  let personal = 0;
  for (const job of jobs.values()) {
    if (["done", "error", "failed"].includes(job.state ?? job.status)) continue;
    total++;
    if (job.owner === owner) personal++;
  }
  return total >= MAX_ACTIVE_PER_PROCESS || personal >= MAX_ACTIVE_PER_ACCOUNT;
}

export function uploadMetadata(headers) {
  if (headers["content-type"] !== "application/octet-stream") return null;
  try {
    const body = JSON.parse(decodeURIComponent(headers["x-job-metadata"]));
    return body && typeof body === "object" && !("sourceUrl" in body) ? body : null;
  } catch {
    return null;
  }
}

export function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function ingestId(owner, hash) {
  return "ingest-" + digest(JSON.stringify([owner, hash]));
}

export function owns(job, owner) {
  return !!owner && job?.owner === owner;
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

/**
 * Stream an upload body to a private file, enforcing the byte limit
 * while reading (never after buffering) plus a total deadline and an
 * idle deadline, so a stalled or trickling sender cannot hold a slot
 * or grow a partial file without bound (Studio #620). The partial
 * file is removed on any failure. Queues retain only the path.
 */
export async function receive(req, dir, limit, { timeoutMs = 10 * 60_000, idleTimeoutMs = 60_000 } = {}) {
  const declared = Number(req.headers?.["content-length"]);
  if (Number.isFinite(declared) && declared > limit) {
    throw httpError(413, "upload too large");
  }
  const path = dir + "/upload-" + randomUUID();
  const hash = createHash("sha256");
  let size = 0;
  const controller = new AbortController();
  let idleTimer;
  const armIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(
      () => controller.abort(httpError(408, "upload timed out")),
      idleTimeoutMs,
    );
    idleTimer.unref?.();
  };
  const totalTimer = setTimeout(
    () => controller.abort(httpError(408, "upload timed out")),
    timeoutMs,
  );
  totalTimer.unref?.();
  try {
    armIdle();
    await pipeline(req, async function* (chunks) {
      for await (const chunk of chunks) {
        armIdle();
        size += chunk.length;
        if (size > limit) throw httpError(413, "upload too large");
        hash.update(chunk);
        yield chunk;
      }
    }, createWriteStream(path, { flags: "wx", mode: 0o600 }), { signal: controller.signal });
    return { path, hash: size ? hash.digest("hex") : null, size };
  } catch (error) {
    await rm(path, { force: true });
    // pipeline wraps abort reasons; surface the deadline as a 408.
    if (controller.signal.aborted && controller.signal.reason?.status === 408) {
      throw controller.signal.reason;
    }
    throw error;
  } finally {
    clearTimeout(idleTimer);
    clearTimeout(totalTimer);
  }
}

/**
 * Incremental waveform peaks (Studio #620): aggregates mono f32le PCM
 * chunks into a fixed number of { min, max } buckets as they stream
 * past, holding O(buckets) memory instead of the full decode. The
 * caller bounds the decode (ffmpeg -t plus maxSamples here); pushing
 * past maxSamples throws so the caller can kill the decoder.
 * Bucket assignment matches computePeaks up to one boundary sample.
 */
export function createPeakAggregator(buckets, expectedSamples, maxSamples) {
  const mins = new Float64Array(buckets).fill(Infinity);
  const maxs = new Float64Array(buckets).fill(-Infinity);
  let seen = 0;
  let carry = Buffer.alloc(0);
  return {
    get samples() {
      return seen;
    },
    pushBytes(chunk) {
      const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      const usable = buf.length - (buf.length % 4);
      carry = Buffer.from(buf.subarray(usable));
      for (let off = 0; off < usable; off += 4) {
        if (seen >= maxSamples) throw new Error("decoded audio exceeds the duration limit");
        const value = buf.readFloatLE(off);
        const bucket = Math.min(
          buckets - 1,
          Math.floor((seen * buckets) / Math.max(1, expectedSamples)),
        );
        if (value < mins[bucket]) mins[bucket] = value;
        if (value > maxs[bucket]) maxs[bucket] = value;
        seen++;
      }
    },
    finish() {
      if (seen === 0) return [];
      let peak = 0;
      for (let b = 0; b < buckets; b++) {
        if (mins[b] !== Infinity) peak = Math.max(peak, Math.abs(mins[b]), Math.abs(maxs[b]));
      }
      const norm = peak > 0 ? 1 / peak : 1;
      const out = [];
      for (let b = 0; b < buckets; b++) {
        out.push({
          min: (mins[b] === Infinity ? 0 : mins[b]) * norm,
          max: (maxs[b] === -Infinity ? 0 : maxs[b]) * norm,
        });
      }
      return out;
    },
  };
}

// ---------------------------------------------------------------------------
// Retained artefact disk budgets and encoder output caps (Studio #629).
// The #617/#620 bounds cover active jobs and individual uploads only;
// finished and failed artefacts used to sit on the volume until the 24
// hour sweep with no byte budget at all, and the ffmpeg proxy and
// thumbnail calls wrote files with no output cap. The pure decisions
// live here so they are unit testable; the ingest server measures the
// real directories, feeds entries in, and applies the evictions.
// An entry is { id, owner, status, bytes, updatedAtMs } where bytes is
// the measured size of that job's retained directory.
// ---------------------------------------------------------------------------
export const MAX_RETAINED_PER_ACCOUNT_BYTES = 8 * 1024 ** 3;
export const MAX_RETAINED_PER_PROCESS_BYTES = 32 * 1024 ** 3;
export const MAX_PROXY_OUTPUT_BYTES = 2 * 1024 ** 3;
export const MAX_THUMBNAIL_OUTPUT_BYTES = 64 * 1024 ** 2;
// Failed job files are cleaned up promptly (their partial artefacts are
// useless: a retry re-runs ffmpeg from the re-uploaded source), and the
// in-processJob cleanup removes them immediately; this retention is the
// backstop for records whose files reappear or were never cleaned.
export const FAILED_JOB_RETENTION_MS = 3600_000;
export const DONE_JOB_RETENTION_MS = 24 * 3600_000;

const EVICTABLE = new Set(["done", "failed"]);

export function retainedUsage(entries) {
  const byOwner = new Map();
  let total = 0;
  for (const e of entries) {
    total += e.bytes;
    byOwner.set(e.owner, (byOwner.get(e.owner) ?? 0) + e.bytes);
  }
  return { total, byOwner };
}

/**
 * Choose retained jobs to evict, oldest first, until the entries fit
 * the per account and per process budgets and no expired entry is
 * left. Queued and running jobs are never evicted. Returns job ids.
 */
export function selectEvictions(entries, {
  perAccountBytes = MAX_RETAINED_PER_ACCOUNT_BYTES,
  perProcessBytes = MAX_RETAINED_PER_PROCESS_BYTES,
  failedRetentionMs = FAILED_JOB_RETENTION_MS,
  doneRetentionMs = DONE_JOB_RETENTION_MS,
  now = Date.now(),
} = {}) {
  const evict = [];
  const gone = new Set();
  const candidates = entries
    .filter((e) => EVICTABLE.has(e.status))
    .sort((a, b) => a.updatedAtMs - b.updatedAtMs);
  const drop = (e) => { gone.add(e.id); evict.push(e.id); };
  for (const e of candidates) {
    const retention = e.status === "failed" ? failedRetentionMs : doneRetentionMs;
    if (now - e.updatedAtMs > retention) drop(e);
  }
  const remaining = () => entries.filter((e) => !gone.has(e.id));
  let usage = retainedUsage(remaining());
  for (const e of candidates) {
    if (usage.total <= perProcessBytes) break;
    if (gone.has(e.id)) continue;
    drop(e);
    usage = retainedUsage(remaining());
  }
  for (const e of candidates) {
    if (gone.has(e.id)) continue;
    if ((usage.byOwner.get(e.owner) ?? 0) <= perAccountBytes) continue;
    drop(e);
    usage = retainedUsage(remaining());
  }
  return evict;
}

/**
 * True when, even after evicting every evictable retained job, the
 * owner or the process would still be over budget (the retained bytes
 * belong to active jobs). Admission must refuse new work then instead
 * of filling the volume.
 */
export function overRetainedBudget(entries, owner, {
  perAccountBytes = MAX_RETAINED_PER_ACCOUNT_BYTES,
  perProcessBytes = MAX_RETAINED_PER_PROCESS_BYTES,
} = {}) {
  const gone = new Set(selectEvictions(entries, {
    perAccountBytes,
    perProcessBytes,
    failedRetentionMs: Number.POSITIVE_INFINITY,
    doneRetentionMs: Number.POSITIVE_INFINITY,
  }));
  const usage = retainedUsage(entries.filter((e) => !gone.has(e.id)));
  return usage.total > perProcessBytes || (usage.byOwner.get(owner) ?? 0) > perAccountBytes;
}

/** Insert ffmpeg's -fs output size limit just before the output path. */
export function withOutputSizeLimit(args, maxBytes) {
  return [...args.slice(0, -1), "-fs", String(maxBytes), args[args.length - 1]];
}

export function assertOutputWithinCap(size, maxBytes, label) {
  if (size > maxBytes) {
    throw new Error(`${label} output exceeds the ${maxBytes} byte encoder limit`);
  }
}
