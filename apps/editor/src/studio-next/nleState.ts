/**
 * nleState.ts: the presentation state for the studio-next NLE
 * workspace (issue #526).
 *
 * The hosted FilmCraft NLE owns the edit itself. This module is the
 * host presentation model the frame in the approved Figma (Screen 3,
 * FilmCraftStudioFrame) is drawn from: the 4-track timeline, the
 * program monitor playhead and caption overlay, and the inspector
 * selection. It is driven by hosted NLE state: clips arrive from the
 * rail (drag or insert), from the bridge, or from a loaded project,
 * and trim, split and move are pure operations over the clip list so
 * the timeline the user sees can never drift from the model the
 * tests pin. Pure data and math; no React, no DOM.
 */
import type { MediaAsset } from "@finch-studio/media";
import type { PoseKeyframe, RiggedCharacterClipPayload } from "./customRigging";

export type NleTrackId = "v3" | "v2" | "v1" | "a1" | "a2" | "cc1";

export interface NleTrack {
  id: NleTrackId;
  label: string;
  kind: "video" | "audio" | "captions";
  /** Optional subtitle used in the Advanced multi-track header. */
  subtitle?: string;
  /** Semantic track accent bar color key. */
  accent?: "amber" | "violet" | "indigo" | "teal" | "blue";
  /** Tracks that participate in linked V1+A1 selection. */
  linkPair?: NleTrackId;
}

export const NLE_TRACKS: NleTrack[] = [
  { id: "v2", label: "V2", kind: "video" },
  { id: "v1", label: "V1", kind: "video" },
  { id: "a1", label: "A1", kind: "audio" },
  { id: "cc1", label: "CC1", kind: "captions" },
];

export const ADVANCED_NLE_TRACKS: NleTrack[] = [
  { id: "v3", label: "V3 · Captions / Text", kind: "captions", accent: "amber" },
  { id: "v2", label: "V2 · B-Roll Overlay", kind: "video", accent: "violet" },
  { id: "v1", label: "V1 · Main Video", kind: "video", accent: "indigo", linkPair: "a1" },
  { id: "a1", label: "A1 · Host Voiceover", kind: "audio", accent: "teal", linkPair: "v1" },
  { id: "a2", label: "A2 · Music Bed", kind: "audio", accent: "blue" },
];

export type NleColorGrade = "neutral" | "crisp" | "warm" | "teal";

export interface NleClip {
  id: string;
  assetId: string;
  name: string;
  trackId: NleTrackId;
  kind: "video" | "audio" | "image" | "nested" | "rigged-character";
  /** Timeline placement. */
  startMs: number;
  durationMs: number;
  /** Non-destructive source window the clip plays from. */
  sourceInMs: number;
  sourceOutMs: number;
  volume: number;
  /** Playback rate multiplier (Rate Stretch tool, defaults to 1). */
  speed?: number;
  /** Transform scale percentage (defaults to 100). */
  scale?: number;
  /** Opacity percentage (defaults to 100). */
  opacity?: number;
  /** Color look preset. */
  colorGrade?: NleColorGrade;
  /** Total available media length in ms for slip/trim bounds. */
  sourceTotalMs?: number;
  /** Shared id linking paired video and audio clips (V1+A1). */
  linkGroupId?: string;
  /** Reference to a NestedSequence when kind === "nested". */
  nestedSequenceId?: string;
  /** Optional audio metadata subtitle (e.g. loudness readout). */
  audioNote?: string;
  /** Optional rigged character payload (issue #532). */
  riggedCharacter?: RiggedCharacterClipPayload;
  /** Optional pose keyframes for rigged character clips (issue #532). */
  poseKeyframes?: PoseKeyframe[];
}

export interface CaptionCue {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
}

export interface NleMarker {
  id: string;
  timeMs: number;
  label: string;
  color?: "cyan" | "amber" | "lavender";
}

export interface NestedSequence {
  id: string;
  name: string;
  clips: NleClip[];
  durationMs: number;
}

export type NleAspect = "16:9" | "9:16" | "1:1";

export interface NleState {
  clips: NleClip[];
  captions: CaptionCue[];
  playheadMs: number;
  selectedClipId: string | null;
  pxPerSecond: number;
  /** Shared project metadata used across Simple and Advanced surfaces. */
  projectName?: string;
  aspect?: NleAspect;
  markers?: NleMarker[];
  syncLocks?: Partial<Record<NleTrackId, boolean>>;
  trackHidden?: Partial<Record<NleTrackId, boolean>>;
  linkedSelection?: boolean;
  snapping?: boolean;
  autoDuckMusic?: boolean;
  nestedSequences?: NestedSequence[];
  /** Null when editing Main Sequence; set to a NestedSequence id when stepped inside. */
  activeSequenceId?: string | null;
}

export const DEFAULT_PX_PER_SECOND = 12;

let clipSeq = 0;
export function nextClipId(prefix = "clip"): string {
  clipSeq += 1;
  return `${prefix}-${clipSeq}`;
}

export function emptyNleState(): NleState {
  return {
    clips: [],
    captions: [],
    playheadMs: 0,
    selectedClipId: null,
    pxPerSecond: DEFAULT_PX_PER_SECOND,
  };
}

export function trackForAsset(asset: MediaAsset): NleTrackId {
  return asset.kind === "audio" ? "a1" : "v1";
}

export function clipFromAsset(
  asset: MediaAsset,
  startMs: number,
  id: string = nextClipId(),
): NleClip {
  const durationMs = Math.max(500, asset.durationMs ?? 5000);
  return {
    id,
    assetId: asset.id,
    name: asset.name,
    trackId: trackForAsset(asset),
    kind: asset.kind,
    startMs: Math.max(0, Math.round(startMs)),
    durationMs,
    sourceInMs: 0,
    sourceOutMs: durationMs,
    volume: 1,
  };
}

/** End of the timeline: the latest clip end, at least one second. */
export function timelineDurationMs(state: NleState): number {
  const end = state.clips.reduce(
    (max, clip) => Math.max(max, clip.startMs + clip.durationMs),
    0,
  );
  const captionEnd = state.captions.reduce((max, cue) => Math.max(max, cue.endMs), 0);
  return Math.max(1000, end, captionEnd);
}

/** The append point on a track: the end of its last clip. */
export function trackEndMs(state: NleState, trackId: NleTrackId): number {
  return state.clips
    .filter((clip) => clip.trackId === trackId)
    .reduce((max, clip) => Math.max(max, clip.startMs + clip.durationMs), 0);
}

export function addClip(state: NleState, clip: NleClip): NleState {
  return { ...state, clips: [...state.clips, clip], selectedClipId: clip.id };
}

/**
 * Trim a clip from one edge. The source window moves with the
 * timeline edge, the minimum clip length is 100 ms, and a trim never
 * crosses the opposite edge or goes before the timeline start.
 */
export function trimClip(
  state: NleState,
  clipId: string,
  edge: "start" | "end",
  toMs: number,
): NleState {
  const MIN_MS = 100;
  return {
    ...state,
    clips: state.clips.map((clip) => {
      if (clip.id !== clipId) return clip;
      if (edge === "start") {
        const clamped = Math.min(
          Math.max(0, Math.round(toMs)),
          clip.startMs + clip.durationMs - MIN_MS,
        );
        const delta = clamped - clip.startMs;
        return {
          ...clip,
          startMs: clamped,
          durationMs: clip.durationMs - delta,
          sourceInMs: Math.max(0, clip.sourceInMs + delta),
        };
      }
      const end = Math.max(clip.startMs + MIN_MS, Math.round(toMs));
      return {
        ...clip,
        durationMs: end - clip.startMs,
        sourceOutMs: clip.sourceInMs + (end - clip.startMs),
      };
    }),
  };
}

/**
 * Split a clip at a timeline time. Returns the state unchanged when
 * the time is not strictly inside the clip. The right half keeps the
 * source window continuation, so the two halves play seamlessly.
 */
export function splitClipAt(
  state: NleState,
  clipId: string,
  atMs: number,
  rightId: string = nextClipId(),
): NleState {
  const clip = state.clips.find((item) => item.id === clipId);
  if (!clip) return state;
  const at = Math.round(atMs);
  if (at <= clip.startMs || at >= clip.startMs + clip.durationMs) return state;
  const leftDuration = at - clip.startMs;
  const left: NleClip = {
    ...clip,
    durationMs: leftDuration,
    sourceOutMs: clip.sourceInMs + leftDuration,
  };
  const right: NleClip = {
    ...clip,
    id: rightId,
    startMs: at,
    durationMs: clip.durationMs - leftDuration,
    sourceInMs: clip.sourceInMs + leftDuration,
  };
  return {
    ...state,
    clips: state.clips.flatMap((item) => (item.id === clipId ? [left, right] : [item])),
    selectedClipId: rightId,
  };
}

export function moveClip(state: NleState, clipId: string, toStartMs: number): NleState {
  return {
    ...state,
    clips: state.clips.map((clip) =>
      clip.id === clipId ? { ...clip, startMs: Math.max(0, Math.round(toStartMs)) } : clip,
    ),
  };
}

export function setClipVolume(state: NleState, clipId: string, volume: number): NleState {
  const clamped = Math.min(1, Math.max(0, volume));
  return {
    ...state,
    clips: state.clips.map((clip) =>
      clip.id === clipId ? { ...clip, volume: clamped } : clip,
    ),
  };
}

export function captionCueAt(state: NleState, atMs: number): CaptionCue | null {
  return (
    state.captions.find((cue) => atMs >= cue.startMs && atMs < cue.endMs) ?? null
  );
}

export function clipAt(state: NleState, trackId: NleTrackId, atMs: number): NleClip | null {
  return (
    state.clips.find(
      (clip) =>
        clip.trackId === trackId && atMs >= clip.startMs && atMs < clip.startMs + clip.durationMs,
    ) ?? null
  );
}

/** Geometry for one clip on the timeline ruler. */
export function clipGeometry(
  clip: NleClip,
  pxPerSecond: number,
): { leftPx: number; widthPx: number } {
  return {
    leftPx: (clip.startMs / 1000) * pxPerSecond,
    widthPx: Math.max(4, (clip.durationMs / 1000) * pxPerSecond),
  };
}

/** WebVTT for the caption cues, the captions.vtt artifact body. */
export function captionsToVtt(captions: CaptionCue[]): string {
  const stamp = (ms: number) => {
    const total = Math.max(0, Math.round(ms));
    const h = Math.floor(total / 3_600_000);
    const m = Math.floor((total % 3_600_000) / 60_000);
    const s = Math.floor((total % 60_000) / 1000);
    const milli = total % 1000;
    const pad = (n: number, w = 2) => String(n).padStart(w, "0");
    return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(milli, 3)}`;
  };
  const body = [...captions]
    .sort((a, b) => a.startMs - b.startMs)
    .map((cue) => `${stamp(cue.startMs)} --> ${stamp(cue.endMs)}\n${cue.text}`)
    .join("\n\n");
  return `WEBVTT\n\n${body}${body ? "\n" : ""}`;
}
