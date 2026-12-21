# Studio #621 share review repair

Owner and project scope match registry RLS. Load only expiry metadata. Serialize rotation and project revocation under the same transaction lock. Keep guest RPCs unchanged.

## Behavior

Cloud owners see checking or unavailable until the registry read succeeds. An active link shows Disable and available expiry. Copy is available only after creation in this panel. A failed revoke leaves Disable visible. Disabling covers all unrevoked rows for this owner and project, including legacy duplicates. Creation retires other links atomically. No raw token recovery or change to hash storage.

## Verification

Installed with `npm ci --ignore-scripts --no-audit --no-fund` at repository root.

From `apps/editor` ran the following commands.

- `npm test -- src/test/shareReview` passed 26 tests in 4 files including guest token view, hydrated success and failure, and migration structure.
- `npm run typecheck` passed with no diagnostics.

## Coordinator handoff

Migration 0109_project_review_links.sql targets public after 0046. For qa adapt schema qualifiers and search_path to qa, keeping the public role in REVOKE and authenticated grants. Verify owner SELECT under RLS and authenticated execution of both RPCs. Apply before deploying the editor. Read back both functions and verify duplicate revocation, single active row after rotation and rejected old guest tokens. SQL coverage is static only. No migration applied or live testing performed. Full gate and ship remain with coordinator.
