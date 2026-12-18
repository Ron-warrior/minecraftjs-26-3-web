# MCJS 26.3 — bundled assets, Rust chunk decoder and section batching

Date: 2026-12-18. Branch: `freebuff/61c90bf41b6a0b14c9c3d18a` (base
`a0558cfe49313bb149519a2681dbdefcdac1f0de`). No push, no deploy.

## 1. Native 26.3 assets in the site

- Imported the real Minecraft: Java Edition 26.3 client resource files into
  `app/assets/` with `tools/import-assets263.mjs` (re-runnable with
  `--from=<extracted client/assets> --out=app/assets`).
- Provenance is in `app/assets/asset-manifest.json`: `minecraftVersion: 26.3`,
  `assetIndex: 34`, `clientJarSha1:
  e877b6a07acd633fb3bb475002175cec036e7b87`, `layoutVersion: 4`.
- Bundle size: **18,691 files, 224,370,319 bytes** (213.98 MiB) on disk:
  - 4,195 textures, 4,192 models, 1,288 blockstates, 1,658 items, 2,042
    recipes, 11 font files, 115 particle files, 12 atlases, 45 equipment
    files, 4 texts, 4,961 sounds (`sounds/*.ogg`, 188,274,558 bytes), 146
    language files, 11 touch icons, 7 bundles (`models.json`,
    `entity-models.json`, `texture-index`, `gui-sprites`, `item-definitions`,
    `recipes`, `textures.bin`), `sounds.json`, `pack.mcmeta`, `pack.png`.
- Language files are gzip (`minecraft/lang/<code>.json.gz`), 94,278,991 bytes
  raw -> 18,477,664 bytes compressed. `FolderSource` in
  `app/js/asset-source.js` loads the `.json.gz` lazily and gunzips with pako on
  demand; existing language fallback is kept and `en_us` is not loaded twice.
- Sounds stay loose `.ogg` and load per event; `sounds.json` is lazy.
  `bundles/` gives `itemDefinitions()`, `recipes()`, block/item textures and
  entity models without scanning thousands of files at boot.
- Touch icons were synced to the official 26.3 `textures/gui/touch` set.
- Boot (`app/mc-boot.js`) probes `assets/pack.mcmeta` + manifest 26.3 through
  `createLocalAssetSource('assets/')` and uses the bundle first. The Mojang CDN
  path remains as the fallback when the bundle is missing.
- `tools/build-share.mjs` copies `app/assets` to `dist/assets` next to the
  built page; `tools/dev-server.mjs` serves `.gz` as `application/gzip`.
- Verification: `node tests/test-assets263.mjs` -> **68 passed, 0 failed**
  (counts, hashes, bundles, gzip decode, sounds, touch, `FolderSource`/local
  source, build-share/dev-server wiring).

## 2. Rust 26.3 chunk decoder live path

- New `rustcore/src/chunk26_abi.rs` (`k_chunk26_decode_into`,
  `k_chunk26_version`, `k_chunk26_error`) ports the strict 26.3
  chunk-column decoding rules of `app/js/protocol/chunk-modern.js`:
  byte bits-per-entry 0..32, single/indirect/direct palettes, fixed big-endian
  long arrays, palette bounds, local index bounds, VarInt length/range rules,
  direct u16 truncation, exact section count and no trailing bytes. No
  allocation: reads the input buffer and writes directly to the caller buffer.
- New `app/js/protocol/chunk-wasm263.js` runs the decoder on its own wasm
  instance (same isolation pattern as `codec-wasm263.js`) so allocations never
  touch the main arenas. Wired into `parseChunkColumn`,
  `parseChunkColumnValidated` and `Chunk263.decodeColumn`.
- Opt-out: `?chunk=js` or `MC_CHUNK_WASM=false` forces the JS decoder; any wasm
  failure falls back to JS.
- Verification: `node tests/test-chunk-wasm263.mjs` -> **213 passed, 0 failed**.
  Covers both real 26.3 fixture frames (all 48 sections), synthetic
  indirect/direct/single widths including 32-bit and truncation, 24 mixed
  sections, exact Rust error codes, live `parseLevelChunkSections` /
  `parseChunkColumnValidated` / `Chunk263.decodeColumn`, and the forced JS path.
- Speed in that test: JS **0.439 ms/column**, wasm **0.143 ms/column**
  (about 3.1x faster), 150x2 columns.

## 3. Section batching live path

- Added `app/js/render/section-batches.js` (adapted from the friend repo's
  client half): 3x3x3 section buckets, same layer + LOD only, solid and cutout
  merge, translucent never merges, vertex source retention, input/output blob
  codec, 1/1024 grid position re-encode metadata, model matrix
  (`batchModelMatrix`), invalidation, churn/settle/retry timers and a 32 MiB
  GPU byte cap.
- Worker: `app/js/render/mesh-service.js` handles `{type:'batch', id, blob}`
  with `k_section_batch_build` on `WasmSection263.buildBatch`, returning
  `{type:'batch', id, blob}` with the output buffer transferred, or an
  explicit `unsupported`/`failed` reply (never throws). `MeshPool` sends a
  batch request to the least-busy worker and routes the reply; it does not
  change the build queue.
- Renderer/game: `renderer.js` keeps the batch cache per renderer, registers
  section snapshots with the real world origin including `MIN_Y = -64`
  (fixed during testing), accepts/fails batch replies, disposes old GPU
  meshes, draws ready batches first with `FORMAT.terrain` indexed meshes and
  `batchModelMatrix`, then draws only uncovered sections, and keeps the
  per-section path for translucent terrain. `game.js` sets `batchPool` when
  the mesh pool is created, adopted, or recreated after a graphics device
  swap, and routes batch replies from the worker.
- Fallback rules: in-flight, dirty or missing buckets use the old per-section
  draws; a worker without the batcher disables batching and frees retained
  source bytes; `?batch=off`, `?batch=0` or `MC_SECTION_BATCH=false` opts out.
- A changed member bucket resets its retry timer so it rebuilds on the next
  frame; failed buckets keep the 900 ms retry delay.
- Verification: `node tests/test-section-batch263.mjs` -> **77 passed, 0 failed**
  on a real 26.3 stone/glass/water/short-grass 3x3 chunk scene using
  `app/assets`: Rust batch parity (vertex counts, triangle counts, indices,
  every vertex position within the 1/1024 grid and all 14 non-position bytes
  exact), 9 sections -> 1 solid batch + 1 cutout batch, renderer draw-path
  counts with synchronous and async pools (2 batch draws vs 18 per-section +
  9 translucent fallback draws), batch/model-matrix values, invalidation and
  disposal, no-pool fallback, unsupported-disable, and the worker batch
  protocol.
- `tests/test-mesh-wasm263.mjs` still passes: **64 passed, 0 failed**
  (818 real sections, Rust 0.637 ms/section vs JS 1.849 ms/section, 2.90x).
- Limits: the mesh worker in the share build gets the wasm bytes inlined, so
  batching is active there. The unbundled dev worker module does not inline
  those bytes; if its `WasmSection263` is absent the worker replies
  `unsupported` and the renderer uses the per-section path (the dev worker
  still builds sections in JS). No live browser play-through was recorded in
  this environment; renderer checks use a stub device in Node.

## 4. Licensing and notices

- Root `NOTICE` rewritten and root `THIRD_PARTY_NOTICES.md` added.
- `LICENSE` / `app/LICENSE-MinecraftJS` are GPL-3.0. The project is GPL-3.0,
  **except** the bundled Minecraft 26.3 assets under `app/assets/`, which are
  Mojang Studios / Microsoft property, extracted from the official 26.3 client
  jar and subject to the Minecraft EULA / Mojang asset terms (not GPL).
- Friend code attribution (Gravrust 26.3, checkout commit `01c724b1`):
  `rustcore/src/mc_render/`, `section_abi.rs`, `section_batch_abi.rs`,
  `models_abi.rs`, `app/js/render/mesh-wasm263.js`, `section-batches.js`, and
  batch routing in `mesh-service.js`. `package.json` in the provided friend
  checkout declares `GPL-3.0-only`; the checkout had **no standalone LICENSE
  file**. The friend's `THIRD_PARTY_NOTICES.md` only listed
  `qrcode-generator` 2.0.4 (MIT), which this repo does not use or bundle.
- pako 2.2.0 (`app/js/lib/pako.esm.mjs`) is MIT AND Zlib; its header is kept
  and it is listed in `THIRD_PARTY_NOTICES.md`. Previously existing
  MinecraftJS 1.8.9 (GPL-3.0), 1.20.6 parity notes and Pumpkin design
  attribution are kept and updated.
- Updated user-facing claims in `README.md`, `app/index.html`, `main.pjs`,
  `app/adapter/mojang-source.js`, `app/adapter/mc-versions.js`,
  `docs/index.html`, `docs/operator-notes.md`, `docs/rust-core-26.3.md` and
  `docs/SPEC.md`; regenerated doc HTML with `node tools/build-docs.mjs`.

## 5. Tests and build

- New tests added to `tests/test-263-all.sh`: `test-chunk-wasm263.mjs`,
  `test-assets263.mjs`, `test-section-batch263.mjs`.
- Focused runs before the full suite:
  - `test-assets263.mjs` — 68 passed, 0 failed
  - `test-chunk-wasm263.mjs` — 213 passed, 0 failed
  - `test-section-batch263.mjs` — 77 passed, 0 failed
  - `test-chunk263.mjs` — 479 passed, 0 failed
  - `test-mesh-wasm263.mjs` — 64 passed, 0 failed
  - `test-oracle263.mjs` seed42 — 612 passed, 0 failed
  - `test-oracle263.mjs` seed0 — 647 passed, 0 failed
  - `test-touch.mjs` — 95 checks, 0 failed
  - `test-shared-facade.mjs` — 11 checks passed (after build-share)
  - `test-bundle-worldgen.mjs` — PASS, 7 chunks identical
  - `test-gen263-worker.mjs` — pass
- Full suite: `bash tests/test-263-all.sh` — see result below.
- `node tools/build-share.mjs` succeeded and wrote `dist/play.html`
  (14,801,549 bytes), `dist/modules/`, `dist/data/` and `dist/assets/`.
  `test-shared-facade.mjs` passed all 11 checks including the built page.
  Generated `dist/` is not in the zip (rebuild with `npm run build:share`).

- **Full suite result:** `bash tests/test-263-all.sh` completed with **EXIT:0**.
  All 84 test sections in the script passed (output log 4,193 lines; no failed
  section). The new asset, chunk-decoder and section-batching gates were
  included in that run and passed.

## 6. Zip contents and exclusions

`mcjs-26.3-assets-rust.zip` contains the project source snapshot including
`app/assets/`, the Rust source and prebuilt `app/mcrs/pkg/mcjs_core.wasm`
(1,494,147 bytes, 299 exports), tests, tools, docs and notices. Excluded:
`.git`, `.friend-repo`, `.audit-task10`, `node_modules`, `rustcore/target`,
`dist` (generated), logs and the zip itself.

## 7. Needed from Rohan

1. **Subagent limit:** the requested 10 parallel subagents could not run.
   Spawning returned `429 turn_spend_limit` ("Subagent limit reached for this
   account for the next hour"). The work was done in the main agent only. To
   use parallel subagents in the next round, raise or reset that limit.
2. **Bundled Minecraft assets:** confirm that distributing the extracted 26.3
   resource files in this zip is acceptable under your Minecraft EULA / Mojang
   terms. `NOTICE` and `THIRD_PARTY_NOTICES.md` state that these assets are not
   GPL and belong to Mojang/Microsoft.
3. **Gravrust license file:** the provided friend checkout declares
   `GPL-3.0-only` in `package.json` but has no LICENSE file. If you have the
   authoritative license text or repository URL, add it so attribution is
   complete; if the friend code is under different terms, tell me before
   redistribution.
4. **Live browser check:** open the built page (or run `npm run dev`) on a
   machine with WebGPU/WebGL2 and play a short session to verify the new
   assets, chunk decoder and batching in a real browser. No browser UI run or
   live 26.3 server test was done here.
