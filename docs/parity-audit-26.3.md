# 26.3 parity audit (rebuilt 2026-12-20)

Audit of the current tree on base main `9c1ed3b9` with items 1-9 applied and
item 10 added (items 1-7: structure templates, legacy block drops, real sound
events, real tags, legacy item names, legacy opacity, wall post fallback,
decorated pot faces, and 39 added mobs with loot tables, spawn eggs, models
and natural spawns; item 8: refreshed audit docs and the doc-vs-data gate;
item 9: per-mob 26.3 AI for the 39 added mobs, one stats table, real spawn
rules and Rust ticks for 126/131/151 with a ready flag for the rest; item 10:
real 26.3 structure template engine, jigsaw assembler, non-jigsaw family
layouts, processor lists, terrain matching and adaptation pass, template
block entities/chest loot/entities, spawner blocks, spawn overrides, biome
gates and the Rust template painter with a JS fallback flag).

Every count below was re-run on 2026-12-20 against the data in this tree.
The tools ran with the real 26.3 client jar present
(`external/vanilla263/client.jar` exists in this workspace; the checked-in
data tools also report "OK without jar" when it is absent). The jar folder
`external/vanilla263/jar` is gitignored and does not exist in a fresh clone
(see open gap 10).

`tests/test-doc-numbers263.mjs`, wired into `tests/test-263-all.sh`, fails
when a number in this file or the other audit docs disagrees with the data.

Sources: `app/data/mc263-*.json`, `app/data/blocks.json`, `items.json`,
`loot263.json`, `gen263.json`, `mc263-features.bin`,
`app/assets/minecraft/` (1,286 blockstates, 1,511 `.nbt` templates,
`sounds.json` + 4,961 oggs, `lang/en_us.json.gz`, 2,042 recipe files),
`tests/fixtures/263-data/data/minecraft/` (643 tags, 109 entity loot tables,
4 fishing tables, 240 features, 273 placed features, 52 structures, 21
structure sets, 245 template pools, 40 processor lists, 67 biomes).

Size key: **S** = hours, **M** = days, **L** = 1-2 weeks, **XL** = a month or
more.

## Headline table

| Area | Official 26.3 | Live / mapped now | Open gap | Size | Owner files |
| --- | --- | --- | --- | --- | --- |
| Blocks | 1,286 blocks / 35,723 states | 1,360 rows: 341 legacy rows (ids 0..342, no `name263`) + 1,019 new rows (ids 343..1361); all 1,286 official blocks map to a live row | 0 | - | `app/data/blocks.json`, `app/data/mc263-blocks.json`, `tools/build-live-blocks263.mjs` |
| Legacy block rows 0..342 | 26.3 names, sounds, tools, loot rules, opacity | 341 rows: all carry `displayName`, `sound`, `tool`, `harvestLevel`, `harvestTools`, `harvestToolNames`, `requiresTool`, `drops263` (341/341) and `opacity` (341/341) | 0 | - | `tools/enrich-legacy-blocks263.mjs`, `tests/test-legacy-mapping263.mjs` |
| Legacy opacity | 26.3 per-state `lightBlock` | 341/341 legacy rows carry `opacity` from the mapped 26.3 state; 3 rows carry `opacityMeta` (`piston` 33, `sticky_piston` 29, `snow_layer` 78); meta-0 histogram 0: 154, 1: 54, 15: 133 | 0 | - | `tools/enrich-legacy-blocks263.mjs`, `tests/test-legacy-opacity263.mjs` |
| Legacy block mapping | 26.3 block names | 0 unknown block names; 268 legacy rows keep an exact official name; 73 legacy-only row names map by 26.3 id | 0 known wrong family names | - | `app/data/mc263-blocks.json`, `app/js/world/blocks263.js`, `app/js/world/ids263.js` |
| New block rows 343..1361 | 1,286 real blocks | 1,019 rows with `displayName`, `states`, `sound`, `tool`, `drops`, `opacity`; 0 field gaps | 0 | - | `app/data/blocks.json`, `tools/build-live-blocks263.mjs` |
| Block items | 1,129 block items + 529 non-block items = 1,658 items | 1,129 block items and 529 non-block items resolve; 157 blocks have no item (water, lava, wall signs, wall hanging signs, etc.) | 0 | - | `app/data/blocks.json`, `app/data/items.json` |
| Item rows | 1,658 items | 1,737 rows: 475 legacy (no `itemId263`) + 1,262 with `itemId263` | 0 item names or stack sizes missing | - | `app/data/items.json`, `tools/enrich-legacy-items263.mjs` |
| Legacy item display names | 26.3 lang names | 475/475 legacy rows and 316/316 variations carry `name263` and the 26.3 display name; 0 name gaps; 7 technical aliases map to the closest real item (`spawn_egg`→`pig_spawn_egg`, `double_purpur_slab`→`purpur_slab`, `end_gateway`→`end_stone_bricks`, `frosted_ice`→`ice`, `kelp_plant`→`kelp`, `tall_seagrass`→`seagrass`, `double_prismarine_slab`→`prismarine_slab`) | 0 | - | `tools/enrich-legacy-items263.mjs`, `app/js/world/ids263.js`, `app/js/game/itemnames.js`, `tests/test-legacy-item-names263.mjs` |
| Legacy inline item defaults | `mc263-item-defaults.json` | item 12 removes inline `defaults` from all rows of `app/data/items.json`; all 1,737 rows keep legacy engine fields, and the 1,262 mapped rows read real 26.3 component defaults from `app/data/mc263-item-defaults.json` via `itemDefaults263.js` (8,319 checks) | 0 | - | `app/data/items.json`, `app/js/world/itemDefaults263.js`, `app/data/mc263-item-defaults.json`, `tests/test-item-defaults263.mjs` |
| Creative tabs | 14 real 26.3 tabs (7 top + 7 bottom; `en_us.json` has 16 `itemGroup.*` keys, but `consumables` and `crafting` are unused historical names) | 14 vanilla tabs in registration order and positions: buildingBlocks 475, coloredBlocks 278, natural 254, functional 236, redstone 70, hotbar 0, search 1838, tools 149, combat 124, foodAndDrink 183, ingredients 152, spawnEggs 89, op 35, inventory 0; all 1,657 non-air 26.3 items are in a content tab and in search; 22 items vanilla omits are appended to `op` | 0 for 26.3 items | - | `app/data/creative.json`, `tools/creative263-vanilla.json`, `tests/test-creative263-tabs.mjs` |
| Crafting / cooking / stonecutting / smithing | 1,266 / 116 / 351 / 30 | 1,266 / 116 (73 smelting, 25 blasting, 9 smoking, 9 campfire) / 351 / 30 (12 transform, 18 trim); all 1,763 non-brewing recipe ids match | 0 data gap | - | `app/data/recipes263.json`, `cooking263.json`, `stonecutting263.json`, `smithing263.json` |
| Brewing recipes | 279 | 279 in `brewing263.json`; the server uses them; `check-brewing263` passes 4,095 checks | 0 | - | `app/data/brewing263.json`, `tools/check-brewing263.mjs` |
| Total recipe files | 2,042 | 1,266 + 116 + 351 + 30 + 279 = 2,042; the pack has 2,042 recipe files | 0 | - | `tools/build-paintings263.mjs` reports the asset counts; `tests/test-assets263.mjs` |
| Recipe tags | 21 item tags used by 192 recipes | item 12 rebuilds recipes from the real 26.3 jar and expands the 236 real item tags (49 tag refs, 0 unknown/unresolved) with `--check`; template/cooking/stonecutting/smithing/loot outputs are byte-identical on rerun | 0 | - | `app/data/recipes263.json`, `app/data/mc263-tags.json`, `tools/build-data263.mjs`, `tests/test-recipes-tags263.mjs` |
| Block loot tables | 1,201 | 1,201 in `app/data/loot263.json`; 0 unknown conditions; `match_block`, `random_chance`, `limit_count`, `copy_components` and `copy_state` all covered | 0 | - | `tools/build-loot-tables.mjs`, `app/data/loot263.json`, `tests/test-loot-data263.mjs` |
| Legacy block drops | 26.3 loot rules (1,201 tables) | 341 legacy rows compile `drops263`: 541 mapped names across 574 row/name pairs; 528 table-backed (517 own + 11 shared: `oak_wall_sign` + 10 coral wall fans); 13 no-table names drop nothing; 5 table-backed names compile to zero rules (`cake`, `fire`, `frosted_ice`, `nether_portal`, `spawner`), so 18 names / 20 entries yield no rules; 0 legacy rows decide drops from 1.8 rules | 0 | - | `tools/enrich-legacy-drops263.mjs`, `app/data/blocks.json`, `app/data/loot263.json`, `app/js/local/server.js` |
| Entity loot tables | 109 | 109/109 in `app/data/mc263-loot.json` and `rustcore/src/loot_tables.rs` (110 tables each with `gameplay/fishing/fish`); 4 fishing tables in `app/data/fishing263.json` | 0 missing | - | `tools/build-loot-tables.mjs`, `app/data/mc263-loot.json`, `rustcore/src/loot_tables.rs`, `tests/test-loot263.mjs` |
| Loot item name map | 26.3 items | 0 unmapped loot item names (`unmapped: []`) | 0 | - | `tools/build-loot-tables.mjs`, `app/js/local/vanilla26/loot-data263.js` |
| Mobs | 87 `type: mob` | 87/87 mobs live: 90 legacy mob type mappings = 48 legacy mobs + 3 non-mob legacy types (`snow_golem`, `iron_golem`, `villager`) + 39 added mobs (ids 121..159) | 0 mobs missing | - | `app/js/local/vanilla26/entity-rows263.js`, `mob-meta263.js`, `app/js/local/mobs.js`, `tests/test-newmobs263.mjs` |
| Added mobs (ids 121..159) | 39 mobs | 39 added in commit `0d3552fc`: spawn, tick, damage, kill with real loot, 88 named spawn egg rows, 39 models/textures, natural spawns (60 biomes, 16 mobs match the fixture), 12,248 checks in `test-newmobs263`; audit item 9 adds per-mob 26.3 AI goals for all 39 (`app/js/local/vanilla26/ai-*.js`), one stats table (`app/data/mc263-mob-stats.json`: max health, movement speed, follow range, attack damage, armour, knockback resistance, size, eye height, XP drop), real spawn rules for all 39 (`app/data/mc263-mob-spawn-rules.json`: 16 natural fixture-accurate mobs + 23 mechanism-only non-natural mobs with sources), item 12 ports the remaining 9 handlers and 13 empty stubs to Rust so all 39 added mobs tick in Rust (`ADDED_MOB_RUST_READY` true for all 39; `test-rust-mobs-all263` 29, `test-rust-stubs263` 48), real per-entity eyeHeight from 26.3 data, real 26.3 piglin barter loot table weights/ranges, and the 23 `natural:false` mob audit (all confirmed absent from real biome spawn lists; `test-entity-approx263` 32); legacy `shulker` 69 peek/bullet/teleport/dye AI mirrored in JS and Rust (`ai-shulker263.js`, `shulker_tick`), bogged poison arrows and added-mob AI state persistence in `server.js`, 40 per-mob AI/stats tests (39 added mobs plus legacy `shulker` 69), spawn-rules tests, a Rust-vs-JS tick parity test, module-export checks and shulker/server gates | 0 | - | `app/js/local/vanilla26/ai-*.js`, `mob-stats263.js`, `mob-spawn-data263.js`, `app/data/mc263-mob-stats.json`, `mc263-mob-spawn-rules.json`, `app/js/local/mobs.js`, `server.js`, `entity-rows263.js`, `rustcore/src/entity_special.rs`, `entity_extra_ai.rs`, `tests/mobs263/`, `tests/test-mob-stats263.mjs`, `tests/test-mob-spawn-rules263.mjs`, `tests/test-mob-tick-parity263.mjs`, `tests/test-shulker263.mjs`, `tests/test-server-mob263.mjs`, `tests/test-module-exports263.mjs` |
| Spawn eggs | 88 named spawn egg items + legacy egg id 383 | all 88 named rows (6158..6245) and base egg 383 resolve to legacy mob types; server and client paths wired; 39 checks pass | 0 | - | `app/js/lib/spawn-eggs263.js`, `tests/test-spawn-eggs263.mjs` |
| Mob models | 87 mobs | 39 added mob models and textures verified (`test-mob-models263`: 790 checks); legacy mobs keep their models | 0 known missing mob models | - | `app/js/render/entity-models263.js`, `app/js/render/models.js` |
| Other entities | 161 entity types (87 mob, 73 other, 1 player) | 38 item-3 types use real 26.3 registry ids/dims: 22 boats/chest boats, 7 minecarts, 2 item frames, 3 display entities, fishing bobber, leash_knot, area effect cloud, painting; conduit is a block entity | approximations remain (open gap 2) | S-M | `app/js/local/vanilla26/boats263.js`, `minecarts263.js`, `fishing263.js`, `leash263.js`, `area-cloud263.js`, `conduit263.js`, `display263.js`, `frames-paintings263.js`, `app/js/game/other-entities263.js`, `app/js/render/other-entities263.js` |
| Entity metadata | 44 serializers, 187 classes, 161 entity names | 44 serializers, 187 classes, 161 entities; real 26.3 indices/serializers wired; 0 known index/type gaps for covered classes | approximations remain (open gap 4) | S | `app/js/world/entityMetadata263.js`, `app/js/game/entity-metadata-777.js`, `app/js/local/vanilla26/mob-meta263.js`, `other-meta263.js`, `app/js/protocol/play-codec-777.js` |
| Sounds | 1,991 events, 4,941 referenced oggs (4,961 ogg files) | 1,991 events in registry order; 1,991 `sounds.json` definitions (1,990 event keys + `entity.chicken_picky.step`; `intentionally_empty` is class-only); 8,389 sample refs, 0 missing oggs; 9 categories; alias table 174 | 0 data gap; approximations and loops remain (open gap 3) | S-M | `app/data/mc263-sound-events.json`, `app/js/audio/sound-events263-data.js`, `app/js/audio/sound.js`, `app/js/local/vanilla26/sounds263.js` |
| Sound categories | ambient 23, block 827, hostile 314, master 11, music 32, neutral 589, player 142, record 48, weather 5 | all 1,991 events carry the real category; 0 fixed-range events; `entity.` 928, `block.` 850, `item.` 117, `ui.` 10, `ambient.` 22, `weather.` 3, `music.` 32, `music_disc.` 22, `block.note_block.` 26 | 0 | - | `tools/build-sound-events263.mjs`, `tests/test-sound-data263.mjs` |
| Entity / mob sounds | 172 entity entries, 928 `entity.*` events | 172 entity entries and all 90 live legacy mob mappings wired; 10,076 checks pass | passive mobs have no ambient/attack sounds; creaking ambient fallback (open gap 3) | S-M | `app/js/audio/entity-sounds263.js`, `app/js/audio/sound.js`, `app/js/local/mobs.js` |
| Music / jukebox | 32 `music.*`, 22 `music_disc.*` | item 12 adds the real 22-song registry (`jukeboxSongs263.js`); jukebox play/stop uses real 26.3 `world_event` 1010 (play with song id) / 1011 (stop), the client plays the real `music_disc.*` event on the `record` channel with 64-block range; all 32 `music.*` names resolve | 0 (item 12) | - | `app/js/world/jukeboxSongs263.js`, `app/js/audio/sound.js`, `app/js/local/server.js` |
| Ambient / item / UI / weather | 22 / 117 / 10 / 3 events | server-rule triggers wired for block break/place, doors/trapdoors/gates, chests/enders, redstone components, note blocks, jukebox, anvils, enchanting tables, furnaces/blast furnaces/smokers/campfires, brewing/stonecutter/smithing/beacon, buckets/bottles/cauldrons, bone meal/crops/hoe/flint-and-steel/fire charge, arrow/bow/crossbow/shield, TNT/rockets/throws, fishing bobber, player hurt/death/fall/eat/drink/swim, item/XP pickup and level-up; LAN host forwards sound events to guests | item 12 maps remaining approximated sound hooks to the closest real 26.3 event, wires the real loop manager in `sound.js` (biome, underwater, entity, ambient-block and minecart loops), real beacon activate/ambient/deactivate, real crossbow charge timeline, real 3008 brush event; fake inventory/crafting `ui.button.click` and `entity.item.pickup` hooks are removed (226-check gate) | 0 (item 12) | - | `app/js/audio/sound-loops263.js`, `app/js/audio/sound.js`, `app/js/local/server.js`, `tests/test-sounds-loops263.mjs` |
| Block / item / entity / enchantment / damage tags | 643 tags: block 300, item 236, entity_type 49, enchantment 22, damage_type 36; 43 enchantments; 51 damage types | all 643 tags in `app/data/mc263-tags.json` (raw + resolved, 0 unresolved refs, 0 unknown values); `cooking_fuel` 347 items, `food` 44 items; 0 tags missing | item 12 closes the exact-tag gaps: 20 registries / 883 tags, exact `requiresCorrectToolForDrops` for 470 blocks, villager food, 33 temptation tags and `skeleton_horse` 148 in Rust `skeletons` loot (60-check gate); tag numeric ids are not stored and the remaining helpers outside item 12 scope stay open | S | `tools/build-tags263.mjs`, `app/data/mc263-tags.json`, `app/js/local/vanilla26/tags263.js`, `mining263.js`, `item-tags263.js`, `rustcore/src/loot.rs` |
| Biome tags | 86 | 86 in `app/data/gen263.json`; 0 value diffs against the fixture | 0 | - | `app/data/gen263.json`, `tests/test-biomes263.mjs` |
| Biomes | 67 | 67 in `app/data/gen263.json` | 0 | - | `app/data/gen263.json`, `tests/test-biomes263.mjs` |
| Features / placed features | 240 / 273 placed feature files | 240 / 273; the feature table has 373 placed entries (273 registry + 100 inline children): 357 Rust-supported + 16 template/fossil on the JS fallback | 0 data gap; 16 JS-only (open gap 11) | S | `app/data/mc263-features.bin`, `tools/build-feature-tables.mjs`, `app/js/local/vanilla26/features-gap263.js`, `features-gap-g3-263.js`, `features-gap-g4-263.js` |
| Structures | 52 structure types / 21 structure sets | 52 / 21; real 26.3 JSON defs and sets; real jigsaw assembly, non-jigsaw family layouts, processor lists, terrain matching, template block entities/chest loot/mobs, spawner blocks, spawn overrides and per-def biome gates (item 10), real Beardifier terrain adaptation in the terrain density path (item 11); 0 types missing | `ocean_monument` stays procedural; waterlogging neighbour fill not reproduced; loot/spawn details from gap 1 apply (open gap 1) | S | `app/js/local/vanilla26/templates-pass263.js`, `beardifier263.js`, `jigsaw263.js`, `template-structures263.js`, `template263.js`, `structures263.js`, `terrain-fit263.js`, `spawn-overrides263.js`, `app/js/local/mobs.js` |
| Structure templates | 1,511 `.nbt` templates, 245 template pools, 40 processor lists, 52 structure definitions, 21 structure sets | shipped in `app/assets/minecraft/structure` and packed in `structure-templates.bin` (5,253,476 bytes); all 1,511 load with 0 errors; 1,170,664 template blocks incl. 607,252 air blocks and 4,272 jigsaw blocks; precompiled paint pack `structure-templates-paint.bin` (1,507,116 bytes) | 0 | - | `app/assets/minecraft/structure`, `app/assets/minecraft/structure-templates.bin`, `app/assets/minecraft/structure-templates-paint.bin`, `tools/build-structure-templates263.mjs`, `tools/build-template-paint263.mjs` |
| Structure loot tables | 137 non-block, non-entity 26.3 loot tables | 137 real tables compiled from the client jar into `app/data/mc263-structure-loot.json` (206,142 bytes: 58 chests incl. village and trial_chambers, 1 barrel, 1 pot, 3 dispensers, 6 archaeology, 5 spawners, plus gameplay/equipment/shearing etc.); every LootTable referenced by the 1,511 templates and 40 processor lists resolves; 0 unsupported features; 0 unmapped item names (item 10); decorated pots roll their real `pots/trial_chambers/*` table (1 slot) into the single-slot `chestLoot` map, and `clearBlockEntityAt` clears `structureBlockEntities` entries | 0 | - | `tools/build-structure-loot263.mjs`, `app/data/mc263-structure-loot.json`, `app/js/local/vanilla26/loot-structure263.js`, `app/js/local/server.js` |
| Rust template painter | 1,511 templates × 4 rotations × 3 mirrors | precompiled RLE pack `structure-templates-paint.bin` (1,507,116 bytes), wasm `mcjs_core.wasm` 1,585,147 bytes; FFI `tpl263_load`/`tpl263_paint`/`tpl263_fallback`, 1,725 orientation rows; parity 4,553 checks (all 1,511 templates at rotation 0 + 250+ templates × 4 rotations × 3 mirrors, clips, keepJigsaws, multi-palette, fallback flag) | processors, block entities and entities stay in JS and set the fallback flag | - | `rustcore/src/templates.rs`, `app/js/local/vanilla26/templates-wasm263.js`, `tools/build-template-paint263.mjs` |
| States / shapes / render | 1,286 blocks / 35,723 states | 1,286 / 35,723; 0 state gaps; shapes: 35,575 selectable, 148 empty; 0 empty multipart states | 0 | - | `app/data/mc263-states.json`, `app/data/mc263-shapes.json`, `app/js/world/blockstates263.js`, `app/js/render/models.js` |
| Visual assets | 1,286 blockstates, 1,658 item models | 1,286 blockstate files; 4,192 models and 4,195 textures in the pack; 2,599 models and 1,288 textures referenced by blockstates; 0 missing; 0 empty multipart states; 64 wall fallback states (32 walls × 2 waterlogged) use the wall's real `*_wall_post` model and post shapes | 0 | - | `app/assets/minecraft/blockstates`, `app/assets/bundles/models.json`, `app/js/render/models.js`, `tests/test-visual263.mjs`, `tests/test-wall-fallback263.mjs` |
| Decorated pot sherds | 23 sherd items, 4 faces (back/left/right/front) | all 23 real 26.3 sherd items are live with `provides_pottery_pattern`; 3x3 cross recipe (back (1,0), left (0,1), right (2,1), front (1,2)); placement stores/syncs/saves block entity `sherds`; break drops keep `pot_decorations`; client renders the real body and pattern textures; item 12 wires wobble animation, insert/remove clicks/sounds, comparator output by item, brushing and 6 archaeology loot tables (103-check gate) | 0 (item 12) | - | `app/js/lib/potDecorations263.js`, `app/js/render/decorated-pot263.js`, `app/js/game/crafting.js`, `app/js/local/server.js`, `app/js/render/tile-renderer.js` |
| Paintings | 51 variants | 51 variants in sync (`build-paintings263 --check`) | 0 | - | `tools/build-paintings263.mjs`, `app/data/paintings263.json` |
| Parity locks | 30 files | 30 files, 1,184 checks (1,149 numbered + 35 in `test-parity-placement.mjs`), all pass | 0 | - | `tests/test-parity-*.mjs`, `tests/test-263-all.sh` |

## Current open gaps (priority order)

Each row is a piece that can be sent on its own. Size key as above.

1. **Structure template leftovers (S).** Item 10 made the template engine,
   jigsaw assembly, non-jigsaw layouts, processor lists, template block
   entities/chest loot/entities, spawner blocks, spawn overrides and biome
   gates real. Item 11 replaced the post-paint terrain adaptation with a
   real Beardifier pass in the terrain density path: JS and Rust evaluate
   `final_density`'s `minecraft:beardifier` node with vanilla
   `beard_thin`/`beard_box` (`getBeardContribution`, 24³ kernel, affected box
   inflated by 24), `bury` and `encapsulate` (`getBuryContribution`), and
   jigsaw junction terms (0.4); terrain-time pieces come from the assembled
   starts (chunk margin 12) and start heights use base terrain without
   beardifier. The post-paint terrain-fit approximation is removed. Item 12 closes the part 9 carryovers: the waterlogging neighbour fill loop runs in `template263.js`, `templates-pass263.js` and `server.js`; server structure
   block-entity maps (`structureBlockEntities`, `structureEntitiesAll`,
   `structureEntitiesSpawned`, `blockEntityExtra`) save and restore with the
   world; the procedural `ocean_monument` lays out the real 58x23x58 y39..61
   footprint with shell, tiered roof, four entrances, flooded interior, four
   sponge wings, pillars and gold core. What is still approximated: the
   procedural monument is not the vanilla `OceanMonumentPieces` room graph/RNG
   (26.3 has no monument `.nbt` templates); the browser full-cube
   classification uses a tag/name heuristic; multi-palette selection uses the
   caller-supplied placement random; loot details (enchant_with_levels picks
   one weighted enchant, set_damage uses the legacy damage field,
   exploration_map uses a synthetic map id, slot placement uses shuffle/split,
   not a byte-exact RNG stream); spawn override packs spawn at 1/3 chance per
   attempt; 16 template/fossil features stay on the JS fallback.
   Owners: `app/js/local/vanilla26/templates-pass263.js`, `beardifier263.js`,
   `terrain-fit263.js`, `template263.js`, `spawn-overrides263.js`,
   `loot-structure263.js`, `structures263.js`, `rustcore/src/structures.rs`,
   `server.js`.
2. **Other entity approximations (S-M).** (Outside item 12 scope.)
   Boats/chests, minecarts (move and shake), fishing bobber and its 4 tables,
   leads, area effect clouds, conduit, item frames and displays are live but
   simplified (physics, some sounds, display interpolation). The 4 lead knots
   and item frame rotation rules are basic.
   Owners: `app/js/local/vanilla26/boats263.js`, `minecarts263.js`,
   `fishing263.js`, `leash263.js`, `area-cloud263.js`, `conduit263.js`, `display263.js`,
   `frames-paintings263.js`, `app/js/game/other-entities263.js`,
   `app/js/render/other-entities263.js`.
3. **Sound approximations and loops (S-M).** Closed in item 12 for the tracked
   gaps: each remaining approximated sound hook uses the closest real 26.3
   event; real loops (biome/underwater/entity/ambient-block/minecart) run
   through `sound-loops263.js` and `sound.js`; jukebox uses 1010/1011 with the
   22-song registry; beacon activate/ambient/deactivate and crossbow charge
   timeline are real; fake `ui.button.click` / `entity.item.pickup` hooks are
   removed. Mining/footstep sounds stay client-local.
   Owners: `app/js/local/server.js`, `app/js/local/mobs.js`,
   `app/js/local/vanilla26/sounds263.js`, `app/js/audio/sound.js`,
   `app/js/world/jukeboxSongs263.js`.
4. **Entity metadata approximations (S).** Closed in item 12 for the tracked
   gaps: tropical fish uses the real 26.3 packed variant encoding, painting
   variant and cloud particle use real registry holder ids, and the metadata
   tests match real registry values.
   Owners: `app/js/world/entityMetadata263.js`, `app/js/game/entity-metadata-777.js`,
   `app/js/local/vanilla26/mob-meta263.js`, `other-meta263.js`,
   `app/js/protocol/play-codec-777.js`.
5. **Tag approximations (S).** Closed in item 12 for the tracked gaps: 20 tag
   registries / 883 tags are loaded, `requiresCorrectToolForDrops` matches the
   exact 26.3 per-block property for 470 blocks, villager food and 33
   temptation tags are wired, and Rust `skeletons` loot includes
   `skeleton_horse` 148. Tag numeric ids are not stored; helpers outside item
   12 scope remain.
   Owners: `tools/build-tags263.mjs`, `app/data/mc263-tags.json`,
   `app/js/local/vanilla26/mining263.js`, `item-tags263.js`, `rustcore/src/loot.rs`.
6. **Decorated pot behaviours (S).** Closed in item 12: wobble animation,
   item insert/remove clicks/sounds, comparator output by item, brushing and
   the 6 archaeology loot tables are wired (`pot-behaviours263.js`,
   `potDecorations263.js`, `server.js`, `tile-renderer.js`).
   Owners: `app/js/lib/potDecorations263.js`, `app/js/render/decorated-pot263.js`,
   `app/js/game/crafting.js`, `app/js/local/server.js`,
   `app/js/render/tile-renderer.js`.
7. **Chiseled bookshelf and hanging signs (S-M).** Closed in item 12: the
   chiseled bookshelf six-slot block entity (insert/remove, sounds, drops,
   comparator, NBT, renderer) and the hanging sign block entity (attach,
   support drop, editor, wax/glow/color, front/back text, NBT, renderer) are
   wired in `bookshelfSigns263.js`, `server.js` and `tile-renderer.js`.
   Remaining visual limits: hanging-sign geometry reuses the existing sign
   board mesh rather than the exact 26.3 model; the editor UI edits the front
   four lines while back text is stored/rendered/NBT-saved and editable via
   packet/helper; bookshelf spines are coloured by occupied slot bits rather
   than per-item textures.
   Owners: `app/js/world/bookshelfSigns263.js`, `app/js/local/server.js`,
   `app/js/render/tile-renderer.js`, `app/js/gui/screens/sign.js`.
8. **Legacy inline item defaults (S).** Closed in item 12: inline `defaults`
   are removed from `app/data/items.json`; all 1,262 mapped rows take real 26.3
   component defaults from `mc263-item-defaults.json` through
   `itemDefaults263.js`.
   Owners: `app/data/items.json`, `app/js/world/itemDefaults263.js`.
9. **Recipe tag rebuild (S).** Closed in item 12: `tools/build-data263.mjs`
   reads the real 26.3 recipes and block loot and expands the 236 real item
   tags (49 tag refs, 0 unknown/unresolved), with `--check` and
   byte-identical reruns.
   Owners: `tools/build-data263.mjs`, `app/data/recipes263.json`,
   `tests/test-recipes-tags263.mjs`.
10. **In-repo rebuild without the client jar (S-M).** The live block, item,
    creative and loot tables were built from `external/vanilla263/jar`
    (gitignored; present in this workspace, absent in a fresh clone). Block
    loot tables exist only baked in `app/data/loot263.json`.
    Owners: `tools/build-live-blocks263.mjs`, `tools/build-live-items263.mjs`,
    `tools/build-loot-tables.mjs`, `tools/build-tags263.mjs`,
    `tools/build-sound-events263.mjs`, `tools/build-entity-metadata263.mjs`,
    `tools/enrich-legacy-items263.mjs`.
11. **Template and fossil features on the JS fallback (S).** 16 of the 373
    placed entries (template/fossil) are JS-only. Real `.nbt` templates are
    placed by the JS fallback; rotations, processor variants and picks are
    approximate; the Rust kernel marks them unsupported.
    Owners: `tools/build-feature-tables.mjs`, `app/js/local/vanilla26/features-gap-g3-263.js`,
    `features-gap-g4-263.js`, `rustcore/src/features.rs`.

Closed since the 2026-12-18 audit (item 10): real 26.3 structure template
engine (vanilla mirror and rotation across all 35,723 states × 12 transforms,
all palettes, template air placed, structure_void dropped, full processor
lists with vanilla positional RNG and block entity modifiers, LootTableSeed,
entity transforms, records), real jigsaw assembler (JigsawPlacement port:
pool shuffles, weighted template expansion, pool aliases, priorities,
VoxelShape 0.25 deflate, expansion hack, groundLevelDelta, junctions,
list/feature/empty pools, terrain-matching height, start_jigsaw_name anchor,
vanilla RNG order), real non-jigsaw layouts (shipwreck, ocean ruin, ruined
portal, igloo, nether fossil, end city, woodland mansion), starts from 26.3
structure JSONs and 21 real structure sets, per-def biome tags and dimension
gates, terrain adaptation pass, template block entities/chest loot/spawners/
entities on chunks, real 137-table structure loot with the old hand-coded
chest pool removed, spawn overrides per real JSON, and the Rust template
painter with a JS fallback flag. Decorated pots with a LootTable roll their
real `pots/trial_chambers/*` table into the single-slot `chestLoot` map,
`structureBlockEntities` entries are removed by `clearBlockEntityAt`, and
the stronghold set keeps its `preferred_biomes`. Closed in item 11: terrain
adaptation is a real Beardifier density pass in the JS and Rust terrain paths
(`final_density`'s `minecraft:beardifier` node; real `beard_thin`,
`beard_box`, `bury` and `encapsulate` formulas plus junction terms; the
post-paint terrain-fit pass is removed), structure pieces for the Beardifier
come from the assembled starts (including concentric-ring strongholds via
`structures2_ring_positions`, as non-pool rigid pieces with
`groundLevelDelta` 0 and `bury`) and structure start heights use base terrain
without beardifier; the Nether/End stages set and clear the shared d263
Beardifier per chunk (End always clears; Nether feeds assembled
`nether_fossil` pieces and uses base raw terrain without beardifier for
structure heights). Item 11 also closes the webcraft-derived ore, sculk and
aquifer gaps: real `ScatteredOreFeature` offsets/`RuleTest`/`isAir()`
adjacency (JS prefix bug fixed; `cave_air`/`void_air` accepted by ore
adjacency in JS and Rust), a real `SculkPatchFeature`/`SculkSpreader`/
`SculkBlock`/`SculkVeinBlock` port in JS (`sculk-patch263.js`) and Rust, and
the aquifer global fluid picker `y < Math.min(-54, sea_level)`. The webcraft
`OreFeature`, `MaterialSystem` and `StructureTemplate` twins are
optimisation-only, and `ConcentricRingsStructurePlacement` only renames the
ring-position accessor and makes the radius configurable (our stronghold
data and ring search already matched). The new gates `test-beardifier263`
(94), `test-beardifier-structures263` (130, one structure per family before
and after terrain), `test-rust-beardifier263` (61) and
`test-webcraft-gaps263` (42) cover fixed-column density values, family terrain checks, Rust vs JS
parity and the aquifer/ore/structure-placement behaviour; the rewritten
`test-terrain-fit263` (113) covers the real Beardifier fields. Closed since the 2026-12-18 audit: 39 missing mobs, 40 missing entity loot tables, 8 unmapped loot item names, missing models/textures/spawn eggs/natural
spawns for the added mobs, 929-vs-928 mob sound mismatch, 64 skipped placed
features, missing wall post fallback (64 states), real tags (643), real sound
events (1,991), legacy item names (475 rows, 316 variations), legacy opacity
(341 rows), legacy block drops (341 rows, 1,201 tables), stale `item_frame`
blockstates (2 files), decorated pot faces (23 sherds), and added-mob AI
details (item 9: 39 added-mob per-mob AI goal sets plus legacy `shulker` 69
peek/bullet/teleport/dye AI mirrored in JS and Rust, single stats table, real
spawn rules, Rust ticks for all 39 added mobs with `ADDED_MOB_RUST_READY`,
bogged poison arrows and added-mob AI state persistence). Item 12 closes the
remaining tracked gaps: piglin barter table and eyeHeight, 23 `natural:false`
mob audit, closest real sounds and real loops, metadata holder ids, exact
20-registry / 883-tag data, decorated pot behaviours, chiseled bookshelf and
hanging signs, real item component defaults, rebuilt recipe tags, waterlogging
neighbour fill loop, saved structure block-entity maps and the improved
procedural `ocean_monument`.

## What is approximated (short list)

- **Worldgen:** structure template fidelity is real as of item 10 (vanilla
  jigsaw assembly and RNG order, mirror/rotation across all 35,723 states,
  real processor lists, non-jigsaw family layouts, terrain matching, template
  block entities/chest loot/entities, spawner blocks, spawn overrides and
  biome gates), and item 11 makes terrain adaptation real (Beardifier density
  pass in the JS and Rust terrain paths: `beard_thin`, `beard_box`, `bury`,
  `encapsulate` and junction terms). Item 12 adds the waterlogging neighbour
  fill loop, saves the server structure block-entity maps with the world, and
  raises the procedural `ocean_monument` to the 58x23x58 y39..61 layout
  (shell, roof, entrances, flooded rooms, sponge wings, pillars, gold core).
  What remains: the procedural monument is not the vanilla room graph/RNG,
  the loot/spawn approximations in gap 1, and 16 template/fossil features on
  the JS fallback.
- **Mobs:** per-mob 26.3 AI goal sets for all 39 added mobs (`ai-passive263.js`,
  `ai-nature263.js`, `ai-hostile263.js`, `ai-special263.js`, merged by
  `ai263.js`); item 12 ports the remaining 9 handlers and 13 stubs so all 39
  tick in Rust (`ADDED_MOB_RUST_READY` true for all 39), with real eyeHeight,
  real piglin bartering loot and the 23 `natural:false` audit. Legacy
  `shulker` 69 keeps peek/bullet/teleport/dye AI in `ai-shulker263.js` and
  Rust `shulker_tick`; `server.js` applies bogged poison arrows and saves
  added-mob AI state. Some goal selector details are simplified
  approximations of vanilla; Rust piglin barter `EV_SPAWN_DROP` cannot carry
  NBT for enchanted books/boots yet.
- **Other entities:** boat/minecart physics, fishing minigame details, lead
  physics, display interpolation, conduit details (outside item 12 scope).
- **Sounds:** item 12 uses the closest real 26.3 event for each remaining
  approximated hook, the real loop manager for looping sounds, real 1010/1011
  jukebox events with the 22-song registry, real beacon and crossbow timeline
  sounds; fake UI clicks are removed. Mining/footsteps stay client-local;
  display entities stay silent.
- **Metadata:** item 12 closes the tracked gaps (tropical fish packed variant,
  painting/cloud registry holder ids); variant textures keep legacy index
  tables for untracked variants.
- **Tags/loot:** item 12 closes the exact-tag gaps (20 registries / 883 tags,
  470 exact `requiresCorrectToolForDrops` blocks, villager food, 33 temptation
  tags, `skeleton_horse` 148 in Rust loot); tag numeric ids are not stored.
- **Blocks/items:** item 12 removes inline item defaults (real 26.3 component
  defaults through `itemDefaults263.js`), rebuilds recipes from real tags,
  wires chiseled bookshelf and hanging signs, and wires decorated pot
  wobble/clicks/comparator/brushing/archaeology loot. Hanging-sign geometry
  reuses the sign board mesh; back sign text is stored/rendered/NBT-saved but
  the editor UI edits the front four lines; bookshelf spines are coloured by
  occupied slot bits rather than per-item textures.

## Checks run on 2026-12-20

Audit tools (client jar present), all pass:

- `check-registry263 --strict`: 0 errors; 1,286 blocks, 35,723 states, 1,658
  items, 161 entities; legacy rows 475, variations 316, 0 legacy name gaps.
- `check-brewing263`: 4,095 checks pass.
- `enrich-legacy-items263 --check`: rows 1,737, legacy 475, variations 316,
  `changed: false`, 7 closest aliases.
- `enrich-legacy-drops263 --check`: legacy rows 341, mapped names 541, 528
  names with a table (517 own + 11 shared), 13 without, 1,201 tables,
  `bytesDelta: 0`.
- `build-tags263 --check`: 643 tags (block 300, item 236, entity_type 49,
  enchantment 22, damage_type 36), 43 enchantments, 51 damage types, 347 fuel
  items, 44 foods.
- `build-sound-events263 --check`: 1,991 events, 1,991 `sounds.json` keys,
  0 fixed-range.
- `build-entity-metadata263 --check`: 161 entities, 187 classes, 44
  serializers.
- `build-paintings263 --check`: 51 variants in sync.

Data gates (all `EXIT=0`):

- `test-registries263` 7,294; `test-states263` 78,454; `test-blocks263`
  15,099; `test-item-defaults263` 8,319; `test-shapes263` 64,166;
  `test-blockstates263` 158,436; `test-visual263` 7 (0 missing, 0 empty
  multipart); `test-render263` 178,663.
- `test-loot-data263` 60; `test-loot-engine263` 141;
  `test-loot-match-block263` 25; `test-loot-chance-limit263` 37;
  `test-loot-copy263` 32; `test-loot263` 194 (2,210 roll cases);
  `test-registry-consistency263` 31; `test-full263-registry` 51;
  `test-full263-gameplay` 39.
- `test-newmobs263` 12,248; `test-mob-models263` 790; `test-spawn-eggs263`
  39; `test-natural-spawns263` 856 (60 biomes, 16 mobs); `test-natural-live263`
  17; `test-entity-full263` 30; `test-entity-live263` 33;
  `test-entities-live263` 796.
- `test-legacy-mapping263` 4,322; `test-legacy-item-names263` 126;
  `test-legacy-opacity263` 30; `test-wall-fallback263` 36,519;
  `test-decorated-pot263` 90.
- `test-tags-data263` 167; `test-sound-data263` 266;
  `test-entity-metadata-data263` 194; `test-assets263` 70;
  `test-templates263` pass; `test-structures263` pass;
  `test-structures3-263` pass; `test-biomes263` 427;
  item 10 gates: `test-template-engine263` 210; `test-jigsaw-engine263` 237;
  `test-jigsaw-live263` 160; `test-template-families263` 411;
  `test-template-rust263` 4,553; `test-structure-loot-server263` 439;
  `test-terrain-fit263` 113; `test-spawn-overrides263` 191;
  `test-processor-lists263` 240; `test-worker-template263` 46;
  `test-biome-gate263` 677; `test-loot-integration263` 154;
  `test-pot-loot263` 50;
  `test-other-entities263` 107; `test-sound-engine263` 83;
  `test-entity-sound-map263` 10,076; `test-features263` `GATE=1` pass;
  `test-creative263-tabs` 164.
- Item 11 gates added: `test-beardifier263` 94,
  `test-beardifier-structures263` 130 (one structure per family),
  `test-rust-beardifier263` 61 and `test-webcraft-gaps263` 42; rewritten
  `test-terrain-fit263` 113; item 11 full suite: exit 0 after 1,342 s, 188
  sections, 200 direct gates, 0 failed (63,137 + 624,183 = 687,320 reported
  checks).
- Item 9 mob gates: `test-mob-stats263` 964; `test-mob-spawn-rules263` 695;
  `test-mob-ai-live263` 280; `test-spawn-engine263` 46;
  `test-spawn-defaults263` 364; `test-mob-tick-parity263` 33;
  `test-shulker263` 31; `test-server-mob263` 18; `test-module-exports263`
  pass; 40 per-mob test files in `tests/mobs263/` (one per added mob, plus
  `ai-shulker.mjs` for legacy `shulker` 69, and `ai-harness.mjs`).
- Parity locks: 30 files, 1,184 checks, all pass.
- `node tools/build-docs.mjs --check`: pass after rebuild.
- `bash tests/test-263-all.sh`: exit 0 on the item 10 branch after 1,003 s
  (~16 min 43 s); 184 sections, 196 direct `node tests/...` gates (13 new
  item 10 gates), all gates passed with 0 failures. The log audit counted
  21,767 checks on `N checks` lines and 624,158 on `N passed` lines (645,925
  reported checks in total), 0 failed.
- `bash tests/test-263-all.sh`: exit 0 on the item 11 branch after 1,342 s
  (~22 min 22 s); 188 sections, 200 direct `node tests/...` gates (4 new item
  11 gates; 203 invocations including env-prefixed oracle/GATE runs), all
  gates passed with 0 failed. The log audit counted 63,137 checks on `N checks`
  lines and 624,183 on `N passed` lines (687,320 reported checks in total),
  0 failed. `test-recipe-book-speed.mjs` passed in-run; no solo rerun needed.

## How the numbers stay true

`tests/test-doc-numbers263.mjs` recomputes the facts from the data files,
fixtures and assets on each run, then checks that the six audit docs contain
the matching numbers and row text. It fails when a count moves (block,
blockstate, state, item, recipe, loot table, mob, spawn egg, sound event,
category, tag, enchantment, damage type, biome, feature, placed entry,
structure, template, pool, processor list, entity metadata serializer or
entity) and when stale claims return ("39 mobs missing", "40 entity loot
tables missing", "929", "1,288 blockstates", "323 placed", "28 parity files",
and similar). The gate runs right after the docs HTML check at the top of
`tests/test-263-all.sh`.
