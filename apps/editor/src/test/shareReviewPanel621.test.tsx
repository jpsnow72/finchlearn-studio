// @vitest-environment jsdom
/**
 * Studio #621 regression: the share-link toggle reflects local state only
 * after the registry write succeeds. A failed revocation must leave the
 * UI showing the still-active link rather than flipping to disabled.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

const supabaseMock = vi.hoisted(() => ({
  rpc: vi.fn(),
  rpcResult: {
    data: null as string | null,
    error: null as { message: string } | null,
  },
}));

vi.mock("../supabase", () => {
  function from(table: string) {
    const query = {
      select: () => query,
      eq: () => query,
      is: () => query,
      order: async () => ({
        data: table === "studio_share_links" ? [{ expires_at: "2099-01-01T00:00:00Z" }] : [],
        error: null,
      }),
    };
    return query;
  }
  return {
    supabaseEnabled: true,
    supabase: {
      rpc: supabaseMock.rpc,
      from,
    },
  };
});

import { ShareReviewPanel } from "../components/ShareReviewPanel";
import { makeStarterProject, useStudioStore } from "../store";


let container: HTMLDivElement | null = null;
let root: Root | null = null;

function mountPanel(): HTMLDivElement {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(<ShareReviewPanel tMs={0} reviewToken={null} />);
  });
  return container;
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  useStudioStore.setState({ project: makeStarterProject("Review") });
  supabaseMock.rpc.mockReset().mockImplementation(async () => supabaseMock.rpcResult);
  supabaseMock.rpcResult = { data: "link-1", error: null };
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  container?.remove();
  container = null;
});

describe("share review toggle (#621)", () => {
  it("flips to disabled after the registry write succeeds", async () => {
    const el = mountPanel();
    await flush();
    const toggle = [...el.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Disable link"),
    );
    expect(toggle).toBeDefined();
    expect(el.textContent).toContain("Expires");
    expect(el.textContent).not.toContain("Copy link");
    act(() => toggle!.click());
    await flush();
    expect(supabaseMock.rpc).toHaveBeenCalledWith("revoke_project_review_links", {
      p_project_id: useStudioStore.getState().project.id,
    });
    const buttons = [...el.querySelectorAll("button")].map((b) => b.textContent ?? "");
    expect(buttons.some((t) => t.includes("Create review link"))).toBe(true);
  });

  it("keeps the link active when a revocation write fails", async () => {
    supabaseMock.rpcResult = { data: null, error: { message: "revocation failed" } };
    const el = mountPanel();
    await flush();
    const toggle = [...el.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Disable link"),
    );
    expect(toggle).toBeDefined();
    expect(el.textContent).toContain("Expires");
    expect(el.textContent).not.toContain("Copy link");
    act(() => toggle!.click());
    await flush();
    // The UI still shows the active link and surfaces the failure.
    const buttons = [...el.querySelectorAll("button")].map((b) => b.textContent ?? "");
    expect(buttons.some((t) => t.includes("Disable link"))).toBe(true);
    expect(buttons.some((t) => t.includes("Create review link"))).toBe(false);
    expect(el.querySelector('[role="alert"]')?.textContent).toBe("revocation failed");
  });
});
