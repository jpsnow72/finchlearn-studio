/**
 * templates.ts: project and scene templates for the studio-next hub
 * (issue #543).
 *
 * Re-expresses Studio's project templates for the studio-next NLE form
 * and instantiates them into fresh, editable OCF-mapped projects without
 * mutating the template itself.
 *
 * Admin switch: `filmcraft-templates` (default: on). When off, the
 * catalog is hidden and instantiation returns null.
 */
import { isStudioNextFeatureEnabled, type StudioNextFlagOverrides } from "./featureFlags";
import type { NleState } from "./nleState";
import { wrapFilmCraftToOcf, type PersistedFilmCraftProject } from "./ocfProjectMapping";
import type { BrandSlotBindings } from "../brandKit";

export interface StudioNextTemplate {
  id: string;
  title: string;
  description: string;
  aspect: "16:9" | "9:16" | "1:1";
  initialState: NleState;
  /** Optional brand kit slot bindings (#37). */
  brandSlots?: BrandSlotBindings;
}

export const STUDIO_NEXT_TEMPLATES: readonly StudioNextTemplate[] = [
  {
    id: "tpl-course-intro",
    title: "Course Intro",
    description: "Title card, host welcome, and course objectives.",
    aspect: "16:9",
    initialState: {
      clips: [
        {
          id: "tpl-intro-v1",
          assetId: "template-placeholder-intro",
          name: "Host Welcome",
          trackId: "v1",
          kind: "video",
          startMs: 0,
          durationMs: 5000,
          sourceInMs: 0,
          sourceOutMs: 5000,
          volume: 1,
        },
      ],
      captions: [],
      playheadMs: 0,
      selectedClipId: null,
      pxPerSecond: 40,
    },
  },
  {
    id: "tpl-lesson-walkthrough",
    title: "Lesson Walkthrough",
    description: "Main screen recording with B-roll overlay and voiceover.",
    aspect: "16:9",
    initialState: {
      clips: [
        {
          id: "tpl-walk-v1",
          assetId: "template-placeholder-screen",
          name: "Screen Recording",
          trackId: "v1",
          kind: "video",
          startMs: 0,
          durationMs: 10000,
          sourceInMs: 0,
          sourceOutMs: 10000,
          volume: 1,
        },
        {
          id: "tpl-walk-a1",
          assetId: "template-placeholder-vo",
          name: "Host Voiceover",
          trackId: "a1",
          kind: "audio",
          startMs: 0,
          durationMs: 10000,
          sourceInMs: 0,
          sourceOutMs: 10000,
          volume: 1,
        },
      ],
      captions: [],
      playheadMs: 0,
      selectedClipId: null,
      pxPerSecond: 40,
    },
  },
  {
    id: "tpl-micro-lesson",
    title: "Micro-Lesson (9:16)",
    description: "Vertical 60-second tip for mobile learners.",
    aspect: "9:16",
    initialState: {
      clips: [
        {
          id: "tpl-micro-v1",
          assetId: "template-placeholder-vertical",
          name: "Vertical Clip",
          trackId: "v1",
          kind: "video",
          startMs: 0,
          durationMs: 8000,
          sourceInMs: 0,
          sourceOutMs: 8000,
          volume: 1,
        },
      ],
      captions: [],
      playheadMs: 0,
      selectedClipId: null,
      pxPerSecond: 40,
    },
  },
];

export function listStudioNextTemplates(
  flags?: StudioNextFlagOverrides,
): readonly StudioNextTemplate[] {
  if (!isStudioNextFeatureEnabled(flags, "filmcraft-templates")) {
    return [];
  }
  return STUDIO_NEXT_TEMPLATES;
}

export function instantiateStudioNextTemplate(
  templateId: string,
  options?: {
    projectId?: string;
    title?: string;
    flags?: StudioNextFlagOverrides;
  },
): PersistedFilmCraftProject | null {
  if (!isStudioNextFeatureEnabled(options?.flags, "filmcraft-templates")) {
    return null;
  }
  const template = STUDIO_NEXT_TEMPLATES.find((t) => t.id === templateId);
  if (!template) {
    return null;
  }
  const projectId =
    options?.projectId ?? `proj-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const clonedState: NleState = structuredClone(template.initialState);
  return wrapFilmCraftToOcf(projectId, options?.title ?? template.title, clonedState, {
    aspect: template.aspect,
    flags: options?.flags,
  });
}
