# Open Peeps Full-Body Source Verification (Studio #578)

**Status:** PARKED — canonical full-body Gumroad package not present in this environment.

## 1. OCF #2912 Inventory
- **Location inspected:** `/home/kavi/stock-graphics-corpus/openpeeps` (and `~/repos/open-course-format` worktree `lane-agy-peeps-core`).
- **Contents:** 252 composed SVG files (`peep-01.svg`–`peep-252.svg`) plus `candidates.json`.
- **Source & License:** DiceBear Open Peeps remix (`viewBox="0 0 704 704"`), CC0 1.0 (`https://creativecommons.org/publicdomain/zero/1.0/`), attributed to Pablo Stanley (`https://www.openpeeps.com/`).
- **Suitability for #579:** **Not suitable.** Bust-only compositions with flattened `<path>` elements; no full-body standing/sitting poses and no named-layer parts for the 15-bone skeleton (`packages/characters/src/skeleton.ts`).

## 2. Canonical Full-Body Source
- **Canonical URL:** `https://www.openpeeps.com/` (HTTP 200 verified Dec 13, 2026) -> email-gated Gumroad "Flat Assets" distribution (CC0 1.0).
- **Missing artifact:** Issue #578 comment 7656637461 references `~/workspace/stock-graphics/` as the Gumroad delivery location, but `/home/kavi/workspace/stock-graphics/` does not exist in this environment.
- **Result:** Full-body SVG/source files could not be acquired, inventoried, or inspected for named-layer structure. No assets were copied into `apps/editor/public/peeps/`.
