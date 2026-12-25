/**
 * FilmCraftAdvancedEditor (issues #527 and #597): the full FinchVideo Advanced
 * NLE surface reached by "Open in Advanced".
 *
 * Layers over the real FinchVideo WASM host bridge (filmcraftHost.ts) and
 * shares ONE live NLE project state and ONE shared media library with the
 * Simple FilmCraftStudioFrame (#526). Switching between Simple and Advanced
 * keeps every edit intact with zero loss, and persisted projects survive
 * reloads and export real MP4 bytes.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaAsset } from "@finch-studio/media";
import { SimpleAdvancedModeSwitch } from "./SimpleAdvancedModeSwitch";
import { ShareReviewEntry } from "./ShareReviewEntry";
import { FilmCraftAdvancedMediaRail } from "./FilmCraftAdvancedMediaRail";
import {
  FilmCraftAdvancedMonitors,
  type MonitorViewMode,
} from "./FilmCraftAdvancedMonitors";
import { FilmCraftAdvancedInspector } from "./FilmCraftAdvancedInspector";
import {
  FilmCraftAdvancedTimeline,
  type DemoManipulationOverlay,
} from "./FilmCraftAdvancedTimeline";
import {
  NleContextMenu,
  type NleContextMenuState,
} from "./NleContextMenu";
import {
  buildFilmCraftFrameUrl,
  connectFilmCraftBridge,
  parseBareOrigin,
  type FilmCraftBridge,
  type FilmCraftFrameMessage,
} from "../studio-next/filmcraftHost";
import type { SharedLibrarySource } from "../studio-next/sharedLibrary";
import {
  addTimelineMarker,
  addTitleOverlayClip,
  applyTrimMode,
  createNestedSequence,
  deleteActiveClip,
  duplicateActiveClip,
  exitNestedSequence,
  getActiveClips,
  getEffectiveSelectedIds,
  isLinkedSelectionOn,
  isSnappingOn,
  moveClipAdvanced,
  openNestedSequence,
  rippleDeleteActiveClip,
  splitClipWithLinks,
  threePointInsert,
  threePointOverwrite,
  toggleMuteActiveClip,
  toggleTrackHidden,
  toggleTrackSyncLock,
  updateClipProps,
  type NleToolMode,
  type NleTrimMode,
} from "../studio-next/nleAdvanced";
import {
  addCaptionCueAt,
  addClip,
  clampPlayheadMs,
  clipFromAsset,
  deleteCaptionCue,
  sequenceDurationMs,
  trackEndMs,
  updateCaptionCue,
  type NleAspect,
  type NleState,
  type NleTrackId,
} from "../studio-next/nleState";
import { insertForAsset, type CraftHostBridgeStatus } from "./CraftHostIframeViewport";
import type { ClipTranscriptionUiState } from "../studio-next/transcriptBridge";

export interface ExternalFilmCraftBridgeState {
  status: CraftHostBridgeStatus;
  error: string;
  bridge: FilmCraftBridge | null;
}

export interface FilmCraftAdvancedEditorProps {
  state: NleState;
  historySteps: number;
  canUndo: boolean;
  canRedo: boolean;
  onCommitState: (updater: (current: NleState) => NleState) => void;
  onEphemeralState: (updater: (current: NleState) => NleState) => void;
  onUndo: () => void;
  onRedo: () => void;
  libraryItems: MediaAsset[];
  listingSource: "server" | "local";
  activeSource: SharedLibrarySource;
  onSourceChange: (source: SharedLibrarySource) => void;
  onUploadFiles: (files: File[]) => Promise<MediaAsset[]>;
  frameBase: string;
  hostOrigin: string;
  dirty: boolean;
  note: string;
  onBridgeSave: (message: Extract<FilmCraftFrameMessage, { kind: "save" }>) => void;
  onDirtyChange: (dirty: boolean) => void;
  onBridgeReady?: (bridge: FilmCraftBridge | null) => void;
  onBackToSimple: () => void;
  onExport: () => void;
  onDownloadMp4?: (() => void) | undefined;
  onSaveProject?: (() => void) | undefined;
  onSaveAndReturn?: (() => void) | undefined;
  exporting?: boolean;
  onBackToHub?: () => void;
  theme?: "dark" | "light";
  demoOverlay?: DemoManipulationOverlay | null;
  /** When hosted inside FilmCraftStudioFrame's persistent <main>, render a shell wrapper instead of a nested <main> (#606). */
  embeddedInMain?: boolean;
  /** Optional ref populated with handleWorkspaceKeyDown when embeddedInMain is true so <main> receives direct keydown events (#606). */
  workspaceKeyDownRef?: React.MutableRefObject<
    ((event: React.KeyboardEvent<HTMLElement>) => void) | null
  >;
  /** Shared persistent bridge state owned by FilmCraftStudioFrame so mode switches never unmount/reload the WASM iframe (#606). */
  externalBridge?: ExternalFilmCraftBridgeState | null;
  /** Owner may create or disable the share review link (Studio #621). Guests get the sign-in note. */
  canManageShareReview?: boolean;
  /** Hide the share review entry entirely, for embed contexts. */
  showShareReview?: boolean;
  /** Clip transcription handler (Studio #641). Omit when ASR is unavailable or flag-disabled. */
  onTranscribeClip?: ((clipId: string) => void | Promise<void>) | undefined;
  transcribeState?: ClipTranscriptionUiState | undefined;
}

const ASPECTS: NleAspect[] = ["16:9", "9:16", "1:1"];

function defaultSourceWindow(asset: MediaAsset | null): {
  playheadMs: number;
  inMs: number;
  outMs: number;
} {
  if (!asset) {
    return { playheadMs: 0, inMs: 0, outMs: 0 };
  }
  const total = Math.max(1000, asset.durationMs ?? 12000);
  return {
    playheadMs: Math.min(2000, Math.round(total * 0.25)),
    inMs: Math.min(1000, Math.round(total * 0.1)),
    outMs: Math.min(total, Math.max(800, Math.round(total * 0.75))),
  };
}

export function FilmCraftAdvancedEditor({
  state,
  historySteps,
  canUndo,
  canRedo,
  onCommitState,
  onEphemeralState,
  onUndo,
  onRedo,
  libraryItems,
  listingSource,
  activeSource,
  onSourceChange,
  onUploadFiles,
  frameBase,
  hostOrigin,
  dirty,
  note,
  onBridgeSave,
  onDirtyChange,
  onBridgeReady,
  onBackToSimple,
  onExport,
  onDownloadMp4,
  onSaveProject,
  onSaveAndReturn,
  exporting = false,
  onBackToHub,
  theme = "dark",
  demoOverlay = null,
  embeddedInMain = false,
  workspaceKeyDownRef,
  externalBridge = null,
  canManageShareReview,
  showShareReview = true,
  onTranscribeClip,
  transcribeState,
}: FilmCraftAdvancedEditorProps) {
  const initialSource =
    libraryItems.find((a) => a.name === "Lab_Demo_4K.mp4") ?? libraryItems[0] ?? null;
  const initialWindow = defaultSourceWindow(initialSource);

  const [toolMode, setToolMode] = useState<NleToolMode>(
    demoOverlay?.rippleTrimDeltaMs !== undefined ? "ripple" : "select",
  );
  const [trimMode, setTrimMode] = useState<NleTrimMode>("ripple");
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(
    initialSource?.id ?? null,
  );
  const [sourceAsset, setSourceAsset] = useState<MediaAsset | null>(initialSource);
  const [sourcePlayheadMs, setSourcePlayheadMs] = useState(initialWindow.playheadMs);
  const [sourceInMs, setSourceInMs] = useState(initialWindow.inMs);
  const [sourceOutMs, setSourceOutMs] = useState(initialWindow.outMs);
  const [sourcePlaying, setSourcePlaying] = useState(false);
  const [programPlaying, setProgramPlaying] = useState(false);
  const [contextMenu, setContextMenu] = useState<NleContextMenuState | null>(null);

  const [browserCollapsed, setBrowserCollapsed] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth <= 1280 : false,
  );
  const [monitorView, setMonitorView] = useState<MonitorViewMode>(() =>
    typeof window !== "undefined" && window.innerWidth <= 1024 ? "program" : "dual",
  );

  const [bridgeStatus, setBridgeStatus] = useState<"loading" | "ready" | "failed" | "blocked">(
    "loading",
  );
  const [bridgeError, setBridgeError] = useState("");
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const bridgeRef = useRef<FilmCraftBridge | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  const frameUrl = buildFilmCraftFrameUrl(frameBase, hostOrigin);
  const frameOrigin = parseBareOrigin(frameBase);

  const handlersRef = useRef({ onBridgeSave, onDirtyChange, onBridgeReady });
  handlersRef.current = { onBridgeSave, onDirtyChange, onBridgeReady };

  const effectiveBridgeStatus = externalBridge ? externalBridge.status : bridgeStatus;
  const effectiveBridgeError = externalBridge ? externalBridge.error : bridgeError;

  useEffect(() => {
    if (externalBridge) {
      bridgeRef.current = externalBridge.bridge;
      return;
    }
    if (!frameUrl || !frameOrigin) {
      setBridgeStatus("blocked");
      setBridgeError(
        "FinchVideo cannot be hosted from this origin. The host origin is not on the FinchVideo allowlist.",
      );
      return;
    }
    const iframe = iframeRef.current;
    if (!iframe) return;
    const bridge = connectFilmCraftBridge(iframe, frameOrigin, {
      onMessage: (message) => {
        if (message.kind === "ready") {
          setBridgeStatus("ready");
          bridge?.setMode("advanced");
        } else if (message.kind === "failed") {
          setBridgeStatus("failed");
          setBridgeError(message.error);
        } else if (message.kind === "save") {
          handlersRef.current.onBridgeSave(message);
        } else if (message.kind === "dirty") {
          handlersRef.current.onDirtyChange(message.dirty);
        }
      },
    });
    bridgeRef.current = bridge;
    bridge?.setMode("advanced");
    handlersRef.current.onBridgeReady?.(bridge);
    return () => {
      bridge?.disconnect();
      bridgeRef.current = null;
      handlersRef.current.onBridgeReady?.(null);
    };
  }, [externalBridge, frameUrl, frameOrigin]);

  useEffect(() => {
    if (!sourceAsset && libraryItems.length > 0) {
      const first = libraryItems[0];
      const win = defaultSourceWindow(first);
      setSourceAsset(first);
      setSelectedAssetId(first.id);
      setSourcePlayheadMs(win.playheadMs);
      setSourceInMs(win.inMs);
      setSourceOutMs(win.outMs);
    }
  }, [libraryItems, sourceAsset]);

  // Program playback ticker when playing.
  useEffect(() => {
    if (!programPlaying) return;
    const end = sequenceDurationMs(state);
    if (end <= 0) {
      setProgramPlaying(false);
      return;
    }
    const id = window.setInterval(() => {
      onEphemeralState((current) => {
        const seqEnd = sequenceDurationMs(current);
        if (seqEnd <= 0) {
          setProgramPlaying(false);
          return { ...current, playheadMs: 0 };
        }
        const next = current.playheadMs + 100;
        if (next >= seqEnd) {
          setProgramPlaying(false);
          return { ...current, playheadMs: seqEnd };
        }
        return { ...current, playheadMs: next };
      });
    }, 100);
    return () => window.clearInterval(id);
  }, [programPlaying, onEphemeralState, state]);

  // Source monitor playback ticker.
  useEffect(() => {
    if (!sourcePlaying || !sourceAsset) return;
    const total = Math.max(1000, sourceAsset.durationMs ?? 12000);
    const id = window.setInterval(() => {
      setSourcePlayheadMs((prev) => (prev + 100 >= total ? 0 : prev + 100));
    }, 100);
    return () => window.clearInterval(id);
  }, [sourcePlaying, sourceAsset]);

  const handleSelectAsset = useCallback((asset: MediaAsset) => {
    const win = defaultSourceWindow(asset);
    setSelectedAssetId(asset.id);
    setSourceAsset(asset);
    setSourcePlayheadMs(win.playheadMs);
    setSourceInMs(win.inMs);
    setSourceOutMs(win.outMs);
  }, []);

  const handleInsertAsset = useCallback(
    (asset: MediaAsset) => {
      onCommitState((current) => {
        const targetTrack: NleTrackId = asset.kind === "audio" ? "a1" : "v1";
        const clip = clipFromAsset(asset, trackEndMs(current, targetTrack));
        return addClip(current, clip);
      });
      bridgeRef.current?.insertAsset(insertForAsset(asset));
    },
    [onCommitState],
  );

  const handleInsertAssetAtPlayhead = useCallback(
    (asset: MediaAsset) => {
      onCommitState((current) => {
        const targetTrack: NleTrackId = asset.kind === "audio" ? "a1" : "v1";
        const clip = {
          ...clipFromAsset(asset, current.playheadMs),
          trackId: targetTrack,
        };
        return addClip(current, clip);
      });
      bridgeRef.current?.insertAsset(insertForAsset(asset));
    },
    [onCommitState],
  );

  const handleDropLibraryAsset = useCallback(
    (asset: MediaAsset, trackId: NleTrackId, atMs: number) => {
      const targetTrack: NleTrackId =
        trackId === "v3" ? (asset.kind === "audio" ? "a1" : "v2") : trackId;
      onCommitState((current) => {
        const clip = { ...clipFromAsset(asset, atMs), trackId: targetTrack };
        return addClip(current, clip);
      });
      bridgeRef.current?.insertAsset(insertForAsset(asset));
    },
    [onCommitState],
  );

  const handleDropFilesOnTrack = useCallback(
    async (files: File[], trackId: NleTrackId, atMs: number) => {
      try {
        const uploaded = await onUploadFiles(files);
        let offset = atMs;
        for (const asset of uploaded) {
          handleDropLibraryAsset(asset, trackId, offset);
          offset += asset.durationMs ?? 5000;
        }
      } catch {
        // Upload failure is reported honestly by the parent status banner.
      }
    },
    [handleDropLibraryAsset, onUploadFiles],
  );

  const handleTrimClip = useCallback(
    (clipId: string, edge: "start" | "end", toMs: number) => {
      onCommitState((current) => {
        const next = applyTrimMode(current, trimMode, clipId, edge, toMs);
        return { ...next, playheadMs: clampPlayheadMs(next, next.playheadMs) };
      });
      bridgeRef.current?.sendCommand("trim", { mode: trimMode, clipId, edge, toMs });
    },
    [onCommitState, trimMode],
  );

  const handleSplitAt = useCallback(
    (clipId: string, atMs: number) => {
      onCommitState((current) => splitClipWithLinks(current, clipId, atMs));
      bridgeRef.current?.sendCommand("split", { clipId, atMs });
    },
    [onCommitState],
  );

  const handleThreePointInsert = useCallback(() => {
    if (!sourceAsset) return;
    const targetTrack: NleTrackId = sourceAsset.kind === "audio" ? "a1" : "v1";
    onCommitState((current) =>
      threePointInsert(
        current,
        sourceAsset,
        sourceInMs,
        sourceOutMs,
        targetTrack,
        current.playheadMs,
      ),
    );
    bridgeRef.current?.sendCommand("three-point-insert", {
      assetId: sourceAsset.id,
      sourceInMs,
      sourceOutMs,
    });
  }, [onCommitState, sourceAsset, sourceInMs, sourceOutMs]);

  const handleThreePointOverwrite = useCallback(() => {
    if (!sourceAsset) return;
    const targetTrack: NleTrackId = sourceAsset.kind === "audio" ? "a1" : "v1";
    onCommitState((current) =>
      threePointOverwrite(
        current,
        sourceAsset,
        sourceInMs,
        sourceOutMs,
        targetTrack,
        current.playheadMs,
      ),
    );
    bridgeRef.current?.sendCommand("three-point-overwrite", {
      assetId: sourceAsset.id,
      sourceInMs,
      sourceOutMs,
    });
  }, [onCommitState, sourceAsset, sourceInMs, sourceOutMs]);

  const handleNestSelected = useCallback(() => {
    onCommitState((current) => {
      const ids = getEffectiveSelectedIds(current);
      if (ids.length === 0) return current;
      return createNestedSequence(current, ids);
    });
    bridgeRef.current?.sendCommand("nest-selected");
  }, [onCommitState]);

  const handleAddMarker = useCallback(() => {
    onCommitState((current) => addTimelineMarker(current, current.playheadMs));
    bridgeRef.current?.sendCommand("add-marker", { timeMs: state.playheadMs });
  }, [onCommitState, state.playheadMs]);

  const handleAddCaptionAtPlayhead = useCallback(() => {
    onCommitState((current) =>
      addCaptionCueAt(current, current.playheadMs, "New caption cue."),
    );
  }, [onCommitState]);

  const handleToggleProgramPlay = useCallback(() => {
    const end = sequenceDurationMs(state);
    if (end <= 0) return;
    if (!programPlaying && state.playheadMs >= end) {
      onEphemeralState((cur) => ({ ...cur, playheadMs: 0 }));
    }
    setProgramPlaying((prev) => !prev);
  }, [onEphemeralState, programPlaying, state]);

  const handleStepCut = useCallback(
    (direction: -1 | 1) => {
      onEphemeralState((current) => {
        const end = sequenceDurationMs(current);
        const points = new Set<number>([0]);
        for (const clip of getActiveClips(current)) {
          points.add(clip.startMs);
          points.add(clip.startMs + clip.durationMs);
        }
        for (const marker of current.markers ?? []) {
          if (marker.timeMs <= end) points.add(marker.timeMs);
        }
        const sorted = [...points].sort((a, b) => a - b);
        if (direction < 0) {
          const prev = [...sorted].reverse().find((t) => t < current.playheadMs);
          return { ...current, playheadMs: clampPlayheadMs(current, prev ?? 0) };
        }
        const next = sorted.find((t) => t > current.playheadMs);
        return {
          ...current,
          playheadMs: clampPlayheadMs(
            current,
            next ?? sorted[sorted.length - 1] ?? current.playheadMs,
          ),
        };
      });
    },
    [onEphemeralState],
  );

  // Focus escape (F6): jump focus cleanly between Editor Viewport and Media Rail.
  const handleFocusEscape = useCallback(() => {
    const active = document.activeElement;
    const railEl = railRef.current;
    const vpEl = viewportRef.current;
    if (railEl && active && railEl.contains(active)) {
      const firstVp = vpEl?.querySelector<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [tabindex="0"]',
      );
      firstVp?.focus();
    } else {
      const firstRail = railEl?.querySelector<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [tabindex="0"]',
      );
      firstRail?.focus();
    }
  }, []);

  // Global NLE keyboard shortcuts (never intercept when typing inside inputs).
  const handleWorkspaceKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === "F6") {
        event.preventDefault();
        handleFocusEscape();
        return;
      }

      const target = event.target as HTMLElement | null;
      const isEditingText =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (isEditingText) return;

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) onRedo();
        else onUndo();
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey) return;

      const key = event.key.toLowerCase();
      switch (key) {
        case "v":
          event.preventDefault();
          setToolMode("select");
          break;
        case "b":
          event.preventDefault();
          setToolMode("ripple");
          setTrimMode("ripple");
          break;
        case "n":
          event.preventDefault();
          setToolMode("ripple");
          setTrimMode("roll");
          break;
        case "y":
          event.preventDefault();
          setToolMode("ripple");
          setTrimMode("slip");
          break;
        case "u":
          event.preventDefault();
          setToolMode("ripple");
          setTrimMode("slide");
          break;
        case "r":
          event.preventDefault();
          setToolMode("ripple");
          setTrimMode("rate-stretch");
          break;
        case "c":
          event.preventDefault();
          if (state.selectedClipId) {
            handleSplitAt(state.selectedClipId, state.playheadMs);
          }
          setToolMode("razor");
          break;
        case "m":
          event.preventDefault();
          handleAddMarker();
          break;
        case "s":
          event.preventDefault();
          onEphemeralState((cur) => ({ ...cur, snapping: !isSnappingOn(cur) }));
          break;
        case "i":
          event.preventDefault();
          setSourceInMs(Math.min(sourcePlayheadMs, Math.max(0, sourceOutMs - 200)));
          break;
        case "o":
          event.preventDefault();
          setSourceOutMs(Math.max(sourcePlayheadMs, sourceInMs + 200));
          break;
        case ",":
          event.preventDefault();
          handleThreePointInsert();
          break;
        case ".":
          event.preventDefault();
          handleThreePointOverwrite();
          break;
        case "k":
        case " ":
          if (target?.tagName === "BUTTON" || target?.getAttribute("role") === "menuitem") {
            return;
          }
          event.preventDefault();
          handleToggleProgramPlay();
          break;
        case "j":
          event.preventDefault();
          handleStepCut(-1);
          break;
        case "l":
          event.preventDefault();
          handleStepCut(1);
          break;
      }
    },
    [
      handleAddMarker,
      handleFocusEscape,
      handleSplitAt,
      handleStepCut,
      handleThreePointInsert,
      handleThreePointOverwrite,
      handleToggleProgramPlay,
      onEphemeralState,
      onRedo,
      onUndo,
      sourceInMs,
      sourceOutMs,
      sourcePlayheadMs,
      state.playheadMs,
      state.selectedClipId,
    ],
  );

  const hasMediaClips = getActiveClips(state).length > 0;
  const captionsSynced = hasMediaClips && state.captions.length > 0;
  const projectTitle = state.projectName ?? "Untitled video";
  const aspect = state.aspect ?? "16:9";

  const bridgePillText =
    effectiveBridgeStatus === "blocked"
      ? "Origin Blocked"
      : effectiveBridgeStatus === "failed"
        ? "Engine Error"
        : "Ready";

  const captionCheckText = !hasMediaClips
    ? "508 Preflight: Add Media"
    : captionsSynced
      ? "508 Preflight: Captions Synced"
      : "508 Preflight: Needs Captions";

  const workspaceBody = (
    <>
      {/* Top StudioHeader */}
      <header className="fc-adv-header" data-testid="advanced-studio-header">
        <div className="fc-header-left">
          <button
            type="button"
            className="fc-hub-btn"
            onClick={onBackToHub ?? onBackToSimple}
          >
            &lt; Hub
          </button>
          <h1 className="sr-only">FinchVideo Advanced: {projectTitle || "Untitled video"}</h1>
          <input
            type="text"
            className="fc-project-title-input"
            aria-label="Project title"
            data-testid="advanced-project-title-input"
            value={projectTitle}
            placeholder="Untitled video"
            onChange={(event) =>
              onCommitState((cur) => ({ ...cur, projectName: event.target.value }))
            }
          />
          <span className="fc-adv-badge">
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
              <rect x="1.5" y="2.5" width="10" height="8" rx="1.4" stroke="currentColor" strokeWidth="1.2" />
              <path d="M4 2.5V10.5M9 2.5V10.5" stroke="currentColor" strokeWidth="1.1" />
            </svg>
            <span>FinchVideo Advanced</span>
          </span>

          <div className="fc-aspect-seg" role="group" aria-label="Stage aspect ratio">
            {ASPECTS.map((ratio) => (
              <button
                key={ratio}
                type="button"
                className={`fc-aspect-btn${aspect === ratio ? " is-active" : ""}`}
                aria-pressed={aspect === ratio}
                onClick={() => onCommitState((cur) => ({ ...cur, aspect: ratio }))}
              >
                {ratio}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="fc-icon-btn"
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            disabled={!canUndo}
            data-testid="advanced-undo-btn"
            onClick={onUndo}
          >
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
              <path
                d="M4.5 3.5L2 6L4.5 8.5M2.4 6H8.2C9.8 6 11 7.1 11 8.6C11 9.8 10 10.7 8.8 10.7H7.5"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          <button
            type="button"
            className="fc-icon-btn"
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
            disabled={!canRedo}
            data-testid="advanced-redo-btn"
            onClick={onRedo}
          >
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
              <path
                d="M8.5 3.5L11 6L8.5 8.5M10.6 6H4.8C3.2 6 2 7.1 2 8.6C2 9.8 3 10.7 4.2 10.7H5.5"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>

        <SimpleAdvancedModeSwitch
          mode="advanced"
          onModeChange={(nextMode) => {
            if (nextMode === "simple") onBackToSimple();
          }}
        />

        <div className="fc-header-right">
          <span className="fc-history-readout" data-testid="history-step-count">
            History: {historySteps} {historySteps === 1 ? "step" : "steps"}
          </span>

          <span
            className={`fc-508-pill${captionsSynced ? " is-passed" : " is-warn"}`}
            data-testid="section-508-pill"
          >
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
              <circle cx="6.5" cy="6.5" r="5" stroke="currentColor" strokeWidth="1.2" />
              <path d="M4.2 6.6L5.8 8.2L9 5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>{captionCheckText}</span>
          </span>

          {onSaveProject && (
            <button
              type="button"
              className="fc-share-btn"
              data-testid="advanced-save-project-btn"
              onClick={onSaveProject}
            >
              Save project
            </button>
          )}

          {onDownloadMp4 && (
            <button
              type="button"
              className="fc-share-btn"
              data-testid="advanced-download-mp4-btn"
              disabled={exporting}
              onClick={onDownloadMp4}
            >
              {exporting ? "Rendering MP4..." : "Download MP4"}
            </button>
          )}

          {showShareReview && (
            <ShareReviewEntry
              label="Share Review Link"
              className="fc-share-btn"
              testId="advanced-share-review-btn"
              tMs={state.playheadMs}
              onSeek={(ms) =>
                onEphemeralState((cur) => ({
                  ...cur,
                  playheadMs: clampPlayheadMs(cur, ms),
                }))
              }
              canManageShare={canManageShareReview}
            />
          )}

          {onSaveAndReturn && (
            <button
              type="button"
              className="fc-share-btn"
              data-testid="filmcraft-save-and-return-btn"
              disabled={exporting}
              onClick={onSaveAndReturn}
            >
              Save and Return
            </button>
          )}

          <button
            type="button"
            className="fc-save-export-btn"
            data-testid="advanced-save-export-btn"
            disabled={exporting}
            onClick={onExport}
          >
            <span>Save &amp; Export</span>
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
              <path
                d="M3.5 9.5L9.5 3.5M4.5 3.5H9.5V8.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      </header>

      {/* Main StudioWorkspaceRow */}
      <div className="fc-workspace-row">
        <FilmCraftAdvancedMediaRail
          items={libraryItems}
          activeSource={activeSource}
          onSourceChange={onSourceChange}
          selectedAssetId={selectedAssetId}
          onSelectAsset={handleSelectAsset}
          onInsertAsset={handleInsertAsset}
          onInsertAssetAtPlayhead={handleInsertAssetAtPlayhead}
          onUploadFiles={async (files) => {
            await onUploadFiles(files);
          }}
          listingSource={listingSource}
          browserCollapsed={browserCollapsed}
          onToggleBrowser={() => setBrowserCollapsed((c) => !c)}
          railRef={railRef}
          state={state}
          onSeek={(ms) =>
            onEphemeralState((cur) => ({
              ...cur,
              playheadMs: clampPlayheadMs(cur, ms),
            }))
          }
          onSelectClip={(clipId) =>
            onEphemeralState((cur) => ({ ...cur, selectedClipId: clipId }))
          }
          onAddMarker={handleAddMarker}
          onNestSelected={handleNestSelected}
          onOpenNestedSequence={(seqId) =>
            onEphemeralState((cur) => openNestedSequence(cur, seqId))
          }
          onExitNestedSequence={() =>
            onCommitState((cur) => exitNestedSequence(cur))
          }
          onAddTitleOverlay={(text, durationMs, syncCaption) =>
            onCommitState((cur) =>
              addTitleOverlayClip(cur, text, durationMs, syncCaption),
            )
          }
          onAddCaptionAtPlayhead={handleAddCaptionAtPlayhead}
          onCaptionText={(cueId, text) =>
            onCommitState((cur) => updateCaptionCue(cur, cueId, { text }))
          }
          onDeleteCaption={(cueId) =>
            onCommitState((cur) => deleteCaptionCue(cur, cueId))
          }
          onUpdateClip={(clipId, patch) =>
            onCommitState((cur) => updateClipProps(cur, clipId, patch))
          }
          onToggleAutoDuck={() =>
            onCommitState((cur) => ({
              ...cur,
              autoDuckMusic: !(cur.autoDuckMusic ?? true),
            }))
          }
          onOpenContextMenu={setContextMenu}
        />

        {/* Advanced Editor Viewport */}
        <div
          ref={viewportRef}
          className="fc-adv-viewport"
          data-testid="craft-host-viewport"
          data-status={effectiveBridgeStatus}
        >
          <div className="fc-bridge-bar" data-testid="iframe-bridge-bar">
            <div className="fc-bridge-bar-left">
              <span
                className={`fc-bridge-dot${effectiveBridgeStatus === "blocked" || effectiveBridgeStatus === "failed" ? " is-error" : ""}`}
                aria-hidden="true"
              />
              <span className="fc-bridge-title">FinchVideo Advanced Workspace</span>
              <span
                className={`fc-bridge-pill${effectiveBridgeStatus === "blocked" || effectiveBridgeStatus === "failed" ? " is-error" : ""}`}
              >
                {bridgePillText}
              </span>
              {dirty && <span className="fc-bridge-dirty">Unsaved</span>}
            </div>
            <button
              type="button"
              className="fc-bridge-f6-btn"
              onClick={handleFocusEscape}
            >
              Press F6 to switch focus between Rail and Editor
            </button>
          </div>

          {(effectiveBridgeStatus === "blocked" || effectiveBridgeStatus === "failed") && (
            <div className="fc-bridge-alert" role="alert">
              {effectiveBridgeError}
            </div>
          )}

          {!externalBridge && effectiveBridgeStatus !== "blocked" && frameUrl && (
            <iframe
              ref={iframeRef}
              title="FinchVideo editor runtime"
              src={frameUrl}
              className="fc-wasm-bridge-frame"
              data-testid="craft-host-frame"
              tabIndex={-1}
              aria-hidden="true"
              allow="cross-origin-isolated"
              sandbox="allow-scripts allow-same-origin allow-downloads"
            />
          )}

          <div className="fc-monitors-inspector-row">
            <FilmCraftAdvancedMonitors
              state={state}
              libraryItems={libraryItems}
              sourceAsset={sourceAsset}
              sourcePlayheadMs={sourcePlayheadMs}
              sourceInMs={sourceInMs}
              sourceOutMs={sourceOutMs}
              sourcePlaying={sourcePlaying}
              programPlaying={programPlaying}
              monitorView={monitorView}
              onMonitorViewChange={setMonitorView}
              onSourceSeek={setSourcePlayheadMs}
              onSourceTogglePlay={() => setSourcePlaying((p) => !p)}
              onMarkIn={() =>
                setSourceInMs(Math.min(sourcePlayheadMs, Math.max(0, sourceOutMs - 200)))
              }
              onMarkOut={() =>
                setSourceOutMs(Math.max(sourcePlayheadMs, sourceInMs + 200))
              }
              onThreePointInsert={handleThreePointInsert}
              onThreePointOverwrite={handleThreePointOverwrite}
              onProgramTogglePlay={handleToggleProgramPlay}
              onStepPrevCut={() => handleStepCut(-1)}
              onStepNextCut={() => handleStepCut(1)}
              onExitNestedSequence={() => onCommitState((cur) => exitNestedSequence(cur))}
              onAddMarker={handleAddMarker}
              onAddCaptionAtPlayhead={handleAddCaptionAtPlayhead}
              onOpenContextMenu={setContextMenu}
            />

            <FilmCraftAdvancedInspector
              state={state}
              trimMode={trimMode}
              onTrimModeChange={(nextTrim) => {
                setTrimMode(nextTrim);
                setToolMode("ripple");
              }}
              onTrimEdge={handleTrimClip}
              onUpdateClip={(clipId, patch) =>
                onCommitState((cur) => updateClipProps(cur, clipId, patch))
              }
              onToggleAutoDuck={() =>
                onCommitState((cur) => ({
                  ...cur,
                  autoDuckMusic: !(cur.autoDuckMusic ?? true),
                }))
              }
              onCaptionText={(cueId, text) =>
                onCommitState((cur) => updateCaptionCue(cur, cueId, { text }))
              }
              onAddCaptionAtPlayhead={handleAddCaptionAtPlayhead}
              onTranscribeClip={onTranscribeClip}
              transcribeState={transcribeState}
              onNestSelected={handleNestSelected}
              onOpenNestedSequence={(seqId) =>
                onEphemeralState((cur) => openNestedSequence(cur, seqId))
              }
              onExitNestedSequence={() =>
                onCommitState((cur) => exitNestedSequence(cur))
              }
            />
          </div>

          <FilmCraftAdvancedTimeline
            state={state}
            libraryItems={libraryItems}
            toolMode={toolMode}
            trimMode={trimMode}
            onToolModeChange={(nextTool) => {
              setToolMode(nextTool);
              if (nextTool === "ripple") setTrimMode("ripple");
            }}
            onSelectClip={(clipId) =>
              onEphemeralState((cur) => ({ ...cur, selectedClipId: clipId }))
            }
            onSeek={(ms) =>
              onEphemeralState((cur) => ({
                ...cur,
                playheadMs: clampPlayheadMs(cur, ms),
              }))
            }
            onMoveClip={(clipId, toStartMs, toTrackId) =>
              onCommitState((cur) => moveClipAdvanced(cur, clipId, toStartMs, toTrackId))
            }
            onTrimClip={handleTrimClip}
            onSplitAt={handleSplitAt}
            onDeleteClip={(clipId) =>
              onCommitState((cur) => deleteActiveClip(cur, clipId))
            }
            onDeleteCaption={(cueId) =>
              onCommitState((cur) => deleteCaptionCue(cur, cueId))
            }
            onRippleDeleteClip={(clipId) =>
              onCommitState((cur) => rippleDeleteActiveClip(cur, clipId))
            }
            onDuplicateClip={(clipId) =>
              onCommitState((cur) => duplicateActiveClip(cur, clipId))
            }
            onToggleMuteClip={(clipId) =>
              onCommitState((cur) => toggleMuteActiveClip(cur, clipId))
            }
            onNestClip={(clipId) =>
              onCommitState((cur) => createNestedSequence(cur, [clipId]))
            }
            onAddMarker={handleAddMarker}
            onToggleSnapping={() =>
              onEphemeralState((cur) => ({ ...cur, snapping: !isSnappingOn(cur) }))
            }
            onToggleLinkedSelection={() =>
              onEphemeralState((cur) => ({
                ...cur,
                linkedSelection: !isLinkedSelectionOn(cur),
              }))
            }
            onToggleSyncLock={(trackId) =>
              onCommitState((cur) => toggleTrackSyncLock(cur, trackId))
            }
            onToggleTrackHidden={(trackId) =>
              onEphemeralState((cur) => toggleTrackHidden(cur, trackId))
            }
            onDropLibraryAsset={handleDropLibraryAsset}
            onDropFilesOnTrack={(files, trackId, atMs) => {
              void handleDropFilesOnTrack(files, trackId, atMs);
            }}
            onOpenNestedSequence={(seqId) =>
              onEphemeralState((cur) => openNestedSequence(cur, seqId))
            }
            onExitNestedSequence={() =>
              onCommitState((cur) => exitNestedSequence(cur))
            }
            onFitZoom={() =>
              onEphemeralState((cur) => ({ ...cur, pxPerSecond: 25 }))
            }
            onSetZoom={(pxPerSecond) =>
              onEphemeralState((cur) => ({ ...cur, pxPerSecond }))
            }
            onOpenContextMenu={setContextMenu}
            demoOverlay={demoOverlay}
          />

          <div className="fc-status-live" aria-live="polite" data-testid="studio-next-note">
            {note && <span>{note}</span>}
          </div>
        </div>
      </div>

      <NleContextMenu
        menu={contextMenu}
        onClose={() => setContextMenu(null)}
        theme={theme}
      />
    </>
  );

  if (embeddedInMain && workspaceKeyDownRef) {
    workspaceKeyDownRef.current = handleWorkspaceKeyDown;
  }

  useEffect(() => {
    if (!embeddedInMain || !workspaceKeyDownRef) return;
    return () => {
      workspaceKeyDownRef.current = null;
    };
  }, [embeddedInMain, workspaceKeyDownRef]);

  if (embeddedInMain) {
    return (
      <div className="fc-adv-shell">
        {workspaceBody}
      </div>
    );
  }

  return (
    <main
      className="fc-adv-root"
      data-theme={theme}
      data-testid="filmcraft-advanced-editor"
      aria-label="FinchVideo Advanced NLE workspace"
      onKeyDown={handleWorkspaceKeyDown}
    >
      {workspaceBody}
    </main>
  );
}
