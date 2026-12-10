# MinecraftJS 26.3 (web client)

A browser client for Minecraft: Java Edition 26.3 (protocol 777), built on the
vendored MinecraftJS 1.8.9 base. Single modern mode only — no legacy protocol
support, no version switch. Official Mojang assets (textures, models, sounds)
load at first launch from Mojang's CDNs, are sha1-verified, and are cached in
the browser (IndexedDB). No Mojang bytes are shipped in this repo.

## Folder layout

| Folder | What lives there |
| --- | --- |
| `app/` | The game itself. `index.html` is the dev entry page; `mc-boot.js` is the boot sequence (ownership gate → assets → game). `adapter/` loads Mojang assets and converts models. `js/` is the engine (world, render, gfx, net, gui, game, local singleplayer server, audio, platform, util, debug). `data/` holds the vendored 26.3 data tables (JSON, fetched at runtime). `mcrs/` is the Rust/WASM core plus its JS loader and the built `mcrs_core.wasm`. |
| `tools/` | Build and dev scripts. `build-share.mjs` packs the game into one shareable file. `dev-server.mjs` serves `app/` locally with the storage/fetch stand-ins the page needs. `proxy/` is the optional self-hosted multiplayer proxy. `build-wasm.mjs` and `build-gen-bundle.mjs` rebuild the WASM core and the worldgen worker bundle. |
| `tests/` | Node-side checks against the real Java server captures. `fixtures/` holds the test data those checks need (oracle captures, extracted 26.3 data, Java probe sources). Browser benches and smoke scripts also live here. |
| `docs/` | Project notes: operator notes, spec, migration log, current task, handoff, progress page. Read `docs/operator-notes.md` first. |
| `dist/` | Build output. Empty until you build; `dist/play.html` is the one-file shareable build. |
| `artifacts/` | Generated output you may delete at any time: screenshots (`shots/`), logs (`logs/`), and reports (`reports/`). |
| `external/` | Large downloaded reference trees (Java tooling, server captures, decompiles, shader-pack work). Not built into the game. Re-download if missing; the game does not need this folder to run. |
| `imports/` | Host plugins declared by `main.pjs` (`kv-plugin`, `super-fetch-plugin`). These are provided by the hosting page, not by this server. |

Root files: `package.json` (scripts + esbuild), `main.pjs` (host metadata and
plugin imports), `.gitignore`.

## Run it

```sh
npm run dev          # dev server on http://127.0.0.1:3000 (serves app/)
npm run build:share  # writes dist/play.html — one self-contained file to share
npm test             # Node-side 26.3 checks (needs tests/fixtures oracle data)
```

`npm run dev` serves `app/index.html`. That page needs the dev server (not a
plain static server): the server injects the storage and fetch stand-ins the
boot code expects, the same ones the host page provides in production.

`dist/play.html` from `npm run build:share` needs no server at all. Open it
directly or send it to someone; it downloads Mojang assets on first launch
exactly like the dev page.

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
