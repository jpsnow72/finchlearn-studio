/**
 * aiAssets.ts: editor wiring for AI asset generation (issues #93 and #95).
 *
 * Builds the generation provider from the editor build configuration
 * and runs the @finch-studio/ai-assets flow with the editor library
 * surface as the library port. The endpoint and key are read from the
 * build environment variables named VITE_FINCH_AI_ASSET_ENDPOINT and
 * VITE_FINCH_AI_ASSET_API_KEY (secret names only; no values are stored
 * in this repo). When no endpoint is configured the provider reports
 * itself unconfigured and the media panel shows the honest not
 * configured state; no asset is created and nothing is faked.
 *
 * Library: generated assets save into the user media library. The
 * editor library today is the localStorage indexed library the media
 * panel already uses for user uploads (backed by R2 behind the media
 * worker in the cloud library), so generated assets are stored under
 * their own index key in the same shape: full GeneratedLibraryAsset
 * records, provenance included, listed and placeable from the panel.
 *
 * Style contexts: the scene context comes from the characters in the
 * current scene (their rigged cast families, plus a custom character
 * set stamped on a scene object), and the project context from every
 * character in the project plus a custom set recorded on the project.
 * Both ride the x-finch-studio extension conventions; no schema change.
 */
import type { CourseObject, VideoProject, VideoScene } from "@finch-studio/core";
import {
  accountBindingChanged,
  captureAccountBinding,
  getAccountScope,
  scopedKey,
  type AccountBinding,
} from "./accountScope";
import {
  AssetAccountChangedError,
  assetProviderFromConfig,
  generateAndSaveAsset,
  type AssetGenerationProvider,
  type AssetKind,
  type CustomStyleSetRef,
  type ExplicitStyle,
  type GeneratedAssetResult,
  type GeneratedLibraryAsset,
  type MediaLibraryPort,
  type StyleContext,
} from "@finch-studio/ai-assets";
import { characterForLegacyId, type StyleFamilyId } from "@finch-studio/characters";
import { currentSession } from "./supabase";

export function assetGenerationProvider(): AssetGenerationProvider {
  return assetProviderFromConfig(
    () => (import.meta.env.VITE_FINCH_AI_ASSET_ENDPOINT as string | undefined) ?? null,
    () => (import.meta.env.VITE_FINCH_AI_ASSET_API_KEY as string | undefined) ?? null,
    undefined,
    {
      // The generation service meters per user (issue #361): send the
      // signed-in session token with every generation call.
      getAuthToken: async () => (await currentSession())?.access_token ?? null,
    },
  );
}

let serviceProbe: Promise<boolean | null> | undefined;

/**
 * Ask the generation service itself whether generation is switched on
 * (its health answer). The build can carry the endpoint while the
 * service still has no Gemini key configured; in that state the
 * honest answer is "not configured" and the panels say so up front
 * instead of failing on click (issues #361 to #363). Returns true
 * when the service reports configured, false when the endpoint is
 * unset or the service reports unconfigured, and null when the probe
 * could not decide (callers then trust the build configuration).
 */
export function probeGenerationService(): Promise<boolean | null> {
  serviceProbe ??= (async () => {
    const endpoint =
      (import.meta.env.VITE_FINCH_AI_ASSET_ENDPOINT as string | undefined) ?? null;
    if (!endpoint) return false;
    try {
      const res = await fetch(endpoint, { method: "GET" });
      if (!res.ok) return null;
      const body = (await res.json()) as { configured?: unknown };
      return body.configured === true;
    } catch {
      return null;
    }
  })();
  return serviceProbe;
}

export function assetGenerationConfigured(): boolean {
  return assetGenerationProvider().isConfigured;
}

// ---------------------------------------------------------------------------
// The editor library surface as a MediaLibraryPort.
// ---------------------------------------------------------------------------

export const GENERATED_MEDIA_KEY = "finch-studio.generated-media";

/** Load the generated assets recorded under one explicit scope. */
export function loadGeneratedAssetsForScope(scope: string): GeneratedLibraryAsset[] {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(scopedKey(GENERATED_MEDIA_KEY, scope)) ?? "[]",
    ) as GeneratedLibraryAsset[];
    return Array.isArray(parsed)
      ? parsed.filter((a) => a && a.generated?.origin === "ai-generated")
      : [];
  } catch {
    return [];
  }
}

export function loadGeneratedAssets(): GeneratedLibraryAsset[] {
  return loadGeneratedAssetsForScope(getAccountScope());
}

function writeGeneratedAsset(asset: GeneratedLibraryAsset, scope: string): GeneratedLibraryAsset {
  const next = [
    asset,
    ...loadGeneratedAssetsForScope(scope).filter((a) => a.id !== asset.id),
  ];
  try {
    localStorage.setItem(scopedKey(GENERATED_MEDIA_KEY, scope), JSON.stringify(next));
  } catch {
    // Storage full or unavailable: the asset still lands on the stage
    // for this session, like user uploads in the media panel.
  }
  return asset;
}

/**
 * Save a generated asset under the account that started its
 * generation (Studio #630). The write is addressed to the starting
 * binding's scope explicitly, never to whichever scope is current
 * when the save happens, and a binding that has already moved on is
 * refused outright: the asset is discarded rather than recorded
 * under the new account.
 */
export function saveGeneratedAssetForBinding(
  asset: GeneratedLibraryAsset,
  binding: AccountBinding,
): GeneratedLibraryAsset {
  if (accountBindingChanged(binding)) {
    throw new AssetAccountChangedError();
  }
  return writeGeneratedAsset(asset, binding.scope);
}

/** A library port bound to one starting account (Studio #630). */
export function generatedLibraryForBinding(binding: AccountBinding): MediaLibraryPort {
  return {
    async save(asset: GeneratedLibraryAsset): Promise<GeneratedLibraryAsset> {
      return saveGeneratedAssetForBinding(asset, binding);
    },
  };
}

/** The library port the generation flow saves through. */
export const localGeneratedLibrary: MediaLibraryPort = {
  async save(asset: GeneratedLibraryAsset): Promise<GeneratedLibraryAsset> {
    return writeGeneratedAsset(asset, getAccountScope());
  },
};

// ---------------------------------------------------------------------------
// Style contexts from the open project.
// ---------------------------------------------------------------------------

const STUDIO_EXTENSION = "x-finch-studio";

function customSetOf(holder: { extensions?: Record<string, Record<string, unknown>> }): CustomStyleSetRef | undefined {
  const raw = holder.extensions?.[STUDIO_EXTENSION]?.["customCharacterSet"];
  if (!raw || typeof raw !== "object") return undefined;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.id !== "string" || typeof rec.name !== "string") return undefined;
  return {
    id: rec.id,
    name: rec.name,
    ...(typeof rec.description === "string" ? { description: rec.description } : {}),
  };
}

function contextFromObjects(objects: CourseObject[]): StyleContext {
  const characterFamilies: StyleFamilyId[] = [];
  let customStyleSet: CustomStyleSetRef | undefined;
  for (const object of objects) {
    if (object.type === "character") {
      const char = object as { characterId: string };
      characterFamilies.push(characterForLegacyId(char.characterId).family);
    }
    customStyleSet ??= customSetOf(object as { extensions?: Record<string, Record<string, unknown>> });
  }
  return {
    ...(characterFamilies.length > 0 ? { characterFamilies } : {}),
    ...(customStyleSet ? { customStyleSet } : {}),
  };
}

/** Style context for one scene: its characters and any custom set in it. */
export function sceneStyleContext(scene: VideoScene | undefined): StyleContext {
  if (!scene) return {};
  return contextFromObjects(scene.objects);
}

/** Style context for the whole project, plus a project level custom set. */
export function projectStyleContext(project: VideoProject): StyleContext {
  const merged = contextFromObjects(project.scenes.flatMap((s) => s.objects));
  const projectSet = customSetOf(
    project as { extensions?: Record<string, Record<string, unknown>> },
  );
  return {
    ...merged,
    ...(projectSet ? { customStyleSet: projectSet } : {}),
  };
}

/** The custom character set in use anywhere in the project, when one exists. */
export function projectCustomStyleSet(project: VideoProject): CustomStyleSetRef | undefined {
  return projectStyleContext(project).customStyleSet;
}

// ---------------------------------------------------------------------------
// The generate call the panel makes.
// ---------------------------------------------------------------------------

export async function generateAssetForScene(input: {
  project: VideoProject;
  sceneId: string;
  description: string;
  kind: AssetKind;
  explicitStyle?: ExplicitStyle;
}): Promise<GeneratedAssetResult> {
  const scene = input.project.scenes.find((s) => s.id === input.sceneId);
  // Bind the whole flow to the account that started it (Studio #630):
  // the package flow rechecks the token before the library save, the
  // library port refuses a stale binding, and the placement check
  // below keeps a late result off the new account's stage.
  const binding = captureAccountBinding();
  const result = await generateAndSaveAsset(
    {
      description: input.description,
      kind: input.kind,
      explicitStyle: input.explicitStyle,
      sceneStyle: sceneStyleContext(scene),
      projectStyle: projectStyleContext(input.project),
    },
    {
      provider: assetGenerationProvider(),
      library: generatedLibraryForBinding(binding),
      accountToken: () => getAccountScope(),
    },
  );
  if (accountBindingChanged(binding)) {
    throw new AssetAccountChangedError();
  }
  return result;
}
