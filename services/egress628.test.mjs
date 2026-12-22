// Studio #628 regression tests: render worker egress policy.
//
// The render browser used to load caller selected project media URLs
// with no destination policy. The policy decisions are pure functions
// plus an injectable DNS lookup in render/egressPolicy.mjs, so they
// are pinned here without a browser or a network: the lookup fixture
// is the network, exactly like the existing service tests mock theirs.
import { describe, expect, it } from "vitest";
import {
  EgressPolicyError,
  assertPublicDestination,
  blockedIpv4Reason,
  blockedIpv6Reason,
  createEgressGuard,
  isPublicIpAddress,
  isTrustedOrigin,
} from "./render/egressPolicy.mjs";

// Public fixture addresses: 93.184.216.34 (example.com's long standing
// public address) and Cloudflare / Google public resolvers.
const DNS = new Map([
  ["media.example.com", ["93.184.216.34"]],
  ["cdn.example.com", ["93.184.216.34", "2606:4700:4700::1111"]],
  ["private.example.com", ["192.168.1.10"]],
  ["rebinding.example.com", ["93.184.216.34", "10.0.0.7"]],
  ["metadata.example.com", ["169.254.169.254"]],
  ["v6-private.example.com", ["fd00:ec2::254"]],
]);

async function lookup(hostname) {
  if (DNS.has(hostname)) return DNS.get(hostname);
  throw new Error(`getaddrinfo ENOTFOUND ${hostname}`);
}

function fakeRequest(url) {
  const calls = [];
  return {
    calls,
    url: () => url,
    isInterceptResolutionHandled: () => false,
    continue: async () => { calls.push("continue"); },
    abort: async (reason) => { calls.push(`abort:${reason}`); },
  };
}

describe("IP classification (#628)", () => {
  it("treats globally routable addresses as public", () => {
    for (const ip of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "172.32.0.1", "11.0.0.1", "2606:4700:4700::1111", "2001:4860:4860::8888", "::ffff:8.8.8.8"]) {
      expect(isPublicIpAddress(ip), ip).toBe(true);
    }
  });

  it("refuses private, loopback, link local, and metadata IPv4 ranges", () => {
    const blockedIps = [
      "10.0.0.5", "172.16.0.5", "172.31.255.255", "192.168.1.10",
      "127.0.0.1", "127.53.0.1", "169.254.169.254", "169.254.0.1",
      "100.64.0.1", "0.0.0.0", "198.18.0.1", "203.0.113.9",
      "224.0.0.1", "255.255.255.255",
    ];
    for (const ip of blockedIps) {
      expect(isPublicIpAddress(ip), ip).toBe(false);
      expect(blockedIpv4Reason(ip), ip).not.toBeNull();
    }
  });

  it("refuses private, loopback, link local, and metadata IPv6 ranges", () => {
    const blockedIps = [
      "::1", "::", "fe80::1", "febf::ffff", "fc00::1", "fd00:ec2::254",
      "ff02::1", "2001:db8::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1",
      "64:ff9b::a9fe:a9fe", "2002:0a00:0001::1",
    ];
    for (const ip of blockedIps) {
      expect(isPublicIpAddress(ip), ip).toBe(false);
      expect(blockedIpv6Reason(ip), ip).not.toBeNull();
    }
    expect(isPublicIpAddress("not-an-ip")).toBe(false);
  });
});

describe("destination validation (#628)", () => {
  it("refuses private, loopback, and metadata destinations by literal address", async () => {
    const urls = [
      "http://127.0.0.1/admin",
      "http://10.0.0.5/clip.mp4",
      "https://192.168.0.20/clip.mp4",
      "http://172.16.4.2/clip.mp4",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/admin",
      "http://[fe80::1]/clip.mp4",
      "http://[fd00:ec2::254]/latest/meta-data/",
    ];
    for (const url of urls) {
      await expect(assertPublicDestination(url, { lookup }), url).rejects.toBeInstanceOf(EgressPolicyError);
    }
  });

  it("refuses local and metadata hostnames, bare names, and credentialed URLs", async () => {
    const urls = [
      "http://localhost:8791/jobs",
      "http://worker.localhost/clip.mp4",
      "https://metadata.google.internal/computeMetadata/v1/",
      "http://intranet/clip.mp4",
      "https://user:pass@media.example.com/clip.mp4",
    ];
    for (const url of urls) {
      await expect(assertPublicDestination(url, { lookup }), url).rejects.toBeInstanceOf(EgressPolicyError);
    }
  });

  it("refuses non http(s) schemes", async () => {
    const urls = [
      "file:///etc/passwd",
      "ftp://media.example.com/clip.mp4",
      "gopher://media.example.com/",
      "chrome://settings",
      "data:text/plain;base64,SGVsbG8=",
    ];
    for (const url of urls) {
      await expect(assertPublicDestination(url, { lookup }), url).rejects.toBeInstanceOf(EgressPolicyError);
    }
  });

  it("refuses a public name resolving to a private address, including a mixed answer", async () => {
    await expect(assertPublicDestination("https://private.example.com/clip.mp4", { lookup })).rejects.toBeInstanceOf(EgressPolicyError);
    await expect(assertPublicDestination("https://rebinding.example.com/clip.mp4", { lookup })).rejects.toBeInstanceOf(EgressPolicyError);
    await expect(assertPublicDestination("https://metadata.example.com/latest/meta-data/", { lookup })).rejects.toBeInstanceOf(EgressPolicyError);
    await expect(assertPublicDestination("https://v6-private.example.com/clip.mp4", { lookup })).rejects.toBeInstanceOf(EgressPolicyError);
  });

  it("fails closed when DNS fails or answers empty", async () => {
    await expect(assertPublicDestination("https://missing.example.com/clip.mp4", { lookup })).rejects.toBeInstanceOf(EgressPolicyError);
    await expect(assertPublicDestination("https://media.example.com/clip.mp4", { lookup: async () => [] })).rejects.toBeInstanceOf(EgressPolicyError);
  });

  it("allows a normal public destination, by name and by literal address", async () => {
    const byName = await assertPublicDestination("https://media.example.com/clip.mp4", { lookup });
    expect(byName.addresses).toEqual(["93.184.216.34"]);
    expect(byName.trusted).toBe(false);
    const dual = await assertPublicDestination("https://cdn.example.com/clip.mp4", { lookup });
    expect(dual.addresses).toHaveLength(2);
    let lookups = 0;
    const byLiteral = await assertPublicDestination("https://8.8.8.8/clip.mp4", {
      lookup: async () => { lookups += 1; return []; },
    });
    expect(byLiteral.addresses).toEqual(["8.8.8.8"]);
    expect(lookups).toBe(0);
  });

  it("allows operator trusted origins without a DNS check, and only those origins", async () => {
    const trustedOrigins = ["http://127.0.0.1:8797", "https://studio.finchlearn.com"];
    const callback = await assertPublicDestination("http://127.0.0.1:8797/jobs/abc/result", { lookup, trustedOrigins });
    expect(callback.trusted).toBe(true);
    expect(isTrustedOrigin("https://studio.finchlearn.com/?render=1", trustedOrigins)).toBe(true);
    expect(isTrustedOrigin("https://studio.finchlearn.com.evil.example.com/", trustedOrigins)).toBe(false);
    await expect(assertPublicDestination("http://127.0.0.1:9999/admin", { lookup, trustedOrigins })).rejects.toBeInstanceOf(EgressPolicyError);
  });
});

describe("browser request guard (#628)", () => {
  it("continues a normal public request and inline data", async () => {
    const guard = createEgressGuard({ lookup, trustedOrigins: ["https://studio.finchlearn.com"] });
    const media = fakeRequest("https://media.example.com/clip.mp4");
    await guard.handleRequest(media);
    expect(media.calls).toEqual(["continue"]);
    const inline = fakeRequest("data:image/png;base64,iVBORw0KGgo=");
    await guard.handleRequest(inline);
    expect(inline.calls).toEqual(["continue"]);
    expect(guard.blockedRequests).toEqual([]);
    expect(() => guard.assertNoBlocked()).not.toThrow();
  });

  it("aborts a private destination before any connection", async () => {
    const guard = createEgressGuard({ lookup });
    const req = fakeRequest("http://169.254.169.254/latest/meta-data/");
    await guard.handleRequest(req);
    expect(req.calls).toEqual(["abort:blockedbyclient"]);
    expect(guard.blockedRequests).toHaveLength(1);
    expect(() => guard.assertNoBlocked()).toThrow(EgressPolicyError);
  });

  it("refuses a redirect hop to a private destination", async () => {
    // Chrome follows a redirect by issuing a fresh intercepted
    // request for the target, so the guard re-validates every hop:
    // the public first hop continues, the private redirect target is
    // aborted before it is ever connected to.
    const guard = createEgressGuard({ lookup });
    const firstHop = fakeRequest("https://media.example.com/redirect");
    await guard.handleRequest(firstHop);
    expect(firstHop.calls).toEqual(["continue"]);
    const redirectHop = fakeRequest("http://192.168.1.10/internal");
    await guard.handleRequest(redirectHop);
    expect(redirectHop.calls).toEqual(["abort:blockedbyclient"]);
    expect(guard.blockedRequests.map((entry) => entry.url)).toEqual(["http://192.168.1.10/internal"]);
  });

  it("aborts non http(s) network schemes and continues the trusted callback", async () => {
    const guard = createEgressGuard({ lookup, trustedOrigins: ["http://127.0.0.1:8797"] });
    const file = fakeRequest("file:///etc/passwd");
    await guard.handleRequest(file);
    expect(file.calls).toEqual(["abort:blockedbyclient"]);
    const callback = fakeRequest("http://127.0.0.1:8797/jobs/abc/result");
    await guard.handleRequest(callback);
    expect(callback.calls).toEqual(["continue"]);
  });
});
