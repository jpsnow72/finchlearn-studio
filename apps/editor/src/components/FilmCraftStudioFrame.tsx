/**
 * FilmCraftStudioFrame (issues #526 and #527): the FilmCraft studio-next
 * workspace as a parallel surface. Screen 3 + Screen 3 copy (node 20-2)
 * and Screen 6 FilmCraft Advanced Editor (node 19-2) of the approved
 * Figma (FinchLearn-Studio file, page "Studio-Next (FilmCraft NLE)").
 *
 * Simple and Advanced views share ONE live NleState, ONE unlimited undo
 * history, and ONE shared media library with no export, download, or
 * conversion step between them. Save and export write the dual-artifact
 * layout (delivery.*, source.*, captions.vtt, metadata.json) to the
 * shared library through the injected writer port.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MediaAsset } from "@finch-studio/media";
import type { VideoProject } from "@finch-studio/core";
import { buildFinishPayload, deliverFinish, type EmbedContext } from "../embed";
import { FinchMediaSourceRail } from "./FinchMediaSourceRail";
import {
  CraftHostIframeViewport,
  insertForAsset,
  type CraftHostBridgeStatus,
} from "./CraftHostIframeViewport";
import { InspectorPanel, PreviewStage, TimelineArea } from "./NlePanels";
import { SimpleAdvancedModeSwitch } from "./SimpleAdvancedModeSwitch";
import { FilmCraftAdvancedEditor } from "./FilmCraftAdvancedEditor";
import { ShareReviewEntry } from "./ShareReviewEntry";
import { RecordPanel } from "./RecordPanel";
import { NleContextMenu, type NleContextMenuState } from "./NleContextMenu";
import { FilmCraftTourOverlay } from "../studio-next/tour/FilmCraftTourOverlay";
import { startTour } from "../studio-next/tour/controller";
import { StudioNextCustomRiggingPanel } from "./StudioNextCustomRiggingPanel";
import type { DemoManipulationOverlay } from "./FilmCraftAdvancedTimeline";
import { isCustomRiggingEnabled } from "../studio-next/customRigging";
import {
  FILMCRAFT_FEATURE_FLAG_KEYS,
  isStudioNextFeatureEnabled,
  type StudioNextFlagOverrides,
} from "../studio-next/featureFlags";
import { asrConfigFromEnv, type AsrServiceConfig } from "../transcription";
import {
  applyTranscriptCuesToNleState,
  attachTranscriptToExtension,
  createFinchAsrTranscriber,
  fetchAssetMediaBytes,
  resolveClipContentHash,
  transcribeFilmCraftClip,
  type ClipTranscriptionUiState,
} from "../studio-next/transcriptBridge";
import {
  DEFAULT_FILMCRAFT_FRAME_BASE,
  type FilmCraftBridge,
} from "../studio-next/filmcraftHost";
import {
  listSharedLibrary,
  type SharedLibraryIndexClient,
  type SharedLibrarySource,
} from "../studio-next/sharedLibrary";
import {
  addCaptionCueAt,
  addClip,
  captionsToVtt,
  clampPlayheadMs,
  clipFromAsset,
  deleteClipSimple,
  duplicateClipSimple,
  emptyNleState,
  moveClip,
  sequenceDurationMs,
  setClipVolume,
  splitClipAt,
  toggleMuteClipSimple,
  trackEndMs,
  trimClip,
  type NleState,
} from "../studio-next/nleState";
import {
  DEMO_ADVANCED_ASSETS,
  commitNleHistory,
  createDemoAdvancedState,
  createNleHistory,
  getActiveClips,
  hasAdvancedEdits,
  historyStepCount,
  redoNleHistory,
  replaceNlePresent,
  serializeNleProject,
  undoNleHistory,
  type NleHistoryState,
} from "../studio-next/nleAdvanced";
import {
  buildProducedAssetMetadata,
  classifySavedFile,
  writeDualArtifacts,
  type DualArtifactWriter,
} from "../studio-next/dualArtifacts";
import {
  buildFilmCraftStandalonePackage,
  type StandaloneExportFormat,
} from "../studio-next/standaloneExport";
import {
  dimensionsForAspect,
  readBlobBytes,
  renderNleSceneFramesPng,
  renderNleTimelineToMp4,
  validateMp4Bytes,
} from "../studio-next/nleVideoExport";
import {
  loadStudioNextProject,
  loadStudioNextProjectDurable,
  probeLocalMediaFile,
  rehydrateLocalAssetUrls,
  saveStudioNextProject,
  saveStudioNextProjectDurable,
  serializeStudioNextProject,
  storeLocalMediaBlob,
} from "../studio-next/projectPersistence";

export interface FilmCraftStudioFrameProps {
  /** Shared library index client (server-true list and upload). */
  libraryClient?: SharedLibraryIndexClient | null;
  /** Local library items used as the honest fallback listing. */
  localLibraryItems?: MediaAsset[];
  /** Dual-artifact writer bound to the media Worker upload path. */
  artifactWriter?: DualArtifactWriter | null;
  /** Optional MP4 renderer seam (defaults to real WebCodecs/H.264 renderer). */
  renderMp4?: ((nle: NleState, assets: readonly MediaAsset[]) => Promise<Blob>) | null;
  /** Optional localStorage persistence key for live /studio-next sessions.
   * Callers pass an account-scoped key (Studio #618). */
  persistKey?: string | null;
  /** Quarantined pre-#618 Advanced project key, claimable explicitly. */
  legacyPersistKey?: string | null;
  ownerId?: string;
  frameBase?: string;
  hostOrigin?: string;
  /** Optional starting editor mode (defaults to Simple; reads ?mode=advanced). */
  initialMode?: "simple" | "advanced";
  /** Optional pre-seeded shared NLE state. */
  initialState?: NleState;
  /** Optional existing course video/media asset to seed Simple mode (#567). */
  initialAsset?: MediaAsset | null;
  /** Explicit theme override (defaults to dark, or ?theme=light). */
  theme?: "dark" | "light";
  /** Optional timeline manipulation showcase overlay for visual verification. */
  demoOverlay?: DemoManipulationOverlay | null;
  /** Fired when an export lands in the shared library, so the host
   * can refresh its library views without a reload. */
  onExported?: ((assetId: string) => void) | undefined;
  /** Fired when a browser MP4 or standalone download is triggered. */
  onMp4Downloaded?: ((blob: Blob, fileName: string) => void) | undefined;
  /** Admin switch: filmcraft-recording (default on). */
  recordingEnabled?: boolean;
  /** Signed embed context from FinchLearn (issue #542). */
  embedContext?: EmbedContext | null;
  /** Admin switch: filmcraft-embed (default on). */
  embedEnabled?: boolean;
  /** Admin switch: filmcraft-standalone-export (default on, issue #537). */
  standaloneExportEnabled?: boolean;
  /** Admin feature-flag overrides for studio-next parity features. */
  featureFlags?: StudioNextFlagOverrides;
  /** Optional finch-asr service config override (defaults to asrConfigFromEnv()). */
  asrConfig?: AsrServiceConfig | null;
  /** Optional poll interval in ms for finch-asr jobs (defaults to 1500ms). */
  asrPollIntervalMs?: number;
}

let exportSeq = 0;
let localUploadSeq = 0;

function slugifyFileName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "finchvideo-export";
}

function readSearchParams(): URLSearchParams | null {
  if (typeof window === "undefined") return null;
  try {
    return new URLSearchParams(window.location.search);
  } catch {
    return null;
  }
}

const DEMO_TIMELINE_OVERLAY: DemoManipulationOverlay = {
  midDragClipId: "demo-v2-overlay",
  midDragDeltaMs: 7400,
  midDragSnapLabel: "M2",
  rippleTrimDeltaMs: 800,
  showRazorCallout: true,
  snapGuideMs: 22000,
  snapGuideMarkerLabel: "M2",
};

export function FilmCraftStudioFrame({
  libraryClient = null,
  localLibraryItems = [],
  artifactWriter = null,
  renderMp4 = null,
  persistKey = null,
  legacyPersistKey = null,
  ownerId = "local-user",
  frameBase = DEFAULT_FILMCRAFT_FRAME_BASE,
  hostOrigin,
  initialMode,
  initialState,
  initialAsset = null,
  theme,
  demoOverlay,
  onExported,
  onMp4Downloaded,
  recordingEnabled = true,
  embedContext = null,
  embedEnabled = true,
  standaloneExportEnabled = true,
  featureFlags,
  asrConfig,
  asrPollIntervalMs,
}: FilmCraftStudioFrameProps) {
  const params = readSearchParams();
  const demoParam = params?.get("demo");
  const isDemoAdvanced = demoParam === "advanced" || demoParam === "advanced-states";
  const isDemoResting = demoParam === "advanced-resting";
  const isDemoSimpleEntry = demoParam === "simple-entry";
  const isDemoSession = isDemoAdvanced || isDemoResting || isDemoSimpleEntry;

  // Handoff sessions never restore or autosave the account's last
  // Advanced workspace: the frame starts from initialState or fresh
  // (Studio #617).
  const activePersistKey =
    !embedContext && persistKey && !isDemoSession && !initialState && !initialAsset ? persistKey : null;
  const restoredRef = useRef(
    activePersistKey ? loadStudioNextProject(activePersistKey) : null,
  );

  const resolvedInitialMode: "simple" | "advanced" =
    initialMode ??
    (params?.get("mode") === "advanced" || isDemoAdvanced || isDemoResting
      ? "advanced"
      : params?.get("mode") === "simple"
        ? "simple"
        : restoredRef.current?.mode ?? "simple");

  const resolvedTheme: "dark" | "light" =
    theme ??
    (params?.get("theme") === "light"
      ? "light"
      : params?.get("theme") === "dark"
        ? "dark"
        : typeof window !== "undefined" &&
            typeof window.matchMedia === "function" &&
            window.matchMedia("(prefers-color-scheme: light)").matches
          ? "light"
          : "dark");

  const resolvedDemoOverlay: DemoManipulationOverlay | null =
    demoOverlay !== undefined
      ? demoOverlay
      : isDemoAdvanced
        ? DEMO_TIMELINE_OVERLAY
        : null;

  const seededLocalItems =
    localLibraryItems.length > 0
      ? localLibraryItems
      : isDemoSession
        ? DEMO_ADVANCED_ASSETS
        : restoredRef.current?.localAssets ?? localLibraryItems;

  const [mode, setMode] = useState<"simple" | "advanced">(resolvedInitialMode);
  const [libraryItems, setLibraryItems] = useState<MediaAsset[]>(seededLocalItems);
  const [listingSource, setListingSource] = useState<"server" | "local">("local");
  const [source, setSource] = useState<SharedLibrarySource>("user");
  const [contextMenu, setContextMenu] = useState<NleContextMenuState | null>(null);
  const [exporting, setExporting] = useState(false);

  const [history, setHistory] = useState<NleHistoryState>(() => {
    if (initialState) return createNleHistory(initialState);
    if (isDemoSession) {
      return createNleHistory(createDemoAdvancedState());
    }
    if (restoredRef.current) {
      return createNleHistory(restoredRef.current.nleState);
    }
    const paramAssetId = params?.get("assetId");
    const paramAssetUrl = params?.get("assetUrl");
    const seededAsset: MediaAsset | null =
      initialAsset ??
      (paramAssetId && paramAssetUrl
        ? {
            id: paramAssetId,
            name: params?.get("assetName") || "Course video",
            kind:
              params?.get("assetKind") === "audio"
                ? "audio"
                : params?.get("assetKind") === "image"
                  ? "image"
                  : "video",
            remoteUrl: paramAssetUrl,
            source: "user",
            tags: [],
            durationMs: 10_000,
          }
        : null);
    const shouldSeedStarterCaption = Boolean(seededAsset) || localLibraryItems.length > 0;
    const baseState: NleState = {
      ...emptyNleState(),
      projectName: "Untitled video",
      captions: shouldSeedStarterCaption
        ? [{ id: "cue-1", startMs: 0, endMs: 2500, text: "Welcome to the lesson." }]
        : [],
    };
    return createNleHistory(
      seededAsset ? addClip(baseState, clipFromAsset(seededAsset, 0)) : baseState,
    );
  });

  const nle = history.present;

  const commitNle = useCallback((updater: (current: NleState) => NleState) => {
    editedRef.current = true;
    setHistory((prev) => commitNleHistory(prev, updater(prev.present)));
    setDirty(true);
  }, []);

  const updateEphemeralNle = useCallback((updater: (current: NleState) => NleState) => {
    setHistory((prev) => replaceNlePresent(prev, updater(prev.present)));
  }, []);

  const [playing, setPlaying] = useState(false);
  const [exportLog, setExportLog] = useState<{ id: string; text: string }[]>([]);

  // Program playback ticker (issue #588): while playing, advance the
  // playhead on the shared NLE state, clamped at the end of the
  // sequence.
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      updateEphemeralNle((current) => {
        const end = sequenceDurationMs(current);
        return {
          ...current,
          playheadMs: Math.min(current.playheadMs + 100, end),
        };
      });
    }, 100);
    return () => window.clearInterval(id);
  }, [playing, updateEphemeralNle]);

  // Playback stops when the playhead reaches the end of the timeline.
  useEffect(() => {
    if (!playing) return;
    const end = sequenceDurationMs(nle);
    if (end === 0 || nle.playheadMs >= end) setPlaying(false);
  }, [playing, nle]);

  const [dirty, setDirty] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  // Durable restore gate (Studio #630): while the IndexedDB restore
  // below is still pending, autosave stays off. The state visible at
  // mount is only the synchronous localStorage snapshot (or a fresh
  // project when localStorage had refused the earlier save), and an
  // autosave of it would be stamped with a fresh savedAt, outranking
  // and effectively overwriting the newer IndexedDB recovery copy
  // before the restore ever reads it.
  const [durableRestoreDone, setDurableRestoreDone] = useState(!activePersistKey);
  const editedRef = useRef(false);
  const [legacyAvailable, setLegacyAvailable] = useState<boolean>(() => {
    if (!legacyPersistKey || restoredRef.current) return false;
    try {
      return localStorage.getItem(legacyPersistKey) !== null;
    } catch {
      return false;
    }
  });
  const [note, setNote] = useState("");
  const [showRecord, setShowRecord] = useState(false);
  const [showStandaloneExport, setShowStandaloneExport] = useState(false);
  const [showCustomRigging, setShowCustomRigging] = useState(false);
  const [nleFrameExpanded, setNleFrameExpanded] = useState(false);
  const [hostBridgeStatus, setHostBridgeStatus] =
    useState<CraftHostBridgeStatus>("loading");
  const [hostBridgeError, setHostBridgeError] = useState("");
  const [hostBridge, setHostBridge] = useState<FilmCraftBridge | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const advKeyDownRef = useRef<
    ((event: React.KeyboardEvent<HTMLElement>) => void) | null
  >(null);
  const externalBridge = useMemo(
    () => ({
      status: hostBridgeStatus,
      error: hostBridgeError,
      bridge: hostBridge,
    }),
    [hostBridgeStatus, hostBridgeError, hostBridge],
  );
  const customRiggingEnabled = isCustomRiggingEnabled(featureFlags);
  const asrFlagEnabled = isStudioNextFeatureEnabled(
    featureFlags,
    FILMCRAFT_FEATURE_FLAG_KEYS.asrService,
  );
  const resolvedAsrConfig = asrConfig !== undefined ? asrConfig : asrConfigFromEnv();
  const transcribeAvailable = asrFlagEnabled && resolvedAsrConfig !== null;
  const [transcribeState, setTranscribeState] = useState<ClipTranscriptionUiState>({
    clipId: null,
    status: "idle",
    message: null,
  });
  const transcribeInFlightRef = useRef(false);

  const handleTranscribeClip = useCallback(
    async (clipId: string) => {
      if (!transcribeAvailable || !resolvedAsrConfig || transcribeInFlightRef.current) return;
      const activeClips = getActiveClips(nle);
      const clip =
        activeClips.find((item) => item.id === clipId) ??
        nle.clips.find((item) => item.id === clipId) ??
        null;
      if (!clip || (clip.kind !== "video" && clip.kind !== "audio")) {
        setTranscribeState({
          clipId,
          status: "error",
          message: "Select a video or audio clip to transcribe.",
        });
        return;
      }
      const asset = libraryItems.find((item) => item.id === clip.assetId) ?? null;
      if (!asset) {
        setTranscribeState({
          clipId: clip.id,
          status: "error",
          message: "Could not find the source media for this clip.",
        });
        return;
      }

      transcribeInFlightRef.current = true;
      setTranscribeState({
        clipId: clip.id,
        status: "running",
        message: "Transcribing clip speech...",
      });

      try {
        const { contentHash, bytes } = await resolveClipContentHash(asset, () =>
          fetchAssetMediaBytes(asset, resolvedAsrConfig.fetchFn ?? fetch),
        );
        const transcribe = createFinchAsrTranscriber(resolvedAsrConfig, {
          pollIntervalMs: asrPollIntervalMs,
          fetchMediaBytes: bytes
            ? async () => bytes
            : (target) => fetchAssetMediaBytes(target, resolvedAsrConfig.fetchFn ?? fetch),
        });
        const result = await transcribeFilmCraftClip({
          asset,
          contentHash,
          flags: featureFlags,
          transcribe,
        });

        if (result.status === "disabled") {
          setTranscribeState({
            clipId: clip.id,
            status: "error",
            message: "Transcription is disabled for this workspace.",
          });
          return;
        }

        const previewApplied = applyTranscriptCuesToNleState(nle, clip, result.transcript);
        if (previewApplied.cueCount === 0) {
          setTranscribeState({
            clipId: clip.id,
            status: "error",
            message: "No speech cues were found in this clip.",
          });
          return;
        }

        commitNle((current) => applyTranscriptCuesToNleState(current, clip, result.transcript).state);
        setLibraryItems((items) =>
          items.map((item) =>
            item.id === asset.id
              ? {
                  ...item,
                  contentHash: result.transcript.contentHash || contentHash,
                  extensions: attachTranscriptToExtension(item.extensions, result.transcript),
                }
              : item,
          ),
        );

        const cueWord = previewApplied.cueCount === 1 ? "cue" : "cues";
        if (result.status === "cached") {
          setTranscribeState({
            clipId: clip.id,
            status: "cached",
            message: `Already transcribed (${previewApplied.cueCount} caption ${cueWord} from cached transcript).`,
          });
        } else {
          setTranscribeState({
            clipId: clip.id,
            status: "ready",
            message: `Added ${previewApplied.cueCount} caption ${cueWord} from speech.`,
          });
        }
      } catch (err) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : "Could not transcribe this clip. Please try again.";
        setTranscribeState({
          clipId: clip.id,
          status: "error",
          message,
        });
      } finally {
        transcribeInFlightRef.current = false;
      }
    },
    [
      asrPollIntervalMs,
      commitNle,
      featureFlags,
      libraryItems,
      nle,
      resolvedAsrConfig,
      transcribeAvailable,
    ],
  );

  // Auto-persist shared NLE project state and mode when persistKey is
  // active. Studio #618: a failed write keeps the project dirty and
  // surfaces the failure with a recovery download; it never reports
  // a save that did not persist. IndexedDB is the durable fallback
  // when localStorage refuses.
  useEffect(() => {
    if (!activePersistKey) return;
    // Studio #630: no autosave until the initial durable restore has
    // settled (see durableRestoreDone above).
    if (!durableRestoreDone) return;
    const payload = {
      nleState: nle,
      mode,
      localAssets: libraryItems.filter((item) => item.source === "user"),
    };
    if (saveStudioNextProject(activePersistKey, payload)) {
      setSaveFailed(false);
      return;
    }
    let live = true;
    void saveStudioNextProjectDurable(activePersistKey, payload).then((ok) => {
      if (!live) return;
      if (ok) {
        setSaveFailed(false);
      } else {
        setDirty(true);
        setSaveFailed(true);
        setNote(
          "Not saved: browser storage refused the save. Your changes are kept for this session only. Download a recovery copy to keep them.",
        );
      }
    });
    return () => {
      live = false;
    };
  }, [activePersistKey, durableRestoreDone, libraryItems, mode, nle]);

  // Restore the IndexedDB copy when localStorage had refused an
  // earlier save, unless the author has already started editing. A
  // newer IndexedDB copy replaces an older localStorage snapshot.
  useEffect(() => {
    if (!activePersistKey) return;
    let live = true;
    void loadStudioNextProjectDurable(activePersistKey)
      .then((loaded) => {
        if (!live) return;
        // Studio #630: edits made while the restore was pending win.
        // The author has been working from the visible state, so the
        // restored copy must not clobber their edits; autosave (now
        // unblocked) persists the edited state from here.
        if (!loaded || editedRef.current) return;
        const current = restoredRef.current;
        if (current && !(loaded.savedAt > current.savedAt)) return;
        restoredRef.current = loaded;
        setHistory(createNleHistory(loaded.nleState));
        setMode(loaded.mode);
        if (loaded.localAssets.length > 0) setLibraryItems(loaded.localAssets);
      })
      .catch(() => {
        // A failed durable read leaves the visible state in place;
        // the restore still counts as settled for autosave gating.
      })
      .finally(() => {
        if (live) setDurableRestoreDone(true);
      });
    return () => {
      live = false;
    };
    // Runs once for the mounted persist key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePersistKey]);

  const renderValidatedMp4 = useCallback(async (): Promise<Blob> => {
    if (sequenceDurationMs(nle) <= 0) {
      throw new Error("Add at least one clip to the timeline before exporting.");
    }
    if (!renderMp4) {
      return await renderNleTimelineToMp4(nle, { assets: libraryItems });
    }
    const blob = await renderMp4(nle, libraryItems);
    const bytes = await readBlobBytes(blob);
    const validation = validateMp4Bytes(bytes);
    if (!validation.valid) {
      throw new Error(validation.reason ?? "Exported file is not a valid MP4.");
    }
    return new Blob([new Uint8Array(bytes)], { type: "video/mp4" });
  }, [libraryItems, nle, renderMp4]);

  const triggerBrowserDownload = useCallback(
    (blob: Blob, fileName: string) => {
      onMp4Downloaded?.(blob, fileName);
      const isJsdom =
        typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent ?? "");
      if (
        !isJsdom &&
        typeof URL !== "undefined" &&
        typeof URL.createObjectURL === "function"
      ) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    },
    [onMp4Downloaded],
  );

  const downloadMp4 = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const mp4Blob = await renderValidatedMp4();
      const fileName = `${slugifyFileName(nle.projectName || "Untitled video")}.mp4`;
      triggerBrowserDownload(mp4Blob, fileName);
      const hasCaptions = nle.captions.length > 0;
      setDirty(false);
      setNote(`Rendered MP4 downloaded to your device (${fileName}).`);
      setExportLog((current) => [
        {
          id: `mp4-${Date.now()}-${fileName}`,
          text: hasCaptions
            ? `Rendered MP4 downloaded (${fileName}, ${Math.round(mp4Blob.size / 1024)} KB). Captions burned in.`
            : `Rendered MP4 downloaded (${fileName}, ${Math.round(mp4Blob.size / 1024)} KB). No captions in this sequence.`,
        },
        ...current,
      ]);
    } catch (err) {
      setNote(`MP4 export failed: ${err instanceof Error ? err.message : "try again."}`);
    } finally {
      setExporting(false);
    }
  }, [exporting, nle.captions.length, nle.projectName, renderValidatedMp4, triggerBrowserDownload]);

  const saveProject = useCallback(() => {
    if (!activePersistKey) {
      setNote(
        "Not saved on this device: this workspace has no local save slot. Download a recovery copy to keep your changes.",
      );
      setSaveFailed(true);
      return;
    }
    void saveStudioNextProjectDurable(activePersistKey, {
      nleState: nle,
      mode,
      localAssets: libraryItems.filter((item) => item.source === "user"),
    }).then((ok) => {
      if (ok) {
        setDirty(false);
        setSaveFailed(false);
        setNote("Project saved on this device. Edits will restore when you reload.");
      } else {
        // Keep the dirty indicator: the save did not persist.
        setDirty(true);
        setSaveFailed(true);
        setNote(
          "Not saved: browser storage refused the save. Your changes are kept for this session only. Download a recovery copy to keep them.",
        );
      }
    });
  }, [activePersistKey, libraryItems, mode, nle]);

  const downloadRecoveryCopy = useCallback(() => {
    const json = serializeStudioNextProject({
      nleState: nle,
      mode,
      localAssets: libraryItems.filter((item) => item.source === "user"),
    });
    triggerBrowserDownload(
      new Blob([json], { type: "application/json" }),
      `${slugifyFileName(nle.projectName || "Untitled video")}-recovery.json`,
    );
  }, [libraryItems, mode, nle, triggerBrowserDownload]);

  const claimLegacyProject = useCallback(() => {
    if (!legacyPersistKey || !activePersistKey) return;
    const loaded = loadStudioNextProject(legacyPersistKey);
    if (!loaded) {
      setLegacyAvailable(false);
      return;
    }
    editedRef.current = true;
    setHistory(createNleHistory(loaded.nleState));
    setMode(loaded.mode);
    if (loaded.localAssets.length > 0) setLibraryItems(loaded.localAssets);
    setDirty(true);
    try {
      localStorage.removeItem(legacyPersistKey);
    } catch {
      // The scoped save below still stands.
    }
    setLegacyAvailable(false);
    setNote("Earlier Advanced project moved into this account. Save to keep it here.");
  }, [activePersistKey, legacyPersistKey]);

  const exportStandalone = useCallback(
    (format: StandaloneExportFormat) => {
      if (!standaloneExportEnabled) return;
      if (format === "scorm-1.2" || format === "scorm-2004") {
        void (async () => {
          setExporting(true);
          try {
            const mp4Blob = await renderValidatedMp4();
            const videoBytes = await readBlobBytes(mp4Blob);
            const sceneFrames = await renderNleSceneFramesPng(nle, libraryItems);
            const result = buildFilmCraftStandalonePackage(format, {
              nle,
              sceneFrames,
              videoBytes,
            });
            triggerBrowserDownload(
              new Blob([result.bytes.slice().buffer], { type: result.mimeType }),
              result.fileName,
            );
            setNote(`Standalone package ready: ${result.fileName}`);
            setExportLog((current) => [
              {
                id: `standalone-${Date.now()}-${result.fileName}`,
                text: `Standalone package downloaded: ${result.fileName}.`,
              },
              ...current,
            ]);
            setShowStandaloneExport(false);
          } catch (err) {
            setNote(
              `Standalone export failed: ${err instanceof Error ? err.message : "try again."}`,
            );
          } finally {
            setExporting(false);
          }
        })();
        return;
      }
      try {
        const result = buildFilmCraftStandalonePackage(format, { nle });
        triggerBrowserDownload(
          new Blob([result.bytes.slice().buffer], { type: result.mimeType }),
          result.fileName,
        );
        setNote(`Standalone package ready: ${result.fileName}`);
        setExportLog((current) => [
          {
            id: `standalone-${result.fileName}`,
            text: `Standalone package downloaded: ${result.fileName}.`,
          },
          ...current,
        ]);
        setShowStandaloneExport(false);
      } catch (err) {
        setNote(
          `Standalone export failed: ${err instanceof Error ? err.message : "try again."}`,
        );
      }
    },
    [libraryItems, nle, renderValidatedMp4, standaloneExportEnabled, triggerBrowserDownload],
  );

  const bridgeRef = useRef<FilmCraftBridge | null>(null);
  const resolvedHostOrigin =
    hostOrigin ?? (typeof window !== "undefined" ? window.location.origin : "");

  useEffect(() => {
    let live = true;
    void (async () => {
      const listing = await listSharedLibrary(libraryClient, seededLocalItems);
      if (!live) return;
      const hydrated = activePersistKey
        ? await rehydrateLocalAssetUrls(listing.items, activePersistKey)
        : listing.items;
      if (!live) return;
      setLibraryItems(hydrated);
      setListingSource(listing.source);
    })();
    return () => {
      live = false;
    };
    // The listing loads once on mount; uploads refresh it in place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const insertAsset = useCallback(
    (asset: MediaAsset) => {
      commitNle((current) => {
        const clip = clipFromAsset(
          asset,
          trackEndMs(current, asset.kind === "audio" ? "a1" : "v1"),
        );
        return addClip(current, clip);
      });
      bridgeRef.current?.insertAsset(insertForAsset(asset));
    },
    [commitNle],
  );

  const insertAssetAtPlayhead = useCallback(
    (asset: MediaAsset) => {
      commitNle((current) => {
        const clip = clipFromAsset(asset, current.playheadMs);
        return addClip(current, clip);
      });
      bridgeRef.current?.insertAsset(insertForAsset(asset));
    },
    [commitNle],
  );

  const uploadFiles = useCallback(
    async (files: File[]): Promise<MediaAsset[]> => {
      if (files.length === 0) return [];
      const added: MediaAsset[] = [];

      if (libraryClient) {
        for (const file of files) {
          const asset = await libraryClient.upload(file);
          added.push(asset);
          setLibraryItems((current) => [
            asset,
            ...current.filter((item) => item.id !== asset.id),
          ]);
        }
      } else {
        for (const file of files) {
          localUploadSeq += 1;
          const assetId = `local-upload-${Date.now()}-${localUploadSeq}`;
          const probed = await probeLocalMediaFile(file);
          if (activePersistKey) {
            await storeLocalMediaBlob(assetId, file, activePersistKey);
          }
          const asset: MediaAsset = {
            id: assetId,
            source: "user",
            kind: probed.kind,
            name: file.name || `Uploaded ${probed.kind}`,
            durationMs: probed.durationMs,
            width: probed.width,
            height: probed.height,
            remoteUrl: probed.objectUrl || undefined,
            tags: ["uploaded", probed.kind],
          };
          added.push(asset);
          setLibraryItems((current) => [
            asset,
            ...current.filter((item) => item.id !== asset.id),
          ]);
        }
      }

      if (added.length > 0) {
        commitNle((current) => {
          if (current.clips.length > 0) return current;
          let next = current;
          for (const asset of added) {
            const targetTrack = asset.kind === "audio" ? "a1" : "v1";
            const clip = clipFromAsset(asset, trackEndMs(next, targetTrack));
            next = addClip(next, clip);
            if (!next.projectName || next.projectName === "Untitled video") {
              const baseTitle = asset.name.replace(/\.[^.]+$/, "").trim();
              if (baseTitle) next = { ...next, projectName: baseTitle };
            }
          }
          return next;
        });
        setNote(
          libraryClient
            ? `Uploaded ${added.length} file${added.length === 1 ? "" : "s"} to Course Media.`
            : `Loaded ${added[0].name} on this device and placed it on the timeline.`,
        );
      }

      return added;
    },
    [activePersistKey, commitNle, libraryClient],
  );

  const handleBridgeSave = useCallback(
    (message: { name: string; saveAs: boolean; bytes?: ArrayBuffer | Uint8Array }) => {
      setDirty(false);
      const slot = classifySavedFile(message.name);
      setNote(
        slot === "other"
          ? `FinchVideo saved ${message.name}.`
          : `FinchVideo saved ${message.name} as the ${slot} artifact. Export to publish it to the shared library.`,
      );
    },
    [],
  );

  const exportToLibrary = useCallback(async () => {
    if (!artifactWriter) {
      setNote(
        "Export to shared library is not connected in this build. Sign in to publish to Course Media, or click Download MP4 to save a rendered video to your device.",
      );
      return;
    }
    if (exporting) return;
    setExporting(true);
    try {
      const deliveryBlob = await renderValidatedMp4();
      exportSeq += 1;
      const assetId = `filmcraft-export-${exportSeq}`;
      const serialized = serializeNleProject(nle);
      const durationMs = serialized.durationMs;
      const hasCaptions = nle.captions.length > 0;
      const metadata = buildProducedAssetMetadata({
        ownerId,
        assetId,
        name: serialized.projectName || "FinchVideo export",
        deliveryExt: "mp4",
        sourceExt: "fcproj",
        hasCaptions,
        durationMs,
      });
      await writeDualArtifacts(artifactWriter, {
        metadata,
        delivery: deliveryBlob,
        deliveryContentType: "video/mp4",
        source: new Blob([JSON.stringify(serialized)], {
          type: "application/octet-stream",
        }),
        captionsVtt: hasCaptions ? captionsToVtt(nle.captions) : undefined,
      });
      setDirty(false);
      setNote("Export saved to the shared library. It is pickable from the course editor.");
      setExportLog((current) => [
        {
          id: assetId,
          text: hasCaptions
            ? `Export saved to the shared library (${assetId}). Captions included.`
            : `Export saved to the shared library (${assetId}). No captions in this sequence.`,
        },
        ...current,
      ]);
      onExported?.(assetId);
    } catch (err) {
      setNote(`Export failed: ${err instanceof Error ? err.message : "try again."}`);
    } finally {
      setExporting(false);
    }
  }, [artifactWriter, exporting, nle, onExported, ownerId, renderValidatedMp4]);

  const saveAndReturn = useCallback(() => {
    if (!embedEnabled || !embedContext) return;
    const dims = dimensionsForAspect(nle.aspect ?? "16:9");
    const seqDur = sequenceDurationMs(nle);
    const minimalProject = {
      id: embedContext.projectId ?? "studio-next",
      name: nle.projectName || "Untitled video",
      scenes:
        seqDur > 0
          ? [
              {
                id: "scene-1",
                name: nle.projectName || "Main Sequence",
                durationMs: seqDur,
                background: "#0f172a",
                objects: [],
              },
            ]
          : [],
      width: dims.width,
      height: dims.height,
      fps: 24,
      background: "#0f172a",
    } as unknown as VideoProject;
    const renderingPayload = buildFinishPayload({
      context: embedContext,
      project: minimalProject,
      renderState: "rendering",
      render: null,
    });
    deliverFinish(renderingPayload, embedContext);

    if (!artifactWriter) {
      setNote(
        "Course return handshake sent, but shared MP4 upload is not connected in this build. Sign in to attach a rendered MP4 to the course block, or use Download MP4 to save locally.",
      );
      return;
    }
    if (seqDur <= 0) {
      setNote("Add at least one clip to the timeline before rendering a course video.");
      return;
    }

    void (async () => {
      setExporting(true);
      try {
        const deliveryBlob = await renderValidatedMp4();
        exportSeq += 1;
        const assetId = `filmcraft-course-${exportSeq}`;
        const serialized = serializeNleProject(nle);
        const hasCaptions = nle.captions.length > 0;
        const metadata = buildProducedAssetMetadata({
          ownerId,
          assetId,
          name: serialized.projectName || "Untitled video",
          deliveryExt: "mp4",
          sourceExt: "fcproj",
          hasCaptions,
          durationMs: serialized.durationMs,
        });
        await writeDualArtifacts(artifactWriter, {
          metadata,
          delivery: deliveryBlob,
          deliveryContentType: "video/mp4",
          source: new Blob([JSON.stringify(serialized)], {
            type: "application/octet-stream",
          }),
          captionsVtt: hasCaptions ? captionsToVtt(nle.captions) : undefined,
        });
        const readyPayload = buildFinishPayload({
          context: embedContext,
          project: minimalProject,
          renderState: "ready",
          render: {
            exportId: assetId,
            assetId,
            objectKey: metadata.artifacts.delivery,
            mp4Url: `/api/media/${metadata.artifacts.delivery}`,
            posterUrl: null,
            durationMs: serialized.durationMs,
          },
        });
        deliverFinish(readyPayload, embedContext);
        setDirty(false);
        setNote("Rendered MP4 saved and returned to your course.");
      } catch (err) {
        setNote(
          `Save and Return failed: ${err instanceof Error ? err.message : "try again."}`,
        );
      } finally {
        setExporting(false);
      }
    })();
  }, [artifactWriter, embedContext, embedEnabled, nle, ownerId, renderValidatedMp4]);

  const handleModeChange = useCallback((nextMode: "simple" | "advanced") => {
    setContextMenu(null);
    setMode(nextMode);
    bridgeRef.current?.setMode(nextMode);
  }, []);

  const projectTitle = nle.projectName ?? "Untitled video";
  const isAdvanced = mode === "advanced";
  const advancedPreserved = hasAdvancedEdits(nle);
  const saveDestinationHint =
    embedEnabled && embedContext
      ? "Where your video goes: Download MP4 saves a rendered MP4 file to this device. Save and Return sends the rendered video back to your course block."
      : artifactWriter
        ? "Where your video goes: Download MP4 saves a rendered MP4 file to this device. Export to library publishes to your shared Course Media library."
        : "Where your video goes: Download MP4 saves a rendered MP4 file to this device. Sign in to enable Export to library for your shared Course Media library.";

  const selectedOrFirstClip =
    nle.clips.find((c) => c.id === nle.selectedClipId) ?? nle.clips[0] ?? null;

  // Keep a single persistent <main> and CraftHostIframeViewport slot across
  // Simple <-> Advanced switches so the hosted WASM iframe is never unmounted
  // or reloaded mid-fetch (issue #606).
  return (
    <main
      className={isAdvanced ? "fc-adv-root" : "filmcraft-studio-frame"}
      data-theme={resolvedTheme}
      data-testid={isAdvanced ? "filmcraft-advanced-editor" : "filmcraft-studio-frame"}
      aria-label={
        isAdvanced ? "FinchVideo Advanced NLE workspace" : "FinchVideo workspace"
      }
      onKeyDown={isAdvanced ? (event) => advKeyDownRef.current?.(event) : undefined}
    >
      {legacyAvailable && (
        <div className="storage-warning" role="alert">
          <span>
            An Advanced project saved in this browser before account
            separation was found. It is not part of this account unless you
            move it here.
          </span>{" "}
          <button type="button" onClick={claimLegacyProject}>
            Move earlier Advanced project into this account
          </button>
        </div>
      )}
      {saveFailed && (
        <div className="storage-warning" role="alert">
          <span>Your latest changes are not safely saved in this browser.</span>{" "}
          <button type="button" onClick={downloadRecoveryCopy}>
            Download recovery copy
          </button>
        </div>
      )}
      {!isAdvanced ? (
        <header className="filmcraft-frame-head">
          <div className="filmcraft-frame-head-left">
            <h1>FinchVideo</h1>
            <input
              type="text"
              className="filmcraft-project-title-input"
              aria-label="Project title"
              data-testid="simple-project-title-input"
              value={projectTitle}
              placeholder="Untitled video"
              onChange={(event) =>
                commitNle((current) => ({ ...current, projectName: event.target.value }))
              }
            />
            {dirty && <span className="filmcraft-dirty">Unsaved changes</span>}
            {advancedPreserved && (
              <span
                className="filmcraft-advanced-preserved"
                data-testid="advanced-edits-preserved-badge"
              >
                Advanced edits preserved
              </span>
            )}
          </div>
          <SimpleAdvancedModeSwitch
            mode="simple"
            onModeChange={handleModeChange}
            forceTooltip={isDemoSimpleEntry}
          />
          <div className="filmcraft-frame-head-right">
            {recordingEnabled && (
              <button
                type="button"
                data-testid="filmcraft-record-btn"
                onClick={() => setShowRecord((v) => !v)}
              >
                {showRecord ? "Close Record" : "Record"}
              </button>
            )}
            <button
              type="button"
              data-testid="filmcraft-save-project-btn"
              onClick={saveProject}
            >
              Save project
            </button>
            <button
              type="button"
              data-testid="filmcraft-download-mp4-btn"
              disabled={exporting}
              onClick={() => void downloadMp4()}
            >
              {exporting ? "Rendering MP4..." : "Download MP4"}
            </button>
            <button
              type="button"
              data-testid="filmcraft-export-library-btn"
              disabled={exporting}
              onClick={() => void exportToLibrary()}
            >
              Export to library
            </button>
            {!embedContext && (
              <ShareReviewEntry
                label="Share review"
                testId="filmcraft-share-review-btn"
                tMs={nle.playheadMs}
                onSeek={(ms) =>
                  updateEphemeralNle((current) => ({
                    ...current,
                    playheadMs: clampPlayheadMs(current, ms),
                  }))
                }
                canManageShare={ownerId !== "guest"}
              />
            )}
            {customRiggingEnabled && (
              <button
                type="button"
                data-testid="filmcraft-custom-rigging-btn"
                onClick={() => setShowCustomRigging((v) => !v)}
              >
                {showCustomRigging ? "Close Custom Rig" : "Custom Rig"}
              </button>
            )}
            {standaloneExportEnabled && (
              <button
                type="button"
                data-testid="filmcraft-standalone-export-btn"
                onClick={() => setShowStandaloneExport((v) => !v)}
              >
                {showStandaloneExport ? "Close Standalone" : "Standalone Export"}
              </button>
            )}
            <button
              type="button"
              data-testid="filmcraft-tour-replay-btn"
              aria-label="Workspace tour"
              onClick={(event) => startTour(event.currentTarget)}
            >
              Tour
            </button>
            {embedEnabled && embedContext && (
              <button
                type="button"
                data-testid="filmcraft-save-and-return-btn"
                disabled={exporting}
                onClick={saveAndReturn}
              >
                Save and Return
              </button>
            )}
          </div>
        </header>
      ) : null}
      {!isAdvanced ? (
        <p className="filmcraft-narrow-note" data-testid="filmcraft-narrow-note">
          FinchVideo editing works best on a wider screen. On this narrow screen the
          panels stack and the timeline scrolls sideways instead of overlapping.
        </p>
      ) : null}
      {!isAdvanced && customRiggingEnabled && showCustomRigging ? (
        <section
          className="filmcraft-record-drawer"
          data-testid="filmcraft-custom-rigging-drawer"
          aria-label="Custom character rigging"
        >
          <StudioNextCustomRiggingPanel
            onClose={() => setShowCustomRigging(false)}
          />
        </section>
      ) : null}
      {!isAdvanced && standaloneExportEnabled && showStandaloneExport ? (
        <section
          className="filmcraft-record-drawer"
          data-testid="filmcraft-standalone-export-drawer"
          aria-label="Standalone export packages"
        >
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
            <span>Standalone package:</span>
            <button
              type="button"
              data-testid="filmcraft-export-scorm-12"
              onClick={() => exportStandalone("scorm-1.2")}
            >
              SCORM 1.2
            </button>
            <button
              type="button"
              data-testid="filmcraft-export-scorm-2004"
              onClick={() => exportStandalone("scorm-2004")}
            >
              SCORM 2004
            </button>
            <button
              type="button"
              data-testid="filmcraft-export-pptx"
              onClick={() => exportStandalone("pptx")}
            >
              PowerPoint (.pptx)
            </button>
            <button
              type="button"
              data-testid="filmcraft-export-png-zip"
              onClick={() => exportStandalone("png-zip")}
            >
              PNG Scenes (.zip)
            </button>
          </div>
        </section>
      ) : null}
      {!isAdvanced && recordingEnabled && showRecord ? (
        <section
          className="filmcraft-record-drawer"
          data-testid="filmcraft-record-drawer"
          aria-label="Screen and webcam recording"
        >
          <RecordPanel
            onAssetRecorded={(asset) => {
              insertAsset(asset);
              setShowRecord(false);
            }}
          />
        </section>
      ) : null}
      <CraftHostIframeViewport
        frameBase={frameBase}
        hostOrigin={resolvedHostOrigin}
        bridgeOnly={isAdvanced}
        expanded={nleFrameExpanded}
        onExpandedChange={setNleFrameExpanded}
        onSave={handleBridgeSave}
        onDirtyChange={setDirty}
        onStatusChange={(nextStatus, nextError) => {
          setHostBridgeStatus(nextStatus);
          setHostBridgeError(nextError);
          if (nextStatus === "ready") {
            bridgeRef.current?.setMode(modeRef.current);
          }
        }}
        onBridge={(bridge) => {
          bridgeRef.current = bridge;
          setHostBridge(bridge);
          if (bridge) {
            bridge.setMode(modeRef.current);
          }
        }}
        onLibraryPick={() => setNote("Pick an asset in the media rail to insert it.")}
      />
      {isAdvanced ? (
        <FilmCraftAdvancedEditor
          state={nle}
          historySteps={
            isDemoAdvanced && historyStepCount(history) === 0
              ? 42
              : historyStepCount(history)
          }
          canUndo={history.past.length > 0}
          canRedo={history.future.length > 0}
          onCommitState={commitNle}
          onEphemeralState={updateEphemeralNle}
          onUndo={() => setHistory((prev) => undoNleHistory(prev))}
          onRedo={() => setHistory((prev) => redoNleHistory(prev))}
          libraryItems={libraryItems}
          listingSource={listingSource}
          activeSource={source}
          onSourceChange={setSource}
          onUploadFiles={uploadFiles}
          frameBase={frameBase}
          hostOrigin={resolvedHostOrigin}
          dirty={dirty}
          note={note}
          onBridgeSave={handleBridgeSave}
          onDirtyChange={setDirty}
          onBackToSimple={() => handleModeChange("simple")}
          onExport={() => void exportToLibrary()}
          onDownloadMp4={() => void downloadMp4()}
          onSaveProject={saveProject}
          onSaveAndReturn={embedEnabled && embedContext ? saveAndReturn : undefined}
          exporting={exporting}
          theme={resolvedTheme}
          demoOverlay={resolvedDemoOverlay}
          embeddedInMain
          workspaceKeyDownRef={advKeyDownRef}
          externalBridge={externalBridge}
          canManageShareReview={ownerId !== "guest"}
          showShareReview={!embedContext}
          onTranscribeClip={transcribeAvailable ? handleTranscribeClip : undefined}
          transcribeState={transcribeState}
        />
      ) : (
        <>
          <div className="filmcraft-frame-main">
        <FinchMediaSourceRail
          items={libraryItems}
          activeSource={source}
          onSourceChange={setSource}
          onInsertAsset={insertAsset}
          onInsertAssetAtPlayhead={insertAssetAtPlayhead}
          onUploadFiles={async (files) => {
            await uploadFiles(files);
          }}
          listingSource={listingSource}
          onOpenContextMenu={setContextMenu}
        />
        <div className="filmcraft-frame-center">
          <PreviewStage
            state={nle}
            libraryItems={libraryItems}
            playing={playing}
            onTogglePlay={() => {
              const end = sequenceDurationMs(nle);
              if (!playing && end > 0 && nle.playheadMs >= end) {
                updateEphemeralNle((cur) => ({ ...cur, playheadMs: 0 }));
              }
              setPlaying((value) => !value);
            }}
            onSeek={(ms) =>
              updateEphemeralNle((current) => ({
                ...current,
                playheadMs: clampPlayheadMs(current, ms),
              }))
            }
            onUploadFiles={async (files) => {
              await uploadFiles(files);
            }}
            onAddCaptionAtPlayhead={() =>
              commitNle((current) => addCaptionCueAt(current, current.playheadMs))
            }
            onSplitFirstEdit={
              nle.clips.length === 1 && selectedOrFirstClip && selectedOrFirstClip.durationMs >= 400
                ? () =>
                    commitNle((current) => {
                      const target =
                        current.clips.find((c) => c.id === current.selectedClipId) ??
                        current.clips[0];
                      if (!target) return current;
                      const cutAt =
                        current.playheadMs > target.startMs &&
                        current.playheadMs < target.startMs + target.durationMs
                          ? current.playheadMs
                          : target.startMs + Math.round(target.durationMs / 2);
                      return {
                        ...splitClipAt(current, target.id, cutAt),
                        playheadMs: cutAt,
                      };
                    })
                : undefined
            }
            saveDestinationHint={saveDestinationHint}
            onOpenContextMenu={setContextMenu}
          />
        </div>
        <InspectorPanel
          state={nle}
          onTrim={(clipId, edge, toMs) =>
            commitNle((current) => {
              const trimmed = trimClip(current, clipId, edge, toMs);
              return { ...trimmed, playheadMs: clampPlayheadMs(trimmed, trimmed.playheadMs) };
            })
          }
          onVolume={(clipId, volume) =>
            commitNle((current) => setClipVolume(current, clipId, volume))
          }
          onCaptionText={(cueId, text) =>
            commitNle((current) => ({
              ...current,
              captions: current.captions.map((cue) =>
                cue.id === cueId ? { ...cue, text } : cue,
              ),
            }))
          }
          onAddCaptionAtPlayhead={() =>
            commitNle((current) => addCaptionCueAt(current, current.playheadMs))
          }
          onTranscribeClip={transcribeAvailable ? handleTranscribeClip : undefined}
          transcribeState={transcribeState}
        />
      </div>
      <TimelineArea
        state={nle}
        libraryItems={libraryItems}
        onSelectClip={(clipId) =>
          updateEphemeralNle((current) => ({ ...current, selectedClipId: clipId }))
        }
        onDropAsset={(asset, atMs) => {
          commitNle((current) => addClip(current, clipFromAsset(asset, atMs)));
        }}
        onSplitAtPlayhead={() =>
          commitNle((current) =>
            current.selectedClipId
              ? splitClipAt(current, current.selectedClipId, current.playheadMs)
              : current,
          )
        }
        onSplitClipAt={(clipId, atMs) =>
          commitNle((current) => splitClipAt(current, clipId, atMs))
        }
        onDeleteClip={(clipId) =>
          commitNle((current) => deleteClipSimple(current, clipId))
        }
        onDuplicateClip={(clipId) =>
          commitNle((current) => duplicateClipSimple(current, clipId))
        }
        onToggleMuteClip={(clipId) =>
          commitNle((current) => toggleMuteClipSimple(current, clipId))
        }
        onMoveClip={(clipId, toStartMs) =>
          commitNle((current) => moveClip(current, clipId, toStartMs))
        }
        onTrimClip={(clipId, edge, toMs) =>
          commitNle((current) => {
            const trimmed = trimClip(current, clipId, edge, toMs);
            return { ...trimmed, playheadMs: clampPlayheadMs(trimmed, trimmed.playheadMs) };
          })
        }
        onSeek={(ms) =>
          updateEphemeralNle((current) => ({
            ...current,
            playheadMs: clampPlayheadMs(current, ms),
          }))
        }
        onOpenContextMenu={setContextMenu}
      />
      <div aria-live="polite" data-testid="studio-next-note">
        {note && <p className="muted">{note}</p>}
      </div>
      {exportLog.length > 0 && (
        <section
          className="filmcraft-export-history"
          data-testid="filmcraft-export-history"
          aria-label="Completed exports"
        >
          <h2>Completed exports</h2>
          <ul>
            {exportLog.map((entry) => (
              <li key={entry.id}>{entry.text}</li>
            ))}
          </ul>
        </section>
      )}
          <NleContextMenu
            menu={contextMenu}
            onClose={() => setContextMenu(null)}
            theme={resolvedTheme}
          />
          <FilmCraftTourOverlay />
        </>
      )}
    </main>
  );
}
