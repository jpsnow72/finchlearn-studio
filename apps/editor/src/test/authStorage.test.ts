import { describe, it, expect, beforeEach } from "vitest";
import {
  createStudioAuthStorage,
  isProductionFinchHost,
  type CookieEnv,
} from "../authStorage";

function createMockEnv(hostname: string): CookieEnv & {
  cookies: Map<string, string>;
  setCalls: string[];
  localMap: Map<string, string>;
} {
  const cookies = new Map<string, string>();
  const setCalls: string[] = [];
  const localMap = new Map<string, string>();

  return {
    hostname,
    cookies,
    setCalls,
    localMap,
    getCookie() {
      return Array.from(cookies.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join("; ");
    },
    setCookie(cookieString: string) {
      setCalls.push(cookieString);
      const [firstPart] = cookieString.split(";");
      const eq = firstPart.indexOf("=");
      if (eq === -1) return;
      const name = firstPart.slice(0, eq).trim();
      const val = firstPart.slice(eq + 1).trim();
      if (cookieString.includes("Max-Age=0")) {
        cookies.delete(name);
      } else {
        cookies.set(name, val);
      }
    },
    localStorage: {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        localMap.set(k, v);
      },
      removeItem: (k: string) => {
        localMap.delete(k);
      },
    },
  };
}

describe("isProductionFinchHost", () => {
  it("accepts finchlearn.com and production subdomains", () => {
    expect(isProductionFinchHost("finchlearn.com")).toBe(true);
    expect(isProductionFinchHost("studio.finchlearn.com")).toBe(true);
    expect(isProductionFinchHost("www.finchlearn.com")).toBe(true);
    expect(isProductionFinchHost("app.finchlearn.com")).toBe(true);
  });

  it("rejects dev, qa, localhost, and non-finchlearn hosts", () => {
    expect(isProductionFinchHost("dev.finchlearn.com")).toBe(false);
    expect(isProductionFinchHost("qa.finchlearn.com")).toBe(false);
    expect(isProductionFinchHost("dev-studio.finchlearn.com")).toBe(false);
    expect(isProductionFinchHost("qa-studio.finchlearn.com")).toBe(false);
    expect(isProductionFinchHost("localhost.finchlearn.com")).toBe(false);
    expect(isProductionFinchHost("localhost")).toBe(false);
    expect(isProductionFinchHost("127.0.0.1")).toBe(false);
    expect(isProductionFinchHost("finchlearn-studio.pages.dev")).toBe(false);
    expect(isProductionFinchHost("")).toBe(false);
  });
});

describe("createStudioAuthStorage", () => {
  const KEY = "sb-proj123-auth-token";
  const HOST_KEY = "__Host-" + KEY;
  let prodEnv: ReturnType<typeof createMockEnv>;

  beforeEach(() => {
    prodEnv = createMockEnv("studio.finchlearn.com");
  });

  it("restores a host cookie session on production host and ignores stale localStorage", () => {
    const sharedSession = JSON.stringify({ access_token: "shared-tok", user: { id: "u1" } });
    const staleLocal = JSON.stringify({ access_token: "stale-local", user: { id: "u-old" } });
    prodEnv.localMap.set(KEY, staleLocal);
    prodEnv.cookies.set(HOST_KEY, encodeURIComponent(sharedSession));

    const storage = createStudioAuthStorage(prodEnv);
    expect(storage.getItem(KEY)).toBe(sharedSession);
  });

  it.each(["read", "sign-in", "sign-out"])("expires only legacy chunks on devstudio %s", (action) => {
    const env = createMockEnv("devstudio.finchlearn.com");
    expect(isProductionFinchHost(env.hostname)).toBe(false);
    env.cookies.set(KEY, "legacy");
    env.cookies.set(KEY + ".4", "chunk");
    env.cookies.set(KEY + ".other", "keep");
    env.cookies.set(HOST_KEY, "keep");
    env.localMap.set(KEY, "dev");
    const storage = createStudioAuthStorage(env);

    if (action === "read") expect(storage.getItem(KEY)).toBe("dev");
    if (action === "sign-in") storage.setItem(KEY, "new");
    if (action === "sign-out") storage.removeItem(KEY);

    expect(env.localMap.get(KEY)).toBe(action === "sign-out" ? undefined : action === "sign-in" ? "new" : "dev");
    expect([...env.cookies.keys()]).toEqual([KEY + ".other", HOST_KEY]);
    expect(env.setCalls).toHaveLength(2);
    expect(env.setCalls.every(c => c.includes("Domain=.finchlearn.com; Path=/; Max-Age=0"))).toBe(true);
  });

  it.each(["read", "sign-in", "sign-out"])("expires sparse legacy chunks on %s", (action) => {
    const storage = createStudioAuthStorage(prodEnv);
    prodEnv.cookies.set(KEY, "legacy");
    prodEnv.cookies.set(KEY + ".4", "chunk");
    prodEnv.cookies.set(KEY + ".other", "keep");
    if (action === "read") expect(storage.getItem(KEY)).toBeNull();
    if (action === "sign-in") storage.setItem(KEY, "new");
    if (action === "sign-out") storage.removeItem(KEY);
    expect([...prodEnv.cookies.keys()].filter(k => k.startsWith(KEY))).toEqual([KEY + ".other"]);
    const shared = prodEnv.setCalls.filter(c => c.includes("Domain=.finchlearn.com"));
    expect(shared).toHaveLength(2);
    expect(shared.every(c => c.includes("=; Domain=") && c.includes("Max-Age=0"))).toBe(true);
  });

  it("returns null on production host when cookie is absent", () => {
    prodEnv.localMap.set(KEY, JSON.stringify({ access_token: "stale-local" }));
    const storage = createStudioAuthStorage(prodEnv);
    expect(storage.getItem(KEY)).toBeNull();
  });

  it("chunks values over 3,800 chars on write and reassembles them on read", () => {
    const largeToken = "a".repeat(5200);
    const sessionJson = JSON.stringify({ access_token: largeToken, refresh_token: "r".repeat(200) });

    const storage = createStudioAuthStorage(prodEnv);
    storage.setItem(KEY, sessionJson);

    expect(prodEnv.cookies.has(HOST_KEY)).toBe(true);
    expect(prodEnv.cookies.has(`${HOST_KEY}.1`)).toBe(true);
    expect(prodEnv.setCalls.every((c) => !c.includes("Domain="))).toBe(true);
    expect(prodEnv.setCalls.every((c) => c.includes("Path=/"))).toBe(true);
    expect(prodEnv.setCalls.every((c) => c.includes("SameSite=Lax"))).toBe(true);
    expect(prodEnv.setCalls.every((c) => c.includes("Secure"))).toBe(true);
    expect(prodEnv.setCalls.every((c) => !c.includes("HttpOnly"))).toBe(true);

    expect(storage.getItem(KEY)).toBe(sessionJson);
  });

  it("clears all cookie chunks and localStorage residue on removeItem (sign-out)", () => {
    const largeSession = JSON.stringify({ access_token: "b".repeat(5200) });
    const storage = createStudioAuthStorage(prodEnv);
    storage.setItem(KEY, largeSession);
    prodEnv.localMap.set(KEY, "stale-residue");

    expect(prodEnv.cookies.has(HOST_KEY)).toBe(true);
    expect(prodEnv.cookies.has(`${HOST_KEY}.1`)).toBe(true);

    storage.removeItem(KEY);

    expect(prodEnv.cookies.has(HOST_KEY)).toBe(false);
    expect(prodEnv.cookies.has(`${HOST_KEY}.1`)).toBe(false);
    expect(prodEnv.localMap.has(KEY)).toBe(false);
  });

  it("delegates to localStorage unchanged on non-production hosts", () => {
    const devEnv = createMockEnv("localhost");
    const storage = createStudioAuthStorage(devEnv);

    storage.setItem(KEY, "local-session");
    expect(devEnv.setCalls).toHaveLength(0);
    expect(devEnv.localMap.get(KEY)).toBe("local-session");
    expect(storage.getItem(KEY)).toBe("local-session");

    storage.removeItem(KEY);
    expect(devEnv.localMap.has(KEY)).toBe(false);
    expect(devEnv.setCalls).toHaveLength(0);
  });
});
