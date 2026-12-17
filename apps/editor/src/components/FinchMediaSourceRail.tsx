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

export interface FinchMediaSourceRailProps {
  items: MediaAsset[];
  activeSource: SharedLibrarySource;
  onSourceChange: (source: SharedLibrarySource) => void;
  /** Insert an asset onto the timeline (double click or Insert). */
  onInsertAsset: (asset: MediaAsset) => void;
  /** Upload dropped files into the shared library. */
  onUploadFiles?: ((files: File[]) => Promise<void>) | undefined;
  listingSource?: "server" | "local";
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
  onUploadFiles,
  listingSource,
}: FinchMediaSourceRailProps) {
  const [query, setQuery] = useState("");
  const [draggingOver, setDraggingOver] = useState(false);
  const [uploadNote, setUploadNote] = useState("");
  const dragDepth = useRef(0);
  const visible = filterLibraryItems(items, activeSource, query);
  const activeLabel =
    SHARED_LIBRARY_SECTIONS.find((section) => section.source === activeSource)?.label ??
    "Course Media";

  const handleDrop = async (event: React.DragEvent) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDraggingOver(false);
    if (!onUploadFiles) return;
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length === 0) return;
    setUploadNote(`Uploading ${files.length} file${files.length === 1 ? "" : "s"}...`);
    try {
      await onUploadFiles(files);
      setUploadNote("Upload complete. The new asset is in the shared library.");
    } catch (err) {
      setUploadNote(
        `Upload failed: ${err instanceof Error ? err.message : "try again."}`,
      );
    }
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
        <input
          type="search"
          aria-label={`Search ${activeLabel}`}
          placeholder="Search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {listingSource === "local" && (
          <p className="muted finch-media-fallback">
            Showing this device&apos;s library. Sign in to see the shared library.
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
                  data-testid={`library-asset-${asset.id}`}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(
                      LIBRARY_ASSET_DRAG_TYPE,
                      libraryAssetDragData(asset),
                    );
                    event.dataTransfer.effectAllowed = "copy";
                  }}
                  onDoubleClick={() => onInsertAsset(asset)}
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
            Drop files to upload them to the shared library
          </div>
        )}
        <div aria-live="polite">
          {uploadNote && <p className="muted">{uploadNote}</p>}
        </div>
      </div>
    </div>
  );
}
