# Pumpkin WASM mode — headless Chromium end-to-end test notes

Date: 2026-12-18. Branch `work`, base `8840002f`.
Test script: `tests/pumpkin-browser-e2e.mjs`.

## What the test does

`node tests/pumpkin-browser-e2e.mjs` starts its own static server on
`127.0.0.1`, opens `dist/play.html` in headless Chromium (Playwright, software
WebGL via SwiftShader), sets `localStorage.mc-own=yes` to pass the ownership
gate, then drives the real screens and input:

1. Title -> Singleplayer -> Create New World.
2. Sets the world name (`Pumpkin E2E`) and seed (`12345`), opens the More tab,
   clicks the **Server** button and checks the label becomes
   `Server: Pumpkin WASM (real server)`, opens the Game tab and cycles Game
   Mode to **Creative**, then creates the world.
3. Waits for the real Pumpkin WASM server (parts fetched under `/pumpkin/`,
   worker console lines `pumpkin-wasm-server: seed=12345 ...` and
   `Pumpkin started`) and for the client to join (`inWorld`, `modernServer`,
   `game.pumpkinServer`, chunks loaded).
4. Clicks the canvas to take pointer lock, walks with real keyboard input
   (`KeyW`, then `KeyS`/`KeyA`/`KeyD` if the first direction is blocked by the
   seed-12345 snowy-forest spawn).
5. Moves the real mouse to look down (pitch changes through pointer lock), then
   holds the real left mouse button to break the targeted block.
6. Aims at a solid block with an empty neighbour, presses the real middle mouse
   button (pick block, Creative mode sends `set_creative_mode_slot`), then
   presses the real right mouse button to place it (`use_item_on`).
7. Watches server `modern_packet` traffic for `ClientboundAddEntity` packets
   (mobs) and records outgoing client packet IDs (including raw 26.3
   block/creative interaction packets).
8. Calls `game.pumpkinServer.saveNow()`, reads the saved IndexedDB record
   (`gravrust-pumpkin-worlds` / `worlds`, key = world key), then reloads the
   page (`page.reload()`), opens Singleplayer -> the same world, and compares
   player position and the edited blocks with the saved values.

It writes `tests/artifacts/pumpkin-e2e/report.json` and screenshots
`world-joined.png` (world right after joining) / `world-after-reload.png`
(plus `failure.png` on a fatal error), prints PASS/FAIL per step, and exits
non-zero if any step fails. Headless screenshots taken after pointer lock was
used can come out blank, so only the before-input and post-reload frames are
saved.

## Environment setup used in the sandbox

1. Build the share bundle:
   `npm ci && node tools/build-share.mjs` (writes `dist/play.html`,
   `dist/modules/`, `dist/pumpkin/parts/`, `dist/assets/`).
2. Install Playwright and Chromium (no change to package.json; `--no-save`):
   `npm install --no-save playwright && npx playwright install chromium`
   (downloads chromium-headless-shell ~132 MB into `~/.cache/ms-playwright`).
3. The container has no root and Chromium's shared libraries are missing.
   `tests/pumpkin-browser-deps.sh` downloads the Ubuntu 24.04 debs with
   `apt-get download` and unpacks them into `/tmp/sysroot` (no root needed),
   then run the test with:
   `LD_LIBRARY_PATH=/tmp/sysroot/usr/lib/x86_64-linux-gnu:/tmp/sysroot/lib/x86_64-linux-gnu node tests/pumpkin-browser-e2e.mjs`

Chromium launch flags: `--use-angle=swiftshader --enable-unsafe-swiftshader
--ignore-gpu-blocklist --enable-webgl --no-sandbox --disable-dev-shm-usage`.

## Current result: 14/14 steps PASS

All steps pass on the rebuilt `dist/` with the fixes from this round:

- boot, createWorldToggle (Creative + `Server: Pumpkin WASM (real server)`),
  enterWorld (pos `[103.5, 142, -27.5]`), wasmServerProof (`wasmMB` ~72,
  `tick.calls` ~65, 3 parts fetched = 57,404,329 bytes, logs
  `pumpkin-wasm-server: seed=12345 gamemode=Creative ...`, `Pumpkin started`).
- walk (real `KeyS` after `KeyW` was partly blocked; ~1.2 blocks), mouseLook
  (real pointer-lock mouse move, pitch 45.6 deg), breakBlockLocal (real
  left-mouse hold changed local block `0x1a80` -> `0`).
- placeBlock: middle-click pick block gives held item id 2524
  (dark_oak_leaves), right click sends 26.3 `use_item_on`; the server responds
  with `block_update (103,142,-28) state 452`, which the client applies as
  `0x1a80`.
- observeMobPackets: server `ClientboundAddEntity` packets observed;
  `clientEntityCount` is still 0 because `modern-play.js` does not decode
  `ADD_ENTITY` yet, so this is "observed server mob packets", not a rendered
  mob.
- saveWorld (19 files in IndexedDB including `level.dat` and `.pump` regions),
  worldListedAfterReload, reopenWorld, playerPositionPersisted,
  blockEditPersisted (broken block still `0`, placed block still `0x1a80`).

## Fixes that made the E2E pass

- `app/js/game/game.js handleModernPacket` now creates `modernBridge` with
  `queue: [bytes]` so the first play packet (server LOGIN 0x32) is replayed
  after `loadStates()`; also preloads ids263 tables.
- Added 26.3 interaction packets in `proto-modern.js` (player_action 0x29,
  use_item_on 0x42, set_carried_item 0x36, set_creative_mode_slot 0x39, punch
  0x2e) with the modern x:26/z:26/y:12 block-position packing and 26.3 action
  status mapping; `game.js` / `interaction.js` / `containers.js` route legacy
  dig/place/creative/swing call sites to them when `modernServer` is set.
- E2E uses pointer lock without moving the cursor for middle/right clicks
  (moving under pointer lock would rotate the camera), and waits/polls for the
  server block update to be applied.
