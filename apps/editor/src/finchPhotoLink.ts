/**
 * finchPhotoLink.ts: the Studio scene image link into FinchPhoto
 * (Studio #599, approved Dec 17, 2026).
 *
 * FinchPhoto lives inside FinchLearn (open-course-format). Studio links
 * scene image assets into the FinchLearn app door (`#/app`) on the
 * matching environment origin in a new tab, carrying the exact query
 * parameter contract established by OCF #3130 (`studioDeepLink.ts`):
 *
 *   <origin>/?finchphoto=1&source=studio&name=<asset-name>&image=<https-url>#/app
 *
 * Safety rules (matching finchSoundLink.ts and OCF #3130):
 * - The asset name rides, trimmed and capped at 120 characters, as a
 *   display label (`name`).
 * - The image URL rides (`image`) only when it is a public https URL
 *   with no embedded credentials and no query string (including a bare
 *   trailing `?`). Signed URLs, http URLs, blob/data references, bare
 *   R2 keys, and malformed strings are omitted so only the name rides.
 */
import { finchLearnOriginForStudioOrigin } from "./finchSoundLink";

export { finchLearnOriginForStudioOrigin };

/** Longest asset name carried in the link, in characters. */
const MAX_ASSET_NAME_LENGTH = 120;

/**
 * The image resource value that is safe to carry in a link, or null
 * when nothing safe can ride. Only a public https URL with no
 * credentials and no query string qualifies.
 */
export function carryableImageUrl(resource: string | undefined): string | null {
  const value = resource?.trim() ?? "";
  if (!value) return null;
  // Catch bare trailing "?" where WHATWG URL.search is "".
  if (value.includes("?")) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    if (!url.hostname) return null;
    if (url.username || url.password) return null;
    if (url.search) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export interface FinchPhotoLinkInput {
  /** The Studio origin the author is on, for environment pairing. */
  studioOrigin: string;
  /** Scene image asset display name, when carried. */
  assetName?: string;
  /** Scene image resource (URL, R2 key, or blob/data reference). */
  resource?: string;
}

/**
 * Build the FinchPhoto deep link: the FinchLearn app door (`#/app`)
 * with the FinchPhoto intent and safe asset identity in the query
 * string, mirroring OCF #3130 (`studioDeepLink.ts`).
 */
export function buildFinchPhotoUrl(input: FinchPhotoLinkInput): string {
  const url = new URL(`${finchLearnOriginForStudioOrigin(input.studioOrigin)}/`);
  url.searchParams.set("finchphoto", "1");
  url.searchParams.set("source", "studio");
  const assetName = input.assetName?.trim().slice(0, MAX_ASSET_NAME_LENGTH);
  if (assetName) url.searchParams.set("name", assetName);
  const imageUrl = carryableImageUrl(input.resource);
  if (imageUrl) url.searchParams.set("image", imageUrl);
  url.hash = "/app";
  return url.toString();
}
