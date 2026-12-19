# 26.3 feature content gap: skipped placed features

The old table compiler (`tools/build-feature-tables.mjs`) knew only the
feature types that the JavaScript `makeImpl` switch could run. It compiled
every other placed entry to a no-op node (`K_F_NOOP`). That left **64 of the
323** placed entries skipped: 44 registry entries and 20 inline children
(entries that are defined inside another feature's config instead of a
placed-feature JSON file).

All 64 entries are now compiled and wired. The Rust path (`features26_chunk`)
runs them through the JSON feature evaluator in `rustcore/src/features_gap.rs`
and `rustcore/src/features_gap_g1.rs` .. `features_gap_g4.rs`. The JavaScript
path in `app/js/local/vanilla26/features-gap*.js` is the fallback. The table
now has 373 placed entries: Rust supports 357 and keeps 16 template/fossil
placed features on the JS fallback, where the real 26.3 NBT templates are
placed. The 1,511 structure templates, 245 pools, 40 processor lists, 52
structure JSON and 21 structure-set JSON files are shipped under
`app/assets/minecraft/` and compiled to
`app/assets/minecraft/structure-templates.bin`.

## Why each entry was skipped before

Every entry below had a feature type that was missing from the JavaScript
`makeImpl` switch, so the compiler wrote `K_F_NOOP`. The "now" column says
what the entry does after this change.

All 64 entries now run. The template-backed entries place real 26.3 `.nbt`
templates on the JS fallback; the Rust table marks `template` and `fossil`
placed features unsupported.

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
| 34 | `minecraft:desert_well` | `minecraft:overlay` | | no JS/Rust feature type | works in JS fallback: places real `desert_well/*` NBT templates |
| 39 | `minecraft:dripstone_cluster` | `minecraft:speleothem_cluster` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 40 | `minecraft:end_gateway_return` | `minecraft:end_gateway` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 41 | `minecraft:end_island_decorated` | `minecraft:end_island` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 42 | `minecraft:end_platform` | `minecraft:end_platform` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 43 | `minecraft:end_spike` | `minecraft:end_spike` | | no JS/Rust feature type | no-op: the config has `spikes: []`, so no spikes are placed |
| 66 | `minecraft:forest_rock` | `minecraft:block_blob` | | no JS/Rust feature type | works (Rust, JS fallback) |
| 67 | `minecraft:fossil_lower` | `minecraft:fossil` | | no JS/Rust feature type | works in JS fallback: real `fossil/*` templates with fossil/overlay processors |
| 68 | `minecraft:fossil_upper` | `minecraft:fossil` | | no JS/Rust feature type | works in JS fallback: real `fossil/*` templates with fossil/overlay processors |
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
| 208 | `minecraft:rooted_sulfur_spring` | `minecraft:root_system` | | no JS/Rust feature type | root system works; JS fallback places the real `spring/sulfur_spring_*` templates |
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

## Remaining limits

- **Template and fossil features are JS-only.** The 26.3 templates for
  `desert_well/*`, `fossil/*` and `spring/sulfur_spring_*` are shipped in
  `app/assets/minecraft/` and packed for runtime. `features-gap-g3-263.js`
  and `features-gap-g4-263.js` place them on the JS fallback; the Rust
  feature table keeps 16 template/fossil placed features unsupported and
  marks those entries JS-only. Rotations, processor variants and template
  picks are approximate, not bit-exact vanilla.
- **Empty end spike list.** `minecraft:end_spike` in the 26.3 data has
  `"spikes": []`. Both paths draw no spike and write no block, which matches
  the empty config.
- **Scattered ore and sculk patch approximations.** `scattered_ore` and
  `sculk_patch` use simplified generators in both Rust and JS. They match each
  other block for block, but may differ from Java on rare shapes. The common
  cases are covered by the feature diff gates.

## How it is checked

- `node rustcore/tools/features-diff.mjs` compares Rust and JS decoration
  block for block over 399 chunks on seeds 42, 0 and 263. Result: 0 blocks
  differ, 0 biomes differ.
- `node rustcore/tools/features2-diff.mjs` compares Rust decoration against
  the jar-derived vanilla reference over seeds and chunks that contain the
  new feature biomes, and checks a real Java 26.3 oracle chunk.
- `GATE=1 node tests/test-features263.mjs` compares the full generator output
  on seed 42 chunk (0,0) with the real Java 26.3 server capture.
