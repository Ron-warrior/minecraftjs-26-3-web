# MinecraftJS 26.3 (web client)

A browser client for Minecraft: Java Edition 26.3 (protocol 777), built on the
vendored MinecraftJS 1.8.9 base (`app/LICENSE-MinecraftJS`, GPL-3.0). Single
modern mode only — no legacy protocol support, no version switch. Official
Mojang assets (textures, models, sounds) load at first launch from Mojang's
CDNs, are sha1-verified, and are cached in the browser (IndexedDB). No Mojang
bytes are shipped in this repo.

Singleplayer is the working path: an integrated local server with seeded
worldgen, survival and creative play, mobs, redstone, containers, and kv
persistence. Multiplayer (protocol 777) exists in code but is not verified
against a live 26.3 server — it needs a real server and sign-in to test.

Graphics: WebGPU is the default. If the WebGPU device is lost, the client
saves WebGL 2 as the choice and reloads once onto WebGL 2. WebGL 2 shader
packs and the WebGPU Iris path both stay available in Options.

## Run it

```sh
npm install
npm run dev          # dev server on http://127.0.0.1:3000 (serves app/)
npm run build:share  # writes dist/play.html — one self-contained file to share
npm test             # Node-side 26.3 checks (needs tests/fixtures oracle data)
```

`npm run dev` serves `app/index.html` through `tools/dev-server.mjs`. That
server injects the storage and fetch stand-ins the boot code expects, the same
ones the host page (`main.pjs`, `imports/`) provides in production. A plain
static server is not enough for the dev page.

`dist/play.html` from `npm run build:share` needs no server at all. Open it
directly or send it to someone; it downloads Mojang assets on first launch
exactly like the dev page.

## Folder layout

| Folder | What lives there |
| --- | --- |
| `app/` | The game itself. `index.html` is the dev entry page; `mc-boot.js` is the boot sequence (ownership gate → assets → game). `adapter/` loads Mojang assets and converts models. `js/` is the engine (world, render, gfx, net, gui, game, local singleplayer server, audio, platform, util, debug). `data/` holds the vendored 26.3 data tables (JSON, fetched at runtime) plus the 1.8.9 base tables the engine still loads. `mcrs/` is the Rust/WASM core plus its JS loader and the built `mcrs_core.wasm`. |
| `tools/` | Build and dev scripts. `build-share.mjs` packs the game into one shareable file. `dev-server.mjs` serves `app/` locally with the storage/fetch stand-ins the page needs. `build-wasm.mjs` and `build-gen-bundle.mjs` rebuild the WASM core and the worldgen worker bundle. |
| `tests/` | Node-side checks against the real Java server captures. `fixtures/` holds the test data those checks need (oracle captures, extracted 26.3 data, Java probe sources). Browser smoke, bench, and verify scripts also live here (`share-smoke.mjs`, `boot-check.mjs`, `bench/`, `verify-*.mjs`, `test-webgpu-fallback.mjs`). |
| `docs/` | Project notes. Read `docs/operator-notes.md` first. `docs/SPEC.md` is the spec, `docs/CURRENT_TASK.md` the latest task log, `docs/HANDOFF.md` the Iris/WebGPU handoff, `docs/263-MIGRATION.md` the migration history. |
| `imports/` | Host plugins declared by `main.pjs` (`kv-plugin`, `super-fetch-plugin`). These are provided by the hosting page, not by this server. |

Root files: `package.json` (scripts + esbuild), `package-lock.json`,
`main.pjs` (host metadata and plugin imports), `.gitignore`.

Not in git (see `.gitignore`): `dist/` and `artifacts/` (generated output —
rebuild or delete at any time), `external/` (large downloaded reference trees:
Java tooling, server captures, decompiles, shader-pack work — the game and
`npm test` do not need this folder. Only the by-hand regeneration scripts
`tests/gen-*.mjs`, `tests/oracle-263-chunks.mjs`, and `tests/mcrs-agree.mjs`
read from it), and
`node_modules/` (reinstall from the lockfile).

## Tests

`npm test` runs `tests/test-263-all.sh`: the 26.3 native gates (states, blocks,
registries, item defaults and stacks, block-entity/entity-data, shapes,
blockstates, visual, render, mesher, world, chunk, oracle seed 42 and seed 0,
generator, features) plus the chunk/config packet self-tests. It needs the
oracle captures in `tests/fixtures/263-oracle-seed42.*` and
`tests/fixtures/263-oracle-seed0.*`, which are checked in. The visual,
blockstate, mesher, and render gates read checked-in test data in
`tests/fixtures/assets263/` and `tests/fixtures/blockCollisionShapes-render.json`;
that data is for tests only and does not ship in the game.

Other kept checks, run by hand:

- `tests/test-biomes263.mjs`, `tests/test-bundle-worldgen.mjs`,
  `tests/test-gen-sp.mjs`, `tests/test-jrandom-limbs.mjs`,
  `tests/test-noise263.mjs`, `tests/test-terrain263.mjs`,
  `tests/test-multichunk263.mjs` (uses the `tests/ourchunk263.mjs` helper),
  `tests/test-batch-cache.mjs`,
  `tests/test-drawskip.mjs`, `tests/test-webgpu-fallback.mjs` — extra Node checks.
- `tests/verify-webgpu-fallback.mjs` and `tests/verify-live-loss-reload.mjs` —
  browser checks for the WebGPU-loss fallback. They need the dev server and a
  browser with Playwright; see the headers in those files.
- `tests/share-smoke.mjs`, `tests/boot-check.mjs`, `tests/bench-gpu.mjs`,
  `tests/bench/*.js` — browser smoke and bench scripts, run by hand.
- `tests/gen-*.mjs` — regenerate the `app/data/mc263-*.json` tables from the
  reference tree in `external/`; `tests/oracle-263-chunks.mjs` recaptures the
  oracle fixtures from a Java server; `tests/mcrs-agree.mjs` is an in-worker
  agreement sweep, not a plain Node script.

## Rules for new files

- Game code goes in `app/`. New engine modules go in the matching `app/js/`
  subfolder (world, render, gfx, net, gui, game, local, audio, platform,
  util, debug).
- Runtime files the page fetches (data tables, the WASM core) are referenced
  relative to the page in `app/`, so keep that in mind when you add one.
- Build and dev scripts go in `tools/`. Checks go in `tests/`; their data
  goes in `tests/fixtures/`.
- Never edit generated files by hand: `app/js/local/gen-bundle.js`,
  `app/mcrs/pkg/mcrs_core.wasm`, and everything in `dist/` and `artifacts/`.
  Rebuild them with the scripts in `tools/`.
- Large downloads and reference material go in `external/`, never in `app/`.
- One-off probes and scratch comparisons do not stay in `tests/`. If a check
  matters, name it `test-*.mjs` and wire it into `tests/test-263-all.sh` or
  list it above.
