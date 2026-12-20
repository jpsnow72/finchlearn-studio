// @vitest-environment jsdom
/**
 * Studio #373 regression tests:
 *  1. A second custom character saved through RiggingWizard persists across
 *     a full page reload and into a new project even when localStorage hits
 *     its origin quota (durable IndexedDB storage).
 *  2. Project scenes survive closing, reloading, and reopening from Continue
 *     Editing even when custom characters push the project past localStorage
 *     limits — never reverting to a stale single empty 5.0s scene.
 *  3. Whenever storage pressure forces a session-only snapshot, character,
 *     group, or project edit, the UI explicitly states the work is not safely
 *     saved instead of confirming a save.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SVG_TEMPLATE_SVG,
  buildCharacter,
  buildRig,
  decideRigMode,
  detectJoints,
  type CustomCharacterDef,
} from "@finch-studio/characters";
import { RiggingWizard } from "../components/RiggingWizard.js";
import { CharacterPicker } from "../components/CharacterPicker.js";
import { LibraryPanel } from "../components/LibraryPanel.js";
import { MediaPanel } from "../components/MediaPanel.js";
import { FrontPage } from "../shell.js";
import { setDurableKvAdapter, type DurableKvAdapter } from "../localDb.js";
import {
  hydrateDurableStorage,
  makeStudioCustomCharacter,
  makeStudioShape,
  readProjectLibrary,
  resetDurableStorageForTest,
  useStudioStore,
} from "../store.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

function makeMemoryKv(options?: { failWrites?: boolean }): {
  adapter: DurableKvAdapter;
  map: Map<string, unknown>;
} {
  const map = new Map<string, unknown>();
  return {
    map,
    adapter: {
      async get<T>(key: string): Promise<T | undefined> {
        const val = map.get(key);
        return val === undefined ? undefined : (structuredClone(val) as T);
      },
      async put(key: string, value: unknown): Promise<boolean> {
        if (options?.failWrites) return false;
        map.set(key, structuredClone(value));
        return true;
      },
      async remove(key: string): Promise<boolean> {
        if (options?.failWrites) return false;
        map.delete(key);
        return true;
      },
    },
  };
}

function makeBigCustomDef(id: string, name: string, payloadBytes = 20_000): CustomCharacterDef {
  const pins = detectJoints({ width: 400, height: 800 });
  return {
    ...buildCharacter(id, name, {}),
    customRig: buildRig({
      sourceKind: "single-png",
      pins,
      detectedPins: pins,
      decision: decideRigMode({
        sourceKind: "single",
        partCount: 0,
        jointSeparation: 0.2,
        hasTransparency: true,
      }),
      baseImageRef: `data:image/png;base64,${"A".repeat(payloadBytes)}`,
      imageSize: { width: 400, height: 800 },
    }),
  };
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function clickButton(container: HTMLElement, text: string, exact = false): void {
  const btn = [...container.querySelectorAll("button")].find((b) =>
    exact ? b.textContent?.trim() === text : b.textContent?.includes(text),
  );
  if (!btn) throw new Error(`Missing button: ${text}`);
  act(() => {
    btn.click();
  });
}

async function flushAsync(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const roots: Root[] = [];

function render(node: React.ReactNode): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => {
    root.render(node);
  });
  return container;
}

beforeEach(() => {
  vi.restoreAllMocks();
  setDurableKvAdapter(null);
  resetDurableStorageForTest();
  localStorage.clear();
  document.body.innerHTML = "";
  useStudioStore.setState({ customCharacters: [], storageWarning: null });
  useStudioStore.getState().newProject();
});

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => root.unmount());
  }
  vi.restoreAllMocks();
  setDurableKvAdapter(null);
  resetDurableStorageForTest();
  localStorage.clear();
});

describe("Studio #373: second custom character persists across reload and new project", () => {
  it("persists a second custom character through RiggingWizard even when localStorage overflows", async () => {
    const { adapter } = makeMemoryKv();
    setDurableKvAdapter(adapter);

    // Simulate a nearly-full localStorage: allows saving the first character,
    // throws QuotaExceededError as soon as the serialized character list grows
    // past the first character's size (exactly like two large PNG characters).
    const origSetItem = Storage.prototype.setItem;
    let firstCharLen = 0;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === "finch-studio.user-characters.acct.guest") {
        if (firstCharLen === 0) {
          firstCharLen = value.length;
        } else if (value.length > firstCharLen + 100) {
          throw new DOMException("QuotaExceededError", "QuotaExceededError");
        }
      }
      return origSetItem.call(this, key, value);
    });

    const wizard = render(<RiggingWizard />);
    clickButton(wizard, "SVG template", true);

    const svgBox = wizard.querySelector<HTMLTextAreaElement>('[aria-label="SVG markup"]');
    const nameInput = [...wizard.querySelectorAll<HTMLInputElement>("input[type='text']")].find(
      (i) => i.placeholder === "My character",
    );
    expect(svgBox).toBeTruthy();
    expect(nameInput).toBeTruthy();

    // Save first custom character: "Gemini Teacher".
    act(() => {
      setInputValue(svgBox!, SVG_TEMPLATE_SVG);
      setInputValue(nameInput!, "Gemini Teacher");
    });
    clickButton(wizard, "Save to library", true);
    await flushAsync();
    expect(wizard.textContent).toContain('Saved "Gemini Teacher" to your character library');

    // Start a second custom character through the wizard: "Gemini Scientist".
    clickButton(wizard, "New character", true);
    act(() => {
      setInputValue(svgBox!, SVG_TEMPLATE_SVG);
      setInputValue(nameInput!, "Gemini Scientist");
    });
    clickButton(wizard, "Save to library", true);
    await flushAsync();
    expect(wizard.textContent).toContain('Saved "Gemini Scientist" to your character library');

    // Simulate a full page reload: wipe in-memory state and rehydrate from storage.
    useStudioStore.setState({ customCharacters: [] });
    resetDurableStorageForTest();
    await act(async () => {
      await hydrateDurableStorage({ force: true });
    });

    const reloadedNames = useStudioStore.getState().customCharacters.map((c) => c.name);
    expect(reloadedNames).toContain("Gemini Teacher");
    expect(reloadedNames).toContain("Gemini Scientist");

    // Open a brand-new project and verify both characters appear in CharacterPicker
    // ("Your characters") and in RiggingWizard ("Your character library").
    act(() => {
      useStudioStore.getState().newProject();
    });
    const picker = render(<CharacterPicker />);
    expect(picker.textContent).toContain("Your characters");
    expect(picker.textContent).toContain("Gemini Teacher");
    expect(picker.textContent).toContain("Gemini Scientist");
    expect(wizard.textContent).toContain("Gemini Teacher");
    expect(wizard.textContent).toContain("Gemini Scientist");
  });

  it("never confirms a save when all browser storage refuses the second custom character", async () => {
    const { adapter } = makeMemoryKv({ failWrites: true });
    setDurableKvAdapter(adapter);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError", "QuotaExceededError");
    });

    const wizard = render(<RiggingWizard />);
    clickButton(wizard, "SVG template", true);
    const svgBox = wizard.querySelector<HTMLTextAreaElement>('[aria-label="SVG markup"]')!;
    const nameInput = [...wizard.querySelectorAll<HTMLInputElement>("input[type='text']")].find(
      (i) => i.placeholder === "My character",
    )!;
    act(() => {
      setInputValue(svgBox, SVG_TEMPLATE_SVG);
      setInputValue(nameInput, "Gemini Scientist");
    });
    clickButton(wizard, "Save to library", true);
    await flushAsync();

    // Must NOT falsely confirm saving to library.
    expect(wizard.textContent).not.toContain('Saved "Gemini Scientist"');
    expect(wizard.textContent).not.toContain("It is available in every project");
    const alert = wizard.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert!.textContent).toMatch(/not safely saved/i);
    expect(alert!.textContent).toMatch(/session only/i);
  });
});

describe("Studio #373: project scenes survive close and reopen under storage pressure", () => {
  it("preserves a 2-scene project (10.0s) with custom characters across close, reload, and Continue Editing reopen", async () => {
    const { adapter } = makeMemoryKv();
    setDurableKvAdapter(adapter);

    // Simulate localStorage rejecting any write over 15 KB (so the initial
    // empty 1-scene project fits, but adding a custom character + 2nd scene
    // overflows localStorage — exactly the Gemini Rig Test mechanism).
    const origSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (value.length > 15_000) {
        throw new DOMException("QuotaExceededError", "QuotaExceededError");
      }
      return origSetItem.call(this, key, value);
    });

    // Step 1: Create and name "Gemini Rig Test" (1 empty 5.0s scene — fits in localStorage).
    const store = useStudioStore.getState();
    store.newProject();
    store.setProjectName("Gemini Rig Test");
    const rigProjectId = useStudioStore.getState().project.id;
    await flushAsync();

    // Step 2: Place a heavy custom character and add a second scene (2 scenes, 10.0s total).
    const bigChar = makeBigCustomDef("custom-scientist", "Gemini Scientist", 25_000);
    useStudioStore.getState().addObject(makeStudioCustomCharacter(bigChar));
    useStudioStore.getState().addScene();
    await flushAsync();

    const beforeClose = useStudioStore.getState().project;
    expect(beforeClose.name).toBe("Gemini Rig Test");
    expect(beforeClose.scenes).toHaveLength(2);
    expect(beforeClose.scenes.reduce((sum, s) => sum + s.durationMs, 0)).toBe(10_000);

    // Verify no stale 1-scene copy of "Gemini Rig Test" remained in localStorage library.
    const rawLsLib = JSON.parse(
      localStorage.getItem("finch-studio.project-library.v1.acct.guest") ?? "[]",
    ) as { project: { id: string; scenes: unknown[] } }[];
    const staleLsEntry = rawLsLib.find((e) => e.project.id === rigProjectId);
    expect(staleLsEntry).toBeUndefined();

    // Step 3: Start a separate project (closing "Gemini Rig Test"), then simulate reload.
    useStudioStore.getState().newProject();
    useStudioStore.getState().setProjectName("Other Project");
    await flushAsync();

    resetDurableStorageForTest();
    await act(async () => {
      await hydrateDurableStorage({ force: true });
    });

    // Step 4: Render FrontPage ("Continue Editing") and reopen "Gemini Rig Test".
    expect(readProjectLibrary().some((e) => e.project.id === rigProjectId)).toBe(true);
    const onOpenEditor = vi.fn();
    const hub = render(
      <FrontPage
        session={{ userId: "u1", email: "kavitest@example.com" }}
        onOpenEditor={onOpenEditor}
        onSignOut={() => {}}
      />,
    );
    const openRigBtn = [...hub.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label")?.includes("Open Gemini Rig Test"),
    );
    expect(openRigBtn).toBeTruthy();
    act(() => {
      openRigBtn!.click();
    });
    await flushAsync();

    const reopened = useStudioStore.getState().project;
    expect(onOpenEditor).toHaveBeenCalledTimes(1);
    expect(reopened.id).toBe(rigProjectId);
    expect(reopened.name).toBe("Gemini Rig Test");
    expect(reopened.scenes).toHaveLength(2);
    expect(reopened.scenes.reduce((sum, s) => sum + s.durationMs, 0)).toBe(10_000);
    expect(reopened.scenes[0].objects).toHaveLength(1);
  });

  it("restores the active 2-scene project after reload even when localStorage could not hold it", async () => {
    const { adapter } = makeMemoryKv();
    setDurableKvAdapter(adapter);

    const origSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (value.length > 15_000) {
        throw new DOMException("QuotaExceededError", "QuotaExceededError");
      }
      return origSetItem.call(this, key, value);
    });

    useStudioStore.getState().newProject();
    useStudioStore.getState().setProjectName("Gemini Rig Test");
    await flushAsync();
    useStudioStore
      .getState()
      .addObject(makeStudioCustomCharacter(makeBigCustomDef("c1", "Gemini Teacher", 25_000)));
    useStudioStore.getState().addScene();
    await flushAsync();

    // Simulate full reload back into the active project.
    useStudioStore.setState({
      project: { id: "placeholder", name: "Untitled video", scenes: [] },
    });
    resetDurableStorageForTest();
    await act(async () => {
      await hydrateDurableStorage({ force: true });
    });

    const restored = useStudioStore.getState().project;
    expect(restored.name).toBe("Gemini Rig Test");
    expect(restored.scenes).toHaveLength(2);
    expect(restored.scenes.reduce((sum, s) => sum + s.durationMs, 0)).toBe(10_000);
  });

  it("surfaces a storageWarning when neither localStorage nor IndexedDB can persist project edits", async () => {
    const { adapter } = makeMemoryKv({ failWrites: true });
    setDurableKvAdapter(adapter);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError", "QuotaExceededError");
    });

    useStudioStore.getState().addScene();
    await flushAsync();

    const warning = useStudioStore.getState().storageWarning;
    expect(warning).toBeTruthy();
    expect(warning).toMatch(/not safely saved/i);
  });
});

describe("Studio #373: storage-full snapshot & media fallback never confirms a save", () => {
  it("tells the user the snapshot is not safely saved instead of confirming when storage is full", async () => {
    const { adapter } = makeMemoryKv({ failWrites: true });
    setDurableKvAdapter(adapter);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError", "QuotaExceededError");
    });

    const panel = render(<LibraryPanel />);
    const input = panel.querySelector<HTMLInputElement>('input[placeholder="Snapshot name"]')!;
    act(() => {
      setInputValue(input, "Before render");
    });
    clickButton(panel, "Take snapshot", true);
    await flushAsync();

    // Must NOT confirm a save that did not persist.
    expect(panel.textContent).not.toContain('Saved "Before render".');
    const alert = panel.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert!.textContent).toMatch(/not safely saved/i);
    expect(alert!.textContent).toMatch(/session only/i);
    // The snapshot row itself is also visibly tagged as session-only.
    expect(panel.textContent).toContain("session only — not safely saved");
  });

  it("persists a snapshot to IndexedDB when localStorage is full and reloads it on remount", async () => {
    const { adapter } = makeMemoryKv();
    setDurableKvAdapter(adapter);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError", "QuotaExceededError");
    });

    const panel = render(<LibraryPanel />);
    const input = panel.querySelector<HTMLInputElement>('input[placeholder="Snapshot name"]')!;
    act(() => {
      setInputValue(input, "Durable snap");
    });
    clickButton(panel, "Take snapshot", true);
    await flushAsync();

    expect(panel.textContent).toContain('Saved "Durable snap".');
    expect(panel.querySelector('[role="alert"]')).toBeNull();

    // Remount a fresh LibraryPanel (simulating reload) and verify the snapshot returns.
    const reloadedPanel = render(<LibraryPanel />);
    await flushAsync();
    expect(reloadedPanel.textContent).toContain("Durable snap");
  });

  it("never confirms a saved scene group in MediaPanel when browser storage is full", () => {
    const first = makeStudioShape();
    useStudioStore.getState().addObject(first);
    useStudioStore.getState().selectObject(first.id);

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("QuotaExceededError", "QuotaExceededError");
    });

    const panel = render(<MediaPanel />);
    clickButton(panel, "Groups", true);
    const input = panel.querySelector<HTMLInputElement>('[aria-label="Saved group name"]')!;
    act(() => {
      setInputValue(input, "Callout");
    });
    clickButton(panel, "Save 1 selected");

    expect(panel.textContent).not.toContain('Saved "Callout" to your library.');
    const alert = panel.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert!.textContent).toMatch(/not safely saved/i);
  });
});
