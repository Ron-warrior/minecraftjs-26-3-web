# 26.3 world generation: performance, before and after

Written 2026-12-14, updated 2026-12-15 (modapi37 simulation parity notes at the end). This page is the performance half of the Pumpkin gap: same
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

## The page path: instrumented, and 5-8x faster

### How to read a live page

`window.genStats()` (same object as `mcjsserver.genStats()` and
`localServer.genStats()`) now reports the whole page path, not just totals:

| Field | What it measures |
|---|---|
| `workers` | live workers in the pool |
| `wasm` | `impl` (`wasm`/`js`), `load` reason, `density` used |
| `initMs` | worker start: WASM load + adapter build |
| `cpuPerDecorated` | mean worker CPU per decorated chunk |
| `stagePerDecorated.terrainMs` / `.terrainChunks` | terrain time, and how many terrain chunks were really built, per decorated chunk |
| `stagePerDecorated.featuresMs` / `.structuresMs` / `.convertMs` | the rest of the worker request |
| `mainThread.postMs` | `postMessage` cost on the main thread |
| `mainThread.waitMs` / `waitMaxMs` | post → chunk back (queue + transfer + CPU) |
| `mainThread.storeSendMs` | store + client send after a chunk arrives |
| `mainThread.blockedMs` | longest main-thread stall (100 ms heartbeat) |

`window.genBench(n)` runs a throwaway pool of `n` workers over a fixed 16x16
deocrated chunk square and returns chunks/s, wall ms/chunk, CPU ms/chunk and
the stage split. `?genbench=2,4,8` runs that sweep once on world start and logs
the table; `?genw=N` pins the pool width.

### Before and after, live page

Same world settings, cloud browser with 6 logical cores, software renderer.
Before is the reading taken on the deployed 26.3 build:

| Page path | Before | After |
|---|---:|---:|
| new chunks/s (map growth) | 0.3–0.8 | **3.95** |
| decorated chunks/s | not reported | **1.73** |
| worker CPU per decorated chunk | 7,628 ms | **904 ms** |
| terrain per decorated chunk | n/a (not measured) | 803 ms over 4.34 terrain chunks |
| features per decorated chunk | n/a | 85 ms |
| structures per decorated chunk | n/a | 16 ms |
| fast (terrain+caves) worker CPU | 569 ms wall/chunk | **160 ms CPU/chunk** |
| main thread per chunk (store+send) | n/a | 3.2 ms |
| `mainThread.blockedMs` | n/a | 8.1 s once, during world start |
| `gen263Workers` readable | 0 | 6 |
| `genStats()` on the page | missing | `window.genStats()` |

The 8.1 s stall is the world-start pass (spawn search + resolveSpawn + first
ring), not steady streaming; the per-chunk store+send while streaming is 3.2 ms.

The same build on the deployed production page
(`https://minecraftjs-26-3-web-7nnkbz.freebuff.site/play`, 6 workers, 182 s of
streaming, `window.genStats()`):

| Page path, production | Value |
|---|---:|
| new chunks/s (1,945 chunks in 182 s, map 1,930) | **10.66** |
| decorated worker CPU per chunk | 883 ms |
| terrain per decorated chunk | 757 ms over 3.57 chunks |
| features / structures per decorated chunk | 104 / 24 ms |
| fast (terrain+caves) worker CPU | 259 ms/chunk |
| main thread per chunk | post 0.32 ms, store+send 3.7 ms |
| errors | 0 |

The old build on the same site grew the map from 25 to 76 chunks in about three
minutes (0.3–0.8 chunks/s). 10.66 chunks/s is the fast ring filling in; the
decorated ring around spawn (169 chunks) finishes early and then only grows as
the player moves, which is why `decoratedPerSec` reads 0.92 over the same run.

### What was wrong

1. **The pool was not doing the work.** `gen263Workers` read 0 because the pool
   is torn down and rebuilt between phases, and nothing exposed the live count;
   `mcjsserver.genStats` did not exist in that build at all. Both are fixed:
   one `genStats()` on the server class, published as `window.genStats`,
   `window.genBench`, `mcjsserver.*` and `localServer.*`, installed before the
   spawn ring streams rather than after the world is ready.
2. **A request could reach a worker before its init finished.** The init handler
   awaits the WASM load, so `gen` messages that arrived in that window failed
   with `26.3 worker is not initialised` (28 of them in one measured run). The
   worker now waits for the core at init and queues requests that arrive early.
3. **Chunks were scattered across workers, so every decorated chunk rebuilt its
   terrain ring.** The pool striped adjacent chunk pairs across workers and kept
   up to 72 requests in flight. A decorated chunk needs the 3x3 terrain around
   it, so a worker that receives unrelated chunks builds 9–25 cold terrain
   chunks per decoration — that was the 7.6 s. Two changes: each worker now owns
   whole 6x6 chunk squares (so the ring is already in its cache), and the queue
   cap is 4×workers+8 for this generator. Terrain chunks built per decorated
   chunk fell from 9–25 to **4.34** live (2.7–3.0 in the clean bench).
4. **The zero-copy path already existed and was unused.** Worker chunks with
   pre-serialised bytes were handled by `onGenMessage` but the 26.3 worker never
   sent them; that is still true. The main-thread serialize is 3.2 ms, so it is
   not the bottleneck.

### Measured worker sweep

`window.genBench(n)`, 256 decorated chunks on a cold 16x16 square, same rule
the live pool uses, cloud browser with 6 cores:

| Workers | chunks/s | CPU ms/chunk | terrain ms/chunk (chunks built) | features ms/chunk | wall ms/chunk |
|---:|---:|---:|---:|---:|---:|
| 2 | 4.00 | 493 | 422 (2.91) | 56 | 250 |
| 4 | 4.37 | 773 | 659 (2.84) | 91 | 229 |
| 5 | 4.18 | 651 | 553 (2.71) | 78 | 240 |
| 8 | **4.89** | 1,193 | 1,027 (2.96) | 128 | **205** |

Eight workers wins on this machine even though it oversubscribes six cores and
inflates the per-chunk CPU: the pool is memory-bandwidth bound, and more workers
in flight keep the cores fed. The default is therefore one worker per core, up
to 8 (not `cores − 1`), and `?genw=N` or `genBench(n)` measures the real winner
on any other machine.

### What that means against the target

- **8 new chunks/s on 8 real cores: not reached on this box.** The best measured
  here is 4.89 chunks/s in the clean bench and 3.95 chunks/s live on six cores.
  There is no 8-core machine in this environment to measure on, so the honest
  statement is: the page does 5–13x the chunks it did before, and the 8/s target
  is unverified rather than met.
- **Page CPU per decorated chunk within 2x of node:** 904 ms here against a node
  run of the same work (3 cold terrain chunks + features) of about 3×175 + 105 ≈
  630 ms on this VM — 1.4x, inside 2x. Against the node *warm-ring* number
  (58.8 ms) it is 15x, but that number excludes the terrain the page must build.
  Both are listed so the comparison is not flattered.
- **Parity:** unchanged. The only generation-source change in this piece is the
  eager 3x3 ring, which was left exactly as it was (making it lazy cost node
  45%), so every block and biome is the same. `tests/test-worldgen-parity.mjs`
  stays at 35 checks, 0 failed, and the suite stays green.

### What is left

Terrain is 89% of a decorated chunk on the page: 803 of 904 ms. The algorithm
needs the 3x3 terrain ring per decorated chunk, and each of those terrain chunks
is built again for neighbouring decorations unless the same worker already has
it. The next page piece is to stop rebuilding it: build terrain once per chunk,
serialise it once, and hand the same padded terrain to every worker that
decorates a chunk reading it (a shared terrain buffer or a terrain-only worker
that feeds the decorators). After that comes the ore/vegetal WASM piece, which
attacks the 85 ms feature slice, and then the missing 26.3 features.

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

## The Rust core, and one terrain build per chunk (modapi31)

Written 2026-12-14, later the same day. Two changes: the numeric core is a real
Rust crate now, and the pool builds each terrain chunk about once instead of
3.5 times. Details of the crate are in `docs/rust-core-26.3.md`.

### Before and after, the deployed page

Same site, same 6-vCPU test browser, 6 workers, `window.genStats()` after a
world start. "Before" is the live reading of the previous deploy (modapi30).

| Page number | Before | After | Change |
|---|---:|---:|---:|
| CPU per decorated chunk | 1,242 ms | **443.7 ms** | −64% |
| terrain per decorated chunk | 971.8 ms | **347.2 ms** | −64% |
| terrain chunks per decoration | 3.51 | **2.08** | −41% |
| features per decorated chunk | 237 ms | **78.9 ms** | −67% |
| structures per decorated chunk | 31.5 ms | **17.9 ms** | −43% |
| new chunks/s (streaming window) | 9.24 | **14.52** | +57% |
| main thread blocked, longest stall | 6.9 s | **6.8 s** | −1% |
| errors | 0 | **0** | — |

`terrainShare` on the same run: 2,154 terrain chunks handed to a worker that
did not build them, 2,296 reported up to the pool, 384 cached.

### Worker sweep, deployed page, 256 decorated chunks, cold

`window.genBench(n)`, the shipped path (terrain sharing included).

| Workers | Before | After | CPU/decorated before | CPU/decorated after | terrain chunks/deco after |
|---:|---:|---:|---:|---:|---:|
| 2 | 4.00 c/s | **4.77 c/s** | 493 ms | **325.7 ms** | 1.80 |
| 4 | 4.37 c/s | **6.07 c/s** | 773 ms | **488.5 ms** | 1.76 |
| 8 | 4.89 c/s | **6.36 c/s** | 1,193 ms | **780.0 ms** | 1.93 |

8 workers still wins, but the gap to 4 is small (6.36 against 6.07); 4 gives
almost the same throughput at a much lower CPU per chunk. The default stays at
one worker per core up to 8 (`?genw=N` overrides it).

### Node, per terrain chunk

`node tests/test-worldgen-parity.mjs`, 200 chunks over three seeds, terrain plus
the structure pass: **143.9 ms** on the Rust core against 323.5 ms on the JS
path. The density volume alone is 23.6 ms on the Rust core against 28.9 ms on
the WAT core. The WAT core stays as the fallback the loader drops to if the
Rust module fails to instantiate.

## The whole terrain stage in Rust (modapi32)

Written 2026-12-15. The terrain stage of a 26.3 chunk — aquifer, material rules,
cave and canyon carvers, block copy — now runs inside `rustcore/` as
`terrain26_chunk(seed, chunkX, chunkZ, outPtr)`. The JS path stays behind
`?terrain=js`, and a failed Rust call falls back to JS per chunk. Details of the
crate and the table compiler are in `docs/rust-core-26.3.md`.

### Parity first

`node rustcore/tools/terrain-diff.mjs` (part of `npm test`): **59 chunks
compared, 0 blocks differ, 0 biomes differ**. The set covers several seeds, a
ring of chunks, chunks with caves, an ocean chunk with aquifers and a carved
canyon. `tests/test-worldgen-parity.mjs` stays at **35 checks, 0 failed** over
200 chunks, and `oracle263` stays at 612/647 real-Java checks.

### Node, per terrain chunk

Same tool, 8 timed chunks, terrain stage only:

| Terrain stage | Rust | JS |
|---|---:|---:|
| ms per chunk | **129.7 ms** | 165.2 ms |

The gain is smaller than the density-only number because this comparison is the
whole stage on both sides: the JS side already had its noise in the core, and
the Rust side now also pays for the carvers and the material rules.

### Live page, before and after

Same site, same 6-vCPU test browser, 6 workers (one per core), `window.genStats()`
after a world start. Before is the live reading of the modapi31 deploy.

| Page number | Before | After |
|---|---:|---:|
| new chunks/s (streaming window) | 14.52 | **16.14** |
| terrain per decorated chunk | 347.2 ms | **332.9 ms** (cold bench) |
| terrain chunks per decoration | 2.08 | **1.73** (cold bench) |
| CPU per decorated chunk | 443.7 ms | **463.9 ms** (cold bench) |
| mean ms per fast chunk | 112 ms | **170.5 ms** |
| errors | 0 | **0** |

The two readings are not the same window: the before row is a streaming
`genStats()` sample, the after terrain/CPU rows are `window.genBench(6)` (256
decorated chunks on a cold 16x16 square, 7.48 chunks/s, 133.6 ms wall per
chunk). The streaming `genStats()` on the new build reports 16.14 new chunks/s
and 158.5 ms of terrain per terrain chunk (185,613 ms over 1,171 chunks), with
1,184 terrain chunks handed to workers and 384 cached. `msPerFast` is higher
than the old reading while throughput is also higher, so the fast-path mean is
not a like-for-like comparison across builds; the chunks/s and the bench are.

### Worker sweep, deployed page, 256 decorated chunks, cold

`window.genBench(n)`, shipped path. The modapi31 column is the previous deploy.

| Workers | Before | After | CPU/decorated before | CPU/decorated after | terrain chunks/deco after |
|---:|---:|---:|---:|---:|---:|
| 2 | 4.77 c/s | — | 325.7 ms | — | — |
| 4 | 6.07 c/s | — | 488.5 ms | — | — |
| 6 | — | **7.48 c/s** | — | **463.9 ms** | 1.73 |
| 8 | 6.36 c/s | — | 780.0 ms | — | — |

Only 6 workers was measured on the new build; the 2/4/8 rows are the previous
deploy on the same box.

## The decoration (feature) stage in Rust (modapi33 and modapi34)

Written 2026-12-15. modapi33 put the first 159 of the 323 placed features in
`rustcore/src/features.rs` (ores, disks, simple blocks, block columns,
multiface growth, vines, vegetation patches, springs, underwater magma and
the selectors). modapi34 finishes the stage: **all 323 of the 323 placed
entries now dispatch in Rust**. Of those, 259 implement real feature behaviour
(the full 26.3 tree family and its decorators, ore veins and blobs, disks,
simple blocks, block columns, multiface growth, vines, vegetation patches,
springs, underwater magma, monster rooms, geodes, huge brown and red
mushrooms, fallen trees, lakes and the selectors). The other 64 placed
entries use feature types that the JS `makeImpl` skips before its placement
chain; the compiler maps them to a matching no-op in Rust, so both paths write
nothing for them and no feature is half-wired. The JS path stays behind
`?features=js`, and a failed Rust call falls back to JS for that feature only.
Details of the crate, the table compiler and the bridge are in
`docs/rust-core-26.3.md`.

### Parity first

`node rustcore/tools/features-diff.mjs` (part of `npm test`): **399 chunks
compared, 0 blocks differ, 0 biomes differ** over seeds 42, 0 and 263. It
covers the spawn 5x5, a far 3x3, plains/forest, desert, mountaintop,
taiga/spruce, jungle, swamp, savanna/acacia, badlands, snowy, swamp/ocean
edge and a tree ring whose outer chunks spill trees into the compared
neighbours. `tests/test-worldgen-parity.mjs` stays at **35 checks, 0 failed**
(200 chunks x 3 seeds, including its golden decoration hashes), `oracle263`
stays at 612/647 real-Java checks, `terrain-diff` at 59/0, the terrain-sharing
test at 4/0 and the full suite at **49 checks, 0 failed**.

### Node

Two tools, both on this box:

| Node decoration | Rust | JS |
|---|---:|---:|
| `features-diff.mjs` timing, full 399-chunk comparison (suite run) | **9.8 ms/chunk** | 21.3 ms/chunk |
| `features-bench.mjs` decoration pass in `genChunk`, seed 42, 12 chunks, fresh generator | **36.6 ms/chunk** | 105.5 ms/chunk |
| `features-bench.mjs` decoration pass in `genChunk`, seed 0, 12 chunks, fresh generator | **30.6 ms/chunk** | 59.2 ms/chunk |

Those timings move with box load (earlier runs read 13.9 against 24.2 ms/chunk
on features-diff and 49.1 against 126.2 on features-bench seed 42; Rust was
lower every time).

`features-bench.mjs` uses the same split as the worker (`wall - terrain -
convert`). The full `genChunk` wall time on those clean runs is still dominated
by terrain: seed 42 590.8 ms/chunk Rust against 711.4 ms JS (terrain 553.8
against 605.1); seed 0 647.1 against 669.1 (terrain 616.0 against 609.0).

### Live page, before and after

Same deployed build, same site, same 6-vCPU test browser (hardwareConcurrency
6), **6 workers**, `window.genStats()` after a world start. "Before" is the
same build with `?features=js`; "after" is the shipped path (Rust features
on). `wasm.core` is `embedded`, `terrain` true and `features` true (false with
"js path selected" under `?features=js`).

`window.genBench(6)`, 256 decorated chunks on a cold 16x16 square, two runs
each:

| Page number | Before (`?features=js`) | After (Rust) |
|---|---:|---:|
| new chunks/s | 4.54 - 4.71 | **7.27 - 7.54** |
| feature stage per decorated chunk (`featuresMs`) | 99.2 - 101.5 ms | **59.6 - 64.1 ms** |
| CPU per decorated chunk (`cpuPerDecorated`) | 480.9 - 482.3 ms | **443.9 - 472.6 ms** |
| terrain per decorated chunk | 357.7 - 358.5 ms | 361.3 - 385.4 ms |
| structures per decorated chunk | 23.0 - 23.1 ms | 21.2 - 21.4 ms |
| wall per chunk | 212.4 - 220.1 ms | **132.7 - 137.6 ms** |
| errors | 0 | **0** |

The terrain and structure rows are the same path in both columns; they move
by run-to-run noise, so the clean reading is `featuresMs` (about 37-42% less
here), plus the chunks/s and wall rows.

Streaming `genStats()` on the same deployed build (6 workers, 6 cores):

| Streaming `genStats()` | Before (`?features=js`, 77 s) | After (Rust, 88 s) |
|---|---:|---:|
| new chunks/s (`chunksPerSec`) | 8.27 | **10.47** |
| decorated chunks/s (`decoratedPerSec`) | 2.19 | 2.00 |
| feature stage (`featuresMs`) | 98.9 ms | **52.7 ms** |
| CPU per decorated chunk (`cpuPerDecorated`) | 380.2 ms | 462.2 ms |
| terrain per decorated chunk | 262.7 ms (2.01 chunks) | 378.2 ms (2.37 chunks) |
| structures per decorated chunk | 17.2 ms | 34.3 ms |
| convert per decorated chunk | 1.4 ms | 2.0 ms |
| decorated chunks / errors | 169 / 0 | 177 / 0 |
| terrain share given / built / cached | 641 / 681 / 384 | 903 / 1090 / 384 |

The terrain, structure and CPU rows are the same paths in both columns and
move with box load and how much terrain the ring had to build; the clean
streaming reading is `featuresMs`, about 47% lower on this run.

The modapi32 deploy, on its own box and window, read 7.48 chunks/s, 463.9 ms
CPU and 332.9 ms terrain per decorated chunk in `genBench(6)`; that reading is
from a different run and is not directly comparable with the rows above.

## The structure stage in Rust (modapi35)

Written 2026-12-15. modapi35 moves structure placement and the terrain fit
check into `rustcore/src/structures.rs` (`structures26_chunk`). The stage
order stays terrain -> features -> structures -> conversion; the JS structure
pass stays the fallback behind `?structures=js` and on a failed Rust call.
Structure positions, starts, save format, blocks and biomes do not change.
The JS `SETS` table defines 12 structure sets (25 entries); strongholds,
ancient cities, woodland mansions, trail ruins and nether/end structures are
not placed by the JS generator, so they are not in Rust either.

Update (2026-12-20, item 10): this section is the 2026-12-15 modapi35 record.
Item 10 now builds `SETS` from the 21 real 26.3 structure sets and trims the
Rust structures26 table back to its 14 sets / 44 entries at load
(`sanitizeStructureTables263` in `gen263.js`), while structures2 owns the
other 7 sets. Template structures are painted from the real `.nbt` templates
by `templates-pass263.js` (Rust template painter with JS fallback flag).
`rustcore/tools/structures-diff.mjs` still compares 489 chunks with 0 block
diffs and 0 start diffs.

### Parity first

`node rustcore/tools/structures-diff.mjs` (part of `npm test`): **489
chunks compared, 0 blocks differ, 0 starts differ** over seeds 42, 0 and 263.
It compares isolated target chunks with a real terrain neighbourhood on the
spawn 5x5, far 3x3, ocean, desert, taiga, jungle, swamp edge, mountains and
structure windows covering 23 of the 25 placed ids (mineshaft normal/mesa,
buried_treasure, desert_pyramid, jungle_pyramid, igloo, swamp_hut, monument,
ocean_ruin cold/warm, shipwreck/beached, ruined_portal plus desert/jungle/
mountain/swamp variants, pillager_outpost and village
desert/plains/savanna/snowy/taiga; ruined_portal_ocean and
ruined_portal_nether were not selected in these windows). Starts are
compared including id, chunk, bounding box, pieces, rotation and mirror.
The other gates hold: `tests/test-worldgen-parity.mjs` **35 checks, 0 failed**
(200 chunks x 3 seeds, including its golden decoration hashes), `oracle263`
612/647, `terrain-diff` 59/0, `features-diff` 399/0, and `build-docs
--check` passes.

### Node

`rustcore/tools/structures-diff.mjs` full run, structure pass per chunk:

| Tool | Rust | JS |
|---|---:|---:|
| `structures-diff.mjs`, 489 chunks (all seeds/windows) | **12.18 ms/chunk** | 19.80 ms/chunk |

Those timings move with box load; Rust was lower on every full run.

### Live page, before and after

Same deployed build, same site, same 6-vCPU test browser (hardwareConcurrency
6), **6 workers**, `window.genStats()` after a world start. "Before" is the
same build with `?structures=js`; "after" is the shipped path (Rust structures
on). `wasm.structures` is `true` on the shipped path and `false` with
`js path selected` under `?structures=js`; `wasm.core` is `embedded`,
`terrain` and `features` stay `true`, and errors stay 0.

`window.genBench(6)`, 256 decorated chunks on a cold 16x16 square:

| Page number | Before (`?structures=js`) | After (Rust) |
|---|---:|---:|
| chunks/s | 7.80 | **8.55** |
| wall ms/chunk | 128.2 | **116.9** |
| CPU ms/chunk | 579.0 | **524.5** |
| stage terrain ms/decorated (chunks) | 472.4 (1.95) | 449.3 (1.99) |
| stage features ms/decorated | 70.6 | 63.7 |
| stage structures ms/decorated | 43.0 | **18.0** |
| stage convert ms/decorated | 1.9 | 2.0 |
| errors | 0 | 0 |

The `genBench()` result object snapshots `wasm` at worker ready, before the
first decorated chunk; the live `genStats()` reading below, taken after world
start, reports `wasm.structures: true` for the Rust path.

Streaming `genStats()` on the same deployed build (6 workers):

| Streaming `genStats()` | Before (`?structures=js`) | After (Rust) |
|---|---:|---:|
| window | 25,292 ms, 145 decorated, 161 samples | 20,172 ms, 91 decorated, 107 samples |
| chunks/s | **6.37** | 5.30 |
| decorated/s | **5.73** | 4.51 |
| errors | 0 | 0 |
| CPU ms/decorated | 504.3 | 575.1 |
| stage terrainMs | 410.5 | 505.4 |
| stage featuresMs | 60.7 | 58.2 |
| stage structuresMs | 38.1 | **24.0** |
| stage convertMs | 2.7 | 2.4 |
| terrain chunks/decorated | 2.37 | 2.98 |
| `wasm.structures` | false (`js path selected`) | true |
| `wasm.core` | embedded | embedded |

The streaming windows are not equal-length samples; `genBench(6)` is the
fixed-work comparison. The after sample had a larger per-decorated terrain
share (2.98 terrain chunks per decorated chunk against 2.37), which accounts
for its higher CPU ms/decorated; `structuresMs` fell from 38.1 to 24.0 ms.

Not done in this piece: the block-state conversion. Structures not present in
the JS `SETS` table are not added.

## The block-state conversion stage in Rust (modapi36)

Written 2026-12-15. modapi36 moves the final conversion stage — palette/state ids
to finished 1.8 blocks and per-section biomes — into `rustcore/src/convert.rs`
(`convert26_chunk`). The stage order stays terrain -> features -> structures ->
conversion; the JS conversion stays the fallback behind `?convert=js` and on a
failed Rust call. Blocks, biomes and the save format do not change.

### Parity first

`node rustcore/tools/convert-diff.mjs` (part of `npm test`): **419 chunks
compared, 0 blocks differ, 0 biomes differ**. That is all 296 full chunks from
the three real-Java oracle captures (seed 42 87, seed 0 92, no-features 117)
plus 123 generated raw chunks (seeds 42, 0 and 263: spawn 5x5 and a far 4x4).
The comparison covers **all 237 distinct block-state ids** present in the
captures. Node conversion time on that tool: **0.194 ms per chunk on Rust
against 0.456 ms per chunk on JS** in the suite run (timings move with box
load; an earlier run read 0.192 against 0.468). The other gates stay green:
`tests/test-worldgen-parity.mjs` **35 checks, 0 failed**, `oracle263` 612/647,
`terrain-diff` 59/0, `features-diff` 399/0 and `structures-diff` 489/0.

### Live page, before and after

Same deployed build, same site, same 6-vCPU test browser (hardwareConcurrency
6), **6 workers**, `window.genStats()` after a world start. "Before" is the
same build with `?convert=js`; "after" is the shipped path (Rust conversion
on). `wasm.core` is `embedded`, `terrain`, `features` and `structures` stay
true, `wasm.convert` is `true` on the shipped path and `false` with
`js path selected` under `?convert=js`; errors stay 0.

`window.genBench(6)`, 256 decorated chunks on a cold 16x16 square:

| Page number | Before (`?convert=js`) | After (Rust) |
|---|---:|---:|
| chunks/s | 5.19 | **6.63** |
| wall ms/chunk | 192.5 | **150.9** |
| CPU ms/chunk | 424.9 | **393.3** |
| stage terrain ms/decorated (chunks) | 361.3 (1.84) | 332.6 (1.73) |
| stage features ms/decorated | 59.4 | 56.2 |
| stage structures ms/decorated | 2.4 | 5.0 |
| stage convert ms/decorated | 1.8 | **0.2** |
| errors | 0 | 0 |

The `genBench()` result object snapshots `wasm` at worker ready, before the
first decorated chunk; the live `genStats()` readings below report
`wasm.convert: true` for the Rust path.

Streaming `genStats()` on the same deployed build (6 workers):

| Streaming `genStats()` | Before (`?convert=js`) | After (Rust) |
|---|---:|---:|
| window | 39,841 ms, 169 decorated, 209 samples | 39,916 ms, 168 decorated, 278 samples |
| chunks/s | 5.25 | **6.96** |
| decorated/s | 4.24 | 4.21 |
| errors | 0 | 0 |
| CPU ms/decorated | 333.7 | 385.5 |
| stage terrainMs (chunks) | 274.5 (1.92) | 325.3 (2.14) |
| stage featuresMs | 55.9 | 56.5 |
| stage structuresMs | 1.9 | 4.2 |
| stage convertMs | 1.4 | **0.3** |
| `wasm.convert` | false (`js path selected`) | true |
| `wasm.core` | embedded | embedded |

The convert slice itself drops from 1.8 to 0.2 ms per decorated chunk in the
bench and from 1.4 to 0.3 ms in the streaming sample. The throughput, CPU and
terrain rows also move with terrain-share variance (1.84 against 1.73 terrain
chunks per decorated chunk in the bench, 1.92 against 2.14 in the unequal
streaming windows) and box load; `convertMs` is the clean like-for-like
reading. All four generation stages — terrain, features, structures and
conversion — now run in Rust, with the JS paths kept as fallbacks.


## Simulation in Rust (modapi37)

modapi37 does not change world generation. It moves the fluid decision kernel
(`rustcore/src/fluids.rs`), the scheduled block-tick queues
(`rustcore/src/ticks.rs`) and the redstone/piston kernels
(`rustcore/src/redstone.rs`) into Rust, behind `?fluids=js` and `?redstone=js`
fallbacks. The generation stages (terrain, features, structures, conversion)
and their timings above are unchanged.

Both new parity tools build their scenarios above real converted oracle chunks
from `tests/fixtures/263-oracle-seed42.bin` and `seed0.bin` (179 chunks):

| Tool | Scenarios | Ticks per path | Mismatches | Rust ms/tick | JS ms/tick |
|---|---:|---:|---:|---:|---:|
| `rustcore/tools/fluids-diff.mjs` | 2,200 | 199,070 | 0 | 0.0376 | 0.0300 |
| `rustcore/tools/redstone-diff.mjs` | 2,100 | 30,000 | 0 | 0.1852 | 0.0419 |

`fluids-diff` covers water on slopes (630), falling water (314), lava meeting
water (314), source removal (314), lava flow (314) and flow over the real
fixture terrain (314). `redstone-diff` covers 300 scenarios each of wire
power, repeaters, comparators, pistons pushing and pulling, lamps, doors and
rails. Timings move with box load; the Rust path includes the small scene
copy per call (ten fluid cells, or a 5x5x5 box for redstone), so at this tiny
per-call scale it is not faster than the JS reference, but every compared
state, queue, drop, sound and block action matches. The full
`tests/test-263-all.sh` suite stays green, including oracle263 on both seeds,
worldgen-parity and terrain-share.

## Item 11: Beardifier terrain adaptation

Item 11 moves structure terrain adaptation out of the post-paint pass and
into the density path: `final_density` already ends in the
`minecraft:beardifier` node, and the JS density sampler and the Rust `d263`
op array (new `BEARDIFIER` op, fed by `d263_beardifier_set`) evaluate it per
block column with the vanilla `beard_thin`/`beard_box`/`bury`/`encapsulate`
and junction formulas. The terrain stage still fills the same 4x8x4
interpolation grid and per-block volume; piece collection only runs for
chunks near assembled starts. Strongholds (concentric rings) are included via
the new `structures2_ring_positions` export, and the live Nether/End bridge
sets and clears the shared d263 Beardifier around each chunk call (using a
base raw Nether cache without beardifier for structure heights, so
`nether_fossil` pieces cannot recurse into terrain generation). The measured
numbers above pre-date item 11 and were not re-measured for it.
