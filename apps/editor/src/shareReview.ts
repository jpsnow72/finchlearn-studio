/**
 * Share link review (issue #35): timestamped comments without a reviewer account.
 * Stored additively under project.extensions["x-finch-studio"].review so existing
 * saved projects remain backward compatible.
 */
import type { VideoProject } from "@finch-studio/core";

const STUDIO_EXTENSION = "x-finch-studio";

export interface ReviewComment {
  id: string;
  timeMs: number;
  sceneId?: string;
  authorName: string;
  body: string;
  createdAt: string;
  resolved?: boolean;
}

export interface ShareReviewConfig {
  token: string;
  enabled: boolean;
  createdAt: string;
  expiresAt?: string;
}

export interface ProjectReviewExtension {
  share?: ShareReviewConfig;
  comments?: ReviewComment[];
}

function getStudioExt(project: VideoProject): Record<string, unknown> {
  return (project.extensions?.[STUDIO_EXTENSION] as Record<string, unknown> | undefined) ?? {};
}

export function getProjectReview(project: VideoProject): ProjectReviewExtension {
  const ext = getStudioExt(project);
  return (ext.review as ProjectReviewExtension | undefined) ?? {};
}

export function setProjectReview(
  project: VideoProject,
  review: ProjectReviewExtension,
): VideoProject {
  return {
    ...project,
    extensions: {
      ...(project.extensions ?? {}),
      [STUDIO_EXTENSION]: {
        ...getStudioExt(project),
        review,
      },
    },
  };
}

export function generateShareToken(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  }
  return Math.random().toString(36).slice(2, 18);
}

export function buildShareReviewUrl(origin: string, token: string): string {
  const base = origin.replace(/\/+$/, "");
  return `${base}/?review=${encodeURIComponent(token)}`;
}

export function parseShareReviewToken(search: string): string | null {
  const params = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
  const token = params.get("review")?.trim();
  return token ? token : null;
}

/** Default lifetime for a new share review link (issue #621): the grant
 * is explicit and bounded, never open-ended, so a leaked link dies on its
 * own instead of staying readable forever. */
export const SHARE_REVIEW_LINK_TTL_DAYS = 30;

export function shareReviewExpiryFrom(now = Date.now()): string {
  return new Date(now + SHARE_REVIEW_LINK_TTL_DAYS * 86_400_000).toISOString();
}

export function enableShareLink(project: VideoProject): VideoProject {
  const current = getProjectReview(project);
  // Always mint a fresh token on enable (issue #621). Reusing the prior
  // token after a disable would let former URL holders back into the
  // thread, because the registry would clear its revocation for that same
  // token. A new link gets a new token; the old one stays revoked.
  const token = generateShareToken();
  return setProjectReview(project, {
    ...current,
    share: {
      token,
      enabled: true,
      createdAt: new Date().toISOString(),
      expiresAt: shareReviewExpiryFrom(),
    },
  });
}

export function disableShareLink(project: VideoProject): VideoProject {
  const current = getProjectReview(project);
  if (!current.share) return project;
  return setProjectReview(project, {
    ...current,
    share: { ...current.share, enabled: false },
  });
}

export function addReviewComment(
  project: VideoProject,
  input: { timeMs: number; sceneId?: string; authorName?: string; body: string },
): VideoProject {
  const body = input.body.trim();
  if (!body) return project;
  const current = getProjectReview(project);
  const comment: ReviewComment = {
    id: `rc_${generateShareToken().slice(0, 10)}`,
    timeMs: Math.max(0, Math.round(input.timeMs)),
    sceneId: input.sceneId,
    authorName: input.authorName?.trim() || "Reviewer",
    body,
    createdAt: new Date().toISOString(),
    resolved: false,
  };
  const comments = [...(current.comments ?? []), comment].sort((a, b) => a.timeMs - b.timeMs);
  return setProjectReview(project, { ...current, comments });
}

export function toggleResolveReviewComment(project: VideoProject, commentId: string): VideoProject {
  const current = getProjectReview(project);
  const comments = (current.comments ?? []).map((c) =>
    c.id === commentId ? { ...c, resolved: !c.resolved } : c,
  );
  return setProjectReview(project, { ...current, comments });
}

export function deleteReviewComment(project: VideoProject, commentId: string): VideoProject {
  const current = getProjectReview(project);
  const comments = (current.comments ?? []).filter((c) => c.id !== commentId);
  return setProjectReview(project, { ...current, comments });
}

export function formatTimestampMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}
