/**
 * ShareReviewEntry (Studio #621): the production mount for
 * ShareReviewPanel. One entry button plus a drawer, reused by the
 * standalone editor TopBar, the FilmCraft Simple header, and the
 * FilmCraft Advanced header, so the panel is reachable from real
 * editor surfaces instead of only from tests. Progressive disclosure:
 * nothing share related renders until the entry is opened.
 *
 * Owner gating: when canManageShare is not passed, it derives from the
 * signed-in account scope, so a guest session cannot enable a link.
 * A detected review token always wins over owner state: token holders
 * get the reviewer view with no owner controls.
 */
import { useEffect, useId, useRef, useState } from "react";
import { ShareReviewPanel } from "./ShareReviewPanel";
import { getAccountUserId, onAccountScopeChange } from "../accountScope";
import { parseShareReviewToken } from "../shareReview";

export interface ShareReviewEntryProps {
  /** Visible entry label. Advanced keeps its existing wording. */
  label?: string;
  className?: string;
  testId?: string;
  /** Current playhead, so comments land at the right timestamp. */
  tMs?: number;
  onSeek?: (ms: number) => void;
  /**
   * Whether this viewer may create, disable, or copy the review link.
   * Omit to derive from the signed-in account (guest means no).
   */
  canManageShare?: boolean;
  /** Explicit reviewer token; omit to detect ?review= in the URL. */
  reviewToken?: string | null;
}

export function ShareReviewEntry({
  label = "Share review",
  className,
  testId,
  tMs = 0,
  onSeek,
  canManageShare,
  reviewToken,
}: ShareReviewEntryProps) {
  const [open, setOpen] = useState(false);
  const [accountUserId, setAccountUserId] = useState<string | null>(() =>
    getAccountUserId(),
  );
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const drawerRef = useRef<HTMLElement | null>(null);
  const drawerId = useId().replace(/[^a-zA-Z0-9_-]/g, "");

  useEffect(
    () =>
      onAccountScopeChange(() => {
        setAccountUserId(getAccountUserId());
      }),
    [],
  );

  const detectedToken =
    reviewToken !== undefined
      ? reviewToken
      : typeof window !== "undefined"
        ? parseShareReviewToken(window.location.search)
        : null;
  const canManage =
    !detectedToken &&
    (canManageShare !== undefined ? canManageShare : Boolean(accountUserId));

  // Keyboard open lands focus inside the drawer; close returns it to
  // the entry button that opened it.
  useEffect(() => {
    if (open) closeRef.current?.focus();
  }, [open]);

  const close = () => {
    setOpen(false);
    openerRef.current?.focus();
  };

  const onDrawerKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== "Tab" || !drawerRef.current) return;
    const focusable = [
      ...drawerRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
      ),
    ].filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (focusable.length === 0) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <>
      <button
        type="button"
        ref={openerRef}
        className={className}
        data-testid={testId}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={drawerId}
        onClick={() => setOpen(true)}
      >
        {label}
      </button>
      {open && (
        <div
          className="share-review-overlay"
          onClick={(event) => {
            if (event.target === event.currentTarget) close();
          }}
        >
          <section
            ref={drawerRef}
            id={drawerId}
            className="share-review-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Share and review"
            onKeyDown={onDrawerKeyDown}
          >
            <div className="share-review-drawer-head">
              <button
                type="button"
                ref={closeRef}
                className="share-review-close"
                onClick={close}
              >
                Close share review
              </button>
            </div>
            <ShareReviewPanel
              tMs={tMs}
              onSeek={onSeek}
              reviewToken={detectedToken}
              canManageShare={canManage}
            />
          </section>
        </div>
      )}
    </>
  );
}
