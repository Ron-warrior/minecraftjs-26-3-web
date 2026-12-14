# 26.3 world generation: performance, before and after

Written 2026-12-14. This page is the performance half of the Pumpkin gap: same
chunks as before, less time per chunk. Byte-identical output is a condition of
the work, not a hope; see "Parity" below.

Pumpkin publishes 24–29 ms of CPU per full chunk ([PR #4401](https://github.com/Pumpkin-MC/Pumpkin/pull/4401))
and 20.6–24.0 ms on pregen ([PR #4614](https://github.com/Pumpkin-MC/Pumpkin/pull/4614)).
Those numbers are full chunks including decoration. Our starting point was
271 ms of terrain and 993 ms warm for a decorated chunk, and 4,247 ms cold.

## How to measure

```bash
node tools/prof-worldgen.mjs                 # shipped path (WAT core), 40 spiral chunks x 3 seeds
node tools/prof-worldgen.mjs --path js       # pure-JS fallback, same chunks
node tools/prof-worldgen.mjs --json out/x.json --chunks 10
```

The clocks live inside `app/js/local/vanilla26/generator263.js` (`opts.prof`),
so a stage number is the time that stage actually spent, not an outside guess.
`--path wasm` loads `app/mcrs/pkg/mcrs_core.wasm` the way the page does.

Stages: `biomes` is the climate → 4×4×4 biome cells step, `density` the
per-block density tree plus aquifer substance, `surface` the material rules and
the column copy, `carvers` the cave mask and its application, `terrain` the
whole terrain chunk, `features` and `structures` the decoration pass, and
`decorate` the whole decorated chunk. The three extra columns are the WASM
sub-steps: `densityWasm` (final_density volume), `climateWasm` (six climate
roots on the 4×4×4 grid) and `biomeWasm` (the multi-noise parameter search).

## Before and after, node, ms per chunk

Seeds 42, 0 and 263, 40 spiral chunks per seed, mean over the three seeds.
"Before" is the same machine and the same tool on `main` at the start of this
piece (`out/worldgen-perf-before.json`).

| Stage | Before (JS only) | After, JS fallback | After, WAT core | Change vs before |
|---|---:|---:|---:|---:|
| terrain (whole) | 438.2 | 377.9 | **183.6** | −58% |
| ├ biomes (climate + selection) | 173.5 | 187.5 | 101.5 | −41% |
| ├ density (tree + aquifer) | 145.4 | 148.8 | 36.7 | −75% |
| ├ surface (material rules) | 112.2 | 34.8 | 39.1 | −65% |
| └ carvers | 3.7 | 3.5 | 4.3 | — |
| cold chunk (`genChunkBase`) | 442.7 | 382.6 | **188.7** | −57% |
| decorated chunk | 787.0 | 694.6 | **531.8** | −32% |
| ├ features | 786.0 | 693.6 | 530.9 | −32% |
| └ structures | 21.9 | 19.7 | 21.6 | — |
| warm terrain (cache hit) | 1.6 | 1.7 | 2.0 | — |

The WASM numbers behind the biome and density rows: `climateWasm` 8.2 ms,
`biomeWasm` 93.0 ms, `densityWasm` 29.6 ms per chunk. So the two biggest JS
costs were the 7,591-row biome parameter search and the per-block density
sampling, and both now run in the core.

The JS fallback also got faster (surface 112 → 35 ms) from two changes that
help both paths: `stoneDepthBelow` is now one bottom-up pass instead of a
rescan per block, and the material rule tree is compiled to closures once
instead of being walked by string switch for every solid block.

## Live page numbers

Measured in the page in the cloud browser (Chromium 1.25 dpr), same modules
and the same `mcrs_core.wasm` the page serves, seed 42:

| Path | What | ms per chunk |
|---|---|---:|
| main thread, WAT core | terrain, 8 chunks | **144.4** |
| main thread, JS twin | terrain, 8 chunks | 248.9 |
| 26.3 worker, WAT core | terrain, 6 chunks | 132–161 (mean 142) |
| 26.3 worker, JS twin | terrain, 6 chunks | 273–386 (mean 314) |
| 26.3 worker, WAT core | decorated, 3 chunks | 769–911 (mean 840) |
| main thread, WAT core | decorated, 2 chunks | 853 |
| main thread, JS twin | decorated, 2 chunks | 1,337 |

The same worker measurement on the deployed production site
(`https://minecraftjs-26-3-web-7nnkbz.freebuff.site/play`, `modules/gen263-worker.js`
with the inlined core) gives 124–138 ms for the warm terrain chunks and 1,030 ms
for a decorated chunk.

The worker number needed a fix: `modules/gen263-worker.js` lives in `/modules`,
so its relative `fetch("mcrs/pkg/mcrs_core.wasm")` 404s and the worker silently
ran the JS twin (that is the 314 ms row). `tools/build-share.mjs` now inlines
the core into the worker bundle, the same way the page bundle does, which gives
the 142 ms row.

## What moved into the WAT core, and what did not

Moved (`app/mcrs/mcrs.wat`, built by `tools/build-wasm.mjs`):

- the `final_density` tree as a flat op array (16 i32 per op, read by index, no
  closures), evaluated once per chunk volume, with everything under
  `interpolated` sampled only on its corner grid and trilinearly interpolated;
- the six climate roots on the 4×4×4 biome grid (`d263_grid`);
- the 7,591-row multi-noise biome parameter search (`d263_biome`), on the same
  quantized cells and with the same branch-and-bound order as
  `BiomeSource263.find`.

The op compiler is `app/js/local/vanilla26/density263.js`; the bridge that
uploads the tables and calls the core is
`app/js/local/vanilla26/density-wasm263.js`.

Not moved, and why:

- **material rules (`surface`)**. The rule tree can call `find_top_surface`,
  `distance_to_point`, `slice` and `log` style ops, and the ore-vein rule reads
  density at a block *and* a positional RNG per block. The compiler rejects a
  graph with an op it cannot evaluate, and that fallback is the JS path. What
  was done instead: the tree is compiled to closures once (no per-block string
  switch, no array scan in `biome_is`, block states resolved at compile time),
  and the quadratic `stoneDepthBelow` scan became one linear pass. Surface went
  from 112 ms to 35–39 ms without touching its results.
- **features (`features`)**. Placed features are plain JS objects with loot
  tables, block entities and callbacks, and they mutate the chunk in place.
  Moving them means a second world model in the core, which is a much larger
  piece; instead the pass itself was made cheap (next section).
- **carvers** stay small (4 ms) and unchanged.

## Decoration: the feature pass

### Where the time went

A per-feature-step profiler was added before any fix (`tools/prof-worldgen.mjs
--features`, plus `--warm-ring`). It wraps each of the 11 `GenerationStep`
stages and records ms, block writes, placements tried and placed, and calls per
feature. 40 spiral chunks × 3 seeds, per decorated chunk:

| step | stage | ms | writes | tried |
| --- | --- | --- | --- | --- |
| 1 | lakes | 0.3 | 0 | 0.2 |
| 2 | local_modifications | 1.4 | 71.5 | 0.3 |
| 3 | underground_structures | 3.3 | 8.6 | 126 |
| 6 | underground_ores | 206.3 | 44,638.7 | 2,417.5 |
| 7 | underground_decoration | 7.2 | 0.7 | 126.9 |
| 8 | fluid_springs | 4.5 | 0.5 | 368.7 |
| 9 | vegetal_decoration | 65.2 | 3,208.3 | 1,567.1 |
| — | setup | 322 | — | — |

`decorated/chunk` was 611.2 ms. The ores step was 44k block writes but 2.4k
placements tried, so the cost was not writing: it was deciding. `setup` was
`possibleBiomes` + candidate order + per-feature seed, and every candidate did a
linear `order[step].indexOf(id)` scan over thousands of entries.

### What changed

All in `vanilla26/features263.js`, `vanilla26/random.js` and the core:

- the per-candidate `indexOf` scan became a `Map` index built once;
- heightmaps are numeric per-column arrays with a per-state flag table instead
  of a string-keyed `Map` and a closure per scanned block;
- the block matcher, block-name lists and ore target rules compile to per-state
  tables once instead of a name loop per test;
- chunk lookup keeps a one-entry hit cache, and `inWorld` stays a presence test
  (it must not trigger lazy ring generation);
- `Xoroshiro128++` uses four u32 halves instead of `BigInt`;
- the biome fiddle (`BiomeManager.getFiddledDistance` LCG) is `d263_fuzz` in the
  core, with the BigInt twin `d263FuzzJs` as the fallback; the two were compared
  on 12,000 coordinates with 0 mismatches.

One bug came out of the byte compare and is worth naming: the first version used
a cached "highest non-air block" as the heightmap scan bound. A block placed
above the cached bound made the next rescan stop short and return a height that
was too low, which moved vegetation. The bound is gone; the scan starts at the
top of the chunk.

### After

40 spiral chunks × 3 seeds, `--features` (cold ring: a decorated chunk also pays
for the neighbour terrain it lazily generates), per decorated chunk:

| step | stage | before ms | after ms |
| --- | --- | --- | --- |
| 6 | underground_ores | 206.3 | 54.4 |
| 9 | vegetal_decoration | 65.2 | 32.7 |
| 3 | underground_structures | 3.3 | 2.2 |
| 7 | underground_decoration | 7.2 | 2.1 |
| 2 | local_modifications | 1.4 | 1.3 |
| 8 | fluid_springs | 4.5 | 1.3 |
| 1 | lakes | 0.3 | 0.2 |
| — | setup (incl. ring terrain) | 322 | 311.5 |
| — | features total | 610.3 | 405.8 |
| — | decorated/chunk | 611.2 | 406.6 |

Steady state (`--warm-ring`, the game's case: terrain arrives first, then
decoration), 12 chunks × 3 seeds:

| | ms per decorated chunk |
| --- | --- |
| features | 95.1 (ores 46.8, vegetal 27.6, rest ≤ 2) |
| structures | 12.9 |
| setup | 14.2 |
| **decorated/chunk** | **95.9** |

The 150 ms target is met in steady state (95.9 ms) and not in the cold-ring tool
run (406.6 ms), because that run counts generating the neighbour terrain the
pass reads. Both numbers are the same code; only what is inside the bracket
differs. Nothing was lowered to reach 95.9.

### Parity

The 12-chunk output was compared block by block against the tree from before
this piece (`features263.js` + `random.js` from `origin/main`, everything else
identical): **36 of 36 chunks identical, 0 differing blocks**. The parity test
now also carries golden decorated hashes for all 200 chunks of 3 seeds and
asserts that every feature step ran, so a change in any block state or biome
fails: **35 checks, 0 failed**. `oracle263` (real Java chunks) stays green and
no save format changed.

### Worker pool

The page ran 4 workers; the pool is now `max(2, min(8, cores − 1))` (6 cores →
5), and `mcjsserver.genStats()` reports chunks/s, decorated chunks/s and mean ms
per chunk from the worker messages, so the number can be read from a live page
instead of counted by hand on screen.

Measured on the deployed page (6 logical cores, 5 workers): **1.84 new chunks/s
over a 30 s window** (56 chunks in 30.4 s), against **1.64 chunks/s** measured
the same way on the old build with 4 workers. That is a small page gain, and it
is not the 6.4× the node feature number shows: per decorated chunk the page
reports p50 2.57 s (min 0.12 s, p90 5.2 s) while node reports 95.9 ms in steady
state, because in the page each chunk also generates the terrain ring it reads
and five workers share six cores. The page per-chunk number is therefore not
the feature cost; `genStats().msPerFast` (112 ms) is the terrain floor there.

## Parity

`tests/test-worldgen-parity.mjs` builds two generators per seed (`densityPath:
'wasm'` and `'js'`), walks 200 chunks over seeds 42, 0 and 263 (both signs of
x/z), and compares:

- every section array, element by element (24 sections × 4096 states);
- the whole biome array of every chunk;
- the raw `final_density` volume bit for bit on two chunks per seed
  (98,304 points each);
- two fully decorated chunks per seed (features and structures on top);
- that the density, climate and biome steps all report the WASM path ran.

Result: **200 chunks, 0 block differences, 0 biome differences, 0 density bit
differences**, all 24 checks pass. The test is in `tests/test-263-all.sh`, and
the existing `oracle263` captures (real Java server chunks, seeds 42 and 0) stay
green, so saved worlds keep generating what they generated before. No save
format changed.

The biome search was wrong twice before it was right, and the parity test caught
both: once from swapped min/max in the per-axis distance, once from an
early-exit that skipped axes the JS code evaluates. That is why the test compares
whole chunks rather than a checksum.

## What is still slow, and the next step

Two costs dominate what is left:

1. **The biome parameter search, 93 ms per chunk.** It is 7,591 rows × 1,536
   climate cells, and the quantized cells are almost all distinct (measured
   ratio 1.000), so caching and dedup do not help. It is now in the core and 2x
   faster than the JS version, but it is still the largest single line item. The
   next step is an index over the parameter table (bucket by temperature with
   interval overlap, then expand by increasing distance until the bound cannot
   beat the best), which keeps the same winner but visits far fewer rows.
2. **Decoration, 95.9 ms per decorated chunk in steady state, 406.6 ms cold.**
   The remaining decoration work is `minecraft:ore_*` (46.8 ms) and the vegetal
   step (27.6 ms). Both still walk placed-feature JSON per candidate in JS. The
   next idea is to compile each placed feature to a flat array of ints (ids,
   offsets, probabilities) once per chunk seed and to move the ore vein walk
   (24k `canPlaceOre` calls) into the core with a numeric state matcher, which is
   the same shape as `d263_fuzz`: pure numbers in, bit out. The cold-ring number
   would also drop if the ring terrain were stretched instead of generated
   inside the feature pass.

Neither of those is in this piece. Also still open on the feature side: the 26.3
places/features that are missing are the next functional piece, separate from
this performance one.

Honest summary: terrain is 2.4× faster in node (438 → 184 ms) and 1.7× faster in
the page (249 → 144 ms). Decoration is 6.4× faster in steady state (611.2 →
95.9 ms per decorated chunk; 406.6 ms in the cold-ring tool run, where the
neighbour terrain is inside the bracket). The 40 ms terrain target was not met,
and the 150 ms decoration target is met only in steady state; both are named
above with the next step for each.
