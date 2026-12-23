// @vitest-environment jsdom
/**
 * Studio #638: every server render failure mode surfaces as one
 * plain-language message with a pointer to the local Download
 * fallback. Raw status codes and service detail never appear in the
 * message the UI can show; they stay in the error detail and the
 * console log only.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

// Same jobAuth stub as s35StudioFixes: a signed-in session, so the
// render service calls actually reach the stubbed fetch.
vi.mock("../jobAuth", () => ({
  jobAuth: async () => ({ authorization: "Bearer test-token" }),
}));

const PLAIN = "Server rendering is not available right now.";
const POINTER = "Use the Download button below.";

function jsonResponse(ok: boolean, status: number, body: unknown): Response {
  return {
    ok,
    status,
    json: async () => body,
    blob: async () => new Blob(["x"], { type: "video/mp4" }),
  } as unknown as Response;
}

async function loadServerRender() {
  vi.stubEnv("VITE_RENDER_URL", "https://render.example.invalid");
  vi.stubEnv("VITE_RENDER_KEY", "test-key");
  vi.resetModules();
  return import("../serverRender.js");
}

const project = { id: "p1", name: "Demo", scenes: [] } as never;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.restoreAllMocks();
});

describe("#638 server render failure wording", () => {
  it("maps a refused job (404 with service detail) to the plain message", async () => {
    const { requestServerRender, serverRenderFailureMessage } = await loadServerRender();
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(false, 404, { error: "not found" })));
    const err = await requestServerRender(project, { width: 1280, height: 720 }, false, () => {})
      .catch((e: unknown) => e);
    expect(serverRenderFailureMessage(err)).toContain(PLAIN);
    expect(serverRenderFailureMessage(err)).toContain(POINTER);
    const shown = serverRenderFailureMessage(err);
    expect(shown).not.toContain("404");
    expect(shown).not.toContain("refused");
    expect(shown).not.toContain("not found");
    expect((err as Error).message).toBe(shown);
  });

  it("maps an unreachable service to the plain message, not the raw fetch error", async () => {
    const { requestServerRender, serverRenderFailureMessage } = await loadServerRender();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    const err = await requestServerRender(project, { width: 1280, height: 720 }, false, () => {})
      .catch((e: unknown) => e);
    expect(serverRenderFailureMessage(err)).toContain(PLAIN);
    expect(serverRenderFailureMessage(err)).toContain(POINTER);
    expect(serverRenderFailureMessage(err)).not.toContain("Failed to fetch");
  });

  it("maps a job error state to the plain message without the service error text", async () => {
    const { requestServerRender, serverRenderFailureMessage } = await loadServerRender();
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      if (input.endsWith("/jobs")) return jsonResponse(true, 200, { jobId: "j1", token: "t1" });
      return jsonResponse(true, 200, { state: "error", error: "ffmpeg exited 42 on node 7" });
    }));
    const err = await requestServerRender(project, { width: 1280, height: 720 }, false, () => {})
      .catch((e: unknown) => e);
    expect(serverRenderFailureMessage(err)).toContain(PLAIN);
    expect(serverRenderFailureMessage(err)).not.toContain("ffmpeg");
  }, 15000);

  it("maps a failed file download to its own plain variant with the Download pointer", async () => {
    const { requestServerRender, serverRenderFailureMessage } = await loadServerRender();
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      if (input.endsWith("/jobs")) return jsonResponse(true, 200, { jobId: "j1", token: "t1" });
      if (input.includes("/file")) return jsonResponse(false, 500, {});
      return jsonResponse(true, 200, { state: "done", error: null });
    }));
    const err = await requestServerRender(project, { width: 1280, height: 720 }, false, () => {})
      .catch((e: unknown) => e);
    const shown = serverRenderFailureMessage(err);
    expect(shown).toContain("could not be downloaded");
    expect(shown).toContain(POINTER);
    expect(shown).not.toContain("500");
  }, 15000);

  it("gives timeout and unknown errors the right plain variants", async () => {
    const { ServerRenderError, serverRenderFailureMessage } = await loadServerRender();
    const timeout = serverRenderFailureMessage(new ServerRenderError("timeout", "15 minutes"));
    expect(timeout).toContain("took too long");
    expect(timeout).toContain(POINTER);
    expect(serverRenderFailureMessage(new Error("boom (503)"))).toContain(PLAIN);
    expect(serverRenderFailureMessage(new Error("boom (503)"))).not.toContain("503");
  });

  it("keeps technical detail on the error object and in console.error only", async () => {
    const { requestServerRender, ServerRenderError } = await loadServerRender();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(false, 404, { error: "not found" })));
    const err = await requestServerRender(project, { width: 1280, height: 720 }, false, () => {})
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ServerRenderError);
    expect((err as InstanceType<typeof ServerRenderError>).detail).toContain("404");
    expect(logged.mock.calls.flat().join(" ")).toContain("404");
    expect((err as Error).message).not.toContain("404");
  });
});
