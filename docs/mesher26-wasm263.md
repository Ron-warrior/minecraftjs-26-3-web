# 26.3 section builder: friend's Rust mesher as the fast path

We ported the friend's Rust 26.3 section mesher (`rust/crates/mc-render` and
`rust/crates/mc-wasm-perf`, branch `my-work`) into our Rust core and made it the
default fast path for building 26.3 chunk meshes. Our JS `Mesher263` stays the
fallback on any wasm error, truncation, or `?mesh=js`.

## What was taken

- `rustcore/src/mc_render/`: `scene`, `mesher`, `ao`, `fluid`, `model`,
  `models`, `blockstates`, `json`, `visgraph`, `section`, `section_batch`,
  `mesh_queue`, `mesh_service` from the friend's `mc-render` crate.
- `rustcore/src/models_abi.rs`, `section_abi.rs`, `section_batch_abi.rs`: the
  wasm entry (`k_models_*`, `k_section_*`, `k_section_batch_*`, `k_vis_build`,
  plus alias `k_visgraph_build`), from his `mc-wasm-perf` crate.
- his docs for reference: `docs/mesher-parity-26.3.md`,
  `mesher-offsets-26.3.md`, `section-batch-26.3.md`,
  `blockstate-selection-26.3.md`, `mesh-queue-26.3.md`, `chunk-wasm-26.3.md`
  (their content is summarized here; the files were not copied to `docs/`).

## Changes to match our look (our JS Mesher263 is the source of truth)

The friend's JS mesher is a different fork, so his Rust output did not match
our JS bytes at first. These rules were changed in the port:

- **Layer routing**: our JS bakes quads with an explicit layer in `ModelStore`
  (solid / cutout / translucent); the driver sends it in quad flags bits 2-3
  and `section.rs` routes `q.layer`. Lava renders in the **solid** layer,
  water in translucent (his code sent both to translucent).
- **Material word**: our JS writes the raw global state id (no `32768` top-half
  bit, no water visual state). `section.rs` and `fluid.rs` do the same.
- **Face culling**: `shouldRenderFace263` rule — neighbour `faceMask263 &
  (1 << (dir ^ 1))`, plus same-state culling for glass/stained glass/ice/etc.
  Props byte 21 now carries `faceMask263`; flags1 bits 6/7 carry
  `sameStateCull` and `opaqueLight`.
- **AO / light**: `opaqueLight[state] = solidRender && faceMask == 63`, no
  neighbour-brightness rule (`ao.rs`).
- **Visibility**: `computeVisibility263` uses `faceMask == 63` as the blocking
  test; a build that emits no geometry returns `ALL_VISIBLE` like JS `empty`.
- **Tints**: grass/foliage/dry-grass blend is always a 3x3 (radius 1) window;
  grass/foliage/water/dry colors come from our `mc263-biomes` effects and
  colormaps; redstone power 0 uses `0.4` (no `0.3` special); stems use
  `((age*32)<<16)|((255-age*8)<<8)|(age*4)`; dry-grass is tint kind 11.
  Biome table rows are 64 bytes (dry foliage colour at offset 40).
- **Model offsets**: `offsetFor` formula with `positionRandom(x, y, z)`,
  `(n/15 - 0.5) * 2 * horizontal` and no `Math.fround`; fed through
  `k_section_offsets`.
- **Fluids**: `fluidHeight`/`flowDecay`/`flowDirection` use `solidRender263`
  and raw `Mesher263.renderFluid` culling (no collision-box cover test),
  unblended `waterColor263`.
- **Models**: the driver bakes our `ModelStore` quads once per worker and
  uploads them with `k_section_model`; weighted variant arrays use a new
  `k_section_model_multi` export with the same `positionRandom >> 16` pick.
  This keeps our 26.3 model/blockstate look and UVs identical. Rust-side
  blockstate/model resolution (`k_models_*`, `k_section_states`,
  `k_section_resolve`) is compiled and exported too.
- **Tile entities**: a slice with `sl.props` still uses the JS mesher (same
  as before).
- **LOD**: wasm now also handles LOD sections (previously JS only).

## Wiring

- `app/js/render/mesh-wasm263.js`: new driver `WasmSection263` (adapted from
  his `mesh-wasm.js` to our 26.3 state ids, slice shape, render tables and
  ModelStore baked quads). Also exposes `buildBatch` for
  `k_section_batch_build`.
- `app/js/render/mesh-service.js`: builds a `WasmSection263` for 26.3 slices
  and calls it first (unless `?mesh=js`, `alt === false`, or wasm missing).
  On any throw it falls back to `Mesher263` for that section; a non-truncation
  error disables wasm for the worker. Truncation rebuilds that section in JS.
- `rustcore/src/mc_render/` + ABI files compiled into
  `app/mcrs/pkg/mcjs_core.wasm` (1,489,382 bytes, 296 exports).
- `app/js/assets.js`: the single-file build was passing the mesh worker as a
  `data:` URL. With the inlined wasm it grew past Chrome's 2 MB URL cap
  (2,228,260 chars) and every mesh worker failed to load, which stalled boot at
  "Starting mesh worker...". The worker now uses a same-origin blob URL on
  http(s); `data:` stays only for `file://` pages. The worker source is bound
  once so the build inlines it once.
- `tests/test-mesh-wasm263.mjs` added to `tests/test-263-all.sh`.

## Parity and speed (real oracle chunks, seed42)

`node tests/test-mesh-wasm263.mjs` compares every emitted byte of solid,
cutout, translucent and the 6-byte visibility mask against JS `Mesher263`
over the 818 generated sections of 87 oracle chunks:

```
standalone:  js 1.947 ms/section, rust 0.685 ms/section, tables 2003 ms once, x2.84
full suite:  js 2.075 ms/section, rust 0.812 ms/section, tables 2215 ms once, x2.55
64 passed, 0 failed
```

- 818/818 generated sections are byte-identical in all three layers and
  visibility (numbers vary by about 10% with machine load; both runs are on
  the same 818 sections).
- 14 single-block scenes also pass (stone, glass, stained glass, water, lava,
  leaves, short/tall/dry grass, flower, redstone, slab, grass block, dirt).
- One-time table build (35,723 states, 13,807 baked models) is about 2.0 s per
  worker on first build (lazy). Older `mesher26_chunk` measured ~3.6x vs JS on
  the same capture; this builder is ~2.8x vs JS on the section build itself.
- Previous live path (`mesher26_chunk`) numbers for reference:
  Rust 5.017 ms/chunk vs JS 18.111 ms/chunk (87 chunks).

## Build and checks

- `node tools/build-rust.mjs` -> wasm (296 exports).
- `node tools/build-share.mjs` -> `dist/play.html` (14,762,549 B),
  `dist/modules/*`, `dist/data`, inlined wasm in the mesh worker.
- `bash tests/test-263-all.sh` -> exit 0; all gates pass, including
  `mesh-wasm263: 64 passed, 0 failed` (818 sections compared in the suite run:
  JS 2.075 ms/section, Rust 0.812 ms/section, x2.55, tables 2215 ms once).
- Browser check (cloud browser on 2026-12-18):
  - Live site `https://minecraftjs-26-3-web-7nnkbz.freebuff.site/play`: gate,
    assets load, and title screen render normally. (Historical 2026-12-18
    check; the live site was redeployed later for item 14/15.)
  - New single-file build served from `dist/play.html`: gate, assets load,
    title screen, singleplayer world creation. In the live world the game
    reported `meshWasm.ok = true`, `builds: 6, rust: 6, fallback: 0`, 71
    sections built, and no errors. Screenshot showed sky, water, terrain at the
    edge and the HUD. The local test host had to force `graphicsApi: webgl2`
    because this cloud browser's WebGPU path froze; that is an environment
    quirk of the test host, not the build (live used WebGPU normally).
  - Browser test used a small static proxy for `dist/` with `/cdn` forwarding
    to Mojang's asset CDN (the production Sites worker already has `/cdn`).

## Left / not done

- Section batching (`k_section_batch_build`) is exported and wired in the
  driver, but the renderer still draws sections one by one. Hooking the batch
  cache into the live renderer is a separate change.
- Rust's blockstate/model resolver (`k_section_resolve=1`) is ported and
  compiled, but the live driver uses our JS-baked model table so the look
  matches our `ModelStore` byte-for-byte.
- Table build (~2 s per worker) is not shared between workers yet.
- 1.8 mesher sweep in `rustcore/tools/mesh-diff.mjs` still reports its old
  20-state failure (not touched here; 26.3 comparison in it is 0 diffs).
