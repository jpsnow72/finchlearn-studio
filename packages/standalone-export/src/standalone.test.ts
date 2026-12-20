import { describe, expect, it } from "vitest";
import {
  buildPptx,
  buildScenePngZip,
  buildScormPackage,
  buildXapiPackage,
  buildZip,
  crc32,
  dimensionsForAspect,
  pngInfo,
  readZip,
  sceneNotesText,
  scenePngEntryName,
  serializeForInlineScript,
  scormManifest,
  slideSizeEmu,
  xapiActivityId,
  xapiManifest,
  type StandaloneProjectInput,
  type StandaloneVideoInput,
} from "./index.js";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const byte of data) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function u32be(v: number): Uint8Array {
  return new Uint8Array([(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]);
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new TextEncoder().encode(type);
  const body = new Uint8Array(typeBytes.length + data.length);
  body.set(typeBytes);
  body.set(data, typeBytes.length);
  const out = new Uint8Array(4 + body.length + 4);
  out.set(u32be(data.length));
  out.set(body, 4);
  out.set(u32be(crc32(body)), 4 + body.length);
  return out;
}

/** A real, minimal PNG of the given size (one filtered scanline per row). */
function makePng(width: number, height: number): Uint8Array {
  const ihdr = new Uint8Array(13);
  ihdr.set(u32be(width), 0);
  ihdr.set(u32be(height), 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolor
  const raw = new Uint8Array(height * (1 + width * 3)).fill(120);
  for (let y = 0; y < height; y++) raw[y * (1 + width * 3)] = 0; // filter: none
  // zlib stream with a single stored block (inputs here stay under 65535).
  const zlib = new Uint8Array(2 + 5 + raw.length + 4);
  zlib[0] = 0x78;
  zlib[1] = 0x01;
  zlib[2] = 1;
  zlib[3] = raw.length & 0xff;
  zlib[4] = (raw.length >>> 8) & 0xff;
  zlib[5] = ~raw.length & 0xff;
  zlib[6] = (~raw.length >>> 8) & 0xff;
  zlib.set(raw, 7);
  zlib.set(u32be(adler32(raw)), 7 + raw.length);
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [signature, pngChunk("IHDR", ihdr), pngChunk("IDAT", zlib), pngChunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function project(scenes = 2): StandaloneProjectInput {
  const names = ["Intro & Goals", "Deep Dive", "Wrap Up"];
  return {
    name: "Onboarding <Basics>",
    scenes: Array.from({ length: scenes }, (_, i) => ({
      id: `scene-${i + 1}`,
      name: names[i],
      dialogue: i === 1 ? [] : [`Line one of scene ${i + 1}.`, `Line two of scene ${i + 1}.`],
      framePng: makePng(320, 180),
    })),
  };
}

function videoProject(): StandaloneVideoInput {
  return {
    ...project(2),
    videoFileName: "onboarding.mp4",
    videoBytes: new TextEncoder().encode("fake-mp4-bytes-for-packaging-tests"),
  };
}

const decode = (data: Uint8Array) => new TextDecoder().decode(data);

/** Stack-based XML well-formedness check: tags balance, quotes close. */
function expectWellFormedXml(xml: string): void {
  const stack: string[] = [];
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) break;
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt);
      expect(end).toBeGreaterThan(lt);
      i = end + 3;
      continue;
    }
    if (xml.startsWith("<?", lt)) {
      const end = xml.indexOf("?>", lt);
      expect(end).toBeGreaterThan(lt);
      i = end + 2;
      continue;
    }
    if (xml.startsWith("<!", lt)) {
      const end = xml.indexOf(">", lt);
      expect(end).toBeGreaterThan(lt);
      i = end + 1;
      continue;
    }
    const gt = xml.indexOf(">", lt);
    expect(gt).toBeGreaterThan(lt);
    const inside = xml.slice(lt + 1, gt);
    if (inside.startsWith("/")) {
      expect(stack.pop()).toBe(inside.slice(1).trim());
    } else if (!inside.endsWith("/")) {
      stack.push(inside.split(/\s/)[0]);
    }
    i = gt + 1;
  }
  expect(stack).toEqual([]);
}

function hrefs(xml: string): string[] {
  return [...xml.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
}

// ---------------------------------------------------------------------------
// ZIP + PNG primitives
// ---------------------------------------------------------------------------

describe("zip", () => {
  it("crc32 matches the standard check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
  it("round trips entries and is deterministic", () => {
    const entries = [
      { name: "a.txt", data: new TextEncoder().encode("hello") },
      { name: "dir/b.bin", data: new Uint8Array([1, 2, 3, 4]) },
    ];
    const zip = buildZip(entries);
    expect(buildZip(entries)).toEqual(zip);
    const back = readZip(zip);
    expect(back.map((e) => e.name)).toEqual(["a.txt", "dir/b.bin"]);
    expect(decode(back[0].data)).toBe("hello");
    expect(back[1].data).toEqual(new Uint8Array([1, 2, 3, 4]));
  });
});

describe("png", () => {
  it("reads real PNG dimensions and rejects non-PNG bytes", () => {
    expect(pngInfo(makePng(320, 180))).toMatchObject({ width: 320, height: 180 });
    expect(() => pngInfo(new TextEncoder().encode("not a png at all......"))).toThrow(/Not a PNG/);
  });
  it("maps project aspects to even PNG dimensions", () => {
    expect(dimensionsForAspect("16:9")).toEqual({ width: 1280, height: 720 });
    expect(dimensionsForAspect("9:16")).toEqual({ width: 720, height: 1280 });
    expect(dimensionsForAspect("1:1")).toEqual({ width: 1280, height: 1280 });
    expect(dimensionsForAspect("16:9", 1920)).toEqual({ width: 1920, height: 1080 });
  });
});

// ---------------------------------------------------------------------------
// SCORM
// ---------------------------------------------------------------------------

// Execute the generated SCORM player script against stub window, document,
// and timers, so the completion acknowledgement and retry behaviour are
// tested as the LMS runtime would see them, not just as strings.
function runScormPlayer(version: "1.2" | "2004") {
  const entries = readZip(buildScormPackage(videoProject(), version));
  const player = decode(entries.find((e) => e.name === "index.html")!.data);
  const script = player.split("<script>")[1].split("</script>")[0];
  const listeners = new Map<string, () => void>();
  const video = {
    duration: 100,
    currentTime: 100,
    addEventListener: (event: string, handler: () => void) => {
      listeners.set(event, handler);
    },
  };
  const status = { hidden: true, textContent: "" };
  const behavior = { writeResult: "true", commitResult: "true", throwOnWrite: false };
  const calls: string[] = [];
  const api: Record<string, (...args: unknown[]) => unknown> = {};
  const apiName = version === "1.2" ? "API" : "API_1484_11";
  if (version === "1.2") {
    api.LMSInitialize = () => {
      calls.push("init");
      return "true";
    };
    api.LMSSetValue = () => {
      calls.push("setValue");
      if (behavior.throwOnWrite) throw new Error("LMS write failed");
      return behavior.writeResult;
    };
    api.LMSCommit = () => {
      calls.push("commit");
      return behavior.commitResult;
    };
    api.LMSFinish = () => "true";
  } else {
    api.Initialize = () => {
      calls.push("init");
      return "true";
    };
    api.SetValue = () => {
      calls.push("setValue");
      if (behavior.throwOnWrite) throw new Error("LMS write failed");
      return behavior.writeResult;
    };
    api.Commit = () => {
      calls.push("commit");
      return behavior.commitResult;
    };
    api.Terminate = () => "true";
  }
  const timers: Array<() => void> = [];
  const windowObj: Record<string, unknown> = {
    [apiName]: api,
    parent: null,
    opener: undefined,
    addEventListener: () => undefined,
  };
  const run = new Function("window", "document", "setTimeout", "console", script) as (
    windowArg: unknown,
    documentArg: unknown,
    setTimeoutArg: (cb: () => void) => number,
    consoleArg: unknown,
  ) => void;
  run(
    windowObj,
    { getElementById: (id: string) => (id === "lesson" ? video : status) },
    (cb: () => void) => {
      timers.push(cb);
      return 0;
    },
    { error: () => undefined },
  );
  return {
    fire: (event: string) => listeners.get(event)?.(),
    runTimer: () => {
      const cb = timers.shift();
      if (cb) cb();
    },
    pendingTimers: () => timers.length,
    status,
    calls,
    behavior,
  };
}

describe.each(["1.2", "2004"] as const)("scorm %s", (version) => {
  it("builds a package whose manifest references all resolve", () => {
    const input = videoProject();
    const entries = readZip(buildScormPackage(input, version));
    const names = entries.map((e) => e.name);
    expect(names).toContain("imsmanifest.xml");
    expect(names).toContain("index.html");
    expect(names).toContain("media/video.mp4");
    const manifest = decode(entries.find((e) => e.name === "imsmanifest.xml")!.data);
    expectWellFormedXml(manifest);
    for (const href of hrefs(manifest)) expect(names).toContain(href);
    const resourceFiles = [...manifest.matchAll(/<file href="([^"]+)"/g)].map((m) => m[1]);
    expect(resourceFiles.sort()).toEqual([...names].filter((n) => n !== "imsmanifest.xml").sort());
    const video = entries.find((e) => e.name === "media/video.mp4")!;
    expect(video.data).toEqual(input.videoBytes);
  });

  it("marks the resource as a SCO with the right schema version", () => {
    const manifest = scormManifest(videoProject(), version);
    if (version === "1.2") {
      expect(manifest).toContain("<schemaversion>1.2</schemaversion>");
      expect(manifest).toContain('adlcp:scormtype="sco"');
    } else {
      expect(manifest).toContain("<schemaversion>2004 4th Edition</schemaversion>");
      expect(manifest).toContain('adlcp:scormType="sco"');
      expect(manifest).toContain("imsss:sequencing");
    }
    expect(manifest).toContain("Onboarding &lt;Basics&gt;");
  });

  it("player implements the documented completion rule with no external calls", () => {
    const entries = readZip(buildScormPackage(videoProject(), version));
    const player = decode(entries.find((e) => e.name === "index.html")!.data);
    expect(player).not.toMatch(/https?:\/\//);
    expect(player).toContain('addEventListener("ended", reportComplete)');
    expect(player).toContain("0.95");
    if (version === "1.2") {
      expect(player).toContain('"API"');
      expect(player).toContain('LMSSetValue("cmi.core.lesson_status", "completed")');
    } else {
      expect(player).toContain('"API_1484_11"');
      expect(player).toContain('SetValue("cmi.completion_status", "completed")');
      expect(player).toContain('SetValue("cmi.success_status", "passed")');
    }
  });

  it("is deterministic and fails clearly without a video", () => {
    const input = videoProject();
    expect(buildScormPackage(input, version)).toEqual(buildScormPackage(input, version));
    expect(() => buildScormPackage({ ...input, videoBytes: new Uint8Array(0) }, version)).toThrow(/video is missing/);
  });

  it("marks completion reported only after the LMS acknowledges every write (#621)", () => {
    const run = runScormPlayer(version);
    run.behavior.writeResult = "false";
    run.fire("ended");
    // A rejected SetValue short-circuits the commit and leaves completion
    // unreported: no commit, a retry is scheduled, and a banner is shown.
    expect(run.calls).not.toContain("commit");
    expect(run.pendingTimers()).toBe(1);
    expect(run.status.hidden).toBe(false);

    run.behavior.writeResult = "true";
    run.runTimer();
    // The retry acknowledged every write, cleared the banner, and stopped.
    expect(run.calls.filter((c) => c === "commit").length).toBe(1);
    expect(run.status.hidden).toBe(true);
    expect(run.pendingTimers()).toBe(0);

    // Once reported, later completion events are no-ops.
    run.fire("ended");
    expect(run.calls.filter((c) => c === "commit").length).toBe(1);
  });

  it("keeps retrying when the LMS commit is not acknowledged (#621)", () => {
    const run = runScormPlayer(version);
    run.behavior.commitResult = "false";
    run.fire("ended");
    // SetValue succeeded but Commit was not acknowledged: still unreported.
    expect(run.calls.filter((c) => c === "setValue").length).toBeGreaterThan(0);
    expect(run.calls.filter((c) => c === "commit").length).toBe(1);
    expect(run.status.hidden).toBe(false);
    expect(run.pendingTimers()).toBe(1);

    run.behavior.commitResult = "true";
    run.runTimer();
    expect(run.status.hidden).toBe(true);
    expect(run.calls.filter((c) => c === "commit").length).toBe(2);
    expect(run.pendingTimers()).toBe(0);
  });

  it("treats a throwing LMS write as a failure and retries (#621)", () => {
    const run = runScormPlayer(version);
    run.behavior.throwOnWrite = true;
    run.fire("ended");
    expect(run.status.hidden).toBe(false);
    expect(run.pendingTimers()).toBe(1);

    run.behavior.throwOnWrite = false;
    run.runTimer();
    expect(run.status.hidden).toBe(true);
    expect(run.calls.filter((c) => c === "commit").length).toBe(1);
  });

  it("surfaces a visible failure and stops after bounded retries (#621)", () => {
    const run = runScormPlayer(version);
    run.behavior.writeResult = "false";
    run.fire("ended");
    let guard = 0;
    while (run.pendingTimers() > 0 && guard < 20) {
      run.runTimer();
      guard++;
    }
    expect(run.pendingTimers()).toBe(0);
    expect(run.status.hidden).toBe(false);
    expect(run.status.textContent).toContain("could not be reported");
    expect(run.calls.filter((c) => c === "setValue").length).toBe(5);
  });
});

// ---------------------------------------------------------------------------
// xAPI (Tin Can)
// ---------------------------------------------------------------------------

describe("xapi", () => {
  it("builds a package with tincan.xml, launch page, video, and poster", () => {
    const input = videoProject();
    const entries = readZip(buildXapiPackage(input));
    const names = entries.map((e) => e.name);
    expect(names).toContain("tincan.xml");
    expect(names).toContain("index.html");
    expect(names).toContain("media/video.mp4");
    expect(names).toContain("media/scene-01-intro-goals.png");
    const video = entries.find((e) => e.name === "media/video.mp4")!;
    expect(video.data).toEqual(input.videoBytes);
  });

  it("tincan.xml is well-formed XML carrying the activity id and launch href", () => {
    const input = videoProject();
    const manifest = xapiManifest(input);
    expectWellFormedXml(manifest);
    const activityId = xapiActivityId(input);
    expect(manifest).toContain(`id="${activityId}"`);
    expect(manifest).toContain("<launch lang=\"en-US\">index.html</launch>");
    expect(manifest).toContain("Onboarding &lt;Basics&gt;");
  });

  it("player implements Tin Can launch params and xAPI video-profile verbs", () => {
    const entries = readZip(buildXapiPackage(videoProject()));
    const player = decode(entries.find((e) => e.name === "index.html")!.data);
    expect(player).toContain('params.get("endpoint")');
    expect(player).toContain('params.get("actor")');
    expect(player).toContain('params.get("registration")');
    expect(player).toContain("http://adlnet.gov/expapi/verbs/initialized");
    expect(player).toContain("https://w3id.org/xapi/video/verbs/played");
    expect(player).toContain("https://w3id.org/xapi/video/verbs/paused");
    expect(player).toContain("http://adlnet.gov/expapi/verbs/completed");
    expect(player).toContain("0.95");
  });

  // Execute the generated player page script against stub window,
  // document, fetch, and console, so the statement actor shape and the
  // error surfacing are tested as the LRS would see them, not just as
  // strings present in the page.
  type PlayerRun = {
    statements: Array<Record<string, unknown>>;
    errors: string[];
    status: { hidden: boolean; textContent: string };
    fire: (event: string) => void;
  };
  function runPlayer(
    actor: unknown,
    respond: () => Promise<unknown> = async () => ({
      ok: true,
      status: 204,
      text: async () => "",
    }),
  ): PlayerRun {
    const entries = readZip(buildXapiPackage(videoProject()));
    const player = decode(entries.find((e) => e.name === "index.html")!.data);
    const script = player.split("<script>")[1].split("</script>")[0];
    const listeners = new Map<string, () => void>();
    const video = {
      ended: false,
      duration: 100,
      currentTime: 0,
      addEventListener: (event: string, handler: () => void) => {
        listeners.set(event, handler);
      },
    };
    const status = { hidden: true, textContent: "" };
    const statements: Array<Record<string, unknown>> = [];
    const errors: string[] = [];
    const fetchStub = (_url: string, init: { body: string }) => {
      statements.push(JSON.parse(init.body) as Record<string, unknown>);
      return respond();
    };
    const qs = new URLSearchParams({
      endpoint: "https://lrs.example/xapi/",
      auth: "Basic dGVzdDp0ZXN0",
      actor: JSON.stringify(actor),
      registration: "5389a4bc-e382-48bf-aae9-73bef90dacdd",
    });
    const run = new Function("window", "document", "fetch", "console", script) as (
      windowArg: unknown,
      documentArg: unknown,
      fetchArg: unknown,
      consoleArg: unknown,
    ) => void;
    run(
      { location: { search: `?${qs.toString()}` } },
      { getElementById: (id: string) => (id === "lesson" ? video : status) },
      fetchStub,
      {
        error: (...args: unknown[]) => {
          errors.push(args.map(String).join(" "));
        },
      },
    );
    return { statements, errors, status, fire: (event) => listeners.get(event)?.() };
  }
  const flushPlayer = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  it("normalizes the SCORM Cloud legacy TinCan actor into a valid Agent (issue #583)", async () => {
    // Verbatim shape captured in the OCF repo test
    // xapi-scormcloud-legacy-launch.test.tsx (2026-10-19 launch): name is
    // an array, account is an array, and the account keys are the legacy
    // accountServiceHomePage and accountName.
    const run = runPlayer({
      name: ["Sweep Runner"],
      account: [
        {
          accountServiceHomePage: "http://cloud.scorm.com",
          accountName: "6EEC7ZJTV6|sweeprunner@example.com",
        },
      ],
      objectType: "Agent",
    });
    run.fire("play");
    run.fire("ended");
    await flushPlayer();
    expect(run.statements.length).toBeGreaterThan(0);
    for (const stmt of run.statements) {
      expect(stmt.actor).toEqual({
        name: "Sweep Runner",
        account: {
          homePage: "http://cloud.scorm.com",
          name: "6EEC7ZJTV6|sweeprunner@example.com",
        },
        objectType: "Agent",
      });
    }
    const verbs = run.statements.map((stmt) => (stmt.verb as { id: string }).id);
    expect(verbs.some((verb) => verb.endsWith("/initialized"))).toBe(true);
    expect(verbs.some((verb) => verb.endsWith("/completed"))).toBe(true);
    expect(run.errors).toEqual([]);
    expect(run.status.hidden).toBe(true);
  });

  it("unwraps mbox arrays and single-object legacy account keys", async () => {
    const mboxRun = runPlayer({ name: ["Ada"], mbox: ["mailto:ada@example.com"] });
    mboxRun.fire("play");
    await flushPlayer();
    expect(mboxRun.statements[0].actor).toEqual({
      name: "Ada",
      mbox: "mailto:ada@example.com",
    });
    const accountRun = runPlayer({
      name: "Ada",
      account: { accountServiceHomePage: "https://example.com", accountName: "ada" },
    });
    accountRun.fire("play");
    await flushPlayer();
    expect(accountRun.statements[0].actor).toEqual({
      name: "Ada",
      account: { homePage: "https://example.com", name: "ada" },
    });
  });

  it("passes an already valid actor through unchanged", async () => {
    const actor = {
      objectType: "Agent",
      name: "Ada Lovelace",
      account: { homePage: "https://example.com", name: "ada" },
    };
    const run = runPlayer(actor);
    run.fire("play");
    await flushPlayer();
    expect(run.statements.length).toBeGreaterThan(0);
    for (const stmt of run.statements) expect(stmt.actor).toEqual(actor);
    expect(run.errors).toEqual([]);
    expect(run.status.hidden).toBe(true);
  });

  it("surfaces a non-2xx LRS response instead of swallowing it (issue #583)", async () => {
    const run = runPlayer(
      { name: "Ada", mbox: "mailto:ada@example.com" },
      async () => ({ ok: false, status: 400, text: async () => "invalid actor" }),
    );
    run.fire("play");
    await flushPlayer();
    expect(run.errors.join("\n")).toContain("HTTP 400");
    expect(run.errors.join("\n")).toContain("invalid actor");
    expect(run.status.hidden).toBe(false);
    expect(run.status.textContent).toContain("Progress reporting failed");
    expect(run.status.textContent).toContain("HTTP 400");
  });

  it("surfaces a network failure instead of swallowing it", async () => {
    const run = runPlayer(
      { name: "Ada", mbox: "mailto:ada@example.com" },
      async () => {
        throw new Error("network down");
      },
    );
    run.fire("play");
    await flushPlayer();
    expect(run.errors.join("\n")).toContain("could not reach the LRS");
    expect(run.errors.join("\n")).toContain("network down");
    expect(run.status.hidden).toBe(false);
    expect(run.status.textContent).toContain("Progress reporting failed");
  });

  it("surfaces a missing or invalid launch actor and sends nothing", async () => {
    const run = runPlayer({ name: [], account: [] });
    run.fire("play");
    await flushPlayer();
    expect(run.statements).toEqual([]);
    expect(run.errors.join("\n")).toContain("launch actor is missing or invalid");
    expect(run.status.hidden).toBe(false);
  });

  it("is deterministic and fails clearly without a video", () => {
    const input = videoProject();
    expect(xapiActivityId(input)).toBe(xapiActivityId(input));
    expect(buildXapiPackage(input)).toEqual(buildXapiPackage(input));
    expect(() => buildXapiPackage({ ...input, videoBytes: new Uint8Array(0) })).toThrow(/video is missing/);
  });
});

// ---------------------------------------------------------------------------
// PowerPoint
// ---------------------------------------------------------------------------

describe("pptx", () => {
  it("opens as a valid zip with one slide and one notes part per scene", () => {
    const input = project(3);
    const entries = readZip(buildPptx(input));
    const byName = new Map(entries.map((e) => [e.name, e.data]));
    const slides = entries.filter((e) => /^ppt\/slides\/slide\d+\.xml$/.test(e.name));
    const notes = entries.filter((e) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(e.name));
    expect(slides).toHaveLength(3);
    expect(notes).toHaveLength(3);
    for (const part of [...slides, ...notes]) expectWellFormedXml(decode(part.data));
    // Slide images are the exact scene frames.
    input.scenes.forEach((scene, i) => {
      expect(byName.get(`ppt/media/image${i + 1}.png`)).toEqual(scene.framePng);
    });
    // Every relationship target resolves to a real part.
    const resolveRel = (relsName: string, target: string): string => {
      const sourceDir = relsName.replace(/_rels\/[^/]*$/, "");
      const out: string[] = [];
      for (const part of `${sourceDir}${target}`.split("/")) {
        if (part === "..") out.pop();
        else if (part && part !== ".") out.push(part);
      }
      return out.join("/");
    };
    for (const relsPart of entries.filter((e) => e.name.includes("_rels/"))) {
      for (const target of [...decode(relsPart.data).matchAll(/Target="([^"]+)"/g)].map((m) => m[1])) {
        expect(byName.has(resolveRel(relsPart.name, target)), `${relsPart.name} -> ${target}`).toBe(true);
      }
    }
    // Content types declare every slide and notes part.
    const types = decode(byName.get("[Content_Types].xml")!);
    for (let i = 1; i <= 3; i++) {
      expect(types).toContain(`/ppt/slides/slide${i}.xml`);
      expect(types).toContain(`/ppt/notesSlides/notesSlide${i}.xml`);
    }
    const presentation = decode(byName.get("ppt/presentation.xml")!);
    expect(presentation).toContain(`cx="${320 * 9525}"`);
    expect(slideSizeEmu(input.scenes[0].framePng)).toEqual({ cx: 320 * 9525, cy: 180 * 9525 });
  });

  it("maps each scene to its slide notes: title first, then the script", () => {
    const input = project(3);
    expect(sceneNotesText(input.scenes[0], 0, 3)).toBe(
      "Intro & Goals (scene 1 of 3)\n\nScript:\nLine one of scene 1.\nLine two of scene 1.",
    );
    expect(sceneNotesText(input.scenes[1], 1, 3)).toContain("No dialogue in this scene.");
    const entries = readZip(buildPptx(input));
    const notes1 = decode(entries.find((e) => e.name === "ppt/notesSlides/notesSlide1.xml")!.data);
    expect(notes1).toContain("Intro &amp; Goals (scene 1 of 3)");
    expect(notes1).toContain("Line one of scene 1.");
    const notes2 = decode(entries.find((e) => e.name === "ppt/notesSlides/notesSlide2.xml")!.data);
    expect(notes2).toContain("Deep Dive (scene 2 of 3)");
  });

  it("is deterministic", () => {
    const input = project(2);
    expect(buildPptx(input)).toEqual(buildPptx(input));
  });
});

// ---------------------------------------------------------------------------
// PNG scenes
// ---------------------------------------------------------------------------

describe("png scene export", () => {
  it("zips one real PNG per scene at the frame dimensions", () => {
    const input = project(3);
    const entries = readZip(buildScenePngZip(input));
    expect(entries.map((e) => e.name)).toEqual([
      "scenes/scene-01-intro-goals.png",
      "scenes/scene-02-deep-dive.png",
      "scenes/scene-03-wrap-up.png",
    ]);
    expect(scenePngEntryName(input.scenes[0], 0)).toBe("scenes/scene-01-intro-goals.png");
    for (const entry of entries) {
      expect(pngInfo(entry.data)).toMatchObject({ width: 320, height: 180 });
    }
  });

  it("rejects empty projects and non-PNG frames", () => {
    expect(() => buildScenePngZip({ name: "X", scenes: [] })).toThrow(/no scenes/);
    const bad = project(1);
    bad.scenes[0].framePng = new TextEncoder().encode("definitely not a png.....");
    expect(() => buildScenePngZip(bad)).toThrow(/Not a PNG/);
    expect(() => buildPptx(bad)).toThrow(/Not a PNG/);
  });
});

// ---------------------------------------------------------------------------
// Issue #619: author-controlled titles in inline scripts
// ---------------------------------------------------------------------------

describe("inline script serialization (issue #619)", () => {
  it("escapes script-boundary characters while preserving the value", () => {
    const payload = "</script><script>alert(1)</script> & <b>\u2028\u2029";
    const serialized = serializeForInlineScript(payload);
    expect(serialized).not.toContain("</script");
    expect(serialized).not.toContain("<");
    expect(serialized).not.toContain(">");
    expect(serialized).not.toContain("&");
    expect(serialized).not.toContain("\u2028");
    expect(serialized).not.toContain("\u2029");
    // The JavaScript value is unchanged once parsed.
    expect(JSON.parse(serialized)).toBe(payload);
  });

  it("xAPI launch page cannot be broken out of by the project title", () => {
    const title = '</script><script>alert("xapi")</script><img src=x onerror=alert(2)>';
    const input = { ...videoProject(), name: title };
    const entries = readZip(buildXapiPackage(input));
    const player = decode(entries.find((e) => e.name === "index.html")!.data);
    // Exactly one script element: the player's own.
    expect(player.match(/<script>/g)).toHaveLength(1);
    expect(player.match(/<\/script>/g)).toHaveLength(1);
    expect(player).not.toContain("<img");
    expect(player).not.toContain("<img src=x onerror");
    // The title still reaches the statement definition name intact,
    // in escaped form inside the script and as text in the title tag.
    expect(player).toContain("\\u003c/script\\u003e");
    expect(player).toContain("&lt;/script&gt;");
  });

  it("SCORM launch page carries no author data in its inline script", () => {
    const title = '</script><script>alert("scorm")</script>';
    const input = { ...videoProject(), name: title };
    for (const version of ["1.2", "2004"] as const) {
      const entries = readZip(buildScormPackage(input, version));
      const player = decode(entries.find((e) => e.name === "index.html")!.data);
      expect(player.match(/<script>/g)).toHaveLength(1);
      expect(player.match(/<\/script>/g)).toHaveLength(1);
      expect(player).toContain("&lt;/script&gt;");
    }
  });
});
