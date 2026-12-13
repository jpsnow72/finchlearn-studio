import { describe, expect, it, vi } from "vitest";
import { FILMCRAFT_FEATURE_FLAG_KEYS, resolveStudioNextFeatureFlags } from "../studio-next/featureFlags";
import { emptyNleState } from "../studio-next/nleState";
import {
  buildFilmCraftTranslationVariant,
  TRANSLATION_LANGUAGES,
} from "../studio-next/translationBridge";

describe("studio-next #535 translation variants bridge", () => {
  it("exposes the 20-language catalogue and builds a translated variant without mutating source", async () => {
    expect(TRANSLATION_LANGUAGES.length).toBeGreaterThanOrEqual(20);
    const state = {
      ...emptyNleState(),
      captions: [
        { id: "c1", startMs: 0, endMs: 2000, text: "Welcome" },
        { id: "c2", startMs: 2000, endMs: 4000, text: "Let us begin" },
      ],
    };

    const provider = {
      providerId: "test-google",
      isConfigured: true,
      translateBatch: vi.fn(async () => ["Bienvenido", "Empecemos"]),
    };

    const result = await buildFilmCraftTranslationVariant({
      state,
      sourceLanguage: "en",
      targetLanguage: "es",
      provider,
    });

    expect(result.targetLanguage).toBe("es");
    expect(result.translatedCueCount).toBe(2);
    expect(result.state.captions.map((c) => c.text)).toEqual(["Bienvenido", "Empecemos"]);
    expect(result.state.captions.map((c) => c.id)).toEqual(["c1-es", "c2-es"]);
    // Source state untouched
    expect(state.captions.map((c) => c.text)).toEqual(["Welcome", "Let us begin"]);
  });

  it("fails honestly when no translation provider is configured", async () => {
    const state = emptyNleState();
    await expect(
      buildFilmCraftTranslationVariant({
        state,
        targetLanguage: "fr",
      }),
    ).rejects.toThrow(/not configured/i);
  });

  it("is inert when filmcraft-translation flag is off", async () => {
    const flags = resolveStudioNextFeatureFlags({
      [FILMCRAFT_FEATURE_FLAG_KEYS.translation]: false,
    });
    const state = emptyNleState();
    const translateBatch = vi.fn(async () => []);

    await expect(
      buildFilmCraftTranslationVariant({
        state,
        targetLanguage: "de",
        provider: { providerId: "test", isConfigured: true, translateBatch },
        flags,
      }),
    ).rejects.toThrow(/disabled/i);

    expect(translateBatch).not.toHaveBeenCalled();
  });
});
