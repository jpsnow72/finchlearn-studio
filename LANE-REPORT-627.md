Studio #627 lane report (build only, no push, no PR, no live apply)
Base: dev-polish d86dcc13add1213f7a3889c82fa93d69da901d04 (verified by git ls-remote; fresh clone, local mirror not used)

Item 1, promo debit: FIXED
- New supabase/migrations/0110_ai_generation_promo_debit.sql replaces settle_ai_generation: promo_consume_topup runs before the ai_usage insert and before the completed mark; a debit error returns outcome debit_failed and changes nothing, reservation stays reserved under the same attempt id so a same-attempt retry reconciles; promo_consume_topup is keyed by idempotency key so a retry cannot double debit. Attempt and hash binding from #620 kept, service_role only.
- services/generate/server.mjs: explicit debit_failed branch, 500 promo_debit_failed, image not returned, reservation not released; header note added.
- Tests: apps/editor/src/test/aiGenerationPromoDebit627.test.ts (4 tests).

Item 2, deleted-project review links: FIXED
- New supabase/migrations/0111_delete_project_revokes_review_links.sql adds public.delete_studio_project(text): one server-side operation, advisory lock 4 (same as 0109), revokes the project links then deletes the studio_projects row, owner-scoped, authenticated only.
- apps/editor/src/cloud.ts: deleteCloudProject now calls the RPC instead of deleting the row directly; RPC failure returns false.
- Tests: deleteProjectReviewLinks627.test.ts (4) and deleteCloudProject627.test.ts (3).

Item 3, browser translation key: FIXED (code); key rotation is a coordinator ops step
- New services/translate/ (server.mjs, meter.mjs, package.json, README.md, finch-translate.service, nginx-translate.conf): Google key only in host env GOOGLE_TRANSLATE_API_KEY, caller verified server-side via jobAccess account() Supabase JWT check, per-account monthly character meter (100k) plus batch bounds, meter charged only after provider success, fails closed 503 when unconfigured. Port 8800, nginx mount /translate on the render vhost like finch-generate.
- packages/translation/src/provider.ts: new ServerTranslationProvider and serverTranslationProvider (endpoint plus user token, no provider key); GoogleTranslateProvider marked server and tooling only; TRANSLATE_API_KEY_SECRET_EDITOR removed, replaced by TRANSLATE_SERVER_ENDPOINT_ENV (VITE_TRANSLATE_URL); NOT_CONFIGURED_MESSAGE updated.
- apps/editor/src/translation.ts: uses the server provider with VITE_TRANSLATE_URL and the Supabase session token; no VITE_ provider key anywhere in browser code (only test assertions name the old variable, pinning its absence).
- apps/editor/src/components/TranslatePanel.tsx: not-configured copy updated.
- Tests: packages/translation/src/serverProvider.test.ts (4), services/translate627.test.mjs (9). Smoke test on the gate: health returns configured false with no key, POST returns 503 translation_not_configured.
- Still owed outside a build lane: check provider-side restrictions on the previously shipped key and rotate it if it was ever in a public build; deploy the service and set VITE_TRANSLATE_URL in the editor build. Noted in services/translate/README.md.

Tests and checks
- Editor targeted (7 files): 25 passed. Full editor suite: 116 files, 706 passed.
- Translation package: 2 files, 35 passed.
- Services: translate627 9 passed; existing services suites (security620, jobAccess, budget629, egress628) 42 passed.
- Typecheck: editor and translation package clean with NODE_OPTIONS=--max-old-space-size=2048.
- No lint tooling exists in this repo (no lint scripts or eslint config found).
- Migrations 0110 and 0111 are NOT applied; coordinator applies with read-back, per repo pattern.
