/**
 * FinchMediaSourceRail (issue #526): the 72px icon rail and the
 * 3-source media browser from the FilmCraftStudioFrame frame.
 *
 * The rail switches between Course Media (the user's R2 library),
 * Finch Stock and Unsplash, all reading the one shared library
 * (studio-next/sharedLibrary). Assets drag from the browser onto the
 * timeline (the drag payload is the shared library asset id), and
 * files drag onto the rail itself to upload into the library.
 * Theme tokens only (studio.css variables); no freelance styling.
 */
import { useRef, useState } from "react";
import type { MediaAsset } from "@finch-studio/media";
import {
  LIBRARY_ASSET_DRAG_TYPE,
  SHARED_LIBRARY_SECTIONS,
  filterLibraryItems,
  libraryAssetDragData,
  type SharedLibrarySource,
} from "../studio-next/sharedLibrary";
import {
  anchorPositionFromElement,
  isKeyboardContextMenuEvent,
  type NleContextMenuItem,
  type NleContextMenuState,
} from "./NleContextMenu";

export interface FinchMediaSourceRailProps {
  items: MediaAsset[];
  activeSource: SharedLibrarySource;
  onSourceChange: (source: SharedLibrarySource) => void;
  /** Insert an asset onto the end of the timeline (double click or Insert). */
  onInsertAsset: (asset: MediaAsset) => void;
  /** Insert an asset at the current playhead time. */
  onInsertAssetAtPlayhead?: ((asset: MediaAsset) => void) | undefined;
  /** Upload selected or dropped files into the library. */
  onUploadFiles?: ((files: File[]) => Promise<void>) | undefined;
  listingSource?: "server" | "local";
  onOpenContextMenu?: ((menu: NleContextMenuState) => void) | undefined;
}

const SOURCE_GLYPHS: Record<SharedLibrarySource, string> = {
  user: "▦",
  "finch-stock": "✦",
  unsplash: "◐",
};

export function FinchMediaSourceRail({
  items,
  activeSource,
  onSourceChange,
  onInsertAsset,
  onInsertAssetAtPlayhead,
  onUploadFiles,
  listingSource,
  onOpenContextMenu,
}: FinchMediaSourceRailProps) {
  const [query, setQuery] = useState("");
  const [draggingOver, setDraggingOver] = useState(false);
  const [uploadNote, setUploadNote] = useState("");
  const dragDepth = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const visible = filterLibraryItems(items, activeSource, query);
  const activeLabel =
    SHARED_LIBRARY_SECTIONS.find((section) => section.source === activeSource)?.label ??
    "Course Media";

  const runUpload = async (files: File[]) => {
    if (!onUploadFiles || files.length === 0) return;
    setUploadNote(`Adding ${files.length} file${files.length === 1 ? "" : "s"}...`);
    try {
      await onUploadFiles(files);
      setUploadNote(
        listingSource === "server"
          ? "Upload complete. Added to your shared Course Media library."
          : "Video ready in Course Media on this device.",
      );
    } catch (err) {
      setUploadNote(
        `Upload failed: ${err instanceof Error ? err.message : "try again."}`,
      );
    }
  };

  const handleDrop = async (event: React.DragEvent) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDraggingOver(false);
    if (!onUploadFiles) return;
    const files = Array.from(event.dataTransfer?.files ?? []);
    await runUpload(files);
  };

  const openAssetMenu = (
    asset: MediaAsset,
    coords: { x: number; y: number },
    returnFocusEl: HTMLElement | null,
  ) => {
    if (!onOpenContextMenu) return;
    const menuItems: NleContextMenuItem[] = [
      {
        id: "insert-at-playhead",
        label: "Insert at playhead",
        onSelect: () =>
          onInsertAssetAtPlayhead ? onInsertAssetAtPlayhead(asset) : onInsertAsset(asset),
      },
      {
        id: "append-to-timeline",
        label: "Add to end of timeline",
        onSelect: () => onInsertAsset(asset),
      },
    ];
    onOpenContextMenu({
      x: coords.x,
      y: coords.y,
      title: asset.name,
      items: menuItems,
      returnFocusEl,
    });
  };

  return (
    <div
      className={`finch-media-rail${draggingOver ? " is-dragging" : ""}`}
      data-testid="finch-media-source-rail"
      onDragEnter={(event) => {
        if (!onUploadFiles) return;
        event.preventDefault();
        dragDepth.current += 1;
        setDraggingOver(true);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDraggingOver(false);
      }}
      onDrop={(event) => void handleDrop(event)}
    >
      <div className="finch-media-rail-icons" role="tablist" aria-label="Media sources">
        {SHARED_LIBRARY_SECTIONS.map((section) => (
          <button
            key={section.source}
            type="button"
            role="tab"
            aria-selected={activeSource === section.source}
            aria-label={section.label}
            title={section.label}
            className={`finch-media-rail-icon${activeSource === section.source ? " active" : ""}`}
            onClick={() => onSourceChange(section.source)}
          >
            <span aria-hidden="true">{SOURCE_GLYPHS[section.source]}</span>
          </button>
        ))}
      </div>
      <div className="finch-media-browser">
        <div className="panel-title">{activeLabel}</div>
        {onUploadFiles && activeSource === "user" && (
          <div className="finch-media-upload-box" data-testid="simple-rail-dropzone">
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*,audio/*,image/*"
              multiple
              aria-label="Choose video, audio, or image files"
              data-testid="simple-rail-file-input"
              className="sr-only"
              onChange={(event) => {
                const picked = Array.from(event.target.files ?? []);
                event.target.value = "";
                void runUpload(picked);
              }}
            />
            <button
              type="button"
              className="finch-upload-cta-btn"
              data-testid="simple-rail-upload-btn"
              onClick={() => fileInputRef.current?.click()}
            >
              Upload video
            </button>
            <span className="muted finch-upload-drop-hint">
              or drop MP4, WebM, audio, or image files here
            </span>
          </div>
        )}
        <input
          type="search"
          aria-label={`Search ${activeLabel}`}
          placeholder="Search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {listingSource === "local" && (
          <p className="muted finch-media-fallback">
            Showing this device&apos;s library. Sign in to sync with your shared library.
          </p>
        )}
        {visible.length === 0 ? (
          <p className="muted">No assets in {activeLabel} yet.</p>
        ) : (
          <ul className="finch-media-list">
            {visible.map((asset) => (
              <li key={asset.id}>
                <div
                  className="finch-media-card"
                  draggable
                  tabIndex={0}
                  role="group"
                  aria-label={`${asset.name} (${asset.kind})`}
                  data-testid={`library-asset-${asset.id}`}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(
                      LIBRARY_ASSET_DRAG_TYPE,
                      libraryAssetDragData(asset),
                    );
                    event.dataTransfer.effectAllowed = "copy";
                  }}
                  onDoubleClick={() => onInsertAsset(asset)}
                  onContextMenu={(event) => {
                    if (!onOpenContextMenu) return;
                    event.preventDefault();
                    event.stopPropagation();
                    openAssetMenu(
                      asset,
                      { x: event.clientX, y: event.clientY },
                      event.currentTarget,
                    );
                  }}
                  onKeyDown={(event) => {
                    if (isKeyboardContextMenuEvent(event)) {
                      event.preventDefault();
                      event.stopPropagation();
                      openAssetMenu(
                        asset,
                        anchorPositionFromElement(event.currentTarget),
                        event.currentTarget,
                      );
                    }
                  }}
                >
                  <span className="finch-media-card-name" title={asset.name}>
                    {asset.name}
                  </span>
                  <span className="muted finch-media-card-kind">
                    {asset.kind}
                    {asset.credit ? ` · ${asset.credit}` : ""}
                  </span>
                  <button
                    type="button"
                    aria-label={`Insert ${asset.name} on the timeline`}
                    onClick={() => onInsertAsset(asset)}
                  >
                    Insert
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {draggingOver && onUploadFiles && (
          <div className="finch-media-drop-overlay" aria-hidden="true">
            Drop files to add them to Course Media
          </div>
        )}
        <div aria-live="polite">
          {uploadNote && <p className="muted">{uploadNote}</p>}
        </div>
      </div>
    </div>
  );
}
