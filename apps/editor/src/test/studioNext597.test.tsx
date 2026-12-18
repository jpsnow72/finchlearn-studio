// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaAsset } from "@finch-studio/media";
import type { EmbedContext } from "../embed";
import { FilmCraftStudioFrame } from "../components/FilmCraftStudioFrame";
import {
  addClip,
  clipFromAsset,
  emptyNleState,
  sequenceDurationMs,
} from "../studio-next/nleState";
import {
  readBlobBytes,
  validateMp4Bytes,
} from "../studio-next/nleVideoExport";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE_ASSET: MediaAsset = {
  id: "asset-597-1",
  source: "user",
  kind: "video",
  name: "Safety drill.mp4",
  durationMs: 6000,
  tags: ["safety"],
};

const SAMPLE_EMBED: EmbedContext = {
  courseId: "course-597",
  blockId: "block-597",
  mode: "edit",
  projectId: "proj-597",
  returnOrigin: "https://finchlearn.com",
  returnUrl: "https://finchlearn.com/courses/597",
  userId: "user-597",
  nonce: "nonce-597",
  issuedAt: 1700000000,
  expiresAt: 1700003600,
};

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(props: Parameters<typeof FilmCraftStudioFrame>[0] = {}): HTMLDivElement {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(<FilmCraftStudioFrame {...props} />);
  });
  return container;
}

function unmountCurrent() {
  if (root) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  if (container) {
    container.remove();
    container = null;
  }
}

async function flushAsync(turns = 3) {
  for (let i = 0; i < turns; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  unmountCurrent();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("Studio #597: Simple & Advanced shell export, sync, rail, context menus, 508, and clamping", () => {
  it("P0: delivers real validated MP4 bytes on Export to library, Download MP4, and Save and Return", async () => {
    const written = new Map<string, Blob | string | Uint8Array>();
    let downloadedBlob: Blob | null = null;
    let downloadedName = "";
    const postMessage = vi.fn();
    vi.stubGlobal("opener", { postMessage });

    let seeded = emptyNleState();
    seeded = { ...seeded, projectName: "Rip Current Safety" };
    seeded = addClip(seeded, clipFromAsset(SAMPLE_ASSET, 0));

    const el = mount({
      initialState: seeded,
      localLibraryItems: [SAMPLE_ASSET],
      embedContext: SAMPLE_EMBED,
      embedEnabled: true,
      onMp4Downloaded: (blob, fileName) => {
        downloadedBlob = blob;
        downloadedName = fileName;
      },
      artifactWriter: {
        put: async (key, body) => {
          written.set(key, body as Blob | string | Uint8Array);
        },
      },
    });

    // 1. Download MP4 delivers real ISO-BMFF H.264 MP4 bytes
    const downloadBtn = el.querySelector<HTMLButtonElement>('[data-testid="filmcraft-download-mp4-btn"]');
    expect(downloadBtn).not.toBeNull();
    act(() => downloadBtn!.click());
    await flushAsync();

    expect(downloadedBlob).not.toBeNull();
    expect(downloadedName).toBe("rip-current-safety.mp4");
    const dlBytes = await readBlobBytes(downloadedBlob!);
    expect(dlBytes.byteLength).toBeGreaterThan(1024);
    expect(validateMp4Bytes(dlBytes)).toEqual({ valid: true });

    // 2. Export to library writes real validated MP4 bytes to delivery.mp4
    const exportBtn = Array.from(el.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Export to library",
    );
    expect(exportBtn).toBeDefined();
    act(() => exportBtn!.click());
    await flushAsync();

    const deliveryEntry = Array.from(written.entries()).find(([k]) => k.endsWith("/delivery.mp4"));
    expect(deliveryEntry).toBeDefined();
    const deliveryBody = deliveryEntry![1];
    const deliveryBytes =
      deliveryBody instanceof Blob
        ? await readBlobBytes(deliveryBody)
        : deliveryBody instanceof Uint8Array
          ? deliveryBody
          : new TextEncoder().encode(String(deliveryBody));
    expect(deliveryBytes.byteLength).toBeGreaterThan(1024);
    expect(validateMp4Bytes(deliveryBytes)).toEqual({ valid: true });

    // 3. Save and Return writes real MP4 bytes and posts renderState: "ready"
    written.clear();
    const saveReturnBtn = el.querySelector<HTMLButtonElement>('[data-testid="filmcraft-save-and-return-btn"]');
    expect(saveReturnBtn).not.toBeNull();
    act(() => saveReturnBtn!.click());
    await flushAsync();

    const readyCalls = postMessage.mock.calls.filter(([msg]) => msg?.renderState === "ready");
    expect(readyCalls.length).toBe(1);
    expect(readyCalls[0][0].objectKey).toMatch(/\/delivery\.mp4$/);
    expect(readyCalls[0][0].mp4Url).toMatch(/\/delivery\.mp4$/);
    const saveDelivery = Array.from(written.entries()).find(([k]) => k.endsWith("/delivery.mp4"));
    expect(saveDelivery).toBeDefined();
  });

  it("P0: fails closed without success notes when library writer is disconnected or MP4 payload is empty/placeholder", async () => {
    let seeded = emptyNleState();
    seeded = addClip(seeded, clipFromAsset(SAMPLE_ASSET, 0));

    // Disconnected writer
    const el = mount({
      initialState: seeded,
      localLibraryItems: [SAMPLE_ASSET],
      artifactWriter: null,
      embedContext: SAMPLE_EMBED,
      embedEnabled: true,
    });

    const exportBtn = Array.from(el.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Export to library",
    )!;
    act(() => exportBtn.click());
    await flushAsync();

    const note = el.querySelector('[data-testid="studio-next-note"]')?.textContent ?? "";
    expect(note).toContain("Export to shared library is not connected");
    expect(note).not.toContain("pickable from the course editor");
    expect(el.querySelector('[data-testid="filmcraft-export-history"]')).toBeNull();

    // Save and Return without artifactWriter fails closed in status note without posting "ready"
    const saveReturnBtn = el.querySelector<HTMLButtonElement>('[data-testid="filmcraft-save-and-return-btn"]')!;
    act(() => saveReturnBtn.click());
    await flushAsync();
    const saveNote = el.querySelector('[data-testid="studio-next-note"]')?.textContent ?? "";
    expect(saveNote).toContain("shared MP4 upload is not connected");

    unmountCurrent();

    // Placeholder / non-MP4 payload rejected even when artifactWriter is connected
    const puts: string[] = [];
    const elBad = mount({
      initialState: seeded,
      localLibraryItems: [SAMPLE_ASSET],
      renderMp4: async () => new Blob(["placeholder-not-an-mp4"], { type: "video/mp4" }),
      artifactWriter: {
        put: async (key) => {
          puts.push(key);
        },
      },
    });
    const exportBtn2 = Array.from(elBad.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Export to library",
    )!;
    act(() => exportBtn2.click());
    await flushAsync();

    expect(puts).toHaveLength(0);
    expect(elBad.querySelector('[data-testid="studio-next-note"]')?.textContent).toContain("Export failed:");
    expect(elBad.querySelector('[data-testid="filmcraft-export-history"]')).toBeNull();
  });

  it("P0: removes demo title and internal debug copy, syncs Simple <-> Advanced, and persists across reload", async () => {
    const persistKey = "test.studio597.persist.v1";
    const el = mount({
      persistKey,
      localLibraryItems: [SAMPLE_ASSET],
    });

    // Verify clean user-facing copy in Simple
    const simpleText = el.textContent ?? "";
    expect(simpleText).not.toContain("Q4 Onboarding Explainer");
    expect(simpleText).not.toContain("studio-next");
    expect(simpleText).not.toContain("CraftHostIframeViewport");
    expect(simpleText).not.toContain("postMessage Bridge");
    expect(simpleText).not.toContain("COOP/COEP");

    // Edit in Simple: rename title, insert clip, add caption
    const titleInput = el.querySelector<HTMLInputElement>('[data-testid="simple-project-title-input"]')!;
    expect(titleInput.value).toBe("Untitled video");
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(titleInput, "Field Lab Walkthrough");
      titleInput.dispatchEvent(new Event("input", { bubbles: true }));
      titleInput.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const insertBtn = el.querySelector<HTMLButtonElement>(
      `[aria-label="Insert ${SAMPLE_ASSET.name} on the timeline"]`,
    )!;
    act(() => insertBtn.click());

    // Switch to Advanced
    const advSwitch = el.querySelector<HTMLButtonElement>('[data-testid="open-in-advanced-btn"]')!;
    act(() => advSwitch.click());

    // Verify clean user-facing copy in Advanced & synced project title + clip
    const advText = el.textContent ?? "";
    expect(advText).not.toContain("Q4 Onboarding Explainer");
    expect(advText).not.toContain("CraftHostIframeViewport");
    expect(advText).not.toContain("postMessage Bridge");
    expect(advText).not.toContain("COOP/COEP");
    expect(advText).not.toContain("Course Media R2");
    expect(advText).not.toContain("Shared R2");

    const advTitle = el.querySelector<HTMLInputElement>('[data-testid="advanced-project-title-input"]')!;
    expect(advTitle.value).toBe("Field Lab Walkthrough");
    expect(advText).toContain("Safety drill.mp4");

    // Edit in Advanced: open Text rail panel and add a Title Overlay, then open Captions panel and add a caption
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="rail-category-text"]')!.click();
    });
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="rail-text-add-btn"]')!.click();
    });
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="rail-category-captions"]')!.click();
    });
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="rail-captions-add-btn"]')!.click();
    });

    // Save project explicitly and simulate page reload (unmount + fresh mount with same persistKey)
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="advanced-save-project-btn"]')!.click();
    });

    unmountCurrent();

    const written = new Map<string, Blob | string | Uint8Array>();
    const reloaded = mount({
      persistKey,
      localLibraryItems: [SAMPLE_ASSET],
      artifactWriter: {
        put: async (key, body) => {
          written.set(key, body as Blob | string | Uint8Array);
        },
      },
    });

    // Reloaded session restores Advanced mode, project title, original clip, title overlay, and caption
    const reloadedTitle = reloaded.querySelector<HTMLInputElement>('[data-testid="advanced-project-title-input"]');
    expect(reloadedTitle?.value).toBe("Field Lab Walkthrough");
    expect(reloaded.textContent).toContain("Safety drill.mp4");
    expect(reloaded.textContent).toContain("508 Preflight: Captions Synced");

    // Switch back to Simple and export to verify two-way sync + exported asset integrity
    act(() => {
      reloaded.querySelector<HTMLButtonElement>('[data-testid="back-to-simple-btn"]')!.click();
    });
    expect(reloaded.querySelector<HTMLInputElement>('[data-testid="simple-project-title-input"]')?.value).toBe(
      "Field Lab Walkthrough",
    );

    const exportBtn = Array.from(reloaded.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Export to library",
    )!;
    act(() => exportBtn.click());
    await flushAsync();

    const fcprojEntry = Array.from(written.entries()).find(([k]) => k.endsWith("/source.fcproj"));
    expect(fcprojEntry).toBeDefined();
    const fcprojText = new TextDecoder().decode(await readBlobBytes(fcprojEntry![1] as Blob));
    expect(fcprojText).toContain("Field Lab Walkthrough");

    const mp4Entry = Array.from(written.entries()).find(([k]) => k.endsWith("/delivery.mp4"));
    expect(mp4Entry).toBeDefined();
    const mp4Bytes = await readBlobBytes(mp4Entry![1] as Blob);
    expect(validateMp4Bytes(mp4Bytes)).toEqual({ valid: true });
  });

  it("P1: opens each Advanced rail category (Media, Scenes, Audio, Text, Captions, Effects) with working controls", () => {
    let seeded = emptyNleState();
    seeded = addClip(seeded, clipFromAsset(SAMPLE_ASSET, 0));

    const el = mount({
      initialMode: "advanced",
      initialState: seeded,
      localLibraryItems: [SAMPLE_ASSET],
    });

    const categories: Array<{ id: string; heading: string }> = [
      { id: "media", heading: "Media" },
      { id: "scenes", heading: "Scenes" },
      { id: "audio", heading: "Audio" },
      { id: "text", heading: "Text" },
      { id: "captions", heading: "Captions" },
      { id: "effects", heading: "Effects" },
    ];

    for (const cat of categories) {
      const btn = el.querySelector<HTMLButtonElement>(`[data-testid="rail-category-${cat.id}"]`);
      expect(btn).not.toBeNull();
      act(() => btn!.click());
      const panel = el.querySelector(`[data-testid="rail-panel-${cat.id}"]`);
      expect(panel).not.toBeNull();
      expect(panel?.querySelector("h2")?.textContent).toBe(cat.heading);
    }

    // Exercise working controls across Scenes, Audio, Text, Captions, and Effects
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="rail-category-scenes"]')!.click());
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="rail-scenes-add-marker-btn"]')!.click());
    expect(el.querySelector('[data-testid="rail-panel-scenes"]')?.textContent).toContain("M1");

    act(() => el.querySelector<HTMLButtonElement>('[data-testid="rail-category-audio"]')!.click());
    const duckSwitch = el.querySelector<HTMLButtonElement>('[data-testid="rail-audio-autoduck-switch"]')!;
    const beforeChecked = duckSwitch.getAttribute("aria-checked");
    act(() => duckSwitch.click());
    expect(duckSwitch.getAttribute("aria-checked")).not.toBe(beforeChecked);

    act(() => el.querySelector<HTMLButtonElement>('[data-testid="rail-category-text"]')!.click());
    const clipsBefore = el.querySelectorAll(".fc-clip").length;
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="rail-text-add-btn"]')!.click());
    expect(el.querySelectorAll(".fc-clip").length).toBeGreaterThan(clipsBefore);

    act(() => el.querySelector<HTMLButtonElement>('[data-testid="rail-category-captions"]')!.click());
    const cuesBefore = el.querySelectorAll('[data-testid="rail-panel-captions"] input[type="text"]').length;
    act(() => el.querySelector<HTMLButtonElement>('[data-testid="rail-captions-add-btn"]')!.click());
    expect(el.querySelectorAll('[data-testid="rail-panel-captions"] input[type="text"]').length).toBe(
      cuesBefore + 1,
    );

    act(() => el.querySelector<HTMLButtonElement>('[data-testid="rail-category-effects"]')!.click());
    const warmBtn = el.querySelector<HTMLButtonElement>('[data-testid="rail-effect-grade-warm"]')!;
    act(() => warmBtn.click());
    expect(warmBtn.getAttribute("aria-pressed")).toBe("true");
  });

  it("P1: renders Simple empty state for Pat with local Upload video, guided first split, and save destination note", async () => {
    const el = mount();

    const emptyState = el.querySelector('[data-testid="simple-empty-state"]');
    expect(emptyState).not.toBeNull();
    expect(emptyState?.textContent).toContain("Upload video");
    expect(emptyState?.textContent).toContain("First edit:");

    const destNote = el.querySelector('[data-testid="simple-save-destination-note"]');
    expect(destNote).not.toBeNull();
    expect(destNote?.textContent).toContain("Where your video goes:");

    // Local upload works without requiring cloud sign-in (libraryClient is null)
    const fileInput = el.querySelector<HTMLInputElement>('[data-testid="simple-empty-file-input"]')!;
    expect(fileInput).not.toBeNull();
    const sampleFile = new File([new Uint8Array([0, 1, 2, 3])], "pat-intro.mp4", {
      type: "video/mp4",
    });
    await act(async () => {
      Object.defineProperty(fileInput, "files", {
        value: [sampleFile],
        configurable: true,
      });
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flushAsync(5);

    expect(el.querySelector('[data-testid="simple-empty-state"]')).toBeNull();
    expect(el.querySelectorAll(".nle-lane .timeline-clip").length).toBe(1);

    // Guided first edit: Split clip at midpoint
    const guidedSplit = el.querySelector<HTMLButtonElement>('[data-testid="simple-guided-split-btn"]');
    expect(guidedSplit).not.toBeNull();
    act(() => guidedSplit!.click());
    expect(el.querySelectorAll(".nle-lane .timeline-clip").length).toBe(2);
  });

  it("P1: provides right-click and Shift+F10 context menus on timeline clips, preview, and media items", () => {
    let seeded = emptyNleState();
    seeded = addClip(seeded, clipFromAsset(SAMPLE_ASSET, 0));

    const el = mount({
      initialState: seeded,
      localLibraryItems: [SAMPLE_ASSET],
    });

    // 1. Media rail item right-click -> Insert at playhead
    const mediaCard = el.querySelector<HTMLElement>(".finch-media-card")!;
    act(() => {
      mediaCard.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 120 }),
      );
    });
    let menu = el.querySelector('[data-testid="nle-context-menu"]');
    expect(menu).not.toBeNull();
    const insertAction = Array.from(menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
      (b) => b.textContent?.includes("Insert at playhead"),
    )!;
    act(() => insertAction.click());
    expect(el.querySelectorAll(".nle-lane .timeline-clip").length).toBe(2);

    // 2. Preview stage keyboard Shift+F10 -> Add caption at playhead
    const previewMonitor = el.querySelector<HTMLElement>(".nle-preview-screen")!;
    act(() => {
      previewMonitor.dispatchEvent(
        new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true }),
      );
    });
    menu = el.querySelector('[data-testid="nle-context-menu"]');
    expect(menu).not.toBeNull();
    const addCapAction = Array.from(menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
      (b) => b.textContent?.includes("Add caption"),
    )!;
    act(() => addCapAction.click());
    expect(el.querySelectorAll('[data-testid="track-cc1"] .timeline-clip').length).toBe(1);

    // 3. Timeline clip right-click -> Duplicate clip
    const clipNode = el.querySelector<HTMLElement>('[data-testid="track-v1"] .timeline-clip')!;
    act(() => {
      clipNode.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 200, clientY: 500 }),
      );
    });
    menu = el.querySelector('[data-testid="nle-context-menu"]');
    expect(menu).not.toBeNull();
    const dupAction = Array.from(menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
      (b) => b.textContent?.includes("Duplicate"),
    )!;
    act(() => dupAction.click());
    expect(el.querySelectorAll('[data-testid="track-v1"] .timeline-clip').length).toBe(3);
  });

  it("P1 & P2: reports honest 508 preflight status, honest 00:00 empty duration, and clamps playhead to sequence duration", () => {
    // Empty Simple
    const el = mount();
    expect(el.querySelector('[data-testid="preview-stage"]')?.textContent).toContain("00:00 / 00:00");

    // Empty ruler click stays clamped at 00:00
    const simpleRuler = el.querySelector<HTMLElement>('[data-testid="timeline-ruler"]')!;
    vi.spyOn(simpleRuler, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: 500,
      height: 28,
      right: 500,
      bottom: 28,
      toJSON: () => ({}),
    });
    act(() => {
      simpleRuler.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 450 }));
    });
    expect(el.querySelector('[data-testid="preview-stage"]')?.textContent).toContain("00:00 / 00:00");

    // Switch to empty Advanced: honest 00:00.00 and honest 508 preflight (no "Section 508 Check: Passed")
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="open-in-advanced-btn"]')!.click();
    });
    expect(el.textContent).not.toContain("Section 508 Check: Passed");
    expect(el.querySelector('[data-testid="section-508-pill"]')?.textContent).toContain(
      "508 Preflight: Add Media",
    );
    expect(el.querySelector('[data-testid="program-monitor"]')?.textContent).toContain(
      "00:00.00 / 00:00.00",
    );

    unmountCurrent();

    // Seeded 6.00s sequence: verify ruler click way past 6.00s clamps to 00:06.00
    let seeded = emptyNleState();
    seeded = addClip(seeded, clipFromAsset(SAMPLE_ASSET, 0));
    expect(sequenceDurationMs(seeded)).toBe(6000);

    const elSeeded = mount({
      initialMode: "advanced",
      initialState: seeded,
      localLibraryItems: [SAMPLE_ASSET],
    });
    expect(elSeeded.querySelector('[data-testid="section-508-pill"]')?.textContent).toContain(
      "508 Preflight: Needs Captions",
    );

    const advRuler = elSeeded.querySelector<HTMLElement>('[data-testid="advanced-timeline-ruler"]')!;
    vi.spyOn(advRuler, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: 600,
      height: 28,
      right: 600,
      bottom: 28,
      toJSON: () => ({}),
    });
    // Click near right edge of 15s grid (clientX = 580 -> ~14.5s > 6.0s sequence duration)
    act(() => {
      advRuler.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 580 }));
    });
    expect(elSeeded.querySelector('[data-testid="program-monitor"]')?.textContent).toContain(
      "00:06.00 / 00:06.00",
    );
  });
});
