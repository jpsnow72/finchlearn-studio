import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { pipeline } from "node:stream/promises";

// Exclude playlist and concatenation demuxers that can reference other files.
export const inputOptions = [
  "-protocol_whitelist", "file",
  "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,flv,ogg,wav,flac,aac,mp3,aiff,opus,gif,png_pipe,jpeg_pipe,webp_pipe,bmp_pipe",
];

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
  return total >= 16 || personal >= 2;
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

// Stream originals to a private file. Queues retain only the path.
export async function receive(req, dir, limit) {
  const path = dir + "/upload-" + randomUUID();
  const hash = createHash("sha256");
  let size = 0;
  try {
    await pipeline(req, async function* (chunks) {
      for await (const chunk of chunks) {
        size += chunk.length;
        if (size > limit) throw new Error("upload too large");
        hash.update(chunk);
        yield chunk;
      }
    }, createWriteStream(path, { flags: "wx", mode: 0o600 }));
    return { path, hash: size ? hash.digest("hex") : null };
  } catch (error) {
    await rm(path, { force: true });
    throw error;
  }
}
