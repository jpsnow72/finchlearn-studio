// @vitest-environment jsdom
/**
 * Studio #630 regression: Advanced autosave must not overwrite its
 * own recovery copy.
 *
 * Session 1 saved only into IndexedDB because localStorage refused.
 * On restart localStorage is writable again: the frame used to
 * autosave its fresh (empty) visible state on mount, stamping it
 * with a current savedAt that outranked the IndexedDB copy, so the
 * durable restore never surfaced and the edits were lost. Autosave
 * is now gated on the initial durable restore, and edits made while
 * that restore is pending are preserved instead of clobbered.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FilmCraftStudioFrame } from "../components/FilmCraftStudioFrame";
import { serializeStudioNextProject } from "../studio-next/projectPersistence";
import { emptyNleState } from "../studio-next/nleState";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

/** Minimal IndexedDB stub, mirroring projectPersistence618.test.ts. */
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
            put: (value: unknown, key: string) => {
              values.set(key, value);
              return {};
            },
          };
        },
        set oncomplete(_fn: (() => void) | null) {},
        set onerror(_fn: (() => void) | null) {},
        set onabort(_fn: (() => void) | null) {},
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

async function flushAsync(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(persistKey: string): HTMLDivElement {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(<FilmCraftStudioFrame persistKey={persistKey} />);
  });
  return container;
}

function titleInput(el: HTMLElement): HTMLInputElement {
  const input = el.querySelector<HTMLInputElement>(
    "[data-testid='simple-project-title-input']",
  );
  if (!input) throw new Error("Missing title input");
  return input;
}

function setTitle(input: HTMLInputElement, value: string): void {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
  localStorage.clear();
  delete (globalThis as Record<string, unknown>).indexedDB;
});

describe("Studio #630 Advanced restore race", () => {
  it("IndexedDB backed edits survive a restart where localStorage is writable again", async () => {
    const key = "test.630.restore.v1";
    const values = new Map<string, unknown>();
    installFakeIndexedDb(values);
    values.set(
      `project:${key}`,
      envelopeFor("Recovered Durable Cut", "2026-12-20T00:00:00.000Z"),
    );
    expect(localStorage.getItem(key)).toBeNull();

    const el = mount(key);
    await flushAsync();

    expect(titleInput(el).value).toBe("Recovered Durable Cut");
    const written = JSON.parse(localStorage.getItem(key) ?? "{}") as {
      ocf?: unknown;
    };
    expect(JSON.stringify(written)).toContain("Recovered Durable Cut");
  });

  it("preserves edits made while the durable restore is pending", async () => {
    const key = "test.630.restore.v2";
    const values = new Map<string, unknown>();
    installFakeIndexedDb(values);
    values.set(
      `project:${key}`,
      envelopeFor("Older Durable Cut", "2026-12-20T00:00:00.000Z"),
    );

    const el = mount(key);
    // Edit before the async IndexedDB restore can settle.
    setTitle(titleInput(el), "Edited While Restoring");
    await flushAsync();

    expect(titleInput(el).value).toBe("Edited While Restoring");
    const written = JSON.parse(localStorage.getItem(key) ?? "{}") as unknown;
    expect(JSON.stringify(written)).toContain("Edited While Restoring");
    expect(JSON.stringify(written)).not.toContain("Older Durable Cut");
  });
});
