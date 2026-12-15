# Open Peeps Full-Body Source Verification (Studio #578)

**Status:** COMPLETED — canonical Gumroad Flat Assets ("Separate Atoms") kit received, checksum-verified, and vendored into `apps/editor/public/peeps/`.

## 1. Delivery & Checksum Verification
- **Source:** Pablo Stanley's Open Peeps Gumroad listing (`https://www.openpeeps.com/`, $0+ Multicolor checkout, Dec 12, 2026).
- **License:** CC0 1.0 (`https://creativecommons.org/publicdomain/zero/1.0/`). Evidence archived at `apps/editor/public/peeps/LICENSE-EVIDENCE.md` and `apps/editor/public/peeps/licenses.json`.
- **Delivery manifest match:** Gumroad's Multicolor delivery manifest lists 4 files totaling **59,314,042 bytes**. The received files match byte-for-byte:
  - `Flat Assets.zip` — 43,935,130 bytes (`md5: a99f0d07c98a5130517338126be2e01d`)
  - `open-peeps.fig` — 7,057,755 bytes (`md5: d767df510b9bab40d6ac38c7899b865e`)
  - `open-peeps.sketch` — 5,016,231 bytes (`md5: 9c8804c013642464d0d57a9398bf6a0f`)
  - `open-peeps.studio` — 3,304,926 bytes (`md5: 2ee388da642e06f75c9053efb58e5e81`)

## 2. Vendored Inventory (`apps/editor/public/peeps/`)
Only the SVG Separate Atoms from the 6 rigging-relevant categories are vendored (filenames normalized to lowercase-hyphen, no spaces). Composed `Templates/` and `a person/` examples are **not** vendored because they are pre-composed characters, not rigging inputs.

| Category | Vendored SVGs | Notes |
|---|---|---|
| `head` | 46 | Separate head/hair components |
| `face` | 30 | Separate expression components |
| `body` | 30 | Bust/clothing + gesture-bust bodies |
| `facial-hair` | 17 | Separate facial hair components |
| `accessories` | 9 | Separate accessory components |
| `pose/standing` | 23 | 9 posture groups |
| `pose/sitting` | 11 | 7 posture groups |
| **Total** | **166** | **All SVG atoms** |

## 3. Structural Verdict & Implications for #579 / #580
- **Heads:** Separate components with a real neck registration point; expression/face swaps are native.
- **Bodies:** Every full-body pose is a **single merged compound path** with **no named layers**, no sub-groups, no separate arm/leg paths, and no pivot markers.
- **#579 Scope (REDUCED):** Posture-family segmentation is **manual vector work, not an auto-split**. #579 proceeds at reduced scope by segmenting posture families (~6 standing + ~3 sitting families + wheelchair), with clothing/ink variants riding the same segmented geometry.
- **#580 Action Coverage (24 actions):** 7 covered by existing poses, 11 approximable by rigging a neutral pose, and **6 missing** (`clap`, `thumbs-up`, `handshake` L/R, `high-five` L/R). Those 6 actions require 2–3 hand-drawn gap drawings (sized separately) and are recorded for #580 as **NOT DRAWABLE**, not failures.
