/**
 * NleContextMenu.tsx: accessible context menu for timeline clips,
 * preview monitors, and media rail items across Simple and Advanced
 * surfaces (issue #597).
 *
 * Reachable via right-click (`onContextMenu`), keyboard (`ContextMenu`
 * or `Shift+F10`), or an explicit actions button. Implements WAI-ARIA
 * menu navigation (`ArrowDown`, `ArrowUp`, `Home`, `End`, `Escape`,
 * `Enter`, `Space`) and restores focus to the trigger element on close.
 */
import { useEffect, useRef } from "react";

export interface NleContextMenuItem {
  id: string;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

export interface NleContextMenuState {
  x: number;
  y: number;
  title: string;
  items: NleContextMenuItem[];
  returnFocusEl?: HTMLElement | null;
}

export interface NleContextMenuProps {
  menu: NleContextMenuState | null;
  onClose: () => void;
  theme?: "dark" | "light";
}

export function isKeyboardContextMenuEvent(e: {
  key: string;
  shiftKey?: boolean;
}): boolean {
  return e.key === "ContextMenu" || (e.key === "F10" && Boolean(e.shiftKey));
}

export function anchorPositionFromElement(el: HTMLElement): { x: number; y: number } {
  const rect = el.getBoundingClientRect();
  return {
    x: Math.round(rect.left + Math.min(48, Math.max(12, rect.width / 3))),
    y: Math.round(rect.top + Math.min(36, Math.max(12, rect.height / 2))),
  };
}

export function NleContextMenu({
  menu,
  onClose,
  theme = "dark",
}: NleContextMenuProps): JSX.Element | null {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menu) return;
    const container = containerRef.current;
    const firstEnabled = container?.querySelector<HTMLButtonElement>(
      'button[role="menuitem"]:not(:disabled)',
    );
    firstEnabled?.focus();

    const handlePointerDown = (event: MouseEvent) => {
      if (!containerRef.current) return;
      if (!containerRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const handleWindowKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        const target = menu.returnFocusEl;
        onClose();
        target?.focus();
      }
    };
    window.addEventListener("mousedown", handlePointerDown, true);
    window.addEventListener("keydown", handleWindowKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown, true);
      window.removeEventListener("keydown", handleWindowKeyDown, true);
    };
  }, [menu, onClose]);

  if (!menu || menu.items.length === 0) return null;

  const vw = typeof window !== "undefined" ? window.innerWidth || 1280 : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight || 800 : 800;
  const menuWidth = 236;
  const estHeight = 42 + menu.items.length * 36;
  const left = Math.max(8, Math.min(vw - menuWidth - 8, menu.x));
  const top = Math.max(8, Math.min(vh - estHeight - 8, menu.y));

  const moveFocus = (delta: number, boundary?: "first" | "last") => {
    const buttons = [
      ...(containerRef.current?.querySelectorAll<HTMLButtonElement>(
        'button[role="menuitem"]:not(:disabled)',
      ) ?? []),
    ];
    if (buttons.length === 0) return;
    if (boundary === "first") {
      buttons[0]?.focus();
      return;
    }
    if (boundary === "last") {
      buttons[buttons.length - 1]?.focus();
      return;
    }
    const active = document.activeElement as HTMLButtonElement | null;
    const currentIndex = buttons.indexOf(active!);
    const nextIndex =
      currentIndex === -1
        ? 0
        : (currentIndex + delta + buttons.length) % buttons.length;
    buttons[nextIndex]?.focus();
  };

  return (
    <div
      ref={containerRef}
      role="menu"
      aria-label={`${menu.title} actions`}
      data-testid="nle-context-menu"
      data-theme={theme}
      className="nle-context-menu"
      style={{ left: `${left}px`, top: `${top}px` }}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          moveFocus(1);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          moveFocus(-1);
        } else if (e.key === "Home") {
          e.preventDefault();
          moveFocus(0, "first");
        } else if (e.key === "End") {
          e.preventDefault();
          moveFocus(0, "last");
        } else if (e.key === "Tab") {
          e.preventDefault();
          const target = menu.returnFocusEl;
          onClose();
          target?.focus();
        }
      }}
    >
      <div className="nle-context-menu-header">{menu.title}</div>
      {menu.items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          data-testid={`context-menu-item-${item.id}`}
          disabled={item.disabled}
          className={`nle-context-menu-item${item.danger ? " is-danger" : ""}`}
          onClick={() => {
            if (item.disabled) return;
            const target = menu.returnFocusEl;
            onClose();
            item.onSelect();
            target?.focus();
          }}
        >
          <span>{item.label}</span>
          {item.shortcut ? (
            <span className="nle-context-menu-shortcut" aria-hidden="true">
              {item.shortcut}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}
