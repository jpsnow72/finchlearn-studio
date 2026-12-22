/**
 * finch-translate: the FinchLearn Studio translation service
 * (Studio #627 item 3).
 *
 * Before this service the editor read the Google Cloud Translation
 * API key from a Vite build variable and called Google directly
 * from the browser, so every browser user
 * received the provider credential and could reuse it within its
 * provider-side restrictions, consuming shared quota and potentially
 * incurring charges. The browser now holds no provider key at all:
 *
 *   GET  /health  -> { ok, configured, service }
 *   POST /        (user Bearer token)
 *                 { texts: string[], from, to }
 *               -> { translations: string[], meter }
 *
 * Trust and metering:
 *   - The Google API key lives ONLY in this service's environment on
 *     the host (GOOGLE_TRANSLATE_API_KEY). It is never in the client
 *     bundle and never in a VITE_ variable. With no key set the
 *     service is honestly unconfigured: health says so and POST fails
 *     closed with code "translation_not_configured" before any
 *     metering or provider call.
 *   - Callers authenticate with the signed-in user's Supabase JWT,
 *     verified server side through the shared jobAccess account()
 *     check (the finch-asr / finch-ingest pattern). Anonymous or
 *     invalid tokens get a 401 and no provider call.
 *   - Requests are metered per account (meter.mjs): bounded batch
 *     size and characters per request, and a bounded number of source
 *     characters per account per month. The meter is charged only
 *     after a successful provider response; denied and failed
 *     requests are never charged and never reach the provider.
 *
 * The service is mounted by nginx at
 * https://render.finchlearn.com/translate (a leading /translate
 * prefix on the path is stripped here, like finch-generate). The
 * editor build points VITE_TRANSLATE_URL at that URL; the variable
 * carries an address, not a credential.
 *
 * Env: PORT (8800), GOOGLE_TRANSLATE_API_KEY (optional; unset =
 * unconfigured), GOOGLE_TRANSLATE_ENDPOINT
 * (https://translation.googleapis.com/language/translate/v2),
 * SUPABASE_URL, SUPABASE_ANON_KEY (account verification; the anon
 * key is the public client key, used only to verify user tokens).
 */
import { createServer } from "node:http";
import { account } from "../jobAccess.mjs";
import {
  batchChars,
  createTranslateMeter,
  validateTranslateRequest,
} from "./meter.mjs";

const PORT = Number(process.env.PORT ?? 8800);
const GOOGLE_TRANSLATE_API_KEY = process.env.GOOGLE_TRANSLATE_API_KEY ?? "";
const GOOGLE_TRANSLATE_ENDPOINT = (
  process.env.GOOGLE_TRANSLATE_ENDPOINT ??
  "https://translation.googleapis.com/language/translate/v2"
).replace(/\/$/, "");
const PROVIDER_TIMEOUT_MS = 30_000;
const MAX_BODY_BYTES = 256 * 1024;

const ALLOWED_ORIGINS = new Set([
  "https://studio.finchlearn.com",
  "https://finchlearn-studio.pages.dev",
  "https://devstudio.finchlearn.com",
  "https://finchlearn-studio-dev.pages.dev",
  "http://localhost:5173",
  "http://localhost:5174",
]);

const meter = createTranslateMeter();

const configured = () => GOOGLE_TRANSLATE_API_KEY.length > 0;

function log(event, fields = {}) {
  console.log(JSON.stringify({ svc: "finch-translate", event, ...fields }));
}

function corsHeaders(req) {
  const origin = req.headers.origin;
  if (!origin || !ALLOWED_ORIGINS.has(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, authorization",
    vary: "Origin",
  };
}

function sendJson(req, res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(text),
    ...corsHeaders(req),
  });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function decodeHtmlEntities(text) {
  return text
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

async function callGoogleTranslate(texts, from, to) {
  const res = await fetch(GOOGLE_TRANSLATE_ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": GOOGLE_TRANSLATE_API_KEY,
    },
    body: JSON.stringify({ q: texts, source: from, target: to, format: "text" }),
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw Object.assign(new Error(`provider status ${res.status}`), { status: res.status });
  }
  const body = await res.json().catch(() => null);
  const translations = body?.data?.translations;
  if (!Array.isArray(translations) || translations.length !== texts.length) {
    throw new Error("provider returned an unexpected result");
  }
  return translations.map((t) => {
    if (typeof t?.translatedText !== "string") {
      throw new Error("provider returned an unexpected result");
    }
    return decodeHtmlEntities(t.translatedText);
  });
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    let path = url.pathname;
    if (path === "/translate") path = "/";
    else if (path.startsWith("/translate/")) path = path.slice("/translate".length);

    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders(req));
      res.end();
      return;
    }
    if (req.method === "GET" && (path === "/" || path === "/health")) {
      return sendJson(req, res, 200, {
        ok: true,
        service: "finch-translate",
        configured: configured(),
      });
    }
    if (req.method !== "POST" || path !== "/") {
      return sendJson(req, res, 404, { error: "not found", code: "not_found" });
    }

    if (!configured()) {
      return sendJson(req, res, 503, {
        error: "Translation is not configured on the server. Nothing was translated.",
        code: "translation_not_configured",
      });
    }

    const userId = await account(req, "translate");
    if (!userId) {
      return sendJson(req, res, 401, {
        error: "Sign in to translate. Nothing was translated.",
        code: "authentication_required",
      });
    }

    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return sendJson(req, res, 400, {
        error: "The translation request could not be read.",
        code: "invalid_request",
      });
    }
    const valid = validateTranslateRequest(body);
    if (valid.error) {
      return sendJson(req, res, 400, { error: valid.error, code: "invalid_request" });
    }

    const chars = batchChars(valid.texts);
    const admission = meter.check(userId, chars);
    if (!admission.allowed) {
      log("TRANSLATE_DENIED", { userId, chars, used: admission.used });
      return sendJson(req, res, 402, {
        error:
          "Your monthly translation allowance is used up for this account. " +
          "Nothing was translated and nothing was counted.",
        code: "translation_allowance_exhausted",
        meter: admission,
      });
    }

    let translations;
    try {
      translations = await callGoogleTranslate(valid.texts, valid.from, valid.to);
    } catch (err) {
      log("TRANSLATE_ERROR", { userId, error: String(err?.message ?? err) });
      return sendJson(req, res, 502, {
        error: "The translation service could not complete that request. Nothing was translated and nothing was counted.",
        code: "translation_provider_error",
      });
    }

    const charged = meter.charge(userId, chars);
    log("TRANSLATE_OK", { userId, texts: valid.texts.length, chars, used: charged.used });
    return sendJson(req, res, 200, { translations, meter: charged });
  } catch (err) {
    log("TRANSLATE_ERROR", { error: String(err?.message ?? err) });
    return sendJson(req, res, 500, {
      error: "The translation service hit an unexpected error. Nothing was translated.",
      code: "translation_internal_error",
    });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  log("LISTEN", { port: PORT, configured: configured() });
});
