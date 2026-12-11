<p align="center">
  <img src="docs/media/banner.jpg" alt="Blocky voxel landscape banner" width="100%">
</p>

<h1 align="center">MinecraftJS 26.3</h1>

<p align="center">
  <strong>A modern Minecraft: Java Edition 26.3 client that runs in your browser.</strong><br>
  Singleplayer first. WebGPU by default. One shareable HTML file when you want it.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Minecraft-26.3-2f855a?style=for-the-badge" alt="Minecraft 26.3">
  <img src="https://img.shields.io/badge/Protocol-777-2563eb?style=for-the-badge" alt="Protocol 777">
  <img src="https://img.shields.io/badge/WebGPU-Default-7c3aed?style=for-the-badge" alt="WebGPU default">
  <img src="https://img.shields.io/badge/WebGL2-Fallback-0f766e?style=for-the-badge" alt="WebGL 2 fallback">
  <img src="https://img.shields.io/badge/JavaScript-Browser_Game-f59e0b?style=for-the-badge" alt="JavaScript">
</p>

> **No Mojang files are bundled.** Official assets are downloaded from Mojang at first launch, checked with SHA-1, then cached in your browser.

## ✨ Highlights

| Area | What you get |
|---|---|
| **Play** | Singleplayer worldgen, survival and creative play, mobs, redstone, containers, and browser persistence. |
| **Graphics** | WebGPU is the default renderer. If the GPU device is lost, the client saves WebGL 2 and reloads once. |
| **Share** | `npm run build:share` creates one self-contained `dist/play.html` file. |
| **Modern only** | Minecraft 26.3 / protocol 777 only. No legacy protocol switch. |
| **Tested data path** | Node checks compare worldgen, rendering, shapes, packets, and registry data against real Java captures. |

## 🚀 Quick start

### Easiest: one shareable file

```sh
npm install
npm run build:share
```

Open `dist/play.html` in a modern browser, or send that one file to someone else. The first launch downloads and caches the official assets.

### Development server

```sh
npm install
npm run dev
```

Open `http://127.0.0.1:3000`.

`npm run dev` uses `tools/dev-server.mjs`. That server adds the storage and fetch stand-ins required by the page. A plain static file server is not enough for the development page.

## 🎮 Status

**Works today**

- Singleplayer with an integrated local server.
- Seeded world generation.
- Survival and creative play.
- Mobs, redstone, containers, and kv persistence.
- WebGPU rendering with automatic WebGL 2 fallback after device loss.
- Modular load: the core page loads first, and the singleplayer and multiplayer parts download only when you open them.
- WebGL 2 shader packs and the WebGPU Iris path in Options.

**Not verified yet**

- Multiplayer exists in code for protocol 777, but it has not been verified against a live 26.3 server. That test needs a real server and sign-in.

## 🗂️ Repository map

| Path | Purpose |
|---|---|
| [`app/`](app/) | The game. Entry page, boot flow, engine, data tables, and Rust/WASM core. |
| [`app/js/`](app/js/) | Engine modules: world, render, gfx, net, GUI, game, local server, audio, platform, util, and debug. |
| [`app/data/`](app/data/) | 26.3 data tables plus the 1.8.9 base tables still used by the engine. |
| [`app/mcrs/`](app/mcrs/) | Rust/WASM core, JavaScript loader, and built WASM file. |
| [`tools/`](tools/) | Build and development scripts. See `build-share.mjs`, `dev-server.mjs`, `build-wasm.mjs`, and `build-gen-bundle.mjs`. |
| [`tests/`](tests/) | Node checks, browser smoke tests, benchmarks, and checked-in test fixtures. |
| [`docs/`](docs/) | Project notes, spec, task log, handoff notes, and migration history. |
| [`imports/`](imports/) | Host plugins declared by `main.pjs`. |

Generated or local-only folders are ignored by Git: `dist/`, `artifacts/`, `external/`, and `node_modules/`.

## 🧪 Tests

Run the main 26.3 checks:

```sh
npm test
```

This runs `tests/test-263-all.sh`, including states, blocks, registries, items, entities, shapes, blockstates, visual and render checks, mesher, world, chunk, generator, features, and packet self-tests.

Additional checks that are run by hand are listed in the [Tests](tests/) folder and described in the project notes.

## 📚 Documentation

Start here:

- [`docs/operator-notes.md`](docs/operator-notes.md) — first read for operators and new contributors.
- [`docs/SPEC.md`](docs/SPEC.md) — project specification.
- [`docs/CURRENT_TASK.md`](docs/CURRENT_TASK.md) — latest task log.
- [`docs/HANDOFF.md`](docs/HANDOFF.md) — Iris and WebGPU handoff notes.
- [`docs/263-MIGRATION.md`](docs/263-MIGRATION.md) — migration history.

## 📏 Project rules

- Put game code in `app/` and build tools in `tools/`.
- Put checks in `tests/`; keep their data in `tests/fixtures/`.
- Do not hand-edit generated files: `app/js/local/gen-bundle.js`, `app/mcrs/pkg/mcrs_core.wasm`, or anything in `dist/` and `artifacts/`.
- Keep large downloads and reference trees in `external/`, which is not committed.
- Keep one-off probes out of `tests/`. Name lasting checks `test-*.mjs`.

## ⚖️ License and affiliation

This project is built on the vendored MinecraftJS 1.8.9 base under GPL-3.0. See [`app/LICENSE-MinecraftJS`](app/LICENSE-MinecraftJS).

This is a fan-made browser client. It is not affiliated with Mojang or Microsoft.
