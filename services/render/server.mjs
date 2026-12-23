import { account, full, owns, receive } from "../jobAccess.mjs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdir, rename, stat, rm } from "node:fs/promises";
import { randomUUID, randomBytes, timingSafeEqual } from "node:crypto";
import puppeteer from "puppeteer-core";
import { createEgressGuard } from "./egressPolicy.mjs";
import { runMatteJob, validateMatteRequest } from "./matting.mjs";

const PORT = Number(process.env.PORT ?? 8791);
const STUDIO_URL = (process.env.STUDIO_URL ?? "https://studio.finchlearn.com").replace(/\/$/, "");
const CHROME_PATH = process.env.CHROME_PATH ?? "/usr/bin/google-chrome-stable";
const JOB_DIR = process.env.JOB_DIR ?? "/var/lib/finch-render/jobs";
const PUBLIC_URL = (process.env.PUBLIC_URL ?? `http://127.0.0.1:${PORT}`).replace(/\/$/, "");
const MAX_TOTAL_MS = 600_000;
// Studio #628: extra operator trusted egress origins for the
// render browser, comma separated in the service environment
// only. The Studio app origin (STUDIO_URL) and the render
// callback origin (PUBLIC_URL) are always trusted; a caller
// can never add an origin.
const RENDER_EGRESS_TRUSTED_ORIGINS = (process.env.RENDER_EGRESS_TRUSTED_ORIGINS ?? "")
  .split(",")
  .map((entry) => entry.trim())
  .filter(Boolean);
const RENDER_TIMEOUT_MS = 12 * 60_000;
// Studio #620: the result upload is a single-use worker credential,
// separate from the owner-authenticated download. Its byte cap is
// derived from the job length: the render page encodes at 8 Mbps
// video + 128 kbps audio, so 2 MiB per second of project (about
// 16 Mbps) plus slack is a strict bound with headroom, never the
// flat 1 GiB buffer the old handler accepted for any job.
const RESULT_BYTES_PER_SECOND = 2 * 1024 * 1024;
const RESULT_SLACK_BYTES = 16 * 1024 * 1024;
const RESULT_UPLOAD_TIMEOUT_MS = 5 * 60_000;

function resultByteCap(job) {
  const seconds = Math.ceil((job.totalMs ?? MAX_TOTAL_MS) / 1000);
  return seconds * RESULT_BYTES_PER_SECOND + RESULT_SLACK_BYTES;
}

function tokenMatches(given, expected) {
  if (typeof given !== "string" || !expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
const ALLOWED_ORIGINS = new Set([
  "https://studio.finchlearn.com",
  // The Studio dev build (issue #573): without this origin the
  // browser blocks the job POST from devstudio and the client only
  // sees a failed fetch, while production renders fine.
  "https://devstudio.finchlearn.com",
  "https://finchlearn-studio.pages.dev",
  "http://localhost:5173",
]);


const jobs = new Map();
const queue = [];
let running = false;
const matteQueue = [];
let matteRunning = false;

function corsHeaders(req) {
  const origin = req.headers.origin;
  if (!origin || !ALLOWED_ORIGINS.has(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, authorization, x-render-token, x-render-format",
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

function readBody(req, limitBytes, timeoutMs = 60_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const timer = setTimeout(() => {
      const error = new Error("body timed out");
      error.status = 408;
      reject(error);
      req.destroy();
    }, timeoutMs);
    timer.unref?.();
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        clearTimeout(timer);
        const error = new Error("body too large");
        error.status = 413;
        reject(error);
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

function run(cmd, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    let stdout = "";
    child.stdout.on("data", (d) => {
      stdout = (stdout + d.toString()).slice(-65536);
    });
    child.stderr.on("data", (d) => {
      stderr = (stderr + d.toString()).slice(-4000);
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`${cmd} timed out`));
    }, timeoutMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(new Error(`${cmd} exited ${code}: ${stderr.slice(-500)}`));
    });
  });
}

async function processJob(job) {
  const dir = `${JOB_DIR}/${job.id}`;
  await mkdir(dir, { recursive: true });
  let browser;
  try {
    job.state = "rendering";
    browser = await puppeteer.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--enable-unsafe-swiftshader",
        "--use-angle=swiftshader",
        "--mute-audio",
        "--window-size=1280,800",
      ],
    });
    const page = await browser.newPage();
    // Studio #628 egress policy: every request this browser
    // makes is validated before it continues, including every
    // redirect hop and every caller selected media URL the
    // export loads. Blocked requests are aborted before any
    // connection is made and fail the job below.
    const egress = createEgressGuard({
      trustedOrigins: [STUDIO_URL, PUBLIC_URL, ...RENDER_EGRESS_TRUSTED_ORIGINS],
      onBlocked: (entry) => console.error(`job ${job.id} egress blocked: ${entry.url} (${entry.reason})`),
    });
    if (typeof page.setRequestInterception === "function" && typeof page.on === "function") {
      await page.setRequestInterception(true);
      page.on("request", (request) => { void egress.handleRequest(request); });
    }
    await page.evaluateOnNewDocument((projectJson) => {
      try {
        localStorage.setItem("ocf.video-studio.project.v1.acct.guest", projectJson);
      } catch {
        // storage unavailable: readiness check below will fail honestly
      }
    }, JSON.stringify(job.project));
    await page.goto(`${STUDIO_URL}/?render=1`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForFunction("window.__studioRenderReady === true", { timeout: 60_000 });
    // Bounded so the single-use upload credential cannot stay live
    // indefinitely behind a hung render page (Studio #620).
    const result = await Promise.race([
      page.evaluate(
        (req) => window.__runStudioRender(req),
        {
          callbackUrl: `${PUBLIC_URL}/jobs/${job.id}/result`,
        token: job.uploadToken,
          width: job.width,
          height: job.height,
          captions: job.captions,
        },
      ),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("the render page timed out")), RENDER_TIMEOUT_MS).unref?.(),
      ),
    ]);
    if (!result?.ok) throw new Error(result?.error ?? "the render page reported failure");
    egress.assertNoBlocked();
    job.state = "processing";
    const rawPath = `${dir}/raw.${job.rawExt ?? "mp4"}`;
    await stat(rawPath); // the callback must have landed the file
    // Loudness-normalize when an audio stream exists; always faststart.
    let hasAudio = false;
    try {
      const probe = await run(
        "ffprobe",
        ["-v", "quiet", "-print_format", "json", "-show_streams", rawPath],
        30_000,
      );
      hasAudio = (JSON.parse(probe)?.streams ?? []).some((s) => s.codec_type === "audio");
    } catch {
      hasAudio = false;
    }
    const ffArgs = ["-y", "-i", rawPath];
    if (job.rawExt === "webm") {
      // Browser WebM (VP9 + Opus) becomes the delivery MP4 here.
      if (hasAudio) ffArgs.push("-af", "loudnorm=I=-16:TP=-1.5:LRA=11");
      ffArgs.push("-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", "-preset", "medium", "-c:a", "aac", "-b:a", "160k");
    } else if (hasAudio) ffArgs.push("-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k");
    else ffArgs.push("-c", "copy");
    ffArgs.push("-movflags", "+faststart", `${dir}/final.mp4`);
    await run("ffmpeg", ffArgs, 5 * 60_000);
    job.sizeBytes = (await stat(`${dir}/final.mp4`)).size;
    job.state = "done";
  } catch (err) {
    job.state = "error";
    job.error = err instanceof Error ? err.message : String(err);
    console.error(`job ${job.id} failed:`, job.error);
  } finally {
    // The upload credential dies with the render attempt either way.
    job.uploadToken = null;
    if (browser) await browser.close().catch(() => {});
  }
}

async function pumpMatte() {
  if (matteRunning) return;
  const job = matteQueue.shift();
  if (!job) return;
  matteRunning = true;
  try {
    await runMatteJob(job);
  } finally {
    matteRunning = false;
    void pumpMatte();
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

// Sweep finished job files after 2 hours.
setInterval(async () => {
  const cutoff = Date.now() - 2 * 3600_000;
  for (const [id, job] of jobs) {
    if ((job.state === "done" || job.state === "error") && job.createdAt < cutoff) {
      jobs.delete(id);
      await rm(`${JOB_DIR}/${id}`, { recursive: true, force: true }).catch(() => {});
    }
  }
}, 600_000).unref();

const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  try {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders(req));
      res.end();
      return;
    }

    const callback = req.method === "POST" && /^\/jobs\/[\w-]+\/result$/.test(url.pathname);
    const owner = callback || url.pathname === "/health" ? null : await account(req, "render");
    if (!callback && url.pathname !== "/health" && !owner) {
      return sendJson(req, res, 401, { error: "authorized account required" });
    }

    if (req.method === "POST" && url.pathname === "/matting/jobs") {
      // Queue admission before the body is read (Studio #623): a
      // saturated queue refuses without consuming the request body,
      // the same order the ASR service was fixed to. The check runs
      // again after parsing, before the job is queued.
      if (full(jobs, owner)) return sendJson(req, res, 429, { error: "job limit reached" });
      const body = JSON.parse((await readBody(req, 1024 * 1024)).toString("utf8"));
      const invalid = validateMatteRequest(body);
      if (invalid) return sendJson(req, res, 400, { error: invalid });
      if (full(jobs, owner)) return sendJson(req, res, 429, { error: "job limit reached" });
      const job = {
        owner,
        id: randomUUID(),
        kind: "matte",
        sourceAssetId: body.sourceAssetId,
        sourceContentHash: body.sourceContentHash,
        sourceR2Key: body.sourceR2Key,
        modelVersion: body.modelVersion ?? "rvm-mobilenetv3-1.0.0",
        replacement: body.replacement,
        width: Number(body.width ?? 1280),
        height: Number(body.height ?? 720),
        durationMs: Number(body.durationMs ?? 0),
        state: "queued",
        error: null,
        sizeBytes: null,
        progress: 0,
        matte: null,
        createdAt: Date.now(),
      };
      jobs.set(job.id, job);
      matteQueue.push(job);
      void pumpMatte();
      return sendJson(req, res, 202, { jobId: job.id });
    }

    if (req.method === "POST" && url.pathname === "/jobs") {
      // Queue admission before the body is read (Studio #623): the
      // project body can be 32 MB, so a saturated queue must refuse
      // before those bytes are received and parsed. The existing
      // check after validation still runs before queueing.
      if (full(jobs, owner)) return sendJson(req, res, 429, { error: "job limit reached" });
      const body = JSON.parse((await readBody(req, 32 * 1024 * 1024)).toString("utf8"));
      const project = body?.project;
      const width = Number(body?.width ?? 1280);
      const height = Number(body?.height ?? 720);
      if (!project || !Array.isArray(project.scenes) || project.scenes.length === 0) {
        return sendJson(req, res, 400, { error: "project with at least one scene is required" });
      }
      const totalMs = project.scenes.reduce((sum, s) => sum + (Number(s?.durationMs) || 0), 0);
      if (totalMs <= 0 || totalMs > MAX_TOTAL_MS) {
        return sendJson(req, res, 400, { error: `project length must be 1ms..${MAX_TOTAL_MS}ms` });
      }
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 160 || height < 160 || width > 1920 || height > 1920 || width % 2 || height % 2 || width * height > 1920 * 1080) {
        return sendJson(req, res, 400, { error: "width/height must be even, max 1920 per side and 1080p in total pixels" });
      }
      if (full(jobs, owner)) return sendJson(req, res, 429, { error: "job limit reached" });
      const job = {
        owner,
        totalMs,
        resultState: null,
        id: randomUUID(),
        uploadToken: randomBytes(32).toString("hex"),
        project,
        width,
        height,
        captions: body?.captions !== false,
        state: "queued",
        error: null,
        sizeBytes: null,
        createdAt: Date.now(),
      };
      jobs.set(job.id, job);
      queue.push(job);
      void pump();
      return sendJson(req, res, 202, { jobId: job.id });
    }

    const resultMatch = url.pathname.match(/^\/jobs\/([\w-]+)\/result$/);
    if (req.method === "POST" && resultMatch) {
      const job = jobs.get(resultMatch[1]);
      if (!job) return sendJson(req, res, 404, { error: "no such job" });
      // Single-use worker credential (Studio #620): only the render
      // page holds uploadToken, downloads use owner auth instead, and
      // the claim below is taken synchronously before any await so a
      // second upload can never race or repeat the first. A failed
      // transfer releases the claim for one legitimate retry; a
      // successful one revokes the credential permanently.
      if (!tokenMatches(req.headers["x-render-token"], job.uploadToken)) {
        return sendJson(req, res, 401, { error: "job token required" });
      }
      if (job.state !== "rendering" || job.resultState) {
        return sendJson(req, res, 409, { error: "result already accepted or job not rendering" });
      }
      job.resultState = "uploading";
      try {
        const dir = `${JOB_DIR}/${job.id}`;
        await mkdir(dir, { recursive: true });
        const upload = await receive(req, dir, resultByteCap(job), {
          timeoutMs: RESULT_UPLOAD_TIMEOUT_MS,
        });
        if (upload.size === 0) {
          await rm(upload.path, { force: true }).catch(() => {});
          job.resultState = null;
          return sendJson(req, res, 400, { error: "empty render" });
        }
        job.rawExt = req.headers["x-render-format"] === "webm" ? "webm" : "mp4";
        await rename(upload.path, `${dir}/raw.${job.rawExt}`);
        job.resultState = "accepted";
        job.uploadToken = null;
        return sendJson(req, res, 200, { ok: true, bytes: upload.size });
      } catch (err) {
        if (job.resultState === "uploading") job.resultState = null;
        throw err;
      }
    }

    const jobMatch = url.pathname.match(/^\/jobs\/([\w-]+)$/);
    if (req.method === "GET" && jobMatch) {
      const job = jobs.get(jobMatch[1]);
      if (!owns(job, owner)) return sendJson(req, res, 404, { error: "no such job" });
      return sendJson(req, res, 200, {
        jobId: job.id,
        kind: job.kind ?? "render",
        state: job.state,
        error: job.error,
        sizeBytes: job.sizeBytes,
        progress: job.progress ?? undefined,
        matte: job.matte ?? undefined,
      });
    }

    const fileMatch = url.pathname.match(/^\/jobs\/([\w-]+)\/file$/);
    if (req.method === "GET" && fileMatch) {
      const job = jobs.get(fileMatch[1]);
      if (!owns(job, owner)) return sendJson(req, res, 404, { error: "no such job" });
      if (job.state !== "done") return sendJson(req, res, 409, { error: `job is ${job.state}` });
      const info = await stat(`${JOB_DIR}/${job.id}/final.mp4`);
      res.writeHead(200, {
        "content-type": "video/mp4",
        "content-length": info.size,
        "content-disposition": 'attachment; filename="studio-video.mp4"',
        ...corsHeaders(req),
      });
      createReadStream(`${JOB_DIR}/${job.id}/final.mp4`).on("error", () => res.destroy()).pipe(res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/health") {
      return sendJson(req, res, 200, { ok: true, queued: queue.length, running });
    }
    return sendJson(req, res, 404, { error: "not found" });
  } catch (err) {
    const status = Number.isInteger(err?.status) ? err.status : 500;
    return sendJson(req, res, status, { error: err instanceof Error ? err.message : "internal error" });
  }
});

await mkdir(JOB_DIR, { recursive: true });
server.listen(PORT, "127.0.0.1", () => {
  console.log(`finch-render listening on 127.0.0.1:${PORT} (studio: ${STUDIO_URL})`);
});
