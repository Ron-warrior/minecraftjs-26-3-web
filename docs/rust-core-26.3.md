# Rust core 26.3 (`rustcore/`): what runs in Rust now

Written 2026-12-14. This page says what the Rust core is, how to build it,
which parts of world generation it owns today, what is still JavaScript, and
where the code came from.

## The crate

- Source: `rustcore/src/lib.rs` (protocol framing, random, seed pipeline, 1.8
  noise kernels, palette unpack, lights) and `rustcore/src/d263.rs` (the 26.3
  density pipeline: the flat op interpreter, the per-chunk volume fill, the
  climate grid, the multi-noise biome search and the biome fiddle).
- Build: `node tools/build-rust.mjs`. It installs rustup into `$HOME` when
  `rustc`/`cargo` are missing (minimal profile, rustc 1.100.1, target
  `wasm32-unknown-unknown`), then runs
  `cargo build --release --target wasm32-unknown-unknown` in `rustcore/`.
  No toolchain is committed.
- Output: `app/mcrs/pkg/mcjs_core.wasm` (45,635 bytes, 50 exports). The crate is
  a plain `cdylib` with `extern "C"` exports, no `wasm-bindgen`, so the page
  instantiates it with a bare `WebAssembly.instantiate(bytes, {})`.
- Memory: `rustcore/.cargo/config.toml` sets `--initial-memory=32 MiB`
  (512 pages) and `--max-memory=512 MiB`. The 26.3 density bridge writes its
  tables at absolute offsets from 6.25 MiB in 1.25 MiB slots, so the module
  must hand out that much memory.

## Same ABI as the hand-written WAT core

`app/mcrs/mcrs.wat` stays in the tree as the fallback. Both modules export the
same 50 names with the same signatures (the WAT list in
`tools/build-wasm.mjs`, plus `d263_*`). The loader tries, in order:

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

## What runs in Rust now

`d263_*` — the whole numeric core of the terrain stage:

- the density tree is compiled once in JS (`density263.js`) into a flat op
  array and evaluated here, one call per chunk volume,
- the six climate roots on the 4x4x4 biome grid,
- the 7,600-row multi-noise biome parameter search,
- the biome fiddle (`d263_fuzz`).

`node tools/prof-worldgen.mjs` on the Rust core: **143.9 ms of terrain per
chunk** (wasm) against 323.5 ms for the JS path; the density volume alone is
23.6 ms against 28.9 ms on the WAT core, measured over 20 chunks.

## What is still JavaScript

The Rust crate has no `terrain26_chunk` entry yet. The terrain stage is still
driven by `app/js/local/vanilla26/generator263.js`: the aquifer, the material
rules, the cave carvers and the block copy run in JS and call into the core for
their noise. That is the next step, and it is a large one because those three
passes are data-driven (aquifer density nodes, the material condition tree, the
carver configuration), so each needs a compiled table format before Rust can
evaluate it. The plan:

1. compile the aquifer nodes, the preliminary-surface node and every material
   `noise_threshold` into the same op array (extra root slots),
2. compile the material rule/condition tree into flat arrays (state ids, random
   factory seeds, anchors, noise roots) and evaluate it in Rust per column,
3. port the aquifer's 4x12x4 cell grid (Xoroshiro positional randoms) and the
   carvers, then expose `terrain26_chunk(x, z, outBlocks, outBiomes)` and route
   `generateChunk` through it, with the JS path behind a flag.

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

Measured on the deployed page: 2.08 terrain chunks per decorated chunk (was
3.51), 347 ms of terrain per decorated chunk (was 971.8).

## Licensing

No code was copied from Horizon (LGPL-3.0-or-later) or from Pumpkin (GPL-3.0)
for this piece. `rustcore/` is our own Rust translation of our own core:
`rustcore/src/lib.rs` is the existing `app/mcrs/mcrs.rs`, and
`rustcore/src/d263.rs` translates our own `app/mcrs/mcrs.wat`. The flat-array
density design follows Pumpkin's published approach (see NOTICE), but no
Pumpkin source file, asset or datapack was read into this crate.

The project is GPL-3.0 (see `LICENSE`).
