# Lane report: Studio #632 + #633 (G1 findings, build-only)

Base: 0050efaeee3da105fc0d952591874094dbff8537 (origin/dev-polish, verified at lane start 2026-12-22 ~11:52 EST)
Branch: lane/studio-632-633
Tree: /home/kavi/workspace/studio-632-633-tree on squiggles-gate
Scope: build + targeted tests only. No push, no gate, no ship, no production change, no devstudio redeploy.

## Adjudication (against live code at 0050efa, neither item already built)

- #632: apps/editor/src/chart.ts chartSvg bound every chart text element to the app chrome tokens: value/category/pie-legend text fill var(--text) (#e8eaf0, measured 1.20:1 on the default white stage in G1) and the bar/line legend fill var(--muted) (#9aa0b4, 2.61:1). drawChartCanvas (video export path) resolved the same two tokens. Not fixed anywhere in the tree.
- #633: apps/editor/src/studio.css, @media (max-width: 820px): .studio-rail was a row with overflow-x: auto. 7 rail buttons at 64px + 6 gaps at 6px = 484px, so at 390px Add Text started +36px and Rigging +106px past the right edge (G1 measurements). Not fixed anywhere in the tree. No overlap with the R6/R7 fix batch, R9, or the R8 batch #3411-3414 (all OCF).

## Fixes

1. Studio #632 (commit: chart stage ink)
   - chart.ts: new exported CHART_STAGE_INK = "#14161c", the same stage ink TextView uses for the identical 1.20:1 failure (#178/#193/#194/#195); 18.08:1 on white, past the 4.5:1 floor with no carve-out.
   - chartSvg: all value labels, category labels, pie legend text, and the bar/line series legend now fill CHART_STAGE_INK (was var(--text) / var(--muted)).
   - drawChartCanvas: textColor and legend mutedColor now use CHART_STAGE_INK instead of resolving var(--text)/var(--muted), so exported video matches the stage.
   - Out of scope, deliberately unchanged: data-mark series colors (palette, not text) and the no-data placeholder text (var(--muted) on its own dark var(--bg2) rect, about 6.3:1).
   - chart.test.ts: the #117 pin that expected var(--text) in the SVG now expects CHART_STAGE_INK; two new #632 tests pin every SVG text fill to the ink with contrastRatio(ink, #ffffff) >= 4.5, and every canvas fillText ink to the ink.

2. Studio #633 (commit: rail wraps at narrow widths)
   - studio.css @media (max-width: 820px): .studio-rail is now flex-direction: row; flex-wrap: wrap; width: auto; overflow-x: clip (was overflow-x: auto). Follows the #552 scene-strip / #515 shell-cards precedent: wrap onto own rows instead of a sideways scroller, so at 390px all 7 destinations (Characters, Media, Templates, Script, Captions, Add Text, Rigging) start on screen and the page scrolls up and down only. Desktop rail (column, 64px) untouched; rail button size rule untouched.
   - layoutResponsive.test.ts: new #633 pin locks the wrap rule and the absence of the old sideways-scroll rail rule in the narrow block.

## Tests

- Targeted: chart.test.ts + layoutResponsive.test.ts + editorContrast.test.ts = 34/34 PASS (chart 11 incl. the 2 new #632 tests).
- Rail-adjacent pins: videoBasicPins + section10LaneA + videoFullFixes + studioObjectRendererAxe623 = 19/19 PASS.
- After a typecheck-driven fix in the new canvas test (String(ctx.fillStyle)): chart + layoutResponsive re-run 28/28 PASS.
- Editor typecheck: tsc --noEmit PASS, rc=0 (2048 MB heap; the 384 MB cap OOM is the known editor tsc trait).
- Full editor suite: 117 files, 711/711 tests PASS, rc=0.
- Install note: first detached install failed because the long-run shell PATH lacked ~/node22/bin and picked up the Windows npm; re-run with PATH=/home/kavi/node22/bin first succeeded (175 packages). No code impact.

## Ship notes for the coordinator

- Gate class: FAST expected (editor chart renderer + one CSS rule + tests; no migration, exporter package, importer, schema, or SCORM semantics; the canvas change touches videoExport's chart drawing only through chart.ts). Coordinator to confirm with the classifier.
- Live retest owed after a dev ship + devstudio redeploy (not done by this lane): G1 chart cells (bar/line/pie at 1440/1024/390, label fills now #14161c on white = 18.08:1) and the 390 rail (Add Text and Rigging on screen at load, no sideways strip scroll).
