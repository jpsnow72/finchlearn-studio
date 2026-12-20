// @vitest-environment jsdom
/**
 * Studio #618 regression tests:
 *  1. A signed-out author's projects and exports are not visible to the
 *     next account on the same browser; guest work only
 *     enters an account through the explicit claim.
 *  2. Opening a project is a load, not an edit, and local/cloud
 *     revision reconciliation never silently overwrites a newer cloud
 *     copy.
 *  3. FinchVideo Advanced keeps the dirty indicator and surfaces the
 *     failure when browser persistence refuses a save.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FrontPage } from "../shell.js";
import { FilmCraftStudioFrame } from "../components/FilmCraftStudioFrame.js";
import { saveStudioNextProject } from "../studio-next/projectPersistence.js";
import { emptyNleState } from "../studio-next/nleState.js";
import {
  claimBrowserWorkIntoAccount,
  quarantineLegacyKeys,
  scopedKeyForUser,
} from "../accountScope.js";
import { decideProjectOpen } from "../cloud.js";
import {
  makeStarterProject,
  claimDurableBrowserWork,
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

function memoryKv(): DurableKvAdapter {
  const map = new Map<string, unknown>();
  return {
    async get<T>(key: string): Promise<T | undefined> {
      const v = map.get(key);
      return v === undefined ? undefined : (structuredClone(v) as T);
    },
    async put(key: string, value: unknown): Promise<boolean> {
      map.set(key, structuredClone(value));
      return true;
    },
    async remove(key: string): Promise<boolean> {
      map.delete(key);
      return true;
    },
  };
}

async function flushAsync(turns = 4): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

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

beforeEach(async () => {
  switchAccountScope(null);
  localStorage.clear();
  resetDurableStorageForTest();
  setDurableKvAdapter(memoryKv());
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

describe("Studio #618 account isolation", () => {
  it("keeps one account's project, library and exports from the next account", async () => {
    switchAccountScope("user-a");
    useStudioStore.getState().loadProject(makeStarterProject("A Private Cut"));
    localStorage.setItem(
      scopedKeyForUser("finch-studio-exports", "user-a"),
      JSON.stringify([
        { id: "exp-a", name: "A Export.mp4", savedAt: "2026-12-20T00:00:00.000Z", downloadUrl: "https://example.com/a" },
      ]),
    );
    await flushAsync();
    expect(readProjectLibrary().map((e) => e.project.name)).toContain("A Private Cut");

    // Sign out, then a different account signs in on this browser.
    switchAccountScope(null);
    expect(useStudioStore.getState().project.name).not.toBe("A Private Cut");
    switchAccountScope("user-b");
    await flushAsync();
    expect(useStudioStore.getState().project.name).not.toBe("A Private Cut");
    expect(readProjectLibrary().map((e) => e.project.name)).not.toContain("A Private Cut");
    expect(localStorage.getItem(scopedKeyForUser("finch-studio-exports", "user-b"))).toBeNull();

    // The first account still finds its own work.
    switchAccountScope("user-a");
    await flushAsync();
    expect(useStudioStore.getState().project.name).toBe("A Private Cut");
  });

  it("keeps unowned pre-#618 browser work quarantined even on claim", async () => {
    const legacy = makeStarterProject("Legacy Secret");
    localStorage.setItem("ocf.video-studio.project.v1", JSON.stringify(legacy));
    localStorage.setItem(
      "finch-studio-exports",
      JSON.stringify([
        { id: "exp-legacy", name: "Legacy Export.mp4", savedAt: "2026-12-20T00:00:00.000Z", downloadUrl: "https://example.com/legacy" },
      ]),
    );
    quarantineLegacyKeys();
    expect(localStorage.getItem("ocf.video-studio.project.v1")).toBeNull();
    expect(localStorage.getItem("finch-studio-exports")).toBeNull();

    switchAccountScope("user-b");
    await flushAsync();
    const el = mount(
      <FrontPage
        session={{ userId: "user-b", email: "b@example.com" }}
        onOpenEditor={() => {}}
        onSignOut={() => {}}
      />,
    );
    await flushAsync();
    expect(el.textContent).not.toContain("Legacy Secret");
    expect(el.textContent).not.toContain("Legacy Export.mp4");

    const claim = [...el.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Move browser work into my account"),
    );
    expect(claim).toBeUndefined();
    expect(claimBrowserWorkIntoAccount("user-b")).toBe(0);
  });

  it("moves guest work into an account only through the explicit claim", async () => {
    switchAccountScope(null);
    useStudioStore.getState().loadProject(makeStarterProject("Guest Draft"));
    await flushAsync();
    switchAccountScope("user-c");
    await flushAsync();
    expect(readProjectLibrary().map((e) => e.project.name)).not.toContain("Guest Draft");
    expect(claimBrowserWorkIntoAccount("user-c")).toBeGreaterThan(0);
    switchAccountScope(null);
    switchAccountScope("user-c");
    await flushAsync();
    expect(readProjectLibrary().map((e) => e.project.name)).toContain("Guest Draft");
  });
});

describe("Studio #618 Advanced handoff isolation", () => {
  it("does not restore the account workspace during a signed handoff", async () => {
    const persistKey = scopedKeyForUser("finch-studio.studio-next.project.v1", "user-a");
    saveStudioNextProject(persistKey, {
      nleState: { ...emptyNleState(), projectName: "A Private Advanced Cut" },
      mode: "simple",
    });
    const el = mount(
      <FilmCraftStudioFrame
        persistKey={persistKey}
        embedContext={{
          userId: "user-a",
          courseId: "course-1",
          blockId: "block-1",
          mode: "create",
          projectId: null,
          returnOrigin: "https://finchlearn.com",
          returnUrl: null,
          nonce: "nonce-1",
          issuedAt: 1700000000,
          expiresAt: 1700003600,
        }}
      />,
    );
    await flushAsync();
    const title = el.querySelector<HTMLInputElement>("[data-testid='simple-project-title-input']");
    expect(title?.value).toBe("Untitled video");
    expect(el.textContent).not.toContain("A Private Advanced Cut");
  });
});

describe("Studio #618 stale local copy versus newer cloud copy", () => {
  it("reconciles local and cloud revisions before opening", () => {
    const base = "2026-12-20T10:00:00.000Z";
    // Cloud moved, local untouched since base: cloud wins.
    expect(
      decideProjectOpen({
        localUpdatedAt: base,
        localCloudBaseUpdatedAt: base,
        cloudUpdatedAt: "2026-12-20T11:00:00.000Z",
      }),
    ).toBe("cloud");
    // Both moved: explicit conflict, never a silent overwrite.
    expect(
      decideProjectOpen({
        localUpdatedAt: "2026-12-20T10:30:00.000Z",
        localCloudBaseUpdatedAt: base,
        cloudUpdatedAt: "2026-12-20T11:00:00.000Z",
      }),
    ).toBe("conflict");
    // Local current: local opens.
    expect(
      decideProjectOpen({
        localUpdatedAt: "2026-12-20T10:30:00.000Z",
        localCloudBaseUpdatedAt: base,
        cloudUpdatedAt: base,
      }),
    ).toBe("local");
    // No recorded base and a newer cloud copy: cloud wins.
    expect(
      decideProjectOpen({
        localUpdatedAt: base,
        localCloudBaseUpdatedAt: null,
        cloudUpdatedAt: "2026-12-20T11:00:00.000Z",
      }),
    ).toBe("cloud");
  });

  it("distinguishes load from edit so opening alone never syncs", () => {
    switchAccountScope("user-a");
    useStudioStore
      .getState()
      .loadProject(makeStarterProject("Opened Cut"), {
        source: "open",
        cloudUpdatedAt: "2026-12-20T10:00:00.000Z",
      });
    expect(useStudioStore.getState().cloudDirty).toBe(false);
    expect(useStudioStore.getState().cloudBaseUpdatedAt).toBe("2026-12-20T10:00:00.000Z");
    useStudioStore.getState().setProjectName("Opened Cut, edited");
    expect(useStudioStore.getState().cloudDirty).toBe(true);
  });
});

describe("Studio #618 Advanced save failure", () => {
  it("keeps the dirty indicator and offers recovery when persistence refuses", async () => {
    const setItem = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("quota");
      });
    const el = mount(
      <FilmCraftStudioFrame persistKey={scopedKeyForUser("finch-studio.studio-next.project.v1", "user-a")} />,
    );
    await flushAsync();

    const title = el.querySelector<HTMLInputElement>("[data-testid='simple-project-title-input']");
    expect(title).not.toBeNull();
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(title, "Unsaved Sequence");
      title!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flushAsync();

    const save = el.querySelector<HTMLButtonElement>("[data-testid='filmcraft-save-project-btn']");
    expect(save).not.toBeNull();
    act(() => save!.click());
    await flushAsync();

    expect(el.textContent).toContain("Not saved: browser storage refused the save");
    expect(el.textContent).toContain("Unsaved changes");
    expect(el.textContent).toContain("Download recovery copy");
    expect(el.textContent).not.toContain("Project saved on this device");

    // Storage recovers: the same save now succeeds and clears dirty.
    setItem.mockRestore();
    act(() => save!.click());
    await flushAsync();
    expect(el.textContent).toContain("Project saved on this device");
    expect(el.textContent).not.toContain("Unsaved changes");
  });
});

it("preserves newer edits when a cloud write completes", () => {
  const saved = useStudioStore.getState().project;
  useStudioStore.setState({ project: { ...saved, name: "Later" }, cloudDirty: true });
  useStudioStore.getState().markCloudSynced("revision", saved);
  expect(useStudioStore.getState()).toMatchObject({ cloudDirty: true, cloudBaseUpdatedAt: "revision" });
  useStudioStore.getState().markCloudSynced("next", useStudioStore.getState().project);
  expect(useStudioStore.getState().cloudDirty).toBe(false);
});

it("isolates embed returns and pending work by account", async () => {
  const { embedPendingStorageKey, embedReturnStorageKey } = await import("../embed");
  for (const key of [embedPendingStorageKey, embedReturnStorageKey]) {
    switchAccountScope("a");
    const first = key("block");
    switchAccountScope("b");
    expect(key("block")).not.toBe(first);
  }
});

it("leaves unowned durable history in place", async () => {
  const kv = memoryKv();
  setDurableKvAdapter(kv);
  const key = "ocf.video-studio.project.v1";
  await kv.put(key, { name: "Historical" });
  switchAccountScope("b");
  expect(await claimDurableBrowserWork("b")).toBe(0);
  expect(await kv.get(key)).toEqual({ name: "Historical" });
});

it("opens only the active account's embed stash", () => {
  const key = "ocf.video-studio.embed.block";
  localStorage.setItem(key, JSON.stringify(makeStarterProject("Unowned")));
  localStorage.setItem(scopedKeyForUser(key, "a"), JSON.stringify(makeStarterProject("Owned")));
  const previous = location.href;
  try {
    history.replaceState(null, "", "?embed=block");
    switchAccountScope("a");
    expect(useStudioStore.getState().project.name).toBe("Owned");
    switchAccountScope("b");
    expect(useStudioStore.getState().project.name).toBe("Untitled video");
  } finally {
    history.replaceState(null, "", previous);
  }
});
