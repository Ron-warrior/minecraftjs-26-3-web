# 26.3 parity audit (2026-12-18; structure template, legacy block drop, other entity, entity metadata, sounds, tags and item-7 gap fixes 2026-12-20)

Fresh audit of the 26.3 data against the Mojang 26.3 source already in this repo.
Baseline: `8840002f72dd07f37b652c750e5c27b9312d8c23`.

Sources used:
- `app/data/mc263-blocks.json`, `mc263-items.json`, `mc263-item-defaults.json`,
  `mc263-states.json`, `mc263-shapes.json`, `mc263-render.json`,
  `mc263-entities.json`, `mc263-biomes.json`.
- `app/assets/minecraft/`: `lang/en_us.json.gz`, `sounds.json`, `sounds/**`,
  `recipes/**` (2,042 files), `items/*.json`, `blockstates/*.json`.
- `tests/fixtures/263-data/data/minecraft/`: block/biome tags, loot tables,
  worldgen features/placed features/structures/template pools/processor lists.

The unpacked client jar (`external/vanilla263/jar`) is not in the repo.
Jar-derived tables can not be rebuilt from alone. Size key: S = hours,
M = days, L = 1-2 weeks, XL = a month or more.

## Headline table

| Area | Official 26.3 | Live / mapped | Gap | Size | File reference |
|---|---:|---:|---|---|---|
| Blocks | 1,286 blocks / 35,723 states | 1,360 rows: 341 legacy ids 0..342 + 1,019 rows 343..1361 | 0 block names missing; all 1,286 names present | - | `app/data/blocks.json` |
| Legacy block rows 0..342 | 26.3 names, sounds, tool tags, loot rules | Fixed in this pass: all 341 rows have 26.3 `displayName`, `sound`, `tool`, `harvestLevel`, `harvestTools`, `harvestToolNames`, `requiresTool` and `drops263` (real 26.3 loot rules keyed by mapped block name); legacy `id`/`name`, old 1.8 `drops` field and no `name263` kept | 0 for names/sound/tool; 0 rows decide drops from 1.8 rules (old `drops` field kept only for legacy helpers); 541 distinct mapped 26.3 names across 574 row/name pairs (distinct mapped names per row over metas 0..15 of the 341 rows); 528 table-backed = 517 own tables + 11 shared standing tables; 13 no-table names drop nothing; 5 table-backed names also compile to zero rules (`cake`, `fire`, `frosted_ice`, `nether_portal`, `spawner`), so 18 mapped names / 20 entries yield no rules | - | `app/data/blocks.json`, `tools/enrich-legacy-blocks263.mjs`, `tools/enrich-legacy-drops263.mjs` |
| Legacy meta -> 26.3 block table | 1.8 meta selects block variant | Fixed in this pass: variant names and extra state props added for ~20 families (planks, logs, leaves, slabs, stone, infested, stone bricks, sandstone, prismarine, flowers, pots, skulls, anvils, quartz, tall plants); item 2 corrected crop ages, snow layers, sapling/slab variants, bed, snow block, sponge and added default 26.3 state properties | 0 known wrong family names | - | `tools/build-blocktable263.mjs`, `app/js/world/blockprops.js`, `app/js/lib/blocktable263.js` |
| New block rows 343..1361 | 26.3 fields | 1,019 rows with displayName, states, sound, tool, drops | 0 field gaps | - | `tools/build-live-blocks263.mjs` |
| Legacy block opacity | 26.3 per-state `lightBlock` (`mc263-render.json`) | Fixed in this pass (item 7): all 341 legacy rows carry `opacity` from the real 26.3 `lightBlock` of their mapped state (`opacityMeta` for piston/sticky_piston and snow layers); legacy lighting (`world.js opacity()`, `chunkio.js` FLT tables, `anvil.js`/`codec-wasm263.js` filters) uses it; `filterLight` stays as fallback | 0 rows missing `opacity`; native 26.3 chunks keep `render263` `lightOpacity` | - | `app/data/blocks.json`, `tools/enrich-legacy-blocks263.mjs` |
| Item rows | 1,658 items | 1,737 rows: 475 legacy + 1,262 with `itemId263` | 0 26.3 item names or stack sizes missing | - | `app/data/items.json` |
| Legacy item display names | 26.3 lang | Fixed in this pass (item 7): all 475 legacy rows carry a real 26.3 `name263` and official 26.3 `displayName`; all 316 variation labels use the real 26.3 lang name | 0 rows without a real 26.3 name (`check-registry263 --strict` clean); 7 technical aliases map to the closest real item (item 18) | - | `app/data/items.json`, `tools/enrich-legacy-items263.mjs`, `app/js/world/ids263.js` |
| Legacy item defaults | `mc263-item-defaults.json` | 475 legacy rows have no inline `defaults`; runtime lookup works by 26.3 name | inline field gap | S | `app/data/items.json`, `app/js/world/itemDefaults263.js` |
| Creative tabs | 14 real 26.3 tabs (7 top + 7 bottom; `en_us.json` has 16 `itemGroup.*` keys, but `consumables` and `crafting` are unused historical names) | Fixed in this pass: 14 vanilla tabs in registration order and positions; all 1,657 non-air 26.3 items in a content tab and in search; no legacy tabs | 0 for 26.3 items; 22 items vanilla omits are appended to `op`; air excluded; variant stacks collapsed (see fixed item 10) | - | `app/data/creative.json`, `tools/creative263-vanilla.json`, `tests/test-creative263-tabs.mjs` |
| Crafting / cooking / stonecutting / smithing | 1,266 / 116 / 351 / 30 | 1,266 / 116 / 351 / 30; all 1,763 non-brewing recipe ids match | 0 data gap | - | `app/data/recipes263.json`, `cooking263.json`, `stonecutting263.json`, `smithing263.json` |
| Decorated pot sherds | 23 sherd items, 4 faces (back/left/right/front) | Fixed in this pass (item 7): all 23 real 26.3 sherd items are live with `provides_pottery_pattern`; the 3x3 cross recipe (real slots back (1,0), left (0,1), right (2,1), front (1,2)) stores the 4 faces; placement stores/syncs/saves the block entity `sherds` tag; break drops keep `pot_decorations`; the client renders the real body and pattern textures | wobble, insert/remove clicks, comparator output, brushing and 6 archaeology loot tables are not wired (item 22) | M | `app/js/lib/potDecorations263.js`, `app/js/render/decorated-pot263.js`, `app/js/game/crafting.js`, `app/js/local/server.js`, `app/js/render/tile-renderer.js` |
| Brewing recipes | 279 files | 279 in `app/data/brewing263.json`; server uses them at `app/js/local/server.js:15414-15508` | 0 | - | `app/data/brewing263.json`, `app/js/local/server.js`, `tests/test-brewing-table263.mjs` |
| Recipe tags | 21 item tags used by 192 recipes | pre-expanded into recipe ids; all 236 real item tags are now in `app/data/mc263-tags.json` (item 6) | recipe data still stores pre-expanded ids; fixture has 1 item tag | S | `recipes263.json`, `app/data/mc263-tags.json`, `tests/fixtures/263-data/data/minecraft/tags/item/` |
| Block loot tables | 1,201 | 1,201 in `loot263.json` | raw data present; compiled rules on all 1,019 new rows (`drops`) and all 341 legacy rows (`drops263`, 541 distinct mapped 26.3 names across 574 row/name pairs (distinct mapped names per row over metas 0..15 of the 341 rows); 528 table-backed, 13 no-table names drop nothing) | 0 | `app/data/loot263.json`, `tools/loot-compact263.mjs`, `tools/build-live-blocks263.mjs`, `tools/enrich-legacy-drops263.mjs` |
| Loot `match_block` | 89 tables | Fixed in this pass: 154 new rows and the legacy rows carry block-state guards; slabs use single/double count, doors drop from the lower half, beds from the head, crops/vines check age/state, double plants check half | 0 for new and legacy rows | - | `tools/loot-compact263.mjs`, `app/js/local/server.js` `dropsFor263Row` / `dropForBlock` |
| Loot `random_chance` / `limit_count` | 7 / 6 tables | Fixed in this pass: 4 new rows and legacy mapped rows roll chance; melon, glowstone, sea_lantern, creaking_heart and legacy mapped rows apply `limit_count` caps | 0 for new and legacy rows | - | `tools/loot-compact263.mjs`, `app/js/local/server.js` `dropsFor263Row` |
| Loot `copy_components` / `copy_state` | 71 / 10 | Fixed in this pass: 59 new rows and legacy mapped rows copy banner/shulker/skull/hive/container block-entity data and copied block state | 0 for new and legacy rows | - | `tools/loot-compact263.mjs`, `app/js/local/server.js` `copyNbtForRule263` |
| Legacy block drops | 26.3 loot rules (1,201 tables) | Fixed in this pass (item 2): all 341 legacy rows compile the real 26.3 tables for every mapped meta into `drops263` (541 distinct mapped 26.3 names across 574 row/name pairs (distinct mapped names per row over metas 0..15 of the 341 rows); 528 table-backed = 517 own tables + 11 shared standing tables; 13 no-table names drop nothing) and drop through the same server `dropsFor263Row` / `dropForBlock` path as modern rows | 0 rows decide drops from 1.8 rules | - | `tools/loot-compact263.mjs`, `tools/enrich-legacy-drops263.mjs`, `app/data/blocks.json`, `app/js/local/server.js` |
| Entity loot tables | 109 in fixture | 69 live + fishing + 16 sheep colour tables | 40 missing (39 missing mobs + armor_stand, mannequin, player) | L | `rustcore/src/loot_tables.rs`, `app/js/local/vanilla26/loot-data263.js` |
| Loot item name map | 26.3 items | 8 names in `unmapped` | 8 loot item names fall back | S | `app/data/mc263-loot.json`, `tools/build-loot-tables.mjs` |
| Mobs | 87 `type: mob` | 51 legacy mob ids | 39 mobs missing (4 exist only as flags/variants) | XL | `app/js/local/vanilla26/entities-live263.js:34`, `app/js/world/ids263.js:183` |
| Other entities | 161 entity types (87 mob, 73 other, 1 player) | Fixed in this pass (item 3): mobs + item, arrow, snowball, egg, pearl, splash potion, firework, spectral arrow, tnt + 22 boats/chest boats, 7 minecarts, 2 item frames, 3 display entities, fishing bobber + 4 real 26.3 fishing tables, leash/leash_knot, area effect cloud, 51 painting variants and the conduit block entity | all 38 item-3 entity types (22 boats/chest boats, 7 minecarts, 2 item frames, 3 displays, fishing bobber, leash_knot, area effect cloud, painting) use real 26.3 registry ids/dims; conduit is a block entity, not an entity type | - | `app/js/local/vanilla26/boats263.js`, `minecarts263.js`, `frames-paintings263.js`, `fishing263.js`, `leash263.js`, `area-cloud263.js`, `display263.js`, `conduit263.js`, `app/js/game/other-entities263.js`, `app/js/render/other-entities263.js` |
| Mob models | 87 mobs | legacy switch covers 51 type ids | no models for new mobs | XL | `app/js/render/entity-renderer.js:457-513` |
| Spawn eggs | 87 mob eggs | 88 named egg items + legacy id 383 | named eggs do nothing; server checks id 383 only | M | `app/js/local/server.js:12062-12070`, `app/js/game/interaction.js:652` |
| Entity metadata | 44 data serializers | Fixed in this pass (item 4): 44 real 26.3 serializers; jar-extracted per-class `SynchedEntityData.defineId` tables for 187 classes and all 161 entity names (43 serializers used by entity classes; `OPTIONAL_GLOBAL_POS` is unused by entities); real indices and value types for shared flags, air, optional component custom name, pose, living flags, health FLOAT, effect particles, villager data, variants, items, block states, display transforms, boats, carts, fishing hook and area cloud; protocol-777 `set_entity_data` (0x65) codec | 0 known index or type gaps for covered entity classes | - | `tools/build-entity-metadata263.mjs`, `app/data/mc263-entity-metadata.json`, `app/js/world/entityMetadata263.js`, `app/js/game/entity-metadata-777.js`, `app/js/local/vanilla26/mob-meta263.js`, `other-meta263.js` |
| Sound events | 1,991 events / 4,941 oggs | Fixed in this pass (item 5): jar-extracted all 1,991 real 26.3 sound events in registry order (`tools/build-sound-events263.mjs` `--check` clean), 0 fixed-range events; `SoundEvent.getRange(F)` = `max(1.0, volume) * 16.0` (`soundRange263`); `sounds.json` has 1,992 definitions (`entity.chicken_picky.step` has no registry event, `intentionally_empty` has no `sounds.json` definition); all 8,389 sample refs exist in 4,941 oggs | 0 known missing 26.3 events; unknown names are rejected instead of sent | - | `tools/build-sound-events263.mjs`, `app/data/mc263-sound-events.json`, `app/js/audio/sound-events263-data.js`, `app/js/audio/sound263.js` |
| Sound categories | 9 mixer channels (8 source categories + master) | Fixed in this pass (item 5): real 26.3 `SoundSource` category per event — `ambient` 23, `block` 827, `hostile` 314, `master` 11, `music` 32, `neutral` 589, `player` 142, `record` 48, `weather` 5; channel resolved at runtime and carried on packets | 0 events forced to `master` | - | `app/js/audio/sound263.js`, `app/js/audio/sound.js` |
| Music / jukebox | 32 `music.*`, 22 `music_disc.*` | Fixed in this pass (item 5): all 22 discs resolve to real `music_disc.*` events on the `record` channel with 64-block range (volume 4); jukebox play/stop still uses the server `world_event` 1005 path, client plays the real event; all 32 `music.*` names resolve through the real table | world_event 1005 remains the play/stop transport, not a named sound packet | - | `app/js/audio/sound.js`, `app/js/local/server.js` |
| Mob sounds | 929 `entity.*` events | Fixed in this pass (item 5): real 26.3 event map for 172 entity entries (90 legacy mob mappings plus variants and other entities); server mob path emits hurt, death, ambient, idle, step, attack and ranged/special events with real ranges/channels and entity-follow `entityId` for all 90 legacy mob types, on both JS and Rust tick paths | 0 known mob sound gaps; passive mobs with no real ambient/attack event emit none, step falls back to the real block step event; creaking has no 26.3 hurt event and falls back to its real ambient event | - | `app/js/audio/entity-sounds263.js`, `app/js/local/mobs.js`, `app/js/local/vanilla26/sounds263.js` |
| Ambient / item / UI / weather | 22 / 117 / 10 / 3 events | Fixed in this pass (item 5): server-rule triggers wired for block break/place, doors/trapdoors/gates, chests/enders, redstone components, note blocks, jukebox, anvils, enchanting tables, furnaces/blast furnaces/smokers/campfires, brewing/stonecutter/smithing/beacon, buckets/bottles/cauldrons, bone meal/crops/hoe/flint-and-steel/fire charge, arrow/bow/crossbow/shield, TNT/rockets/throws, fishing bobber, player hurt/death/fall/eat/drink/swim, item/XP pickup and level-up; LAN host forwards sound events to guests | no generic inventory/container/crafting-table sound exists in 26.3 (soft `ui.button.click` / `entity.item.pickup` approximations); barrel/shulker box/copper chest open-close uses real events; continuous minecart/water/lava/fire loops remain partly client-side | S | `app/js/local/server.js`, `app/js/local/vanilla26/*`, `app/js/local/mobs.js`, `app/js/audio/sound.js` |
| Block tags | 300 files | Fixed in this pass (item 6): all 300 real 26.3 block tags in `mc263-tags.json` (raw + resolved), including the 4 `mineable/*` tags; runtime tag API `tags263.js`; 296 top-level still in `gen263.featureTags` | 0 tags missing; resource-name tags only (no numeric tag registry ids) | - | `app/data/mc263-tags.json`, `app/js/local/vanilla26/tags263.js`, `app/data/gen263.json` |
| Biome tags | 86 | 86, 0 value diffs | 0 | - | `app/data/gen263.json` |
| Item / entity / enchantment / damage tags | item 236, entity_type 49, enchantment 22, damage_type 36 (643 tags), 43 enchantments, 51 damage types | Fixed in this pass (item 6): jar-extracted all 643 tags (raw + resolved, 0 unresolved refs, 0 unknown values), 43 enchantments and 51 damage types; item components `cooking_fuel` (347 items) and `food` (44 items) from `mc263-item-defaults.json` | 0 tags missing; tag registry numeric ids not stored; 18 post-1.8 enchantments use local numeric ids 70..87 | - | `tools/build-tags263.mjs`, `app/data/mc263-tags.json`, `mc263-enchantments.json`, `mc263-damage-types.json`, `app/js/local/vanilla26/tags263.js` |
| Biomes | 67 | 67 | Fixed in this pass: `biomeColor263` no longer returns black for 4 color-0 biomes | - | `app/js/world/biomes263.js` |
| Features / placed features | 240 / 273 | 240 / 273; Rust 357 placed, 16 template/fossil placed JS-only | template and fossil features now place real `.nbt` templates on the JS fallback | - | `app/data/mc263-features.bin`, `docs/content-gap.md` |
| Structures | 52 types / 21 sets | 52 / 21; real 26.3 templates paint Overworld, Nether and End pieces; procedural placement/fallback kept | 0 types missing; jigsaw RNG/terrain fitting approximated (see item 13) | M | `app/js/local/vanilla26/templates-pass263.js`, `jigsaw263.js`, `nether-end-wasm263.js` |
| Structure NBT templates | 1,511 `.nbt`, 245 pools, 40 processor lists, 52 structure, 21 set files | shipped raw under `app/assets/minecraft/` and packed in `app/assets/minecraft/structure-templates.bin` (`MCT263P1`, 5,253,476 bytes) | all 1,511 templates load with 0 errors; processor types rule, block_rot, protected_blocks, capped, block_ignore, jigsaw_replacement, block_age | - | `tools/build-structure-templates263.mjs`, `app/js/local/vanilla26/template263.js`, `tests/test-templates263.mjs` |
| States / shapes / render | 1,286 blocks / 35,723 states | 1,286 / 35,723; shapes and render complete | 0 | - | `app/data/mc263-states.json`, `mc263-shapes.json`, `mc263-render.json` |
| Visual assets | 1,286 blockstates, 1,658 item models | Fixed in this pass (item 7): 1,286 blockstates (2 stale `item_frame`/`glow_item_frame` files removed from the pack, fixtures and models bundle), 0 missing models/textures | 0 empty multipart states: the 64 wall states (up=false, all sides none) use the wall's own real `*_wall_post` model and real post shapes | - | `app/assets/minecraft/blockstates`, `app/assets/bundles/models.json` |

## Fixed in this pass

1. Legacy block rows 0..342 now carry 26.3 `displayName`, variation
   `displayName`, `sound` (events, volume, pitch), `tool`, `harvestLevel`,
   `harvestTools`, `harvestToolNames` and `requiresTool`.
   New tool: `tools/enrich-legacy-blocks263.mjs`.
   Legacy `id`, `name`, old 1.8 `drops`, `material` and the absence of
   `name263` stay the same, so old saves and old-code compatibility stay.
   The old 1.8 `drops` field remains for that compatibility; the server uses
   `drops263` for the 341 rows (see item 14).
   Old 1.8 `harvestTools` ids are merged with the 26.3 tool ids.
2. `tools/build-blocktable263.mjs` and `app/js/world/blockprops.js` now map
   legacy meta to the right 26.3 variant for ~20 families. Extra state
   properties: double slabs (`type=double`), leaves `persistent`, tall plant
   `half`, anvil `facing`, quartz pillar `axis`.
3. `app/js/game/items.js` `canHarvest` and `app/js/local/server.js` `onDig`
   use `requiresTool`. Planks, logs and dirt no longer need a tool.
   Break and place sounds use the 26.3 event names from the row.
4. `app/js/world/ids263.js`: removed `VARIANT_NAMES[60]` so item 60
   maps to `farmland` (it was white stained glass).
5. `app/js/audio/sound.js`: fixed 7 legacy event names (`fire.fire`,
   `portal.portal`, `game.potion.smash`, `fireworks.*`), added modern sound
   category resolution, fixed `_musicType` names, added shulker, zombie_horse,
   donkey and giant mob sounds, and made all 22 music discs playable.
   `app/js/local/server.js` accepts the 10 new disc ids (6275..6296).
6. `app/js/world/biomes263.js`: `biomeColor263` returns the default grass
   color instead of black when the 26.3 biome `color` is 0.
7. New test `tests/test-legacy-mapping263.mjs` (in `tests/test-263-all.sh`)
   with snapshot `tests/fixtures/legacy-mapping263.json`. It checks mapping
   stability, 26.3 names/sounds/tools on legacy rows, variant anchors, state
   round trips and the item 60 fix.
8. `tools/build-live-blocks263.mjs` now keeps `match_block`,
   `random_chance`, `limit_count`, `copy_components` and `copy_state` in the
   compiled drop rules, and `app/data/blocks.json` was regenerated. The
   server (`app/js/local/server.js`) applies the conditions for real: it
   matches the actual block state for slabs, doors, crops and vines, rolls
   `random_chance`, applies `limit_count` caps, and copies block-entity and
   block-state data into dropped item NBT (banners, shulker boxes, skulls,
   beehives and the other affected new rows).
9. New tests cover each condition: `tests/test-loot-match-block263.mjs`
   (slabs, doors, crops), `tests/test-loot-chance-limit263.mjs` (seed chance
   and count caps), and `tests/test-loot-copy263.mjs` (banner, shulker, skull
   and beehive payloads). Legacy 1.8 block drops are fixed in item 14; the
   other loot gaps below are unchanged.
10. Creative inventory now has the 14 real vanilla 26.3 tabs in registration
    order and 7+7 positions (the 16 `itemGroup.*` keys in `en_us.json` include
    the historical unused `consumables` and `crafting` keys). Every non-air
    26.3 item is in a content tab and in the deduped search list, and search
    also matches fallback internal names and ids. The legacy tabs
    (`decorations`, `transportation`, `misc`, `food`, `brewing`, `materials`)
    are removed. `tools/creative263-vanilla.json` records the vanilla tab
    order; `tests/test-creative263-tabs.mjs` (added to `tests/test-263-all.sh`)
    covers coverage, search, tab metadata, touch tap/scroll and placing a
    creative item. Approximations: painting, enchanted-book, suspicious-stew,
    ominous-bottle and firework variants collapse to one stack each because
    the live stack format has no components for them; the canonical
    `splash_potion` row (6261) is included once next to the damage-based
    splash variants; the 22 non-air official items vanilla omits from
    creative (`petrified_oak_slab`, `filled_map`, 16 explorer maps,
    `wither_spawn_egg`, `ender_dragon_spawn_egg`, `written_book`,
    `knowledge_book`) are appended to the `op` tab so nothing is missing; air
    and the 78 legacy-only 1.8 alias rows are not shown.

13. **Real 26.3 structure NBT templates (item 1).** All 1,511 official
    templates, 245 template pools, 40 processor lists, 52 structure JSON and
    21 structure-set JSON files are extracted from the 26.3 jar into
    `app/assets/minecraft/` and compiled to
    `app/assets/minecraft/structure-templates.bin`. The browser server fetches
    the pack once; the worker and Node pass its bytes to the generator.
    `template263.js` handles pack loading, LRU template cache, rotation,
    mirror, processors and block-state painting. `jigsaw263.js` assembles
    pools for trial chambers, villages, outposts, abandoned camps and the
    structures2 jigsaw types (ancient city, trail ruins, bastion remnant).
    `template-structures263.js` assembles shipwrecks, ocean ruins, ruined
    portals, igloos, nether fossils, end cities and woodland mansions.
    `templates-pass263.js` discovers starts around each chunk, clips paint to
    the current chunk, applies thin beard/encapsulate terrain fitting and
    exposes real start `Children`/pieces. Rust template modes skip procedural
    paint for template-backed types while keeping start placement. The JS
    context skips paint for its template ids. The procedural path stays as
    fallback when the pack is absent. Approximations: jigsaw random choices
    are not bit-exact to vanilla; terrain fitting uses a 2-3 block beard and a
    tuff encapsulate shell; start bounding boxes keep the procedural record
    while child pieces are real; block entities, chest loot and mobs are not
    populated from templates; ocean ruin, mansion and end city layouts are
    simplified real-template sets (end city uses a tall fat-tower stack).

14. **Legacy block drops (item 2).** All 341 legacy rows (ids 0..342) now drop
    what real 26.3 drops through the same server rule path as the new rows.
    `tools/loot-compact263.mjs` is the shared compiler used by the new rows'
    `drops` and the legacy `drops263` field. It handles alternatives groups,
    silk/shears conditions and exclusions (`silk`, `shears`, `excludeSilk`,
    `excludeShears`, `excludeSilkShears`, `toolTag`), `ore_drops`,
    `uniform_bonus_count` (with `fortuneMultiplier`),
    `binomial_with_bonus_count` (`fortuneExtra`, `fortuneProbability`),
    `fortuneState`, uniform and binomial base and conditional counts
    (`setCountIf`, `addCountIf`, `addCount`), `table_bonus`, `random_chance`,
    `limit_count`, `match_block` state guards, `location_check`, `dynamic`,
    `copy_components` and `copy_state`. `tools/enrich-legacy-drops263.mjs`
    compiles every mapped 26.3 block name (541 distinct mapped 26.3 names
    across 574 row/name pairs (distinct mapped names per row over metas 0..15
    of the 341 rows)) into `drops263` on each
    legacy row; 528 names are table-backed (517 own tables + 11 shared
    standing tables for `oak_wall_sign` and the 10 `*_coral_wall_fan` names).
    Wall signs and coral wall fans use their standing block's loot table
    (`oak_wall_sign` -> `oak_sign`, `*_coral_wall_fan` -> `*_coral_fan`).
    The other 13 names have no loot table and drop nothing (air, barrier,
    bedrock, bubble_column, command_block, end_gateway, end_portal,
    end_portal_frame, lava, moving_piston, piston_head, structure_block,
    water). Five table-backed names also compile to zero rules (`cake`,
    `fire`, `frosted_ice`, `nether_portal`, `spawner`), so 18 mapped names
    across 20 entries yield no rules. Legacy chunks resolve state properties through
    `blockStateFor(id, meta)`; native chunks use the real native name and
    properties. `blockprops.js` / `build-blocktable263.mjs` were corrected for
    crop ages, snow layers, sapling and slab variants, beds, snow block,
    sponge and default 26.3 state properties so guards such as
    `tnt unstable=false` match. The server `dropForBlock` routes all 341 rows
    through `dropsFor263Row`; the old server special cases for banners,
    shulker boxes, flower pots, jukeboxes, doors and anvils are bypassed for
    mapped legacy rows, and the shared path handles their drops plus tile-map
    cleanup (banners, shulkers, skulls, beehives, chest loot, decorated pots),
    flower pot contents, and the jukebox disc drop and stop event. Legacy rows now drop canonical 26.3 item rows
    (for example `oak_door`, colour doors/beds/wool, `oak_leaves`,
    `white_banner`, `white_shulker_box`) rather than legacy id + damage pairs.
    `tests/test-legacy-drops263.mjs` compares the server path against an
    independent raw loot-table evaluator for all 341 rows x 16 metas x 7 tool
    cases; `tests/test-legacy-harvest263.mjs` checks the 26.3 tag-derived
    harvest parity and `onDig` no-tool/right-tool gating for all 341 rows;
    `tests/test-legacy-drops-copy263.mjs` covers the legacy block-entity
    drops. All three legacy tests and `tests/test-loot-engine263.mjs` (the
    shared rule-engine test, added to `tests/test-263-all.sh`) are wired into
    `tests/test-263-all.sh`. The old 1.8 `drops` field and the direct
    `dropsForBlock`/`tableFor` methods stay in
    `server.js` for compatibility and legacy unit tests, but they no longer
    decide the 341 legacy rows. Approximations: `survives_explosion` and
    `explosion_decay` only matter in explosions and are treated as true for
    normal breaks; `entity_properties` with an empty predicate requires an
    entity and is approximated as true; `location_check` uses the live
    neighbour block; copied block-entity data is limited to what the server
    tracks; legacy standing/wall banners (176/177) drop the canonical
    `white_banner` item with the colour in BlockEntityTag `Base`/`Patterns`
    because their 1.8 metas carry rotation, not colour (the colour-named
    26.3 banner rows are not picked); `apply_bonus` formulas run at Fortune
    level 0 even with no tool because vanilla block loot always has
    `TOOL=EMPTY`.

15. **Other entities (item 3).** The remaining non-mob entities now use real
    26.3 entity ids, names, dimensions and data. New modules:
    `app/js/local/vanilla26/boats263.js` (22 boat/chest-boat types: 11 wood
    types x 2, real 26.3 registry ids 0..129, 1.375x0.5625; place, ride, paddle,
    chest boat 27-slot window (sneak-use, or use-entity while riding on the
    server), hopper interactions, break drop of the matching boat item plus chest contents,
    crash drops the wood planks and sticks, save pack/load, 26.3 wire fields),
    `minecarts263.js` (7 types: minecart 86, chest 25, furnace 57, tnt 137,
    spawner 125, hopper 66, command_block 29, 0.98x0.7; rail physics, ride,
    chest/hopper/furnace contents, fuel, TNT fuse/explosion, spawner cart
    defaults, hopper enable/disable on activator rails, break drops and
    contents, save pack/load),
    `frames-paintings263.js` + generated `painting-variants263-data.js`,
    `app/data/paintings263.json`, `tools/build-paintings263.mjs` (all 51
    26.3 painting variants with real sizes/titles/authors from the painting
    PNGs and `en_us.json.gz`; the 47 `painting_variant/placeable` variants
    are placed with the 26.3 anchor/layout (counter-clockwise footprint,
    even-size centring, largest-area pick), the 4 excluded variants (earth,
    fire, water, wind) load and spawn explicitly; support pop, painting drop;
    item_frame 74 and glow_item_frame 61, 0.5x0.5 registry size, place, insert,
    rotate (a non-empty frame always rotates), break, right frame drop, real
    hitbox 0.75x0.75x0.0625 (1.0x1.0x0.0625 with a map), map-in-frame for
    legacy and canonical 26.3 filled maps),
    `fishing263.js` + `app/data/fishing263.json` (4 real fishing tables:
    fishing 85/10/5 with quality -1/-2/+2 and open-water gating, fish 4
    entries matching the shipped fixture, junk 13 entries including
    biome-gated bamboo, treasure 6 entries with enchant level 30 and
    set_damage; Luck of the Sea + Luck effect shift; bobber cast/bite/reel,
    wait/hooked/nibble timings, real `fishing_bobber` entity 160),
    `leash263.js` (lead item, `leash_knot` entity 77 0.375x0.5 at block centre
    Y + 0.375, lead on a mob or boat, lead on a fence creates/reuses a knot
    and ties player-leashed mobs within range, shears cut, silent release for
    a missing fence, snap at distance, persistence),
    `area-cloud263.js` (real 26.3 AreaEffectCloud: radius 3, duration 600,
    waitTime 10, reapplicationDelay 20, radiusOnUse -0.5, radiusPerTick
    -3/600, potion duration scale 0.25 (floor, -1 stays infinite), per-victim
    20-tick immunity, instant effects, undead immunity/inversion, radius
    change metadata on every change, no discard puff, owner saved, effects
    from all 26.3 brewing potions, spawn/update/destroy packets, coloured
    particles and sound), `display263.js` (item_display 73, block_display 15,
    text_display 135; transformation, interpolation, teleport_duration,
    billboard fixed/vertical/horizontal/center, text fields, SNBT input
    including Rotation:[yaw,pitch], invalid block state becomes air, state
    sync and save NBT) and `conduit263.js` (26.3 `conduit_effect_block` tag of
    4 blocks, 42 frame cells, 16 minimum, 3x3x3 water check (a dry cube has 0
    frames), range 16*floor(count/7) capped at 96 (32 at 16, 96 at 42) with
    block-position distance, Conduit Power 29 for 260 ticks every 40 ticks to
    wet/rain players, attack only at 42 frames with 4 damage to one hostile
    in water/rain within 8 blocks, a dead or out-of-range target clears and
    waits for the next 40-tick refresh, ambient/attack/activate sounds and
    particles (also when inactive), saves).
    Paintings, frames, fishing bobber, leash knots, clouds and displays are
    emitted on boot and dimension travel and persisted where vanilla does;
    all spawn packets carry the real 26.3 `name263`/`entity263` data.
    Client side: `app/js/game/other-entities263.js` (26.3 entity tables,
    packet fields, painting variants, display interpolation, map-in-frame),
    `app/js/game/entities.js` and `leash-knot.js` (spawn/update/destroy for
    all groups, cloud radius metadata, display update interpolation),
    `app/js/render/other-entities263.js` and `entity-renderer.js` (51
    painting textures, glow frames, chest boats, minecarts, leash knots,
    item/block/text displays with transform interpolation and the 4 billboard
    modes), `app/js/game/interaction.js`, `vehicle.js`, `entity-pick-radius.js`
    and `riding-lifecycle.js` (all 22 boat items, 6 cart items, frames,
    paintings, lead, rod; 26.3 boat box; pick radii; detach cleanup),
    `app/js/audio/sound.js` (`MODERN_FALLBACK263` aliases for item-3 events:
    lead, glow frame, fishing_bobber, boat/minecart, conduit), and
    `tools/build-share.mjs` (forwards `world/entities263.js` and
    `world/items263.js` from the core to module bundles through
    `window.__mcShared`, bundles `protocol/snbt.js`, allows
    `painting-variants263-data.js`, optional `MCJS_BUILD_METAFILE`).
    Tests: `tests/test-boats263.mjs` (441), `tests/test-minecarts263.mjs`
    (210), `tests/test-frames-paintings263.mjs` (134),
    `tests/test-fishing263.mjs` (658), `tests/test-leash263.mjs` (79),
    `tests/test-area-cloud263.mjs` (136), `tests/test-displays263.mjs` (107),
    `tests/test-conduit263.mjs` (92), the umbrella
    `tests/test-other-entities263.mjs` (107), the real `LocalServer`
    end-to-end and save test `tests/test-other-entities263-server.mjs` (116),
    `tests/test-other-entities-client263.mjs` (333),
    `tests/test-other-entities-render263.mjs` (116),
    `tests/test-other-entities-interact263.mjs` (265),
    `tests/test-other-entities-client-wiring263.mjs` (172),
    `tests/test-other-entities-sounds263.mjs` (237),
    `tests/test-other-entities-rideui263.mjs` (47),
    `tests/test-other-entities-render-assets263.mjs` (66) and the updated
    `tests/test-lingering-cloud.mjs`; all 18 item-3 tests are wired in
    `tests/test-263-all.sh`.
    Approximations: boat paddle and minecart rail physics keep the existing
    JS equations (now with 26.3 hitboxes) instead of a full 26.3 integrator;
    boat hulls use the real 26.3 jar models (`boat263`) with 26.3 boat and
    chest-boat textures, but the paddles do not animate; minecart health stays 2 hits;
    spawner cart defaults to pig; TNT power is the stored power or 4; junk and
    treasure fishing tables were verified against the official 26.3 release
    data (fixtures under
    `tests/fixtures/263-data/data/minecraft/loot_table/gameplay/fishing*`),
    and enchant level-30 rolls, `set_damage` rounding and water-bottle junk
    damage are approximate, not bit-exact Java; the server fishing tick uses
    a simplified wait then 20..80 tick hooked window and does not apply the
    rain/sky speed roll; leash snapping is a hard 12-block check without
    elastic spring physics, the 25w16a multi-leash is not implemented and a
    hand click on a fence knot is not modelled; cloud particles use legacy
    wire ids (15 for entity_effect, 4 for bubble) and the break sound is
    `entity.splash_potion.break`; conduit particles fall back to the nearest
    legacy wire particle and the active block state only flips the legacy
    metadata bit; minecart spawner carts keep the pig default until
    configured and a command-block cart edit screen needs a server hook;
    minecart rail Y uses the legacy internal offset; boat fast-crash shatter
    keeps the old planks-and-sticks drop; display text rendering uses a
    font-mesh fallback, item display context transforms and display shadows
    are not drawn; chunk entity NBT is written for vanilla-shaped saves but
    not read back into live item-3 entities on chunk load (the per-dimension
    `packDimState`/`unpackDimState` path is authoritative); chest boat chests
    open on sneak-use, or by right-clicking while riding the boat (the local
    client sends use-entity on the ridden boat); hopper minecarts push only
    to     the container directly below; creative breaks drop nothing.

16. **Entity metadata (item 4).** Every entity that uses metadata now sends
    and reads real 26.3 indices and serializer values instead of the legacy
    1.8 packed bits. `tools/build-entity-metadata263.mjs` parses
    `external/vanilla263/client.jar` class files (`<clinit>` calls to
    `SynchedEntityData.defineId` plus `EntityDataSerializers` field names and
    the `ClassTreeIdRegistry` hierarchy order) and writes
    `app/data/mc263-entity-metadata.json` and the pure-data module
    `app/js/world/entity-metadata263-data.js`: 44 serializers, 187 classes and
    all 161 entity names (each with the flattened index list; the tool has
    `--check` and `--out`). `app/js/world/entityMetadata263.js` exposes the
    serializer table, entity/class entry lists, index and field lookups with
    aliases, flag/pose/direction/dye/arm/level constants, defaults, validation
    and coercion. `app/js/game/entity-metadata-777.js` is rewritten to the real
    44-type protocol-777 codec (read/write values, entity metadata frames with
    the 0xff terminator, typed reader, self-test) and
    `app/js/protocol/play-codec-777.js` tables `set_entity_data` (0x65) with
    these serializers. Server: `app/js/local/vanilla26/mob-meta263.js` builds
    full real-index metadata maps for all 90 legacy mob type mappings (live mobs), sends a full snapshot
    on spawn and diffs on tick and state change, and `mobs.js` uses it for
    every mob path and saves the new fields (`silent`, `noGravity`, `glowing`,
    `air`, `powered`, villager type/level).
    `app/js/local/vanilla26/other-meta263.js` with the item-3 modules and
    `server.js` covers items (ITEM_STACK), arrows/spectral arrows, thrown
    projectiles, experience orbs, primed TNT, falling blocks, armor stands
    (client flags and six pose rotations), item/glow frames (DIRECTION, ITEM,
    ROTATION), painting (DIRECTION, PAINTING_VARIANT), all 22 boats (hurt,
    hurt direction, damage, paddle left/right, bubble time), all 7 minecarts
    (hurt/damage, optional custom display block, display offset, furnace fuel,
    command name and last output), fishing bobber (hooked entity, biting),
    area effect cloud (radius FLOAT, waiting BOOLEAN, particle), leash knot
    and the 3 display entities (interpolation fields, VECTOR3 translation and
    scale, QUATERNION rotations, billboard, brightness, view range, shadow,
    width/height, glow colour, item/context, block state, text and style
    fields). The conduit stays a block entity state (its active legacy
    metadata bit), not entity metadata. Client: `app/js/game/entities.js`,
    `other-entities263.js` and the renderer resolve each index through the
    entity's 26.3 name and drive state, animation and rendering (flags, pose,
    invisibility and glow, health FLOAT, baby, creeper swell/powered, sheep
    wool, slime size, enderman block, villager data, variants, frame item and
    rotation, painting variant, display transforms and billboard, boat and
    cart states, bobber bite dip, cloud radius and colour, armor stand poses).
    Round-4 renderer additions: the enderman carries a drawn block cube when
    `DATA_CARRY_STATE` is set, boat cutouts rotate from the left/right paddle
    metadata, fall-flying lays the body forward, `DATA_PLAYER_MAIN_HAND` picks
    the arm, area clouds draw a faint tint disc from radius, waiting state and
    particle colour, and text-display brightness override dims colour text.
    The client boat fallback names bamboo raft and chest raft correctly
    (`bamboo_raft`, `bamboo_chest_raft`). The mob resolver maps villager
    professions to the 26.3 registry ids and resolves `wandering_trader`
    index 18 `DATA_UNHAPPY_COUNTER` and `zombie_villager` index 19
    `DATA_CONVERTING_ID`.
    `tools/build-share.mjs` allows the metadata data module and shared module
    in the browser bundles. Round-3 fixes: boat damage is a real FLOAT and
    keeps fractions; the leash knot spawn packet carries the base Entity
    metadata indices 0..7; mob saves now keep on-fire ticks, enderman carried
    block state and owner UUID, and BYTE flags coerce to signed values; chunk
    NBT writes float display width/height, cart `DisplayState`/`DisplayOffset`,
    boat `Damage` and per-mob fields (creeper power/fuse, sheep colour/sheared,
    slime size, villager data, owner/collar/variants), omits empty frame
    `Item`, and restores display item stacks with the server item context;
    display item stacks and block states resolve to live item ids and real
    block state ids; display text opacity decodes as a signed byte; the client
    decodes real-index display metadata and keeps the spawn item/block-state
    names. Tests (all passing, 0 failed):
    `tests/test-entity-metadata-data263.mjs` (194), `tests/test-entity-metadata263.mjs`
    (171), `tests/test-mob-metadata263.mjs` (66), `tests/test-other-metadata263.mjs`
    (67), `tests/test-entity-metadata-client263.mjs` (95),
    `tests/test-entity-metadata-wire263.mjs` (92),
    `tests/test-entity-metadata-server263.mjs` (68),
    `tests/test-entity-metadata-persist263.mjs` (62),
    `tests/test-entity-metadata-consistency263.mjs` (101),
    `tests/test-entity-metadata-render263.mjs` (131),
    `tests/test-entity-metadata-spawn263.mjs` (139) and
    `tests/test-entity-metadata-all-entities263.mjs` (96);
    these 12 tests are the new item-4 sections for `tests/test-263-all.sh`
    (125 sections before them, 137 with them). Approximations: mob effect particles are sent as an empty
    list unless set and the cloud particle uses legacy wire id 15 with real
    colour data because 26.3 particle registry ids are not extracted; the 777
    particle codec needs optional data hooks for particles that carry extra
    data; painting variants travel by variant name on local packets and
    variant holders are not translated through registry names (wolf/cat
    variant textures keep the existing index tables and tropical fish variant
    decode is best-effort); the optional living entity reference takes a UUID
    string on the 777 wire while local packets may use an entity id; the
    optional global position serializer is unused by entity classes and only
    tested through the codec; `PLAY_FIELDS_777` has no spawn-packet tables
    yet (the metadata value codec and `set_entity_data` 0x65 are tabled);
    command-block cart output is metadata but the editor screen still needs a
    server hook; hopper minecart enabled state is not metadata in 26.3; chunk
    entity NBT is written for items, mobs, TNT, frames, paintings, carts,
    boats, displays, clouds and leash knots but not for throwables/arrows, and
    it is not read back on chunk load.

17. **Real 26.3 sounds (item 5).** Every sound trigger now resolves a real 26.3
    `SoundEvents` entry extracted from `external/vanilla263/client.jar`.
    `tools/build-sound-events263.mjs` builds
    `app/data/mc263-sound-events.json` (1,991 events in registry order, 0
    fixed-range, 8,389 sample references across 4,941 ogg files) and the
    runtime data module `app/js/audio/sound-events263-data.js`;
    `app/js/audio/sound263.js` provides `resolveSoundEvent263`,
    `soundCategory263`, `soundRange263`, `blockSoundEvent263`,
    `toggleSoundEvent263`, `redstoneClickEvent263` and `hasSoundEvent263`.
    `app/js/audio/entity-sounds263.js` maps 172 entity entries, variants and
    all 90 legacy mob types to real ambient, idle, hurt, death, step, attack,
    shoot, eat, special and other actions (`entitySound263`).
    `app/js/local/vanilla26/sounds263.js` is the single server emitter:
    `playSound263`, `playEntitySound263` and `playBlockSound263` send
    `named_sound_effect` packets with canonical event name, position, volume,
    pitch, real category, real range and optional `entityId` for movement
    following. `app/js/local/mobs.js` uses it for hurt, death, ambient, idle variants
    (including cat purr/stray, wolf pant/whine/growl, villager work and horse
    breathe/gallop), step, melee and ranged/special sounds on JS and Rust mob
    paths; zombie door attacks and breaks use real named events with entity
    follow. The item-3
    modules (`boats263`, `minecarts263`, `frames-paintings263`, `fishing263`,
    `leash263`, `area-cloud263`, `conduit263`) use the same helper; displays
    stay silent because 26.3 defines no display sound event. `server.js`
    routes block break/place, slab merge, door placement, hand and redstone
    doors/trapdoors/fence gates, pressure plates, weighted plates, tripwire,
    buttons, levers, comparators, dispensers/droppers, note blocks (all 26.3
    instruments, including copper/trumpet and mob-head imitate sounds),
    sponge absorb, fire/lava extinguish, portal trigger/travel,
    weather rain, lightning thunder/impact, water splash/swim, player hurt by
    cause, death, fall, eat/drink/burp, item pickup, XP orb pickup, level-up,
    chest/ender chest open/close, soft container window open/close, crafting
    take, anvil use/break/destroy/land, enchanting table use, furnace/blast
    furnace/smoker/campfire ambient, brewing/stonecutter/smithing/beacon,
    shield block and shield break, thorns, bow/dispenser arrows, arrow hits/pickup,
    splash/lingering potions, pearls, eyes of ender, snowballs, eggs, rockets,
    TNT priming, fishing bobber, buckets/bottles/cauldrons, bone meal, crops,
    hoe, flint & steel and fire charge through the real-event helper. Client
    `sound.js` adds `playSound263` with real range/category attenuation on the
    existing mixer, entity-follow voices, 70 ms prediction/server-echo dedupe,
    real block step/break/place/hit events, real world-action events and real
    record events; status 2/3 and consume audio no longer double-play because
    the server owns those events. LAN transport (`lan-proto.js`,
    `lan-session.js`, `lan-sync.js`, `lan-bridge.js`) validates and forwards
    host sound traffic to guests: `named_sound_effect` packets, explosions,
    jukebox `world_event` 1005 and piston `block_action` events, so remote LAN
    clients hear server-triggered sounds. Appearance/cleanup wiring also covers
    chest-boat and chest-minecart open/close sounds. New tests wired into
    `tests/test-263-all.sh` at lines 407-428 (145 section headers total: 137
    before item 5 plus 8 new tests): `tests/test-sound-data263.mjs` (266),
    `tests/test-entity-sound-map263.mjs` (10,076),
    `tests/test-sound-engine263.mjs` (83), `tests/test-mob-sounds263.mjs`
    (2,102), `tests/test-other-entity-sounds263.mjs` (68),
    `tests/test-world-sounds263.mjs` (950), `tests/test-ui-sounds263.mjs`
    (261) and `tests/test-lan-sounds263.mjs` (195); the existing
    `tests/test-other-entities-sounds263.mjs` now runs 237 checks. These tests
    pass when run directly; the full `tests/test-263-all.sh` suite passed all
    145 sections with `EXIT=0` (`out/test-all-item5.log`).
    Approximations and deferred items: 26.3 has no dedicated generic inventory
    open/close, container window or crafting-table sound, so those use a soft
    `ui.button.click` or `entity.item.pickup` approximation and are documented
    in code; barrel/shulker box/copper chest open/close now emit their real
    26.3 events and use the 27-slot chest window path; player crossbow support
    is minimal (`loading_start`, `loading_end`,
    `shoot` only, no quick-charge/multishot timing); mining-hit sounds remain
    client-local on the neutral 1.8.9 parity lock (no server mining-progress
    packet; real 26.3 block `hit` events are used where a path calls them);
    player footsteps remain client-local; jukebox playback still travels on
    `world_event` 1005 for play/stop while the client resolves the real
    `music_disc.*` event; continuous minecart rolling, rain/water/lava/fire
    ambient layers and some particle-driven loops remain client-driven (server
    emits placement, extinguish, weather, lightning and event cues); displays
    emit no sound; passive mobs with no real 26.3 ambient/attack event emit none
    and mob step falls back to the real block step event; creaking has no real
    hurt event and uses its ambient event; `entity.chicken_picky.step` has no
    registry event and is intentionally not emitted.
    Performance check (fresh seed 42 `frozen_ocean`, render distance 4,
    WebGL 2, 8 ocean summons, headless Chromium SwiftShader, base `7da1bf32`
    plus the item-5 performance fixes, 120-frame phases): create+load 76.7 s
    (was 315.5 s), settle 34.1 s (was 103.5 s); no-summons phase 120 frames in
    2.04 s (median 16.7 ms, p95 16.8 ms, max 66.6 ms, 59.9 fps from median);
    8-summons phase 120 frames in 2.00 s (median 16.7 ms, p95 16.7 ms, max
    33.3 ms, 59.9 fps from median). The fixes stop `storeChunk` queueing every
    still ocean source cell, make the paged world cache persist and reuse
    unchanged sections, treat loaded null sections as empty, and keep new 26.3
    mobs on their JS tick path via `SUPPORTED_MOB_TYPES`. A separate Rust-path
    check (`out/perf/result-rust-check.json`, 8 supported ocean mobs) completed
    120 frames in 1.98 s without summons and 2.11 s with summons, median
    16.7 ms both. The fresh ocean spawn now reaches playable frame time in
    this headless benchmark; real-browser GPU timing was not measured here.

18. **Real 26.3 tags (item 6).** `tools/build-tags263.mjs` extracts the real
    26.3 tag sets from `external/vanilla263/client.jar` (when the jar is absent,
    as in CI, `--check` validates the checked-in data and skips the jar
    comparison) and writes `app/data/mc263-tags.json` (643 tags: block 300, item
    236, entity_type 49, enchantment 22, damage_type 36; raw + resolved,
    0 unresolved refs, 0 unknown values), `app/data/mc263-enchantments.json`
    (43 enchantments), `app/data/mc263-damage-types.json` (51 damage types) and
    the generated runtime table `app/js/local/vanilla26/tags263-data.js`.
    `app/js/local/vanilla26/tags263.js` is the pure tag/data-component lookup
    (`tag263`, `tagSet263`, `hasTag263`, `tagsOf263`, fuel/food helpers,
    `enchantments263`, `damageOrder263`, `toolRuleFor263`). Item 6 adds the
    pure rule modules beside the legacy 1.8 paths (gated so legacy worlds keep
    the old behaviour): `mining263.js` (4 `mineable/*` block tags, tool-component
    rules, tier gating and `requiresCorrectToolForDrops` handling wired into the
    server `onDig` drop gate and block-break info, and into the client tool
    speed/harvest for native 26.3 chunks); `damage263.js` (51 damage types and
    tag rules wired into `damage()`); `enchant263.js` (table offers, anvil
    combine/repair wired into the enchanting table and anvil; `smelts_loot`
    wired into mob loot; fishing treasure enchants use the real
    `on_random_loot` pool and real numeric ids); `item-tags263.js` (`cooking_fuel` fuel, `food`, breed,
    repair and tool item tags wired into furnace fuel, `eat()`, mob breeding and
    the furnace minecart `furnace_minecart_fuel` tag; plant/seed, tempt, egg,
    trimmable armor, bundles, beacon payment and `smelts_to_glass` tag helpers
    are tested but not yet wired into gameplay); `entity-tags263.js` (49 entity_type tags wired into melee Smite/Bane,
    loot `etype_tag` and damage rules). `app/js/local/vanilla26/loot263.js`
    evaluates `etype_tag` and `damage_tag` with the real tags (including the
    6-member `skeletons` tag); `app/js/local/mobs.js` fills the loot context
    attacker/damage-source slots and `mainhand_smelts` from the `smelts_loot`
    enchantment tag; client `ENCH_NAMES`/`LANG_ALIAS` cover the 18 new
    enchantment ids 70..87 and `enchantment.minecraft.*` locale keys.
    Tests wired into `tests/test-263-all.sh`: `tests/test-tags-data263.mjs`
    (167), `tests/test-mining-tags263.mjs` (154),
    `tests/test-damage-tags263.mjs` (132), `tests/test-enchant-tags263.mjs`
    (83), `tests/test-item-tags263.mjs` (63),
    `tests/test-entity-tags263.mjs` (60), `tests/test-mobs-tags263.mjs` (101),
    `tests/test-loot-tags263.mjs` (111), `tests/test-tags-server263.mjs`
    (122), `tests/test-client-tags263.mjs` (459) and
    `tests/test-minecart-tags263.mjs` (20).
    Approximations and deferred items: tag registry numeric ids are not stored
    (resource-name tags only, since the client jar has no numeric tag registry
    report); 18 post-1.8 enchantments use stable local numeric ids 70..87 while
    the classic 25 keep legacy 1.8 ids (`SPECTRAL_ENCH_ID` stays 200); 26.3
    ships `cooking_fuel` as an item component (347 items) rather than a fuel
    item tag, so fuel is read from the item component/provider data; the brief
    names `bee`, `not_scary_for_piglins` and `warden_enemy` are not 26.3 entity
    tags (`beehive_inhabitors` covers bee, `not_scary_for_pufferfish` is the
    real pufferfish tag, and there is no `warden_enemy` tag);
    villager trade offers and mob spawn equipment still use the legacy lists
    (`tradeable`, `double_trade_price`, `on_traded_equipment` and
    `on_mob_spawn_equipment` are available as tested helpers only);
    `requiresCorrectToolForDrops` is a per-block property, not a tag, so rich
    rows derive it from the `needs_*_tool` tags plus a verified hand-free list;
    blast furnace/smoker 26.3 fuel uses `fastBurnTime` in 26.3 worlds while
    legacy worlds keep the old burn ticks; the furnace minecart keeps
    3600 ticks for coal/charcoal; the Rust loot twin `rustcore/src/loot.rs` was
    not changed (the JS path is authoritative for tags and the existing parity
    cases are unchanged); client tool speed for native 26.3 chunks was not
    checked in a real browser.
18. Legacy item names (item 7). All 475 legacy rows in `app/data/items.json`
    now carry `name263` and the official 26.3 `displayName`; all 316 variation
    labels use the real 26.3 lang names (80 row names and 119 variation names
    changed from 1.8 names). 78 rows had 1.8-only names; the rest already had
    real 26.3 names. `tools/enrich-legacy-items263.mjs` regenerates the data
    (idempotent, `--check` clean) from `mc263-items.json` and the shipped
    `en_us` lang. `app/js/world/ids263.js` meta variants were corrected (logs
    meta 4/5, wet sponge, short_grass/tall_grass/fern, anvil damage 1/2,
    mossy cobblestone wall, charcoal) and `itemName263()` prefers the row
    `name263`; `app/js/game/itemnames.js` uses real `item.minecraft.*` keys for
    spawn eggs and music discs. Seven rows have no exact 26.3 item and map to
    the closest real item: `spawn_egg` -> `pig_spawn_egg` (real eggs still map
    per mob), `double_purpur_slab` -> `purpur_slab`, `end_gateway` ->
    `end_stone_bricks`, `frosted_ice` -> `ice`, `kelp_plant` -> `kelp`,
    `tall_seagrass` -> `seagrass`, `double_prismarine_slab` ->
    `prismarine_slab`. `tools/check-registry263.mjs` checks every row and
    variation (`--strict` 0 gaps). Test: `tests/test-legacy-item-names263.mjs`
    (126 checks).
19. Legacy block opacity (item 7). All 341 legacy rows (ids 0..342) in
    `app/data/blocks.json` now carry `opacity` from the real 26.3
    `lightBlock` (`mc263-render.json` values[state][1]) of the mapped 26.3 state
    (`blocktable263.blockStateFor(id, meta)` -> `stateWith263`); 3 rows keep 16
    per-meta values in `opacityMeta` (piston 33 and sticky_piston 29: 15 for
    `extended=false`, 0 for `extended=true`; snow_layer 78: 0 except
    `layers=8` -> 15). The legacy lighting path uses `opacity`/`opacityMeta`:
    `world.js opacity()`, `chunkio.js` FLT/FLT_STATE/FLT_RAW_STATE, `anvil.js`
    computeLights/filter callback and `codec-wasm263.js`; `filterLight` is
    unchanged for 1.8 compatibility and remains the fallback for rows without
    `opacity` (mod blocks, uninitialized tables); native 26.3 chunks keep
    `lightOpacity263`. Meta-0 row opacity histogram: 0 x 154, 1 x 54, 15 x 133.
    Anchors: stone 15, glass 0, water/ice 1, leaves/web 1, snow 15, snow_layer
    meta 0 = 0, torch 0, bedrock 15. `tools/enrich-legacy-blocks263.mjs` writes
    the field. Test: `tests/test-legacy-opacity263.mjs` (30 checks).
20. Empty multipart blockstates (item 7). The 64 states are 32 `*_wall` blocks
    x 2 waterlogged values with `up=false` and all four sides `none` (for
    example cobblestone_wall 11729/11732). Verified against the real 26.3 jar
    blockstates and `mc263-shapes.json`: no multipart part matches those states
    (the post is gated on `up=true`), and their jar shapes are empty. Vanilla
    `WallBlock.shouldHavePost` (26.3 source) returns true when all four sides
    are NONE, so real worlds never keep that state. The fallback uses each
    wall's own real `*_wall_post` part from the same blockstate and the real
    collision/selection boxes of its canonical `up=true` state: implemented in
    `blockstates263.js` (`matchingParts263`, `wallPostState263`),
    `shapes263.js` (`collisionBoxes263`, `selectionBoxes263`),
    `ModelStore.bakeMultipart`/`bakeMultipartMerged` (used by the JS mesher,
    WASM mesher and engine bridge) and `mesh-service.js` (passes the state
    table to the worker). All 35,723 states now resolve a real model; exactly
    the 64 states change. Test: `tests/test-wall-fallback263.mjs` (36,519
    checks).
21. Stale blockstate files (item 7). `item_frame.json` and
    `glow_item_frame.json` removed from `app/assets/minecraft/blockstates` and
    `tests/fixtures/assets263/blockstates` (item_frame and glow_item_frame are
    entities in 26.3, not blocks; the jar has 1,288 files, our pack now ships
    the 1,286 block blockstates). Their keys were removed from
    `app/assets/bundles/models.json`, `app/assets/asset-manifest.json` blockstate
    count and models hash were updated, and `tools/import-assets263.mjs` now
    drops blockstates with no 26.3 block. Tests updated:
    `test-blockstates263.mjs` (158,436 checks), `test-visual263.mjs` (0 empty
    multipart, 0 missing), `test-assets263.mjs` (70 checks).
22. Decorated pot sherds and faces (item 7). Checked real 26.3 data: the jar
    has 23 pottery sherds (item ids 1598..1620) and no
    `wayfinder_pottery_sherd`; all 23 were already live rows, creative items,
    assets and lang, so no 24th sherd was invented. The missing parts were the
    pot's four faces and wiring: new `app/js/lib/potDecorations263.js` (pattern
    map, `PotDecorations` parsing/encoding, real 26.3 recipe slots) and
    `app/js/render/decorated-pot263.js` (real `DecoratedPotRenderer` body and
    four 14x16 pattern side quads). `app/js/game/crafting.js` now matches the
    real 26.3 `DecoratedPotRecipe` (3x3 grid, 4 ingredients in a cross: back
    (1,0), left (0,1), right (2,1), front (1,2); a 2x2 grid no longer makes a
    pot, 2x2 bricks stay the bricks block) and returns the pot carrying all
    four `PotDecorations` faces; `recipe-book.js` shows the 3x3 cross.
    `app/js/local/server.js` stores the faces on placement (player-facing
    facing and waterlogged state), syncs them with `tile_entity_data` action 4
    (`sherds` block-entity tag), replays them per chunk/join/dimension change,
    saves/loads them in world, dimension and chunk state, and keeps them on
    the break drop via `copy_components pot_decorations`.
    `app/js/render/tile-renderer.js` detects native 26.3 `decorated_pot`
    states (rich row 1348) and draws the real body plus the four pattern
    textures with facing rotation; `app/js/render/item-renderer.js` uses the
    pot model with its faces for the item icon. `tests/test-full263-gameplay.mjs`
    now uses the real 3x3 cross; new `tests/test-decorated-pot263.mjs` (90
    checks). Approximations: the item payload is `BlockEntityTag.PotDecorations`
    in the legacy stack NBT (saved 26.3 item components carry it under
    `minecraft:custom_data`, not a real `pot_decorations` component); wobble
    animation, item insertion/removal clicks, comparator output, brushing and
    the 6 archaeology loot tables are not wired; the renderer was not checked
    in a real browser.

## Remaining gaps and sizes

### Blocks and items
- **Legacy inline item defaults (S).** 475 legacy rows have no `defaults`.
  Runtime lookup works. File: `app/data/items.json`.
- **Decorated pot approximations (S).** The 4 pot faces, 3x3 cross recipe,
  placement, sync, save/load, break drop and client body/pattern rendering are
  wired for all 23 real 26.3 sherds (26.3 has no `wayfinder_pottery_sherd`).
  Wobble animation, item insertion/removal clicks, comparator output, brushing
  and the 6 archaeology loot tables are not wired; legacy stack NBT carries
  the faces in `BlockEntityTag.PotDecorations` (saved 26.3 components use
  `minecraft:custom_data`). File: `app/js/lib/potDecorations263.js`,
  `app/js/render/decorated-pot263.js`, `app/js/game/crafting.js`,
  `app/js/local/server.js`, `app/js/render/tile-renderer.js`.
- **In-repo rebuild (S-M).** `tools/build-live-blocks263.mjs` and
  `build-live-items263.mjs` read the absent `external/vanilla263/jar`.
  The repo has block tags in fixtures and lang in `app/assets`; block loot
  tables are baked only. File: `tools/build-live-blocks263.mjs:14-26`.

### Recipes and loot
- **Recipe tag rebuild (S).** 21 item tags are pre-expanded in recipe ids; the
  fixture has only 1 item tag. File: `tools/build-data263.mjs`.
- **Entity loot tables (L).** 40 of 109 fixture tables missing; 37 belong to
  missing mobs. Files: `rustcore/src/loot_tables.rs`,
  `app/js/local/vanilla26/loot-data263.js`.
- **8 unmapped loot item names (S).** `copper_ingot`,
  `music_disc_lava_chicken`, `music_disc_tears`, `ochre_froglight`,
  `pearlescent_froglight`, `shulker_shell`,
  `tide_armor_trim_smithing_template`, `verdant_froglight`.
  File: `app/data/mc263-loot.json` `unmapped`.

### Mobs and sounds
- **39 missing mobs (XL).** allay, armadillo, axolotl, bee, bogged, breeze,
  camel, camel_husk, cat, copper_golem, creaking, elder_guardian, fox, frog,
  happy_ghast, glow_squid, goat, hoglin, illusioner, mule, nautilus, panda,
  parched, piglin, piglin_brute, pillager, ravager, skeleton_horse, sniffer,
  strider, sulfur_cube, tadpole, trader_llama, wandering_trader, warden,
  wither_skeleton, zoglin, zombie_nautilus, zombie_villager. Each needs AI,
  model and loot. Files: `app/js/local/vanilla26/entities-live263.js`,
  `app/js/local/mobs.js`, `app/js/render/entity-renderer.js`.
- **Other entity approximations (S-M).** Item 3 covers boats/chest boats,
  minecarts, item/glow frames, display entities, the fishing bobber with
  real 26.3 fishing tables, leash knots, area effect clouds, all 51 painting
  variants and the conduit. Remaining approximations are listed in item 15
  above: legacy-style boat/minecart physics with 26.3 hitboxes and legacy
  rail Y, static boat paddle animation, approximate fishing enchant rolls
  and simplified server fishing tick, simplified leash spring/multi-leash
  and hand-click knot, legacy wire particle ids for clouds/conduits, an
  approximate client text-display fallback, spawner cart pig default and no
  command-cart edit hook, and chunk entity NBT not read back on chunk load.
- **Named spawn eggs (M).** 88 named egg items do nothing; server accepts
  only id 383 with damage. File: `app/js/local/server.js:12062-12070`,
  `app/js/game/interaction.js:652`.
- **Entity metadata approximations (S).** Item 4 uses real 26.3 indices and
  all 44 serializers for the covered entity classes. Remaining approximations
  are listed in item 16: empty mob effect particle lists, legacy cloud
  particle id 15, painting variants by name and untranslated variant holder
  ids, optional entity reference wire UUID only, command-cart screen hook and
  no spawn-packet tables in `PLAY_FIELDS_777`, hopper enabled state not
  metadata, throwable/arrow chunk NBT not emitted, and chunk entity NBT not
  read back on chunk load. Files: `app/js/world/entityMetadata263.js`,
  `app/js/game/entity-metadata-777.js`, `app/js/local/vanilla26/mob-meta263.js`,
  `other-meta263.js`, `app/js/protocol/play-codec-777.js`.
- **Sound approximations and remaining loops (S-M).** Item 5 wires real
  26.3 events for mobs (including idle variants, zombie doors and real attack
  sounds), other entities, world/redstone/doors/chests/containers, player,
  items, UI actions, chest boats/minecarts, shield blocking and LAN forwarding
  (named sounds, explosions, jukebox events and piston actions). Remaining
  approximations are listed in item 17 above: generic inventory/container/
  crafting-table sounds are soft `ui.button.click` / `entity.item.pickup`;
  player crossbow is minimal; mining hit remains client-local on the neutral parity
  lock; player steps are client-local; jukebox uses `world_event` 1005
  play/stop with real disc events on the client; continuous minecart/water/
  lava/fire and weather loops are partly client-driven; displays are silent;
  passive mobs without real ambient/attack events emit none; creaking has no
  real hurt event and uses its ambient event. Files:
  `app/js/local/server.js`, `app/js/local/mobs.js`,
  `app/js/local/vanilla26/sounds263.js`, `app/js/audio/sound.js`.
- **Ocean-spawn performance (fixed).** The item-5 performance patch fixes the
  fresh seed-42 RD4 `frozen_ocean` benchmark: create+load 76.7 s, settle
  34.1 s, and both no-summons and 8-summons phases complete 120 frames at
  59.9 fps median (median 16.7 ms) in headless Chromium SwiftShader. Root
  causes fixed: `storeChunk` queueing every still ocean source cell, the paged
  world cache not persisting across ticks, loaded-null section lookups
  falling back per block, and new 26.3 mobs entering the Rust path outside
  `SUPPORTED_MOB_TYPES`. Files: `app/js/local/server.js`,
  `app/js/local/vanilla26/entity-wasm263.js`, `app/js/local/mobs.js`,
  `out/perf/ocean-bench.mjs`.

### Tags and worldgen
- **Tag approximations (S).** Item 6 extracts all 643 real 26.3 tags by
  resource name (block 300, item 236, entity_type 49, enchantment 22,
  damage_type 36), 43 enchantments and 51 damage types; tag registry numeric
  ids are not stored. 18 post-1.8 enchantments use local numeric ids 70..87
  (classic 25 keep legacy 1.8 ids). Fuel is the `cooking_fuel` item component
  (347 items), not an item tag; `requiresCorrectToolForDrops` is a per-block
  property derived for rich rows from `needs_*_tool` plus a hand-free list;
  Rust loot-tag parity (the Rust twin `rustcore/src/loot.rs` still hardcodes
  `etype_tag skeletons` and the 3 damage-tag bits) remains open; client tool
  speed was not checked in a real browser; the
  brief names `bee`, `not_scary_for_piglins` and `warden_enemy` are not real
  26.3 entity tags. Files: `tools/build-tags263.mjs`,
  `app/data/mc263-tags.json`, `app/js/local/vanilla26/mining263.js`,
  `rustcore/src/loot.rs`.
- **Structure template approximations (M).** Templates are shipped and
  painted, but jigsaw assembly is not bit-exact vanilla; terrain fitting is
  thin (2-3 block beard, tuff shell for trial chambers); template block
  entities, chest loot and mobs are not placed; mansion, ocean ruin and end
  city layouts are simplified. File: `app/js/local/vanilla26/templates-pass263.js`.
- **Template/fossil features are JS-only (S).** `desert_well`,
  `fossil_lower`, `fossil_upper` and the `sulfur_spring` template part now
  write real templates in `features-gap-g3-263.js` /
  `features-gap-g4-263.js`; the Rust feature table keeps those 16 placed
  features on the JS fallback. File: `tools/build-feature-tables.mjs`.
## Checks run

- `node tests/test-legacy-mapping263.mjs`: 4,322 passed, 0 failed.
- `node tests/test-ids263.mjs`: 55 passed, 0 failed.
- `node tests/test-blockstates263.mjs`: 158,436 passed, 0 failed.
- `node tests/test-legacy-drops263.mjs`: 38,723 passed, 0 failed.
- `node tests/test-legacy-harvest263.mjs`: 38,066 checks passed (341 legacy rows, 5,456 variant pairs, 18,560 gating cases).
- `node tests/test-legacy-drops-copy263.mjs`: 391 passed, 0 failed.
- `node tests/test-loot-engine263.mjs`: 141 checks passed.
- `node tools/build-docs.mjs --check`: all doc pages in sync.
- `bash tests/test-263-all.sh`: item 2 full run passed 107 sections; the 18 item-3 sections are wired (125 sections total; item-3 full-suite log `out/test-all.log`).
- `node tests/test-boats263.mjs`: 441 passed, 0 failed.
- `node tests/test-minecarts263.mjs`: 210 passed, 0 failed.
- `node tests/test-frames-paintings263.mjs`: 134 passed, 0 failed; `node tools/build-paintings263.mjs --check`: 51 variants in sync.
- `node tests/test-fishing263.mjs`: 658 passed, 0 failed; `tests/fixtures/263-data/data/minecraft/loot_table/gameplay/fishing.json`, `fishing/fish.json`, `fishing/junk.json` and `fishing/treasure.json` carry the real 26.3 tables.
- `node tests/test-leash263.mjs`: 79 passed, 0 failed.
- `node tests/test-area-cloud263.mjs`: 136 passed, 0 failed.
- `node tests/test-displays263.mjs`: 111 passed, 0 failed.
- `node tests/test-conduit263.mjs`: 92 passed, 0 failed.
- `node tests/test-other-entities263.mjs`: 107 passed, 0 failed (umbrella data audit: 38 item-3 entity types, 22 boats, 7 carts, 2 frames, 3 displays, 51 painting variants, 4 fishing tables, conduit 42/16/96 rules).
- `node tests/test-other-entities263-server.mjs`: 116 passed, 0 failed (real `LocalServer` end-to-end, packets, saves, dimension swap, chunk NBT).
- `node tests/test-other-entities-client263.mjs`: 333 passed, 0 failed.
- `node tests/test-other-entities-render263.mjs`: 116 passed, 0 failed.
- `node tests/test-other-entities-interact263.mjs`: 265 passed, 0 failed.
- `node tests/test-other-entities-client-wiring263.mjs`: 172 passed, 0 failed.
- `node tests/test-other-entities-sounds263.mjs`: 237 checks, 0 failed.
- `node tests/test-other-entities-rideui263.mjs`: 47 passed, 0 failed.
- `node tests/test-other-entities-render-assets263.mjs`: 66 passed, 0 failed.
- `node tests/test-lingering-cloud.mjs`: 45 ok, 0 failed (wired as the 18th item-3 section).
- `node tools/build-docs.mjs --check`: exit 0 after the item-3 docs HTML rebuild.
- `node tools/build-share.mjs`: exit 0; `dist/play.html` boots to the main menu in headless Chromium with no page errors.
- `node tests/test-brewing-effects263.mjs`: 53 checks, 0 failed.
- `node tools/build-entity-metadata263.mjs --check`: OK (161 entities, 187 classes, 44 serializers).
- `node tests/test-entity-metadata-data263.mjs`: 194 passed, 0 failed.
- `node tests/test-entity-metadata263.mjs`: 171 passed, 0 failed (44 serializers, lookups, validation, 777 round trips).
- `node tests/test-mob-metadata263.mjs`: 66 passed, 0 failed (all 90 legacy mob type mappings spawn with valid real metadata, diffs and save/load; includes villager profession registry ids and the `wandering_trader` index 18 / `zombie_villager` index 19 fixes).
- `node tests/test-other-metadata263.mjs`: 67 passed, 0 failed (items, frames, paintings, displays, boats, carts, bobber, cloud, armor stand).
- `node tests/test-entity-metadata-client263.mjs`: 95 passed, 0 failed.
- `node tests/test-entity-metadata-wire263.mjs`: 92 passed, 0 failed (44-serializer frames, `set_entity_data` 0x65, legacy decoder unchanged).
- `node tests/test-entity-metadata-server263.mjs`: 68 passed, 0 failed (real `LocalServer` path: all 90 legacy mob mappings, state changes, items, projectiles, TNT, armor stands, frames, painting, displays, boats, carts, bobber, cloud, leash knot, save round trips, chunk NBT, conduit block-state sync).
- `node tests/test-entity-metadata-persist263.mjs`: 62 passed, 0 failed (mob save/load, dimension save/load and chunk NBT round trips, including villager profession registry ids).
- `node tests/test-entity-metadata-consistency263.mjs`: 101 passed, 0 failed (all 161 entity names, 90 legacy mob type mappings, snapshots for every covered entity type, 777 round trips).
- `node tests/test-entity-metadata-render263.mjs`: 131 passed, 0 failed (renderer state/geometry for flags, poses, baby, sheep wool, slime size, creeper swell, enderman carried block, villager overlay, frames, painting, displays, boat paddles, cart display, cloud disc, armor stand poses).
- `node tests/test-entity-metadata-all-entities263.mjs`: 96 passed, 0 failed (161 entity names, 90 legacy mob mappings, client name fallbacks, static legacy-index audit, 44-serializer round trips, `set_entity_data` 0x65).
- `node tests/test-entity-metadata-spawn263.mjs`: 139 passed, 0 failed (126 spawn packets across 124 entity types; all 90 legacy mob mappings, the player table, items, XP orbs, projectiles, TNT, falling blocks, armor stands, frames, painting, displays, boats, carts, bobber, cloud and leash knot have a resolvable 26.3 name and a full validated real-index metadata map; includes the `wandering_trader` index 18 and `zombie_villager` index 19 fixes).
- `bash tests/test-263-all.sh`: 145 section headers (137 before item 5 plus the 8 new item-5 tests at lines 407-428); all 145 sections passed with `EXIT=0` (`out/test-all-item5.log`).
- `node tests/test-sound-data263.mjs`: 266 checks, 0 failed (real 26.3 event table, categories, ranges, aliases, sample references).
- `node tests/test-entity-sound-map263.mjs`: 10,076 checks, 0 failed (172 entity entries, 90 legacy mob mappings, all actions/variants resolve to real 26.3 events).
- `node tests/test-sound-engine263.mjs`: 83 checks, 0 failed (real range/category playback, entity follow, dedupe, world/block events, jukebox, client wiring).
- `node tests/test-mob-sounds263.mjs`: 2,102 passed, 0 failed (all 90 legacy mob types hurt/death/ambient/idle variants/step/attack and Rust event map).
- `node tests/test-other-entity-sounds263.mjs`: 68 passed, 0 failed (boats, chest boats, minecarts, chest minecarts, frames/paintings, fishing, leash, area cloud, conduit real events).
- `node tests/test-world-sounds263.mjs`: 950 passed, 0 failed (server rule-path world/block/redstone/doors/containers/player/item sounds checked against the real table).
- `node tests/test-ui-sounds263.mjs`: 261 checks, 0 failed (UI/touch/inventory/crafting/container/note block/jukebox/ambient loops and prediction sounds).
- `node tests/test-lan-sounds263.mjs`: 195 checks, 0 failed (validated LAN sound message, host forwarding of named/explosion/world_event/block_action sounds, guest dispatch, no echo).
- `node tests/test-other-entities-sounds263.mjs` (existing): 237 checks, 0 failed.
- `node tools/build-sound-events263.mjs --check`: OK (1,991 events in sync).
- Ocean-spawn benchmarks `out/perf/ocean-bench.mjs --rd=4 --api=webgl2 --summons=8 --json=out/perf/result-item5-final.json` (headless Chromium SwiftShader): create+load 76.7 s, settle 34.1 s, no-summons 120 frames / 2.04 s median 16.7 ms (59.9 fps), 8-summons 120 frames / 2.00 s median 16.7 ms (59.9 fps); Rust-path check `out/perf/result-rust-check.json` 120 frames / 1.98 s and 2.11 s, median 16.7 ms both. Playable in this headless benchmark; see item 17.
- Item 6 gates wired into `tests/test-263-all.sh`: `node tests/test-tags-data263.mjs` (167), `test-mining-tags263.mjs` (154), `test-damage-tags263.mjs` (132), `test-enchant-tags263.mjs` (83), `test-item-tags263.mjs` (63), `test-entity-tags263.mjs` (60), `test-mobs-tags263.mjs` (101), `test-loot-tags263.mjs` (111), `test-tags-server263.mjs` (122), `test-client-tags263.mjs` (459), `test-minecart-tags263.mjs` (20); run `bash tests/test-263-all.sh` for the full gate.
- Item 7 gates wired into `tests/test-263-all.sh`: `node tests/test-legacy-item-names263.mjs` (126), `test-legacy-opacity263.mjs` (30), `test-wall-fallback263.mjs` (36,519), `test-decorated-pot263.mjs` (90); `bash tests/test-263-all.sh` full run PASS (full log `out/test-all-item7.log`).
- `node tests/test-visual263.mjs`: 7 passed, 0 failed (0 empty multipart, 0 missing models/textures, 2,599 models / 1,288 textures, 1,286 blockstates).
- `node tests/test-shapes263.mjs`: 64,166 passed, 0 failed. `node tests/test-mesher263.mjs`: 30 passed, 0 failed (2,629,584 oracle vertices unchanged). `node tests/test-mesh-wasm263.mjs`: 64 passed, 0 failed. `node tests/test-render263.mjs`: 178,663 passed, 0 failed. `node tests/test-assets263.mjs`: 70 passed, 0 failed.
- `node tests/test-registry-consistency263.mjs`: 31 passed, 0 failed; `node tools/check-registry263.mjs --strict`: 0 errors, 0 legacy name gaps (475 rows, 316 variations all with real 26.3 names).
- `node tests/test-full263-gameplay.mjs`: 39 passed, 0 failed (decorated pot recipe uses the real 3x3 cross). `node tests/test-full263-registry.mjs`: 51 passed, 0 failed. `node tests/test-loot-engine263.mjs`: 141 checks passed. `node tests/test-loot-tags263.mjs`: 111 passed, 0 failed. `node tests/test-legacy-drops263.mjs`: 38,723 passed, 0 failed. `node tests/test-legacy-harvest263.mjs`: 38,066 checks passed. `node tests/test-parity-blockentities.mjs`: 30 passed, 0 failed.
