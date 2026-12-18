/**
 * finchSoundLink.ts: the Studio scene audio link into FinchSound
 * (Studio #598, approved Dec 17, 2026).
 *
 * FinchSound itself lives inside FinchLearn (open-course-format): it
 * opens as an in-editor workbench seeded by props from an audio block
 * or the Media Library. FinchLearn has no URL route or query parameter
 * today that opens FinchSound, seeded or empty, and a Studio clip
 * carries no FinchLearn asset id (its resource is a public URL, an R2
 * key, or a blob/data reference). A true seeded cross-app handoff is
 * therefore not currently possible from Studio alone.
 *
 * This module builds the smallest honest deep link instead: it opens
 * the FinchLearn app door on the matching environment origin in a new
 * tab, carrying the FinchSound intent plus the clip identity that is
 * safe to carry, so a future FinchLearn route can consume the same
 * parameters and seed the workbench. Until that route exists the link
 * lands on the FinchLearn dashboard and the AudioPanel copy says so
 * plainly. Nothing here fakes a seeded asset.
 *
 * Safety rules for what rides in the URL:
 * - The clip name rides, trimmed and capped, as a display label.
 * - The audio URL rides only when it is a public https URL with no
 *   credentials and no query string. Signed URLs (query tokens), blob
 *   and data references, and bare R2 keys (which embed the owner id
 *   and cannot be resolved by FinchLearn without auth context) never
 *   ride in the link.
 */

export const FINCHLEARN_PRODUCTION_ORIGIN = "https://finchlearn.com";
export const FINCHLEARN_DEV_ORIGIN = "https://dev.finchlearn.com";

/** Longest clip name carried in the link, in characters. */
const MAX_CLIP_NAME_LENGTH = 120;

/**
 * The FinchLearn origin that matches the Studio origin the author is
 * on: the dev Studio host pairs with dev FinchLearn, everything else
 * (production Studio, localhost, unknown hosts) pairs with production
 * FinchLearn, where the shared .finchlearn.com session already works.
 */
export function finchLearnOriginForStudioOrigin(origin: string): string {
  try {
    const host = new URL(origin).hostname.toLowerCase();
    if (host === "devstudio.finchlearn.com") return FINCHLEARN_DEV_ORIGIN;
  } catch {
    // Unparseable origin: fall through to production.
  }
  return FINCHLEARN_PRODUCTION_ORIGIN;
}

/**
 * The clip resource value that is safe to carry in a link, or null
 * when nothing safe can ride. Only a public https URL with no
 * credentials and no query string qualifies.
 */
export function carryableAudioUrl(resource: string | undefined): string | null {
  const value = resource?.trim() ?? "";
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    if (url.search) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export interface FinchSoundLinkInput {
  /** The Studio origin the author is on, for environment pairing. */
  studioOrigin: string;
  /** Scene clip display name, when the link is for one clip. */
  clipName?: string;
  /** Scene clip resource (URL, R2 key, or blob/data reference). */
  resource?: string;
}

/**
 * Build the FinchSound deep link: the FinchLearn app door (`#/app`)
 * with the FinchSound intent and safe clip identity in the query
 * string, ready for a future FinchLearn route to consume.
 */
export function buildFinchSoundUrl(input: FinchSoundLinkInput): string {
  const url = new URL(`${finchLearnOriginForStudioOrigin(input.studioOrigin)}/`);
  url.searchParams.set("finchsound", "1");
  url.searchParams.set("source", "studio");
  const clipName = input.clipName?.trim().slice(0, MAX_CLIP_NAME_LENGTH);
  if (clipName) url.searchParams.set("clip", clipName);
  const audioUrl = carryableAudioUrl(input.resource);
  if (audioUrl) url.searchParams.set("audio", audioUrl);
  url.hash = "/app";
  return url.toString();
}
