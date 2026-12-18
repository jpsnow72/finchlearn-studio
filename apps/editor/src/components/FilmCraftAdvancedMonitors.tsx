/**
 * FilmCraftAdvancedMonitors (issues #527 and #597): Dual Source & Program
 * Monitor PreviewStage.
 *
 * - SourceMonitor: loads any shared library or uploaded asset, previews real
 *   media when a URL is present, scrubs source time, sets Mark In (I) /
 *   Mark Out (O), and executes three-point Insert (,) and Overwrite (.).
 * - ProgramMonitor: displays active V1/V2/nested clip composition (real video,
 *   image, title overlay, or clip slate), stage aspect ratio, live WebVTT
 *   caption overlay, honest sequence duration (00:00.00 when empty), and
 *   right-click + keyboard context menus.
 */
import { useEffect, useRef } from "react";
import type { MediaAsset } from "@finch-studio/media";
import {
  formatTimecodeCs,
  getActiveClips,
  getActiveNestedSequence,
} from "../studio-next/nleAdvanced";
import {
  captionCueAt,
  sequenceDurationMs,
  type NleState,
} from "../studio-next/nleState";
import {
  anchorPositionFromElement,
  isKeyboardContextMenuEvent,
  type NleContextMenuItem,
  type NleContextMenuState,
} from "./NleContextMenu";

export type MonitorViewMode = "dual" | "source" | "program";

export interface FilmCraftAdvancedMonitorsProps {
  state: NleState;
  libraryItems?: readonly MediaAsset[] | undefined;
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
  onAddMarker?: (() => void) | undefined;
  onAddCaptionAtPlayhead?: (() => void) | undefined;
  onOpenContextMenu?: ((menu: NleContextMenuState) => void) | undefined;
}

export function FilmCraftAdvancedMonitors({
  state,
  libraryItems = [],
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
  onAddMarker,
  onAddCaptionAtPlayhead,
  onOpenContextMenu,
}: FilmCraftAdvancedMonitorsProps) {
  const programVideoRef = useRef<HTMLVideoElement | null>(null);
  const sourceVideoRef = useRef<HTMLVideoElement | null>(null);

  const activeNested = getActiveNestedSequence(state);
  const activeClips = getActiveClips(state);
  const programDurationMs = activeNested
    ? activeNested.durationMs
    : sequenceDurationMs(state);

  const v1AtPlayhead =
    activeClips.find(
      (c) =>
        c.trackId === "v1" &&
        state.playheadMs >= c.startMs &&
        state.playheadMs < c.startMs + c.durationMs,
    ) ?? null;

  const v2AtPlayhead =
    activeClips.find(
      (c) =>
        c.trackId === "v2" &&
        state.playheadMs >= c.startMs &&
        state.playheadMs < c.startMs + c.durationMs,
    ) ?? null;

  const activeVideoClip =
    v1AtPlayhead ??
    v2AtPlayhead ??
    activeClips.find(
      (c) =>
        c.id === state.selectedClipId &&
        c.trackId !== "a1" &&
        c.trackId !== "a2",
    ) ??
    null;

  const titleOverlayClip =
    v2AtPlayhead && v2AtPlayhead.assetId.startsWith("title:")
      ? v2AtPlayhead
      : activeVideoClip && activeVideoClip.assetId.startsWith("title:")
        ? activeVideoClip
        : null;

  const activeClipAsset = activeVideoClip
    ? libraryItems.find((a) => a.id === activeVideoClip.assetId) ?? null
    : null;

  const activeCue = activeNested ? null : captionCueAt(state, state.playheadMs);

  const sourceTotalMs = sourceAsset
    ? Math.max(1000, sourceAsset.durationMs ?? 12000)
    : 0;
  const effectiveSourcePlayhead = sourceAsset
    ? Math.min(sourceTotalMs, Math.max(0, sourcePlayheadMs))
    : 0;
  const effectiveSourceIn = sourceAsset
    ? Math.min(sourceTotalMs, Math.max(0, sourceInMs))
    : 0;
  const effectiveSourceOut = sourceAsset
    ? Math.min(sourceTotalMs, Math.max(effectiveSourceIn, sourceOutMs))
    : 0;

  const inPct =
    sourceTotalMs > 0
      ? Math.min(100, Math.max(0, (effectiveSourceIn / sourceTotalMs) * 100))
      : 0;
  const outPct =
    sourceTotalMs > 0
      ? Math.min(100, Math.max(inPct + 2, (effectiveSourceOut / sourceTotalMs) * 100))
      : 0;
  const playPct =
    sourceTotalMs > 0
      ? Math.min(100, Math.max(0, (effectiveSourcePlayhead / sourceTotalMs) * 100))
      : 0;

  const showSource = monitorView === "dual" || monitorView === "source";
  const showProgram = monitorView === "dual" || monitorView === "program";

  useEffect(() => {
    const video = programVideoRef.current;
    if (!video || !activeVideoClip || !activeClipAsset?.remoteUrl) return;
    const speed = activeVideoClip.speed ?? 1;
    const localOffsetMs = Math.max(0, state.playheadMs - activeVideoClip.startMs);
    const targetSec = Math.max(
      0,
      (activeVideoClip.sourceInMs + localOffsetMs * speed) / 1000,
    );
    if (Number.isFinite(targetSec) && Math.abs(video.currentTime - targetSec) > 0.25) {
      try {
        video.currentTime = targetSec;
      } catch {
        // Ignore seek before metadata is loaded.
      }
    }
  }, [activeClipAsset?.remoteUrl, activeVideoClip, state.playheadMs]);

  useEffect(() => {
    const video = sourceVideoRef.current;
    if (!video || !sourceAsset?.remoteUrl) return;
    const targetSec = Math.max(0, effectiveSourcePlayhead / 1000);
    if (Number.isFinite(targetSec) && Math.abs(video.currentTime - targetSec) > 0.25) {
      try {
        video.currentTime = targetSec;
      } catch {
        // Ignore seek before metadata is loaded.
      }
    }
  }, [effectiveSourcePlayhead, sourceAsset?.remoteUrl]);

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

  const buildSourceMenuItems = (): NleContextMenuItem[] => [
    {
      id: "source-play-toggle",
      label: sourcePlaying ? "Pause source monitor" : "Play source monitor",
      disabled: !sourceAsset,
      onSelect: onSourceTogglePlay,
    },
    {
      id: "source-mark-in",
      label: "Mark In",
      shortcut: "I",
      disabled: !sourceAsset,
      onSelect: onMarkIn,
    },
    {
      id: "source-mark-out",
      label: "Mark Out",
      shortcut: "O",
      disabled: !sourceAsset,
      onSelect: onMarkOut,
    },
    {
      id: "source-insert",
      label: "Insert onto timeline",
      shortcut: ",",
      disabled: !sourceAsset,
      onSelect: onThreePointInsert,
    },
    {
      id: "source-overwrite",
      label: "Overwrite onto timeline",
      shortcut: ".",
      disabled: !sourceAsset,
      onSelect: onThreePointOverwrite,
    },
  ];

  const buildProgramMenuItems = (): NleContextMenuItem[] => {
    const items: NleContextMenuItem[] = [
      {
        id: "program-play-toggle",
        label: programPlaying ? "Pause program monitor" : "Play program monitor",
        shortcut: "Space",
        disabled: programDurationMs <= 0,
        onSelect: onProgramTogglePlay,
      },
      {
        id: "program-prev-cut",
        label: "Previous edit point",
        shortcut: "J",
        onSelect: onStepPrevCut,
      },
      {
        id: "program-next-cut",
        label: "Next edit point",
        shortcut: "L",
        onSelect: onStepNextCut,
      },
    ];
    if (onAddMarker) {
      items.push({
        id: "program-add-marker",
        label: "Add marker at playhead",
        shortcut: "M",
        onSelect: onAddMarker,
      });
    }
    if (onAddCaptionAtPlayhead) {
      items.push({
        id: "program-add-caption",
        label: "Add caption at playhead",
        onSelect: onAddCaptionAtPlayhead,
      });
    }
    return items;
  };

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
                <span className="fc-monitor-name" title={sourceAsset ? sourceAsset.name : "No source loaded"}>
                  {sourceAsset ? sourceAsset.name : "No source loaded"}
                </span>
              </div>
              <span className="fc-mono-meta" data-testid="source-inout-readout">
                In {formatTimecodeCs(effectiveSourceIn)}  Out {formatTimecodeCs(effectiveSourceOut)}
              </span>
            </div>

            <div
              className="fc-source-canvas"
              role="group"
              tabIndex={0}
              aria-label="Source monitor preview stage"
              data-testid="source-monitor-canvas"
              onContextMenu={(event) => {
                if (!onOpenContextMenu) return;
                event.preventDefault();
                onOpenContextMenu({
                  x: event.clientX,
                  y: event.clientY,
                  title: sourceAsset ? `Source: ${sourceAsset.name}` : "Source monitor",
                  items: buildSourceMenuItems(),
                  returnFocusEl: event.currentTarget,
                });
              }}
              onKeyDown={(event) => {
                if (isKeyboardContextMenuEvent(event) && onOpenContextMenu) {
                  event.preventDefault();
                  event.stopPropagation();
                  const pos = anchorPositionFromElement(event.currentTarget);
                  onOpenContextMenu({
                    ...pos,
                    title: sourceAsset ? `Source: ${sourceAsset.name}` : "Source monitor",
                    items: buildSourceMenuItems(),
                    returnFocusEl: event.currentTarget,
                  });
                }
              }}
            >
              {sourceAsset?.remoteUrl && sourceAsset.kind === "video" ? (
                <video
                  ref={sourceVideoRef}
                  className="fc-monitor-media"
                  src={sourceAsset.remoteUrl}
                  muted
                  playsInline
                  preload="metadata"
                />
              ) : sourceAsset?.remoteUrl && sourceAsset.kind === "image" ? (
                <img
                  className="fc-monitor-media"
                  src={sourceAsset.remoteUrl}
                  alt={sourceAsset.name}
                />
              ) : (
                <>
                  <div className="fc-source-canvas-glow" aria-hidden="true" />
                  <div className="fc-source-safe-frame" aria-hidden="true" />
                  <div className="fc-source-preview-card">
                    <div className="fc-source-preview-title">
                      {sourceAsset ? sourceAsset.name : "Select or upload media"}
                    </div>
                    <div className="fc-source-preview-sub">
                      {sourceAsset
                        ? `${sourceAsset.kind.toUpperCase()} · ${formatTimecodeCs(sourceTotalMs)} · Ready for 3-point edit`
                        : "Pick a clip in the Media panel to preview and mark In / Out points."}
                    </div>
                    <div className="fc-source-bars" aria-hidden="true">
                      <span style={{ height: "24px" }} />
                      <span style={{ height: "34px" }} />
                      <span className="is-accent" style={{ height: "44px" }} />
                      <span style={{ height: "52px" }} />
                    </div>
                  </div>
                </>
              )}
            </div>

            <div
              className="fc-source-scrub"
              role="slider"
              tabIndex={0}
              aria-label="Source monitor scrub bar"
              aria-valuemin={0}
              aria-valuemax={sourceTotalMs}
              aria-valuenow={effectiveSourcePlayhead}
              data-testid="source-scrub-range"
              onClick={(event) => {
                if (sourceTotalMs <= 0) return;
                const rect = event.currentTarget.getBoundingClientRect();
                const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
                onSourceSeek(Math.round(ratio * sourceTotalMs));
              }}
              onKeyDown={(event) => {
                if (sourceTotalMs <= 0) return;
                if (event.key === "ArrowRight") {
                  event.preventDefault();
                  onSourceSeek(Math.min(sourceTotalMs, effectiveSourcePlayhead + 500));
                } else if (event.key === "ArrowLeft") {
                  event.preventDefault();
                  onSourceSeek(Math.max(0, effectiveSourcePlayhead - 500));
                }
              }}
            >
              {sourceAsset && (
                <div
                  className="fc-source-range-window"
                  style={{ left: `${inPct}%`, width: `${Math.max(2, outPct - inPct)}%` }}
                >
                  <span className="fc-source-bracket-in">[ I</span>
                  <span className="fc-source-bracket-out">O ]</span>
                </div>
              )}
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
                  disabled={!sourceAsset}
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
                <span className="fc-mono-time" data-testid="source-timecode">
                  {formatTimecodeCs(effectiveSourcePlayhead)} / {formatTimecodeCs(sourceTotalMs)}
                </span>
              </div>

              <div className="fc-three-point-group" role="group" aria-label="Three-point editing">
                <button
                  type="button"
                  className="fc-tp-btn"
                  disabled={!sourceAsset}
                  onClick={onMarkIn}
                >
                  Mark In (I)
                </button>
                <button
                  type="button"
                  className="fc-tp-btn"
                  disabled={!sourceAsset}
                  onClick={onMarkOut}
                >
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
                  <span className="fc-monitor-name">
                    {activeClips.length === 0
                      ? "Main Sequence · Empty"
                      : `Main Sequence · ${activeClips.length} ${activeClips.length === 1 ? "clip" : "clips"}`}
                  </span>
                )}
              </div>
              <span className="fc-mono-meta">{state.aspect ?? "16:9"} · 24fps</span>
            </div>

            <div
              className={`fc-program-canvas fc-program-video-stage fc-aspect-${(state.aspect ?? "16:9").replace(":", "-")}`}
              role="group"
              tabIndex={0}
              aria-label="Program monitor preview stage"
              data-testid="program-monitor-canvas"
              onContextMenu={(event) => {
                if (!onOpenContextMenu) return;
                event.preventDefault();
                onOpenContextMenu({
                  x: event.clientX,
                  y: event.clientY,
                  title: "Program monitor",
                  items: buildProgramMenuItems(),
                  returnFocusEl: event.currentTarget,
                });
              }}
              onKeyDown={(event) => {
                if (isKeyboardContextMenuEvent(event) && onOpenContextMenu) {
                  event.preventDefault();
                  event.stopPropagation();
                  const pos = anchorPositionFromElement(event.currentTarget);
                  onOpenContextMenu({
                    ...pos,
                    title: "Program monitor",
                    items: buildProgramMenuItems(),
                    returnFocusEl: event.currentTarget,
                  });
                }
              }}
            >
              <div className="fc-program-pill-row">
                <span className="fc-stage-clip-pill" data-testid="program-active-clip">
                  {activeVideoClip
                    ? `${activeVideoClip.trackId.toUpperCase()} · ${activeVideoClip.name}`
                    : "V1 · Empty"}
                </span>
              </div>

              {activeClipAsset?.remoteUrl && activeVideoClip?.kind === "video" ? (
                <video
                  ref={programVideoRef}
                  className="fc-monitor-media"
                  src={activeClipAsset.remoteUrl}
                  muted
                  playsInline
                  preload="metadata"
                  style={{
                    opacity: Math.max(0, Math.min(1, (activeVideoClip.opacity ?? 100) / 100)),
                    transform: `scale(${(activeVideoClip.scale ?? 100) / 100})`,
                  }}
                />
              ) : activeClipAsset?.remoteUrl && activeVideoClip?.kind === "image" ? (
                <img
                  className="fc-monitor-media"
                  src={activeClipAsset.remoteUrl}
                  alt={activeVideoClip.name}
                  style={{
                    opacity: Math.max(0, Math.min(1, (activeVideoClip.opacity ?? 100) / 100)),
                    transform: `scale(${(activeVideoClip.scale ?? 100) / 100})`,
                  }}
                />
              ) : activeVideoClip ? (
                <div className="fc-program-slate">
                  <div className="fc-program-slate-title">{activeVideoClip.name}</div>
                  <div className="fc-program-slate-meta">
                    {formatTimecodeCs(activeVideoClip.startMs)} -{" "}
                    {formatTimecodeCs(activeVideoClip.startMs + activeVideoClip.durationMs)} ·{" "}
                    {(activeVideoClip.colorGrade ?? "crisp").toUpperCase()} ·{" "}
                    {activeVideoClip.scale ?? 100}%
                  </div>
                </div>
              ) : (
                <div className="fc-program-slate is-empty">
                  <div className="fc-program-slate-title">No clips on timeline</div>
                  <div className="fc-program-slate-meta">
                    Upload or insert media from the left rail to build your sequence.
                  </div>
                </div>
              )}

              {titleOverlayClip && (
                <div className="fc-program-title-banner" data-testid="program-title-overlay">
                  {titleOverlayClip.name}
                </div>
              )}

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
                {formatTimecodeCs(Math.min(state.playheadMs, programDurationMs))} /{" "}
                {formatTimecodeCs(programDurationMs)}
              </span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
