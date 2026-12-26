# Rust core 26.3 (`rustcore/`): what runs in Rust now

Updated 2026-12-25 (items 14 and 15). This page says what the Rust core is, how to build it,
which parts of the live game run in Rust, which parts are harness/snapshot
only, what is still JavaScript, and where the code came from.

## The crate

- Source modules in `rustcore/src/`: `lib.rs` (protocol framing, random, seed
  pipeline, 1.8 noise kernels, palette unpack, lights), `d263.rs` (26.3 density
  tree, climate grid, multi-noise biome search and `d263_fuzz`),   `aquifer.rs`,
  `surface.rs`, `carver.rs` and `terrain.rs` (the 26.3 terrain stage and its
  standalone stages), `features.rs`, `features_tpl.rs` and `features_gap*.rs`
  (the decoration stage), `structures.rs` and `structures2.rs` (structure stages), `convert.rs`
  (block-state conversion), `nether.rs`, `nether_cave.rs` and `end.rs` (live
  native 26.3 Nether/End stages), `fluids.rs`, `ticks.rs`,
  `redstone.rs`, `physics.rs`, `entity.rs`, `mesher.rs`, `light.rs`, `simd.rs`
  and `fixedmem.rs`; the ported 26.3 render core lives in `mc_render/` with
  `section_abi.rs`, `section_batch_abi.rs`, `models_abi.rs`, and the strict
  chunk-column decoder is `chunk26_abi.rs`. `mc_render/` and the section/model
  ABI follow the friend repository's `mc-render` port (GPL-3.0-only; see
  `NOTICE` and `THIRD_PARTY_NOTICES.md`).
- Build: `node tools/build-rust.mjs`. It installs rustup into `$HOME` when
  `rustc`/`cargo` are missing (minimal profile, target
  `wasm32-unknown-unknown`), then runs
  `cargo build --release --target wasm32-unknown-unknown` in `rustcore/`.
  No toolchain is committed.
- Output: `app/mcrs/pkg/mcjs_core.wasm` (1,618,848 bytes, 330 exports). The
  hand-written WAT fallback `app/mcrs/pkg/mcrs_core.wasm` is 20,212 bytes with
  50 exports. The crate is a plain `cdylib` with `extern "C"` exports and no
  `wasm-bindgen`, so the page instantiates it with a bare
  `WebAssembly.instantiate(bytes, {})`.
- Memory: `rustcore/.cargo/config.toml` sets `--initial-memory=32 MiB` (512
  pages) and `--max-memory=512 MiB`. Fixed JS arenas live in the main instance:
  d263 slots at 6.25 MiB (3 x 1.25 MiB), physics scratch from 8 MiB (about
  9.5 MB total), terrain tables from 10 MiB, feature/structure 5x5 chunk volume
  at 16 MiB (about 5.8 MB), structure tables at 24 MiB, convert tables and
  scratch from 28 MiB, and simulation scratch at 30 MiB. The layout is in
  `app/mcrs/loader.js` and the stage bridges.
- Codec memory: Rust `codec_*` uses the Rust allocator, whose heap starts near
  3.5 MiB. Calling it on the main instance overwrites the fixed arenas (a
  sentinel test showed 3,300,280 changed bytes starting at the 6.25 MiB d263
  arena). `app/js/world/codec-wasm263.js` therefore instantiates a second copy
  of the same wasm with its own memory for codec calls. A sentinel check on the
  main instance after codec use showed 0 changed bytes and no memory growth.

## Loader fallback

`app/mcrs/loader.js` tries, in order:

1. inlined bytes (`globalThis.__MCRS_WASM_BYTES__`, put there by
   `tools/build-share.mjs` and `tools/build-gen-bundle.mjs`; the share build
   also sets `window.__MCRS_WASM_B64`),
2. `mcrs/pkg/mcjs_core.wasm` (Rust),
3. `mcrs/pkg/mcrs_core.wasm` (WAT),
4. the pure-JS twin in `app/mcrs/loader.js`.

Any failure at steps 1-3 (`version`, `selftest` mask, memory size, a throw)
falls through to the next step, so a broken Rust build cannot stop a world
from loading; it only makes it slower. `mcrsSync()` returns the JS twin until
the async `loadMcrs()` resolves. `genStats().wasm` reports which core came up
(`core`), and `mcrsLoadError()` reports why a step was skipped. The WAT core
has none of the newer stage exports; with the WAT core those stages stay on
their JS paths.

## Live Rust paths

### World generation

- `d263_*` — the numeric core of the terrain stage: compiled flat density op
  array evaluation per chunk volume, the six climate roots on the 4x4x4 biome
  grid, the multi-noise biome parameter search, and the biome fiddle
  (`d263_fuzz`).
- `aquifer26_*`, `surface26_*`, `carver26_*` — the staged 26.3 terrain path.
  `app/js/local/vanilla26/terrain-wasm263.js` sets up all three on the same
  terrain tables and runs density -> climate/biome -> aquifer -> surface
  material rules -> carver per overworld chunk. The monolithic `terrain26_*`
  stage stays as the fallback when staged setup fails. Flags:
  `?terrain=js`, `?carve=js`, `?aquifer=js`, `?surface=js` all select the JS
  terrain stages (`gen263CarvePath()` in `server.js`, `useJsStages` in
  `generator263.js`). Stats: `genStats().wasm.aquifer`, `.surface`, `.carver`
  are `{chunks, rust, js, fallback, ms, error}` objects; under a JS flag the
  JS count rises, while `wasm.terrain` reports false with
  `terrainError: "js path selected"`.
- `features26_*` — the decoration stage. The table from
  `tools/build-feature-tables.mjs` covers all 373 placed entries; all 373 are
  supported in Rust (0 JS-only), including the 16 template/fossil entries in
  `features_tpl.rs` (28 real `.nbt` templates and 20 orientation rows). The
  bridge `features-wasm263.js` keeps the JS driver walking placed features in
  order and runs each supported feature in Rust on a shared 5x5 chunk volume
  (lazy slots, miss mask, dirty-slot copy-back, up to 40 retries) and forwards
  Rust block-entity records through `features26_record_count`/
  `features26_records_ptr`. `?features=js` forces the JS path; a failed Rust
  call falls back per feature.
- `structures26_*` — all 14 structure sets / 44 entries in `structures263.js`
  (mineshafts, buried treasure, pyramids, temples, igloos, swamp huts, ocean
  monuments, ocean ruins, shipwrecks, ruined portals, outposts, villages,
  trial chambers and abandoned camps with 18 biome variants).
  `structures-wasm263.js` runs starts, piece lists, boxes, fence shapes and
  terrain fit check in Rust on the same 5x5 volume; `?structures=js` forces JS
  and a failed call falls back per chunk. Item 10 (2026-12-20) moved the Rust
  table back to the 14 structures26 sets (44 entries); the 7 structures2-owned
  sets are trimmed at load in `gen263.js` (`sanitizeStructureTables263`).
  Template-backed structures (trial chambers, abandoned camps, villages,
  outposts, ancient cities, trail ruins, bastion, ocean ruins, shipwrecks,
  ruined portals, woodland mansion, end city and the other template families)
  are now painted from the real 26.3 `.nbt` templates (1,511 templates, 245
  pools, 40 processor lists, 52 structure defs, 21 sets) by
  `templates-pass263.js`: full jigsaw assembly, mirror/rotation across all
  35,723 states, template air placed, processor lists with vanilla positional
  RNG, real non-jigsaw layouts, biome/dimension gates from the 26.3 structure
  JSONs, terrain matching, real Beardifier terrain adaptation (item 11), and
  template block entity / chest / spawner / entity records on chunks. Container loot
  rolls from 137 real 26.3 tables in `app/data/mc263-structure-loot.json` (the
  hand-coded chest pool is gone); decorated pots with `LootTable` roll their
  real `pots/trial_chambers/*` table into the single-slot `chestLoot` map,
  and `structureBlockEntities` entries clear on block clear. The Rust
  template painter
  (`rustcore/src/templates.rs`, `structure-templates-paint.bin` 1,507,116
  bytes) handles processor-free rigid template blocks; every JS fallback is
  counted and listed in `templateInfo`/stats, and
  `tests/test-template-rust263.mjs` checks Rust vs JS block parity (4,553
  checks). Item 11 adds the `minecraft:beardifier` density op to `d263.rs`
  (vanilla `beard_thin`/`beard_box`/`bury`/`encapsulate` and junction
  formulas) with the `d263_beardifier_set` FFI export;
  `terrain-wasm263.js` and `density-wasm263.js` pass the per-chunk pieces and
  junctions from `beardifier263.js`, and `tests/test-rust-beardifier263.mjs`
  checks Rust vs JS parity (61 checks, including the monolithic `terrain()`
  path). The same release ports the real 26.3
  `SculkSpreader`/`SculkBlock`/`SculkVeinBlock` behaviour for `sculk_patch`
  to Rust (`rustcore/src/features_gap_g2.rs`) and JS
  (`app/js/local/vanilla26/sculk-patch263.js`), fixes `scattered_ore` to the
  real `ScatteredOreFeature` offsets/`RuleTest`/`isAir()` adjacency with
  `cave_air`/`void_air` in `features.rs` and JS, and uses the aquifer global
  fluid picker `y < Math.min(-54, sea_level)` in `aquifer.rs` and
  `aquifer263.js`. Item 13 adds the exact 26.3 `OceanMonumentPieces`
  generator in `app/js/local/vanilla26/ocean-monument263.js`, including the
  real 29-block `required_ocean_monument_surrounding` gate and center-height
  sampling: the Rust structures facade delegates monument starts, painting
  and entity records to that shared JS generator
  (`structures-wasm263.js`, `rustcore/src/structures.rs`), and the
  deterministic shell stays only as the exception fallback. Measured seed-42
  delegation: 9 `placeStructureStep` calls in a 3x3 decorated region; the 5x5
  native window paints identical 13,774 blocks in 12,450 ms auto vs 11,518 ms
  JS (+932 ms, +8.1%), and one decorated chunk takes 6,889 ms vs 5,726 ms
  (+1,164 ms, +20.3%). Item 14 removes the 150-entry / 8 ms waterlogging cap
  (deferred cells remain only behind the opt-in overload safety net). All 373
  placed entries now run in the Rust kernel (`mc263-features.bin` 373/373
  supported); `rustcore/src/features_tpl.rs` implements exact 26.3
  `TemplateFeature`/`FossilFeature` for the 16 template/fossil entries, with
  the exact JS path as fallback. Rust piglin barter now
  carries NBT through `EV_SPAWN_DROP` fields 8-11 (`kind`, enchant id, level,
  key): enchanted books decode to `StoredEnchantments` and iron boots to
  `ench` for soul speed 1..maxLevel, matching the JS roll. Gap-1 loot/spawn
  details are fixed in the shared structure-loot path (full 26.3
  `EnchantmentHelper`, fractional `set_damage`, exact `LootTable.fill`
  shuffle/split, `LootPool` condition filtering and single-entry no-RNG
  draws, real exploration-map allocation and target `MapItemSavedData`
  decorations through the `ChunkGenerator.findNearestMapStructure` locator,
  and `NaturalSpawner.spawnCategoryForPosition` group placement). Remaining
  limit: tag numeric ids are not stored because the 26.3
  client jar has no numeric tag-id report (`registries.json`) and
  `TagNetworkSerialization` keys tags by resource location while its numeric
  lists are registry entry ids; resource-name tags with resolved member lists
  are the closest real alternative. Other-entity physics/interpolation and
  display base NBT/silence also use the real 26.3 behaviour on the JS side.
- `structures2_*` — modern 26.3 structures: stronghold, ancient city, woodland
  mansion, trail ruins, nether fortress/bastion/fossil and end city. Used by
  the overworld generator and by the live native Nether/End generators
  (`nether-end-wasm263.js`) through `structures2-wasm263.js`, with native-height
  and native-biome providers; `?structures2=js` keeps the legacy path without
  these placements (native Nether/End terrain still runs, with the legacy
  Nether fortress fallback and End overlays). Item 11 adds
  `structures2_ring_positions` (wrapped in `loader.js` as
  `structures2.ringPositions`) so `templates-pass263.js` can include
  concentric-ring stronghold starts in the Beardifier (`bury`, non-pool
  `groundLevelDelta` 0 pieces); the Nether/End bridge sets and clears the
  shared d263 Beardifier around each chunk call and uses a base raw Nether
  cache without beardifier for structure heights.
- `nether26_*`, `end26_*` — live native 26.3 Nether/End stages through the
  same worker/wasm pool as the Overworld (the Nether chunk call runs the 26.3
  nether cave carver; the `nether_cave26_*` loader wrapper remains available
  for direct calls). The bridge
  `app/js/local/vanilla26/nether-end-wasm263.js` compiles the fixture density
  roots (Nether: final density + temperature/vegetation + material noises;
  End: `minecraft:end/base_3d_noise`; the End stage computes exact vanilla
  outer islands and biomes natively from the seed), uploads the d263 tables
  and seed/state
  tables in the free core memory between the convert scratch and the sim
  scratch (Nether 28.5625..28.9375 MiB, End 29.0625..29.4375 MiB), and calls
  `nether26_chunk` (which runs `minecraft:nether_cave`) or `end26_chunk` per
  chunk. Loader wrappers are `api.nether26`
  (`setup`/`chunk`/`caveChunk`/`version`) and `api.end26`
  (`setup`/`chunk`/`version`). Both dimensions use their real 26.3 dimension
  height (dimension_type height 256, min_y 0 = y 0..255, sections 4..19 of the
  24-section engine layout). The Nether native stage fills its logical height
  128 (y 0..127, sections 4..11); the End native stage fills the full 256
  height (y 0..255, sections 4..19) with exact vanilla 26.3 outer islands
  (`EndIslandFunction` / `SimplexNoise` from
  `LegacyRandomSource(seed).consumeCount(17292)`) and exact `TheEndBiomeSource`
  selection (erosion `end/islands` at chunk-center samples, thresholds 0.25 /
  -0.0625 / -0.21875). structures2/overlays still build above the terrain
  (End cities reach y 177). They carry native 26.3 flattened states in
  `sections263`, legacy 1.8 cells in `sections` for gameplay, and the native
  4x4x4 biome grids returned by the Rust stages (used by `structures2` and
  exposed on the generator as `nativeBiomes`/`nativeBiomeCells`; the wire
  still sends the legacy biome columns).
  `structures2` runs on top (nether fortress/bastion/fossil, end city), and
  the End overlays (10 obsidian pillars, bedrock exit fountain with end
  portal, obsidian entry platform at x=100,y=48) and the Nether legacy fortress
  fallback (when structures2 is off or fails) are kept and write native 26.3
  states. `?nether=js` and `?end=js` select the legacy JS generators
  `nethergen.js`/`endergen.js`. Stats: `genStats().nether` and
  `genStats().end` are counted from the real worker/sync chunk path per
  dimension (legacy 1.8 worlds count their Nether/End chunks as JS with
  `path: 'js'`). `genStats().nether` is `{chunks, rust, js, path, error,
  logicalHeight: 128, terrainHeight: 128, fillHeight: 128}`;
  `genStats().end` is `{chunks, rust, js, path, error, terrainHeight: 256,
  fillHeight: 256, version: 2, vanillaBiomes: true, vanillaOuterIslands: true}`
  on the native 26.3 path (legacy values are reported under `?end=js`).
  `wasm.nether`/`wasm.end` become true when the native stage ran.
- `convert26_*` — the block-state conversion stage. `convert-wasm263.js` maps
  35,723 26.3 state ids to 1.8 block ids and maps 67 biome ids, using fixed
  memory from 28 MiB; `gen263.js` falls back per chunk. `?convert=js` forces
  JS, sets `wasm.convert: false`, and reports `convertError: "js path selected"`.
- `surface26_top_material` is called from the staged carver pass in
  `terrain-wasm263.js` (surface rules under cells carved after material rules).

### Simulation

- `fluids26_*` — the fluid decision kernel: ten 1.8 states in, up to five
  ordered flow/contact actions out (water/lava spread, falling columns,
  cobblestone/obsidian contact). `server.js` still owns block writes, drops,
  sounds and queues. `?fluids=js` forces JS; `genStats().wasm.fluids` is false
  with `fluidsError: "js path selected"`.
- `ticks26_*` — insertion-ordered block-tick queues. `SimQueue` in `server.js`
  keeps the JS `Map` mirror for save format and iteration while mirroring
  every mutation into Rust; due selection for fluids runs through the Rust
  queue.
- `redstone26_*` — pure kernels over a 5x5x5 box plus auxiliary bytes: wire
  power, torches, repeaters, comparators, observers, rails, doors and the
  piston planner. `sim-wasm263.js` copies the box at 30 MiB and calls them.
  `?redstone=js` forces JS; `genStats().wasm.redstone` is false with
  `redstoneError: "js path selected"`.
- `mesher26_*`/`mesher18_*` and `light_compute`/`lights_compute24` — the
  section mesher and light flood fill. `engine-wasm263.js` / mesh worker call
  these for the live client; `?mesh=js` selects the JS mesher. Stats:
  `genStats().wasm.meshStats` and `.lightStats` (and `wasm.mesh`/`.light`
  booleans with errors).
- `physics_*` — live player tick via `WasmPhysics263` in
  `engine-wasm263.js` (`physics_setup`, `physics_world_setup`,
  `physics_player_set_state/tick/get_state`) plus three pure helpers wired
  into live call sites: `physics_bubble_motion_y` (`bubbleMotionY` in
  `physics.js`), `physics_placement_intersects` (`placementIntersects` in
  `placement-collision.js`) and `physics_detach_removed`
  (`detachRemovedEntities` in `riding-lifecycle.js`). `?physics=js` sets
  `ok=false`, `error="physics=js"` and sends every call to JS. Stats in
  `genStats().wasm.physicsStats`: `ticks`, `rust`, `fallback`, `worldSyncs`,
  plus `bubbleCalls/bubbleRust/bubbleFallback`,
  `placementCalls/placementRust/placementFallback`,
  `detachCalls/detachRust/detachFallback`. `ticks = rust + fallback`; a forced
  JS tick increments `fallback` and each helper's fallback counter.
- `entity_*` — live generic entity ticks through
  `app/js/local/vanilla26/entity-wasm263.js` (loader wrapper `api.entity`):
  `entity_mobs_tick` (generic land mobs), `entity_mobs_hurt`,
  `entity_items_tick` (drops/pickups) and `entity_projectiles_tick` (arrows,
  snowballs, eggs, pearls, potions, rockets). The bridge fills a dense
  32x48x32 world grid anchored at the player's chunk and the adjacent -X/-Z
  chunk (x0/z0 = playerChunk*16 - 16, y from playerY-16 to playerY+31) and
  uses scratch memory just above the sim bridge end (33,038,336 bytes, about
  258 KiB up to ~33.30 MiB, inside the initial 32 MiB core; no memory growth
  in normal play). Only entities inside `bridge.covers()` and in the supported
  subset use Rust; everything else takes the JavaScript fallback. `?mobs=js`,
  `?items=js` and `?proj=js` (or the server override fields `mobsPathOverride`,
  `itemsPathOverride`, `projPathOverride`) force the JS path. Stats:
  `genStats().wasm.entity` (bool),
  `genStats().wasm.entityError` (`'js path selected'` only when all three are
  forced js), `genStats().wasm.entityStats` with `{mobs, items, proj}` each
  `{calls, rust, js, fallback, entities, events}`, and top-level
  `genStats().entity` -> `{path, mobs, items, proj}`. Live limits: the mob
  kernel covers the 18 generic land mob types and only runs when every mob in
  the tick is eligible and covered (no active effects, riding/jockey, leash,
  baby/love/breeding, charged creeper, tamed wolf, nearby tame cat, hard-mode
  door battering, or named unpersisted mob); otherwise the whole JS tick runs.
  The kernel excludes endermen, ghasts, witches, guardians, fish, dragon,
  wither, villager trading, riding, breeding, fishing rods, eyes of ender and
  natural spawn scans. When the kernel removes a mob, the JS clean-up uses a
  sun-burn/burn heuristic to choose loot `kill()` versus plain `remove()`; a
  generic melee death that the kernel removes directly uses `remove()`.
  Live `Mobs.hurt` stays JS and rows are rebuilt from
  live mob state each tick; live player damage from kernel melee events goes
  through the normal JS `damage()` path (armour, blocking, hurt cooldown,
  totem, death). Item drops run one batch per tick with the JS pickup merge
  logic around the kernel event. Projectiles run one row per call through
  `entity_projectiles_tick`: potions, pearls, rockets, arrows and snow/eggs
  are routed when covered, but stuck or non-plain (tipped/spectral) arrows,
  snowballs/eggs while live mobs exist (mob-collision order), and out-of-grid
  entities fall back to the JS tick. Arrow player/mob/LAN hit checks stay in
  JS after the kernel moves/sticks the arrow; the `entity_mobs_hurt` wrapper
  exists in the loader/bridge but live mob hurt is not routed through it.
  Loot tables, sounds, packets, inventory merge/pickup and creative gating
  stay in JS around the kernel events. A Rust call failure increments
  `calls`/`fallback` once (the bridge owns the count), and the remaining
  projectiles of that map finish on the JS tick so none stay unticked.
- `codec_*` — NBT and chunk save/load in a dedicated second wasm instance
  (`app/js/world/codec-wasm263.js`), called from `app/js/world/nbt.js`
  (`writeNbt`/`readNbt`) and `app/js/world/anvil.js`
  (`writeRegion`/`readRegion`). The Rust output is byte-identical to the JS
  codec and the main wasm instance is untouched. `?codec=js` (or
  `globalThis.__mcCodecPath === 'js'`) disables both NBT and chunk Rust paths.
  Native 26.3 chunks (`stateFormat === 'mc263'`, `sections263`, or `secs263`)
  fall back to JS chunk encode because their light tables differ from the
  legacy save tables, and save `sections263` plus matching `minY`/`height` in
  `Freebuff`. Reload restores `sections263` through the 26.3 codec path (Rust
  CDEC v2 decode, or JS decode with `?codec=js`); old legacy-cell saves still
  decode through the legacy path. Stats: `genStats().wasm.codec` ->
  `{ok, forced, ready, error, errors, lastError, nbt:{rust,js,fallback},
  chunk:{rust,js,fallback}}`, with aggregate `rust/js/fallback` totals, plus
  `codecError`. `fallback` counts JS calls where Rust was wanted but
  unavailable/failed; a forced `?codec=js` call counts as `js`, not `fallback`.

### 26.3 assets, chunk decoding and terrain batching

- `app/assets/` holds the official 26.3 resource files extracted by
  `tools/import-assets263.mjs` (manifest `app/assets/asset-manifest.json`:
  4,195 textures, 4,192 models, 1,286 blockstates, 1,658 items, 2,042
  recipes, 4,961 ogg sounds, 146 gzip language files, 11 touch icons; 224,370,319
  bytes on disk). `app/mc-boot.js` probes and loads this local folder first
  (`FolderSource` in `app/js/asset-source.js`) and only falls back to the
  Mojang CDN when the bundle is missing. Language files are fetched lazily,
  gunzipped with pako on demand; sounds stay loose `.ogg` and load on demand.
- `chunk26_abi.rs` (`k_chunk26_decode_into`) is a strict, allocation-free
  26.3 paletted chunk-column decoder wired through
  `app/js/protocol/chunk-wasm263.js` into `parseChunkColumn`,
  `parseChunkColumnValidated` and `Chunk263.decodeColumn`. It uses its own
  wasm instance (like `codec-wasm263.js`) so allocations never touch the main
  arenas. `?chunk=js` or `MC_CHUNK_WASM=false` forces the JS decoder.
  `tests/test-chunk-wasm263.mjs`: 213 checks passed; measured 0.142 ms per
  column (Rust) vs 0.429 ms (JS) in that test run.
- `mc_render/section_batch.rs` + `section_batch_abi.rs` back terrain draw
  batching. `app/js/render/section-batches.js` keeps section source bytes and
  groups visible dirty buckets (3x3x3 sections, same layer and LOD); the mesh
  worker (`mesh-service.js`, `MeshPool`) runs `k_section_batch_build` on one
  worker and the renderer (`acceptBatch`/`failBatch`) uploads indexed batch
  meshes and draws them with `batchModelMatrix`. Uncovered or in-flight
  buckets keep the per-section draw path; translucent terrain is never merged;
  a worker without the batcher disables batching; `?batch=off` or
  `MC_SECTION_BATCH=false` opts out. `tests/test-section-batch263.mjs`: 77
  checks passed on a real 26.3 stone/glass/water/grass scene.

## Harness/snapshot-only modules (not live)

`nether26_*` and `end26_*` are no longer in this group: they are live (see
"Live Rust paths" above) and `nether-diff.mjs`/`end-diff.mjs` now verify the
live stages (420 chunks / 5 seeds each, deterministic, snapshots match; the
End harness also diffs every block and biome bit-for-bit against the pure-JS
reference `end-ref263.js` with 0 differences). The live Nether stage runs the same nether cave
carver inside `nether26_chunk`; the `nether_cave26_*` loader wrapper remains
available for direct calls. The modules below remain harness/snapshot-only.

- `entity_*` is no longer in this group: it is live (see "Live Rust paths"
  above) and `entity-diff.mjs` still compares 367 scenarios x 5000 ticks =
  1,835,000 scenario ticks / 13,085,000 entity ticks over 18 mob types with 0
  mismatches. The live path uses the same kernel on the generic subset; the
  excluded special mobs and effects keep the JS path.
- Physics boat exports (`physics_boat_init/tick/set_server`) are verified by
  `physics-diff.mjs` but stay JS: live `BoatController` collides through
  `world.entityCollider` with other entities, moving pistons and the world
  border, while the Rust boat kernel reads only the block grid. Live boat
  physics would not be bit-identical, so `app/js/game/vehicle.js` stays JS.

## What is still JavaScript

- JS fallback generators for Nether and End (`nethergen.js`, `endergen.js`,
  selected with `?nether=js` / `?end=js`) and the legacy Nether fortress
  overlay used when `structures2` is off or fails.
- Gameplay, inventory, mobs, drops and interactions still store legacy 1.8
  block cells and item damage values internally. `app/js/world/ids263.js`
  maps every legacy block cell to a real 26.3 block state (via
  `lib/blocktable263.js` + `stateWith263`), maps all 475 legacy items and
  metadata variants to real 26.3 item names/ids/defaults, and maps legacy mob
  ids to 26.3 entity type names/ids. Live server item naming/saves
  (`itemNameOf`/`itemIdOf`/`entityName`) use it and are damage-aware, so
  metadata variants (wool colour, planks type, potion damage) round-trip
  through `itemTag`/`itemFromTag`; `app/js/world/inventory263.js`
  adds 26.3 component views over live stacks (server helpers `stack263Of`,
  `normalizeItem263`, `inventory263`). Live stacks normalize when they enter
  the inventory or a drop (spawnDrop, addToPlayer, pickup, `/give`, item NBT
  load), which adds `name263`/`id263` beside the legacy fields; wire and save
  shapes stay legacy. `app/js/local/vanilla26/gameplay263.js`
  reads/writes native 26.3 block states (server helpers `state263At`,
  `block263At`, `setState263At`), and `app/js/local/vanilla26/entities-live263.js`
  supplies 26.3 entity type names for live mobs and projectiles. Inventory
  slots are not yet stored natively; the helpers expose the 26.3 view. 26.3-only
  blocks/properties still map to legacy stand-ins where the 1.8 simulation has
  no equivalent. `tools/check-registry263.mjs` checks registry consistency
  across blocks, items, entities and the mapping tables, including that
  `mossy_deepslate_bricks` (absent from the 26.3 registry) is never emitted.
  The singleplayer module reaches the id/inventory helpers through
  `app/js/modules/shared.js`; `publish.js`, the `runtime.js` facade and the
  generated gen-bundle facade publish the same names. `initSimCore` loads the
  26.3 tables before `loadSaved` so the browser has them on the first save or
  inventory write.
- 1.8 worlds keep the 1.8 generator and y 0..255; 26.3 worlds use y -64..319
  for the Overworld and their real 26.3 dimension height 256 / min_y 0
  (y 0..255, sections 4..19) for Nether and End. The Nether native stage
  fills its logical height 128 (y 0..127, sections 4..11); the End native
  stage fills the full 256 height (y 0..255, sections 4..19) with exact
  vanilla outer islands and biomes. structures2/overlays write above the
  terrain (End cities to y 177).
- Live biome colour/effect selection uses the legacy biome table.
- Live saves keep legacy 24-section cell form and a `Freebuff` palette inside
  base64 `level.dat` + region `.mca` in the IndexedDB JSON save; native 26.3
  chunks (Overworld, Nether and End) also save `sections263` plus matching
  `minY`/`height` in `Freebuff` and restore it on reload. Old saves still load
  through the legacy path, and `?codec=js` / `?convert=js` remain supported
  fallbacks.
- Client renderer, browser writer, UI and the JS fallback paths
  (`?terrain=js`, `?carve=js`, `?aquifer=js`, `?surface=js`, `?features=js`,
  `?structures=js`, `?structures2=js`, `?convert=js`, `?fluids=js`,
  `?redstone=js`, `?mesh=js`, `?physics=js`, `?codec=js`, `?mobs=js`,
  `?items=js`, `?proj=js`), and the special mob/entity paths outside the Rust
  entity subset.
- The WAT core and pure-JS twin remain load fallbacks.

## Flags and stats

URL flags parsed by `server.js`/`engine-wasm263.js`/`codec-wasm263.js`:
`?terrain=js`, `?carve=js`, `?aquifer=js`, `?surface=js`, `?features=js`,
`?structures=js`, `?structures2=js`, `?convert=js`, `?fluids=js`,
`?redstone=js`, `?mesh=js`, `?physics=js`, `?codec=js`, `?mobs=js`,
`?items=js`, `?proj=js`, `?nether=js`, `?end=js`, plus `?genw=N`, `?gent=N`
and `?genbench=2,4,8`.

`genStats().wasm` reports the worker's `impl/core` and per-stage flags/errors
(`density`, `terrain`, `features`, `structures`, `structures2`, `convert`,
`fluids`, `redstone`, `mesh`, `light`, `physics`, `entity`, `nether`, `end`),
plus `meshStats`, `lightStats`, `physicsStats`, `entityStats` (`{mobs, items,
proj}` each `{calls, rust, js, fallback, entities, events}`), the
`aquifer`/`surface`/`carver` objects, and the `codec` stats object (its `ok` field is the codec flag;
`codecError` is at the top level). `genStats().nether` and `genStats().end`
report real per-dimension counts `{chunks, rust, js, path, error}` from the
worker/sync chunk path that actually generated each chunk (no fake numbers;
legacy 1.8 worlds count as JS with `path: 'js'`); the Nether stats also carry
`logicalHeight/terrainHeight/fillHeight: 128`, and the native End stats carry
`terrainHeight/fillHeight: 256, version: 2, vanillaBiomes: true,
vanillaOuterIslands: true`. Forcing the JS generator with
`?nether=js`/`?end=js` raises that dimension's `js` count (and reports the
legacy End values), and `wasm.nether`/`wasm.end` only become true after the
native stage ran.
`genStats().structures2` reports `{chunks, placed, blocks, starts}` plus
`nether` and `end` sub-objects from the per-chunk stats; for seed 62 after
`723008a` the measured count is `{chunks:81, placed:6, blocks:955, starts:1}`.

## Harness coverage

Run the harnesses in `rustcore/tools/` directly (`node rustcore/tools/<name>.mjs`);
`tests/test-263-all.sh` runs the main gates. Current verified results:

| Harness | Coverage / result |
|---|---|
| `d263-diff.mjs` | exits 0; selftest, density, climate grid, biome search and fuzz hashes emitted for the Rust core |
| `terrain-diff.mjs` | 59 chunks compared, 0 blocks differ, 0 biomes differ |
| `aquifer-diff.mjs` | 420 chunks / 5 seeds / 41 biomes, 0 blocks differ |
| `carver-diff.mjs` | 420 chunks / 5 seeds / 41 biomes, 0 blocks differ (506,515 carved blocks) |
| `surface-diff.mjs` | 420 chunks / 5 seeds, 0 block diffs, 13,440 `topMaterial` samples, 0 diffs |
| `staged-diff.mjs` | 420 chunks / 5 seeds, 0 blocks differ, 0 biomes differ |
| `features-diff.mjs` | 399 chunks compared, 0 blocks differ, 0 biomes differ |
| `features2-diff.mjs` | 399 chunks against the jar-derived vanilla result, 0 blocks differ, 0 biomes differ |
| `structures-diff.mjs` | 489 chunks compared, 0 blocks differ, 0 starts differ |
| `structures2-diff.mjs` | 280 start-list/determinism checks, 0 failures |
| `structures3-diff.mjs` | all 21 fixture sets / 52 types covered; trial-chamber and abandoned-camp fixture placement rules and Rust-vs-JS block/start parity on seeds 62, 42, 0, 263, 0 diffs |
| `convert-diff.mjs` | 419 chunks compared, 0 blocks differ, 0 biomes differ |
| `states-diff.mjs` | 35,723 states decode/encode 0 failures; 303 chunks / 11,407,360 cells, 0 Rust/JS diffs |
| `fluids-diff.mjs` | 2,200 scenarios / 199,070 fluid ticks per path, 0 mismatches |
| `redstone-diff.mjs` | 2,100 scenarios / 30,000 ticks per path, 0 mismatches |
| `physics-diff.mjs` | 4,032 scenarios / 44,252 steps, 0 mismatches (includes boat exports) |
| `codec-diff.mjs` | 8 NBT cases + 352 chunks (342 generated + 10 edge), 0 mismatches |
| `entity-diff.mjs` | 367 scenarios x 5000 ticks, 13,085,000 entity ticks, 18 mob types, 0 mismatches |
| `nether-diff.mjs` | 420 chunks / 5 seeds, deterministic, 0 diffs, snapshot match (live stage) |
| `end-diff.mjs` | 420 chunks / 5 seeds, height 256, deterministic, 0 Rust-vs-JS reference block/biome diffs, snapshot match (live vanilla 26.3 stage) |
| `mesh-diff.mjs` | 0 vertex/quad/visibility/light diffs; 87 light chunks; 1.8 mesher 1,669 real + 5,476 sweep sections, 0 diffs |

The harnesses above ran against the checked-in `app/mcrs/pkg/mcjs_core.wasm`
(1,618,848 bytes, 330 exports). The numbers above are harness comparison
counts, not live world counts. Item 15 adds `mesher26_set_fancy` and fast-leaf
culling/visibility so the Fuzzy Leaves option uses the Rust mesher; water
cauldrons use biome water tint (JS tint kind 12 / mesher tint kind 5).

## Terrain sharing across the pool

A decoration reads the 5x5 terrain around its chunk, so the old pool rebuilt
the same terrain chunk about 3.5 times. Now:

- a worker reports the terrain it builds, as a copy taken **before** the
  feature pass writes into it (`_drainBuilt()`),
- the page keeps the last 384 of those copies (`server.js` `gen263Terrain*`),
- a worker that needs a ring chunk asks for it (`{type:'need'}`), gets what the
  page has (`{type:'terrain'}`) and builds the rest locally,
- a received chunk is used only on a local cache miss where the worker would
  have built the same clean chunk. The terrain cache is mutated by feature
  spills, so nothing is shared after decoration reaches it.

That keeps every decorated chunk byte-identical.
`tests/test-gen263-terrain-share.mjs` proves it: decorate a 5x5 area with
terrain from a second generator instance and compare against a local-terrain
run (25/25 identical), and check that a reported copy is still the
pre-decoration terrain. Earlier WAT-era pool measurements in
`docs/worldgen-perf-26.3.md` are historical; current startup numbers and their
conditions are in `README.md`.

## Licensing

No code was copied from Horizon (LGPL-3.0-or-later) or from Pumpkin (GPL-3.0).
`rustcore/src/mc_render/`, `section_abi.rs`, `section_batch_abi.rs` and
`models_abi.rs` are ports of the friend repository's `mc-render` and
`mc-wasm-perf` code (GPL-3.0-only; see `NOTICE` and
`THIRD_PARTY_NOTICES.md`); `rustcore/src/chunk26_abi.rs` and
`app/js/protocol/chunk-wasm263.js` are this project's strict 26.3 decoder,
laid out after the friend chunk ABI. The rest of `rustcore/` is our own Rust
translation of our own core:
`rustcore/src/lib.rs` is the existing `app/mcrs/mcrs.rs`; `d263.rs` translates
our own `app/mcrs/mcrs.wat` and density/climate/biome code; `aquifer.rs`,
`surface.rs`, `carver.rs` and `terrain.rs` translate our own 26.3 terrain code
(`generator263.js`, `carver263.js`, aquifer/surface stages); `features.rs`
translates our own `features263.js` and feature pass; `structures.rs` and
`structures2.rs` translate our own `structures263.js`/`structures2-wasm263.js`
and structure pass; `convert.rs` translates our own block-state conversion in
`gen263.js`; `fluids.rs`, `ticks.rs` and `redstone.rs` translate our own fluid,
block-tick and redstone logic in `server.js`/`pistons.js`; `physics.rs`,
`entity.rs`, `mesher.rs`, `light.rs`, `codec.rs`, `nether.rs`,
`nether_cave.rs` and `end.rs` translate our own JS reference paths and stage
logic. The flat-array density design follows Pumpkin's published approach (see
NOTICE), but no Pumpkin source file, asset or datapack was read into this
crate.

The project is GPL-3.0 (see `LICENSE`).
