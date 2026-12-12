/**
 * Custom character library (issue #74).
 *
 * User rigged characters persist through the editor's existing user
 * library storage: the same localStorage backed library the media
 * panel uses for uploads and scene groups, under its own key. Records
 * are the characters package shape (CustomCharacterDef), validated on
 * load by the package, so a character saved in one project opens intact
 * in any other project on this browser, and a corrupt record is dropped
 * instead of breaking the picker.
 *
 * Scene placement: a character object keeps a standard legacy
 * characterId (so every existing reader keeps working) and carries the
 * full custom def under its x-finch-studio extension. The def travels
 * with the project JSON, so an exported or shared project renders its
 * custom characters even where the library has never seen them.
 */
import type { CharacterObject, CourseObject } from "@finch-studio/core";
import {
  isValidCustomCharacterDef,
  parseCustomCharacterLibrary,
  type CustomCharacterDef,
} from "@finch-studio/characters";
import { idbGet, idbPut } from "./localDb";

export const CUSTOM_CHARACTERS_KEY = "finch-studio.user-characters";
const CUSTOM_CHARACTERS_TS_KEY = "finch-studio.user-characters.ts";
export const STUDIO_EXTENSION = "x-finch-studio";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

interface DurableCharactersRecord {
  defs: CustomCharacterDef[];
  updatedAt: number;
}

let lastSavedTs = 0;
function nextTimestamp(): number {
  const now = Date.now();
  lastSavedTs = now > lastSavedTs ? now : lastSavedTs + 1;
  return lastSavedTs;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function readLocalTs(storage: StorageLike | null): number {
  if (!storage) return 0;
  try {
    const raw = storage.getItem(CUSTOM_CHARACTERS_TS_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

function sanitizeDefs(value: unknown): CustomCharacterDef[] | null {
  if (!Array.isArray(value)) return null;
  const out: CustomCharacterDef[] = [];
  for (const item of value) {
    if (isValidCustomCharacterDef(item)) out.push(item);
  }
  return out;
}

/** Load the saved custom characters from the user library. */
export function loadCustomCharacters(
  storage: StorageLike | null = defaultStorage(),
): CustomCharacterDef[] {
  if (!storage) return [];
  try {
    return parseCustomCharacterLibrary(storage.getItem(CUSTOM_CHARACTERS_KEY) ?? "[]");
  } catch {
    return [];
  }
}

/** Persist the custom character library to localStorage. Returns false when storage refused. */
export function saveCustomCharacters(
  defs: CustomCharacterDef[],
  storage: StorageLike | null = defaultStorage(),
  updatedAt = nextTimestamp(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(CUSTOM_CHARACTERS_KEY, JSON.stringify(defs));
    try {
      storage.setItem(CUSTOM_CHARACTERS_TS_KEY, String(updatedAt));
    } catch {
      // Metadata timestamp is best-effort; primary write succeeded.
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Persist the custom character library durably (issue #373): tries
 * localStorage synchronously for fast reload reads AND IndexedDB for
 * large multi-character libraries (PNG data URLs easily exceed the
 * ~5 MB localStorage origin cap). Resolves to true ONLY when at least
 * one durable store actually persisted the full list.
 */
export async function saveCustomCharactersDurable(
  defs: CustomCharacterDef[],
  storage: StorageLike | null = defaultStorage(),
): Promise<boolean> {
  const updatedAt = nextTimestamp();
  const lsOk = saveCustomCharacters(defs, storage, updatedAt);
  const idbOk = await idbPut(CUSTOM_CHARACTERS_KEY, {
    defs,
    updatedAt,
  } satisfies DurableCharactersRecord);
  if (!lsOk && idbOk && storage?.removeItem) {
    // Drop any stale smaller localStorage snapshot now that IndexedDB
    // holds the authoritative full library, freeing origin quota too.
    try {
      storage.removeItem(CUSTOM_CHARACTERS_KEY);
      storage.removeItem(CUSTOM_CHARACTERS_TS_KEY);
    } catch {
      // ignore
    }
  }
  return lsOk || idbOk;
}

/**
 * Load the authoritative custom character library across IndexedDB and
 * localStorage (issue #373). Returns null when IndexedDB had no record
 * so callers can preserve any existing localStorage data untouched.
 */
export async function loadCustomCharactersDurable(
  storage: StorageLike | null = defaultStorage(),
): Promise<CustomCharacterDef[]> {
  const lsDefs = loadCustomCharacters(storage);
  const lsTs = readLocalTs(storage);
  const rawIdb = await idbGet<DurableCharactersRecord | CustomCharacterDef[]>(
    CUSTOM_CHARACTERS_KEY,
  );
  if (rawIdb === undefined) {
    if (lsDefs.length > 0) {
      // One-time migration of pre-existing localStorage characters to IndexedDB.
      void idbPut(CUSTOM_CHARACTERS_KEY, {
        defs: lsDefs,
        updatedAt: lsTs || nextTimestamp(),
      } satisfies DurableCharactersRecord);
    }
    return lsDefs;
  }
  const idbDefs = Array.isArray(rawIdb)
    ? sanitizeDefs(rawIdb)
    : sanitizeDefs(rawIdb?.defs);
  const idbTs =
    !Array.isArray(rawIdb) && typeof rawIdb?.updatedAt === "number"
      ? rawIdb.updatedAt
      : 0;
  if (idbDefs && (idbTs >= lsTs || lsDefs.length === 0)) {
    return idbDefs;
  }
  return lsDefs;
}

/** Insert or replace a character in a library list, newest first. */
export function upsertCustomCharacter(
  defs: CustomCharacterDef[],
  def: CustomCharacterDef,
): CustomCharacterDef[] {
  return [def, ...defs.filter((d) => d.id !== def.id)];
}

/** The custom def carried by a scene object, when it is one. */
export function customDefOfObject(object: CourseObject): CustomCharacterDef | null {
  if (object.type !== "character") return null;
  const meta = object.extensions?.[STUDIO_EXTENSION];
  const def = meta?.customCharacterDef;
  return isValidCustomCharacterDef(def) ? def : null;
}

/** The custom character id referenced by a scene object, when it is one. */
export function customCharacterIdOfObject(object: CourseObject): string | null {
  const meta = object.extensions?.[STUDIO_EXTENSION];
  return typeof meta?.customCharacterId === "string" ? meta.customCharacterId : null;
}

/**
 * Stamp a character object as a custom character placement: legacy id
 * for compatibility, full def in the extension for rendering anywhere.
 */
export function withCustomCharacterDef<T extends CourseObject>(
  object: T,
  def: CustomCharacterDef,
): T {
  return {
    ...object,
    name: def.name,
    extensions: {
      ...object.extensions,
      [STUDIO_EXTENSION]: {
        ...(object.extensions?.[STUDIO_EXTENSION] ?? {}),
        customCharacterId: def.id,
        customCharacterDef: def,
      },
    },
  } as T;
}

export type { CustomCharacterDef };
export type CustomCharacterObject = CharacterObject;
