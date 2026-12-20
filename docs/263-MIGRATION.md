# 26.3 singleplayer — native foundation and work queue

Date: 2026-12-05. This is the handoff for the 26.3 singleplayer parity work.
It is deliberately not a parity claim: it records what became *measurable*
today and the order the rest should follow.
> Note (2026-12-10 cleanup): one-off probe scripts named in this log
> (`tests/treecmp263.mjs`, `tests/treebatch263.sh`, and similar `*263.mjs`
> scratch comparisons) were deleted. They were history, not gates. The
> gates that remain are in `tests/test-263-all.sh`. Results quoted below
> stand as recorded.


## TL;DR

- A real Java 26.3 oracle now runs locally (offline, seed 42 and seed 0) and
  two spawn captures are saved with deterministic hashes:
  **179 real chunks, 5,697,685 solid blocks, 0 mismatches**.
- A's 26.3 chunk decoder was **wrong for the real wire format**. It read
  `bitsPerEntry` as a VarInt, expected a VarInt long-array length, and read
  light layers as fixed 2048-byte arrays. 26.3 uses a **byte** bitsPerEntry,
  an **implicit** long count, and **VarInt-prefixed** light layers. Real
  captures underflowed; the old self-test only passed because it encoded the
  old layout symmetrically.
- 26.3 network NBT is **anonymous** (tag id + payload, no root name). A's
  777 modules used the named reader. Fixed across config/item/play/session.
- A native 26.3 column store now exists (`Chunk263`: 24 sections, y -64..319,
  global state ids, palettes, biomes, block entities, light) and round-trips
  every oracle chunk with exact per-chunk hashes.
- The 26.3 state table now round-trips **all 35,723 states** through
  decode/encode (properties, defaults, air set).
- The native block, item and entity registries are in place and cross-checked:
  **1,286 blocks / 35,723 states**, **1,658 items** (1,129 block items, 529
  non-block items, 157 technical blocks without an item), **161 entities**.
  B's jar-derived ranges/defaults match A's independently built state table on
  every block.
- Native collision/selection shapes cover every block and state: **338 shape
  ids**, 35,575 selectable states, 148 empty, 64 intentionally empty wall
  states (no sides, `up=false`). Audit item 7 resolves those 64 states to the
  same wall's real `*_wall_post` model part and real post shapes.
- The native state→blockstate resolver covers **all 35,723 states** against the
  real 26.3 assets: 20,267 variant states, 15,456 multipart states, 0 missing
  files. Visual coverage is exact: **2,599 unique models and 1,288 unique
  textures**, 0 missing models/textures. 26.3 states carry every serialized
  property, so this resolver needs no neighbour lookup.
- The native biome registry has all **67 biomes** (57 overworld / 5 nether /
  5 end) with colours, temperature, precipitation and the full effect block.
  All biome ids in both real oracle captures are valid; they cover 7 biomes.
- `World263` now maps native `Chunk263` columns by world coordinates: both
  captures load, and **65,872 sampled states** plus biome samples match the
  columns exactly (negative coordinates, boundaries, mutation and auto-create
  included).
- Native item defaults are present for all **1,658 items / 69 component keys**
  (max stack, damage, food, tools, attributes, rarity, model/name); 248 items
  are unstackable. A native `ItemStack263` now merges those defaults with a
  per-stack component patch and implements count clamping, damage, copy, split
  and grow. Inventory/menus are not wired yet.
- The remaining 26.3 wire registries are covered: **49 block-entity types** and
  **44 entity data serializers** (BYTE through DYE_COLOR).
- The client still boots 26.3 and renders the title screen after these changes
  (verified in the cloud browser; only expected `config.json` 404 and a relay
  CORS warning).
- The native render layer now exists: **per-state paint occlusion / light /
  emission / shade / render shape** for all 35,723 states (5,831 value sets,
  303 occlusion shapes) and a **native 26.3 mesher** over the real 26.3
  blockstates/models/atlas. It meshed **818 generated sections of the real
  seed-42 capture** into **2,629,584 vertices** (solid 1,425,232, cutout
  1,075,992, translucent 128,360) in **2.29 ms/section** (mesh only), with
  every modelled state resolved, no vertex/UV escapes, and deterministic
  output. The 1.8 mesher is untouched.

## What the oracle is

`external/server263/`:

- `server.jar` — pinned Mojang 26.3 server, SHA-1
  `33680f5f2ac32864d6d7cf5e56a705fdb3e05f4c`, 62,294,556 B.
- `external/jdk25/` — Temurin JDK 25.0.5.1 (26.3 requires Java 25);
  provides both `java` and `javac` for the probes. The download archive and
  `lib/src.zip` are not kept.
- `start.sh <seed> <level> <port>` / `stop.sh` — offline, `white-list=false`,
  view-distance 4, simulation-distance 4, structures on.
- The server is used only as an oracle. It is not a dependency of the game.

Captures (`tests/fixtures/263-oracle-<name>.json/.bin`):

| name | seed | chunks | solid blocks | global hash | SHA-256 of binary |
| --- | ---: | ---: | ---: | ---: | --- |
| seed42 | 42 | 87 | 2,792,910 | 2653418207 | `6f5636bc5b4d98530c4b2644508975b0f5f513354801c003dea916aa63b442f6` |
| seed0 | 0 | 92 | 2,904,775 | 2786413852 | `ca6cd3b5f485aa231993281d1688fae9c7abfeb4d046e1a581efff4a55d8e210` |

The `.bin` format is `MC263OR1`, u32 chunk count, then per chunk `i32 x`,
`i32 z`, and 24 sections of `i16 nonEmpty`, `i16 fluids`, 4096 × `u16 state`,
64 × `u8 biome`. Both captures are **scratch-only**: they contain
Java-generated world data and must not be shipped with the game. The server
and JRE are downloads, not project files.

## Code added / changed

Added:

- `app/js/world/chunk263.js` — native column/section store:
  - `MIN_Y -64`, `WORLD_HEIGHT 384`, `SECTION_COUNT 24`, 35,723-state registry.
  - `PalettedContainer263` (single / indirect / direct) with lazy
    materialization; compact palette storage until a section is edited.
  - `Section263`, `Chunk263`, block/biome get/set, column encode/decode,
    `toLegacyChunk(mapState)` bridge for the current 1.8 renderer.
  - Correct 26.3 wire shape: byte bits, implicit fixed-size long arrays,
    min 4 bits for blocks, min 1 bit for biomes.
- `app/js/world/blocks263.js` + `data/mc263-blocks.json` — native block
  registry: id/name lookup, state range/default, `stateToBlock` map, air set,
  hardness/light/material/bounding box/property schema (524 KB compact).
- `app/js/world/items263.js` + `data/mc263-items.json` — native item
  registry (1,658 ids, names, stack sizes; 136 KB).
- `app/js/world/entities263.js` + `data/mc263-entities.json` — native
  entity registry (161 ids, dimensions, category; 20 KB).
- `app/js/world/shapes263.js` + `data/mc263-shapes.json` — collision,
  per-state selection and model offsets (258 KB): 338 shapes, all 1,286
  blocks, all 35,723 selection entries.
  - Per-block collision is one shape id or an array indexed by local state
    (`state - minStateId`); selection is indexed by global state id.
- `app/js/world/blockstates263.js` — native global-state resolver:
  variant-key and multipart `when` matching, returns the same
  `{file, props, variant}` shape as the 1.8 resolver. No neighbourhood reads.
- `app/js/world/biomes263.js` + `data/mc263-biomes.json` — 67 native
  biomes with ids, dimensions, colours, temperature/rainfall, precipitation and
  effects (34 KB).
- `app/js/world/itemDefaults263.js` + `data/mc263-item-defaults.json` —
  1,658 item defaults / 69 component keys (764 KB); component accessors and
  max-stack helper. Wire patches still come from `item-slot-777`.
- `app/js/world/itemStack263.js` — native 26.3 ItemStack: item id/name,
  count clamp, defaults + component patch, damage, copy/split/grow/matches.
- `app/js/world/world263.js` — native chunk map with world-coordinate
  state/biome get/set, negative coordinates, auto-create and column removal.
- `app/js/world/render263.js` + `data/mc263-render.json` — native
  per-state render properties: paint occlusion boxes, light damping/emission,
  solid/suffocates/view-blocking/collision flags, render shape and a
  precomputed six-face cull mask (5,831 value sets, 303 occlusion shapes,
  308 KiB).
- `app/js/render/tint263.js` — 26.3 biome tint sources: data-driven
  grass/foliage/dry-foliage/water effects, swamp noise and dark-forest
  modifiers, else the shared colormaps.
- `app/js/render/mesher263.js` — native section mesher: native state
  resolution, per-state occlusion culling, sprite-layer quad routing
  (solid/cutout/translucent), per-state AO shade, model offsets, and 26.3
  fluids (level/falling, waterlogged cells, bubble columns).
- `app/js/world/blockEntities263.js` + `data/mc263-block-entity-types.json`
  — 49 native block-entity types.
- `app/js/world/entityData263.js` +
  `data/mc263-entity-data-serializers.json` — 44 native entity data serializers.
- `app/data/mc263-{blocks,items,entities,shapes,biomes,item-defaults}.json`
  — compact native tables generated by `tests/gen-*.mjs` from B's
  jar-derived 26.3 reports; state ranges/defaults are cross-checked against
  A's own table.
- `app/package.json` — `"type": "module"` so Node tests import the same
  ESM modules the browser runs.
- Node tests/gates in `tests/`: `test-states263.mjs`, `test-blocks263.mjs`,
  `test-registries263.mjs`, `test-shapes263.mjs`, `test-blockstates263.mjs`,
  `test-visual263.mjs`, `test-biomes263.mjs`, `test-item-defaults263.mjs`,
  `test-world263.mjs`, `test-chunk263.mjs`, `test-oracle263.mjs`,
  `test-263-all.sh`, `oracle-263-chunks.mjs`, `263-worldgen-inventory.mjs`.
  The shape/blockstate/visual tests read B's 26.3 assets and the state table;
  the assets are scratch-only and none of their bytes ship with A.

Changed:

- `app/js/net/chunk-modern.js` — real 26.3 container/light layout;
  self-test updated; direct-container regression added.
- `app/js/net/proto-modern.js` — light layers are VarInt-prefixed.
- `app/js/net/nbt.js` — `readNbtAnonymous` / `writeNbtAnonymous`.
- `app/js/net/config-modern.js`, `config-session-777.js`,
  `item-slot-777.js`, `play-codec-777.js` — anonymous 26.3 NBT for
  components, block entities and text.
- `app/js/net/mc-states.js` — `initStates`, `encode`, `defaultCombo`,
  `defaultState`, `isAirState`, `statesForBlock`, cached name lookup.

No commit was made; A's tree remains uncommitted/untracked.

## Gates and how to run them

```bash
# one-time oracle setup (downloads JRE + server, starts seed 42)
external/server263/start.sh 42 world 25568
ORACLE_NAME=seed42 ORACLE_SEED=42 node tests/oracle-263-chunks.mjs

# optional second seed
external/server263/start.sh 0 world0 25568
ORACLE_NAME=seed0 ORACLE_SEED=0 node tests/oracle-263-chunks.mjs

# all Node-side gates (captures must exist)
tests/test-263-all.sh

# worldgen parity gates (seed 42, spawn chunk -2,0)
node tests/test-generator263.mjs                 # chunk (0,0), full decoration
node tests/test-multichunk263.mjs 12             # 12-chunk table
node tests/regiongate263.mjs bfs '-2,-2,1,1'     # 16-chunk region
node tests/ordergate263.mjs chess:bfs:NESW       # order-model comparison
node tests/structindex263.mjs 0,1,2,3,4          # mineshaft seed-index sweep
node tests/biomegate263.mjs seed42               # 4x4x4 biome grid, all chunks
node tests/nofeatgate263.mjs                     # terrain vs no-features oracle
node tests/dumpdiff263.mjs chess:bfs:NESW 0,2    # per-cell state diff dump
node tests/allgate263.mjs 0 44 tests/a.json    # 3x3 scorer, chunk slice
node tests/region87.mjs bfs tests/87-region.json  # all 87 chunks, one region
SPLICE=1 node tests/patch263.mjs patch 0,2       # patch attribution on oracle terrain
SPLICE=1 node tests/patchcmp263.mjs 0,2          # clay/moss anchor-map comparison
SPLICE=1 node tests/ordertest263.mjs 0,2         # 3x3 order-position sweep
node tests/firstpatch263.mjs 0,2                 # first real floor patch vs oracle
node tests/leafdist263.mjs -1,4 -1,3             # dark-oak diff split, trunks, first log, shift test
node tests/treecanopy263.mjs --matrix            # jar vs port, one dark oak into a pre-filled canopy
```

Measured today:

- states: **78,454** checks, 0 failed.
- native blocks: **15,099** checks, 0 failed (all 1,286 blocks/35,723 states).
- native item/entity registries: **7,294** checks, 0 failed.
- native shapes: **64,166** checks, 0 failed.
- native state→blockstate: **158,436** checks, 0 failed (142,914 before audit item 7 added the 64 wall plus 2 stale-blockstate checks).
- visual asset coverage: **0 missing models, 0 missing textures** (2,599 /
  1,288 unique), all 35,723 states.
- native biomes: **427** checks, 0 failed; all oracle biome ids valid.
- native item defaults/components: **8,308** checks, 0 failed.
- native ItemStack: **1,687** checks, 0 failed (all 1,658 items).
- native per-state render properties: **178,663** checks, 0 failed
  (all 35,723 states against the jar report; face masks and anchors).
- native mesher over real 26.3 assets and the seed-42 capture: **30** checks,
  0 failed; 818 sections, 2,629,584 vertices, 2.29 ms/section mesh.
- native block-entity/entity-data registries: **201** checks, 0 failed.
- native world store: **209** checks, 0 failed over 65,872 sampled states.
- captured-fixture chunks: **479** checks, 0 failed.
- A chunk self-test: **22/22**; config self-test: **10/10**.
- real seed42 oracle: **612** checks, 0 failed.
- real seed0 oracle: **647** checks, 0 failed.
- native build: **1.63 ms/chunk** for 179 chunks, ~108 MB RSS including both
  capture buffers.
- native encode: **3.01 ms/chunk**, ~22.1 KB/chunk; encode+decode of 10 real
  chunks: **101 ms** total (10.1 ms/chunk). These are the first honest
  performance numbers for the native format; optimization comes after parity.
- native state resolution: **4.68 µs/state** uncached (213,564 states/s,
  35,723 states × 20 passes, Node); the mesher's existing per-state model cache
  amortises this once a state has been seen.

## Gap matrix (singleplayer 26.3)

| System | A today | 26.3 target / evidence | Next concrete step |
| --- | --- | --- | --- |
| World format | The 1.8 `Chunk` legacy cell store is still authoritative for gameplay and old saves, now widened to 24 sections for bounds. A native `sections263` copy of real 26.3 state ids rides alongside it on the 26.3 generator -> worker -> server -> `map_chunk` (`nativeData`/`nativeBitMap`) -> client `Chunk` path; the slice and Rust/JS native mesher draw it over -64..319 with 24-section lighting (`lights_compute24`). Local edits clear the native copy and fall back to legacy rendering. Saves persist the legacy 24-section form, not the native ids | Native-only column type, palette-compressed protocol 777 packets, native light in the wire format, native persistence, and gameplay/inventory using native states | Make native state ids authoritative for gameplay and protocol, compress native sections, persist native palettes, and replace the legacy-cell interaction/drop paths |
| Block registry | Native ids/properties/ranges/shapes/resolver/render properties done; every state resolves a real 26.3 model and texture, and the native mesher builds real geometry from them | 1,286 blocks, 35,723 states, native hardness/light/shapes/models | Keep the 1.8 mesher for the legacy path until the native path is live; swap per-column |
| Items | Native id/name/stack, component defaults and `ItemStack263` done; 1.8 metadata/damage inventory still drives the game | 1,658 items, 115 wire components, patches, hashes | Wire ItemStack263 into inventory/menus and the 777 item-stack codec |
| Biomes | Native id/name/colour/effects registry done (`biomes263`); native 26.3 biome id columns now reach the client (`Chunk.biomes263`, `World.getBiome263`, `map_chunk` `pkt.biomes263`, mesh slices) and drive grass/foliage/water tints, sky/fog/cloud/water-fog colours and map colours, with the 1.8 biome table as fallback only; weather rain/snow, shader temperature/precipitation, entity temperature and the F3 biome line prefer 26.3 biome data through `world/biome-live263.js` (see `docs/biome-colours.md`) | 67 biomes with full 26.3 effects | Verify colours and climate reads in a browser/GPU run |
| Entities | Native id/dimension and data-serializer registries done (`entities263`, `entityData263`); 1.8 models/AI/metadata | 161 types, native rigs/layers/animations/equipment | Native entity renderer adapters and per-type metadata keys; AI later |
| Block entities | Native type registry done (`blockEntities263`); wire records kept raw in `Chunk263` | 49 types with 26.3 NBT and renderers | Typed block-entity decode + renderers (chest/sign/etc.) |
| Worldgen | Exact 1.8 GenLayer/terrain; not transferable | 34 density-function node types, 64 noises, 67 biomes, 273 placed features, 21 structure sets (jar inventory in `263-worldgen-inventory.json`) | Implement noise/density AST + overworld router first; compare final chunks to both oracle captures |
| Simulation | 1.8 redstone/fluids/fire/growth/mobs/etc. | 26.3 tick order, RNG, item components, AI | Port by family with the Java server as the oracle; add golden tick traces |
| UI/audio/particles | 1.8 layouts/tables | 26.3 screens, HUD, sounds, particles | B's GUI/sound tables and A's renderer; port screen by screen |
| Performance | Wasm worldgen, GPU buffer work, 1.8 tick budget | Same budgets at 26.3 render distance/entity counts | Define budgets; measure native chunk decode/render, then optimize |

## Findings that change the plan

1. **A's 26.3 chunk path was not actually 26.3-compatible.** Any future
   protocol work must be tested against native captures, not symmetric
   synthetic encoders. The new oracle exists for exactly this reason.
2. **The state table is solid**; the missing layer is the native *properties*
   and *world* around it.
3. **A's 1.8 worldgen is not a head start for 26.3 worldgen.** It remains
   useful as a playable fallback and as an example of seed-exact testing; the
   26.3 worldgen must be driven by the jar's density/noise/feature data.
4. **The oracle now makes simulation parity measurable.** Use it for tick
   traces and worldgen hashes before writing large systems.
5. **B's tables are the data side of this project.** Its own checklist says
   integrated singleplayer is a missing product; the two projects are
   complementary. Do not merge B's 1.20.6 game architecture.
6. **26.3 blockstates resolve from the state alone.** Fence/wall/stair/
   redstone connection properties are already in the global state, unlike the
   1.8 meta+neighbour path. This is a real simplification for the native
   mesher. 26.3 model texture entries can also be objects
   (`{sprite, force_translucent}`), not just strings; the native model loader
   must accept both.

## Worldgen inventory

Extracted from the 26.3 jar into `tests/fixtures/263-data` (scratch only) and
summarised in `tests/fixtures/263-worldgen-inventory.json`:

- 1,144 JSON files, 5.9 MB extracted (2.0 MB compressed in the jar).
- 67 biomes, 64 noise definitions, 55 density functions, 7 noise settings.
- 240 features, 273 placed features, 52 structures, 21 structure sets,
  245 template pools, 42 material rules.
- 34 density-function node types, including `old_blended_noise` (3),
  `noise` (51), `cache` (32), `interpolated` (13), `range_choice` (21),
  `spline` (9), `blend_density` (3), `find_top_surface` (3).
- Overworld: minY -64, height 384; the end and nether are 0..255 (256) in
  the 26.3 dimension types.
- The overworld router references 106 names; `final_density`, `depth`,
  `continents`, `erosion`, `ridges`, `temperature`, `vegetation`,
  `jaggedness`, and `sloped_cheese` are the first dependency chain to port.

## Native worldgen status (latest)

Offline generator `app/js/local/vanilla26/generator263.js` now runs the
full overworld column pipeline natively: density AST (including `interpolated`
4x8 cells), NoiseBasedAquifer, material rules, 4x4x4 biome grid, cave/canyon
carvers, carver-mask fluid application and the full placed-feature pass
(`generateDecoratedChunk`, 5x5 terrain / 3x3 decoration). Seed-42 chunk (0,0)
gate (`node tests/test-generator263.mjs`):

- exact block states **99.91%** (98,304 samples; 93 cells)
- solid/air mask **99.97%**
- biomes **100%**
- terrain without features **99.44%** (was 93.85% before the carver fixes)
- no-carver terrain vs the `nocarve` probe oracle: **99.99%** (8 cells)
- deterministic (two fresh generators agree on every cell), every state valid,
  ~8 s/chunk decorated in Node (5x5 terrain + 3x3 decoration + structures)

### 26.3 native mineshafts + structure placement (2026-12-06)

`app/js/local/vanilla26/structures263.js` ports the abandoned mineshaft
end to end and is wired into the generator at `GenerationStep.Decoration`
ordinal 3 (before that step's features):

- start selection: random-spread placement (spacing 1, separation 0,
  salt 0, frequency 0.004, `legacy_type_3`), weighted `mineshaft` vs
  `mineshaft_mesa` choice, `has_structure/mineshaft` + `mineshaft_blocking`
  biome tags, start chunk check on the LCG `WorldgenRandom`.
- pieces: room/corridor/crossing/stairs/stair-spiral, `BoundingBox`,
  `StructurePiecesBuilder.moveBelowSeaLevel`, `StructureStart.placeInChunk`
  (8-chunk reference scan, first-piece reference pos, `getWritableArea`
  box = chunk x/z, minY+1..maxY).
- block states are mirrored/rotated per piece orientation exactly like
  `StructurePiece.placeBlock` (`SOUTH` mirror, `WEST` mirror+CW90, `EAST`
  CW90); fences/bars are post-processed after decoration because vanilla
  recomputes every connection from the finished chunk (`SHAPE_CHECK_BLOCKS`,
  `markPosForPostProcessing`).
- rails, minecart-chest rails, cave-spider spawners, cobwebs, planks,
  fences, iron chains and wall torches are placed with vanilla's RNG draw
  order.

Verified against a Java probe of the real classes (`MineshaftProbe`,
`StateProbe`, `StateProbe2` in `tests/fixtures/java-oracle/`): the seed-42
start at chunk (4,0) has `dy=-45`, bbox -15,0,-36..160,17,86 and 135 pieces,
identical to the native port. Chunk (0,0) now contains vanilla's 15 oak
planks, 20 oak fences (all connection states) and the corridor `cave_air`;
decorated exactness moved 0.9960 -> 0.9985 with structures on.

`clay_with_dripleaves`/`lush_caves_clay` were also rewritten against the
decompiled `VegetationPatchFeature`/`WaterloggedVegetationPatchFeature`:
Java `HashSet<BlockPos>` iteration order is reproduced (block-bucket order),
`placeGround` samples the provider before reading the cell, the waterlogged
variant keeps only unexposed columns and shifts vegetation down one block.
Clay-pool water/clay errors (17 `water -> clay` + andesite/granite swaps)
disappeared; decorated exactness 0.9985 -> 0.9988.

### 26.3 source-verified carver/material fixes (2026-12-06)

The 26.3 nested jar was decompiled with CFR (`CanyonWorldCarver`,
`CaveWorldCarver`, `WorldCarver`, `TrapezoidInt`, `MaterialSystem`,
`MaterialRuleContext`, `StoneDepthCondition`, `Heightmap`, `SimpleBlockFeature`):

- `CaveWorldCarver`: the tunnel split is integer division
  `mid = nextInt(dist/2) + dist/4`; the old fractional value meant no split
  ever happened. Cave probe recall 81.8% -> 99.4%; canyon probe recall 99.3%.
- `Mth.sin/cos(double)` use a double lookup table indexed by
  `(long)(arg * 10430.378350470453) & 0xFFFF`.
- Canyon `distance` is a float, width index `wy-minY-1`, y-scale sampled from
  the provider.
- `TrapezoidInt` JSON uses `min`/`max` (not `min_inclusive`/`max_inclusive`),
  and its triangle form draws `nextInt(max+1) - nextInt(max+1)`.
- `StoneDepthCondition` compares `stoneDepth <= 1 + offset + surfaceDepth +
  secondary`; the missing `+1` made every `on_floor` rule false, so underwater
  floors (rivers/canyons) were stone instead of gravel and 39 dirt cells under
  carved grass were lost. This single fix moved decorated exactness 0.9944 ->
  0.9960.
- `SimpleBlockFeature` places `DoublePlantBlock` when the cell above is air or
  the same fluid and replaceable (tall seagrass grows through water).

The carver-isolation probe world lives in `external/server263/nocarve` with
capture `tests/fixtures/263-oracle-nocarve.bin`. The other one-off carver probe
worlds/captures were removed once their findings were folded into the tests.

### 26.3 vanilla biome zoom (BiomeManager.getBiome)

Every biome query that vanilla routes through `LevelReader.getBiome` — the
`minecraft:biome` placement filter, `matching_biome` predicates — does **not**
read the raw 4x4x4 biome cell at the position. `BiomeManager.getBiome`
computes a fiddled 3D zoom over the eight surrounding quart corners with the
obfuscated world seed (`SHA-256(seed)` as a long, 8-corner LCG distances, the
`(uniform - 0.5) * 0.9` fiddle), then samples the winning corner. This is now
native in `features263.js` (`obfuscateSeed263`, `getFiddledDistance263`,
`biomeIdAtFuzzed`/`biomeAtFuzzed`, sync SHA-256 so it works in Node and the
browser) and `FeatureWorld263` takes `biomeZoomSeed`; the generator passes it
in. `obfuscateSeed263(42)` matches the jar's
`BiomeManager.obfuscateSeed(42)` = `-4111196313959201555`.

The fix changed the river's `seagrass_river` candidate stream decisively:
vanilla and the port now agree on 18 of 19 plant bases (all but
`10,46,11`), with two tall-vs-short selector picks left. Decorated exactness
moved 0.9988 -> 0.9991 and the seagrass cluster dropped from 27 cells to 5.

Remaining decorated-chunk errors at that point (seed 42, chunk 0,0, 98,304
cells; 93; it is 88 after the structure-index/order fixes of 2026-12-07):

- mineshaft residuals ~20: corridor/y=10 ragged-ceiling cells where a piece's
  air carve overlaps stone differently, 2 cobwebs, 1 wall torch, 2 deepslate
  gold ore; structure pieces and RNG seeded per
  `setFeatureSeed(decoSeed, index, 3)` match the Java probe, so this is a
  remaining draw-order/inside-check detail in one corridor.
- lush-cave moss/clay 25 (`moss_block` vs granite/andesite, clay vs
  granite/andesite/deepslate at y 4..7 in the river bed).
- carver boundary cells ~17 (`stone -> cave_air` / `cave_air -> stone`).
- cave vines / glow lichen ~12 and one big_dripleaf.
- ore blob boundary swaps 13 (`diorite -> granite`).
- carving `hasGrass`/`topMaterial` still not applied in `applyCarvingMask`
  (stone/dirt boundary cells), and the mask is applied in set order instead of
  vanilla's column/top-down `CarvingMask.visit` segments.

Ore-vein material rule is implemented (`MaterialContext263.oreVein`); seed-42
chunk (0,0) has no positive ore-vein density.

### Server decoration order and structure seed (2026-12-07)

The seed-42 oracle capture is a view-distance-4 disc, and its footprint
identifies the player/world-spawn chunk as **(-2, 0)**, not (0,0): around
(-2,0) the 87 captured chunks are exactly rings 1/8/16/24/32 plus six ring-5
chunks. Every earlier ring-order experiment measured rings around (0,0), which
is why none of them fit.

26.3 does not generate one chunk at a time. `ChunkTaskPriorityQueue` queues
work by ticket level, and the level grows with distance from the ticket's
chunk, so a spawn or view-distance load runs the FEATURES stages ring by ring
(Chebyshev distance). Within a ring the server's order comes from the
ticket/player trackers, and the spawn chunks are also loaded by
`PlayerSpawnFinder` before the player joins, so it is not one pure BFS.
`generateDecoratedChunk` now takes `spawnChunk` and decorates all nine chunks
of the target's 3x3 in that ring order instead of row-major (all nine still
decorate, because later neighbours spill into the target; the order decides
what the target's own pass sees). `tests/ordergate263.mjs` scores the
candidates on the eight near-spawn chunks:

| within-ring model | avg exact |
| --- | --- |
| Chebyshev rings, N,E,S,W 4-neighbour BFS tie | **0.99543** |
| Chebyshev rings, Manhattan 4-neighbour BFS tie | 0.99545 |
| Chebyshev rings, x tie | 0.99421 |
| 3x3 `ChunkTracker` BFS tie | 0.99433 |
| exact fastutil slot order of the player-ticket map | 0.99289 |

The two 4-neighbour variants are within noise of each other. The fastutil
result is useful negative evidence: it rules out "PLAYER_LOADING iteration
order alone" as the explanation and points at the `PlayerSpawnFinder` mix.

An all-angle tie (clockwise spiral within every ring, `chess:angle`) measured
0.99476 on the 12-chunk gate and was rejected even though it fixes one bad ore
overlap. The adopted model is a **hybrid**: 4-neighbour BFS for rings 0-2 (the
spawn/`PlayerSpawnFinder` area) and the clockwise angular tie from ring 3 out.
It scores **0.99559 / 0.99851** on the 12-chunk gate and **0.99536 / 0.99826**
on the 16-chunk region and is the default; pass `spawnTie: 'bfs'` or
`'angle'` to reproduce the older experiments.

The mineshaft had a second, unrelated seed bug. Vanilla groups the whole
structure registry by step and calls `setFeatureSeed(decorationSeed,
registryIndexWithinStep, 3)` once per entry, whether or not that structure has
starts in the chunk. The server's step-3 order is the datapack key order:
`buried_treasure` 0, `mineshaft` 1, `mineshaft_mesa` 2, `trail_ruins` 3,
`trial_chambers` 4. The port used 0 for the mineshaft. `tests/structindex263.mjs`
sweeps all five indices on chunk (0,0): index 1 leaves 3 mineshaft cells,
index 0 leaves 23 and index 4 (the order `VanillaRegistries.createWorldLookup`
reports) leaves 30. With index 1 the corridor ceiling, planks, fences and
rails become exact; `tests/fixtures/java-oracle/StructureOrderProbe.java` prints
the registry order this was checked against.

`makeHugeMushroomFeature` also called `properties263(state)`, but that helper
takes a block *name*, so the lookup always returned null and mushroom caps
were written with the provider's default all-true faces. Both cap branches now
use the real per-state schema; the brown/red mushroom state mismatches
(45 cells per affected chunk) are gone.

### Remaining residuals: ore overlap and lush-cave patches (2026-12-07, updated 2026-12-08)

The granite -> andesite residual was traced to one extra andesite blob in
(1,-1): the oracle's andesite cells are a strict subset of ours (1,176 vs
1,306, oracle-only 0) and the extra 130 cells are a single connected blob at
local (2..6, 21..27, 6..15). It overlaps a granite blob from chunk (1,0), so
the winner is the cross-chunk decoration order: vanilla decorates (1,0) after
(1,-1), the old NESW model did the opposite. The hybrid tie fixes it
((1,-1) 678 -> 442); row-major leaves 551. This is not an ore-feature bug -
the blob positions come from the same seeds and the only difference is which
later blob overwrites the overlap.

`javaHashSetOrder263` was re-checked against a Java probe of
`BlockPos.hashCode`: 26.3 hashes y, z, x (`(y + z*31)*31 + x`), which is what
the port computes; the hash is not the source of the patch drift.

The (0,2) clay/moss residual is not patch geometry. Connected components of
`clay`/`moss_block` match cell-for-cell for the patches both worlds place
(125/103/91/91/80/79-cell clay clusters with identical centroids); the anchor
maps agree on 181 of 208 clay columns and 120 of the 213 shared moss columns.

The earlier reading - that the extra patch came from a neighbour whose terrain
moved the scan - does **not** survive a direct test. Decorating with the
captured no-features terrain spliced in as the starting world (`terrainProvider`
hook plus `tests/splice263.mjs`) changes chunk (0,2) from 1,417 to 1,336
diffs: the entire terrain difference accounts for 81 cells, while the chunk's
terrain-only diff is 220 cells, including 61 `stone->sandstone`, 36
`dirt->sand` and 38 `cave_air`/`air` swaps. Terrain divergence in
(-1,2)/(0,3) is therefore not what moves the patch scan.

Per-feature-instance attribution in the spliced world shows where the residual
really sits: the ore-clay pass is exact (694/694 cells), ceiling moss is
210/221 and 73/74, but the floor lush patches are not - floor moss @ (0,2)
59/155, clay pools @ (-1,2) 7/105 and @ (0,3) 13/32. Ceiling and floor patches
share the same feature code, seed derivation and scan implementation, and the
ceiling one is nearly exact, so the seed/scan path is right. Floor patches are
the ones whose scan lands on a floor that earlier passes have already edited
(ore-clay blobs, previous patches, water fills).

The residual is therefore decoration-state dependent, and that is measurable:
moving the target through the nine positions of its own 3x3 (other eight fixed
in row order, vanilla terrain, `tests/ordertest263.mjs`) sweeps (0,2) from
1,292 to 1,924 diffs and its floor-moss diff from 315 to 580. The hybrid order
lands at 1,336, close to the best of the nine, so re-ordering this 3x3 cannot
remove the rest; a shared region over the whole capture gives (0,2) 1,487
diffs, so extra context does not either.

That is a cascade, not an RNG desync, and the first successful floor patch of
each pass decides it. `tests/firstpatch263.mjs` reads the real `onPlace`
stream (no attempt re-derivation) and reports the first floor ground cell each
of the nine passes actually places: **12 of the 13 passes that place any floor
ground put their first patch on an oracle anchor**, both on our terrain and
with the no-features terrain spliced in. The single miss is a different pass in
each run - a moss pass on our terrain, a clay pass on spliced terrain - and in
both cases that same pass's first success lands on an oracle anchor when the
other terrain is used. The seed/scan path is therefore aligned at the first
success; what drifts is which attempt succeeds later, once earlier passes have
changed the floor.

#### Does the first-patch result generalise? (2026-12-08)

The same test on the three worst chunks (`tests/firstpatch-weak.txt`) needed
two corrections before it meant anything there. The biome list runs
`lush_caves_ceiling_vegetation`, `lush_caves_clay`, then
`lush_caves_vegetation`, so a clay first patch whose oracle cell is
`moss_block` is consistent (the later moss overwrote it) while a moss first
patch is only consistent where the oracle cell is `moss_block`; and an anchor
in a chunk outside the capture is not a miss.

| target | terrain | captured placements | match | clay overwritten by moss | prior-state cascade | true misses |
| --- | --- | --- | --- | --- | --- | --- |
| -1,4 | ours | 12 | 10 | 0 | 1 | 1 |
| -1,4 | vanilla | 12 | 9 | 0 | 2 | 1 |
| -1,3 | ours | 14 | 12 | 1 | 1 | 0 |
| -1,3 | vanilla | 14 | 12 | 1 | 1 | 0 |
| -1,2 | ours | 13 | 11 | 1 | 1 | 0 |
| -1,2 | vanilla | 13 | 11 | 1 | 1 | 0 |

So 12/13 generalises. (-1,3) and (-1,2) have no true miss: every first floor
patch either matches or is explained by a later moss overwrite or by a prior
state that differs from the captured terrain. The one true miss at (-1,4) is
the same pass (0,2) also misses: moss `@ -1,3` puts its first patch on
deepslate at (-14,-3,56), where the oracle has deepslate, and it survives the
vanilla-terrain splice. The other (-1,4) miss in the raw count is a cascade:
moss `@ -1,5` lands at (-16,-9,85) where the oracle holds a clay pool, and
clay is not in `#minecraft:moss_replaceable`, so vanilla's scan was looking at
a surface we do not have. With vanilla terrain that pass's neighbour `@ -2,4`
also turns into a cascade (anchor andesite over the captured stone), leaving
the single deepslate miss. That fits (-1,4) being the worst chunk of the
capture (0.968), but the divergence is one pass, not a general desync.

The (0,2) result with the same classifier is still 12/13 with one true miss.

Two earlier diagnostics were removed for modelling the wrong pipeline:
`lushscan263.mjs` and `lushcover263.mjs` enumerated `count`/`in_square`/
`height_range` breadth-first and then scanned, but `FeaturePlacer` is a
depth-first stack - each attempt's feature draws happen before the next
attempt's `in_square`. Their 0.4% coverage figure was an artifact of that
model, not a measurement.

### 26.3 trees, fallen trees, huge mushrooms and geodes

`trees263.js` now carries the whole `TreeFeature` family (every trunk/foliage
placer, feature size, decorator and the `updateLeaves` distance pass) and is
verified cell-for-cell against the jar: `tests/fixtures/java-oracle/TreeProbe.java`
runs the real `Feature.DIRECT_CODEC` JSON on a mock `WorldGenLevel` (dynamic
proxy), and `tests/treecmp263.mjs` runs the same config/seed/world through
the port. Dark oak at seed 123456789 on flat ground: **0 differing state ids,
164 blocks each, 22 RNG draws each**. Two details had to be exact:

- `Direction.Plane.HORIZONTAL` iterates `Direction.values()` filtered to
  horizontal, i.e. **N, S, W, E** — the port used N, E, S, W, so every
  `getRandomDirection` shifted the wrong way.
- `TreeDecorator.Context` copies each `HashSet` into an `ObjectArrayList` and
  then stable-sorts by Y; `TreeFeature.updateLeaves` consumes the original
  trunks `HashSet` and keeps seven `HashSet<BlockPos>` buckets, so both the
  Y-sorted decorator order and the hash-table pop order of the leaf-distance
  BFS are observable. The port now emulates `java.util.HashSet` (hash
  `(y + z*31)*31 + x`, power-of-two capacity, 0.75 growth, bucket order) for
  those buckets; without it every leaf with a non-unique shortest path was one
  distance step low.
- `PlaceOnGroundDecorator` tests `state.isSolidRender()` (occlusion shape is a
  full block), not the collision bounding box. Leaves and glass are full
  collision boxes but do not occlude, so leaf-litter placements differed and
  the weighted-provider draw count drifted. The exact per-state flag is dumped
  from the jar (2,862 of 35,723 states) into `blocks263.isSolidRender263`.

`FallenTreeFeature` (`minecraft:fallen_tree`) is native: stump + `trunk_vine`,
`log_length` sample, horizontal direction, the 6-step ground settle, the
2-block ground-gap check, sideways axis logs, and the `attached_to_logs` /
`shelf_mushroom` / `trunk_vine` decorators. It always returns true (vanilla
does, even when nothing is placed). Huge brown/red mushrooms are native and
match the jar exactly (chunk 0,-1 mushroom block diffs: 0).

`GeodeFeature` is native. The geode noise is a single-octave **parity**
`NormalNoise(-4, [1.0])` seeded through `new WorldgenRandom(new LegacyRandomSource(seed))`,
so `random.js` gained a `LegacyRandomSource263` (48-bit LCG with
BitRandomSource-shaped `nextInt`/`nextDouble`) and `noise263.js` gained the
parity base-amplitude math. `BlockPos.betweenClosed` iterates x fastest, then
y, then z. Seed 42 chunk (-1,0): **every amethyst/calcite/smooth_basalt/bud
cell matches** (was 49 smooth basalt + 27 calcite + 11 amethyst missing).

Aquifer grid bounds now come from the generated volume instead of always chunk
(0,0), and `FluidStatus.at` follows vanilla's `y < fluidLevel` rule; both are
verified against `AquiferProbe cases` (`[1,1,1,0,1,0,1,1,1,0,0,0,0]`).

Seed-42 12-chunk gate, current run (exact / air mask; structures and all
feature steps included):

| chunk | exact | mask |
| --- | --- | --- |
| 0,0 | 0.9991 | 0.9998 |
| 1,0 | 0.9980 | 0.9999 |
| 1,1 | 0.9984 | 0.9993 |
| -1,0 | 0.9977 | 0.9996 |
| 0,1 | 0.9974 | 0.9990 |
| -1,-1 | 0.9970 | 1.0000 |
| 1,-1 | 0.9955 | 0.9975 |
| -2,0 | 0.9928 | 0.9987 |
| -1,1 | 0.9917 | 0.9957 |
| 0,-1 | 0.9973 | 0.9999 |
| 0,-2 | 0.9966 | 0.9993 |
| 0,2 | 0.9856 | 0.9934 |

Average exact 0.99559 / mask 0.99851 (`node tests/test-multichunk263.mjs 12`).
The row-major control on the same 12 chunks (`SPAWN=none ...`) averages 0.99456 /
0.99756, so the spawn-centred order is worth **+0.00103 average exact**. The
gain is concentrated in the dark-forest chunks: (0,-1) 816 -> 265 diffs,
(0,-2) 993 -> 334, plus (1,-1) 551 -> 442 and (1,0) 167 -> 197. Only (-2,0)
regresses (659 -> 708), which is the remaining evidence that the server's real
order is a mixture of `PlayerSpawnFinder` generations and ticket loads, not one
permutation. (0,2) is unchanged: 220 of its 1,417 diffs are terrain (shoreline
surface rules plus 38 `cave_air`/`air` swaps) and the rest are feature-level -
dark-oak/cherry leaves are the largest group, then floor lush-cave patches.
Splicing the captured no-features terrain in removes only 81 cells, so the
patch residual is not neighbour terrain either (see above).

#### Dark-oak residual is tree placement, not the leaf-distance pass (2026-12-08)

`air -> dark_oak_leaves` (10,420) + `dark_oak_leaves -> air` (10,414) +
`dark_oak_leaves -> dark_oak_leaves` (8,725) over the 87 chunks is the largest
residual group, and `dark_oak_log` adds 4,153 + 4,016. `tests/leafdist263.mjs`
splits the group per chunk; over the ten worst ring-3/4 chunks:

| group | cells |
| --- | --- |
| dark_oak_leaves missing / extra / shared | 1,984 / 1,337 / 1,130 |
| shared leaves whose `distance` differs | 732 |
| dark_oak_log missing / extra / shared | 988 / 670 / 194 |

It is not an `updateLeaves` defect:

- The port is exact in isolation - `tests/treecmp263.mjs` on flat ground
  gives 0 differing state ids, 164 blocks, 22 RNG draws.
- Leaves 6-adjacent to a trunk cell present in both worlds have `distance` 1
  in **70 of 70** oracle cells in (-1,3), but ours has 1 in 23, 2 in 45 and 3
  in 2. A cell adjacent to a log of the tree that placed it cannot come out
  at 2, so those cells belong to a different (later) tree in our world; the
  property follows the canopy owner, not a distance bug.
- The group is not a translated copy of the oracle trees: best leaf
  translation overlap is 8-65% (mostly 15-40%), best log translation 14-37%
  except one 80% on 15 cells.
- Whole trees differ in both directions. Columns with five or more dark-oak
  logs (a real trunk; fallen trees keep 1-2 per column) are ours/oracle 14/10
  in (-1,4), 10/7 in (-1,3), 8/22 in (-6,3), 4/16 in (-6,2), 8/22 in (-6,1),
  8/10 in (-6,4) and 12/10 in (2,-4).
- The first dark-oak log placed by a chunk's own pass is an oracle log in
  (-1,4), (-1,3), (-6,2) and (2,-4), but not in (-6,3), (-6,1), (-6,4) or
  (0,3): half the dense chunks start from a different first tree.

Dark oak rejects on canopy space (`getMaxFreeTreeHeight` / `isFree` count
earlier leaves and logs), so one different earlier tree re-rolls which later
trees fit. That is the same cascade as the lush patches, at the tree step, and
the ring-4 dark forest has the most prior state to cascade from.

### Closed-canopy tree probe: shape vs clipping (2026-12-08)

`treecmp263.mjs` only proves the tree on empty ground, so it cannot see any
rule that depends on the world already holding leaves. The new probe places
one dark oak into a pre-filled canopy on both engines:

- `tests/fixtures/java-oracle/TreeProbeCanopy.java` — same real
  `Feature.DIRECT_CODEC` + dynamic-proxy `WorldGenLevel` as `TreeProbe`, with
  an optional solid `dark_oak_leaves` slab over `[-r..r]` x/z and `[y0..y1]`
  around the origin, and it dumps both the final cells and the cells the
  feature actually wrote.
- `tests/fixtures/java-oracle/TreeFreeSpaceProbe.java` — repeats
  `TreeFeature.getMaxFreeTreeHeight` with the jar's own `FeatureSize` /
  `TrunkPlacer` and names the position that blocks a tree.
- `tests/fixtures/java-oracle/TagBinder.java` — binds the extracted
  `tags/block` files into `BuiltInRegistries.BLOCK`.
- `tests/treecanopy263.mjs` — runs jar and port on the same seed/world and
  reports a state diff and a write-set diff per configuration.

Two harness facts that were wrong at first and matter for any future probe:

- **Bootstrap alone binds no block tags.** Without `TagBinder`,
  `state.is(BlockTags.LEAVES)` and `state.is(REPLACEABLE_BY_TREES)` are false
  for every state, so `TreeFeature.validTreePos` treats leaves as blockers and
  the jar refuses every tree that grows into a canopy (`ok=false`, 2 draws, no
  blocks) while the port places it. Flat-ground probes are unaffected (air
  needs no tag), so the earlier `treecmp263` / `treebatch263` results stand.
- **The foliage provider's own state is `distance=7, persistent=false`**, so
  foliage written over an identical pre-filled leaf leaves the final state
  unchanged. A state-only diff sees 0 diffs for a tree that writes nothing;
  the harness therefore also diffs the `setBlock` cell sets, and the matrix
  includes a pre-fill at `distance=1` where the same writes are visible in the
  states as well.

Matrix (3 seeds x 6 worlds: control, `distance=1` canopy, provider-identical
canopy, persistent canopy, trunk-enveloping canopy, wide canopy):

| run | state diffs | write diffs |
| --- | --- | --- |
| before the fix | 283 on the first canopy case | 280-296 |
| after the fix | 0 in all 18 | 0 in all 18 |

Draw counts match in every run. The persistent-canopy case is the control for
over-fixing: vanilla's `tryPlaceLeaf` refuses a persistent leaf, and the port
must keep refusing it (50 vs 346 writes, identical on both sides).

The one defect the probe found is a clipping bug, in `trees263.js` `placeLeaf`:
`valueOfState263` returns the property value as the **string** `'false'`, so
`!!api.valueOfState(s, 'persistent')` was `true` for every existing leaf and
the port refused to write foliage into any pre-existing canopy. Fixed to
`String(...) === 'true'`. It is the only `!!valueOfState` in the tree code.

Measured impact: the 12-chunk gates are unchanged (`0.9991/0.9998` generator,
`0.9991/0.9997` features, orderMismatch 0), and the 87-chunk score moves
`0.98902/0.99388` (93,894 diff cells) -> `0.98900/0.99388` (94,074): the fix
adds 180 diff cells instead of removing any. So the rule was wrong and is now
right, but it is **not** what produces the dense-forest residual — with trees
at different positions (the cascade) writing over leaves cannot align, and
some accidental matches disappear. The residual stays attributable to tree
placement cascade, not to a tree-shape or leaf-clipping rule.

### All 87 captured chunks: does the hybrid order generalise? (2026-12-08)

The 12-chunk gate is spawn-adjacent, so it cannot show whether the hybrid tie
overfits. Both scoring paths now cover the whole seed-42 capture (87 chunks:
rings 0-4 around (-2,0) plus the six ring-5 chunks):

| scorer | exact | mask | diff cells |
| --- | --- | --- | --- |
| 87 independent 3x3 decorations (`tests/allgate263.mjs`) | 0.98902 | 0.99388 | 93,894 |
| one shared region, 90 chunks decorated once in spawn order (`tests/region87.mjs bfs`) | 0.98904 | 0.99386 | 93,722 |

The two agree to 5e-6, so the number is a property of the order model, not of
the tiling method. Per spawn ring (independent scorer):

| ring | chunks | exact | mask |
| --- | --- | --- | --- |
| 0 | 1 | 0.99281 | 0.99869 |
| 1 | 8 | 0.99167 | 0.99654 |
| 2 | 16 | 0.99136 | 0.99530 |
| 3 | 24 | 0.98944 | 0.99417 |
| 4 | 32 | 0.98773 | 0.99275 |
| 5 | 6 | 0.98380 | 0.99066 |

The model generalises: no chunk is an outlier and the median chunk is ~0.989.
The 12-chunk average (0.99559) is higher only because it excludes most of the
ring-3/4 dark-forest and lush-cave chunks. Worst: (-1,4) 0.968, (-1,5) 0.971,
(-1,3) 0.972, (-1,2) 0.9785, (-2,5) 0.9796; the four worst sit in the z=3..5
band where the dark-forest and lush-cave chunks are. Best: (0,0) 0.9992,
(1,1) 0.9984, (1,0) 0.9980.

### Tree parity sweep (Dec 6)

`tests/treebatch263.sh` runs `TreeProbe` (real jar codec) against
`tests/treecmp263.mjs` for 8 tree types x 4 seeds on the flat probe world and
compares every block state cell by cell:

| type | result |
| --- | --- |
| oak, birch, dark_oak, fancy_oak, spruce, acacia, cherry | exact, identical draw counts (32/32 seeds) |

Fixes that got the exact set:
- `FancyTrunkPlacer` adds the origin foliage attachment at
  `origin.above(height - 5)` (the decompiled `relativeY` is already
  initialised at that point), not at the origin. That alone made fancy oak
  0-diff (125 cells, 6 draws).
- `Direction.Plane.HORIZONTAL` is `{NORTH, EAST, SOUTH, WEST}` (read from
  `Direction$Plane.<clinit>` bytecode); the previous `N,S,W,E` mirror-flipped
  acacia branches.
- Int providers typed as `UniformInt` in vanilla serialise with no `type`
  field (e.g. cherry `branch_start_offset_from_top`); `sampleIntProvider`
  now treats `{min_inclusive,max_inclusive}` as uniform. Before the fix the
  cherry trunk sampled 0 instead of -4..-3.

Cherry's gap was the hanging-leaf cursor in `hangingRow`: after inspecting
`isSet(pos.above())` it moved the cursor down a **second** time, so every
iteration walked a descending diagonal instead of the row edge. Vanilla moves
UP to inspect the row plane and back DOWN, leaving the cursor one block below
the row. The diagonal missed every leaf, so `tryPlaceExtension` never ran and
no extension RNG was consumed (63 vs 91 draws) even though the count of placed
blocks happened to match on seed 1. Fixed; cherry is now block- and draw-exact
on all four seeds.

The cherry/topMaterial fixes moved chunk (0,0) to 0.9987/0.9995. After the
2026-12-07 structure-index and decoration-order fixes the two worldgen gates
report 0.9991 exact / 0.9998 mask (`test-generator263`) and 0.9991 / 0.9997
(`test-features263`) on the fully decorated chunk (0,2 is still the low chunk
at 0.9856; it contains cherry-grove decoration plus a lush-cave clay/moss
cluster that does not respond to decoration order).

Two corrections behind that:

- `test-features263` was comparing a structure-less world against a capture
  that contains the mineshaft. The 97 `cave_air -> stone` cells were the
  corridor interiors, not a carver bug, and the omitted planks/fences were
  ~33 more. The test now runs the full generator path including underground
  structures, matching vanilla's step order (structures before ores).
- `canSurvive263` had no `sugar_cane` case, so `would_survive` accepted any
  ground and the placement filter kept extra columns. Vanilla's rule (dirt or
  sand below, water or frosted ice in a horizontal neighbour of the block
  below) removed all 35 extra columns: exact 0.9987 -> 0.9990.

Remaining chunk (0,0) cells (88): stone->moss_block 8, clay->
deepslate_diamond_ore 5, air->cave_vines 5, andesite->clay 4, clay->granite 4,
diorite/andesite/granite->moss_block 12, air->moss_carpet 4, stone->dirt 4,
granite->clay 3, cave_vines_plant->air 3, moss_block->granite 3, and a
scattering of two-cell vine/grass/dripleaf/water cells. The ~20 mineshaft
cells are gone; what is left is the lush-cave patch/clay cluster, cave-vine
placement, and ore-blob boundary swaps.

**Decoration order is the remaining dark-forest source.** The per-feature seed
(decorationSeed + step index + 10000*step), the RNG draw sequence
(`FeatureSeedProbe` vs `random.js`, 64 ints + floats identical) and the tree
engine are exact; what differs is what the world already contains when a
chunk's features run. Experiment on chunk (0,-1): the old row-major 3x3
matches 10/28 oracle dark-oak trunk bases (7 extra). Decorating the target
first matches 16/28 (0 extra). Decorating the **west neighbour (-1,0) first**
matches **28/28** oracle bases, leaving 7 extra bases from that neighbour's
own spill-in trees. So the server's chunk generation order, not the feature
code, decides the stream; reproducing it needs the same region order.

To measure that, `generator263.generateRegionDecorated(x0,z0,x1,z1,{order,
spawnChunk})` populates one shared world (terrain margin included), decorating
each chunk once in `x`, `z`, `ring`, `spiral` or `bfs` order.
`tests/regiongate263.mjs bfs '-2,-2,1,1'` (rings centred on the real spawn
chunk (-2,0)) now scores the 16-chunk region at **0.99536 exact / 0.99826
mask**, against 0.99409 for the old 0,0-centred ring run. The order route is
wired into `generateDecoratedChunk` through `spawnChunk`, not yet into the live
server/renderer path. `tests/trunkcmp263.mjs` and `tests/hmcmp263.mjs` are the
trunk-base/column probes; `generateDecoratedChunk` keeps `__MC263_DECO_ORDER`
(`row|first|last`) and `__MC263_DECO_SEQ` (`dx,dz;...`) for reproducing the
experiments.

`hasGrass`/`topMaterial` is now implemented. `MaterialContext263.topMaterialAt`
evaluates the compiled overworld rule at one position with
`stoneDepthAbove=1`, `stoneDepthBelow=1`, `waterHeight = underFluid ? y+1 :
MIN`, `minSurfaceLevel = y` and the clamped WORLD_SURFACE_WG gradient;
`applyCarvingMask263` groups the mask per column, scans top-down, switches
`hasGrass` on at carved grass/mycelium and re-tops dirt below later carved
cells. This fixed the air mask of chunk (-1,-1) completely (0.9969 ->
1.0000) and lifted the generator mask to 0.9993. It can legitimately write
air: the surface rule may resolve to air for that context.

The remaining chunk (0,0) solidity diff is the mineshaft. The corridor
interiors (rails, fences, supports, planks) line up with the oracle, but the
probabilistic ceiling row at y=10 (`generateMaybeBox(..., 0.8)`) differs in
~20 cells in both directions, so the structure RNG reaches that postProcess
at a different stream position even though the piece geometry is the same.
That is a draw-order difference in piece generation/addChildren, not a box or
clamp bug (`generateMaybeBox` matches StructurePiece line for line).

## Legacy policy (2026-12-06)

The product is 26.3-only. Nothing is kept for compatibility with an older
client or protocol: no version switch, no dual-mode fallback, no legacy data
path. The remaining old-version scaffolding is the live implementation, not a
compatibility layer, and is deleted as each 26.3 replacement lands.

Removed in this pass: the MinecraftJS 1.20.6 reference dumps
(`tests/mcjs-1.20.6-*.txt`), an unrelated saved page
(`tests/bd-quickstart.html`), three modules with no importer anywhere
(`js/debug/capture-sounds.js`, `js/render/shader-lighting.js`,
`js/packed-bootstrap.js`), and stale `local-host` process files.

Three 1.8-era pieces are still load-bearing; each is kept only until its 26.3
replacement exists:

| piece | why it is still needed | delete when |
| --- | --- | --- |
| 1.8.9 jar download + `adapter/jvm.js` model extractor | supplies base entity geometry at boot. The 26.3 jar has no entity-model JSON (verified: 3,373 JSON files, all blockstates/block/item models/atlases/particles/lang/tags — entity geometry is only in classes) | a 26.3-capable geometry extractor replaces it |
| `js/local/vanilla/*` + `gen-bundle.js` | the live singleplayer world generator | `generator263`/`features263` are wired into the live server and renderer |
| Eaglercraft relay + 1.8 server entries | multiplayer UI (deferred; 26.3 session path blocked on credentials) | the 777 multiplayer path replaces it |

The 1.8.9-derived engine (render/GUI/physics) is still the host the 26.3
layers run inside. It is not preserved for old-version support and is replaced
layer by layer (native world path first).

## Next work queue (ordered)

1. ~~**Native mesher/state-layout adapter**~~ **done offline** — `mesher263.js`
   consumes global states through `render263`/`blockstates263`/`shapes263`,
   builds all three 26.3 chunk layers, and meshed 818 real capture sections in
   2.29 ms/section. It is not yet drawn by the live renderer, and the
   shader-pack waving material id is not mapped for native states.
2. **Native world path** (3-5 days): make `Chunk263` the live column type on
   one path (network first, local save second), draw the native buffers at
   section y - 64, and measure decode/mesh/memory in the browser. Keep the 1.8
   bridge until the new path is proven.
3. **Item components and entity rigs** (1-2 weeks): build the 26.3 ItemStack
   over `items263`, then the 161 entity renderer adapters over `entities263`.
   B's tables and 26.3 fixtures are the reference.
4. **26.3 worldgen** (the long pole): density/router/surface/aquifer/carvers
   and the placed-feature pass are native and gated. Seed 42 chunk (0,0):
   no-carver terrain 0.9999 exact; with carvers 0.9944 exact / 0.9983 mask;
   full decoration: 0.9990 exact / 0.9996 mask, 12-chunk gate 0.9856-0.9990,
   feature order 0, mineshafts native, vanilla biome zoom native, all 8 tree
   types x4 seeds plus fallen trees, huge mushrooms and geodes verified
   cell-exact in isolation; `hasGrass`/`topMaterial` is in. Remaining:
   decoration-order stream drift (dominant, visible as leaf-log/leaf-leaf
   swaps and clay/ore patch shifts), carver boundary cells, a few
   vines/lichen/big-dripleaf cells and the other 51 structures. Do not port
   the 1.8 GenLayer code.
5. **Simulation families**: blocks/fluids/fire first, then items/crafting,
   mobs/combat, villagers/advancements; add tick traces to the oracle.
6. **UI/audio/particles/screens** in parallel once the registry is native.

## Not claimed

- No 26.3 item, entity, simulation or UI parity yet.
- Native 26.3 worldgen is offline only and seed-42-gated at 98.6-99.9% exact
  per chunk on the 12-chunk gate (0.9856-0.9991, average 0.99559, mask
  0.99851; the 16-chunk region is 0.99536/0.99826; all 87 captured chunks
  average 0.98902/0.99388, worst 0.968)
  with the full decoration pass; it is not wired into the live
  renderer/local server. The 12-chunk sweep includes the mineshaft; its
  ceiling row no longer shows as a diff in chunk (0,0). The other 51
  structures are not built yet.
- The native ItemStack exists but is not wired to inventory/menus, and
  entity/block-entity metadata decoding is not built yet.
- The visual check proves asset/model/texture coverage, not rendered pixels;
  the native mesher has not consumed these tables yet.
- The browser check covered the **title screen and module load**, not a world
  join or gameplay after the decoder/NBT changes.
- The oracle captures are spawn regions only (view-distance 4); structures,
  strongholds, nether/end and long-distance generation are not captured yet.
- Shader visual verification remains parked (WebGPU device loss in this
  cloud browser).
