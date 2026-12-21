import { useEffect, useState } from "react";
import { useStudioStore } from "../store";
import {
  addReviewComment,
  buildShareReviewUrl,
  deleteReviewComment,
  disableShareLink,
  enableShareLink,
  formatTimestampMs,
  getProjectReview,
  parseShareReviewToken,
  toggleResolveReviewComment,
  type ReviewComment,
} from "../shareReview";
import {
  deleteOwnerReviewComment,
  listOwnerProjectReviewComments,
  listTokenReviewComments,
  MAX_AUTHOR_NAME_LENGTH,
  MAX_COMMENT_BODY_LENGTH,
  postTokenReviewComment,
  resolveOwnerReviewComment,
  syncShareLinkRegistry,
} from "../shareReviewBackend";
import { supabaseEnabled } from "../supabase";

export function ShareReviewPanel({
  tMs = 0,
  onSeek,
  reviewToken: reviewTokenProp,
  canManageShare = true,
}: {
  tMs?: number;
  onSeek?: (ms: number) => void;
  reviewToken?: string | null;
  /**
   * Owner-only link controls (Studio #621). False for guests, who must
   * never be able to enable a link. A detected review token also
   * forces reviewer mode regardless of this flag.
   */
  canManageShare?: boolean;
}) {
  const project = useStudioStore((s) => s.project);
  const sceneId = useStudioStore((s) => s.currentSceneId);
  const seek = (ms: number) => onSeek?.(ms);
  const replaceProject = (next: typeof project) => {
    useStudioStore.setState({ project: next });
  };

  const detectedToken =
    reviewTokenProp !== undefined
      ? reviewTokenProp
      : typeof window !== "undefined"
        ? parseShareReviewToken(window.location.search)
        : null;
  const isExternalReviewer = Boolean(detectedToken);
  const canManage = canManageShare && !isExternalReviewer;

  const [authorName, setAuthorName] = useState("");
  const [commentBody, setCommentBody] = useState("");
  const [copied, setCopied] = useState(false);
  const [backendComments, setBackendComments] = useState<ReviewComment[]>([]);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const review = getProjectReview(project);
  const share = review.share;
  const localComments = review.comments ?? [];
  const backendIds = new Set(backendComments.map((c) => c.id));
  const comments = isExternalReviewer
    ? backendComments
    : [...backendComments, ...localComments.filter((c) => !backendIds.has(c.id))].sort(
        (a, b) => a.timeMs - b.timeMs,
      );

  const origin = typeof window !== "undefined" ? window.location.origin : "https://studio.finchlearn.com";
  const shareUrl = share?.enabled && share.token ? buildShareReviewUrl(origin, share.token) : null;

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (isExternalReviewer && detectedToken) {
        try {
          const rows = await listTokenReviewComments(detectedToken);
          if (!cancelled) {
            setBackendComments(rows);
            setBackendError(null);
          }
        } catch (err) {
          if (!cancelled) {
            setBackendError(err instanceof Error ? err.message : "Could not load review comments.");
          }
        }
        return;
      }

      // Guests get no owner comment load and no link controls.
      if (!canManage || !supabaseEnabled) return;
      try {
        const rows = await listOwnerProjectReviewComments(project.id);
        if (!cancelled) {
          setBackendComments(rows);
          setBackendError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setBackendError(err instanceof Error ? err.message : "Could not load cloud review comments.");
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [canManage, detectedToken, isExternalReviewer, project.id]);

  const handleToggleShare = async () => {
    const next = share?.enabled ? disableShareLink(project) : enableShareLink(project);
    setCopied(false);
    const nextShare = getProjectReview(next).share;
    if (supabaseEnabled && nextShare?.token) {
      try {
        await syncShareLinkRegistry(
          project.id,
          nextShare.token,
          nextShare.enabled,
          nextShare.expiresAt ?? null,
        );
        // Reflect the toggle only after the registry write lands, so a
        // failed revocation cannot leave the old URL active while the
        // UI shows it disabled (issue #621).
        replaceProject(next);
        setBackendError(null);
      } catch (err) {
        setBackendError(
          err instanceof Error ? err.message : "Could not sync share link with the server.",
        );
      }
    } else {
      replaceProject(next);
    }
  };

  const handleCopy = () => {
    if (!shareUrl) return;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(shareUrl);
    }
    setCopied(true);
  };

  const handleAddComment = async () => {
    if (!commentBody.trim() || submitting) return;
    if (isExternalReviewer && detectedToken) {
      setSubmitting(true);
      try {
        const created = await postTokenReviewComment(detectedToken, {
          authorName,
          body: commentBody,
          timeMs: tMs,
          sceneId: sceneId ?? undefined,
        });
        setBackendComments((prev) => [...prev, created].sort((a, b) => a.timeMs - b.timeMs));
        setCommentBody("");
        setBackendError(null);
      } catch (err) {
        setBackendError(err instanceof Error ? err.message : "Could not post comment.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    replaceProject(
      addReviewComment(project, {
        timeMs: tMs,
        sceneId: sceneId ?? undefined,
        authorName,
        body: commentBody,
      }),
    );
    setCommentBody("");
  };

  const handleToggleResolve = async (c: ReviewComment) => {
    if (backendIds.has(c.id)) {
      const nextResolved = !c.resolved;
      setBackendComments((prev) =>
        prev.map((row) => (row.id === c.id ? { ...row, resolved: nextResolved } : row)),
      );
      try {
        await resolveOwnerReviewComment(c.id, nextResolved);
        setBackendError(null);
      } catch (err) {
        setBackendComments((prev) =>
          prev.map((row) => (row.id === c.id ? { ...row, resolved: c.resolved } : row)),
        );
        setBackendError(err instanceof Error ? err.message : "Could not update comment.");
      }
      return;
    }
    replaceProject(toggleResolveReviewComment(project, c.id));
  };

  const handleDelete = async (c: ReviewComment) => {
    if (backendIds.has(c.id)) {
      const previous = backendComments;
      setBackendComments((prev) => prev.filter((row) => row.id !== c.id));
      try {
        await deleteOwnerReviewComment(c.id);
        setBackendError(null);
      } catch (err) {
        setBackendComments(previous);
        setBackendError(err instanceof Error ? err.message : "Could not delete comment.");
      }
      return;
    }
    replaceProject(deleteReviewComment(project, c.id));
  };

  return (
    <div className="panel" data-testid="share-review-panel">
      <div className="panel-title">Share & Review</div>
      {!isExternalReviewer && !canManage && (
        <div className="audio-clip">
          <div className="audio-clip-name">Review link</div>
          <p className="muted">
            Sign in as the project owner to create a review link. Guests
            cannot enable sharing for this project.
          </p>
        </div>
      )}
      {canManage && (
        <div className="audio-clip">
          <div className="audio-clip-name">Review link</div>
          <p className="muted">
            Anyone with the link can view and leave timestamped comments without an account.
          </p>
          <div className="audio-kf-row">
            <button type="button" onClick={() => void handleToggleShare()}>
              {share?.enabled ? "Disable link" : "Create review link"}
            </button>
            {shareUrl && (
              <button type="button" onClick={handleCopy}>
                {copied ? "Copied" : "Copy link"}
              </button>
            )}
          </div>
          {shareUrl && (
            <input
              type="text"
              readOnly
              className="share-review-url"
              aria-label="Share review URL"
              value={shareUrl}
            />
          )}
        </div>
      )}

      {backendError && (
        <p className="muted" role="alert">
          {backendError}
        </p>
      )}

      {(isExternalReviewer || canManage) && (
      <div className="audio-clip">
        <div className="audio-clip-name">Comments ({comments.length})</div>
        <label>
          Your name (optional)
          <input
            type="text"
            placeholder="Reviewer"
            maxLength={MAX_AUTHOR_NAME_LENGTH}
            value={authorName}
            onChange={(e) => setAuthorName(e.target.value)}
          />
        </label>
        <label>
          Comment at {formatTimestampMs(tMs)}
          <input
            type="text"
            placeholder="Add a timestamped note..."
            maxLength={MAX_COMMENT_BODY_LENGTH}
            value={commentBody}
            onChange={(e) => setCommentBody(e.target.value)}
          />
        </label>
        <button
          type="button"
          onClick={() => void handleAddComment()}
          disabled={!commentBody.trim() || submitting}
        >
          Add comment at {formatTimestampMs(tMs)}
        </button>

        {comments.length === 0 && (
          <p className="muted">No review comments yet.</p>
        )}
        {comments.map((c) => (
          <div key={c.id} className="audio-clip">
            <div className="audio-kf-row">
              <button type="button" onClick={() => seek(c.timeMs)}>
                {formatTimestampMs(c.timeMs)}
              </button>
              <span>{c.authorName}</span>
              {!isExternalReviewer && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleToggleResolve(c)}
                  >
                    {c.resolved ? "Reopen" : "Resolve"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(c)}
                  >
                    Delete
                  </button>
                </>
              )}
            </div>
            <p className={c.resolved ? "muted" : undefined}>{c.body}</p>
          </div>
        ))}
      </div>
      )}
    </div>
  );
}
