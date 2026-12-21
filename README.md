<p align="center">
  <img src="docs/media/banner.jpg" alt="Blocky voxel landscape banner" width="100%">
</p>

<h1 align="center">MinecraftJS 26.3</h1>

<p align="center">
  <strong>A modern Minecraft: Java Edition 26.3 client that runs in your browser.</strong><br>
  Singleplayer first. WebGPU by default. A Rust/WebAssembly core for world generation, simulation, rendering and saves.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Minecraft-26.3-2f855a?style=for-the-badge" alt="Minecraft 26.3">
  <img src="https://img.shields.io/badge/Protocol-777-2563eb?style=for-the-badge" alt="Protocol 777">
  <img src="https://img.shields.io/badge/WebGPU-Default-7c3aed?style=for-the-badge" alt="WebGPU default">
  <img src="https://img.shields.io/badge/WebGL2-Fallback-0f766e?style=for-the-badge" alt="WebGL 2 fallback">
  <img src="https://img.shields.io/badge/JavaScript-Browser_Game-f59e0b?style=for-the-badge" alt="JavaScript">
</p>

> **Official 26.3 assets are bundled locally.** The real 26.3 textures, models, blockstates, items, recipes, font, sounds, languages and touch icons live in `app/assets/` and load lazily from the page. If the bundle is missing, the client falls back to downloading SHA-1-checked assets from Mojang's servers and caching them in your browser. The assets belong to Mojang/Microsoft; see [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## ✨ Highlights

| Area | What you get |
|---|---|
| **Play** | Singleplayer worldgen, survival and creative play, mobs, redstone, containers, and browser persistence. Live 26.3 worlds run over y = -64..319 (24 sections). |
| **Graphics** | WebGPU is the default renderer. If the GPU device is lost, the client saves WebGL 2 and reloads once. |
| **Rust core** | `app/mcrs/pkg/mcjs_core.wasm` (1,494,147 bytes, 299 exports) runs live terrain stages, decoration, structures, conversion, fluids, redstone, mesher, section batching, strict 26.3 chunk decoding, light, player physics and the NBT/chunk save codec. |
| **Share** | `npm run build:share` writes `dist/play.html` plus `dist/modules/`, `dist/data/` and `dist/assets/`; `node tools/build-share.mjs --inline` embeds the modules in one HTML file (the assets folder still travels beside it). |
| **Bundled assets** | `tools/import-assets263.mjs` imports the real 26.3 resource files into `app/assets/` (146 gzip language files, lazy loose `.ogg` sounds, texture/model bundles). `FolderSource` loads them first and the Mojang CDN is only a fallback. |
| **Modern only** | Minecraft 26.3 / protocol 777 only. No legacy protocol switch. |
| **Tested data path** | Node checks compare worldgen, rendering, shapes, packets and registry data against real Java captures. |

## 🚀 Quick start

### One shareable page

```sh
npm install
npm run build:share
```

Open `dist/play.html` in a modern browser, or send `dist/play.html` together with `dist/modules/` and `dist/data/` to someone else. For a single HTML file with the modules embedded, run:

```sh
node tools/build-share.mjs --inline
```

The page loads the bundled 26.3 assets from `dist/assets/` on first launch and caches them in the browser. If that folder is absent, it downloads and caches the official assets from Mojang instead.

### Development server

```sh
npm install
npm run dev
```

Open `http://127.0.0.1:3000`.

`npm run dev` uses `tools/dev-server.mjs`. That server adds the storage and fetch stand-ins required by the page. A plain static file server is not enough for the development page.

## 🎮 Status

**Works today**

- Singleplayer with an integrated local server and seeded 26.3 world generation.
- Survival and creative play, mobs, redstone, containers and browser persistence (IndexedDB / kv).
- WebGPU rendering with automatic WebGL 2 fallback after device loss.
- Modular page: the core page loads first, and the singleplayer and multiplayer parts download only when you open them.
- WebGL 2 shader packs and the WebGPU Iris path in Options.
- Native 26.3 Nether and End generation through the same worker/wasm pool as the Overworld: Rust `nether26_*` (its chunk call runs the 26.3 `minecraft:nether_cave` carver) and `end26_*` stages over their real 26.3 dimension height (height 256, min_y 0 = y 0..255, sections 4..19). The Nether fills its logical height 128 (y 0..127, sections 4..11) with its material rules and caves. The End fills the full 256 height (y 0..255, sections 4..19) with exact vanilla 26.3 outer islands (`EndIslandFunction` + `SimplexNoise`/`LegacyRandomSource`) and exact `TheEndBiomeSource` biome selection; `structures2`/overlays still build above the terrain (End cities to y 177). Chunks carry native 26.3 states in `sections263`. `?nether=js` and `?end=js` select the old legacy JS generators.
- Rust/WASM paths for terrain, decoration, structures, block-state conversion, fluids, block ticks, redstone, mesher, section batching, 26.3 chunk decoding, light, player physics, the NBT/chunk save codec and the entity kernels (generic mobs, item drops, projectiles). URL flags select the JS paths for comparison: `?terrain=js`, `?carve=js`, `?aquifer=js`, `?surface=js`, `?features=js`, `?structures=js`, `?structures2=js`, `?convert=js`, `?fluids=js`, `?redstone=js`, `?mesh=js`, `?chunk=js` (or `MC_CHUNK_WASM=false`), `?batch=off` (or `MC_SECTION_BATCH=false`), `?physics=js`, `?codec=js`, `?mobs=js`, `?items=js`, `?proj=js`, `?nether=js`, `?end=js`. See [`docs/rust-core-26.3.md`](docs/rust-core-26.3.md) for the full live/harness/JS map.
- Bundled 26.3 assets with lazy loading: local-first boot (`app/mc-boot.js` `FolderSource`), gzip language files decoded on demand with pako, loose `.ogg` sounds and `sounds.json` fetched only when a sound plays, item/projectile/equipment lists built from the bundle, and an asset manifest with provenance and hashes. The chunk decoder runs in its own wasm instance (`app/js/protocol/chunk-wasm263.js`), and terrain sections merge into 3x3x3 batches in the mesh worker (`app/js/render/section-batches.js`), falling back per section when a bucket is not ready.
- Full 26.3 content table: 1,360 live block rows (the 341 legacy rows plus 1,019 new 26.3 rows, ids 343..1361), 1,737 live item rows with all 1,658 official 26.3 item names, 1,266 crafting recipes, 116 cooking recipes, 351 stonecutting recipes, 30 smithing recipes and 1,201 block loot tables. Legacy ids 0..342 keep their 1.8 names for old saves. Campfire cooking recipes are loaded and placed campfires cook in four slots (600 ticks per item, pop-out drops, saved state) through the campfire screen. See `docs/full-263-audit.md`.
- Canonical legacy-to-26.3 ID mapping (`app/js/world/ids263.js`): maps legacy 1.8 block cells to real 26.3 block states, legacy item ids/metadata to real 26.3 item names, ids and data-component defaults, and legacy mob/projectile ids to 26.3 entity types. Live naming, inventory helpers and 26.3 block reads use this layer. `tools/check-registry263.mjs` and `tests/test-registry-consistency263.mjs` keep the 26.3 block/item/entity registries consistent.

**Not verified yet**

- Multiplayer exists in code for protocol 777 (`app/js/net/connection.js`, `app/js/net/tcp.js`), but it has not been verified against a live 26.3 server. That test needs a real server and sign-in.
- The Rust entity kernels (`entity_*`) now run live for eligible mobs, item drops and projectiles through `app/js/local/vanilla26/entity-wasm263.js` when the entity is inside its 32x48x32 grid (the player's chunk plus the adjacent -X/-Z chunk, y from playerY-16 to playerY+31); other entities and special mob paths use the JS fallback (`?mobs=js`, `?items=js`, `?proj=js` force JS). Projectiles are sent one row per call; arrow hit checks stay in JS after the kernel moves/sticks them, stuck or tipped arrows fall back to JS, and snowballs/eggs fall back while live mobs exist. Boat physics stays in JS because the live boat collides through entities, moving pistons and the world border, which the Rust boat kernel does not read.
- The live entity Rust paths and the legacy-to-26.3 gameplay/inventory mapping are covered by Node tests; a full in-browser play-through of the new paths has not been recorded yet.

## ⚠️ Known limits

- **Gameplay still reads legacy 1.8 cells at the lowest layer.** Live 26.3 chunks keep a native `sections263` copy (real 26.3 global states from the 35,723-state palette). The canonical mapping layer `app/js/world/ids263.js` now converts live block cells, inventory stacks and mob ids to real 26.3 blocks, states, items and entity types. The live server's item naming and save item names go through it, and 26.3 stack/inventory view helpers (`stack263Of`, `normalizeItem263`, `inventory263`) are exposed on the server. Most simulation code still stores 1.8 cells and item damage values internally; 26.3-only blocks and properties fall back to mapped legacy stand-ins where the 1.8 simulation has no equivalent.
- **Live Rust entity limits.** All 51 live mob types, item drops, arrows, snowballs, eggs and stuck arrows now run on the Rust entity kernels across the whole loaded world, with no spatial window that forces a JS fallback. The bridge buffers hold up to 512 live mobs, 512 item drops and 512 projectiles each; above that the safety JS fallback is used. Rust reads the real 26.3 loot tables for mob deaths (burning deaths use the furnace-smelt rule) and removal-only deaths emit remove flags without loot. Limits: Rust live death context passes killer, looting and vehicle as zero (player kills use the JS `kill` path with the same real 26.3 tables), and the wasm host still uses defaults for player look direction, the mob-griefing gamerule and villager inventory stock. Live `Mobs.hurt` stays JS (rows are rebuilt from live mob state each tick), and player damage from Rust events goes through the normal JS `damage()` pipeline.
- **Native map_chunk fields are raw u16.** Each present native section is sent as raw uncompressed u16 states in extra `map_chunk` fields (`nativeData` / `nativeBitMap`). That is bigger than palette-compressed 26.3 packets, and the live wire is the 1.8-style `map_chunk` layout with two extra fields, not protocol-777 chunk packets.
- **Saves keep both 26.3 and legacy data.** Worlds save in IndexedDB JSON (`saveFormat 2`) with base64 `level.dat` and region `.mca` payloads. Chunks store the 24-section legacy cells plus a `Freebuff` palette; native 26.3 chunks (Overworld, Nether and End) also save `sections263` with matching `minY`/`height` in `Freebuff` and restore it on reload. Old saves without native data still load through the legacy path. `?codec=js` and `?convert=js` keep their JS fallbacks. A full vanilla 26.3 world round-trip is not supported.
- **`mossy_deepslate_bricks` has no native state id.** It is absent from the captured 26.3 block registry (`app/data/mc263-blocks.json`). The mapping layer never emits it as a 26.3 block; `cracked_deepslate_bricks`, `deepslate_bricks`, `cracked_deepslate_tiles` and `deepslate_tiles` are the real 26.3 blocks. `tools/check-registry263.mjs` checks this.
- **1.8 worlds keep the 1.8 generator and y = 0..255.** Only 26.3 worlds use the 26.3 generator and y = -64..319; in 26.3 worlds the Nether and End use their real 26.3 dimension height (height 256, min_y 0 = y 0..255, sections 4..19). The Nether native stage fills its logical height 128 (y 0..127, sections 4..11). The End native stage fills the full 256 height (y 0..255, sections 4..19) with exact vanilla outer islands and biomes; structures2/overlays still build above the terrain (End cities to y 177).
- **Biome colours and effects use 26.3 data on the live path.** `app/js/world/biomes263.js` supplies 26.3 names, ids, placement and structures, and native 26.3 biome id columns now reach the client (`Chunk.biomes263`, `World.getBiome263`, mesh slices) so the mesher tints, sky/fog/cloud/water-fog colours and map colours use the vanilla 26.3 biome effects with the legacy 1.8 palette (`app/js/world/biomes.js`) only as fallback for 1.8 saves/worlds. Weather rain/snow type, shader/entity temperature reads and the F3 biome line use the same 26.3 biome data through `app/js/world/biome-live263.js`, with the 1.8 table as fallback. See `docs/biome-colours.md`.
- **Structure coverage.** Live Rust stages cover all 21 vanilla 26.3 structure sets / 52 structure types, built from the real 1,511 26.3 `.nbt` templates, 245 template pools and 40 processor lists (jigsaw placement, processors, block entities, chest loot and mobs, per-def biome/dimension gates). Item 11 adds a real Beardifier terrain-adaptation pass in the JS and Rust terrain paths (`final_density`'s `minecraft:beardifier` node; `beard_thin`, `beard_box`, `bury`, `encapsulate` and junction terms), and real `sculk_patch`/`scattered_ore` behaviour plus the aquifer global fluid picker in JS and Rust. Remaining approximations: `ocean_monument` stays procedural, waterlogging neighbour fill is not reproduced, and loot/spawn details use small approximations. `?structures=js` keeps the JS fallback, `rustcore/tools/structures3-diff.mjs` compares placement against fixture rules and Rust-vs-JS bytes, and `tests/test-structures3-263.mjs` checks real seeds.
- **Nether/End limits.** Live Nether and End terrain, caves/material rules (Nether) and biomes come from the native Rust stages (verified by `nether-diff.mjs` / `end-diff.mjs`: 420 chunks over 5 seeds each; `end-diff.mjs` also compares every block and biome bit-for-bit against the pure-JS 26.3 reference `end-ref263.js` with 0 differences). Both dimensions use their real 26.3 dimension height (height 256, min_y 0 = y 0..255, sections 4..19). The Nether fills its logical height 128 (y 0..127, sections 4..11). The End fills the full 256 height (y 0..255, sections 4..19) with exact vanilla 26.3 outer islands (`EndIslandFunction`, `LegacyRandomSource(seed).consumeCount(17292)` + `SimplexNoise`, -12..12 grid, >4096, <-0.9) and exact `TheEndBiomeSource` selection (4096 chunk^2 center, erosion `end/islands` at chunk-center samples, thresholds 0.25 / -0.0625 / -0.21875); structures2/overlays write End cities above the terrain up to y 177. Nether/End chunks save in the 26.3 section format (`sections263` plus `minY = 0` / `height = 256` in `Freebuff`) and reload with their native 26.3 sections; old legacy-cell Nether/End saves still load through the legacy path. The old JS generators (`nethergen.js`, `endergen.js`) remain only as fallbacks and via `?nether=js` / `?end=js`.

## ⏱️ Startup speed

These are real timings measured on 2026-12-16 in the cloud browser preview, not estimates or old WAT-era numbers. Conditions:

- Cloud browser preview: Chrome 158 on Windows x64, viewport/canvas 1024×693, devicePixelRatio 1, page graphics API WebGL2. The preview exposed hardware WebGL2 (`ANGLE (Intel, Intel(R) UHD Graphics ... Direct3D11 ...)`), **not** SwiftShader software WebGL2; the preview tool does not allow launch flags, so these are not software-WebGL2 numbers.
- Render distance set to 4 before world creation (`settings.renderDistance = 4`).
- New singleplayer world, seed 62, 8 generation workers.
- Local dev server reached through a temporary tunnel because the preview could not reach the local host directly. Tunnel latency inflates the uncached page load.

Measured results:

| What | Measured |
|---|---:|
| Seed 62 world: loading screen dismissed (`doneLoadingTerrain: true`, 12 chunks), warm page/module cache | **9.0 s** after clicking Play |
| Seed 62 world: all 81 chunks loaded, same run | **17.6 s** |
| Seed 62 world: first run, in game (35 chunks) | **8.0 s** after clicking Create |
| Seed 62 world: first run, all 81 chunks | **27.2 s** |
| First uncached title screen over the tunnel (about 250 module/asset requests) | **85.1 s** (upper bound) |

Final `genStats()` for the warm-cache run: `workers: 8`, `initMs: 371`, `fast: 13`, `decorated: 72`, `chunksPerSec: 2.21`, `msPerFast: 646.5`, `msPerDecorated: 342.8`, `cpuPerDecorated: 342.8`, `mainThread.blockedMs: 493`. Per decorated chunk: terrain 192 ms over 2.92 terrain chunks, features 65 ms, structures 84.5 ms, convert 1.5 ms. `aquifer`/`surface`/`carver` each ran 213 Rust chunks and 0 JS chunks; `lightStats` 206 Rust / 0 fallback; `physicsStats` 628 ticks / 628 Rust / 0 fallback. The seed 62 `structures2` count was `{chunks: 81, placed: 6, blocks: 955, starts: 1}`.

The first run's stable 81-chunk stats were `cpuPerDecorated: 458.5`, terrain 200.8 ms over 3.25 terrain chunks, features 56.2 ms, structures 201.1 ms, convert 2.1 ms, with `aquifer`/`surface`/`carver` at 263 Rust chunks / 0 JS. In both runs the page reported `wasm.mesh: false` with `meshError: "26.3 mesh assets unavailable"` and `meshStats.builds: 0`, so these numbers measure worldgen/server startup, not rendering.

## 🗂️ Repository map

| Path | Purpose |
|---|---|
| [`app/`](app/) | The game. Entry page, boot flow, engine, data tables, and Rust/WASM core. |
| [`app/js/`](app/js/) | Engine modules: world, render, gfx, net, GUI, game, local server, audio, platform, util, and debug. |
| [`app/data/`](app/data/) | 26.3 data tables plus the 1.8.9 base tables still used by the engine. |
| [`app/mcrs/`](app/mcrs/) | Rust/WASM core (`pkg/mcjs_core.wasm`), WAT fallback, JavaScript loader, and built WASM file. |
| [`tools/`](tools/) | Build and development scripts. See `build-share.mjs`, `dev-server.mjs`, `build-gen-bundle.mjs`, `build-rust.mjs`, and `build-docs.mjs`. |
| [`rustcore/`](rustcore/) | Rust source for the core and the `tools/*-diff.mjs` parity/snapshot harnesses. |
| [`tests/`](tests/) | Node checks, browser smoke tests, benchmarks, and checked-in fixtures. |
| [`docs/`](docs/) | Project notes, parity map, Rust-core map, handoff notes, and migration history. |
| [`imports/`](imports/) | Host plugins declared by `main.pjs`. |

Generated or local-only folders are ignored by Git: `dist/`, `artifacts/`, `external/`, and `node_modules/`.

## 🧪 Tests

Run the main 26.3 checks:

```sh
npm test
```

This runs `tests/test-263-all.sh`: its direct Node commands (including `tests/test-nether-end263.mjs` for the native Nether/End wiring and flags) plus the `tests/test-parity-*.mjs` loop (30 files), about 10 minutes in this VM. It covers states, blocks, registries, items, entities, shapes, blockstates, visual and render checks, mesher, world, chunk, generator, features, structures, conversion, fluids, redstone, save/load, and the worldgen/terrain/convert diff gates.

Rust-vs-JS parity and snapshot harnesses live in `rustcore/tools/`:

```sh
node rustcore/tools/codec-diff.mjs
node rustcore/tools/physics-diff.mjs --no-build
node rustcore/tools/entity-diff.mjs --no-build
node rustcore/tools/features2-diff.mjs
```

`physics-diff.mjs` and `entity-diff.mjs` accept `--no-build` when the Rust toolchain is unavailable; `mesh-diff.mjs`, `physics-diff.mjs` and `entity-diff.mjs` otherwise run `node tools/build-rust.mjs` first. `node tools/build-docs.mjs --check` verifies that `docs/*.html` matches `docs/*.md`.

## 📚 Documentation

Start here:

- [`docs/parity.md`](docs/parity.md) — honest parity gap list vs vanilla Java 26.3.
- [`docs/rust-core-26.3.md`](docs/rust-core-26.3.md) — what runs in Rust live, what is harness-only, flags, stats and harness coverage.
- [`docs/worldgen-perf-26.3.md`](docs/worldgen-perf-26.3.md) — worldgen performance notes (earlier WAT-era numbers are historical).
- [`docs/operator-notes.md`](docs/operator-notes.md) — first read for operators and new contributors.
- [`docs/SPEC.md`](docs/SPEC.md) — project specification.
- [`docs/CURRENT_TASK.md`](docs/CURRENT_TASK.md) — latest task log.
- [`docs/HANDOFF.md`](docs/HANDOFF.md) — Iris and WebGPU handoff notes.
- [`docs/263-MIGRATION.md`](docs/263-MIGRATION.md) — migration history.

## 📏 Project rules

- Put game code in `app/` and build tools in `tools/`.
- Put checks in `tests/`; keep their data in `tests/fixtures/`.
- Do not hand-edit generated files: `app/js/local/gen-bundle.js`, `app/mcrs/pkg/mcjs_core.wasm`, `docs/*.html`, or anything in `dist/` and `artifacts/`.
- Rebuild generated files when sources change: `node tools/build-gen-bundle.mjs`, `node tools/build-share.mjs`, `node tools/build-docs.mjs`.
- Keep large downloads and reference trees in `external/`, which is not committed.
- Keep one-off probes out of `tests/`. Name lasting checks `test-*.mjs`.

## ⚖️ License and affiliation

This project is built on the vendored MinecraftJS 1.8.9 base under GPL-3.0. See [`app/LICENSE-MinecraftJS`](app/LICENSE-MinecraftJS).

This is a fan-made browser client. It is not affiliated with Mojang or Microsoft.
