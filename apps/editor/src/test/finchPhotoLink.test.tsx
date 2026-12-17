// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import type { CourseObject, ImageObject, TextObject } from "@finch-studio/core";
import { PropsPanel } from "../components/PropsPanel";
import {
  buildFinchPhotoUrl,
  carryableImageUrl,
  finchLearnOriginForStudioOrigin,
} from "../finchPhotoLink";
import { useStudioStore } from "../store";

describe("finchPhotoLink (Studio #599)", () => {
  it("pairs the dev Studio host with dev FinchLearn and everything else with production", () => {
    expect(finchLearnOriginForStudioOrigin("https://devstudio.finchlearn.com")).toBe(
      "https://dev.finchlearn.com",
    );
    expect(finchLearnOriginForStudioOrigin("https://studio.finchlearn.com")).toBe(
      "https://finchlearn.com",
    );
    expect(finchLearnOriginForStudioOrigin("http://localhost:5174")).toBe(
      "https://finchlearn.com",
    );
    expect(finchLearnOriginForStudioOrigin("not a url")).toBe("https://finchlearn.com");
  });

  it("carries only a public https image URL with no credentials and no query string", () => {
    expect(carryableImageUrl("https://cdn.example.com/hero.png")).toBe(
      "https://cdn.example.com/hero.png",
    );
    // Query strings (signed URLs or bare trailing "?") must never ride in the link.
    expect(carryableImageUrl("https://cdn.example.com/hero.png?sig=secret")).toBeNull();
    expect(carryableImageUrl("https://cdn.example.com/hero.png?")).toBeNull();
    // Embedded credentials and non-https schemes are rejected.
    expect(carryableImageUrl("https://user:pass@cdn.example.com/hero.png")).toBeNull();
    expect(carryableImageUrl("http://cdn.example.com/hero.png")).toBeNull();
    expect(carryableImageUrl("javascript:alert(1)")).toBeNull();
    // R2 key, relative path, blob, and data references carry nothing.
    expect(carryableImageUrl("u/owner-id/assets/hero.png")).toBeNull();
    expect(carryableImageUrl("/assets/hero.png")).toBeNull();
    expect(carryableImageUrl("blob:https://studio.finchlearn.com/abc")).toBeNull();
    expect(carryableImageUrl("data:image/png;base64,AAAA")).toBeNull();
    expect(carryableImageUrl(undefined)).toBeNull();
    expect(carryableImageUrl("  ")).toBeNull();
  });

  it("builds the FinchLearn app door link mirroring OCF #3130 parameter shape", () => {
    const url = new URL(
      buildFinchPhotoUrl({
        studioOrigin: "https://devstudio.finchlearn.com",
        assetName: "  Hero Slide  ",
        resource: "https://cdn.example.com/hero.png",
      }),
    );
    expect(url.origin).toBe("https://dev.finchlearn.com");
    expect(url.hash).toBe("#/app");
    expect(url.searchParams.get("finchphoto")).toBe("1");
    expect(url.searchParams.get("source")).toBe("studio");
    expect(url.searchParams.get("name")).toBe("Hero Slide");
    expect(url.searchParams.get("image")).toBe("https://cdn.example.com/hero.png");
  });

  it("omits unsafe URL and carries asset name only", () => {
    const url = new URL(
      buildFinchPhotoUrl({
        studioOrigin: "https://studio.finchlearn.com",
        assetName: "Private diagram",
        resource: "https://cdn.example.com/diagram.png?token=secret",
      }),
    );
    expect(url.origin).toBe("https://finchlearn.com");
    expect(url.hash).toBe("#/app");
    expect(url.searchParams.get("finchphoto")).toBe("1");
    expect(url.searchParams.get("source")).toBe("studio");
    expect(url.searchParams.get("name")).toBe("Private diagram");
    expect(url.searchParams.has("image")).toBe(false);
    expect(url.toString()).not.toContain("secret");
  });

  it("omits both name and image when absent or unsafe, and caps overly long names", () => {
    const empty = new URL(
      buildFinchPhotoUrl({
        studioOrigin: "https://studio.finchlearn.com",
        resource: "u/owner-id/assets/hero.png",
      }),
    );
    expect(empty.searchParams.get("finchphoto")).toBe("1");
    expect(empty.searchParams.get("source")).toBe("studio");
    expect(empty.searchParams.has("name")).toBe(false);
    expect(empty.searchParams.has("image")).toBe(false);
    expect(empty.toString()).not.toContain("owner-id");

    const capped = new URL(
      buildFinchPhotoUrl({
        studioOrigin: "https://studio.finchlearn.com",
        assetName: "A".repeat(200),
      }),
    );
    expect(capped.searchParams.get("name")).toHaveLength(120);
  });
});

describe("PropsPanel FinchPhoto entry (Studio #599)", () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    if (root) act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
  });

  function renderPanel(obj?: CourseObject): HTMLDivElement {
    const store = useStudioStore.getState();
    store.newProject();
    if (obj) {
      store.addObject(obj);
      store.selectObject(obj.id);
    } else {
      store.selectObject(null);
    }
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(<PropsPanel pathEdit={false} setPathEdit={() => {}} />);
    });
    return container;
  }

  it("renders Edit in FinchPhoto link with safe image URL on selected scene image", () => {
    const img: ImageObject = {
      id: "img-599-safe",
      type: "image",
      name: "Hero Slide",
      resource: "https://cdn.example.com/hero.png",
      position: { x: 100, y: 100, w: 400, h: 300 },
    };
    const el = renderPanel(img);
    const link = el.querySelector<HTMLAnchorElement>("a.finchphoto-link");
    expect(link).not.toBeNull();
    expect(link?.textContent).toContain("Edit in FinchPhoto");
    expect(link?.getAttribute("aria-label")).toContain("Hero Slide");
    expect(link?.target).toBe("_blank");
    expect(link?.rel).toContain("noopener");
    expect(link?.rel).toContain("noreferrer");
    const href = new URL(link?.href ?? "");
    expect(href.hash).toBe("#/app");
    expect(href.searchParams.get("finchphoto")).toBe("1");
    expect(href.searchParams.get("source")).toBe("studio");
    expect(href.searchParams.get("name")).toBe("Hero Slide");
    expect(href.searchParams.get("image")).toBe("https://cdn.example.com/hero.png");
    // Honest copy and existing image controls remain intact.
    expect(el.textContent).toContain("does not load Studio images from this link yet");
    expect(el.textContent).toContain("Colour");
  });

  it("omits unsafe image URL on selected scene image while preserving asset name", () => {
    const img: ImageObject = {
      id: "img-599-unsafe",
      type: "image",
      name: "Uploaded Diagram",
      resource: "https://cdn.example.com/private.png?sig=secret-token",
      position: { x: 100, y: 100, w: 400, h: 300 },
    };
    const el = renderPanel(img);
    const link = el.querySelector<HTMLAnchorElement>("a.finchphoto-link");
    expect(link).not.toBeNull();
    const href = new URL(link?.href ?? "");
    expect(href.searchParams.get("finchphoto")).toBe("1");
    expect(href.searchParams.get("source")).toBe("studio");
    expect(href.searchParams.get("name")).toBe("Uploaded Diagram");
    expect(href.searchParams.has("image")).toBe(false);
    expect(link?.href).not.toContain("secret-token");
  });

  it("does not render Edit in FinchPhoto for non-image objects or empty selection", () => {
    const textObj: TextObject = {
      id: "txt-599",
      type: "text",
      name: "Title",
      content: "Hello",
      position: { x: 100, y: 100, w: 300, h: 80 },
    };
    const elText = renderPanel(textObj);
    expect(elText.querySelector("a.finchphoto-link")).toBeNull();

    if (root) act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;

    const elEmpty = renderPanel();
    expect(elEmpty.querySelector("a.finchphoto-link")).toBeNull();
  });
});
