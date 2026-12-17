# 26.3 structure inventory vs live generator (task 1)

Probe: `node tests/probe-structures263.mjs [--root <repo>] [--seeds 62,42,0,263] [--radius 48] [--json] [--no-structures2]`.
The checked-in script reads the fixture data under
`tests/fixtures/263-data/data/minecraft/worldgen/{structure_set,structure}` and compares it with:

- the implemented sets in `app/js/local/vanilla26/structures263.js` (`SETS`, live Rust `structures26` + JS fallback), and
- the types in `rustcore/src/structures2.rs` / `structures2-wasm263.js` (live Rust bridge, no JS fallback).

It then probes the live generator (`createGenerator263Adapter`) on real seeds:
`structures263` starts are queried from the live `raw.structureCtx` for every chunk in a
`(2*radius+1)^2` square around the origin (radius 48 = 97x97 chunks); `structures2` overworld
starts are queried through the same wasm bridge the generator uses, searching potential chunks
out to 512 chunks and checking up to 8 biome-matching candidates per set. Nether/end sets are
not probed by this script (they are covered by `rustcore/tools/structures2-diff.mjs`).

## Fixture inventory

- **21 structure sets**, **52 structure types**, **52 entries** (every type belongs to exactly one set; no unknown types or entries).
- Baseline `e6c136b`: `structures263.js` has **12 sets / 25 entries**; `structures2` has **8 types / 7 sets**.
- **Missing before this work: 2 sets / 19 entries**
  - `trial_chambers` — 1 entry: `minecraft:trial_chambers`
  - `abandoned_camp` — 18 entries: `abandoned_camp_bamboo_jungle`, `abandoned_camp_birch_forest`,
    `abandoned_camp_cherry_grove`, `abandoned_camp_dappled_forest`, `abandoned_camp_flower_forest`,
    `abandoned_camp_forest`, `abandoned_camp_meadow`, `abandoned_camp_old_growth_pine_taiga`,
    `abandoned_camp_old_growth_birch_forest`, `abandoned_camp_old_growth_spruce_taiga`,
    `abandoned_camp_pale_garden`, `abandoned_camp_savanna`, `abandoned_camp_snowy_taiga`,
    `abandoned_camp_sparse_jungle`, `abandoned_camp_swamp`, `abandoned_camp_taiga`,
    `abandoned_camp_windswept_forest`, `abandoned_camp_wooded_badlands`

### All 21 sets (fixture placement + entries + baseline coverage)

| Set | Placement (salt / spacing / separation, spread) | Entries | Baseline coverage |
|---|---|---|---|
| abandoned_camp | 91231127 / 37 / 8 linear | 18 abandoned_camp_* variants | **missing** |
| ancient_cities | 20083232 / 24 / 8 linear | ancient_city | structures2 |
| buried_treasures | 0 / 1 / 0 linear, freq 0.01 legacy_type_2 | buried_treasure | structures263 |
| desert_pyramids | 14357617 / 32 / 8 linear | desert_pyramid | structures263 |
| end_cities | 10387313 / 20 / 11 triangular | end_city | structures2 |
| igloos | 14357618 / 32 / 8 linear | igloo | structures263 |
| jungle_temples | 14357619 / 32 / 8 linear | jungle_pyramid | structures263 |
| mineshafts | 0 / 1 / 0 linear, freq 0.004 legacy_type_3 | mineshaft, mineshaft_mesa | structures263 |
| nether_complexes | 30084232 / 27 / 4 linear | fortress (w2), bastion_remnant (w3) | structures2 |
| nether_fossils | 14357921 / 2 / 1 linear | nether_fossil | structures2 |
| ocean_monuments | 10387313 / 32 / 5 triangular | monument | structures263 |
| ocean_ruins | 14357621 / 20 / 8 linear | ocean_ruin_cold, ocean_ruin_warm | structures263 |
| pillager_outposts | 165745296 / 32 / 8 linear, freq 0.2 legacy_type_1, exclusion villages 10 | pillager_outpost | structures263 |
| ruined_portals | 34222645 / 40 / 15 linear | ruined_portal, _desert, _jungle, _swamp, _mountain, _ocean, _nether | structures263 |
| shipwrecks | 165745295 / 24 / 4 linear | shipwreck, shipwreck_beached | structures263 |
| strongholds | concentric_rings count 128, distance 32, spread 3, salt 0 | stronghold | structures2 |
| swamp_huts | 14357620 / 32 / 8 linear | swamp_hut | structures263 |
| trail_ruins | 83469867 / 34 / 8 linear | trail_ruins | structures2 |
| trial_chambers | 94251327 / 34 / 12 linear | trial_chambers | **missing** |
| villages | 10387312 / 34 / 8 linear | village_plains, _desert, _savanna, _snowy, _taiga | structures263 |
| woodland_mansions | 10387319 / 80 / 20 triangular | mansion | structures2 |

### All 52 structure types

- structures263 (25): mineshaft, mineshaft_mesa, buried_treasure, desert_pyramid, jungle_pyramid,
  igloo, swamp_hut, monument, ocean_ruin_cold, ocean_ruin_warm, shipwreck, shipwreck_beached,
  ruined_portal, ruined_portal_desert, ruined_portal_jungle, ruined_portal_swamp,
  ruined_portal_mountain, ruined_portal_ocean, ruined_portal_nether, pillager_outpost,
  village_plains, village_desert, village_savanna, village_snowy, village_taiga.
- structures2 (8): stronghold, ancient_city, mansion, trail_ruins, fortress, bastion_remnant,
  nether_fossil, end_city. (No JS fallback: `?structures2=js` skips these types.)
- missing at baseline (19): trial_chambers + the 18 abandoned_camp_* variants listed above.

## Baseline probe output (`--root external/baseline`, commit e6c136b)

```
fixture: 21 sets, 52 types, 52 entries
structures263 sets: 12 (25 entries); structures2 types: 8
missing sets: abandoned_camp, trial_chambers
missing entries (19): abandoned_camp_bamboo_jungle, abandoned_camp_birch_forest, abandoned_camp_cherry_grove, abandoned_camp_dappled_forest, abandoned_camp_flower_forest, abandoned_camp_forest, abandoned_camp_meadow, abandoned_camp_old_growth_pine_taiga, abandoned_camp_old_growth_birch_forest, abandoned_camp_old_growth_spruce_taiga, abandoned_camp_pale_garden, abandoned_camp_savanna, abandoned_camp_snowy_taiga, abandoned_camp_sparse_jungle, abandoned_camp_swamp, abandoned_camp_taiga, abandoned_camp_windswept_forest, abandoned_camp_wooded_badlands, trial_chambers

set | entries | covered | via | starts per seed
abandoned_camp | 18 | NO | none | 62:0 42:0 0:0 263:0
ancient_cities | 1 | yes | structures2 | 62:8 42:8 0:8 263:8
buried_treasures | 1 | yes | structures263 | 62:3 42:3 0:8 263:5
desert_pyramids | 1 | yes | structures263 | 62:0 42:0 0:0 263:0
end_cities | 1 | yes | structures2 | 62:0 42:0 0:0 263:0
igloos | 1 | yes | structures263 | 62:0 42:0 0:0 263:2
jungle_temples | 1 | yes | structures263 | 62:0 42:0 0:0 263:0
mineshafts | 2 | yes | structures263 | 62:27 42:39 0:31 263:28
nether_complexes | 2 | yes | structures2 | 62:0 42:0 0:0 263:0
nether_fossils | 1 | yes | structures2 | 62:0 42:0 0:0 263:0
ocean_monuments | 1 | yes | structures263 | 62:0 42:0 0:0 263:0
ocean_ruins | 2 | yes | structures263 | 62:13 42:10 0:6 263:1
pillager_outposts | 1 | yes | structures263 | 62:0 42:0 0:0 263:0
ruined_portals | 7 | yes | structures263 | 62:6 42:4 0:5 263:5
shipwrecks | 2 | yes | structures263 | 62:12 42:4 0:6 263:0
strongholds | 1 | yes | structures2 | 62:0 42:0 0:0 263:0
swamp_huts | 1 | yes | structures263 | 62:0 42:1 0:0 263:0
trail_ruins | 1 | yes | structures2 | 62:8 42:8 0:8 263:8
trial_chambers | 1 | NO | none | 62:0 42:0 0:0 263:0
villages | 5 | yes | structures263 | 62:0 42:1 0:1 263:3
woodland_mansions | 1 | yes | structures2 | 62:2 42:2 0:3 263:1

seed 62: structures263 starts=61 [buried_treasure=3, mineshaft=27, shipwreck=11, ocean_ruin_cold=13, ruined_portal_ocean=5, shipwreck_beached=1, ruined_portal=1] structures2 starts=18 [ancient_city=8, trail_ruins=8, mansion=2] (35381 ms, radius 48 chunks)
seed 42: structures263 starts=62 [mineshaft=39, ruined_portal=2, village_plains=1, shipwreck=4, buried_treasure=3, ocean_ruin_cold=10, ruined_portal_swamp=1, swamp_hut=1, ruined_portal_ocean=1] structures2 starts=18 [ancient_city=8, trail_ruins=8, mansion=2] (38324 ms, radius 48 chunks)
seed 0: structures263 starts=57 [mineshaft=31, shipwreck=4, ocean_ruin_warm=3, ocean_ruin_cold=3, buried_treasure=8, ruined_portal_ocean=2, ruined_portal=2, shipwreck_beached=2, village_savanna=1, ruined_portal_jungle=1] structures2 starts=19 [ancient_city=8, trail_ruins=8, mansion=3] (38704 ms, radius 48 chunks)
seed 263: structures263 starts=44 [mineshaft=28, igloo=2, ruined_portal=3, ruined_portal_mountain=1, village_plains=3, buried_treasure=5, ruined_portal_ocean=1, ocean_ruin_cold=1] structures2 starts=17 [ancient_city=8, trail_ruins=8, mansion=1] (44521 ms, radius 48 chunks)
```

Notes on the counts:

- `structures263` counts are exact starts anchored in the 97x97 chunk square around the origin.
  A `0` means the biome/region did not occur in that square, not that the set is unimplemented
  (for example desert_pyramids, jungle_temples, ocean_monuments and pillager_outposts are
  implemented in `structures263.js` but absent from this square on these seeds).
- `structures2` counts are capped at 8 checked biome-matching candidates per overworld set
  (`8` means "at least 8 found"). Nether/end sets (`nether_complexes`, `nether_fossils`,
  `end_cities`) are not probed here; `node rustcore/tools/structures2-diff.mjs --quick` on the
  same baseline passes 61 checks with 0 failures and reports real starts: seed 42 stronghold
  chunk -26,-142, ancient_city 226,-252, trail_ruins 191,-315, mansion 670,-387, fortress
  -107,-101, bastion_remnant -10,-102, nether_fossil 28,-108, end_city -76,-98.
- Strongholds use concentric rings far from the origin, so the local square probe finds 0;
  the structures2-diff sample above shows the live stronghold start.

## Current work tree (after the new sets were added)

`node tests/probe-structures263.mjs` (seeds 62, 42, 0, 263; radius 48 chunks) now reports:

```
fixture: 21 sets, 52 types, 52 entries
structures263 sets: 14 (44 entries); structures2 types: 8
missing sets: none
missing entries (0): none

set | entries | covered | via | starts per seed
abandoned_camp | 18 | yes | structures263 | 62:1 42:1 0:4 263:2
ancient_cities | 1 | yes | structures2 | 62:8 42:8 0:8 263:8
buried_treasures | 1 | yes | structures263 | 62:3 42:3 0:8 263:5
desert_pyramids | 1 | yes | structures263 | 62:0 42:0 0:0 263:0
end_cities | 1 | yes | structures2 | 62:0 42:0 0:0 263:0
igloos | 1 | yes | structures263 | 62:0 42:0 0:0 263:2
jungle_temples | 1 | yes | structures263 | 62:0 42:0 0:0 263:0
mineshafts | 2 | yes | structures263 | 62:27 42:39 0:31 263:28
nether_complexes | 2 | yes | structures2 | 62:0 42:0 0:0 263:0
nether_fossils | 1 | yes | structures2 | 62:0 42:0 0:0 263:0
ocean_monuments | 1 | yes | structures263 | 62:1 42:0 0:0 263:0
ocean_ruins | 2 | yes | structures263 | 62:13 42:10 0:6 263:1
pillager_outposts | 1 | yes | structures263 | 62:0 42:0 0:0 263:0
ruined_portals | 7 | yes | structures263 | 62:6 42:4 0:5 263:5
shipwrecks | 2 | yes | structures263 | 62:12 42:4 0:6 263:0
strongholds | 1 | yes | structures2 | 62:0 42:0 0:0 263:0
swamp_huts | 1 | yes | structures263 | 62:0 42:1 0:0 263:0
trail_ruins | 1 | yes | structures2 | 62:8 42:8 0:8 263:8
trial_chambers | 1 | yes | structures263 | 62:10 42:8 0:8 263:8
villages | 5 | yes | structures263 | 62:0 42:1 0:1 263:3
woodland_mansions | 1 | yes | structures2 | 62:2 42:2 0:3 263:1

seed 62: structures263 starts=73 [buried_treasure=3, mineshaft=27, shipwreck=11, ocean_ruin_cold=13, ruined_portal_ocean=5, abandoned_camp_old_growth_birch_forest=1, shipwreck_beached=1, trial_chambers=10, monument=1, ruined_portal=1] structures2 starts=18 [ancient_city=8, trail_ruins=8, mansion=2] (42169 ms, radius 48 chunks)
seed 42: structures263 starts=71 [mineshaft=39, ruined_portal=2, trial_chambers=8, village_plains=1, shipwreck=4, buried_treasure=3, ocean_ruin_cold=10, ruined_portal_swamp=1, abandoned_camp_swamp=1, swamp_hut=1, ruined_portal_ocean=1] structures2 starts=18 [ancient_city=8, trail_ruins=8, mansion=2] (41438 ms, radius 48 chunks)
seed 0: structures263 starts=69 [mineshaft=31, shipwreck=4, ocean_ruin_warm=3, ocean_ruin_cold=3, buried_treasure=8, trial_chambers=8, ruined_portal_ocean=2, abandoned_camp_forest=2, ruined_portal=2, shipwreck_beached=2, abandoned_camp_savanna=2, village_savanna=1, ruined_portal_jungle=1] structures2 starts=19 [ancient_city=8, trail_ruins=8, mansion=3] (39270 ms, radius 48 chunks)
seed 263: structures263 starts=54 [abandoned_camp_forest=1, mineshaft=28, igloo=2, abandoned_camp_old_growth_birch_forest=1, trial_chambers=8, ruined_portal=3, ruined_portal_mountain=1, village_plains=3, buried_treasure=5, ruined_portal_ocean=1, ocean_ruin_cold=1] structures2 starts=17 [ancient_city=8, trail_ruins=8, mansion=1] (40724 ms, radius 48 chunks)
```

All 21 sets / 52 entries are covered (14 sets / 44 entries in structures263 + 7 sets / 8
entries in structures2). The new sets place real starts on all four seeds: `trial_chambers`
10/8/8/8 and `abandoned_camp` 1/1/4/2 starts on seeds 62/42/0/263 (camp variants seen:
old_growth_birch_forest, swamp, forest, savanna).
