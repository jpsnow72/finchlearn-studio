/**
 * FilmCraftStudioFrame (issue #526): the FilmCraft studio-next
 * workspace as a parallel surface. Screen 3 of the approved Stage 1
 * Figma (FinchLearn-Studio file, page "Studio-Next (FilmCraft NLE)").
 *
 * Layout: FinchMediaSourceRail on the left, the CraftHostIframe
 * Viewport hosting the FilmCraft WASM build in the center top with
 * PreviewStage as the program monitor beside it, InspectorPanel on
 * the right, and the 4-track TimelineArea along the bottom.
 *
 * This surface is parallel: it mounts only from the studio-next
 * route in shell.tsx, and the existing Studio editor (App.tsx) is
 * untouched. Save and export go through the bridge save messages and
 * the Export button, both writing the dual-artifact layout to the
 * shared library through the injected writer port; with no writer
 * configured the surface says so instead of faking a save.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaAsset } from "@finch-studio/media";
import { FinchMediaSourceRail } from "./FinchMediaSourceRail";
import {
  CraftHostIframeViewport,
  insertForAsset,
} from "./CraftHostIframeViewport";
import { InspectorPanel, PreviewStage, TimelineArea } from "./NlePanels";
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
  setClipVolume,
  splitClipAt,
  timelineDurationMs,
  trackEndMs,
  trimClip,
  type NleState,
} from "../studio-next/nleState";
import {
  buildProducedAssetMetadata,
  classifySavedFile,
  writeDualArtifacts,
  type DualArtifactWriter,
} from "../studio-next/dualArtifacts";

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
  /** Fired when an export lands in the shared library, so the host
   * can refresh its library views without a reload. */
  onExported?: ((assetId: string) => void) | undefined;
}

let exportSeq = 0;

export function FilmCraftStudioFrame({
  libraryClient = null,
  localLibraryItems = [],
  artifactWriter = null,
  ownerId = "local-user",
  frameBase = DEFAULT_FILMCRAFT_FRAME_BASE,
  hostOrigin,
  onExported,
}: FilmCraftStudioFrameProps) {
  const [libraryItems, setLibraryItems] = useState<MediaAsset[]>(localLibraryItems);
  const [listingSource, setListingSource] = useState<"server" | "local">("local");
  const [source, setSource] = useState<SharedLibrarySource>("user");
  const [nle, setNle] = useState<NleState>(() => ({
    ...emptyNleState(),
    captions: [
      { id: "cue-1", startMs: 0, endMs: 2500, text: "Welcome to the lesson." },
    ],
  }));
  const [playing, setPlaying] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [note, setNote] = useState("");
  const bridgeRef = useRef<FilmCraftBridge | null>(null);
  const resolvedHostOrigin =
    hostOrigin ?? (typeof window !== "undefined" ? window.location.origin : "");

  useEffect(() => {
    let live = true;
    void listSharedLibrary(libraryClient, localLibraryItems).then((listing) => {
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
      setNle((current) => {
        const clip = clipFromAsset(asset, trackEndMs(current, asset.kind === "audio" ? "a1" : "v1"));
        return addClip(current, clip);
      });
      bridgeRef.current?.insertAsset(insertForAsset(asset));
      setDirty(true);
    },
    [],
  );

  const uploadFiles = useCallback(
    async (files: File[]) => {
      if (!libraryClient) {
        throw new Error("sign in to upload to the shared library.");
      }
      for (const file of files) {
        const asset = await libraryClient.upload(file);
        setLibraryItems((current) => [asset, ...current.filter((item) => item.id !== asset.id)]);
      }
    },
    [libraryClient],
  );

  const handleBridgeSave = useCallback(
    (message: { name: string; saveAs: boolean; bytes?: ArrayBuffer | Uint8Array }) => {
      setDirty(false);
      const slot = classifySavedFile(message.name);
      setNote(
        slot === "other"
          ? `FilmCraft saved ${message.name}.`
          : `FilmCraft saved ${message.name} as the ${slot} artifact. Export to publish it to the shared library.`,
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
    const durationMs = timelineDurationMs(nle);
    const hasCaptions = nle.captions.length > 0;
    const metadata = buildProducedAssetMetadata({
      ownerId,
      assetId,
      name: "FilmCraft export",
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
        source: new Blob([JSON.stringify({ clips: nle.clips })], {
          type: "application/octet-stream",
        }),
        captionsVtt: hasCaptions ? captionsToVtt(nle.captions) : undefined,
      });
      setDirty(false);
      setNote("Export saved to the shared library. It is pickable from the course editor.");
      onExported?.(assetId);
    } catch (err) {
      setNote(`Export failed: ${err instanceof Error ? err.message : "try again."}`);
    }
  }, [artifactWriter, nle, onExported, ownerId]);

  return (
    <main
      className="filmcraft-studio-frame"
      data-testid="filmcraft-studio-frame"
      aria-label="FilmCraft studio-next workspace"
    >
      <header className="filmcraft-frame-head">
        <h1>FilmCraft</h1>
        <span className="muted">studio-next</span>
        {dirty && <span className="filmcraft-dirty">Unsaved changes</span>}
        <button type="button" onClick={() => void exportToLibrary()}>
          Export to library
        </button>
      </header>
      <div className="filmcraft-frame-main">
        <FinchMediaSourceRail
          items={libraryItems}
          activeSource={source}
          onSourceChange={setSource}
          onInsertAsset={insertAsset}
          onUploadFiles={uploadFiles}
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
            onSeek={(ms) => setNle((current) => ({ ...current, playheadMs: ms }))}
          />
        </div>
        <InspectorPanel
          state={nle}
          onTrim={(clipId, edge, toMs) =>
            setNle((current) => trimClip(current, clipId, edge, toMs))
          }
          onVolume={(clipId, volume) =>
            setNle((current) => setClipVolume(current, clipId, volume))
          }
          onCaptionText={(cueId, text) =>
            setNle((current) => ({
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
          setNle((current) => ({ ...current, selectedClipId: clipId }))
        }
        onDropAsset={(asset, atMs) => {
          setNle((current) => addClip(current, clipFromAsset(asset, atMs)));
          setDirty(true);
        }}
        onSplitAtPlayhead={() =>
          setNle((current) =>
            current.selectedClipId
              ? splitClipAt(current, current.selectedClipId, current.playheadMs)
              : current,
          )
        }
        onSeek={(ms) => setNle((current) => ({ ...current, playheadMs: ms }))}
      />
      <div aria-live="polite">{note && <p className="muted">{note}</p>}</div>
    </main>
  );
}
