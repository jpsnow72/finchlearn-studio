/**
 * CraftHostIframeViewport (issue #526): hosts the FilmCraft WASM
 * build in a cross-origin isolated iframe and owns the postMessage
 * bridge for library pick, insert, save and dirty state.
 *
 * The frame URL and message policy come from studio-next/
 * filmcraftHost (the fork origin fix, #2066): the frame carries
 * ?host=parent&hostOrigin=<this origin>, messages are accepted only
 * from the frame origin and window, and posts go only to the frame
 * origin. When the policy rejects the configuration the viewport
 * renders an honest error instead of an untrusted frame.
 *
 * Focus escape (F6 pattern from the frame): F6 while the viewport is
 * focused moves focus to the element after the viewport, and the
 * host page can return focus with its own shortcut; the iframe
 * itself never traps the host tab order because the host document
 * keeps its natural order around it.
 */
import { useEffect, useRef, useState } from "react";
import {
  buildFilmCraftFrameUrl,
  connectFilmCraftBridge,
  parseBareOrigin,
  type FilmCraftBridge,
  type FilmCraftFrameMessage,
  type SharedLibraryInsert,
} from "../studio-next/filmcraftHost";

export type CraftHostBridgeStatus = "loading" | "ready" | "failed" | "blocked";

export interface CraftHostIframeViewportProps {
  frameBase: string;
  hostOrigin: string;
  title?: string;
  /** Keep the hosted iframe mounted in a hidden 1x1 bridge slot (e.g. while Advanced mode is active, issue #606). */
  bridgeOnly?: boolean;
  /** Initial expanded state when uncontrolled (defaults to collapsed, issue #603). */
  defaultExpanded?: boolean;
  /** Optional controlled expanded state so parent mode switches preserve the user's choice. */
  expanded?: boolean;
  onExpandedChange?: ((expanded: boolean) => void) | undefined;
  onSave?: ((message: Extract<FilmCraftFrameMessage, { kind: "save" }>) => void) | undefined;
  onDirtyChange?: ((dirty: boolean) => void) | undefined;
  onFailed?: ((error: string) => void) | undefined;
  onLibraryPick?: ((requestId: string | undefined) => void) | undefined;
  /** Reports bridge lifecycle changes so parent workspaces (e.g. Advanced) can mirror status without mounting a duplicate iframe. */
  onStatusChange?: ((status: CraftHostBridgeStatus, error: string) => void) | undefined;
  /** Receives the connected bridge so the host can open files and
   * insert library assets. */
  onBridge?: ((bridge: FilmCraftBridge | null) => void) | undefined;
}

export function CraftHostIframeViewport({
  frameBase,
  hostOrigin,
  title = "FinchVideo editor",
  bridgeOnly = false,
  defaultExpanded = false,
  expanded: controlledExpanded,
  onExpandedChange,
  onSave,
  onDirtyChange,
  onFailed,
  onLibraryPick,
  onStatusChange,
  onBridge,
}: CraftHostIframeViewportProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const frameUrl = buildFilmCraftFrameUrl(frameBase, hostOrigin);
  const frameOrigin = parseBareOrigin(frameBase);
  const initialBlocked = !frameUrl || !frameOrigin;
  const blockedMessage =
    "FinchVideo cannot be hosted from this origin. The host origin is not on the FinchVideo allowlist.";
  const [status, setStatus] = useState<CraftHostBridgeStatus>(
    initialBlocked ? "blocked" : "loading",
  );
  const [error, setError] = useState(initialBlocked ? blockedMessage : "");
  const [internalExpanded, setInternalExpanded] = useState(defaultExpanded);
  const expanded = controlledExpanded ?? internalExpanded;
  const toggleExpanded = () => {
    const next = !expanded;
    if (controlledExpanded === undefined) {
      setInternalExpanded(next);
    }
    onExpandedChange?.(next);
  };
  const handlersRef = useRef({
    onSave,
    onDirtyChange,
    onFailed,
    onLibraryPick,
    onStatusChange,
    onBridge,
  });
  handlersRef.current = {
    onSave,
    onDirtyChange,
    onFailed,
    onLibraryPick,
    onStatusChange,
    onBridge,
  };

  useEffect(() => {
    handlersRef.current.onStatusChange?.(status, error);
  }, [status, error]);

  useEffect(() => {
    if (!frameUrl || !frameOrigin) {
      setStatus("blocked");
      setError(blockedMessage);
      return;
    }
    const iframe = iframeRef.current;
    if (!iframe) return;
    const bridge = connectFilmCraftBridge(iframe, frameOrigin, {
      onMessage: (message) => {
        const handlers = handlersRef.current;
        if (message.kind === "ready") setStatus("ready");
        else if (message.kind === "failed") {
          setStatus("failed");
          setError(message.error);
          handlers.onFailed?.(message.error);
        } else if (message.kind === "save") handlers.onSave?.(message);
        else if (message.kind === "dirty") handlers.onDirtyChange?.(message.dirty);
        else if (message.kind === "library-pick") {
          handlers.onLibraryPick?.(message.requestId);
        }
      },
    });
    handlersRef.current.onBridge?.(bridge);
    return () => {
      bridge?.disconnect();
      handlersRef.current.onBridge?.(null);
    };
  }, [frameUrl, frameOrigin]);

  if (status === "blocked") {
    if (bridgeOnly) return null;
    return (
      <div className="craft-host-viewport blocked" data-testid="craft-host-viewport">
        <p role="alert">{error}</p>
      </div>
    );
  }

  return (
    <div
      className={
        bridgeOnly
          ? "fc-wasm-bridge-host"
          : `craft-host-viewport${expanded ? "" : " is-collapsed"}`
      }
      data-testid={bridgeOnly ? "craft-host-bridge-slot" : "craft-host-viewport"}
      role={bridgeOnly ? undefined : "region"}
      aria-label={bridgeOnly ? undefined : "FinchVideo editor frame"}
      aria-hidden={bridgeOnly ? true : undefined}
      data-status={status}
      onKeyDown={
        bridgeOnly
          ? undefined
          : (event) => {
              // F6 focus escape: move focus out of the hosted frame to the
              // next focusable host element after the viewport.
              if (event.key !== "F6") return;
              event.preventDefault();
              const root = event.currentTarget;
              const focusables = Array.from(
                document.querySelectorAll<HTMLElement>(
                  'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])',
                ),
              );
              const after = focusables.filter(
                (el) =>
                  !root.contains(el) &&
                  el.compareDocumentPosition(root) & Node.DOCUMENT_POSITION_PRECEDING,
              );
              (after[0] ?? focusables.find((el) => !root.contains(el)))?.focus();
            }
      }
    >
      {!bridgeOnly && expanded && status === "loading" && (
        <p className="muted">Loading FinchVideo...</p>
      )}
      {!bridgeOnly && status === "failed" && (
        <p role="alert">FinchVideo failed to start: {error}</p>
      )}
      {!bridgeOnly && (
        <div className="craft-host-bar">
          <p className="muted craft-host-keys">
            {expanded
              ? "Keyboard: click the frame to focus it, then Space plays or pauses. Press F6 to move focus back to the Studio page."
              : "Embedded FinchVideo NLE frame is hidden. Click Show NLE frame to open it (Space plays or pauses, F6 returns focus to Studio)."}
          </p>
          <button
            type="button"
            className="craft-host-toggle"
            data-testid="craft-host-toggle"
            aria-expanded={expanded}
            aria-controls="craft-host-frame-scroll"
            onClick={toggleExpanded}
          >
            {expanded ? "Hide NLE frame" : "Show NLE frame"}
          </button>
        </div>
      )}
      <div
        id={bridgeOnly ? undefined : "craft-host-frame-scroll"}
        className={
          bridgeOnly
            ? "fc-wasm-bridge-scroll"
            : `craft-host-frame-scroll${expanded ? "" : " is-collapsed"}`
        }
        data-testid={bridgeOnly ? undefined : "craft-host-frame-scroll"}
        tabIndex={bridgeOnly ? undefined : 0}
        aria-label={bridgeOnly ? undefined : "FinchVideo editor viewport"}
      >
        <iframe
          ref={iframeRef}
          title={bridgeOnly ? "FinchVideo editor runtime" : title}
          src={frameUrl ?? undefined}
          className={bridgeOnly ? "fc-wasm-bridge-frame" : "craft-host-frame"}
          data-testid="craft-host-frame"
          tabIndex={bridgeOnly ? -1 : undefined}
          aria-hidden={bridgeOnly ? true : undefined}
          allow="cross-origin-isolated"
          // The WASM build needs scripts, same-origin storage (OPFS)
          // and downloads routed through the bridge; popups stay off.
          sandbox="allow-scripts allow-same-origin allow-downloads"
        />
      </div>
    </div>
  );
}

/** Insert helper kept beside the viewport: the shape the host sends
 * when a rail asset is picked for the hosted timeline. */
export function insertForAsset(asset: {
  id: string;
  name: string;
  kind: "video" | "audio" | "image";
  remoteUrl?: string;
  durationMs?: number;
}): SharedLibraryInsert {
  return {
    assetId: asset.id,
    name: asset.name,
    kind: asset.kind,
    ...(asset.remoteUrl ? { url: asset.remoteUrl } : {}),
    ...(asset.durationMs ? { durationMs: asset.durationMs } : {}),
  };
}
