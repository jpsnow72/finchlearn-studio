import { describe, expect, it, vi } from "vitest";
import type { VideoProject } from "@finch-studio/core";

const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
  0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
  0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

vi.mock("./videoExport", () => ({
  renderProjectSceneFrames: vi.fn(async (project: VideoProject) =>
    project.scenes.map((scene) => ({ sceneId: scene.id, png: TINY_PNG })),
  ),
  exportMp4Project: vi.fn(
    async () => new Blob([new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70])], { type: "video/mp4" }),
  ),
}));

import { exportStandaloneXapi } from "./standaloneExport";

function listZipEntries(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const names: string[] = [];
  let offset = 0;
  while (offset + 30 <= bytes.length) {
    if (view.getUint32(offset, true) !== 0x04034b50) break;
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameStart = offset + 30;
    names.push(decoder.decode(bytes.subarray(nameStart, nameStart + nameLen)));
    offset = nameStart + nameLen + extraLen + compSize;
  }
  return names;
}

describe("exportStandaloneXapi", () => {
  it("produces an xAPI zip containing tincan.xml, index.html, and media/video.mp4", async () => {
    const project: VideoProject = {
      id: "proj-1",
      name: "Sample xAPI Course",
      aspect: "16:9",
      scenes: [
        {
          id: "scene-1",
          name: "Intro",
          durationMs: 5000,
          objects: [],
        },
      ],
    };

    const result = await exportStandaloneXapi(project, { width: 1280, height: 720 });
    expect(result.fileName).toBe("sample-xapi-course-xapi.zip");
    expect(result.label).toBe("xAPI");

    const entries = listZipEntries(new Uint8Array(await result.blob.arrayBuffer()));
    expect(entries).toContain("tincan.xml");
    expect(entries).toContain("index.html");
    expect(entries).toContain("media/video.mp4");
  });
});
