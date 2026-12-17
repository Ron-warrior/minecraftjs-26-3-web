# structures3 loot and block-entity findings

Scope: task 3 for trial chambers and abandoned camps. What 26.3 loot/block-entity
data exists in this repo, and which block states should be placed.

## What exists in the repo

- `app/data/loot263.json` — 1,201 **block drop tables** from the 26.3 client jar
  (`source: 26.3 official 26.3 client jar data/minecraft/loot_table`). Keys are bare
  block names (`chest`, `trial_spawner`, `vault`, `barrel`, `dispenser`,
  `decorated_pot`, `campfire`, ...). These describe what a block drops when broken,
  not container contents.
- `app/data/mc263-loot.json` — 70 **mob loot tables** (`entities/*`). No structure,
  chest, reward or vault tables.
- `app/data/mc263-block-entity-types.json` — the 26.3 block-entity type registry.
  It includes `trial_spawner`, `vault`, `chest`, `barrel`, `dispenser`,
  `decorated_pot`, `campfire`, `smoker`, `furnace`. It is only a type list; it
  carries no NBT fields.
- `tests/fixtures/263-data/data/minecraft/loot_table/` — only `entities/**` and
  `gameplay/fishing/fish.json`. There are **no** `chests/**` or structure chest
  loot tables in the fixtures.
- Template pool JSONs (trial chambers and abandoned camps) contain only pool
  elements, projections, processors and pool aliases. They contain no loot tables;
  vanilla stores chest/vault/dispenser loot and trial-spawner contents inside the
  `.nbt` template block entities, and no template `.nbt` files are vendored in this
  repo.

## What is missing

- All structure container loot tables, including:
  `chests/trial_chambers/*` (supply, corridor, intersection, reward, reward_ominous,
  ...), trial chamber dispenser contents, trial spawner spawn potentials (the
  structure JSON pool aliases only name spawner content pools such as
  `trial_chambers/spawner/melee/zombie`, `.../ranged/skeleton`, `.../breeze`),
  vault loot (`chests/trial_chambers/reward*`), and abandoned-camp chest/barrel
  loot (`chests/abandoned_camp` style tables, if any). None of these JSONs exist in
  `app/data/` or `tests/fixtures/263-data/`.
- Template `.nbt` files, so the exact chest/barrel/dispenser placements and their
  `LootTable` NBT strings are not in the repo.
- A native 26.3 worldgen channel for block-entity payloads. `FeatureWorld263` and
  the `structures26` / `structures2` passes write only flattened block states.
  `app/js/local/gen263.js` documents this explicitly ("structure chests/spawners
  and block entities ... are not exported by this engine's chunk shape") and its
  `convert()` returns `chestLoot: [], spawns: [], tileLoot: [], spawners: []`.
  The Rust structure passes only call `structures_set_state` (same for
  `structures.rs` chest/spawner helpers and `structures2.rs`). Existing mineshaft
  chests/spawners have the same limit (their contents/type are not exported).

## Captured block drop tables relevant here

From `app/data/loot263.json`:

- `trial_spawner`: `{"type":"minecraft:block","random_sequence":"minecraft:blocks/trial_spawner"}`
  — **no pools**, so in this capture it drops nothing.
- `vault`: `{"type":"minecraft:block","random_sequence":"minecraft:blocks/vault"}`
  — **no pools**, so it drops nothing.
- `chest`, `trapped_chest`, `barrel`, `dispenser`, `furnace`, `smoker`: drop
  themselves (`survives_explosion`, plus `copy_components` custom_name for some).
- `decorated_pot`: dynamic `sherds` when `cracked=true`, otherwise pot with copied
  `pot_decorations` component.
- `campfire`/`soul_campfire`: silk-touch campfire else 2 charcoal.
- `waxed_copper_bulb`, `copper_bulb`, etc.: drop themselves.

## Concrete block states to place (26.3 registry, `app/data/mc263-blocks.json`)

All values below are strings, as used by `stateWith263` / named-state table entries.
The JS helpers already created in this task (`trial_chambers263.js`,
`abandoned_camp263.js`) should keep these keys/states; the Rust helpers look them up
by named-state key.

| Named-state key | Block | Properties |
|---|---|---|
| `trial_spawner_inactive` | `trial_spawner` | `trial_spawner_state: 'inactive'`, `ominous: 'false'` |
| `vault_inactive` | `vault` | `facing: 'north'`, `ominous: 'false'`, `vault_state: 'inactive'` |
| `vault_inactive_ominous` | `vault` | `facing: 'north'`, `ominous: 'true'`, `vault_state: 'inactive'` |
| `chest` | `chest` | `facing: 'north'`, `type: 'single'`, `waterlogged: 'false'` |
| `dispenser` | `dispenser` | `facing: 'north'`, `triggered: 'false'` |
| `barrel` | `barrel` | `facing: 'up'`, `open: 'false'` (or `north` if it replaces a chest slot) |
| `decorated_pot` | `decorated_pot` | `cracked: 'false'`, `facing: 'north'`, `waterlogged: 'false'` |
| `campfire_lit` | `campfire` | `facing: 'north'`, `lit: 'true'`, `signal_fire: 'false'`, `waterlogged: 'false'` |
| bed helper | `<color>_bed` | `facing: 'north'`, `occupied: 'false'`, `part: 'foot'` and adjacent `'head'` |

Notes on properties:

- `trial_spawner` properties in 26.3: enum `trial_spawner_state` with values
  `inactive`, `waiting_for_players`, `active`, `waiting_for_reward_ejection`,
  `ejecting_reward`, `cooldown`; bool `ominous`. Default state id is the 6th variant;
  place inactive explicitly.
- `vault`: enum `facing` (`north`, `south`, `west`, `east`), bool `ominous`, enum
  `vault_state` (`inactive`, `active`, `unlocking`, `ejecting`). The stored block
  state should use `inactive`; the server runtime owns state/cool-down and the
  ominous trial key logic.
- `chest`: enum `facing`, enum `type` (`single`, `left`, `right`),
  bool `waterlogged`. Use `single` unless placing a double chest; do not place a
  `left`/`right` half without its partner.
- `dispenser`: enum `facing` includes `up`/`down`; bool `triggered`.
- `barrel`: enum `facing` includes `up`/`down`; bool `open`.
- `decorated_pot`: bool `cracked`, enum `facing`, bool `waterlogged`.
- `campfire`: enum `facing`, bool `lit`, bool `signal_fire`, bool `waterlogged`.
  Campfires are also block entities (cooking); the generator writes only the block
  state.
- Beds: enum `facing`, bool `occupied`, enum `part` (`head`, `foot`). A bed needs
  both halves (adjacent head and foot) in world coordinates. If a camp piece places
  a bed, place the foot at the chosen cell and the head at the next cell along
  `facing` (and keep both inside the piece bounding box / chunk clip).

All of these blocks have `boundingBox: "block"` except `torch` (`empty`), so they
are solid/replaceable targets in the same way as the other structure pieces. Route
every placed state through `orientState(state, orientation)` in the JS helper and
`orient_state` / `place_block` in Rust, so `facing` rotates with the piece. Keep
`trial_spawner` without facing (it has no facing property).

## Recommendation for this task

1. Place the correct blocks and states: trial spawners in chambers/atrium, one
   vault (ominous true/false) in the reward room, supply chests in the chest room,
   dispensers in dispenser/corridor rooms, camp chests/barrels in camp pieces where
   the chosen fixture element is a chest/barrel (camp pool has 15 chest, 15 barrel,
   15 special, 4 biome-specific out of 49 elements), plus campfire/beds/logs as
   described in the design.
2. Do **not** invent loot table contents. The repo has no trial-chamber/vault/camp
   chest loot tables, no trial-spawner spawn-potential data, and no chest NBT
   template data. Adding fake loot would be non-vanilla and would not match any
   fixture.
3. If/when the repo gains structure loot tables and a block-entity output path,
   wire them in `convert()` / `tileLoot` / `spawners` and attach vanilla table ids
   (e.g. `minecraft:chests/trial_chambers/reward`,
   `minecraft:chests/trial_chambers/reward_ominous`,
   `minecraft:chests/trial_chambers/supply`) plus trial-spawner spawn potentials.
   Nothing in this repo currently supplies those ids.
4. Tests for task 4 should assert the placed block states (for example
   `trial_spawner` with `trial_spawner_state=inactive`, `vault` with
   `vault_state=inactive` and `ominous` both values, `chest`, `dispenser` in a
   trial-chamber chunk; `chest`/`barrel` in a camp chunk) and should explicitly
   note that container loot is not present in the repo data rather than check
   invented loot. `loot263.json` still proves the block-level tables above
   (trial_spawner/vault empty drops, chest/barrel/dispenser drop themselves).

## Sibling notes

The JS helper files already in the tree use the keys `trial_spawner_inactive`,
`vault_inactive`, `vault_inactive_ominous`, `chest`, `dispenser`,
`decorated_pot`, `waxed_*_copper_bulb_lit`, etc. Keep those key names when the
named-state table section is built so JS and Rust agree.
