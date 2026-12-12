// @vitest-environment jsdom
import { describe, expect, it, beforeEach } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { ACTION_CATALOGUE, ACTION_NAMES, groupedActionCatalogue } from "@finch-studio/characters";
import { makeStudioCharacter, useStudioStore } from "../store.js";
import { PropsPanel } from "../components/PropsPanel.js";

function renderPropsPanel(): { container: HTMLDivElement; unmount: () => void } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<PropsPanel pathEdit={false} setPathEdit={() => {}} />);
  });
  return {
    container,
    unmount: () => {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe("Animation menu completeness (#372)", () => {
  beforeEach(() => {
    useStudioStore.getState().newProject();
  });

  it("offers every solo action from the character action library, including jump, explain, and think", () => {
    const char = makeStudioCharacter("businesswoman");
    useStudioStore.getState().addObject(char);
    useStudioStore.getState().selectObject(char.id);

    const { container, unmount } = renderPropsPanel();
    try {
      const animSelect = Array.from(container.querySelectorAll("label.field")).find((el) =>
        el.textContent?.includes("Animation"),
      )?.querySelector("select");
      expect(animSelect).toBeTruthy();

      const optionValues = Array.from(animSelect!.querySelectorAll("option")).map(
        (opt) => opt.value,
      );

      const soloActions = ACTION_CATALOGUE.filter((a) => a.group !== "two-characters").map(
        (a) => a.name,
      );
      expect(optionValues).toEqual(expect.arrayContaining(soloActions));
      expect(optionValues).toHaveLength(soloActions.length);
      expect(optionValues).toContain("jump");
      expect(optionValues).toContain("explain");
      expect(optionValues).toContain("think");

      const optgroupLabels = Array.from(animSelect!.querySelectorAll("optgroup")).map(
        (og) => og.label,
      );
      const expectedGroups = groupedActionCatalogue()
        .filter((g) => g.group !== "two-characters")
        .map((g) => g.label);
      expect(optgroupLabels).toEqual(expectedGroups);

      // Every action in ACTION_NAMES is either in the solo menu or a two-character interaction
      const twoCharActions = ACTION_CATALOGUE.filter((a) => a.group === "two-characters").map(
        (a) => a.name,
      );
      expect(soloActions.length + twoCharActions.length).toBe(ACTION_NAMES.length);
    } finally {
      unmount();
    }
  });
});
