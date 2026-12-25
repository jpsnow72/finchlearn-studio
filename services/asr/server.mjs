import { account, full, owns, inputOptions, receive, uploadMetadata } from "../jobAccess.mjs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";

const PORT = Number(process.env.PORT ?? 8799);
const ENGINE_KEY = process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY ?? "";
const ENGINE_MODEL = process.env.GEMINI_MODEL ?? "gemini-transcribe-1";
const ENGINE_BASE = "https://generativelanguage.googleapis.com/v1beta";
const ENGINE_UPLOAD_BASE = "https://generativelanguage.googleapis.com/upload/v1beta";
const ENGINE_ID = "gemini-transcribe";
const JOB_DIR = process.env.JOB_DIR ?? "/var/lib/finch-asr/jobs";
const MAX_CLIP_BYTES = 512 * 1024 * 1024;
const JOB_TIMEOUT_MS = 15 * 60_000;
// Inline audio keeps the request self-contained; larger clips go
// through the Gemini Files API instead (base64 inflates bytes by a
// third and the interactions request cap is ~20 MB).
const INLINE_AUDIO_LIMIT = 15 * 1024 * 1024;
const ALLOWED_ORIGINS = new Set([
  "https://devstudio.finchlearn.com",
  "https://studio.finchlearn.com",
  "https://finchlearn-studio.pages.dev",
  "http://localhost:5173",
]);

if (!ENGINE_KEY) {
  console.error("GEMINI_API_KEY is required for the gemini-transcribe binding");
  process.exit(1);
}

const jobs = new Map();
const queue = [];
let running = false;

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

function run(cmd, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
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
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited ${code}: ${stderr.slice(-500)}`));
    });
  });
}

const sToMs = (s) => Math.round(s * 1000);

/** Map the engine's transcript (text plus word timings in seconds,
 * with segments synthesized from the words) onto the ClipTranscript
 * contract. This mirrors the shape @finch-studio/media
 * (transcript.ts) consumes; the service is plain Node with no build
 * step, so the mapping is kept here in step with that module.
 * Confidence is carried only where the engine reports it (the
 * gemini-transcribe binding does not, so it is omitted). */
function mapTranscriptResponse(raw, job) {
  const words = (raw.words ?? []).map((w) => {
    const word = { word: w.word, startMs: sToMs(w.start), endMs: sToMs(w.end) };
    const confidence = w.confidence ?? w.probability;
    if (typeof confidence === "number") word.confidence = confidence;
    return word;
  });
  const segments = (raw.segments ?? []).map((seg, i) => {
    const startMs = sToMs(seg.start);
    const endMs = sToMs(seg.end);
    let wordStartIndex = words.findIndex((w) => w.startMs >= startMs);
    if (wordStartIndex < 0) wordStartIndex = words.length;
    let wordEndIndex = words.length;
    for (let j = wordStartIndex; j < words.length; j++) {
      if (words[j].endMs > endMs) {
        wordEndIndex = j;
        break;
      }
      wordEndIndex = j + 1;
    }
    // The engine occasionally returns a segment with timings but no
    // text; rebuild it from the segment's own words rather than
    // storing an empty caption line.
    const segText = String(seg.text ?? "").trim()
      || words.slice(wordStartIndex, wordEndIndex).map((w) => w.word).join(" ");
    const out = {
      id: `seg-${seg.id ?? i}`,
      startMs,
      endMs,
      text: segText,
      wordStartIndex,
      wordEndIndex,
    };
    if (typeof seg.speaker === "string") out.speaker = seg.speaker;
    if (typeof seg.avg_logprob === "number") {
      out.confidence = Math.min(1, Math.max(0, Math.exp(seg.avg_logprob)));
    }
    return out;
  });
  if (segments.length === 0 && words.length > 0) {
    segments.push({
      id: "seg-0",
      startMs: words[0].startMs,
      endMs: words[words.length - 1].endMs,
      text: String(raw.text ?? words.map((w) => w.word).join(" ")).trim(),
      wordStartIndex: 0,
      wordEndIndex: words.length,
    });
  }
  const now = new Date().toISOString();
  return {
    version: 1,
    status: "ready",
    clipId: job.clipId,
    r2Key: job.r2Key,
    contentHash: job.contentHash,
    engine: ENGINE_ID,
    language: raw.language,
    durationMs: typeof raw.duration === "number" ? sToMs(raw.duration) : undefined,
    words,
    segments,
    text: String(raw.text ?? words.map((w) => w.word).join(" ")).trim(),
    createdAt: now,
    updatedAt: now,
    attempts: 1,
  };
}

/** Parse a protobuf-style duration ("0.560s") to seconds. Plain
 * numbers pass through; anything else is null. */
function offsetSeconds(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const n = Number.parseFloat(value.replace(/s$/, ""));
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/** One interactions-API call to the dedicated transcription model.
 * Verbatim mode with word granularities returns force-aligned
 * word_info annotations: a real start/end offset per word plus the
 * detected BCP-47 language. The model reports no confidence scores.
 * The transcription config has no language-hint parameter (the API
 * rejects one as unknown), so a job's requested language cannot be
 * passed through; the model detects instead. */
async function geminiTranscribe(audioPart) {
  const res = await fetch(`${ENGINE_BASE}/interactions`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": ENGINE_KEY },
    body: JSON.stringify({
      model: ENGINE_MODEL,
      input: [audioPart],
      generation_config: {
        transcription_config: { mode: "verbatim", timestamp_granularities: ["word"] },
      },
    }),
    signal: AbortSignal.timeout(10 * 60_000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Transcription engine returned ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`);
  }
  const out = await res.json();
  if (out.status && out.status !== "completed") {
    throw new Error(`Transcription engine interaction ended ${out.status}`);
  }
  let text = "";
  let language;
  const words = [];
  for (const step of out.steps ?? []) {
    for (const part of step.content ?? []) {
      if (typeof part?.text === "string") text += part.text;
      for (const ann of part?.annotations ?? []) {
        if (ann?.type !== "word_info" || typeof ann.text !== "string") continue;
        const start = offsetSeconds(ann.start_offset);
        if (start === null) continue;
        words.push({ word: ann.text, start, end: offsetSeconds(ann.end_offset) });
        if (!language && typeof ann.language_code === "string" && ann.language_code) {
          language = ann.language_code;
        }
      }
    }
  }
  return { text: text.trim(), language, words };
}

/** The transcription model returns words only, no segments.
 * Synthesize caption segments from the words: break at sentence
 * punctuation and at pauses of 0.6 s or more, the same grouping the
 * old Whisper segments approximated. Runs on sanitized words, so
 * segment bounds are real word bounds. */
function synthesizeSegments(words) {
  const segments = [];
  let group = [];
  const flush = () => {
    if (group.length === 0) return;
    segments.push({
      id: segments.length,
      start: group[0].start,
      end: group[group.length - 1].end,
      text: group.map((w) => w.word).join(" "),
    });
    group = [];
  };
  for (const w of words) {
    const prev = group[group.length - 1];
    if (prev && w.start - prev.end >= 0.6) flush();
    group.push(w);
    if (/[.!?…]["'”’)]?$/.test(w.word)) flush();
  }
  flush();
  return segments;
}

async function uploadToGeminiFiles(bytes, fileName) {
  const start = await fetch(`${ENGINE_UPLOAD_BASE}/files`, {
    method: "POST",
    headers: {
      "x-goog-api-key": ENGINE_KEY,
      "x-goog-upload-protocol": "resumable",
      "x-goog-upload-command": "start",
      "x-goog-upload-header-content-length": String(bytes.length),
      "x-goog-upload-header-content-type": "audio/wav",
      "content-type": "application/json",
    },
    body: JSON.stringify({ file: { display_name: fileName } }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!start.ok) {
    const detail = await start.text().catch(() => "");
    throw new Error(`Gemini file upload start returned ${start.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`);
  }
  const uploadUrl = start.headers.get("x-goog-upload-url");
  if (!uploadUrl) throw new Error("Gemini file upload start returned no upload URL");
  const up = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      "content-length": String(bytes.length),
      "x-goog-upload-offset": "0",
      "x-goog-upload-command": "upload, finalize",
    },
    body: bytes,
    signal: AbortSignal.timeout(10 * 60_000),
  });
  if (!up.ok) {
    const detail = await up.text().catch(() => "");
    throw new Error(`Gemini file upload returned ${up.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`);
  }
  const file = (await up.json())?.file;
  if (!file?.uri || !file?.name) throw new Error("Gemini file upload returned no file reference");
  let state = file.state;
  for (let i = 0; state === "PROCESSING" && i < 30; i++) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const poll = await fetch(`${ENGINE_BASE}/${file.name}`, {
      headers: { "x-goog-api-key": ENGINE_KEY },
      signal: AbortSignal.timeout(30_000),
    });
    if (!poll.ok) break;
    state = (await poll.json())?.state;
  }
  if (state !== "ACTIVE") throw new Error(`Gemini file did not become ACTIVE (state ${state})`);
  return file;
}

/** Exact duration of the normalized WAV (16 kHz mono 16-bit, written
 * by this service's ffmpeg step): locate the data chunk and divide by
 * the byte rate. Returns null when the header is not parseable. */
function wavDurationSeconds(bytes) {
  try {
    if (bytes.length < 44 || bytes.toString("ascii", 0, 4) !== "RIFF") return null;
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const id = bytes.toString("ascii", offset, offset + 4);
      const size = bytes.readUInt32LE(offset + 4);
      if (id === "data") return size / 32000;
      offset += 8 + size + (size % 2);
    }
    return null;
  } catch {
    return null;
  }
}

/** The engine occasionally omits a word end, and a word end can
 * stretch across a following pause. Fill gaps from neighbours,
 * clamp ends against the next word's start and the measured
 * duration, and prefer the measured duration so the stored contract
 * never carries NaN or null timings. */
function sanitizeRawTranscript(raw, measuredDuration) {
  if (typeof measuredDuration === "number" && measuredDuration > 0) {
    raw.duration = measuredDuration;
  }
  const duration = typeof raw.duration === "number" && raw.duration > 0 ? raw.duration : null;
  if (Array.isArray(raw.words)) {
    const words = raw.words.filter((w) => w && typeof w.word === "string");
    let prevEnd = 0;
    raw.words = words.map((w, i) => {
      let start = typeof w.start === "number" && Number.isFinite(w.start) ? w.start : prevEnd;
      if (start < prevEnd) start = prevEnd;
      let end = typeof w.end === "number" && Number.isFinite(w.end) ? w.end : null;
      if (end === null) {
        const next = words[i + 1];
        end = next && typeof next.start === "number" && next.start > start
          ? next.start
          : duration !== null && duration > start
            ? Math.min(duration, start + 0.3)
            : start + 0.3;
      }
      if (end < start) end = start;
      if (duration !== null && end > duration) end = duration;
      const nextRaw = words[i + 1];
      const nextStart = nextRaw && typeof nextRaw.start === "number" && Number.isFinite(nextRaw.start)
        ? nextRaw.start
        : null;
      if (nextStart !== null && nextStart > start) {
        // A word's end never reaches into the next word. The engine
        // sometimes stretches an end across a following pause all
        // the way to the next word's start; when the start-to-start
        // span is a long pause and the end covers most of it, end
        // the word at the span's midpoint rather than over silence.
        if (end > nextStart) end = nextStart;
        const span = nextStart - start;
        if (span > 0.8 && end - start > span / 2) end = start + span / 2;
      }
      if (end < start) end = start;
      prevEnd = end;
      return { ...w, start, end };
    });
  }
  if (Array.isArray(raw.segments)) {
    raw.segments = raw.segments.map((s) => {
      let start = typeof s?.start === "number" && Number.isFinite(s.start) ? s.start : 0;
      let end = typeof s?.end === "number" && Number.isFinite(s.end) ? s.end : (duration ?? start);
      if (end < start) end = start;
      if (duration !== null && end > duration) end = duration;
      return { ...s, start, end };
    });
  }
  return raw;
}

async function transcribeWithGemini(audioPath, fileName, language) {
  const bytes = await readFile(audioPath);
  let audioPart;
  let uploadedName = null;
  if (bytes.length <= INLINE_AUDIO_LIMIT) {
    audioPart = { type: "audio", mime_type: "audio/wav", data: bytes.toString("base64") };
  } else {
    const file = await uploadToGeminiFiles(bytes, fileName);
    uploadedName = file.name;
    audioPart = { type: "audio", mime_type: "audio/wav", uri: file.uri };
  }
  try {
    const { text, language: detected, words } = await geminiTranscribe(audioPart);
    if (words.length === 0 && !text) {
      throw new Error("Transcription engine returned an unparseable transcript");
    }
    const raw = sanitizeRawTranscript(
      { language: detected, text, words },
      wavDurationSeconds(bytes),
    );
    raw.segments = synthesizeSegments(raw.words ?? []);
    return raw;
  } finally {
    if (uploadedName) {
      await fetch(`${ENGINE_BASE}/${uploadedName}`, {
        method: "DELETE",
        headers: { "x-goog-api-key": ENGINE_KEY },
      }).catch(() => {});
    }
  }
}

async function processJob(job) {
  const dir = `${JOB_DIR}/${job.id}`;
  try {
    await mkdir(dir, { recursive: true });
    job.state = "transcribing";
    const sourcePath = job.sourcePath;
    // Normalize to 16 kHz mono WAV: footage containers become plain
    // audio, and the engine gets the format it handles best.
    const audioPath = `${dir}/audio.wav`;
    await run(
      "ffmpeg",
      ["-y", "-v", "error", ...inputOptions, "-i", sourcePath, "-vn", "-ar", "16000", "-ac", "1", audioPath],
      JOB_TIMEOUT_MS,
    );
    await stat(audioPath);
    const raw = await transcribeWithGemini(audioPath, "audio.wav", job.language);
    job.transcript = mapTranscriptResponse(raw, job);
    job.state = "done";
  } catch (err) {
    job.state = "error";
    job.error = err instanceof Error ? err.message : String(err);
    console.error(`job ${job.id} failed:`, job.error);
  } finally {
    await rm(job.sourcePath, { force: true }).catch(() => {});
    await rm(dir, { recursive: true, force: true }).catch(() => {});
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

// Sweep finished job records after 2 hours (transcripts are stored
// back onto the project by the caller long before that).
setInterval(() => {
  const cutoff = Date.now() - 2 * 3600_000;
  for (const [id, job] of jobs) {
    if ((job.state === "done" || job.state === "error") && job.createdAt < cutoff) jobs.delete(id);
  }
}, 600_000).unref();

const server = createServer(async (req, res) => {
  let upload;
  const reservation = Symbol();
  res.setHeader("Cache-Control", "private, no-store");
  try {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders(req));
      res.end();
      return;
    }

    const owner = url.pathname === "/health" ? null : await account(req, "asr");
    if (url.pathname !== "/health" && !owner) {
      return sendJson(req, res, 401, { error: "authorized account required" });
    }

    if (req.method === "POST" && url.pathname === "/jobs") {
      const body = uploadMetadata(req.headers);
      if (!body) return sendJson(req, res, 400, { error: "binary upload required" });
      const clipId = typeof body?.clipId === "string" ? body.clipId : "";
      const contentHash = typeof body?.contentHash === "string" ? body.contentHash : "";
      if (!clipId || !contentHash) {
        return sendJson(req, res, 400, { error: "clipId and contentHash are required" });
      }
      if (full(jobs, owner)) return sendJson(req, res, 429, { error: "job limit reached" });
      jobs.set(reservation, { owner, state: "uploading" });
      upload = await receive(req, JOB_DIR, MAX_CLIP_BYTES);
      if (!upload.hash) return sendJson(req, res, 400, { error: "empty clip" });
      const hash = upload.hash;
      // Bind the declared content hash to the actual uploaded bytes, so a
      // caller cannot claim another clip's hash without holding its bytes
      // (Studio #617). Clip entitlement itself is enforced by the
      // uploader-scoped dedupe and owner-scoped polling below.
      if (hash !== contentHash) {
        return sendJson(req, res, 400, { error: "clip SHA-256 mismatch" });
      }
      // Idempotent queueing: an identical in-flight job is returned,
      // never duplicated. A ready result is the caller's to store; a
      // changed clip arrives with a different contentHash and queues.
      for (const existing of jobs.values()) {
        if (
          owns(existing, owner) && existing.hash === hash && existing.language === body.language &&
          existing.clipId === clipId &&
          existing.contentHash === contentHash &&
          (existing.state === "queued" || existing.state === "transcribing")
        ) {
          return sendJson(req, res, 202, { jobId: existing.id });
        }
      }
      const job = {
        owner,
        id: randomUUID(),
        clipId,
        contentHash,
        sourcePath: upload.path,
        hash,
        language: typeof body.language === "string" ? body.language : undefined,
        state: "queued",
        error: null,
        transcript: null,
        createdAt: Date.now(),
      };
      upload = null;
      jobs.set(job.id, job);
      queue.push(job);
      void pump();
      return sendJson(req, res, 202, { jobId: job.id });
    }

    const jobMatch = url.pathname.match(/^\/jobs\/([\w-]+)$/);
    if (req.method === "GET" && jobMatch) {
      const job = jobs.get(jobMatch[1]);
      if (!owns(job, owner)) return sendJson(req, res, 404, { error: "no such job" });
      return sendJson(req, res, 200, {
        jobId: job.id,
        state: job.state,
        error: job.error,
        transcript: job.state === "done" ? job.transcript : null,
      });
    }

    if (req.method === "GET" && url.pathname === "/health") {
      return sendJson(req, res, 200, { ok: true, queued: queue.length, running });
    }
    return sendJson(req, res, 404, { error: "not found" });
  } catch (err) {
    return sendJson(req, res, 500, { error: err instanceof Error ? err.message : "internal error" });
  } finally {
    jobs.delete(reservation);
    if (upload) await rm(upload.path, { force: true }).catch(() => {});
  }
});

await mkdir(JOB_DIR, { recursive: true });
server.listen(PORT, "127.0.0.1", () => {
  console.log(`finch-asr listening on 127.0.0.1:${PORT} (engine: ${ENGINE_ID}, model: ${ENGINE_MODEL})`);
});
