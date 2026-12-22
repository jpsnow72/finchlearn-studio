/**
 * meter.mjs: the finch-translate usage meter (Studio #627 item 3).
 *
 * Translation used to run from the browser with the Google provider
 * key shipped in the build. It now runs behind this service, and the
 * service meters it per account before any provider work: a bounded
 * number of source characters per account per UTC month, a bounded
 * batch size, and a bounded single string. The pure decisions live
 * here so they are unit testable; server.mjs keeps the counters,
 * admits or denies, calls the provider, and charges the meter only
 * after a successful provider response, so failed translations are
 * never charged (the same rule the generate service follows).
 */

export const MAX_BATCH_TEXTS = 128;
export const MAX_TEXT_CHARS = 5_000;
export const MAX_BATCH_CHARS = 20_000;
export const MAX_ACCOUNT_CHARS_PER_MONTH = 100_000;

export function monthKey(now = new Date()) {
  return now.toISOString().slice(0, 7);
}

export function batchChars(texts) {
  return texts.reduce((sum, t) => sum + t.length, 0);
}

/**
 * Validate one translate request body. Returns { texts, from, to } or
 * { error } with a plain message. Language tags are short provider
 * codes (en, es, zh-CN, ...); anything longer or with other characters
 * is not a language tag this service forwards.
 */
export function validateTranslateRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "request body must be a JSON object" };
  }
  const { texts, from, to } = body;
  if (!Array.isArray(texts) || texts.length === 0) {
    return { error: "texts must be a non-empty array of strings" };
  }
  if (texts.length > MAX_BATCH_TEXTS) {
    return { error: `texts is limited to ${MAX_BATCH_TEXTS} strings per request` };
  }
  for (const t of texts) {
    if (typeof t !== "string" || t.length === 0) {
      return { error: "every text must be a non-empty string" };
    }
    if (t.length > MAX_TEXT_CHARS) {
      return { error: `each text is limited to ${MAX_TEXT_CHARS} characters` };
    }
  }
  if (batchChars(texts) > MAX_BATCH_CHARS) {
    return { error: `a request is limited to ${MAX_BATCH_CHARS} characters` };
  }
  const tag = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
  if (typeof from !== "string" || !tag.test(from)) {
    return { error: "from must be a language tag" };
  }
  if (typeof to !== "string" || !tag.test(to)) {
    return { error: "to must be a language tag" };
  }
  return { texts, from, to };
}

/**
 * Per-account monthly character meter. Counters are process local,
 * keyed by account and UTC month; a new month starts every account
 * at zero. check() never charges; charge() is called only after a
 * successful provider response.
 */
export function createTranslateMeter(limit = MAX_ACCOUNT_CHARS_PER_MONTH) {
  const usage = new Map();
  const keyOf = (accountId, now) => `${accountId}|${monthKey(now)}`;
  return {
    check(accountId, chars, now = new Date()) {
      const used = usage.get(keyOf(accountId, now)) ?? 0;
      const allowed = used + chars <= limit;
      return { allowed, used, limit, remaining: Math.max(0, limit - used) };
    },
    charge(accountId, chars, now = new Date()) {
      const key = keyOf(accountId, now);
      const used = (usage.get(key) ?? 0) + chars;
      usage.set(key, used);
      return { used, limit, remaining: Math.max(0, limit - used) };
    },
    usageFor(accountId, now = new Date()) {
      return usage.get(keyOf(accountId, now)) ?? 0;
    },
  };
}
