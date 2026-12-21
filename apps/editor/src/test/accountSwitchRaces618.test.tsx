// @vitest-environment jsdom
/**
 * Studio #618 switch-race regression tests, from the 2026-12-20
 * in-place auth-switch live exercise:
 *  1. A pending project open started by account A must be discarded
 *     when the authenticated account changes to B mid-open. The
 *     editor must never present or persist the A project under B.
 *  2. An export started by account B that completes after a switch
 *     to A must skip the account-bound library save and say so
 *     honestly. It must never record under A.
 * The stored-session replacement in another tab produces no
 * onAuthStateChange in this tab, so Root also reacts to the storage
 * event itself.
 */
import { act } from "react";
import { createRoot, type Root as ReactRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sessionUser: null as { id: string; email: string } | null,
  fetchCloudProjectRecord: vi.fn(),
  listCloudProjects: vi.fn(),
  listCloudExports: vi.fn(),
  uploadExportToCloud: vi.fn(),
  exportStandaloneXapi: vi.fn(),
}));

vi.mock("../supabase.js", () => ({
  supabaseEnabled: true,
  supabase: {
    auth: {
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => {} } },
      }),
      getUser: async () => ({ data: { user: mocks.sessionUser } }),
    },
  },
  currentSession: async () =>
    mocks.sessionUser ? { user: mocks.sessionUser } : null,
  signIn: vi.fn(),
  signInWithGoogle: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("../cloud.js", () => {
  class ExportAccountChangedError extends Error {
    constructor() {
      super("the signed-in account changed during export");
      this.name = "ExportAccountChangedError";
    }
  }
  return {
    ExportAccountChangedError,
    decideProjectOpen: () => "local",
    deleteCloudProject: vi.fn(async () => true),
    fetchCloudProjectRecord: mocks.fetchCloudProjectRecord,
    listCloudExports: mocks.listCloudExports,
    listCloudProjects: mocks.listCloudProjects,
    uploadExportToCloud: mocks.uploadExportToCloud,
    syncProjectToCloud: vi.fn(async () => ({ status: "signed-out" })),
  };
});

vi.mock("../standaloneExport.js", () => ({
  exportStandalonePptx: vi.fn(),
  exportStandaloneScenePng: vi.fn(),
  exportStandaloneScenePngZip: vi.fn(),
  exportStandaloneScorm: vi.fn(),
  exportStandaloneXapi: mocks.exportStandaloneXapi,
}));

import { FrontPage, Root } from "../shell.js";
import { TopBar } from "../components/TopBar.js";
import { ExportAccountChangedError } from "../cloud.js";
import { getAccountScope, scopedKeyForUser } from "../accountScope.js";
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function flushAsync(turns = 5): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

let container: HTMLDivElement | null = null;
let root: ReactRoot | null = null;
let anchorClick: ReturnType<typeof vi.fn>;

function mount(node: React.ReactNode): HTMLDivElement {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(node);
  });
  return container;
}

function buttonByText(el: HTMLElement, text: string): HTMLButtonElement {
  const button = [...el.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === text,
  );
  if (!button) throw new Error(`Missing button: ${text}`);
  return button;
}

beforeEach(async () => {
  switchAccountScope(null);
  localStorage.clear();
  resetDurableStorageForTest();
  setDurableKvAdapter(memoryKv());
  mocks.sessionUser = null;
  mocks.fetchCloudProjectRecord.mockReset();
  mocks.listCloudProjects.mockReset().mockResolvedValue([]);
  mocks.listCloudExports.mockReset().mockResolvedValue([]);
  mocks.uploadExportToCloud.mockReset();
  mocks.exportStandaloneXapi.mockReset();
  anchorClick = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
    anchorClick as () => void,
  );
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();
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

describe("Studio #618 pending open across an account switch", () => {
  it("discards a cloud open that completes after the switch", async () => {
    switchAccountScope("user-a");
    useStudioStore.getState().loadProject(makeStarterProject("A Hub Cut"));
    const cloudProject = makeStarterProject("A Private Cloud Cut");
    cloudProject.id = "a-cloud-1";
    mocks.listCloudProjects.mockResolvedValue([
      {
        id: "a-cloud-1",
        name: "A Private Cloud Cut",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
    ]);
    const fetchGate = deferred<{
      project: typeof cloudProject;
      updatedAt: string;
    }>();
    mocks.fetchCloudProjectRecord.mockReturnValue(fetchGate.promise);
    const onOpenEditor = vi.fn();
    const el = mount(
      <FrontPage
        session={{ userId: "user-a", email: "a@example.com" }}
        onOpenEditor={onOpenEditor}
        onSignOut={() => {}}
      />,
    );
    await flushAsync();
    const open = [...el.querySelectorAll("button")].find((b) =>
      b.getAttribute("aria-label")?.includes("A Private Cloud Cut"),
    );
    expect(open).toBeTruthy();
    act(() => open!.click());
    expect(mocks.fetchCloudProjectRecord).toHaveBeenCalledWith("a-cloud-1", {
      expectedUserId: "user-a",
    });

    // The account switches while the cloud read is in flight, then
    // the A read completes.
    act(() => {
      switchAccountScope("user-b");
    });
    fetchGate.resolve({
      project: cloudProject,
      updatedAt: "2026-12-20T00:00:00.000Z",
    });
    await flushAsync();

    expect(onOpenEditor).not.toHaveBeenCalled();
    expect(useStudioStore.getState().project.name).not.toBe(
      "A Private Cloud Cut",
    );
    expect(readProjectLibrary().map((e) => e.project.name)).not.toContain(
      "A Private Cloud Cut",
    );
    const bLibrary =
      localStorage.getItem(
        scopedKeyForUser("finch-studio.project-library.v1", "user-b"),
      ) ?? "";
    expect(bLibrary).not.toContain("A Private Cloud Cut");
  });

  it("reacts to a stored session replaced in another tab", async () => {
    mocks.sessionUser = { id: "user-a", email: "a@example.com" };
    switchAccountScope("user-a");
    useStudioStore.getState().loadProject(makeStarterProject("A Private Cut"));
    await flushAsync();
    const el = mount(<Root />);
    await flushAsync();
    expect(el.textContent).toContain("a@example.com");
    expect(el.textContent).toContain("A Private Cut");

    // Second tab signs in as B: only the stored session changes, no
    // onAuthStateChange fires in this tab.
    mocks.sessionUser = { id: "user-b", email: "b@example.com" };
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "sb-test-auth-token",
          newValue: JSON.stringify({
            user: { id: "user-b", email: "b@example.com" },
          }),
        }),
      );
    });
    await flushAsync();

    expect(el.textContent).toContain("b@example.com");
    expect(el.textContent).not.toContain("A Private Cut");
    expect(useStudioStore.getState().project.name).not.toBe("A Private Cut");
    expect(getAccountScope()).toBe("u-user-b");
    expect(readProjectLibrary().map((e) => e.project.name)).not.toContain(
      "A Private Cut",
    );
  });
});

describe("Studio #618 export completion across an account switch", () => {
  it("skips the library save and says so when the account changes mid-export", async () => {
    switchAccountScope("user-b");
    useStudioStore.getState().loadProject(makeStarterProject("B Export Cut"));
    const exportGate = deferred<{
      blob: Blob;
      fileName: string;
      label: string;
    }>();
    mocks.exportStandaloneXapi.mockReturnValue(exportGate.promise);
    const el = mount(<TopBar />);
    await flushAsync();
    act(() => buttonByText(el, "Export").click());
    act(() => buttonByText(el, "xAPI (.zip)").click());
    expect(mocks.exportStandaloneXapi).toHaveBeenCalledTimes(1);

    act(() => {
      switchAccountScope("user-a");
    });
    exportGate.resolve({
      blob: new Blob(["zip"], { type: "application/zip" }),
      fileName: "b-export-cut-xapi.zip",
      label: "xAPI",
    });
    await flushAsync();

    expect(anchorClick).toHaveBeenCalled();
    expect(mocks.uploadExportToCloud).not.toHaveBeenCalled();
    expect(el.textContent).toContain(
      "not saved to your media library because the signed-in account changed during export",
    );
    expect(el.textContent).not.toContain("downloaded and saved");
    expect(
      localStorage.getItem(scopedKeyForUser("finch-studio-exports", "user-a")),
    ).toBeNull();
    expect(
      localStorage.getItem(scopedKeyForUser("finch-studio-exports", "user-b")),
    ).toBeNull();
  });

  it("skips honestly when the live auth user no longer matches the exporter", async () => {
    switchAccountScope("user-b");
    useStudioStore.getState().loadProject(makeStarterProject("B Export Cut"));
    mocks.exportStandaloneXapi.mockResolvedValue({
      blob: new Blob(["zip"], { type: "application/zip" }),
      fileName: "b-export-cut-xapi.zip",
      label: "xAPI",
    });
    // Scope has not caught up yet, but the stored session already
    // belongs to A, so the cloud layer refuses the B-bound upload.
    mocks.uploadExportToCloud.mockRejectedValue(
      new ExportAccountChangedError(),
    );
    const el = mount(<TopBar />);
    await flushAsync();
    act(() => buttonByText(el, "Export").click());
    act(() => buttonByText(el, "xAPI (.zip)").click());
    await flushAsync();

    expect(mocks.uploadExportToCloud).toHaveBeenCalledWith(
      expect.any(Blob),
      "b-export-cut-xapi.zip",
      expect.any(String),
      expect.any(Number),
      { expectedUserId: "user-b" },
    );
    expect(el.textContent).toContain(
      "not saved to your media library because the signed-in account changed during export",
    );
    expect(el.textContent).not.toContain("downloaded and saved");
    expect(
      localStorage.getItem(scopedKeyForUser("finch-studio-exports", "user-b")),
    ).toBeNull();
  });
});
