// Studio production sessions use Secure, host-only cookies. Other hosts use localStorage.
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
const COOKIE_MAX_AGE_SECONDS = 31536000; // 1 year

export function isProductionFinchHost(hostname: string): boolean {
  return ["finchlearn.com", "studio.finchlearn.com", "www.finchlearn.com", "app.finchlearn.com"]
    .includes(hostname.trim().toLowerCase());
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

// Only expire the exact key and numeric chunks, including gaps after partial eviction.
function clearChunks(env: CookieEnv, key: string, legacy: boolean, keep = 0): void {
  const domain = legacy ? " Domain=.finchlearn.com;" : "";
  for (const name of parseCookies(env.getCookie()).keys()) {
    if (name !== key && !(name.startsWith(key + ".") && /^\d+$/.test(name.slice(key.length + 1)))) continue;
    const index = name === key ? 0 : Number(name.slice(key.length + 1));
    if (index >= keep) {
      env.setCookie(`${name}=;${domain} Path=/; Max-Age=0; SameSite=Lax; Secure`);
    }
  }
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
      clearChunks(env, key, true);
      key = "__Host-" + key;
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
      clearChunks(env, key, true);
      key = "__Host-" + key;
      const encoded = encodeURIComponent(value);
      const chunks = chunkEncodedValue(encoded, CHUNK_SIZE);
      const attrs = `Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}; SameSite=Lax; Secure`;

      chunks.forEach((chunk, idx) => {
        const name = idx === 0 ? key : `${key}.${idx}`;
        env.setCookie(`${name}=${chunk}; ${attrs}`);
      });

      clearChunks(env, key, false, chunks.length);
    },

    removeItem(key: string): void {
      if (isProductionFinchHost(env.hostname)) {
        clearChunks(env, key, true);
        clearChunks(env, "__Host-" + key, false);
      }
      env.localStorage?.removeItem(key);
    },
  };
}
