// @vitest-environment jsdom
/**
 * Studio #638: a failed server render shows ONE plain-language
 * message, in the export panel only. The header bar must not
 * duplicate it, and raw service text (status codes, "refused the
 * job", service detail) must not appear anywhere in the UI.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PLAIN =
  "Server rendering is not available right now. You can still make your video here. Use the Download button below.";

const mocks = vi.hoisted(() => ({
  requestServerRender: vi.fn(),
}));

vi.mock("../serverRender.js", () => ({
  serverRenderConfigured: true,
  requestServerRender: mocks.requestServerRender,
  serverRenderFailureMessage: () => PLAIN,
}));

import { TopBar } from "../components/TopBar.js";
import { makeStarterProject, useStudioStore } from "../store.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

describe("#638 TopBar server render failure placement", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    useStudioStore.setState({ project: makeStarterProject("638 project") });
    mocks.requestServerRender.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("shows the plain failure once, in the export panel, never in the header", async () => {
    mocks.requestServerRender.mockRejectedValue(
      new Error("the render service refused the job (404): not found"),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => {
      root.render(<TopBar />);
    });
    const exportButton = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Export",
    );
    expect(exportButton).toBeTruthy();
    await act(async () => {
      exportButton!.click();
    });
    const serverButton = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Render on server",
    );
    expect(serverButton).toBeTruthy();
    await act(async () => {
      serverButton!.click();
    });

    const panelStatus = container.querySelector(".export-status");
    expect(panelStatus?.textContent).toBe(PLAIN);
    const headerStatus = container.querySelector(".topbar-status");
    expect(headerStatus?.textContent ?? "").not.toContain("Server rendering is not available");
    expect(container.textContent?.split(PLAIN).length - 1).toBe(1);
    expect(container.textContent).not.toContain("404");
    expect(container.textContent).not.toContain("refused the job");
    expect(container.textContent).not.toContain("Server render failed.");
  });
});
