# 26.3 fixture summary — trial chambers and abandoned camps

Source: `tests/fixtures/263-data/data/minecraft/worldgen/**`, biome tags in
`app/data/gen263.json`. No `.nbt` templates are in the repo; template pools only give
locations, weights, projections and processor references.

## Structure sets (placement)

### `trial_chambers.json`
```json
{"placement":{"type":"minecraft:random_spread","salt":94251327,"separation":12,"spacing":34},
 "structures":[{"structure":"minecraft:trial_chambers","weight":1}]}
```

### `abandoned_camp.json`
```json
{"placement":{"type":"minecraft:random_spread","salt":91231127,"separation":8,"spacing":37},
 "structures":[ ... 18 entries, all weight 1 ... ]}
```
Entry order (must be kept): `bamboo_jungle, birch_forest, cherry_grove, dappled_forest,
flower_forest, forest, meadow, old_growth_pine_taiga, old_growth_birch_forest,
old_growth_spruce_taiga, pale_garden, savanna, snowy_taiga, sparse_jungle, swamp, taiga,
windswept_forest, wooded_badlands`. Every name is prefixed `minecraft:abandoned_camp_`.

## Structures

### `trial_chambers.json`
- `type: minecraft:jigsaw`
- `biomes: #minecraft:has_structure/trial_chambers`
- `start_pool: minecraft:trial_chambers/chamber/end`
- `size: 20`, `max_distance_from_center: 116`
- `start_height`: uniform inclusive, min `absolute -40`, max `absolute -20`
- `terrain_adaptation: encapsulate`, `use_expansion_hack: false`
- `step: underground_structures`, `liquid_settings: ignore_waterlogging`, `dimension_padding: 10`
- `spawn_overrides`: all categories with `bounding_box: piece`, `spawns: []`
- `pool_aliases` (aliases resolved at pool selection):
  - `random_group`: 3 groups weight 1:
    - `trial_chambers/spawner/contents/ranged -> ranged/skeleton`, `contents/slow_ranged -> slow_ranged/skeleton`
    - same for `stray`
    - same for `poison_skeleton`
  - `random`: `contents/melee` -> `melee/zombie|husk|spider` (weight 1 each)
  - `random`: `contents/small_melee` -> `small_melee/slime|cave_spider|silverfish|baby_zombie` (weight 1 each)

### `abandoned_camp_<variant>.json` (all 18 variants identical except fields below)
- `type: minecraft:jigsaw`
- `biomes: #minecraft:has_structure/abandoned_camp_<variant>`
- `start_pool: minecraft:abandoned_camp/tent/<variant>`
- `max_distance_from_center: 80`, `size: 2`
- `start_height: {absolute: 0}`, `project_start_to_heightmap: WORLD_SURFACE_WG`
- `terrain_adaptation: beard_thin`, `use_expansion_hack: true`
- `step: surface_structures`, `spawn_overrides: {}`

## Biome tags (`app/data/gen263.json` → `biomeTags`)

- `minecraft:has_structure/trial_chambers` (55 biomes): mushroom_fields, deep_frozen_ocean,
  frozen_ocean, deep_cold_ocean, cold_ocean, deep_ocean, ocean, deep_lukewarm_ocean,
  lukewarm_ocean, warm_ocean, stony_shore, swamp, mangrove_swamp, snowy_slopes, snowy_plains,
  snowy_beach, windswept_gravelly_hills, grove, windswept_hills, snowy_taiga, windswept_forest,
  taiga, plains, meadow, beach, forest, old_growth_spruce_taiga, flower_forest, birch_forest,
  dark_forest, pale_garden, savanna_plateau, savanna, jungle, badlands, desert, wooded_badlands,
  jagged_peaks, stony_peaks, frozen_river, river, ice_spikes, dappled_forest,
  old_growth_pine_taiga, sunflower_plains, old_growth_birch_forest, sparse_jungle,
  bamboo_jungle, eroded_badlands, windswept_savanna, cherry_grove, frozen_peaks,
  dripstone_caves, lush_caves, sulfur_caves.
- Each `minecraft:has_structure/abandoned_camp_<variant>` has exactly one biome: `<variant>`
  (18 tags, e.g. `abandoned_camp_taiga` -> `["taiga"]`, `abandoned_camp_dappled_forest` ->
  `["dappled_forest"]`, etc.).

## Processors

Only one processor list applies to these sets:
`processor_list/trial_chambers_copper_bulb_degradation.json` (referenced by string
`"processors": "minecraft:trial_chambers_copper_bulb_degradation"` in `corridor/slices.json`,
`corridor.json`, `hallway.json`, `chambers/end.json`, `chamber/end.json`,
`chamber/entrance_cap.json`):
1. `minecraft:rule`, rules checked in order:
   - input `minecraft:waxed_copper_bulb`, `random_block_match` probability `0.1`
     -> `waxed_oxidized_copper_bulb` `{lit:"true",powered:"false"}`
   - probability `0.33333334` -> `waxed_weathered_copper_bulb` `{lit:"true",powered:"false"}`
   - probability `0.5` -> `waxed_exposed_copper_bulb` `{lit:"true",powered:"false"}`
   - (default stays `waxed_copper_bulb`)
2. `minecraft:protected_blocks` value `#minecraft:features_cannot_replace`.

All other pool elements have `processors: {"processors": []}` (no-op).

## Abandoned camp pools (`template_pool/abandoned_camp/**`)

Total 57 files: 18 `camp/*`, 18 `tent/*`, 21 `trees/*`.

### `abandoned_camp/tent/<variant>.json` — 18 files, each 10 elements
Every variant has exactly 10 `minecraft:legacy_single_pool_element`, all weight 1, projection
rigid, no processors:
`minecraft:abandoned_camp/tent/<variant>/tent_<variant>_1` ... `_10`.
Fallback `minecraft:empty`.

### `abandoned_camp/camp/<variant>.json` — 18 files, each 49 elements
Every variant has 49 `minecraft:legacy_single_pool_element`, all weight 1, rigid, no processors.
Fixed order (same for every variant):
- indices 0..14: `minecraft:abandoned_camp/camp/default/campsite_default_chest_1` .. `_15`
- indices 15..29: `minecraft:abandoned_camp/camp/default/campsite_default_barrel_1` .. `_15`
- indices 30..44: `minecraft:abandoned_camp/camp/default/campsite_default_special_1` .. `_15`
- indices 45..48: `minecraft:abandoned_camp/camp/<variant>/campsite_<variant>_1` .. `_4`
Fallback `minecraft:empty`.
(So `rng.nextInt(49)` selects: 0-14 chest camp, 15-29 barrel camp, 30-44 special camp,
45-48 biome-specific camp.)

### `abandoned_camp/trees/*.json` — 21 files, `minecraft:feature_pool_element` (not templates)
Each file has 1 element, weight 1, `projection: rigid`, fallback `minecraft:empty`, with a
single `feature`:
| pool file | feature |
|---|---|
| acacia | `minecraft:acacia_checked` |
| bamboo | `minecraft:bamboo_in_structure` |
| birch | `minecraft:birch_checked` |
| birch_bees | `minecraft:birch_bees_002` |
| cherry | `minecraft:cherry_checked` |
| cherry_bees | `minecraft:cherry_bees_005` |
| fancy_oak | `minecraft:fancy_oak_checked` |
| fancy_oak_bees | `minecraft:fancy_oak_bees_002` |
| jungle | `minecraft:jungle_tree` |
| mega_jungle | `minecraft:mega_jungle_tree_checked` |
| mega_pine | `minecraft:mega_pine_checked` |
| oak | `minecraft:oak_checked` |
| orange_poplar | `minecraft:orange_poplar` |
| pale_oak | `minecraft:pale_oak_checked` |
| pine | `minecraft:pine_checked` |
| red_poplar | `minecraft:red_poplar` |
| spruce | `minecraft:spruce_checked` |
| spruce_on_snow | `minecraft:spruce_on_snow` |
| super_birch_bees | `minecraft:super_birch_bees_0002` |
| thick_spruce | `minecraft:mega_spruce_checked` |
| yellow_poplar | `minecraft:yellow_poplar` |

## Trial chambers pools (`template_pool/trial_chambers/**`)

All single pool elements are rigid and weight 1 unless listed; `empty_pool_element` entries are
real weighted entries with no location. Spawner pools are listed separately below.

### Start / top level
- `chamber/end` (2): `corridor/end_1`, `corridor/end_2` (both processor
  `trial_chambers_copper_bulb_degradation`).
- `chambers/end` (4, fallback `hallway/fallback`, processor degradation):
  `chamber/chamber_1`, `chamber/assembly`, `chamber/eruption`, `chamber/slanted`.
- `chamber/entrance_cap` (1): `chamber/entrance_cap` (processor degradation).
- `corridor` (9, degradation except `second_plate`): `corridor/second_plate`,
  `intersection/intersection_1..3`, `corridor/first_plate`, `corridor/atrium_1`,
  `corridor/entrance_1..3`.
- `corridor/slices` (8, all degradation, weights): `straight_1`(1), `straight_2`(2),
  `straight_3`(2), `straight_4`(2), `straight_5`(2), `straight_6`(2), `straight_7`(1),
  `straight_8`(2).
- `corridor.json` is the pool file above; there is no `corridor/straight` per-piece file list
  beyond these 8 slices.
- `hallway` (30, fallback `hallway/fallback`, degradation on elements):
  `hallway/corridor_connector_1`, `hallway/upper_hallway_connector`,
  `hallway/lower_hallway_connector`, `hallway/rubble`, `chamber/chamber_1`(w150),
  `chamber/chamber_2`(150), `chamber/chamber_4`(150), `chamber/chamber_8`(150),
  `chamber/assembly`(150), `chamber/eruption`(150), `chamber/slanted`(150),
  `chamber/pedestal`(150), `hallway/rubble_chamber`(10), `hallway/rubble_chamber_thin`(1),
  `hallway/cache_1`(1), `hallway/left_corner`(1), `hallway/right_corner`(1),
  `hallway/corner_staircase`(1), `hallway/corner_staircase_down`(1),
  `hallway/long_straight_staircase`(1), `hallway/long_straight_staircase_down`(1),
  `hallway/straight`(1), `hallway/straight_staircase`(1),
  `hallway/straight_staircase_down`(1), `hallway/trapped_staircase`(1),
  `hallway/encounter_1`..`encounter_5` (each 1). All weights 1 unless shown.
- `hallway/fallback` (4): `hallway/rubble`, `rubble_chamber`, `rubble_thin`,
  `rubble_chamber_thin`.

### Atrium / chambers / addons / decor / dispensers / chests / reward
- `atrium` (7): `corridor/atrium/bogged_relief`, `breeze_relief`, `spiral_relief`,
  `spider_relief`, `grand_staircase_1`, `grand_staircase_2`, `grand_staircase_3`.
- `chamber/assembly` (21): `full_column`(2), `cover_1`..`cover_6`(2), `cover_7`(5),
  `platform_1`(2), `spawner_1`(1), `hanging_1`(2), `hanging_2`(1), `hanging_3`(2),
  `hanging_4`(2), `hanging_5`(4), `left_staircase_1..3`(1 each),
  `right_staircase_1..3`(1 each). All under `trial_chambers/chamber/assembly/`.
- `chamber/eruption` (10, all w1): `center_1`, `breeze_slice_1`, `slice_1..3`,
  `quadrant_1..5` under `chamber/eruption/`.
- `chamber/pedestal` (14): `center_1`(1), `slice_1`(1), `slice_2..5`(3 each),
  `ominous_slice_1`(1), `quadrant_1..3`(1 each), and `chamber/slanted/quadrant_1..4`(1 each).
- `chamber/slanted` (13, all w1): `center`, `hallway_1..3`, `quadrant_1..4`, `ramp_1..4`,
  `ominous_upper_arm_1`.
- `chamber/addon` (10, all w1): `full_stacked_walkway`, `full_stacked_walkway_2`,
  `full_corner_column`, `grate_bridge`, `hanging_platform`, `short_grate_platform`,
  `short_platform`, `lower_staircase_down`, `walkway_with_bridge_1`, `c1_breeze`.
- `corridors/addon/lower` (6): `empty`(8), `corridor/addon/staircase`, `wall`,
  `ladder_to_middle`, `arrow_dispenser`, `bridge_lower`(2).
- `corridors/addon/middle` (3): `empty`(8), `corridor/addon/open_walkway`(2),
  `walled_walkway`(1).
- `corridors/addon/middle_upper` (6): `empty`(6), `corridor/addon/open_walkway_upper`(2),
  `chandelier_upper`(1), `decoration_upper`(1), `head_upper`(1), `reward_upper`(1).
- `decor` (12): `empty`(22), `decor/empty_pot`(2), `dead_bush_pot`(2), `undecorated_pot`(10),
  `flow_pot`(1), `guster_pot`(1), `scrape_pot`(1), `candle_1..4`(1 each), `barrel`(2).
- `decor/bed` (16): `decor/white_bed`..`magenta_bed` (15 colors, w3 each) and `pink_bed`(1).
- `decor/chamber` (2): `empty`(4), `decor/undecorated_pot`(1).
- `decor/disposal` (1): `decor/disposal`.
- `dispensers/chamber` (4): `empty`(1), `dispensers/chamber`, `wall_dispenser`,
  `floor_dispenser`.
- `entrance` (3): `corridor/addon/display_1..3`.
- `chests/supply` (1): `chests/connectors/supply`.
- `chests/contents/supply` (1): `chests/supply`.
- `reward/all` (1): `reward/vault`; `reward/contents/default` (1): `reward/vault`;
  `reward/ominous_vault` (1): `reward/ominous_vault`.

### Spawner pools (aliases resolve `contents/*` at runtime)
- `spawner/all` (3): `spawner/connectors/ranged`, `connectors/melee`, `connectors/small_melee`.
- `spawner/breeze` (1): `spawner/connectors/breeze`.
- `spawner/melee` (1): `spawner/connectors/melee`;
  `spawner/melee/{zombie,husk,spider}` (1 each): `spawner/melee/<mob>`.
- `spawner/ranged` (1): `connectors/ranged`; `spawner/ranged/{skeleton,stray,poison_skeleton}`
  (1 each): `spawner/ranged/<mob>`.
- `spawner/slow_ranged` (1): `connectors/slow_ranged`;
  `spawner/slow_ranged/{skeleton,stray,poison_skeleton}` (1 each).
- `spawner/small_melee` (1): `connectors/small_melee`;
  `spawner/small_melee/{slime,cave_spider,silverfish,baby_zombie}` (1 each).
- `spawner/contents/breeze` (1): `spawner/breeze/breeze`.
(All referenced connector/content template locations are listed here as `location` strings; no
NBT is present, so entities/loot tables inside spawner/vault/chest templates are not in the
repo fixtures.)

## Block state notes for implementers (from `app/data/mc263-blocks.json`)
- `trial_spawner`: states `ominous` bool, `trial_spawner_state` enum
  `[inactive, waiting_for_players, active, waiting_for_reward_ejection, ejecting_reward, cooldown]`
  (id 1275, states 35507..35518, default 35513).
- `vault`: states `facing` `[north,south,west,east]`, `ominous` bool, `vault_state` enum
  `[inactive, active, unlocking, ejecting]` (id 1276, states 35519..35550, default 35523).
- `chest`: states `facing`, `type [single,left,right]`, `waterlogged` (id 245).
- `dispenser`: states `facing` 6 dirs, `triggered` bool.
- `waxed_copper_bulb` states `lit`, `powered` (id 1194, states 32909..32912, default 32912 =
  lit=true, powered=false).
- `copper_door`/`waxed_copper_door` states facing/half/hinge/open/powered; `copper_trapdoor`
  facing/half/open/powered/waterlogged.
- `pale_oak_planks` id 21, default state 25; `pale_oak_log`/`pale_oak_leaves` exist in 26.3
  registry.
