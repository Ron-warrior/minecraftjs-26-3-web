# Structures3 design — trial chambers and abandoned camps

Repo: `minecraftjs-26-3-web` at `e6c136b` (work tree in `/workspace/chats/893bf8be5ddb317f0f1c2c1f`).
Guide: read `external/context/SKILL.md` and `GUIDE.md` first.

Goal: add the two missing vanilla 26.3 structure sets — `trial_chambers` (1 entry) and
`abandoned_camp` (18 entries) — to the live structure pipeline, in Rust first with the
existing JS path kept as a fallback. Do NOT change the 12 existing sets / 25 entries
(their order and RNG indices must stay identical).

## Architecture

Extend the existing `structures263.js` + `structures.rs` pipeline (the same one used for
mineshafts, villages, temples, etc.) instead of adding a new bridge. That gives:

- live Rust placement through `structures26_chunk` (existing wasm/local/worker/server wiring),
- JS fallback through `?structures=js` and when wasm/table is missing,
- the existing start record/serialization format for diff and tests.

New files:

| File | Owner | Purpose |
|---|---|---|
| `app/js/local/vanilla26/trial_chambers263.js` | js-trial | JS trial chambers layout + paint + `NAMED_STATES` / `PIECE_NAMES` |
| `app/js/local/vanilla26/abandoned_camp263.js` | js-camp | JS abandoned camps layout + paint + `NAMED_STATES` / `PIECE_NAMES` |
| `rustcore/src/structures3_trial.rs` | rust-trial | `include!`d in `structures.rs`; Rust trial chambers (port of JS) |
| `rustcore/src/structures3_camp.rs` | rust-camp | `include!`d in `structures.rs`; Rust abandoned camps (port of JS) |
| `app/js/local/vanilla26/structures263.js` | js-integration | SETS entries, tag/kind mapping, simpleGenerate dispatch, entry selection |
| `rustcore/src/structures.rs` | rust-integration | table parser named states, kinds, generate/paint dispatch, include! |
| `tools/build-structure-tables.mjs` | table-builder | named states section, new strings/kinds, rebuild bin + gen263.json |
| `rustcore/tools/structures3-diff.mjs` | diff-tool | fixture-vs-Rust placement checks + Rust-vs-JS parity |
| `tests/test-structures3-263.mjs` | test-agent | real-seed tests; add line to `tests/test-263-all.sh` |
| `notes/structure263-inventory.md` + `tests/probe-structures263.mjs` | inventory | exact missing set/entry report on live generator |
| `notes/structures3-fixtures.md` | fixtures | fixture/pool/processor summary |
| `notes/structures3-loot.md` | loot | what 26.3 loot/block-entity data exists in repo |

Reports go under `notes/` (not `docs/*.md`, so `build-docs --check` stays clean).

## Shared contracts

### JS helper contract

Each JS helper exports:

```js
export const NAMED_STATES = {
  // key -> [blockName, props|null]   (props use real 26.3 property names/values as strings)
  'tuff_bricks': ['tuff_bricks', null],
  'trial_spawner:inactive': ['trial_spawner', { trial_spawner_state: 'inactive', ominous: 'false' }],
};
export const PIECE_NAMES = ['trial_chambers/end', ...]; // every pieceType string used
export function generateTrialChambers(opts) { ... }       // or generateAbandonedCamp(opts)
// returns { boundingBox: {minX,minY,minZ,maxX,maxY,maxZ}, pieces: [piece] }
// piece = { pieceType, orientation: 'NONE'|'NORTH'|'SOUTH'|'WEST'|'EAST', genDepth,
//           boundingBox: {minX,minY,minZ,maxX,maxY,maxZ},
//           postProcess(world, random, chunkBB) }
```

`postProcess` writes blocks through `world.setState(wx, wy, wz, state)` only when
`chunkBB.isInside(wx, wy, wz)` (or accept any chunkBB-like object with minX..maxZ fields;
use a local inside test if methods are absent). Use states from `stateWith263` /
`defaultState263` via `NAMED_STATES` (`stateWith263(block, props)` or defaultState263).
Do not write into air checks that depend on neighbour chunks beyond `world.stateAt(wx,wy,wz)`
(which returns 0 when absent). Rotation: implement `orientState(state, orientation)` in the
helper exactly like `structures263.js` (`SOUTH` mirror LEFT_RIGHT, `WEST` mirror+CW90,
`EAST` CW90, `NORTH`/NONE none) for `facing`, `axis`, `north/east/south/west`, rail shapes.
Pieces store local bounding boxes shifted to world coordinates; painting uses world
coordinates directly (simplest for both JS and Rust: iterate local coords, transform by
orientation helper `getWorldX/Y/Z` from the piece geometry, then write).

`opts` passed by `structures263.js`:

```js
{
  seed, cx, cz, startY, variant,       // seed BigInt, chunk coords, start y, camp variant name
  rng,                                 // StructureRandom, already seeded with largeFeatureSeed and
                                       // with startY already consumed for trial chambers
  biomeAtQuart(qx,qy,qz), biomeHasTag(name, tag), heightAt(x,z,mode), // mode 'surface'
}
```

`structures263.js` wraps returned pieces in objects exposing `pieceType`, `getBoundingBox()`,
`getGenDepth()`, `getOrientation()`, `boundingBox`, `orientation`, `postProcess(world, random, chunkBB)`
and puts them into a `StructurePiecesBuilder`, returning the usual start object.

### Rust helper contract (inside `structures.rs` via `include!`)

`structures.rs` provides (rust-integration):

- `unsafe fn s3_state(key: &str) -> i32` — looks up named state from appended table section,
  returns state id (0 if missing, FAIL set).
- `unsafe fn s3_str(name: &str) -> i32` — returns string table index for piece name.
- Existing private helpers usable because of `include!`: `SCALAR`, `STR_*`, `TAG_*`, `Piece`,
  `BBox`, `piece_add`, `piece_load`, `piece_store`, `start_new`, `place_block`,
  `generate_box`, `orient_state`, `JR`, `PostRng`, `height_get`, `potential`, `biome_has_tag`,
  `features::structures_*`, `terrain::biome_at_quart`, etc.
- New piece kind ids: `K_TRIAL_CHAMBERS = 200`, `K_ABANDONED_CAMP = 201` (paint dispatch checks
  `p.kind >= 200`).
- Helpers export:
  - `unsafe fn s3_trial_generate(ctx: i32, all: i32, cx: i32, cz: i32) -> i32`
  - `unsafe fn s3_trial_paint(ctx: i32, p: &Piece, clip: &BBox, rng: &mut dyn PostRng)`
  - `unsafe fn s3_camp_generate(ctx: i32, all: i32, cx: i32, cz: i32) -> i32`
  - `unsafe fn s3_camp_paint(ctx: i32, p: &Piece, clip: &BBox, rng: &mut dyn PostRng)`
  `generate` builds pies (using `JR` seeded like JS: setSeed(seed); xs=nextLong(); zs=nextLong();
  setSeed(cx*xs ^ cz*zs ^ seed) — matching `setLargeFeatureSeed`), creates all pieces and calls
  `start_new(...)`, returns start index or -1. `paint` paints one piece into `clip`. JS and Rust
  MUST consume the same RNG calls in the same order and produce byte-identical block volumes and
  starts (structures-diff / structures3-diff proves it).

### Table format addition (append after existing `nEntries` section)

```
u32 nNamedStates | (i32 nameStr, i32 stateId)*
```

`nameStr` is an index into the existing string table (added with `S(key)`). Table builder
imports `NAMED_STATES` and `PIECE_NAMES` from both JS helpers and adds all keys and states,
and appends all piece names to the string table. Oriented-state rows must also cover every
named state state id (so `orient_state` works for them). Keep existing sections byte-compatible.

Kinds appended to `KIND_IDS` (order matters):
`... existing 12 ..., 'trial_chambers' (12), 'abandoned_camp' (13)`.

New sets are APPENDED at the end of `SETS` in `structures263.js`, in this order:

1. `trial_chambers`: spacing 34, separation 12, salt 94251327, frequency 1, default, linear,
   entry `minecraft:trial_chambers` weight 1.
2. `abandoned_camp`: spacing 37, separation 8, salt 91231127, frequency 1, default, linear,
   entries in fixture structure_set order (all weight 1):
   `abandoned_camp_bamboo_jungle, abandoned_camp_birch_forest, abandoned_camp_cherry_grove,
   abandoned_camp_dappled_forest, abandoned_camp_flower_forest, abandoned_camp_forest,
   abandoned_camp_meadow, abandoned_camp_old_growth_pine_taiga, abandoned_camp_old_growth_birch_forest,
   abandoned_camp_old_growth_spruce_taiga, abandoned_camp_pale_garden, abandoned_camp_savanna,
   abandoned_camp_snowy_taiga, abandoned_camp_sparse_jungle, abandoned_camp_swamp,
   abandoned_camp_taiga, abandoned_camp_windswept_forest, abandoned_camp_wooded_badlands`
   (verify order from `tests/fixtures/263-data/data/minecraft/worldgen/structure_set/abandoned_camp.json`).

### Placement rules (from fixtures)

- `trial_chambers`: `structure/trial_chambers.json` is jigsaw: start_pool
  `minecraft:trial_chambers/chamber/end`, size 20, `max_distance_from_center` 116,
  `start_height` uniform absolute -40..-20 (inclusive), biome tag
  `#minecraft:has_structure/trial_chambers`, terrain_adaptation `encapsulate`,
  liquid_settings ignore_waterlogging. Start chunk comes from random_spread (same formula as
  `potentialChunk`). Start Y: `rng = StructureRandom; rng.setLargeFeatureSeed(seed, cx, cz);
  startY = -40 + rng.nextInt(21)` (then biome tag check at center quart
  `(cx*16+8)>>2, startY>>2, (cz*16+8)>>2` using `biomeAtQuart`; if tag fails, no start).
  Layout continues with the same `rng`.
- `abandoned_camp`: `structure/abandoned_camp_<variant>.json` jigsaw:
  start_pool `minecraft:abandoned_camp/tent/<variant>`, size 2, `max_distance_from_center` 80,
  `project_start_to_heightmap` WORLD_SURFACE_WG, `start_height` absolute 0, terrain_adaptation
  `beard_thin`, `use_expansion_hack` true, biome tag `#minecraft:has_structure/abandoned_camp_<variant>`.
  Start Y = surface height (top non-air y) at chunk center `(cx*16+8, cz*16+8)` from
  `heightAt(x,z,'surface')` (JS) / `height_get(ctx,cx,cz,0)` (Rust). Entry selection: iterate the
  18 entries in set order and choose the first whose biome tag contains
  `biomeAtQuart((cx*16+8)>>2, startY>>2, (cz*16+8)>>2)`. No rng consumed before layout (then
  `setLargeFeatureSeed(seed,cx,cz)` for layout).
- Keep existing `selectEntry` behavior for old sets unchanged (biome at quart y 16). For the two
  new sets compute the biome at the height above. `generateStart`/`simpleGenerate` must not
  double-consume RNG or reject the chosen entry.
- Existing structures (first 25 entries) keep exact same RNG index order and behavior.

## Trial chambers layout (canonical, JS first, Rust ports it)

Root: start piece `trial_chambers/end` BB 11x8x11 centered at `(cx*16+8, startY, cz*16+8)`
(so minX = centerX-5, maxX = centerX+5, same Z, minY=startY, maxY=startY+7). Orientation
`ori = rng.nextInt(4)` mapped 0 NORTH, 1 EAST, 2 SOUTH, 3 WEST.

Piece table (id, width X, height Y, depth Z):

- `trial_chambers/end` 11x8x11 (start)
- `trial_chambers/corridor` 5x5x11 (straight), `trial_chambers/corridor_corner` 11x5x11
- `trial_chambers/hallway` 5x5x11
- `trial_chambers/chamber/assembly` 15x9x15
- `trial_chambers/chamber/eruption` 15x9x15
- `trial_chambers/chamber/pedestal` 15x9x15
- `trial_chambers/chamber/slanted` 15x9x15
- `trial_chambers/atrium` 17x10x17
- `trial_chambers/entrance` 11x8x11
- `trial_chambers/reward` 11x7x11
- `trial_chambers/chest_supply` 9x6x9
- `trial_chambers/dispenser_room` 9x6x9

Algorithm (max attempts 64, pieces max 20, max distance from start center 116):

1. Place root at grid slot (0,0), door on orientation side.
2. Maintain a queue of slots `(gx, gz, dir, depth)` where `dir` is the outgoing direction
   (NORTH/EAST/SOUTH/WEST indexed 0..3 clockwise, +X east, +Z south). Initial queue element is
   the slot one step in front of root along root orientation (`gx+dx[dir], gz+dz[dir]`,
   depth 1).
3. Grid cells are 12 blocks apart (cell size 12). Slot world center:
   `gx*12 + (cx*16+8)`, `gz*12 + (cz*16+8)` (atrium/chambers may overflow into neighbouring
   cell: collision is checked with actual BB intersects; grid only guides placement).
4. While queue non-empty and pieces < 20 and attempts < 64:
   pop slot; `roll = rng.nextInt(100)`:
   - roll < 40: straight corridor/hallway: `rng.nextBoolean() ? corridor : hallway`, BB 5x5x11
     centered on slot, extends along `dir`. New piece orientation = `dir`. Next slot = one cell
     forward, same dir, depth+1.
   - roll < 55: corner: BB 11x5x11 centered on slot, piece id `trial_chambers/corridor_corner`,
     `turn = rng.nextBoolean() ? +1 : -1`, newDir=(dir+turn+4)%4; orientation = dir; next slot =
     diagonal-ish: one step forward in dir and one step in newDir from slot, dir=newDir, depth+1
     (also enqueue side slot? no).
   - roll < 72: chamber: `idx = rng.nextInt(4)` -> assembly/eruption/pedestal/slanted,
     BB 15x9x15 centered on slot (y=startY..startY+8, clamp y0=startY). orientation=dir.
     Enqueue TWO next slots: one forward (depth+1, dir) and one to the right side
     `(dir+1)%4` (depth+1, (dir+1)%4), moved one cell from slot.
   - roll < 80: entrance (if not yet placed): BB 11x8x11, orientation=dir; enqueue forward.
   - roll < 86: atrium (if not yet placed): BB 17x10x17, orientation=dir; enqueue forward and
     left and right slots.
   - roll < 92: chest_supply (if not yet placed): BB 9x6x9; enqueue forward.
   - roll < 97: dispenser_room (if not yet placed): BB 9x6x9; enqueue forward.
   - else: corridor straight (5x5x11) and enqueue forward.
   For each candidate: compute world BB (centered X/Z at slot center, Y startY..startY+h-1),
   check horizontal distance of BB corners from start center <= 116 and no intersection with
   any placed piece BB (expand candidate by 0 blocks; `BBox.intersects`). If rejected, try a
     plain straight corridor (5x5x11) at same slot; if that also fails, drop the slot and
     continue. Mark placed.
5. After BFS, ensure reward room placed: if no `trial_chambers/reward`, try 8 times to place a
   reward room (11x7x11) at a slot popped from a fallback list around the last placed piece
   using `rng.nextInt(4)` orientation; if still not, place it at start center +(36,0,0)
   (no rng).
6. Piece generation RNG is exactly the JS helper's `rng`; both JS and Rust must call
   `nextInt`/`nextBoolean` in identical order. Write code from the shared pseudocode and port
   the JS file line by line once it exists (Rust agents: if JS file not ready yet, write the
   port structure and helpers first, then wait/read the JS file and match it).

Painting (per piece, deterministic, in world coords via local transform helper):

- Shell: for each piece BB, outer shell of 1 block: corners/edges `polished_tuff`, walls
  `tuff_bricks`, floor `polished_tuff`, ceiling `tuff_bricks`; interior air (`cave_air`).
  Add chiseled_tuff every 4 blocks along walls, copper_grate windows at mid height every 5
  blocks, waxed_copper_bulb (`waxed_copper_bulb` with lit true powered false) at wall corners
  near ceiling. Apply copper bulb degradation processor per bulb with `rng.nextFloat()` in
  order: if f < 0.1 -> `waxed_oxidized_copper_bulb` (lit true powered false); else if
  f < 0.33333334 -> `waxed_weathered_copper_bulb`; else if f < 0.5 ->
  `waxed_exposed_copper_bulb`; else `waxed_copper_bulb` (all lit true, powered false).
  Processor list `trial_chambers_copper_bulb_degradation` also has `protected_blocks`
  features_cannot_replace: never overwrite `bedrock`/`chest`/`trial_spawner`/`vault` etc.;
  helper only writes into empty/shell positions it owns, and checks `world.stateAt` is
  air/water or replaceable before writing shell when needed.
- Openings: one doorway 3 high x 3 wide on each piece side that connects to a neighbour (or
  both ends for corridors) — clear to cave_air. For simplicity cut doorway at each end along
  piece orientation axis at floor level.
- Special blocks:
  - chamber pieces (assembly/eruption/pedestal/slanted/atrium): `trial_spawner` with
    `trial_spawner_state:'inactive', ominous:'false'` at BBox center x/z, y=minY+1 (floor+1).
    Atrium gets 2 spawners at center +/-3 in X.
  - `entrance`/`end`: no spawner; entrance has `dispenser` at center wall with facing toward
    inside.
  - `dispenser_room`: 2 dispensers at wall positions.
  - `chest_supply`: chests at (centerX-1, floor+1, centerZ) and (centerX+1, floor+1, centerZ),
    `chest` facing north.
  - `reward`: `vault` at center floor+1, `facing` north, `vault_state:'inactive'`,
    `ominous` = rng.nextBoolean() ? 'true' : 'false' (consume one boolean). If ominous true,
    also place a second vault? no: ONE vault with ominous true.
- Encapsulate terrain adaptation: after painting the piece shell/inside, for the 1-block ring
  OUTSIDE the piece BB on all 6 faces, for every position inside `chunkBB`: read
  `world.stateAt`; if it is air/cave_air/water/lava, set it to `deepslate` when y < 0 else
  `stone`. Do not write outside chunkBB.

## Abandoned camp layout (canonical, JS first, Rust ports it)

Variant = structure id suffix (e.g. `taiga`). Center `(cx*16+8, startY, cz*16+8)` where
`startY` is surface height. `rng = StructureRandom; rng.setLargeFeatureSeed(seed, cx, cz)`.

1. `rot = rng.nextInt(4)` (0 NORTH, 1 EAST, 2 SOUTH, 3 WEST). Direction vectors:
   N=(0,-1), E=(1,0), S=(0,1), W=(-1,0) in X/Z.
2. Tent: `tentN = rng.nextInt(10) + 1`; piece id
   `abandoned_camp/tent/<variant>/tent_<variant>_<tentN>`; BB 9x5x9 (x ±4, z ±4) at center,
   y = startY..startY+4, orientation = rot.
3. Camp: `campRoll = rng.nextInt(49)`; pick the `campRoll`-th element location from the
   fixture `abandoned_camp/camp/<variant>.json` elements order (all weights 1; read fixture to
   confirm 49). Place camp piece BB 13x3x13 offset from center by 12 blocks in direction
   `(rot+2)%4` (behind/next to tent), y = startY..startY+2, orientation = rot.
4. Trees: `treeCount = 1 + rng.nextInt(3)`; for each `i`:
   pick tree pool key from the variant map (table below), then pick an element location from
   fixture `abandoned_camp/trees/<key>.json` using `rng.nextInt(elements.length)` (elements
   may hold weights by repetition; weight support not needed because trees files are simple
   element lists — if weighted, expand by weight deterministically).
   Offsets list by i: `[ [22, 2], [-16, 20], [18, -18], [-20, -12] ]` rotated by `rot` using
   direction rotation (rotate the offset vector clockwise `rot` times: (x,z) -> (-z,x)).
   Tree piece BB 5x7x5 centered at `(centerX+ox, treeY, centerZ+oz)` where
   `treeY = heightAt(x,z,'surface')` (could be startY + variation; use heightAt). orientation = rot.
   Tree piece id = element location (e.g. `abandoned_camp/trees/oak/oak_1` or fixture names).
5. Tree pool map by camp variant:
   - taiga, old_growth_pine_taiga -> `pine`
   - old_growth_spruce_taiga, snowy_taiga -> `spruce` (snowy_taiga `spruce_on_snow`)
   - bamboo_jungle, jungle -> `jungle` (bamboo_jungle may use `bamboo` when rng boolean)
   - sparse_jungle -> `jungle`
   - birch_forest -> `birch` (or `birch_bees`)
   - old_growth_birch_forest -> `super_birch_bees`
   - cherry_grove -> `cherry` (or `cherry_bees`)
   - pale_garden -> `pale_oak`
   - savanna -> `acacia`
   - wooded_badlands -> `oak`
   - swamp -> `oak`
   - meadow, forest, flower_forest, windswept_forest, dappled_forest -> `oak` (or `fancy_oak`)
   (Any variant -> pick first existing tree pool file among the mapped candidates; see fixture
   summary for actual files in `abandoned_camp/trees/`.)
6. Terrain fit `beard_thin`: for every piece footprint column `(x,z)` within chunkBB:
   `h = heightAt(x,z,'surface')` (JS heightAt; Rust `height_get` per chunk that owns x,z, or
   simply query the 3x3 chunk height cache — centroid queries must match JS exactly: implement
   JS helper to use `heightAt(x,z,'surface')`; Rust helper calls a local height provider that
   finds chunk cx=x>>4, cz=z>>4 and calls height_get with request protocol, same values).
   If piece minY > h: fill blocks `(x, h .. piece.minY-1, z)` with biome ground filler
   (`dirt`, or `coarse_dirt` for savanna/wooded_badlands, `mud` for swamp, `snow_block` for
   snowy, default `dirt`). If piece minY < h: clear blocks above piece interior? just paint
   pieces (shell overwrites). For column `(x, piece.minY-1, z)` place ground top block:
   `grass_block` default, `podzol` taiga/old_growth taiga/pale_garden? (pale_garden grass_block),
   `snow_block` snowy_taiga, `coarse_dirt` savanna/wooded_badlands, `mud` swamp, `sand` desert-like
   none. Only write inside chunkBB and only if current state is air/water or the filler depth > 0.
7. Painting:
   - Tent: A-frame tent 9 wide (X/Z), 5 tall: floor at minY `white_wool`/variant wool or planks
     (`spruce_planks` taiga, oak default, birch birch, jungle, acacia savanna, dark_oak swamp?,
     cherry, pale_oak), roof two sloped sides of wool (variant wool: taiga spruce? use generic
     color map below), ridge poles `oak_log`/biome log, doorway 3 high at front, bed inside
     (`white_bed`/red_bed/yellow_bed/light_gray_bed) with facing, campfire? campfire is in camp
     piece.
   - Camp piece: 13x3x13 platform: logs/campfire centre (`campfire` lit true), chest at
     offset (centerX+3, minY, centerZ-2) with `chest` facing south if element location contains
     `chest`; if location name contains `tent`? no. Add barrel/crafting_table/smoker based on
     name; flowers/grass? keep simple: log seats, chest, campfire, crafting table when
     location name has `craft`.
   - Tree: trunk 1x4/1x6 log by tree type, leaves canopy 5x3x5 with corners trimmed; bees
     pool (`birch_bees`, `cherry_bees`, `fancy_oak_bees`, `super_birch_bees`) adds
     `bee_nest` in trunk at height 2.
   - Block palette is driven by biomeName/variant maps in JS helper; every block/prop used MUST
     be listed in the helper's `NAMED_STATES` and `PIECE_NAMES` (table builder picks them up).

Every piece `postProcess` must respect `chunkBB` and only write inside it; order pieces in the
array as generated so random consumption order matches Rust.

## Verification

- `node tools/build-structure-tables.mjs` regenerates `app/data/mc263-structures.bin` and the
  `structuresTablesB64` field in `app/data/gen263.json`.
- `node tools/build-rust.mjs` rebuilds wasm after Rust changes (toolchain already installed).
- `node rustcore/tools/structures-diff.mjs --quick` must stay 0 diffs (existing sets).
- `node rustcore/tools/structures3-diff.mjs` must pass (fixture placement + Rust/JS parity).
- `node tests/test-structures3-263.mjs` must pass and is added to `tests/test-263-all.sh`.
- Do not edit generated `app/js/local/gen-bundle.js` by hand; rebuild at the end with
  `node tools/build-gen-bundle.mjs` (or `node tools/build-share.mjs` if needed).
- Do not push or deploy. Do not run git reset/checkout.
