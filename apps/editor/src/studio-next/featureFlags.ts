/**
 * featureFlags.ts: admin switches for studio-next FilmCraft parity features.
 * Each switch defaults to `true` (launch default: on) and can be toggled
 * off by the FinchLearn admin registry without a deploy.
 */

export type StudioNextFeatureFlag =
  | "filmcraft-ocf-projects"
  | "filmcraft-media-library"
  | "filmcraft-cloud-save"
  | "filmcraft-templates";

export const STUDIO_NEXT_FLAG_DEFAULTS: Record<StudioNextFeatureFlag, boolean> = {
  "filmcraft-ocf-projects": true,
  "filmcraft-media-library": true,
  "filmcraft-cloud-save": true,
  "filmcraft-templates": true,
};

export type StudioNextFlagOverrides = Partial<Record<StudioNextFeatureFlag, boolean>>;

export function isStudioNextFeatureEnabled(
  overrides: StudioNextFlagOverrides | undefined | null,
  flag: StudioNextFeatureFlag,
): boolean {
  if (overrides && typeof overrides[flag] === "boolean") {
    return overrides[flag] as boolean;
  }
  return STUDIO_NEXT_FLAG_DEFAULTS[flag];
}
