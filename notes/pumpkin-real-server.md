# Pumpkin 26.3 WASM real-server mode — notes

## What was built

An optional **real-server** singleplayer mode. The default JS singleplayer
(`LocalServer`) is unchanged and remains the default and the fallback.

When "Pumpkin WASM (real server)" is selected in Create New World, the page:

1. builds the world options and a `level.dat` in the browser;
2. starts the real Pumpkin 26.3 server (prebuilt `app/pumpkin/parts/server-*.bin`,
   57,404,329 bytes, SHA-256
   `c3e36191badcff2c2f5e6970e591643eb115e3c40b36f13bc3abe551552855fe`)
   in a dedicated worker (`app/js/net/pumpkin-worker.js`);
3. connects the normal 777 connection stack to the pre-opened local stream
   (`Connection` / `VanillaSocket` / `openStream` local entry), with no proxy;
4. plays in the server's world, saving real world files to IndexedDB
   (`gravrust-pumpkin-worlds` / `worlds`) and loading them back before the next
   server start.

If the worker, WASM module, or connection cannot start, `playWorld` catches the
error and falls back to the existing JS singleplayer world.

## Files added

- `app/js/net/pumpkin-local.js` — WASI boot, world options call, framed stream,
  tick loop, save/flush, worker proxy.
- `app/js/net/pumpkin-worker.js` — dedicated worker entry and RPC routing.
- `app/js/net/pumpkin-storage.js` — IndexedDB save/load of the WASI file tree,
  content signature so same-size edits are saved.
- `app/js/net/pumpkin-options.js`, `pumpkin-options-data.js` — map MCJS world
  entries/settings to the server's options and game-rule bit mask.
- `app/js/net/lan.js`, `app/js/platform/player-scope.js`,
  `app/js/shared-cache.js` — helpers split out for the worker/local path.
- `app/pumpkin/parts/` + `parts.json` — friend's split server WASM.
- `app/vendor/browser_wasi_shim/` — MIT/Apache-2.0 WASI shim.
- `third_party/pumpkin-wasm/` — available build script, compat patch, helper
  crate and probes from the friend repository.
- `THIRD_PARTY_NOTICES.md`, updates to `NOTICE` — notices and license gap.
- `tools/build-share.mjs` — bundle worker into the singleplayer module and copy
  the Pumpkin parts into `dist/pumpkin/`.

## Files changed

- `app/js/local/screens.js` — "Server: JS singleplayer (default) / Pumpkin WASM
  (real server)" switch on the More page; `playPumpkinWorld`, fallback to
  `playJsWorld`; save on pause-menu disconnect, tab hide and unload.
- `app/js/net/connection.js`, `app/js/net/tcp.js` — allow an explicit local
  stream entry without a proxy.
- `app/js/game/game.js` — accept a local connection entry, queue the first
  modern play packet while the state table loads, send `client_tick_end` with
  modern movement.
- `app/js/protocol/session-modern.js` — send `client_information` **before**
  `finish_configuration`; sending it after put config id 0 on the play wire,
  where the server read it as `accept_teleportation` and disconnected with
  "failed to fill whole buffer".
- `app/js/protocol/modern-play.js` — send `player_loaded`, echo position and
  rotation in `accept_teleportation`, answer `chunk_batch_started`/`finished`
  with a chunk-batch rate, and map all 24 modern chunk sections 1:1 into the
  chunk store (`MIN_Y=-64..319`). The previous 16-section `s+4` mapping shifted
  terrain down by 64 blocks, so the client fell below the server's ground and
  the server kept teleporting it back.
- `app/js/protocol/proto-modern.js` — 26.3 unframed `accept_teleportation`,
  `player_loaded`, `client_tick_end`, `chunk_batch_received` writers.

## World options used

The create-world entry and live client settings go through
`buildPumpkinWorldOptions` into `pw_world_options_ext` and
`pw_world_simulation_distance`:

- seed, game mode, difficulty, hardcore, allowCommands (debug true, hardcore
  forced false), bonusChest (off in hardcore/debug), generateStructures
- world type/preset: normal, flat, large biomes, amplified, single biome,
  debug; customized falls back to normal
- flat preset (named presets mapped; custom strings fall back to classic flat)
- single biome (Pumpkin's 20 biomes; other MCJS biomes map to the nearest
  supported one)
- game rules mapped to Pumpkin's 12-bit rule mask (`advance_time`,
  `advance_weather`, `keep_inventory`, `mob_griefing`, `spawn_mobs`,
  damage/PvP/regen/respawn/TNT defaults); rules Pumpkin does not expose stay
  saved in the world list
- view distance (`settings.renderDistance`, clamp 2..32) and simulation
  distance (`settings.simulationDistance`, clamp 5..32)

A Node check verified the mapping for a flat creative world with bonus chest,
no structures, custom rules and distances 10/7, and for a hardcore single-biome
cherry-grove world.

## Save format and loading

IndexedDB database `gravrust-pumpkin-worlds`, object store `worlds`, one record
per world key: `{ files: [[path, Uint8Array], ...], saved: timestamp }`.

A save flushes Pumpkin (`pw_flush`) and copies the whole WASI tree. For the
test world this included:

- `level.dat` (gzip, 1280 bytes, built in the browser by `writeLevelDat`)
- `world/data/minecraft/game_rules.dat`, `world_gen_settings.dat`,
  `world_clocks.dat`, `weather.dat`, `scoreboard.dat`, ...
- `world/players/data/<uuid>.dat`
- `world/dimensions/minecraft/overworld/region/r.*.pump` (Pumpkin region
  files) and `entities/r.*.pump`, `poi/*.mca`
- `data/usercache.json`

Saves run every 5 seconds, when the tab becomes hidden, before unload, and
before disconnect; the pause-menu Disconnect waits for the save before returning
to the title. On the next server start the files are put back into the WASI
tree before `pw_boot`.

The cached in-tab server is keyed by world id plus the full option set, so two
worlds with the same seed do not reuse each other, and switching worlds starts
the new world's files. A full page reload also rebuilds the server from
IndexedDB.

## Verification done

Browser check on the built `dist` page (served from the chunk's static server,
Chromium preview tab):

- Created "Pumpkin Terrain Test" (seed `12345`, Survival, Normal, Allow Cheats
  ON, real-server ON). It reached the world: `inWorld=true`,
  `connected=true`, `pumpkinServer` present, 637 chunks, player at
  `(103.5, 142, -27.5)`, `onGround=true`, terrain top at y=141. Screenshot
  showed the snowy forest terrain at the right height.
- Walked forward with W: player moved from z `-27.5` to `-27.3`, stayed on
  ground, no disconnect; server sent movement corrections only after the chunk
  height fix.
- Saved via `saveNow()`: 23 files, including `level.dat` and four `.pump` region
  files (`r.0.0.pump` 7,277,824 bytes, `r.0.-1.pump` 12,224,512 bytes,
  `r.-1.0.pump` 1,581,056 bytes, `r.-1.-1.pump` 2,018,816 bytes).
- Disconnected to title, then did a **full page reload** in a fresh tab and
  reopened the world: it was restored with player z `-27.3`, y `142`,
  `onGround=true`, terrain top y=141, new server worker (`tick.calls` 50).
- Created a second real-server world "Flat Pumpkin Test" (seed `12345`,
  Superflat, bonus chest ON, cheats ON, Pumpkin real-server ON): player at
  `(103.5, -60, -27.5)` on classic flat layers (grass -61, dirt -62/-63,
  bedrock -64).
- Quit and opened "Pumpkin Terrain Test" again in the same page (same seed,
  different world and type): a new server started (`tick.calls` 62) and
  restored the normal world at y=142, z=-27.3 — the old flat world was not
  reused.
- Created "JS Default Test" (real-server OFF): `inWorld=true`,
  `localServer=true`, `pumpkinServer=false`, chunks loaded — default JS
  singleplayer still works.

Command-line checks:

- `bash tests/test-263-all.sh` — **exit 0, all 81 gates passed** (4,185 log lines,
  no failed checks). Examples: 35,723 state table, 178,663 render checks,
  oracle263 seed42 612/612 and seed0 647/647 chunks, chunk-batch/modern packet
  self-tests, terrain/features/structures/convert/states/fluids/redstone Rust vs
  JS diffs with 0 block diffs, and the full parity loop.
- A Node boot probe with the flat creative world options logged from the server:
  `options difficulty=1 hardcore=false cheats=false bonus_chest=true
  structures=false rules=0xbfe` and `minecraft:flat generator ready`, confirming
  the option flags, rule mask and flat preset reach Pumpkin.
- `node tools/build-share.mjs` — exit 0 (`dist/play.html` ~14.8 MB,
  `dist/modules/singleplayer.js` ~5.5 MB, `dist/pumpkin/` populated).

## Known limits / approximations

- **GPL source gap:** the friend repository's `tools/pumpkin-wasm/server/`
  wrapper crate is missing (ignored by a `server/` rule in `.gitignore`). The
  prebuilt 57 MB WASM works and is included with the available build script,
  compat patch and partial source, but a clean rebuild and full GPL-3.0 source
  correspondence need that crate. See `third_party/pumpkin-wasm/SOURCE-NOTE.md`.
- `level.dat` is written, stored and restored as a real file, but Pumpkin keeps
  world-info in Rust memory, so the server does not read world options back out
  of `level.dat` on restart; the options are applied again from the world entry
  each start. Changing `level.dat` by hand will not change the loaded world.
- Pumpkin region files are `.pump` (Pumpkin's format), not vanilla `.mca`.
  `poi/*.mca` is also present.
- Customized world type maps to normal; custom flat strings map to classic flat;
  unsupported single-biome names map to the nearest supported biome.
- Only Pumpkin's 12 boolean game rules are sent; other MCJS rules stay in the
  world list only.
- The client still stores mapped legacy block states for rendering, so 26.3
  blocks without a direct legacy analog use the existing stand-in mapping.
- The world-join chat line shows the untranslated key `multiplayer.player.joined`
  in the current client.
- The real-server mode is opt-in per world and off by default.

## What is needed from Rohan / the friend repository

1. Publish the missing `tools/pumpkin-wasm/server/` crate (or change the
   friend `.gitignore` rule `server/` to keep `tools/pumpkin-wasm/server/`) so
   the prebuilt WASM has complete corresponding source and can be rebuilt.
   This is required before distributing the zip publicly under GPL-3.0.
2. Optionally commit or attach the exact toolchain/build command output used
   for `0.2.2+26.3-26.60` (`wasm32-wasip1`), to check the binary reproduces
   byte-for-byte or at least functionally.

## How to try it

```sh
npm ci
node tools/build-share.mjs
# serve dist/ as a static site (or use the project's normal static host)
```

Open `play.html`, choose Singleplayer → Create New World → More → toggle
"Server: JS singleplayer (default)" to "Pumpkin WASM (real server)" → Create New
World. Pick a world in the list to play; leave the toggle off for the existing
JS singleplayer.
