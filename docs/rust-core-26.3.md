# Rust core 26.3 (`rustcore/`): what runs in Rust now

Updated 2026-12-16. This page says what the Rust core is, how to build it,
which parts of the live game run in Rust, which parts are harness/snapshot
only, what is still JavaScript, and where the code came from.

## The crate

- Source modules in `rustcore/src/`: `lib.rs` (protocol framing, random, seed
  pipeline, 1.8 noise kernels, palette unpack, lights), `d263.rs` (26.3 density
  tree, climate grid, multi-noise biome search and `d263_fuzz`), `aquifer.rs`,
  `surface.rs`, `carver.rs` and `terrain.rs` (the 26.3 terrain stage and its
  standalone stages), `features.rs` and `features_gap*.rs` (the decoration
  stage), `structures.rs` and `structures2.rs` (structure stages), `convert.rs`
  (block-state conversion), `nether.rs`, `nether_cave.rs` and `end.rs` (live
  native 26.3 Nether/End stages), `fluids.rs`, `ticks.rs`,
  `redstone.rs`, `physics.rs`, `entity.rs`, `mesher.rs`, `light.rs`, `simd.rs`
  and `fixedmem.rs`.
- Build: `node tools/build-rust.mjs`. It installs rustup into `$HOME` when
  `rustc`/`cargo` are missing (minimal profile, target
  `wasm32-unknown-unknown`), then runs
  `cargo build --release --target wasm32-unknown-unknown` in `rustcore/`.
  No toolchain is committed.
- Output: `app/mcrs/pkg/mcjs_core.wasm` (1,119,766 bytes, 240 exports). The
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
  `tools/build-feature-tables.mjs` covers all 323 placed entries; 259 have real
  Rust behaviour and 64 map to no-ops matching the JS skip list. The bridge
  `features-wasm263.js` keeps the JS driver walking placed features in order
  and runs each supported feature in Rust on a shared 5x5 chunk volume (lazy
  slots, miss mask, dirty-slot copy-back, up to 40 retries). `?features=js`
  forces the JS path; a failed Rust call falls back per feature.
- `structures26_*` — the 12 structure sets / 25 entries in `structures263.js`
  (mineshafts, buried treasure, pyramids, temples, igloos, swamp huts, ocean
  monuments, ocean ruins, shipwrecks, ruined portals, outposts, villages).
  `structures-wasm263.js` runs starts, piece lists, boxes, fence shapes and
  terrain fit in Rust on the same 5x5 volume; `?structures=js` forces JS and a
  failed call falls back per chunk.
- `structures2_*` — modern 26.3 structures: stronghold, ancient city, woodland
  mansion, trail ruins, nether fortress/bastion/fossil and end city. Used by
  the overworld generator and by the live native Nether/End generators
  (`nether-end-wasm263.js`) through `structures2-wasm263.js`, with native-height
  and native-biome providers; `?structures2=js` keeps the legacy path without
  these placements (native Nether/End terrain still runs, with the legacy
  Nether fortress fallback and End overlays).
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

## Harness/snapshot-only modules (not live)

`nether26_*` and `end26_*` are no longer in this group: they are live (see
"Live Rust paths" above) and `nether-diff.mjs`/`end-diff.mjs` now verify the
live stages (420 chunks / 5 seeds each, deterministic, snapshots match; the
End harness also diffs every block and biome bit-for-bit against the pure-JS
reference `end-ref263.js` with 0 differences). The live Nether stage runs the same nether cave
carver inside `nether26_chunk`; the `nether_cave26_*` loader wrapper remains
available for direct calls. The modules below remain harness/snapshot-only.

- `entity_*` — the mob/item/projectile tick kernel (`entity_mobs_tick`,
  `entity_mobs_hurt`, `entity_items_tick`, `entity_projectiles_tick`, stride
  and max-hp exports). No loader wrapper or live caller. `entity-diff.mjs`
  compares 367 scenarios x 5000 ticks = 1,835,000 scenario ticks / 13,085,000
  entity ticks over 18 mob types with 0 mismatches. It is left harness-only:
  the kernel works on a dense u16 grid and 4096-entry tables, and explicitly
  excludes endermen, ghasts, witches, guardians, fish, dragon, wither, villager
  trading, riding, breeding, fishing rods, eyes of ender and natural spawn
  scans. Live `mobs.js`/`server.js` also own packets, sounds, loot, creative
  gating, special mobs, inventory merge/pickup and tick order. Wiring only the
  generic subset would split live mob lists and risk divergence; static
  `entity_mob_max_hp` is already duplicated in JS `MAXHP`.
- Physics boat exports (`physics_boat_init/tick/set_server`) are verified by
  `physics-diff.mjs` but stay JS: live `BoatController` collides through
  `world.entityCollider` with other entities, moving pistons and the world
  border, while the Rust boat kernel reads only the block grid. Live boat
  physics would not be bit-identical, so `app/js/game/vehicle.js` stays JS.

## What is still JavaScript

- JS fallback generators for Nether and End (`nethergen.js`, `endergen.js`,
  selected with `?nether=js` / `?end=js`) and the legacy Nether fortress
  overlay used when `structures2` is off or fails.
- Gameplay, inventory, mobs, drops and interactions still read legacy 1.8
  block ids; 26.3-only blocks/properties map to legacy stand-ins there.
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
  `?redstone=js`, `?mesh=js`, `?physics=js`, `?codec=js`).
- The WAT core and pure-JS twin remain load fallbacks.

## Flags and stats

URL flags parsed by `server.js`/`engine-wasm263.js`/`codec-wasm263.js`:
`?terrain=js`, `?carve=js`, `?aquifer=js`, `?surface=js`, `?features=js`,
`?structures=js`, `?structures2=js`, `?convert=js`, `?fluids=js`,
`?redstone=js`, `?mesh=js`, `?physics=js`, `?codec=js`, `?nether=js`,
`?end=js`, plus `?genw=N`, `?gent=N` and `?genbench=2,4,8`.

`genStats().wasm` reports the worker's `impl/core` and per-stage flags/errors
(`density`, `terrain`, `features`, `structures`, `structures2`, `convert`,
`fluids`, `redstone`, `mesh`, `light`, `physics`, `nether`, `end`), plus
`meshStats`, `lightStats`, `physicsStats`, the `aquifer`/`surface`/`carver`
objects, and the `codec` stats object (its `ok` field is the codec flag;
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
(1,119,766 bytes, 240 exports). The numbers above are harness comparison
counts, not live world counts.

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
`rustcore/` is our own Rust translation of our own core:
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
