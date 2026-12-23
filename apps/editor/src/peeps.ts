import type { CourseObject } from "@finch-studio/core";

export interface PeepColors {
  skin: string;
  clothing: string;
  ink: string;
}

export interface PeepDef {
  pose: string;
  head: string;
  face: string;
  facialHair: string;
  accessory: string;
  colors: PeepColors;
}

export interface PeepCatalog {
  standingPoses: string[];
  sittingPoses: string[];
  heads: string[];
  faces: string[];
  facialHair: string[];
  accessories: string[];
}

export const PEEP_CATALOG: PeepCatalog = {
  standingPoses: [
    "pose/standing/blazer-1",
    "pose/standing/blazer-2",
    "pose/standing/blazer-3",
    "pose/standing/blazer-4",
    "pose/standing/crossed-arms-1",
    "pose/standing/crossed-arms-2",
    "pose/standing/easing-1",
    "pose/standing/easing-2",
    "pose/standing/pointing-finger-1",
    "pose/standing/pointing-finger-2",
    "pose/standing/polka-dots",
    "pose/standing/resting-1",
    "pose/standing/resting-2",
    "pose/standing/shirt-1",
    "pose/standing/shirt-2",
    "pose/standing/shirt-3",
    "pose/standing/shirt-4",
    "pose/standing/t-shirt-1",
    "pose/standing/t-shirt-2",
    "pose/standing/t-shirt-3",
    "pose/standing/t-shirt-4",
    "pose/standing/walking-1",
    "pose/standing/walking-2",
  ],
  sittingPoses: [
    "pose/sitting/bike",
    "pose/sitting/closed-legs-1",
    "pose/sitting/closed-legs-2",
    "pose/sitting/crossed-legs",
    "pose/sitting/hands-back-1",
    "pose/sitting/hands-back-2",
    "pose/sitting/mid-1",
    "pose/sitting/mid-2",
    "pose/sitting/one-leg-up-1",
    "pose/sitting/one-leg-up-2",
    "pose/sitting/wheelchair",
  ],
  heads: [
    "head/afro",
    "head/bangs-2",
    "head/bangs",
    "head/bantu-knots",
    "head/bear",
    "head/bun-2",
    "head/bun",
    "head/buns",
    "head/cornrows-2",
    "head/cornrows",
    "head/dreads-1",
    "head/dreads-2",
    "head/flat-top-long",
    "head/flat-top",
    "head/gray-bun",
    "head/gray-medium",
    "head/gray-short",
    "head/hat-beanie",
    "head/hat-hip",
    "head/hijab",
    "head/long-afro",
    "head/long-bangs",
    "head/long-curly",
    "head/long",
    "head/medium-1",
    "head/medium-2",
    "head/medium-3",
    "head/medium-bangs-2",
    "head/medium-bangs-3",
    "head/medium-bangs",
    "head/medium-straight",
    "head/mohawk-2",
    "head/mohawk",
    "head/no-hair-1",
    "head/no-hair-2",
    "head/no-hair-3",
    "head/pomp",
    "head/shaved-1",
    "head/shaved-2",
    "head/shaved-3",
    "head/short-1",
    "head/short-2",
    "head/short-3",
    "head/short-4",
    "head/short-5",
    "head/turban",
  ],
  faces: [
    "face/angry-with-fang",
    "face/awe",
    "face/blank",
    "face/calm",
    "face/cheeky",
    "face/concerned-fear",
    "face/concerned",
    "face/contempt",
    "face/cute",
    "face/cyclops",
    "face/driven",
    "face/eating-happy",
    "face/explaining",
    "face/eyes-closed",
    "face/fear",
    "face/hectic",
    "face/loving-grin-1",
    "face/loving-grin-2",
    "face/monster",
    "face/old",
    "face/rage",
    "face/serious",
    "face/smile-big",
    "face/smile-lol",
    "face/smile-teeth-gap",
    "face/smile",
    "face/solemn",
    "face/suspicious",
    "face/tired",
    "face/very-angry",
  ],
  facialHair: [
    "facial-hair/*-none",
    "facial-hair/chin",
    "facial-hair/full-2",
    "facial-hair/full-3",
    "facial-hair/full-4",
    "facial-hair/full",
    "facial-hair/goatee-1",
    "facial-hair/goatee-2",
    "facial-hair/moustache-1",
    "facial-hair/moustache-2",
    "facial-hair/moustache-3",
    "facial-hair/moustache-4",
    "facial-hair/moustache-5",
    "facial-hair/moustache-6",
    "facial-hair/moustache-7",
    "facial-hair/moustache-8",
    "facial-hair/moustache-9",
  ],
  accessories: [
    "accessories/*-none",
    "accessories/eyepatch",
    "accessories/glasses-2",
    "accessories/glasses-3",
    "accessories/glasses-4",
    "accessories/glasses-5",
    "accessories/glasses",
    "accessories/sunglasses-2",
    "accessories/sunglasses",
  ],
};

export function peepAtomUrl(atomId: string): string {
  return `/peeps/${atomId}.svg`;
}

export function peepAtomLabel(atomId: string): string {
  const base = atomId.split("/").pop() ?? atomId;
  if (base === "*-none") return "None";
  return base
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export function defaultPeepDef(): PeepDef {
  return {
    pose: "pose/standing/blazer-1",
    head: "head/short-1",
    face: "face/smile",
    facialHair: "facial-hair/*-none",
    accessory: "accessories/*-none",
    colors: {
      skin: "#FDE2C8",
      clothing: "#FFFFFF",
      ink: "#000000",
    },
  };
}

function pickRandom<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

export function randomizePeepDef(current?: PeepDef): PeepDef {
  const allPoses = [...PEEP_CATALOG.standingPoses, ...PEEP_CATALOG.sittingPoses];
  return {
    pose: pickRandom(allPoses),
    head: pickRandom(PEEP_CATALOG.heads),
    face: pickRandom(PEEP_CATALOG.faces),
    facialHair: pickRandom(PEEP_CATALOG.facialHair),
    accessory: pickRandom(PEEP_CATALOG.accessories),
    colors: current?.colors ?? defaultPeepDef().colors,
  };
}

export function isPeepObject(object: CourseObject): boolean {
  const ext = object.extensions?.["x-finch-studio"] as Record<string, unknown> | undefined;
  return Boolean(ext?.peep);
}

export function peepDefOfObject(object: CourseObject): PeepDef | null {
  const ext = object.extensions?.["x-finch-studio"] as Record<string, unknown> | undefined;
  const peep = ext?.peep as PeepDef | undefined;
  return peep ?? null;
}

export function withPeepDef(object: CourseObject, def: PeepDef): CourseObject {
  const prevExt = (object.extensions?.["x-finch-studio"] as Record<string, unknown> | undefined) ?? {};
  return {
    ...object,
    extensions: {
      ...object.extensions,
      "x-finch-studio": {
        ...prevExt,
        peep: def,
      },
    },
  };
}

function extractSvgInner(svgText: string): string {
  const start = svgText.indexOf(">", svgText.indexOf("<svg"));
  const end = svgText.lastIndexOf("</svg>");
  if (start === -1 || end === -1 || end <= start) return "";
  return svgText.slice(start + 1, end);
}

/**
 * Peep colors come from project JSON, which is untrusted on import
 * (Studio #623, sibling of the #619 chart color rule): they are
 * interpolated into SVG fill attributes in the composed markup that
 * PeepFigure renders, so only strictly shaped color values survive
 * and anything else falls back to the default palette color for
 * that slot. A crafted color can therefore never break out of its
 * attribute or smuggle markup into the figure.
 */
const SAFE_PEEP_COLOR =
  /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{1,30}|rgba?\(\s*[0-9]{1,3}\s*,\s*[0-9]{1,3}\s*,\s*[0-9]{1,3}\s*(,\s*(0|1|0?\.[0-9]+)\s*)?\)|hsla?\(\s*[0-9]{1,3}(deg)?\s*,\s*[0-9]{1,3}%\s*,\s*[0-9]{1,3}%\s*(,\s*(0|1|0?\.[0-9]+)\s*)?\))$/;

export function safePeepColor(color: unknown, fallback: string): string {
  return typeof color === "string" && SAFE_PEEP_COLOR.test(color.trim())
    ? color.trim()
    : fallback;
}

export function safePeepColors(colors: PeepColors | undefined): PeepColors {
  const defaults = defaultPeepDef().colors;
  return {
    skin: safePeepColor(colors?.skin, defaults.skin),
    clothing: safePeepColor(colors?.clothing, defaults.clothing),
    ink: safePeepColor(colors?.ink, defaults.ink),
  };
}

function recolorAtom(inner: string, bgColor: string, inkColor: string): string {
  return inner
    .replace(/(id=["']🎨-Background["'][^>]*fill=["'])[^"']*(["'])/g, `$1${bgColor}$2`)
    .replace(/(fill=["'])#FFFFFF(["'])/gi, `$1${bgColor}$2`)
    .replace(/(id=["']🖍-Ink["'][^>]*fill=["'])[^"']*(["'])/g, `$1${inkColor}$2`)
    .replace(/(fill=["'])#000000(["'])/gi, `$1${inkColor}$2`);
}

export function composePeepSvg(def: PeepDef, atomSvgs: Record<string, string>): string {
  // Sanitize at the trust boundary: every color that reaches the
  // composed markup passes the allowlist above, whatever the
  // project JSON that carried this def claimed (Studio #623).
  const colors = safePeepColors(def.colors);
  const poseInner = recolorAtom(
    extractSvgInner(atomSvgs[def.pose] ?? ""),
    colors.clothing,
    colors.ink,
  );
  const headInner = recolorAtom(
    extractSvgInner(atomSvgs[def.head] ?? ""),
    colors.skin,
    colors.ink,
  );
  const faceInner = recolorAtom(
    extractSvgInner(atomSvgs[def.face] ?? ""),
    colors.skin,
    colors.ink,
  );
  const facialHairInner =
    def.facialHair && !def.facialHair.endsWith("*-none")
      ? recolorAtom(extractSvgInner(atomSvgs[def.facialHair] ?? ""), colors.skin, colors.ink)
      : "";
  const accessoryInner =
    def.accessory && !def.accessory.endsWith("*-none")
      ? recolorAtom(extractSvgInner(atomSvgs[def.accessory] ?? ""), colors.skin, colors.ink)
      : "";

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1645 2500">`,
    `<g data-peep-part="pose">${poseInner}</g>`,
    `<g data-peep-part="head" transform="translate(520, -240) scale(1.15)">${headInner}</g>`,
    `<g data-peep-part="face" transform="translate(640, -100) scale(1.05)">${faceInner}</g>`,
    facialHairInner
      ? `<g data-peep-part="facial-hair" transform="translate(645, 20) scale(1.05)">${facialHairInner}</g>`
      : "",
    accessoryInner
      ? `<g data-peep-part="accessory" transform="translate(590, -120) scale(1.05)">${accessoryInner}</g>`
      : "",
    `</svg>`,
  ]
    .filter(Boolean)
    .join("");
}

const atomFetchCache = new Map<string, Promise<string>>();

export async function fetchPeepAtom(atomId: string): Promise<string> {
  const cached = atomFetchCache.get(atomId);
  if (cached) return cached;
  const p = fetch(peepAtomUrl(atomId))
    .then((res) => (res.ok ? res.text() : ""))
    .catch(() => "");
  atomFetchCache.set(atomId, p);
  return p;
}

export async function loadPeepSvg(def: PeepDef): Promise<string> {
  const ids = [def.pose, def.head, def.face, def.facialHair, def.accessory].filter(
    (id) => Boolean(id) && !id.endsWith("*-none"),
  );
  const entries = await Promise.all(ids.map(async (id) => [id, await fetchPeepAtom(id)] as const));
  const map: Record<string, string> = {};
  for (const [id, svg] of entries) {
    map[id] = svg;
  }
  return composePeepSvg(def, map);
}
