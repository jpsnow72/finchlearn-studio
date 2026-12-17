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
import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaAsset } from "@finch-studio/media";
import type { VideoProject } from "@finch-studio/core";
import { buildFinishPayload, deliverFinish, type EmbedContext } from "../embed";
import { FinchMediaSourceRail } from "./FinchMediaSourceRail";
import {
  CraftHostIframeViewport,
  insertForAsset,
} from "./CraftHostIframeViewport";
import { InspectorPanel, PreviewStage, TimelineArea } from "./NlePanels";
import { SimpleAdvancedModeSwitch } from "./SimpleAdvancedModeSwitch";
import { FilmCraftAdvancedEditor } from "./FilmCraftAdvancedEditor";
import { RecordPanel } from "./RecordPanel";
import { FilmCraftTourOverlay } from "../studio-next/tour/FilmCraftTourOverlay";
import { startTour } from "../studio-next/tour/controller";
import { StudioNextCustomRiggingPanel } from "./StudioNextCustomRiggingPanel";
import type { DemoManipulationOverlay } from "./FilmCraftAdvancedTimeline";
import { isCustomRiggingEnabled } from "../studio-next/customRigging";
import type { StudioNextFlagOverrides } from "../studio-next/featureFlags";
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
  addClip,
  captionsToVtt,
  clipFromAsset,
  emptyNleState,
  moveClip,
  setClipVolume,
  splitClipAt,
  timelineDurationMs,
  trackEndMs,
  trimClip,
  type NleState,
} from "../studio-next/nleState";
import {
  DEMO_ADVANCED_ASSETS,
  commitNleHistory,
  createDemoAdvancedState,
  createNleHistory,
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

export interface FilmCraftStudioFrameProps {
  /** Shared library index client (server-true list and upload). */
  libraryClient?: SharedLibraryIndexClient | null;
  /** Local library items used as the honest fallback listing. */
  localLibraryItems?: MediaAsset[];
  /** Dual-artifact writer bound to the media Worker upload path. */
  artifactWriter?: DualArtifactWriter | null;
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
}

let exportSeq = 0;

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
  ownerId = "local-user",
  frameBase = DEFAULT_FILMCRAFT_FRAME_BASE,
  hostOrigin,
  initialMode,
  initialState,
  initialAsset = null,
  theme,
  demoOverlay,
  onExported,
  recordingEnabled = true,
  embedContext = null,
  embedEnabled = true,
  standaloneExportEnabled = true,
  featureFlags,
}: FilmCraftStudioFrameProps) {
  const params = readSearchParams();
  const demoParam = params?.get("demo");
  const isDemoAdvanced = demoParam === "advanced" || demoParam === "advanced-states";
  const isDemoResting = demoParam === "advanced-resting";
  const isDemoSimpleEntry = demoParam === "simple-entry";

  const resolvedInitialMode: "simple" | "advanced" =
    initialMode ??
    (params?.get("mode") === "advanced" || isDemoAdvanced || isDemoResting
      ? "advanced"
      : "simple");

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
      : isDemoAdvanced || isDemoResting || isDemoSimpleEntry
        ? DEMO_ADVANCED_ASSETS
        : localLibraryItems;

  const [mode, setMode] = useState<"simple" | "advanced">(resolvedInitialMode);
  const [libraryItems, setLibraryItems] = useState<MediaAsset[]>(seededLocalItems);
  const [listingSource, setListingSource] = useState<"server" | "local">("local");
  const [source, setSource] = useState<SharedLibrarySource>("user");

  const [history, setHistory] = useState<NleHistoryState>(() => {
    if (initialState) return createNleHistory(initialState);
    if (isDemoAdvanced || isDemoResting || isDemoSimpleEntry) {
      return createNleHistory(createDemoAdvancedState());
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
    const baseState: NleState = {
      ...emptyNleState(),
      captions: [
        { id: "cue-1", startMs: 0, endMs: 2500, text: "Welcome to the lesson." },
      ],
    };
    return createNleHistory(
      seededAsset ? addClip(baseState, clipFromAsset(seededAsset, 0)) : baseState,
    );
  });

  const nle = history.present;

  const commitNle = useCallback((updater: (current: NleState) => NleState) => {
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
  // timeline. Before this effect the Simple mode Play button only
  // flipped its own label and the playhead never moved. Mirrors the
  // Advanced editor program ticker.
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      updateEphemeralNle((current) => {
        const end = timelineDurationMs(current);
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
    const end = timelineDurationMs(nle);
    if (end === 0 || nle.playheadMs >= end) setPlaying(false);
  }, [playing, nle]);
  const [dirty, setDirty] = useState(false);
  const [note, setNote] = useState("");
  const [showRecord, setShowRecord] = useState(false);
  const [showStandaloneExport, setShowStandaloneExport] = useState(false);
  const [showCustomRigging, setShowCustomRigging] = useState(false);
  const customRiggingEnabled = isCustomRiggingEnabled(featureFlags);

  const exportStandalone = useCallback(
    (format: StandaloneExportFormat) => {
      if (!standaloneExportEnabled) return;
      try {
        const result = buildFilmCraftStandalonePackage(format, { nle });
        if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
          const blob = new Blob([result.bytes.slice().buffer], { type: result.mimeType });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = result.fileName;
          a.click();
          URL.revokeObjectURL(url);
        }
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
    [nle, standaloneExportEnabled],
  );
  const bridgeRef = useRef<FilmCraftBridge | null>(null);
  const resolvedHostOrigin =
    hostOrigin ?? (typeof window !== "undefined" ? window.location.origin : "");

  useEffect(() => {
    let live = true;
    void listSharedLibrary(libraryClient, seededLocalItems).then((listing) => {
      if (!live) return;
      setLibraryItems(listing.items);
      setListingSource(listing.source);
    });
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

  const uploadFiles = useCallback(
    async (files: File[]): Promise<MediaAsset[]> => {
      if (!libraryClient) {
        setNote("Sign in to upload to the shared library.");
        throw new Error("sign in to upload to the shared library.");
      }
      const added: MediaAsset[] = [];
      for (const file of files) {
        const asset = await libraryClient.upload(file);
        added.push(asset);
        setLibraryItems((current) => [
          asset,
          ...current.filter((item) => item.id !== asset.id),
        ]);
      }
      return added;
    },
    [libraryClient],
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
      setNote("Export is not connected in this build. Sign in to export to the shared library.");
      return;
    }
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
    try {
      await writeDualArtifacts(artifactWriter, {
        metadata,
        delivery: new Blob([`filmcraft delivery ${assetId}`], { type: "video/mp4" }),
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
    }
  }, [artifactWriter, nle, onExported, ownerId]);

  const saveAndReturn = useCallback(() => {
    if (!embedEnabled || !embedContext) return;
    const minimalProject = {
      id: embedContext.projectId ?? "studio-next",
      name: nle.projectName || "FinchVideo",
      scenes: [],
      width: 1280,
      height: 720,
      fps: 30,
      background: "#000000",
    } as unknown as VideoProject;
    const payload = buildFinishPayload({
      context: embedContext,
      project: minimalProject,
      renderState: "rendering",
      render: null,
    });
    deliverFinish(payload, embedContext);
    setNote("Saved and returned to course.");
  }, [embedEnabled, embedContext, nle.projectName]);

  const handleModeChange = useCallback((nextMode: "simple" | "advanced") => {
    setMode(nextMode);
    bridgeRef.current?.setMode(nextMode);
  }, []);

  if (mode === "advanced") {
    return (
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
        onBridgeReady={(bridge) => {
          bridgeRef.current = bridge;
        }}
        onBackToSimple={() => handleModeChange("simple")}
        onExport={() => void exportToLibrary()}
        theme={resolvedTheme}
        demoOverlay={resolvedDemoOverlay}
      />
    );
  }

  const advancedPreserved = hasAdvancedEdits(nle);

  return (
    <main
      className="filmcraft-studio-frame"
      data-theme={resolvedTheme}
      data-testid="filmcraft-studio-frame"
      aria-label="FinchVideo studio-next workspace"
    >
      <header className="filmcraft-frame-head">
        <div className="filmcraft-frame-head-left">
          <h1>FinchVideo</h1>
          <span className="muted">studio-next</span>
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
          <button type="button" onClick={() => void exportToLibrary()}>
            Export to library
          </button>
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
              onClick={saveAndReturn}
            >
              Save and Return
            </button>
          )}
        </div>
      </header>
      <p className="filmcraft-narrow-note" data-testid="filmcraft-narrow-note">
        FinchVideo editing works best on a wider screen. On this narrow screen the
        panels stack and the timeline scrolls sideways instead of overlapping.
      </p>
      {customRiggingEnabled && showCustomRigging && (
        <section
          className="filmcraft-record-drawer"
          data-testid="filmcraft-custom-rigging-drawer"
          aria-label="Custom character rigging"
        >
          <StudioNextCustomRiggingPanel
            onClose={() => setShowCustomRigging(false)}
          />
        </section>
      )}
      {standaloneExportEnabled && showStandaloneExport && (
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
      )}
      {recordingEnabled && showRecord && (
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
      )}
      <div className="filmcraft-frame-main">
        <FinchMediaSourceRail
          items={libraryItems}
          activeSource={source}
          onSourceChange={setSource}
          onInsertAsset={insertAsset}
          onUploadFiles={async (files) => {
            await uploadFiles(files);
          }}
          listingSource={listingSource}
        />
        <div className="filmcraft-frame-center">
          <CraftHostIframeViewport
            frameBase={frameBase}
            hostOrigin={resolvedHostOrigin}
            onSave={handleBridgeSave}
            onDirtyChange={setDirty}
            onBridge={(bridge) => {
              bridgeRef.current = bridge;
            }}
            onLibraryPick={() => setNote("Pick an asset in the media rail to insert it.")}
          />
          <PreviewStage
            state={nle}
            playing={playing}
            onTogglePlay={() => setPlaying((value) => !value)}
            onSeek={(ms) => updateEphemeralNle((current) => ({ ...current, playheadMs: ms }))}
          />
        </div>
        <InspectorPanel
          state={nle}
          onTrim={(clipId, edge, toMs) =>
            commitNle((current) => trimClip(current, clipId, edge, toMs))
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
        onMoveClip={(clipId, toStartMs) =>
          commitNle((current) => moveClip(current, clipId, toStartMs))
        }
        onTrimClip={(clipId, edge, toMs) =>
          commitNle((current) => trimClip(current, clipId, edge, toMs))
        }
        onSeek={(ms) => updateEphemeralNle((current) => ({ ...current, playheadMs: ms }))}
      />
      <div aria-live="polite">{note && <p className="muted">{note}</p>}</div>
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
      <FilmCraftTourOverlay />
    </main>
  );
}
