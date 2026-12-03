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
import { useState } from "react";
import type { MediaAsset } from "@finch-studio/media";
import {
  LIBRARY_ASSET_DRAG_TYPE,
  parseLibraryAssetDragData,
} from "../studio-next/sharedLibrary";
import {
  NLE_TRACKS,
  captionCueAt,
  clipAt,
  clipGeometry,
  timelineDurationMs,
  type NleClip,
  type NleState,
} from "../studio-next/nleState";

function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export interface PreviewStageProps {
  state: NleState;
  playing: boolean;
  onTogglePlay: () => void;
  onSeek: (ms: number) => void;
}

export function PreviewStage({ state, playing, onTogglePlay, onSeek }: PreviewStageProps) {
  const duration = timelineDurationMs(state);
  const active = clipAt(state, "v1", state.playheadMs) ?? clipAt(state, "v2", state.playheadMs);
  const cue = captionCueAt(state, state.playheadMs);
  return (
    <section className="nle-preview" data-testid="preview-stage" aria-label="Program monitor">
      <div className="nle-preview-screen">
        <span className="nle-preview-clip">{active ? active.name : "No clip at the playhead"}</span>
        {cue && (
          <p className="nle-caption-overlay" data-testid="caption-overlay">
            {cue.text}
          </p>
        )}
      </div>
      <div className="nle-transport">
        <button
          type="button"
          aria-label={playing ? "Pause preview" : "Play preview"}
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
            value={Math.min(state.playheadMs, duration)}
            onChange={(event) => onSeek(Number(event.target.value))}
          />
        </label>
        <span className="tl-time" aria-label="Preview time">
          {formatTime(state.playheadMs)} / {formatTime(duration)}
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
}

export function InspectorPanel({ state, onTrim, onVolume, onCaptionText }: InspectorPanelProps) {
  const [tab, setTab] = useState<"clip" | "audio" | "captions">("clip");
  const clip: NleClip | null =
    state.clips.find((item) => item.id === state.selectedClipId) ?? null;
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
}

export function TimelineArea({
  state,
  libraryItems,
  onSelectClip,
  onDropAsset,
  onSplitAtPlayhead,
  onSeek,
}: TimelineAreaProps) {
  const duration = timelineDurationMs(state);
  const widthPx = Math.max(600, (duration / 1000) * state.pxPerSecond + 120);
  return (
    <section className="nle-timeline" data-testid="timeline-area" aria-label="Timeline">
      <div className="nle-timeline-tools">
        <button
          type="button"
          onClick={onSplitAtPlayhead}
          disabled={!state.selectedClipId}
          aria-label="Split selected clip at playhead"
        >
          Split at playhead
        </button>
        <span className="tl-time">{formatTime(state.playheadMs)}</span>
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
        <div style={{ width: widthPx }}>
          {NLE_TRACKS.map((track) => (
            <div
              key={track.id}
              className="timeline-lane nle-lane"
              data-testid={`track-${track.id}`}
              onClick={(event) => {
                const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
                const xPx = Math.max(0, event.clientX - rect.left - 70);
                onSeek((xPx / state.pxPerSecond) * 1000);
              }}
            >
              <span className="timeline-lane-name">{track.label}</span>
              <div className="timeline-lane-track">
                {track.id === "cc1"
                  ? state.captions.map((cue) => (
                      <span
                        key={cue.id}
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
                            aria-pressed={clip.id === state.selectedClipId}
                            onClick={(event) => {
                              event.stopPropagation();
                              onSelectClip(clip.id);
                            }}
                          >
                            {clip.name}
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
              left: 70 + (state.playheadMs / 1000) * state.pxPerSecond,
              position: "relative",
            }}
          />
        </div>
      </div>
    </section>
  );
}
