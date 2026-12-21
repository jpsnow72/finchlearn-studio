/**
 * accountScope.ts: browser persistence namespacing by verified account
 * (Studio #618).
 *
 * Every project, media, snapshot, character and export record kept in
 * this browser lives under a key scoped to the account that saved it,
 * or under the separate guest scope when signed out. A different
 * account signing in on the same browser profile therefore never lists
 * or opens the previous account's local work, and guest work only
 * enters an account through the explicit claim helpers below.
 *
 * Records written before #618 used browser-wide keys with no owner.
 * Keep those records quarantined because ownership cannot be verified.
 */

export const GUEST_SCOPE = "guest";

/** Local-only fallback session (builds without Supabase) is guest work. */
export function scopeForUserId(userId: string | null | undefined): string {
  if (!userId || userId === "local-user") return GUEST_SCOPE;
  return `u-${encodeURIComponent(userId)}`;
}

let currentScope = GUEST_SCOPE;
let generation = 0;
const listeners = new Set<(scope: string) => void>();

export function getAccountScope(): string {
  return currentScope;
}

export function getAccountUserId(): string | null {
  if (currentScope === GUEST_SCOPE) return null;
  try {
    return decodeURIComponent(currentScope.slice(2));
  } catch {
    return null;
  }
}

/** Monotonic counter bumped on every account change. Async writes
 * capture it and drop their completion effects when it has moved on,
 * so a pending write from the previous account cannot touch the new
 * account's in-memory state. */
export function accountGeneration(): number {
  return generation;
}

export interface AccountBinding {
  generation: number;
  userId: string | null;
  scope: string;
}

/** Bind an async operation to the account that started it (Studio
 * #618). Capture this before the first await, then check
 * accountBindingChanged before any completion effect that presents,
 * persists, or records work: a pending open or export that finishes
 * after an account switch must be discarded or skipped, never landed
 * under the new identity. */
export function captureAccountBinding(): AccountBinding {
  return {
    generation: generation,
    userId: getAccountUserId(),
    scope: currentScope,
  };
}

export function accountBindingChanged(binding: AccountBinding): boolean {
  return binding.generation !== generation;
}

export function onAccountScopeChange(fn: (scope: string) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Switch the active scope. Returns true when it actually changed. */
export function setAccountScope(userId: string | null | undefined): boolean {
  const next = scopeForUserId(userId);
  if (next === currentScope) return false;
  currentScope = next;
  generation += 1;
  for (const fn of [...listeners]) fn(next);
  return true;
}

export function scopedKey(base: string, scope = currentScope): string {
  return `${base}.acct.${scope}`;
}

export function scopedKeyForUser(base: string, userId: string | null | undefined): string {
  return scopedKey(base, scopeForUserId(userId));
}

export function quarantineKey(base: string): string {
  return `${base}.legacy-quarantine`;
}

/** Browser-wide keys written before #618. Quarantined, never auto-read. */
export const LEGACY_BROWSER_KEYS = [
  "ocf.video-studio.project.v1",
  "ocf.video-studio.project.v1.ts",
  "finch-studio.project-library.v1",
  "finch-studio-projects",
  "finch-studio-exports",
  "finch-studio.user-media",
  "finch-studio.user-scene-groups",
  "finch-studio.generated-media",
  "finch-studio.snapshots",
  "finch-studio.user-characters",
  "finch-studio.user-characters.ts",
  "finch-studio.user-quadrupeds",
  "finch-studio.studio-next.project.v1",
] as const;

function storageOrNull(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Move any pre-#618 browser-wide records into quarantine so no account
 * (and not the guest scope) can see them by accident. Idempotent and
 * non-destructive: an existing quarantine record wins, and a legacy
 * key that cannot be moved is removed rather than left readable.
 */
export function quarantineLegacyKeys(): void {
  const storage = storageOrNull();
  if (!storage) return;
  for (const base of LEGACY_BROWSER_KEYS) {
    try {
      const raw = storage.getItem(base);
      if (raw === null) continue;
      if (storage.getItem(quarantineKey(base)) === null) {
        storage.setItem(quarantineKey(base), raw);
      }
      storage.removeItem(base);
    } catch {
      try {
        storage.removeItem(base);
      } catch {
        // Storage unavailable: nothing readable was confirmed either.
      }
    }
  }
}

export function hasQuarantinedLegacyWork(): boolean {
  const storage = storageOrNull();
  if (!storage) return false;
  return LEGACY_BROWSER_KEYS.some((base) => {
    try {
      return storage.getItem(quarantineKey(base)) !== null;
    } catch {
      return false;
    }
  });
}

function mergeJsonLists(existing: string | null, incoming: string): string {
  try {
    const a = existing ? (JSON.parse(existing) as unknown) : [];
    const b = JSON.parse(incoming) as unknown;
    if (Array.isArray(a) && Array.isArray(b)) {
      const seen = new Set<string>();
      const out: unknown[] = [];
      for (const item of [...a, ...b]) {
        const id =
          item && typeof item === "object"
            ? String(
                (item as { id?: unknown }).id ??
                  (item as { project?: { id?: unknown } }).project?.id ??
                  "",
              )
            : "";
        if (id && seen.has(id)) continue;
        if (id) seen.add(id);
        out.push(item);
      }
      return JSON.stringify(out);
    }
  } catch {
    // Fall through to keeping the existing scoped record.
  }
  return existing ?? incoming;
}

/**
 * Only explicitly guest-scoped work is eligible for transfer. Historical
 * records lack verified ownership. Merge lists by id with the
 * account's own records first; single records (active project,
 * Advanced project) only land when the account has none of its own.
 * Returns the number of records moved.
 */
export function claimBrowserWorkIntoAccount(userId: string): number {
  const storage = storageOrNull();
  if (!storage || !userId || userId === "local-user") return 0;
  const target = scopeForUserId(userId);
  if (target !== getAccountScope()) return 0;
  let moved = 0;
  for (const base of LEGACY_BROWSER_KEYS) {
    const sources = [scopedKey(base, GUEST_SCOPE)];
    for (const source of sources) {
      try {
        const raw = storage.getItem(source);
        if (raw === null) continue;
        const dest = scopedKey(base, target);
        const existing = storage.getItem(dest);
        const isList = raw.trimStart().startsWith("[");
        if (existing !== null && !isList) continue;
        storage.setItem(dest, isList ? mergeJsonLists(existing, raw) : raw);
        storage.removeItem(source);
        moved += 1;
      } catch {
        // Leave the source in place; a later explicit claim can retry.
      }
    }
  }
  return moved;
}

export function hasGuestBrowserWork(): boolean {
  const storage = storageOrNull();
  if (!storage) return false;
  return LEGACY_BROWSER_KEYS.some((base) => {
    try {
      const raw = storage.getItem(scopedKey(base, GUEST_SCOPE));
      return raw !== null && raw !== "[]";
    } catch {
      return false;
    }
  });
}

/** Test hook: back to the signed-out guest scope. */
export function resetAccountScopeForTest(): void {
  currentScope = GUEST_SCOPE;
  generation += 1;
}
