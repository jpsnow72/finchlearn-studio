// @vitest-environment jsdom
/**
 * Studio #621 regression: ShareReviewPanel must be mounted from real
 * production editor surfaces, not only from tests. The Advanced
 * "Share Review Link" button used to flip its own label and copy
 * nothing; it now opens the real panel in a drawer. The standalone
 * TopBar and the FilmCraft Simple header carry the same entry.
 * Guests and external reviewers must never reach the enable control,
 * and disable then re-enable must rotate the token through the
 * mounted UI.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../supabase", () => {
  const query = {
    select: () => query,
    update: () => query,
    eq: () => query,
    is: () => query,
    order: async () => ({ data: [], error: null }),
  };
  return {
    supabaseEnabled: true,
    supabase: {
      rpc: async () => ({ data: "link-1", error: null }),
      from: () => query,
      auth: {
        getUser: async () => ({ data: { user: null } }),
        onAuthStateChange: () => ({
          data: { subscription: { unsubscribe: () => undefined } },
        }),
      },
    },
    currentSession: async () => null,
    signIn: async () => {
      throw new Error("not used");
    },
    signInWithGoogle: async () => undefined,
    signOut: async () => undefined,
  };
});

import { TopBar } from "../components/TopBar";
import { FilmCraftStudioFrame } from "../components/FilmCraftStudioFrame";
import { ShareReviewerPage } from "../shell";
import { makeStarterProject, useStudioStore } from "../store";
import { getProjectReview, parseShareReviewToken } from "../shareReview";
import { resetAccountScopeForTest, setAccountScope } from "../accountScope";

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

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function buttonByText(el: HTMLElement, text: string): HTMLButtonElement {
  const button = [...el.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(text),
  );
  if (!button) throw new Error(`Missing button: ${text}`);
  return button;
}

function shareUrlToken(el: HTMLElement): string | null {
  const input = el.querySelector<HTMLInputElement>(
    'input[aria-label="Share review URL"]',
  );
  if (!input) return null;
  return parseShareReviewToken(new URL(input.value).search);
}

beforeEach(() => {
  localStorage.clear();
  useStudioStore.setState({
    project: makeStarterProject("Review mount"),
    embedContext: null,
    embedObjectId: null,
  });
  setAccountScope("owner-1");
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
  resetAccountScopeForTest();
});

describe("share review production mount (#621)", () => {
  it("standalone TopBar opens the real panel and rotates the token on re-enable", async () => {
    const el = mount(<TopBar tMs={0} />);
    await flush();
    // Progressive disclosure: no panel until the entry is opened.
    expect(el.querySelector('[data-testid="share-review-panel"]')).toBeNull();

    const entry = el.querySelector<HTMLButtonElement>(
      '[data-testid="topbar-share-review-btn"]',
    );
    expect(entry).not.toBeNull();
    expect(entry!.getAttribute("aria-expanded")).toBe("false");
    act(() => entry!.click());
    await flush();

    const panel = el.querySelector('[data-testid="share-review-panel"]');
    expect(panel).not.toBeNull();
    expect(entry!.getAttribute("aria-expanded")).toBe("true");

    act(() => buttonByText(el, "Create review link").click());
    await flush();
    const firstToken = shareUrlToken(el);
    expect(firstToken).toBeTruthy();
    expect(getProjectReview(useStudioStore.getState().project).share?.enabled).toBe(
      true,
    );

    act(() => buttonByText(el, "Disable link").click());
    await flush();
    expect(shareUrlToken(el)).toBeNull();
    expect(getProjectReview(useStudioStore.getState().project).share?.enabled).toBe(
      false,
    );

    act(() => buttonByText(el, "Create review link").click());
    await flush();
    const secondToken = shareUrlToken(el);
    expect(secondToken).toBeTruthy();
    expect(secondToken).not.toBe(firstToken);
  });

  it("Advanced Share Review Link opens the panel instead of flipping a label", async () => {
    const el = mount(
      <FilmCraftStudioFrame
        initialMode="advanced"
        ownerId="owner-1"
        localLibraryItems={[]}
        hostOrigin="https://studio.finchlearn.com"
        frameBase="https://filmcraft.finchlearn.com/"
      />,
    );
    await flush();
    const entry = el.querySelector<HTMLButtonElement>(
      '[data-testid="advanced-share-review-btn"]',
    );
    expect(entry).not.toBeNull();
    expect(entry!.textContent).toContain("Share Review Link");
    act(() => entry!.click());
    await flush();
    expect(el.querySelector('[data-testid="share-review-panel"]')).not.toBeNull();
    expect(el.textContent).not.toContain("Review Link Ready");
    expect(buttonByText(el, "Create review link")).toBeTruthy();
  });

  it("Simple header carries the same entry next to export actions", async () => {
    const el = mount(
      <FilmCraftStudioFrame
        initialMode="simple"
        ownerId="owner-1"
        localLibraryItems={[]}
        hostOrigin="https://studio.finchlearn.com"
        frameBase="https://filmcraft.finchlearn.com/"
      />,
    );
    await flush();
    const entry = el.querySelector<HTMLButtonElement>(
      '[data-testid="filmcraft-share-review-btn"]',
    );
    expect(entry).not.toBeNull();
    act(() => entry!.click());
    await flush();
    expect(el.querySelector('[data-testid="share-review-panel"]')).not.toBeNull();
    expect(buttonByText(el, "Create review link")).toBeTruthy();
  });

  it("a guest cannot enable a review link from the Simple surface", async () => {
    const el = mount(
      <FilmCraftStudioFrame
        initialMode="simple"
        ownerId="guest"
        localLibraryItems={[]}
        hostOrigin="https://studio.finchlearn.com"
        frameBase="https://filmcraft.finchlearn.com/"
      />,
    );
    await flush();
    act(() =>
      el
        .querySelector<HTMLButtonElement>(
          '[data-testid="filmcraft-share-review-btn"]',
        )!
        .click(),
    );
    await flush();
    expect(el.querySelector('[data-testid="share-review-panel"]')).not.toBeNull();
    const labels = [...el.querySelectorAll("button")].map(
      (b) => b.textContent ?? "",
    );
    expect(labels.some((t) => t.includes("Create review link"))).toBe(false);
    expect(labels.some((t) => t.includes("Disable link"))).toBe(false);
    expect(el.textContent).toContain("Sign in as the project owner");
    expect(getProjectReview(useStudioStore.getState().project).share).toBeUndefined();
  });

  it("an external reviewer token view has comments but no owner controls", async () => {
    const el = mount(<ShareReviewerPage token="reviewer-token-1" />);
    await flush();
    expect(el.querySelector('[data-testid="share-review-panel"]')).not.toBeNull();
    const labels = [...el.querySelectorAll("button")].map(
      (b) => b.textContent ?? "",
    );
    expect(labels.some((t) => t.includes("Create review link"))).toBe(false);
    expect(labels.some((t) => t.includes("Disable link"))).toBe(false);
    expect(labels.some((t) => t.includes("Copy link"))).toBe(false);
    expect(labels.some((t) => t.includes("Add comment"))).toBe(true);
  });

  it("Escape closes the drawer and returns focus to the entry", async () => {
    const el = mount(<TopBar tMs={0} />);
    await flush();
    const entry = el.querySelector<HTMLButtonElement>(
      '[data-testid="topbar-share-review-btn"]',
    )!;
    act(() => entry.click());
    await flush();
    const drawer = el.querySelector<HTMLElement>(".share-review-drawer");
    expect(drawer).not.toBeNull();
    expect(drawer!.contains(document.activeElement)).toBe(true);
    act(() => {
      drawer!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    await flush();
    expect(el.querySelector(".share-review-drawer")).toBeNull();
    expect(document.activeElement).toBe(entry);
    expect(entry.getAttribute("aria-expanded")).toBe("false");
  });

  it("production components mount the entry and the fake label flip is gone", () => {
    const read = (rel: string) =>
      readFileSync(resolve(__dirname, rel), "utf8");
    expect(read("../components/TopBar.tsx")).toContain("ShareReviewEntry");
    expect(read("../components/FilmCraftStudioFrame.tsx")).toContain(
      "ShareReviewEntry",
    );
    const advanced = read("../components/FilmCraftAdvancedEditor.tsx");
    expect(advanced).toContain("ShareReviewEntry");
    expect(advanced).not.toContain("reviewCopied");
    expect(advanced).not.toContain("Review Link Ready");
  });

  it("drawer CSS caps width at the viewport and keeps a visible focus ring", () => {
    const css = readFileSync(resolve(__dirname, "../studio.css"), "utf8");
    const start = css.indexOf(".share-review-overlay");
    expect(start).toBeGreaterThan(-1);
    const block = css.slice(start, start + 2600);
    expect(block).toContain("width: min(420px, 100vw)");
    expect(block).toContain("box-sizing: border-box");
    expect(block).toContain("overflow-x: hidden");
    expect(block).toContain("background: var(--bg2)");
    expect(block).toContain("color: var(--text)");
    expect(block).toContain(":focus-visible");
  });
});
