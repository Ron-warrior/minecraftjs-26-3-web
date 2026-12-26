# 26.3 feature content gap: skipped placed features

Updated 2026-12-25 (tree at main `7d965f37`, with items 14 and 15 complete). The old table compiler
(`tools/build-feature-tables.mjs`) knew only the feature types that the
JavaScript `makeImpl` switch could run. It compiled every other placed entry
to a no-op node (`K_F_NOOP`). That skipped 64 placed entries: 44 registry
entries and 20 inline children (entries that are defined inside another
feature's config instead of a placed-feature JSON file).

All 64 entries are now compiled and wired. The Rust path (`features26_chunk`)
runs them through the JSON feature evaluator in `rustcore/src/features_gap.rs`
and `rustcore/src/features_gap_g1.rs` .. `features_gap_g4.rs`. The JavaScript
path in `app/js/local/vanilla26/features-gap*.js` is the fallback. The table
now has 373 placed entries (273 placed-feature JSON files plus 100 inline
children): Rust supports all 373 placed entries, including all 16 template/fossil
entries (0 JS-only placed entries); all 373 placed entries run in the Rust kernel (`features_tpl.rs`)
on the exact JS-equivalent algorithm, with the JS exact path as fallback. The 1,511 structure templates, 245 pools, 40 processor lists, 52
structure JSON and 21 structure-set JSON files are shipped under
`app/assets/minecraft/` and compiled to
`app/assets/minecraft/structure-templates.bin`.

## Why each entry was skipped before

Every entry below had a feature type that was missing from the JavaScript
`makeImpl` switch, so the compiler wrote `K_F_NOOP`. The "now" column says
what the entry does after this change.

All 64 entries now run in Rust. The template-backed entries place real 26.3
`.nbt` templates in Rust (`features_tpl.rs`) and on the JS fallback with exact
26.3 `TemplateFeature`/`FossilFeature` algorithms; all 373 placed entries are
supported in the table.

| # | Placed feature | Feature type | Owner (inline entries) | Was skipped because | Now |
|---:|---|---|---|---|---|
| 3 | `minecraft:bamboo` | `minecraft:bamboo` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 4 | `minecraft:bamboo_in_structure` | `minecraft:bamboo` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 5 | `minecraft:bamboo_light` | `minecraft:bamboo` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 7 | `minecraft:basalt_blobs` | `minecraft:netherrack_replace_blobs` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 8 | `minecraft:basalt_pillar` | `minecraft:overlay` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 15 | `minecraft:blackstone_blobs` | `minecraft:netherrack_replace_blobs` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 16 | `minecraft:blue_ice` | `minecraft:blue_ice` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 26 | `minecraft:chorus_plant` | `minecraft:chorus_plant` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 29 | `minecraft:crimson_fungi` | `minecraft:huge_fungus` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 33 | `minecraft:delta` | `minecraft:delta_feature` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 34 | `minecraft:desert_well` | `minecraft:overlay` | | no JS/Rust feature type | works in Rust and JS: exact `TemplateFeature` with real `desert_well/*` NBT templates |
| 39 | `minecraft:dripstone_cluster` | `minecraft:speleothem_cluster` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 40 | `minecraft:end_gateway_return` | `minecraft:end_gateway` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 41 | `minecraft:end_island_decorated` | `minecraft:end_island` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 42 | `minecraft:end_platform` | `minecraft:end_platform` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 43 | `minecraft:end_spike` | `minecraft:end_spike` | | no JS/Rust feature type | no-op: the config has `spikes: []`, so no spikes are placed |
| 66 | `minecraft:forest_rock` | `minecraft:block_blob` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 67 | `minecraft:fossil_lower` | `minecraft:fossil` | | no JS/Rust feature type | works in Rust and JS: exact `FossilFeature` with real `fossil/*` templates and fossil/overlay processors |
| 68 | `minecraft:fossil_upper` | `minecraft:fossil` | | no JS/Rust feature type | works in Rust and JS: exact `FossilFeature` with real `fossil/*` templates and fossil/overlay processors |
| 69 | `minecraft:freeze_top_layer` | `minecraft:freeze_top_layer` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 71 | `minecraft:glowstone` | `minecraft:random_neighbor_spread` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 72 | `minecraft:glowstone_extra` | `minecraft:random_neighbor_spread` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 75 | `minecraft:ice_spike` | `minecraft:spike` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 76 | `minecraft:iceberg_blue` | `minecraft:iceberg` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 77 | `minecraft:iceberg_packed` | `minecraft:iceberg` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 85 | `minecraft:large_dripstone` | `minecraft:large_dripstone` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 104 | `minecraft:ore_ancient_debris_large` | `minecraft:scattered_ore` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 113 | `minecraft:ore_debris_small` | `minecraft:scattered_ore` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 191 | `minecraft:pile_hay` | `minecraft:block_pile` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 192 | `minecraft:pile_ice` | `minecraft:block_pile` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 193 | `minecraft:pile_melon` | `minecraft:block_pile` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 194 | `minecraft:pile_pumpkin` | `minecraft:block_pile` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 195 | `minecraft:pile_snow` | `minecraft:block_pile` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 207 | `minecraft:rooted_azalea_tree` | `minecraft:root_system` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 208 | `minecraft:rooted_sulfur_spring` | `minecraft:root_system` | | no JS/Rust feature type | root system works; Rust and JS place the real `spring/sulfur_spring_*` templates with exact `TemplateFeature` behaviour |
| 235 | `minecraft:sulfur_spike_cluster` | `minecraft:speleothem_cluster` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 264 | `minecraft:void_start_platform` | `minecraft:void_start_platform` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 267 | `minecraft:warped_fungi` | `minecraft:huge_fungus` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 268 | `minecraft:weeping_vines` | `minecraft:overlay` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 280 | inline child #280 | `minecraft:stepped_column_cluster` | `minecraft:large_basalt_columns` | no JS/Rust feature type | works (Rust, JS fallback) |
| 281 | inline child #281 | `minecraft:stepped_column_cluster` | `minecraft:large_basalt_columns` | no JS/Rust feature type | works (Rust, JS fallback) |
| 287 | inline child #287 | `minecraft:speleothem` | `minecraft:pointed_dripstone` | no JS/Rust feature type | works (Rust, JS fallback) |
| 288 | inline child #288 | `minecraft:speleothem` | `minecraft:pointed_dripstone` | no JS/Rust feature type | works (Rust, JS fallback) |
| 289 | inline child #289 | `minecraft:sculk_patch` | `minecraft:sculk_patch_ancient_city` | no JS/Rust feature type | works (Rust, JS fallback) |
| 290 | inline child #290 | `minecraft:overlay` | `minecraft:sculk_patch_ancient_city` | no JS/Rust feature type | works (Rust, JS fallback) |
| 294 | inline child #294 | `minecraft:stepped_column_cluster` | `minecraft:small_basalt_columns` | no JS/Rust feature type | works (Rust, JS fallback) |
| 295 | inline child #295 | `minecraft:stepped_column_cluster` | `minecraft:small_basalt_columns` | no JS/Rust feature type | works (Rust, JS fallback) |
| 298 | inline child #298 | `minecraft:speleothem` | `minecraft:sulfur_spike` | no JS/Rust feature type | works (Rust, JS fallback) |
| 299 | inline child #299 | `minecraft:speleothem` | `minecraft:sulfur_spike` | no JS/Rust feature type | works (Rust, JS fallback) |
| 302 | inline child #302 | `minecraft:coral_tree` | `minecraft:warm_ocean_vegetation` | no JS/Rust feature type | works (Rust, JS fallback) |
| 303 | inline child #303 | `minecraft:coral_claw` | `minecraft:warm_ocean_vegetation` | no JS/Rust feature type | works (Rust, JS fallback) |
| 304 | inline child #304 | `minecraft:overlay` | `minecraft:warm_ocean_vegetation` | no JS/Rust feature type | works (Rust, JS fallback) |
| 305 | inline child #305 | `minecraft:coral_tree` | `minecraft:warm_ocean_vegetation` | no JS/Rust feature type | works (Rust, JS fallback) |
| 306 | inline child #306 | `minecraft:coral_claw` | `minecraft:warm_ocean_vegetation` | no JS/Rust feature type | works (Rust, JS fallback) |
| 307 | inline child #307 | `minecraft:overlay` | `minecraft:warm_ocean_vegetation` | no JS/Rust feature type | works (Rust, JS fallback) |
| 308 | inline child #308 | `minecraft:coral_tree` | `minecraft:warm_ocean_vegetation` | no JS/Rust feature type | works (Rust, JS fallback) |
| 309 | inline child #309 | `minecraft:coral_claw` | `minecraft:warm_ocean_vegetation` | no JS/Rust feature type | works (Rust, JS fallback) |
| 310 | inline child #310 | `minecraft:overlay` | `minecraft:warm_ocean_vegetation` | no JS/Rust feature type | works (Rust, JS fallback) |
| 311 | inline child #311 | `minecraft:coral_tree` | `minecraft:warm_ocean_vegetation` | no JS/Rust feature type | works (Rust, JS fallback) |
| 312 | inline child #312 | `minecraft:coral_claw` | `minecraft:warm_ocean_vegetation` | no JS/Rust feature type | works (Rust, JS fallback) |
| 313 | inline child #313 | `minecraft:overlay` | `minecraft:warm_ocean_vegetation` | no JS/Rust feature type | works (Rust, JS fallback) |
| 314 | inline child #314 | `minecraft:coral_tree` | `minecraft:warm_ocean_vegetation` | no JS/Rust feature type | works (Rust, JS fallback) |
| 315 | inline child #315 | `minecraft:coral_claw` | `minecraft:warm_ocean_vegetation` | no JS/Rust feature type | works (Rust, JS fallback) |
| 316 | inline child #316 | `minecraft:overlay` | `minecraft:warm_ocean_vegetation` | no JS/Rust feature type | works (Rust, JS fallback) |

Count: 44 registry entries + 20 inline children = 64 entries.

## Related block loot update (item 2)

All 341 legacy block rows now use the real 26.3 block loot tables through the
same server `dropsFor263Row` path as the modern rows. Each legacy row carries
a `drops263` field keyed by the 26.3 block name that each meta maps to (541
distinct mapped 26.3 names across 574 row/name pairs (distinct mapped names
per row over metas 0..15 of the 341 rows); 528 table-backed = 517 own tables
+ 11 shared standing tables). The
shared compiler (`tools/loot-compact263.mjs`) handles alternatives groups,
silk/shears conditions and exclusions (`silk`, `shears`, `excludeSilk`,
`excludeShears`, `excludeSilkShears`, `toolTag`), Fortune formulas
(`ore_drops`, `uniform_bonus_count` with `fortuneMultiplier`,
`binomial_with_bonus_count` with `fortuneExtra`/`fortuneProbability`),
`fortuneState`, uniform and binomial base and conditional counts
(`setCountIf`, `addCountIf`, `addCount`), `location_check`, `match_block`
state guards, `table_bonus`, `random_chance`, `limit_count`, `dynamic`,
`copy_components` and `copy_state`. `tools/enrich-legacy-drops263.mjs`
writes `drops263`. Wall signs and coral wall fans use their standing block's
loot table; the other 13 mapped names have no loot table and drop nothing
(air, barrier, bedrock, bubble_column, command_block, end_gateway,
end_portal, end_portal_frame, lava, moving_piston, piston_head,
structure_block, water). Five table-backed names also compile to zero rules
(`cake`, `fire`, `frosted_ice`, `nether_portal`, `spawner`), so 18 mapped
names across 20 entries yield no rules. Legacy rows drop canonical 26.3 item rows (for
example `oak_door`, colour doors/beds/wool, `oak_leaves`) instead of legacy
id + damage pairs; the old server special cases for banners, shulkers,
flower pots, jukeboxes, doors and anvils are bypassed for mapped legacy rows,
and the shared path handles their drops plus tile-map cleanup (banners,
shulkers, skulls, beehives, chest loot, decorated pots), flower pot contents,
and the jukebox disc drop and stop event.
Tests: `tests/test-legacy-drops263.mjs`, `tests/test-legacy-harvest263.mjs`,
`tests/test-legacy-drops-copy263.mjs` and `tests/test-loot-engine263.mjs`
(wired in `tests/test-263-all.sh`).
Approximations: `survives_explosion`/`explosion_decay` only matter in
explosions and are treated as true for normal breaks; an empty
`entity_properties` predicate requires an entity and is approximated as
true; `location_check` uses the live neighbour block; copied block-entity
data is limited to what the server tracks; legacy 176/177 banners drop the
canonical `white_banner` item with the colour in BlockEntityTag
`Base`/`Patterns` because their 1.8 metas carry rotation (colour-named 26.3
banner rows are not picked); `apply_bonus` formulas run at Fortune level 0
even with no tool because vanilla block loot always has `TOOL=EMPTY`.

## Other entities update (item 3)

The other entities from the 26.3 audit now use real 26.3 entity ids, names,
dimensions and data. The 38 covered entity types are 22 boats/chest boats, 7
minecarts, 2 item frames, 3 display entities, the fishing bobber, leash_knot,
the area effect cloud and painting (the conduit is a block entity). Server
modules live under `app/js/local/vanilla26/`: `boats263.js` (22 boat and
chest-boat types from 11
wood types, 1.375x0.5625; place, ride, paddle, chest boat 27-slot window
(sneak-use, or use-entity while riding on the server), hopper interactions,
break drops the matching boat item plus chest contents, crash drops planks and
sticks, save pack/load, 26.3 spawn fields), `minecarts263.js` (7 types:
minecart 86, chest 25, furnace 57, tnt 137, spawner 125, hopper 66,
command_block 29, 0.98x0.7; rail physics, ride, contents for chest, hopper and
furnace, fuel, TNT fuse, spawner defaults, hopper enable/disable on activator
rails, break drops and contents, save pack/load), `frames-paintings263.js` with
generated `painting-variants263-data.js`, `app/data/paintings263.json` and
`tools/build-paintings263.mjs` (all 51 26.3 painting variants with real
sizes/titles/authors; the 47 placeable variants use the real anchor, layout
and largest-area pick, the 4 excluded variants load and spawn explicitly;
support pop, painting drop; item_frame 74 and glow_item_frame 61, 0.5x0.5
registry size, place/insert/rotate (non-empty always rotates)/break, right
frame drop, real hitbox 0.75x0.75x0.0625 (1.0x1.0x0.0625 with a map),
map-in-frame for legacy and canonical 26.3 filled maps),
`fishing263.js` with `app/data/fishing263.json` (4 real fishing tables:
fishing 85/10/5 with quality -1/-2/+2 and open-water gating, fish 4 entries
matching the shipped fixture, junk 13 entries including biome-gated bamboo,
treasure 6 entries with enchant level 30 and set_damage; Luck of the Sea and
Luck effect shifts; bobber cast/bite/reel timings and real fishing_bobber
entity 160), `leash263.js` (lead item, leash_knot entity 77 0.375x0.5 at
block centre Y + 0.375, lead on a mob or boat, lead on a fence creates or reuses a knot and ties
player-leashed mobs, shears cut, snap at distance, persistence),
`area-cloud263.js` (real 26.3 AreaEffectCloud: radius 3, duration 600,
waitTime 10, reapplicationDelay 20, radiusOnUse -0.5, radiusPerTick -3/600,
potion duration scale 0.25 (floor, -1 infinite), per-victim 20-tick immunity,
instant effects, undead immunity and inversion, radius change metadata on
every change, no discard puff, owner saved, effects from all 26.3 brewing
potions, spawn/update/destroy packets, coloured particles and sound),
`display263.js` (item_display 73, block_display 15, text_display 135;
transformation, interpolation, teleport_duration, billboard
fixed/vertical/horizontal/center, text fields, SNBT input including
Rotation:[yaw,pitch], invalid block state becomes air, state sync and save
NBT) and `conduit263.js` (26.3 `conduit_effect_block` tag of 4 blocks, 42
frame cells, 16 minimum, 3x3x3 water check (a dry cube has 0 frames), range
16*floor(count/7) capped at 96 with block-position distance, Conduit Power 29
for 260 ticks every 40 ticks to wet/rain players, attack only at 42 frames
with 4 damage to one hostile in water/rain within 8 blocks, a dead or
out-of-range target clears and waits for the next 40-tick refresh, sounds,
particles (also when inactive) and saves). Paintings, frames, fishing bobber, leash knots,
clouds and displays are emitted on boot and dimension travel and persisted
where vanilla does; spawn packets carry real 26.3 `name263`/`entity263` data.
Client modules: `app/js/game/other-entities263.js` (26.3 entity tables, packet
fields, painting variants, display interpolation, map-in-frame),
`app/js/game/entities.js` and `leash-knot.js` (spawn/update/destroy for all
groups, cloud radius metadata 20, display update interpolation),
`app/js/render/other-entities263.js` and `entity-renderer.js` (51 painting
textures, glow frames, chest boats, minecarts, leash knots, item/block/text
displays with transform interpolation and the 4 billboard modes),
`app/js/game/interaction.js`, `vehicle.js`, `entity-pick-radius.js` and
`riding-lifecycle.js` (all 22 boat items, 6 cart items, frames, paintings,
lead, rod; 26.3 boat box; pick radii; detach cleanup) and
`app/js/audio/sound.js` (`MODERN_FALLBACK263` aliases for item-3 events).
`tools/build-share.mjs` forwards `world/entities263.js` and
`world/items263.js` getters from the core to module bundles through
`window.__mcShared`, bundles `protocol/snbt.js`, allows
`painting-variants263-data.js` and accepts optional `MCJS_BUILD_METAFILE`.
Tests: `tests/test-boats263.mjs` (441 checks), `test-minecarts263.mjs` (294),
`test-frames-paintings263.mjs` (134), `test-fishing263.mjs` (612),
`test-leash263.mjs` (129), `test-area-cloud263.mjs` (145),
`test-displays263.mjs` (136), `test-conduit263.mjs` (99), the umbrella
`test-other-entities263.mjs` (107), the real `LocalServer` end-to-end and save
test `test-other-entities263-server.mjs` (116), `test-other-entities-client263.mjs`
(333), `test-other-entities-render263.mjs` (116),
`test-other-entities-interact263.mjs` (265),
`test-other-entities-client-wiring263.mjs` (172),
`test-other-entities-sounds263.mjs` (237),
`test-other-entities-rideui263.mjs` (47),
`test-other-entities-render-assets263.mjs` (66) and the updated
`test-lingering-cloud.mjs`; all 18 item-3 tests are wired in
`tests/test-263-all.sh`.
Item-14 closure: map packets decode and encode the real 26.3 wire layout in
both the legacy 1.8 binary and minimal proto-modern codecs with target
decorations; natural spawning uses per-mob cluster/group sizes and weights
with real `SpawnPlacements`/collision checks; structure features use real
block tag/property checks and vanilla positional palette random; minecart
collision uses full `Entity.move` AABB resolution and
`MinecartFurnace.applyNaturalSlowdown`; the live fishing call uses the
persistent world `gameplay/fishing` RandomSequence; leash holders persist for
every 26.3 holder type including HappyGhast and `isMobControlled`/aggravation
read real component state where present; display hex text colours are exact in
the font mesh; area-cloud packets send vanilla random-disc positions, one
point per packet; the 150-entry / 8 ms waterlogging cap is removed (opt-in
overload safety net only); sign edits use the real 26.3 `sign_update` 0x3E
side slot with a legacy 1.8 fallback. Existing item-3 limits that remain: boat
hulls use the real 26.3 jar models with 26.3 boat and chest-boat textures but
the paddles do not animate; a command-cart edit screen needs a server hook;
chunk entity NBT is written but not read back into live item-3 entities on
chunk load (per-dimension pack/unpack is authoritative); hopper minecarts push
only to the container directly below; creative breaks drop nothing; the 4
non-placeable paintings (earth, fire, water, wind) load and spawn only when
named; the fishing sequence persists in browser-JSON save
(`fishingRandomSequence263`) rather than a vanilla `random_sequences.dat` (plain
reason: saves are browser JSON, not DataStorage files; closest real alternative:
exact sequence state and draw order are preserved in the JSON), and chunk-entity
NBT has no leash tag writer (plain reason: chunk NBT writes fields the live
loader reads, while holder links use the JSON/dimension save path; closest real
alternative: holder descriptors persist there and restore all 26.3 holder
types). Jar-dependent data tools need the client jar; generated data is checked
in.

## Entity metadata update (item 4)

All entity metadata now uses real 26.3 metadata indices and value types
instead of the legacy 1.8 packed bits. `tools/build-entity-metadata263.mjs`
reads `external/vanilla263/client.jar` class files and extracts every
`SynchedEntityData.defineId` field with its `EntityDataSerializers` type and
`ClassTreeIdRegistry` hierarchy index into `app/data/mc263-entity-metadata.json`
and `app/js/world/entity-metadata263-data.js`: 44 serializers, 187 classes and
all 161 entity names. `app/js/world/entityMetadata263.js` provides entry,
index, field and alias lookups plus flag/pose/direction/dye constants,
defaults, validation and coercion. `app/js/game/entity-metadata-777.js`
implements the real 44-type protocol-777 codec, and
`app/js/protocol/play-codec-777.js` tables `set_entity_data` (0x65).
Server: `app/js/local/vanilla26/mob-meta263.js` and `mobs.js` send full real
metadata on spawn and diffs on tick/state change for all 90 legacy mob type
mappings (live mobs), and
save the new fields; `app/js/local/vanilla26/other-meta263.js` with the
item-3 modules and `server.js` covers items, arrows, projectiles, experience
orbs, TNT, falling blocks, armor stands, item/glow frames, paintings, boats,
minecarts, fishing bobber, area effect cloud, leash knot and the three
display entities. The conduit remains a block entity state, not entity
metadata. Client: `app/js/game/entities.js`, `app/js/game/other-entities263.js`,
`app/js/render/other-entities263.js` and `app/js/render/entity-renderer.js`
decode the same indices and drive state, animation and rendering. Round-4
renderer additions: enderman carried block cube, boat cutouts rotate from the
left/right paddle metadata, fall-flying body pose, `DATA_PLAYER_MAIN_HAND`
selects the arm, area-cloud tint disc from radius/waiting/particle colour, and
text-display brightness dims colour text. The client boat fallback resolves
`bamboo_raft` and `bamboo_chest_raft`. The mob resolver maps villager
professions to 26.3 registry ids and resolves `wandering_trader`
`DATA_UNHAPPY_COUNTER` index 18 and `zombie_villager` `DATA_CONVERTING_ID`
index 19.
`tools/build-share.mjs` allows the metadata data and shared modules in
browser bundles.
Round-3 fixes: boat damage is a real FLOAT and keeps fractions; the leash
knot spawn packet carries base Entity metadata 0..7; mob saves keep on-fire
ticks, enderman carried block state, owner UUID and signed BYTE flags; chunk
NBT writes float display width/height, cart `DisplayState`/`DisplayOffset`,
boat `Damage` and per-mob fields (creeper power/fuse, sheep colour/sheared,
slime size, villager data, owner/collar/variants), omits empty frame `Item`,
and restores display item stacks with server item context; display item
stacks and block states resolve to live ids; display text opacity decodes as
a signed byte; the client decodes real-index display metadata.
Tests (all passing, 0 failed): `tests/test-entity-metadata-data263.mjs` (194),
`test-entity-metadata263.mjs` (171), `test-mob-metadata263.mjs` (66),
`test-other-metadata263.mjs` (67), `test-entity-metadata-client263.mjs` (95),
`test-entity-metadata-wire263.mjs` (92), `test-entity-metadata-server263.mjs`
(68), `test-entity-metadata-persist263.mjs` (62),
`test-entity-metadata-consistency263.mjs` (101),
`test-entity-metadata-render263.mjs` (131),
`test-entity-metadata-spawn263.mjs` (139) and
`test-entity-metadata-all-entities263.mjs` (96); these 12 tests are the new
item-4 sections for `tests/test-263-all.sh` (125 sections before them, 137
with them; the full suite passed all 137 sections, EXIT=0).
Approximations: mob effect particle lists are empty unless set, the cloud
particle keeps legacy wire id 15 with real colour data because 26.3 particle
registry ids are not extracted, and the 777 particle codec needs optional data
hooks for particles with extra data; painting variants travel by name on local
packets and variant holder ids are not translated through registry names
(wolf/cat variant textures keep the existing index tables, tropical fish
decode is best-effort); optional living entity references take a UUID string
on the 777 wire and may use an entity id locally; the optional global position
serializer is unused by entity classes and only tested through the codec;
`PLAY_FIELDS_777` has no spawn-packet tables yet (the metadata value codec and
`set_entity_data` 0x65 are tabled); command-block cart output is metadata but
the editor screen still needs a hook; hopper minecart enabled state is not
metadata in 26.3; chunk entity NBT is written for items, mobs, TNT, frames,
paintings, carts, boats, displays, clouds and leash knots but not for
throwables/arrows, and it is not read back on chunk load.

## Sounds update (item 5)

All server and client sound triggers now resolve real 26.3 `SoundEvents`
entries from the jar-extracted table (`tools/build-sound-events263.mjs` ->
`app/data/mc263-sound-events.json`, `app/js/audio/sound-events263-data.js`):
1,991 events in registry order, 0 fixed-range events, 8,389 sample references
across 4,941 ogg files. `app/js/audio/sound263.js` supplies event resolution,
category (9 mixer channels: `ambient` 23, `block` 827, `hostile` 314,
`master` 11, `music` 32, `neutral` 589, `player` 142, `record` 48,
`weather` 5) and `max(1.0, volume) * 16.0` range lookup;
`app/js/audio/entity-sounds263.js` maps 172 entity entries, variants and all
90 legacy mob types to real entity actions. `app/js/local/vanilla26/sounds263.js`
emits `named_sound_effect` packets with canonical event, position, volume,
pitch, category, range and optional `entityId` for entity-follow voices. The
server rule path (`server.js`, `mobs.js`, boats/chest boats/minecarts/chest
minecarts/frames/paintings/fishing/leash/area-cloud/conduit modules) triggers
mob hurt/death/ambient/idle variants/step/attack, zombie door attacks/breaks,
block break/place/step, hand and redstone doors/trapdoors/gates, redstone
components, note blocks (including copper/trumpet and mob-head imitate
instruments), containers/chests, anvils, enchanting tables, furnaces/blast
furnaces/smokers/campfires, player hurt/death/fall/eat/drink/swim, item/XP
pickup, bow/crossbow/shield (including real shield blocking), buckets/bottles/
cauldrons, bone meal/crops, TNT, projectiles, fishing and level-up sounds.
The client mixer keeps its legacy path, adds real-range/category
`playSound263`, entity follow and local prediction dedupe; LAN host sessions
validate and forward named sound packets, explosions, jukebox `world_event`
1005 and piston `block_action` events to guests. Tests are wired into `tests/test-263-all.sh`:
`tests/test-sound-data263.mjs` (266), `tests/test-entity-sound-map263.mjs`
(10,076), `tests/test-sound-engine263.mjs` (83),
`tests/test-mob-sounds263.mjs` (2,102), `tests/test-other-entity-sounds263.mjs`
(68), `tests/test-world-sounds263.mjs` (945),
`tests/test-ui-sounds263.mjs` (252) and `tests/test-lan-sounds263.mjs` (195);
`tests/test-other-entities-sounds263.mjs` runs 237 checks. See
`docs/parity-audit-26.3.md` for the current sound counts and open gap.

Approximations and deferred sound work: 26.3 has no dedicated generic
inventory-open, container-window or crafting-table sound event, so those use
a soft `ui.button.click` or `entity.item.pickup` approximation; barrel,
shulker box and copper chest open/close emit their real 26.3 events through
the 27-slot chest window path; player crossbow support is minimal
(`loading_start`, `loading_end`, `shoot` only); mining-hit sounds stay client-local on the
neutral 1.8.9 parity lock (no server mining-progress packet); player
footsteps stay client-local; jukebox playback still uses the server
`world_event` 1005 play/stop path while the client resolves the real
`music_disc.*` event on the `record` channel; continuous minecart rolling,
rain/water/lava/fire ambient layers and some particle loops remain
client-driven (server emits placement, extinguish, weather, lightning and
event cues); displays are silent (no 26.3 display sound event); passive mobs
with no real 26.3 ambient/attack event emit none and mob steps fall back to
the real block step event; creaking has no 26.3 hurt event and uses its
ambient event; `entity.chicken_picky.step` has no registry event and is
intentionally not emitted.

Performance check for the fresh ocean spawn (seed 42 `frozen_ocean`, RD4,
WebGL 2, 8 ocean summons, headless Chromium SwiftShader, base `7da1bf32` plus
the item-5 performance fixes, 120-frame phases): create+load 76.7 s (was
315.5 s), settle 34.1 s (was 103.5 s); no-summons phase 120 frames / 2.04 s
(median 16.7 ms, p95 16.8 ms, max 66.6 ms, 59.9 fps from median); 8-summons
phase 120 frames / 2.00 s (median 16.7 ms, p95 16.7 ms, max 33.3 ms, 59.9
fps from median). Root causes fixed: `storeChunk` queued every still ocean
source cell, the paged world cache did not persist across ticks, loaded-null
section lookups fell back per block, and new 26.3 mobs entered the Rust path
outside `SUPPORTED_MOB_TYPES`. A separate Rust-path check
(`out/perf/result-rust-check.json`, 8 supported ocean mobs) completed 120
frames in 1.98 s without summons and 2.11 s with summons, median 16.7 ms
both. The fresh ocean spawn now reaches playable frame time in this headless
benchmark; real-browser GPU timing was not measured here.

## Tags update (item 6)

Real 26.3 tags now ship with the app. `tools/build-tags263.mjs` extracts all
643 jar tags by resource name (block 300, item 236, entity_type 49,
enchantment 22, damage_type 36; raw + resolved, 0 unresolved refs, 0 unknown
values), 43 enchantments and 51 damage types from
`external/vanilla263/client.jar` into `app/data/mc263-tags.json`,
`mc263-enchantments.json`, `mc263-damage-types.json` and the generated runtime
table `app/js/local/vanilla26/tags263-data.js`; `tags263.js` is the tag and
item-component lookup. Fuel (347 items, `cooking_fuel` component) and food (44
items) come from `app/data/mc263-item-defaults.json`. The pure rule modules in
`app/js/local/vanilla26/` are wired beside the legacy 1.8 paths (legacy worlds
keep the old behaviour): `mining263.js` reads the 4 `mineable/*` block tags for
break speed, can-harvest and tool-tier/`requiresCorrectToolForDrops` gating in
the server `onDig` drop gate and block-break info and in the client tool
speed for native 26.3 chunks; `damage263.js` applies the 51 damage types and
tag rules in `damage()`; `enchant263.js` drives the enchanting table and anvil
from the `in_enchanting_table`, `treasure`, `curse` and `exclusive_set/*`
tags, loot from `on_random_loot` and `smelts_loot`, and has tested helpers for
`tradeable`, `double_trade_price`, `on_traded_equipment` and
`on_mob_spawn_equipment`; `item-tags263.js` covers fuel, food, breed, repair
and tool item tags (wired into furnace fuel, `eat()`, breeding and the furnace
minecart `furnace_minecart_fuel`; plant/seed, tempt, egg, trimmable armor,
bundles, beacon payment and `smelts_to_glass` tags are tested helpers only);
`entity-tags263.js`
drives melee Smite/Bane and `etype_tag` loot conditions from the 49
entity_type tags; `loot263.js` evaluates `etype_tag` and `damage_tag` with the
real tags; fishing treasure enchants (`fishing263.js`) use the real
`on_random_loot` pool and its real numeric enchantment ids (mending 78,
vanishing_curse 86, sweeping_edge 84) instead of the old local ids;
`mobs.js` fills the loot context attacker/damage-source slots and
`mainhand_smelts` from the `smelts_loot` tag; client `ENCH_NAMES` and
`LANG_ALIAS` cover the 18 new enchantment ids 70..87 and
`enchantment.minecraft.*` locale keys.

Approximations and deferred tag work: tag registry numeric ids are not stored
(resource-name tags only, because the client jar has no numeric tag registry
report); 18 post-1.8 enchantments use stable local numeric ids 70..87 while
the classic 25 keep legacy 1.8 ids (`SPECTRAL_ENCH_ID` stays 200); the brief
names `bee`, `not_scary_for_piglins` and `warden_enemy` are not 26.3 entity
tags (`beehive_inhabitors` covers bee, `not_scary_for_pufferfish` is the real
pufferfish tag, and no `warden_enemy` tag exists); fuel is an item component
(`cooking_fuel` with `context_int_provider`/`context_float_provider/cooking`),
not an item tag; `requiresCorrectToolForDrops` is a per-block property, so
rich rows derive it from the `needs_*_tool` tags plus a verified hand-free
list; villager trade offers and mob spawn equipment still use the legacy
lists (the trade/equipment tags are available as tested helpers); blast
furnace/smoker 26.3 fuel uses `fastBurnTime` in 26.3 worlds while
legacy worlds keep the old burn ticks; the furnace minecart keeps 3600 ticks
for coal/charcoal; the Rust loot twin `rustcore/src/loot.rs` still hardcodes
the `skeletons` entity tag (5 of 6 kinds; `skeleton_horse` 148 is missing) and
the damage-tag bits, while the JS path is authoritative for the full 643 tags;
client tool speed for native 26.3 chunks was not checked in a real browser. Focused tests are wired into `tests/test-263-all.sh`:
`test-tags-data263`, `test-mining-tags263`, `test-damage-tags263`,
`test-enchant-tags263`, `test-item-tags263`, `test-entity-tags263`,
`test-mobs-tags263`, `test-loot-tags263`, `test-tags-server263`,
`test-client-tags263` and `test-minecart-tags263`.

## Audit item 7 update (legacy item names, opacity, blockstates and decorated pot sherds)

The five smaller audit gaps from `docs/parity-audit-26.3.md` are fixed:

- **Legacy item names.** All 475 legacy rows in `app/data/items.json` now carry
  a real 26.3 `name263` and the official 26.3 `displayName`, and all 316
  variation labels use the real 26.3 lang names (78 rows had 1.8-only names;
  80 row names and 119 variation names changed). `tools/enrich-legacy-items263.mjs`
  regenerates them; `app/js/world/ids263.js` variant mappings are corrected
  and `itemName263()` prefers `name263`. Seven rows have no exact 26.3 item and
  map to the closest real item: `spawn_egg` -> `pig_spawn_egg` (real eggs map
  per mob), `double_purpur_slab` -> `purpur_slab`, `end_gateway` ->
  `end_stone_bricks`, `frosted_ice` -> `ice`, `kelp_plant` -> `kelp`,
  `tall_seagrass` -> `seagrass`, `double_prismarine_slab` -> `prismarine_slab`.
- **Block opacity.** All 341 legacy block rows now carry `opacity` from the
  real 26.3 `lightBlock` (`mc263-render.json`) of their mapped state, with 16
  per-meta values in `opacityMeta` for piston, sticky_piston and snow layers.
  The legacy lighting path (`world.js`, `chunkio.js`, `anvil.js`,
  `codec-wasm263.js`) uses it; `filterLight` stays as the 1.8 fallback and
  native 26.3 chunks keep `render263` `lightOpacity`.
- **Empty multipart states and stale blockstates.** The 64 states are 32 walls
  x 2 waterlogged values with `up=false` and all sides `none`. The real 26.3
  wall blockstate has no part for them and the jar shapes are empty (vanilla
  `WallBlock.shouldHavePost` keeps `up=true` when all sides are none), so they
  now fall back to the same wall's real `*_wall_post` model part and the real
  post collision/selection boxes of its `up=true` state in `blockstates263.js`,
  `shapes263.js`, `ModelStore.bakeMultipart` and the WASM/engine bridges. The
  stale `item_frame.json` and `glow_item_frame.json` blockstates were removed
  from the pack, fixtures and models bundle (1,288 -> 1,286 blockstates;
  item frames are entities in 26.3).
- **Decorated pot sherds and faces.** The 26.3 jar has 23 pottery sherds (ids
  1598..1620) and no `wayfinder_pottery_sherd`; all 23 were already live and
  all 23 now craft as pot faces. The real 3x3 cross recipe (back (1,0), left
  (0,1), right (2,1), front (1,2)) builds `PotDecorations`, placement stores,
  syncs and saves the 4 block-entity faces, the break drop copies
  `pot_decorations`, and the client renders the real `decorated_pot_base` /
  `decorated_pot_side` body plus the 23 `<pattern>_pottery_pattern.png` side
  textures with facing rotation. The pot item icon uses the same model.
  Item 12 wires wobble animation, item insertion/removal clicks/sounds,
  comparator output by item, brushing and the 6 archaeology loot tables
  (`pot-behaviours263.js`, 103-check gate); the pot payload rides real 26.3
  item components/saved block-entity `sherds`.

Focused tests: `tests/test-legacy-item-names263.mjs`,
`tests/test-legacy-opacity263.mjs`, `tests/test-wall-fallback263.mjs` and
`tests/test-decorated-pot263.mjs` (all wired in `tests/test-263-all.sh`).

## Structure template update (item 10)

Item 10 makes the 26.3 structure templates real: 1,511 templates (1,170,664
blocks including 607,252 air blocks and 4,272 jigsaw blocks), 245 pools, 40
processor lists, 52 structure definitions and 21 structure sets now run
through a real template engine (vanilla mirror and rotation, all palettes,
template air placed, structure_void dropped, all processor types with vanilla
positional RNG and block entity modifiers, LootTableSeed, entity transforms),
a full `JigsawPlacement` port (pool shuffles, weighted template expansion,
aliases, priorities, VoxelShape 0.25 deflate, expansion hack,
groundLevelDelta, junctions, list/feature/empty pools, terrain matching,
start_jigsaw_name anchor, vanilla RNG order), real non-jigsaw family layouts
(shipwreck, ocean ruin, ruined portal, igloo, nether fossil, end city,
woodland mansion), per-def biome tags and dimension gates, template block
entities/chest loot/spawners/entities on chunks, and spawn overrides from the
real JSON (pillager_outpost, fortress, monument, swamp_hut; ancient_city and
trial_chambers empty). Structure containers roll from 137 real 26.3 loot
tables in `app/data/mc263-structure-loot.json` (221,835 bytes: 58 chests,
1 barrel, 1 pot, 3 dispensers, 6 archaeology, 5 spawners and others), not
hand-coded pools; the old `genChestLoot` pool is replaced by a real
`chests/simple_dungeon` roll. Decorated pots with `LootTable` roll their
real `pots/trial_chambers/*` table (1 slot) into the single-slot `chestLoot`
map, `clearBlockEntityAt` removes `structureBlockEntities` entries when a
block is cleared, and the stronghold set keeps its `preferred_biomes`. The
Rust template painter (`rustcore/src/
templates.rs`, `tools/build-template-paint263.mjs`) uses the precompiled
`app/assets/minecraft/structure-templates-paint.bin` pack (1,507,116 bytes,
wasm 1,619,927 bytes) and records every JS fallback in `templateInfo`/stats;
its parity test passes 4,553 checks. Item 11 replaces the terrain-adaptation
post-pass with a real Beardifier density pass in the JS and Rust terrain
paths: `final_density`'s `minecraft:beardifier` node is evaluated with
vanilla `beard_thin`/`beard_box` (`getBeardContribution`, 24³ kernel,
affected box inflated by 24), `bury` and `encapsulate` (`getBuryContribution`)
and jigsaw junction terms (0.4); pieces come from the assembled starts and
start heights use base terrain without beardifier. Strongholds (concentric
rings) join the Beardifier as non-pool rigid pieces with `groundLevelDelta`
0 and `bury` through the new `structures2_ring_positions` export; the
Nether/End stages set and clear the shared d263 Beardifier per chunk call
(End always clears; Nether feeds assembled `nether_fossil` pieces and uses
base raw terrain without beardifier for structure heights). Item 11 also closes the
ore, sculk-patch and aquifer gaps found from the webcraft reference:
`scattered_ore` uses the real 26.3 `ScatteredOreFeature` offsets, `RuleTest`
evaluation and `isAir()` adjacency (the JS predicate-name prefix bug is
fixed, and ore adjacency accepts `cave_air`/`void_air` in JS and Rust),
`sculk_patch` is a real port of `SculkPatchFeature`/`SculkSpreader`/
`SculkBlock`/`SculkVeinBlock` behaviour in JS
(`app/js/local/vanilla26/sculk-patch263.js`) and Rust, and the aquifer
global fluid picker uses `y < Math.min(-54, sea_level)` in JS and Rust.
The webcraft twins for `OreFeature`, `MaterialSystem` and
`StructureTemplate` are optimisation-only; the
`ConcentricRingsStructurePlacement` patch only renames the ring-position
accessor and makes the radius configurable, and our stronghold data/ring
search already matched. In 26.3 `ocean_monument` is procedural
`OceanMonumentPieces` with no monument NBT templates. Item 12 saved the
server structure block-entity maps (`structureBlockEntities`,
`structureEntitiesAll`, `structureEntitiesSpawned`, `blockEntityExtra`) with
the world. Item 13 replaces the bounded waterlogging neighbour pass with the
real scheduled fluid tick queue: waterlogged cells act as water sources at
the 5-tick water delay, spread one hop per scheduled tick, keep `wl` flags
across `rebaseQueue` and dimension state packing, fall back to JS for
waterlog-relevant Rust fluid batches, and template placement follows
`StructureTemplate.APPLY_WATERLOGGING` (`template263.js`,
`templates-pass263.js`, `server.js`; `tests/test-fluid-tick-queue263.mjs`
55; the 150-entry / 8 ms cap is removed, and the deferred path stays only as
the opt-in `fluidTickOverload263` safety net). Item 13 also ports the real
`OceanMonumentPieces` generator (`app/js/local/vanilla26/ocean-monument263.js`):
full room-definition graph and RNG order, all 12 piece IDs, all fitters,
N/E/S/W orientation order, every `postProcess` block/write order, sea-level
handling, gold core, wet-sponge clusters and the three elder guardian spawns;
`structures263.js` returns the real start, applies the real 29-block
`required_ocean_monument_surrounding` quart cube around `chunkMin+9` at sea
level and checks `has_structure/ocean_monument` at the real
`onTopOfChunkCenter` stub height (`getFirstOccupiedHeight = getBaseHeight -
1`, chunk middle) before creating a start; `generator263.js` merges the
guardian structure entities, and the Rust structures facade delegates
monument starts, painting and entity records to the shared JS generator
(`tests/test-ocean-monument263.mjs` 78; the deterministic shell stays only as
the exception fallback). All 16 template/fossil placed entries run in Rust
(`features_tpl.rs`) and on the exact JS fallback
(`tests/test-template-features263.mjs` 106, `tests/test-item14-rust263.mjs`
90): weighted pick order, rotation
lists, half-size centring, palette RNG draw, processor handling and
block-entity callback; fossil base/overlay index, `OCEAN_FLOOR_WG` height
scan, `targetY`, corner gate, shared `targetPos`, 3x3-chunk clip and
processors using the feature RNG. Item 13 closes gap-1 loot/spawn details:
full 26.3 `EnchantmentHelper` behaviour for `enchant_with_levels` and
`enchant_randomly` (costs, primary/supported item tags, weights,
compatibility, book transmutation, multiple compatible enchants and real
levels), fractional `set_damage`, exact `LootTable.fill` slot shuffle/split,
`LootPool` condition filtering, `alternatives` selection and single-entry
no-RNG draws, `exploration_map` real server map allocation
(`MapItemSavedData.createFresh` grid snap, `map_id` NBT and legacy damage
field), real `ChunkGenerator.findNearestMapStructure` locator with target
`MapItemSavedData` decoration and map-packet/client save/draw,
spawn-override pack chance/RNG order (old 1/3 gate and presence RNG
consumption removed), and the real `NaturalSpawner.spawnCategoryForPosition`
group placement loop (3 attempts, random walk, per-group weighted pick/count,
cluster limits) on surface, water and Nether paths. Rust piglin barter now
carries NBT through `EV_SPAWN_DROP` fields 8-11 so enchanted books use
`StoredEnchantments` and iron boots use `ench` at the rolled soul speed
level, matching the JS roll (`tests/test-piglin-rust-nbt263.mjs` 102).
Remaining limits with plain reasons: tag numeric ids are not stored because
the 26.3 client jar has no numeric tag-id report (`registries.json`/`reports/`)
and `TagNetworkSerialization.NetworkPayload` maps tag names to registry entry
ids, not tag ids; concentric-ring strongholds use the separate eye-of-ender
locator rather than exploration-map scanning; Rust does not duplicate the
ocean monument room graph (its facade delegates one `placeStructureStep` call
per decorated chunk to the shared exact JS generator; measured seed-42 5x5
native window paints identical 13,774 blocks in 12,450 ms auto vs 11,518 ms
JS (+932 ms, +8.1%), and 9 calls cover a 3x3 decorated region). Item 13 also adds real other-entity
physics/interpolation (leash spring, fishing hook, boats, minecarts, conduit
nautilus particle id, display base NBT and exact display silence); remaining
limits are listed in the open list below and `docs/parity-audit-26.3.md` gap
2.

Focused item 10 tests: `tests/test-template-engine263.mjs` (210),
`tests/test-jigsaw-engine263.mjs` (237), `tests/test-jigsaw-live263.mjs`
(160, rewritten for real Beardifier semantics in item 11),
`tests/test-template-families263.mjs` (411),
`tests/test-template-rust263.mjs` (4,553),
`tests/test-structure-loot-server263.mjs` (439), `tests/test-terrain-fit263.mjs`
(113, rewritten for real Beardifier semantics in item 11),
`tests/test-spawn-overrides263.mjs` (337),
`tests/test-processor-lists263.mjs` (240), `tests/test-worker-template263.mjs`
(46), `tests/test-biome-gate263.mjs` (677),
`tests/test-loot-integration263.mjs` (154) and `tests/test-pot-loot263.mjs`
(50).

Focused item 11 tests: `tests/test-beardifier263.mjs` (94 checks: Beardifier
formulas and fixed-column density values), `tests/test-beardifier-structures263.mjs`
(130 checks: one structure per family before and after terrain),
`tests/test-rust-beardifier263.mjs` (61 checks: Rust vs JS parity plus the
monolithic terrain path) and
`tests/test-webcraft-gaps263.mjs` (42 checks: aquifer, ore and
structure-placement behaviour from the webcraft patches).

## Remaining limits

- **Template and fossil features (closed in item 14).** All 373 placed
  entries, including the 16 template/fossil entries, now run in the Rust
  kernel (`mc263-features.bin` has 373/373 supported). The 26.3 templates for
  `desert_well/*`, `fossil/*` and `spring/sulfur_spring_*` are shipped in
  `app/assets/minecraft/` and packed for runtime. `rustcore/src/features_tpl.rs`
  implements the exact 26.3 `TemplateFeature` and `FossilFeature` algorithms
  (weighted pick order, per-entry rotation lists, half-size centring, palette
  RNG draw, processor handling, block-entity callback; fossil base/overlay
  selection, height scan, targetY, corner gate, 3x3-chunk clip, processors);
  `features-gap-g3-263.js` and `features-gap-g4-263.js` remain the exact JS
  fallback. All 28 referenced `.nbt` templates load. The Rust ocean monument
  facade still delegates to the shared exact JS room-graph generator (measured
  seed-42 5x5 native window: same 13,774 blocks, auto 12,450 ms vs JS
  11,518 ms, +932 ms/+8.1%). Remaining limits: tag numeric ids are not stored
  because the 26.3 client jar has no numeric tag-id report (`registries.json`),
  and `TagNetworkSerialization.NetworkPayload` maps tag names to registry
  entry ids; resource-name tags with resolved members are the closest real
  alternative. The fishing RandomSequence persists in browser-JSON save
  (`fishingRandomSequence263`), not a vanilla `random_sequences.dat` (plain
  reason: world saves are browser JSON, not DataStorage files; closest real
  alternative: exact sequence state and draw order survive in the JSON); chunk
  entity NBT has no leash tag writer (plain reason: chunk NBT writes fields the
  live loader reads, while holder links use the JSON/dimension save path;
  closest real alternative: holder descriptors persist there and restore all
  26.3 holder types). Jar-dependent data tools still need the client jar; no
  browser visual check was run for the new rendering.
- **Empty end spike list.** `minecraft:end_spike` in the 26.3 data has
  `"spikes": []`. Both paths draw no spike and write no block, which matches
  the empty config.
- **Scattered ore and sculk patch (closed in item 11).** `scattered_ore` now
  follows the real 26.3 `ScatteredOreFeature` offsets, `RuleTest` evaluation
  and `isAir()` adjacency, and `sculk_patch` follows the real 26.3
  `SculkSpreader`/`SculkBlock`/`SculkVeinBlock` behaviour in both Rust and
  JS (`app/js/local/vanilla26/sculk-patch263.js`,
  `rustcore/src/features_gap_g2.rs`). `rustcore/tools/features-diff.mjs`
  still compares Rust and JS block for block (0 blocks differ).

## How it is checked

- `node rustcore/tools/features-diff.mjs` compares Rust and JS decoration
  block for block over 399 chunks on seeds 42, 0 and 263. Result: 0 blocks
  differ, 0 biomes differ.
- `node rustcore/tools/features2-diff.mjs` compares Rust decoration against
  the jar-derived vanilla reference over seeds and chunks that contain the
  new feature biomes, and checks a real Java 26.3 oracle chunk.
- `GATE=1 node tests/test-features263.mjs` compares the full generator output
  on seed 42 chunk (0,0) with the real Java 26.3 server capture.
- `tests/test-template-features263.mjs` (106 checks) covers all 16
  template/fossil entries, their 28 `.nbt` templates, rotation/palette RNG,
  processor lists and block-entity records; `tests/test-item14-rust263.mjs`
  (90 checks) covers the Rust support flags and Rust-vs-JS parity.
- `tests/test-ocean-monument263.mjs` (78 checks) covers the exact
  `OceanMonumentPieces` generator, piece types/fitters, gold core, wet sponge,
  elder guardian spawns, Rust-facade vs JS parity and the real 29-block
  `required_ocean_monument_surrounding` gate with center-height sampling.
- `tests/test-piglin-rust-nbt263.mjs` (102 checks) covers `EV_SPAWN_DROP` NBT,
  Rust-vs-JS piglin barter drops, 26.3 `EnchantmentHelper`, fractional
  `set_damage`, slot shuffle/split, `LootPool` conditions, exploration-map
  allocation, the nearest-structure locator, map target decorations and
  spawn-override pack chance/RNG order/group placement.
- `tests/test-remaining-gaps263.mjs` (68 checks) covers leash spring physics
  and `canBeLeashed`/quad-leash rules, fishing hook physics/state and exact
  fishing loot rolls, boat status/physics/paddle/bubbles, minecart rail
  exit/getPos/slopes/conductor plus slowdown/powered/hurt, conduit particle
  id 85 with the real nautilus sprite/flight, display NBT/transforms/shadows/
  text/silence and exact area-cloud particle counts.
- Updated related gates: `tests/test-minecarts263.mjs` (294),
  `tests/test-leash263.mjs` (129), `tests/test-fishing263.mjs` (612),
  `tests/test-conduit263.mjs` (99), `tests/test-displays263.mjs` (136),
  `tests/test-hanging-signs263.mjs` (330, including the no-double-draw guard),
  `tests/test-area-cloud263.mjs` (145), `tests/test-spawn-overrides263.mjs`
  (337), `tests/test-fluid-tick-queue263.mjs` (55) and
  `tests/test-template-features263.mjs` (106).
- Item 14 new gates: `tests/test-map-packets263.mjs` 44,
  `tests/test-sign-edit263.mjs` 96, `tests/test-minecart-physics263.mjs` 37,
  `tests/test-fishing-randomsequence263.mjs` 35 and
  `tests/test-item14-rust263.mjs` 90.
- Item 15 adds LAN relay world sharing with lock, whitelist and Ask to Join
  (`test-lan-relay263` 92), settings search, the Fuzzy Leaves toggle (JS and
  Rust fast-leaf culling), boats breaking lily pads, eating/drinking finishing
  on server completion, and biome-tinted water cauldrons
  (`test-item15-gameplay263` 36).
- Fresh combined item 14 + item 15 full gate suite (2026-12-26T03:07:28Z):
  `bash tests/test-263-all.sh` exit 0; 211 sections, 223 direct
  `node tests/...` gate lines plus 3 env-prefixed oracle/GATE runs (226
  invocations) and 10 rustcore/tools/tools gates, 40/40 mob AI tests, 30
  parity tests, 0 failed. Log audit: 63,151 checks on `N checks` lines and
  627,192 on `N passed` lines (690,343 reported checks), 0 failed. Both item
  15 gates ran (`test-lan-relay263` 92, `test-item15-gameplay263` 36).
- Jar-dependent gates keep their no-jar fallback: `tests/test-tags-data263.mjs`
  and `tests/test-recipes-tags263.mjs` skip the jar-vs-data checks with a
  clear note when `external/vanilla263/client.jar` is absent, and still check
  the checked-in tags, expanded recipe ids and source guard.

## Current counts and open list (2026-12-21)

Counts re-run on this tree (main `dfab2eb8`, item 13 complete): 240 features, 273 placed
feature files, 373 placed entries (273 registry + 100 inline children; 373
Rust-supported including all 16 template/fossil entries, 0 JS-only), 67 biomes, 86 biome tags, 52
structure types, 21 structure sets, 1,511 structure templates, 245 template
pools, 40 processor lists, 1,286 blocks / 35,723 states, 1,658 items, 2,042
recipes, 1,201 block loot tables, 109 entity loot tables (+4 fishing tables),
87/87 mobs, 643 tags, 1,991 sound events, 43 enchantments, 51 damage types,
1,286 blockstate files, 51 paintings, 44 serializers / 187 classes / 161
entity names. Item 10 adds 137 structure loot tables (1,201 block loot tables
plus 137 structure tables), a 1,507,116-byte Rust template paint pack, a
1,619,927-byte wasm core, 1,170,664 template blocks (607,252 air, 4,272
jigsaw) and 13 new test files (including `tests/test-pot-loot263.mjs` for
decorated pot loot, block entity cleanup and stronghold preferred biomes).
Item 12 adds 9 new gate files (`tests/test-entity-approx263.mjs`,
`tests/test-rust-mobs-all263.mjs`, `tests/test-rust-stubs263.mjs`,
`tests/test-sounds-loops263.mjs`, `tests/test-tags-exact263.mjs`,
`tests/test-pot-behaviours263.mjs`, `tests/test-bookshelf-signs263.mjs`,
`tests/test-recipes-tags263.mjs`, `tests/test-item12-part9-263.mjs`) and
saves the server structure block-entity maps with the world. Item 13 adds 7
new gate files (`tests/test-ocean-monument263.mjs` 78,
`tests/test-template-features263.mjs` 68, `tests/test-hanging-signs263.mjs`
328, `tests/test-chiseled-bookshelf263.mjs` 297,
`tests/test-fluid-tick-queue263.mjs` 44, `tests/test-piglin-rust-nbt263.mjs`
102, `tests/test-remaining-gaps263.mjs` 67) and replaces the bounded
waterlogging pass, procedural monument shell, template/fossil
approximations, hanging-sign/bookshelf visuals, gap-1 loot/spawn details and
other-entity physics/interpolation with the implementations above; updated
`tests/test-item12-part9-263.mjs` has 50 checks. Item 14 adds 5 new gate files
(`tests/test-map-packets263.mjs` 44, `tests/test-sign-edit263.mjs` 96,
`tests/test-minecart-physics263.mjs` 37,
`tests/test-fishing-randomsequence263.mjs` 35, `tests/test-item14-rust263.mjs`
90) and updates counts: `tests/test-spawn-overrides263.mjs` (337),
`tests/test-fluid-tick-queue263.mjs` (55),
`tests/test-template-features263.mjs` (106), `tests/test-hanging-signs263.mjs`
(330), `tests/test-leash263.mjs` (129), `tests/test-displays263.mjs` (136),
`tests/test-area-cloud263.mjs` (145), `tests/test-minecarts263.mjs` (294),
`tests/test-fishing263.mjs` (612), `tests/test-remaining-gaps263.mjs` 68.
Item 14 closes all item 13 limits except tag numeric ids (no jar source), the
measured Rust monument delegation, the browser-JSON save nuance,
jar-dependent data tools and no browser visual check. Item 13 full gate suite
(2026-12-21): `bash tests/test-263-all.sh` exit 0 after 1,313 s (~21 min
53 s, resumable chunks); 203 sections, 216 direct `node tests/...` gates
(plus 3 env-prefixed oracle/GATE runs = 219 invocations), 0 failed. Log audit:
63,185 checks on `N checks` lines and 626,563 on `N passed` lines (689,748
reported checks in total), 0 failed.
Item 11 adds four new gate files (`tests/test-beardifier263.mjs`,
`tests/test-beardifier-structures263.mjs`,
`tests/test-rust-beardifier263.mjs`, `tests/test-webcraft-gaps263.mjs`) and
replaces the terrain-adaptation post-pass with the real Beardifier density
pass. Item 11 full gate suite (2026-12-21): `bash tests/test-263-all.sh`
exit 0 after 1,342 s (~22 min 22 s); 188 sections, 200 direct `node tests/...`
gates (plus 3 env-prefixed oracle/GATE runs = 203 invocations), 0 failed.
The log audit counted 63,137 checks on `N checks` lines and 624,183 on
`N passed` lines (687,320 reported checks in total), 0 failed.
Item 12 full gate suite (2026-12-21): `bash tests/test-263-all.sh` exit 0;
196 sections, 209 direct `node tests/...` gates (9 new item 12 gate files plus
`test-item-defaults263`, 212 invocations including 3 env-prefixed oracle/GATE
runs), 0 failed. Log audit: 63,117 checks on `N checks` lines and 625,254 on
`N passed` lines (688,371 reported checks in total), 0 failed. The suite was
executed in resumable chunks after cloud runner restarts, with the final tree
passing every section.

The full open list with sizes and owner files is in
`docs/parity-audit-26.3.md`. Audit item 9 closed the added-mob AI gap: all 39
added mobs have per-mob 26.3 AI, one stats table (`app/data/mc263-mob-stats.json`),
real spawn rules (`app/data/mc263-mob-spawn-rules.json`) and a Rust ready flag;
item 12 ports the remaining 9 handlers and 13 stubs so all 39 added mobs tick
in Rust (`ADDED_MOB_RUST_READY` true for all 39). Legacy `shulker` 69 has peek/bullet/teleport/dye AI
in JS and Rust, bogged arrows carry poison and added-mob AI state survives
save/load; item 9 has 40 per-mob test files in `tests/mobs263/`. Summary in priority order (S = hours, M = days,
L = 1-2 weeks, XL = a month or more):

1. Structure template leftovers (S) — closed in item 12 except loot/spawn
   approximations; item 13 adds the real scheduled waterlogging fluid tick
   queue, the exact `OceanMonumentPieces` generator and exact
   `TemplateFeature`/`FossilFeature` JS behaviour (`templates-pass263.js`,
   `template263.js`, `structures263.js`, `ocean-monument263.js`,
   `features-gap-g3-263.js`, `features-gap-g4-263.js`, `server.js`). Item 13
   also closes gap-1 loot/spawn details, Rust piglin barter NBT through
   `EV_SPAWN_DROP` and the 29-block monument surrounding gate
   (`loot-structure263.js`, `spawn-overrides263.js`, `entity_added_ai.rs`,
   `ocean-monument263.js`); remaining limits are in
   `docs/parity-audit-26.3.md` gap 1.
2. Other entity approximations (S-M) — item 13 adds real 26.3 physics and
   interpolation for leashes, fishing, boats, minecarts, conduit particles and
   displays (display silence exact); remaining limits are in
   `docs/parity-audit-26.3.md` gap 2. Owners: `boats263.js`, `minecarts263.js`,
   `fishing263.js`, `leash263.js`, `area-cloud263.js`, `conduit263.js`,
   `display263.js`, `frames-paintings263.js`, `app/js/game/other-entities263.js`,
   `app/js/render/other-entities263.js`.
3. Sound approximations and loops (S-M) — closed in item 12: real 26.3 loop
   manager, closest real sound events, jukebox 1010/1011 with 22-song registry,
   crossbow/beacon timeline, fake UI clicks removed (`sound-loops263.js`,
   `jukeboxSongs263.js`, `sound.js`, `server.js`).
4. Entity metadata approximations (S) — closed in item 12 for the tracked
   gaps (tropical fish packed variant, painting/cloud holder ids).
5. Tag approximations (S) — closed in item 12: 20 registries / 883 tags, 470
   exact tool-required blocks, villager food, 33 temptation tags,
   `skeleton_horse` 148 in Rust `skeletons` loot. Item 13 confirms tag numeric
   ids are not stored: the 26.3 client jar has no numeric tag-id report
   (`registries.json`) and `TagNetworkSerialization` keys tags by resource
   location while its numeric lists are registry entry ids, not tag ids;
   resource-name tags with resolved member lists are the closest real
   alternative.
6. Decorated pot behaviours (S) — closed in item 12 (wobble, clicks/sounds,
   comparator by item, brushing, 6 archaeology tables).
7. Chiseled bookshelf and hanging signs (S-M) — closed in item 12 for block
   entities/base behaviour, and item 13 adds real hanging-sign block models
   (wall, ceiling, chains) with front/back editing and per-item bookshelf
   spines (`hanging-sign263.js`, `chiseled-bookshelf263.js`, `gen-textures.js`,
   `bookshelfSigns263.js`, `server.js`, `tile-renderer.js`, `sign.js`; gates
   `test-hanging-signs263` 328, `test-chiseled-bookshelf263` 297).
8. Legacy inline item defaults (S) — closed in item 12 (real 26.3 component
   defaults via `itemDefaults263.js`; inline defaults removed).
9. Recipe tag rebuild (S) — closed in item 12 (`build-data263.mjs --check`,
    236 real item tags, 49 tag refs, 0 unresolved).
10. In-repo rebuild without the client jar (S-M) — `tools/build-live-blocks263.mjs`,
    `tools/build-live-items263.mjs`, `tools/build-loot-tables.mjs`,
    `tools/build-tags263.mjs`, `tools/build-sound-events263.mjs`,
    `tools/build-entity-metadata263.mjs`, `tools/enrich-legacy-items263.mjs`.
11. Template and fossil features (S) - closed in item 14 — all 373 placed
    entries run in the Rust kernel (`rustcore/src/features_tpl.rs`, 373/373
    supported in `mc263-features.bin`) on the exact JS-equivalent algorithm;
    the JS `features-gap-g3-263.js`/`features-gap-g4-263.js` path remains the
    exact fallback. `tools/build-feature-tables.mjs`, `template263.js`,
    `features263.js`, `rustcore/src/features.rs`, `features_gap.rs`.
