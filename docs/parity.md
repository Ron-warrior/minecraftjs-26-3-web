# Parity gap list: this build vs vanilla Minecraft Java 26.3

Written 2026-12-12. Updated 2026-12-25 for items 14 and 15: map packets, natural
spawn groups, structure cube/palette random, minecart AABB/furnace slowdown,
fishing RandomSequence, all leash holders, hex display text, random-disc
area-cloud particles, uncapped waterlogging, real sign-edit packets and Rust
template/fossil support; item 15 adds LAN relay sharing with lock, whitelist
and Ask to Join, settings search, Fuzzy Leaves, boat lily-pad break,
server-completed eating/drinking and biome-tinted water cauldrons. Updated 2026-12-20: the 26.3 data parity audit section
and the mob, structure, brewing, sound, particle and priority rows were
rebuilt against main `9c1ed3b9` with item 10 added (real 26.3 structure
templates: full JigsawPlacement port, vanilla mirror/rotation, all 40
processor lists, real non-jigsaw family layouts, 21 real structure sets,
per-def biome gates, terrain matching and adaptation pass, template block
entities/chest loot/entities, 137 real structure loot tables, spawn overrides
and the Rust template painter with a JS fallback flag; see
`docs/parity-audit-26.3.md`).
Updated 2026-12-19 for item 2: all 341 legacy block rows
now drop what 26.3 drops through `drops263` and the shared loot compiler.
Updated 2026-12-18 for the legacy block row names, sounds
and tools, the block loot condition fixes, and the fresh 26.3 data audit in
`docs/parity-audit-26.3.md`.
Updated 2026-12-16 for the 26.3 world-height and native
block-state path, the Rust core wiring, and an honest live-vs-harness map.
This is the honest map of what exists, what partly exists, and what does not
exist yet. Job sizes: S = hours, M = days, L = one to two
weeks, XL = a month or more of focused work.

Status key: **Exists** = works close to vanilla. **Partly** = works but
differs from vanilla in ways a player can feel. **Missing** = not built.

★ = matters most for a player being able to actually play a survival world.

## The one big fact first

The live singleplayer game now generates **26.3 worlds** through the 26.3
generator (`app/js/local/gen263.js` and `app/js/local/vanilla26/generator263.js`).
Live Rust stages cover density/climate/biome (`d263_*`), staged terrain
(`aquifer26_*`/`surface26_*`/`carver26_*` via `terrain-wasm263.js`, with the
monolithic `terrain26_*` fallback), decoration (`features26_*`), structures
(`structures26_*` plus `structures2_*`), block-state conversion
(`convert26_*`) and native Nether/End generation (`nether26_*`, whose chunk
call runs the 26.3 nether cave carver, and `end26_*`). Overworld chunks cover **y = -64..319
(24 sections, 384 tall)** and carry a native `sections263` copy of real 26.3
global block-state ids
from the 35,723-state palette (`app/data/mc263-blocks.json`: deepslate and
its variants/ores, copper, amethyst, tuff, calcite, dripstone, moss, azalea,
sculk, sculk vein, plus block properties). That native copy is sent over
`map_chunk` (`nativeData`/`nativeBitMap`), stored on the server chunk and
client `Chunk`, sliced over the full height, and drawn with the native
26.3 mesher/Rust `mesher26_chunk`. Server lighting covers the same 24
sections (`lights_compute24` in Rust).

Live Nether and End chunks cover the real 26.3 dimension height **y = 0..255
(sections 4..19 of the same 24-section layout)** and use the same legacy cells
+ `sections263` native copy pair. The Nether native stage fills its logical
height 128 (y = 0..127, sections 4..11). The End native stage fills the full
256 height (y = 0..255, sections 4..19) with exact vanilla outer islands and
biomes; structures2/overlays still build above the terrain (End cities reach
y = 177, max y 255). The engine underneath still keeps the legacy 1.8 cell store (`id << 4`,
0..255 semantics widened to 24 sections for bounds) for gameplay and old
saves. For a chunk with no native copy (an old 1.8 save, or a column edited
locally) the slice and mesher fall back to that legacy path; server-side
block edits in 26.3 Nether/End are bounded to y 0..255 (the client chunk
bounds remain -64..319).
Old 1.8 worlds keep the 0..255 1.8 generator. The protocol-777 multiplayer
codec and connect path exist in `app/js/net/connection.js` and `app/js/net/tcp.js`,
but they are not verified against a live 26.3 server. Live Nether and End
generation now runs on the native Rust stages `nether26_*` (its chunk call
runs the 26.3 nether cave carver) and `end26_*` through the same worker/wasm
pool as the Overworld (bridge
`app/js/local/vanilla26/nether-end-wasm263.js`, loader wrappers
`api.nether26`/`api.end26`). They use their real 26.3 dimension height y = 0..255 (dimension_type height
256, min_y 0; sections 4..19 of the 24-section engine layout). The Nether
native stage fills its logical height 128 (y = 0..127, sections 4..11). The End
native stage fills the full 256 height (y = 0..255, sections 4..19) with exact
vanilla 26.3 outer islands (`EndIslandFunction` + `SimplexNoise` seeded from
`LegacyRandomSource(seed).consumeCount(17292)`) and exact `TheEndBiomeSource`
biome selection (4096 chunk^2 center; erosion `end/islands` at chunk-center
samples; thresholds 0.25 / -0.0625 / -0.21875). structures2/overlays still
build above the terrain (End cities to y = 177). They carry native 26.3 states
in `sections263` and native biome grids (used by `structures2`; the wire still
sends the legacy biome columns), with the `structures2` overlay (nether
fortress/bastion/fossil, end city) and the End pillars/exit fountain/entry
platform on top. `?nether=js` and `?end=js` select the old legacy JS
generators (`nethergen.js`/`endergen.js`).

What is **still not 26.3** on the live path:
- The native packet sends raw uncompressed u16 states for each present section
  (correct real ids, but bigger `map_chunk` packets than palette-compressed
  26.3), and the native path reuses the legacy light arrays. The live wire
  is the 1.8-style `map_chunk` layout with two extra native fields, not
  protocol 777 chunk packets.
- Gameplay, inventory, mobs and most interactions still store legacy
  1.8 block cells and item damage values internally (legacy block drops now
  run the real 26.3 loot tables through `drops263`; see the 26.3 data parity
  audit section below). The mapping layer
  `app/js/world/ids263.js` now converts live block cells to real 26.3 block
  states, maps legacy item ids/metadata to real 26.3 item names, ids and
  component defaults, and maps legacy mob ids to 26.3 entity types;
  `inventory263.js`, `gameplay263.js` and `entities-live263.js` expose the
  26.3 views to the live systems; live server item naming/saves and block
  helpers (`state263At`, `block263At`, `setState263At`) use the mapping layer,
  while inventory slots still store legacy ids and expose a 26.3 view through
  `stack263Of`/`normalizeItem263`/`inventory263`. Player place/mine works at
  -64..319 in the Overworld and 0..255 in 26.3 Nether/End (1.8 worlds keep
  -64..319 bounds), but 26.3-only blocks and state properties still map to
  legacy stand-ins for the 1.8 simulation where it has no equivalent.
- All 51 legacy live mob types (48 legacy mobs plus `snow_golem`, `iron_golem`
  and `villager`), item drops, arrows, snowballs, eggs and stuck arrows run the
  Rust entity kernels through `entity-wasm263.js` across the whole
  loaded world, with no spatial window (the old 32x48x32 grid fallback is
  gone) and the JS path as safety fallback (`?mobs=js`, `?items=js`,
  `?proj=js`). The bridge holds up to 512 live mobs, 512 item drops and 512
  projectiles each; above that the safety fallback is used. Special AI (slime
  and magma splits, ghast and blaze fireballs, enderman teleport and block
  pickup, spider climbing, skeleton bows, creeper fuse and explosion, witch
  potions, villagers, passive animals) is in Rust (`entity_special.rs`,
  `entity_extra_ai.rs`). Mob deaths roll the real 26.3 loot tables in Rust
  (`loot.rs`, `loot_tables.rs`) and in JS (`loot263.js`); burning deaths use
  the furnace-smelt rule, and removal-only deaths emit remove flags without
  loot or XP. Limits: Rust live death context passes killer, looting and
  vehicle as zero (player kills use the JS `kill` path with the same tables),
  and the wasm host uses defaults for player look direction, the mob-griefing
  gamerule and villager inventory stock. Mob hurt and arrow hit checks stay in
  JS around kernel movement; packets, sounds and pickup merging stay in JS.
  The 39 added mobs (ids 121..159) have per-mob 26.3 AI in
  `app/js/local/vanilla26/ai-*.js` (stats in `app/data/mc263-mob-stats.json`,
  spawn rules in `app/data/mc263-mob-spawn-rules.json`). Item 12 ports the
  remaining 9 handlers and 13 empty stubs to Rust, so all 39 added mobs tick
  in Rust (`ADDED_MOB_RUST_READY` true for all 39); it also uses real
  per-entity eyeHeight from 26.3 data, rolls piglin bartering from the real
  `gameplay/piglin_bartering` table and confirms all 23 `natural:false` mobs
  are absent from real biome spawn lists. Legacy `shulker`
  69 has real peek/bullet/teleport/dye AI in `ai-shulker263.js` mirrored by
  Rust `shulker_tick`. `server.js` applies bogged poison arrows and persists
  added-mob AI state across save/load. They use the same real 26.3 loot
  tables (JS `loot263.js`, Rust `loot_tables.rs`).
- Saves keep the 24-section legacy cell form plus a `Freebuff` palette inside
  base64 `level.dat` + region `.mca` payloads in the IndexedDB JSON save
  (`saveFormat 2`). Native 26.3 chunks (Overworld, Nether and End) also save
  `sections263` plus matching `minY`/`height` in `Freebuff` and restore it on
  reload. Old saves without native data still load through the legacy 24-section
  cell path. `?codec=js` forces the JS codec and `?convert=js` keeps the JS
  conversion stage; both still work. A full vanilla 26.3 world round-trip is
  not supported.
- `mossy_deepslate_bricks` is absent from the captured 26.3 block registry
  (`app/data/mc263-blocks.json`), so that block has no native state id here.
  The mapping layer never emits it; the real 26.3 blocks are
  `deepslate_bricks`, `cracked_deepslate_bricks`, `deepslate_tiles` and
  `cracked_deepslate_tiles`. `tools/check-registry263.mjs` checks this.
  The mapping layer never emits it as a 26.3 block (`cracked_deepslate_bricks`,
  `deepslate_bricks`, `cracked_deepslate_tiles` and `deepslate_tiles` exist);
  `tools/check-registry263.mjs` and `tests/test-registry-consistency263.mjs`
  check the registries stay consistent.
- The 26.3 generator is not fully vanilla: all 52 structure types use the real
  1,511 26.3 `.nbt` templates, 245 template pools, 40 processor lists and 21
  structure sets. Item 10 made jigsaw assembly (JigsawPlacement port), mirror
  and rotation, processor lists, non-jigsaw family layouts, template block
  entities, chest loot, template entities, spawner blocks, spawn overrides
  and per-def biome gates real, and item 11 makes terrain adaptation real (a
  Beardifier density pass in the JS and Rust terrain path: `final_density`'s
  `minecraft:beardifier` node with real `beard_thin`, `beard_box`, `bury`,
  `encapsulate` and junction terms; strongholds included via
  `structures2_ring_positions`; Nether/End set and clear the shared d263
  Beardifier per chunk; the post-paint pass is removed). Item 12 saved the
  server structure block-entity maps with the world. Item 13 replaces the
  bounded waterlogging neighbour pass with the real scheduled fluid tick
  queue (waterlogged cells act as water sources at the 5-tick water delay,
  one hop per scheduled tick, `wl` flags across `rebaseQueue` and dimension
  state packing, JS fallback for waterlog-relevant Rust batches, template
  `APPLY_WATERLOGGING`; the 150-entry / 8 ms cap is removed, with the deferred
  path kept only as an opt-in overload safety net), and
  replaces the procedural `ocean_monument` shell with the exact 26.3
  `OceanMonumentPieces` generator (`ocean-monument263.js`: room graph and RNG
  order, all 12 piece IDs, fitters, N/E/S/W order, `postProcess` order, gold
  core, wet sponge and three elder guardian spawns), plus the real 29-block
  `required_ocean_monument_surrounding` quart-cube gate and center-height
  sampling in `structures263.js`; the Rust facade reuses this JS generator
  and the deterministic shell stays only as the exception fallback. The 16
  placed entries, including all 16 template/fossil entries, now run in the
  Rust kernel (`features_tpl.rs`) on the exact JS-equivalent algorithm, with
  the JS exact path as fallback. The 373 placed entries now run in the Rust
  kernel, including all 16 template/fossil entries (`features_tpl.rs`). Item 13 also carries piglin barter NBT through Rust
  `EV_SPAWN_DROP` (enchanted books `StoredEnchantments`, iron boots `ench`,
  soul speed 1..maxLevel) and closes gap-1 loot/spawn details: full 26.3
  `EnchantmentHelper` for `enchant_with_levels`/`enchant_randomly`, fractional
  `set_damage`, exact `LootTable.fill` shuffle/split, `LootPool` condition
  filtering and single-entry no-RNG draws, real `exploration_map` server map
  allocation (`MapItemSavedData.createFresh` grid snap, `map_id` NBT and legacy
  damage field), the real `ChunkGenerator.findNearestMapStructure` locator
  with target `MapItemSavedData` decoration and map-packet/client save/draw,
  spawn-override pack chance/RNG order (old 1/3 gate removed) and real
  `NaturalSpawner.spawnCategoryForPosition` group placement. Item 14 closes the
  remaining item 13 limits: the legacy 1.8 binary map-packet decoder and
  minimal proto-modern decoder now decode and encode the exact 26.3 map-data
  layout with target decorations; natural spawning uses per-mob cluster/group
  sizes and weights with real `SpawnPlacements`/collision checks; structure
  features use real block tag/property checks and vanilla positional palette
  random; minecart collision uses full `Entity.move` AABB resolution and
  `MinecartFurnace.applyNaturalSlowdown`; the live fishing call uses the
  persistent world `gameplay/fishing` RandomSequence; leash holders persist
  for every 26.3 holder type and controlled/aggravated state uses real
  components; arbitrary hex display text colours render exactly; area-cloud
  packets send vanilla random-disc particle positions, one point per packet;
  sign edits use the real 26.3 `sign_update` 0x3E packet with the side slot
  and a legacy 1.8 fallback. What remains: tag numeric ids are not stored
  because the 26.3 client jar has no numeric tag-id report (`registries.json`)
  and `TagNetworkSerialization.NetworkPayload` maps tag names to registry
  entry ids, not tag ids (resource-name tags with resolved members are the
  closest real form); Rust leaves the ocean monument as a measured JS
  delegation (seed-42 5x5 native window paints identical 13,774 blocks in
  12,450 ms auto vs 11,518 ms JS, +932 ms/+8.1%); the fishing sequence
  persists in browser-JSON save (`fishingRandomSequence263`) rather than a
  vanilla `random_sequences.dat` (plain reason: saves are browser JSON, not
  DataStorage files; closest real alternative: exact sequence state and draw
  order survive in the JSON); Nether/End saves keep the legacy cell form.
  No browser visual check was run for the new rendering. Live 26.3 biome colour/effect
  selection now uses the native 26.3 biome table (see the 2026-12-17 note at
  the end of this file); legacy 1.8 saves/worlds keep the 1.8 palette.

Almost every gap below is one of two kinds:

1. "The 26.3 height/state path is wired but the game around it is still 1.8"
   — closing it means moving gameplay and protocol to native states. Job: XL.
2. "The 1.8 game itself has holes a survival player feels today" — these
   are fixable now, one by one. Several were fixed alongside this document
   (see the last section).

## World generation

| Area | Status | Size | Note |
|---|---|---|---|
| Live terrain/biomes | Partly ★ | XL | 26.3 worlds use the 26.3 generator over y -64..319 (24 sections) through the staged Rust terrain path (`aquifer26_*`/`surface26_*`/`carver26_*` in `terrain-wasm263.js`, with `terrain26_*` fallback), with native state ids (deepslate below y=0, copper, amethyst, sculk and the rest of the 26.3 palette) in `sections263`; 1.8 saves keep the 1.8 GenLayer and 0..255. `?terrain=js`, `?carve=js`, `?aquifer=js` and `?surface=js` keep the JS stages. Native 26.3 biome id columns now flow to the client (`Chunk.biomes263`, `World.getBiome263`, `SliceWorld.getBiome263`, `map_chunk` `pkt.biomes263`); live mesher tints, sky/fog/cloud/water-fog colours and map colours use the 26.3 biome effects with the 1.8 palette only as fallback when no 26.3 biome exists (see the 2026-12-17 note at the end). Structures are incomplete (below). |
| Biomes (26.3 registry) | Partly | M | `app/js/world/biomes263.js` has all 67 biomes with exact ids and passes its test. Live 26.3 worldgen uses it for biome names, ids, placement and structures (`gen263.js`, `generator263.js`). Native 26.3 biome ids are stored on server/client chunks (`c.biomes263`, `Chunk.biomes263`) and mesh slices, so the live legacy mesher (`mesher.js`) takes grass/foliage/dry-foliage/water tint from `render/tint263.js` (swamp/dark-forest modifiers, fixed spruce/birch leaf colours, lily pad), the renderer takes sky/fog/water-fog/cloud colours from biome effects via `sky.js biomeSkyFog263`, and map colours use `world/map-colours263.js`. `world/biomes.js` is only the fallback for legacy 1.8 saves/worlds or missing 26.3 biome data. Live climate consumers (`world/biome-live263.js`, used by `render/weather.js` rain/snow type, `render/shader-frame.js` temperature/precipitation uniforms, `render/entity-renderer.js` temperature, the `game.js` eye temperature and the F3 biome line) also prefer 26.3 biome data with the legacy table as fallback. The main thread initialises `biomes263` and `tint263` in `assets.js` so renderer/particle lookups have the table. |
| Structures | Mostly ★ | S | Live 26.3: all 21 vanilla 26.3 structure sets / 52 types are placed, using the real 1,511 26.3 `.nbt` templates (245 template pools, 40 processor lists, packed in `structure-templates.bin`, 5,253,476 bytes). Rust `structures26_*` / `structures2_*` handle placement with `?structures=js` fallback; templates are painted from the packed NBT data. Item 10 replaces the approximations: starts now come from the 26.3 structure JSONs (start_pool, size, start_height, start_jigsaw_name, pool_aliases, max_distance_from_center, dimension_padding, use_expansion_hack, project_start_to_heightmap), jigsaw assembly is a full `JigsawPlacement` port (pool shuffles, weighted template expansion, aliases, priorities, VoxelShape 0.25 deflate, expansion hack, groundLevelDelta, junctions, vanilla RNG order), mirror and rotation are vanilla across all 35,723 states × 12 transforms, all 40 processor lists run with vanilla positional RNG, shipwreck/ocean ruin/ruined portal/igloo/nether fossil/end city/woodland mansion use their real vanilla layouts, terrain matching uses GravityProcessor, template block entities/chest loot/spawners/entities are emitted on chunks, 137 real structure loot tables replace the hand-coded chest pool (decorated pots roll their real `pots/trial_chambers/*` table into the single-slot `chestLoot` map), spawn overrides follow the real JSON (pillager outpost, fortress, monument, swamp hut; ancient_city and trial_chambers empty), and every def is gated by its real biome tag and dimension (bastion_remnant, nether_fossil, ruined_portal_nether dim 1; end_city dim 2). The Rust template painter paints precompiled templates through wasm and records every JS fallback in `templateInfo`/stats; its parity test passes 4,553 checks. Covered by `tests/test-structures263.mjs`, `tests/test-structures3-263.mjs`, `tests/test-template-engine263.mjs`, `tests/test-jigsaw-engine263.mjs`, `tests/test-jigsaw-live263.mjs`, `tests/test-template-families263.mjs`, `tests/test-template-rust263.mjs`, `tests/test-processor-lists263.mjs`, `tests/test-structure-loot-server263.mjs`, `tests/test-terrain-fit263.mjs`, `tests/test-spawn-overrides263.mjs`, `tests/test-biome-gate263.mjs`, `tests/test-loot-integration263.mjs` and `tests/test-worker-template263.mjs`. Item 11 makes terrain adaptation real: `final_density`'s `minecraft:beardifier` node runs in the JS and Rust terrain paths with vanilla `beard_thin`/`beard_box` (`getBeardContribution`, 24³ kernel, affected box inflated by 24), `bury` and `encapsulate` (`getBuryContribution`) and junction terms (0.4); pieces come from the assembled starts and start heights use base terrain without beardifier; the post-paint pass is removed. Its gates are `tests/test-beardifier263.mjs`, `tests/test-beardifier-structures263.mjs`, `tests/test-rust-beardifier263.mjs` and `tests/test-webcraft-gaps263.mjs`. Item 13 adds the exact 26.3 `OceanMonumentPieces` generator (room graph and RNG order, all 12 piece IDs, fitters, N/S/E/W order, `postProcess` order, gold core, wet sponge, three elder guardian spawns; the Rust facade reuses the JS generator and the deterministic shell is only the exception fallback), the full scheduled waterlogging fluid tick queue (5-tick source delay, one hop per tick, `wl` flags across `rebaseQueue` and dimension packing, template `APPLY_WATERLOGGING`; the 150-entry / 8 ms cap is removed with an opt-in overload safety net), and the 373 placed entries now run in the Rust kernel, including all 16 template/fossil entries (`features_tpl.rs`, 28 real `.nbt` templates and 20 orientation rows). Item 13 also adds the 29-block `required_ocean_monument_surrounding` gate and center-height sampling, carries piglin barter NBT through Rust `EV_SPAWN_DROP`, and closes gap-1 loot/spawn details (full 26.3 `EnchantmentHelper`, fractional `set_damage`, exact `LootTable.fill` shuffle/split, `LootPool` condition filtering/single-entry no-RNG draws, real exploration-map allocation and target `MapItemSavedData` decorations through the `ChunkGenerator.findNearestMapStructure` locator and `NaturalSpawner.spawnCategoryForPosition` group placement). Remaining limits: tag numeric ids are not stored (no numeric tag-id report in the 26.3 client jar; `TagNetworkSerialization` keys tags by resource location while its numeric lists are registry entry ids, so resource-name tags with resolved members are the closest real form), Rust leaves the ocean monument as a measured JS delegation (seed-42 5x5 native window paints identical 13,774 blocks in 12,450 ms auto vs 11,518 ms JS, +932 ms/+8.1%), the fishing sequence persists in browser-JSON save (`fishingRandomSequence263`) rather than vanilla `random_sequences.dat`, jar-dependent data tools need the client jar, and no browser visual check was run for the new rendering. 1.8 worlds keep their legacy structure set. |
| Caves | Partly | M | 1.8 saves keep seed-exact worm caves + ravines. 26.3 worlds run the staged Rust aquifer, material rules and carvers across the full -64..319 range (`aquifer26_*`, `surface26_*`, `carver26_*` via `terrain-wasm263.js`, with monolithic `terrain26_*` fallback); parity is covered by the terrain/aquifer/carver diff harnesses. |
| Ores | Partly | M | 1.8 saves keep old ore sets/heights. 26.3 worlds use the 26.3 feature stage, and native sections carry deepslate variants/ores below y=0; legacy block drops route through the real 26.3 loot tables via `drops263` (see the 26.3 data parity audit section below), while block state lookups and interactions still resolve through legacy block cells/ids. |
| Seeds | Partly ★ | S | Was: typed seeds were cut to 32 bits at server start, so two different big seeds made the same world. Fixed with this document (see last section). Text-seed hashing already matched vanilla. |
| Spawn point | Partly | S | `gen263.js findSpawn` walks a spiral up to 64 chunk rings (16 blocks per ring, up to 1024 blocks; fallback 128 rings = 2048), rejecting water/lava surfaces and heights above 200. Vanilla 26.3 keeps searching with biome viability rules, so spawns can still differ. |
| Nether / End | Partly ★ | M | Live Nether/End run on the native 26.3 Rust stages `nether26_*` (its chunk call runs the 26.3 nether cave carver) and `end26_*` through the same worker/wasm pool as the Overworld (`app/js/local/vanilla26/nether-end-wasm263.js`; loader wrappers `api.nether26`/`api.end26`). They use the real 26.3 dimension height y = 0..255 (dimension_type height 256, min_y 0; sections 4..19 of the 24-section engine layout). The Nether native stage fills its logical height 128 (y = 0..127, sections 4..11). The End native stage fills the full 256 height (y = 0..255, sections 4..19) with exact vanilla 26.3 outer islands (`EndIslandFunction` + `SimplexNoise` seeded from `LegacyRandomSource(seed).consumeCount(17292)`) and exact `TheEndBiomeSource` biome selection (4096 chunk^2 center; erosion `end/islands` at chunk-center samples; thresholds 0.25 / -0.0625 / -0.21875); structures2/overlays still write above the terrain (End cities reach y = 177). Chunks carry native 26.3 flattened states in `sections263` (plus legacy 1.8 cells in `sections` for gameplay); the native 4x4x4 biome grids from the Rust stages drive `structures2` placement and are exposed on the generator (`nativeBiomes`/`nativeBiomeCells`); the wire keeps sending the legacy biome columns and now also sends native 26.3 biome columns as `pkt.biomes263` (see the 2026-12-17 biome colours note). `structures2` still runs on top for nether fortress/bastion/fossil and end city with native-height/biome providers; the End overlays (10 obsidian pillars, bedrock exit fountain with end portal, obsidian entry platform at x=100,y=48) and the legacy Nether fortress fallback (when `structures2` is off or fails) are kept and write native states. `?nether=js` and `?end=js` select the old legacy JS generators (`nethergen.js`/`endergen.js`). Verified by `nether-diff.mjs`/`end-diff.mjs` (420 chunks, 5 seeds each, deterministic, snapshots match) and the focused wiring test. `end-diff.mjs` also diffs the End stage bit-for-bit against the pure-JS reference `end-ref263.js` (0 block and 0 biome differences). Nether/End chunks save in the 26.3 section format (`sections263` plus `minY = 0` / `height = 256` in `Freebuff`) and reload with their native 26.3 sections; old legacy-cell Nether/End saves still load through the legacy path. |

## Lighting and sky

| Area | Status | Size | Note |
|---|---|---|---|
| Block/sky light | Partly ★ | L | Server-side generation lighting is clamped to one chunk; the client relights across loaded chunks, so seams can show as wrong darkness at chunk borders until relight catches up. A full cross-chunk server light engine is missing. |
| Sky, sun, moon, stars | Partly | M | Stars, moon phases and clouds work. `renderer.js updateEnvironment` now uses 26.3 biome effects for sky, fog, underwater water-fog and cloud colours (`sky.js biomeSkyFog263`, camera biome passed from `game.js`), keeping the 1.8 formulas as fallback when no 26.3 biome exists. Not checked in a browser or on a GPU. |
| Smooth lighting / AO | Exists | — | Client mesher does smooth light + ambient occlusion. |

## Mobs and their AI

| Area | Status | Size | Note |
|---|---|---|---|
| Mob roster | Exists | — | All 87 `type: mob` entities are live: 90 legacy mob type mappings (48 legacy mobs + 3 non-mob legacy types + 39 added mobs, ids 121..159), 0 mobs missing. The 39 added mobs have spawn, tick, damage, real loot, 88 named spawn eggs plus base egg 383, 39 models/textures and natural spawns (60 biomes, 16 mobs). All 39 have per-mob 26.3 AI goals, one stats table (`mc263-mob-stats.json`) and real spawn rules (`mc263-mob-spawn-rules.json`); audit item 9. |
| AI behaviour | Mostly ★ | — | 51 legacy live types run the Rust kernels (pathfinding, targeting, fleeing, wandering, slime/magma splits, enderman, spider, skeleton, creeper, witch, villagers, passive animals); `breeze` 126, `creaking` 131 and `sulfur_cube` 151 also tick in Rust with an explicit ready flag (`ADDED_MOB_RUST_READY`). All 39 added mobs have real per-mob 26.3 goal sets in `app/js/local/vanilla26/ai-*.js` (goat ram/long jump/horn break, frog lily jump/tongue/magma, allay pickup/deliver/cooldown, warden sensing/anger/sonic boom/dig-out, breeze wind charge/jump/slide, armadillo roll/peek/scute, sniffer sniff/dig/biome seeds, camel sit/dash/riders, tadpole growth/variant, axolotl play dead/bucket, piglin barter/zombify, hoglin retreat/zombify, strider lava/cold/steer, happy ghast float/dodge, ravager, pillager, bogged, creaking and more); the other 36 added types use the JS tick path by flag. Legacy `shulker` 69 has real peek/bullet/teleport/dye AI in `ai-shulker263.js` mirrored by Rust `shulker_tick`; `server.js` applies bogged poison arrows and persists added-mob AI state. Stats live in one table (`app/data/mc263-mob-stats.json`). Gap 1 closed in audit item 9. |
| Spawn rules | Mostly ★ | S-M | Vanilla spawn caps, light-0 hostile spawns and 128-block despawn exist. All 39 added mobs have spawn rules in `app/data/mc263-mob-spawn-rules.json` (biome list, weight, group min/max, light, height, block/placement predicates and mechanism source; 16 natural mobs match the 26.3 biome fixture across 60 biomes, 23 are non-natural with real sources such as sniffer egg only; 856 fixture checks). The shared spawn engine enforces the rule predicates. Remaining: full 26.3 spawn potential/density details. |
| Mob persistence | Exists | — | Fixed since this document: mobs/entities are packed and restored with stable UUIDs (`server.js`, `mobs.js`), so named mobs, pets and farm animals survive reload. |
| Bosses | Partly | M | Ender dragon and wither exist in 1.8 form; 26.3 dragon fight phases, crystals perched logic and respawn differ. |

## Combat and damage

| Area | Status | Size | Note |
|---|---|---|---|
| Melee / bow / armor math | Partly ★ | S-M | Damage pipeline exists (hurt resistance 10 ticks, armor points, Protection EPF random pick, Resistance, thorns, totem). Bows and arrows now use vanilla numbers end to end: charge curve, `ceil(speed × 2.0)` damage, Power, Punch, Flame, Infinity, crits, and one flight path for bow/skeleton/dispenser arrows with 0.99 drag and 0.05 gravity. Remaining gap: no attack-cooldown sweep for 1.9+ combat feel because the live game is 1.8 combat. |
| Fall damage | Exists | — | Fixed with this document: landing block matters (slime 0 unless sneaking, hay x0.2, water/bubble columns 0), Jump Boost reduces, ceil rounding matches the client. |
| Contact damage | Exists | — | Fixed with this document: cactus and magma block contact damage (1 damage per hurt-resistance cycle, vanilla messages). |
| Explosions | Partly | M | Fixed since this document: vanilla explosion math in `app/js/local/vanilla/explosion.js` (blast resistance, exposure rays, knockback, water sets damage to zero). Remaining: 26.3-specific block/entity differences. |
| Fire / lava / drowning / suffocation / void / lightning / anvil | Exists | — | All present with vanilla-ish numbers. |

## Health, hunger and food

| Area | Status | Size | Note |
|---|---|---|---|
| Hunger drain | Partly ★ | M | Drain is coarse (movement-based steps). Vanilla exhaustion sources (sprinting, jumping, mining, healing, swimming) each add their own amounts. Players feel "hunger goes down at odd times". |
| Regeneration / starvation | Partly | S | Fast regen at food >= 18 (1 HP / 80 ticks) and starvation floors per difficulty exist; vanilla hunger drain table with saturation, regeneration tiers and starving landed (see bottom). 26.3 exhaustion/timing details can still differ. |
| Food values | Exists | — | Fixed with this document: complete 1.8 food table, correct values, saturation capped by food level, golden apple regeneration/absorption, raw chicken hunger chance. |
| XP orbs | Exists | — | Fixed since this document: XP orbs are real entities (vanilla denominations, fly to player, merge, save with world). |
| Smelting XP | Exists | — | Fixed with this document: taking furnace output grants fractional recipe XP (iron 0.7, gold 1.0, foods 0.35, charcoal 0.15, glass/stone 0.1, ...) through a saved bank. |

## Inventory

| Area | Status | Size | Note |
|---|---|---|---|
| Main/armor/cursor | Partly ★ | M | 36 main + 4 armor + cursor exist and persist. Death used to drop only main slots: armor and cursor items survived death for free. Fixed with this document. |
| Ender chest, offhand | Partly | M | Ender inventory exists and persists. Offhand slot is a 1.9+ feature; the live 1.8 inventory has none, so shields/totems in offhand (26.3 combat) cannot exist yet. |
| Death drops of XP | Exists | — | Fixed with this document: XP level/bar/total reset on death unless keepInventory; armor and cursor items drop too. |
| Item durability, enchantments, anvils | Exists | — | Present in 1.8 form, including prior-work cost and enchant merging. |

## Crafting and furnaces

| Area | Status | Size | Note |
|---|---|---|---|
| Crafting | Partly ★ | M | 2x2 and 3x3 crafting work with the 1.8 recipe table and the full 26.3 recipe data (1,266 crafting, 116 cooking, 351 stonecutting, 30 smithing) and the full 26.3 block and item tables (1,286 official blocks / 1,360 live rows, 1,658 official items / 1,737 live rows, see `docs/full-263-audit.md`). The 26.3 recipe-book UI is now live on survival screens: a Recipe Book button sits above the top-right of the container GUI, and the default `R` key (`recipeBook` binding) opens it on the player inventory (2x2), crafting table (3x3), furnace, blast furnace, smoker, stonecutter and smithing table. It is not shown on the creative inventory, chests or other containers. Tabs list Crafting (1,266), Cooking (116: 73 smelting, 25 blasting, 9 smoking, 9 campfire), Stonecutting (351) and Smithing (30: 12 transform, 18 trim), with live 26.3 item/block display names and icons from `app/data/items.json` and the four recipe tables. It has a search box, craftable-only toggle, paged list, persistent selected/ghost state, and touch-sized targets with no hover-only actions; touch search also has an on-screen QWERTY keypad. Craftable rows fill the current crafting grid or set the matching station input/recipe through normal container clicks (the server stays authoritative). Missing-ingredient rows and wrong-station rows show as dimmed ghosts and leave slots unchanged. Campfire cooking recipes apply through the campfire screen, and placed campfire/soul campfire blocks cook four slots (600 ticks per item, popping cooked items out as drops, saved with the world). Special crafting recipes with up to four ingredients (firework rocket/star/fade, banner duplicate, map cloning, repair item, book cloning, transmute, dye, shield decoration, tipped arrow, suspicious stew) fill and craft on the 2x2 inventory grid; the decorated pot uses the real 26.3 3x3 cross recipe (back top-middle, left middle-left, right middle-right, front bottom-middle) and, like map extending, uses the 3x3 crafting table. Remaining gaps: a desktop Chromium run on a local build checked the button, `R` key, tabs, search, pager, ghost state, a server-authoritative stick fill and the touch-sized 390x844 layout with its close button and on-screen QWERTY keypad, but a real-phone play-through has not been recorded yet. Save format is unchanged and the old stonecutter grid UI still works. |
| Furnace | Exists | — | Smelting/fuel tables, 200-tick cook, lit state, hopper interaction exist. |
| Blast furnace / smoker | Exists | — | Fixed since this document: block ids, half-time smelting (2x speed), 2x blast XP, own GUI state, saved with the world. |
| Brewing / enchanting | Partly | S | All 279 real 26.3 brewing recipes are wired (`app/data/brewing263.json`); the 43 real enchantments and 51 damage types are in runtime data with their tags (643 tags in total). Remaining: several tag helpers are not wired (villager trades, spawn equipment), 18 post-1.8 enchantments use local numeric ids 70..87, and enchanting table costs and trade details keep 1.8 rules. See `docs/parity-audit-26.3.md` gap 4. |
| Fortune / Silk Touch | Exists | — | Fixed since this document: Fortune/Silk Touch drop tables, including ancient debris scrap. |

## Redstone

| Area | Status | Size | Note |
|---|---|---|---|
| Core components | Partly ★ | M | Wire (strong/weak power), torches with burnout, repeaters 1-4 ticks, comparators, lamps, observer, pistons with quasi-connectivity, rails, sensors all exist in 1.8 semantics. |
| Tick order | Partly | M | Redstone settles within the same tick instead of vanilla's scheduled tick order, so fast clocks and same-tick contraptions behave differently. |
| Persistence | Exists | — | Pending diode/observer/torch/lamp/button work, torch burnout ages and registries (rails, sensors, analog levels) are saved and unpacked against the fresh tick clock (see bottom). |

## Farming and growth

| Area | Status | Size | Note |
|---|---|---|---|
| Crops | Partly ★ | M | Wheat, carrots, potatoes, beetroots, reeds, cactus, vines, saplings, cocoa, nether wart, kelp and stems grow (1.8 set). Missing: 26.3 crops/heroes (sweet berries, glow berries, chorus) and crop-specific light/age rules. Farmland trampling by falling entities is implemented (see bottom). |
| Random ticks | Partly | M | There is no generic random-tick engine; growth runs on per-system queues. Fine for what exists, but new growth features each need a new queue. |
| Animals/plants interaction | Partly | S | Breeding/taming exist. Bee pollination, fox crop behaviour, turtle eggs hatching rules are 26.3-era details not built. |

## Water and lava flow

| Area | Status | Size | Note |
|---|---|---|---|
| Flow | Partly ★ | M | Fluids flow in 1.8 rules (water 5 ticks/step, lava 30, levels 7/3, infinity checks) and mostly hold shapes. 26.3 changed some flow details (cauldrons, powder snow buckets, waterlogged blocks are post-1.13 systems). |
| Waterlogging | Partly | L | Waterlogged state is carried in block props/extras (`statePropsAt`, save props) for supported blocks, but this is not the full post-1.13 waterlogged state system across gameplay. |
| Bubble columns / magma | Exists | — | Bubble columns, soul sand drag and magma push exist. |

## Weather

| Area | Status | Size | Note |
|---|---|---|---|
| Rain/thunder cycle | Partly ★ | M | Timers, rain rendering, lightning strikes, rain quenching fire and snowfall snow layers (cold biomes, deepens to 7) exist. Missing: 26.3 weather (powder snow, axolotl rain rules) and some crop/fire timing details. |
| Sleep through night | Exists | — | Singleplayer sleep works (beds, time skip, spawn set). |

## Sounds and music

| Area | Status | Size | Note |
|---|---|---|---|
| Sound effects | Partly | S-M | Real 26.3 sound table: 1,991 events in registry order with 9 real categories, 1,991 `sounds.json` definitions, 8,389 sample refs, 4,941 referenced oggs (0 missing), 174 aliases. Server-rule triggers cover blocks, doors, chests, redstone, note blocks, jukebox, anvils, enchanting, furnaces, brewing/stonecutter/smithing/beacon, buckets/bottles/cauldrons, farming, combat, TNT, projectiles, fishing, player actions, item/XP pickup and level-up; the LAN host forwards sound events to guests. Item 12 maps remaining hooks to the closest real 26.3 event and wires real loops (biome, underwater, entity, ambient-block, minecart), beacon timelines, crossbow charge and jukebox 1010/1011; fake `ui.button.click`/`entity.item.pickup` hooks are removed. Item 13 verifies 26.3 has zero display sound events (`Display.java` has no `playSound` calls), so display silence is exact. Remaining approximations: client-local mining and footsteps, passive mob ambient/attack sounds, creaking ambient fallback. See `docs/parity-audit-26.3.md` gap 3. |
| Music | Exists | — | Menu/creative/nether/end music rotation uses the 32 real `music.*` events; all 22 `music_disc.*` events play on the `record` channel with 64-block range (volume 4). Jukebox play/stop uses real 26.3 `world_event` 1010/1011 with the 22-song registry. |

## Particles

| Area | Status | Size | Note |
|---|---|---|---|
| Particles | Partly | S | Block break, crits, potion swirls, portal, splash and many entity particles exist. 26.3 additions are still mostly legacy particle ids: effect particle lists are empty unless set and legacy particle id 15 is used (see `docs/parity-audit-26.3.md` gap 5). |

## Chat and commands

| Area | Status | Size | Note |
|---|---|---|---|
| Chat | Partly ★ | M | Chat, death messages, achievements, `/make` mod shortcut exist. 26.3 chat signing/system messages and clickable components are partial. |
| Commands | Partly ★ | L | A large 1.8-era command set exists (gamemode, time, weather, gamerule, give, kill, tp with selectors, scoreboard, worldborder, title...). Missing: most 26.3 commands and syntax (execute redesign, data/loot/function, tellraw JSON components as in modern, attribute, item components). Commands also use compact custom replies instead of vanilla translatable messages in places. |
| `/seed` | Exists | — | Now prints the full 64-bit seed. |

## Save format and world loading

| Area | Status | Size | Note |
|---|---|---|---|
| Save format | Partly ★ | XL | Worlds remain an IndexedDB JSON save (`spWorlds`), but now carry base64 `level.dat` and region `.mca` payloads (`saveFormat 2`, written by `app/js/world/nbt.js` and `app/js/world/anvil.js`; archive export/import exists). Saves keep legacy 24-section cells and a `Freebuff` palette; native 26.3 chunks (Overworld, Nether and End) also save `sections263` plus matching `minY`/`height` in `Freebuff` and restore it on reload. Old legacy-cell saves still load through the legacy path. This is not full vanilla 26.3 interop and a vanilla world may not round-trip fully. Loading an existing world works within this build. |
| Saved state | Partly ★ | M | Saved: meta, time, player (pos/health/food/XP/inventory/stats), edits per dimension, signs, chests, furnaces/hoppers/brews/beacons/anvils/enchants, mobs/entities with stable UUIDs, XP orbs/TNT, scoreboard, maps, and redstone pending queues/registries. **Not** saved: lighting, dropped item entities on the ground, and some fluid tick queue state. |
| Seed storage | Partly ★ | S | Was: seed cut to 32 bits in the server and saved cut. Fixed with this document: the full signed 64-bit seed is kept as a string end to end (create screen, world index, save data, generator worker). Old worlds keep working: their saved 32-bit value widens to the same world. |

## Survival vs creative

| Area | Status | Size | Note |
|---|---|---|---|
| Game modes | Partly ★ | M | Create-world screen offers survival (hardcore optional) and creative. Adventure and spectator exist via `/gamemode`. Creative inventory, instant break and flying work; survival hunger/damage gating works. |
| Difficulty | Partly | S | Peaceful/Easy/Normal/Hard exist with starvation floors and Peaceful fast regen. Mob damage scaling per difficulty is only partly vanilla. |
| Advancements | Partly | M | 1.8 achievements exist. 26.3 advancements (the full modern tree) do not; an achievements screen in modern form is missing. |
| Death/respawn | Partly ★ | S | Death screen, hardcore spectator lock, bed/world-spawn respawn exist. Was: armor/cursor/XP kept through death. Fixed with this document. |

## Two players in one world

| Area | Status | Size | Note |
|---|---|---|---|
| Open to LAN | Missing ★ | L | "Open to LAN" today only flips local flags and chat messages; a browser client cannot bind a listening port, so **no second player can actually join** a singleplayer world. |
| Multiplayer client | Partly | L | The connect-to-a-server path exists (eagler/wisp transports, proxies) and the protocol-777 codec exists for real Java 26.3 servers, but it is not verified against a live server with real credentials, and there is no relay a second browser tab can use to join a friend's world. |
| What is needed | — | L | A reachable relay: host runs the world server in one tab, guests connect over WebRTC data channels (signalling via a tiny public endpoint or manual copy-paste codes), packets relayed both ways, second player gets its own entity, inventory and health on the server. The server code already speaks the packet shapes a second client needs; the transport and per-player state split are the missing work. |

## Priority order for survival play

These are the remaining gaps after the fixes logged below (mob persistence,
Fortune/Silk Touch, hunger drain, blast furnace/smoker, spawn caps, snowfall
and the 26.3 generator are already live; see the dated log).

1. **Native 26.3 gameplay states/items/biomes** — the 26.3 generator and native
   `sections263` path are live. The canonical legacy-to-26.3 mapping layer
   (`ids263.js`), live 26.3 inventory/gameplay/entity views and the Rust entity
   ticks behind `?mobs=js` / `?items=js` / `?proj=js` are now wired; the
   remaining work is moving the 1.8 simulation's internal storage fully to
   native 26.3 states/items/biomes and adding save migration. (XL)
2. **Two-player transport** — WebRTC relay for open-to-LAN. (L)
3. **Vanilla save interop/migration** — NBT/Anvil payloads now exist inside the
   JSON save wrapper, but full vanilla 26.3 round-trip and old-save migration
   remain. (XL)
4. **26.3 content and mechanics** — 87/87 mobs are live with per-mob AI for the
   39 added mobs (audit item 9) and item 10 made structure templates real
   (jigsaw, processor lists, non-jigsaw layouts, biome gates, chest loot,
   spawners, spawn overrides, Rust template painter) and item 11 makes
   terrain adaptation real (Beardifier density pass in the JS and Rust
   terrain path; the post-paint pass is removed); item 13 closes the
   structure leftovers (exact `OceanMonumentPieces` generator with the
   29-block surrounding gate, exact `TemplateFeature`/`FossilFeature` JS
   path, gap-1 loot/spawn details, Rust piglin barter NBT through
   `EV_SPAWN_DROP`, scheduled waterlogging fluid tick queue) and adds real
   other-entity physics/interpolation (leash, fishing, boats, minecarts,
   conduit particle id 85, display base NBT and exact display silence). Item
   14 closes the item 13 limits: map packets decode and encode the real 26.3
   layout in both the legacy 1.8 binary and minimal proto-modern codecs with
   target decorations; natural spawning uses per-mob cluster/group sizes and
   weights with real `SpawnPlacements`/collision checks; structure features
   use real block tag/property checks and vanilla positional palette random;
   minecart collision uses full `Entity.move` AABB resolution and
   `MinecartFurnace.applyNaturalSlowdown`; the live fishing call uses the
   persistent world `gameplay/fishing` RandomSequence; leash holders persist
   for every 26.3 holder type and controlled/aggravated state uses real
   components; arbitrary hex display text colours render exactly; area-cloud
   packets send vanilla random-disc particle positions, one point per packet;
   the 150-entry / 8 ms cap is removed; sign edits use the real 26.3
   `sign_update` 0x3E packet with the side slot and a legacy 1.8 fallback.
   The 373 placed entries, including all 16 template/fossil entries, now run
   in the Rust kernel (`features_tpl.rs`); the JS exact path remains fallback.
   Remaining limits with plain reasons are tag numeric ids (no numeric tag-id
   report in the 26.3 client jar; `TagNetworkSerialization.NetworkPayload`
   maps tag names to registry entry ids, not tag ids, so resource-name tags
   with resolved members are the closest real form), the measured Rust ocean
   monument JS delegation (seed-42 5x5 native window paints identical 13,774
   blocks in 12,450 ms auto vs 11,518 ms JS, +932 ms/+8.1%), and
   browser-JSON save for the fishing sequence (`fishingRandomSequence263`)
   rather than vanilla `random_sequences.dat` (plain reason: saves are browser
   JSON, not DataStorage files; closest real alternative: exact sequence state
   and draw order survive in the JSON). Item 12 closed the tracked sound
   loops, metadata holder ids, exact tags, decorated pot behaviours, chiseled
   bookshelf/hanging signs, inline item defaults, recipe tag rebuild and saved
   structure block-entity maps; item 13 adds real hanging-sign block models
   with front/back editing and per-item bookshelf spines; smithing/recipe/command/advancement changes and the
   remaining Nether/End limits (saves keep the legacy cell form; live
   Nether/End terrain, End outer islands and biomes already run exact vanilla
   26.3 on the native Rust stages). See `docs/parity-audit-26.3.md` for the
   full open list with sizes and owner files. (M-XL)
5. **Remaining survival polish** — modern combat/offhand, 26.3 weather details,
   full waterlogging, cross-chunk lighting. The 26.3 recipe-book UI landed
   (crafting, cooking, stonecutting and smithing tabs; live 26.3 names/icons;
   search, craftable-only filter, ghost rows, server-authoritative grid/station
   fill, touch targets and on-screen keypad); what remains is the campfire
   station screen/timer, a real-phone play-through (desktop Chromium and an
   emulated 390x844 touch viewport were checked on a local build), and
   exact modern recipe-book parity for special recipes. (M)

## Fixed alongside this document (2026-12-12)

These player-felt gaps were implemented with this document, in
`app/js/local/server.js`, with tests in `tests/test-survival-parity.mjs`:

- **Food**: complete 1.8 food table (golden apple, spider eye, pumpkin
  pie, raw chicken, golden carrot, steak, melon slice, carrot, raw
  potato, beetroot soup...), correct values, saturation capped by food
  level, golden apple regeneration/absorption (and the enchanted
  apple's resistance/fire-resistance), raw chicken hunger chance.
- **Contact damage**: cactus (1 damage, "was pricked to death") and
  magma block (1 damage, "was melted") when feet/head touch them.
- **Fall damage**: landing block matters — slime block 0 (unless
  sneaking), hay bale x0.2, water/bubble columns 0, Jump Boost reduces;
  ceil rounding matches the client physics.
- **Death**: armor and cursor items now drop too; XP level/bar/total
  reset on death (unless keepInventory).
- **Smelting XP**: taking output from a furnace grants recipe XP
  (iron 0.7, gold 1.0, cooked foods 0.35, charcoal 0.15, glass/stone
  0.1, ...) through a fractional bank that persists in the save.
- **Seeds**: full signed 64-bit seeds end to end. Typed numeric seeds
  beyond 32 bits (and within int64) now make different worlds, `/seed`
  prints the whole value, and the world index + save store it as a
  string so nothing is rounded.

Since that audit, six more priority items have landed and been
checked: mob persistence (pack/restore with stable UUIDs), Fortune /
Silk Touch drop tables, the vanilla hunger drain table with saturation,
regeneration tiers and starving, blast furnace and smoker (half-time
smelting, 2x blast XP, own GUI state, saved with the world), vanilla
spawn caps with light-0 hostile spawns and 128-block despawn, and XP
orbs as real entities (split by the vanilla denominations, fly to the
player, merge, save with the world). Ancient debris (1-in-5 bloom,
Fortune/Silk Touch scrap), nether gold ore, basalt and blackstone are
in the block data with real drops. Note: vanilla XP cost is 352 points
at level 16 and 1,395 at level 30 (the brief's "352 for level 30" does
not match vanilla), and orb values are 1/3/7/17/37... — built to real
vanilla.

**Bows and arrows, checked against real vanilla (2026-12-12).** The brief
numbers were copied from memory in three places and the vanilla source
wins each time: the base damage table is 1 / 3 / 6 by charge, not "1 to
5" (charge 0.9 already gives 6); Power is `+0.5 per level + 0.5` (so
+50% at Power I, base damage 3.0), not "+25% per level plus 1 at full
draw"; and Punch pushes `0.6 × level` blocks/tick horizontally plus 0.1
up (the wiki measures about 3.5 blocks for Punch I and +3.3 per further
level), not a flat 3 blocks per level. Everything else matched: charge
`(t²+2t)/3` with full draw at 20 ticks and abort under 0.1, launch
speed `3.0 × charge`, `ceil(speed × baseDamage)` at impact, crit only at
exactly full draw with a uniform `0..damage/2+1` bonus (not a 1.5x
multiplier), Flame 100 ticks with endermen immune, and Infinity keeping
the last plain arrow while tipped and spectral arrows are consumed.
Skeletons fire at 1.6 blocks/tick with the vanilla 10/6/2 uncertainty and
mob damage roll; dispensers at 1.1 with inaccuracy 6. All three now go
through one `fireArrow`/`shotsTick` path in `app/js/local/server.js`.
Tipped arrows (id 440) carry a potion in their damage value, because this
engine's potions are 1.8 damage-value potions; their effects last 1/8 of
the potion duration. Spectral arrows (id 439) give Glowing for 10 s. The
criterion: both work because the new generic effects map holds any 1.8
potion id with a duration and amplifier, ticks it, saves it with the
mob/player, and is what Slowness, Speed, Poison, Wither and Regeneration
read.

## Explosions, farmland, snow, redstone persistence (2026-12-12)

Explosions now use the vanilla `Explosion` maths in
`app/js/local/vanilla/explosion.js`. Every block in reach is found by one
ray per cell of the 16³ shell with the 0.3 random jitter, each ray starting
at `power × (0.7 + rand × 0.6)` energy and losing `0.225` per 0.3-block step;
a non-air block costs `(resistance + 0.3) × 0.3`, with the resistance read
from `blocks.json` (stone 6, dirt 0.5, obsidian 1200, bedrock 3.6e6). That
replaces the old sphere, the old 0.3 drop chance (now `1/power`) and the old
flat damage. Entity damage is `((d² + d) / 2) × 8 × power + 1` with
`d = (1 − distance / (2 × power)) × exposure`, where exposure is
`Explosion.getBlockDensity` (rays from the centre to eight points of the
entity box). It goes through the normal `damage()` path, so armour and
Resistance apply, and the same `d` term is the knockback along the
centre-to-entity direction. Water sets the damage to zero but keeps that
knockback, as the brief asked.

TNT is now a primed entity with an 80-tick fuse that is saved with the
dimension (`tnts` in the dimension state, entity id kept) and re-sent to the
client on boot and on dimension travel. Creeper (power 3, charged 6), the
ghast/blaze fireballs, TNT and the bed explosion outside the overworld all
call the same `LocalServer.explode`; `Mobs.blast` is now a thin delegate.

Farmland tramples on a fall over 0.5 blocks (vanilla
`BlockFarmland.onFallenUpon`): the crop above pops, the block becomes dirt
and the gravel break sound plays. Snowfall builds snow layers in cold biomes
while it rains (`snowTick` samples columns near the player through
`gen.biomeAt`), and an existing layer deepens to 7 before stopping.

Redstone pending work now survives a save: repeater/diode edges
(`rsQueue`), observer edges (`rsObsQ`), torch flips (`rsTorchQ`), lamp ON
delays (`rsLampQ`) and held buttons (`rsButtons`) are packed with the ticks
left in their delay plus their extra fields (`on`, `want`, `m`, `id`,
`meta`), and unpacked against the fresh tick clock. Torch burnout history
(`rsTorchTog`) keeps its ages. A repeater or piston caught mid-cycle now
finishes its cycle after a reload.

Tipped arrows are brewable: splash potion + dragon's breath gives a
lingering potion (id 441), and one arrow + one lingering potion gives eight
tipped arrows carrying that potion in the damage value (dragon's breath is
id 437). Spectral arrows now send `entity_effect` 24 for the hit mob so the
client can draw its glow; the renderer has no stencil target (WebGPU
depth24plus, no mask pass) or second expanded hull per model, so the
closest real path is a spectral model tint plus an always-visible outline
box, not a true silhouette.

Tests: `tests/test-blast-farm-redstone.mjs` (falloff, resistance, exposure,
water vs knockback, TNT persistence, redstone reload, trampling, snow,
brewing). The status and priority rows above were updated on 2026-12-16 to
match these landed fixes and the Rust core wiring; the dated paragraphs below
are the original log.

## Biome colours 26.3 (2026-12-17)

- **Data.** `app/data/mc263-biomes.json` (all 67 biomes: 57 Overworld, 5
  Nether, 5 End) carries the vanilla 26.3 colours/effects cross-checked against
  the checked-in vanilla data under `tests/fixtures/263-data/`: sparse
  `grass_color`, `grass_color_modifier` (`swamp` for swamp/mangrove_swamp,
  `dark_forest`), `foliage_color`, `dry_foliage_color`; per-biome
  `water_color`, `water_fog_color`, `sky_color`, `fog_color`, `cloud_color`
  (dimension-effective ARGB `#ccffffff`), plus temperature/rainfall and the
  other effects. End `fog_color` now uses the 26.3 `the_end` default
  `#181318`; `water_fog_end_distance` was added for swamp/mangrove_swamp. See
  `docs/biome-colours.md`.
- **Live path.** Native 26.3 biome id columns are stored on chunks
  (`c.biomes263`, `Chunk.biomes263`), sent in `map_chunk` as `pkt.biomes263`,
  read through `World.getBiome263`, copied into mesh slices (`sl.biomes263`)
  and exposed as `SliceWorld.getBiome263`. The live legacy mesher uses
  `tint263.js` colours for grass, tall grass, ferns, sugar cane, leaves, vines,
  lily pads and water with the 1.8 colormap only as fallback; the native
  26.3 mesher path (`SliceWorld263`/`Mesher263` and the Rust `mesher26` tint
  arrays in `engine-wasm263.js`) reads the slice's native 26.3 biome columns;
  the renderer uses 26.3 sky/fog/water-fog/cloud effects; maps use 26.3 biome
  tints via `world/map-colours263.js`.
- **Live consumers.** `app/js/world/biome-live263.js` reads the native biome
  through `World.getBiome263` and falls back to the legacy table. Weather
  rain/snow type (`render/weather.js`), shader-frame temperature/precipitation
  uniforms (`render/shader-frame.js`), entity temperature
  (`render/entity-renderer.js`), the eye temperature in `game.js` and the F3
  biome line (`gui/debug-overlay.js`) now use it. `assets.js` initialises
  `biomes263` and `tint263` on the main thread so renderer and particle
  lookups see the 26.3 table.
- **Limits.** Legacy 1.8 saves/worlds and chunks without native biomes keep
  the 1.8 palette. Screenshots are plain canvas/GL captures with no separate
  colour path. No browser/GPU visual check was run.
- **Tests.** `tests/test-biome-colours263.mjs` (655 checks: data values, biome
  lookups for plains, desert, swamp, badlands, cherry grove, taiga, jungle,
  savanna, ocean, warped forest, crimson forest and the End, mesher tints,
  biome transport, sky/fog helper, map colours, native mesher tint path) and
  `tests/test-biome-plumbing263.mjs` (23 checks), `tests/test-map-colours263.mjs`
  (19 checks); `tests/test-biomes263.mjs` still passes.

## 26.3 data parity audit (rebuilt 2026-12-20)

See `docs/parity-audit-26.3.md` for the full headline table, the current open
list with sizes and owner files, and the check log. Short status of the areas
it covers:

- **Blocks and items:** 1,286 blocks / 35,723 states live (1,360 rows: 341
  legacy + 1,019 new); 1,658 items live (1,737 rows: 475 legacy + 1,262
  mapped); 475/475 legacy item rows and 316/316 variations carry 26.3 names
  (0 gaps, 7 closest aliases); 1,129 block items + 529 non-block items; 1,286
  blockstate files, 4,192 models, 4,195 textures, 0 missing, 0 empty
  multipart states (64 wall fallback states use the real wall post model).
- **Legacy block rows 0..342:** 341 rows carry 26.3 display names, variation
  names, sounds, tool/harvest data, `requiresTool`, `drops263` and `opacity`
  (341/341); 3 rows carry `opacityMeta` (`piston` 33, `sticky_piston` 29,
  `snow_layer` 78); meta-0 histogram 0: 154, 1: 54, 15: 133.
- **Recipes and brewing:** 1,266 crafting, 116 cooking (73 smelting, 25
  blasting, 9 smoking, 9 campfire), 351 stonecutting, 30 smithing (12
  transform, 18 trim) and 279 brewing = 2,042 recipes match 26.3. Item 12
  rebuilds the recipe tables from the real jar and expands the 236 real item
  tags (49 tag refs, 0 unknown/unresolved) with `--check` (closed).
- **Block loot:** 1,201 tables in `loot263.json`, 0 unknown conditions. Legacy
  rows drop 26.3 items: 541 mapped names, 528 table-backed (517 own + 11
  shared), 13 names with no table, 5 table-backed names compiling to zero
  rules (18 names / 20 entries) (gap closed).
- **Entity loot:** 109/109 entity loot tables live in JS and Rust (110 tables
  each with `gameplay/fishing/fish`), plus 4 fishing tables in
  `fishing263.json`; 0 unmapped loot item names.
- **Mobs:** 87/87 mobs live: 90 legacy mob type mappings (48 legacy mobs + 3
  non-mob types + 39 added mobs, ids 121..159); 0 mobs missing. The 39 added
  mobs have spawn, tick, damage, loot, 88 named spawn eggs, 39 models/textures,
  natural spawns (60 biomes, 16 mobs), per-mob 26.3 AI, one stats table and
  real spawn rules (item 9); item 12 makes all 39 tick in Rust, adds real
  eyeHeight and the real piglin barter table and audits the 23
  `natural:false` mobs. Legacy `shulker` 69 has peek/bullet/teleport/dye
  AI mirrored in JS and Rust, bogged arrows carry poison and added-mob AI
  state survives save/load.
- **Sounds:** 1,991 events, 1,991 `sounds.json` definitions, 9 categories,
  8,389 sample refs, 4,941 referenced oggs, 0 missing; `entity.` 928 events;
  172 entity entries and 90 legacy mob mappings. Item 12 wires the real loop
  manager (biome/underwater/entity/ambient-block/minecart), closest real
  events for remaining approximations, jukebox 1010/1011 (22-song registry),
  real beacon loops and crossbow charge timeline, and removes fake UI clicks
  (226-check gate); mining/footsteps stay client-local.
- **Tags:** 643 tags (block 300, item 236, entity_type 49, enchantment 22, damage_type 36), 43 enchantments, 51 damage types, 347 fuel items, 44 foods, 0 unresolved refs; 86 biome tags. Across all tag registries: 20 registries / 883 tags in all.
  Item 12 makes `requiresCorrectToolForDrops` exact for 470 blocks, wires
  villager food and 33 temptation tags and adds `skeleton_horse` 148 to Rust
  `skeletons` loot (60-check gate).
- **Worldgen:** 240 features / 273 placed feature files, 373 placed entries
  (373 Rust-supported, including all 16 template/fossil entries; 0 JS-only), 67 biomes, 52 structure
  types, 21 structure sets, 1,511 real templates, 245 pools, 40 processor
  lists. 0 structure types missing; item 10 makes structure templates real
  (full jigsaw port, vanilla mirror/rotation, all 40 processor lists,
  137 real structure loot tables, template block entities/entities/spawners,
  spawn overrides, per-def biome gates, terrain matching and item 11 real
  Beardifier terrain adaptation, Rust template painter with 4,553 parity
  checks; item 11 also ports real 26.3 `sculk_patch`/`ScatteredOreFeature`
  behaviour and the aquifer global fluid picker in JS and Rust). Item 12
  saved the server structure block-entity maps. Item 13 adds the exact 26.3
  `OceanMonumentPieces` generator (room graph/RNG, all 12 piece IDs, fitters,
  N/E/S/W order, `postProcess` order, gold core, wet sponge, three elder
  guardians; Rust facade reuses the JS generator and the shell is only the
  exception fallback), the full scheduled waterlogging fluid tick queue
  (5-tick source delay, one hop per tick, `wl` flags across `rebaseQueue` and
  dimension packing, template `APPLY_WATERLOGGING`; the 150-entry / 8 ms cap
  is removed with an opt-in overload safety net), and the 373 placed entries
  now run in the Rust kernel, including all 16 template/fossil entries
  (`features_tpl.rs`, 28 real `.nbt` templates and 20 orientation rows). Item 13 also adds the 29-block
  `required_ocean_monument_surrounding` gate and center-height sampling,
  carries piglin barter NBT through Rust `EV_SPAWN_DROP` and closes gap-1
  loot/spawn details (full 26.3 `EnchantmentHelper`, fractional `set_damage`,
  exact `LootTable.fill` shuffle/split, `LootPool` condition filtering and
  single-entry no-RNG draws, real exploration-map allocation and target
  `MapItemSavedData` decorations through the
  `ChunkGenerator.findNearestMapStructure` locator, and real
  `NaturalSpawner.spawnCategoryForPosition` group placement), plus real
  other-entity physics/interpolation (leash, fishing, boats, minecarts,
  conduit particle id 85, display base NBT and exact display silence).
  Remaining limits with plain reasons: tag numeric ids are not stored (no
  numeric tag-id report in the 26.3 client jar; `TagNetworkSerialization`
  keys tags by resource location while its numeric lists are registry entry
  ids, so resource-name tags with resolved members are the closest real form);
  Rust leaves the ocean monument as a measured JS delegation (seed-42 5x5
  native window paints identical 13,774 blocks in 12,450 ms auto vs 11,518 ms
  JS, +932 ms/+8.1%); the fishing sequence persists in browser-JSON save
  (`fishingRandomSequence263`), not a vanilla `random_sequences.dat` (plain
  reason: saves are browser JSON, not DataStorage files; closest real
  alternative: exact sequence state and draw order survive in the JSON);
  jar-dependent data tools need the client jar; no browser visual check was
  run for the new rendering. Item 14 gates: `test-map-packets263` 44,
  `test-sign-edit263` 96, `test-minecart-physics263` 37,
  `test-fishing-randomsequence263` 35 and `test-item14-rust263` 90; updated
  `test-spawn-overrides263` 337, `test-fluid-tick-queue263` 55,
  `test-template-features263` 106, `test-hanging-signs263` 330,
  `test-leash263` 129, `test-displays263` 136, `test-area-cloud263` 145 and
  `test-remaining-gaps263` 68. Item 15 gates: `test-lan-relay263` 92 and
  `test-item15-gameplay263` 36. Fresh combined item 14 + item 15 full suite
  (2026-12-26T03:07:28Z): exit 0, 211 sections, 223 direct gates (226
  invocations including 3 env-prefixed oracle/GATE runs) plus 10
  rustcore/tools/tools gates, 690,343 reported checks, 0 failures.
- **LAN sharing, settings and small gameplay fixes (item 15).** LAN worlds
  can be shared across computers through the relay `/lan` lobby, with lock,
  name whitelist and Ask to Join policy on the host (`lan-access.js`,
  `lan-relay.js`, `tools/lan-relay-server.mjs`, `lan.js`, `lan-ui.js`,
  `lan-bridge.js`, `lan-proto.js`, `lan-session.js`). Video, Controls and
  Extras screens have search boxes (`setting-search.js`). The Fuzzy Leaves
  option controls JS and Rust fast-leaf culling. Boats break lily pads they
  touch and drop them. Eating and drinking finish on server completion or a
  held-stack change instead of a local 32-tick stop. Water cauldrons use
  biome water tint in JS and Rust.
- **Decorated pots:** 23 sherd items and 4 faces live with recipe, sync, save,
  drop and render; item 12 wires wobble, insert/remove clicks/sounds,
  comparator by item, brushing and the 6 archaeology loot tables (103-check
  gate). Chiseled bookshelf and hanging signs are wired (258-check gate); item
  13 adds real hanging-sign block models (wall, ceiling, chains) with
  front/back editing (330-check gate) and per-item bookshelf spines
  (297-check gate), with the five shelf sprites generated at the atlas from
  real 26.3 item palettes. Item 14 moves sign edits to the real 26.3
  `sign_update` 0x3E packet with the side slot (`test-sign-edit263` 96) and
  keeps the legacy 1.8 format for old clients. Item 14 gates:
  `test-map-packets263` 44, `test-sign-edit263` 96,
  `test-minecart-physics263` 37, `test-fishing-randomsequence263` 35,
  `test-item14-rust263` 90, `test-area-cloud263` 145, `test-leash263` 129,
  `test-displays263` 136, `test-spawn-overrides263` 337.
