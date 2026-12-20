import { expect, it, vi } from "vitest";

let handle;
vi.mock("node:http", () => ({
  createServer(handler) {
    handle = handler;
    return { listen() {} };
  },
}));
vi.mock("node:fs/promises", () => ({ mkdir: async () => {}, rm: async () => {}, readFile: vi.fn(), stat: vi.fn() }));
vi.mock("../jobAccess.mjs", async (original) => ({
  ...await original(),
  account: async () => "fixture",
  uploadMetadata: () => ({ clipId: "clip", contentHash: "hash" }),
  receive: vi.fn(),
}));
const { receive } = await import("../jobAccess.mjs");
vi.stubEnv("OPENAI_API_KEY", "fixture");
await import("./server.mjs");
vi.unstubAllEnvs();

function send(method) {
  const req = { method, url: "/jobs", headers: { origin: "https://devstudio.finchlearn.com" } };
  const res = { setHeader() {}, writeHead: vi.fn(), end() {} };
  return handle(req, res).then(() => res.writeHead.mock.calls[0]);
}

it("allows devstudio preflight", async () => {
  expect((await send("OPTIONS"))[1]["access-control-allow-origin"]).toBe("https://devstudio.finchlearn.com");
});

it("reserves capacity before reading uploads and releases on failure", async () => {
  const upload = Promise.withResolvers();
  receive.mockReturnValue(upload.promise);
  const pending = [send("POST"), send("POST")];
  expect((await send("POST"))[0]).toBe(429);
  expect(receive).toHaveBeenCalledTimes(2);
  upload.reject(new Error("fixture"));
  await Promise.all(pending);
  await send("POST");
  expect(receive).toHaveBeenCalledTimes(3);
});
