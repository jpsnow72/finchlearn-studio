/**
 * FilmCraftAdvancedMonitors (issue #527): Dual Source & Program Monitor
 * PreviewStage matching Figma node 19:179.
 *
 * - SourceMonitor (19:181): loads any shared library asset, scrubs source
 *   time, sets Mark In (I) / Mark Out (O), and executes three-point
 *   Insert (,) and Overwrite (.) directly onto the active sequence.
 * - ProgramMonitor (19:219): displays active V1/V2/nested clip composition,
 *   stage aspect ratio, live WebVTT caption overlay, sequence breadcrumb
 *   (Main Sequence vs Nested Sequence), and Prev / Play / Next / J K L
 *   transport controls.
 * - Narrow viewport toggle (open-course-format #2057 Q3, recorded on #527):
 *   offers Dual / Source / Program toggle at <= 1180px.
 */
import type { MediaAsset } from "@finch-studio/media";
import {
  formatTimecodeCs,
  getActiveClips,
  getActiveNestedSequence,
} from "../studio-next/nleAdvanced";
import { captionCueAt, timelineDurationMs, type NleState } from "../studio-next/nleState";

export type MonitorViewMode = "dual" | "source" | "program";

export interface FilmCraftAdvancedMonitorsProps {
  state: NleState;
  sourceAsset: MediaAsset | null;
  sourcePlayheadMs: number;
  sourceInMs: number;
  sourceOutMs: number;
  sourcePlaying: boolean;
  programPlaying: boolean;
  monitorView: MonitorViewMode;
  onMonitorViewChange: (mode: MonitorViewMode) => void;
  onSourceSeek: (ms: number) => void;
  onSourceTogglePlay: () => void;
  onMarkIn: () => void;
  onMarkOut: () => void;
  onThreePointInsert: () => void;
  onThreePointOverwrite: () => void;
  onProgramTogglePlay: () => void;
  onStepPrevCut: () => void;
  onStepNextCut: () => void;
  onExitNestedSequence: () => void;
}

export function FilmCraftAdvancedMonitors({
  state,
  sourceAsset,
  sourcePlayheadMs,
  sourceInMs,
  sourceOutMs,
  sourcePlaying,
  programPlaying,
  monitorView,
  onMonitorViewChange,
  onSourceSeek,
  onSourceTogglePlay,
  onMarkIn,
  onMarkOut,
  onThreePointInsert,
  onThreePointOverwrite,
  onProgramTogglePlay,
  onStepPrevCut,
  onStepNextCut,
  onExitNestedSequence,
}: FilmCraftAdvancedMonitorsProps) {
  const activeNested = getActiveNestedSequence(state);
  const activeClips = getActiveClips(state);
  const programDurationMs = activeNested
    ? Math.max(1000, activeNested.durationMs)
    : Math.max(timelineDurationMs(state), 45000);

  const activeVideoClip =
    activeClips.find(
      (c) =>
        c.trackId === "v1" &&
        state.playheadMs >= c.startMs &&
        state.playheadMs < c.startMs + c.durationMs,
    ) ??
    activeClips.find(
      (c) =>
        c.trackId === "v2" &&
        state.playheadMs >= c.startMs &&
        state.playheadMs < c.startMs + c.durationMs,
    ) ??
    activeClips.find((c) => c.id === state.selectedClipId) ??
    null;

  const activeCue = activeNested ? null : captionCueAt(state, state.playheadMs);

  const sourceTotalMs = Math.max(1000, sourceAsset?.durationMs ?? 18000);
  const inPct = Math.min(100, Math.max(0, (sourceInMs / sourceTotalMs) * 100));
  const outPct = Math.min(100, Math.max(inPct + 2, (sourceOutMs / sourceTotalMs) * 100));
  const playPct = Math.min(100, Math.max(0, (sourcePlayheadMs / sourceTotalMs) * 100));

  const showSource = monitorView === "dual" || monitorView === "source";
  const showProgram = monitorView === "dual" || monitorView === "program";

  // Split caption text into lead sentence + highlighted second phrase to match Figma 19:241.
  const captionParts = (() => {
    if (!activeCue) return null;
    const dotIdx = activeCue.text.indexOf(". ");
    if (dotIdx > 0 && dotIdx < activeCue.text.length - 2) {
      return {
        lead: activeCue.text.slice(0, dotIdx + 1),
        highlight: activeCue.text.slice(dotIdx + 2),
      };
    }
    return { lead: "", highlight: activeCue.text };
  })();

  return (
    <section
      className="fc-preview-stage"
      data-testid="preview-stage"
      aria-label="Dual NLE monitors"
    >
      <div className="fc-monitor-view-bar" role="group" aria-label="Monitor layout">
        {(
          [
            ["program", "Program"],
            ["source", "Source"],
            ["dual", "Dual Monitors"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`fc-monitor-view-btn${monitorView === id ? " is-active" : ""}`}
            aria-pressed={monitorView === id}
            onClick={() => onMonitorViewChange(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className={`fc-dual-monitors fc-monitors-${monitorView}`}>
        {showSource && (
          <div className="fc-monitor-card fc-source-monitor" data-testid="source-monitor">
            <div className="fc-monitor-head">
              <div className="fc-monitor-title-group">
                <span className="fc-badge-source">SOURCE</span>
                <span className="fc-monitor-name">
                  {sourceAsset ? sourceAsset.name : "No source loaded"}
                </span>
              </div>
              <span className="fc-mono-meta" data-testid="source-inout-readout">
                In {formatTimecodeCs(sourceInMs)}  Out {formatTimecodeCs(sourceOutMs)}
              </span>
            </div>

            <div className="fc-source-canvas">
              <div className="fc-source-canvas-glow" aria-hidden="true" />
              <div className="fc-source-safe-frame" aria-hidden="true" />
              <div className="fc-source-preview-card">
                <div className="fc-source-preview-title">
                  {sourceAsset
                    ? sourceAsset.name === "Lab_Demo_4K.mp4"
                      ? "Lab Demo: Safe Rip Current Exit"
                      : sourceAsset.name
                    : "Select a clip from Media Sources"}
                </div>
                <div className="fc-source-preview-sub">
                  {sourceAsset
                    ? `${sourceAsset.kind === "video" ? "4K ProRes Proxy · 60fps" : sourceAsset.kind.toUpperCase()} · Ready for 3-Point Edit`
                    : "Click any media card to load into Source Monitor"}
                </div>
                <div className="fc-source-bars" aria-hidden="true">
                  <span style={{ height: "42px" }} />
                  <span style={{ height: "60px" }} />
                  <span className="is-accent" style={{ height: "78px" }} />
                  <span style={{ height: "96px" }} />
                </div>
              </div>
            </div>

            <div
              className="fc-source-scrub"
              role="slider"
              tabIndex={0}
              aria-label="Source monitor scrub bar"
              aria-valuemin={0}
              aria-valuemax={sourceTotalMs}
              aria-valuenow={sourcePlayheadMs}
              data-testid="source-scrub-range"
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
                onSourceSeek(Math.round(ratio * sourceTotalMs));
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight") {
                  event.preventDefault();
                  onSourceSeek(Math.min(sourceTotalMs, sourcePlayheadMs + 500));
                } else if (event.key === "ArrowLeft") {
                  event.preventDefault();
                  onSourceSeek(Math.max(0, sourcePlayheadMs - 500));
                }
              }}
            >
              <div
                className="fc-source-range-window"
                style={{ left: `${inPct}%`, width: `${Math.max(2, outPct - inPct)}%` }}
              >
                <span className="fc-source-bracket-in">[ I</span>
                <span className="fc-source-bracket-out">O ]</span>
              </div>
              <div
                className="fc-source-playhead"
                style={{ left: `${playPct}%` }}
                aria-hidden="true"
              />
            </div>

            <div className="fc-monitor-footer">
              <div className="fc-monitor-transport-left">
                <button
                  type="button"
                  className="fc-transport-icon-btn"
                  aria-label={sourcePlaying ? "Pause source monitor" : "Play source monitor"}
                  onClick={onSourceTogglePlay}
                >
                  {sourcePlaying ? (
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                      <rect x="2.5" y="2" width="2.5" height="8" rx="0.6" fill="currentColor" />
                      <rect x="7" y="2" width="2.5" height="8" rx="0.6" fill="currentColor" />
                    </svg>
                  ) : (
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                      <path d="M3 2.2L9.8 6L3 9.8V2.2Z" fill="currentColor" />
                    </svg>
                  )}
                </button>
                <span className="fc-mono-time">
                  {formatTimecodeCs(sourcePlayheadMs)} / {formatTimecodeCs(sourceTotalMs)}
                </span>
              </div>

              <div className="fc-three-point-group" role="group" aria-label="Three-point editing">
                <button type="button" className="fc-tp-btn" onClick={onMarkIn}>
                  Mark In (I)
                </button>
                <button type="button" className="fc-tp-btn" onClick={onMarkOut}>
                  Mark Out (O)
                </button>
                <button
                  type="button"
                  className="fc-tp-btn is-accent"
                  onClick={onThreePointInsert}
                  disabled={!sourceAsset}
                  data-testid="three-point-insert-btn"
                >
                  Insert (,)
                </button>
                <button
                  type="button"
                  className="fc-tp-btn"
                  onClick={onThreePointOverwrite}
                  disabled={!sourceAsset}
                  data-testid="three-point-overwrite-btn"
                >
                  Overwrite (.)
                </button>
              </div>
            </div>
          </div>
        )}

        {showProgram && (
          <div className="fc-monitor-card fc-program-monitor" data-testid="program-monitor">
            <div className="fc-monitor-head">
              <div className="fc-monitor-title-group">
                <span className="fc-badge-program">PROGRAM</span>
                {activeNested ? (
                  <span className="fc-monitor-name fc-nested-crumb">
                    <button
                      type="button"
                      className="fc-crumb-back-btn"
                      onClick={onExitNestedSequence}
                      data-testid="exit-nested-sequence-btn"
                    >
                      Main Sequence
                    </button>
                    <span aria-hidden="true"> / </span>
                    <strong>{activeNested.name}</strong>
                  </span>
                ) : (
                  <span className="fc-monitor-name">Main Sequence · Scene 02</span>
                )}
              </div>
              <span className="fc-mono-meta">Full 60fps · 100%</span>
            </div>

            <div className={`fc-program-canvas fc-aspect-${(state.aspect ?? "16:9").replace(":", "-")}`}>
              <div className="fc-stage-top">
                <h3 className="fc-stage-headline">
                  A better way to
                  <br />
                  bring people up to speed.
                </h3>
                <span className="fc-stage-counter">02 / 03</span>
              </div>

              <div className="fc-stage-body">
                <div className="fc-stage-presenter">
                  <span className="fc-stage-clip-pill" data-testid="program-active-clip">
                    {activeVideoClip
                      ? `${activeVideoClip.trackId.toUpperCase()} · ${activeVideoClip.name}`
                      : "V1 · Empty"}
                  </span>
                  <div className="fc-stage-avatar-head" aria-hidden="true" />
                  <div className="fc-stage-avatar-torso" aria-hidden="true" />
                </div>

                <div className="fc-stage-chart">
                  <div className="fc-stage-chart-title">A little clarity. A big difference.</div>
                  <div className="fc-stage-chart-bars" aria-hidden="true">
                    <span className="bar-1" />
                    <span className="bar-2" />
                    <span className="bar-3" />
                    <span className="bar-4" />
                  </div>
                </div>
              </div>

              {captionParts && (
                <div className="fc-stage-caption" data-testid="caption-overlay">
                  {captionParts.lead && <span className="fc-cap-lead">{captionParts.lead}</span>}
                  <span className="fc-cap-hi">{captionParts.highlight}</span>
                </div>
              )}
            </div>

            <div className="fc-monitor-footer">
              <div className="fc-monitor-transport-left">
                <button
                  type="button"
                  className="fc-transport-icon-btn"
                  aria-label="Previous edit point"
                  onClick={onStepPrevCut}
                >
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                    <path d="M2.5 2.5V9.5M9.5 2.5L4.5 6L9.5 9.5V2.5Z" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="fc-transport-play-btn"
                  aria-label={programPlaying ? "Pause program monitor" : "Play program monitor"}
                  onClick={onProgramTogglePlay}
                >
                  {programPlaying ? (
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                      <rect x="2.5" y="2" width="2.5" height="8" rx="0.6" fill="currentColor" />
                      <rect x="7" y="2" width="2.5" height="8" rx="0.6" fill="currentColor" />
                    </svg>
                  ) : (
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                      <path d="M3 2.2L9.8 6L3 9.8V2.2Z" fill="currentColor" />
                    </svg>
                  )}
                </button>
                <button
                  type="button"
                  className="fc-transport-icon-btn"
                  aria-label="Next edit point"
                  onClick={onStepNextCut}
                >
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                    <path d="M9.5 2.5V9.5M2.5 2.5L7.5 6L2.5 9.5V2.5Z" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <span className="fc-jkl-hint">J K L</span>
              </div>

              <span className="fc-mono-time fc-program-time" data-testid="program-timecode">
                {formatTimecodeCs(state.playheadMs)} / {formatTimecodeCs(programDurationMs)}
              </span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
