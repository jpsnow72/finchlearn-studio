/**
 * nleAdvanced.ts: pure NLE timeline manipulation engine for the
 * FilmCraft Advanced surface (issue #527, open-course-format #2057).
 *
 * Implements the full timeline manipulation set over the shared
 * NleState model so Simple and Advanced operate on ONE project state
 * with zero export, download, or conversion step between them:
 * - Trim modes: ripple (B), roll (N), slip (Y), slide (U), rate stretch (R)
 * - Razor / split (C) with linked V1+A1 selection
 * - Multi-track clip drag with magnetic snapping (S) and ghost origin
 * - Three-point editing: Source In/Out, Insert (,), Overwrite (.)
 * - Linked selection (V1+A1) and per-track Sync Locks
 * - Nested sequences (create, step into, edit inside, step back with parent duration sync)
 * - Timeline markers (M)
 * - Unlimited undo / redo history stack
 * - Canonical dual-artifact source serialization
 *
 * Pure data and math; no React, no DOM.
 */
import type { MediaAsset } from "@finch-studio/media";
import {
  clampPlayheadMs,
  nextClipId,
  sequenceDurationMs,
  type CaptionCue,
  type NestedSequence,
  type NleAspect,
  type NleClip,
  type NleMarker,
  type NleState,
  type NleTrackId,
} from "./nleState";

export type NleTrimMode = "ripple" | "roll" | "slip" | "slide" | "rate-stretch";
export type NleToolMode = "select" | "ripple" | "razor";

export const DEFAULT_SYNC_LOCKS: Record<NleTrackId, boolean> = {
  v3: true,
  v2: true,
  v1: true,
  a1: true,
  a2: true,
  cc1: true,
};

const MIN_CLIP_MS = 100;

/** Read sync lock state for a track (defaults to ON). */
export function isTrackSyncLocked(state: NleState, trackId: NleTrackId): boolean {
  return state.syncLocks?.[trackId] ?? true;
}

/** Read visibility / mute state for a track (defaults to visible). */
export function isTrackHidden(state: NleState, trackId: NleTrackId): boolean {
  return state.trackHidden?.[trackId] === true;
}

/** Read linked selection flag (defaults to ON). */
export function isLinkedSelectionOn(state: NleState): boolean {
  return state.linkedSelection ?? true;
}

/** Read magnetic snapping flag (defaults to ON). */
export function isSnappingOn(state: NleState): boolean {
  return state.snapping ?? true;
}

/** Return the active clip list: Main Sequence clips or the currently opened NestedSequence clips. */
export function getActiveClips(state: NleState): NleClip[] {
  if (!state.activeSequenceId) return state.clips;
  const nested = (state.nestedSequences ?? []).find((s) => s.id === state.activeSequenceId);
  return nested ? nested.clips : state.clips;
}

/** Return the currently open nested sequence, or null when on Main Sequence. */
export function getActiveNestedSequence(state: NleState): NestedSequence | null {
  if (!state.activeSequenceId) return null;
  return (state.nestedSequences ?? []).find((s) => s.id === state.activeSequenceId) ?? null;
}

/** Update the active clip list (either main clips or the active nested sequence, syncing parent clip duration). */
export function withActiveClips(
  state: NleState,
  updater: (clips: NleClip[]) => NleClip[],
  nextSelectedClipId?: string | null,
): NleState {
  if (!state.activeSequenceId) {
    const nextClips = updater(state.clips);
    return {
      ...state,
      clips: nextClips,
      ...(nextSelectedClipId !== undefined ? { selectedClipId: nextSelectedClipId } : {}),
    };
  }
  const seqId = state.activeSequenceId;
  let nextDurationMs = MIN_CLIP_MS;
  const nextSequences = (state.nestedSequences ?? []).map((seq) => {
    if (seq.id !== seqId) return seq;
    const updatedClips = updater(seq.clips);
    const computedEnd = updatedClips.reduce(
      (max, c) => Math.max(max, c.startMs + c.durationMs),
      0,
    );
    nextDurationMs = Math.max(MIN_CLIP_MS, computedEnd);
    return { ...seq, clips: updatedClips, durationMs: nextDurationMs };
  });

  // Sync the parent compound clip on the main timeline whenever the nested sequence changes.
  const nextMainClips = state.clips.map((clip) =>
    clip.nestedSequenceId === seqId
      ? { ...clip, durationMs: nextDurationMs, sourceOutMs: clip.sourceInMs + nextDurationMs }
      : clip,
  );

  return {
    ...state,
    clips: nextMainClips,
    nestedSequences: nextSequences,
    ...(nextSelectedClipId !== undefined ? { selectedClipId: nextSelectedClipId } : {}),
  };
}

/** Find clips linked to the given clip when linked selection is enabled. */
export function getLinkedPartnerIds(state: NleState, clipId: string): string[] {
  if (!isLinkedSelectionOn(state)) return [];
  const clips = getActiveClips(state);
  const clip = clips.find((c) => c.id === clipId);
  if (!clip) return [];
  if (clip.linkGroupId) {
    return clips
      .filter((c) => c.id !== clip.id && c.linkGroupId === clip.linkGroupId)
      .map((c) => c.id);
  }
  return [];
}

/** All clip ids selected together (primary + linked partners when Linked V1+A1 is ON). */
export function getEffectiveSelectedIds(state: NleState): string[] {
  if (!state.selectedClipId) return [];
  return [state.selectedClipId, ...getLinkedPartnerIds(state, state.selectedClipId)];
}

/** Magnetic snap calculation against markers, playhead, and other clip edges. */
export interface SnapTarget {
  timeMs: number;
  label: string;
}

export function snapTimeMs(
  state: NleState,
  candidateMs: number,
  opts: { excludeClipIds?: string[]; thresholdMs?: number } = {},
): { snappedMs: number; snapTarget: SnapTarget | null } {
  const clamped = Math.max(0, Math.round(candidateMs));
  if (!isSnappingOn(state)) return { snappedMs: clamped, snapTarget: null };

  const threshold = opts.thresholdMs ?? Math.max(250, Math.round((12 / Math.max(1, state.pxPerSecond)) * 1000));
  const excluded = new Set(opts.excludeClipIds ?? []);
  const candidates: SnapTarget[] = [
    { timeMs: 0, label: "00:00.00" },
    { timeMs: state.playheadMs, label: "Playhead" },
  ];

  for (const marker of state.markers ?? []) {
    candidates.push({ timeMs: marker.timeMs, label: marker.label });
  }
  for (const clip of getActiveClips(state)) {
    if (excluded.has(clip.id)) continue;
    candidates.push({ timeMs: clip.startMs, label: `${clip.name} In` });
    candidates.push({ timeMs: clip.startMs + clip.durationMs, label: `${clip.name} Out` });
  }
  if (!state.activeSequenceId) {
    for (const cue of state.captions) {
      candidates.push({ timeMs: cue.startMs, label: "Caption In" });
      candidates.push({ timeMs: cue.endMs, label: "Caption Out" });
    }
  }

  let best: SnapTarget | null = null;
  let bestDist = threshold + 1;
  for (const target of candidates) {
    const dist = Math.abs(target.timeMs - clamped);
    if (dist <= threshold && dist < bestDist) {
      best = target;
      bestDist = dist;
    }
  }

  return best ? { snappedMs: best.timeMs, snapTarget: best } : { snappedMs: clamped, snapTarget: null };
}

/**
 * Ripple Trim (B): trims one edge of a clip and shifts all downstream
 * clips on the same track and on all sync-locked tracks by the resulting
 * delta, preserving sync across V3/V2/V1/A1/A2.
 */
export function rippleTrimClip(
  state: NleState,
  clipId: string,
  edge: "start" | "end",
  toMs: number,
): NleState {
  const clips = getActiveClips(state);
  const target = clips.find((c) => c.id === clipId);
  if (!target) return state;

  const partnerIds = new Set(getLinkedPartnerIds(state, clipId));
  const oldEnd = target.startMs + target.durationMs;

  if (edge === "end") {
    const newEnd = Math.max(target.startMs + MIN_CLIP_MS, Math.round(toMs));
    const delta = newEnd - oldEnd;
    if (delta === 0) return state;

    const updated = withActiveClips(state, (list) =>
      list.map((clip) => {
        if (clip.id === clipId || partnerIds.has(clip.id)) {
          const nextDuration = Math.max(MIN_CLIP_MS, clip.durationMs + delta);
          return {
            ...clip,
            durationMs: nextDuration,
            sourceOutMs: clip.sourceInMs + Math.round(nextDuration * (clip.speed ?? 1)),
          };
        }
        const sameTrack = clip.trackId === target.trackId;
        const syncLocked = isTrackSyncLocked(state, clip.trackId);
        if ((sameTrack || syncLocked) && clip.startMs >= oldEnd) {
          return { ...clip, startMs: Math.max(0, clip.startMs + delta) };
        }
        return clip;
      }),
    );

    // Also shift caption cues on V3/CC1 when captions track is sync-locked and editing main sequence.
    if (!state.activeSequenceId && isTrackSyncLocked(state, "v3")) {
      return {
        ...updated,
        captions: updated.captions.map((cue) =>
          cue.startMs >= oldEnd
            ? {
                ...cue,
                startMs: Math.max(0, cue.startMs + delta),
                endMs: Math.max(MIN_CLIP_MS, cue.endMs + delta),
              }
            : cue,
        ),
      };
    }
    return updated;
  }

  // Ripple start trim: trims the head of the clip and shifts this clip + downstream clips
  // to close/open the gap at the original start position.
  const clampedStart = Math.min(
    Math.max(0, Math.round(toMs)),
    oldEnd - MIN_CLIP_MS,
  );
  const trimDelta = clampedStart - target.startMs;
  if (trimDelta === 0) return state;
  const shift = -trimDelta;

  const updated = withActiveClips(state, (list) =>
    list.map((clip) => {
      if (clip.id === clipId || partnerIds.has(clip.id)) {
        const nextDuration = Math.max(MIN_CLIP_MS, clip.durationMs - trimDelta);
        return {
          ...clip,
          startMs: clip.startMs,
          durationMs: nextDuration,
          sourceInMs: Math.max(0, clip.sourceInMs + Math.round(trimDelta * (clip.speed ?? 1))),
        };
      }
      const sameTrack = clip.trackId === target.trackId;
      const syncLocked = isTrackSyncLocked(state, clip.trackId);
      if ((sameTrack || syncLocked) && clip.startMs >= oldEnd) {
        return { ...clip, startMs: Math.max(0, clip.startMs + shift) };
      }
      return clip;
    }),
  );

  if (!state.activeSequenceId && isTrackSyncLocked(state, "v3")) {
    return {
      ...updated,
      captions: updated.captions.map((cue) =>
        cue.startMs >= oldEnd
          ? {
              ...cue,
              startMs: Math.max(0, cue.startMs + shift),
              endMs: Math.max(MIN_CLIP_MS, cue.endMs + shift),
            }
          : cue,
      ),
    };
  }
  return updated;
}

/**
 * Roll Trim (N): moves the shared edit boundary between two adjacent
 * clips on the same track, extending one while shortening the other so
 * total timeline duration never shifts.
 */
export function rollTrimClip(
  state: NleState,
  clipId: string,
  edge: "start" | "end",
  toMs: number,
): NleState {
  const clips = getActiveClips(state);
  const target = clips.find((c) => c.id === clipId);
  if (!target) return state;

  const trackClips = clips
    .filter((c) => c.trackId === target.trackId)
    .sort((a, b) => a.startMs - b.startMs);
  const idx = trackClips.findIndex((c) => c.id === clipId);
  const neighbor = edge === "end" ? trackClips[idx + 1] : trackClips[idx - 1];

  const desired = Math.round(toMs);
  if (!neighbor) {
    // Fallback to standard single-edge trim when there is no adjacent clip.
    return withActiveClips(state, (list) =>
      list.map((clip) => {
        if (clip.id !== clipId) return clip;
        if (edge === "end") {
          const end = Math.max(clip.startMs + MIN_CLIP_MS, desired);
          const dur = end - clip.startMs;
          return { ...clip, durationMs: dur, sourceOutMs: clip.sourceInMs + dur };
        }
        const start = Math.min(Math.max(0, desired), clip.startMs + clip.durationMs - MIN_CLIP_MS);
        const delta = start - clip.startMs;
        return {
          ...clip,
          startMs: start,
          durationMs: clip.durationMs - delta,
          sourceInMs: Math.max(0, clip.sourceInMs + delta),
        };
      }),
    );
  }

  if (edge === "end") {
    const minCut = target.startMs + MIN_CLIP_MS;
    const maxCut = neighbor.startMs + neighbor.durationMs - MIN_CLIP_MS;
    const cutMs = Math.min(maxCut, Math.max(minCut, desired));
    const neighborDelta = cutMs - neighbor.startMs;
    return withActiveClips(state, (list) =>
      list.map((clip) => {
        if (clip.id === target.id) {
          const dur = cutMs - clip.startMs;
          return { ...clip, durationMs: dur, sourceOutMs: clip.sourceInMs + dur };
        }
        if (clip.id === neighbor.id) {
          return {
            ...clip,
            startMs: cutMs,
            durationMs: clip.durationMs - neighborDelta,
            sourceInMs: Math.max(0, clip.sourceInMs + neighborDelta),
          };
        }
        return clip;
      }),
    );
  }

  const minCut = neighbor.startMs + MIN_CLIP_MS;
  const maxCut = target.startMs + target.durationMs - MIN_CLIP_MS;
  const cutMs = Math.min(maxCut, Math.max(minCut, desired));
  const targetDelta = cutMs - target.startMs;
  return withActiveClips(state, (list) =>
    list.map((clip) => {
      if (clip.id === neighbor.id) {
        const dur = cutMs - clip.startMs;
        return { ...clip, durationMs: dur, sourceOutMs: clip.sourceInMs + dur };
      }
      if (clip.id === target.id) {
        return {
          ...clip,
          startMs: cutMs,
          durationMs: clip.durationMs - targetDelta,
          sourceInMs: Math.max(0, clip.sourceInMs + targetDelta),
        };
      }
      return clip;
    }),
  );
}

/**
 * Slip (Y): shifts a clip's sourceInMs and sourceOutMs by deltaMs while
 * keeping its timeline startMs and durationMs completely fixed.
 */
export function slipClip(state: NleState, clipId: string, deltaMs: number): NleState {
  const delta = Math.round(deltaMs);
  if (delta === 0) return state;
  return withActiveClips(state, (list) =>
    list.map((clip) => {
      if (clip.id !== clipId) return clip;
      const span = Math.max(MIN_CLIP_MS, clip.sourceOutMs - clip.sourceInMs);
      const maxIn = clip.sourceTotalMs ? Math.max(0, clip.sourceTotalMs - span) : Number.MAX_SAFE_INTEGER;
      const nextIn = Math.min(maxIn, Math.max(0, clip.sourceInMs + delta));
      return {
        ...clip,
        sourceInMs: nextIn,
        sourceOutMs: nextIn + span,
      };
    }),
  );
}

/**
 * Slide (U): moves a clip along the timeline by deltaMs while adjusting
 * the out-point of the preceding clip and the in-point of the following
 * clip so neighboring boundaries stay tight.
 */
export function slideClip(state: NleState, clipId: string, deltaMs: number): NleState {
  const clips = getActiveClips(state);
  const target = clips.find((c) => c.id === clipId);
  if (!target) return state;

  const trackClips = clips
    .filter((c) => c.trackId === target.trackId)
    .sort((a, b) => a.startMs - b.startMs);
  const idx = trackClips.findIndex((c) => c.id === clipId);
  const prev = trackClips[idx - 1];
  const next = trackClips[idx + 1];

  const minStart = prev ? prev.startMs + MIN_CLIP_MS : 0;
  const maxStart = next
    ? next.startMs + next.durationMs - MIN_CLIP_MS - target.durationMs
    : Number.MAX_SAFE_INTEGER;
  const nextStart = Math.min(Math.max(minStart, target.startMs + Math.round(deltaMs)), Math.max(minStart, maxStart));
  const actualDelta = nextStart - target.startMs;
  if (actualDelta === 0) return state;

  return withActiveClips(state, (list) =>
    list.map((clip) => {
      if (clip.id === target.id) {
        return { ...clip, startMs: nextStart };
      }
      if (prev && clip.id === prev.id) {
        const dur = Math.max(MIN_CLIP_MS, nextStart - clip.startMs);
        return { ...clip, durationMs: dur, sourceOutMs: clip.sourceInMs + dur };
      }
      if (next && clip.id === next.id) {
        const newNextStart = nextStart + target.durationMs;
        const shift = newNextStart - clip.startMs;
        const dur = Math.max(MIN_CLIP_MS, clip.durationMs - shift);
        return {
          ...clip,
          startMs: newNextStart,
          durationMs: dur,
          sourceInMs: Math.max(0, clip.sourceInMs + shift),
        };
      }
      return clip;
    }),
  );
}

/**
 * Rate Stretch (R): changes a clip's timeline duration while keeping its
 * sourceInMs/sourceOutMs fixed, recalculating playback speed (0.25x..4.0x).
 */
export function rateStretchClip(
  state: NleState,
  clipId: string,
  edge: "start" | "end",
  toMs: number,
): NleState {
  return withActiveClips(state, (list) =>
    list.map((clip) => {
      if (clip.id !== clipId) return clip;
      const sourceSpan = Math.max(MIN_CLIP_MS, clip.sourceOutMs - clip.sourceInMs);
      const minDur = Math.max(MIN_CLIP_MS, Math.round(sourceSpan / 4));
      const maxDur = Math.round(sourceSpan * 4);
      if (edge === "end") {
        const rawDur = Math.round(toMs) - clip.startMs;
        const nextDur = Math.min(maxDur, Math.max(minDur, rawDur));
        const speed = Number((sourceSpan / nextDur).toFixed(2));
        return { ...clip, durationMs: nextDur, speed };
      }
      const oldEnd = clip.startMs + clip.durationMs;
      const rawStart = Math.max(0, Math.round(toMs));
      const nextDur = Math.min(maxDur, Math.max(minDur, oldEnd - rawStart));
      const nextStart = oldEnd - nextDur;
      const speed = Number((sourceSpan / nextDur).toFixed(2));
      return { ...clip, startMs: nextStart, durationMs: nextDur, speed };
    }),
  );
}

/** Dispatch any of the 5 NLE trim modes cleanly. */
export function applyTrimMode(
  state: NleState,
  mode: NleTrimMode,
  clipId: string,
  edge: "start" | "end",
  toMs: number,
): NleState {
  const clips = getActiveClips(state);
  const target = clips.find((c) => c.id === clipId);
  if (!target) return state;

  switch (mode) {
    case "ripple":
      return rippleTrimClip(state, clipId, edge, toMs);
    case "roll":
      return rollTrimClip(state, clipId, edge, toMs);
    case "slip": {
      const refEdge = edge === "start" ? target.startMs : target.startMs + target.durationMs;
      return slipClip(state, clipId, toMs - refEdge);
    }
    case "slide": {
      const refEdge = edge === "start" ? target.startMs : target.startMs + target.durationMs;
      return slideClip(state, clipId, toMs - refEdge);
    }
    case "rate-stretch":
      return rateStretchClip(state, clipId, edge, toMs);
  }
}

/**
 * Razor / Add Edit (C): splits the target clip at atMs; when Linked
 * Selection is ON, also splits linked V1+A1 partner clips at the exact
 * same timecode.
 */
export function splitClipWithLinks(
  state: NleState,
  clipId: string,
  atMs: number,
): NleState {
  const at = Math.round(atMs);
  const partnerIds = new Set(getLinkedPartnerIds(state, clipId));
  const idsToSplit = new Set([clipId, ...partnerIds]);
  let createdRightId: string | null = null;
  let newLinkGroupId: string | undefined;
  const active = getActiveClips(state);
  const primary = active.find((c) => c.id === clipId);
  if (!primary || at <= primary.startMs || at >= primary.startMs + primary.durationMs) {
    return state;
  }
  if (primary.linkGroupId && partnerIds.size > 0) {
    newLinkGroupId = `${primary.linkGroupId}-b-${at}`;
  }

  return withActiveClips(
    state,
    (list) =>
      list.flatMap((clip) => {
        if (!idsToSplit.has(clip.id)) return [clip];
        if (at <= clip.startMs || at >= clip.startMs + clip.durationMs) return [clip];
        const leftDur = at - clip.startMs;
        const speed = clip.speed ?? 1;
        const sourceSplit = clip.sourceInMs + Math.round(leftDur * speed);
        const rightId = nextClipId("clip");
        if (clip.id === clipId) createdRightId = rightId;
        const left: NleClip = {
          ...clip,
          name: clip.name.endsWith(" (A)") ? clip.name : `${clip.name} (A)`,
          durationMs: leftDur,
          sourceOutMs: sourceSplit,
        };
        const right: NleClip = {
          ...clip,
          id: rightId,
          name: clip.name.replace(/ \(A\)$/, "") + " (B)",
          startMs: at,
          durationMs: clip.durationMs - leftDur,
          sourceInMs: sourceSplit,
          ...(newLinkGroupId ? { linkGroupId: newLinkGroupId } : {}),
        };
        return [left, right];
      }),
    createdRightId ?? state.selectedClipId,
  );
}

/** Move a clip to a new track/start time, carrying linked partners when Linked Selection is ON. */
export function moveClipAdvanced(
  state: NleState,
  clipId: string,
  toStartMs: number,
  toTrackId?: NleTrackId,
): NleState {
  const active = getActiveClips(state);
  const primary = active.find((c) => c.id === clipId);
  if (!primary) return state;

  const clampedStart = Math.max(0, Math.round(toStartMs));
  const delta = clampedStart - primary.startMs;
  const partnerIds = new Set(getLinkedPartnerIds(state, clipId));

  return withActiveClips(state, (list) =>
    list.map((clip) => {
      if (clip.id === clipId) {
        return {
          ...clip,
          startMs: clampedStart,
          ...(toTrackId ? { trackId: toTrackId } : {}),
        };
      }
      if (partnerIds.has(clip.id)) {
        return { ...clip, startMs: Math.max(0, clip.startMs + delta) };
      }
      return clip;
    }),
  );
}

/**
 * Three-Point Edit: Insert (,) places the [sourceInMs, sourceOutMs] range
 * at atMs on targetTrackId and ripples downstream clips (and sync-locked
 * tracks) forward by the inserted span.
 */
export function threePointInsert(
  state: NleState,
  asset: Pick<MediaAsset, "id" | "name" | "kind" | "durationMs">,
  sourceInMs: number,
  sourceOutMs: number,
  targetTrackId: NleTrackId,
  atMs: number,
): NleState {
  const inMs = Math.max(0, Math.round(sourceInMs));
  const outMs = Math.max(inMs + MIN_CLIP_MS, Math.round(sourceOutMs));
  const spanMs = outMs - inMs;
  const insertAt = Math.max(0, Math.round(atMs));
  const newId = nextClipId("clip");

  const newClip: NleClip = {
    id: newId,
    assetId: asset.id,
    name: asset.name,
    trackId: targetTrackId,
    kind: asset.kind,
    startMs: insertAt,
    durationMs: spanMs,
    sourceInMs: inMs,
    sourceOutMs: outMs,
    sourceTotalMs: Math.max(outMs, asset.durationMs ?? outMs),
    volume: 1,
    speed: 1,
    scale: 100,
    opacity: 100,
    colorGrade: "crisp",
  };

  const next = withActiveClips(
    state,
    (list) => {
      const shifted = list.map((clip) => {
        const sameTrack = clip.trackId === targetTrackId;
        const syncLocked = isTrackSyncLocked(state, clip.trackId);
        if ((sameTrack || syncLocked) && clip.startMs >= insertAt) {
          return { ...clip, startMs: clip.startMs + spanMs };
        }
        return clip;
      });
      return [...shifted, newClip];
    },
    newId,
  );

  return { ...next, playheadMs: insertAt + spanMs };
}

/**
 * Three-Point Edit: Overwrite (.) writes [sourceInMs, sourceOutMs] into
 * [atMs, atMs + spanMs] on targetTrackId, trimming or splitting any
 * existing clip overlapped by the range without rippling downstream tracks.
 */
export function threePointOverwrite(
  state: NleState,
  asset: Pick<MediaAsset, "id" | "name" | "kind" | "durationMs">,
  sourceInMs: number,
  sourceOutMs: number,
  targetTrackId: NleTrackId,
  atMs: number,
): NleState {
  const inMs = Math.max(0, Math.round(sourceInMs));
  const outMs = Math.max(inMs + MIN_CLIP_MS, Math.round(sourceOutMs));
  const spanMs = outMs - inMs;
  const writeStart = Math.max(0, Math.round(atMs));
  const writeEnd = writeStart + spanMs;
  const newId = nextClipId("clip");

  const newClip: NleClip = {
    id: newId,
    assetId: asset.id,
    name: asset.name,
    trackId: targetTrackId,
    kind: asset.kind,
    startMs: writeStart,
    durationMs: spanMs,
    sourceInMs: inMs,
    sourceOutMs: outMs,
    sourceTotalMs: Math.max(outMs, asset.durationMs ?? outMs),
    volume: 1,
    speed: 1,
    scale: 100,
    opacity: 100,
    colorGrade: "crisp",
  };

  const next = withActiveClips(
    state,
    (list) => {
      const carved = list.flatMap((clip) => {
        if (clip.trackId !== targetTrackId) return [clip];
        const cStart = clip.startMs;
        const cEnd = clip.startMs + clip.durationMs;
        // Completely outside overwrite window.
        if (cEnd <= writeStart || cStart >= writeEnd) return [clip];
        // Completely covered by overwrite window.
        if (cStart >= writeStart && cEnd <= writeEnd) return [];
        const parts: NleClip[] = [];
        if (cStart < writeStart) {
          const leftDur = writeStart - cStart;
          parts.push({
            ...clip,
            durationMs: leftDur,
            sourceOutMs: clip.sourceInMs + leftDur,
          });
        }
        if (cEnd > writeEnd) {
          const cutOffset = writeEnd - cStart;
          parts.push({
            ...clip,
            id: cStart < writeStart ? nextClipId("clip") : clip.id,
            startMs: writeEnd,
            durationMs: cEnd - writeEnd,
            sourceInMs: clip.sourceInMs + cutOffset,
          });
        }
        return parts;
      });
      return [...carved, newClip];
    },
    newId,
  );

  return { ...next, playheadMs: writeEnd };
}

/** Add a marker at the given timeline time. */
export function addTimelineMarker(
  state: NleState,
  timeMs: number,
  label?: string,
): NleState {
  const existing = state.markers ?? [];
  const nextIndex = existing.length + 1;
  const marker: NleMarker = {
    id: `marker-${nextIndex}-${Math.round(timeMs)}`,
    timeMs: Math.max(0, Math.round(timeMs)),
    label: label?.trim() || `M${nextIndex}`,
    color: "cyan",
  };
  return {
    ...state,
    markers: [...existing, marker].sort((a, b) => a.timeMs - b.timeMs),
  };
}

/** Toggle per-track sync lock. */
export function toggleTrackSyncLock(state: NleState, trackId: NleTrackId): NleState {
  const current = isTrackSyncLocked(state, trackId);
  return {
    ...state,
    syncLocks: {
      ...DEFAULT_SYNC_LOCKS,
      ...(state.syncLocks ?? {}),
      [trackId]: !current,
    },
  };
}

/** Toggle per-track visibility / mute. */
export function toggleTrackHidden(state: NleState, trackId: NleTrackId): NleState {
  return {
    ...state,
    trackHidden: {
      ...(state.trackHidden ?? {}),
      [trackId]: !isTrackHidden(state, trackId),
    },
  };
}

/** Lift-delete a clip (and linked partners when Linked Selection is ON) from the active sequence. */
export function deleteActiveClip(state: NleState, clipId: string): NleState {
  const clips = getActiveClips(state);
  const target = clips.find((c) => c.id === clipId);
  if (!target) return state;
  const removeIds = new Set([clipId, ...getLinkedPartnerIds(state, clipId)]);
  const updated = withActiveClips(
    state,
    (list) => list.filter((c) => !removeIds.has(c.id)),
    state.selectedClipId && removeIds.has(state.selectedClipId) ? null : state.selectedClipId,
  );
  return { ...updated, playheadMs: clampPlayheadMs(updated, updated.playheadMs) };
}

/** Ripple-delete a clip and close the timeline gap across sync-locked tracks. */
export function rippleDeleteActiveClip(state: NleState, clipId: string): NleState {
  const clips = getActiveClips(state);
  const target = clips.find((c) => c.id === clipId);
  if (!target) return state;
  const removeIds = new Set([clipId, ...getLinkedPartnerIds(state, clipId)]);
  const gapStart = target.startMs;
  const gapDuration = target.durationMs;
  const oldEnd = gapStart + gapDuration;

  const updated = withActiveClips(
    state,
    (list) =>
      list
        .filter((c) => !removeIds.has(c.id))
        .map((c) => {
          const sameTrack = c.trackId === target.trackId;
          const syncLocked = isTrackSyncLocked(state, c.trackId);
          if ((sameTrack || syncLocked) && c.startMs >= oldEnd) {
            return { ...c, startMs: Math.max(0, c.startMs - gapDuration) };
          }
          return c;
        }),
    state.selectedClipId && removeIds.has(state.selectedClipId) ? null : state.selectedClipId,
  );

  const withCaptions =
    !state.activeSequenceId && isTrackSyncLocked(state, "v3")
      ? {
          ...updated,
          captions: updated.captions.map((cue) =>
            cue.startMs >= oldEnd
              ? {
                  ...cue,
                  startMs: Math.max(0, cue.startMs - gapDuration),
                  endMs: Math.max(MIN_CLIP_MS, cue.endMs - gapDuration),
                }
              : cue,
          ),
        }
      : updated;
  return { ...withCaptions, playheadMs: clampPlayheadMs(withCaptions, withCaptions.playheadMs) };
}

/** Duplicate a clip onto the end of its track in the active sequence. */
export function duplicateActiveClip(state: NleState, clipId: string): NleState {
  const clips = getActiveClips(state);
  const target = clips.find((c) => c.id === clipId);
  if (!target) return state;
  const trackEnd = clips
    .filter((c) => c.trackId === target.trackId)
    .reduce((max, c) => Math.max(max, c.startMs + c.durationMs), 0);
  const newId = nextClipId("dup");
  const copy: NleClip = {
    ...target,
    id: newId,
    startMs: Math.max(target.startMs + target.durationMs, trackEnd),
    linkGroupId: undefined,
  };
  return withActiveClips(state, (list) => [...list, copy], newId);
}

/** Mute or unmute a clip (and any linked partner when Linked Selection is ON). */
export function toggleMuteActiveClip(state: NleState, clipId: string): NleState {
  const clips = getActiveClips(state);
  const target = clips.find((c) => c.id === clipId);
  if (!target) return state;
  const ids = new Set([clipId, ...getLinkedPartnerIds(state, clipId)]);
  const nextVolume = target.volume === 0 ? 1 : 0;
  return withActiveClips(state, (list) =>
    list.map((c) => (ids.has(c.id) ? { ...c, volume: nextVolume } : c)),
  );
}

/** Add a styled title/text overlay clip on V2 at the playhead (or after overlapping V2 clips). */
export function addTitleOverlayClip(
  state: NleState,
  titleText: string,
  durationMs = 4000,
  syncCaption = false,
): NleState {
  const cleanText = titleText.trim() || "Title Card";
  const dur = Math.max(500, Math.round(durationMs));
  const clips = getActiveClips(state);
  const desiredStart = Math.max(0, Math.round(state.playheadMs));
  const v2Overlap = clips.some(
    (c) =>
      c.trackId === "v2" &&
      desiredStart < c.startMs + c.durationMs &&
      desiredStart + dur > c.startMs,
  );
  const v2End = clips
    .filter((c) => c.trackId === "v2")
    .reduce((max, c) => Math.max(max, c.startMs + c.durationMs), 0);
  const startMs = v2Overlap ? v2End : desiredStart;
  const id = nextClipId("title");
  const clip: NleClip = {
    id,
    assetId: `title:${id}`,
    name: cleanText,
    trackId: "v2",
    kind: "image",
    startMs,
    durationMs: dur,
    sourceInMs: 0,
    sourceOutMs: dur,
    sourceTotalMs: dur * 3,
    volume: 1,
    speed: 1,
    scale: 100,
    opacity: 100,
    colorGrade: "crisp",
  };
  const updated = withActiveClips(state, (list) => [...list, clip], id);
  if (!syncCaption || state.activeSequenceId) return updated;
  const cue: CaptionCue = {
    id: `cue-title-${id}`,
    startMs,
    endMs: startMs + dur,
    text: cleanText,
  };
  return {
    ...updated,
    captions: [...updated.captions, cue].sort((a, b) => a.startMs - b.startMs),
  };
}

/** Update clip transform/color/speed properties from the Inspector. */
export function updateClipProps(
  state: NleState,
  clipId: string,
  patch: Partial<Pick<NleClip, "scale" | "opacity" | "speed" | "colorGrade" | "volume">>,
): NleState {
  return withActiveClips(state, (list) =>
    list.map((clip) => {
      if (clip.id !== clipId) return clip;
      const next: NleClip = { ...clip, ...patch };
      if (patch.speed !== undefined) {
        const clampedSpeed = Math.min(4, Math.max(0.25, Number(patch.speed.toFixed(2))));
        const sourceSpan = Math.max(MIN_CLIP_MS, clip.sourceOutMs - clip.sourceInMs);
        next.speed = clampedSpeed;
        next.durationMs = Math.max(MIN_CLIP_MS, Math.round(sourceSpan / clampedSpeed));
      }
      if (patch.scale !== undefined) {
        next.scale = Math.min(400, Math.max(10, Math.round(patch.scale)));
      }
      if (patch.opacity !== undefined) {
        next.opacity = Math.min(100, Math.max(0, Math.round(patch.opacity)));
      }
      return next;
    }),
  );
}

/**
 * Nesting: group selected clips (or the selected clip and its linked partners)
 * into a NestedSequence and replace them on the main sequence with one
 * compound nested clip.
 */
export function createNestedSequence(
  state: NleState,
  clipIds: string[],
  name?: string,
): NleState {
  if (state.activeSequenceId) return state;
  const idSet = new Set(clipIds);
  const targets = state.clips.filter((c) => idSet.has(c.id));
  if (targets.length === 0) return state;

  const minStart = targets.reduce((min, c) => Math.min(min, c.startMs), Number.MAX_SAFE_INTEGER);
  const maxEnd = targets.reduce((max, c) => Math.max(max, c.startMs + c.durationMs), 0);
  const durationMs = Math.max(MIN_CLIP_MS, maxEnd - minStart);

  const existingSeqs = state.nestedSequences ?? [];
  const seqIndex = existingSeqs.length + 1;
  const seqId = `nested-seq-${seqIndex}`;
  const seqName = name?.trim() || `Nested Sequence ${String(seqIndex).padStart(2, "0")}`;

  const normalizedClips: NleClip[] = targets.map((c) => ({
    ...c,
    startMs: c.startMs - minStart,
  }));

  const sequence: NestedSequence = {
    id: seqId,
    name: seqName,
    clips: normalizedClips,
    durationMs,
  };

  const primaryTrack: NleTrackId =
    targets.find((c) => c.trackId === "v1" || c.trackId === "v2")?.trackId ?? targets[0].trackId;

  const compoundId = nextClipId("nest");
  const compoundClip: NleClip = {
    id: compoundId,
    assetId: seqId,
    name: seqName,
    trackId: primaryTrack,
    kind: "nested",
    startMs: minStart,
    durationMs,
    sourceInMs: 0,
    sourceOutMs: durationMs,
    sourceTotalMs: durationMs,
    volume: 1,
    speed: 1,
    scale: 100,
    opacity: 100,
    colorGrade: "crisp",
    nestedSequenceId: seqId,
  };

  return {
    ...state,
    clips: [...state.clips.filter((c) => !idSet.has(c.id)), compoundClip],
    nestedSequences: [...existingSeqs, sequence],
    selectedClipId: compoundId,
  };
}

/** Step into a nested sequence so edits target its internal clips. */
export function openNestedSequence(state: NleState, sequenceId: string): NleState {
  const seq = (state.nestedSequences ?? []).find((s) => s.id === sequenceId);
  if (!seq) return state;
  return {
    ...state,
    activeSequenceId: sequenceId,
    selectedClipId: seq.clips[0]?.id ?? null,
    playheadMs: 0,
  };
}

/** Return from a nested sequence back to Main Sequence, keeping all edits synced. */
export function exitNestedSequence(state: NleState): NleState {
  if (!state.activeSequenceId) return state;
  const seqId = state.activeSequenceId;
  const parentClip = state.clips.find((c) => c.nestedSequenceId === seqId);
  return {
    ...state,
    activeSequenceId: null,
    selectedClipId: parentClip?.id ?? state.selectedClipId,
  };
}

/** Unlimited Undo / Redo history stack over NleState. */
export interface NleHistoryState {
  past: NleState[];
  present: NleState;
  future: NleState[];
}

export function createNleHistory(initial: NleState): NleHistoryState {
  return { past: [], present: initial, future: [] };
}

export function commitNleHistory(
  history: NleHistoryState,
  next: NleState,
): NleHistoryState {
  if (next === history.present) return history;
  return {
    past: [...history.past, history.present],
    present: next,
    future: [],
  };
}

/** Replace present without pushing an undo step (used for ephemeral playhead/selection). */
export function replaceNlePresent(
  history: NleHistoryState,
  next: NleState,
): NleHistoryState {
  return { ...history, present: next };
}

export function undoNleHistory(history: NleHistoryState): NleHistoryState {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1];
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
  };
}

export function redoNleHistory(history: NleHistoryState): NleHistoryState {
  if (history.future.length === 0) return history;
  const [next, ...rest] = history.future;
  return {
    past: [...history.past, history.present],
    present: next,
    future: rest,
  };
}

export function historyStepCount(history: NleHistoryState): number {
  return history.past.length;
}

/** Detect whether the shared state carries Advanced-only features (for the Simple badge). */
export function hasAdvancedEdits(state: NleState): boolean {
  if ((state.nestedSequences?.length ?? 0) > 0) return true;
  if ((state.markers?.length ?? 0) > 0) return true;
  if (state.clips.some((c) => c.trackId === "a2" || c.trackId === "v3" || c.kind === "nested")) {
    return true;
  }
  if (state.clips.some((c) => (c.speed !== undefined && c.speed !== 1) || c.linkGroupId !== undefined)) {
    return true;
  }
  return false;
}

/** Effective export payload serialized to source.fcproj so export matches every edit. */
export interface SerializedFilmCraftProject {
  schema: "filmcraft.fcproj.v1";
  projectName: string;
  aspect: NleAspect;
  durationMs: number;
  clips: NleClip[];
  nestedSequences: NestedSequence[];
  captions: CaptionCue[];
  markers: NleMarker[];
  syncLocks: Record<NleTrackId, boolean>;
  linkedSelection: boolean;
  autoDuckMusic: boolean;
}

export function serializeNleProject(state: NleState): SerializedFilmCraftProject {
  return {
    schema: "filmcraft.fcproj.v1",
    projectName: state.projectName?.trim() || "Untitled video",
    aspect: state.aspect ?? "16:9",
    durationMs: sequenceDurationMs(state),
    clips: state.clips,
    nestedSequences: state.nestedSequences ?? [],
    captions: state.captions,
    markers: state.markers ?? [],
    syncLocks: { ...DEFAULT_SYNC_LOCKS, ...(state.syncLocks ?? {}) },
    linkedSelection: isLinkedSelectionOn(state),
    autoDuckMusic: state.autoDuckMusic ?? true,
  };
}

/** Format milliseconds as MM:SS.cc (centiseconds, matching Figma monospace counters). */
export function formatTimecodeCs(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const totalSec = Math.floor(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const cs = Math.floor((clamped % 1000) / 10);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

/** Format milliseconds as MM:SS.d (tenths of a second, for compact clip ranges). */
export function formatTimecodeTenths(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const totalSec = Math.floor(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const tenths = Math.floor((clamped % 1000) / 100);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
}

/**
 * Showcase library and timeline state matching Figma frame 19-2
 * ("Q4 Onboarding Explainer"). Used ONLY when explicitly requested via
 * ?demo=advanced or in visual comparison harnesses; default workspace
 * starts clean as in #526.
 */
export const DEMO_ADVANCED_ASSETS: MediaAsset[] = [
  {
    id: "demo-broll-campus",
    source: "user",
    kind: "video",
    name: "B-Roll_Campus.mp4",
    durationMs: 24000,
    tags: ["1080p", "campus", "b-roll"],
  },
  {
    id: "demo-lab-demo",
    source: "user",
    kind: "video",
    name: "Lab_Demo_4K.mp4",
    durationMs: 18000,
    tags: ["4K", "Source", "demo"],
  },
  {
    id: "demo-overlay-graph",
    source: "user",
    kind: "video",
    name: "Overlay_Graph.mp4",
    durationMs: 10000,
    tags: ["1080p", "Alpha", "overlay"],
  },
  {
    id: "demo-module1-vo",
    source: "user",
    kind: "audio",
    name: "Module1_VO.wav",
    durationMs: 36000,
    tags: ["48kHz", "voiceover"],
  },
  {
    id: "demo-hero-swell",
    source: "user",
    kind: "image",
    name: "Hero_Swell.psd",
    durationMs: 6000,
    tags: ["PhotoCraft", "R2"],
  },
  {
    id: "demo-intro-sting",
    source: "user",
    kind: "audio",
    name: "Intro_Sting.mp3",
    durationMs: 12000,
    tags: ["-16 LUFS", "music"],
  },
  {
    id: "demo-lower-third",
    source: "finch-stock",
    kind: "image",
    name: "Lower_Third.svg",
    durationMs: 5000,
    tags: ["slide", "lower-third"],
    credit: "Finch Stock",
  },
  {
    id: "demo-campus-aerial",
    source: "unsplash",
    kind: "image",
    name: "Campus_Aerial.jpg",
    durationMs: 8000,
    tags: ["4K", "aerial"],
    credit: "Unsplash · 4K",
  },
];

export function createDemoAdvancedState(): NleState {
  return {
    projectName: "Q4 Onboarding Explainer",
    aspect: "16:9",
    playheadMs: 14120,
    selectedClipId: "demo-v1-broll-b",
    pxPerSecond: 25,
    linkedSelection: true,
    snapping: true,
    autoDuckMusic: true,
    syncLocks: { ...DEFAULT_SYNC_LOCKS },
    trackHidden: {},
    nestedSequences: [],
    activeSequenceId: null,
    markers: [
      { id: "m1", timeMs: 8200, label: "M1 Intro", color: "cyan" },
      { id: "m2", timeMs: 22000, label: "M2", color: "cyan" },
    ],
    captions: [
      { id: "v3-c1", startMs: 0, endMs: 7800, text: "A little clarity." },
      { id: "v3-c2", startMs: 8100, endMs: 22000, text: "Big ideas. Made simple, together." },
      { id: "v3-c3", startMs: 22300, endMs: 34000, text: "Let us get started." },
    ],
    clips: [
      {
        id: "demo-v2-overlay",
        assetId: "demo-overlay-graph",
        name: "Overlay_Graph.mp4",
        trackId: "v2",
        kind: "video",
        startMs: 8000,
        durationMs: 6200,
        sourceInMs: 0,
        sourceOutMs: 6200,
        sourceTotalMs: 10000,
        volume: 1,
        speed: 1,
        scale: 100,
        opacity: 100,
        colorGrade: "crisp",
      },
      {
        id: "demo-v1-hook",
        assetId: "demo-broll-campus",
        name: "Scene 1 - Hook.mp4",
        trackId: "v1",
        kind: "video",
        startMs: 0,
        durationMs: 8000,
        sourceInMs: 0,
        sourceOutMs: 8000,
        sourceTotalMs: 24000,
        volume: 1,
        speed: 1,
        scale: 100,
        opacity: 100,
        colorGrade: "crisp",
      },
      {
        id: "demo-v1-broll-a",
        assetId: "demo-broll-campus",
        name: "B-Roll_Campus (A)",
        trackId: "v1",
        kind: "video",
        startMs: 8000,
        durationMs: 6120,
        sourceInMs: 0,
        sourceOutMs: 6120,
        sourceTotalMs: 24000,
        volume: 1,
        speed: 1,
        scale: 100,
        opacity: 100,
        colorGrade: "crisp",
        linkGroupId: "grp-scene2-a",
      },
      {
        id: "demo-v1-broll-b",
        assetId: "demo-broll-campus",
        name: "B-Roll (B)",
        trackId: "v1",
        kind: "video",
        startMs: 14120,
        durationMs: 7880,
        sourceInMs: 8000,
        sourceOutMs: 22800,
        sourceTotalMs: 24000,
        volume: 1,
        speed: 1,
        scale: 100,
        opacity: 100,
        colorGrade: "crisp",
        linkGroupId: "grp-scene2-b",
      },
      {
        id: "demo-v1-scene3",
        assetId: "demo-lab-demo",
        name: "Lab_Demo_4K.mp4 - Scene 3",
        trackId: "v1",
        kind: "video",
        startMs: 22400,
        durationMs: 14400,
        sourceInMs: 0,
        sourceOutMs: 14400,
        sourceTotalMs: 18000,
        volume: 1,
        speed: 1,
        scale: 100,
        opacity: 100,
        colorGrade: "crisp",
      },
      {
        id: "demo-a1-vo-a",
        assetId: "demo-module1-vo",
        name: "Module1_VO.wav (Part A)",
        trackId: "a1",
        kind: "audio",
        startMs: 0,
        durationMs: 14120,
        sourceInMs: 0,
        sourceOutMs: 14120,
        sourceTotalMs: 36000,
        volume: 1,
        speed: 1,
        audioNote: "-16.1 LUFS · Synced",
        linkGroupId: "grp-scene2-a",
      },
      {
        id: "demo-a1-vo-b",
        assetId: "demo-module1-vo",
        name: "Module1_VO.wav (Part B · Linked)",
        trackId: "a1",
        kind: "audio",
        startMs: 14120,
        durationMs: 19880,
        sourceInMs: 14120,
        sourceOutMs: 34000,
        sourceTotalMs: 36000,
        volume: 1,
        speed: 1,
        audioNote: "Linked selection with V1",
        linkGroupId: "grp-scene2-b",
      },
      {
        id: "demo-a2-music",
        assetId: "demo-intro-sting",
        name: "Intro_Sting.mp3 - Auto-Ducked -12 dB",
        trackId: "a2",
        kind: "audio",
        startMs: 0,
        durationMs: 39200,
        sourceInMs: 0,
        sourceOutMs: 39200,
        sourceTotalMs: 45000,
        volume: 0.45,
        speed: 1,
        audioNote: "48 kHz Stereo · Sync Locked",
      },
    ],
  };
}

export const MIN_TIMELINE_PX_PER_SECOND = 10;
export const MAX_TIMELINE_PX_PER_SECOND = 240;

export function clampTimelinePxPerSecond(value: number): number {
  if (!Number.isFinite(value)) return MIN_TIMELINE_PX_PER_SECOND;
  return Math.round(
    Math.min(MAX_TIMELINE_PX_PER_SECOND, Math.max(MIN_TIMELINE_PX_PER_SECOND, value)),
  );
}

/**
 * Compute an auto-fit pixels-per-second scale for the Advanced timeline
 * so short sequences (for example 3.89s) fill the available lane width
 * with readable, selectable clips instead of sitting as tiny slivers on
 * a fixed 45s ruler (issue #604).
 */
export function computeAutoFitPxPerSecond(
  sequenceDurationMs: number,
  availableWidthPx: number,
): number {
  if (!Number.isFinite(sequenceDurationMs) || sequenceDurationMs <= 0) {
    return MIN_TIMELINE_PX_PER_SECOND;
  }
  const usableWidth = Math.max(240, availableWidthPx - 48);
  const paddedDurationSec = Math.max(1, (sequenceDurationMs / 1000) * 1.15);
  return clampTimelinePxPerSecond(usableWidth / paddedDurationSec);
}

const TICK_STEPS_SEC = [1, 2, 5, 10, 15, 30, 60] as const;

export function chooseTimelineTickStepSec(pxPerSecond: number): number {
  const safePx = Math.max(MIN_TIMELINE_PX_PER_SECOND, pxPerSecond);
  for (const step of TICK_STEPS_SEC) {
    if (step * safePx >= 56) return step;
  }
  return 60;
}
