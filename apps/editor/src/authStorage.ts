/**
 * Shared .finchlearn.com cookie storage adapter for Supabase auth (Studio #67).
 *
 * Production hosts (finchlearn.com and non-dev/QA/localhost *.finchlearn.com)
 * persist the Supabase session JSON in a JS-readable cookie on .finchlearn.com
 * (chunked at 3,800 chars) so sign-in is shared across subdomains.
 * Non-production hosts delegate to localStorage unchanged.
 */

export interface AuthStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface CookieEnv {
  hostname: string;
  getCookie(): string;
  setCookie(cookieString: string): void;
  localStorage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
}

const CHUNK_SIZE = 3800;
const COOKIE_DOMAIN = ".finchlearn.com";
const COOKIE_MAX_AGE_SECONDS = 31536000; // 1 year

export function isProductionFinchHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  if (!lower) return false;
  if (lower === "finchlearn.com") return true;
  if (!lower.endsWith(".finchlearn.com")) return false;

  const sub = lower.slice(0, -".finchlearn.com".length);
  if (!sub) return false;
  const labels = sub.split(".");
  for (const label of labels) {
    if (
      label === "dev" ||
      label === "qa" ||
      label === "localhost" ||
      label.startsWith("dev-") ||
      label.startsWith("qa-")
    ) {
      return false;
    }
  }
  return true;
}

function parseCookies(cookieHeader: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!cookieHeader) return map;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (name) {
      map.set(name, val);
    }
  }
  return map;
}

function chunkEncodedValue(encoded: string, maxLen: number): string[] {
  if (encoded.length <= maxLen) return [encoded];
  const chunks: string[] = [];
  let offset = 0;
  while (offset < encoded.length) {
    let end = Math.min(offset + maxLen, encoded.length);
    // Avoid splitting a %XX percent-encoded sequence across chunks.
    if (end < encoded.length) {
      if (encoded[end - 1] === "%") {
        end -= 1;
      } else if (end - 2 >= offset && encoded[end - 2] === "%") {
        end -= 2;
      }
    }
    chunks.push(encoded.slice(offset, end));
    offset = end;
  }
  return chunks;
}

function clearCookieChunk(env: CookieEnv, name: string): void {
  env.setCookie(
    `${name}=; Domain=${COOKIE_DOMAIN}; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax; Secure`,
  );
}

function defaultEnv(): CookieEnv {
  const hasWindow = typeof window !== "undefined";
  const hasDocument = typeof document !== "undefined";
  return {
    hostname: hasWindow ? window.location.hostname : "",
    getCookie: () => (hasDocument ? document.cookie : ""),
    setCookie: (cookieString: string) => {
      if (hasDocument) {
        document.cookie = cookieString;
      }
    },
    localStorage: hasWindow ? window.localStorage : null,
  };
}

export function createStudioAuthStorage(env: CookieEnv = defaultEnv()): AuthStorage {
  return {
    getItem(key: string): string | null {
      if (!isProductionFinchHost(env.hostname)) {
        return env.localStorage?.getItem(key) ?? null;
      }
      const cookies = parseCookies(env.getCookie());
      const first = cookies.get(key);
      if (first === undefined) {
        return null;
      }
      let joined = first;
      let idx = 1;
      while (true) {
        const next = cookies.get(`${key}.${idx}`);
        if (next === undefined) break;
        joined += next;
        idx += 1;
      }
      try {
        return decodeURIComponent(joined);
      } catch {
        return joined;
      }
    },

    setItem(key: string, value: string): void {
      if (!isProductionFinchHost(env.hostname)) {
        env.localStorage?.setItem(key, value);
        return;
      }
      const encoded = encodeURIComponent(value);
      const chunks = chunkEncodedValue(encoded, CHUNK_SIZE);
      const attrs = `Domain=${COOKIE_DOMAIN}; Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}; SameSite=Lax; Secure`;

      chunks.forEach((chunk, idx) => {
        const name = idx === 0 ? key : `${key}.${idx}`;
        env.setCookie(`${name}=${chunk}; ${attrs}`);
      });

      // Clear any leftover higher-index chunks from a previous larger session.
      const existing = parseCookies(env.getCookie());
      let staleIdx = chunks.length;
      while (existing.has(`${key}.${staleIdx}`)) {
        clearCookieChunk(env, `${key}.${staleIdx}`);
        staleIdx += 1;
      }
    },

    removeItem(key: string): void {
      if (!isProductionFinchHost(env.hostname)) {
        env.localStorage?.removeItem(key);
        return;
      }
      const existing = parseCookies(env.getCookie());
      clearCookieChunk(env, key);
      let idx = 1;
      while (existing.has(`${key}.${idx}`)) {
        clearCookieChunk(env, `${key}.${idx}`);
        idx += 1;
      }
      // Clear any stale localStorage residue on production hosts.
      env.localStorage?.removeItem(key);
    },
  };
}
