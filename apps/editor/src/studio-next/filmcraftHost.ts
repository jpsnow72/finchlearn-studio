/**
 * filmcraftHost.ts: the host half of the FilmCraft bridge for the
 * studio-next workspace (issue #526).
 *
 * FilmCraft (open-course-format #2066, packages/filmcraft-core) runs
 * as a WASM build inside a cross-origin iframe. Its bridge contract
 * (apps/filmcraft-web/src/host.rs in the fork, plus ORIGIN-FIX.md):
 *
 *   - the frame URL carries ?host=parent&hostOrigin=<host origin>;
 *   - the frame posts filmcraft:ready, filmcraft:save,
 *     filmcraft:dirty and filmcraft:failed to the host;
 *   - the host opens a file with filmcraft:open { name, bytes } and
 *     posts only to the frame origin, never to "*";
 *   - the host accepts a message only when event.origin is the frame
 *     origin and event.source is the iframe window.
 *
 * The origin fix in the fork trusts a hostOrigin only when it is the
 * frame origin itself or is on the FinchLearn allowlist. This module
 * mirrors that allowlist on the host side so a bad frame base or a
 * bad host origin fails closed before any iframe is rendered.
 *
 * On top of the fork contract, the studio-next host adds three
 * host-to-frame messages for the shared library (the frame treats
 * unknown filmcraft: messages as no-ops until the fork learns them,
 * and the host state below does not depend on a reply):
 *   - filmcraft:library-pick { requestId }: ask the frame to surface
 *     its library pick flow; the host opens its rail picker and
 *     answers with filmcraft:insert.
 *   - filmcraft:insert { asset }: insert a shared library asset the
 *     user picked or dropped on the timeline.
 *   - filmcraft:focus-escape: never sent; focus escape is host side
 *     (F6 in FilmCraftStudioFrame moves focus out of the iframe).
 */

export const FILMCRAFT_MESSAGE_PREFIX = "filmcraft:";

/** Host origins the FilmCraft frame trusts (mirrors ORIGIN-FIX.md). */
export const FILMCRAFT_HOST_ORIGIN_ALLOWLIST: readonly string[] = [
  "https://finchlearn.com",
  "https://www.finchlearn.com",
  "https://dev.finchlearn.com",
  "https://studio.finchlearn.com",
  "https://devstudio.finchlearn.com",
];

/** Default location of the hosted FinchVideo WASM build. The build is
 * served from its own origin so the document can run cross-origin
 * isolated (COOP/COEP); the path is build config, not a secret. */
export const DEFAULT_FILMCRAFT_FRAME_BASE =
  ((import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_FILMCRAFT_FRAME_URL as string | undefined) ??
  "https://finchvideo.finchlearn.com/";

/** Parse a bare http(s) origin, rejecting paths, userinfo and other
 * schemes exactly like the fork origin module does. */
export function parseBareOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    if (url.pathname !== "/" && url.pathname !== "") return null;
    if (url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function isLocalhostOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  } catch {
    return false;
  }
}

/** A host origin is trusted when it is allowlisted or a localhost
 * origin on any port (local development and the host test). */
export function isTrustedHostOrigin(origin: string): boolean {
  const parsed = parseBareOrigin(origin);
  if (!parsed) return false;
  return FILMCRAFT_HOST_ORIGIN_ALLOWLIST.includes(parsed) || isLocalhostOrigin(parsed);
}

/**
 * Build the hosted frame URL: ?host=parent&hostOrigin=<host origin>.
 * Returns null when either origin fails the policy, so callers fail
 * closed instead of framing an untrusted bridge.
 */
export function buildFilmCraftFrameUrl(
  frameBase: string,
  hostOrigin: string,
): string | null {
  const frameOrigin = parseBareOrigin(frameBase);
  const trustedHost = parseBareOrigin(hostOrigin);
  if (!frameOrigin || !trustedHost) return null;
  if (frameOrigin !== trustedHost && !isTrustedHostOrigin(trustedHost)) return null;
  try {
    const url = new URL(frameBase);
    url.searchParams.set("host", "parent");
    url.searchParams.set("hostOrigin", trustedHost);
    return url.toString();
  } catch {
    return null;
  }
}

export type FilmCraftFrameMessageKind =
  | "ready"
  | "save"
  | "dirty"
  | "failed"
  | "library-pick";

export interface FilmCraftSaveMessage {
  kind: "save";
  name: string;
  saveAs: boolean;
  bytes?: ArrayBuffer | Uint8Array;
}

export type FilmCraftFrameMessage =
  | { kind: "ready"; version?: string; file?: boolean }
  | FilmCraftSaveMessage
  | { kind: "dirty"; dirty: boolean }
  | { kind: "failed"; error: string }
  | { kind: "library-pick"; requestId?: string };

/**
 * Validate one incoming message event against the bridge policy:
 * origin must equal the frame origin, source must be the iframe
 * window, and the payload must be a filmcraft: message. Returns the
 * parsed message, or null when the event is not for this bridge.
 */
export function parseFilmCraftMessage(
  event: { origin: string; source: unknown; data: unknown },
  frameOrigin: string,
  frameWindow: unknown,
): FilmCraftFrameMessage | null {
  const expected = parseBareOrigin(frameOrigin);
  if (!expected || event.origin !== expected) return null;
  if (!frameWindow || event.source !== frameWindow) return null;
  const data = event.data as Record<string, unknown> | null;
  if (!data || typeof data !== "object") return null;
  const type = typeof data.type === "string" ? data.type : "";
  if (!type.startsWith(FILMCRAFT_MESSAGE_PREFIX)) return null;
  const kind = type.slice(FILMCRAFT_MESSAGE_PREFIX.length);
  switch (kind) {
    case "ready":
      return {
        kind: "ready",
        ...(typeof data.version === "string" ? { version: data.version } : {}),
        ...(typeof data.file === "boolean" ? { file: data.file } : {}),
      };
    case "save": {
      if (typeof data.name !== "string" || data.name.length === 0) return null;
      const bytes =
        data.bytes instanceof ArrayBuffer
          ? data.bytes
          : data.bytes instanceof Uint8Array
            ? data.bytes
            : undefined;
      return {
        kind: "save",
        name: data.name,
        saveAs: data.saveAs === true,
        ...(bytes ? { bytes } : {}),
      };
    }
    case "dirty":
      return { kind: "dirty", dirty: data.dirty === true };
    case "failed":
      return {
        kind: "failed",
        error: typeof data.error === "string" ? data.error : "FinchVideo failed to start.",
      };
    case "library-pick":
      return {
        kind: "library-pick",
        ...(typeof data.requestId === "string" ? { requestId: data.requestId } : {}),
      };
    default:
      return null;
  }
}

export interface SharedLibraryInsert {
  assetId: string;
  name: string;
  kind: "video" | "audio" | "image";
  url?: string;
  durationMs?: number;
}

export interface FilmCraftBridge {
  /** Send a file to the frame (a .fcproj opens as the project; any
   * other file imports like a dropped one). */
  openFile(name: string, bytes: ArrayBuffer | Uint8Array): void;
  /** Ask the frame to surface its library pick flow. */
  requestLibraryPick(requestId: string): void;
  /** Insert a shared library asset into the hosted timeline. */
  insertAsset(asset: SharedLibraryInsert): void;
  /** Notify the hosted runtime of Simple vs Advanced presentation mode
   * (core fork handling tracked on open-course-format #2107). */
  setMode(mode: "simple" | "advanced"): void;
  /** Forward an Advanced NLE command to the hosted runtime (tracked on
   * open-course-format #2107; unknown messages are safe no-ops in #2066). */
  sendCommand(command: string, payload?: Record<string, unknown>): void;
  disconnect(): void;
}

/**
 * Connect the host bridge to one iframe. Mirrors the reference host
 * implementation in the fork (host-test/host-bridge.js): messages are
 * accepted only from the frame origin and window, and posts go only
 * to the frame origin.
 */
export function connectFilmCraftBridge(
  iframe: { contentWindow: unknown },
  frameOrigin: string,
  handlers: {
    onMessage?: (message: FilmCraftFrameMessage) => void;
    target?: Pick<EventTarget, "addEventListener" | "removeEventListener">;
  } = {},
): FilmCraftBridge | null {
  const expected = parseBareOrigin(frameOrigin);
  if (!expected || !iframe.contentWindow) return null;
  const target = handlers.target ?? window;
  const onEvent = (event: Event) => {
    const messageEvent = event as MessageEvent;
    const parsed = parseFilmCraftMessage(
      { origin: messageEvent.origin, source: messageEvent.source, data: messageEvent.data },
      expected,
      iframe.contentWindow,
    );
    if (parsed) handlers.onMessage?.(parsed);
  };
  target.addEventListener("message", onEvent);
  const post = (message: Record<string, unknown>, transfer?: Transferable[]) => {
    const win = iframe.contentWindow as Window | null;
    if (!win) return;
    if (transfer && transfer.length > 0) win.postMessage(message, expected, transfer);
    else win.postMessage(message, expected);
  };
  return {
    openFile(name, bytes) {
      const buffer =
        bytes instanceof ArrayBuffer
          ? bytes
          : (bytes.buffer.slice(
              bytes.byteOffset,
              bytes.byteOffset + bytes.byteLength,
            ) as ArrayBuffer);
      post({ type: "filmcraft:open", name, bytes: buffer }, [buffer]);
    },
    requestLibraryPick(requestId) {
      post({ type: "filmcraft:library-pick", requestId });
    },
    insertAsset(asset) {
      post({ type: "filmcraft:insert", asset });
    },
    setMode(mode) {
      post({ type: "filmcraft:mode", mode });
    },
    sendCommand(command, payload = {}) {
      post({ type: "filmcraft:command", command, payload });
    },
    disconnect() {
      target.removeEventListener("message", onEvent);
    },
  };
}

/** Response headers the hosting route must send so the FilmCraft
 * document can run cross-origin isolated (SharedArrayBuffer and the
 * WASM threads build). Kept as data so the deploy config and the
 * tests read the same values. */
export const FILMCRAFT_ISOLATION_HEADERS: Record<string, string> = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "cross-origin",
};
