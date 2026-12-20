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
    if (service === "render" && user.app_metadata?.studio_render !== true) return null;
    return user.id;
  } catch {
    return null;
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
