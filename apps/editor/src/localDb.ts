/**
 * localDb.ts — IndexedDB key-value persistence for Studio (issue #373).
 *
 * localStorage caps an entire origin at ~5 MB, which a single project
 * containing a couple of rigged custom characters (data URLs) or a
 * snapshot overflows immediately. IndexedDB shares the browser's large
 * origin storage quota (hundreds of MB+) and lets custom characters,
 * the active project, the local project library, and snapshots survive
 * page reloads and project switches even after localStorage is full.
 *
 * Every write resolves to a boolean that is true ONLY when the IndexedDB
 * transaction actually completes — callers never confirm a save that did
 * not persist. When IndexedDB is absent (e.g. jsdom unit tests without a
 * stub) or refuses a write (quota full / private mode), every function
 * fails cleanly without throwing.
 */

const DB_NAME = "finch-studio-storage";
const DB_VERSION = 1;
const STORE_NAME = "kv";

/**
 * Optional test hook allowing unit tests to supply an in-memory or
 * quota-limited durable KV adapter without implementing the full DOM
 * IDBRequest/IDBTransaction protocol. Production code always uses the
 * real browser indexedDB below.
 */
export interface DurableKvAdapter {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<boolean>;
  remove(key: string): Promise<boolean>;
}

let customAdapter: DurableKvAdapter | null = null;

/** Install or clear a test adapter (null restores real browser IndexedDB). */
export function setDurableKvAdapter(adapter: DurableKvAdapter | null): void {
  customAdapter = adapter;
}

export function durableKvAvailable(): boolean {
  if (customAdapter) return true;
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  } catch {
    return false;
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
  });
}

export async function idbGet<T>(key: string): Promise<T | undefined> {
  if (customAdapter) {
    try {
      return await customAdapter.get<T>(key);
    } catch {
      return undefined;
    }
  }
  if (!durableKvAvailable()) return undefined;
  try {
    const db = await openDb();
    try {
      return await new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result as T | undefined);
        req.onerror = () => reject(req.error ?? new Error("IndexedDB get failed"));
      });
    } finally {
      db.close();
    }
  } catch {
    return undefined;
  }
}

export async function idbPut(key: string, value: unknown): Promise<boolean> {
  if (customAdapter) {
    try {
      return await customAdapter.put(key, value);
    } catch {
      return false;
    }
  }
  if (!durableKvAvailable()) return false;
  try {
    const db = await openDb();
    try {
      return await new Promise<boolean>((resolve) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
        try {
          tx.objectStore(STORE_NAME).put(value, key);
        } catch {
          resolve(false);
        }
      });
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

export async function idbDelete(key: string): Promise<boolean> {
  if (customAdapter) {
    try {
      return await customAdapter.remove(key);
    } catch {
      return false;
    }
  }
  if (!durableKvAvailable()) return false;
  try {
    const db = await openDb();
    try {
      return await new Promise<boolean>((resolve) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
        try {
          tx.objectStore(STORE_NAME).delete(key);
        } catch {
          resolve(false);
        }
      });
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}
