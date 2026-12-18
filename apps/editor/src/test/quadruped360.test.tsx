// @vitest-environment jsdom
import { describe, expect, it, beforeEach } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import {
  QUADRUPED_ACTION_NAMES,
  quadrupedById,
} from "@finch-studio/characters";
import {
  makeStudioCharacter,
  makeStudioQuadruped,
  useStudioStore,
} from "../store.js";
import { PropsPanel } from "../components/PropsPanel.js";
import { StudioObjectRenderer } from "../components/StudioObjectRenderer.js";
import { RiggingWizard } from "../components/RiggingWizard.js";

function mount(node: React.ReactElement): { container: HTMLDivElement; unmount: () => void } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(node);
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

describe("Quadruped editor integration (#360)", () => {
  beforeEach(() => {
    useStudioStore.getState().newProject();
  });

  it("filters PropsPanel Animation menu strictly by bodyPlan", () => {
    const dog = makeStudioQuadruped(quadrupedById("biscuit"));
    useStudioStore.getState().addObject(dog);
    useStudioStore.getState().selectObject(dog.id);

    const { container, unmount } = mount(
      <PropsPanel pathEdit={false} setPathEdit={() => {}} />,
    );
    try {
      const animSelect = Array.from(container.querySelectorAll("label.field"))
        .find((el) => el.textContent?.includes("Animation"))
        ?.querySelector("select");
      expect(animSelect).toBeTruthy();

      const values = Array.from(animSelect!.querySelectorAll("option")).map((o) => o.value);
      expect(values.sort()).toEqual([...QUADRUPED_ACTION_NAMES].sort());
      expect(values).toContain("walk");
      expect(values).toContain("trot");
      expect(values).toContain("bark-meow");
      expect(values).not.toContain("wave");
      expect(values).not.toContain("talk");
      expect(container.textContent).toContain("no lip sync");
    } finally {
      unmount();
    }
  });

  it("routes quadruped scene objects to QuadrupedCharacterFigure in StudioObjectRenderer", () => {
    const cat = makeStudioQuadruped(quadrupedById("mochi"));
    const human = makeStudioCharacter("businesswoman");

    const qMount = mount(<StudioObjectRenderer object={cat} />);
    const hMount = mount(<StudioObjectRenderer object={human} />);
    try {
      const qSvg = qMount.container.querySelector('svg[data-body-plan="quadruped"]');
      expect(qSvg).toBeTruthy();
      expect(qSvg?.getAttribute("data-preset")).toBe("cat");

      const hSvg = hMount.container.querySelector('svg[data-body-plan="quadruped"]');
      expect(hSvg).toBeNull();
    } finally {
      qMount.unmount();
      hMount.unmount();
    }
  });

  it("supports switching RiggingWizard to Quadruped mode with Dog/Cat presets and SVG template tab", () => {
    const { container, unmount } = mount(<RiggingWizard />);
    try {
      const qpBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Quadruped"),
      );
      expect(qpBtn).toBeTruthy();
      act(() => {
        qpBtn!.click();
      });

      const buttons = Array.from(container.querySelectorAll("button")).map((b) =>
        b.textContent?.trim(),
      );
      expect(buttons).toContain("Dog preset");
      expect(buttons).toContain("Cat preset");
      expect(buttons).toContain("SVG template");
    } finally {
      unmount();
    }
  });

  it("offers the 2x2 base art sets on the quadruped AI generate tab (#582)", () => {
    const { container, unmount } = mount(<RiggingWizard />);
    try {
      const qpBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Quadruped"),
      );
      act(() => {
        qpBtn!.click();
      });
      const genTab = Array.from(container.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "AI generate",
      );
      act(() => {
        genTab!.click();
      });
      const labels = Array.from(container.querySelectorAll("button")).map((b) =>
        b.textContent?.trim(),
      );
      expect(labels).toContain("Dog - Golden coat");
      expect(labels).toContain("Dog - Spotted coat");
      expect(labels).toContain("Cat - Tuxedo coat");
      expect(labels).toContain("Cat - Calico coat");
      expect(container.textContent).toContain("flat side-view");
      expect(container.textContent).not.toContain("generate a spread pose image");
      const golden = Array.from(container.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Dog - Golden coat",
      );
      act(() => {
        golden!.click();
      });
      const input = container.querySelector<HTMLInputElement>(
        'input[placeholder="A friendly dog, golden coat"]',
      );
      expect(input?.value).toContain("strict flat side-view facing right");
      expect(input?.value).toContain("warm golden coat");
    } finally {
      unmount();
    }
  });
});
