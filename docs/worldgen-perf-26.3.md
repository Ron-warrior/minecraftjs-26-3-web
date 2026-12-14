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
- **features (`features`, 531 ms of a decorated chunk)**. Placed features are
  plain JS objects with loot tables, block entities and callbacks, and they
  mutate the chunk in place. Moving them means a second world model in the core,
  which is a much larger piece than this one; it is the next step.
- **carvers** stay small (4 ms) and unchanged.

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
2. **Decoration, 531 ms per decorated chunk in node and ~840 ms in the page.**
   This is untouched JS and the real gap to Pumpkin's 24 ms full chunk. It needs
   the feature/placement pass to stop being a JS object walk.

Neither of those is in this piece. Also still open on the feature side: the 26.3
places/features that are missing are the next functional piece, separate from
this performance one.

Honest summary: terrain is 2.4× faster in node (438 → 184 ms) and 1.7× faster in
the page (249 → 144 ms), the decorated chunk is 1.5× faster in node (787 → 532)
and 1.6× faster in the page (1,337 → 853). The 40 ms terrain target was not met.
The two stages that held it back are named above with the next step for each.
