# SPEC — MC web client (single-mode 26.3 build)

## Base
[MinecraftJS 1.8.9](https://github.com/Reb0rnEnder/MinecraftJS/tree/1.8.9) (GPL-3.0,
see `app/LICENSE-MinecraftJS`), vendored under `app/` with one minimal
hook: `js/main.js` accepts a prebuilt asset source via
`globalThis.__mcjsAssetSource`. Everything else is untouched base code —
parity fixes go through verification first, blame never lands on the base
without evidence. The client is single-mode modern: `adapter/mc-versions.js`
sets `BASELINE_VERSION = "26.3"` (protocol 777) and the game always boots it.
There is no version switch and no legacy (pre-777) protocol path.
`globalThis.__mcjsVersion` records the booted version.

## Asset rule (hard)
Official 26.3 assets from the client jar (sha1
`e877b6a07acd633fb3bb475002175cec036e7b87`, asset index 34) are bundled only
under `app/assets/` (provenance in `app/assets/asset-manifest.json`; rebuild
with `tools/import-assets263.mjs`; terms and attribution in `NOTICE` and
`THIRD_PARTY_NOTICES.md`). At runtime, after the ownership gate, the local
bundle loads first (`FolderSource`): language files lazily from gzip, sounds as
loose `.ogg` on demand, models/textures/items from the bundle. If the bundle is
absent, the client falls back to downloading the 26.3 `client.jar`
(41,483,720 B) + asset index 34 from official Mojang CDNs → sha1-verified →
unzipped in memory (`app/adapter/`); missing sounds.json/oggs stream from
`resources.download.minecraft.net` with kv caching, falling back to
`root.superFetch`. Everything caches in `kv` (IndexedDB) by content hash.
Do not add Mojang files outside `app/assets/`; keep data tables to derived
facts and fixtures already covered by the notices.

## Compatibility targets (my job to confirm, with evidence)
1. **Singleplayer 26.3**: integrated local server (`app/js/local/`) with
   seeded worldgen, survival + creative, mobs, furnace, containers, kv
   persistence, world list UI — running against the exact 26.3 state table
   (35,723 states), 26.3 blockstates/models/textures, modern sounds and biome
   water colors. Worldgen is being converted to vanilla-seed-exact (same seed
   -> same world as Java): exact GenLayer + density code in
   `app/js/local/vanilla/` REPLACES the approx generator (no compat flag)
   — G1 seed pipeline + G2 biome stack + G3 terrain density + G4a surface +
   G4b carvers + G4c ores + G4d populate (U1 lakes, U2 dungeons, U3 unified
   stream + 9-origin merge, U4 sand/clay/gravel, U5 trees + dispatch +
   counts + wiring with custom treeSpots/growTree deleted, U6 flora/springs/
   freeze + dispatch + post-hooks + freeze pass) + G5a/b wiring
   LANDED (TRACE v85); structures rung pending.
2. **Multiplayer 777**: join live 26.3 servers. Status: BLOCKED — no server
   access/credentials (loopback ping green). Needs a human with a 26.3
   server to test against.
3. **1:1 audits** (runnable in-page, `app/adapter/audit.js`):
   - every jar blockstate has models + every model texture resolves;
   - `data/blocks.json` ids cover every placed block the protocol can send;
   - every `sounds.json` event used by the client resolves to bytes;
   - entity-model extraction yields all SPECS models (count + names);
   - protocol round-trip self-tests (varint, NBT, chunk section parse).

## Out of scope (stated, not silent)
Legacy (pre-777) protocol support — single modern mode only. Shader packs
(upstream best-effort only). NOTE (2026-11-27): vanilla-seed-exact
worldgen is NO LONGER out of scope — the user ordered exact worldgen to
replace the approx generator outright (no compat flag); G1/G2/G3/G4a-d(U1-U6)/
G5a-b landed, structures rung pending. Redstone/physics is NOT out of
scope: RS-1 power core (wire/lever/buttons/torch/lamp) is live in
app/js/local/server.js; relay/repeaters/machines land as RS-2/RS-3/RS-4
rungs per docs/CURRENT_TASK.md (RS-4b dispensers/droppers/TNT live). Each remaining gap closes the same way:
frame the check, measure, then change.

## Verified status (2026-11-25 client baseline; local-server status 2026-11-27)
- Parity audit `app/adapter/audit.js` → `runAudit`: **11/11 pass** on a fresh
  reload (jar blockstates parse, model-graph models + textures, data-table ids,
  sounds index, entity models, varint, NBT, chunk block/light/biome parse, login
  packet round-trip).
- Title screen, Multiplayer screen, and in-world render of synthetic vanilla chunk
  data confirmed with screenshots (`artifacts/shots/mc-title*.png`,
  `mc-multiplayer.png`, `mc-world*.png`).
- Ownership gate verified from a clean state: gate visible, button disabled until
  the checkbox is ticked, click hides the gate, full asset pipeline runs from kv
  cache to "Ready", `localStorage mc-own=yes` persists.
- **Live servers, driven from this preview (2026-11-25)**:
  - Vanilla status ping through the relay to mc.hypixel.net: proto 47,
    15000+ players, real MOTD — raw vanilla wire bytes in the browser.
  - `game.connect` to Hypixel via relay → correct online-mode flow, proper
    Microsoft-sign-in message (handshake → login → EncryptionRequest all parsed).
  - Login-phase kicks correctly parsed on 6+ live networks (1.13+ version kicks,
    ArchMC VPN kick via BOTH direct Eagler `wss://` and relay TCP paths — which
    also proves the Eagler handshake/login path live).
  - Full INGAME spawns on live 1.8 servers: go.mineberry.org (chunks, HUD, live
    chat), play.boholmc.net (lobby map-art rendered, full HUD incl. XP level),
    mc.soulcraft.tc, play.applemc.fun. Screenshots: `artifacts/shots/mc-live*.png`.
  - Server-list UI pings every entry live (counts + MOTDs, `mc-serverlist3.png`).
  - The in-game list now ships 5 verified entries (index.html config): BoholMC,
    MineBerry, SoulCraft, AppleMC, Hypixel.
- Still NOT claimed as a whole: seed-exact worldgen (base terrain IS seed-exact;
  populate is partial — structure draws pending, custom
  mineshaft/stronghold still run on zero-draw streams), Anvil world loading, Microsoft
  sign-in (needs the user's account), or sustained free play — every joinable 1.8
  cracked server runs antibot gates (captcha / external link / auto-verify) that
  need a human at the keyboard. The client reaches INGAME on all of them; the
  gates are server-side, not protocol failures.
- **Singleplayer, driven from this preview (2026-11-24)**:
  - Seed-12345 world boots to a safe surface spawn (true-surface scan + open-
    corridor facing; spawn7.png ocean vista; spawn10.png day render).
  - Dig -> drop -> magnet pickup -> inventory sync verified both sides
    (pickup aliasing bug found + fixed: stored-stack zeroing).
  - Block place (incl. torches/slabs/stairs/doors/beds/signs paths share the
    validator), chest open + loot + take, furnace smelt cycle (coal consumed,
    2 ore -> 2 ingots), /give /time /tp /seed /difficulty /save commands.
  - Death (/kill) -> DeathScreen -> respawn at spawn yaw; /save + quit + reboot
    preserves edits + inventory.
  - Night spawns hostiles (skeleton/zombie/enderman) + animals move (7/13 moved
    in 5s); client tracks them via the shared entity path.
  - World-list UI driven with real mouse events: title -> list -> create (typed
    name+seed 777) -> boot; list click -> seed-777 world live. Fixed an infinite
    self-reopen (3596 opens/3s) by resolving the list into the live instance.
  - Redstone RS-1/RS-2a/RS-2b/RS-3/RS-4a/RS-4b (power/relay/repeater/
    comparator/plates/pistons/hoppers/dispensers/droppers/TNT, in app/js/
    local/server.js + local/pistons.js): lever places with mount meta and
    toggles 69:5<->69:13; dust item 331 fixed (was mapped to rail) and places
    wire 55; lever-ON drives wire 15/14/13 down the run and lights lamp
    123->124; lever-OFF decays everything and lamp 124->123; standing
    rs-torch on an rs-block goes 75 (unlit) and relights to 76 when removed;
    buttons press timed (stone 20t / wood 30t); wall-lever powers its stone
    so wire on top reads 55:15; repeaters fire 93->94 after 1-4 redstone-tick
    delays with true one-way diode behavior; comparators measure containers
    (14/27 chest -> level 7 analog into wire), compare/subtract on
    right-click, power bit tracked; plates 70/72 press for player/mob (stone)
    + items (wood) with 20t release; pistons place facing the player, push up
    to 12 (obsidian/chest refuse, destroy-types drop), extend 33->33:13 +
    head 34, sticky pulls, slime sticks, QC from above; hoppers transfer/
    lock/measure; dispensers 23 / droppers 158 face the clicked face,
    trigger on power edges and fire one random-slot item 8 ticks later
    (dropper fills the faced container, dispenser places/collects buckets,
    ignites TNT, else ejects); TNT 46 ignites on power/flint/dispenser with
    an 80-tick primed entity and a radius-4 crater that chains; daylight
    sensors 151/178 track time-of-day (sky-gated), weighted plates 147/148
    emit by entity count, noteblocks 25 tune and play on rising edges,
    trapped chests 146 emit while open; rails 66/27/28/157 auto-shape and
    conduct power to 8, tripwire hooks 131 + string 132 attach over <=42
    and trip on any entity; server and client block states
    deep-equal on every circuit.
  - Fluids RS-5a (flow/spread in server.js): placed/broken fluid neighbors
    wake 5-tick (water) / 30-tick (lava) updates; spread is down-first then
    horizontal at +1 level (water runs 7, lava 3), stills never dry; lava
    meeting water makes obsidian (off a lava source) else cobble with a
    fizz; flowing water washes away wire/plates/rails/string/diodes/plants
    (drops them). Lab flume x92-108 y111 z42 holds a still 9:0 spreading
    1..7 both ways then stopping, server/client deep-equal, stable at
    queue 0 across a save reload. Tower still over open terrain was
    removed after verification (it floods downhill, vanilla-correct).
  - Fire RS-5b(i) (spread/burn in server.js): vanilla 1.8 encouragement/
    flammability tables; fire/lava cells re-check every 30 ticks; lava
    ignites flammable beds in radius 2; fire lives on netherrack forever,
    otherwise needs a solid floor or fuel neighbor and burns out at age
    15; flammables are consumed (TNT ignites), flint&steel lights the
    clicked face; standing in fire/lava sets burning (1 hp/s, water
    puts it out). Lab stone tub x119-127/z29-37: planks and leaves
    burned away, netherrack flame eternal, server/client deep-equal.
  - Growth RS-5b(ii-a) (crops/stems/growth in server.js): wheat/carrot/
    potato grow 0-7 in skylight (moist field triples the chance), stems
    fruit onto neighboring soil at stage 7, netherwart 0-3 on soul sand,
    cocoa 0-2 on logs, reeds/cactus grow to 3 high; farmland hydrates to
    7 near water and dries otherwise; planting is soil-gated (crops need
    farmland, netherwart soul sand, reeds wet dirt/sand, cactus clear
    sand, saplings dirt/grass), cocoa goes on log sides, bonemeal
    advances crops +2..5. Lab farm x130-142: wheat/carrot/potato mature,
    stems fruiting, reeds/cactus taller, server/client deep-equal.
  - Trees/decay/ice RS-5b(ii-b): saplings grow in skylight (ready-bit
    then a small oak), orphan leaves decay with drops while
    player-placed (bit 8) and log-supported leaves persist (log breaks
    re-check the 4-cube), still water under open sky in cold biomes
    freezes to ice. Lab: sapling grew a textbook oak, orphan leaves
    decayed, cold-taiga pool froze, server/client deep-equal.
  - Nether N-1 (dimension + travel in server.js + local/nethergen.js):
    chunks are dimension-keyed with per-dimension sim state (hoppers,
    furnaces, registries, queues); nether terrain has a bedrock shell,
    netherrack with caves, lava seas, soul-sand/gravel shores and
    ceiling glowstone; flint on an obsidian frame lights a portal that
    rides to the nether at 1:8 (auto-built return gate) and back after
    an 80-tick dwell; beds explode outside the overworld; death
    respawns at the overworld spawn. Lab: flint-lit frame, round trip
    verified both ways, gates intact, server/client deep-equal.
  - End N-2a (dimension + travel; endergen.js): end-stone island with a
    10-obsidian-pillar ring, bedrock exit fountain with an instant exit
    portal, and an entry platform for arrivals; endermen spawn on end
    stone. Lab: entry platform arrival, island/pillars/fountain
    verified, exit portal returns to overworld spawn, server/client
    deep-equal.
  - End N-2b (dragon + crystals + frames/eyes): the dragon circles the
    island and swoops the player, smashing soft blocks, healed by
    pillar-top crystals (punching one detonates it); the kill pays
    12,000 XP and puts the egg on the fountain. Eyes of ender socket
    into frames; a completed 12-ring lights a live 3x3 portal. Lab:
    6 blk/s flight, crystal blast, slain + egg, eyed ring lit,
    step-through verified, server/client deep-equal.
- Known issues (measured, not fixed): a dead GPU context renders black forever
  upstream-wide — WebGL 2 now fails loud instead of rendering black.
  WebGPU device loss saves WebGL 2 and reloads once onto it (force-verified;
  see `tests/test-webgpu-fallback.mjs`). No `preserveDrawingBuffer`: verification
  captures use a per-load `game.device.endFrame` frame-grab hook into a 2D
  buffer, then `__capBuf.toDataURL()` with `resultPath` (never direct
  `canvas.toDataURL`, never snapshot.js). One world-edit OR one capture per
  `page_eval` — combined edit+teleport+capture evals can wedge the page
  (recovered via `page_refresh`, world intact in kv).
- **Local server after 2026-11-25 (this spec section is a client baseline; the
  server kept shipping — authoritative log: docs/CURRENT_TASK.md, TRACE
  v26-v80):** enchanting offers+commit, book combine, sleep, weather, pearls,
  fishing, snow/eggs, commands I-III, scoreboard, gamemodes, boats, minecarts
  (place/physics/chest/hopper/fuel), maps, wither boss, villagers (trade),
  horses (+breeding), slimes, endermen, wolves, golems, witches, guardians,
  ambient passives, multiplayer LAN, spiders, silverfish, ocelot/mooshroom,
  egg-use/jockeys/mineshafts, shared breeding engine, strongholds, and the
  vanilla-exact worldgen project (G1 seed pipeline, G2 GenLayer stack with
  biome 161, G3 terrain density, G4a surface, G4b carvers, G4c ores,
  G4d populate U1 lakes / U2 dungeons / U3 unified stream+merge / U4 patches /
  U5 trees+dispatch / U6 flora/springs/freeze+dispatch, G5a/b wiring — all live-verified). The 2026-11-24/25 singleplayer bullet
  above is stale wherever it says MISSING for these.

## Verified status — 26.3 single-mode (2026-11-30, all live from the preview)
- Net: exact-777 play IDs (UPPERCASE), 777 connect/ping green (loopback).
- States: exact 26.3 table, 35,723 states / 1,286 blocks; resolveState scan
  over 200×16 (id,meta) → zero missing blockstate files.
- Title: logo, lang, panorama, footer 26.3.
- World: surface spawn (~0.5,75,16.5), day/night, rain, full survival HUD,
  held block renders. Dig accumulates per-tick; place predicts + decrements.
  `/time /weather /tp /summon /gamemode` end-to-end (server-authoritative).
- Water blue in daylight (grayscale 26.3 textures + biome waterColor);
  lava lakes textured. Item scan over 385 ids: 0 real items missing.
  Sounds remapped to modern events; oggs stream from the Mojang CDN and play.
- Mobs: pig + zombie with 26.3 skins; zombies burn in daylight.
- Dimensions: OW→Nether round trip (portal dwell), Nether terrain/fog/lava;
  →End (island, pillars, dragon + boss bar, exit fountain); End→OW spawn.
  (End island renders green — correct vanilla 1.8 lightmap, not a bug.
  End-exit returns to OW spawn, fixed 2026-11-30.)
- Redstone (fixtures in-world: circuit x10-18 y95-96 z16, piston bench x6-13
  y82-83 z22): rs_block→wire 15→14→13→12→lamp 123→124; lever toggles via the
  real `interactBlock` path (69:5 off ↔ 69:13 on, lamp follows both ways);
  piston extends 33:5→33:13 + head 34:5, pushes one block.
- Listing: `$meta.image` set (blue-water day scenic, 1.3MB hosted PNG).
- NOT verified: multiplayer 777 join (blocked — no server access/credentials).
- Ported 1.20.6 lifecycle (2026-12-03, 777-native, synthetic-verified, no 766
  bytes reused): `config-session-777.js` (known-pack/cookie/tags/packs/
  transfer lifecycle, 13/13), chunk validation hardening (`chunk-modern.js`
  + `parseChunkColumnValidated`, error context + trailing checks),
  `item-slot-777.js` (component Slot scaffold, 6/6), `play-codec-777.js`
  schema engine + `app/js/debug/capture-777.js` coverage runner (seed 2/90 play,
  1/21 config, 0 errors), `entity-metadata-777.js` wire engine (3/3),
  `session-modern.js` config gaps closed (cookie/resource/transfer/custom/
  disconnect; fixed registry-key store bug); audit A10-A13 cover all of it.
  Per-packet field tables + real captures still need a live 26.3 server.
