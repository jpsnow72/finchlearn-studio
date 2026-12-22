import { describe, expect, it } from "vitest";
import {
  ServerTranslationProvider,
  TranslationNotConfiguredError,
  TranslationProviderError,
  type TranslationFetchInit,
  type TranslationFetchResponse,
} from "./provider.js";

// Studio #627 item 3: the browser binding must carry no provider key.
// It calls the finch-translate server endpoint with the signed-in
// user's access token; the server holds the Google key.
function jsonResponse(
  body: unknown,
  ok = true,
  status = 200,
): TranslationFetchResponse {
  return { ok, status, json: async () => body };
}

describe("ServerTranslationProvider (#627)", () => {
  it("posts texts to the server endpoint with the user token and no provider key", async () => {
    let seenUrl = "";
    let seenInit: TranslationFetchInit | undefined;
    const provider = new ServerTranslationProvider({
      endpoint: "https://render.example/translate",
      getAccessToken: async () => "user-token-fixture",
      fetchFn: async (url, init) => {
        seenUrl = url;
        seenInit = init;
        return jsonResponse({ translations: ["Hola & bienvenidos", "Comencemos"] });
      },
    });
    expect(provider.isConfigured).toBe(true);
    const out = await provider.translateBatch(["Hello & welcome", "Let us begin"], {
      from: "en",
      to: "es",
    });
    expect(out).toEqual(["Hola & bienvenidos", "Comencemos"]);
    expect(seenUrl).toBe("https://render.example/translate");
    expect(seenUrl).not.toContain("googleapis");
    const headers = seenInit?.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer user-token-fixture");
    expect(JSON.stringify(headers).toLowerCase()).not.toContain("goog-api-key");
    expect(JSON.parse(String(seenInit?.body))).toEqual({
      texts: ["Hello & welcome", "Let us begin"],
      from: "en",
      to: "es",
    });
  });

  it("is honestly unconfigured without an endpoint and never calls out", async () => {
    let calls = 0;
    const provider = new ServerTranslationProvider({
      endpoint: null,
      getAccessToken: async () => "user-token-fixture",
      fetchFn: async () => {
        calls += 1;
        return jsonResponse({});
      },
    });
    expect(provider.isConfigured).toBe(false);
    await expect(
      provider.translateBatch(["Hello"], { from: "en", to: "es" }),
    ).rejects.toBeInstanceOf(TranslationNotConfiguredError);
    expect(calls).toBe(0);
  });

  it("fails with a sign-in message when there is no user token", async () => {
    const provider = new ServerTranslationProvider({
      endpoint: "https://render.example/translate",
      getAccessToken: async () => null,
      fetchFn: async () => jsonResponse({ translations: ["Hola"] }),
    });
    await expect(
      provider.translateBatch(["Hello"], { from: "en", to: "es" }),
    ).rejects.toBeInstanceOf(TranslationProviderError);
  });

  it("surfaces a server failure instead of faking a translation", async () => {
    const provider = new ServerTranslationProvider({
      endpoint: "https://render.example/translate",
      getAccessToken: async () => "user-token-fixture",
      fetchFn: async () => jsonResponse({}, false, 402),
    });
    await expect(
      provider.translateBatch(["Hello"], { from: "en", to: "es" }),
    ).rejects.toBeInstanceOf(TranslationProviderError);
  });
});
