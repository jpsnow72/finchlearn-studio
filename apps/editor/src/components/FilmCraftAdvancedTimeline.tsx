/**
 * FilmCraftAdvancedTimeline (issues #527 and #597): the full NLE Multi-Track
 * Timeline (TimelineToolbar, TimelineRulerAndMarkers, TimelineManipulationStates,
 * and ManipulationStatesLegend).
 *
 * Interactive timeline manipulation states:
 * - Multi-track clip drag with Ghost Origin dashed placeholder, drag delta
 *   arrow, elevated mid-drag clip (2px #2563EB), and Magnetic Snap Guide
 * - Active Ripple / Roll / Slip / Slide / Rate Stretch trim handles
 * - Razor / Add Edit cut line
 * - Honest sequence duration readout + playhead clamping on click and drag
 * - Right-click and keyboard (Shift+F10 / ContextMenu) clip context menu
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MediaAsset } from "@finch-studio/media";
import {
  LIBRARY_ASSET_DRAG_TYPE,
  parseLibraryAssetDragData,
} from "../studio-next/sharedLibrary";
import {
  MAX_TIMELINE_PX_PER_SECOND,
  MIN_TIMELINE_PX_PER_SECOND,
  chooseTimelineTickStepSec,
  clampTimelinePxPerSecond,
  computeAutoFitPxPerSecond,
  formatTimecodeCs,
  formatTimecodeTenths,
  getActiveClips,
  getActiveNestedSequence,
  getEffectiveSelectedIds,
  isLinkedSelectionOn,
  isSnappingOn,
  isTrackHidden,
  isTrackSyncLocked,
  snapTimeMs,
  type NleToolMode,
  type NleTrimMode,
  type SnapTarget,
} from "../studio-next/nleAdvanced";
import {
  ADVANCED_NLE_TRACKS,
  sequenceDurationMs,
  type CaptionCue,
  type NleClip,
  type NleState,
  type NleTrackId,
} from "../studio-next/nleState";
import {
  anchorPositionFromElement,
  isKeyboardContextMenuEvent,
  type NleContextMenuItem,
  type NleContextMenuState,
} from "./NleContextMenu";

export interface DemoManipulationOverlay {
  /** Show the Figma 19-2 mid-drag ghost + delta arrow on V2. */
  midDragClipId?: string;
  midDragDeltaMs?: number;
  midDragSnapLabel?: string;
  /** Show active ripple trim callout on V1. */
  rippleTrimDeltaMs?: number;
  /** Show active razor split callout across V1+A1. */
  showRazorCallout?: boolean;
  /** Show active cyan magnetic snap guide at this timecode. */
  snapGuideMs?: number;
  snapGuideMarkerLabel?: string;
}

export interface FilmCraftAdvancedTimelineProps {
  state: NleState;
  libraryItems: MediaAsset[];
  toolMode: NleToolMode;
  trimMode: NleTrimMode;
  onToolModeChange: (tool: NleToolMode) => void;
  onSelectClip: (clipId: string) => void;
  onSeek: (ms: number) => void;
  onMoveClip: (clipId: string, toStartMs: number, toTrackId?: NleTrackId) => void;
  onTrimClip: (clipId: string, edge: "start" | "end", toMs: number) => void;
  onSplitAt: (clipId: string, atMs: number) => void;
  onDeleteClip?: ((clipId: string) => void) | undefined;
  onDeleteCaption?: ((cueId: string) => void) | undefined;
  onRippleDeleteClip?: ((clipId: string) => void) | undefined;
  onDuplicateClip?: ((clipId: string) => void) | undefined;
  onToggleMuteClip?: ((clipId: string) => void) | undefined;
  onNestClip?: ((clipId: string) => void) | undefined;
  onAddMarker: () => void;
  onToggleSnapping: () => void;
  onToggleLinkedSelection: () => void;
  onToggleSyncLock: (trackId: NleTrackId) => void;
  onToggleTrackHidden: (trackId: NleTrackId) => void;
  onDropLibraryAsset: (asset: MediaAsset, trackId: NleTrackId, atMs: number) => void;
  onDropFilesOnTrack: (files: File[], trackId: NleTrackId, atMs: number) => void;
  onOpenNestedSequence: (sequenceId: string) => void;
  onExitNestedSequence: () => void;
  onFitZoom: () => void;
  onSetZoom?: ((pxPerSecond: number) => void) | undefined;
  onOpenContextMenu?: ((menu: NleContextMenuState) => void) | undefined;
  demoOverlay?: DemoManipulationOverlay | null;
}

interface ActiveDragState {
  clipId: string;
  originStartMs: number;
  originTrackId: NleTrackId;
  currentStartMs: number;
  currentTrackId: NleTrackId;
  startClientX: number;
  snapTarget: SnapTarget | null;
}

interface ActiveTrimState {
  clipId: string;
  edge: "start" | "end";
  originEdgeMs: number;
  currentEdgeMs: number;
  startClientX: number;
  snapTarget: SnapTarget | null;
}

function deterministicWaveform(seed: string, barCount: number): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < barCount; i += 1) {
    const wave = Math.sin(i * 0.55 + (hash % 17)) * 0.5 + 0.5;
    const detail = Math.cos(i * 1.15 + (hash % 7)) * 0.35 + 0.5;
    bars.push(Math.round(4 + wave * detail * 11));
  }
  return bars;
}

const TRACK_HEADER_WIDTH = 228;

export function FilmCraftAdvancedTimeline({
  state,
  libraryItems,
  toolMode,
  trimMode,
  onToolModeChange,
  onSelectClip,
  onSeek,
  onMoveClip,
  onTrimClip,
  onSplitAt,
  onDeleteClip,
  onDeleteCaption,
  onRippleDeleteClip,
  onDuplicateClip,
  onToggleMuteClip,
  onNestClip,
  onAddMarker,
  onToggleSnapping,
  onToggleLinkedSelection,
  onToggleSyncLock,
  onToggleTrackHidden,
  onDropLibraryAsset,
  onDropFilesOnTrack,
  onOpenNestedSequence,
  onExitNestedSequence,
  onFitZoom,
  onSetZoom,
  onOpenContextMenu,
  demoOverlay = null,
}: FilmCraftAdvancedTimelineProps) {
  const [drag, setDrag] = useState<ActiveDragState | null>(null);
  const [trimDrag, setTrimDrag] = useState<ActiveTrimState | null>(null);
  const laneScrollRef = useRef<HTMLDivElement | null>(null);
  const rulerScrubRef = useRef<HTMLDivElement | null>(null);
  const hasAutoFittedRef = useRef(false);
  const userAdjustedZoomRef = useRef(false);
  const prevSequenceKeyRef = useRef<string | null>(null);

  const activeNested = getActiveNestedSequence(state);
  const activeClips = getActiveClips(state);
  const seqDurationMs = activeNested
    ? activeNested.durationMs
    : sequenceDurationMs(state);

  const getAvailableLaneWidth = useCallback(() => {
    const el = laneScrollRef.current;
    if (el && el.clientWidth > TRACK_HEADER_WIDTH + 120) {
      return el.clientWidth - TRACK_HEADER_WIDTH;
    }
    return 880;
  }, []);

  // Auto-fit timeline zoom once on initial clip placement/load so short
  // sequences render readable, selectable clips instead of tiny slivers on
  // a fixed 45s ruler (issue #604). Never fights manual zoom on re-render.
  useEffect(() => {
    const sequenceKey = activeNested?.id ?? "main";
    if (prevSequenceKeyRef.current !== null && prevSequenceKeyRef.current !== sequenceKey) {
      hasAutoFittedRef.current = false;
      userAdjustedZoomRef.current = false;
    }
    prevSequenceKeyRef.current = sequenceKey;

    if (seqDurationMs <= 0) {
      hasAutoFittedRef.current = false;
      userAdjustedZoomRef.current = false;
      return;
    }
    if (hasAutoFittedRef.current || userAdjustedZoomRef.current) {
      return;
    }
    hasAutoFittedRef.current = true;
    if (!onSetZoom) return;
    const fitPx = computeAutoFitPxPerSecond(seqDurationMs, getAvailableLaneWidth());
    if (Math.abs(fitPx - state.pxPerSecond) >= 1) {
      onSetZoom(fitPx);
    }
  }, [activeNested?.id, getAvailableLaneWidth, onSetZoom, seqDurationMs, state.pxPerSecond]);

  const handleFitZoom = useCallback(() => {
    userAdjustedZoomRef.current = false;
    if (seqDurationMs > 0 && onSetZoom) {
      hasAutoFittedRef.current = true;
      onSetZoom(computeAutoFitPxPerSecond(seqDurationMs, getAvailableLaneWidth()));
      return;
    }
    onFitZoom();
  }, [getAvailableLaneWidth, onFitZoom, onSetZoom, seqDurationMs]);

  const handleStepZoom = useCallback(
    (factor: number) => {
      if (!onSetZoom) return;
      userAdjustedZoomRef.current = true;
      hasAutoFittedRef.current = true;
      const base = Math.max(MIN_TIMELINE_PX_PER_SECOND, state.pxPerSecond);
      const raw = base * factor;
      const next =
        factor > 1
          ? clampTimelinePxPerSecond(Math.max(base + 4, Math.round(raw)))
          : clampTimelinePxPerSecond(Math.min(base - 4, Math.round(raw)));
      onSetZoom(next);
    },
    [onSetZoom, state.pxPerSecond],
  );

  const gridDurationMs =
    seqDurationMs <= 0
      ? 45000
      : activeNested
        ? Math.max(2000, Math.ceil((activeNested.durationMs * 1.15) / 1000) * 1000)
        : Math.max(2000, Math.ceil((seqDurationMs * 1.15) / 1000) * 1000);

  const clampSeekMs = (candidateMs: number) =>
    Math.min(seqDurationMs, Math.max(0, Math.round(candidateMs)));

  const clampedPlayheadMs = clampSeekMs(state.playheadMs);

  const pxPerSec = Math.max(MIN_TIMELINE_PX_PER_SECOND, state.pxPerSecond);
  const msToPx = (ms: number) => (ms / 1000) * pxPerSec;
  const pxToMs = (px: number) => Math.max(0, Math.round((px / pxPerSec) * 1000));

  const minViewportLaneWidth = Math.max(480, getAvailableLaneWidth());
  const timelineTrackWidth = Math.max(minViewportLaneWidth, Math.ceil(msToPx(gridDurationMs)) + 48);
  const selectedIds = useMemo(() => new Set(getEffectiveSelectedIds(state)), [state]);
  const snappingOn = isSnappingOn(state);
  const linkedOn = isLinkedSelectionOn(state);
  const syncLocksActive = ADVANCED_NLE_TRACKS.some((t) => isTrackSyncLocked(state, t.id));

  const tickMarks = useMemo(() => {
    const visibleMs = Math.max(gridDurationMs, Math.ceil((timelineTrackWidth / pxPerSec) * 1000));
    const totalSecs = Math.ceil(visibleMs / 1000);
    const step = chooseTimelineTickStepSec(pxPerSec);
    const ticks: number[] = [];
    for (let s = 0; s <= totalSecs; s += step) {
      ticks.push(s * 1000);
    }
    return ticks;
  }, [gridDurationMs, pxPerSec, timelineTrackWidth]);

  const activeSnapGuideMs =
    drag?.snapTarget?.timeMs ?? trimDrag?.snapTarget?.timeMs ?? demoOverlay?.snapGuideMs ?? null;
  const activeSnapLabel =
    drag?.snapTarget?.label ??
    trimDrag?.snapTarget?.label ??
    demoOverlay?.snapGuideMarkerLabel ??
    null;

  const showRazorLine = toolMode === "razor" || demoOverlay?.showRazorCallout === true;
  const playheadPx = msToPx(clampedPlayheadMs);

  const seekFromRulerClientX = (clientX: number, rulerEl: HTMLElement | null) => {
    if (!rulerEl) return;
    const rect = rulerEl.getBoundingClientRect();
    const raw = pxToMs(clientX - rect.left);
    const { snappedMs } = snapTimeMs(state, raw);
    onSeek(clampSeekMs(snappedMs));
  };

  const beginRulerScrub = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const rulerEl = event.currentTarget;
    seekFromRulerClientX(event.clientX, rulerEl);

    const handleMove = (moveEvent: PointerEvent) => {
      seekFromRulerClientX(moveEvent.clientX, rulerScrubRef.current ?? rulerEl);
    };
    const handleUp = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
  };

  const buildClipMenuItems = (clip: NleClip): NleContextMenuItem[] => {
    const canSplitAtPlayhead =
      clampedPlayheadMs > clip.startMs &&
      clampedPlayheadMs < clip.startMs + clip.durationMs;
    const items: NleContextMenuItem[] = [
      {
        id: "select-clip",
        label: "Select clip",
        onSelect: () => onSelectClip(clip.id),
      },
      {
        id: "split-clip",
        label: "Split at playhead",
        shortcut: "C",
        disabled: !canSplitAtPlayhead,
        onSelect: () => onSplitAt(clip.id, clampedPlayheadMs),
      },
    ];
    if (onDuplicateClip) {
      items.push({
        id: "duplicate-clip",
        label: "Duplicate clip",
        onSelect: () => onDuplicateClip(clip.id),
      });
    }
    if (onToggleMuteClip) {
      items.push({
        id: "mute-clip",
        label: clip.volume === 0 ? "Unmute clip" : "Mute clip",
        onSelect: () => onToggleMuteClip(clip.id),
      });
    }
    if (clip.nestedSequenceId) {
      const seqId = clip.nestedSequenceId;
      items.push({
        id: "open-nested",
        label: "Open nested sequence",
        onSelect: () => onOpenNestedSequence(seqId),
      });
    } else if (!activeNested && onNestClip) {
      items.push({
        id: "nest-clip",
        label: "Nest clip",
        onSelect: () => onNestClip(clip.id),
      });
    }
    if (onRippleDeleteClip) {
      items.push({
        id: "ripple-delete-clip",
        label: "Ripple delete clip",
        danger: true,
        onSelect: () => onRippleDeleteClip(clip.id),
      });
    }
    if (onDeleteClip) {
      items.push({
        id: "delete-clip",
        label: "Delete clip",
        shortcut: "Del",
        danger: true,
        onSelect: () => onDeleteClip(clip.id),
      });
    }
    return items;
  };

  const openClipContextMenu = (
    event: React.MouseEvent<HTMLElement>,
    clip: NleClip,
    returnFocusEl: HTMLElement | null = event.currentTarget,
  ) => {
    if (!onOpenContextMenu) return;
    event.preventDefault();
    event.stopPropagation();
    onSelectClip(clip.id);
    onOpenContextMenu({
      x: event.clientX,
      y: event.clientY,
      title: clip.name,
      items: buildClipMenuItems(clip),
      returnFocusEl,
    });
  };

  const buildCaptionMenuItems = (cue: CaptionCue): NleContextMenuItem[] => {
    const items: NleContextMenuItem[] = [
      {
        id: "seek-caption-start",
        label: "Seek to caption start",
        onSelect: () => onSeek(clampSeekMs(cue.startMs)),
      },
    ];
    if (onDeleteCaption) {
      items.push({
        id: "delete-caption",
        label: "Delete caption",
        danger: true,
        onSelect: () => onDeleteCaption(cue.id),
      });
    }
    return items;
  };

  const openCaptionContextMenu = (
    event: React.MouseEvent<HTMLElement>,
    cue: CaptionCue,
  ) => {
    if (!onOpenContextMenu) return;
    event.preventDefault();
    event.stopPropagation();
    onOpenContextMenu({
      x: event.clientX,
      y: event.clientY,
      title: cue.text,
      items: buildCaptionMenuItems(cue),
      returnFocusEl: null,
    });
  };

  const beginClipDrag = (event: React.PointerEvent, clip: NleClip) => {
    if (event.button !== 0) return;
    if (toolMode === "razor") {
      event.stopPropagation();
      const lane = event.currentTarget.parentElement;
      if (lane) {
        const rect = lane.getBoundingClientRect();
        const atMs = pxToMs(event.clientX - rect.left);
        onSplitAt(clip.id, atMs);
      } else {
        onSplitAt(clip.id, clampedPlayheadMs);
      }
      return;
    }
    event.stopPropagation();
    onSelectClip(clip.id);
    const startX = event.clientX;
    const originStart = clip.startMs;
    const originTrack = clip.trackId;
    let latestStart = originStart;
    const latestTrack = originTrack;
    let moved = false;

    const handleMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      if (!moved && Math.abs(dx) < 4) return;
      moved = true;
      const rawMs = Math.max(0, originStart + Math.round((dx / pxPerSec) * 1000));
      const { snappedMs, snapTarget } = snapTimeMs(state, rawMs, {
        excludeClipIds: [clip.id],
      });
      latestStart = snappedMs;
      setDrag({
        clipId: clip.id,
        originStartMs: originStart,
        originTrackId: originTrack,
        currentStartMs: snappedMs,
        currentTrackId: latestTrack,
        startClientX: startX,
        snapTarget,
      });
    };

    const handleUp = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      if (moved && latestStart !== originStart) {
        onMoveClip(clip.id, latestStart, latestTrack);
      }
      setDrag(null);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
  };

  const beginTrimDrag = (
    event: React.PointerEvent,
    clip: NleClip,
    edge: "start" | "end",
  ) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    onSelectClip(clip.id);
    const startX = event.clientX;
    const originEdgeMs = edge === "start" ? clip.startMs : clip.startMs + clip.durationMs;
    let latestEdgeMs = originEdgeMs;

    const handleMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const rawMs = Math.max(0, originEdgeMs + Math.round((dx / pxPerSec) * 1000));
      const { snappedMs, snapTarget } = snapTimeMs(state, rawMs, {
        excludeClipIds: [clip.id],
      });
      latestEdgeMs = snappedMs;
      setTrimDrag({
        clipId: clip.id,
        edge,
        originEdgeMs,
        currentEdgeMs: snappedMs,
        startClientX: startX,
        snapTarget,
      });
    };

    const handleUp = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      if (latestEdgeMs !== originEdgeMs) {
        onTrimClip(clip.id, edge, latestEdgeMs);
      }
      setTrimDrag(null);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
  };

  const activeRippleClip = activeClips.find((c) => c.id === state.selectedClipId) ?? null;
  const showRippleCallout =
    trimDrag !== null ||
    (toolMode === "ripple" && demoOverlay?.rippleTrimDeltaMs !== undefined && activeRippleClip !== null);

  const rippleCalloutDeltaMs =
    trimDrag !== null
      ? trimDrag.currentEdgeMs - trimDrag.originEdgeMs
      : demoOverlay?.rippleTrimDeltaMs ?? 0;

  return (
    <section
      className="fc-adv-timeline"
      data-testid="timeline-area"
      aria-label="NLE multi-track timeline"
    >
      <div className="fc-timeline-toolbar">
        <div className="fc-timeline-toolbar-left">
          <span className="fc-timeline-heading">
            {activeNested ? `Nested: ${activeNested.name}` : "NLE Multi-Track Timeline"}
          </span>
          <span className="fc-mono-meta" data-testid="advanced-sequence-duration">
            {formatTimecodeCs(seqDurationMs)}
          </span>

          {activeNested && (
            <button
              type="button"
              className="fc-tool-pill is-linked"
              onClick={onExitNestedSequence}
            >
              ← Main Sequence
            </button>
          )}

          <button
            type="button"
            className={`fc-tool-pill${toolMode === "select" ? " is-selected" : ""}`}
            aria-pressed={toolMode === "select"}
            data-testid="tool-select-btn"
            onClick={() => onToolModeChange("select")}
          >
            Select (V)
          </button>

          <button
            type="button"
            className={`fc-tool-pill fc-tool-ripple${toolMode === "ripple" || demoOverlay?.rippleTrimDeltaMs !== undefined ? " is-active" : ""}`}
            aria-pressed={toolMode === "ripple"}
            data-testid="tool-ripple-btn"
            onClick={() => onToolModeChange("ripple")}
          >
            Ripple Trim (B)
          </button>

          <button
            type="button"
            className={`fc-tool-pill fc-tool-razor${toolMode === "razor" || demoOverlay?.showRazorCallout ? " is-active" : ""}`}
            aria-pressed={toolMode === "razor"}
            data-testid="tool-razor-btn"
            onClick={() => {
              if (toolMode === "razor" && state.selectedClipId) {
                onSplitAt(state.selectedClipId, clampedPlayheadMs);
              } else {
                onToolModeChange("razor");
              }
            }}
          >
            Razor / Split (C)
          </button>

          <button
            type="button"
            className="fc-tool-pill"
            data-testid="tool-marker-btn"
            onClick={onAddMarker}
          >
            Marker (M)
          </button>

          <button
            type="button"
            className={`fc-tool-pill fc-tool-snap${snappingOn ? " is-active" : ""}`}
            aria-pressed={snappingOn}
            data-testid="tool-snap-btn"
            onClick={onToggleSnapping}
          >
            {snappingOn ? "Snap ON (S)" : "Snap OFF (S)"}
          </button>

          <button
            type="button"
            className={`fc-tool-pill fc-tool-linked${linkedOn ? " is-active" : ""}`}
            aria-pressed={linkedOn}
            data-testid="tool-linked-btn"
            onClick={onToggleLinkedSelection}
          >
            {linkedOn ? "Linked V1+A1" : "Unlinked"}
          </button>
        </div>

        <div className="fc-timeline-toolbar-right">
          <span className="fc-mono-meta">
            3 Video + 2 Audio Tracks · {syncLocksActive ? "Sync Locks Active" : "Sync Locks Off"}
          </span>
          <div className="fc-zoom-group" role="group" aria-label="Timeline zoom">
            {onSetZoom && (
              <>
                <button
                  type="button"
                  className="fc-zoom-btn"
                  data-testid="timeline-zoom-out-btn"
                  aria-label="Zoom out timeline"
                  disabled={pxPerSec <= MIN_TIMELINE_PX_PER_SECOND}
                  onClick={() => handleStepZoom(0.75)}
                >
                  -
                </button>
                <button
                  type="button"
                  className="fc-zoom-btn"
                  data-testid="timeline-zoom-in-btn"
                  aria-label="Zoom in timeline"
                  disabled={pxPerSec >= MAX_TIMELINE_PX_PER_SECOND}
                  onClick={() => handleStepZoom(1.35)}
                >
                  +
                </button>
              </>
            )}
            <button
              type="button"
              className="fc-fit-btn"
              data-testid="timeline-fit-btn"
              onClick={handleFitZoom}
              aria-label="Fit timeline to viewport"
            >
              Fit
            </button>
          </div>
        </div>
      </div>

      <div className="fc-timeline-scroll" ref={laneScrollRef}>
        <div
          className="fc-timeline-grid"
          style={{ width: TRACK_HEADER_WIDTH + timelineTrackWidth }}
        >
          {/* Ruler row */}
          <div className="fc-timeline-ruler-row">
            <div className="fc-tracks-locks-head">TRACKS &amp; LOCKS</div>
            <div className="fc-ruler-track">
              <div
                ref={rulerScrubRef}
                className="fc-ruler-scrub-hit"
                data-testid="advanced-timeline-ruler"
                role="slider"
                tabIndex={0}
                aria-label="Timeline playhead ruler"
                aria-valuemin={0}
                aria-valuemax={seqDurationMs}
                aria-valuenow={clampedPlayheadMs}
                onPointerDown={beginRulerScrub}
                onClick={(event) => {
                  seekFromRulerClientX(event.clientX, event.currentTarget);
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowRight") {
                    event.preventDefault();
                    onSeek(clampSeekMs(clampedPlayheadMs + 500));
                  } else if (event.key === "ArrowLeft") {
                    event.preventDefault();
                    onSeek(clampSeekMs(clampedPlayheadMs - 500));
                  } else if (event.key === "Home") {
                    event.preventDefault();
                    onSeek(0);
                  } else if (event.key === "End") {
                    event.preventDefault();
                    onSeek(seqDurationMs);
                  }
                }}
              />
              {tickMarks.map((ms) => (
                <div
                  key={ms}
                  className="fc-ruler-tick"
                  style={{ left: msToPx(ms) }}
                >
                  <span>
                    {String(Math.floor(ms / 60000)).padStart(2, "0")}:
                    {String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}
                  </span>
                </div>
              ))}

              {(state.markers ?? []).map((marker) => {
                const isSnappedMarker =
                  activeSnapGuideMs !== null && Math.abs(marker.timeMs - activeSnapGuideMs) < 50;
                return (
                  <button
                    key={marker.id}
                    type="button"
                    className={`fc-marker-pill${isSnappedMarker ? " is-snap" : ""}`}
                    style={{ left: msToPx(marker.timeMs) }}
                    data-testid={`marker-${marker.id}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onSeek(clampSeekMs(marker.timeMs));
                    }}
                  >
                    {isSnappedMarker
                      ? `SNAP ${formatTimecodeCs(marker.timeMs)} · ${marker.label}`
                      : marker.label}
                  </button>
                );
              })}

              <div
                className={`fc-playhead-badge${showRazorLine ? " is-razor" : ""}`}
                style={{ left: playheadPx }}
                data-testid="timeline-playhead-badge"
              >
                {formatTimecodeCs(clampedPlayheadMs)}
              </div>
            </div>
          </div>

          {/* Track lanes container */}
          <div className="fc-tracks-canvas">
            {/* Vertical grid lines */}
            <div className="fc-tracks-gridlines" aria-hidden="true">
              {tickMarks.map((ms) => (
                <span key={ms} style={{ left: TRACK_HEADER_WIDTH + msToPx(ms) }} />
              ))}
            </div>

            {ADVANCED_NLE_TRACKS.map((track) => {
              const locked = isTrackSyncLocked(state, track.id);
              const hidden = isTrackHidden(state, track.id);
              const showLinkPill = track.id === "v1" || track.id === "a1";
              const trackClips =
                track.id === "v3"
                  ? []
                  : activeClips.filter((clip) => clip.trackId === track.id);
              const visualLeftByClipId = new Map<string, number>();
              let prevVisualRight = 0;
              for (const clip of [...trackClips].sort((a, b) => a.startMs - b.startMs)) {
                const isClipLiveDrag = drag?.clipId === clip.id;
                const isClipDemoDrag = !drag && demoOverlay?.midDragClipId === clip.id;
                const isClipDragging = isClipLiveDrag || isClipDemoDrag;
                const clipRenderStartMs = isClipLiveDrag
                  ? drag.currentStartMs
                  : isClipDemoDrag
                    ? clip.startMs + (demoOverlay?.midDragDeltaMs ?? 2400)
                    : trimDrag?.clipId === clip.id && trimDrag.edge === "start"
                      ? trimDrag.currentEdgeMs
                      : clip.startMs;
                const clipRenderDurationMs =
                  trimDrag?.clipId === clip.id && trimDrag.edge === "end"
                    ? Math.max(100, trimDrag.currentEdgeMs - clip.startMs)
                    : trimDrag?.clipId === clip.id && trimDrag.edge === "start"
                      ? Math.max(100, clip.startMs + clip.durationMs - trimDrag.currentEdgeMs)
                      : clip.durationMs;
                const rawLeft = msToPx(clipRenderStartMs);
                const clipWidth = Math.max(36, msToPx(clipRenderDurationMs));
                const visualLeft = isClipDragging ? rawLeft : Math.max(rawLeft, prevVisualRight);
                visualLeftByClipId.set(clip.id, visualLeft);
                if (!isClipDragging) {
                  prevVisualRight = visualLeft + clipWidth;
                }
              }

              return (
                <div
                  key={track.id}
                  className={`fc-track-row${hidden ? " is-muted-track" : ""}`}
                  data-testid={`track-${track.id}`}
                >
                  <div className={`fc-track-header fc-accent-${track.accent ?? "indigo"}`}>
                    <div className="fc-track-name">{track.label}</div>
                    <div className="fc-track-controls">
                      <button
                        type="button"
                        className={`fc-track-vis-btn${hidden ? " is-hidden" : ""}`}
                        aria-label={`${hidden ? "Show" : "Hide"} ${track.label}`}
                        aria-pressed={!hidden}
                        onClick={() => onToggleTrackHidden(track.id)}
                      >
                        <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
                          <path
                            d="M1.2 6.5C2.3 4.3 4.2 3.2 6.5 3.2C8.8 3.2 10.7 4.3 11.8 6.5C10.7 8.7 8.8 9.8 6.5 9.8C4.2 9.8 2.3 8.7 1.2 6.5Z"
                            stroke="currentColor"
                            strokeWidth="1.2"
                          />
                          <circle cx="6.5" cy="6.5" r="1.5" stroke="currentColor" strokeWidth="1.2" />
                        </svg>
                      </button>

                      <button
                        type="button"
                        className={`fc-sync-lock-btn${locked ? " is-locked" : ""}`}
                        aria-pressed={locked}
                        data-testid={`sync-lock-${track.id}`}
                        onClick={() => onToggleSyncLock(track.id)}
                      >
                        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                          <rect x="2" y="4.5" width="6" height="4.2" rx="1" stroke="currentColor" strokeWidth="1.1" />
                          <path d="M3.3 4.5V3.2C3.3 2.2 4.1 1.5 5 1.5C5.9 1.5 6.7 2.2 6.7 3.2V4.5" stroke="currentColor" strokeWidth="1.1" />
                        </svg>
                        <span>Sync Lock</span>
                      </button>

                      {showLinkPill && (
                        <button
                          type="button"
                          className={`fc-linked-pill-btn${linkedOn ? " is-linked" : ""}`}
                          aria-pressed={linkedOn}
                          onClick={onToggleLinkedSelection}
                        >
                          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                            <path
                              d="M4.2 6.2L5.8 4.6M3.5 4.8L2.5 5.8C1.9 6.4 1.9 7.3 2.5 7.9C3.1 8.5 4 8.5 4.6 7.9L5.6 6.9M6.5 5.2L7.5 4.2C8.1 3.6 8.1 2.7 7.5 2.1C6.9 1.5 6 1.5 5.4 2.1L4.4 3.1"
                              stroke="currentColor"
                              strokeWidth="1.1"
                              strokeLinecap="round"
                            />
                          </svg>
                          <span>Linked</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div
                    className="fc-track-lane"
                    onClick={(event) => {
                      if (event.target !== event.currentTarget) return;
                      const rect = event.currentTarget.getBoundingClientRect();
                      const raw = pxToMs(event.clientX - rect.left);
                      const { snappedMs } = snapTimeMs(state, raw);
                      onSeek(clampSeekMs(snappedMs));
                    }}
                    onDragOver={(event) => {
                      if (
                        event.dataTransfer.types.includes(LIBRARY_ASSET_DRAG_TYPE) ||
                        event.dataTransfer.types.includes("Files")
                      ) {
                        event.preventDefault();
                        event.dataTransfer.dropEffect = "copy";
                      }
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const rect = event.currentTarget.getBoundingClientRect();
                      const rawMs = pxToMs(event.clientX - rect.left);
                      const { snappedMs } = snapTimeMs(state, rawMs);
                      const asset = parseLibraryAssetDragData(
                        event.dataTransfer.getData(LIBRARY_ASSET_DRAG_TYPE),
                        libraryItems,
                      );
                      if (asset) {
                        onDropLibraryAsset(asset, track.id, snappedMs);
                        return;
                      }
                      const files = Array.from(event.dataTransfer.files ?? []);
                      if (files.length > 0) {
                        onDropFilesOnTrack(files, track.id, snappedMs);
                      }
                    }}
                  >
                    {/* V3 Captions / Text lane renders caption cues */}
                    {track.id === "v3" &&
                      !activeNested &&
                      state.captions.map((cue) => {
                        const left = msToPx(cue.startMs);
                        const width = Math.max(40, msToPx(cue.endMs - cue.startMs));
                        const snappedTag =
                          activeSnapGuideMs !== null && Math.abs(cue.endMs - activeSnapGuideMs) < 50
                            ? " (Snapped)"
                            : "";
                        return (
                          <div
                            key={cue.id}
                            className="fc-clip fc-clip-v3"
                            style={{ left, width }}
                            title={cue.text}
                            data-testid={`caption-clip-${cue.id}`}
                            onContextMenu={(event) => openCaptionContextMenu(event, cue)}
                          >
                            <div className="fc-clip-title">VTT: {cue.text}</div>
                            <div className="fc-clip-sub">
                              {formatTimecodeTenths(cue.startMs)} - {formatTimecodeTenths(cue.endMs)}
                              {snappedTag}
                            </div>
                          </div>
                        );
                      })}

                    {/* Video / Audio / Nested clips */}
                    {trackClips.map((clip) => {
                      const isLiveDragging = drag?.clipId === clip.id;
                      const isDemoDragging =
                        !drag && demoOverlay?.midDragClipId === clip.id;
                      const isDragging = isLiveDragging || isDemoDragging;

                      const dragOriginMs = isLiveDragging
                        ? drag.originStartMs
                        : clip.startMs;
                      const renderStartMs = isLiveDragging
                        ? drag.currentStartMs
                        : isDemoDragging
                          ? clip.startMs + (demoOverlay?.midDragDeltaMs ?? 2400)
                          : trimDrag?.clipId === clip.id && trimDrag.edge === "start"
                            ? trimDrag.currentEdgeMs
                            : clip.startMs;

                      const renderDurationMs =
                        trimDrag?.clipId === clip.id && trimDrag.edge === "end"
                          ? Math.max(100, trimDrag.currentEdgeMs - clip.startMs)
                          : trimDrag?.clipId === clip.id && trimDrag.edge === "start"
                            ? Math.max(100, clip.startMs + clip.durationMs - trimDrag.currentEdgeMs)
                            : clip.durationMs;

                      const left = visualLeftByClipId.get(clip.id) ?? msToPx(renderStartMs);
                      const width = Math.max(36, msToPx(renderDurationMs));
                      const selected = selectedIds.has(clip.id);
                      const isPrimarySelected = state.selectedClipId === clip.id;
                      const isRippleActive =
                        isPrimarySelected &&
                        (toolMode === "ripple" ||
                          trimDrag?.clipId === clip.id ||
                          demoOverlay?.rippleTrimDeltaMs !== undefined);
                      const showLinkedTag = linkedOn && Boolean(clip.linkGroupId) && selected;
                      const isAudio = track.kind === "audio";
                      const waveBars = isAudio
                        ? deterministicWaveform(clip.id, Math.max(10, Math.floor((width - 16) / 6)))
                        : [];
                      const dragDeltaMs = renderStartMs - dragOriginMs;

                      return (
                        <div key={clip.id} className="fc-clip-fragment">
                          {isDragging && (
                            <>
                              <div
                                className="fc-clip-ghost-origin"
                                data-testid={`clip-ghost-${clip.id}`}
                                style={{ left: msToPx(dragOriginMs), width }}
                              >
                                <div className="fc-clip-title">
                                  Ghost Origin ({formatTimecodeTenths(dragOriginMs)})
                                </div>
                                <div className="fc-clip-sub">Original slot before drag</div>
                              </div>
                              <div
                                className="fc-drag-delta-arrow"
                                aria-hidden="true"
                                style={{
                                  left: msToPx(dragOriginMs) + width - 4,
                                  width: Math.max(22, left - (msToPx(dragOriginMs) + width - 4)),
                                }}
                              >
                                <span className="fc-drag-delta-line" />
                                <span className="fc-drag-delta-head">→</span>
                              </div>
                            </>
                          )}

                          <div
                            role="button"
                            tabIndex={0}
                            title={clip.name}
                            data-testid={`timeline-clip-${clip.id}`}
                            aria-pressed={selected}
                            className={`fc-clip fc-clip-${track.id}${clip.kind === "nested" ? " is-nested" : ""}${selected ? " is-selected" : ""}${isRippleActive ? " is-ripple-active" : ""}${isDragging ? " is-mid-drag" : ""}`}
                            style={{ left, width }}
                            onPointerDown={(event) => beginClipDrag(event, clip)}
                            onClick={(event) => {
                              event.stopPropagation();
                              onSelectClip(clip.id);
                            }}
                            onContextMenu={(event) => openClipContextMenu(event, clip, event.currentTarget)}
                            onDoubleClick={(event) => {
                              event.stopPropagation();
                              if (clip.nestedSequenceId) {
                                onOpenNestedSequence(clip.nestedSequenceId);
                              }
                            }}
                            onKeyDown={(event) => {
                              if (isKeyboardContextMenuEvent(event) && onOpenContextMenu) {
                                event.preventDefault();
                                event.stopPropagation();
                                onSelectClip(clip.id);
                                const pos = anchorPositionFromElement(event.currentTarget);
                                onOpenContextMenu({
                                  ...pos,
                                  title: clip.name,
                                  items: buildClipMenuItems(clip),
                                  returnFocusEl: event.currentTarget,
                                });
                                return;
                              }
                              if (event.key === "Enter") {
                                event.preventDefault();
                                if (clip.nestedSequenceId) {
                                  onOpenNestedSequence(clip.nestedSequenceId);
                                } else {
                                  onSelectClip(clip.id);
                                }
                              } else if (event.key === "ArrowRight" && event.shiftKey) {
                                event.preventDefault();
                                onTrimClip(clip.id, "end", clip.startMs + clip.durationMs + 500);
                              } else if (event.key === "ArrowLeft" && event.shiftKey) {
                                event.preventDefault();
                                onTrimClip(clip.id, "end", clip.startMs + clip.durationMs - 500);
                              } else if (event.key === "ArrowRight") {
                                event.preventDefault();
                                onMoveClip(clip.id, clip.startMs + 500);
                              } else if (event.key === "ArrowLeft") {
                                event.preventDefault();
                                onMoveClip(clip.id, Math.max(0, clip.startMs - 500));
                              } else if (
                                (event.key === "Delete" || event.key === "Backspace") &&
                                onDeleteClip
                              ) {
                                event.preventDefault();
                                onDeleteClip(clip.id);
                              }
                            }}
                          >
                            <div className="fc-clip-top-row">
                              <span className="fc-clip-title">
                                {isDragging ? `${clip.name} (Mid-Drag)` : clip.name}
                              </span>
                              {clip.kind === "nested" && (
                                <span className="fc-clip-nested-badge">NESTED</span>
                              )}
                              {showLinkedTag && (
                                <span
                                  className="fc-clip-linked-badge"
                                  data-testid={`linked-badge-${clip.id}`}
                                >
                                  LINKED V1+A1
                                </span>
                              )}
                            </div>

                            <div className="fc-clip-sub">
                              {isDragging
                                ? `Dragging ${dragDeltaMs >= 0 ? "+" : ""}${formatTimecodeTenths(Math.abs(dragDeltaMs))}${
                                    (drag?.snapTarget?.label ?? demoOverlay?.midDragSnapLabel)
                                      ? ` · Snapped ${drag?.snapTarget?.label ?? demoOverlay?.midDragSnapLabel}`
                                      : ""
                                  }`
                                : isRippleActive
                                  ? `${trimMode === "ripple" ? "Ripple" : trimMode} Trim Active`
                                  : clip.volume === 0
                                    ? "Muted"
                                    : clip.audioNote
                                      ? clip.audioNote
                                      : `${formatTimecodeTenths(clip.startMs)} - ${formatTimecodeTenths(clip.startMs + clip.durationMs)}`}
                            </div>
                            <span className="sr-only"> ({track.id.toUpperCase()})</span>

                            {isAudio && (
                              <div className="fc-waveform-bars" aria-hidden="true">
                                {waveBars.map((h, i) => (
                                  <span key={i} style={{ height: `${h}px` }} />
                                ))}
                              </div>
                            )}

                            {/* Pointer trim handles nested inside clip so sibling overlays do not obscure WCAG 2.2 AA target-size (#605); keyboard trim via Shift+Arrows on clip or Inspector Trim tab */}
                            <div
                              aria-hidden="true"
                              data-testid={`trim-handle-start-${clip.id}`}
                              className={`fc-trim-handle fc-trim-handle-start${isDragging ? " is-mid-drag-handle" : ""}`}
                              onPointerDown={(event) => beginTrimDrag(event, clip, "start")}
                              onClick={(event) => event.stopPropagation()}
                              onContextMenu={(event) =>
                                openClipContextMenu(
                                  event,
                                  clip,
                                  event.currentTarget.closest<HTMLElement>(".fc-clip"),
                                )
                              }
                            />

                            <div
                              aria-hidden="true"
                              data-testid={`trim-handle-end-${clip.id}`}
                              className={`fc-trim-handle fc-trim-handle-end${isRippleActive ? " is-active-ripple" : ""}${isDragging ? " is-mid-drag-handle" : ""}`}
                              onPointerDown={(event) => beginTrimDrag(event, clip, "end")}
                              onClick={(event) => event.stopPropagation()}
                              onContextMenu={(event) =>
                                openClipContextMenu(
                                  event,
                                  clip,
                                  event.currentTarget.closest<HTMLElement>(".fc-clip"),
                                )
                              }
                            >
                              {isRippleActive && (
                                <span className="fc-trim-grip" aria-hidden="true">
                                  <i />
                                  <i />
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            {/* Playhead / Razor Split vertical line */}
            <div
              className={`fc-timeline-playhead-line${showRazorLine ? " is-razor" : ""}`}
              style={{ left: TRACK_HEADER_WIDTH + playheadPx }}
              data-testid="razor-split-line"
              aria-hidden="true"
            />

            {showRazorLine && (
              <div
                className="fc-callout fc-callout-razor"
                style={{ left: TRACK_HEADER_WIDTH + playheadPx }}
                data-testid="razor-split-callout"
              >
                <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden="true">
                  <circle cx="3" cy="3" r="1.4" stroke="currentColor" strokeWidth="1.1" />
                  <circle cx="3" cy="8" r="1.4" stroke="currentColor" strokeWidth="1.1" />
                  <path d="M4.2 3.8L9.2 8.2M4.2 7.2L9.2 2.8" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
                </svg>
                <span>Split / Add Edit (C) · {linkedOn ? "V1+A1" : "Single Track"}</span>
              </div>
            )}

            {/* Magnetic Snap Guide vertical line + callout */}
            {activeSnapGuideMs !== null && (
              <>
                <div
                  className="fc-snap-guide-line"
                  style={{ left: TRACK_HEADER_WIDTH + msToPx(activeSnapGuideMs) }}
                  data-testid="magnetic-snap-guide"
                  aria-hidden="true"
                />
                <div
                  className="fc-callout fc-callout-snap"
                  style={{ left: TRACK_HEADER_WIDTH + msToPx(activeSnapGuideMs) + 10 }}
                  data-testid="magnetic-snap-callout"
                >
                  <span>
                    Magnetic Snap Guide: {formatTimecodeCs(activeSnapGuideMs)}
                    {activeSnapLabel ? ` (${activeSnapLabel})` : ""}
                  </span>
                </div>
              </>
            )}

            {/* Active Ripple Trim Callout */}
            {showRippleCallout && activeRippleClip && (
              <div
                className="fc-callout fc-callout-ripple"
                style={{
                  left:
                    TRACK_HEADER_WIDTH +
                    msToPx(activeRippleClip.startMs + activeRippleClip.durationMs) +
                    10,
                }}
                data-testid="ripple-trim-callout"
              >
                <span>
                  Ripple Trim {rippleCalloutDeltaMs >= 0 ? "+" : ""}
                  {(rippleCalloutDeltaMs / 1000).toFixed(1)}s (B)
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Manipulation States Legend */}
      <div className="fc-manipulation-legend" data-testid="manipulation-states-legend">
        <div className="fc-legend-items">
          <span className="fc-legend-item">
            <i className="fc-dot fc-dot-drag" aria-hidden="true" />
            Mid-Drag Clip + Ghost Origin (V2)
          </span>
          <span className="fc-legend-item">
            <i className="fc-dot fc-dot-ripple" aria-hidden="true" />
            Active Ripple Trim Handles (V1)
          </span>
          <span className="fc-legend-item">
            <i className="fc-dot fc-dot-razor" aria-hidden="true" />
            Razor Split / Add Edit (V1+A1)
          </span>
          <span className="fc-legend-item">
            <i className="fc-dot fc-dot-snap" aria-hidden="true" />
            Magnetic Snap Guide ({formatTimecodeCs(activeSnapGuideMs ?? clampedPlayheadMs)})
          </span>
          <span className="fc-legend-item">
            <i className="fc-dot fc-dot-linked" aria-hidden="true" />
            Linked Selection &amp; Sync Locks {linkedOn && syncLocksActive ? "ON" : "Custom"}
          </span>
        </div>
        <span className="fc-mono-meta">
          Unlimited Undo · {(state.nestedSequences?.length ?? 0) > 0 ? `${state.nestedSequences?.length} Nested` : "Nesting Ready"}
        </span>
      </div>
    </section>
  );
}
