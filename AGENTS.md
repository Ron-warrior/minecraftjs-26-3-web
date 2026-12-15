# AGENTS.md — read this first

MCJS 26.3 is our own Minecraft-like browser game: JavaScript plus a Rust/WebAssembly core, singleplayer in the browser, all mods and features are here. Live site: https://minecraftjs-26-3-web-7nnkbz.freebuff.site/play (downloads under /downloads/<name>.zip). Everything runs in the cloud; never run anything on the owner's PC.

## Where things live

- `app/js/local/server.js` — the local singleplayer server (world, chunk load, ticks, entities, save).
- `app/js/local/gen-service.js`, `gen-worker-src.js`, `gen-bundle.js` — the worldgen worker and its bundle. `gen-worker-src.js` and `gen-bundle.js` are GENERATED files (the bundle embeds the wasm as base64). Never edit them by hand; rebuild with `node tools/build-gen-bundle.mjs`.
- `app/js/local/vanilla26/engine-wasm263.js` and `sim-wasm263.js` — the bridges that call the Rust wasm for real game code (mesh, light, physics, fluids, ticks, redstone, terrain, ...).
- `app/js/local/chunkio.js`, `app/js/world/anvil.js`, `app/js/render/mesh-service.js` — saves, chunk data, mesh upload.
- `rustcore/src/*.rs` — the Rust core (`d263`, `terrain`, `carver`, `aquifer`, `surface`, `nether`, `nether_cave`, `end`, `features`, `structures`, `convert`, `fluids`, `ticks`, `redstone`, `physics`, `mesher`, `light`, `codec`, `entity`). Build: `node tools/build-rust.mjs` -> `app/mcrs/pkg/mcjs_core.wasm`.
- `app/js/assets.js`, `app/js/game/`, `app/js/render/`, `app/js/world/` — the client (assets, screens, physics, renderer, chunks).
- `app/data/`, `app/modules/` — 26.3 data tables and mod code. Plain data; do not change it without a parity check.
- `docs/` — notes and specs. `rustcore/TERRAIN_R7A2.md` documents the surface/nether/end stage.
- `tests/` — Node gates (`bash tests/test-263-all.sh`, takes several minutes: run it in slices) and `tests/test-*-parity*.mjs` parity suites.
- `rustcore/tools/*-diff.mjs` — Rust-vs-JS parity harnesses (d263-diff, terrain-diff, features-diff, structures-diff, surface-diff, nether-diff, end-diff, mesh-diff, physics-diff, fluids-diff, redstone-diff, codec-diff, entity-diff, carver-diff, aquifer-diff). Run the ones for the files you touched and get 0 differences.
- `?terrain=js`, `?features=js`, `?structures=js`, `?convert=js`, `?mesh=js`, `?physics=js`, `?fluids=js`, `?redstone=js` switch a stage back to the JS path in the app for comparison.
- `docs/CODE_GRAPH.md` — how to build and query the Graphify code graph (helps find code fast), and `docs/HANDOFF.md` is an old note about Iris shaders, not the current task.

## Rules

1. Keep the live site booting and playing. Never change blocks, biomes or the save format without a parity check that fails first.
2. Rust output must be bit-identical to the JS path wherever a JS version exists. Where none exists, keep it deterministic and snapshot-test it.
3. Do not push to GitHub from a chat (there are no credentials). Hand work over as a zip named for the piece, put it in `dist/downloads/`, first download every zip currently under the live `/downloads/` so older ones survive, deploy, then check the zip returns 200 with matching sha256 and `/play` returns 200. Report zip URL, size, sha256, files changed, harness numbers and what is not done.
4. Use as many subagents as the chat allows; split big pieces.
5. Snapshots and parity checks are the truth. Say plainly what was not done or is only approximated.
