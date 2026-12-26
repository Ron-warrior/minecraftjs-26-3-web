# Full 26.3 audit (rebuilt 2026-12-21)

Current content audit of the tree at main `7d965f37` (item 13 applied), with
item 14 complete: real 26.3 map-data packets, per-mob natural spawn groups and
`SpawnPlacements`, real structure cube tags/properties and palette random,
minecart AABB/furnace slowdown, persistent fishing RandomSequence, all leash
holders and component state, exact hex display text, random-disc area-cloud
particles, uncapped waterlogging with an opt-in overload safety net, real 26.3
sign-edit packets and Rust support for all 373 placed features
(`features_tpl.rs`). Item 15 adds LAN relay world sharing with lock, whitelist
and Ask to Join, settings search, the Fuzzy Leaves toggle, boats breaking lily
pads, server-completed eating/drinking and biome-tinted water cauldrons.
Remaining limits and plain reasons are in the open
list below and in the handoff `NOTES.md`.
Every number here was re-run on 2026-12-21 with the real 26.3 client jar
present in `external/vanilla263/` (and the checked-in "OK without jar" data
when it is absent). The detailed headline table, the current open list with
sizes and owners, and the check log are in
[`parity-audit-26.3.md`](parity-audit-26.3.md). This file is the short
content audit: what is in the game and what is still missing.

`tests/test-doc-numbers263.mjs` fails when a number below disagrees with the
data.

## 1. Registry and data tables

| Table | Official 26.3 | In this tree | Missing |
| --- | --- | --- | --- |
| Blocks | 1,286 | 1,360 live rows: 341 legacy rows (ids 0..342) + 1,019 new rows (ids 343..1361); all 1,286 official blocks map to a live row | 0 |
| Block states | 35,723 | 35,723 states; 0 state gaps; 35,575 selectable shapes, 148 empty | 0 |
| Block items | 1,129 | 1,129 | 0 |
| Items | 1,658 | 1,737 rows: 475 legacy + 1,262 with `itemId263`; 1,658 item definition files; 529 non-block items | 0 |
| Recipes | 2,042 | 1,266 crafting + 116 cooking (73 smelting, 25 blasting, 9 smoking, 9 campfire) + 351 stonecutting + 30 smithing (12 transform, 18 trim) + 279 brewing = 2,042 | 0 |
| Block loot tables | 1,201 | 1,201 (conditions: `match_block`, `random_chance`, `limit_count`, `copy_components`, `copy_state`, `alternative`, `inverted`, `survives_explosion`) | 0 |
| Entity loot tables | 109 | 109 (JS `mc263-loot.json` and Rust `loot_tables.rs`, 110 tables each with `gameplay/fishing/fish`); 4 fishing tables | 0 missing |
| Loot item names | 26.3 items | 0 unmapped names | 0 |
| Enchantments | 43 | 43 | 0 |
| Damage types | 51 | 51 | 0 |
| Tags | 643: block 300, item 236, entity_type 49, enchantment 22, damage_type 36 | 643, raw + resolved, 0 unresolved refs, 0 unknown values | 0 |
| Fuel / foods | 347 fuel items, 44 foods | 347 / 44, from item components | 0 |
| Sounds | 1,991 events; 4,941 referenced oggs (4,961 ogg files) | 1,991 events, 1,991 `sounds.json` definitions, 8,389 sample refs, 0 missing oggs | 0 |
| Biomes | 67 | 67 | 0 |
| Biome tags | 86 | 86 | 0 |
| Features | 240 | 240 | 0 |
| Placed features | 273 files (373 placed entries with inline children) | 373 placed entries: 373 Rust-supported, including all 16 template/fossil entries; 0 JS-only placed entries | 0 data gaps |
| Structures | 52 types, 21 sets | 52 / 21; real 26.3 JSON defs and sets from item 10 (jigsaw and non-jigsaw layouts, biome gates, spawn overrides, template records) | 0 |
| Structure templates | 1,511 `.nbt` | 1,511, all load; `structure-templates.bin` 5,253,476 bytes; 1,170,664 blocks incl. 607,252 air and 4,272 jigsaw blocks; paint pack `structure-templates-paint.bin` 1,507,116 bytes | 0 |
| Template pools / processor lists | 245 / 40 | 245 / 40 | 0 |
| Structure loot tables | 137 non-block, non-entity 26.3 tables | 137 real tables in `app/data/mc263-structure-loot.json` (221,835 bytes); 0 unsupported features, 0 unmapped names; `structureChests` records roll from them; decorated pots roll `pots/trial_chambers/*` (1 slot) through the same path | 0 |
| Blockstate files | 1,286 | 1,286; 0 missing models/textures; 2,599 models and 1,288 textures referenced by blockstates | 0 |
| Pack assets | - | 4,192 models, 4,195 textures, 1,658 item definitions, 2,042 recipe files, 4,961 oggs, 300 block tag files | 0 |
| Paintings | 51 | 51 | 0 |
| Entity metadata | 44 serializers, 187 classes, 161 entity names | 44 / 187 / 161 | 0 known index/type gaps |

## 2. Blocks and items

- All 1,286 official blocks are live, with 35,723 states.
- The 341 legacy block rows carry 26.3 names, sounds, tool tags, loot rules
  and opacity. All 341/341 have `opacity`; 3 use `opacityMeta` (`piston` 33,
  `sticky_piston` 29, `snow_layer` 78); meta-0 histogram 0: 154, 1: 54,
  15: 133.
- Legacy block drops: 341 rows compile `drops263` (541 mapped names across
  574 row/name pairs, 528 table-backed, 517 own + 11 shared). 13 no-table
  names drop nothing; 5 table-backed names compile to zero rules
  (`cake`, `fire`, `frosted_ice`, `nether_portal`, `spawner`); 0 legacy rows
  use 1.8 rules.
- Item names: 475 legacy item rows and 316 variations all carry 26.3 names;
  0 name gaps; 7 technical aliases map to the closest real item.
- Creative: 14 real 26.3 tabs in order; 1,657 non-air items all in a content
  tab and search; 22 vanilla-omitted items appended to `op`.
- Chiseled bookshelf and hanging signs are wired in item 12 (block entity,
  insert/remove sounds and drops, comparator output, NBT save/load,
  attach/drop/support, glow/wax/color and text). Item 13 adds real 26.3
  hanging-sign block models for all 13 wood types (ceiling unattached,
  ceiling attached and wall; boards, brackets and chain links from real atlas
  textures) and front-plus-back four-line editing in the sign editor. The
  chiseled bookshelf now renders five per-item spine variants (`book`,
  `enchanted_book`, `written_book`, `writable_book`, `knowledge_book`) with
  3D spine models and atlas sprites generated from real 26.3 item palettes.
- Decorated pots: 23 sherd items and 4 faces are live and render; item 12 adds
  wobble animation, item insert/remove clicks/sounds, comparator output by
  item, brushing and the 6 archaeology loot tables.
- Item defaults: item 12 removes legacy inline `defaults` from
  `app/data/items.json`; all 1,737 rows keep legacy engine fields and the
  1,262 mapped rows read real 26.3 component defaults from
  `app/data/mc263-item-defaults.json` through `itemDefaults263.js`.
- Recipes: item 12 rebuilds `recipes263.json`, `cooking263.json`,
  `stonecutting263.json`, `smithing263.json` and `loot263.json` from the real
  26.3 jar with all 236 real item tags expanded (49 tag refs, 0 unresolved).

## 3. Mobs and other entities

- 161 entity types: 87 `type: mob`, 73 other, 1 player.
- 87/87 mobs live: 90 legacy mob type mappings (48 legacy mobs + 3 non-mob
  types + 39 added mobs, ids 121..159). 0 mobs missing.
- Added mobs: spawn, tick, damage, real loot, natural spawns (60 biomes,
  16 mobs), 88 named spawn eggs plus base egg 383, 39 models/textures. Audit
  item 9 adds per-mob 26.3 AI goals for all 39 (`ai-*.js` in
  `app/js/local/vanilla26/`), one stats table (`app/data/mc263-mob-stats.json`),
  real spawn rules for all 39 (`app/data/mc263-mob-spawn-rules.json`). Item 12
  ports the remaining 9 handlers and 13 empty stubs to Rust, so all 39 added
  mobs tick in Rust (`ADDED_MOB_RUST_READY` true for all 39), uses real
  per-entity eyeHeight from 26.3 data, rolls piglin bartering from the real
  26.3 `gameplay/piglin_bartering` loot table, and audits all 23
  `natural:false` mobs (none is in a real biome spawn list). Legacy
  `shulker` 69 has peek/bullet/teleport/dye AI in JS and Rust (`ai-shulker263.js`,
  `shulker_tick`); `server.js` applies bogged poison arrows and saves added-mob
  AI state across save/load.
- Mob sounds: 172 entity entries and all 90 legacy mob mappings. Item 12
  maps remaining approximated sound hooks to the closest real 26.3 event,
  uses the real loop manager in `sound.js` (ambient blocks, biome loops,
  entity loops), the real 1010/1011 jukebox world events with the 22-song
  registry, the crossbow charge timeline and beacon loops, and removes fake
  inventory/crafting UI clicks.
- Other entities: 38 item-3 types use real 26.3 ids; conduit is a block
  entity.

## 4. Worldgen

- 67 biomes, 86 biome tags, 240 features, 273 placed feature files.
- Feature table: 373 placed entries; 373 Rust-supported, including all 16
  template/fossil entries; 0 JS-only. All 373 placed entries now run in the Rust
  kernel, including all 16 template/fossil entries (`features_tpl.rs`, 28
  real `.nbt` templates and 20 orientation rows); the exact JS path remains
  as fallback.
- 52 structure types, 21 structure sets, 1,511 real templates, 245 pools,
  40 processor lists. 0 structure types missing.
- Item 10 makes the structure templates real: 26.3 starts (start_pool, size,
  start_height, start_jigsaw_name, pool_aliases, max_distance_from_center,
  dimension_padding, use_expansion_hack, project_start_to_heightmap), full
  JigsawPlacement port, vanilla mirror/rotation, all 40 processor lists with
  positional RNG and block entity modifiers, real non-jigsaw family layouts
  (shipwreck, ocean ruin, ruined portal, igloo, nether fossil, end city,
  woodland mansion), 21 real structure sets, per-def biome tags and dimension
  gates (bastion_remnant, nether_fossil and ruined_portal_nether only dim 1;
  end_city only dim 2), terrain matching, template
  block entities/chest loot/spawners/entities on chunks, 137 real structure
  loot tables (decorated pots roll their real `pots/trial_chambers/*` table
  into the single-slot `chestLoot` map and `structureBlockEntities` entries
  clear on block clear), spawn overrides per real JSON, and the Rust template
  painter (1,507,116-byte pack, wasm 1,619,927 bytes) with a JS fallback flag
  and 4,553 parity checks. Item 11 replaces the terrain-adaptation pass with
  a real Beardifier density pass in the JS and Rust terrain paths
  (  `final_density`'s `minecraft:beardifier` node; real `beard_thin`,
  `beard_box`, `bury`, `encapsulate` and junction terms; no post-paint pass;
  strongholds included via `structures2_ring_positions`; Nether/End set and
  clear the shared d263 Beardifier per chunk),
  and closes the ore/sculk/aquifer gaps from the webcraft reference:
  real `SculkSpreader`/`SculkBlock`/`SculkVeinBlock` behaviour in JS and Rust
  (`sculk-patch263.js`, `features_gap_g2.rs`), real `ScatteredOreFeature`
  offsets/`RuleTest`/`isAir()` adjacency (the JS prefix bug is fixed and ore
  adjacency accepts `cave_air`/`void_air`), and the aquifer global fluid
  picker `y < Math.min(-54, sea_level)`. The webcraft `OreFeature`,
  `MaterialSystem` and `StructureTemplate` twins are optimisation-only, and
  the `ConcentricRingsStructurePlacement` patch only changes a ring-position
  accessor and radius config.
- Item 12 closed the part 9 carryovers: `structureBlockEntities`,
  `structureEntitiesAll`, `structureEntitiesSpawned` and `blockEntityExtra`
  save and restore with the world. Item 13 replaces the bounded waterlogging
  neighbour pass with the real scheduled fluid tick queue (waterlogged cells
  as sources at the 5-tick water delay, one hop per scheduled tick, `wl`
  flags preserved across `rebaseQueue` and dimension state packing, JS
  fallback for waterlog-relevant Rust fluid batches, template placement
  following `StructureTemplate.APPLY_WATERLOGGING`; the 150-entry / 8 ms cap is
  removed, with the deferred path only as the opt-in overload safety net).
  Item 13 also replaces the procedural monument shell with
  the exact 26.3 `OceanMonumentPieces` generator (`ocean-monument263.js`):
  full room-definition graph and RNG order, all 12 piece IDs, all fitters,
  N/E/S/W orientation order, every `postProcess` block/write order,
  sea-level handling, the gold core, wet-sponge clusters and the three elder
  guardian spawns. `structures263.js` applies the real 29-block
  `required_ocean_monument_surrounding` quart cube around `chunkMin+9` at sea
  level and checks `has_structure/ocean_monument` at the real
  `onTopOfChunkCenter` stub height (`getFirstOccupiedHeight = getBaseHeight -
  1`, chunk middle) before creating a start; the real candidate `(-50,-335)`
  now yields no start. The deterministic shell stays only as the exception
  fallback; the Rust structures facade delegates monument starts, painting
  and entity records to the shared JS generator (the old Rust
  `monument_paint` is unused). All 16 template/fossil placed entries now run
  in the Rust kernel (`features_tpl.rs`; all 28 referenced `.nbt` templates
  load), matching the exact JS `TemplateFeature`/`FossilFeature` algorithm. Item 13 carries piglin barter
  NBT through Rust `EV_SPAWN_DROP` fields 8-11 (`kind`, enchant id, level,
  key): `eventToLive` decodes enchanted books to `StoredEnchantments` and
  iron boots to `ench` for soul speed 1..maxLevel, and `mobs.js` forwards
  `e.nbt` to `spawnDrop`, matching the JS roll. Item 13 also closes gap-1
  loot/spawn details: full 26.3 `EnchantmentHelper` behaviour for
  `enchant_with_levels`/`enchant_randomly` (costs, primary/supported item
  tags, weights, compatibility, book transmutation, multiple compatible
  enchants and real levels), fractional `set_damage`, exact `LootTable.fill`
  slot shuffle/split, `LootPool` condition filtering, `alternatives`
  selection and single-entry no-RNG draws, `exploration_map` real server map
  allocation (`MapItemSavedData.createFresh` grid snap, `map_id` NBT and
  legacy damage field), real `ChunkGenerator.findNearestMapStructure` locator
  with target `MapItemSavedData` decoration and map-packet/client save/draw,
  spawn-override pack chance/RNG order (old 1/3 gate and presence RNG
  consumption removed), and real `NaturalSpawner.spawnCategoryForPosition`
  group placement (3 attempts, random walk, per-group weighted pick/count,
  cluster limits) on surface, water and Nether paths;
  `tools/build-structure-loot263.mjs` emits enchantable/max-damage data and
  enchantment item tags.
- Remaining limits with plain reasons: tag numeric ids are not stored (the
  26.3 client jar has no numeric tag-id report and
  `TagNetworkSerialization.NetworkPayload` maps tag names to registry entry
  ids, not tag ids; resource-name tags with resolved members are the closest
  real form); Rust keeps the ocean monument room graph as a measured JS
  delegation (seed-42 5x5 native window paints identical 13,774 blocks in
  12,450 ms auto vs 11,518 ms JS, +932 ms/+8.1%; 9 calls cover a 3x3
  decorated region); the fishing sequence persists in browser-JSON save
  (`fishingRandomSequence263`) rather than vanilla `random_sequences.dat` (plain
  reason: world saves are browser JSON, not DataStorage files; closest real
  alternative: exact sequence state and draw order survive in the JSON);
  chunk-entity NBT has no leash tag writer (plain reason: chunk NBT writes
  fields the live loader reads, while holder links use the JSON/dimension save
  path; closest real alternative: holder descriptors persist there and restore
  all 26.3 holder types); jar-dependent data tools need the client jar.
  The legacy 1.8 binary map-packet decoder and minimal proto-modern decoder
  now decode and encode the exact 26.3 map-data layout with target decorations;
  natural spawning uses per-mob cluster/group sizes and weights with real
  `SpawnPlacements` (block/fluid/tag/light/heightmap/player distance) and
  collision checks; structure cube checks use real per-state collision shapes,
  tags and properties, and palette selection uses the vanilla positional
  random; minecart collision uses full `Entity.move` AABB resolution and
  `MinecartFurnace.applyNaturalSlowdown`; the live fishing call uses the
  persistent world `gameplay/fishing` RandomSequence; leash holders persist
  for every 26.3 holder type including HappyGhast and controlled/aggravated
  state uses real component state; arbitrary hex display text colours render
  exactly; area-cloud packets send vanilla random-disc particle positions, one
  point per packet; sign edits use the real 26.3 `sign_update` 0x3E side slot
  with a legacy 1.8 fallback. No browser visual check was run for the new
  hanging-sign, bookshelf, display hex-text, area-cloud or vehicle rendering.

## 5. Current open list (priority order)

Sizes: S = hours, M = days, L = 1-2 weeks, XL = a month or more.

1. **Structure template leftovers (S).** Closed in item 13: the full
   scheduled waterlogging fluid tick queue (`template263.js`,
   `templates-pass263.js`, `server.js`; the 150-entry / 8 ms cap is removed,
   with the deferred path only as the opt-in overload safety net), the exact
   26.3 `OceanMonumentPieces` generator with the real 29-block
   `required_ocean_monument_surrounding` gate and center-height sampling
   (`ocean-monument263.js`, `structures263.js`, `structures-wasm263.js`,
   `rustcore/src/structures.rs`, `generator263.js`), the exact
   `TemplateFeature`/`FossilFeature` Rust path (`rustcore/src/features_tpl.rs`,
   `features.rs`, `features_gap.rs`, `app/data/mc263-features.bin`; JS
   `features-gap-g3-263.js`/`features-gap-g4-263.js` as fallback), the gap-1
   loot/spawn fixes (`loot-structure263.js`, `spawn-overrides263.js`,
   `tools/build-structure-loot263.mjs`, `app/data/mc263-structure-loot.json`)
   and Rust piglin barter NBT through `EV_SPAWN_DROP`
   (`rustcore/src/entity_added_ai.rs`, `entity-rows263.js`, `mobs.js`). Gates:
   `test-ocean-monument263` 78, `test-template-features263` 106,
   `test-fluid-tick-queue263` 55, `test-piglin-rust-nbt263` 102,
   `test-spawn-overrides263` 337, updated `test-item12-part9-263` 50;
   item 14 adds `test-map-packets263` 44, `test-sign-edit263` 96,
   `test-minecart-physics263` 37, `test-fishing-randomsequence263` 35 and
   `test-item14-rust263` 90.
2. **Other entity approximations (S-M).** Item 13 adds real 26.3 physics and
   interpolation for leashes, fishing, boats, minecarts, conduit particles
   and displays; remaining limits are listed above and in
   `docs/parity-audit-26.3.md` gap 2. Item 14 closes the item 13 limits;
   gate `test-remaining-gaps263` 68; updated gates: `test-minecarts263` 294,
   `test-leash263` 129, `test-fishing263` 612, `test-conduit263` 99,
   `test-displays263` 136, `test-area-cloud263` 145, `test-spawn-overrides263`
   337, `test-fluid-tick-queue263` 55.
   Owners: `app/js/local/vanilla26/boats263.js`, `minecarts263.js`, `fishing263.js`,
   `leash263.js`, `area-cloud263.js`, `conduit263.js`, `display263.js`,
   `frames-paintings263.js`, `app/js/game/other-entities263.js`, `app/js/game/items.js`,
   `app/js/render/other-entities263.js`, `app/js/render/particles.js`,
   `app/js/render/particle-compat.js`, `app/js/render/entity-renderer.js`,
   `app/js/render/item-renderer.js`.
3. **Sound approximations and loops (S-M).** Closed in item 12: real 26.3
   loop manager, closest real sound events, jukebox 1010/1011 (22 songs),
   crossbow timeline, beacon loops; fake UI clicks removed
   (`app/js/audio/sound-loops263.js`, `sound.js`, `server.js`,
   `jukeboxSongs263.js`).
4. **Entity metadata approximations (S).** Closed in item 12 for the tracked
   gaps: tropical fish packed 26.3 variant, painting/cloud registry holder
   ids, client/server metadata test alignment
   (`app/js/world/entityMetadata263.js`, `mob-meta263.js`).
5. **Tag approximations (S).** Closed in item 12: 20 registries / 883 tags,
   exact `requiresCorrectToolForDrops` for 470 blocks, villager food,
   33 temptation tags and `skeleton_horse` 148 in Rust loot.
6. **Decorated pot behaviours (S).** Closed in item 12: wobble, insert/remove
   clicks/sounds, comparator by item, brushing, 6 archaeology loot tables
   (`pot-behaviours263.js`, `potDecorations263.js`, `server.js`).
7. **Chiseled bookshelf and hanging signs (S-M).** Closed in item 12 for the
   block entities and base behaviours, and completed visually in item 13:
   real 26.3 hanging-sign block models (ceiling unattached `rot_0..3`,
   ceiling attached `attached_rot_0..3`, wall `wall_hanging_sign`; 14, 8 and
   20 quads with boards, brackets and chain links, real atlas textures and
   face shading) and front/back four-line editing (`hanging-sign263.js`,
   `tile-renderer.js`, `sign.js`, `server.js`, `packets.js`, `transport.js`,
   `game.js`); per-item chiseled-bookshelf spines for `book`,
   `enchanted_book`, `written_book`, `writable_book` and `knowledge_book`
   with 3D spine models and generated atlas sprites
   (`chiseled-bookshelf263.js`, `gen-textures.js`, `tile-renderer.js`). The
   per-item shelf sprites are generated at the atlas from real 26.3 item
   palettes because vanilla 26.3 ships only generic occupied/empty slot
   sprites. The native chunk mesher emits the hanging-sign block model and the
   tile renderer draws text plus a fallback model only, guarded against
   double-draw (all 936 states checked). No browser visual check was run for
   the new meshes. Gates: `test-hanging-signs263` 330,
   `test-chiseled-bookshelf263` 297 (plus `test-bookshelf-signs263` 258);
   item 14 carries the side byte in the real 26.3 `sign_update` 0x3E packet
   (`test-sign-edit263` 96).
8. **Legacy inline item defaults (S).** Closed in item 12: inline defaults
   removed from `app/data/items.json`; real 26.3 component defaults are loaded
   from `mc263-item-defaults.json` through `itemDefaults263.js`.
9. **Recipe tag rebuild (S).** Closed in item 12: `tools/build-data263.mjs`
   now expands the 236 real item tags (49 refs, 0 unresolved) with `--check`.
10. **In-repo rebuild without the client jar (S-M).**
    `tools/build-live-blocks263.mjs`, `tools/build-live-items263.mjs`,
    `tools/build-loot-tables.mjs`, `tools/build-tags263.mjs`,
    `tools/build-sound-events263.mjs`, `tools/build-entity-metadata263.mjs`,
    `tools/enrich-legacy-items263.mjs`.
11. **Template and fossil features (S) - closed in item 14.** All 373 placed
    entries, including the 16 template/fossil entries, now run in the Rust
    kernel (`features_tpl.rs`; `mc263-features.bin` has 373/373 supported) on
    the exact JS-equivalent algorithm; the JS path remains the exact fallback.
    The Rust ocean monument facade still delegates to the shared JS room-graph
    generator (measured note in `docs/parity-audit-26.3.md`).
    `tools/build-feature-tables.mjs`, `rustcore/src/features_tpl.rs`,
    `features.rs`, `features_gap.rs`, `app/js/local/vanilla26/features-gap-g3-263.js`,
    `features-gap-g4-263.js`.

## 6. Closed since the 2026-12-18 audit

- 39 missing mobs, 40 missing entity loot tables, 8 unmapped loot item names.
- Missing models, textures, spawn eggs and natural spawns for the added mobs.
- Mob sound mismatch (929 vs 928).
- 64 skipped placed features; wall post fallback for 64 states.
- Real tags (643), real sound events (1,991), legacy item names (475 rows,
  316 variations), legacy opacity (341 rows), legacy block drops (341 rows,
  1,201 tables).
- 2 stale `item_frame` blockstates; decorated pot faces (23 sherds).
- Added-mob AI details (item 9: per-mob AI for the 39 added mobs, one stats
  table, real spawn rules; legacy `shulker` 69 peek/bullet/teleport/dye AI
  in JS and Rust; bogged poison arrows; added-mob AI state save/load
  persistence). Item 12 closes the remaining Rust ticks: all 39 added mobs
  tick in Rust (`ADDED_MOB_RUST_READY` true for every added mob).
- Item 12 closure: real piglin bartering loot table and eyeHeight, 23
  `natural:false` mob audit, closest real sounds and real loops, metadata
  holder ids, exact tags, decorated pot behaviours, chiseled bookshelf and
  hanging signs, real item component defaults, rebuilt recipe tags and saved
  structure block-entity maps. Item 13 closure: exact `OceanMonumentPieces`
  generator with the 29-block surrounding gate, exact
  `TemplateFeature`/`FossilFeature` JS path, real hanging-sign models with
  back-face editor, per-item bookshelf spines, the full scheduled waterlogging
  fluid tick queue, Rust piglin barter NBT through `EV_SPAWN_DROP`, the gap-1
  loot/spawn fixes and real other-entity physics/interpolation (display base
  NBT and exact silence included). Item 14 closes the item 13 limits: real
  26.3 map-data packets, per-mob natural spawn groups and `SpawnPlacements`,
  real structure cube tags/properties and palette random, minecart AABB and
  furnace slowdown, persistent fishing RandomSequence, all leash holders and
  component state, exact hex display text, random-disc area-cloud particles,
  uncapped waterlogging with an opt-in overload safety net, real 26.3
  sign-edit packets and Rust support for all 373 placed entries.
- Structure template fidelity (item 10): real template engine, jigsaw
  assembler, processor lists, non-jigsaw family layouts, structure sets and
  starts from JSON, biome gates, terrain matching, template
  block entities/chest loot/entities, spawners, spawn overrides,
  137 real structure loot tables (hand-coded chest pool removed), and the
  Rust template painter with JS fallback flag.
- Terrain adaptation (item 11): real Beardifier density pass in the JS and
  Rust terrain paths (`final_density`'s `minecraft:beardifier` node; real
  `beard_thin`, `beard_box`, `bury`, `encapsulate` and junction terms;
  post-paint pass removed); pieces from assembled starts, start heights from
  base terrain without beardifier.

## 7. Checks run on 2026-12-20

All audit tools pass: `check-registry263 --strict` (0 errors),
`check-brewing263` (4,095 checks), `enrich-legacy-items263 --check`,
`enrich-legacy-drops263 --check` (`bytesDelta 0`), `build-tags263 --check`,
`build-sound-events263 --check`, `build-entity-metadata263 --check`,
`build-paintings263 --check`. All data gates in `tests/test-263-all.sh` pass,
including the 30 parity lock files (1,184 checks), `test-registries263`
7,294, `test-states263` 78,454, `test-blocks263` 15,099,
`test-item-defaults263` 8,319, `test-shapes263` 64,166,
`test-blockstates263` 158,436, `test-visual263`, `test-render263` 178,663,
`test-loot-data263` 60, `test-loot-engine263` 141, `test-loot263` 194,
`test-newmobs263` 12,248, `test-mob-models263` 790, `test-spawn-eggs263` 39,
`test-natural-spawns263` 856, `test-entity-full263` 30,
`test-entities-live263` 796, `test-legacy-mapping263` 4,322,
`test-legacy-item-names263` 126, `test-legacy-opacity263` 30,
`test-wall-fallback263` 36,519, `test-decorated-pot263` 90,
`test-tags-data263` 167, `test-sound-data263` 266,
`test-entity-metadata-data263` 194, `test-assets263` 70,
`test-templates263`, `test-structures263`, `test-structures3-263`,
`test-biomes263` 427, `test-other-entities263` 107,
`test-sound-engine263` 83, `test-entity-sound-map263` 10,076,
`test-features263` (`GATE=1`), `test-creative263-tabs` 164.
Item 10 gates: `test-template-engine263` 210, `test-jigsaw-engine263` 237,
`test-jigsaw-live263` 160, `test-template-families263` 411,
`test-template-rust263` 4,553, `test-structure-loot-server263` 439,
`test-terrain-fit263` 113, `test-spawn-overrides263` 198,
`test-processor-lists263` 240, `test-worker-template263` 46,
`test-biome-gate263` 677, `test-loot-integration263` 154,
`test-pot-loot263` 50. Item 11 gates added: `test-beardifier263` 94,
`test-beardifier-structures263` (130 checks, one structure per family
before/after), `test-rust-beardifier263` 61, `test-webcraft-gaps263` 42, plus
the rewritten `test-terrain-fit263` 113; item 11 full suite exit 0 after
1,342 s: 188 sections, 200 direct `node tests/...` gates, 0 failed (63,137
checks on `N checks` lines + 624,183 on `N passed` lines = 687,320 reported
checks). Item 12 gates: `test-entity-approx263` 32, `test-rust-mobs-all263`
29, `test-rust-stubs263` 48, `test-sounds-loops263` 226,
`test-tags-exact263` 60, `test-pot-behaviours263` 103,
`test-bookshelf-signs263` 258, `test-recipes-tags263` 30,
`test-item12-part9-263` 49, plus `test-item-defaults263` 8,319; item 12 full
suite: exit 0, 196 sections, 209 direct `node tests/...` gates, 0 failed
(63,117 checks on `N checks` lines + 625,254 on `N passed` lines = 688,371
reported checks). Item 13 gates added: `test-ocean-monument263` 78,
`test-template-features263` 68, `test-hanging-signs263` 328,
`test-chiseled-bookshelf263` 297, `test-fluid-tick-queue263` 44,
`test-piglin-rust-nbt263` 102, `test-remaining-gaps263` 67; updated
`test-item12-part9-263` 50. Item 14 adds `test-map-packets263` 44,
`test-sign-edit263` 96, `test-minecart-physics263` 37,
`test-fishing-randomsequence263` 35 and `test-item14-rust263` 90; updated
related gates: `test-spawn-overrides263` 337, `test-fluid-tick-queue263` 55,
`test-template-features263` 106, `test-hanging-signs263` 330,
`test-minecarts263` 294, `test-leash263` 129, `test-fishing263` 612,
`test-conduit263` 99, `test-displays263` 136, `test-area-cloud263` 145,
`test-remaining-gaps263` 68; `test-recipes-tags263` 30 with the jar and 12
without it. Item 13 full suite: exit 0 after 1,313 s, 203 sections, 216
direct `node tests/...` gates (219 invocations including 3 env-prefixed
oracle/GATE runs), 0 failed (63,185 checks on `N checks` lines + 626,563 on
`N passed` lines = 689,748 reported checks). Item 15 adds
`test-lan-relay263` 92 (LAN relay world sharing, lock, whitelist and Ask to
Join) and `test-item15-gameplay263` 36 (settings search, Fuzzy Leaves, boat
lily-pad break, server-completed eating/drinking and cauldron water tint).
The fresh combined item 14 + item 15 full suite passed at
2026-12-26T03:07:28Z: exit 0, 211 sections, 223 direct `node tests/...` gate
lines (226 invocations including 3 env-prefixed oracle/GATE runs) plus 10
rustcore/tools gates, 40/40 mob AI tests, 30 parity tests, 0 failed
(63,151 checks on `N checks` lines + 627,192 on `N passed` lines = 690,343
reported checks). Both item 15 gates ran (`test-lan-relay263` 92,
`test-item15-gameplay263` 36).
