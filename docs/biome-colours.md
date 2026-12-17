# Vanilla 26.3 biome colours (`app/data/mc263-biomes.json`)

Status: 2026-12-17. 67 biomes: 57 Overworld, 5 Nether, 5 End (ids 0..66).

## Sources

No value in `app/data/mc263-biomes.json` is invented. The table was originally
generated from the 26.3 jar biome report (it already matched the 26.3 data
below for every grass/foliage/dry-foliage/water/water-fog/sky/fog override and
for the Overworld dimension defaults). It was cross-checked and completed
against the 26.3 vanilla data files checked into this repo:

- `tests/fixtures/263-data/data/minecraft/worldgen/biome/<name>.json` (all 67
  biomes; `temperature`, `downfall`, `has_precipitation`, `effects.*` and the
  `minecraft:visual/*` entries of `attributes`).
- `tests/fixtures/263-data/data/minecraft/dimension_type/{overworld,
  overworld_caves,the_nether,the_end}.json` (dimension-level visual defaults:
  `minecraft:visual/sky_color`, `fog_color`, `cloud_color`,
  `cloud_height`, ...).

Hex colours from those files are stored as decimal integers. Alpha, where a
vanilla colour carries it, stays in the high byte (`#ccffffff` ->
`3439329279`), so `(c >> 16) & 255`, `(c >> 8) & 255`, `c & 255` still read
red, green and blue.

## Field semantics

`effects` mixes two kinds of entries on purpose, matching how the 26.3 tint
code in `app/js/render/tint263.js` reads them:

| Field | Presence | Meaning |
|---|---|---|
| `grass_color` | sparse override (7 biomes) | Explicit vanilla `effects.grass_color`. When absent, sample the shared grass colormap with `temperature` and `rainfall` (`downfall`). |
| `foliage_color` | sparse override (8 biomes) | Explicit vanilla `effects.foliage_color`. When absent, sample the shared foliage colormap. |
| `dry_foliage_color` | sparse override (5 biomes) | Explicit vanilla `effects.dry_foliage_color`. When absent, fall back to the foliage colour (vanilla dry-foliage default). |
| `grass_color_modifier` | sparse (3 biomes) | `"swamp"` for `swamp` and `mangrove_swamp` (noise-based two-colour mix), `"dark_forest"` for `dark_forest`. Absent means no modifier. |
| `water_color` | all 67 biomes | Effective vanilla `effects.water_color` (all 26.3 biome files define it explicitly). |
| `water_fog_color` | all 67 biomes | Effective value: biome `minecraft:visual/water_fog_color` override, else the shared default `#050533` (`329011`). |
| `sky_color` | all 67 biomes | Effective value: biome `minecraft:visual/sky_color` override, else the dimension default (`#78a7ff` Overworld, `#000000` End). Nether keeps the jar report's default `#6eb1ff` (the Nether does not render a sky). |
| `fog_color` | all 67 biomes | Effective value: biome `minecraft:visual/fog_color` override, else the dimension default (`#c0d8ff` Overworld, `#181318` End). Nether biomes all override `fog_color`. |
| `cloud_color` | all 67 biomes | Effective value of `minecraft:visual/cloud_color`: `#ccffffff` (ARGB, `3439329279`). In 26.3 this is a dimension attribute (Overworld `#ccffffff`); no biome overrides it. Nether/End do not define it and do not draw clouds; they carry the same shared value so every biome has a colour. |
| `water_fog_end_distance` | `swamp`, `mangrove_swamp` | Vanilla 26.3 visual modifier (multiply `0.85`). |

Biome climate fields: `temperature` is the vanilla base temperature (stored as
the Java float value, e.g. `0.800000011920929` for plains) and `rainfall` is
vanilla `downfall`. All 57 Overworld biomes carry both; Nether and End biomes
carry the vanilla values from their JSON too. `has_precipitation` is vanilla
`has_precipitation`; `precipitation` is `"rain" | "snow" | "none"` (snow when
the biome is cold, as the game's rain/snow split expects).

## What changed in this pass

- Added `cloud_color` to all 67 biomes (`3439329279` = `#ccffffff`). It was
  absent before (0/67).
- Updated End `fog_color` from `#a080a0` (old default) to the 26.3
  `the_end` dimension value `#181318` (`1577752`) for `the_end`,
  `end_barrens`, `end_highlands`, `end_midlands`, `small_end_islands`.
- Added `water_fog_end_distance: 0.85` for `swamp` and `mangrove_swamp`.
- Refreshed the top-level `source` note.
- Everything else (temperature, rainfall, precipitation, explicit grass /
  foliage / dry-foliage / water overrides, grass modifiers, Overworld and
  Nether sky/fog/water-fog overrides and defaults) already matched the 26.3
  files and is unchanged.

## Anchor values (decimal)

The temperature and rainfall columns below are rounded for reading; the JSON
stores the vanilla Java float values (for example plains `temperature` is
`0.800000011920929` and `rainfall` is `0.4000000059604645`).


| Biome | temp | rainfall | grass | foliage | dry foliage | modifier | water | water fog | sky | fog | cloud |
|---|---:|---:|---|---|---|---|---|---|---|---|---|
| plains | 0.8 | 0.4 | colormap | colormap | - | - | 4159204 | 329011 | 7907327 | 12638463 | 3439329279 |
| desert | 2.0 | 0.0 | colormap | colormap | - | - | 4159204 | 329011 | 7254527 | 12638463 | 3439329279 |
| swamp | 0.8 | 0.9 | colormap | 6975545 | 8082228 | swamp | 6388580 | 2302743 | 7907327 | 12638463 | 3439329279 |
| badlands | 2.0 | 0.0 | 9470285 | 10387789 | - | - | 4159204 | 329011 | 7254527 | 12638463 | 3439329279 |
| cherry_grove | 0.5 | 0.8 | 11983713 | 11983713 | - | - | 6141935 | 6141935 | 8103167 | 12638463 | 3439329279 |
| taiga | 0.25 | 0.8 | colormap | colormap | - | - | 4159204 | 329011 | 8233983 | 12638463 | 3439329279 |
| jungle | 0.95 | 0.9 | colormap | colormap | - | - | 4159204 | 329011 | 7842047 | 12638463 | 3439329279 |
| savanna | 2.0 | 0.0 | colormap | colormap | - | - | 4159204 | 329011 | 7254527 | 12638463 | 3439329279 |
| ocean | 0.5 | 0.5 | colormap | colormap | - | - | 4159204 | 329011 | 8103167 | 12638463 | 3439329279 |
| warped_forest | 2.0 | 0.0 | colormap | colormap | - | - | 4159204 | 329011 | 7254527 | 1705242 | 3439329279 |
| crimson_forest | 2.0 | 0.0 | colormap | colormap | - | - | 4159204 | 329011 | 7254527 | 3343107 | 3439329279 |
| the_end | 0.5 | 0.5 | colormap | colormap | - | - | 4159204 | 329011 | 0 | 1577752 | 3439329279 |

"colormap" means the field is absent and the shared grass/foliage colormap is
sampled with the biome's temperature and downfall (fallback only when no 26.3
override exists for that field).

## Not included

- The audio/particle parts of `attributes` (music, mood, ambient sounds,
  ambient particles) are already present in the pre-existing `effects` block
  where the jar report exposed them; this pass did not change them.
- The vanilla grass/foliage colormap PNGs themselves are loaded at runtime by
  `app/js/assets.js`; the data file only stores the climate inputs.
