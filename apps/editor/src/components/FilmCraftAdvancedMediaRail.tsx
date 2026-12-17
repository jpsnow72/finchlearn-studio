/**
 * FilmCraftAdvancedMediaRail (issues #527 and #597): the 72px StudioIconRail
 * plus 260px Workspace Panel drawer.
 *
 * Every rail category (Media, Scenes, Audio, Text, Captions, Effects) opens
 * its own named panel with working controls wired to the shared NleState.
 */
import { useRef, useState } from "react";
import type { MediaAsset } from "@finch-studio/media";
import {
  LIBRARY_ASSET_DRAG_TYPE,
  libraryAssetDragData,
  type SharedLibrarySource,
} from "../studio-next/sharedLibrary";
import {
  formatTimecodeCs,
  getActiveClips,
  getActiveNestedSequence,
} from "../studio-next/nleAdvanced";
import type { NleClip, NleColorGrade, NleState } from "../studio-next/nleState";
import {
  anchorPositionFromElement,
  isKeyboardContextMenuEvent,
  type NleContextMenuItem,
  type NleContextMenuState,
} from "./NleContextMenu";

export type RailCategory = "media" | "scenes" | "audio" | "text" | "captions" | "effects";
export type BrowserSourceTab = SharedLibrarySource | "my-library";

export interface FilmCraftAdvancedMediaRailProps {
  items: MediaAsset[];
  activeSource: SharedLibrarySource;
  onSourceChange: (source: SharedLibrarySource) => void;
  selectedAssetId: string | null;
  onSelectAsset: (asset: MediaAsset) => void;
  onInsertAsset: (asset: MediaAsset) => void;
  onInsertAssetAtPlayhead?: ((asset: MediaAsset) => void) | undefined;
  onUploadFiles?: ((files: File[]) => Promise<void>) | undefined;
  listingSource?: "server" | "local";
  browserCollapsed: boolean;
  onToggleBrowser: () => void;
  railRef?: React.RefObject<HTMLDivElement>;
  state: NleState;
  onSeek: (ms: number) => void;
  onSelectClip: (clipId: string) => void;
  onAddMarker: () => void;
  onNestSelected: () => void;
  onOpenNestedSequence: (sequenceId: string) => void;
  onExitNestedSequence: () => void;
  onAddTitleOverlay: (text: string, durationMs: number, syncCaption: boolean) => void;
  onAddCaptionAtPlayhead: () => void;
  onCaptionText: (cueId: string, text: string) => void;
  onDeleteCaption: (cueId: string) => void;
  onUpdateClip: (
    clipId: string,
    patch: Partial<Pick<NleClip, "scale" | "opacity" | "speed" | "colorGrade" | "volume">>,
  ) => void;
  onToggleAutoDuck: () => void;
  onOpenContextMenu?: ((menu: NleContextMenuState) => void) | undefined;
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
  { id: "user", label: "Course Media" },
  { id: "finch-stock", label: "Finch Stock" },
  { id: "unsplash", label: "Unsplash" },
  { id: "my-library", label: "My Library" },
];

const COLOR_GRADES: { id: NleColorGrade; label: string }[] = [
  { id: "neutral", label: "Neutral" },
  { id: "crisp", label: "Crisp" },
  { id: "warm", label: "Warm" },
  { id: "teal", label: "Teal" },
];

const SPEED_PRESETS = [0.5, 1, 1.5, 2] as const;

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
  if (asset.tags.includes("PhotoCraft")) return "FinchPhoto";
  if (asset.tags.includes("Alpha")) return "1080p · Alpha";
  if (asset.tags.includes("Source")) return `4K · ${formatDurationBadge(asset.durationMs)}`;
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
  onInsertAssetAtPlayhead,
  onUploadFiles,
  listingSource,
  browserCollapsed,
  onToggleBrowser,
  railRef,
  state,
  onSeek,
  onSelectClip,
  onAddMarker,
  onNestSelected,
  onOpenNestedSequence,
  onExitNestedSequence,
  onAddTitleOverlay,
  onAddCaptionAtPlayhead,
  onCaptionText,
  onDeleteCaption,
  onUpdateClip,
  onToggleAutoDuck,
  onOpenContextMenu,
}: FilmCraftAdvancedMediaRailProps) {
  const [category, setCategory] = useState<RailCategory>("media");
  const [sourceTab, setSourceTab] = useState<BrowserSourceTab>(activeSource);
  const [kindFilter, setKindFilter] = useState<"all" | "video" | "audio" | "image">("all");
  const [query, setQuery] = useState("");
  const [draggingOver, setDraggingOver] = useState(false);
  const [uploadNote, setUploadNote] = useState("");
  const [titleDraft, setTitleDraft] = useState("Key Takeaway");
  const [titleDurationSec, setTitleDurationSec] = useState(4);
  const [titleSyncCaption, setTitleSyncCaption] = useState(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepth = useRef(0);

  const handleSourceSelect = (tab: BrowserSourceTab) => {
    setSourceTab(tab);
    if (tab !== "my-library") onSourceChange(tab);
  };

  const q = query.trim().toLowerCase();
  const visible = items.filter((item) => {
    if (sourceTab !== "my-library" && item.source !== sourceTab) return false;
    if (kindFilter !== "all" && item.kind !== kindFilter) return false;
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      item.tags.some((t) => t.toLowerCase().includes(q))
    );
  });

  const audioAssets = items.filter((item) => item.kind === "audio");
  const activeClips = getActiveClips(state);
  const activeNested = getActiveNestedSequence(state);
  const activeClip =
    activeClips.find((c) => c.id === state.selectedClipId) ?? activeClips[0] ?? null;
  const titleClips = activeClips.filter((c) => c.assetId.startsWith("title:"));
  const autoDuck = state.autoDuckMusic ?? true;

  const activeSourceLabel =
    SOURCE_TABS.find((t) => t.id === sourceTab)?.label ?? "Course Media";

  const runUpload = async (files: File[]) => {
    if (files.length === 0) return;
    if (!onUploadFiles) {
      setUploadNote("Sign in to upload files to Course Media.");
      return;
    }
    setUploadNote(`Adding ${files.length} file${files.length === 1 ? "" : "s"}...`);
    try {
      await onUploadFiles(files);
      setUploadNote(
        listingSource === "server"
          ? "Upload complete. Asset added to Course Media."
          : "Media added on this device.",
      );
    } catch (err) {
      setUploadNote(`Upload failed: ${err instanceof Error ? err.message : "try again."}`);
    }
  };

  const openAssetContextMenu = (
    asset: MediaAsset,
    coords: { x: number; y: number },
    returnFocusEl: HTMLElement | null,
  ) => {
    if (!onOpenContextMenu) return;
    const menuItems: NleContextMenuItem[] = [
      {
        id: "load-in-source",
        label: "Load in Source Monitor",
        onSelect: () => onSelectAsset(asset),
      },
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

  const renderAssetCard = (asset: MediaAsset, index: number) => {
    const selected = selectedAssetId === asset.id;
    return (
      <div
        key={asset.id}
        role="listitem"
        className={`fc-asset-card${selected ? " is-selected" : ""}`}
        tabIndex={0}
        draggable
        data-testid={`library-asset-${asset.id}`}
        onClick={() => onSelectAsset(asset)}
        onDoubleClick={() => onInsertAsset(asset)}
        onContextMenu={(event) => {
          if (!onOpenContextMenu) return;
          event.preventDefault();
          event.stopPropagation();
          openAssetContextMenu(
            asset,
            { x: event.clientX, y: event.clientY },
            event.currentTarget,
          );
        }}
        onKeyDown={(event) => {
          if (isKeyboardContextMenuEvent(event)) {
            event.preventDefault();
            event.stopPropagation();
            openAssetContextMenu(
              asset,
              anchorPositionFromElement(event.currentTarget),
              event.currentTarget,
            );
          } else if (event.key === "Enter" || event.key === " ") {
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
              data-testid={`rail-category-${cat.id}`}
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
          aria-label={browserCollapsed ? "Expand workspace drawer" : "Collapse workspace drawer"}
          aria-expanded={!browserCollapsed}
          onClick={onToggleBrowser}
          title={browserCollapsed ? "Expand drawer" : "Collapse drawer"}
        >
          <span aria-hidden="true">{browserCollapsed ? "»" : "«"}</span>
        </button>
      </nav>

      {!browserCollapsed && (
        <div
          className="fc-media-browser"
          data-testid="shared-media-browser"
          data-panel={category}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*,audio/*,image/*"
            multiple
            className="sr-only"
            aria-label="Upload media files"
            data-testid="advanced-rail-file-input"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              void runUpload(files);
              event.target.value = "";
            }}
          />

          {category === "media" && (
            <div className="fc-rail-panel" data-testid="rail-panel-media">
              <div className="fc-media-browser-head">
                <h2 className="fc-media-browser-title">Media</h2>
                <span className="fc-r2-pill">
                  {listingSource === "server" ? "Shared Library" : "Local Library"}
                </span>
              </div>
              <p className="fc-media-browser-sub">Shared across Simple and Advanced</p>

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
                  Showing this device&apos;s library. Sign in to sync your shared library.
                </p>
              )}

              {visible.length === 0 ? (
                <p className="fc-media-empty">No matching assets in {activeSourceLabel}.</p>
              ) : (
                <div className="fc-asset-grid" role="list" aria-label="Media assets">
                  {visible.map((asset, index) => renderAssetCard(asset, index))}
                </div>
              )}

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
                <span className="fc-upload-title">Upload or drop media files</span>
                <span className="fc-upload-sub">Or drag directly onto timeline tracks</span>
              </button>
            </div>
          )}

          {category === "scenes" && (
            <div className="fc-rail-panel" data-testid="rail-panel-scenes">
              <div className="fc-media-browser-head">
                <h2 className="fc-media-browser-title">Scenes</h2>
                <span className="fc-r2-pill">{activeClips.length} clips</span>
              </div>
              <p className="fc-media-browser-sub">
                {activeNested
                  ? `Editing ${activeNested.name}`
                  : "Sequence clips, markers, and nested groups"}
              </p>

              <div className="fc-rail-action-row">
                <button
                  type="button"
                  className="fc-tp-btn is-accent"
                  data-testid="rail-scenes-add-marker-btn"
                  onClick={onAddMarker}
                >
                  + Add Marker
                </button>
                {activeNested ? (
                  <button
                    type="button"
                    className="fc-tp-btn"
                    onClick={onExitNestedSequence}
                  >
                    Main Sequence
                  </button>
                ) : (
                  <button
                    type="button"
                    className="fc-tp-btn"
                    data-testid="rail-scenes-nest-btn"
                    disabled={!activeClip || activeClip.kind === "nested"}
                    onClick={onNestSelected}
                  >
                    Nest Selected
                  </button>
                )}
              </div>

              <div className="fc-rail-section-label">Timeline Clips</div>
              {activeClips.length === 0 ? (
                <p className="fc-media-empty">
                  No clips on the timeline yet. Switch to Media to upload or insert a clip.
                </p>
              ) : (
                <ul className="fc-rail-item-list">
                  {activeClips.map((clip) => (
                    <li key={clip.id} className="fc-rail-list-row">
                      <button
                        type="button"
                        className={`fc-rail-jump-btn${state.selectedClipId === clip.id ? " is-active" : ""}`}
                        onClick={() => {
                          onSelectClip(clip.id);
                          onSeek(clip.startMs);
                        }}
                      >
                        <span>{clip.name}</span>
                        <span className="fc-field-mono">
                          {clip.trackId.toUpperCase()} · {formatTimecodeCs(clip.startMs)}
                        </span>
                      </button>
                      {clip.nestedSequenceId && (
                        <button
                          type="button"
                          className="fc-tp-btn"
                          onClick={() => onOpenNestedSequence(clip.nestedSequenceId!)}
                        >
                          Open
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              <div className="fc-rail-section-label">Markers</div>
              {(state.markers ?? []).length === 0 ? (
                <p className="fc-media-empty">No markers yet. Click + Add Marker at any cue point.</p>
              ) : (
                <ul className="fc-rail-item-list">
                  {(state.markers ?? []).map((marker) => (
                    <li key={marker.id} className="fc-rail-list-row">
                      <button
                        type="button"
                        className="fc-rail-jump-btn"
                        onClick={() => onSeek(marker.timeMs)}
                      >
                        <span>{marker.label}</span>
                        <span className="fc-field-mono">{formatTimecodeCs(marker.timeMs)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {category === "audio" && (
            <div className="fc-rail-panel" data-testid="rail-panel-audio">
              <div className="fc-media-browser-head">
                <h2 className="fc-media-browser-title">Audio</h2>
                <span className="fc-r2-pill">{audioAssets.length} tracks</span>
              </div>
              <p className="fc-media-browser-sub">Voiceover, music bed, and ducking controls</p>

              <div className="fc-inspector-card">
                <div className="fc-duck-row">
                  <span>Auto-Duck Music (-12 dB)</span>
                  <button
                    type="button"
                    role="switch"
                    data-testid="rail-audio-autoduck-switch"
                    aria-checked={autoDuck}
                    aria-label="Auto-Duck Music (-12 dB)"
                    className={`fc-switch${autoDuck ? " is-on" : ""}`}
                    onClick={onToggleAutoDuck}
                  >
                    <span className="fc-switch-thumb" aria-hidden="true" />
                  </button>
                </div>
                {activeClip ? (
                  <label className="fc-audio-slider-label">
                    <span>
                      {activeClip.name} Gain ({Math.round(activeClip.volume * 100)}%)
                    </span>
                    <input
                      type="range"
                      data-testid="rail-audio-volume-slider"
                      aria-label="Selected clip audio gain"
                      min={0}
                      max={1}
                      step={0.05}
                      value={activeClip.volume}
                      onChange={(event) =>
                        onUpdateClip(activeClip.id, { volume: Number(event.target.value) })
                      }
                    />
                  </label>
                ) : (
                  <p className="fc-media-empty">Select a clip to adjust its audio level.</p>
                )}
              </div>

              <div className="fc-rail-section-label">Audio Library</div>
              {audioAssets.length === 0 ? (
                <p className="fc-media-empty">
                  No audio files loaded yet. Upload a voiceover or music file below.
                </p>
              ) : (
                <div className="fc-asset-grid" role="list" aria-label="Audio assets">
                  {audioAssets.map((asset, index) => renderAssetCard(asset, index))}
                </div>
              )}

              <button
                type="button"
                className="fc-tp-btn is-accent"
                onClick={() => fileInputRef.current?.click()}
              >
                Upload Audio File
              </button>
            </div>
          )}

          {category === "text" && (
            <div className="fc-rail-panel" data-testid="rail-panel-text">
              <div className="fc-media-browser-head">
                <h2 className="fc-media-browser-title">Text</h2>
                <span className="fc-r2-pill">V2 Overlay</span>
              </div>
              <p className="fc-media-browser-sub">Add title cards and lower-third callouts</p>

              <div className="fc-inspector-card">
                <label className="fc-rail-field-label">
                  <span>Title text</span>
                  <input
                    type="text"
                    className="fc-rail-text-input"
                    data-testid="rail-text-input"
                    aria-label="Title text"
                    value={titleDraft}
                    placeholder="Enter title or callout..."
                    onChange={(event) => setTitleDraft(event.target.value)}
                  />
                </label>

                <label className="fc-rail-field-label">
                  <span>Duration (seconds)</span>
                  <input
                    type="number"
                    className="fc-rail-text-input"
                    data-testid="rail-text-duration-input"
                    aria-label="Duration (seconds)"
                    min={1}
                    max={60}
                    step={0.5}
                    value={titleDurationSec}
                    onChange={(event) =>
                      setTitleDurationSec(Math.max(1, Number(event.target.value) || 4))
                    }
                  />
                </label>

                <label className="fc-rail-checkbox-row">
                  <input
                    type="checkbox"
                    data-testid="rail-text-sync-caption"
                    checked={titleSyncCaption}
                    onChange={(event) => setTitleSyncCaption(event.target.checked)}
                  />
                  <span>Also create matching caption cue</span>
                </label>

                <button
                  type="button"
                  className="fc-tp-btn is-accent"
                  data-testid="rail-text-add-btn"
                  onClick={() =>
                    onAddTitleOverlay(
                      titleDraft,
                      Math.round(titleDurationSec * 1000),
                      titleSyncCaption,
                    )
                  }
                >
                  Add Title to Timeline
                </button>
              </div>

              <div className="fc-rail-section-label">Active Title Clips</div>
              {titleClips.length === 0 ? (
                <p className="fc-media-empty">No title overlays on V2 yet.</p>
              ) : (
                <ul className="fc-rail-item-list">
                  {titleClips.map((clip) => (
                    <li key={clip.id} className="fc-rail-list-row">
                      <button
                        type="button"
                        className={`fc-rail-jump-btn${state.selectedClipId === clip.id ? " is-active" : ""}`}
                        onClick={() => {
                          onSelectClip(clip.id);
                          onSeek(clip.startMs);
                        }}
                      >
                        <span>{clip.name}</span>
                        <span className="fc-field-mono">{formatTimecodeCs(clip.startMs)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {category === "captions" && (
            <div className="fc-rail-panel" data-testid="rail-panel-captions">
              <div className="fc-media-browser-head">
                <h2 className="fc-media-browser-title">Captions</h2>
                <span className="fc-r2-pill">{state.captions.length} cues</span>
              </div>
              <p className="fc-media-browser-sub">WebVTT timed captions synced to V3 and export</p>

              <button
                type="button"
                className="fc-tp-btn is-accent"
                data-testid="rail-captions-add-btn"
                onClick={onAddCaptionAtPlayhead}
              >
                + Add Caption at Playhead ({formatTimecodeCs(state.playheadMs)})
              </button>

              {state.captions.length === 0 ? (
                <p className="fc-media-empty">
                  No captions yet. Add a caption cue at the playhead to include WebVTT subtitles.
                </p>
              ) : (
                <div className="fc-caption-cue-stack">
                  {state.captions.map((cue) => (
                    <div key={cue.id} className="fc-inspector-card">
                      <div className="fc-inspector-card-head-row">
                        <button
                          type="button"
                          className="fc-tp-btn"
                          onClick={() => onSeek(cue.startMs)}
                        >
                          {formatTimecodeCs(cue.startMs)} - {formatTimecodeCs(cue.endMs)}
                        </button>
                        <button
                          type="button"
                          className="fc-tp-btn"
                          aria-label={`Delete caption at ${formatTimecodeCs(cue.startMs)}`}
                          onClick={() => onDeleteCaption(cue.id)}
                        >
                          Delete
                        </button>
                      </div>
                      <input
                        type="text"
                        className="fc-rail-text-input"
                        aria-label={`Edit caption at ${formatTimecodeCs(cue.startMs)}`}
                        value={cue.text}
                        onChange={(event) => onCaptionText(cue.id, event.target.value)}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {category === "effects" && (
            <div className="fc-rail-panel" data-testid="rail-panel-effects">
              <div className="fc-media-browser-head">
                <h2 className="fc-media-browser-title">Effects</h2>
                <span className="fc-r2-pill">
                  {activeClip ? activeClip.trackId.toUpperCase() : "None"}
                </span>
              </div>
              <p className="fc-media-browser-sub">
                {activeClip
                  ? `Color grade and transform for ${activeClip.name}`
                  : "Select or insert a clip to apply visual effects"}
              </p>

              <div className="fc-inspector-card">
                <div className="fc-inspector-card-title">Color Look</div>
                <div className="fc-grade-row" role="group" aria-label="Effect color look presets">
                  {COLOR_GRADES.map((grade) => {
                    const isCurrent = (activeClip?.colorGrade ?? "neutral") === grade.id;
                    return (
                      <button
                        key={grade.id}
                        type="button"
                        data-testid={`rail-effect-grade-${grade.id}`}
                        className={`fc-grade-btn${isCurrent ? " is-active" : ""}`}
                        aria-pressed={isCurrent}
                        disabled={!activeClip}
                        onClick={() =>
                          activeClip && onUpdateClip(activeClip.id, { colorGrade: grade.id })
                        }
                      >
                        {grade.label}
                      </button>
                    );
                  })}
                </div>

                <label className="fc-audio-slider-label">
                  <span>Scale ({activeClip?.scale ?? 100}%)</span>
                  <input
                    type="range"
                    data-testid="rail-effect-scale"
                    aria-label="Effect clip scale"
                    min={25}
                    max={200}
                    step={5}
                    disabled={!activeClip}
                    value={activeClip?.scale ?? 100}
                    onChange={(event) =>
                      activeClip &&
                      onUpdateClip(activeClip.id, { scale: Number(event.target.value) })
                    }
                  />
                </label>

                <label className="fc-audio-slider-label">
                  <span>Opacity ({activeClip?.opacity ?? 100}%)</span>
                  <input
                    type="range"
                    data-testid="rail-effect-opacity"
                    aria-label="Effect clip opacity"
                    min={0}
                    max={100}
                    step={5}
                    disabled={!activeClip}
                    value={activeClip?.opacity ?? 100}
                    onChange={(event) =>
                      activeClip &&
                      onUpdateClip(activeClip.id, { opacity: Number(event.target.value) })
                    }
                  />
                </label>

                <div className="fc-inspector-card-title">Speed Preset</div>
                <div className="fc-grade-row" role="group" aria-label="Playback speed presets">
                  {SPEED_PRESETS.map((spd) => {
                    const isCurrent = Math.abs((activeClip?.speed ?? 1) - spd) < 0.03;
                    return (
                      <button
                        key={spd}
                        type="button"
                        data-testid={`rail-effect-speed-${spd}`}
                        className={`fc-grade-btn${isCurrent ? " is-active" : ""}`}
                        aria-pressed={isCurrent}
                        disabled={!activeClip}
                        onClick={() => activeClip && onUpdateClip(activeClip.id, { speed: spd })}
                      >
                        {spd}x
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  className="fc-tp-btn"
                  data-testid="rail-effect-reset-btn"
                  disabled={!activeClip}
                  onClick={() =>
                    activeClip &&
                    onUpdateClip(activeClip.id, {
                      colorGrade: "neutral",
                      scale: 100,
                      opacity: 100,
                      speed: 1,
                    })
                  }
                >
                  Reset Effects
                </button>
              </div>
            </div>
          )}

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
