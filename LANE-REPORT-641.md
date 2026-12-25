# Lane Report — Studio #641

## Summary
Wired the FinchVideo **Transcribe clip** action to the existing `finch-asr` client (`apps/editor/src/transcription.ts`) through `transcribeFilmCraftClip` (`apps/editor/src/studio-next/transcriptBridge.ts`) so speech in a selected video or audio clip becomes editable WebVTT caption cues in `nleState`.

## Branch & Base Verification
- Branch: `lane/kavi-641-transcribe`
- Base commit verified: `56e57bc` (`feat(asr): #617 port the live Gemini binding into services/asr`)
- Dependency setup: `~/repos/finchlearn-studio` had no `node_modules`; copied `node_modules` and `packages/*/dist` from sibling lane `/home/kavi/lanes/kavi-617-asr-google` (exact same base commit `56e57bc`).

## What Was Built
1. **ASR bridge helpers (`apps/editor/src/studio-next/transcriptBridge.ts`)**
   - `createFinchAsrTranscriber(config, options?)`: builds the `transcribe(asset, contentHash)` callback from `requestTranscription` (`POST /jobs`) and `pollTranscription` (`GET /jobs/:id`) in `apps/editor/src/transcription.ts`, fetching clip media bytes from `asset.remoteUrl` or `/api/media/${asset.r2Key}`.
   - `resolveClipContentHash` / `hashBytesHex`: reuses `asset.contentHash` when set, otherwise hashes clip bytes (SHA-256 via `crypto.subtle` with deterministic fallback) so caching works for locally uploaded clips too.
   - `applyTranscriptCuesToNleState(state, clip, transcript)`: converts transcript segments via `transcriptToCaptionCues`, maps source timestamps onto the clip's timeline range, replaces prior ASR cues for the same clip while preserving hand-made cues, and sorts cues by `startMs`.
2. **FinchVideo state & gating (`apps/editor/src/components/FilmCraftStudioFrame.tsx`)**
   - Gates availability on both `isStudioNextFeatureEnabled(featureFlags, FILMCRAFT_FEATURE_FLAG_KEYS.asrService)` and `asrConfigFromEnv() !== null` (with optional `asrConfig` prop for dependency injection). When either is off/null, the Transcribe action is absent.
   - Calls `transcribeFilmCraftClip`, commits cues to `nleState.captions` via `commitNle`, and updates the asset in `libraryItems` with `contentHash` and `extensions: attachTranscriptToExtension(...)` so repeat clicks on unchanged clips resolve as `"cached"`.
   - Tracks clip-scoped UI state (`idle` / `running` / `ready` / `cached` / `error`): disables button with `Transcribing...` while running, distinguishes fresh runs (`Added N caption cues from speech.`) from cached hits (`Already transcribed (N caption cues from cached transcript).`), and surfaces plain-language failure messages on service error or empty transcript.
3. **Inspector UI (`FilmCraftAdvancedEditor.tsx`, `FilmCraftAdvancedInspector.tsx`, `NlePanels.tsx`)**
   - Progressive disclosure: single plainly labeled `Transcribe clip` button in the Advanced Inspector (`Clip` and `Captions` tabs) and Simple Inspector (`Clip` and `Captions` tabs), disabled when no speech clip is selected or while running, with inline status/alert feedback next to the action.
   - No styling/layout redesign, no changes to `services/asr`, `CaptionsPanel.tsx`, or player/runtime/export code.

## Files Changed
- `apps/editor/src/studio-next/transcriptBridge.ts`
- `apps/editor/src/components/FilmCraftStudioFrame.tsx`
- `apps/editor/src/components/FilmCraftAdvancedEditor.tsx`
- `apps/editor/src/components/FilmCraftAdvancedInspector.tsx`
- `apps/editor/src/components/NlePanels.tsx`
- `apps/editor/src/test/studioNext641Transcribe.test.tsx` (new)
- `LANE-REPORT-641.md` (new)

## Verification & Tests
- `npm --workspace apps/editor run typecheck` (`tsc --noEmit -p tsconfig.json`): **passed (0 errors)**
- `npx vitest run` (9 test files, **77/77 tests passed**):
  - `apps/editor/src/test/studioNext641Transcribe.test.tsx` — 6 passed
  - `apps/editor/src/test/studioNext534.test.ts` — 3 passed
  - `apps/editor/src/test/transcription.test.ts` — 6 passed
  - `apps/editor/src/test/studioNext526.test.tsx` — 14 passed
  - `apps/editor/src/test/studioNext527.test.tsx` — 9 passed
  - `apps/editor/src/test/roughCut.test.tsx` — 16 passed
  - `apps/editor/src/test/section10LaneC.test.tsx` — 2 passed
  - `apps/editor/src/test/videoBasicPins.test.ts` — 5 passed
  - `packages/media/src/transcript.test.ts` — 16 passed

## Notes / Anything Not Done
- `lean-ctx` CLI binary was not on `$PATH` in bash (`command not found`); tests and typecheck were run directly via `npx vitest run` and `npm --workspace apps/editor run typecheck`.
- Did not push, write ready flags, or comment on GitHub #641 per lane finish instructions.
