import { useState } from "react";
import { useStudioStore } from "../store";
import {
  addReviewComment,
  buildShareReviewUrl,
  deleteReviewComment,
  disableShareLink,
  enableShareLink,
  formatTimestampMs,
  getProjectReview,
  toggleResolveReviewComment,
} from "../shareReview";

export function ShareReviewPanel({
  tMs = 0,
  onSeek,
}: {
  tMs?: number;
  onSeek?: (ms: number) => void;
}) {
  const project = useStudioStore((s) => s.project);
  const sceneId = useStudioStore((s) => s.currentSceneId);
  const seek = (ms: number) => onSeek?.(ms);
  const replaceProject = (next: typeof project) => {
    useStudioStore.setState({ project: next });
  };

  const [authorName, setAuthorName] = useState("");
  const [commentBody, setCommentBody] = useState("");
  const [copied, setCopied] = useState(false);

  const review = getProjectReview(project);
  const share = review.share;
  const comments = review.comments ?? [];
  const origin = typeof window !== "undefined" ? window.location.origin : "https://studio.finchlearn.com";
  const shareUrl = share?.enabled && share.token ? buildShareReviewUrl(origin, share.token) : null;

  const handleToggleShare = () => {
    replaceProject(share?.enabled ? disableShareLink(project) : enableShareLink(project));
    setCopied(false);
  };

  const handleCopy = () => {
    if (!shareUrl) return;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(shareUrl);
    }
    setCopied(true);
  };

  const handleAddComment = () => {
    if (!commentBody.trim()) return;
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

  return (
    <div className="panel">
      <div className="panel-title">Share & Review</div>
      <div className="audio-clip">
        <div className="audio-clip-name">Review link</div>
        <p className="muted">
          Anyone with the link can view and leave timestamped comments without an account.
        </p>
        <div className="audio-kf-row">
          <button type="button" onClick={handleToggleShare}>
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
            aria-label="Share review URL"
            value={shareUrl}
          />
        )}
      </div>

      <div className="audio-clip">
        <div className="audio-clip-name">Comments ({comments.length})</div>
        <label>
          Your name (optional)
          <input
            type="text"
            placeholder="Reviewer"
            value={authorName}
            onChange={(e) => setAuthorName(e.target.value)}
          />
        </label>
        <label>
          Comment at {formatTimestampMs(tMs)}
          <input
            type="text"
            placeholder="Add a timestamped note..."
            value={commentBody}
            onChange={(e) => setCommentBody(e.target.value)}
          />
        </label>
        <button type="button" onClick={handleAddComment} disabled={!commentBody.trim()}>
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
              <button
                type="button"
                onClick={() => replaceProject(toggleResolveReviewComment(project, c.id))}
              >
                {c.resolved ? "Reopen" : "Resolve"}
              </button>
              <button
                type="button"
                onClick={() => replaceProject(deleteReviewComment(project, c.id))}
              >
                Delete
              </button>
            </div>
            <p className={c.resolved ? "muted" : undefined}>{c.body}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
