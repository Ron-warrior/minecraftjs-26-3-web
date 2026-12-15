# mcrs — MineCraft Rust Support core

Zero-dependency Rust helpers for this client's hot paths (API v4):

- `varint_encode_u32` / `varint_decode_u32` / `varint_size_u32` — protocol
  framing (both 1.8.9 and 26.x).
- `varlong_encode_u64` / `varlong_decode_u64` / `varlong_size_i64` — signed
  LEB128 (26.x wire format).
- `java_scramble` / `java_next` / `java_next_bounded` / `java_next_float` /
  `java_next_double` / `java_next_long` / `java_chunk_state` — full
  `java.util.Random` LCG (vanilla worldgen lineage).
- Seed pipeline: `seed_step` / `seed_first_int` / `seed_first_is_zero` /
  `seed_chunk` (+ fused `seed_chunk_first_int/is_zero`, `seed_chunk_bit24`
  for mapSmooth) / `seed_layer_salt` / `seed_start_salt` / `seed_start_seed` /
  `zoom_step` / `hash32`.
- Noise: `noise_init` (Improved/Simplex shared ctor shape: 3 offsets +
  Fisher-Yates 256) / `nz_perm_fill` (noise.js shape) / `sx_single` /
  `sx_addgrid` / `sx_perlin_region` (fused Perlin.region) /
  `imp_populate2d` / `imp_populate3d` / `imp_octaves2d` / `imp_octaves3d`
  (fused octave drivers) / `nz_simplex2` / `nz_value3`.
- `palette_unpack` (LSB-first SimpleBitStorage) / `palette_unpack_fused`
  (u32 hi/lo pairs + inline palette map) / `palette_map_checked` (strict:
  -2 on first OOB index) / `count_nonzero_u16`.
- `lights_compute` — full 1.8 sky+block flood fill over flat section buffers
  (65536 u16 states, 4096-byte opq/emi/flt tables, 32768-byte nibble sky/blk
  outputs, 1M-u32 caller queue). Replicates the vanilla seed-write quirk
  (odd-i `0xf0` stomps the sibling nibble — BFS only climbs back to 14).
- `mcrs_selftest` — returns `0xFFFFF` when all 20 internal checks pass.
- `mcrs_version` — API revision (`4`).

Callers use `mcrsSync()` (best loaded impl: JS twin until the async wasm
load resolves, then wasm — outputs bit-identical, so mid-stream swaps are
invisible). Wired: `random.js` chunkRandom (via `java_chunk_state` + limb
split); `vanilla/seed.js` + `vanilla/genlayer.js` (full GenLayer seed path +
zoom/hash; per-cell draws fused to one crossing via `seed_chunk_first_*` /
`seed_chunk_bit24`); `noise.js` (perm fill + simplex/value evals);
`vanilla/terrain.js` (Improved populate 2D/3D + fused `imp_octaves*`
per-stream drivers, Simplex single/addGrid + fused `sx_perlin_region` —
Perlin/octave layers + decorate tempNoise come free);
`net/chunk-modern.js` (indirect via `palette_map_checked` w/ section
context, direct via fused unpack).

The canonical twin implementation is `loader.js` (pure JS). Both MUST agree;
`mcrs_selftest()` (Rust) and `runMcrsSelfTest()` (JS, 58 checks) enforce it
with hardcoded cross vectors + the randomized agreement sweep
(`tests/mcrs-agree.mjs`, 3600+ checks in the agent worker).

## Build

The shipped core is the Rust crate in `rustcore/`:

```sh
node tools/build-rust.mjs      # -> app/mcrs/pkg/mcjs_core.wasm (installs rustup in $HOME if needed)
```

`app/mcrs/mcrs.wat` (assembled by `node tools/build-wasm.mjs` into
`pkg/mcrs_core.wasm`) stays as the fallback: `loader.js` tries
`pkg/mcjs_core.wasm` first, then `pkg/mcrs_core.wasm`, then the JS twin. Both
modules export the same 50 names with the same ABI; `rustcore/tools/d263-diff.mjs`
compares them bit for bit. `node tools/build-share.mjs` inlines whichever core
is present into the page and the 26.3 worker.

## WAT build (fallback; produces `pkg/mcrs_core.wasm` + `../mcjs/js/local/gen-bundle.js`)

Prerequisite: a Rust target for `wasm32-unknown-unknown` (browser-devkit
`rustc`/`cargo`, or a local `rustup target add wasm32-unknown-unknown`).
No `wasm-bindgen`, no imports: the module exports its own memory plus the
plain `extern "C"` functions above, so the browser loads it with a bare
`WebAssembly.instantiate` (see `loader.js`). The game works without the file —
`loadMcrs()` falls back to the JS twin on any failure.

```sh
cd src/mcrs
rustc --target wasm32-unknown-unknown -O --crate-type cdylib mcrs.rs -o pkg/mcrs_core.wasm
```

No-toolchain fallback (faithful hand-written WAT + binaryen in the agent
worker — see `mcrs.wat` header + `tools/build-wasm.mjs`):
identical exports + semantics, verified by the same selftest mask. Then
rebundle the worldgen worker so the real worldgen path gets the wasm
inlined (blob:/data: workers cannot fetch a relative URL, so the build
prepends `globalThis.__MCRS_WASM_BYTES__` base64 and `loader.js` prefers it
over fetch — see `tools/build-gen-bundle.mjs`):

```sh
# inside execute_js: eval tools/build-gen-bundle.mjs via AsyncFunction
```

## Layout

- `mcrs.rs` — the Rust source (this is the file that matters).
- `loader.js` — `loadMcrs()` (wasm fast path + JS fallback), `runMcrsSelfTest()`.
- `pkg/` — build output only (`mcrs_core.wasm`), created by the command above.
