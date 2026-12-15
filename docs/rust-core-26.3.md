# Rust core 26.3 (`rustcore/`): what runs in Rust now

Written 2026-12-14, updated 2026-12-15 (modapi37: fluid rules, scheduled block ticks and redstone/piston kernels in Rust; modapi36: block-state conversion in Rust; modapi35: structure placement and terrain fit in Rust).
This page says what the Rust core is, how to build it, which parts of world
generation it owns today, what is still JavaScript, and where the code came
from.

## The crate

- Source: `rustcore/src/lib.rs` (protocol framing, random, seed pipeline, 1.8
  noise kernels, palette unpack, lights), `rustcore/src/d263.rs` (the 26.3
  density pipeline: the flat op interpreter, the per-chunk volume fill, the
  climate grid, the multi-noise biome search and the biome fiddle) and
  `rustcore/src/terrain.rs` (the whole 26.3 terrain stage: aquifer, material
  rules, cave and canyon carvers, block volume and biome grid) and
  `rustcore/src/features.rs` (the whole 26.3 decoration stage: placement
  modifiers, the tree family and its decorators, ore veins and blobs, disks,
  simple blocks, block columns, multiface growth, vines, vegetation patches,
  springs, underwater magma, monster rooms, geodes, huge mushrooms, fallen
  trees, lakes and feature selectors) and `rustcore/src/structures.rs` (the
  structure stage:   structure starts, mineshaft piece trees, simple structure boxes, fence shape notes and the terrain fit check) and
  `rustcore/src/convert.rs` (the block-state conversion stage: chunk palette and
  state ids to 1.8 block ids, plus the per-section biome array) and
  `rustcore/src/fluids.rs` (the fluid decision kernel: water/lava flow,
  falling columns, spread levels and water/lava contact) and
  `rustcore/src/ticks.rs` (the scheduled block-tick queues in insertion order)
  and `rustcore/src/redstone.rs` (wire power, torches, repeaters, comparators,
  observers, rails shapes, doors and the piston structure planner).
- Build: `node tools/build-rust.mjs`. It installs rustup into `$HOME` when
  `rustc`/`cargo` are missing (minimal profile, rustc 1.100.1, target
  `wasm32-unknown-unknown`), then runs
  `cargo build --release --target wasm32-unknown-unknown` in `rustcore/`.
  No toolchain is committed.
- Output: `app/mcrs/pkg/mcjs_core.wasm` (470,588 bytes, 155 exports; merged R4/R5 modules plus R6 fluid/tick/redstone modules). The crate is
  a plain `cdylib` with `extern "C"` exports, no `wasm-bindgen`, so the page
  instantiates it with a bare `WebAssembly.instantiate(bytes, {})`.
- Memory: `rustcore/.cargo/config.toml` sets `--initial-memory=32 MiB`
  (512 pages) and `--max-memory=512 MiB`. The 26.3 density bridge writes its
  tables at absolute offsets from 6.25 MiB in 1.25 MiB slots, and the 26.3
  feature tables and 5x5 chunk volume at 16 MiB (about 5.8 MB), the structure
  tables at 24 MiB, and the convert tables and scratch buffers at 28 MiB, so
  the module must hand out that much memory. The layout is in `app/mcrs/loader.js`.

## Same ABI as the hand-written WAT core

`app/mcrs/mcrs.wat` stays in the tree as the fallback. Both modules export the
same 50 names with the same signatures (the WAT list in
`tools/build-wasm.mjs`, plus `d263_*`, `terrain26_*`, `features26_*`,
`structures26_*`, `convert26_*`, `fluids26_*`, `ticks26_*` and `redstone26_*`).
The WAT fallback has no `structures26_*`, `convert26_*`, `fluids26_*`,
`ticks26_*` or `redstone26_*` exports; with the WAT core those stages stay on
the JS path, the same fallback as `?structures=js`, `?convert=js`,
`?fluids=js` and `?redstone=js`. The loader tries, in
order:

1. the inlined bytes (`globalThis.__MCRS_WASM_BYTES__`, put there by
   `tools/build-share.mjs` and `tools/build-gen-bundle.mjs`),
2. `mcrs/pkg/mcjs_core.wasm` (Rust),
3. `mcrs/pkg/mcrs_core.wasm` (WAT),
4. the pure-JS twin in `app/mcrs/loader.js`.

Any failure at steps 1-3 (`version`, `selftest` mask, memory size, a throw)
falls through to the next step, so a broken Rust build cannot stop a world
from loading; it only makes it slower. `genStats().wasm` reports which file
came up (`core`), and `mcrsLoadError()` reports why a step was skipped.

Proof that either module gives the same numbers:
`rustcore/tools/d263-diff.mjs` loads both and compares, bit for bit, the
selftest mask (`0xfffff`), `d263_version`, the density volume of the real
overworld tree for several chunks and three seeds, the 6-root climate grid,
`d263_biome` over 400 cells and 200 `d263_fuzz` answers. All identical.
`rustcore/tools/terrain-diff.mjs` does the same for the terrain stage: it
builds the same chunk in Rust and in JS and compares every block id and every
biome id.

## What runs in Rust now

`d263_*` — the whole numeric core of the terrain stage:

- the density tree is compiled once in JS (`density263.js`) into a flat op
  array and evaluated here, one call per chunk volume,
- the six climate roots on the 4x4x4 biome grid,
- the 7,600-row multi-noise biome parameter search,
- the biome fiddle (`d263_fuzz`).

`terrain26_*` — the whole terrain stage of a 26.3 chunk:

- `terrain26_setup(...)` uploads the compiled tables once: the aquifer density
  nodes, the material condition tree, the carver configuration and the
  permutation/sin tables,
- `terrain26_chunk(seed, chunkX, chunkZ, outPtr)` writes the full 16x384x16
  block-id volume plus the biome grid the JS stage returns,
- inside it: the aquifer's 4x12x4 cell grid with its positional randoms, the
  material rules (surface, deepslate, bedrock, water, lava and their noise
  conditions), the cave and canyon carvers with the same masks and ordering,
  and the block copy.

The tables come from `tools/build-terrain-tables.mjs`, which reads the same
26.3 datapack JSON the JS path reads and writes `app/data/mc263-terrain.bin`
(55,225 bytes). The bin is committed and embedded in `app/data/gen263.json`
as `terrainTablesB64`; `npm run build` and `node tools/build-share.mjs` both
rebuild it, so it cannot drift from the JSON.

`generateChunk` uses `terrain26_chunk` when the Rust module is the live core.
`?terrain=js` (or `terrainPath: 'js'`) keeps the JS path, and any failure in
the Rust call falls back to JS for that chunk, so a broken module still loads
a world.

`features26_*` — the decoration stage of a 26.3 chunk:

- `tools/build-feature-tables.mjs` reads the 26.3 datapack JSON and writes
  `app/data/mc263-features.bin` (630,813 bytes: 1,560 strings, 35,723 block
  states, 28 tags, 4,058 nodes, 323 placed features, 50 biome rows) plus the
  `featuresTablesB64` embed in `app/data/gen263.json`. `npm run build`,
  `node tools/build-share.mjs` and `node tools/build-gen263-data.mjs` all
  rebuild it from the JSON, so the bin cannot drift.
- `features26_setup(...)` uploads the bin and the sin table once;
  `features26_chunk(seed, chunkX, chunkZ, placedIdx, ox, oy, oz)` runs one
  placed feature at its origin and writes block states into the terrain
  volume.
- The bridge in `app/js/local/vanilla26/features-wasm263.js` is per feature:
  the JS driver (`features263.js`) still walks the biome's placed features in
  order, and for each one asks `canRun(idx)`; Rust now supports all **323 of
  the 323 placed entries** and runs every one inside `features26_chunk`. The
  JS implementation stays as the per-feature fallback for a failed Rust call
  and is the whole path under `?features=js`.
- Of those 323 placed entries, 259 implement real feature behaviour in Rust:
  the full 26.3 tree family (oak, birch, spruce/pine, jungle, acacia, dark
  oak, mangrove, cherry, azalea, and the decorators: foliage placers, trunk
  placers, beehives, vines, cocoa, roots, exact shape/height/leaf-decay fix,
  write radius and heightmap check), ore veins and blobs, disks, simple
  blocks, block columns, multiface growth, vines, vegetation patches,
  springs, underwater magma, monster rooms, geodes, huge brown and red
  mushrooms, fallen trees, lakes and the feature selectors (random, weighted,
  simple, sequence, boolean, vegetation patch). The other 64 placed entries
  use 28 feature types that the JS `makeImpl` skips before its placement
  chain; the compiler maps them to `F_NOOP` with no placement modifiers and
  Rust runs the same no-op, so both paths write nothing and no feature is
  mixed. Those skipped types include `overlay`, `block_pile`, `coral_tree`,
  `coral_claw`, `stepped_column_cluster`, `speleothem`, `bamboo`,
  `netherrack_replace_blobs`, `huge_fungus`, `fossil`, `iceberg`,
  `scattered_ore`, `root_system`, `blue_ice`, `chorus_plant`, `block_blob`,
  `freeze_top_layer`, `large_dripstone`, `sculk_patch` and the End features.
- The volume is the 5x5 chunk square around the decorated chunk (R=2), not
  3x3: a feature can write two chunks away (multiface growth searches 20
  blocks). It sits in the shared memory as 25 chunk slots; no chunk volume is
  copied per chunk. A JS slot is copied in only when it was not synced yet or
  carries `_dirty`; Rust sets a dirty bit per slot and the bridge copies back
  only the dirty slots after the feature call.
- Slots load lazily. `state_at`, `height_at` and `biome_id_at_quart` on a slot
  that is not loaded set a miss bit and return "outside world"; `set_state`
  refuses a write to an unloaded slot. The bridge reads `features26_miss_mask()`
  after the call, materialises the missed chunks (generating their terrain on
  demand if needed), and retries, at most 40 times; a slot that still cannot
  be loaded is marked absent and the feature falls back to JS for that call.
  `features26_slot(ci, mode)` tells Rust which slots are loaded (1), absent
  (2) or unknown (0). The RNG is reseeded per call from the world seed and the
  feature position, exactly like the JS feature random.
- `?features=js` (or `featuresPath: 'js'`) forces the JS decoration stage;
  anything else lets Rust run every placed feature. A failed Rust call falls
  back to JS for that feature only.
- `node rustcore/tools/features-diff.mjs` (part of `npm test`) compares the
  JS and Rust paths block for block and biome for biome on the same terrain
  templates: **399 chunks compared, 0 blocks differ, 0 biomes differ** over
  seeds 42, 0 and 263, covering the spawn 5x5, a far 3x3, plains/forest,
  desert, mountaintop, taiga/spruce, jungle, swamp, savanna/acacia, badlands,
  snowy, swamp/ocean edge and a tree ring whose outer chunks spill trees into
  the compared neighbours.
  Node decoration time on that tool: **9.8 ms per chunk on Rust against
  21.3 ms on JS** (399-chunk suite run; numbers move with box load).
  `rustcore/tools/features-bench.mjs` measures the decoration pass inside the
  normal `genChunk` path (12 chunks, fresh generator): seed 42 **105.5 ms on
  JS against 36.6 ms on Rust**, seed 0 **59.2 ms against 30.6 ms** per chunk.

`structures26_*` — the structure stage of a 26.3 chunk:

- `tools/build-structure-tables.mjs` reads the JS structure definition
  (`structures263.js` `SETS` and `STRUCTURE_TYPES`) and writes
  `app/data/mc263-structures.bin` (5,362 bytes: 36 scalar states, 92 strings,
  34 oriented states, 26 tags, 25 structures, 12 structure sets with 25
  entries) plus the `structuresTablesB64` embed in `app/data/gen263.json`.
  `npm run build`, `node tools/build-share.mjs` and
  `node tools/build-gen263-data.mjs` rebuild it, so the bin cannot drift from
  the JS ground truth.
- `structures26_setup(...)` uploads the bin once; `structures26_chunk(ctx, cx,
  cz, decoLo, decoHi)` runs the structure pass for one chunk and writes the
  target shapes into the shared feature world volume. `ctx` is 0 for the main
  decoration pass and 1 for the provisional streamed chunk, matching the two
  structure contexts of the JS generator. Starts, piece lists, mob spawns and
  the terrain fit check all run in Rust; the JS pass in `structures263.js`
  stays as the ground truth and as the fallback.
- The bridge in `app/js/local/vanilla26/structures-wasm263.js` uses the same
  5x5 chunk volume as the feature bridge. Structure starts come from the 17x17
  candidate cell window, mineshaft pieces are generated with the Java LCG
  (`JR`), simple structure boxes and fence shapes are collected, and each
  structure's terrain fit queries the chunk heightmap. If a chunk is missing
  or a height chunk is needed, the core asks the bridge (return codes 2 and
  3); the bridge fills it and retries. The main pass post-processes with
  Xoroshiro128++ (`WorldgenRandom263`); the fast provisional pass uses the
  Java LCG (`StructureRandom`), exactly like the two JS contexts. A failed
  Rust call falls back to JS for that chunk.
- `?structures=js` (or `structuresPath: 'js'`) forces the whole JS structure
  pass; `wasm.structures` reports `true` on the Rust path and `false` with
  `js path selected` under the flag. `?terrain=js` and `?features=js` keep
  their earlier fallback paths. Structures are placed after terrain and
  features, before block-state conversion, so the stage order is unchanged.
- Scope: the JS `SETS` table defines only 12 structure sets (25 entries):
  mineshafts normal and mesa, buried treasures, desert pyramids, jungle
  temples, igloos, swamp huts, ocean monuments, ocean ruins cold and warm,
  shipwrecks and beached shipwrecks, ruined portals with their 7 variants,
  pillager outposts and villages with their 5 variants. Strongholds, ancient
  cities, woodland mansions, trail ruins, nether and end structures are not
  placed by the JS generator today, so Rust does not invent them either.
- `node rustcore/tools/structures-diff.mjs` (part of `npm test`) compares the
  Rust and JS structure passes chunk by chunk on isolated target chunks with a
  real terrain neighbourhood: **489 chunks compared, 0 blocks
  differ, 0 starts differ** (ids, positions, template rotation and mirror
  compared through the serialized start) over seeds 42, 0 and 263. Coverage:
  spawn 5x5, far 3x3, ocean, desert, taiga, jungle, swamp edge, mountains, and
  structure windows for the placed structure ids. Node structure time on
  that tool: **12.18 ms per chunk on Rust against 19.80 ms on JS**.
  `tests/test-worldgen-parity.mjs` stays at **35 checks, 0 failed**.

`convert26_*` — the block-state conversion stage of a 26.3 chunk:

- `tools/build-convert-tables.mjs` imports the exported `buildStateTable` and
  `buildBiomeMap` from `gen263.js` and writes `app/data/mc263-convert.bin`
  (71,529 bytes: 35,723 block-state ids mapped to 1.8 block ids, and 67 biome
  ids mapped to 1.8 biome ids) plus the `convertTablesB64` embed in
  `app/data/gen263.json`. `npm run build`, `node tools/build-share.mjs` and
  `node tools/build-gen263-data.mjs` all rebuild it from the same JS tables,
  so the bin cannot drift from the JS ground truth.
- `convert26_setup(tbl_ptr, tbl_len, min_y, height, y_offset)` uploads the bin
  once. `convert26_chunk(blocks, biomes, out_sections, out_biomes)` reads the
  raw section block ids and section biome ids from caller-supplied memory and
  writes the finished 1.8 block ids and biomes back to caller-supplied memory.
  It returns a 24-bit section mask matching the JS `null` versus array
  semantics for unallocated sections (a negative return code means an error).
  There is no allocator in this path: the bridge places tables, inputs and
  outputs at fixed offsets from 28 MiB, like the structure scratch buffers.
- The bridge `app/js/local/vanilla26/convert-wasm263.js` copies the chunk input
  into that area, calls the core once, and returns `{ sections, biomes }` to
  the generator. `gen263.js` tries Rust first when the tables and core are
  present, and falls back to the JS conversion for that chunk on any failure.
  `?convert=js` (or `convertPath: 'js'`) forces the JS path, sets
  `wasm.convert: false` and reports `convertError: "js path selected"`; the
  shipped path reports `wasm.convert: true` once a chunk is converted.
- `node rustcore/tools/convert-diff.mjs` (part of `npm test`) compares the Rust
  and JS conversions block for block and biome for biome on all full chunks
  from the three real oracle captures (296 chunks: seed 42 87, seed 0 92,
  no-features 117) plus 123 generated raw chunks (seeds 42, 0 and 263: spawn
  5x5 and a far 4x4) = **419 chunks compared, 0 blocks differ, 0 biomes
  differ**. It covers **all 237 distinct block-state ids** present in the
  captures (and 237 distinct ids across all compared chunks). Node conversion
  time on that tool: **0.194 ms per chunk on Rust against 0.456 ms on JS**
  (suite run; the timing moves with box load).

`fluids26_*` — the fluid decision kernel and block-tick queues:

- `fluids26_update(y, states_ptr, out_ptr)` reads ten 1.8 block states around
  one fluid cell (centre, below, four sides `+x,-x,+z,-z`, and the cell below
  each side) and writes up to five ordered actions `(dx, dy, dz, op,
  newState, oldState)`: op 1 is a flow write (wash away fragile blocks and pop
  hung art, then `setBlock`), op 2 is water/lava contact (cobblestone or
  obsidian, fizz sound). The order is down first, then `+x,-x,+z,-z`; still
  water spreads level 0, still lava level 0, water flows to level 7, lava to
  level 3, falling columns keep the falling bit, and stills never yield to
  flow. The server still owns the block writes, drops, sounds and queues.
- `ticks26_*` — generic insertion-ordered block-tick queues keyed by
  `(x,y,z)` and selected by a small integer queue id: `ticks26_schedule`,
  `ticks26_set` (update in place, keep position), `ticks26_cancel`,
  `ticks26_has`, `ticks26_size`, `ticks26_clear`, `ticks26_get` and
  `ticks26_pop_due`. `SimQueue` in `server.js` keeps the JS `Map` mirror for
  save format and live `Map` iteration, and mirrors every mutation into the
  Rust queue; the fluid queue drives due selection through the Rust queue.
- `redstone26_*` — pure kernels over a 5x5x5 box of block states plus
  auxiliary bytes (analog level, comparator output level, open trapped chest):
  `strong_block`, `weak_block`, `weak_pow`, `powered`, `wire_level`,
  `torch_want`, `repeater_fed`, `comparator_fed`, `observer_power`,
  `rail_shape`, `door`, `piston_plan` (29x29x29 grid, radius 14) and
  `piston_pullable`. `redstone26_setup` uploads the opaque-block table and the
  per-block-id piston flags table (`pistonFlagsOf` in `pistons.js`).
- The bridge `app/js/local/vanilla26/sim-wasm263.js` copies the 5x5x5 box or
  ten fluid cells into fixed scratch memory at 30 MiB and calls the kernels.
  `server.js` routes the high-level fluid and redstone methods through it when
  the core is ready. `?fluids=js` (or `fluidPathOverride: 'js'`) and
  `?redstone=js` (or `redstonePathOverride: 'js'`) select the JS paths and
  make `genStats().wasm.fluids` / `.wasm.redstone` false with the error
  `"js path selected"`; the shipped path reports both `true`. Any failure
  keeps the JS fallback. No block, biome, save format or game rule changed.
- `node rustcore/tools/fluids-diff.mjs` (part of `npm test`) compares both
  paths over **2,200 scenarios / 199,070 fluid ticks per path** built above
  real converted oracle chunks (179 chunks from seed42 and seed0): water on
  slopes, falling water, lava meeting water, source removal, lava flow and
  flow over the real fixture terrain. Result: **2,200 scenarios compared,
  0 mismatches**. Node fluid time on that tool: **0.0376 ms/tick on Rust
  against 0.0300 ms/tick on JS** (timing moves with box load and includes the
  bridge's ten-cell copy per call).
- `node rustcore/tools/redstone-diff.mjs` (part of `npm test`) compares **2,100
  scenarios / 30,000 redstone ticks per path** built above the same real
  oracle chunks: wire power from levers/redstone blocks/torches, repeaters,
  comparators (chest, command block, compare/subtract), pistons pushing and
  pulling blocks (slime, obsidian, tile entities, fragile blocks), lamps,
  doors (including support loss) and rails (shapes and powered-rail
  conduction). Result: **2,100 scenarios compared, 0 mismatches**. Node
  redstone time on that tool: **0.1852 ms/tick on Rust against 0.0419 ms/tick
  on JS** (the Rust path copies a 5x5x5 box per query, so at this tiny
  per-call scale it is slower than the JS reference; parity is exact).

`node rustcore/tools/terrain-diff.mjs`: **59 chunks compared, 0 blocks differ,
0 biomes differ** (several seeds, a ring of chunks, cave chunks, an ocean
chunk with aquifers and a carved canyon). Node terrain per chunk: **129.7 ms
on the Rust path against 165.2 ms on the JS path** over 8 timed chunks.
`tests/test-worldgen-parity.mjs` (200 chunks, terrain plus structure) is
**35 checks, 0 failed**.

## What is still JavaScript

The terrain stage, the whole decoration stage, the structure stage and the
block-state conversion stage are in Rust now. No placed feature and no chunk
conversion runs only in JavaScript; the JS paths stay as fallbacks
(`?terrain=js`, `?features=js`, `?structures=js`, `?convert=js`, the
per-feature fallback and the per-chunk conversion fallback). The WAT core and
the pure-JS twin remain load fallbacks. Every stage hands its finished blocks
and biomes to the same JS writer as before, so no block, biome or save format
changed.

Every generation stage now runs in Rust. The remaining JavaScript is the
fallback path and the browser-side writer/renderer around generation.

## Terrain sharing across the pool

A decoration reads the 5x5 terrain around its chunk, so the old pool rebuilt
the same terrain chunk about 3.5 times. Now:

- a worker reports the terrain it builds, as a copy taken **before** the
  feature pass writes into it (`_drainBuilt()`),
- the page keeps the last 384 of those copies (`server.js` `gen263Terrain*`),
- a worker that needs a ring chunk asks for it (`{type:'need'}`), gets what the
  page has (`{type:'terrain'}`) and builds the rest locally as before,
- a received chunk is used only on a local cache miss — that is, in the one
  place where the worker would have built the same clean chunk. The terrain
  cache is mutated by feature spills, so nothing is shared after decoration
  reaches it.

That keeps every decorated chunk byte-identical.
`tests/test-gen263-terrain-share.mjs` proves it: decorate a 5x5 area with
terrain from a second generator instance and compare against a local-terrain
run (25/25 identical), and check that a reported copy is still the
pre-decoration terrain.

Measured on the deployed page (modapi31): 2.08 terrain chunks per decorated
chunk (was 3.51), 347 ms of terrain per decorated chunk (was 971.8). With the
Rust terrain stage (modapi32) the same page reports 332.9 ms of terrain per
decorated chunk and 1.73 terrain chunks per decoration in the cold bench, and
16.14 new chunks/s in the streaming window.

## Licensing

No code was copied from Horizon (LGPL-3.0-or-later) or from Pumpkin (GPL-3.0)
for this piece. `rustcore/` is our own Rust translation of our own core:
`rustcore/src/lib.rs` is the existing `app/mcrs/mcrs.rs`, and
`rustcore/src/d263.rs` translates our own `app/mcrs/mcrs.wat`,
`rustcore/src/terrain.rs` is our own Rust translation of our own
`app/js/local/vanilla26/generator263.js` and `carver263.js`, and
`rustcore/src/features.rs` is our own Rust translation of our own
`app/js/local/vanilla26/features263.js` and the feature pass of
`generator263.js`, and `rustcore/src/structures.rs` is our own Rust translation of our own
`app/js/local/vanilla26/structures263.js` and the
structure pass of `generator263.js`, and `rustcore/src/convert.rs` is our own
Rust translation of our own block-state conversion in `app/js/local/gen263.js`,
`rustcore/src/fluids.rs`, `rustcore/src/ticks.rs` and
`rustcore/src/redstone.rs` are our own Rust translations of our own fluid,
block-tick and redstone logic in `app/js/local/server.js` and
`app/js/local/pistons.js`. The flat-array
density design follows Pumpkin's published approach (see NOTICE), but no
Pumpkin source file, asset or datapack was read into this crate.

The project is GPL-3.0 (see `LICENSE`).
