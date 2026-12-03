/**
 * FilmCraftAdvancedMediaRail (issue #527): the 72px StudioIconRail plus
 * 260px SharedMediaBrowser from Figma node 19:48.
 *
 * Reads the one shared media library across all 5 surfaces (Course Media R2,
 * Finch Stock, Unsplash, My Library). Supports drag to timeline, click to
 * load into the Source Monitor, double-click/Enter to insert on the timeline,
 * and drag-and-drop file upload to R2.
 *
 * Responsive decision (open-course-format #2057 Q1, recorded on #527):
 * Above 1280px the full 332px rail stays open to match frame 19-2; at
 * <= 1280px the 260px browser drawer collapses by default while the 72px
 * icon rail stays visible, and clicking any rail icon or toggle reopens it.
 */
import { useRef, useState } from "react";
import type { MediaAsset } from "@finch-studio/media";
import {
  LIBRARY_ASSET_DRAG_TYPE,
  libraryAssetDragData,
  type SharedLibrarySource,
} from "../studio-next/sharedLibrary";

export type RailCategory = "media" | "scenes" | "audio" | "text" | "captions" | "effects";
export type BrowserSourceTab = SharedLibrarySource | "my-library";

export interface FilmCraftAdvancedMediaRailProps {
  items: MediaAsset[];
  activeSource: SharedLibrarySource;
  onSourceChange: (source: SharedLibrarySource) => void;
  selectedAssetId: string | null;
  onSelectAsset: (asset: MediaAsset) => void;
  onInsertAsset: (asset: MediaAsset) => void;
  onUploadFiles?: ((files: File[]) => Promise<void>) | undefined;
  listingSource?: "server" | "local";
  browserCollapsed: boolean;
  onToggleBrowser: () => void;
  railRef?: React.RefObject<HTMLDivElement>;
}

const RAIL_CATEGORIES: { id: RailCategory; label: string }[] = [
  { id: "media", label: "Media" },
  { id: "scenes", label: "Scenes" },
  { id: "audio", label: "Audio" },
  { id: "text", label: "Text" },
  { id: "captions", label: "Captions" },
  { id: "effects", label: "Effects" },
];

const SOURCE_TABS: { id: BrowserSourceTab; label: string }[] = [
  { id: "user", label: "Course Media R2" },
  { id: "finch-stock", label: "Finch Stock" },
  { id: "unsplash", label: "Unsplash" },
  { id: "my-library", label: "My Library" },
];

function RailIcon({ id }: { id: RailCategory }) {
  switch (id) {
    case "media":
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <rect x="2.25" y="3.25" width="13.5" height="11.5" rx="2" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="6.5" cy="7.25" r="1.35" stroke="currentColor" strokeWidth="1.3" />
          <path d="M3.5 13L7.2 9.4L10 11.8L12.5 9.2L15 12.6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "scenes":
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <rect x="2.5" y="3" width="13" height="12" rx="2" stroke="currentColor" strokeWidth="1.4" />
          <path d="M6 3V15M12 3V15M2.5 7H6M12 7H15.5M2.5 11H6M12 11H15.5" stroke="currentColor" strokeWidth="1.3" />
        </svg>
      );
    case "audio":
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path d="M3 10V8M6 12.5V5.5M9 14.5V3.5M12 12V6M15 10.5V7.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case "text":
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path d="M3.5 4.5H14.5M9 4.5V14.5M6.5 14.5H11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case "captions":
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <rect x="2" y="3.5" width="14" height="11" rx="2" stroke="currentColor" strokeWidth="1.4" />
          <path d="M5 9.5H8.5M10.5 9.5H13M5 12H11" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      );
    case "effects":
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path d="M9 2.2L10.6 6.6L15 8.2L10.6 9.8L9 14.2L7.4 9.8L3 8.2L7.4 6.6L9 2.2Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      );
  }
}

function formatDurationBadge(ms?: number): string {
  if (!ms || ms <= 0) return "0:05";
  const secs = Math.round(ms / 1000);
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function assetThumbTone(asset: MediaAsset, index: number): string {
  if (asset.kind === "audio") {
    return asset.tags.some((t) => t.toLowerCase().includes("music"))
      ? "fc-thumb-music"
      : "fc-thumb-audio";
  }
  if (asset.kind === "image") {
    if (asset.tags.some((t) => t.toLowerCase().includes("slide"))) return "fc-thumb-slide";
    return index % 2 === 0 ? "fc-thumb-image-blue" : "fc-thumb-image-slate";
  }
  const tones = ["fc-thumb-video-indigo", "fc-thumb-video-navy", "fc-thumb-video-violet"];
  return tones[index % tones.length];
}

function assetKindLabel(asset: MediaAsset): string {
  if (asset.kind === "audio" && asset.tags.some((t) => t.toLowerCase().includes("music"))) {
    return "MUSIC";
  }
  if (asset.kind === "image" && asset.tags.some((t) => t.toLowerCase().includes("slide"))) {
    return "SLIDE";
  }
  return asset.kind.toUpperCase();
}

function assetMetaLine(asset: MediaAsset): string {
  if (asset.credit) return asset.credit;
  if (asset.tags.includes("PhotoCraft")) return "PhotoCraft · R2";
  if (asset.tags.includes("Alpha")) return "1080p · Alpha";
  if (asset.tags.includes("Source")) return `4K · ${formatDurationBadge(asset.durationMs)} · Source`;
  if (asset.kind === "audio" && asset.tags.some((t) => t.includes("LUFS"))) {
    return `-16 LUFS · ${formatDurationBadge(asset.durationMs)}`;
  }
  if (asset.kind === "audio") return `48kHz · ${formatDurationBadge(asset.durationMs)}`;
  return `1080p · ${formatDurationBadge(asset.durationMs)}`;
}

export function FilmCraftAdvancedMediaRail({
  items,
  activeSource,
  onSourceChange,
  selectedAssetId,
  onSelectAsset,
  onInsertAsset,
  onUploadFiles,
  listingSource,
  browserCollapsed,
  onToggleBrowser,
  railRef,
}: FilmCraftAdvancedMediaRailProps) {
  const [category, setCategory] = useState<RailCategory>("media");
  const [sourceTab, setSourceTab] = useState<BrowserSourceTab>(activeSource);
  const [kindFilter, setKindFilter] = useState<"all" | "video" | "audio" | "image">("all");
  const [query, setQuery] = useState("");
  const [draggingOver, setDraggingOver] = useState(false);
  const [uploadNote, setUploadNote] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepth = useRef(0);

  const handleSourceSelect = (tab: BrowserSourceTab) => {
    setSourceTab(tab);
    if (tab !== "my-library") onSourceChange(tab);
  };

  const q = query.trim().toLowerCase();
  const visible = items.filter((item) => {
    if (sourceTab !== "my-library" && item.source !== sourceTab) return false;
    if (category === "audio" && item.kind !== "audio") return false;
    if (kindFilter !== "all" && item.kind !== kindFilter) return false;
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      item.tags.some((t) => t.toLowerCase().includes(q))
    );
  });

  const activeSourceLabel =
    SOURCE_TABS.find((t) => t.id === sourceTab)?.label ?? "Course Media R2";

  const runUpload = async (files: File[]) => {
    if (files.length === 0) return;
    if (!onUploadFiles) {
      setUploadNote("Sign in to upload files to Course Media R2.");
      return;
    }
    setUploadNote(`Uploading ${files.length} file${files.length === 1 ? "" : "s"}...`);
    try {
      await onUploadFiles(files);
      setUploadNote("Upload complete. Asset added to Course Media R2.");
    } catch (err) {
      setUploadNote(`Upload failed: ${err instanceof Error ? err.message : "try again."}`);
    }
  };

  return (
    <aside
      ref={railRef}
      className={`fc-adv-rail${browserCollapsed ? " is-collapsed" : ""}${draggingOver ? " is-dragging" : ""}`}
      data-testid="finch-media-source-rail"
      aria-label="Finch media source rail"
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        dragDepth.current += 1;
        setDraggingOver(true);
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDraggingOver(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.files || event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        dragDepth.current = 0;
        setDraggingOver(false);
        void runUpload(Array.from(event.dataTransfer.files));
      }}
    >
      <nav className="fc-icon-rail" aria-label="Studio workspace tools">
        {RAIL_CATEGORIES.map((cat) => {
          const active = category === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              className={`fc-icon-rail-btn${active ? " is-active" : ""}`}
              aria-pressed={active}
              onClick={() => {
                setCategory(cat.id);
                if (browserCollapsed) onToggleBrowser();
              }}
            >
              <RailIcon id={cat.id} />
              <span>{cat.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          className="fc-icon-rail-toggle"
          aria-label={browserCollapsed ? "Expand Media Sources browser" : "Collapse Media Sources browser"}
          aria-expanded={!browserCollapsed}
          onClick={onToggleBrowser}
          title={browserCollapsed ? "Expand Media Sources" : "Collapse Media Sources"}
        >
          <span aria-hidden="true">{browserCollapsed ? "»" : "«"}</span>
        </button>
      </nav>

      {!browserCollapsed && (
        <div className="fc-media-browser" data-testid="shared-media-browser">
          <div className="fc-media-browser-head">
            <h2 className="fc-media-browser-title">Media Sources</h2>
            <span className="fc-r2-pill">Shared R2</span>
          </div>
          <p className="fc-media-browser-sub">One shared library across all 5 surfaces</p>

          <label className="fc-search-box">
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
              <circle cx="5.75" cy="5.75" r="4" stroke="currentColor" strokeWidth="1.3" />
              <path d="M8.9 8.9L11.75 11.75" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
            </svg>
            <input
              type="search"
              aria-label={`Search ${activeSourceLabel}`}
              placeholder={`Search ${activeSourceLabel}...`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>

          <div className="fc-source-grid" role="tablist" aria-label="Media sources">
            {SOURCE_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={sourceTab === tab.id}
                className={`fc-source-tab${sourceTab === tab.id ? " is-active" : ""}`}
                onClick={() => handleSourceSelect(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="fc-media-count-row">
            <span>
              {activeSourceLabel} · {visible.length} {visible.length === 1 ? "asset" : "assets"}
            </span>
            <select
              aria-label="Filter media kind"
              className="fc-kind-filter"
              value={kindFilter}
              onChange={(event) =>
                setKindFilter(event.target.value as "all" | "video" | "audio" | "image")
              }
            >
              <option value="all">All</option>
              <option value="video">Video</option>
              <option value="audio">Audio</option>
              <option value="image">Image</option>
            </select>
          </div>

          {listingSource === "local" && items.length === 0 && (
            <p className="fc-media-fallback">
              Showing this device&apos;s library. Sign in for the shared R2 index.
            </p>
          )}

          <div className="fc-asset-grid" role="list" aria-label="Media assets">
            {visible.length === 0 ? (
              <p className="fc-media-empty">No matching assets in {activeSourceLabel}.</p>
            ) : (
              visible.map((asset, index) => {
                const selected = selectedAssetId === asset.id;
                return (
                  <div
                    key={asset.id}
                    role="listitem"
                    className={`fc-asset-card${selected ? " is-selected" : ""}`}
                    tabIndex={0}
                    draggable
                    data-testid={`library-asset-${asset.id}`}
                    aria-label={`${asset.name}, ${assetKindLabel(asset)}, ${assetMetaLine(asset)}`}
                    onClick={() => onSelectAsset(asset)}
                    onDoubleClick={() => onInsertAsset(asset)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelectAsset(asset);
                        if (event.shiftKey) onInsertAsset(asset);
                      }
                    }}
                    onDragStart={(event) => {
                      event.dataTransfer.setData(
                        LIBRARY_ASSET_DRAG_TYPE,
                        libraryAssetDragData(asset),
                      );
                      event.dataTransfer.effectAllowed = "copy";
                    }}
                  >
                    <div className={`fc-asset-thumb ${assetThumbTone(asset, index)}`}>
                      <span className="fc-asset-thumb-orb" aria-hidden="true" />
                      <span className="fc-asset-kind-badge">{assetKindLabel(asset)}</span>
                    </div>
                    <span className="fc-asset-name" title={asset.name}>
                      {asset.name}
                    </span>
                    <span className="fc-asset-meta">{assetMetaLine(asset)}</span>
                  </div>
                );
              })
            )}
          </div>

          <div className="fc-media-spacer" />

          <button
            type="button"
            className="fc-upload-dropzone"
            data-testid="r2-upload-dropzone"
            onClick={() => fileInputRef.current?.click()}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M8 10.5V3M8 3L5 6M8 3L11 6M2.5 11.5V12.5C2.5 13.05 2.95 13.5 3.5 13.5H12.5C13.05 13.5 13.5 13.05 13.5 12.5V11.5"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span className="fc-upload-title">Drop files to upload to R2</span>
            <span className="fc-upload-sub">Or drag directly onto timeline tracks</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="sr-only"
            aria-label="Upload media files to Course Media R2"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              void runUpload(files);
              event.target.value = "";
            }}
          />
          {uploadNote && (
            <p className="fc-upload-note" aria-live="polite">
              {uploadNote}
            </p>
          )}
        </div>
      )}
    </aside>
  );
}
