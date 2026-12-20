// @vitest-environment jsdom
/**
 * Studio #618 regression: an IndexedDB fallback written after a stale
 * localStorage snapshot must not be hidden on reload. loadStudioNextProjectDurable
 * returns the newer of the two copies.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  loadStudioNextProjectDurable,
  serializeStudioNextProject,
} from "../studio-next/projectPersistence";
import { emptyNleState } from "../studio-next/nleState";

/** Minimal IndexedDB stub for the durable media store: get() resolves the
 * stored value through a queued onsuccess, mirroring the real transaction
 * lifecycle. */
function installFakeIndexedDb(values: Map<string, unknown>): void {
  const db = {
    close() {},
    objectStoreNames: { contains: () => true },
    transaction() {
      return {
        objectStore() {
          return {
            get: (key: string) => {
              const req: {
                result: unknown;
                onsuccess: (() => void) | null;
                onerror: (() => void) | null;
              } = { result: values.get(key), onsuccess: null, onerror: null };
              setTimeout(() => req.onsuccess?.(), 0);
              return req;
            },
          };
        },
      };
    },
  };
  (globalThis as Record<string, unknown>).indexedDB = {
    open() {
      const req: {
        result: unknown;
        onsuccess: (() => void) | null;
        onupgradeneeded: (() => void) | null;
        onerror: (() => void) | null;
      } = { result: db, onsuccess: null, onupgradeneeded: null, onerror: null };
      setTimeout(() => req.onsuccess?.(), 0);
      return req;
    },
  };
}

function envelopeFor(projectName: string, savedAt: string): Record<string, unknown> {
  const envelope = JSON.parse(
    serializeStudioNextProject({
      nleState: { ...emptyNleState(), projectName },
      mode: "simple",
      localAssets: [],
    }),
  ) as Record<string, unknown>;
  envelope.savedAt = savedAt;
  return envelope;
}

afterEach(() => {
  localStorage.clear();
  delete (globalThis as Record<string, unknown>).indexedDB;
});

describe("studio-next durable restore precedence (#618)", () => {
  it("prefers a newer IndexedDB copy over a stale localStorage snapshot", async () => {
    const key = "test.618.persist.v1";
    const values = new Map<string, unknown>();
    installFakeIndexedDb(values);

    localStorage.setItem(key, JSON.stringify(envelopeFor("Older local", "2026-01-01T00:00:00.000Z")));
    values.set(`project:${key}`, envelopeFor("Newer durable", "2026-01-02T00:00:00.000Z"));

    const loaded = await loadStudioNextProjectDurable(key);
    expect(loaded?.nleState.projectName).toBe("Newer durable");
  });

  it("keeps the localStorage copy when it is newer than IndexedDB", async () => {
    const key = "test.618.persist.v2";
    const values = new Map<string, unknown>();
    installFakeIndexedDb(values);

    localStorage.setItem(key, JSON.stringify(envelopeFor("Newer local", "2026-01-03T00:00:00.000Z")));
    values.set(`project:${key}`, envelopeFor("Older durable", "2026-01-02T00:00:00.000Z"));

    const loaded = await loadStudioNextProjectDurable(key);
    expect(loaded?.nleState.projectName).toBe("Newer local");
  });

  it("returns the durable copy when localStorage has nothing", async () => {
    const key = "test.618.persist.v3";
    const values = new Map<string, unknown>();
    installFakeIndexedDb(values);

    values.set(`project:${key}`, envelopeFor("Durable only", "2026-01-02T00:00:00.000Z"));

    const loaded = await loadStudioNextProjectDurable(key);
    expect(loaded?.nleState.projectName).toBe("Durable only");
  });
});
