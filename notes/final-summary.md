# MCJS 26.3 structures — final notes

## Task 1: inventory (before this change)

- Vanilla 26.3 data in `tests/fixtures/263-data`: **21 structure sets, 52 structure types, 52 entries**.
- Live generator before this change: `structures263.js` covered 12 sets / 25 entries; `structures2.rs` covered 7 sets / 8 types (stronghold, ancient city, mansion, trail ruins, fortress, bastion remnant, nether fossil, end city).
- Exact missing sets/entries: **`trial_chambers` (1 entry)** and **`abandoned_camp` (18 biome variants, 18 entries)** = **19 missing entries**.
- Full table and probe output: `notes/structure263-inventory.md`; probe script: `tests/probe-structures263.mjs`.

## Task 2: implementation

- Added both sets to the existing Rust structure pipeline (`structures26_chunk`) with the JS path kept as fallback (`?structures=js`):
  - `app/js/local/vanilla26/trial_chambers263.js`, `app/js/local/vanilla26/abandoned_camp263.js`
  - `rustcore/src/structures3_trial.rs`, `rustcore/src/structures3_camp.rs` (included by `rustcore/src/structures.rs`)
  - `app/js/local/vanilla26/structures263.js`: 2 new sets appended after the existing 25 entries (existing order/RNG indices unchanged), tag/kind mapping, entry selection at the right height.
  - `tools/build-structure-tables.mjs`: named-state section, new strings/kinds, orientation rows; rebuilt `app/data/mc263-structures.bin` and `gen263.json` `structuresTablesB64`.
  - `app/js/local/vanilla26/structures2-wasm263.js`: moved `TABLE_BASE` to 24 MiB + 56 KiB so the grown structures26 table does not overlap.
  - `app/mcrs/pkg/mcjs_core.wasm` and `app/js/local/gen-bundle.js` rebuilt.
- Placement rules match fixtures: trial chambers random_spread 34/12 salt 94251327, start y uniform -40..-20, biome tag `has_structure/trial_chambers`, size 20, max distance 116, encapsulate terrain ring; abandoned camps random_spread 37/8 salt 91231127, 18 entries in fixture order, surface height start, biome tag per variant, size 2, max distance 80, beard_thin foundation.
- Layouts are deterministic procedural approximations of the 26.3 jigsaw pools (no Mojang `.nbt` templates are in the repo). Trial chambers include corridors, chambers, atrium, entrance, supply chests, dispensers, reward vault, trial spawners, copper bulb degradation rules and protected-block skipping. Camps include tents, camp pieces, trees, campfire, chest/barrel/special blocks and terrain fit.
- Triangular random_spread now uses integer floor (vanilla) in both JS and Rust.

## Task 3: blocks and loot

- Placed correct 26.3 blocks/states: `trial_spawner` (`trial_spawner_state=inactive`, `ominous=false`), `vault` (`vault_state=inactive`, `facing`, `ominous`), `chest`, `dispenser`, `decorated_pot`, copper bulbs (`lit=true, powered=false`), camp `chest`, `campfire`, beds, tent/camp/tree blocks and terrain foundation.
- Repo data has **no** trial-chamber/reward/vault/camp chest loot tables and no `.nbt` templates. `trial_spawner` and `vault` block drop tables exist but are empty. No loot tables were invented. Details: `notes/structures3-loot.md`.

## Task 4: diff tool and tests

- New `rustcore/tools/structures3-diff.mjs`: reads all 21 fixture structure sets / 52 structures and checks Rust placement against fixture rules on seeds 62, 42, 0, 263, plus Rust-vs-JS block/start parity for the new sets. Result: **5381 checks, 0 failures** (107 new-set chunks, 0 block/start diffs).
- New `tests/test-structures3-263.mjs` added to `tests/test-263-all.sh`: real-seed checks for both new sets, special blocks/states, JS fallback parity, loot-data honesty. Passes.
- Updated `tests/fixtures/263-deco-parity.json` golden hashes for the 16 chunks now overlapped by trial chambers (seed 42: 9, seed 263: 7); `test-worldgen-parity.mjs` passes 35/35.
- Updated README and docs (`docs/parity.md`, `docs/rust-core-26.3.md` + generated HTML).

## Verification results

- `bash tests/test-263-all.sh`: **all commands passed** (exit 0, reached final parity loop; no failures).
- All `rustcore/tools/*-diff.mjs` tools passed: structures3 (5381 checks), structures (489 chunks, 0 diffs), structures2 (280 checks), terrain, features, features2, convert, states, d263, carver, aquifer, surface, nether, end, mesh, physics, entity, codec, fluids, redstone.
- Focused: `test-structures3-263.mjs`, `test-structures263.mjs`, `test-structure-starts.mjs`, `test-worldgen-parity.mjs`, `probe-structures263.mjs`, `build-docs --check` all pass.
- Seed 62 real starts: trial_chambers at chunk -29,-30 (y -39, 21 pieces); abandoned_camp_old_growth_birch_forest at chunk -66,55 (5 pieces). Rust vs JS fallback: 0 block/start diffs.

## Known limits

- No Mojang `.nbt` templates, so piece geometry is procedural and not byte-identical to vanilla template blocks.
- No trial chamber/vault/camp chest loot tables in repo data, so container contents are not populated.
- Camp tree piece IDs are synthetic (`abandoned_camp/trees/<key>`) because fixture tree pools are `feature_pool_element`s.
- Real-seed tests cover one camp variant per seed (4 of 18); all 18 variants are covered by static/fixture checks and helper generation tests.
