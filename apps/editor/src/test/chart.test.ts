// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { CHART_STAGE_INK, chartProgress, chartSvg, drawChartCanvas, parseChartTable } from "../chart.js";
import { contrastRatio } from "../accessibility.js";
import { PropsPanel } from "../components/PropsPanel.js";
import { makeStudioChart, useStudioStore } from "../store.js";

describe("chart elements", () => {
  it("parses pasted CSV and tabular data", () => {
    expect(parseChartTable("Label,Value\nOne,10\nTwo,25")).toEqual({
      labels: ["One", "Two"],
      datasets: [{ label: "Value", values: [10, 25] }],
    });
    expect(parseChartTable("Label\tValue\nOne\t10\nTwo\t25").datasets[0].values).toEqual([10, 25]);
  });

  it("parses pasted tables with CR or CRLF row separators (issue #116)", () => {
    // A CR-separated paste used to collapse into one line
    // ("Month,SalesJan,10Feb,25Mar,18") and parse as a header-only table.
    const expected = {
      labels: ["Jan", "Feb", "Mar"],
      datasets: [{ label: "Sales", values: [10, 25, 18] }],
    };
    expect(parseChartTable("Month,Sales\rJan,10\rFeb,25\rMar,18")).toEqual(expected);
    expect(parseChartTable("Month,Sales\r\nJan,10\r\nFeb,25\r\nMar,18")).toEqual(expected);
    expect(parseChartTable("Month,Sales\nJan,10\nFeb,25\nMar,18")).toEqual(expected);
    expect(parseChartTable("Month\tSales\rJan\t10\rFeb\t25\rMar\t18")).toEqual(expected);
  });

  it("renders a chart from a one-shot pasted table instead of the no-data placeholder", () => {
    const pasted = makeStudioChart("bar") as Extract<
      ReturnType<typeof makeStudioChart>,
      { type: "chart" }
    >;
    const withData = {
      ...pasted,
      chart: {
        ...pasted.chart,
        csv: "Month,Sales\rJan,10\rFeb,25\rMar,18",
      },
    } as typeof pasted;
    const svg = chartSvg(withData, 1);
    expect(svg).not.toContain("Paste chart data");
    expect(svg).toContain("Jan: 10");
    expect(svg).toContain("Feb: 25");
    expect(svg).toContain("Mar: 18");
  });

  it("adds bar, line, and pie chart objects through the store", () => {
    useStudioStore.getState().newProject();
    const bar = makeStudioChart("bar");
    useStudioStore.getState().addObject(bar);
    expect(useStudioStore.getState().project.scenes[0].objects).toContain(bar);
    expect(bar.type).toBe("chart");
  });

  it("neutralizes crafted chart colors and values from imported JSON (#619 review)", () => {
    const bar = makeStudioChart("bar") as Extract<ReturnType<typeof makeStudioChart>, { type: "chart" }>;
    const crafted = {
      ...bar,
      chart: {
        chartType: "bar",
        labels: ["<svg onload=alert(1)>"],
        datasets: [{ label: "x", values: ["</title><svg onload=alert(2)>"] }],
        colors: ['"><svg onload=alert(3)>'],
      },
    } as unknown as typeof bar;
    const svg = chartSvg(crafted, 1);
    expect(svg).not.toContain("<svg onload");
    expect(svg).not.toContain('fill="">');
    expect(svg).toContain("&lt;svg onload=alert(1)&gt;");
    expect(svg).toContain("var(--accent)");
  });

  it("renders all chart types and reveals over playback time", () => {
    const bar = makeStudioChart("bar") as Extract<ReturnType<typeof makeStudioChart>, { type: "chart" }>;
    expect(chartSvg(bar, 0.5)).toContain("<rect");
    const line = makeStudioChart("line") as Extract<ReturnType<typeof makeStudioChart>, { type: "chart" }>;
    expect(chartSvg(line, 0.5)).toContain("polyline");
    const pie = makeStudioChart("pie") as Extract<ReturnType<typeof makeStudioChart>, { type: "chart" }>;
    expect(chartSvg(pie, 0.5)).toContain("<path");
    expect(chartProgress({ ...bar, timing: { start: 0, duration: 1 } }, 500)).toBeGreaterThan(0);
  });

  it("keeps per-row Label and Value editors after undo and after save/reload (issue #119)", () => {
    useStudioStore.getState().newProject();
    const chart = makeStudioChart("bar", "Label,Value\nQ1,40\nQ2,65");
    useStudioStore.getState().addObject(chart);
    useStudioStore.getState().selectObject(chart.id);

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    const renderPanel = () => {
      act(() => {
        root.render(createElement(PropsPanel, { pathEdit: false, setPathEdit: () => {} }));
      });
    };

    renderPanel();

    const getRowInputs = () => ({
      labels: Array.from(container.querySelectorAll<HTMLInputElement>('input[type="text"]')).filter(
        (el) => el.closest("label")?.querySelector("span")?.textContent === "Label",
      ),
      values: Array.from(container.querySelectorAll<HTMLInputElement>('input[type="number"]')).filter(
        (el) => el.closest("label")?.querySelector("span")?.textContent === "Value",
      ),
    });

    expect(getRowInputs().labels.map((i) => i.value)).toEqual(["Q1", "Q2"]);
    expect(getRowInputs().values.map((i) => i.value)).toEqual(["40", "65"]);

    // Edit first row label & value via focusout (React onBlur)
    act(() => {
      const { labels } = getRowInputs();
      labels[0].value = "Spring";
      labels[0].dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    renderPanel();
    act(() => {
      const { values } = getRowInputs();
      values[0].value = "99";
      values[0].dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    renderPanel();
    expect(getRowInputs().labels[0].value).toBe("Spring");
    expect(getRowInputs().values[0].value).toBe("99");

    // Undo and verify per-row editors are still present with undone values
    act(() => {
      useStudioStore.getState().undo();
      useStudioStore.getState().selectObject(chart.id);
    });
    renderPanel();
    expect(getRowInputs().labels.length).toBe(2);
    expect(getRowInputs().values.length).toBe(2);
    expect(getRowInputs().labels[0].value).toBe("Spring");
    expect(getRowInputs().values[0].value).toBe("40");

    // Save project, reset store, reload project, and re-select chart
    const savedProject = JSON.parse(JSON.stringify(useStudioStore.getState().project));
    act(() => {
      useStudioStore.getState().newProject();
      useStudioStore.getState().loadProject(savedProject);
      useStudioStore.getState().selectObject(chart.id);
    });
    renderPanel();
    expect(getRowInputs().labels.map((i) => i.value)).toEqual(["Spring", "Q2"]);
    expect(getRowInputs().values.map((i) => i.value)).toEqual(["40", "65"]);

    act(() => {
      root.unmount();
    });
    container.remove();
  });
  it("renders visible labels, values, and legend in SVG for bar, line, and pie charts (issue #117)", () => {
    for (const kind of ["bar", "line", "pie"] as const) {
      const chart = makeStudioChart(kind) as Extract<
        ReturnType<typeof makeStudioChart>,
        { type: "chart" }
      >;
      const withData = {
        ...chart,
        chart: {
          ...chart.chart,
          csv: "Month,Sales\nJan,10\nFeb,25\nMar,18",
        },
      } as typeof chart;
      const svg = chartSvg(withData, 1);
      expect(svg).toContain("<text");
      expect(svg).toContain("Jan");
      expect(svg).toContain("Feb");
      expect(svg).toContain("Mar");
      expect(svg).toContain("10");
      expect(svg).toContain("25");
      expect(svg).toContain("18");
      if (kind !== "pie") {
        expect(svg).toContain("Sales");
      }
      expect(svg).toContain(CHART_STAGE_INK);
    }
  });

  it("paints every chart text element in the stage ink at 4.5:1 or better on the default white stage (issue #632)", () => {
    expect(contrastRatio(CHART_STAGE_INK, "#ffffff")!).toBeGreaterThanOrEqual(4.5);
    for (const kind of ["bar", "line", "pie"] as const) {
      const chart = makeStudioChart(kind) as Extract<
        ReturnType<typeof makeStudioChart>,
        { type: "chart" }
      >;
      const withData = {
        ...chart,
        chart: {
          ...chart.chart,
          csv: "Month,Sales\nJan,10\nFeb,25\nMar,18",
        },
      } as typeof chart;
      const svg = chartSvg(withData, 1);
      const textFills = [...svg.matchAll(/<text[^>]* fill="([^"]+)"/g)].map((m) => m[1]);
      expect(textFills.length).toBeGreaterThan(0);
      // No chart text may bind to the chrome tokens that measured
      // 1.20:1 (--text) and 2.61:1 (--muted) on the white stage.
      for (const fill of textFills) expect(fill).toBe(CHART_STAGE_INK);
    }
  });

  it("draws canvas chart text in the stage ink, not the chrome tokens (issue #632)", () => {
    for (const kind of ["bar", "line", "pie"] as const) {
      const chart = makeStudioChart(kind) as Extract<
        ReturnType<typeof makeStudioChart>,
        { type: "chart" }
      >;
      const withData = {
        ...chart,
        chart: {
          ...chart.chart,
          csv: "Month,Sales\nJan,10\nFeb,25",
        },
      } as typeof chart;
      const inks: string[] = [];
      const ctx = {
        save: vi.fn(),
        restore: vi.fn(),
        translate: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        arc: vi.fn(),
        closePath: vi.fn(),
        roundRect: vi.fn(),
        fill: vi.fn(),
        stroke: vi.fn(),
        fillStyle: "",
        fillText: vi.fn(() => inks.push(String(ctx.fillStyle))),
      } as unknown as CanvasRenderingContext2D;
      drawChartCanvas(ctx, withData, 1);
      expect(inks.length).toBeGreaterThan(0);
      for (const ink of inks) expect(ink).toBe(CHART_STAGE_INK);
    }
  });

  it("draws visible labels, values, and legend on canvas for bar, line, and pie charts (issue #117)", () => {
    for (const kind of ["bar", "line", "pie"] as const) {
      const chart = makeStudioChart(kind) as Extract<
        ReturnType<typeof makeStudioChart>,
        { type: "chart" }
      >;
      const withData = {
        ...chart,
        chart: {
          ...chart.chart,
          csv: "Month,Sales\nJan,10\nFeb,25",
        },
      } as typeof chart;
      const drawnText: string[] = [];
      const ctx = {
        save: vi.fn(),
        restore: vi.fn(),
        translate: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        arc: vi.fn(),
        closePath: vi.fn(),
        roundRect: vi.fn(),
        fill: vi.fn(),
        stroke: vi.fn(),
        fillText: vi.fn((text: string) => drawnText.push(text)),
      } as unknown as CanvasRenderingContext2D;

      drawChartCanvas(ctx, withData, 1);
      const joined = drawnText.join(" ");
      expect(joined).toContain("Jan");
      expect(joined).toContain("Feb");
      expect(joined).toContain("10");
      expect(joined).toContain("25");
      if (kind !== "pie") {
        expect(joined).toContain("Sales");
      }
    }
  });
});
