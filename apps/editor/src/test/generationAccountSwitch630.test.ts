// @vitest-environment jsdom
/**
 * Studio #630 regression: a pending image generation that finishes
 * after an account switch must land only in the starting account.
 * The generation flow is bound to the starting account at the library
 * save and the package flow discards the result when the account
 * token moves on during the provider call.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AssetAccountChangedError,
  buildLibraryAsset,
  generateAndSaveAsset,
  resolveStyleFamily,
  type AssetGenerationProvider,
  type GeneratedImageResult,
} from "@finch-studio/ai-assets";
import {
  captureAccountBinding,
  getAccountScope,
  resetAccountScopeForTest,
  setAccountScope,
} from "../accountScope.js";
import {
  generatedLibraryForBinding,
  loadGeneratedAssetsForScope,
  saveGeneratedAssetForBinding,
} from "../aiAssets.js";

const sampleAsset = buildLibraryAsset(
  { r2Key: "u/u1/lamp.png", width: 1024, height: 1024, model: "m1" },
  {
    description: "a brass desk lamp",
    kind: "prop",
    style: resolveStyleFamily({ explicit: { family: "B" } }),
    providerId: "fake-image",
    generatedAt: "2026-12-21T12:00:00.000Z",
    id: "gen-630-1",
  },
);

function providerSwitchingTo(userId: string): AssetGenerationProvider {
  return {
    providerId: "fake-image",
    isConfigured: true,
    async generate(): Promise<GeneratedImageResult> {
      setAccountScope(userId);
      return { r2Key: "u/u1/lamp.png", width: 1024, height: 1024 };
    },
  };
}

const steadyProvider: AssetGenerationProvider = {
  providerId: "fake-image",
  isConfigured: true,
  async generate(): Promise<GeneratedImageResult> {
    return { r2Key: "u/u1/lamp.png", width: 1024, height: 1024 };
  },
};

beforeEach(() => {
  localStorage.clear();
  resetAccountScopeForTest();
  setAccountScope("user-a");
});

afterEach(() => {
  localStorage.clear();
  resetAccountScopeForTest();
});

describe("Studio #630 generation across an account switch", () => {
  it("discards a generation that completes after the switch; neither account library gains it under the new account", async () => {
    const binding = captureAccountBinding();
    await expect(
      generateAndSaveAsset(
        { description: "a brass desk lamp", kind: "prop" },
        {
          provider: providerSwitchingTo("user-b"),
          library: generatedLibraryForBinding(binding),
          accountToken: () => getAccountScope(),
        },
      ),
    ).rejects.toBeInstanceOf(AssetAccountChangedError);
    expect(getAccountScope()).toBe("u-user-b");
    expect(loadGeneratedAssetsForScope("u-user-b")).toHaveLength(0);
    expect(loadGeneratedAssetsForScope("u-user-a")).toHaveLength(0);
  });

  it("saves into the starting account when the account does not change", async () => {
    const binding = captureAccountBinding();
    const result = await generateAndSaveAsset(
      { description: "a brass desk lamp", kind: "prop" },
      {
        provider: steadyProvider,
        library: generatedLibraryForBinding(binding),
        accountToken: () => getAccountScope(),
      },
    );
    expect(result.asset.id).toBeTruthy();
    expect(loadGeneratedAssetsForScope("u-user-a")).toHaveLength(1);
    expect(loadGeneratedAssetsForScope("u-user-b")).toHaveLength(0);
  });

  it("a bound library save after a switch is refused and writes nothing to the new account", () => {
    const binding = captureAccountBinding();
    setAccountScope("user-b");
    expect(() => saveGeneratedAssetForBinding(sampleAsset, binding)).toThrow(
      AssetAccountChangedError,
    );
    expect(loadGeneratedAssetsForScope("u-user-b")).toHaveLength(0);
    expect(loadGeneratedAssetsForScope("u-user-a")).toHaveLength(0);
  });
});
