# Lane report: Studio #598 link Studio scene audio into FinchSound

Build-only Kavi lane. Branch lane/kavi-st598-finchsound-link in
~/lanes/kavi-st598-finchsound-link on squiggles-gate, based on Studio
origin/dev-polish 1e55599e4b403c98df99f7be79169df45e70c275 (fetched at
lane start; matches the claim base 1e55599e). No ship, no close from
this lane. Approved by Justin on Discord card
approval-20261217T132946-finchsound-entry-pathways-and-sa-ad1d57,
Dec 17, 2026, item 6.

## Handoff mechanism and limitation

FinchSound lives inside FinchLearn (open-course-format) as an
in-editor workbench seeded by props from an audio block or the Media
Library (SoundCraftWorkbenchHostLazy in TypeEditors.tsx). Verified in
the read-only OCF tree on the gate: FinchLearn has no URL route or
query parameter today that opens FinchSound, seeded or empty, and a
Studio scene clip carries no FinchLearn asset id (its resource is a
public URL, an R2 key, or a blob/data reference). A true seeded
cross-app handoff is therefore not currently possible from Studio
alone, and the sibling OCF issues #3122 and #3123 do not add a URL
consumer.

Smallest honest deep link implemented instead: the AudioPanel link
opens the FinchLearn app door (#/app) on the matching environment
origin in a new tab (devstudio.finchlearn.com pairs with
dev.finchlearn.com; everything else pairs with finchlearn.com),
carrying finchsound=1, source=studio, the clip name, and the audio
URL only when it is a public https URL with no credentials and no
query string. Signed URLs, blob/data references, and bare R2 keys
(which embed the owner id) never ride in the link. A future
FinchLearn route can consume the same parameters and seed the
workbench. Until then the link lands on the FinchLearn dashboard and
the panel copy says plainly that FinchSound cannot load the clip from
Studio yet. No seeded asset is faked.

Follow-up needed for true seeding: an OCF-side route that reads the
finchsound parameters and opens the workbench seeded. That is OCF
work, outside this Studio lane.

## What was built

- apps/editor/src/finchSoundLink.ts (new): pure link builder with the
  environment pairing and the safe-carry rules above, documented in
  the module header.
- apps/editor/src/components/AudioPanel.tsx: per-clip "Open in
  FinchSound" link under the clip name (target _blank, rel noopener
  noreferrer, accessible name contains the visible text plus the clip
  name), a panel-level entry when the scene has no clips, and one
  honest muted note. Role, fades, volume keyframes, silence
  tightening, ducking, and Clean Voice are untouched.
- apps/editor/src/studio.css: .finchsound-link styled like the panel
  buttons from theme tokens; accent #6ea8fe on #242836 is 6.07:1,
  past the 4.5:1 floor; 44px minimum height; visible focus outline.
- apps/editor/src/test/finchSoundLink.test.tsx (new): 6 tests covering
  environment pairing, safe-carry rules, link shape, no faked seeding,
  and AudioPanel rendering with existing controls present.

## Verification

- Targeted: finchSoundLink 6 tests plus audioEditing 8 tests, all
  passed.
- Full editor suite: 89 files, 547 tests, all passed.
- Typecheck (@finch-studio/editor tsc --noEmit): clean. No lint
  script exists in this repo.
- Build (@finch-studio/editor vite build): green.
- Live check of the built app on the gate (Playwright, local session,
  real clip added through the panel URL field) at 1440x900 and
  390x844: link present with correct href, target, rel, and
  accessible name; keyboard focusable; 184x44px; computed colors
  rgb(110, 168, 254) on rgb(36, 40, 54), 6.07:1; axe on the Audio
  panel clean at both viewports after fixing an initial
  label-content-name-mismatch on the link. Screenshots:
  ~/qa-council/runs/st598-finchsound-link/ on squiggles-gate.
- No em dashes in changed files.

## Risks and incomplete items

- The link does not open FinchSound seeded today; it opens FinchLearn
  with the intent and safe identity in the URL. True seeding needs
  the OCF-side consumer named above. This is the documented
  limitation the issue allows, not a silent gap.
- Live check used the local-session build served on the gate, not
  devstudio with a signed-in account; the ship verify pass should
  re-check on devstudio after deploy.
- No migration, exporter, player, runtime, schema, SCORM, or xAPI
  surface touched. FAST gate class.
