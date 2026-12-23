# Lane report: Studio #623 sibling gaps (kavi-623-studio-siblings)

Date: 2026-12-23. Repo: jpsnow72/finchlearn-studio. Issue: #623.
Branch: lane/kavi-623-studio-siblings. Base: dev-polish e55b654767c13e2d327b7e80b4660655be719b53 (verified via ls-remote on the gate).
Build only lane: no gate, no ship, no push, no production.

## Starting point

The Dec 22 adjudication comment (7955251514) recorded all four original
Codex gaps as already built in commit 8c40492, an ancestor of the base
(verified in this tree with git merge-base). The Dec 21 live exercise
(7919959227) recorded PASS for the live SVG render, oversized stars, and
the delayed cloud write, with matte storage wiring belonging to #122.
This lane re-verified each item in code at the base and fixed the
sibling gaps that were still open in code.

## Per gap outcome

1. Custom character SVG (XSS class): VERIFIED FIXED at the base, plus
   HARDENED here. svgGroupInner in
   packages/characters/src/CustomCharacterFigure.tsx already rebuilt
   geometry only with tag and attribute allowlists (no script,
   foreignObject, handlers, links, or styles survive; svg623.test.ts
   pinned it). Still open in code: no size bounds, so an imported
   template could grow the rebuilt markup without limit, and values
   were serialized without escaping. Fixed here: input cap 2,000,000
   chars, element cap 4096 (returns null past it), per attribute value
   cap 32,768 chars (value dropped past it), and attribute values are
   escaped on serialization as defense in depth. The only
   dangerouslySetInnerHTML use for this path now receives bounded,
   escaped, allowlisted geometry only.
   Sibling found and fixed in the same pass: Peep colors.
   peepDefOfObject returns project JSON colors unvalidated, and
   composePeepSvg in apps/editor/src/peeps.ts interpolated them into
   SVG fill attributes in markup that PeepFigure renders as HTML, so a
   crafted color could break out of its attribute. Fixed here with
   safePeepColors at the compose boundary (strict color shapes only,
   the #619 chart pattern; hostile values fall back to the default
   palette). Other innerHTML sites were checked: chart SVG already
   sanitizes colors and escapes labels (#619), text already goes
   through sanitizeRichText (#619), Lottie SVG is generated from
   numeric data and validated color overrides, and Peep atom inners
   come from the shipped same origin catalog files, not project JSON.

2. Legacy claim: VERIFIED FIXED at the base, no code change.
   accountScope.ts quarantines every pre #618 browser wide key into
   .legacy-quarantine keys (quarantineLegacyKeys runs from shell.tsx),
   claimBrowserWorkIntoAccount only ever reads guest scoped keys, and
   exports and projects are account scoped. The studio-next legacy
   claim callback in FilmCraftStudioFrame only runs when a
   legacyPersistKey prop is passed, and no caller passes one (shell.tsx
   passes only the account scoped persistKey), so that path is dormant.
   accountIsolation618 tests pass (11).

3. Matte token: VERIFIED FIXED in the editor and render service, plus
   FIXED here in the render service admission order.
   Editor: matteJobConfigured is false, there is no matte jobs client
   or URL submission in the editor, and stored matte loading resolves
   only a configured asset base or an explicit caller URL and fails
   honestly when there is no readable address (the #122 state, live
   verified Dec 21). Render service: matte jobs require an authorized
   account, CORS allowlist includes devstudio, and job polling and
   file access are owner scoped.
   Still open in code and fixed here: services/render/server.mjs read
   and parsed the request body before the queue admission check on
   both POST /jobs (up to 32 MB) and POST /matting/jobs, the same
   receives body before queue admission pattern the ASR service was
   fixed for in this issue. Both handlers now check full() before
   readBody, and again after parsing before queueing. A new
   jobAccess.test.mjs case pins 429 with the body stream never read
   for both routes, mirroring the existing ASR case.

4. Lottie geometry: VERIFIED FIXED at the base for per shape bounds,
   plus FIXED here for total and recursion bounds.
   Already at the base: path vertex cap 4096 in pathFromShape and the
   star total point cap 4096 in geometryElement (oversized stars live
   verified Dec 21). Still open in code: no total geometry bound
   across a frame, no group nesting depth bound in renderShapeItems,
   no parent chain depth bound in renderLayer, and no depth or count
   bound in the discoverColorSlots walk, so a crafted animation with
   thousands of legal shapes or deep nesting could produce unbounded
   output or exhaust the stack. Fixed here: one shared budget of 4096
   geometry elements per rendered frame, group depth cap 32, layer
   parent chain depth cap 64, and a depth 64 plus 4096 ref bound in
   collectPaintColors.

5. Cloud save dirty state (item 5 in the issue body): VERIFIED FIXED
   at the base, no code change. store.ts markCloudSynced sets
   cloudDirty to (current project !== saved project), so edits made
   while a write was pending keep the project dirty, and the
   conditional write in cloud.ts refuses to overwrite a newer cloud
   revision. The delayed cloud write editor exercise passed live on
   Dec 21 (7919959227). cloudRevisionToken618 tests pass (6).

## Tests

- Editor targeted vitest: svg623 (5), peeps (5), lottie (30),
  videoMatting (9), accountIsolation618 (11),
  cloudRevisionToken618 (6): 66 passed.
- Services vitest from the repo root: jobAccess (now 9, including the
  new render admission case), security620 (12), asr admission: 23
  passed across 3 files.
- Characters package vitest: 84 passed across 7 files.
- After a test only type fix in the new lottie tests, a rerun of
  lottie, svg623, and peeps suites: 40 passed.
- Typecheck: apps/editor tsc --noEmit clean (run in tmux on the gate
  with a 3072 MB heap; an earlier attempt at the 384 MB lane cap ran
  out of memory, which is an environment limit, not a code error).
  packages/characters tsc --noEmit clean.
- New tests added: 4 in svg623.test.ts, 2 in peeps.test.ts, 4 in
  lottie.test.ts, 1 in services/jobAccess.test.mjs.

## Files changed

- packages/characters/src/CustomCharacterFigure.tsx
- apps/editor/src/peeps.ts
- apps/editor/src/lottie/lottieCore.ts
- services/render/server.mjs
- apps/editor/src/test/svg623.test.ts
- apps/editor/src/test/peeps.test.ts
- apps/editor/src/test/lottie.test.ts
- services/jobAccess.test.mjs

## Still owed before closing #623

- The live two account check in the editor UI against a deployed
  devstudio build of this branch (the Dec 21 pass verified the base
  behavior; this branch changes no legacy or cloud behavior, but the
  issue acceptance still names a live two account check before
  closing, and this build only lane does not deploy).
- Matte storage wiring stays on #122, not #623.
- FULL gate for this branch (auth and XSS class) before any ship.
