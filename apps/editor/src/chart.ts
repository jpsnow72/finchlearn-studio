import type { ChartObject, CourseObject } from "@finch-studio/core";

export interface ChartData {
  labels: string[];
  datasets: { label: string; values: number[] }[];
}

export const CHART_COLORS = [
  "var(--accent)",
  "var(--accent2)",
  "var(--text)",
  "var(--muted)",
] as const;

/**
 * Chart text ink (Studio #632): chart value labels, category labels,
 * and legend text sit directly on the scene background, which is
 * white by default (sceneBackgroundCss falls back to #ffffff). They
 * previously bound to the app chrome tokens var(--text) (#e8eaf0,
 * 1.20:1 on white) and var(--muted) (#9aa0b4, 2.61:1), so a chart's
 * own numbers were effectively invisible on the default stage. This
 * is the same stage ink TextView uses for the identical failure
 * (issues #178/#193/#194/#195): #14161c is 18.08:1 on white, past
 * the 4.5:1 floor with no carve-out. Data-mark series colors are
 * not text and keep the palette above.
 */
export const CHART_STAGE_INK = "#14161c";

export function parseChartTable(csv: string): ChartData {
  // Row separators vary by paste source: LF, CRLF, or CR alone. Split on
  // all three. Deleting CRs instead (the old behavior) collapsed a
  // CR-separated table into a single line, which parsed as a header-only
  // table and left the chart showing the no-data placeholder (issue #116).
  const rows = csv
    .split(/\r\n|\r|\n/)
    .map((line) => line.includes("\t") ? line.split("\t") : line.split(","))
    .map((row) => row.map((cell) => cell.trim()))
    .filter((row) => row.length > 0);
  if (rows.length === 0) return { labels: [], datasets: [] };

  const header = rows[0];
  const labels = rows.slice(1).map((row) => row[0] ?? "").filter(Boolean);
  const datasets = header.slice(1).map((label, datasetIndex) => ({
    label,
    values: rows.slice(1).map((row) => {
      const value = Number(row[datasetIndex + 1]);
      return Number.isFinite(value) ? value : 0;
    }),
  }));
  return { labels, datasets };
}

export function chartDataOf(object: ChartObject): ChartData {
  if (object.chart?.csv) return parseChartTable(object.chart.csv);
  // Imported project JSON is untrusted (Studio #619 review): coerce
  // labels to strings and values to finite numbers so a crafted chart
  // cannot smuggle markup into the SVG title or text nodes.
  const labels = Array.isArray(object.chart?.labels) ? object.chart.labels : [];
  const datasets = Array.isArray(object.chart?.datasets) ? object.chart.datasets : [];
  return {
    labels: labels.map((label) => (typeof label === "string" ? label : String(label ?? ""))),
    datasets: datasets.map((dataset) => ({
      label: typeof dataset?.label === "string" ? dataset.label : String(dataset?.label ?? ""),
      values: (Array.isArray(dataset?.values) ? dataset.values : []).map((value) =>
        typeof value === "number" && Number.isFinite(value) ? value : 0,
      ),
    })),
  };
}

const SAFE_CHART_COLOR =
  /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{1,30}|var\(--[a-zA-Z0-9-]+\)|rgba?\(\s*[0-9]{1,3}\s*,\s*[0-9]{1,3}\s*,\s*[0-9]{1,3}\s*(,\s*(0|1|0?\.[0-9]+)\s*)?\)|hsla?\(\s*[0-9]{1,3}(deg)?\s*,\s*[0-9]{1,3}%\s*,\s*[0-9]{1,3}%\s*(,\s*(0|1|0?\.[0-9]+)\s*)?\))$/;

/** Chart colors land inside SVG fill/stroke attributes rendered as HTML,
 * so only strictly shaped color values survive; anything else falls
 * back to the palette (Studio #619 review). */
export function safeChartColors(colors: readonly string[] | undefined): string[] {
  const list = Array.isArray(colors) && colors.length ? colors : [...CHART_COLORS];
  return list.map((color, index) =>
    typeof color === "string" && SAFE_CHART_COLOR.test(color.trim())
      ? color.trim()
      : CHART_COLORS[index % CHART_COLORS.length],
  );
}

export function chartProgress(object: CourseObject, sceneTimeMs: number): number {
  const startMs = (object.timing?.start ?? 0) * 1000;
  const durationMs = (object.timing?.duration ?? 5) * 1000;
  if (durationMs <= 0) return 1;
  const local = sceneTimeMs - startMs;
  return Math.max(0, Math.min(1, local / Math.min(durationMs, 900)));
}

export function resolveChartColor(color: string): string {
  if (typeof document === "undefined" || !color.startsWith("var(")) return color;
  const name = color.slice(4, -1).trim();
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || color;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatChartValue(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

export function chartSvg(object: ChartObject, progress: number): string {
  const data = chartDataOf(object);
  const type = object.chart?.chartType ?? "bar";
  const w = 640;
  const h = 360;
  const colors = safeChartColors(object.chart?.colors);
  if (!data.labels.length || !data.datasets.length) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" aria-label="Chart with no data"><rect width="${w}" height="${h}" rx="12" fill="var(--bg2)" stroke="var(--line)"/><text x="${w / 2}" y="${h / 2}" text-anchor="middle" fill="var(--muted)" font-family="system-ui">Paste chart data</text></svg>`;
  }

  const values = data.datasets.flatMap((dataset) => dataset.values);
  const max = Math.max(1, ...values);
  if (type === "pie") {
    const total = Math.max(1, values.reduce((sum, value) => sum + Math.max(0, value), 0));
    let angle = -Math.PI / 2;
    const cx = w * 0.35;
    const cy = h / 2;
    const r = 115;
    const sectors = data.labels.map((label, index) => {
      const value = data.datasets[0]?.values[index] ?? 0;
      const sweep = (Math.max(0, value) / total) * Math.PI * 2 * progress;
      const end = angle + sweep;
      const x1 = cx + r * Math.cos(angle);
      const y1 = cy + r * Math.sin(angle);
      const x2 = cx + r * Math.cos(end);
      const y2 = cy + r * Math.sin(end);
      const large = sweep > Math.PI ? 1 : 0;
      const path = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;
      angle = end;
      return `<path d="${path}" fill="${colors[index % colors.length]}"><title>${escapeXml(label)}: ${value}</title></path>`;
    }).join("");
    const legendX = w * 0.64;
    const legendStartY = Math.max(36, cy - (data.labels.length * 26) / 2);
    const legend = data.labels.map((label, index) => {
      const value = data.datasets[0]?.values[index] ?? 0;
      const ly = legendStartY + index * 26;
      const color = colors[index % colors.length];
      return `<rect x="${legendX}" y="${ly - 10}" width="12" height="12" rx="3" fill="${color}"/><text x="${legendX + 20}" y="${ly}" fill="${CHART_STAGE_INK}" font-family="system-ui" font-size="14" dominant-baseline="middle">${escapeXml(label)}: ${formatChartValue(value)}</text>`;
    }).join("");
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${type} chart">${sectors}${legend}</svg>`;
  }

  const padX = 48;
  const topPad = 48;
  const bottomPad = 44;
  const chartW = w - padX * 2;
  const chartH = h - topPad - bottomPad;
  const axisY = topPad + chartH;
  const axisLine = `<line x1="${padX}" y1="${axisY}" x2="${padX + chartW}" y2="${axisY}" stroke="var(--line)" stroke-width="1"/>`;

  const legendItems = data.datasets.filter((ds) => ds.label);
  const legend = legendItems.map((dataset, dsIndex) => {
    const lx = padX + dsIndex * 120;
    const color = colors[dsIndex % colors.length];
    return `<rect x="${lx}" y="12" width="12" height="12" rx="3" fill="${color}"/><text x="${lx + 18}" y="18" fill="${CHART_STAGE_INK}" font-family="system-ui" font-size="13" dominant-baseline="middle">${escapeXml(dataset.label)}</text>`;
  }).join("");

  if (type === "line") {
    const groupCount = data.labels.length;
    const groupW = groupCount > 1 ? chartW / (groupCount - 1) : chartW;
    const lines = data.datasets.map((dataset, dsIndex) => {
      const points = dataset.values.map((value, index) => {
        const x = padX + (groupCount <= 1 ? chartW / 2 : index * groupW);
        const y = topPad + chartH - (value / max) * chartH;
        return `${x},${y}`;
      }).join(" ");
      const revealLength = Math.max(1, dataset.values.length * 40);
      return `<polyline points="${points}" fill="none" stroke="${colors[dsIndex % colors.length]}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${revealLength}" stroke-dashoffset="${revealLength * (1 - progress)}"/>`;
    }).join("");
    const valueLabels = data.datasets.flatMap((dataset) =>
      dataset.values.map((value, index) => {
        const x = padX + (groupCount <= 1 ? chartW / 2 : index * groupW);
        const y = topPad + chartH - (value / max) * chartH - 12;
        return `<text x="${x}" y="${y}" text-anchor="middle" fill="${CHART_STAGE_INK}" font-family="system-ui" font-size="13">${formatChartValue(value)}</text>`;
      }),
    ).join("");
    const categoryLabels = data.labels.map((label, index) => {
      const x = padX + (groupCount <= 1 ? chartW / 2 : index * groupW);
      return `<text x="${x}" y="${axisY + 22}" text-anchor="middle" fill="${CHART_STAGE_INK}" font-family="system-ui" font-size="14">${escapeXml(label)}</text>`;
    }).join("");
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="line chart">${axisLine}${legend}${lines}${valueLabels}${categoryLabels}</svg>`;
  }

  const groupCount = data.labels.length;
  const groupW = chartW / Math.max(1, groupCount);
  const datasetCount = data.datasets.length;
  const barW = Math.max(4, (groupW * 0.7) / datasetCount);
  const bars = data.labels.flatMap((label, groupIndex) =>
    data.datasets.map((dataset, dsIndex) => {
      const value = dataset.values[groupIndex] ?? 0;
      const bh = (value / max) * chartH * progress;
      const x = padX + groupIndex * groupW + (groupW - barW * datasetCount) / 2 + dsIndex * barW;
      const y = topPad + chartH - bh;
      const barWidth = Math.max(2, barW - 2);
      return `<rect x="${x}" y="${y}" width="${barWidth}" height="${bh}" rx="4" fill="${colors[dsIndex % colors.length]}"><title>${escapeXml(label)}: ${value}</title></rect>`;
    }),
  ).join("");
  const valueLabels = data.labels.flatMap((_label, groupIndex) =>
    data.datasets.map((dataset, dsIndex) => {
      const value = dataset.values[groupIndex] ?? 0;
      const bh = (value / max) * chartH * progress;
      const x = padX + groupIndex * groupW + (groupW - barW * datasetCount) / 2 + dsIndex * barW + Math.max(2, barW - 2) / 2;
      const y = topPad + chartH - bh - 6;
      return `<text x="${x}" y="${y}" text-anchor="middle" fill="${CHART_STAGE_INK}" font-family="system-ui" font-size="13">${formatChartValue(value)}</text>`;
    }),
  ).join("");
  const categoryLabels = data.labels.map((label, groupIndex) => {
    const x = padX + groupIndex * groupW + groupW / 2;
    return `<text x="${x}" y="${axisY + 22}" text-anchor="middle" fill="${CHART_STAGE_INK}" font-family="system-ui" font-size="14">${escapeXml(label)}</text>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="bar chart">${axisLine}${legend}${bars}${valueLabels}${categoryLabels}</svg>`;
}

export function drawChartCanvas(ctx: CanvasRenderingContext2D, object: ChartObject, progress: number): void {
  const data = chartDataOf(object);
  const pos = object.position ?? {};
  const w = pos.w ?? 640;
  const h = pos.h ?? 360;
  const x = pos.x ?? 0;
  const y = pos.y ?? 0;
  const colors = safeChartColors(object.chart?.colors).map(resolveChartColor);
  // Chart text ink (#632): the stage ink, not the chrome tokens;
  // the legend text uses the same ink as every other chart label.
  const textColor = CHART_STAGE_INK;
  const mutedColor = CHART_STAGE_INK;
  const lineColor = resolveChartColor("var(--line)");
  if (!data.labels.length || !data.datasets.length) return;

  ctx.save();
  ctx.translate(x, y);
  const type = object.chart?.chartType ?? "bar";
  const values = data.datasets.flatMap((dataset) => dataset.values);
  const max = Math.max(1, ...values);
  if (type === "pie") {
    const total = Math.max(1, data.datasets[0]?.values.reduce((sum, value) => sum + Math.max(0, value), 0) ?? 1);
    let angle = -Math.PI / 2;
    const cx = w * 0.35;
    const cy = h / 2;
    const r = Math.min(w * 0.28, h * 0.34);
    data.labels.forEach((_label, index) => {
      const value = data.datasets[0]?.values[index] ?? 0;
      const sweep = (Math.max(0, value) / total) * Math.PI * 2 * progress;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, angle, angle + sweep);
      ctx.closePath();
      ctx.fillStyle = colors[index % colors.length];
      ctx.fill();
      angle += sweep;
    });
    const legendX = w * 0.64;
    const legendStartY = Math.max(36, cy - (data.labels.length * 26) / 2);
    ctx.font = "14px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    data.labels.forEach((label, index) => {
      const value = data.datasets[0]?.values[index] ?? 0;
      const ly = legendStartY + index * 26;
      ctx.fillStyle = colors[index % colors.length];
      ctx.beginPath();
      ctx.roundRect(legendX, ly - 6, 12, 12, 3);
      ctx.fill();
      ctx.fillStyle = textColor;
      ctx.fillText(`${label}: ${formatChartValue(value)}`, legendX + 20, ly);
    });
  } else {
    const padX = Math.min(48, w * 0.12);
    const topPad = Math.min(48, h * 0.15);
    const bottomPad = Math.min(44, h * 0.14);
    const chartW = w - padX * 2;
    const chartH = h - topPad - bottomPad;
    const axisY = topPad + chartH;

    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, axisY);
    ctx.lineTo(padX + chartW, axisY);
    ctx.stroke();

    const legendItems = data.datasets.filter((ds) => ds.label);
    ctx.font = "13px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    legendItems.forEach((dataset, dsIndex) => {
      const lx = padX + dsIndex * 120;
      ctx.fillStyle = colors[dsIndex % colors.length];
      ctx.beginPath();
      ctx.roundRect(lx, 12, 12, 12, 3);
      ctx.fill();
      ctx.fillStyle = mutedColor;
      ctx.fillText(dataset.label, lx + 18, 18);
    });

    if (type === "line") {
      data.datasets.forEach((dataset, dsIndex) => {
        ctx.beginPath();
        dataset.values.forEach((value, index) => {
          const px = padX + (data.labels.length <= 1 ? chartW / 2 : index * chartW / (data.labels.length - 1));
          const py = topPad + chartH - (value / max) * chartH;
          if (index === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px * progress + padX * (1 - progress), py);
        });
        ctx.strokeStyle = colors[dsIndex % colors.length];
        ctx.lineWidth = 6;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke();

        ctx.font = "13px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "alphabetic";
        ctx.fillStyle = textColor;
        dataset.values.forEach((value, index) => {
          const px = padX + (data.labels.length <= 1 ? chartW / 2 : index * chartW / (data.labels.length - 1));
          const py = topPad + chartH - (value / max) * chartH - 12;
          ctx.fillText(formatChartValue(value), px, py);
        });
      });

      ctx.font = "14px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = textColor;
      data.labels.forEach((label, index) => {
        const px = padX + (data.labels.length <= 1 ? chartW / 2 : index * chartW / (data.labels.length - 1));
        ctx.fillText(label, px, axisY + 22);
      });
    } else {
      const groupW = chartW / Math.max(1, data.labels.length);
      const datasetCount = data.datasets.length;
      const barW = Math.max(2, (groupW * 0.7) / datasetCount);
      data.labels.forEach((label, groupIndex) => {
        data.datasets.forEach((dataset, dsIndex) => {
          const value = dataset.values[groupIndex] ?? 0;
          const bh = (value / max) * chartH * progress;
          const bx = padX + groupIndex * groupW + (groupW - barW * datasetCount) / 2 + dsIndex * barW;
          const barWidth = Math.max(2, barW - 2);
          ctx.fillStyle = colors[dsIndex % colors.length];
          ctx.beginPath();
          ctx.roundRect(bx, topPad + chartH - bh, barWidth, bh, 4);
          ctx.fill();

          ctx.font = "13px system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "alphabetic";
          ctx.fillStyle = textColor;
          ctx.fillText(formatChartValue(value), bx + barWidth / 2, topPad + chartH - bh - 6);
        });

        ctx.font = "14px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "alphabetic";
        ctx.fillStyle = textColor;
        ctx.fillText(label, padX + groupIndex * groupW + groupW / 2, axisY + 22);
      });
    }
  }
  ctx.restore();
}
