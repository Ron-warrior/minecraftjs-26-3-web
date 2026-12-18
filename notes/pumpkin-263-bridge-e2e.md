# Pumpkin 26.3 WASM singleplayer — bridge gaps and browser E2E (2026-12-18)

Base `8840002f72dd07f37b652c750e5c27b9312d8c23`, branch `work`. No push/deploy.

## 1. Host defaults wired to the Rust entity bridge

The entity bridge lives in `rustcore/src/entity.rs` (`MobHost`) and
`app/js/local/vanilla26/entity-wasm263.js`; it is separate from Pumpkin's own
Rust code (`tools/pumpkin-wasm/server/` is not present in this repo, only the
prebuilt WASM parts under `app/pumpkin/parts/`).

- New WASM exports in `rustcore/src/entity.rs` + `rustcore/src/lib.rs`:
  - `entity_mobs_host_setup(yaw, pitch, mob_griefing)` — per-tick player look
    direction and mob-griefing rule.
  - `entity_mobs_host_reset()` — clears the overrides back to defaults
    (yaw 0, pitch 0, mob-griefing true).
  - `entity_mobs_villager_setup(ptr, cap, slots)` — villager stock table
    (up to 8 slots of `[itemId, count]` per villager) in a new `vstock`
    scratch buffer.
- `MobHost` now overrides `player_look` / player yaw / pitch, `mob_griefing`
  and `villager_inventory` / `villager_consume` when set; unset fields keep
  the old defaults.
- `entity-wasm263.js`: raised caps to 4096 mobs / items / projectiles
  (`ENTITY_MAX_MOBS/ITEMS/PROJ`), exposed `caps` and `truncated` counters and
  `stats.*.truncated`; scratch area ends at 56,180,784 bytes (inside the 56 MiB
  memory); passes `ctx.playerYaw/playerPitch/mobGriefing/villagers`.
- `app/js/local/mobs.js`: `_tickRust` passes `s.pos.yaw`, `s.pos.pitch`,
  `s.rules.mobGriefing`, and each mob's `vinv`; copies `res.villagers` back.
  Mob eligibility now uses the bridge caps and falls back to the JS path when
  a batch is truncated.
- `app/js/local/server.js`: item batch size uses the bridge cap and falls
  back to JS ticking on truncation, instead of silently dropping entities.
- Rebuilt `app/mcrs/pkg/mcjs_core.wasm`: 1,497,994 bytes,
  sha256 `9fc0687b07e1eda855620fdaaa70f8569640ef364c5d7b7d6ed7331bdce72b4a`,
  302 exports.
- Tests: new `tests/test-entity-host263.mjs` (22 pass); updated
  `tests/test-entity-bridge263.mjs` scratch-size assertion. All entity tests
  pass and `rustcore/tools/entity-diff.mjs` reported 367 scenarios,
  0 mismatches (previous agent run).

## 2. Caps

512 -> 4096 for mobs, items and projectiles (see above), with `truncated`
reporting and JS fallback instead of a silent drop.

## 3. Network packets on the 26.3 wire

- New `tests/test-pumpkin-network263.mjs` (28/28, ~23.5 s) boots the real
  prebuilt WASM server (`openPumpkinLocalInline`) and drives it through the
  real client socket/session code: handshake/login hello/login acknowledged,
  config select_known_packs/client_information/finish_configuration, play
  LOGIN + player_loaded + player position, accept_teleportation (0x00 + id +
  echoed position/rotation), chunk batch start/finished/received, keep-alive
  (0x2d i64 answered with 0x1c + same i64), client_tick_end (0x0d) and
  movement; the server must stay in play and keep streaming.
- Fixed sprint/sneak on the 777 wire: `game.js _sendMovement` sent legacy
  entity_action 0x0b (collides with chunk_batch_received); added
  `unframedPlayerCommand` (0x2a) in `modern-play.js` and used it.
- Added to `tests/test-263-all.sh`.

## 4. Browser E2E (headless Chromium)

- Fixed first-modern-packet drop: `game.js handleModernPacket` created
  `modernBridge` with `queue: []`, awaited `loadStates()`, and dropped the
  packet that started initialization (the server LOGIN 0x32). It now queues
  `[bytes]` and also preloads ids263 tables (`ensureModernIds263`).
- Added 26.3 interaction packets in `proto-modern.js`: `player_action`
  (0x29), `use_item_on` (0x42), `set_carried_item` (0x36),
  `set_creative_mode_slot` (0x39) and `punch` (0x2e), using the modern
  x:26/z:26/y:12 block-position packing (separate from the legacy 1.8
  `Writer.position` layout). Legacy status 0..6 maps to wire 0,2,3,4,5,6,7
  (26.3 inserted change-destroy-direction at 1 and spear-jab at 8).
  Block/creative/dig/swing call sites in `game.js`, `interaction.js` and
  `containers.js` now route through modern-aware helpers (`sendBlockDig`,
  `sendBlockPlace`, `sendHeldSlot`, `sendCreativeSlot`, `sendArmAnimation`)
  when `this.modernServer` is true.
- `tests/pumpkin-browser-e2e.mjs`: creates a Creative world with the Pumpkin
  toggle on, walks with real KeyW/S, looks with real mouse movement, breaks a
  block with the real left mouse button, picks a block with the real middle
  mouse button and places it with the real right mouse button, observes
  server `ClientboundAddEntity` packets, saves, reloads the page, reopens the
  world and checks position + edits persisted. No preinit workaround.
- Final run: **14/14 steps PASS**. See `tests/artifacts/pumpkin-e2e/report.json`
  and screenshots `world-joined.png`, `world-after-reload.png`.

Proof highlights from the final report:

- `createWorldToggle`: `realServer: true`, label
  `Server: Pumpkin WASM (real server)`, `Game Mode: Creative`, seed 12345.
- `wasmServerProof`: 3 parts fetched = 57,404,329 bytes; wasm memory ~72 MB;
  server logs `pumpkin-wasm-server: seed=12345 gamemode=Creative ...`,
  `Pumpkin started`; tens of server ticks.
- `walk`: real KeyS moved z -27.5 -> -28.7 (1.2 blocks) with pointer lock.
- `mouseLook`: real pointer-lock mouse move changed pitch to 45.6 deg.
- `breakBlockLocal`: real left mouse hold changed block
  `(102,142,-29)` dark_oak_leaves `6784` -> `0`.
- `placeBlock`: middle-click pick gave held item id 2524 (dark_oak_leaves,
  26.3 item id 221); right-click sent `use_item_on` and the server sent
  `block_update (103,142,-28) state 452`; client world applied it as `6784`.
- `outgoingBlockPackets`: legacy 0x07/0x08 = 0; modern player_action 0x29 = 3,
  use_item_on 0x42 = 2, set_creative_mode_slot 0x39 = 1, punch 0x2e = 15.
- `observeMobPackets`: 49 `ClientboundAddEntity` packets from the server
  (client entity count is still 0: modern ADD_ENTITY decoding is not yet in
  the bridge).
- `saveWorld`: 19 files in IndexedDB including `level.dat` and 4 `.pump`
  region files; `worldListedAfterReload`, `reopenWorld`,
  `playerPositionPersisted`, `blockEditPersisted` all pass (broken block is
  still 0 and placed block is still 6784 after reload).

Environment notes: Playwright + Chromium are not in package.json; install with
`npm install --no-save playwright && npx playwright install chromium`, unpack
Chromium libs via `tests/pumpkin-browser-deps.sh` to `/tmp/sysroot`, rebuild
with `node tools/build-share.mjs`, then run with
`LD_LIBRARY_PATH=/tmp/sysroot/usr/lib/x86_64-linux-gnu:/tmp/sysroot/lib/x86_64-linux-gnu node tests/pumpkin-browser-e2e.mjs`.

## Tests run after the last edit

- `tests/test-pumpkin-network263.mjs` 28/28 pass
- `tests/test-entity-host263.mjs` 22 pass
- `tests/test-entity-bridge263.mjs` 52 pass
- `tests/test-entity-rows263.mjs` 131 pass
- `tests/test-entity-live263.mjs` 33 pass
- `tests/test-entity-full263.mjs` 30 pass
- `tests/test-ids263.mjs` 55 pass
- `tests/test-inventory263.mjs` 53 pass
- `tests/test-gameplay263.mjs` 44 pass
- `tests/test-chunk263.mjs` 479 pass
- `tests/test-registry-consistency263.mjs` 24 pass
- `tests/test-ids-integration263.mjs` 92 pass
- `tests/test-full263-registry.mjs` 51 pass
- `tests/test-full263-gameplay.mjs` 39 pass
- chunk-modern and config-modern self-tests pass
- `tests/pumpkin-browser-e2e.mjs` 14/14 pass (full headless Chromium run)

## Left / limits

- `tools/pumpkin-wasm/server/` (Pumpkin Rust wrapper source) is still absent
  from the repo; only the prebuilt WASM parts are present. Changes in this
  round target the JS/Rust entity bridge and client protocol, not the wrapper.
- Modern `ADD_ENTITY` decoding is still missing in the bridge, so server mobs
  are observed at the packet level only (`ClientboundAddEntity`), not rendered
  or wrapped into client entities.
- Server item/inventory sync is not implemented; the E2E gets a block via
  middle-click pick-block in Creative mode. Survival hotbar stays empty.
- Placement uses 26.3 `use_item_on`; the client prediction only applies after
  the server `block_update` on some blocks (the E2E waits/polls for it).
- The full `tests/test-263-all.sh` was not run in this round; the affected
  suites above were run individually and pass.
