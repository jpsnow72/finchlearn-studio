import {
  account, full, owns, inputOptions, receive, uploadMetadata, ingestId,
  createPeakAggregator, MAX_ACTIVE_PER_ACCOUNT, MAX_ACTIVE_PER_PROCESS,
  selectEvictions, overRetainedBudget, withOutputSizeLimit,
  assertOutputWithinCap, MAX_RETAINED_PER_ACCOUNT_BYTES,
  MAX_RETAINED_PER_PROCESS_BYTES, MAX_PROXY_OUTPUT_BYTES,
  MAX_THUMBNAIL_OUTPUT_BYTES,
} from "../jobAccess.mjs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdir, writeFile, stat, rm, readdir } from "node:fs/promises";

const PORT = Number(process.env.PORT ?? 8799);
const JOB_DIR = process.env.JOB_DIR ?? "/var/lib/finch-ingest/jobs";
const MAX_ATTEMPTS = 3;
const JOB_TIMEOUT_MS = 10 * 60_000;
const MAX_SOURCE_BYTES = 2 * 1024 * 1024 * 1024;
// Studio #620 bounds: uploads stream to disk under byte, total-time and
// idle-time limits; decode duration and child output are capped; the
// waveform aggregates incrementally instead of buffering the decode.
const UPLOAD_TIMEOUT_MS = 15 * 60_000;
const MAX_DURATION_MS = 4 * 3600_000;
const WAVEFORM_SAMPLE_RATE = 8000;
const MAX_PROBE_BYTES = 16 * 1024 * 1024;
// Studio #629 bounds: retained artefacts (finished and failed job
// files) count against per account and per process disk budgets, and
// ffmpeg file outputs carry byte caps. Defaults live in jobAccess.mjs;
// each is overridable from the service environment.
const RETAINED_PER_ACCOUNT_BYTES = Number(process.env.INGEST_RETAINED_PER_ACCOUNT_BYTES ?? MAX_RETAINED_PER_ACCOUNT_BYTES);
const RETAINED_PER_PROCESS_BYTES = Number(process.env.INGEST_RETAINED_PER_PROCESS_BYTES ?? MAX_RETAINED_PER_PROCESS_BYTES);
const MAX_PROXY_BYTES = Number(process.env.INGEST_MAX_PROXY_BYTES ?? MAX_PROXY_OUTPUT_BYTES);
const MAX_THUMBNAIL_BYTES = Number(process.env.INGEST_MAX_THUMBNAIL_BYTES ?? MAX_THUMBNAIL_OUTPUT_BYTES);
const ALLOWED_ORIGINS = new Set([
  "https://studio.finchlearn.com",
  "https://finchlearn-studio.pages.dev",
  "https://devstudio.finchlearn.com",
  "http://localhost:5173",
]);


const jobs = new Map();
const queue = [];
let running = false;
// In-flight uploads count against the #617 bounds (2 per account, 16
// per process) before any job exists, so concurrent senders cannot
// park unbounded partial files on disk ahead of the queue check.
const uploadsByOwner = new Map();
let uploadsTotal = 0;

// ---------------------------------------------------------------------------
// Contract mirrors. The canonical contract lives in
// packages/media/src/ingest.ts (job id, derived keys, plan, peaks math);
// this service is plain .mjs outside the workspace, so the small pure
// pieces are mirrored here and kept in step with it. The media package
// tests pin the canonical behaviour.
// ---------------------------------------------------------------------------

function derivedIngestKey(contentHash, artefact) {
  return `derived/${contentHash.slice(0, 2)}/${contentHash}/${artefact}`;
}

/** Mirrors planIngest in packages/media/src/media.ts. */
function planIngest(asset) {
  if (asset.kind === "image") {
    return { proxies: [{ width: 1280, label: "web" }, { width: 480, label: "thumb" }], thumbnailStrip: { count: 1, width: 480 }, waveform: false };
  }
  if (asset.kind === "audio") {
    return { proxies: [], thumbnailStrip: { count: 0, width: 0 }, waveform: true };
  }
  const w = asset.width ?? 1920;
  const proxies = [{ width: 1280, label: "720p" }];
  if (w > 1280) proxies.push({ width: 1920, label: "1080p" });
  proxies.push({ width: 480, label: "thumb" });
  const count = Math.max(4, Math.min(40, Math.round((asset.durationMs ?? 10000) / 5000)));
  return { proxies, thumbnailStrip: { count, width: 320 }, waveform: true };
}

/** Mirrors peaksBucketCount in packages/media/src/ingest.ts. */
function peaksBucketCount(durationMs) {
  if (!durationMs || durationMs <= 0) return 100;
  return Math.max(20, Math.min(2000, Math.round(durationMs / 100)));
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
    "access-control-allow-headers": "content-type, authorization, x-job-metadata",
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

function run(cmd, args, timeoutMs, { maxOutputBytes = MAX_PROBE_BYTES, onStdout = null } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    const chunks = [];
    let outputBytes = 0;
    let settled = false;
    let timer;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill("SIGKILL");
      reject(err);
    };
    child.stdout.on("data", (d) => {
      outputBytes += d.length;
      if (outputBytes > maxOutputBytes) {
        fail(new Error(`${cmd} output exceeds the size limit`));
        return;
      }
      if (onStdout) {
        try {
          onStdout(d);
        } catch (err) {
          fail(err);
        }
      } else chunks.push(d);
    });
    child.stderr.on("data", (d) => {
      stderr = (stderr + d.toString()).slice(-4000);
    });
    timer = setTimeout(() => fail(new Error(`${cmd} timed out`)), timeoutMs);
    child.on("error", fail);
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(`${cmd} exited ${code}: ${stderr.slice(-500)}`));
    });
  });
}

// ---------------------------------------------------------------------------
// Retained artefact accounting (Studio #629)
// ---------------------------------------------------------------------------

function jobEntries() {
  return [...jobs.values()].map((job) => ({
    id: job.id,
    owner: job.owner,
    status: job.status,
    bytes: job.retainedBytes ?? 0,
    updatedAtMs: Date.parse(job.updatedAt) || 0,
  }));
}

async function dirBytes(dir) {
  let total = 0;
  try {
    for (const name of await readdir(dir)) {
      const info = await stat(`${dir}/${name}`).catch(() => null);
      if (!info) continue;
      const isFile = typeof info.isFile === "function" ? info.isFile() : true;
      if (isFile) total += info.size;
    }
  } catch {
    return 0;
  }
  return total;
}

async function refreshRetainedBytes(job) {
  job.retainedBytes = await dirBytes(`${JOB_DIR}/${job.id}`);
}

async function assertFileWithinCap(path, maxBytes, label) {
  const info = await stat(path);
  try {
    assertOutputWithinCap(info.size, maxBytes, label);
  } catch (err) {
    await rm(path, { force: true }).catch(() => {});
    throw err;
  }
}

// Evict retained jobs per the #629 policy (expired first, then oldest
// done or failed until the budgets fit). Active jobs are never evicted.
async function enforceRetainedBudgets() {
  const ids = selectEvictions(jobEntries(), {
    perAccountBytes: RETAINED_PER_ACCOUNT_BYTES,
    perProcessBytes: RETAINED_PER_PROCESS_BYTES,
  });
  for (const id of ids) {
    jobs.delete(id);
    await rm(`${JOB_DIR}/${id}`, { recursive: true, force: true }).catch(() => {});
  }
  return ids;
}

// ---------------------------------------------------------------------------
// The FFmpeg work
// ---------------------------------------------------------------------------

async function processJob(job) {
  const dir = `${JOB_DIR}/${job.id}`;
  const input = job.input;
  const sourcePath = job.sourcePath;
  try {
    await mkdir(dir, { recursive: true });
    job.status = "running";
    job.attempts += 1;
    job.updatedAt = new Date().toISOString();
    job.error = undefined;

    // Probe the real dimensions and duration; claims at ingest can lie.
    const probe = JSON.parse(
      (await run("ffprobe", ["-v", "quiet", "-print_format", "json", "-show_streams", "-show_format", ...inputOptions, sourcePath], 30_000)).toString("utf8"),
    );
    const streams = probe?.streams ?? [];
    const videoStream = streams.find((s) => s.codec_type === "video");
    const hasAudio = streams.some((s) => s.codec_type === "audio");
    const probed = {
      width: videoStream?.width ?? input.width,
      height: videoStream?.height ?? input.height,
      durationMs: probe?.format?.duration ? Math.round(Number(probe.format.duration) * 1000) : input.durationMs,
    };
    if (probed.durationMs && probed.durationMs > MAX_DURATION_MS) {
      throw new Error(`source duration exceeds the ${MAX_DURATION_MS / 3600_000} hour ingest limit`);
    }
    const plan = planIngest({ ...input, width: probed.width, durationMs: probed.durationMs });
    const outputs = { probed };

    if (input.kind === "video") {
      // 1. Proxy: 720p, downscale only, H.264 + AAC, faststart.
      const proxyPath = `${dir}/proxy-720p.mp4`;
      const ffArgs = ["-y", ...inputOptions, "-i", sourcePath, "-vf", "scale='min(1280,iw)':-2", "-c:v", "libx264", "-crf", "23", "-preset", "veryfast"];
      if (hasAudio) ffArgs.push("-c:a", "aac", "-b:a", "128k");
      else ffArgs.push("-an");
      ffArgs.push("-movflags", "+faststart", proxyPath);
      await run("ffmpeg", withOutputSizeLimit(ffArgs, MAX_PROXY_BYTES), JOB_TIMEOUT_MS);
      await assertFileWithinCap(proxyPath, MAX_PROXY_BYTES, "proxy");
      const proxyProbe = JSON.parse(
        (await run("ffprobe", ["-v", "quiet", "-print_format", "json", "-show_streams", proxyPath], 30_000)).toString("utf8"),
      );
      const proxyVideo = (proxyProbe?.streams ?? []).find((s) => s.codec_type === "video");
      outputs.proxy = {
        r2Key: derivedIngestKey(input.contentHash, "proxy-720p.mp4"),
        label: "720p",
        width: proxyVideo?.width ?? Math.min(1280, probed.width ?? 1280),
        height: proxyVideo?.height,
        codec: "h264",
        container: "mp4",
      };

      // 3. Thumbnail strip: one sprite, frames at segment centres.
      const count = plan.thumbnailStrip.count;
      const durationSec = Math.max(1, (probed.durationMs ?? 10_000) / 1000);
      await run(
        "ffmpeg",
        withOutputSizeLimit(["-y", ...inputOptions, "-i", sourcePath, "-vf", `fps=${(count / durationSec).toFixed(6)},scale=${plan.thumbnailStrip.width}:-1,tile=${count}x1`, "-frames:v", "1", `${dir}/thumbs-strip.jpg`], MAX_THUMBNAIL_BYTES),
        JOB_TIMEOUT_MS,
      );
      await assertFileWithinCap(`${dir}/thumbs-strip.jpg`, MAX_THUMBNAIL_BYTES, "thumbnail strip");
      outputs.thumbnails = {
        stripR2Key: derivedIngestKey(input.contentHash, "thumbs-strip.jpg"),
        frameWidth: plan.thumbnailStrip.width,
        frameAtMs: Array.from({ length: count }, (_, i) => Math.round(((i + 0.5) / count) * (probed.durationMs ?? 10_000))),
      };
    }

    if (input.kind === "image") {
      await run("ffmpeg", withOutputSizeLimit(["-y", ...inputOptions, "-i", sourcePath, "-vf", `scale=${plan.thumbnailStrip.width}:-1`, "-frames:v", "1", `${dir}/thumbs-strip.jpg`], MAX_THUMBNAIL_BYTES), 60_000);
      await assertFileWithinCap(`${dir}/thumbs-strip.jpg`, MAX_THUMBNAIL_BYTES, "thumbnail strip");
      outputs.thumbnails = {
        stripR2Key: derivedIngestKey(input.contentHash, "thumbs-strip.jpg"),
        frameWidth: plan.thumbnailStrip.width,
        frameAtMs: [0],
      };
    }

    // 2. Waveform peaks: decode mono PCM and aggregate buckets as the
    // samples stream past (O(buckets) memory, Studio #620). The decode
    // is bounded three ways: ffmpeg -t, the sample cap in the
    // aggregator, and the byte cap on child output.
    if (plan.waveform && hasAudio) {
      const buckets = peaksBucketCount(probed.durationMs);
      const maxSamples = (MAX_DURATION_MS / 1000) * WAVEFORM_SAMPLE_RATE;
      const decodeArgs = ["-v", "error", ...inputOptions, "-i", sourcePath, "-vn", "-ac", "1", "-ar", String(WAVEFORM_SAMPLE_RATE), "-t", String(MAX_DURATION_MS / 1000), "-f", "f32le", "pipe:1"];
      let expectedSamples = probed.durationMs
        ? Math.round((probed.durationMs / 1000) * WAVEFORM_SAMPLE_RATE)
        : 0;
      if (!expectedSamples) {
        // No probed duration: one bounded counting pass so bucket
        // assignment still spans the whole decode, never a guess.
        let counted = 0;
        await run("ffmpeg", decodeArgs, JOB_TIMEOUT_MS, {
          maxOutputBytes: maxSamples * 4,
          onStdout: (chunk) => { counted += chunk.length; },
        });
        expectedSamples = Math.floor(counted / 4);
        if (!expectedSamples) throw new Error("the source decoded to no audio samples");
      }
      const aggregator = createPeakAggregator(buckets, expectedSamples, maxSamples);
      await run("ffmpeg", decodeArgs, JOB_TIMEOUT_MS, {
        maxOutputBytes: maxSamples * 4,
        onStdout: (chunk) => aggregator.pushBytes(chunk),
      });
      const peaks = aggregator.finish();
      const peaksOutput = {
        version: 1,
        buckets: peaks.length,
        bucketMs: probed.durationMs ? Math.round(probed.durationMs / Math.max(1, peaks.length)) : undefined,
        peaks,
      };
      outputs.peaks = peaksOutput;
      await writeFile(
        `${dir}/peaks.json`,
        JSON.stringify({ contentHash: input.contentHash, sourceR2Key: input.sourceR2Key, ...peaksOutput }),
      );
    } else if (plan.waveform && !hasAudio) {
      throw new Error("the source has no audio stream to compute peaks from");
    }

    job.outputs = outputs;
    job.status = "done";
    job.updatedAt = new Date().toISOString();
    await refreshRetainedBytes(job);
    await enforceRetainedBudgets();
  } catch (err) {
    job.status = "failed";
    job.error = err instanceof Error ? err.message : String(err);
    job.updatedAt = new Date().toISOString();
    console.error(`job ${job.id} failed (attempt ${job.attempts}):`, job.error);
    // Prompt cleanup (Studio #629): a failed attempt's partial
    // artefacts are never served and a retry re-runs ffmpeg from the
    // re-uploaded source, so remove them now instead of letting them
    // sit until the sweep. The job record stays for status and retry.
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    job.retainedBytes = 0;
  } finally {
    await rm(sourcePath, { force: true }).catch(() => {});
  }
}

async function pump() {
  if (running) return;
  const job = queue.shift();
  if (!job) return;
  running = true;
  try {
    await processJob(job);
  } finally {
    running = false;
    void pump();
  }
}

// Sweep retained job files (Studio #629): done jobs are kept 24 hours
// (artefacts live in R2 by then in the deployed flow; the local copies
// are the handoff, not the store), failed jobs 1 hour, and either kind
// is evicted early, oldest first, whenever the retained budgets are
// exceeded. Sizes are re-measured from disk each sweep so files left
// by earlier code or a crashed process still count once tracked.
setInterval(async () => {
  for (const job of jobs.values()) {
    if (job.status === "done" || job.status === "failed") {
      await refreshRetainedBytes(job);
    }
  }
  await enforceRetainedBudgets();
}, 600_000).unref();

const ARTEFACT_FILES = new Set(["proxy-720p.mp4", "peaks.json", "thumbs-strip.jpg"]);
const ARTEFACT_TYPES = { "proxy-720p.mp4": "video/mp4", "peaks.json": "application/json", "thumbs-strip.jpg": "image/jpeg" };

const server = createServer(async (req, res) => {
  let upload;
  res.setHeader("Cache-Control", "private, no-store");
  try {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders(req));
      res.end();
      return;
    }

    const owner = url.pathname === "/health" ? null : await account(req, "ingest");
    if (url.pathname !== "/health" && !owner) {
      return sendJson(req, res, 401, { error: "authorized account required" });
    }

    if (req.method === "POST" && url.pathname === "/jobs") {
      const body = uploadMetadata(req.headers);
      if (!body) return sendJson(req, res, 400, { error: "binary upload required" });
      const { sourceR2Key, contentHash, kind } = body ?? {};
      if (!sourceR2Key || typeof sourceR2Key !== "string") return sendJson(req, res, 400, { error: "sourceR2Key is required" });
      if (kind !== "video" && kind !== "audio" && kind !== "image") {
        return sendJson(req, res, 400, { error: "kind must be video, audio, or image" });
      }

      // Retained budget admission (Studio #629): evict what the
      // policy allows first; if active jobs alone hold the volume
      // over budget, refuse before accepting any upload bytes.
      await enforceRetainedBudgets();
      if (overRetainedBudget(jobEntries(), owner, {
        perAccountBytes: RETAINED_PER_ACCOUNT_BYTES,
        perProcessBytes: RETAINED_PER_PROCESS_BYTES,
      })) {
        return sendJson(req, res, 507, { error: "retained artefact disk budget exceeded" });
      }

      if (
        uploadsTotal >= MAX_ACTIVE_PER_PROCESS ||
        (uploadsByOwner.get(owner) ?? 0) >= MAX_ACTIVE_PER_ACCOUNT
      ) {
        return sendJson(req, res, 429, { error: "job limit reached" });
      }
      uploadsTotal++;
      uploadsByOwner.set(owner, (uploadsByOwner.get(owner) ?? 0) + 1);
      try {
        upload = await receive(req, JOB_DIR, MAX_SOURCE_BYTES, { timeoutMs: UPLOAD_TIMEOUT_MS });
      } finally {
        uploadsTotal--;
        uploadsByOwner.set(owner, uploadsByOwner.get(owner) - 1);
      }
      if (!upload.hash || upload.hash !== contentHash) {
        return sendJson(req, res, 400, { error: "source SHA-256 mismatch" });
      }
      const id = ingestId(owner, contentHash);
      const existing = jobs.get(id);
      if (existing && existing.input.contentHash === contentHash) {
        if (existing.status === "done" || existing.status === "queued" || existing.status === "running") {
          return sendJson(req, res, 200, { jobId: existing.id, status: existing.status, deduped: true });
        }
        if (existing.status === "failed" && existing.attempts < MAX_ATTEMPTS) {
          if (full(jobs, owner)) return sendJson(req, res, 429, { error: "job limit reached" });
          existing.sourcePath = upload.path;
          existing.retainedBytes = upload.size;
          upload = null;
          existing.status = "queued";
          existing.error = undefined;
          existing.updatedAt = new Date().toISOString();
          queue.push(existing);
          void pump();
          return sendJson(req, res, 202, { jobId: existing.id, status: existing.status, deduped: true, retried: true });
        }
        if (existing.status === "failed") {
          return sendJson(req, res, 409, { error: `ingest for this content has failed ${MAX_ATTEMPTS} times`, jobId: existing.id, status: existing.status });
        }
      }

      const now = new Date().toISOString();
      if (full(jobs, owner)) return sendJson(req, res, 429, { error: "job limit reached" });
      const job = {
        owner,
        sourcePath: upload.path,
        retainedBytes: upload.size,
        id,
        status: "queued",
        attempts: 0,
        createdAt: now,
        updatedAt: now,
        error: undefined,
        outputs: undefined,
        input: {
          assetId: body.assetId,
          sourceR2Key,
          contentHash,
          kind,
          width: Number.isFinite(body.width) ? body.width : undefined,
          height: Number.isFinite(body.height) ? body.height : undefined,
          durationMs: Number.isFinite(body.durationMs) ? body.durationMs : undefined,
        },
      };
      upload = null;
      jobs.set(job.id, job);
      queue.push(job);
      void pump();
      return sendJson(req, res, 202, { jobId: job.id, status: job.status, deduped: false });
    }

    const fileMatch = url.pathname.match(/^\/jobs\/([\w-]+)\/file\/([\w.-]+)$/);
    if (req.method === "GET" && fileMatch) {
      const job = jobs.get(fileMatch[1]);
      if (!owns(job, owner)) return sendJson(req, res, 404, { error: "no such job" });
      const name = fileMatch[2];
      if (!ARTEFACT_FILES.has(name)) return sendJson(req, res, 404, { error: "no such artefact" });
      if (job.status !== "done") return sendJson(req, res, 409, { error: `job is ${job.status}` });
      let info;
      try {
        info = await stat(`${JOB_DIR}/${job.id}/${name}`);
      } catch {
        return sendJson(req, res, 404, { error: "this job did not produce that artefact" });
      }
      res.writeHead(200, {
        "content-type": ARTEFACT_TYPES[name],
        "content-length": info.size,
        ...corsHeaders(req),
      });
      createReadStream(`${JOB_DIR}/${job.id}/${name}`).on("error", () => res.destroy()).pipe(res);
      return;
    }

    const jobMatch = url.pathname.match(/^\/jobs\/([\w-]+)$/);
    if (req.method === "GET" && jobMatch) {
      const job = jobs.get(jobMatch[1]);
      if (!owns(job, owner)) return sendJson(req, res, 404, { error: "no such job" });
      return sendJson(req, res, 200, {
        jobId: job.id,
        status: job.status,
        attempts: job.attempts,
        error: job.error ?? null,
        outputs: job.outputs ?? null,
      });
    }

    if (req.method === "GET" && url.pathname === "/health") {
      return sendJson(req, res, 200, { ok: true, queued: queue.length, running });
    }
    return sendJson(req, res, 404, { error: "not found" });
  } catch (err) {
    const status = Number.isInteger(err?.status) ? err.status : 500;
    return sendJson(req, res, status, { error: err instanceof Error ? err.message : "internal error" });
  } finally {
    if (upload) await rm(upload.path, { force: true }).catch(() => {});
  }
});

await mkdir(JOB_DIR, { recursive: true });
server.listen(PORT, "127.0.0.1", () => {
  console.log(`finch-ingest listening on 127.0.0.1:${PORT}`);
});
