/**
 * Video Studio store — project state for the standalone app.
 *
 * Scenes hold inline CourseObjects (characters, text, shapes, images).
 * All project mutations go through the store so scene and timeline edits
 * share one undo history.
 */
import type { SceneCamera } from "@finch-studio/schema";
import { create } from "zustand";
import { defaultPeepDef, withPeepDef, type PeepDef } from "./peeps";
import type {
  AudioObject,
  CharacterAnimationName,
  CharacterColors,
  CharacterFacing,
  CharacterId,
  CharacterObject,
  CharacterSpeech,
  CharacterWaypoint,
  AnimationPreset,
  CourseObject,
  ProjectAspect,
  VideoProject,
  VideoScene,
  VideoSceneTransition,
} from "@finch-studio/core";
import {
  makeVideoProject,
  makeVideoScene,
  projectAspect,
  reframeProjectForAspect,
  sceneContentDurationMs,
  withProjectAspect,
} from "@finch-studio/animation";
import {
  addAudioVolumeKeyframe,
  analyzeClipSilence,
  getAudioClipMetadata,
  rippleDeleteAudioRegion as rippleDeleteRegion,
  tightenClipSilence,
  withAudioClipMetadata,
  withCleanVoiceOnAllAudioClips,
  withProjectDucking,
  type AudioClipMetadata,
  type CleanVoiceSettings,
  type DuckingLevel,
} from "./audioEditing";
import {
  copyCaptionEditsForScene,
  getCaptionCues,
  withCaptionEdit,
  withCaptionStyle,
  type CaptionEdit,
  type CaptionProject,
  type CaptionStyle,
} from "./captions";
import type { SilenceOptions } from "@finch-studio/audio";
import {
  FOOTAGE_STAGE_H,
  FOOTAGE_STAGE_W,
  resolveFootageObject,
  withFootageClipMetadata,
  type FootageClipPatch,
} from "./footageEditing";
import { pipLayoutRect } from "@finch-studio/schema";
import {
  withBackgroundRemoval,
  type BackgroundRemovalSetting,
} from "./videoMatting";
import type { VideoObject } from "@finch-studio/core";
import {
  characterForLegacyId,
  planInteraction,
  type AnimalExpressionName,
  type CustomCharacterDef,
  type CustomQuadrupedCharacterDef,
  type InteractionName,
  type QuadrupedCharacterDef,
} from "@finch-studio/characters";
import {
  loadCustomCharacters,
  loadCustomCharactersDurable,
  loadCustomQuadrupeds,
  saveCustomCharactersDurable,
  saveCustomQuadrupeds,
  upsertCustomCharacter,
  upsertCustomQuadruped,
  withAnimalExpression,
  withCustomCharacterDef,
  withQuadrupedDef,
} from "./customCharacters";
import { durableKvAvailable, idbDelete, idbGet, idbPut } from "./localDb";
import {
  accountGeneration,
  getAccountScope,
  GUEST_SCOPE,
  scopedKey,
  scopeForUserId,
  setAccountScope,
} from "./accountScope";
import { sanitizeProjectText } from "./richText";
import type { EmbedContext } from "./embed";
import {
  applyTranscriptSentenceDeletion,
  applyTranscriptWordDeletion,
} from "./roughCut";
import { withObjectTranscript, type ClipTranscript } from "./transcription";
import {
  withObjectColorCorrection,
  type ColorCorrection,
} from "./colorCorrection";
export {
  getObjectColorCorrection,
  isColorCorrectableObject,
  type ColorCorrection,
} from "./colorCorrection";
import { makeCueMarker, type CueMarker, type CueMarkerType } from "@finch-studio/schema";
import {
  clampMarkerMs,
  sceneCueMarkers,
  withSceneCueMarkers,
} from "./cuePoints";
import {
  nudgeMulticamAngle,
  switchMulticamAngle,
  type MulticamGroup,
} from "@finch-studio/schema";
import {
  buildMulticamGroup,
  getMulticam,
  withMulticam,
  type SceneWithMulticam,
} from "./multicam";
import type { DrawOnTreatment } from "@finch-studio/motion";
import {
  withDrawOn,
  withSceneWhiteboard,
  type WhiteboardSceneData,
} from "./drawOn";

export const TIMELINE_LANES = ["main", "overlay", "voice", "music"] as const;
export type TimelineLane = (typeof TIMELINE_LANES)[number];

const HISTORY_LIMIT = 100;
const MIN_CLIP_DURATION_MS = 100;
const STUDIO_EXTENSION = "x-finch-studio";

export function snapTimelineTime(
  timeMs: number,
  candidates: number[],
  toleranceMs: number,
): number {
  let nearest = timeMs;
  let distance = toleranceMs;
  for (const candidate of candidates) {
    const candidateDistance = Math.abs(candidate - timeMs);
    if (candidateDistance <= distance) {
      nearest = candidate;
      distance = candidateDistance;
    }
  }
  return nearest;
}

let objCounter = 0;
function newObjId(prefix: string): string {
  objCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${objCounter}`;
}

export function makeStudioCharacter(characterId: CharacterId): CharacterObject {
  return {
    id: newObjId("ch"),
    type: "character",
    name: characterForLegacyId(characterId).name,
    position: { x: 200 + objCounter * 40, y: 200, w: 140, h: 280 },
    characterId,
    characterAnimation: "idle",
    facing: "right",
  };
}

/**
 * A placed custom (user rigged) character (issue #74): a normal
 * character object whose x-finch-studio extension carries the full
 * custom def, so it animates, speaks, and exports like the cast.
 */
export function makeStudioCustomCharacter(def: CustomCharacterDef): CharacterObject {
  return withCustomCharacterDef(makeStudioCharacter("businesswoman"), def);
}

/**
 * A placed quadruped character (Studio #360 Phase 1): carries
 * bodyPlan: "quadruped" and the quadruped def under x-finch-studio so
 * StudioObjectRenderer, videoExport, and PropsPanel route to the
 * quadruped figure and quadruped action catalogue.
 */
export function makeStudioQuadruped(
  def: QuadrupedCharacterDef | CustomQuadrupedCharacterDef,
): CharacterObject {
  const base: CharacterObject = {
    id: newObjId("qp"),
    type: "character",
    name: def.name,
    bodyPlan: "quadruped",
    position: { x: 200 + objCounter * 40, y: 220, w: 160, h: 320 },
    characterId: "businesswoman",
    characterAnimation: "idle",
    facing: "right",
  };
  return withQuadrupedDef(base, def);
}

export function makeStudioPeep(def?: Partial<PeepDef>): CourseObject {
  const base: PeepDef = {
    ...defaultPeepDef(),
    ...def,
    colors: {
      ...defaultPeepDef().colors,
      ...def?.colors,
    },
  };
  return withPeepDef(
    {
      id: newObjId("peep"),
      type: "image",
      name: "Peep",
      position: { x: 240 + objCounter * 20, y: 120, w: 180, h: 274 },
      resource: "",
    } as CourseObject,
    base,
  );
}

export function makeStudioImage(resource: string, name = "Image"): CourseObject {
  return {
    id: newObjId("im"),
    type: "image",
    name,
    position: { x: 320, y: 120, w: 320, h: 200 },
    resource,
  } as CourseObject;
}

/**
 * A footage object (issue #26 recordings land through here, like any
 * uploaded video): a normal video object on the main timeline lane, so
 * it trims, splits, and plays back exactly like other footage. The clip
 * duration becomes its timeline duration when known.
 */
export function makeStudioVideo(
  resource: string,
  name = "Video",
  durationMs?: number,
): CourseObject {
  return {
    id: newObjId("vd"),
    type: "video",
    name,
    position: { x: 80, y: 60, w: 640, h: 360 },
    resource,
    controls: true,
    ...(durationMs && durationMs > 0
      ? { timing: { start: 0, duration: Math.max(0.5, durationMs / 1000) } }
      : {}),
  } as CourseObject;
}

export function makeStudioAudio(resource: string, name = "Audio"): CourseObject {
  return {
    id: newObjId("au"),
    type: "audio",
    name,
    position: { x: 40, y: 40, w: 220, h: 48 },
    resource,
  } as CourseObject;
}

/**
 * A chosen voiceover take as a scene audio clip (issue #31): an audio
 * object on the voice lane (the default lane for audio), timed from
 * the scene start for exactly the take's length and marked as the
 * scene voiceover in its clip metadata, so the store's duration
 * derivation sets the scene duration from the take the same way it
 * derives it from generated narration line durations.
 */
export function makeStudioVoiceover(
  resource: string,
  name: string,
  durationMs: number,
  takeId: string,
): CourseObject {
  const base = makeStudioAudio(resource, name) as AudioObject;
  const duration = Math.max(MIN_CLIP_DURATION_MS, Math.round(durationMs));
  return withAudioClipMetadata(
    { ...base, timing: { start: 0, duration: duration / 1000 } },
    { voiceover: true, voiceoverTakeId: takeId },
  ) as CourseObject;
}

/** True when an object is a scene's chosen voiceover clip (#31). */
export function isVoiceoverClip(object: CourseObject): boolean {
  return (
    object.type === "audio" &&
    getAudioClipMetadata(object as AudioObject).voiceover === true
  );
}

export function makeStarterProject(name = "Untitled video"): VideoProject {
  const project = makeVideoProject(name);
  const host = makeStudioCharacter("businesswoman");
  host.characterAnimation = "wave";
  host.speech = [
    {
      id: "starter-line",
      text: "Hi, I am Maya. Add your own dialogue, drag in media, and export when you are ready.",
      start: 400,
      duration: 4200,
    },
  ];
  const title = makeStudioText();
  (title as { content?: string }).content = "<h1>Your title here</h1>";
  const scene = project.scenes[0];
  if (scene) {
    scene.objects = [host, title];
    scene.durationMs = 6000;
  }
  return project;
}

/**
 * Stage placement for a newly added text object (issue #559): every
 * added text used the shared default position, so it landed exactly on
 * top of the title already on the stage and the two collided. Step the
 * new text down in 110px increments (wrapping to a fresh column near
 * the top when it would leave the 720px stage) until its box no longer
 * overlaps an object already in the scene. Non-text objects and texts
 * that already sit clear are returned unchanged.
 */
export function staggerAddedText(
  obj: CourseObject,
  existing: CourseObject[],
): CourseObject {
  if (obj.type !== "text" || !obj.position) return obj;
  const rectOf = (o: CourseObject) => ({
    x: o.position?.x ?? 0,
    y: o.position?.y ?? 0,
    w: o.position?.w ?? 0,
    h: o.position?.h ?? 0,
  });
  const rects = existing.filter((o) => o.position).map(rectOf);
  const overlaps = (pos: { x: number; y: number; w: number; h: number }) =>
    rects.some(
      (r) =>
        pos.x < r.x + r.w &&
        pos.x + pos.w > r.x &&
        pos.y < r.y + r.h &&
        pos.y + pos.h > r.y,
    );
  let position = rectOf(obj);
  let guard = 0;
  while (overlaps(position) && guard < 12) {
    guard += 1;
    position = { ...position, y: position.y + 110 };
    if (position.y + position.h > 720) {
      position = { ...position, y: 60, x: position.x + 24 };
    }
  }
  return guard === 0 ? obj : { ...obj, position: { ...obj.position, ...position } };
}

export function makeStudioText(): CourseObject {
  return {
    id: newObjId("tx"),
    type: "text",
    name: "Text",
    position: { x: 300, y: 100, w: 480, h: 96 },
    content: "<p>Edit this text</p>",
  } as CourseObject;
}

export function makeStudioShape(): CourseObject {
  return {
    id: newObjId("sh"),
    type: "shape",
    name: "Shape",
    position: { x: 300, y: 300, w: 240, h: 160 },
    shape: "rect",
    fill: "#3b82f6",
  } as CourseObject;
}

export function makeStudioChart(
  chartType: "bar" | "line" | "pie" = "bar",
  csv = "Label,Value\nQ1,40\nQ2,65\nQ3,80",
): CourseObject {
  return {
    id: newObjId("ch"),
    type: "chart",
    name: `${chartType[0].toUpperCase()}${chartType.slice(1)} chart`,
    position: { x: 300, y: 150, w: 640, h: 360 },
    chart: {
      chartType,
      csv,
      colors: ["var(--accent)", "var(--accent2)", "var(--text)", "var(--muted)"],
    },
  } as CourseObject;
}

const STORAGE_KEY = "ocf.video-studio.project.v1";
const STORAGE_TS_KEY = "ocf.video-studio.project.v1.ts";
// Studio #618: every browser record is scoped to the verified account
// (or the separate guest scope). The unscoped base keys above are only
// the pre-#618 legacy names, quarantined and never read directly.
const storageKey = () => scopedKey(STORAGE_KEY);
const storageTsKey = () => scopedKey(STORAGE_TS_KEY);

interface DurableProjectRecord {
  project: VideoProject;
  updatedAt: number;
}

const STORAGE_FULL_WARNING =
  "Not safely saved: browser storage is full. Your latest changes are kept for this session only and may be lost if you close or reload this tab. Download project JSON to back up your work.";

let lastStoreTs = 0;
function nextStoreTs(): number {
  const now = Date.now();
  lastStoreTs = now > lastStoreTs ? now : lastStoreTs + 1;
  return lastStoreTs;
}

function readLocalProjectTs(): number {
  try {
    const raw = localStorage.getItem(storageTsKey());
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

let persistSeq = 0;
let idbProjectLibrary: LibraryEntry[] | null = null;
let hydratedStoredProject = false;
let projectMutatedSinceBoot = false;
let customCharactersMutatedSinceBoot = false;
const removedCustomCharacterIds = new Set<string>();
let hydrateInFlight: Promise<void> | null = null;
let hydratedOnce = false;

/** True when a stored project exists in localStorage or hydrated from IndexedDB. */
export function hasStoredProject(): boolean {
  if (hydratedStoredProject) return true;
  try {
    return Boolean(localStorage.getItem(storageKey()));
  } catch {
    return false;
  }
}

/** Reset durable hydration flags (for unit tests simulating a fresh page boot). */
export function resetDurableStorageForTest(): void {
  persistSeq = 0;
  idbProjectLibrary = null;
  hydratedStoredProject = false;
  projectMutatedSinceBoot = false;
  customCharactersMutatedSinceBoot = false;
  removedCustomCharacterIds.clear();
  hydrateInFlight = null;
  hydratedOnce = false;
}

function loadStored(): VideoProject | null {
  try {
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).has("fresh")) {
      return null;
    }
  } catch {
    // ignore
  }
  try {
    // Embedded-from-course bridge: ?embed=<objectId> loads the stashed project.
    const params = new URLSearchParams(window.location.search);
    const embedId = params.get("embed");
    if (embedId) {
      const raw = localStorage.getItem(scopedKey(`ocf.video-studio.embed.${embedId}`));
      if (raw) {
        const p = JSON.parse(raw) as VideoProject;
        if (p && Array.isArray(p.scenes)) return sanitizeProjectText(p);
      }
    }
    const raw = localStorage.getItem(storageKey());
    if (raw) {
      const p = JSON.parse(raw) as VideoProject;
      if (p && Array.isArray(p.scenes) && p.scenes.length > 0) return sanitizeProjectText(p);
    }
  } catch {
    // ignore
  }
  return null;
}

function setStorageWarning(warning: string | null): void {
  if (useStudioStore.getState().storageWarning !== warning) {
    useStudioStore.setState({ storageWarning: warning });
  }
}

function persist(
  project: VideoProject,
  options?: { cloudUpdatedAt?: string | null },
): Promise<boolean> {
  const generationAtStart = accountGeneration();
  projectMutatedSinceBoot = true;
  const seq = ++persistSeq;
  const updatedAt = nextStoreTs();
  const updatedAtIso = new Date().toISOString();
  let lsActiveOk = false;
  let json = "";
  try {
    json = JSON.stringify(project);
    localStorage.setItem(storageKey(), json);
    try {
      localStorage.setItem(storageTsKey(), String(updatedAt));
    } catch {
      // Metadata timestamp is best-effort; primary write succeeded.
    }
    lsActiveOk = true;
  } catch {
    // localStorage full or unavailable — IndexedDB write below is the durable path.
  }

  const libPromise = saveToLibrary(project, updatedAtIso, json, options?.cloudUpdatedAt);

  if (lsActiveOk) {
    setStorageWarning(null);
  } else if (!durableKvAvailable()) {
    // No IndexedDB available either: surface the failure synchronously so
    // the editor immediately warns that work is session-only.
    setStorageWarning(STORAGE_FULL_WARNING);
  }

  if (!durableKvAvailable()) {
    return libPromise.then(() => lsActiveOk);
  }

  return Promise.all([
    idbPut(storageKey(), { project, updatedAt } satisfies DurableProjectRecord),
    libPromise,
  ]).then(([idbActiveOk]) => {
    // Account changed while the write was in flight: the write landed
    // under the previous account's scoped key, which is correct, but
    // its completion must not touch the new account's state.
    if (generationAtStart !== accountGeneration()) return lsActiveOk || idbActiveOk;
    const persisted = lsActiveOk || idbActiveOk;
    if (!lsActiveOk && idbActiveOk) {
      hydratedStoredProject = true;
      // Clear any stale smaller localStorage snapshot so reload hydrates
      // the authoritative IndexedDB copy and origin quota is freed.
      try {
        localStorage.removeItem(storageKey());
        localStorage.removeItem(storageTsKey());
      } catch {
        // ignore
      }
    }
    if (seq === persistSeq) {
      setStorageWarning(persisted ? null : STORAGE_FULL_WARNING);
    }
    return persisted;
  });
}

/**
 * Local project library (issues #62, #373): full project JSON for every
 * project touched on this device, so the hub can reopen any of them, not
 * just the current one, and aspect duplicates survive signed out.
 * IndexedDB stores full projects without the 1.5 MB localStorage ceiling
 * so projects containing rigged custom characters never lose scenes on
 * reopen; localStorage holds a best-effort mirror and evicts stale copies
 * of any project that outgrew localStorage so a stale 1-scene copy can
 * never shadow the real project.
 */
const LIBRARY_KEY = "finch-studio.project-library.v1";
const libraryKey = () => scopedKey(LIBRARY_KEY);
const LIBRARY_CAP = 12;
const LIBRARY_MAX_BYTES = 1_500_000;

export interface LibraryEntry {
  project: VideoProject;
  updatedAt: string;
  /** Cloud revision (studio_projects.updated_at) this local copy is
   * based on, or null when it has never synced. Studio #618 uses it
   * to tell a stale local copy from a newer cloud copy. */
  cloudUpdatedAt?: string | null;
}

function readLocalStorageLibrary(): LibraryEntry[] {
  try {
    const raw = localStorage.getItem(libraryKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw) as LibraryEntry[];
    return Array.isArray(parsed) ? parsed.filter((e) => e?.project?.id) : [];
  } catch {
    return [];
  }
}

function mergeLibraryEntries(
  primary: LibraryEntry[],
  secondary: LibraryEntry[],
): LibraryEntry[] {
  const byId = new Map<string, LibraryEntry>();
  for (const list of [secondary, primary]) {
    for (const entry of list) {
      if (!entry?.project?.id) continue;
      const existing = byId.get(entry.project.id);
      if (!existing || (entry.updatedAt ?? "") >= (existing.updatedAt ?? "")) {
        byId.set(entry.project.id, entry);
      }
    }
  }
  return [...byId.values()]
    .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))
    .slice(0, LIBRARY_CAP);
}

export function readProjectLibrary(): LibraryEntry[] {
  const lsEntries = readLocalStorageLibrary();
  if (durableKvAvailable() && idbProjectLibrary !== null) {
    return mergeLibraryEntries(idbProjectLibrary, lsEntries);
  }
  return lsEntries;
}

export function libraryProject(id: string): VideoProject | null {
  return readProjectLibrary().find((e) => e.project.id === id)?.project ?? null;
}

/** Remove a project from this device (issue #574): its library entry
 * goes, and the autosave slot is cleared when it holds that project,
 * so a deleted project does not reappear on the next load. */
export function removeProjectFromLibrary(id: string): void {
  const kept = readProjectLibrary().filter((e) => e.project.id !== id);
  if (durableKvAvailable()) {
    idbProjectLibrary = kept;
    void idbPut(libraryKey(), kept);
    // Capture the scoped key now: evaluating it after the await could
    // delete the next account active record after a scope switch.
    const activeKey = storageKey();
    void idbGet<DurableProjectRecord | VideoProject>(activeKey).then((rec) => {
      const stored =
        rec && typeof rec === "object" && "project" in rec
          ? (rec as DurableProjectRecord).project
          : (rec as VideoProject | undefined);
      if (stored?.id === id) void idbDelete(activeKey);
    });
  }
  try {
    const lsKept = readLocalStorageLibrary().filter((e) => e.project.id !== id);
    localStorage.setItem(libraryKey(), JSON.stringify(lsKept));
    const raw = localStorage.getItem(storageKey());
    if (raw) {
      const parsed = JSON.parse(raw) as { id?: string } | null;
      if (parsed?.id === id) {
        localStorage.removeItem(storageKey());
        localStorage.removeItem(storageTsKey());
      }
    }
  } catch {
    // storage unavailable: non-fatal, the cloud row delete still runs
  }
}

function saveToLibrary(
  project: VideoProject,
  updatedAt = new Date().toISOString(),
  preSerialized?: string,
  cloudUpdatedAt?: string | null,
): Promise<boolean> {
  const existing = readProjectLibrary().find((e) => e.project.id === project.id);
  const base = cloudUpdatedAt !== undefined ? cloudUpdatedAt : (existing?.cloudUpdatedAt ?? null);
  const rest = readProjectLibrary().filter((e) => e.project.id !== project.id);
  const entries = [{ project, updatedAt, cloudUpdatedAt: base }, ...rest].slice(0, LIBRARY_CAP);
  if (durableKvAvailable()) {
    idbProjectLibrary = entries;
  }

  let lsOk = false;
  try {
    const json = preSerialized || JSON.stringify(project);
    const lsRest = readLocalStorageLibrary().filter((e) => e.project.id !== project.id);
    if (json.length <= LIBRARY_MAX_BYTES) {
      const lsEntries = [{ project, updatedAt, cloudUpdatedAt: base }, ...lsRest].slice(0, LIBRARY_CAP);
      try {
        localStorage.setItem(libraryKey(), JSON.stringify(lsEntries));
        lsOk = true;
      } catch {
        // localStorage full: evict any stale older copy of this project so
        // reopening never resurrects an outdated single-scene version.
        try {
          localStorage.setItem(libraryKey(), JSON.stringify(lsRest));
        } catch {
          // ignore
        }
      }
    } else {
      // Project exceeds the localStorage per-entry ceiling (e.g. carries
      // custom characters); remove any stale older localStorage copy while
      // IndexedDB keeps the full project durably.
      try {
        localStorage.setItem(libraryKey(), JSON.stringify(lsRest));
      } catch {
        // ignore
      }
    }
  } catch {
    // storage full / unavailable — non-fatal
  }

  if (!durableKvAvailable()) return Promise.resolve(lsOk);
  return idbPut(libraryKey(), entries).then((idbOk) => lsOk || idbOk);
}

/**
 * Hydrate active project, project library, and custom characters from
 * IndexedDB on app boot (issue #373). Safe to call repeatedly; idempotent
 * unless `force` is true (used in tests simulating a full reload).
 */
export function hydrateDurableStorage(options?: {
  force?: boolean;
  skipProject?: boolean;
}): Promise<void> {
  const force = options?.force === true;
  if (!durableKvAvailable()) return Promise.resolve();
  if (!force && hydratedOnce) return Promise.resolve();
  if (!force && hydrateInFlight) return hydrateInFlight;

  const generationAtStart = accountGeneration();
  const task = (async () => {
    const search =
      typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const skipProject =
      options?.skipProject === true ||
      Boolean(search?.has("fresh")) ||
      Boolean(search?.get("embed"));

    const [idbChars, rawLib, rawProject] = await Promise.all([
      loadCustomCharactersDurable(),
      idbGet<LibraryEntry[]>(libraryKey()),
      skipProject
        ? Promise.resolve(undefined)
        : idbGet<DurableProjectRecord | VideoProject>(storageKey()),
    ]);

    if (generationAtStart !== accountGeneration()) return;
    const patch: Partial<VideoStudioState> = {};

    // 1. Custom characters
    if (force || !customCharactersMutatedSinceBoot) {
      patch.customCharacters = idbChars;
    } else {
      const current = useStudioStore.getState().customCharacters;
      const existingIds = new Set(current.map((d) => d.id));
      const extras = idbChars.filter(
        (d) => !existingIds.has(d.id) && !removedCustomCharacterIds.has(d.id),
      );
      if (extras.length > 0) {
        patch.customCharacters = [...current, ...extras];
      }
    }

    // 2. Project library
    const lsLib = readLocalStorageLibrary();
    if (Array.isArray(rawLib)) {
      const valid = rawLib.filter((e) => e?.project?.id && Array.isArray(e.project.scenes));
      idbProjectLibrary = mergeLibraryEntries(valid, lsLib);
    } else {
      idbProjectLibrary = lsLib;
      if (lsLib.length > 0) {
        void idbPut(libraryKey(), lsLib);
      }
    }

    // 3. Active project
    if (!skipProject && !projectMutatedSinceBoot) {
      const lsRaw = (() => {
        try {
          return localStorage.getItem(storageKey());
        } catch {
          return null;
        }
      })();
      const lsTs = readLocalProjectTs();
      const idbProject =
        rawProject && typeof rawProject === "object" && "project" in rawProject
          ? (rawProject as DurableProjectRecord).project
          : (rawProject as VideoProject | undefined);
      const idbTs =
        rawProject &&
        typeof rawProject === "object" &&
        "updatedAt" in rawProject &&
        typeof (rawProject as DurableProjectRecord).updatedAt === "number"
          ? (rawProject as DurableProjectRecord).updatedAt
          : 0;

      if (
        idbProject &&
        Array.isArray(idbProject.scenes) &&
        idbProject.scenes.length > 0 &&
        (idbTs >= lsTs || !lsRaw)
      ) {
        const hydrated = deriveProjectDurations(
          withProjectAspect(sanitizeProjectText(idbProject)) as CaptionProject,
        );
        hydratedStoredProject = true;
        patch.project = hydrated;
        patch.currentSceneId = hydrated.scenes[0]?.id ?? "";
        patch.selectedObjectId = null;
        patch.selectedObjectIds = [];
        patch.selectedTimelineClipId = null;
      } else if (rawProject === undefined && lsRaw) {
        const lsStored = loadStored();
        if (lsStored) {
          void idbPut(storageKey(), {
            project: lsStored,
            updatedAt: lsTs || nextStoreTs(),
          } satisfies DurableProjectRecord);
        }
      }
    }

    hydratedOnce = true;
    useStudioStore.setState((s) => ({
      ...patch,
      storageRevision: s.storageRevision + 1,
    }));
  })().finally(() => {
    hydrateInFlight = null;
  });

  hydrateInFlight = task;
  return task;
}

interface TtsSettings {
  voiceId: string | undefined;
  rate: number;
  pitch: number;
}

interface TimelineClipPatch {
  startMs?: number;
  durationMs?: number;
  lane?: TimelineLane;
  trimEdge?: "start" | "end";
}

interface VideoStudioState {
  project: CaptionProject;
  pastProjects: CaptionProject[];
  futureProjects: CaptionProject[];
  timelineEditOrigin: CaptionProject | null;
  currentSceneId: string;
  selectedObjectId: string | null;
  selectedObjectIds: string[];
  selectedTimelineClipId: string | null;
  timelineSnapEnabled: boolean;
  tts: TtsSettings;
  embedObjectId: string | null;
  /** Verified FinchLearn handoff context (issue #49); null standalone. */
  embedContext: EmbedContext | null;
  setEmbedContext: (context: EmbedContext | null) => void;
  /** User rigged characters saved to the library (issue #74, #373). */
  customCharacters: CustomCharacterDef[];
  saveCustomCharacter: (def: CustomCharacterDef) => Promise<boolean>;
  removeCustomCharacter: (id: string) => Promise<boolean>;
  /** User rigged quadruped characters saved to the library (Studio #360). */
  customQuadrupeds: CustomQuadrupedCharacterDef[];
  saveCustomQuadruped: (def: CustomQuadrupedCharacterDef) => boolean;
  removeCustomQuadruped: (id: string) => boolean;
  /** Non-null when durable storage refused the latest save (issue #373). */
  storageWarning: string | null;
  /** Incremented after durable storage hydration so hub lists refresh. */
  storageRevision: number;
  /** Active browser-persistence scope (Studio #618): "guest" or the
   * verified account scope. */
  accountScope: string;
  /** Cloud revision the open project is based on (Studio #618). */
  cloudBaseUpdatedAt: string | null;
  /** True only after a real edit since load or last cloud sync.
   * Opening a project never sets this, so opening alone cannot
   * overwrite a newer cloud copy. */
  cloudDirty: boolean;
  /** Set when a conditional cloud write found a newer cloud copy. */
  cloudConflict: { cloudUpdatedAt: string | null } | null;
  markCloudSynced: (updatedAt: string, saved: VideoProject) => void;
  setCloudConflict: (conflict: { cloudUpdatedAt: string | null } | null) => void;

  // project
  newProject: () => void;
  loadProject: (
    p: VideoProject,
    options?: {
      source?: "open" | "edit";
      cloudUpdatedAt?: string | null;
      /** Account generation captured when an async open started
       * (Studio #618). A mismatch discards the load entirely: no
       * presentation and no persistence under the new account. */
      expectedGeneration?: number;
    },
  ) => boolean;
  undo: () => void;
  redo: () => void;
  setProjectName: (name: string) => void;
  updateCaption: (sceneId: string, lineId: string, patch: CaptionEdit) => void;
  setCaptionStyle: (patch: Partial<CaptionStyle>) => void;
  setProjectDucking: (level: DuckingLevel) => void;
  setProjectAspect: (aspect: ProjectAspect) => void;
  duplicateAtAspect: (aspect: ProjectAspect) => void;
  // scenes
  addScene: () => void;
  duplicateScene: (id: string) => void;
  removeScene: (id: string) => void;
  renameScene: (id: string, name: string) => void;
  setSceneTransition: (id: string, t: VideoSceneTransition) => void;
  setSceneBackground: (id: string, background: string | undefined) => void;
  setScenePresets: (id: string, presets: AnimationPreset[]) => void;
  setSceneWhiteboard: (id: string, whiteboard: WhiteboardSceneData | undefined) => void;
  setSceneCamera: (id: string, camera: SceneCamera | undefined) => void;
  setSceneDepthScaling: (id: string, depthScaling: boolean) => void;
  moveScene: (id: string, dir: -1 | 1) => void;
  moveSceneTo: (id: string, index: number) => void;
  selectScene: (id: string) => void;
  // objects
  selectObject: (id: string | null, additive?: boolean) => void;
  addObject: (obj: CourseObject) => void;
  insertObjectGroup: (objects: CourseObject[]) => void;
  replaceObjectGroup: (oldIds: string[], objects: CourseObject[]) => void;
  updateObject: (id: string, patch: Partial<CourseObject>) => void;
  setObjectPresets: (id: string, presets: AnimationPreset[]) => void;
  setObjectDrawOn: (id: string, treatment: DrawOnTreatment | undefined) => void;
  removeObject: (id: string) => void;
  moveObject: (id: string, dir: -1 | 1) => void;
  selectTimelineClip: (id: string | null) => void;
  beginTimelineEdit: () => void;
  endTimelineEdit: () => void;
  toggleTimelineSnap: () => void;
  updateTimelineClip: (id: string, patch: TimelineClipPatch, recordHistory?: boolean) => void;
  splitTimelineClip: (id: string, atMs: number) => void;
  splitTimelineAt: (atMs: number) => void;
  rippleDeleteTimelineClip: (id: string) => void;
  rippleDeleteGapAt: (atMs: number) => void;
  setObjectColorCorrection: (id: string, correction: ColorCorrection | null) => void;
  updateAudioMetadata: (id: string, patch: Partial<AudioClipMetadata>) => void;
  setCleanVoiceOnAllClips: (settings: CleanVoiceSettings) => void;
  applyVoiceoverTake: (
    obj: CourseObject,
    lineRetimes: { characterId: string; lineId: string; start: number; duration: number }[],
  ) => void;
  clearSceneVoiceover: () => void;
  updateFootageMetadata: (id: string, patch: FootageClipPatch) => void;
  updateBackgroundRemoval: (id: string, setting: BackgroundRemovalSetting | null) => void;
  setObjectTranscript: (id: string, transcript: ClipTranscript | null) => void;
  addAudioVolumeKeyframe: (id: string, timeMs: number, decibels: number) => void;
  rippleDeleteAudioRegion: (startMs: number, endMs: number) => void;
  tightenAudioSilence: (id: string, options?: Partial<SilenceOptions>) => void;
  deleteTranscriptWords: (clipId: string, wordStartIndex: number, wordEndIndex: number) => void;
  deleteTranscriptSentence: (clipId: string, sentenceIndex: number) => void;
  // cue markers (issue #64)
  addCueMarker: (type: CueMarkerType, atMs: number) => CueMarker;
  updateCueMarker: (id: string, patch: Partial<CueMarker>) => void;
  removeCueMarker: (id: string) => void;
  // multicam (#47)
  setupMulticam: (objectIds: string[]) => void;
  setMulticamGroup: (group: MulticamGroup) => void;
  switchMulticamAngle: (atMs: number, angleId: string) => void;
  nudgeMulticamAngle: (angleId: string, deltaMs: number) => void;
  clearMulticam: () => void;
  // characters
  setCharAnimation: (id: string, a: CharacterAnimationName) => void;
  setAnimalExpression: (id: string, expression: AnimalExpressionName) => void;
  setCharFacing: (id: string, f: CharacterFacing) => void;
  applyInteraction: (initiatorId: string, name: InteractionName, orientationId: string) => void;
  setCharColors: (id: string, c: CharacterColors) => void;
  addWaypoint: (id: string, w: CharacterWaypoint) => void;
  updateWaypoint: (id: string, idx: number, patch: Partial<CharacterWaypoint>) => void;
  removeWaypoint: (id: string, idx: number) => void;
  addSpeech: (id: string, s: CharacterSpeech) => void;
  updateSpeech: (id: string, lineId: string, patch: Partial<CharacterSpeech>) => void;
  setCharacterVoice: (id: string, voiceId: string | undefined) => void;
  removeSpeech: (id: string, lineId: string) => void;
  // tts
  setTts: (patch: Partial<TtsSettings>) => void;
}

function patchScene(
  project: VideoProject,
  sceneId: string,
  fn: (s: VideoScene) => VideoScene,
): VideoProject {
  return {
    ...project,
    scenes: project.scenes.map((s) => (s.id === sceneId ? fn(s) : s)),
  };
}

function patchObject(
  project: VideoProject,
  sceneId: string,
  objectId: string,
  fn: (o: CourseObject) => CourseObject,
): VideoProject {
  return patchScene(project, sceneId, (s) => ({
    ...s,
    objects: s.objects.map((o) => (o.id === objectId ? fn(o) : o)),
  }));
}

function asCharacter(o: CourseObject): CharacterObject | null {
  return o.type === "character" ? (o as CharacterObject) : null;
}

function deriveProjectDurations(project: CaptionProject): CaptionProject {
  return {
    ...project,
    scenes: project.scenes.map((scene) => ({
      ...scene,
      durationMs: sceneContentDurationMs(scene),
    })),
  };
}

function duplicateObject(object: CourseObject): CourseObject {
  const copy = JSON.parse(JSON.stringify(object)) as CourseObject & {
    objects?: CourseObject[];
    speech?: CharacterSpeech[];
  };
  copy.id = newObjId("obj");
  if (Array.isArray(copy.objects)) {
    copy.objects = copy.objects.map(duplicateObject);
  }
  if (Array.isArray(copy.speech)) {
    copy.speech = copy.speech.map((line) => ({ ...line, id: newObjId("speech") }));
  }
  return copy;
}

function studioMetadata(object: CourseObject): Record<string, unknown> {
  return object.extensions?.[STUDIO_EXTENSION] ?? {};
}

/** Default production voice per studio character (all basic/Kokoro, so
 * narration works signed out; users can reassign per character). */
const DEFAULT_VOICE_BY_DEF: Record<string, string> = {
  maya: "af_heart",
  leo: "am_michael",
  rosa: "bf_emma",
  walter: "bm_george",
};

/** The production voice assigned to a character object (metadata first,
 * then the per-character default). Empty string means browser voice. */
export function characterVoiceId(object: CourseObject): string {
  const meta = studioMetadata(object);
  if (typeof meta.voiceId === "string") return meta.voiceId;
  if (object.type === "character") {
    const def = characterForLegacyId((object as CharacterObject).characterId);
    return DEFAULT_VOICE_BY_DEF[def.id] ?? "af_heart";
  }
  return "af_heart";
}

export function timelineLaneForObject(object: CourseObject): TimelineLane {
  const savedLane = studioMetadata(object).timelineLane;
  if (TIMELINE_LANES.includes(savedLane as TimelineLane)) {
    return savedLane as TimelineLane;
  }
  if (object.type === "audio") return "voice";
  if (object.type === "video") return "main";
  return "overlay";
}

export function timelineClipRange(
  object: CourseObject,
  sceneDurationMs: number,
): { startMs: number; durationMs: number } {
  const startMs = Math.min(
    Math.max(0, (object.timing?.start ?? 0) * 1000),
    Math.max(0, sceneDurationMs - MIN_CLIP_DURATION_MS),
  );
  const durationMs = Math.min(
    sceneDurationMs - startMs,
    Math.max(
      MIN_CLIP_DURATION_MS,
      (object.timing?.duration ??
        Math.max(0.1, sceneDurationMs / 1000 - startMs / 1000)) * 1000,
    ),
  );
  return { startMs, durationMs };
}

function withTimelineClip(
  object: CourseObject,
  startMs: number,
  durationMs: number,
  lane = timelineLaneForObject(object),
  sourceInDeltaMs = 0,
): CourseObject {
  const metadata: Record<string, unknown> = {
    ...studioMetadata(object),
    timelineLane: lane,
  };
  if ((object.type === "video" || object.type === "audio") && sourceInDeltaMs !== 0) {
    // A timeline delta is source time scaled by playback speed for
    // footage (issue #25); audio and speed 1 footage keep the raw delta.
    const factor =
      object.type === "video"
        ? resolveFootageObject(object as VideoObject).speed
        : 1;
    metadata.sourceInMs = Math.max(
      0,
      (typeof metadata.sourceInMs === "number" ? metadata.sourceInMs : 0) +
        sourceInDeltaMs * factor,
    );
  }
  return {
    ...object,
    timing: { ...object.timing, start: startMs / 1000, duration: durationMs / 1000 },
    extensions: { ...object.extensions, [STUDIO_EXTENSION]: metadata },
  } as CourseObject;
}

function rippleObjects(
  objects: CourseObject[],
  fromMs: number,
  toMs: number,
  sceneDurationMs: number,
  excludedId?: string,
): CourseObject[] {
  const amount = toMs - fromMs;
  const result: CourseObject[] = [];
  for (const object of objects) {
    if (object.id === excludedId) continue;
    const { startMs, durationMs } = timelineClipRange(object, sceneDurationMs);
    const endMs = startMs + durationMs;
    if (endMs <= fromMs) {
      result.push(object);
      continue;
    }
    if (startMs >= toMs) {
      result.push(withTimelineClip(object, startMs - amount, durationMs));
      continue;
    }

    const beforeMs = Math.max(0, Math.min(endMs, fromMs) - startMs);
    const afterMs = Math.max(0, endMs - Math.max(startMs, toMs));
    if (beforeMs >= MIN_CLIP_DURATION_MS) {
      result.push(withTimelineClip(object, startMs, beforeMs));
    }
    if (afterMs >= MIN_CLIP_DURATION_MS) {
      const after = withTimelineClip(
        object,
        fromMs,
        afterMs,
        timelineLaneForObject(object),
        Math.max(0, toMs - startMs),
      );
      if (beforeMs >= MIN_CLIP_DURATION_MS) {
        result.push({ ...after, id: newObjId("clip") } as CourseObject);
      } else {
        result.push(after);
      }
    }
  }
  return result;
}

export const useStudioStore = create<VideoStudioState>()((set, get) => {
  const initial = deriveProjectDurations(
    withProjectAspect(
      sanitizeProjectText(loadStored() ?? makeVideoProject("Untitled video")),
    ) as CaptionProject,
  );
  const params =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search)
      : null;
  const embedObjectId: string | null = params?.get("embed") ?? null;

  const commit = (input: CaptionProject) => {
    // Issue #619: store only supported rich-text markup, whichever
    // path produced the project (typing, import, templates, sync).
    const project = sanitizeProjectText(input);
    const state = get();
    const previous = state.project;
    if (project === previous) return;
    const derivedProject = deriveProjectDurations(project);
    persist(derivedProject);
    if (state.timelineEditOrigin) {
      set({ project: derivedProject, cloudDirty: true });
    } else {
      set((current) => ({
        project: derivedProject,
        cloudDirty: true,
        pastProjects: [...current.pastProjects, previous].slice(-HISTORY_LIMIT),
        futureProjects: [],
      }));
    }
  };

  return {
    project: initial,
    pastProjects: [],
    futureProjects: [],
    timelineEditOrigin: null,
    currentSceneId: initial.scenes[0]?.id ?? "",
    selectedObjectId: null,
    selectedObjectIds: [],
    selectedTimelineClipId: null,
    timelineSnapEnabled: true,
    tts: { voiceId: undefined, rate: 1, pitch: 1 },
    embedObjectId,
    embedContext: null,
    customCharacters: loadCustomCharacters(),
    customQuadrupeds: loadCustomQuadrupeds(),
    storageWarning: null,
    storageRevision: 0,
    accountScope: getAccountScope(),
    cloudBaseUpdatedAt:
      readProjectLibrary().find((e) => e.project.id === initial.id)?.cloudUpdatedAt ?? null,
    cloudDirty: false,
    cloudConflict: null,
    markCloudSynced: (updatedAt, saved) => {
      const project = get().project;
      if (project.id !== saved.id) return;
      void saveToLibrary(project, new Date().toISOString(), undefined, updatedAt);
      set({ cloudBaseUpdatedAt: updatedAt, cloudDirty: project !== saved, cloudConflict: null });
    },
    setCloudConflict: (cloudConflict) => set({ cloudConflict }),
    saveCustomQuadruped: (def) => {
      const next = upsertCustomQuadruped(get().customQuadrupeds, def);
      set({ customQuadrupeds: next });
      return saveCustomQuadrupeds(next);
    },
    removeCustomQuadruped: (id) => {
      const next = get().customQuadrupeds.filter((d) => d.id !== id);
      set({ customQuadrupeds: next });
      return saveCustomQuadrupeds(next);
    },
    saveCustomCharacter: (def) => {
      customCharactersMutatedSinceBoot = true;
      removedCustomCharacterIds.delete(def.id);
      const next = upsertCustomCharacter(get().customCharacters, def);
      set({ customCharacters: next });
      return saveCustomCharactersDurable(next).then((persisted) => {
        if (!persisted) {
          setStorageWarning(STORAGE_FULL_WARNING);
        }
        return persisted;
      });
    },
    removeCustomCharacter: (id) => {
      customCharactersMutatedSinceBoot = true;
      removedCustomCharacterIds.add(id);
      const next = get().customCharacters.filter((d) => d.id !== id);
      set({ customCharacters: next });
      return saveCustomCharactersDurable(next);
    },
    setEmbedContext: (context) =>
      set({
        embedContext: context,
        // The badge and legacy copy-back key off the block id too.
        embedObjectId: context ? context.blockId : get().embedObjectId,
      }),

    loadProject: (p, options) => {
      if (
        options?.expectedGeneration !== undefined &&
        options.expectedGeneration !== accountGeneration()
      ) {
        return false;
      }
      const project = deriveProjectDurations(
        withProjectAspect(sanitizeProjectText(p)) as CaptionProject,
      );
      const isOpen = options?.source === "open";
      const knownBase =
        readProjectLibrary().find((e) => e.project.id === project.id)?.cloudUpdatedAt ?? null;
      const cloudBaseUpdatedAt =
        options?.cloudUpdatedAt !== undefined
          ? options.cloudUpdatedAt
          : isOpen
            ? knownBase
            : project.id === get().project.id
              ? get().cloudBaseUpdatedAt
              : null;
      void persist(project, { cloudUpdatedAt: cloudBaseUpdatedAt });
      set({
        project,
        cloudBaseUpdatedAt,
        cloudDirty: !isOpen,
        cloudConflict: null,
        pastProjects: [],
        futureProjects: [],
        timelineEditOrigin: null,
        currentSceneId: project.scenes[0]?.id ?? "",
        selectedObjectId: null,
        selectedObjectIds: [],
        selectedTimelineClipId: null,
      });
      return true;
    },

    newProject: () => {
      const project = deriveProjectDurations(makeVideoProject("Untitled video") as CaptionProject);
      persist(project, { cloudUpdatedAt: null });
      set({
        project,
        cloudBaseUpdatedAt: null,
        cloudDirty: true,
        cloudConflict: null,
        pastProjects: [],
        futureProjects: [],
        timelineEditOrigin: null,
        currentSceneId: project.scenes[0].id,
        selectedObjectId: null,
        selectedObjectIds: [],
        selectedTimelineClipId: null,
      });
    },
    undo: () => {
      const { project, pastProjects, futureProjects, currentSceneId, selectedObjectId, selectedObjectIds, selectedTimelineClipId } = get();
      const previous = pastProjects[pastProjects.length - 1];
      if (!previous) return;
      persist(previous);
      set({ cloudDirty: true });
      const scene =
        previous.scenes.find((item) => item.id === currentSceneId) ?? previous.scenes[0];
      set({
        project: previous,
        pastProjects: pastProjects.slice(0, -1),
        futureProjects: [project, ...futureProjects],
        currentSceneId: scene.id,
        selectedObjectId: scene.objects.some((item) => item.id === selectedObjectId)
          ? selectedObjectId
          : null,
        selectedObjectIds: selectedObjectIds.filter((id) =>
          scene.objects.some((item) => item.id === id),
        ),
        selectedTimelineClipId: scene.objects.some((item) => item.id === selectedTimelineClipId)
          ? selectedTimelineClipId
          : null,
      });
    },
    redo: () => {
      const { project, pastProjects, futureProjects, currentSceneId, selectedObjectId, selectedObjectIds, selectedTimelineClipId } = get();
      const next = futureProjects[0];
      if (!next) return;
      persist(next);
      set({ cloudDirty: true });
      const scene = next.scenes.find((item) => item.id === currentSceneId) ?? next.scenes[0];
      set({
        project: next,
        pastProjects: [...pastProjects, project].slice(-HISTORY_LIMIT),
        futureProjects: futureProjects.slice(1),
        currentSceneId: scene.id,
        selectedObjectId: scene.objects.some((item) => item.id === selectedObjectId)
          ? selectedObjectId
          : null,
        selectedObjectIds: selectedObjectIds.filter((id) =>
          scene.objects.some((item) => item.id === id),
        ),
        selectedTimelineClipId: scene.objects.some((item) => item.id === selectedTimelineClipId)
          ? selectedTimelineClipId
          : null,
      });
    },
    setProjectName: (name) => commit({ ...get().project, name }),
    updateCaption: (sceneId, lineId, patch) => {
      const { project } = get();
      const scene = project.scenes.find((item) => item.id === sceneId);
      const cue = getCaptionCues(project).find(
        (item) => item.sceneId === sceneId && item.lineId === lineId,
      );
      if (!scene || !cue) return;
      const duration = Math.max(100, scene.durationMs);
      const requestedStart = Number.isFinite(patch.startMs) ? patch.startMs! : cue.startMs;
      const startMs = Math.min(duration - 100, Math.max(0, requestedStart));
      const requestedDuration = Number.isFinite(patch.durationMs)
        ? patch.durationMs!
        : cue.durationMs;
      const durationMs = Math.min(
        duration - startMs,
        Math.max(100, requestedDuration),
      );
      commit(withCaptionEdit(project, sceneId, lineId, { ...patch, startMs, durationMs }));
    },
    setCaptionStyle: (patch) =>
      commit(withCaptionStyle(get().project, patch)),
    setProjectDucking: (level) =>
      commit(withProjectDucking(get().project, level)),
    setProjectAspect: (aspect) => {
      const { project } = get();
      if (projectAspect(project) === aspect) return;
      // In-place reframe (issue #13): elements scale and clamp inside
      // the new frame, nothing is dropped; the switch is one undo step.
      commit(reframeProjectForAspect(project, aspect));
    },

    duplicateAtAspect: (aspect) => {
      const { project } = get();
      if (projectAspect(project) === aspect) return;
      // Aspect duplication (issue #62): the original stays untouched in
      // the library (and the cloud, via the sync effect); the reframed
      // clone becomes the current project under a fresh id.
      const clone = reframeProjectForAspect(
        JSON.parse(JSON.stringify(project)) as VideoProject,
        aspect,
      );
      clone.id = newObjId("vproj");
      clone.name = `${project.name} (${aspect})`;
      void saveToLibrary(project);
      get().loadProject(clone);
    },

    addScene: () => {
      const { project } = get();
      const scene = makeVideoScene(`Scene ${project.scenes.length + 1}`);
      commit({ ...project, scenes: [...project.scenes, scene] });
      set({
        currentSceneId: scene.id,
        selectedObjectId: null,
        selectedObjectIds: [],
        selectedTimelineClipId: null,
      });
    },
    duplicateScene: (id) => {
      const { project } = get();
      const index = project.scenes.findIndex((scene) => scene.id === id);
      if (index < 0) return;
      const source = project.scenes[index];
      const copiedObjects = source.objects.map(duplicateObject);
      const duplicate = {
        ...source,
        id: makeVideoScene().id,
        name: `${source.name} copy`,
        transition: "cut" as const,
        objects: copiedObjects,
      };
      // Multicam angles point at footage objects; remap them onto the
      // duplicated objects so the copy's group stays valid (#47).
      const sourceMulticam = getMulticam(source);
      if (sourceMulticam) {
        const idByOldSource = new Map(
          source.objects.map((o, i) => [o.id, copiedObjects[i]?.id ?? o.id]),
        );
        const remapped: MulticamGroup = {
          ...sourceMulticam,
          angles: sourceMulticam.angles.map((angle) => ({
            ...angle,
            sourceId: idByOldSource.get(angle.sourceId) ?? angle.sourceId,
          })),
        };
        (duplicate as SceneWithMulticam).multicam = remapped;
      }
      const scenes = [...project.scenes];
      scenes.splice(index + 1, 0, duplicate);
      commit(copyCaptionEditsForScene({ ...project, scenes }, source, duplicate));
      set({
        currentSceneId: duplicate.id,
        selectedObjectId: null,
        selectedObjectIds: [],
        selectedTimelineClipId: null,
      });
    },
    removeScene: (id) => {
      const { project, currentSceneId } = get();
      if (project.scenes.length <= 1) return;
      const removedIndex = project.scenes.findIndex((scene) => scene.id === id);
      if (removedIndex < 0) return;
      const scenes = project.scenes.filter((s) => s.id !== id);
      commit({ ...project, scenes });
      if (currentSceneId === id) {
        set({
          currentSceneId: scenes[Math.min(removedIndex, scenes.length - 1)].id,
          selectedObjectId: null,
          selectedObjectIds: [],
          selectedTimelineClipId: null,
        });
      }
    },
    renameScene: (id, name) =>
      commit(patchScene(get().project, id, (s) => ({ ...s, name }))),
    setSceneTransition: (id, t) =>
      commit(patchScene(get().project, id, (s) => ({ ...s, transition: t }))),
    setSceneBackground: (id, background) =>
      commit(
        patchScene(get().project, id, (s) => {
          const next = { ...s };
          if (background === undefined) delete next.background;
          else next.background = background;
          return next;
        }),
      ),
    setScenePresets: (id, presets) =>
      commit(
        patchScene(get().project, id, (s) => ({
          ...s,
          animations: { ...s.animations, presets: presets.map((preset) => ({ ...preset })) },
        })),
      ),
    setSceneWhiteboard: (id, whiteboard) =>
      commit(patchScene(get().project, id, (s) => withSceneWhiteboard(s, whiteboard))),
    setSceneCamera: (id, camera) =>
      commit(patchScene(get().project, id, (s) => ({ ...s, camera } as typeof s))),
    setSceneDepthScaling: (id, depthScaling) =>
      commit(patchScene(get().project, id, (s) => ({ ...s, depthScaling } as typeof s))),
    moveScene: (id, dir) => {
      const i = get().project.scenes.findIndex((scene) => scene.id === id);
      get().moveSceneTo(id, i + dir);
    },
    moveSceneTo: (id, j) => {
      const { project } = get();
      const i = project.scenes.findIndex((s) => s.id === id);
      if (i < 0 || j < 0 || j >= project.scenes.length) return;
      const scenes = [...project.scenes];
      const [moved] = scenes.splice(i, 1);
      scenes.splice(j, 0, moved);
      commit({ ...project, scenes });
    },
    selectScene: (id) =>
      set({
        currentSceneId: id,
        selectedObjectId: null,
        selectedObjectIds: [],
        selectedTimelineClipId: null,
      }),

    selectObject: (id, additive = false) => {
      if (id === null) {
        set({ selectedObjectId: null, selectedObjectIds: [] });
        return;
      }
      if (!additive) {
        set({ selectedObjectId: id, selectedObjectIds: [id] });
        return;
      }
      const selectedObjectIds = get().selectedObjectIds.includes(id)
        ? get().selectedObjectIds.filter((selectedId) => selectedId !== id)
        : [...get().selectedObjectIds, id];
      set({
        selectedObjectId: selectedObjectIds.at(-1) ?? null,
        selectedObjectIds,
      });
    },
    addObject: (obj) => {
      const { project, currentSceneId } = get();
      commit(
        patchScene(project, currentSceneId, (s) => ({
          ...s,
          objects: [...s.objects, staggerAddedText(obj, s.objects)],
        })),
      );
      set({ selectedObjectId: obj.id, selectedObjectIds: [obj.id] });
    },
    insertObjectGroup: (objects) => {
      if (objects.length === 0) return;
      const { project, currentSceneId } = get();
      const copies = objects.map(duplicateObject);
      commit(
        patchScene(project, currentSceneId, (scene) => ({
          ...scene,
          objects: [...scene.objects, ...copies],
        })),
      );
      set({
        selectedObjectId: copies.at(-1)?.id ?? null,
        selectedObjectIds: copies.map((object) => object.id),
      });
    },
    replaceObjectGroup: (oldIds, objects) => {
      const { project, currentSceneId } = get();
      const oldSet = new Set(oldIds);
      commit(
        patchScene(project, currentSceneId, (scene) => {
          const firstIndex = scene.objects.findIndex((object) => oldSet.has(object.id));
          const kept = scene.objects.filter((object) => !oldSet.has(object.id));
          const insertAt = firstIndex < 0 ? kept.length : Math.min(firstIndex, kept.length);
          return {
            ...scene,
            objects: [...kept.slice(0, insertAt), ...objects, ...kept.slice(insertAt)],
          };
        }),
      );
    },
    updateObject: (id, patch) => {
      const { project, currentSceneId } = get();
      commit(
        patchObject(project, currentSceneId, id, (o) => ({ ...o, ...patch }) as CourseObject),
      );
    },
    setObjectPresets: (id, presets) => {
      const { project, currentSceneId } = get();
      commit(
        patchObject(project, currentSceneId, id, (o) => ({
          ...o,
          animations: {
            ...o.animations,
            presets: presets.map((preset) => ({ ...preset })),
          },
        }) as CourseObject),
      );
    },
    setObjectDrawOn: (id, treatment) => {
      const { project, currentSceneId } = get();
      commit(patchObject(project, currentSceneId, id, (o) => withDrawOn(o, treatment)));
    },
    removeObject: (id) => {
      const { project, currentSceneId } = get();
      commit(
        patchScene(project, currentSceneId, (s) => ({
          ...s,
          objects: s.objects.filter((o) => o.id !== id),
        })),
      );
      const selectedObjectIds = get().selectedObjectIds.filter((selectedId) => selectedId !== id);
      if (get().selectedObjectId === id || selectedObjectIds.length !== get().selectedObjectIds.length) {
        set({
          selectedObjectId: selectedObjectIds.at(-1) ?? null,
          selectedObjectIds,
        });
      }
    },
    moveObject: (id, dir) => {
      const { project, currentSceneId } = get();
      const scene = project.scenes.find((s) => s.id === currentSceneId);
      if (!scene) return;
      const i = scene.objects.findIndex((o) => o.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= scene.objects.length) return;
      const objects = [...scene.objects];
      [objects[i], objects[j]] = [objects[j], objects[i]];
      commit(patchScene(project, currentSceneId, (s) => ({ ...s, objects })));
    },
    selectTimelineClip: (id) => set({ selectedTimelineClipId: id }),
    beginTimelineEdit: () => {
      if (!get().timelineEditOrigin) set({ timelineEditOrigin: get().project });
    },
    endTimelineEdit: () => {
      const { project, timelineEditOrigin } = get();
      if (!timelineEditOrigin) return;
      set((state) => ({
        pastProjects:
          project === timelineEditOrigin
            ? state.pastProjects
            : [...state.pastProjects, timelineEditOrigin].slice(-HISTORY_LIMIT),
        futureProjects: project === timelineEditOrigin ? state.futureProjects : [],
        timelineEditOrigin: null,
      }));
    },
    toggleTimelineSnap: () => set((state) => ({ timelineSnapEnabled: !state.timelineSnapEnabled })),
    updateTimelineClip: (id, patch, recordHistory = true) => {
      const { project, currentSceneId, timelineEditOrigin } = get();
      const scene = project.scenes.find((s) => s.id === currentSceneId);
      const object = scene?.objects.find((item) => item.id === id);
      if (!scene || !object) return;
      const sceneDurationMs =
        timelineEditOrigin?.scenes.find((item) => item.id === currentSceneId)?.durationMs ??
        scene.durationMs;
      const current = timelineClipRange(object, sceneDurationMs);
      const startMs = Math.min(
        sceneDurationMs - MIN_CLIP_DURATION_MS,
        Math.max(0, patch.startMs ?? current.startMs),
      );
      const durationMs = Math.min(
        sceneDurationMs - startMs,
        Math.max(MIN_CLIP_DURATION_MS, patch.durationMs ?? current.durationMs),
      );
      const next = patchScene(project, currentSceneId, (currentScene) => ({
        ...currentScene,
        objects: currentScene.objects.map((item) => {
          if (item.id !== id) return item;
          const clipped = withTimelineClip(
            item,
            startMs,
            durationMs,
            patch.lane ?? timelineLaneForObject(item),
            patch.trimEdge === "start" ? startMs - current.startMs : 0,
          );
          // Dragging a footage clip's end edge re-trims its source out
          // point (issue #25), so the stored trim and the timeline
          // duration stay in agreement at the clip's speed.
          if (
            item.type === "video" &&
            patch.durationMs !== undefined &&
            patch.trimEdge !== "start"
          ) {
            const resolved = resolveFootageObject(item as VideoObject);
            return withFootageClipMetadata(clipped as VideoObject, {
              sourceInMs: resolved.sourceInMs,
              sourceOutMs: Math.max(
                resolved.sourceInMs + 1,
                resolved.sourceInMs +
                  Math.max(
                    MIN_CLIP_DURATION_MS,
                    durationMs - (resolved.freeze?.durationMs ?? 0),
                  ) *
                    resolved.speed,
              ),
            }) as CourseObject;
          }
          return clipped;
        }),
      }));
      if (!recordHistory && !get().timelineEditOrigin) get().beginTimelineEdit();
      commit(next);
    },
    splitTimelineClip: (id, atMs) => {
      const { project, currentSceneId } = get();
      const scene = project.scenes.find((s) => s.id === currentSceneId);
      const object = scene?.objects.find((item) => item.id === id);
      if (!scene || !object) return;
      const { startMs, durationMs } = timelineClipRange(object, scene.durationMs);
      const endMs = startMs + durationMs;
      if (atMs - startMs < MIN_CLIP_DURATION_MS || endMs - atMs < MIN_CLIP_DURATION_MS) return;
      const left = withTimelineClip(object, startMs, atMs - startMs);
      const right = withTimelineClip(
        { ...object, id: newObjId("clip") } as CourseObject,
        atMs,
        endMs - atMs,
        timelineLaneForObject(object),
        atMs - startMs,
      );
      commit(
        patchScene(project, currentSceneId, (currentScene) => ({
          ...currentScene,
          objects: currentScene.objects.flatMap((item) =>
            item.id === id ? [left, right] : [item],
          ),
        })),
      );
      set({ selectedTimelineClipId: right.id });
    },
    splitTimelineAt: (atMs) => {
      const state = get();
      const scene = state.project.scenes.find((s) => s.id === state.currentSceneId);
      if (!scene) return;
      const selected = scene.objects.find((object) => object.id === state.selectedTimelineClipId);
      const range = selected ? timelineClipRange(selected, scene.durationMs) : null;
      const clip =
        selected && range && atMs > range.startMs && atMs < range.startMs + range.durationMs
          ? selected
          : scene.objects.find((object) => {
              const objectRange = timelineClipRange(object, scene.durationMs);
              return atMs > objectRange.startMs && atMs < objectRange.startMs + objectRange.durationMs;
            });
      if (clip) get().splitTimelineClip(clip.id, atMs);
    },
    rippleDeleteTimelineClip: (id) => {
      const { project, currentSceneId } = get();
      const scene = project.scenes.find((s) => s.id === currentSceneId);
      const clip = scene?.objects.find((object) => object.id === id);
      if (!scene || !clip) return;
      const { startMs, durationMs } = timelineClipRange(clip, scene.durationMs);
      const endMs = startMs + durationMs;
      commit(
        patchScene(project, currentSceneId, (currentScene) => ({
          ...currentScene,
          objects: rippleObjects(
            currentScene.objects,
            startMs,
            endMs,
            scene.durationMs,
            id,
          ),
          durationMs: Math.max(500, currentScene.durationMs - durationMs),
        })),
      );
      set({ selectedTimelineClipId: null });
    },
    rippleDeleteGapAt: (atMs) => {
      const { project, currentSceneId } = get();
      const scene = project.scenes.find((s) => s.id === currentSceneId);
      if (!scene) return;
      const ranges = scene.objects
        .map((object) => {
          const range = timelineClipRange(object, scene.durationMs);
          return { startMs: range.startMs, endMs: range.startMs + range.durationMs };
        })
        .sort((a, b) => a.startMs - b.startMs);
      let endMs = 0;
      for (const range of ranges) {
        if (range.startMs > endMs && atMs >= endMs && atMs <= range.startMs) {
          commit(
            patchScene(project, currentSceneId, (currentScene) => ({
              ...currentScene,
              objects: rippleObjects(
                currentScene.objects,
                endMs,
                range.startMs,
                scene.durationMs,
              ),
              durationMs: Math.max(500, currentScene.durationMs - (range.startMs - endMs)),
            })),
          );
          return;
        }
        endMs = Math.max(endMs, range.endMs);
      }
      if (endMs < scene.durationMs && atMs >= endMs) {
        commit(
          patchScene(project, currentSceneId, (currentScene) => ({
            ...currentScene,
            objects: rippleObjects(
              currentScene.objects,
              endMs,
              scene.durationMs,
              scene.durationMs,
            ),
            durationMs: Math.max(500, currentScene.durationMs - (scene.durationMs - endMs)),
          })),
        );
      }
    },
    setObjectColorCorrection: (id, correction) => {
      const { project, currentSceneId } = get();
      commit(
        patchObject(project, currentSceneId, id, (object) =>
          withObjectColorCorrection(object, correction),
        ),
      );
    },
    updateAudioMetadata: (id, patch) => {
      const { project, currentSceneId } = get();
      commit(
        patchObject(project, currentSceneId, id, (object) =>
          object.type === "audio"
            ? withAudioClipMetadata(object as AudioObject, patch)
            : object,
        ),
      );
    },
    setCleanVoiceOnAllClips: (settings) => {
      const { project, currentSceneId } = get();
      const scene = project.scenes.find((item) => item.id === currentSceneId);
      if (!scene) return;
      commit(
        patchScene(project, currentSceneId, (currentScene) => ({
          ...currentScene,
          objects: withCleanVoiceOnAllAudioClips(currentScene.objects, settings),
        })),
      );
    },
    applyVoiceoverTake: (obj, lineRetimes) => {
      const { project, currentSceneId } = get();
      commit(
        patchScene(project, currentSceneId, (scene) => {
          // One chosen take per scene: a new choice replaces the old clip.
          const withoutOld = scene.objects.filter((o) => !isVoiceoverClip(o));
          const retimed = withoutOld.map((o) => {
            const c = asCharacter(o);
            if (!c?.speech) return o;
            const patches = lineRetimes.filter((p) => p.characterId === c.id);
            if (patches.length === 0) return o;
            return {
              ...c,
              speech: c.speech.map((line) => {
                const patch = patches.find((p) => p.lineId === line.id);
                return patch
                  ? { ...line, start: patch.start, duration: patch.duration }
                  : line;
              }),
            };
          });
          return { ...scene, objects: [...retimed, obj] };
        }),
      );
      set({ selectedObjectId: obj.id, selectedObjectIds: [obj.id] });
    },
    clearSceneVoiceover: () => {
      const { project, currentSceneId } = get();
      const scene = project.scenes.find((s) => s.id === currentSceneId);
      if (!scene?.objects.some((o) => isVoiceoverClip(o))) return;
      commit(
        patchScene(project, currentSceneId, (s) => ({
          ...s,
          objects: s.objects.filter((o) => !isVoiceoverClip(o)),
        })),
      );
    },
    updateFootageMetadata: (id, patch) => {
      const { project, currentSceneId } = get();
      commit(
        patchObject(project, currentSceneId, id, (object) => {
          if (object.type !== "video") return object;
          const video = object as VideoObject;
          // Materialize the current trim first, so changing speed,
          // freeze, volume, crop, or layout never moves the out point
          // the user already sees on the timeline.
          const current = resolveFootageObject(video);
          const materialized = withFootageClipMetadata(video, {
            sourceInMs: current.sourceInMs,
            sourceOutMs: current.sourceOutMs,
          });
          const updated = withFootageClipMetadata(materialized, patch);
          const resolved = resolveFootageObject(updated);
          const next: VideoObject = {
            ...updated,
            timing: {
              ...updated.timing,
              start: updated.timing?.start ?? 0,
              duration: resolved.timelineDurationMs / 1000,
            },
          };
          if (patch.pipLayout) {
            next.position = {
              ...next.position,
              ...pipLayoutRect(patch.pipLayout, FOOTAGE_STAGE_W, FOOTAGE_STAGE_H),
            };
          }
          return next as CourseObject;
        }),
      );
    },
    updateBackgroundRemoval: (id, setting) => {
      const { project, currentSceneId } = get();
      commit(
        patchObject(project, currentSceneId, id, (object) => {
          if (object.type !== "video") return object;
          return withBackgroundRemoval(object as VideoObject, setting) as CourseObject;
        }),
      );
    },
    setObjectTranscript: (id, transcript) => {
      const { project, currentSceneId } = get();
      commit(
        patchObject(project, currentSceneId, id, (object) =>
          withObjectTranscript(object, transcript),
        ),
      );
    },
    addAudioVolumeKeyframe: (id, timeMs, decibels) => {
      const { project, currentSceneId } = get();
      const scene = project.scenes.find((item) => item.id === currentSceneId);
      if (!scene) return;
      commit(
        patchObject(project, currentSceneId, id, (object) => {
          if (object.type !== "audio") return object;
          const durationMs = (object.timing?.duration ?? scene.durationMs / 1000) * 1000;
          return addAudioVolumeKeyframe(
            object as AudioObject,
            timeMs,
            decibels,
            durationMs,
          );
        }),
      );
    },
    rippleDeleteAudioRegion: (startMs, endMs) => {
      const { project, currentSceneId } = get();
      const scene = project.scenes.find((item) => item.id === currentSceneId);
      if (!scene) return;
      const start = Math.max(0, Math.min(startMs, endMs));
      const end = Math.min(scene.durationMs, Math.max(startMs, endMs));
      const removedDuration = Math.max(0, end - start);
      commit(
        patchScene(project, currentSceneId, (current) => ({
          ...current,
          durationMs: Math.max(500, current.durationMs - removedDuration),
          objects: rippleDeleteRegion(
            current.objects,
            startMs,
            endMs,
            scene.durationMs,
          ),
        })),
      );
    },
    // Text based rough cut (#45): each deletion maps a transcript word
    // range to a ripple cut and commits once, so it is a single step
    // on the shared undo stack. A clip without a ready transcript, or
    // a range with nothing visible to cut, no-ops with no undo entry.
    deleteTranscriptWords: (clipId, wordStartIndex, wordEndIndex) => {
      const { project, currentSceneId } = get();
      const scene = project.scenes.find((item) => item.id === currentSceneId);
      if (!scene) return;
      const result = applyTranscriptWordDeletion(
        scene.objects,
        clipId,
        wordStartIndex,
        wordEndIndex,
        scene.durationMs,
      );
      if (!result) return;
      commit(
        patchScene(project, currentSceneId, (current) => ({
          ...current,
          durationMs: Math.max(500, current.durationMs - result.removedMs),
          objects: result.objects,
        })),
      );
    },
    deleteTranscriptSentence: (clipId, sentenceIndex) => {
      const { project, currentSceneId } = get();
      const scene = project.scenes.find((item) => item.id === currentSceneId);
      if (!scene) return;
      const result = applyTranscriptSentenceDeletion(
        scene.objects,
        clipId,
        sentenceIndex,
        scene.durationMs,
      );
      if (!result) return;
      commit(
        patchScene(project, currentSceneId, (current) => ({
          ...current,
          durationMs: Math.max(500, current.durationMs - result.removedMs),
          objects: result.objects,
        })),
      );
    },

    tightenAudioSilence: (id, options) => {
      const { project, currentSceneId } = get();
      const scene = project.scenes.find((item) => item.id === currentSceneId);
      const clip = scene?.objects.find(
        (object): object is AudioObject => object.type === "audio" && object.id === id,
      );
      if (!scene || !clip) return;
      const { plan } = analyzeClipSilence(clip, scene.durationMs, options);
      if (plan.totalRemovedMs <= 0) return;
      commit(
        patchScene(project, currentSceneId, (current) => ({
          ...current,
          durationMs: Math.max(500, current.durationMs - plan.totalRemovedMs),
          objects: tightenClipSilence(current.objects, id, plan, scene.durationMs),
        })),
      );
    },

    addCueMarker: (type, atMs) => {
      const { project, currentSceneId } = get();
      const scene = project.scenes.find((s) => s.id === currentSceneId);
      const marker = makeCueMarker(type, clampMarkerMs(atMs, scene?.durationMs ?? 0));
      if (scene) {
        commit(
          patchScene(project, currentSceneId, (s) =>
            withSceneCueMarkers(s, [...sceneCueMarkers(s), marker]),
          ),
        );
      }
      return marker;
    },
    updateCueMarker: (id, patch) => {
      const { project, currentSceneId } = get();
      const scene = project.scenes.find((s) => s.id === currentSceneId);
      if (!scene) return;
      const markers = sceneCueMarkers(scene).map((marker) =>
        marker.id === id
          ? {
              ...marker,
              ...patch,
              id: marker.id,
              atMs: clampMarkerMs(patch.atMs ?? marker.atMs, scene.durationMs),
            }
          : marker,
      );
      commit(
        patchScene(project, currentSceneId, (s) => withSceneCueMarkers(s, markers)),
      );
    },
    removeCueMarker: (id) => {
      const { project, currentSceneId } = get();
      commit(
        patchScene(project, currentSceneId, (s) =>
          withSceneCueMarkers(
            s,
            sceneCueMarkers(s).filter((marker) => marker.id !== id),
          ),
        ),
      );
    },

    setupMulticam: (objectIds) => {
      const { project, currentSceneId } = get();
      const scene = project.scenes.find((s) => s.id === currentSceneId);
      if (!scene) return;
      const objects = objectIds
        .map((id) => scene.objects.find((o) => o.id === id))
        .filter((o): o is CourseObject => Boolean(o && o.type === "video"));
      // The wizard works on at least two angles; the schema factory
      // enforces the three angle cap.
      if (objects.length < 2) return;
      const group = buildMulticamGroup(objects, scene.durationMs);
      if (!group) return;
      commit(patchScene(project, currentSceneId, (s) => withMulticam(s, group)));
    },
    setMulticamGroup: (group) => {
      const { project, currentSceneId } = get();
      commit(patchScene(project, currentSceneId, (s) => withMulticam(s, group)));
    },
    switchMulticamAngle: (atMs, angleId) => {
      const { project, currentSceneId } = get();
      const scene = project.scenes.find((s) => s.id === currentSceneId);
      const group = scene ? getMulticam(scene) : undefined;
      if (!scene || !group) return;
      const next = switchMulticamAngle(group, atMs, angleId, newObjId("mcseg"));
      if (next === group) return;
      commit(patchScene(project, currentSceneId, (s) => withMulticam(s, next)));
    },
    nudgeMulticamAngle: (angleId, deltaMs) => {
      const { project, currentSceneId } = get();
      const scene = project.scenes.find((s) => s.id === currentSceneId);
      const group = scene ? getMulticam(scene) : undefined;
      if (!scene || !group) return;
      const next = nudgeMulticamAngle(group, angleId, deltaMs);
      if (next === group) return;
      commit(patchScene(project, currentSceneId, (s) => withMulticam(s, next)));
    },
    clearMulticam: () => {
      const { project, currentSceneId } = get();
      const scene = project.scenes.find((s) => s.id === currentSceneId);
      if (!scene || !getMulticam(scene)) return;
      commit(patchScene(project, currentSceneId, (s) => withMulticam(s, null)));
    },

    setCharAnimation: (id, a) => {
      const { project, currentSceneId } = get();
      commit(
        patchObject(project, currentSceneId, id, (o) => {
          const c = asCharacter(o);
          return c ? { ...c, characterAnimation: a } : o;
        }),
      );
    },
    setAnimalExpression: (id, expression) => {
      const { project, currentSceneId } = get();
      commit(
        patchObject(project, currentSceneId, id, (o) => {
          const c = asCharacter(o);
          return c ? withAnimalExpression(c, expression) : o;
        }),
      );
    },
    setCharFacing: (id, f) => {
      const { project, currentSceneId } = get();
      commit(
        patchObject(project, currentSceneId, id, (o) => {
          const c = asCharacter(o);
          return c ? { ...c, facing: f } : o;
        }),
      );
    },
    applyInteraction: (initiatorId, name, orientationId) => {
      const { project, currentSceneId } = get();
      const scene = project.scenes.find((s) => s.id === currentSceneId);
      if (!scene) return;
      const initiator = scene.objects.find((o) => o.id === initiatorId);
      if (!initiator || initiator.type !== "character") return;
      // Partner: the nearest other character in the scene, by stage x.
      const ix = initiator.position?.x ?? 0;
      const partner = scene.objects
        .filter((o) => o.type === "character" && o.id !== initiatorId)
        .sort(
          (a, b) =>
            Math.abs((a.position?.x ?? 0) - ix) -
            Math.abs((b.position?.x ?? 0) - ix),
        )[0];
      if (!partner) return;
      const pos = initiator.position ?? {};
      const plan = planInteraction(
        name,
        orientationId,
        { x: pos.x ?? 0, y: pos.y ?? 0, facing: initiator.facing ?? "right" },
        (pos.w ?? 140) / 200,
      );
      commit(
        patchScene(project, currentSceneId, (s) => ({
          ...s,
          objects: s.objects.map((o) => {
            if (o.id === initiatorId) {
              const c = asCharacter(o);
              return c
                ? {
                    ...c,
                    // Plan actions are always interaction role actions,
                    // which the core animation name union carries.
                    characterAnimation: plan.initiator.action as CharacterAnimationName,
                    facing: plan.initiator.facing,
                  }
                : o;
            }
            if (o.id === partner.id) {
              const c = asCharacter(o);
              return c
                ? {
                    ...c,
                    characterAnimation: plan.partner.action as CharacterAnimationName,
                    facing: plan.partner.facing,
                    position: {
                      ...c.position,
                      x: plan.partner.placement.x,
                      y: plan.partner.placement.y,
                    },
                  }
                : o;
            }
            return o;
          }),
        })),
      );
      set({
        selectedObjectId: partner.id,
        selectedObjectIds: [initiatorId, partner.id],
      });
    },
    setCharColors: (id, c) => {
      const { project, currentSceneId } = get();
      commit(
        patchObject(project, currentSceneId, id, (o) => {
          const ch = asCharacter(o);
          return ch ? { ...ch, colors: { ...(ch.colors ?? {}), ...c } } : o;
        }),
      );
    },
    addWaypoint: (id, w) => {
      const { project, currentSceneId } = get();
      commit(
        patchObject(project, currentSceneId, id, (o) => {
          const c = asCharacter(o);
          return c ? { ...c, path: [...(c.path ?? []), { ...w }] } : o;
        }),
      );
    },
    updateWaypoint: (id, idx, patch) => {
      const { project, currentSceneId } = get();
      commit(
        patchObject(project, currentSceneId, id, (o) => {
          const c = asCharacter(o);
          if (!c?.path?.[idx]) return o;
          const path = c.path.map((wp, i) => (i === idx ? { ...wp, ...patch } : wp));
          return { ...c, path };
        }),
      );
    },
    removeWaypoint: (id, idx) => {
      const { project, currentSceneId } = get();
      commit(
        patchObject(project, currentSceneId, id, (o) => {
          const c = asCharacter(o);
          if (!c?.path) return o;
          const path = c.path.filter((_, i) => i !== idx);
          const next = { ...c } as CharacterObject;
          if (path.length === 0) delete next.path;
          else next.path = path;
          return next;
        }),
      );
    },
    addSpeech: (id, s) => {
      const { project, currentSceneId } = get();
      commit(
        patchObject(project, currentSceneId, id, (o) => {
          const c = asCharacter(o);
          return c ? { ...c, speech: [...(c.speech ?? []), { ...s }] } : o;
        }),
      );
    },
    setCharacterVoice: (id, voiceId) => {
      const { project, currentSceneId } = get();
      commit(
        patchObject(project, currentSceneId, id, (object) => {
          if (object.type !== "character") return object;
          const meta = { ...studioMetadata(object) };
          if (voiceId === undefined) delete meta.voiceId;
          else meta.voiceId = voiceId;
          return {
            ...object,
            extensions: { ...object.extensions, [STUDIO_EXTENSION]: meta },
          } as CourseObject;
        }),
      );
    },
    updateSpeech: (id, lineId, patch) => {
      const { project, currentSceneId } = get();
      commit(
        patchObject(project, currentSceneId, id, (o) => {
          const c = asCharacter(o);
          if (!c?.speech) return o;
          return {
            ...c,
            speech: c.speech.map((s) => (s.id === lineId ? { ...s, ...patch } : s)),
          };
        }),
      );
    },
    removeSpeech: (id, lineId) => {
      const { project, currentSceneId } = get();
      commit(
        patchObject(project, currentSceneId, id, (o) => {
          const c = asCharacter(o);
          if (!c?.speech) return o;
          const speech = c.speech.filter((s) => s.id !== lineId);
          const next = { ...c } as CharacterObject;
          if (speech.length === 0) delete next.speech;
          else next.speech = speech;
          return next;
        }),
      );
    },

    setTts: (patch) => set((s) => ({ tts: { ...s.tts, ...patch } })),
  };
});

/** Currently selected scene + object (convenience selector). */
export function useCurrentScene(): VideoScene | undefined {
  const project = useStudioStore((s) => s.project);
  const currentSceneId = useStudioStore((s) => s.currentSceneId);
  return project.scenes.find((s) => s.id === currentSceneId);
}

export function useSelectedObject(): CourseObject | null {
  const scene = useCurrentScene();
  const selectedObjectId = useStudioStore((s) => s.selectedObjectId);
  return scene?.objects.find((o) => o.id === selectedObjectId) ?? null;
}

/**
 * Switch browser persistence to a verified account, or back to the
 * guest scope on sign-out (Studio #618). Clears every account-bound
 * in-memory record, cancels pending write completions from the
 * previous account, and loads only the new scope's own stored work.
 * Guest work is never carried into an account here; that move is the
 * explicit claim in accountScope.ts. Returns true when scope changed.
 */
export function switchAccountScope(userId: string | null | undefined): boolean {
  if (!setAccountScope(userId)) return false;
  persistSeq += 1;
  idbProjectLibrary = null;
  hydratedStoredProject = false;
  projectMutatedSinceBoot = false;
  customCharactersMutatedSinceBoot = false;
  removedCustomCharacterIds.clear();
  hydrateInFlight = null;
  hydratedOnce = false;
  const stored = loadStored();
  const project = deriveProjectDurations(
    withProjectAspect(stored ?? makeVideoProject("Untitled video")) as CaptionProject,
  );
  useStudioStore.setState({
    project,
    pastProjects: [],
    futureProjects: [],
    timelineEditOrigin: null,
    currentSceneId: project.scenes[0]?.id ?? "",
    selectedObjectId: null,
    selectedObjectIds: [],
    selectedTimelineClipId: null,
    embedContext: null,
    customCharacters: loadCustomCharacters(),
    customQuadrupeds: loadCustomQuadrupeds(),
    storageWarning: null,
    accountScope: getAccountScope(),
    cloudBaseUpdatedAt:
      readProjectLibrary().find((e) => e.project.id === project.id)?.cloudUpdatedAt ?? null,
    cloudDirty: false,
    cloudConflict: null,
  });
  void hydrateDurableStorage({ force: true });
  return true;
}

const DURABLE_CLAIM_BASES = [
  STORAGE_KEY,
  LIBRARY_KEY,
  "finch-studio.user-characters",
  "finch-studio.snapshots",
] as const;

/** Check only guest records eligible for explicit transfer. */
export async function hasGuestDurableWork(): Promise<boolean> {
  if (!durableKvAvailable()) return false;
  for (const base of DURABLE_CLAIM_BASES) {
    if ((await idbGet(scopedKey(base, GUEST_SCOPE))) !== undefined) return true;
  }
  return false;
}

/**
 * Explicit claim, durable half (Studio #618): move guest-scoped
 * IndexedDB records into the account scope.
 * List records merge by id; single records land only when the
 * account has none. Sources are removed only after a landed move.
 */
export async function claimDurableBrowserWork(userId: string): Promise<number> {
  if (!durableKvAvailable() || !userId || userId === "local-user") return 0;
  const target = scopeForUserId(userId);
  if (target !== getAccountScope()) return 0;
  // Studio #626: an account switch mid-claim aborts the move. Records
  // already landed stay in the starting account's own scope; unlanded
  // guest sources stay in place so a later claim by that account can
  // retry, and nothing is ever landed or removed on behalf of an
  // account that is no longer active.
  const startedGeneration = accountGeneration();
  let moved = 0;
  for (const base of DURABLE_CLAIM_BASES) {
    for (const source of [scopedKey(base, GUEST_SCOPE)]) {
      if (accountGeneration() !== startedGeneration) return moved;
      const raw = await idbGet<unknown>(source);
      if (raw === undefined) continue;
      const dest = scopedKey(base, target);
      const existing = await idbGet<unknown>(dest);
      if (accountGeneration() !== startedGeneration) return moved;
      if (Array.isArray(raw)) {
        const existingList = Array.isArray(existing) ? existing : [];
        const seen = new Set<string>();
        const merged: unknown[] = [];
        for (const item of [...existingList, ...raw]) {
          const id =
            item && typeof item === "object"
              ? String(
                  (item as { id?: unknown }).id ??
                    (item as { project?: { id?: unknown } }).project?.id ??
                    "",
                )
              : "";
          if (id && seen.has(id)) continue;
          if (id) seen.add(id);
          merged.push(item);
        }
        if (await idbPut(dest, merged)) {
          await idbDelete(source);
          moved += 1;
        }
      } else if (existing === undefined) {
        if (await idbPut(dest, raw)) {
          await idbDelete(source);
          moved += 1;
        }
      }
    }
  }
  return moved;
}
