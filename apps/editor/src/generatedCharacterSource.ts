/**
 * generatedCharacterSource.ts: the compose-time binding of the rigging
 * wizard's "generated" character source (issue #74) to the AI asset
 * generation service (issues #93 and #95).
 *
 * The characters package ships the source port as a seam
 * (UnconfiguredGeneratedSource) because image generation does not live
 * in that package. Here in the editor, the port is bound to the real
 * generation flow: a generated character is a generated image asset
 * (kind "prop": flat vector look, transparent background, square
 * canvas) produced by generateAndSaveAsset through the configured
 * asset provider and saved into the generated media library with its
 * provenance stamp, exactly like a generated prop. The returned source
 * material is the image as an "upload", so the wizard rigs it through
 * the same pin flow as an uploaded PNG.
 *
 * Honest configuration state: the binding is configured exactly when
 * the asset generation provider is, which today means the build
 * carries VITE_FINCH_AI_ASSET_ENDPOINT. Until then isConfigured is
 * false and produce rejects with CharacterGenerationNotConfiguredError
 * before any provider call; nothing fakes a character.
 */
import {
  AssetAccountChangedError,
  generateAndSaveAsset,
  outputDefaultsForKind,
  type AssetGenerationProvider,
  type ExplicitStyle,
  type MediaLibraryPort,
  type StyleContext,
} from "@finch-studio/ai-assets";
import {
  CharacterGenerationNotConfiguredError,
  GENERATION_NOT_CONFIGURED_MESSAGE,
  type CharacterSourceMaterial,
  type CharacterSourcePort,
  type CharacterSourceRequest,
} from "@finch-studio/characters";
import { assetGenerationProvider, localGeneratedLibrary } from "./aiAssets";
import {
  accountBindingChanged,
  captureAccountBinding,
  getAccountScope,
} from "./accountScope";

export class AiAssetsGeneratedSource implements CharacterSourcePort {
  readonly kind = "generated" as const;
  readonly providerId = "ai-assets";
  private readonly provider: AssetGenerationProvider;
  private readonly library: MediaLibraryPort;
  private readonly styleContexts?: { scene?: StyleContext; project?: StyleContext };

  constructor(
    provider: AssetGenerationProvider = assetGenerationProvider(),
    library: MediaLibraryPort = localGeneratedLibrary,
    styleContexts?: { scene?: StyleContext; project?: StyleContext },
  ) {
    this.provider = provider;
    this.library = library;
    this.styleContexts = styleContexts;
  }

  get isConfigured(): boolean {
    return this.provider.isConfigured;
  }

  async produce(
    request: CharacterSourceRequest,
  ): Promise<CharacterSourceMaterial> {
    if (request.kind !== "generated") {
      throw new Error(
        `The generated character source cannot produce a "${request.kind}" request.`,
      );
    }
    if (!this.provider.isConfigured) {
      throw new CharacterGenerationNotConfiguredError(
        GENERATION_NOT_CONFIGURED_MESSAGE,
      );
    }
    // The request rides the asset flow with kind "character" (issue
    // #362): the baked prompt and the service both apply the rigging
    // format rules for the body plan (humanoid spread pose, or the
    // quadruped flat side view from Studio #582), and the result saves
    // with character provenance. Style resolves explicit pick, then
    // scene, then project, then the launch family.
    const explicitStyle: ExplicitStyle | undefined = request.styleFamily
      ? { family: request.styleFamily }
      : undefined;
    // Bind the flow to the starting account (Studio #630): a switch
    // during the provider call discards the character art instead of
    // saving it into the next account's generated media library.
    const binding = captureAccountBinding();
    const boundLibrary: MediaLibraryPort = {
      save: async (asset) => {
        if (accountBindingChanged(binding)) {
          throw new AssetAccountChangedError();
        }
        return this.library.save(asset);
      },
    };
    const result = await generateAndSaveAsset(
      {
        description: request.prompt,
        kind: "character",
        ...(request.bodyPlan ? { bodyPlan: request.bodyPlan } : {}),
        ...(explicitStyle ? { explicitStyle } : {}),
        ...(this.styleContexts?.scene ? { sceneStyle: this.styleContexts.scene } : {}),
        ...(this.styleContexts?.project
          ? { projectStyle: this.styleContexts.project }
          : {}),
      },
      {
        provider: this.provider,
        library: boundLibrary,
        accountToken: () => getAccountScope(),
      },
    );
    if (accountBindingChanged(binding)) {
      throw new AssetAccountChangedError();
    }
    const asset = result.asset;
    const imageRef = asset.remoteUrl ?? asset.r2Key;
    if (!imageRef) {
      throw new Error(
        "Generation returned without an image. Nothing was created.",
      );
    }
    const canvas = outputDefaultsForKind("character").canvas;
    return {
      kind: "upload",
      imageRef,
      width: asset.width ?? canvas.width,
      height: asset.height ?? canvas.height,
    };
  }
}

/** The binding the rigging wizard uses for its AI generate tab. */
export const generatedCharacterSource = new AiAssetsGeneratedSource();
