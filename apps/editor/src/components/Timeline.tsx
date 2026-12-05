/**
 * Per-scene timeline with capped lanes and audio waveform editing.
 */
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { projectTimeline } from "@finch-studio/animation";
import type { AudioObject } from "@finch-studio/core";
import {
  TIMELINE_LANES,
  timelineClipRange,
  timelineLaneForObject,
  snapTimelineTime,
  useStudioStore,
  type TimelineLane,
} from "../store";
import { getAudioClipMetadata, volumeToDecibels } from "../audioEditing";
import { sceneCueMarkers } from "../cuePoints";
import { CuePoints, CUE_MARKER_LABELS } from "./CuePoints";

const LANE_LABELS: Record<TimelineLane, string> = {
  main: "Main",
  overlay: "Overlay",
  voice: "Voice",
  music: "Music",
};

/**
 * Rendering-only sub-rows (issue #553): clips in one lane whose time
 * ranges overlap used to paint at identical coordinates (100% overlap,
 * e.g. a character clip and a text clip both spanning the whole scene
 * on the overlay lane). Each lane now packs its clips into sub-rows by
 * interval partitioning, so time-overlapping clips stack vertically
 * inside the lane instead of covering each other. This changes only
 * how clips paint; clip timing, lane assignment, and the
 * project/export model are untouched.
 */
export const CLIP_ROW_HEIGHT_PX = 30;
export const CLIP_ROW_GAP_PX = 4;

export function clipSubRows(
  ranges: { id: string; startMs: number; durationMs: number }[],
): { rowById: Map<string, number>; rowCount: number } {
  const sorted = [...ranges].sort((a, b) => a.startMs - b.startMs);
  const rowEnds: number[] = [];
  const rowById = new Map<string, number>();
  for (const entry of sorted) {
    const endMs = entry.startMs + entry.durationMs;
    let row = rowEnds.findIndex((rowEnd) => entry.startMs >= rowEnd);
    if (row === -1) {
      row = rowEnds.length;
      rowEnds.push(endMs);
    } else {
      rowEnds[row] = endMs;
    }
    rowById.set(entry.id, row);
  }
  return { rowById, rowCount: Math.max(1, rowEnds.length) };
}

interface ClipDrag {
  id: string;
  mode: "move" | "start" | "end";
  originStartMs: number;
  originDurationMs: number;
  originPointerX: number;
  sceneDurationMs: number;
  msPerPixel: number;
  moved: boolean;
}

interface Region {
  startMs: number;
  endMs: number;
}

export function Timeline({
  playing,
  setPlaying,
  tMs,
  setTMs,
}: {
  playing: boolean;
  setPlaying: (v: boolean) => void;
  tMs: number | null;
  setTMs: (ms: number | null) => void;
}) {
  const project = useStudioStore((s) => s.project);
  const currentSceneId = useStudioStore((s) => s.currentSceneId);
  const selectedClipId = useStudioStore((s) => s.selectedTimelineClipId);
  const snapEnabled = useStudioStore((s) => s.timelineSnapEnabled);
  const selectScene = useStudioStore((s) => s.selectScene);
  const selectClip = useStudioStore((s) => s.selectTimelineClip);
  const beginTimelineEdit = useStudioStore((s) => s.beginTimelineEdit);
  const endTimelineEdit = useStudioStore((s) => s.endTimelineEdit);
  const updateClip = useStudioStore((s) => s.updateTimelineClip);
  const splitClip = useStudioStore((s) => s.splitTimelineAt);
  const rippleDeleteClip = useStudioStore((s) => s.rippleDeleteTimelineClip);
  const rippleDeleteGap = useStudioStore((s) => s.rippleDeleteGapAt);
  const toggleSnap = useStudioStore((s) => s.toggleTimelineSnap);
  const rippleDeleteAudioRegion = useStudioStore((s) => s.rippleDeleteAudioRegion);
  const [zoom, setZoom] = useState(1);
  const [region, setRegion] = useState<Region | null>(null);
  const regionStart = useRef<number | null>(null);
  const drag = useRef<ClipDrag | null>(null);
  // Set when a clip drag (move or trim) ends: the click the browser
  // fires right after mouseup lands on the grid and must not be read
  // as a playhead seek (issue #2247: dragging a clip scrubbed the
  // playhead instead of moving the clip).
  const suppressSeek = useRef(false);
  const gridRef = useRef<HTMLDivElement>(null);

  const idx = project.scenes.findIndex((s) => s.id === currentSceneId);
  const scene = project.scenes[idx];
  const sceneDuration = scene?.durationMs ?? 0;
  const local = tMs ?? 0;
  const clips = scene?.objects ?? [];
  const audioClips = clips.filter(
    (object): object is AudioObject => object.type === "audio",
  );
  const selectedClip = clips.find((clip) => clip.id === selectedClipId);

  useEffect(() => () => endTimelineEdit(), [endTimelineEdit]);

  useEffect(() => {
    const applyDrag = (clientX: number) => {
      const active = drag.current;
      if (!active) return;
      if (Math.abs(clientX - active.originPointerX) > 3) active.moved = true;
      const deltaMs = (clientX - active.originPointerX) * active.msPerPixel;
      const snapEdge = (edgeMs: number) => {
        if (!snapEnabled) return edgeMs;
        const toleranceMs = 8 * active.msPerPixel;
        const otherEdges = clips
          .filter((clip) => clip.id !== active.id)
          .flatMap((clip) => {
            const range = timelineClipRange(clip, active.sceneDurationMs);
            return [range.startMs, range.startMs + range.durationMs];
          });
        const candidates = [0, active.sceneDurationMs, local, ...otherEdges];
        return snapTimelineTime(edgeMs, candidates, toleranceMs);
      };
      const originEndMs = active.originStartMs + active.originDurationMs;
      if (active.mode === "move") {
        const snapped = snapEdge(active.originStartMs + deltaMs);
        const startMs = Math.max(
          0,
          Math.min(snapped, active.sceneDurationMs - active.originDurationMs),
        );
        if (startMs !== active.originStartMs) {
          updateClip(active.id, { startMs }, false);
        }
      } else if (active.mode === "start") {
        const snapped = snapEdge(active.originStartMs + deltaMs);
        const startMs = Math.max(0, Math.min(snapped, originEndMs - 100));
        updateClip(active.id, {
          startMs,
          durationMs: originEndMs - startMs,
          trimEdge: "start",
        }, false);
      } else {
        const snapped = snapEdge(originEndMs + deltaMs);
        const durationMs = Math.max(
          100,
          Math.min(active.sceneDurationMs, snapped) - active.originStartMs,
        );
        updateClip(active.id, {
          durationMs,
          trimEdge: "end",
        }, false);
      }
    };
    const moveMouse = (event: MouseEvent) => applyDrag(event.clientX);
    const movePointer = (event: PointerEvent) => applyDrag(event.clientX);
    const end = () => {
      if (!drag.current) return;
      if (drag.current.moved) suppressSeek.current = true;
      drag.current = null;
      endTimelineEdit();
    };
    window.addEventListener("mousemove", moveMouse);
    window.addEventListener("mouseup", end);
    window.addEventListener("pointermove", movePointer);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("mousemove", moveMouse);
      window.removeEventListener("mouseup", end);
      window.removeEventListener("pointermove", movePointer);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, [clips, endTimelineEdit, local, snapEnabled, updateClip]);

  const beginClipDrag = (
    event: { preventDefault: () => void; stopPropagation: () => void; clientX: number },
    clipId: string,
    mode: ClipDrag["mode"],
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const clip = clips.find((item) => item.id === clipId);
    if (!clip) return;
    const range = timelineClipRange(clip, sceneDuration);
    const trackWidth = (gridRef.current?.getBoundingClientRect().width ?? 0) - 70;
    if (trackWidth <= 0) return;
    drag.current = {
      id: clip.id,
      mode,
      originStartMs: range.startMs,
      originDurationMs: range.durationMs,
      originPointerX: event.clientX,
      sceneDurationMs: sceneDuration,
      msPerPixel: sceneDuration / trackWidth,
      moved: false,
    };
    beginTimelineEdit();
    selectClip(clipId);
  };

  const seekBy = (deltaMs: number) => {
    setPlaying(false);
    setTMs(Math.max(0, Math.min(sceneDuration, local + deltaMs)));
  };

  const seekToSeconds = (value: string) => {
    const seconds = Number(value);
    if (!Number.isFinite(seconds)) return;
    setPlaying(false);
    setTMs(Math.max(0, Math.min(sceneDuration, seconds * 1000)));
  };

  const setClipBoundarySeconds = (
    clipId: string,
    edge: "start" | "duration",
    value: string,
  ) => {
    const clip = clips.find((item) => item.id === clipId);
    const seconds = Number(value);
    if (!clip || !Number.isFinite(seconds)) return;
    const range = timelineClipRange(clip, sceneDuration);
    if (edge === "start") {
      const startMs = Math.max(
        0,
        Math.min(seconds * 1000, range.startMs + range.durationMs - 100),
      );
      updateClip(clipId, {
        startMs,
        durationMs: range.startMs + range.durationMs - startMs,
        trimEdge: "start",
      });
    } else {
      const durationMs = Math.max(
        100,
        Math.min(sceneDuration - range.startMs, seconds * 1000),
      );
      updateClip(clipId, { durationMs, trimEdge: "end" });
    }
  };

  const trimWithKeys = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    clipId: string,
    edge: "start" | "end",
  ) => {
    const stepMs = event.shiftKey ? 1000 : 100;
    let deltaMs = 0;
    let absoluteMs: number | null = null;
    if (event.key === "ArrowLeft") deltaMs = -stepMs;
    else if (event.key === "ArrowRight") deltaMs = stepMs;
    else if (event.key === "Home") absoluteMs = 0;
    else if (event.key === "End") absoluteMs = sceneDuration;
    else return;
    event.preventDefault();
    event.stopPropagation();
    const clip = clips.find((item) => item.id === clipId);
    if (!clip) return;
    const range = timelineClipRange(clip, sceneDuration);
    beginTimelineEdit();
    if (edge === "start") {
      const target = absoluteMs ?? range.startMs + deltaMs;
      const startMs = Math.max(
        0,
        Math.min(target, range.startMs + range.durationMs - 100),
      );
      updateClip(clipId, {
        startMs,
        durationMs: range.startMs + range.durationMs - startMs,
        trimEdge: "start",
      });
    } else {
      const target = absoluteMs ?? range.startMs + range.durationMs + deltaMs;
      const endMs = Math.max(
        range.startMs + 100,
        Math.min(sceneDuration, target),
      );
      updateClip(clipId, { durationMs: endMs - range.startMs, trimEdge: "end" });
    }
    endTimelineEdit();
  };

  const changePlayhead = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (suppressSeek.current) {
      suppressSeek.current = false;
      return;
    }
    if (!gridRef.current) return;
    const bounds = gridRef.current.getBoundingClientRect();
    const trackWidth = bounds.width - 70;
    if (trackWidth <= 0) return;
    const raw = Math.max(
      0,
      Math.min(sceneDuration, ((event.clientX - bounds.left - 70) / trackWidth) * sceneDuration),
    );
    setPlaying(false);
    setTMs(raw);
  };

  function getRegionTime(event: ReactPointerEvent<HTMLDivElement>): number {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width) return 0;
    return Math.max(
      0,
      Math.min(sceneDuration, ((event.clientX - bounds.left) / bounds.width) * sceneDuration),
    );
  }

  function beginRegion(event: ReactPointerEvent<HTMLDivElement>) {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const time = getRegionTime(event);
    regionStart.current = time;
    setRegion({ startMs: time, endMs: time });
  }

  function moveRegion(event: ReactPointerEvent<HTMLDivElement>) {
    if (regionStart.current === null) return;
    setRegion({ startMs: regionStart.current, endMs: getRegionTime(event) });
  }

  function finishRegion(event: ReactPointerEvent<HTMLDivElement>) {
    if (regionStart.current === null) return;
    const time = getRegionTime(event);
    const startMs = Math.min(regionStart.current, time);
    const endMs = Math.max(regionStart.current, time);
    regionStart.current = null;
    setRegion(endMs - startMs >= 33 ? { startMs, endMs } : null);
  }

  return (
    <div className="timeline">
      <div className="timeline-scenes">
        {project.scenes.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`tl-scene${item.id === currentSceneId ? " active" : ""}`}
            style={{ flexGrow: item.durationMs }}
            onClick={() => {
              selectScene(item.id);
              setTMs(null);
              regionStart.current = null;
              setRegion(null);
            }}
            title={`${item.name} - ${(item.durationMs / 1000).toFixed(1)}s`}
          >
            <span className="tl-scene-label">{item.name}</span>
          </button>
        ))}
      </div>
      <div className="timeline-toolbar">
        <div className="timeline-controls">
          <button
            type="button"
            onClick={() => setPlaying(!playing)}
            aria-label={playing ? "Pause" : "Play"}
          >
            {playing ? "⏸" : "▶"}
          </button>
          <input
            type="range"
            min={0}
            max={sceneDuration}
            step={10}
            value={Math.min(local, sceneDuration)}
            onChange={(event) => {
              setPlaying(false);
              setTMs(parseInt(event.target.value, 10));
            }}
            aria-label="Scrub scene"
          />
          <span className="tl-time">
            {(local / 1000).toFixed(1)}s / {(sceneDuration / 1000).toFixed(1)}s
          </span>
          <button
            type="button"
            onClick={(event) => seekBy(event.shiftKey ? -1000 : -100)}
            aria-label="Step back playhead"
            title="Step playhead back 0.1s (Shift: 1s)"
          >
            {"\u23EE"} Step back
          </button>
          <button
            type="button"
            onClick={(event) => seekBy(event.shiftKey ? 1000 : 100)}
            aria-label="Step forward playhead"
            title="Step playhead forward 0.1s (Shift: 1s)"
          >
            Step forward {"\u23ED"}
          </button>
          <label className="timeline-playhead-field">
            Playhead (s)
            <input
              type="number"
              min={0}
              max={sceneDuration / 1000}
              step={0.1}
              value={Number((local / 1000).toFixed(2))}
              onChange={(event) => seekToSeconds(event.target.value)}
              aria-label="Playhead time in seconds"
            />
          </label>
        </div>
        <div className="timeline-tools">
          <button type="button" className={snapEnabled ? "active" : ""} onClick={toggleSnap}>
            Snap {snapEnabled ? "on" : "off"}
          </button>
          <button type="button" onClick={() => splitClip(local)}>Split at playhead</button>
          <button type="button" onClick={() => rippleDeleteGap(local)}>Ripple delete gap</button>
          {selectedClip && (
            <>
              <label className="clip-boundary-field">
                Clip start (s)
                <input
                  type="number"
                  min={0}
                  max={sceneDuration / 1000}
                  step={0.1}
                  value={Number(
                    (timelineClipRange(selectedClip, sceneDuration).startMs / 1000).toFixed(2),
                  )}
                  onChange={(event) =>
                    setClipBoundarySeconds(selectedClip.id, "start", event.target.value)
                  }
                  aria-label="Selected clip start in seconds"
                />
              </label>
              <label className="clip-boundary-field">
                Clip duration (s)
                <input
                  type="number"
                  min={0.1}
                  max={sceneDuration / 1000}
                  step={0.1}
                  value={Number(
                    (timelineClipRange(selectedClip, sceneDuration).durationMs / 1000).toFixed(2),
                  )}
                  onChange={(event) =>
                    setClipBoundarySeconds(selectedClip.id, "duration", event.target.value)
                  }
                  aria-label="Selected clip duration in seconds"
                />
              </label>
              <label className="timeline-lane-select">
                Track
                <select
                  aria-label="Move selected clip to lane"
                  value={timelineLaneForObject(selectedClip)}
                  onChange={(event) =>
                    updateClip(selectedClip.id, { lane: event.target.value as TimelineLane })
                  }
                >
                  {TIMELINE_LANES.map((lane) => (
                    <option key={lane} value={lane}>{LANE_LABELS[lane]}</option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                aria-label={`Ripple delete ${selectedClip.name ?? selectedClip.type}`}
                onClick={() => rippleDeleteClip(selectedClip.id)}
              >
                Ripple delete clip
              </button>
            </>
          )}
          <label className="timeline-zoom">
            Zoom
            <input
              type="range"
              min={0.5}
              max={3}
              step={0.25}
              value={zoom}
              onChange={(event) => setZoom(Number(event.target.value))}
              aria-label="Timeline zoom"
            />
          </label>
        </div>
      </div>
      <div className="timeline-viewport">
        <div
          className="timeline-grid"
          ref={gridRef}
          style={{ width: `${zoom * 100}%` }}
          onClick={changePlayhead}
        >
          <div className="timeline-ruler" aria-hidden="true">
            {[0, 25, 50, 75, 100].map((mark) => (
              <span key={mark} style={{ left: `${mark}%` }}>
                {((sceneDuration * mark) / 100 / 1000).toFixed(1)}s
              </span>
            ))}
          </div>
          {TIMELINE_LANES.map((lane) => {
            const laneClips = clips.filter(
              (clip) => timelineLaneForObject(clip) === lane,
            );
            const { rowById, rowCount } = clipSubRows(
              laneClips.map((clip) => {
                const range = timelineClipRange(clip, sceneDuration);
                return { id: clip.id, startMs: range.startMs, durationMs: range.durationMs };
              }),
            );
            const laneHeight = Math.max(
              38,
              rowCount * (CLIP_ROW_HEIGHT_PX + CLIP_ROW_GAP_PX) + CLIP_ROW_GAP_PX,
            );
            return (
            <div className="timeline-lane" key={lane} style={{ height: `${laneHeight}px` }} aria-label={`${LANE_LABELS[lane]} lane`}>
              <div className="timeline-lane-name">{LANE_LABELS[lane]}</div>
              <div className="timeline-lane-track">
                {laneClips.map((clip) => {
                    const range = timelineClipRange(clip, sceneDuration);
                    const left = (range.startMs / sceneDuration) * 100;
                    const width = (Math.min(range.durationMs, sceneDuration - range.startMs) / sceneDuration) * 100;
                    const row = rowById.get(clip.id) ?? 0;
                    return (
                      <div
                        key={clip.id}
                        className={`timeline-clip${clip.id === selectedClipId ? " selected" : ""}`}
                        style={{ left: `${left}%`, width: `${width}%`, top: `${CLIP_ROW_GAP_PX + row * (CLIP_ROW_HEIGHT_PX + CLIP_ROW_GAP_PX)}px`, height: `${CLIP_ROW_HEIGHT_PX}px` }}
                        onPointerDown={(event) => beginClipDrag(event, clip.id, "move")}
                        onClick={(event) => {
                          event.stopPropagation();
                          selectClip(clip.id);
                        }}
                        title={clip.name ?? clip.type}
                      >
                        {/* The clip surface itself is not interactive
                            (issue #551): a focusable clip containing
                            focusable trim buttons was an axe
                            nested-interactive violation on every
                            viewport. The trim handles are the clip
                            controls: real buttons inside a plain
                            container. Focusing a handle selects its
                            clip, and the #519 keyboard trim and the
                            toolbar boundary fields apply to it. */}
                        <button
                          type="button"
                          className="timeline-trim-handle start"
                          aria-label={`Trim start of ${clip.name ?? clip.type}`}
                          onPointerDown={(event) => beginClipDrag(event, clip.id, "start")}
                          onFocus={() => selectClip(clip.id)}
                          onKeyDown={(event) => trimWithKeys(event, clip.id, "start")}
                        />
                        <span className="timeline-clip-label">{clip.id === selectedClipId ? `✓ ${clip.name ?? clip.type}` : (clip.name ?? clip.type)}</span>
                        <button
                          type="button"
                          className="timeline-trim-handle end"
                          aria-label={`Trim end of ${clip.name ?? clip.type}`}
                          onPointerDown={(event) => beginClipDrag(event, clip.id, "end")}
                          onFocus={() => selectClip(clip.id)}
                          onKeyDown={(event) => trimWithKeys(event, clip.id, "end")}
                        />
                      </div>
                    );
                  })}
                <div
                  className="timeline-playhead"
                  style={{ left: `${(Math.min(local, sceneDuration) / sceneDuration) * 100}%` }}
                  aria-hidden="true"
                />
              </div>
            </div>
            );
          })}
          <div className="timeline-lane timeline-marker-lane" aria-label="Cue points lane">
            <div className="timeline-lane-name">Cues</div>
            <div className="timeline-lane-track">
              {scene && sceneCueMarkers(scene).map((marker) => (
                <button
                  key={marker.id ?? `${marker.atMs}-${marker.type}`}
                  type="button"
                  className="timeline-marker-chip"
                  style={{
                    left: `${sceneDuration ? (marker.atMs / sceneDuration) * 100 : 0}%`,
                  }}
                  title={`${CUE_MARKER_LABELS[marker.type]} at ${(marker.atMs / 1000).toFixed(1)}s${marker.label ? `: ${marker.label}` : ""}`}
                  aria-label={`${CUE_MARKER_LABELS[marker.type]} cue point at ${(marker.atMs / 1000).toFixed(1)} seconds`}
                  onClick={(event) => {
                    event.stopPropagation();
                    setPlaying(false);
                    setTMs(marker.atMs);
                  }}
                >
                  {marker.label ?? CUE_MARKER_LABELS[marker.type]}
                </button>
              ))}
              <div
                className="timeline-playhead"
                style={{ left: `${(Math.min(local, sceneDuration) / sceneDuration) * 100}%` }}
                aria-hidden="true"
              />
            </div>
          </div>
        </div>
      </div>
      <CuePoints tMs={tMs} setTMs={setTMs} />
      <span className="tl-time muted">
        Export: {(projectTimeline(project).totalMs / 1000).toFixed(1)}s total
      </span>
      {audioClips.length > 0 && (
        <section className="timeline-audio" aria-label="Audio timeline">
          <div className="timeline-region-row">
            <span className="audio-track-label">Edit region</span>
            <div
              className="timeline-region-ruler"
              onPointerDown={beginRegion}
              onPointerMove={moveRegion}
              onPointerUp={finishRegion}
              onPointerCancel={() => {
                regionStart.current = null;
                setRegion(null);
              }}
              aria-label="Drag to select an audio region"
              role="slider"
              aria-valuemin={0}
              aria-valuemax={sceneDuration}
              aria-valuenow={region ? Math.round(region.startMs) : 0}
            >
              {region && (
                <span
                  className="audio-region-selection"
                  style={{
                    left: `${(Math.min(region.startMs, region.endMs) / sceneDuration) * 100}%`,
                    width: `${(Math.abs(region.endMs - region.startMs) / sceneDuration) * 100}%`,
                  }}
                />
              )}
            </div>
          </div>
          {audioClips.map((clip) => (
            <AudioClipTrack
              key={clip.id}
              clip={clip}
              sceneDurationMs={sceneDuration}
            />
          ))}
          <div className="audio-region-actions">
            <span className="tl-time muted">
              {region && region.endMs > region.startMs
                ? `Selected ${(region.startMs / 1000).toFixed(2)}s to ${(region.endMs / 1000).toFixed(2)}s`
                : "Drag above to select a region"}
            </span>
            <button
              type="button"
              disabled={!region || region.endMs <= region.startMs}
              onClick={() => {
                if (!region) return;
                rippleDeleteAudioRegion(region.startMs, region.endMs);
                setRegion(null);
              }}
            >
              Ripple delete region
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

function AudioClipTrack({
  clip,
  sceneDurationMs,
}: {
  clip: AudioObject;
  sceneDurationMs: number;
}) {
  const updateAudioMetadata = useStudioStore((s) => s.updateAudioMetadata);
  const addAudioVolumeKeyframe = useStudioStore((s) => s.addAudioVolumeKeyframe);
  const updateObject = useStudioStore((s) => s.updateObject);
  const clipStartMs = Math.max(0, (clip.timing?.start ?? 0) * 1000);
  const durationMs = Math.max(
    1,
    (clip.timing?.duration ?? sceneDurationMs / 1000) * 1000,
  );
  const metadata = getAudioClipMetadata(clip);
  const peaks = metadata.waveformPeaks ?? [];
  const keyframes = metadata.volumeKeyframes ?? [];
  const fadeInMs = Math.min(durationMs, metadata.fadeInMs ?? 0);
  const fadeOutMs = Math.min(durationMs, metadata.fadeOutMs ?? 0);
  const volumeDb = volumeToDecibels(clip.volume ?? 1);
  const left = (clipStartMs / sceneDurationMs) * 100;
  const width = (durationMs / sceneDurationMs) * 100;

  function setFade(direction: "fadeInMs" | "fadeOutMs", value: number) {
    updateAudioMetadata(clip.id, {
      [direction]: Math.max(0, Math.min(durationMs, value)),
    });
  }

  function addKeyframe(event: ReactPointerEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    const vertical = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
    const decibels = 6 - vertical * 66;
    addAudioVolumeKeyframe(clip.id, fraction * durationMs, decibels);
  }

  const envelope = [
    { timeMs: 0, decibels: volumeDb },
    ...keyframes,
    { timeMs: durationMs, decibels: volumeDb },
  ]
    .sort((a, b) => a.timeMs - b.timeMs)
    .filter((point, index, points) => index === 0 || point.timeMs !== points[index - 1].timeMs)
    .map((point) => ({
      x: (Math.min(durationMs, Math.max(0, point.timeMs)) / durationMs) * 100,
      y: 48 - ((Math.min(6, Math.max(-60, point.decibels)) + 60) / 66) * 48,
    }));

  return (
    <div className="timeline-audio-track">
      <span className="audio-track-label" title={clip.name ?? clip.resource ?? "Audio clip"}>
        {clip.name ?? clip.resource?.split("/").pop() ?? "Audio clip"}
      </span>
      <div className="timeline-audio-lane">
        <div
          className="audio-clip"
          style={{ left: `${left}%`, width: `${width}%` }}
          aria-label={`${clip.name ?? "Audio clip"} waveform`}
        >
          {peaks.length > 0 ? (
            <svg className="audio-waveform" viewBox="0 0 100 48" preserveAspectRatio="none" aria-hidden="true">
              {peaks.map((peak, index) => {
                const amplitude = Math.min(1, Math.max(0, Math.abs(peak)));
                const x = ((index + 0.5) / peaks.length) * 100;
                const halfHeight = Math.max(1, amplitude * 21);
                return (
                  <line
                    key={index}
                    x1={x}
                    x2={x}
                    y1={24 - halfHeight}
                    y2={24 + halfHeight}
                  />
                );
              })}
            </svg>
          ) : (
            <span className="audio-waveform-empty">Waveform peaks unavailable</span>
          )}
          <svg
            className="audio-volume-envelope"
            viewBox="0 0 100 48"
            preserveAspectRatio="none"
            role="button"
            tabIndex={0}
            aria-label="Click to add a volume keyframe"
            onClick={addKeyframe}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                const bounds = event.currentTarget.getBoundingClientRect();
                if (bounds.width && bounds.height) {
                  const x = event.key === "Enter" ? bounds.width / 2 : 0;
                  addAudioVolumeKeyframe(clip.id, (x / bounds.width) * durationMs, volumeDb);
                }
                event.preventDefault();
              }
            }}
          >
            <polyline
              points={envelope.map((point) => `${point.x},${point.y}`).join(" ")}
            />
            {keyframes.map((keyframe) => (
              <circle
                key={`${keyframe.timeMs}-${keyframe.decibels}`}
                cx={(Math.min(durationMs, Math.max(0, keyframe.timeMs)) / durationMs) * 100}
                cy={48 - ((Math.min(6, Math.max(-60, keyframe.decibels)) + 60) / 66) * 48}
                r="2"
              />
            ))}
          </svg>
          <FadeHandle
            label="Fade in"
            direction="fadeInMs"
            value={fadeInMs}
            durationMs={durationMs}
            onChange={(value) => setFade("fadeInMs", value)}
          />
          <FadeHandle
            label="Fade out"
            direction="fadeOutMs"
            value={fadeOutMs}
            durationMs={durationMs}
            onChange={(value) => setFade("fadeOutMs", value)}
          />
        </div>
      </div>
      <div className="audio-clip-controls">
        <label>
          Fade in ms
          <input
            type="number"
            min={0}
            max={durationMs}
            value={Math.round(fadeInMs)}
            onChange={(event) => setFade("fadeInMs", Number(event.target.value))}
          />
        </label>
        <label>
          Fade out ms
          <input
            type="number"
            min={0}
            max={durationMs}
            value={Math.round(fadeOutMs)}
            onChange={(event) => setFade("fadeOutMs", Number(event.target.value))}
          />
        </label>
        <label>
          Volume dB
          <input
            type="number"
            min={-60}
            max={6}
            step={0.1}
            value={Number(volumeDb.toFixed(1))}
            onChange={(event) =>
              updateObject(clip.id, { volume: 10 ** (Number(event.target.value) / 20) })
            }
          />
        </label>
      </div>
    </div>
  );
}

function FadeHandle({
  label,
  direction,
  value,
  durationMs,
  onChange,
}: {
  label: string;
  direction: "fadeInMs" | "fadeOutMs";
  value: number;
  durationMs: number;
  onChange: (value: number) => void;
}) {
  const drag = useRef<{ x: number; value: number; width: number } | null>(null);
  const fadeFraction = Math.min(1, Math.max(0, value / durationMs));
  const style = {
    [direction === "fadeInMs" ? "left" : "right"]: `${fadeFraction * 100}%`,
  };

  return (
    <button
      type="button"
      className={`audio-fade-handle ${direction}`}
      style={style}
      aria-label={`Drag ${label.toLowerCase()} handle`}
      title={`${label}: ${Math.round(value)} ms`}
      onPointerDown={(event) => {
        const bounds = event.currentTarget.parentElement?.getBoundingClientRect();
        drag.current = {
          x: event.clientX,
          value,
          width: bounds?.width ?? 0,
        };
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!drag.current || !drag.current.width) return;
        const delta =
          ((event.clientX - drag.current.x) / drag.current.width) *
          durationMs *
          (direction === "fadeInMs" ? 1 : -1);
        onChange(drag.current.value + delta);
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
    />
  );
}
