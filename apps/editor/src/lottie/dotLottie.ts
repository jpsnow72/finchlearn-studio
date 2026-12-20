/**
 * dotLottie: reading .lottie files (issue #97, #100).
 *
 * A .lottie file is a zip holding a manifest.json, one JSON per
 * animation under a/, and theme files under t/. This module reads the
 * container with a small central directory parser and inflates deflate
 * entries through DecompressionStream, which ships in the browsers the
 * editor targets, so no zip dependency is added. The inflate step is
 * injectable so tests can drive the same parser with Node's zlib.
 *
 * Extraction picks the manifest's initial animation, which is the
 * animation the pack intends as the default playback.
 *
 * Resource bounds (Studio #620): input size, archive member count,
 * per-member expanded size and cumulative expanded bytes are all
 * capped, and the browser inflate enforces its cap while streaming
 * (cancelling the decompressor) instead of materialising the whole
 * expanded member first. Parsing stays on the main thread: with the
 * caps below the worst case is a bounded 32 MiB of JSON, and the
 * editor has no existing worker infra for this path, so a worker
 * offload is documented as future work rather than added here.
 */
import {
  parseLottieAnimationData,
  type LottieAnimationData,
} from "./lottieCore";

/** Largest .lottie / .json file the editor will read into memory. */
export const MAX_LOTTIE_INPUT_BYTES = 32 * 1024 * 1024;
/** Largest single expanded archive member (the animation JSON). */
export const MAX_LOTTIE_MEMBER_BYTES = 16 * 1024 * 1024;
/** Cumulative expanded bytes across manifest, animation and themes. */
export const MAX_LOTTIE_EXPANDED_BYTES = 32 * 1024 * 1024;
export const MAX_LOTTIE_MEMBERS = 512;
const MAX_LOTTIE_MANIFEST_BYTES = 1024 * 1024;
const MAX_LOTTIE_THEME_BYTES = 1024 * 1024;
const MAX_LOTTIE_THEMES = 64;

function tooLarge(what: string, limitBytes: number): Error {
  const mb = Math.round(limitBytes / (1024 * 1024));
  return new Error(
    `That Lottie file is too large: ${what} exceeds the ${mb} MB import limit. ` +
      "Export a smaller animation or reduce embedded assets, then import again.",
  );
}

export interface DotLottieContents {
  animation: LottieAnimationData;
  animationId: string;
  /** Theme rule sets by theme id, when the file carries themes. */
  themes: Record<string, unknown>;
}

export type InflateFn = (data: Uint8Array, maxBytes: number) => Promise<Uint8Array>;

export async function browserInflate(data: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  const streamCtor = (globalThis as { DecompressionStream?: typeof DecompressionStream })
    .DecompressionStream;
  if (!streamCtor) {
    throw new Error(
      "This browser cannot open .lottie files (no DecompressionStream). Import the .json version instead.",
    );
  }
  // data is a subarray view into the archive's backing buffer. Pass the
  // view itself (not data.buffer) so the inflater sees exactly the
  // deflate member, never the whole .lottie file that happens to share
  // the same ArrayBuffer (Studio #620).
  const stream = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new streamCtor("deflate-raw"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw tooLarge("an expanded archive member", maxBytes);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

interface ZipEntry {
  name: string;
  method: number;
  compressed: Uint8Array;
  /** Declared uncompressed size from the central directory. */
  expandedSize: number;
}

/** Parse a zip's central directory into its entries (still compressed). */
export function parseZipEntries(bytes: Uint8Array): ZipEntry[] {
  if (bytes.length > MAX_LOTTIE_INPUT_BYTES) {
    throw tooLarge("the file", MAX_LOTTIE_INPUT_BYTES);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (off: number) => view.getUint16(off, true);
  const u32 = (off: number) => view.getUint32(off, true);
  // End of central directory: scan back from the end for its signature.
  let eocd = -1;
  const scanStart = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= scanStart; i--) {
    if (u32(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("That file is not a .lottie zip archive.");
  const count = u16(eocd + 10);
  if (count > MAX_LOTTIE_MEMBERS) {
    throw new Error(
      `That Lottie file is too large: it contains ${count} archive members, ` +
        `over the ${MAX_LOTTIE_MEMBERS} member import limit.`,
    );
  }
  let off = u32(eocd + 16);
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (off + 46 > bytes.length || u32(off) !== 0x02014b50) break;
    const method = u16(off + 10);
    const compressedSize = u32(off + 20);
    const expandedSize = u32(off + 24);
    const nameLen = u16(off + 28);
    const extraLen = u16(off + 30);
    const commentLen = u16(off + 32);
    const localOff = u32(off + 42);
    if (off + 46 + nameLen > bytes.length) break;
    const name = decoder.decode(bytes.subarray(off + 46, off + 46 + nameLen));
    if (localOff + 30 <= bytes.length && u32(localOff) === 0x04034b50) {
      const localNameLen = u16(localOff + 26);
      const localExtraLen = u16(localOff + 28);
      const dataStart = localOff + 30 + localNameLen + localExtraLen;
      if (dataStart + compressedSize <= bytes.length) {
        entries.push({
          name,
          method,
          expandedSize,
          compressed: bytes.subarray(dataStart, dataStart + compressedSize),
        });
      }
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

interface ExpandBudget {
  remaining: number;
}

async function entryText(
  entry: ZipEntry,
  inflate: InflateFn,
  memberLimit: number,
  budget: ExpandBudget,
): Promise<string> {
  const limit = Math.min(memberLimit, budget.remaining);
  // Declared size first: a zip bomb usually declares its expansion.
  // The streaming inflate cap and the post-check below cover archives
  // that lie in the central directory.
  if (entry.expandedSize > limit) {
    throw tooLarge(`archive member ${entry.name}`, limit);
  }
  let data: Uint8Array;
  if (entry.method === 0) {
    if (entry.compressed.byteLength > limit) {
      throw tooLarge(`archive member ${entry.name}`, limit);
    }
    data = entry.compressed;
  } else if (entry.method === 8) {
    data = await inflate(entry.compressed, limit);
  } else {
    throw new Error(`Unsupported compression in .lottie file (method ${entry.method}).`);
  }
  if (data.byteLength > limit) {
    throw tooLarge(`archive member ${entry.name}`, limit);
  }
  budget.remaining -= data.byteLength;
  return new TextDecoder().decode(data);
}

/** Extract the initial animation and themes from .lottie bytes. */
export async function extractDotLottie(
  bytes: Uint8Array,
  inflate: InflateFn = browserInflate,
): Promise<DotLottieContents> {
  const entries = parseZipEntries(bytes);
  const budget: ExpandBudget = { remaining: MAX_LOTTIE_EXPANDED_BYTES };
  const byName = new Map(entries.map((e) => [e.name, e]));
  const manifestEntry = byName.get("manifest.json");
  if (!manifestEntry) throw new Error("That .lottie file has no manifest.json.");
  const manifest = JSON.parse(
    await entryText(manifestEntry, inflate, MAX_LOTTIE_MANIFEST_BYTES, budget),
  ) as {
    initial?: { animation?: string };
    animations?: { id?: string }[];
  };
  const animationId =
    manifest.initial?.animation ?? manifest.animations?.[0]?.id ?? undefined;
  if (!animationId) throw new Error("That .lottie file lists no animations.");
  const animEntry =
    byName.get(`a/${animationId}.json`) ??
    entries.find((e) => e.name.startsWith("a/") && e.name.endsWith(".json"));
  if (!animEntry) throw new Error(`That .lottie file is missing its animation data (${animationId}).`);
  const animation = parseLottieAnimationData(
    JSON.parse(await entryText(animEntry, inflate, MAX_LOTTIE_MEMBER_BYTES, budget)),
  );
  const themes: Record<string, unknown> = {};
  let themeCount = 0;
  for (const entry of entries) {
    if (entry.name.startsWith("t/") && entry.name.endsWith(".json")) {
      if (++themeCount > MAX_LOTTIE_THEMES) break;
      try {
        themes[entry.name.slice(2, -5)] = JSON.parse(
          await entryText(entry, inflate, MAX_LOTTIE_THEME_BYTES, budget),
        );
      } catch (err) {
        // A size-limit failure is a hard stop, not a broken theme: the
        // cumulative budget is exhausted either way.
        if (err instanceof Error && err.message.includes("too large")) throw err;
        // A broken theme file does not block the animation itself.
      }
    }
  }
  return { animation, animationId, themes };
}

/** True when bytes start with the zip local header signature. */
export function isZipBytes(bytes: Uint8Array): boolean {
  return bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

/**
 * Load a Lottie animation from raw file bytes: a .lottie container or
 * a plain .json animation document.
 */
export async function loadLottieFromBytes(
  bytes: Uint8Array,
  inflate: InflateFn = browserInflate,
): Promise<LottieAnimationData> {
  if (bytes.length > MAX_LOTTIE_INPUT_BYTES) {
    throw tooLarge("the file", MAX_LOTTIE_INPUT_BYTES);
  }
  if (isZipBytes(bytes)) {
    const { animation } = await extractDotLottie(bytes, inflate);
    return animation;
  }
  if (bytes.length > MAX_LOTTIE_MEMBER_BYTES) {
    throw tooLarge("the animation JSON", MAX_LOTTIE_MEMBER_BYTES);
  }
  const text = new TextDecoder().decode(bytes);
  return parseLottieAnimationData(JSON.parse(text));
}

/** Load a Lottie animation from a JSON text (the .json import path). */
export function loadLottieFromJsonText(text: string): LottieAnimationData {
  if (text.length > MAX_LOTTIE_MEMBER_BYTES) {
    throw tooLarge("the animation JSON", MAX_LOTTIE_MEMBER_BYTES);
  }
  return parseLottieAnimationData(JSON.parse(text));
}

const loadCache = new Map<string, Promise<LottieAnimationData>>();
const MAX_CACHED_SOURCES = 64;

/** Read a fetch response body under a hard byte cap (Studio #620). */
export async function readBoundedLottieBytes(
  res: {
    headers: { get(name: string): string | null };
    body: ReadableStream<Uint8Array> | null;
    arrayBuffer: () => Promise<ArrayBuffer>;
  },
  limit: number,
): Promise<Uint8Array> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) {
    throw tooLarge("the file", limit);
  }
  if (!res.body) {
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > limit) throw tooLarge("the file", limit);
    return bytes;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      throw tooLarge("the file", limit);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Resolve an animation from a source locator: an http(s) or relative
 * URL (a .lottie or .json file), or a data URI carrying either form.
 * Results are cached by locator, so preview and export share one load.
 */
export function loadLottieFromSource(source: string): Promise<LottieAnimationData> {
  const cached = loadCache.get(source);
  if (cached) return cached;
  const promise = (async () => {
    if (source.startsWith("data:")) {
      const comma = source.indexOf(",");
      const meta = source.slice(0, comma);
      const payload = source.slice(comma + 1);
      if (meta.includes(";base64")) {
        // Reject before atob materialises the decoded bytes.
        if (payload.length > Math.ceil(MAX_LOTTIE_INPUT_BYTES / 3) * 4) {
          throw tooLarge("the file", MAX_LOTTIE_INPUT_BYTES);
        }
        const binary = atob(payload);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return loadLottieFromBytes(bytes);
      }
      if (payload.length > MAX_LOTTIE_MEMBER_BYTES) {
        throw tooLarge("the animation JSON", MAX_LOTTIE_MEMBER_BYTES);
      }
      return loadLottieFromJsonText(decodeURIComponent(payload));
    }
    const res = await fetch(source);
    if (!res.ok) throw new Error(`Could not load the Lottie file (${res.status}).`);
    return loadLottieFromBytes(await readBoundedLottieBytes(res, MAX_LOTTIE_INPUT_BYTES));
  })();
  if (loadCache.size >= MAX_CACHED_SOURCES) {
    const oldest = loadCache.keys().next().value;
    if (oldest !== undefined) loadCache.delete(oldest);
  }
  loadCache.set(source, promise);
  promise.catch(() => loadCache.delete(source));
  return promise;
}
