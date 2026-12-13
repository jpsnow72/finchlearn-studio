/**
 * Standalone export packaging bridge for studio-next (issue #537).
 *
 * Adapts the studio-next NleState into @finch-studio/standalone-export
 * inputs so SCORM 1.2, SCORM 2004, PowerPoint (.pptx), and PNG scenes
 * (.zip) packages can be built deterministically without a server.
 */

import {
  buildPptx,
  buildScenePngZip,
  buildScormPackage,
  pngZipFileName,
  pptxFileName,
  scormPackageFileName,
  type StandaloneProjectInput,
  type StandaloneSceneInput,
  type StandaloneVideoInput,
} from "@finch-studio/standalone-export";
import type { NleState } from "./nleState";

export type StandaloneExportFormat = "scorm-1.2" | "scorm-2004" | "pptx" | "png-zip";

export interface StandaloneExportResult {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
}

/** Minimal valid 1x1 black PNG used when no canvas/renderer frame is supplied. */
const FALLBACK_FRAME_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00,
  0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0x60, 0x60, 0x60, 0x00,
  0x00, 0x00, 0x04, 0x00, 0x01, 0x27, 0x34, 0x27, 0x0a, 0x00, 0x00, 0x00,
  0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

export function buildStandaloneProjectFromNle(
  nle: NleState,
  sceneFrames?: Map<string, Uint8Array>,
): StandaloneProjectInput {
  const name = nle.projectName || "FinchVideo";
  const v1Clips = nle.clips
    .filter((c) => c.trackId === "v1")
    .slice()
    .sort((a, b) => a.startMs - b.startMs);

  const scenes: StandaloneSceneInput[] =
    v1Clips.length > 0
      ? v1Clips.map((clip, idx) => {
          const clipEnd = clip.startMs + clip.durationMs;
          const dialogue = nle.captions
            .filter((cap) => cap.endMs > clip.startMs && cap.startMs < clipEnd)
            .map((cap) => cap.text);
          return {
            id: clip.id,
            name: clip.name || `Scene ${idx + 1}`,
            dialogue,
            framePng: sceneFrames?.get(clip.id) ?? FALLBACK_FRAME_PNG,
          };
        })
      : [
          {
            id: "scene-1",
            name,
            dialogue: nle.captions.map((cap) => cap.text),
            framePng: sceneFrames?.get("scene-1") ?? FALLBACK_FRAME_PNG,
          },
        ];

  return { name, scenes };
}

export function buildFilmCraftStandalonePackage(
  format: StandaloneExportFormat,
  options: {
    nle: NleState;
    sceneFrames?: Map<string, Uint8Array>;
    videoBytes?: Uint8Array;
  },
): StandaloneExportResult {
  const project = buildStandaloneProjectFromNle(options.nle, options.sceneFrames);

  if (format === "pptx") {
    return {
      fileName: pptxFileName(project.name),
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      bytes: buildPptx(project),
    };
  }

  if (format === "png-zip") {
    return {
      fileName: pngZipFileName(project.name),
      mimeType: "application/zip",
      bytes: buildScenePngZip(project),
    };
  }

  const version = format === "scorm-2004" ? "2004" : "1.2";
  const videoInput: StandaloneVideoInput = {
    ...project,
    videoFileName: "video.mp4",
    videoBytes: options.videoBytes ?? new Uint8Array(0),
  };
  return {
    fileName: scormPackageFileName(project.name, version),
    mimeType: "application/zip",
    bytes: buildScormPackage(videoInput, version),
  };
}
