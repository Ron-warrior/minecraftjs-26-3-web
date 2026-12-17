# mcjs 26.3 terrain stage — r7a2 (surface, nether, end)

This phase adds standalone Rust terrain modules; none are wired into `generateChunk` yet.
Files: `rustcore/src/surface.rs`, `nether.rs`, `nether_cave.rs`, `end.rs`, `lib.rs`,
`rustcore/tools/{surface-diff,nether-diff,end-diff}.mjs` (+ shared harness helpers and
`rustcore/tools/snapshots/` if present), rebuilt `app/mcrs/pkg/mcjs_core.wasm`, this doc.

## Rule sources

Rules come from `tests/fixtures/263-data/data/minecraft/worldgen/`:
- `noise_settings/{nether,end}.json`; `density_function/nether/base_3d_noise.json`;
  `density_function/end/*.json`; `noise/*.json`; `carver/nether_cave.json`
- `material_rule/{nether,end,bedrock_floor,bedrock_roof}.json`; `material_condition/*.json`
- `biome/*.json` (`carvers` lists) and `tests/fixtures/263-data/biome-parameters.json`
  (`minecraft:nether` rows)

The guide repo `https://github.com/Ron-warrior/MinecraftJS-Context` (clone at
`/tmp/mcjs-context`) was checked: no 26.3 nether/end terrain specifics, so the fixtures
above are the rule source. Surface uses JS `app/js/local/vanilla26/material263.js` and
compiled tables from `app/data/gen263.json` / `tools/build-terrain-tables.mjs`.

## Surface and material rules — `surface.rs`

Standalone port of the overworld material-rule pass (`MaterialContext263`): top-down
column walk, stone-depth/run-below counts, water column tracking, biome/depth/gradient
conditions, noise thresholds, ore veins, and `topMaterialAt` for the carver post-pass.
Reads the compiled terrain table (`mc263-terrain.bin` layout: scalars, material rules,
state pool, roots, per-name seeds); noise/preliminary-surface samples use `d263`.

Exports:
- `surface26_version() -> i32`
- `surface26_setup(bin, bin_len, roots, nroots, seeds, min_y, height, sea) -> i32`
- `surface26_apply(cx, cz, blocks, biomes) -> i32` — in place; `blocks` is
  `u16[16*height*16]` at `lx + lz*16 + iy*256`, `biomes` is `u8[(height>>4)*64]`;
  returns changed-block count, negative on error.
- `surface26_top_material(x, y, z, under_fluid, cx, cz, blocks, biomes) -> i32`
  (state id or -1).

**Diffed against current JS:** `surface-diff.mjs` runs 420 chunks (5 seeds x 84) on
the same base volume and biome grid for JS `MaterialContext263` and Rust
`surface26_apply`; requires 0 block differences.

## Nether terrain — `nether.rs`

From `noise_settings/nether.json`:
- Height 128, min_y 0, sea_level 32; default block `netherrack`, default fluid `lava`;
  aquifers disabled. Density > 0 -> default block; else `lava` below y=32, `air` at/above.
- `final_density` (d263 root 0): `squeeze(interpolated(cell_xz=4, cell_y=8,
  blend_density(lerp(gradient y -8..24 0..1, 2.5, lerp(gradient y 104..128 1..0,
  0.9375, minecraft:nether/base_3d_noise))) * 0.64)) + beardifier(0)`.
  `nether/base_3d_noise` = `old_blended_noise(xz_scale 0.25, y_scale 0.375,
  xz_factor 80, y_factor 60, smear_scale_multiplier 8)`.
- Biomes: 5 rows from `biome-parameters.json` (`minecraft:nether`), selected with
  router `temperature` and `vegetation` noise roots (`xz_scale 0.25, y_scale 0`):
  nether_wastes (id 35, 0/0), soul_sand_valley (50, humidity -5000),
  crimson_forest (7, temp +4000), warped_forest (61, humidity +5000, offset 3750),
  basalt_deltas (2, temp -5000, offset 1750). Biome grid `u8[(height>>4)*64]`.
- Material rule (`material_rule/nether.json`, exact order): `bedrock_floor`,
  `bedrock_roof`, `y_above below_top 5 -> netherrack`, then:
  - basalt_deltas: under_ceiling -> basalt; under_floor -> patch noise >= -0.012
    and y_above 30 and not y_above 35 -> gravel; selector >= 0 -> basalt; else blackstone.
  - soul_sand_valley: under_ceiling/under_floor with selector/patch noises ->
    soul_sand/soul_soil (gravel band 30..35 as above).
  - on_floor: not y_above 32 and hole -> lava; warped/crimson forest with netherrack
    noise < 0.54 and y_above 31 -> wart block if nether_wart >= 1.17 else nylium;
    nether_wastes under_floor soul_sand_layer -> soul_sand and on_floor
    gravel_layer -> gravel patches.
  - Fallback: netherrack.
- Material noises: `patch`, `nether_state_selector`, `gravel_layer`, `netherrack`,
  `nether_wart`, `soul_sand_layer`; stone-depth conditions use `surface` noise and
  `surface` random seed.
- Pipeline: density/fluid fill -> material rules -> `minecraft:nether_cave` carve.
  Carved cells skip bedrock; others become lava below y=32, air at/above (no grass
  or mycelium in the nether, so no carve top-material pass).

Exports: `nether26_version()`, `nether26_setup(roots, nroots, seeds, states, min_y,
height, sea) -> i32`, `nether26_chunk(seed_lo, seed_hi, cx, cz, out_blocks,
out_biomes) -> i32`.
Root slots: 0 final_density, 1 temperature, 2 vegetation, 3 patch,
4 nether_state_selector, 5 gravel_layer, 6 netherrack, 7 nether_wart,
8 soul_sand_layer, 9 surface noise, 10 surface_secondary noise.
Seed slots (4 i32 each, same lo/hi layout as overworld): 0 bedrock_floor,
1 bedrock_roof, 2 surface, 3 surface_secondary.
State slots: 0 air, 1 netherrack, 2 lava, 3 bedrock, 4 basalt, 5 blackstone,
6 gravel, 7 soul_sand, 8 soul_soil, 9 warped_nylium, 10 warped_wart_block,
11 crimson_nylium, 12 nether_wart_block.

## Nether cave carver — `nether_cave.rs`

Separate file for `minecraft:nether_cave`, called by `nether.rs`. Config from
`carver/nether_cave.json`:

| field | value |
|---|---|
| type | `minecraft:cave` |
| probability | 0.2 |
| count | `very_biased_to_bottom`, 0..9 inclusive |
| floor_level | -0.7 |
| horizontal / vertical radius multiplier | 1.0 / 1.0 |
| start_vertical_radius_multiplier | 5.0 |
| room_vertical_radius_multiplier | 0.5 |
| thickness | trapezoid min 0, max 6, plateau 2 |
| y | uniform, absolute 0 .. below_top 1 (0..126 at height 128) |
| weird_thickness_bias | absent (false) |

All five nether biomes list `carvers: "minecraft:nether_cave"`, so it runs as carver
index 0 with the worldgen seed. Algorithm follows the cave carver in
`rustcore/src/carver.rs` with these constants.

Exports: `nether_cave26_version()`, `nether_cave26_chunk(seed_lo, seed_hi, cx, cz,
min_y, height, out_mask) -> i32` (writes `u8[16*height*16]`, 1 = carved; returns
carved count), plus internal `carve_mask` used by `nether.rs`.

## End terrain — `end.rs` + `end_noise.rs`

From `noise_settings/end.json`, `dimension_type/the_end.json` and
`material_rule/end.json`:
- Dimension height 256, min_y 0 (sections 4..19, y 0..255), sea_level 0; default
  block `end_stone`, default fluid `air`; material rule is a single `end_stone`
  rule; aquifers disabled. Density > 0 -> `end_stone`, else `air`. The stage
  fills the full dimension height y 0..255 (air above the terrain), so native
  output covers End cities up to y 177.
- `end/islands`: main island term = `(clamp(100 - distance_to_point(0,0,0), -100,
  80) - 8) * 0.0078125` sampled at y=0, maxed with `end_outer_islands`.
  `end/sloped_cheese = end/islands + end/base_3d_noise`; base_3d_noise is
  `old_blended_noise(xz_scale 0.25, y_scale 0.25, xz_factor 80, y_factor 160,
  smear_scale_multiplier 4)`.
- Final density: `add(squeeze(interpolated(cell_xz=8, cell_y=4,
  blend_density(lerp(gradient y 4..32 0..1, -0.234375, lerp(gradient y 56..312 1..0,
  -23.4375, end/sloped_cheese))) * 0.64))), beardifier(0))`.
- **Exact 26.3 outer islands** (`minecraft:end_outer_islands` = EndIslandFunction):
  `LegacyRandomSource(seed).consumeCount(17292)` seeds a 2D `SimplexNoise`.
  `getHeightValue(noise, sectionX, sectionZ)` starts at `-100.0F`, scans chunk
  offsets -12..12, and for every chunk with `x^2+z^2 > 4096` and simplex
  `< -0.9F` raises the height to `clamp(100 - dist * islandSize, -100, 80)`
  with `islandSize = (abs(x)*3439 + abs(z)*147) % 13 + 9`. Density is
  `(height - 8) / 128`. No main island inside this function (the main slab is
  the separate `slice(clamp(...))` branch in `end/islands`).
- **Exact 26.3 End biomes** (`TheEndBiomeSource`): quart -> block -> chunk;
  `chunkX^2 + chunkZ^2 <= 4096` -> `the_end` (58); otherwise erosion
  `end/islands` sampled at `((chunkX*2+1)*8, blockY, (chunkZ*2+1)*8)`:
  `> 0.25` -> `end_highlands` (18), `>= -0.0625` -> `end_midlands` (19),
  `< -0.21875` -> `small_end_islands` (45), else `end_barrens` (17).
- **No End carvers in 26.3:** every End biome JSON has `"carvers": []`.

Exports: `end26_version() -> 2`, `end26_setup(seed_lo, seed_hi, base_noise_root,
end_stone, air) -> i32`, `end26_chunk(cx, cz, out_blocks, out_biomes) -> i32`.
`base_noise_root` is the d263 op index for `minecraft:end/base_3d_noise` compiled by
the harness; `out_blocks` is `u16[16*256*16]` (y 0..255), `out_biomes` is
`u8[64*16] = u8[1024]`.

## Harnesses and snapshots

After `node tools/build-rust.mjs`, run from repo root:
- `node rustcore/tools/surface-diff.mjs [--json]` — JS vs Rust surface diff, 420
  chunks, must report 0 differing blocks; prints JS/Rust timings.
- `node rustcore/tools/nether-diff.mjs [--json]` — nether determinism, structural
  checks, timings and snapshot compare; `--update-snapshots` writes
  `rustcore/tools/snapshots/nether.json`.
- `node rustcore/tools/end-diff.mjs [--json]` — end determinism, bit-exact
  Rust-vs-JS reference diff (`end-ref263.js`), structural checks, timings and
  snapshot compare; `--update-snapshots` writes
  `rustcore/tools/snapshots/end.json`.

## Diffed vs new, and limits

- **Diffed against current JS:** overworld surface/material rules only
  (`surface.rs` vs `MaterialContext263`, 420 chunks, 0 blocks differ required).
- **Diffed against the pure-JS 26.3 reference:** End terrain, outer islands,
  full 256 height and biome grid (`end-diff.mjs` vs `end-ref263.js`: 420 chunks /
  5 seeds, 0 block and 0 biome differences). Nether terrain, material rules and
  `minecraft:nether_cave` are deterministic snapshot-tested (no JS 26.3 nether
  generator exists), 420 chunks / 5 seeds, snapshot match.
- **Wired live:** `nether-end-wasm263.js` runs both stages through the
  worker/server pool; Nether fills logical height 128 (y 0..127), End fills the
  full 256 height (y 0..255) with exact vanilla outer islands and biomes.
