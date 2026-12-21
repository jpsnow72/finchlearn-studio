// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { StudioObjectRenderer } from "../components/StudioObjectRenderer.js";
import { makeStudioChart } from "../store.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

describe("StudioObjectRenderer labelled graphics (#623 axe)", () => {
  it("gives lottie and chart graphics an img role for their aria-label", () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const lottie = {
      id: "lot-axe",
      type: "lottie",
      name: "Probe star",
      position: { x: 0, y: 0, w: 100, h: 100 },
      animationData: { v: "5.7.0", fr: 30, ip: 0, op: 30, w: 100, h: 100, layers: [] },
      loop: true,
      speed: 1,
    } as never;
    const chart = { ...makeStudioChart("bar"), name: "Probe chart" } as never;
    act(() => root.render(<><StudioObjectRenderer object={lottie} /><StudioObjectRenderer object={chart} /></>));
    const labelled = [...container.querySelectorAll("[aria-label]")];
    expect(labelled.length).toBeGreaterThanOrEqual(2);
    expect(labelled.every((el) => el.getAttribute("role") === "img")).toBe(true);
    expect(labelled.map((el) => el.getAttribute("aria-label"))).toContain("Probe star");
    expect(labelled.map((el) => el.getAttribute("aria-label"))).toContain("Probe chart");
    act(() => root.unmount());
  });
});
