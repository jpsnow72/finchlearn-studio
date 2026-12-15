/**
 * Translation variants bridge for Studio-Next (#535).
 *
 * Adapts @finch-studio/translation (20-language catalogue + swappable
 * TranslationProvider port) to studio-next's NleState. Unconfigured providers
 * fail honestly and leave state untouched.
 */

import {
  TRANSLATION_LANGUAGES,
  type TranslationLanguage,
  type TranslationProvider,
} from "@finch-studio/translation";
import { FILMCRAFT_FEATURE_FLAG_KEYS, isStudioNextFeatureEnabled } from "./featureFlags";
import type { NleState } from "./nleState";

export { TRANSLATION_LANGUAGES, type TranslationLanguage, type TranslationProvider };

export interface FilmCraftTranslationVariantRequest {
  state: NleState;
  sourceLanguage?: string;
  targetLanguage: string;
  provider?: TranslationProvider;
  flags?: Partial<Record<string, boolean>>;
}

export interface FilmCraftTranslationVariantResult {
  state: NleState;
  targetLanguage: string;
  translatedCueCount: number;
}

export async function buildFilmCraftTranslationVariant(
  request: FilmCraftTranslationVariantRequest,
): Promise<FilmCraftTranslationVariantResult> {
  if (
    !isStudioNextFeatureEnabled(
      request.flags,
      FILMCRAFT_FEATURE_FLAG_KEYS.translation,
    )
  ) {
    throw new Error("Project translation variants are disabled by admin flag.");
  }

  if (!request.provider || !request.provider.isConfigured) {
    throw new Error("Translation provider is not configured.");
  }

  const cues = request.state.captions;
  const translatedTexts =
    cues.length > 0
      ? await request.provider.translateBatch(
          cues.map((c) => c.text),
          {
            from: request.sourceLanguage ?? "en",
            to: request.targetLanguage,
          },
        )
      : [];

  const nextCaptions = cues.map((cue, idx) => ({
    ...cue,
    id: `${cue.id}-${request.targetLanguage}`,
    text: translatedTexts[idx] ?? cue.text,
  }));

  return {
    state: {
      ...request.state,
      captions: nextCaptions,
    },
    targetLanguage: request.targetLanguage,
    translatedCueCount: nextCaptions.length,
  };
}
