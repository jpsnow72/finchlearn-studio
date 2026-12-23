import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  composePeepSvg,
  defaultPeepDef,
  isPeepObject,
  peepAtomUrl,
  peepDefOfObject,
} from "../peeps";
import { makeStudioPeep } from "../store";

const PEEPS_DIR = fileURLToPath(new URL("../../public/peeps/", import.meta.url));

describe("peeps vendored pack", () => {
  it("has a valid licenses.json and LICENSE-EVIDENCE.md", () => {
    expect(existsSync(`${PEEPS_DIR}LICENSE-EVIDENCE.md`)).toBe(true);
    const licenses = JSON.parse(readFileSync(`${PEEPS_DIR}licenses.json`, "utf8")) as {
      license: string;
      evidenceFile: string;
      items: { id: string; file: string; category: string; license: string }[];
    };
    expect(licenses.license).toBe("CC0-1.0");
    expect(licenses.evidenceFile).toBe("LICENSE-EVIDENCE.md");
    expect(licenses.items.length).toBe(166);

    const counts: Record<string, number> = {};
    for (const item of licenses.items) {
      expect(existsSync(`${PEEPS_DIR}${item.file}`), item.file).toBe(true);
      expect(item.license).toBe("CC0-1.0");
      expect(item.file).not.toMatch(/[A-Z\s]/);
      counts[item.category] = (counts[item.category] ?? 0) + 1;
    }

    expect(counts).toEqual({
      head: 46,
      face: 30,
      body: 30,
      "facial-hair": 17,
      accessories: 9,
      "pose/standing": 23,
      "pose/sitting": 11,
    });
  });

  it("creates a Peep scene object with public atom references and no inlined base64", () => {
    const obj = makeStudioPeep({
      pose: "pose/standing/blazer-1",
      head: "head/afro",
      face: "face/calm",
      facialHair: "facial-hair/chin",
      accessory: "accessories/glasses-2",
      colors: { skin: "#FDE2C8", clothing: "#336699", ink: "#111111" },
    });
    expect(isPeepObject(obj)).toBe(true);
    const def = peepDefOfObject(obj);
    expect(def).not.toBeNull();
    expect(def!.pose).toBe("pose/standing/blazer-1");
    expect(peepAtomUrl(def!.pose)).toBe("/peeps/pose/standing/blazer-1.svg");
    expect(JSON.stringify(obj)).not.toContain("data:image/");
  });

  it("composes a valid SVG containing chosen atoms and recolored fills", () => {
    const def = {
      ...defaultPeepDef(),
      pose: "pose/standing/blazer-1",
      head: "head/afro",
      face: "face/calm",
      facialHair: "facial-hair/chin",
      accessory: "accessories/glasses-2",
      colors: { skin: "#FDE2C8", clothing: "#336699", ink: "#111111" },
    };
    const atomIds = [def.pose, def.head, def.face, def.facialHair, def.accessory];
    const atomSvgs: Record<string, string> = {};
    for (const id of atomIds) {
      atomSvgs[id] = readFileSync(`${PEEPS_DIR}${id}.svg`, "utf8");
    }

    const svg = composePeepSvg(def, atomSvgs);
    expect(svg).toContain("<svg");
    expect(svg).toContain('data-peep-part="pose"');
    expect(svg).toContain('data-peep-part="head"');
    expect(svg).toContain('data-peep-part="face"');
    expect(svg).toContain('data-peep-part="facial-hair"');
    expect(svg).toContain('data-peep-part="accessory"');
    expect(svg).toContain("#FDE2C8");
    expect(svg).toContain("#336699");
    expect(svg).toContain("#111111");
  });
});

describe("peep colors from imported project JSON (Studio #623)", () => {
  it("never lets a crafted color break out of its fill attribute", () => {
    const hostile = 'red" onload="alert(1)';
    const def = {
      ...defaultPeepDef(),
      colors: { skin: hostile, clothing: hostile, ink: hostile },
    };
    const atom = '<svg><path fill="#FFFFFF"/><path fill="#000000"/></svg>';
    const atomSvgs: Record<string, string> = {
      [def.pose]: atom,
      [def.head]: atom,
      [def.face]: atom,
    };
    const svg = composePeepSvg(def, atomSvgs);
    expect(svg).not.toContain("onload");
    expect(svg).not.toContain("alert(1)");
    // Hostile values fall back to the default palette.
    expect(svg).toContain("#FDE2C8");
    expect(svg).toContain("#000000");
  });

  it("keeps strictly shaped colors working", () => {
    const def = {
      ...defaultPeepDef(),
      colors: { skin: "#123456", clothing: "rgb(1, 2, 3)", ink: "navy" },
    };
    const atom = '<svg><path fill="#FFFFFF"/><path fill="#000000"/></svg>';
    const atomSvgs: Record<string, string> = {
      [def.pose]: atom,
      [def.head]: atom,
      [def.face]: atom,
    };
    const svg = composePeepSvg(def, atomSvgs);
    expect(svg).toContain("#123456");
    expect(svg).toContain("rgb(1, 2, 3)");
    expect(svg).toContain("navy");
  });
});
