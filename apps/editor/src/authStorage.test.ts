import { describe, it, expect, beforeEach } from "vitest";
import {
  createStudioAuthStorage,
  isProductionFinchHost,
  type CookieEnv,
} from "./authStorage";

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
  let prodEnv: ReturnType<typeof createMockEnv>;

  beforeEach(() => {
    prodEnv = createMockEnv("studio.finchlearn.com");
  });

  it("restores a shared cookie session on production host and ignores stale localStorage", () => {
    const sharedSession = JSON.stringify({ access_token: "shared-tok", user: { id: "u1" } });
    const staleLocal = JSON.stringify({ access_token: "stale-local", user: { id: "u-old" } });
    prodEnv.localMap.set(KEY, staleLocal);
    prodEnv.cookies.set(KEY, encodeURIComponent(sharedSession));

    const storage = createStudioAuthStorage(prodEnv);
    expect(storage.getItem(KEY)).toBe(sharedSession);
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

    expect(prodEnv.cookies.has(KEY)).toBe(true);
    expect(prodEnv.cookies.has(`${KEY}.1`)).toBe(true);
    expect(prodEnv.setCalls.every((c) => c.includes("Domain=.finchlearn.com"))).toBe(true);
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

    expect(prodEnv.cookies.has(KEY)).toBe(true);
    expect(prodEnv.cookies.has(`${KEY}.1`)).toBe(true);

    storage.removeItem(KEY);

    expect(prodEnv.cookies.has(KEY)).toBe(false);
    expect(prodEnv.cookies.has(`${KEY}.1`)).toBe(false);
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
