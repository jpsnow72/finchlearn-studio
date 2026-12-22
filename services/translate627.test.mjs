// Studio #627 item 3: the finch-translate service holds the Google
// provider key on the server, verifies the caller's account, and
// meters per account. The browser must hold no provider key.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  MAX_ACCOUNT_CHARS_PER_MONTH,
  batchChars,
  createTranslateMeter,
  validateTranslateRequest,
} from "./translate/meter.mjs";

const SERVER = readFileSync(
  fileURLToPath(new URL("./translate/server.mjs", import.meta.url)),
  "utf8",
);
const EDITOR_TRANSLATION = readFileSync(
  fileURLToPath(
    new URL("../apps/editor/src/translation.ts", import.meta.url),
  ),
  "utf8",
);

describe("translate meter (#627)", () => {
  it("admits within the monthly character budget and denies past it", () => {
    const meter = createTranslateMeter(100);
    expect(meter.check("user-a", 60).allowed).toBe(true);
    meter.charge("user-a", 60);
    expect(meter.check("user-a", 41).allowed).toBe(false);
    expect(meter.check("user-a", 40).allowed).toBe(true);
    // Another account has its own budget.
    expect(meter.check("user-b", 100).allowed).toBe(true);
  });

  it("resets in a new UTC month", () => {
    const meter = createTranslateMeter(100);
    const dec = new Date("2026-12-31T23:00:00Z");
    const jan = new Date("2027-01-01T01:00:00Z");
    meter.charge("user-a", 100, dec);
    expect(meter.check("user-a", 1, dec).allowed).toBe(false);
    expect(meter.check("user-a", 100, jan).allowed).toBe(true);
  });

  it("uses the production monthly cap by default", () => {
    const meter = createTranslateMeter();
    expect(meter.check("user-a", MAX_ACCOUNT_CHARS_PER_MONTH).allowed).toBe(true);
    expect(meter.check("user-a", MAX_ACCOUNT_CHARS_PER_MONTH + 1).allowed).toBe(false);
  });
});

describe("translate request validation (#627)", () => {
  it("accepts a bounded batch and counts its characters", () => {
    const valid = validateTranslateRequest({
      texts: ["Hello", "World"],
      from: "en",
      to: "zh-CN",
    });
    expect(valid.error).toBeUndefined();
    expect(batchChars(valid.texts)).toBe(10);
  });

  it("rejects empty, oversized, and malformed requests", () => {
    expect(validateTranslateRequest({ texts: [], from: "en", to: "es" }).error).toBeTruthy();
    expect(
      validateTranslateRequest({ texts: ["x".repeat(5001)], from: "en", to: "es" }).error,
    ).toBeTruthy();
    expect(
      validateTranslateRequest({ texts: ["hi"], from: "en;drop", to: "es" }).error,
    ).toBeTruthy();
    expect(validateTranslateRequest(null).error).toBeTruthy();
  });
});

describe("translate server wiring (#627)", () => {
  it("keeps the provider key in the server environment only", () => {
    expect(SERVER).toContain("process.env.GOOGLE_TRANSLATE_API_KEY");
    expect(SERVER).not.toContain("VITE_GOOGLE_TRANSLATE_API_KEY");
    expect(SERVER).toContain('"x-goog-api-key"');
  });

  it("verifies the account before any provider call and charges only after success", () => {
    const accountCheck = SERVER.indexOf("await account(req");
    const providerCall = SERVER.indexOf("callGoogleTranslate(valid.texts");
    const charge = SERVER.indexOf("meter.charge(userId, chars)");
    expect(accountCheck).toBeGreaterThan(-1);
    expect(providerCall).toBeGreaterThan(accountCheck);
    expect(charge).toBeGreaterThan(providerCall);
  });

  it("fails closed when unconfigured", () => {
    expect(SERVER).toContain("translation_not_configured");
    expect(SERVER.indexOf("translation_not_configured")).toBeLessThan(
      SERVER.indexOf("await account(req"),
    );
  });
});

describe("editor translation wiring (#627)", () => {
  it("holds no provider key and no Google endpoint in the browser", () => {
    expect(EDITOR_TRANSLATION).not.toContain("VITE_GOOGLE_TRANSLATE_API_KEY");
    expect(EDITOR_TRANSLATION).not.toContain("translation.googleapis.com");
    expect(EDITOR_TRANSLATION).not.toContain("x-goog-api-key");
    expect(EDITOR_TRANSLATION).toContain("VITE_TRANSLATE_URL");
    expect(EDITOR_TRANSLATION).toContain("serverTranslationProvider");
  });
});
