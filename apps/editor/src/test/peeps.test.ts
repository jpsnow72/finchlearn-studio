import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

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
});
