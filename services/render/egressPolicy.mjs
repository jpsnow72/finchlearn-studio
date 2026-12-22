// Studio #628: render worker egress policy.
//
// The render service drives a headless browser over a caller supplied
// project. Every media URL in that project is caller selected, and the
// browser used to fetch them with no destination policy at all, so a
// project could point the worker at addresses on its own network
// (loopback, RFC1918, link local, cloud metadata) and the worker would
// request them during the render. This module is the decided fix
// (adjudication Dec 21, 2026, option B): a worker level egress policy
// on the render service. Public destinations only, private and link
// local ranges blocked, redirects re-validated, applied to every URL
// the render browser loads.
//
// The pure decisions live here so they are unit testable without a
// browser (the #629 pattern in ../jobAccess.mjs). The render server
// wires createEgressGuard into Puppeteer request interception: Chrome
// issues a fresh intercepted request for every redirect hop, so each
// hop is validated independently before any connection is made, and a
// hop to a private destination is aborted like any other blocked
// request. DNS is resolved here, before the request continues, and a
// name is refused when ANY resolved address is non public, so a public
// name that resolves (or rebinds) to a private address is refused.
//
// Operator configured origins are the only exception, and they are
// never caller controlled: the Studio app origin (STUDIO_URL), the
// render service's own public callback origin (PUBLIC_URL), plus any
// origins listed in RENDER_EGRESS_TRUSTED_ORIGINS. Those are trusted
// because the operator pointed the worker at them on purpose, which
// includes a loopback PUBLIC_URL in a local deployment.
import { isIP } from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";

export class EgressPolicyError extends Error {
  constructor(message) {
    super(message);
    this.name = "EgressPolicyError";
    this.code = "EGRESS_BLOCKED";
    this.status = 400;
  }
}

function blocked(message) {
  return new EgressPolicyError(`render egress blocked: ${message}`);
}

// ---------------------------------------------------------------------
// IP address classification
// ---------------------------------------------------------------------

function ipv4ToInt(address) {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value >>> 0;
}

function inCidr(value, network, prefixBits) {
  if (prefixBits === 0) return true;
  const mask = (0xffffffff << (32 - prefixBits)) >>> 0;
  return (value & mask) === (network & mask);
}

// Non globally routable IPv4 ranges. Documentation ranges are blocked
// too: they are never legitimate media destinations, and treating
// every special purpose range as non public fails closed.
const IPV4_BLOCKED_CIDRS = [
  [ipv4ToInt("0.0.0.0"), 8, "this host / software"],
  [ipv4ToInt("10.0.0.0"), 8, "private"],
  [ipv4ToInt("100.64.0.0"), 10, "shared address space (CGNAT)"],
  [ipv4ToInt("127.0.0.0"), 8, "loopback"],
  [ipv4ToInt("169.254.0.0"), 16, "link local (includes cloud metadata)"],
  [ipv4ToInt("172.16.0.0"), 12, "private"],
  [ipv4ToInt("192.0.0.0"), 24, "IETF protocol assignments"],
  [ipv4ToInt("192.0.2.0"), 24, "documentation TEST-NET-1"],
  [ipv4ToInt("192.168.0.0"), 16, "private"],
  [ipv4ToInt("198.18.0.0"), 15, "benchmarking"],
  [ipv4ToInt("198.51.100.0"), 24, "documentation TEST-NET-2"],
  [ipv4ToInt("203.0.113.0"), 24, "documentation TEST-NET-3"],
  [ipv4ToInt("224.0.0.0"), 4, "multicast"],
  [ipv4ToInt("240.0.0.0"), 4, "reserved (includes broadcast)"],
];

export function blockedIpv4Reason(address) {
  const value = ipv4ToInt(address);
  if (value === null) return "invalid IPv4 address";
  for (const [network, prefix, reason] of IPV4_BLOCKED_CIDRS) {
    if (inCidr(value, network, prefix)) return reason;
  }
  return null;
}

// Expand an IPv6 address to its 16 bytes. Returns null when the text
// is not a valid IPv6 address. An embedded IPv4 tail (for example
// ::ffff:127.0.0.1) is handled by rewriting it to two hex groups.
function ipv6ToBytes(address) {
  let text = address.toLowerCase();
  const v4Tail = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Tail) {
    const v4 = ipv4ToInt(v4Tail[1]);
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    text = `${text.slice(0, text.length - v4Tail[1].length)}${hi}:${lo}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 ? (halves[1] ? halves[1].split(":") : []) : null;
  let groups;
  if (tail === null) {
    if (head.length !== 8) return null;
    groups = head;
  } else {
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return null;
    groups = [...head, ...Array(missing).fill("0"), ...tail];
  }
  const bytes = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    const value = parseInt(group, 16);
    bytes.push((value >>> 8) & 0xff, value & 0xff);
  }
  return bytes.length === 16 ? bytes : null;
}

function bytesMatchPrefix(bytes, prefixBytes, prefixBits) {
  const fullBytes = Math.floor(prefixBits / 8);
  for (let i = 0; i < fullBytes; i++) {
    if (bytes[i] !== prefixBytes[i]) return false;
  }
  const remainingBits = prefixBits % 8;
  if (remainingBits === 0) return true;
  const mask = (0xff << (8 - remainingBits)) & 0xff;
  return (bytes[fullBytes] & mask) === (prefixBytes[fullBytes] & mask);
}

function embeddedIpv4(bytes, offset) {
  return bytes.slice(offset, offset + 4).join(".");
}

export function blockedIpv6Reason(address) {
  const bytes = ipv6ToBytes(address);
  if (!bytes) return "invalid IPv6 address";
  const prefix = (text, bits) => bytesMatchPrefix(bytes, ipv6ToBytes(text), bits);
  // IPv4 mapped addresses inherit the embedded address's verdict, so
  // ::ffff:127.0.0.1 is loopback even though the outer form is IPv6.
  if (prefix("::ffff:0.0.0.0", 96)) {
    return blockedIpv4Reason(embeddedIpv4(bytes, 12));
  }
  // 6to4 embeds an IPv4 address in bits 16..47; a 6to4 form of a
  // private address reaches that private address, so it inherits the
  // embedded verdict too. NAT64 well known prefix forms are blocked
  // outright: translation gateways are never legitimate media hosts.
  if (prefix("2002::", 16)) {
    const reason = blockedIpv4Reason(embeddedIpv4(bytes, 2));
    if (reason) return `6to4 embedded ${reason}`;
  }
  if (prefix("64:ff9b::", 96) || prefix("64:ff9b:1::", 48)) return "NAT64 translation prefix";
  if (bytes.every((b) => b === 0)) return "unspecified";
  if (prefix("::1", 128)) return "loopback";
  if (prefix("100::", 64)) return "discard only";
  if (prefix("2001::", 32)) return "teredo (embeds an IPv4 destination)";
  if (prefix("2001:2::", 48)) return "benchmarking";
  if (prefix("2001:db8::", 32)) return "documentation";
  if (prefix("2001:20::", 28)) return "orchid";
  if (prefix("3fff::", 20)) return "documentation";
  if (prefix("5f00::", 16)) return "segment routing SID";
  if (prefix("fc00::", 7)) return "unique local (includes cloud metadata fd00:ec2::254)";
  if (prefix("fe80::", 10)) return "link local";
  if (prefix("ff00::", 8)) return "multicast";
  return null;
}

/** True only for a globally routable unicast IP address. */
export function isPublicIpAddress(address) {
  if (typeof address !== "string") return false;
  const family = isIP(address);
  if (family === 4) return blockedIpv4Reason(address) === null;
  if (family === 6) return blockedIpv6Reason(address) === null;
  return false;
}

export function blockedIpReason(address) {
  const family = isIP(address ?? "");
  if (family === 4) return blockedIpv4Reason(address);
  if (family === 6) return blockedIpv6Reason(address);
  return "not an IP address";
}

// ---------------------------------------------------------------------
// URL destination validation
// ---------------------------------------------------------------------

// Hostnames that name a metadata or local service no matter what DNS
// says about them. The address checks below already refuse the usual
// metadata addresses; these names fail closed as well.
const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.google",
  "metadata",
  "instance-data",
]);

const NON_NETWORK_PROTOCOLS = new Set(["data:", "blob:", "about:", "chrome:", "chrome-extension:", "devtools:"]);

/** True for URLs that never cause network egress (inline or internal). */
export function isNonNetworkUrl(raw) {
  try {
    return NON_NETWORK_PROTOCOLS.has(new URL(String(raw)).protocol);
  } catch {
    return false;
  }
}

function normalizeTrustedOrigins(trustedOrigins) {
  const origins = new Set();
  for (const entry of trustedOrigins ?? []) {
    if (!entry) continue;
    try {
      origins.add(new URL(String(entry)).origin);
    } catch {
      // A malformed operator entry is ignored, never trusted loosely.
    }
  }
  return origins;
}

export function isTrustedOrigin(raw, trustedOrigins) {
  try {
    const url = new URL(String(raw));
    return normalizeTrustedOrigins(trustedOrigins).has(url.origin);
  } catch {
    return false;
  }
}

async function defaultLookup(hostname) {
  const records = await dnsLookup(hostname, { all: true, verbatim: true });
  return records.map((record) => record.address);
}

/**
 * Validate one caller selected destination. Resolves to
 * { url, addresses, trusted } for a public http(s) destination (or an
 * operator trusted origin) and throws EgressPolicyError otherwise:
 * a non http(s) scheme, credentials in the URL, a blocked or bare
 * hostname, an IP literal in a non public range, a DNS failure, an
 * empty DNS answer, or a name where ANY resolved address is non
 * public. Failing closed on a mixed DNS answer is what refuses a
 * public name that resolves to a private address.
 *
 * `lookup` is injectable for tests: (hostname) => Promise<string[]>.
 * `schemes` exists for the browser guard, which also subjects ws(s)
 * connections to the same destination checks.
 */
export async function assertPublicDestination(raw, { lookup = defaultLookup, trustedOrigins = [], schemes = ["http:", "https:"] } = {}) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    throw blocked(`unparseable URL ${JSON.stringify(String(raw).slice(0, 120))}`);
  }
  if (!schemes.includes(url.protocol)) {
    throw blocked(`scheme ${url.protocol} is not allowed`);
  }
  if (normalizeTrustedOrigins(trustedOrigins).has(url.origin)) {
    return { url, addresses: [], trusted: true };
  }
  if (url.username || url.password) {
    throw blocked("URLs with embedded credentials are not allowed");
  }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!hostname) throw blocked("URL has no host");
  if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith(".localhost")) {
    throw blocked(`host ${hostname} is a local or metadata name`);
  }
  const literalFamily = isIP(hostname);
  if (literalFamily) {
    const reason = blockedIpReason(hostname);
    if (reason) throw blocked(`destination ${hostname} is not public (${reason})`);
    return { url, addresses: [hostname], trusted: false };
  }
  // A bare single label name can resolve through DNS search domains to
  // a host on the worker's own network; legitimate public media hosts
  // are fully qualified.
  if (!hostname.includes(".")) {
    throw blocked(`host ${hostname} is not a fully qualified public name`);
  }
  let addresses;
  try {
    addresses = await lookup(hostname);
  } catch {
    throw blocked(`host ${hostname} could not be resolved`);
  }
  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw blocked(`host ${hostname} resolved to no addresses`);
  }
  for (const address of addresses) {
    const reason = blockedIpReason(address);
    if (reason) {
      throw blocked(`host ${hostname} resolves to ${address}, which is not public (${reason})`);
    }
  }
  return { url, addresses, trusted: false };
}

// ---------------------------------------------------------------------
// Browser request guard
// ---------------------------------------------------------------------

/**
 * Puppeteer request interception guard for one render job. Every
 * request the render browser makes passes through check() before it
 * continues, including every redirect hop (each hop is a fresh
 * intercepted request) and every fetch, image, video, and audio load
 * the export code triggers. Blocked requests are aborted before any
 * connection is made and recorded; the render server fails the job
 * when the blocked list is non empty, so a project cannot silently
 * render with its blocked media skipped.
 *
 * DNS answers are cached per guard (one job), keyed by hostname.
 */
export function createEgressGuard({ lookup = defaultLookup, trustedOrigins = [], onBlocked = null } = {}) {
  const blockedRequests = [];
  const cache = new Map();
  const cachingLookup = (hostname) => {
    if (!cache.has(hostname)) {
      cache.set(hostname, Promise.resolve().then(() => lookup(hostname)));
    }
    return cache.get(hostname);
  };

  async function check(raw) {
    if (isNonNetworkUrl(raw)) return { allowed: true, nonNetwork: true };
    const result = await assertPublicDestination(raw, {
      lookup: cachingLookup,
      trustedOrigins,
      schemes: ["http:", "https:", "ws:", "wss:"],
    });
    return { allowed: true, trusted: result.trusted, addresses: result.addresses };
  }

  async function handleRequest(request) {
    if (typeof request.isInterceptResolutionHandled === "function" && request.isInterceptResolutionHandled()) return;
    const raw = typeof request.url === "function" ? request.url() : String(request.url ?? "");
    try {
      await check(raw);
    } catch (err) {
      const entry = { url: raw, reason: err instanceof Error ? err.message : String(err) };
      blockedRequests.push(entry);
      if (onBlocked) {
        try { onBlocked(entry); } catch { /* a logging hook never reopens egress */ }
      }
      try { await request.abort("blockedbyclient"); } catch { /* request already handled */ }
      return;
    }
    try { await request.continue(); } catch { /* request already handled */ }
  }

  function assertNoBlocked() {
    if (blockedRequests.length === 0) return;
    const first = blockedRequests[0];
    throw new EgressPolicyError(
      `render destination blocked by egress policy: ${first.url} (${first.reason})` +
      (blockedRequests.length > 1 ? `; ${blockedRequests.length - 1} more blocked request(s)` : ""),
    );
  }

  return { check, handleRequest, assertNoBlocked, blockedRequests };
}
