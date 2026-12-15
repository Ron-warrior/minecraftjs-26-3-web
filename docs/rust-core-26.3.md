# Rust core 26.3 (`rustcore/`): what runs in Rust now

Written 2026-12-14. This page says what the Rust core is, how to build it,
which parts of world generation it owns today, what is still JavaScript, and
where the code came from.

## The crate

- Source: `rustcore/src/lib.rs` (protocol framing, random, seed pipeline, 1.8
  noise kernels, palette unpack, lights), `rustcore/src/d263.rs` (the 26.3
  density pipeline: the flat op interpreter, the per-chunk volume fill, the
  climate grid, the multi-noise biome search and the biome fiddle) and
  `rustcore/src/terrain.rs` (the whole 26.3 terrain stage: aquifer, material
  rules, cave and canyon carvers, block volume and biome grid).
- Build: `node tools/build-rust.mjs`. It installs rustup into `$HOME` when
  `rustc`/`cargo` are missing (minimal profile, rustc 1.100.1, target
  `wasm32-unknown-unknown`), then runs
  `cargo build --release --target wasm32-unknown-unknown` in `rustcore/`.
  No toolchain is committed.
- Output: `app/mcrs/pkg/mcjs_core.wasm` (71,501 bytes, 53 exports). The crate is
  a plain `cdylib` with `extern "C"` exports, no `wasm-bindgen`, so the page
  instantiates it with a bare `WebAssembly.instantiate(bytes, {})`.
- Memory: `rustcore/.cargo/config.toml` sets `--initial-memory=32 MiB`
  (512 pages) and `--max-memory=512 MiB`. The 26.3 density bridge writes its
  tables at absolute offsets from 6.25 MiB in 1.25 MiB slots, so the module
  must hand out that much memory.

## Same ABI as the hand-written WAT core

`app/mcrs/mcrs.wat` stays in the tree as the fallback. Both modules export the
same 50 names with the same signatures (the WAT list in
`tools/build-wasm.mjs`, plus `d263_*` and `terrain26_*`). The loader tries, in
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

`node rustcore/tools/terrain-diff.mjs`: **59 chunks compared, 0 blocks differ,
0 biomes differ** (several seeds, a ring of chunks, cave chunks, an ocean
chunk with aquifers and a carved canyon). Node terrain per chunk: **129.7 ms
on the Rust path against 165.2 ms on the JS path** over 8 timed chunks.
`tests/test-worldgen-parity.mjs` (200 chunks, terrain plus structure) is
**35 checks, 0 failed**.

## What is still JavaScript

The terrain stage is in Rust now. What is still JavaScript is the feature pass
(ores, vegetal, structures) and the block-state conversion; the terrain stage
hands its block ids to the same JS writer as before, so no block, biome or save
format changed.

The next step is the feature pass: compile each placed feature to a flat array
and move the ore vein walk and the vegetal placement into the core, parity
first, with the JS feature path kept behind a flag.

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
`rustcore/src/d263.rs` translates our own `app/mcrs/mcrs.wat`, and
`rustcore/src/terrain.rs` is our own Rust translation of our own
`app/js/local/vanilla26/generator263.js` and `carver263.js`. The flat-array
density design follows Pumpkin's published approach (see NOTICE), but no
Pumpkin source file, asset or datapack was read into this crate.

The project is GPL-3.0 (see `LICENSE`).
