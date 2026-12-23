// @vitest-environment jsdom
/**
 * Studio hub actions (issues #634, #635):
 * - #635: the New Project creation CTA leads the hub from the header,
 *   before the Continue Editing list, so it is reachable at phone
 *   widths without scrolling past the project cards.
 * - #634: the project card Delete button carries subordinate
 *   destructive styling (the shell-card-delete class), never the
 *   primary styling Open carries. Its click behavior is the #574
 *   two-step confirm: the first click only arms an inline confirm,
 *   nothing is deleted until "Delete project" is clicked, and Cancel
 *   backs out with the project untouched. There is no undo.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FrontPage } from "../shell.js";
import { makeStarterProject, useStudioStore } from "../store.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

describe("hub actions (#634, #635)", () => {
  let container: HTMLDivElement;
  let root: Root;
  const onOpenEditor = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    onOpenEditor.mockClear();
    useStudioStore.getState().loadProject(makeStarterProject("Hub Actions Check"));
    container = document.createElement("div");
    root = createRoot(container);
    act(() => {
      root.render(
        <FrontPage
          session={{ userId: "u1", email: "kavitest@example.com" }}
          onOpenEditor={onOpenEditor}
          onSignOut={() => {}}
        />,
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
  });

  const buttons = () => [...container.querySelectorAll("button")];
  const byText = (text: string) =>
    buttons().find((b) => b.textContent?.trim() === text);

  it("puts the only New Project button in the header, before the project list (#635)", () => {
    const matches = buttons().filter((b) => b.textContent?.includes("New Project"));
    expect(matches).toHaveLength(1);
    const header = container.querySelector("header.shell-header");
    expect(header).not.toBeNull();
    expect(header!.contains(matches[0])).toBe(true);
    const heading = [...container.querySelectorAll("h2")].find(
      (h) => h.textContent === "Continue Editing",
    );
    expect(heading).toBeDefined();
    // Header button precedes the Continue Editing list in DOM order,
    // so it is on screen at 390px before any project card.
    expect(
      matches[0].compareDocumentPosition(heading!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("styles Delete as subordinate destructive, distinct from Open (#634)", () => {
    const del = byText("Delete");
    const open = buttons().find((b) => b.textContent?.trim() === "Open");
    expect(del).toBeDefined();
    expect(open).toBeDefined();
    expect(del!.classList.contains("shell-card-delete")).toBe(true);
    expect(open!.classList.contains("shell-card-delete")).toBe(false);
  });

  it("deletes only after the inline confirm, and Cancel backs out (#634, #574)", () => {
    const cardOf = () =>
      [...container.querySelectorAll(".shell-card")].find((c) =>
        c.textContent?.includes("Hub Actions Check"),
      );
    expect(cardOf()).toBeDefined();

    // First click arms the confirm only: project still listed.
    act(() => byText("Delete")!.click());
    expect(container.textContent).toContain(
      "Delete this project? This cannot be undone.",
    );
    expect(cardOf()).toBeDefined();

    // Cancel restores the plain Delete button, project untouched.
    act(() => byText("Cancel")!.click());
    expect(byText("Delete")).toBeDefined();
    expect(cardOf()).toBeDefined();

    // Second pass through the confirm actually deletes.
    act(() => byText("Delete")!.click());
    act(() => byText("Delete project")!.click());
    expect(container.textContent).toContain('Deleted "Hub Actions Check".');
    expect(
      [...container.querySelectorAll(".shell-card")].some((c) =>
        c.textContent?.includes("Hub Actions Check"),
      ),
    ).toBe(false);
  });
});
