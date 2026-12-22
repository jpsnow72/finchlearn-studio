// @vitest-environment jsdom
/**
 * Studio #626 regression tests (account-isolation residual of #618):
 * the Front Page "move browser work into my account" claim is async.
 * If account A starts the claim and account B signs in before the
 * durable half completes, the completion must be discarded: it must
 * not bounce the store scope back to A (which would surface A's
 * projects under B) and it must not land the guest records. The
 * normal same-account claim flow is unchanged.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FrontPage } from "../shell.js";
import { GUEST_SCOPE, getAccountScope, scopedKey } from "../accountScope.js";
import {
  makeStarterProject,
  readProjectLibrary,
  resetDurableStorageForTest,
  switchAccountScope,
  useStudioStore,
} from "../store.js";
import { setDurableKvAdapter, type DurableKvAdapter } from "../localDb.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

/** In-memory durable KV whose operations can be held on a gate
 * promise, so a test can keep the durable claim in flight while the
 * account changes underneath it. */
class GatedKv implements DurableKvAdapter {
  map = new Map<string, unknown>();
  gate: Promise<void> | null = null;

  async get<T>(key: string): Promise<T | undefined> {
    if (this.gate) await this.gate;
    const v = this.map.get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }

  async put(key: string, value: unknown): Promise<boolean> {
    if (this.gate) await this.gate;
    this.map.set(key, structuredClone(value));
    return true;
  }

  async remove(key: string): Promise<boolean> {
    if (this.gate) await this.gate;
    this.map.delete(key);
    return true;
  }
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function flushAsync(turns = 8): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

const GUEST_LIBRARY_KEY = scopedKey(
  "finch-studio.project-library.v1",
  GUEST_SCOPE,
);

let kv: GatedKv;
let container: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(node: React.ReactNode): HTMLDivElement {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(node);
  });
  return container;
}

async function seedGuestDurableWork(): Promise<void> {
  await kv.put(GUEST_LIBRARY_KEY, [
    {
      project: makeStarterProject("Guest Claimed Cut"),
      updatedAt: "2026-12-20T00:00:00.000Z",
    },
  ]);
}

function claimButton(el: HTMLElement): HTMLButtonElement {
  const button = [...el.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("Move browser work into my account"),
  );
  if (!button) throw new Error("Missing claim button");
  return button as HTMLButtonElement;
}

beforeEach(async () => {
  switchAccountScope(null);
  localStorage.clear();
  resetDurableStorageForTest();
  kv = new GatedKv();
  setDurableKvAdapter(kv);
  await flushAsync();
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
  vi.restoreAllMocks();
  setDurableKvAdapter(null);
  switchAccountScope(null);
  localStorage.clear();
});

describe("Studio #626 claim completion across an account switch", () => {
  it("discards the claim completion when the account changes mid-claim", async () => {
    await seedGuestDurableWork();
    switchAccountScope("user-a");
    const el = mount(
      <FrontPage
        session={{ userId: "user-a", email: "a@example.com" }}
        onOpenEditor={() => {}}
        onSignOut={() => {}}
      />,
    );
    await flushAsync();
    const claim = claimButton(el);

    // Hold the durable claim in flight, then B signs in.
    const gate = deferred();
    kv.gate = gate.promise;
    act(() => claim.click());
    act(() => {
      switchAccountScope("user-b");
    });
    expect(getAccountScope()).toBe("u-user-b");

    // The A claim now completes; its completion effects must not run.
    kv.gate = null;
    gate.resolve();
    await flushAsync();

    expect(getAccountScope()).toBe("u-user-b");
    expect(useStudioStore.getState().project.name).not.toBe(
      "Guest Claimed Cut",
    );
    expect(readProjectLibrary().map((e) => e.project.name)).not.toContain(
      "Guest Claimed Cut",
    );
    expect(el.textContent).not.toContain(
      "Browser work moved into your account.",
    );
    // The move itself was aborted: the guest record is still in the
    // guest scope, not landed in A's scope under B's session.
    expect(kv.map.has(GUEST_LIBRARY_KEY)).toBe(true);
    expect(
      kv.map.has(scopedKey("finch-studio.project-library.v1", "u-user-a")),
    ).toBe(false);
  });

  it("keeps the normal claim flow when the account does not change", async () => {
    await seedGuestDurableWork();
    switchAccountScope("user-a");
    const el = mount(
      <FrontPage
        session={{ userId: "user-a", email: "a@example.com" }}
        onOpenEditor={() => {}}
        onSignOut={() => {}}
      />,
    );
    await flushAsync();
    act(() => claimButton(el).click());
    await flushAsync();

    expect(getAccountScope()).toBe("u-user-a");
    expect(el.textContent).toContain("Browser work moved into your account.");
    expect(readProjectLibrary().map((e) => e.project.name)).toContain(
      "Guest Claimed Cut",
    );
    expect(kv.map.has(GUEST_LIBRARY_KEY)).toBe(false);
  });
});
