/**
 * NlePanels (issue #526): PreviewStage, InspectorPanel and
 * TimelineArea, the presentation surfaces from Screen 3 of the
 * approved frame (FilmCraftStudioFrame), driven by the hosted NLE
 * state in studio-next/nleState.
 *
 * PreviewStage is the program monitor: the active V1 clip name, the
 * transport (play, pause, seek, time display) and the caption
 * overlay for the cue under the playhead. InspectorPanel carries
 * the Clip, Audio and Captions tabs for the selected clip.
 * TimelineArea draws the 4 tracks (V2, V1, A1, CC1), accepts rail
 * drops at the drop time, and supports click select, trim through
 * the inspector numeric fields and split at the playhead. All state
 * changes go through the pure operations in nleState.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { MediaAsset } from "@finch-studio/media";
import {
  LIBRARY_ASSET_DRAG_TYPE,
  parseLibraryAssetDragData,
} from "../studio-next/sharedLibrary";
import {
  NLE_TRACKS,
  captionCueAt,
  clampPlayheadMs,
  clipAt,
  clipGeometry,
  sequenceDurationMs,
  type NleClip,
  type NleState,
} from "../studio-next/nleState";
import type { ClipTranscriptionUiState } from "../studio-next/transcriptBridge";
import {
  anchorPositionFromElement,
  isKeyboardContextMenuEvent,
  type NleContextMenuItem,
  type NleContextMenuState,
} from "./NleContextMenu";

function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export interface PreviewStageProps {
  state: NleState;
  libraryItems?: readonly MediaAsset[];
  playing: boolean;
  onTogglePlay: () => void;
  onSeek: (ms: number) => void;
  onUploadFiles?: ((files: File[]) => Promise<void>) | undefined;
  onAddCaptionAtPlayhead?: (() => void) | undefined;
  onSplitFirstEdit?: (() => void) | undefined;
  saveDestinationHint?: string | undefined;
  onOpenContextMenu?: ((menu: NleContextMenuState) => void) | undefined;
}

export function PreviewStage({
  state,
  libraryItems = [],
  playing,
  onTogglePlay,
  onSeek,
  onUploadFiles,
  onAddCaptionAtPlayhead,
  onSplitFirstEdit,
  saveDestinationHint,
  onOpenContextMenu,
}: PreviewStageProps) {
  const duration = sequenceDurationMs(state);
  const active = clipAt(state, "v1", state.playheadMs) ?? clipAt(state, "v2", state.playheadMs);
  const activeAsset = active
    ? libraryItems.find((item) => item.id === active.assetId) ?? null
    : null;
  const cue = captionCueAt(state, state.playheadMs);
  const emptyInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [dropActive, setDropActive] = useState(false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !active || active.kind !== "video") return;
    const localSec = Math.max(
      0,
      (active.sourceInMs + (state.playheadMs - active.startMs) * (active.speed ?? 1)) / 1000,
    );
    if (Number.isFinite(localSec) && Math.abs(el.currentTime - localSec) > 0.25) {
      try {
        el.currentTime = localSec;
      } catch {
        // Ignore seek before metadata arrives.
      }
    }
  }, [active, state.playheadMs]);

  const openPreviewMenu = (
    coords: { x: number; y: number },
    returnFocusEl: HTMLElement | null,
  ) => {
    if (!onOpenContextMenu) return;
    const items: NleContextMenuItem[] = [
      {
        id: "preview-play-pause",
        label: playing ? "Pause preview" : "Play preview",
        shortcut: "Space",
        disabled: duration === 0,
        onSelect: onTogglePlay,
      },
      {
        id: "preview-jump-start",
        label: "Jump to start",
        shortcut: "Home",
        onSelect: () => onSeek(0),
      },
    ];
    if (onAddCaptionAtPlayhead) {
      items.push({
        id: "preview-add-caption",
        label: "Add caption at playhead",
        onSelect: onAddCaptionAtPlayhead,
      });
    }
    onOpenContextMenu({
      x: coords.x,
      y: coords.y,
      title: "Preview monitor",
      items,
      returnFocusEl,
    });
  };

  const isEmpty = state.clips.length === 0;

  return (
    <section className="nle-preview" data-testid="preview-stage" aria-label="Program monitor">
      <div
        className={`nle-preview-screen${dropActive ? " is-drop-active" : ""}`}
        tabIndex={0}
        role="group"
        aria-label="Preview canvas"
        onContextMenu={(event) => {
          if (!onOpenContextMenu) return;
          event.preventDefault();
          openPreviewMenu({ x: event.clientX, y: event.clientY }, event.currentTarget);
        }}
        onKeyDown={(event) => {
          if (isKeyboardContextMenuEvent(event)) {
            event.preventDefault();
            openPreviewMenu(
              anchorPositionFromElement(event.currentTarget),
              event.currentTarget,
            );
          }
        }}
        onDragOver={(event) => {
          if (!onUploadFiles) return;
          if (event.dataTransfer?.types?.includes("Files")) {
            event.preventDefault();
            setDropActive(true);
          }
        }}
        onDragLeave={() => setDropActive(false)}
        onDrop={(event) => {
          setDropActive(false);
          if (!onUploadFiles) return;
          const files = Array.from(event.dataTransfer?.files ?? []);
          if (files.length > 0) {
            event.preventDefault();
            void onUploadFiles(files);
          }
        }}
      >
        {active && activeAsset?.remoteUrl && active.kind === "video" ? (
          <video
            ref={videoRef}
            src={activeAsset.remoteUrl}
            muted
            playsInline
            className="nle-preview-media"
            data-testid="simple-preview-video"
          />
        ) : active && activeAsset?.remoteUrl && active.kind === "image" ? (
          <img
            src={activeAsset.remoteUrl}
            alt={active.name}
            className="nle-preview-media"
          />
        ) : null}

        {isEmpty && onUploadFiles ? (
          <div className="nle-empty-start-card" data-testid="simple-empty-state">
            <h2 className="nle-empty-start-title">Start your video</h2>
            <p className="nle-empty-start-copy">
              Upload a video file or drop it right here to place it on your timeline.
            </p>
            <input
              ref={emptyInputRef}
              type="file"
              accept="video/*,audio/*,image/*"
              multiple
              aria-label="Upload video file"
              data-testid="simple-empty-file-input"
              className="sr-only"
              onChange={(event) => {
                const picked = Array.from(event.target.files ?? []);
                event.target.value = "";
                if (picked.length > 0) void onUploadFiles(picked);
              }}
            />
            <button
              type="button"
              className="finch-upload-cta-btn"
              data-testid="simple-empty-upload-btn"
              onClick={() => emptyInputRef.current?.click()}
            >
              Upload video
            </button>
            <p className="nle-empty-first-edit">
              First edit: once your clip loads, scrub to a cut point and click{" "}
              <strong>Split at playhead</strong> or trim its Start and End in the Inspector.
            </p>
          </div>
        ) : (
          <span className="nle-preview-clip">
            {active ? active.name : "No clip at the playhead"}
          </span>
        )}

        {cue && (
          <p className="nle-caption-overlay" data-testid="caption-overlay">
            {cue.text}
          </p>
        )}
      </div>

      {!isEmpty && onSplitFirstEdit && (
        <div className="nle-first-edit-banner" data-testid="simple-first-edit-guide">
          <span>
            Next step: move the playhead inside your clip and split or trim in the Inspector.
          </span>
          <button
            type="button"
            onClick={onSplitFirstEdit}
            data-testid="simple-guided-split-btn"
          >
            Split clip at midpoint
          </button>
        </div>
      )}

      {saveDestinationHint && (
        <p className="nle-save-destination" data-testid="simple-save-destination-note">
          {saveDestinationHint}
        </p>
      )}

      <div className="nle-transport">
        <button
          type="button"
          aria-label={playing ? "Pause preview" : "Play preview"}
          disabled={duration === 0 && !playing}
          onClick={onTogglePlay}
        >
          {playing ? "Pause" : "Play"}
        </button>
        <label>
          <span className="muted">Seek</span>
          <input
            type="range"
            aria-label="Seek preview"
            min={0}
            max={duration}
            step={100}
            disabled={duration === 0}
            value={Math.min(state.playheadMs, duration)}
            onChange={(event) => onSeek(clampPlayheadMs(state, Number(event.target.value)))}
          />
        </label>
        <span className="tl-time" aria-label="Preview time">
          {formatTime(Math.min(state.playheadMs, duration))} / {formatTime(duration)}
        </span>
      </div>
    </section>
  );
}

export interface InspectorPanelProps {
  state: NleState;
  onTrim: (clipId: string, edge: "start" | "end", toMs: number) => void;
  onVolume: (clipId: string, volume: number) => void;
  onCaptionText: (cueId: string, text: string) => void;
  onAddCaptionAtPlayhead?: (() => void) | undefined;
  onTranscribeClip?: ((clipId: string) => void | Promise<void>) | undefined;
  transcribeState?: ClipTranscriptionUiState | undefined;
}

export function InspectorPanel({
  state,
  onTrim,
  onVolume,
  onCaptionText,
  onAddCaptionAtPlayhead,
  onTranscribeClip,
  transcribeState,
}: InspectorPanelProps) {
  const [tab, setTab] = useState<"clip" | "audio" | "captions">("clip");
  const clip: NleClip | null =
    state.clips.find((item) => item.id === state.selectedClipId) ?? null;
  const isSpeechClip = clip !== null && (clip.kind === "video" || clip.kind === "audio");
  const clipTranscribeStatus =
    transcribeState && clip && transcribeState.clipId === clip.id ? transcribeState : null;
  const isTranscribing = clipTranscribeStatus?.status === "running";

  const renderTranscribeControl = () => {
    if (!onTranscribeClip) return null;
    return (
      <div style={{ marginTop: "0.5rem", marginBottom: "0.5rem" }}>
        <button
          type="button"
          data-testid="simple-transcribe-btn"
          disabled={!isSpeechClip || isTranscribing}
          aria-busy={isTranscribing || undefined}
          title={
            !isSpeechClip
              ? "Select a video or audio clip to transcribe"
              : undefined
          }
          onClick={() => clip && void onTranscribeClip(clip.id)}
        >
          {isTranscribing ? "Transcribing..." : "Transcribe clip"}
        </button>
        {clipTranscribeStatus?.message &&
          (clipTranscribeStatus.status === "error" ? (
            <p className="muted" role="alert" data-testid="simple-transcribe-error">
              {clipTranscribeStatus.message}
            </p>
          ) : (
            <p className="muted" aria-live="polite" data-testid="simple-transcribe-status">
              {clipTranscribeStatus.message}
            </p>
          ))}
      </div>
    );
  };
  return (
    <section className="nle-inspector" data-testid="inspector-panel" aria-label="Inspector">
      <div className="seg" role="tablist" aria-label="Inspector tabs">
        {(
          [
            ["clip", "Clip"],
            ["audio", "Audio"],
            ["captions", "Captions"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "active" : ""}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "clip" && (
        <div>
          {clip ? (
            <>
              <p>
                <strong>{clip.name}</strong>
              </p>
              <label>
                Start (ms)
                <input
                  type="number"
                  aria-label="Clip start in milliseconds"
                  value={clip.startMs}
                  onChange={(event) =>
                    onTrim(clip.id, "start", Number(event.target.value))
                  }
                />
              </label>
              <label>
                End (ms)
                <input
                  type="number"
                  aria-label="Clip end in milliseconds"
                  value={clip.startMs + clip.durationMs}
                  onChange={(event) => onTrim(clip.id, "end", Number(event.target.value))}
                />
              </label>
              <p className="muted">
                Source {clip.sourceInMs} to {clip.sourceOutMs} ms
              </p>
              {renderTranscribeControl()}
            </>
          ) : (
            <p className="muted">Select a clip on the timeline to inspect it.</p>
          )}
        </div>
      )}
      {tab === "audio" && (
        <div>
          {clip ? (
            <label>
              Volume
              <input
                type="range"
                aria-label="Clip volume"
                min={0}
                max={1}
                step={0.05}
                value={clip.volume}
                onChange={(event) => onVolume(clip.id, Number(event.target.value))}
              />
            </label>
          ) : (
            <p className="muted">Select a clip to adjust its audio.</p>
          )}
        </div>
      )}
      {tab === "captions" && (
        <div>
          {onAddCaptionAtPlayhead && (
            <button
              type="button"
              onClick={onAddCaptionAtPlayhead}
              data-testid="simple-add-caption-btn"
              style={{ marginBottom: "0.5rem" }}
            >
              + Add caption at playhead
            </button>
          )}
          {renderTranscribeControl()}
          {state.captions.length === 0 ? (
            <p className="muted">No caption cues yet.</p>
          ) : (
            state.captions.map((cue) => (
              <label key={cue.id}>
                {formatTime(cue.startMs)} to {formatTime(cue.endMs)}
                <input
                  type="text"
                  aria-label={`Caption at ${formatTime(cue.startMs)}`}
                  value={cue.text}
                  onChange={(event) => onCaptionText(cue.id, event.target.value)}
                />
              </label>
            ))
          )}
        </div>
      )}
    </section>
  );
}

export interface TimelineAreaProps {
  state: NleState;
  libraryItems: MediaAsset[];
  onSelectClip: (clipId: string) => void;
  onDropAsset: (asset: MediaAsset, atMs: number) => void;
  onSplitAtPlayhead: () => void;
  onSeek: (ms: number) => void;
  /** Pointer drag on a clip body moves it (issue #2247). */
  onMoveClip?: ((clipId: string, toStartMs: number) => void) | undefined;
  /** Pointer drag on a clip edge (outer 10px) trims it (issue #2247). */
  onTrimClip?:
    | ((clipId: string, edge: "start" | "end", toMs: number) => void)
    | undefined;
  onDeleteClip?: ((clipId: string) => void) | undefined;
  onDuplicateClip?: ((clipId: string) => void) | undefined;
  onToggleMuteClip?: ((clipId: string) => void) | undefined;
  onSplitClipAt?: ((clipId: string, atMs: number) => void) | undefined;
  onOpenContextMenu?: ((menu: NleContextMenuState) => void) | undefined;
}

interface TimelineClipDrag {
  clipId: string;
  mode: "move" | "start" | "end";
  originStartMs: number;
  originDurationMs: number;
  originClientX: number;
  latestMs: number;
  moved: boolean;
}

export function TimelineArea({
  state,
  libraryItems,
  onSelectClip,
  onDropAsset,
  onSplitAtPlayhead,
  onSeek,
  onMoveClip,
  onTrimClip,
  onDeleteClip,
  onDuplicateClip,
  onToggleMuteClip,
  onSplitClipAt,
  onOpenContextMenu,
}: TimelineAreaProps) {
  const clipDrag = useRef<TimelineClipDrag | null>(null);
  // The click a browser fires after a clip drag lands on the lane and
  // must not be read as a playhead seek (issue #2247).
  const suppressSeek = useRef(false);
  const rulerElRef = useRef<HTMLDivElement | null>(null);

  const seekClampedFromClientX = (rect: DOMRect, clientX: number) => {
    const xPx = Math.max(0, clientX - rect.left - 70);
    const rawMs = (xPx / state.pxPerSecond) * 1000;
    onSeek(clampPlayheadMs(state, rawMs));
  };

  const beginRulerScrub = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const el = event.currentTarget;
    let moved = false;
    const handleMove = (moveEvent: PointerEvent) => {
      moved = true;
      const rect = el.getBoundingClientRect();
      seekClampedFromClientX(rect, moveEvent.clientX);
    };
    const handleUp = (upEvent: PointerEvent) => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
      if (moved) {
        suppressSeek.current = true;
        const rect = el.getBoundingClientRect();
        seekClampedFromClientX(rect, upEvent.clientX);
      }
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
  };

  const beginClipDrag = (
    event: ReactPointerEvent<HTMLButtonElement>,
    clip: NleClip,
  ) => {
    if (event.button !== 0) return;
    if (!onMoveClip && !onTrimClip) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const offsetPx = event.clientX - rect.left;
    const edgePx = 10;
    let mode: TimelineClipDrag["mode"] = "move";
    if (onTrimClip && offsetPx <= edgePx) mode = "start";
    else if (onTrimClip && offsetPx >= rect.width - edgePx) mode = "end";
    if (mode === "move" && !onMoveClip) return;
    event.stopPropagation();
    onSelectClip(clip.id);
    const originEndMs = clip.startMs + clip.durationMs;
    const dragState: TimelineClipDrag = {
      clipId: clip.id,
      mode,
      originStartMs: clip.startMs,
      originDurationMs: clip.durationMs,
      originClientX: event.clientX,
      latestMs: mode === "end" ? originEndMs : clip.startMs,
      moved: false,
    };
    clipDrag.current = dragState;
    const handleMove = (moveEvent: PointerEvent) => {
      const dxPx = moveEvent.clientX - dragState.originClientX;
      if (Math.abs(dxPx) > 3) dragState.moved = true;
      const deltaMs = (dxPx / state.pxPerSecond) * 1000;
      dragState.latestMs =
        dragState.mode === "end"
          ? originEndMs + deltaMs
          : dragState.originStartMs + deltaMs;
    };
    const handleUp = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
      if (clipDrag.current === dragState) clipDrag.current = null;
      if (!dragState.moved) return;
      suppressSeek.current = true;
      if (dragState.mode === "move") {
        onMoveClip?.(dragState.clipId, Math.max(0, Math.round(dragState.latestMs)));
      } else {
        onTrimClip?.(dragState.clipId, dragState.mode, Math.round(dragState.latestMs));
      }
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
  };

  const openClipMenu = (
    clip: NleClip,
    coords: { x: number; y: number },
    returnFocusEl: HTMLElement | null,
  ) => {
    if (!onOpenContextMenu) return;
    const canSplitHere =
      state.playheadMs > clip.startMs && state.playheadMs < clip.startMs + clip.durationMs;
    const splitMidMs = clip.startMs + Math.round(clip.durationMs / 2);
    const items: NleContextMenuItem[] = [
      {
        id: "select-clip",
        label: "Select clip",
        onSelect: () => onSelectClip(clip.id),
      },
      {
        id: "split-clip",
        label: canSplitHere ? "Split at playhead" : "Split clip in half",
        disabled: clip.durationMs < 250,
        onSelect: () => {
          onSelectClip(clip.id);
          if (onSplitClipAt) {
            onSplitClipAt(clip.id, canSplitHere ? state.playheadMs : splitMidMs);
          } else {
            onSplitAtPlayhead();
          }
        },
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
    if (onDeleteClip) {
      items.push({
        id: "delete-clip",
        label: "Delete clip",
        danger: true,
        onSelect: () => onDeleteClip(clip.id),
      });
    }
    onOpenContextMenu({
      x: coords.x,
      y: coords.y,
      title: clip.name,
      items,
      returnFocusEl,
    });
  };

  const seqDuration = sequenceDurationMs(state);
  const gridDuration = Math.max(15000, seqDuration);
  const widthPx = Math.max(600, (gridDuration / 1000) * state.pxPerSecond + 120);
  const clampedPlayhead = Math.min(state.playheadMs, seqDuration);

  return (
    <section className="nle-timeline" data-testid="timeline-area" aria-label="Timeline">
      <div className="nle-timeline-tools">
        <button
          type="button"
          onClick={onSplitAtPlayhead}
          disabled={!state.selectedClipId}
        >
          Split at playhead
        </button>
        <span className="tl-time" data-testid="simple-timeline-timecode">
          {formatTime(clampedPlayhead)} / {formatTime(seqDuration)}
        </span>
      </div>
      <div
        className="nle-timeline-scroll"
        style={{ width: "100%", overflowX: "auto" }}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes(LIBRARY_ASSET_DRAG_TYPE)) {
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
          }
        }}
        onDrop={(event) => {
          const asset = parseLibraryAssetDragData(
            event.dataTransfer.getData(LIBRARY_ASSET_DRAG_TYPE),
            libraryItems,
          );
          if (!asset) return;
          event.preventDefault();
          const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
          const xPx = Math.max(0, event.clientX - rect.left - 70);
          onDropAsset(asset, (xPx / state.pxPerSecond) * 1000);
        }}
      >
        <div className="nle-timeline-inner" style={{ minWidth: widthPx, width: "100%" }}>
          <div
            ref={rulerElRef}
            className="nle-ruler"
            data-testid="timeline-ruler"
            role="slider"
            tabIndex={0}
            aria-label="Timeline playhead"
            aria-valuemin={0}
            aria-valuemax={seqDuration}
            aria-valuenow={clampedPlayhead}
            aria-valuetext={`${formatTime(clampedPlayhead)} of ${formatTime(seqDuration)}`}
            title="Click or drag to move the playhead"
            onPointerDown={beginRulerScrub}
            onClick={(event) => {
              if (suppressSeek.current) {
                suppressSeek.current = false;
                return;
              }
              const rect = event.currentTarget.getBoundingClientRect();
              seekClampedFromClientX(rect, event.clientX);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft") {
                event.preventDefault();
                onSeek(clampPlayheadMs(state, state.playheadMs - 500));
              } else if (event.key === "ArrowRight") {
                event.preventDefault();
                onSeek(clampPlayheadMs(state, state.playheadMs + 500));
              } else if (event.key === "Home") {
                event.preventDefault();
                onSeek(0);
              } else if (event.key === "End") {
                event.preventDefault();
                onSeek(seqDuration);
              }
            }}
          >
            <span className="timeline-lane-name">Ruler</span>
            {Array.from(
              { length: Math.floor(gridDuration / 5000) + 1 },
              (_, i) => i * 5000,
            ).map((tickMs) => (
              <span
                key={tickMs}
                className="nle-ruler-tick"
                style={{ left: 70 + (tickMs / 1000) * state.pxPerSecond }}
              >
                {formatTime(tickMs)}
              </span>
            ))}
          </div>
          {NLE_TRACKS.map((track) => (
            <div
              key={track.id}
              className="timeline-lane nle-lane"
              data-testid={`track-${track.id}`}
              onClick={(event) => {
                if (suppressSeek.current) {
                  suppressSeek.current = false;
                  return;
                }
                const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
                seekClampedFromClientX(rect, event.clientX);
              }}
            >
              <span className="timeline-lane-name">{track.label}</span>
              <div className="timeline-lane-track">
                {track.id === "cc1"
                  ? state.captions.map((cue) => (
                      <span
                        key={cue.id}
                        title={cue.text}
                        className="timeline-clip nle-caption-clip"
                        style={{
                          left: (cue.startMs / 1000) * state.pxPerSecond,
                          width: Math.max(
                            4,
                            ((cue.endMs - cue.startMs) / 1000) * state.pxPerSecond,
                          ),
                        }}
                      >
                        {cue.text}
                      </span>
                    ))
                  : state.clips
                      .filter((clip) => clip.trackId === track.id)
                      .map((clip) => {
                        const geometry = clipGeometry(clip, state.pxPerSecond);
                        return (
                          <button
                            key={clip.id}
                            type="button"
                            className={`timeline-clip${clip.id === state.selectedClipId ? " selected" : ""}`}
                            style={{ left: geometry.leftPx, width: geometry.widthPx }}
                            aria-label={`Clip ${clip.name}, starts ${formatTime(clip.startMs)}, duration ${formatTime(clip.durationMs)}`}
                            title={clip.name}
                            aria-pressed={clip.id === state.selectedClipId}
                            onPointerDown={(event) => beginClipDrag(event, clip)}
                            onClick={(event) => {
                              event.stopPropagation();
                              onSelectClip(clip.id);
                            }}
                            onContextMenu={(event) => {
                              if (!onOpenContextMenu) return;
                              event.preventDefault();
                              event.stopPropagation();
                              openClipMenu(
                                clip,
                                { x: event.clientX, y: event.clientY },
                                event.currentTarget,
                              );
                            }}
                            onKeyDown={(event) => {
                              if (isKeyboardContextMenuEvent(event)) {
                                event.preventDefault();
                                event.stopPropagation();
                                openClipMenu(
                                  clip,
                                  anchorPositionFromElement(event.currentTarget),
                                  event.currentTarget,
                                );
                              } else if (event.key === "Delete" || event.key === "Backspace") {
                                if (onDeleteClip) {
                                  event.preventDefault();
                                  onDeleteClip(clip.id);
                                }
                              }
                            }}
                          >
                            <span className="nle-clip-label">{clip.name}</span>
                          </button>
                        );
                      })}
              </div>
            </div>
          ))}
          <div
            className="timeline-playhead"
            aria-hidden="true"
            style={{
              left: 70 + (clampedPlayhead / 1000) * state.pxPerSecond,
              position: "relative",
            }}
          />
        </div>
      </div>
    </section>
  );
}
