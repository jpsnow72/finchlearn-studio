/**
 * translation.ts: editor wiring for project translation (issue #54,
 * key handling changed by Studio #627 item 3).
 *
 * Builds the provider for the finch-translate server endpoint and
 * runs the variant flow with the production narration path as the
 * re-voicing hook, so translated lines are generated with the shipped
 * TTS stack and re-timed from the measured audio, exactly like the
 * Dialogue panel's Generate narration flow.
 *
 * The browser holds no translation provider key. Earlier builds read
 * the Google API key from a Vite build variable and called
 * Google directly, which delivered the credential to every browser
 * user. The provider now calls the finch-translate service
 * (services/translate) with the signed-in user's Supabase token; the
 * service holds the Google key in its host environment, verifies the
 * account, and meters usage per account. The only build variable
 * here is VITE_TRANSLATE_URL, an address, not a credential. When it
 * is absent the provider reports itself unconfigured and the panel
 * shows the honest not-configured state; no variant is created and
 * nothing is faked.
 */
import type { VideoProject } from "@finch-studio/core";
import {
  createTranslatedVariant,
  serverTranslationProvider,
  type CreatedVariant,
} from "@finch-studio/translation";
import { characterVoiceId } from "./store";
import { ensureLineAudio } from "./narration";
import { currentSession } from "./supabase";

export function translationProvider() {
  return serverTranslationProvider({
    endpoint:
      (import.meta.env.VITE_TRANSLATE_URL as string | undefined) ?? null,
    getAccessToken: async () =>
      (await currentSession())?.access_token ?? null,
  });
}

export function translationConfigured(): boolean {
  return translationProvider().isConfigured;
}

export async function buildTranslatedVariant(
  project: VideoProject,
  targetLanguage: string,
  voiceOverrides?: Record<string, string | null>,
): Promise<CreatedVariant> {
  return createTranslatedVariant(project, {
    provider: translationProvider(),
    targetLanguage,
    voiceOverrides,
    sourceVoiceOf: (object) => characterVoiceId(object) || undefined,
    measureLineMs: async (text, voiceId) => {
      const { durationSec } = await ensureLineAudio(text, voiceId);
      return durationSec * 1000;
    },
  });
}
