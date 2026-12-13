/**
 * Brand kit v1 (issue #37): logo, colours, and fonts stored additively under
 * project.extensions["x-finch-studio"].brandKit and applied across text,
 * shape, and chart objects in the project.
 */
import type { CourseObject, VideoProject } from "@finch-studio/core";

const STUDIO_EXTENSION = "x-finch-studio";

export interface BrandKit {
  logoUrl?: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  headingFont: string;
  bodyFont: string;
}

export const DEFAULT_BRAND_KIT: BrandKit = {
  primaryColor: "#1e293b",
  secondaryColor: "#475569",
  accentColor: "#2563eb",
  headingFont: "Inter, sans-serif",
  bodyFont: "Inter, sans-serif",
};

function getStudioExt(project: VideoProject): Record<string, unknown> {
  return (project.extensions?.[STUDIO_EXTENSION] as Record<string, unknown> | undefined) ?? {};
}

export function getProjectBrandKit(project: VideoProject): BrandKit {
  const saved = getStudioExt(project).brandKit as Partial<BrandKit> | undefined;
  return { ...DEFAULT_BRAND_KIT, ...(saved ?? {}) };
}

export function setProjectBrandKit(project: VideoProject, brandKit: BrandKit): VideoProject {
  return {
    ...project,
    extensions: {
      ...(project.extensions ?? {}),
      [STUDIO_EXTENSION]: {
        ...getStudioExt(project),
        brandKit,
      },
    },
  };
}

function applyBrandToObject(obj: CourseObject, kit: BrandKit): CourseObject {
  const anyObj = obj as unknown as Record<string, unknown>;
  if (obj.type === "text") {
    const fontSize = typeof anyObj.fontSize === "number" ? anyObj.fontSize : 16;
    return {
      ...obj,
      fontFamily: fontSize >= 24 ? kit.headingFont : kit.bodyFont,
      color: kit.primaryColor,
    } as CourseObject;
  }
  if (obj.type === "shape") {
    return {
      ...obj,
      fill: kit.accentColor,
      stroke: kit.secondaryColor,
    } as CourseObject;
  }
  if (obj.type === "chart") {
    return {
      ...obj,
      color: kit.accentColor,
    } as CourseObject;
  }
  return obj;
}

export function applyBrandKitToProject(project: VideoProject, kit: BrandKit): VideoProject {
  const withKit = setProjectBrandKit(project, kit);
  return {
    ...withKit,
    scenes: withKit.scenes.map((scene) => ({
      ...scene,
      objects: scene.objects.map((obj) => applyBrandToObject(obj, kit)),
    })),
  };
}
