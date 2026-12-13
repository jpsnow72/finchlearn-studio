/**
 * featureFlags.ts: admin switches for studio-next FilmCraft parity features.
 * Each switch defaults to `true` (launch default: on) and can be toggled
 * off by the FinchLearn admin registry without a deploy.
 */

export const FILMCRAFT_FEATURE_FLAG_KEYS = {
  ocfProjects: "filmcraft-ocf-projects",
  mediaLibrary: "filmcraft-media-library",
  cloudSave: "filmcraft-cloud-save",
  templates: "filmcraft-templates",
  googleVoices: "filmcraft-google-voices",
  asrService: "filmcraft-asr-service",
  translation: "filmcraft-translation",
  serverRender: "filmcraft-server-render",
  ingest: "filmcraft-ingest",
  aiGeneration: "filmcraft-ai-generation",
  backgroundRemoval: "filmcraft-background-removal",
  customRigging: "filmcraft-custom-rigging",
} as const;

export type FilmCraftFeatureFlagKey =
  (typeof FILMCRAFT_FEATURE_FLAG_KEYS)[keyof typeof FILMCRAFT_FEATURE_FLAG_KEYS];

export type StudioNextFeatureFlag = FilmCraftFeatureFlagKey;

export type StudioNextFeatureFlags = Record<FilmCraftFeatureFlagKey, boolean>;

export const DEFAULT_STUDIO_NEXT_FEATURE_FLAGS: StudioNextFeatureFlags = {
  "filmcraft-ocf-projects": true,
  "filmcraft-media-library": true,
  "filmcraft-cloud-save": true,
  "filmcraft-templates": true,
  "filmcraft-google-voices": true,
  "filmcraft-asr-service": true,
  "filmcraft-translation": true,
  "filmcraft-server-render": true,
  "filmcraft-ingest": true,
  "filmcraft-ai-generation": true,
  "filmcraft-background-removal": true,
  "filmcraft-custom-rigging": false,
};

export const STUDIO_NEXT_FLAG_DEFAULTS: Record<StudioNextFeatureFlag, boolean> =
  DEFAULT_STUDIO_NEXT_FEATURE_FLAGS;

export type StudioNextFlagOverrides = Partial<Record<StudioNextFeatureFlag, boolean>>;

export function resolveStudioNextFeatureFlags(
  overrides?: Partial<Record<string, boolean>>,
): StudioNextFeatureFlags {
  if (!overrides) return { ...DEFAULT_STUDIO_NEXT_FEATURE_FLAGS };
  const resolved = { ...DEFAULT_STUDIO_NEXT_FEATURE_FLAGS };
  for (const key of Object.values(FILMCRAFT_FEATURE_FLAG_KEYS)) {
    if (typeof overrides[key] === "boolean") {
      resolved[key] = overrides[key];
    }
  }
  return resolved;
}

export function isStudioNextFeatureEnabled(
  overrides: StudioNextFlagOverrides | Partial<Record<string, boolean>> | undefined | null,
  flag: StudioNextFeatureFlag,
): boolean {
  if (overrides && typeof overrides[flag] === "boolean") {
    return overrides[flag] as boolean;
  }
  return DEFAULT_STUDIO_NEXT_FEATURE_FLAGS[flag];
}
