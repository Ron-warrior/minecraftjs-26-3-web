# MC web client — operator notes (for the next agent)

## What this is
A browser client for Minecraft: Java Edition, **single-mode 26.3
(protocol 777) — no legacy protocol support, no version switch**. Built on
vendored [MinecraftJS 1.8.9](https://github.com/Reb0rnEnder/MinecraftJS/tree/1.8.9)
(GPL-3.0, see `app/LICENSE-MinecraftJS`) as the implementation base, with
the modern protocol, config/codec stack, chunk parser, state table, asset
pipeline and renderer fixes layered on top (`app/adapter/`,
`app/js/net/proto-modern.js`, `config-modern.js`, `chunk-modern.js`,
`app/data/mc263-states.json`). The integrated singleplayer server lives
under `app/js/local/` (gameplay authority: redstone, fluids, fire,
growth, dimensions, bosses, enchanting, commands, vehicles, mobs, breeding,
trading, structures). Official 26.3 assets are bundled under `app/assets/`
(extracted from the official 26.3 client jar, sha1
`e877b6a07acd633fb3bb475002175cec036e7b87`; see `NOTICE` and
`THIRD_PARTY_NOTICES.md`). Boot loads the bundle first (`FolderSource` in
`app/js/asset-source.js`) and falls back to jars and indexes from Mojang's
CDNs, sha1-verified and cached in kv (IndexedDB), only when the bundle is
absent. Language files are gzip and decoded lazily; sounds stay loose `.ogg`.
Current audit and test log: `docs/parity-audit-26.3.md`.
`docs/CURRENT_TASK.md` holds the 2026-12-05 Iris shader phase-1 record.

## Current audit (2026-12-25)
- Tree: base main `7d965f37` (item 13 applied), item 14 (closes the item 13
  limits) and item 15 (friend-repo features: LAN relay sharing with lock,
  whitelist and Ask to Join, settings search, Fuzzy Leaves, boat lily-pad
  break, server-completed eating/drinking, biome-tinted water cauldrons) in this worktree; it is not pushed and not applied to main beyond
  the base. All audit docs were rebuilt;
  `docs/parity-audit-26.3.md` is the current headline table, the open list
  with sizes and owner files, and the check log.
- Item 10: structure templates are real 26.3 data now
  (`app/js/local/vanilla26/template263.js`, `jigsaw263.js`,
  `template-structures263.js`, `templates-pass263.js`, `terrain-fit263.js`,
  `spawn-overrides263.js`): vanilla mirror (`LEFT_RIGHT` flips Z, `FRONT_BACK`
  flips X, mirror before rotation) and rotation over all 35,723 states × 12
  transforms, all palettes, template air placed by default, `structure_void`
  dropped, all 40 real processor lists with vanilla positional RNG, full
  `JigsawPlacement` port (pool shuffles, weighted template expansion, aliases,
  priorities, VoxelShape 0.25 deflate, expansion hack, groundLevelDelta,
  junctions, terrain-matching height, `start_jigsaw_name` anchor, vanilla RNG
  order), real layouts for shipwreck, ocean ruin, ruined portal, igloo, nether
  fossil, end city and woodland mansion, 21 real structure sets, per-def biome
  tags and dimension gates (`bastion_remnant`, `nether_fossil`,
  `ruined_portal_nether` Nether only; `end_city` End only), block entity /
  chest / spawner / entity records on chunks, 137 real structure loot tables
  (`app/data/mc263-structure-loot.json`; the hand-coded chest pool is
  replaced; decorated pots with `LootTable` roll their real
  `pots/trial_chambers/*` table into the single-slot `chestLoot` map and
  `structureBlockEntities` entries clear when a block is cleared), spawn
  overrides per real JSON, and the Rust template painter
  (`rustcore/src/templates.rs`, `app/assets/minecraft/structure-templates-paint.bin`
  1,507,116 bytes) with an explicit JS fallback flag. Item 12 saved the
  server structure block-entity maps (`structureBlockEntities`,
  `structureEntitiesAll`, `structureEntitiesSpawned`, `blockEntityExtra`)
  with the world. Item 13 completes the carryovers: waterlogging runs on the
  real scheduled fluid tick queue in `template263.js`, `templates-pass263.js`
  and `server.js` (5-tick source delay, one hop per scheduled tick, `wl`
  flags across `rebaseQueue` and dimension packing, JS fallback for
  waterlog-relevant Rust batches, template `APPLY_WATERLOGGING`; the
  150-entry / 8 ms cap is removed with an opt-in overload safety net);
  `app/js/local/vanilla26/ocean-monument263.js` is the exact 26.3
  `OceanMonumentPieces` port (full room-definition graph and RNG order, all
  12 piece IDs, fitters, N/E/S/W order, `postProcess` block/write order,
  sea-level handling, gold core, wet-sponge clusters and three elder guardian
  spawns), the Rust facade reuses this JS generator and the deterministic
  shell stays only as the exception fallback; the 16 template/fossil placed
  entries now also run in Rust (`rustcore/src/features_tpl.rs`, 28 real `.nbt`
  templates and 20 orientation rows; 373 placed entries now run in the Rust
  kernel, `mc263-features.bin` 373/373 supported), with the exact JS path as
  fallback. Hanging signs use real 26.3
  blockstate models (wall, ceiling, chains) with front/back four-line editing,
  and the chiseled bookshelf renders five per-item spine variants with atlas
  sprites generated from real 26.3 item palettes. Item 13 completes the
  fidelity pass: the real 29-block `required_ocean_monument_surrounding` gate
  and center-height sampling reject non-ocean monument candidates; Rust
  piglin barter carries NBT through `EV_SPAWN_DROP` so enchanted books use
  `StoredEnchantments` and boots use `ench` at the rolled soul speed level,
  matching the JS roll; gap-1 loot/spawn details use full 26.3
  `EnchantmentHelper`, fractional `set_damage`, exact `LootTable.fill`
  shuffle/split, `LootPool` condition filtering/single-entry no-RNG draws,
  real `exploration_map` server map allocation (`createFresh` grid snap,
  `map_id` NBT and legacy damage field), the real
  `ChunkGenerator.findNearestMapStructure` locator with target
  `MapItemSavedData` decoration and map-packet/client save/draw,
  spawn-override pack chance/RNG order and the real
  `NaturalSpawner.spawnCategoryForPosition` group placement loop; leashes,
  fishing, boats, minecarts, conduit particle id 85 and
  display base NBT/interpolation use real 26.3 behaviour, and display silence
  is exact (26.3 has zero display sound events). Remaining limits with plain
  reasons: tag numeric ids are not stored (no numeric tag-id report in the
  26.3 client jar; `TagNetworkSerialization.NetworkPayload` maps tag names to
  registry entry ids, not tag ids, so resource-name tags with resolved
  members are the closest real form); Rust leaves the ocean monument room
  graph as a measured JS delegation (seed-42 5x5 native window paints
  identical 13,774 blocks in 12,450 ms auto vs 11,518 ms JS, +932 ms/+8.1%);
  the fishing sequence persists in browser-JSON save (`fishingRandomSequence263`)
  rather than vanilla `random_sequences.dat` (plain reason: world saves are
  browser JSON, not DataStorage files; closest real alternative: exact sequence
  state and draw order survive in the JSON); chunk-entity NBT has no leash tag
  writer (plain reason: chunk NBT writes fields the live loader reads, while
  holder links use the JSON/dimension save path; closest real alternative:
  holder descriptors persist there and restore all 26.3 holder types).
  Jar-dependent data tools need the client jar; no browser visual
  check was run for the new hanging-sign, bookshelf, display hex-text,
  area-cloud or vehicle rendering. Item 14 closes the item 13 limits: the
  legacy 1.8 binary map-packet decoder and minimal proto-modern decoder now
  decode and encode the exact 26.3 map-data layout with target decorations;
  natural spawning uses per-mob cluster/group sizes and weights with real
  `SpawnPlacements`/collision checks; structure cube checks use real block
  tag/property checks and vanilla positional palette random; minecart
  collision uses full `Entity.move` AABB resolution and
  `MinecartFurnace.applyNaturalSlowdown`; the live fishing call uses the
  persistent world `gameplay/fishing` RandomSequence; leash holders persist
  for every 26.3 holder type including HappyGhast and controlled/aggravated
  state uses real component state; arbitrary hex display text colours render
  exactly; area-cloud packets send vanilla random-disc particle positions,
  one point per packet; the 150-entry / 8 ms cap is removed; sign edits use
  the real `sign_update` 0x3E packet with the side slot and a legacy 1.8
  fallback; 373 placed entries now run in Rust (`features_tpl.rs`).
  Item 11 also makes the webcraft-derived ore, sculk and
  aquifer behaviour real in JS and Rust: `scattered_ore` offsets/`RuleTest`/
  `isAir()` adjacency (JS prefix bug fixed, `cave_air`/`void_air` accepted),
  a real `SculkSpreader`/`SculkBlock`/`SculkVeinBlock` port
  (`app/js/local/vanilla26/sculk-patch263.js`, `rustcore/src/features_gap_g2.rs`),
  and the aquifer global fluid picker `y < Math.min(-54, sea_level)`;
  the `OreFeature`/`MaterialSystem`/`StructureTemplate` webcraft twins are
  optimisation-only and the concentric-rings patch only renames an accessor
  and configures the radius. Item 10 adds 13 gate tests to
  `tests/test-263-all.sh` (the
  12 template/engine/loot/biome/live/worker gates plus `test-pot-loot263` for
  decorated pot loot, block entity cleanup and stronghold `preferred_biomes`).
- Item 11: terrain adaptation is now a real Beardifier pass in the terrain
  density path (`app/js/local/vanilla26/beardifier263.js`, `density263.js`,
  `generator263.js`, `templates-pass263.js`, `terrain-wasm263.js`,
  `density-wasm263.js`, `rustcore/src/d263.rs` + `terrain.rs`): JS and Rust
  evaluate `final_density`'s `minecraft:beardifier` node with vanilla
  `beard_thin`/`beard_box` (`getBeardContribution`, 24³ kernel, affected box
  inflated by 24), `bury` and `encapsulate` (`getBuryContribution`) and
  jigsaw junction terms (0.4); terrain-time pieces come from the assembled
  starts (chunk margin 12) and structure start heights use base terrain
  without beardifier; the post-paint terrain-fit pass is removed. Strongholds
  (concentric rings) join the Beardifier as non-pool rigid pieces with
  `groundLevelDelta` 0 and `bury`, using the new `structures2_ring_positions`
  export; the live Nether/End stages set/clear the shared d263 Beardifier
  around each chunk call (End always clears; Nether feeds assembled
  `nether_fossil` pieces and uses base raw terrain without beardifier for
  structure heights). Item 11 adds four gate tests to `tests/test-263-all.sh`
  (`test-beardifier263` 94, `test-beardifier-structures263` 130,
  `test-rust-beardifier263` 61, `test-webcraft-gaps263` 42) and rewrites
  `test-terrain-fit263` (113).
- Full gate suite (2026-12-20, item 10 branch): `bash tests/test-263-all.sh`
  exit 0 after 1,003 s (~16 min 43 s); 184 sections, 196 direct `node tests/...`
  gates (13 new item 10 tests), all gates passed with 0 failed. The log audit
  counted 21,767 checks on `N checks` lines and 624,158 on `N passed` lines
  (645,925 reported checks in total), 0 failed.
- Full gate suite (2026-12-21, item 11 branch): `bash tests/test-263-all.sh`
  exit 0 after 1,342 s (~22 min 22 s); 188 sections, 200 direct `node tests/...`
  gates (4 new item 11 gates; 203 invocations including env-prefixed
  oracle/GATE runs), all gates passed with 0 failed. The log audit counted
  63,137 checks on `N checks` lines and 624,183 on `N passed` lines (687,320
  reported checks in total), 0 failed. `test-recipe-book-speed.mjs` passed
  in-run; no solo rerun needed.
- Item 9: the 39 added mobs have per-mob 26.3 AI (`app/js/local/vanilla26/ai-*.js`),
  one stats table (`app/data/mc263-mob-stats.json`), real spawn rules
  (`app/data/mc263-mob-spawn-rules.json`) and Rust ticks; item 12 ports the
  remaining 9 handlers and 13 empty stubs so all 39 added mobs tick in Rust
  (`ADDED_MOB_RUST_READY` true for all 39). Legacy `shulker` 69 has peek/bullet/teleport/dye AI in JS
  and Rust; bogged arrows carry poison and added-mob AI state survives
  save/load. Item 9 has 40 per-mob test files in `tests/mobs263/` (39 added
  mobs plus legacy `shulker` 69).
- Current counts: 1,286 blocks / 35,723 states; 1,658 items (1,737 rows: 475
  legacy + 1,262 mapped); 2,042 recipes (1,266 crafting, 116 cooking, 351
  stonecutting, 30 smithing, 279 brewing); 1,201 block loot tables; 109 entity
  loot tables (plus 4 fishing tables); 87/87 mobs live (90 legacy mob
  mappings: 48 legacy mobs + 3 non-mob + 39 added mobs); 643 tags; 1,991 sound
  events; 1,286 blockstate files; 51 paintings; 44 serializers / 187 classes /
  161 entity names; 373 placed feature entries (373 Rust + 0 JS fallback); 52
  structure types / 21 sets from 1,511 real `.nbt` templates; 30 parity lock
  files with 1,184 checks. Item 10 adds 137 structure loot tables (1,201 block
  tables stay), a 1,507,116-byte Rust template paint pack, and a 1,618,848-byte
  wasm core. Item 12 adds the exact-tag table, real item component defaults,
  sound loop data, pot behaviour and bookshelf/sign block-entity tests, and
  the 9 new gate files; item 12 full gate suite: exit 0, 196 sections, 209
  direct `node tests/...` gates (212 invocations with 3 env-prefixed
  oracle/GATE runs), 0 failed; log audit 63,117 on `N checks` lines + 625,254
  on `N passed` lines = 688,371 reported checks, 0 failed.
  Item 13 adds 7 new gate files (`test-ocean-monument263` 78,
  `test-template-features263` 106, `test-hanging-signs263` 330,
  `test-chiseled-bookshelf263` 297, `test-fluid-tick-queue263` 55,
  `test-piglin-rust-nbt263` 102, `test-remaining-gaps263` 68) and updates
  `test-item12-part9-263` to 50 checks; updated related gates are
  `test-spawn-overrides263` 337,
  `test-minecarts263` 294, `test-leash263` 129, `test-fishing263` 612,
  `test-conduit263` 99 and `test-displays263` 136 (plus `test-recipes-tags263`
  30 with the jar and 12 without it); item 13 full gate suite: exit 0 after
  1,313 s, 203 sections, 216 direct `node tests/...` gates (219 invocations
  including 3 env-prefixed oracle/GATE runs), 0 failed; log audit 63,185 on
  `N checks` lines + 626,563 on `N passed` lines = 689,748 reported checks,
  0 failed. All jar-dependent gates skip their
  jar-vs-data checks with a clear note when `external/vanilla263/client.jar`
  is absent (audited: `test-recipes-tags263`, `test-tags-data263`,
  `test-tags-exact263`, `test-sound-data263`,
  `test-entity-metadata-data263`, `test-structure-loot-server263`,
  `test-mob-stats263`, `test-mob-spawn-rules263`).
- Item 14 closes the item 13 limits: map packets, natural spawn groups,
  structure tags/palette random, minecart AABB/furnace slowdown, persistent
  fishing RandomSequence, all leash holders, hex display text, random-disc
  area-cloud particles, uncapped waterlogging, real 26.3 sign-edit packets
  and Rust template/fossil support (373 placed entries now run in Rust,
  `features_tpl.rs`). New gates: `test-map-packets263` 44,
  `test-sign-edit263` 96, `test-minecart-physics263` 37,
  `test-fishing-randomsequence263` 35, `test-item14-rust263` 90. Updated
  counts: `test-spawn-overrides263` 337, `test-fluid-tick-queue263` 55,
  `test-template-features263` 106, `test-hanging-signs263` 330,
  `test-area-cloud263` 145, `test-leash263` 129, `test-displays263` 136,
  `test-remaining-gaps263` 68. The 150-entry / 8 ms cap is removed. Wasm is
  1,618,848 bytes, 330 exports (items 14 and 15 build).
- Item 15 adds `app/js/net/lan-access.js`, `app/js/net/lan-relay.js`,
  `tools/lan-relay-server.mjs`, `app/js/gui/setting-search.js`, the LAN relay
  UI/session/bridge wiring, settings search on Video/Controls/Extras, the
  `fuzzyLeaves` option with JS and Rust fast-leaf culling, boat lily-pad
  breaking, server-completed eating/drinking, and biome-tinted water
  cauldrons. Gates: `test-lan-relay263` 92 and `test-item15-gameplay263` 36.
  The final combined build is gen-bundle 4,528,561 bytes (sha256
  `2097bcd2916538f6728d5a0da108f603e4f3484b557c12de01dbb3e178c3deec`) and
  `dist/play.html` 18,673,828 bytes (sha256
  `f5dac392a4cad59465e09d4914309f68a12f77bb1aa66bbc2f9f8dc5bef9a19d`).
  The fresh combined item 14 + item 15 full gate suite passed at
  2026-12-26T03:07:28Z: exit 0, 211 sections, 223 direct `node tests/...` gate
  lines (226 invocations including 3 env-prefixed oracle/GATE runs) plus 10
  rustcore/tools/tools gates, 40/40 mob AI tests, 30 parity tests, 0 failed;
  log audit 63,151 checks on `N checks` lines + 627,192 on `N passed` lines =
  690,343 reported checks. Both item 15 gates ran (`test-lan-relay263` 92,
  `test-item15-gameplay263` 36).
- `tests/test-doc-numbers263.mjs` (wired in `tests/test-263-all.sh`) fails when
  a doc number disagrees with the data.
- Open gaps with sizes and owners: `docs/parity-audit-26.3.md`.
- Build and check commands: `npm install --no-save esbuild`,
  `node tools/build-template-paint263.mjs` (and `--check`),
  `node tools/build-structure-loot263.mjs` (and `--check`),
  `node tools/build-gen-bundle.mjs`, `node tools/build-share.mjs`,
  `node tools/build-docs.mjs` (and `--check`), `node tools/build-rust.mjs`
  (wasm rebuild), `bash tests/test-263-all.sh` (full gate suite).

## Modern 26.3 stack (all ours, all verified in-page)
- `app/adapter/mc-versions.js` — version table; `BASELINE_VERSION =
  "26.3"`, always boots modern. 26.3 jar: 41,483,720 B, sha1
  `e877b6a07acd633fb3bb475002175cec036e7b87`, asset index 34.
- `app/js/net/proto-modern.js` — handshake/status/login builders, config
  ack, exact-777 play IDs (UPPERCASE), minimal login/position/keepalive
  decoders; 777 connect/ping green (loopback).
- `app/js/net/config-modern.js` — 26.3 CONFIG-state codecs (RegistryData/
  UpdateTags/KnownPacks/ClientInformation builders, keepalive/ping/disconnect,
  Pos/SectionPos/ChunkPos/GlobalPos packing) + `proto-modern.js` exact-26.3 Login
  (SpawnInfo/OptVarInt/seaLevel), BlockUpdate, SectionBlocksUpdate,
  LevelChunkWithLight structural decode. Self-tests 10/10 in-page.
- `chunk-modern.js`/`mcrs.rs`/`loader.js` use vanilla LSB-first SimpleBitStorage
  (fixed 2026-11-30; MSB-first decoded real chunks as garbage); sections carry
  non_empty/fluids i16 headers. chunk 12/12, mcrs 13/13 in-page.
- `app/mcrs/` — zero-dep Rust core (`mcrs.rs` v4: varint/varlong, full
  java.util.Random, GenLayer seed pipeline, noise-field init + eval kernels
  incl. fused octave/region drivers, modern paletted unpack incl. fused +
  strict-checked, full 1.8 chunk flood fill) + `loader.js` (wasm fast path w/ pure-JS twin fallback +
  `mcrsSync()` best-impl accessor, 58/58). All numeric hot paths call through
  it: chunkRandom, GenLayer seed/zoom (per-cell draws fused to one crossing),
  noise perm/evals, Improved/Simplex terrain evals (one fused call per
  stream/region), validated chunk-section unpack, chunkio sky/block lights. Build: see
  `app/mcrs/README.md`. Worker bundle `app/js/local/gen-bundle.js`
  carries the wasm inlined (`__MCRS_WASM_BYTES__`) so the off-thread
  worldgen uses it too.
- 26.3 asset pipeline verified LIVE in preview (2026-11-30): boots modern by
  default, downloads/verifies the 41.5MB jar (sha1
  `e877b6a07acd633fb3bb475002175cec036e7b87`) in ~12s and inventories
  **1,286 blockstates, 4,192 models, 4,195 textures** (2 stale entity blockstate
  files were dropped; item frames are entities in 26.3).
- `app/data/mc263-states.json` + `app/js/net/mc-states.js` — exact 26.3
  global state table (**35,723 states / 1,286 blocks**, proto 777): block order from
  jar `Blocks.<clinit>` bytecode (collections expanded in DyeColor/WeatherState
  order), schemas canonical for old blocks + same-kind analogs for the 118 new
  ones. Proven: all 29,873 UP-mapped 26.1.2 states identical, 28 gap ranges all
  new content, canonical default offsets (door/stairs 11, leaves 27). No Mojang
  bytes — names/counts only (54KB).
- 26.3 renderer fixes (all 1.8→26.3 drift, all verified with screenshots):
  blockstate partial-variant keys + `minecraft:block/…` model refs
  (`render/models.js` bake/alias/multipart; `mesher.js`); fluid textures moved
  to `block/` (`mesher.js` fluid paths); 26.3 water textures are grayscale —
  blue comes from biome `waterColor` (`world/biomes.js`); gui atlas rebuilt
  from sprites (`gui-compat.js`); block-item models synthesized from
  blockstates (`render/item-renderer.js` fallback); 1.8 sound names remapped to
  modern events + ogg superFetch fallback (`audio/sound.js`,
  `adapter/mojang-source.js`).
- Asset rule: bundled 26.3 assets live only under `app/assets/` with provenance in
  `app/assets/asset-manifest.json` and notices in `NOTICE` / `THIRD_PARTY_NOTICES.md`;
  rebuild them with `node tools/import-assets263.mjs`. Do not add Mojang files
  elsewhere in source, data tables or fixtures; runtime CDN + sha1 + kv cache is
  the fallback when `app/assets/` is absent.

## Adapter (ours, the only code we own)
- `app/mc-boot.js` — ownership gate → asset build → dynamic `import("./js/main.js")`.
  `#audit` hash runs the parity audit instead of booting the game.
- `app/js/local/` — INTEGRATED SINGLEPLAYER SERVER (the bulk of current
  work; not covered by the 2026-11-25 notes below): `server.js` gameplay
  authority (redstone, fluids, fire, growth, dimensions, bosses, enchanting,
  commands, vehicles, full mob roster, breeding, trading, structures) +
  `vanilla/` exact-1.8.9 worldgen port (seed pipeline, GenLayer stack,
  terrain density, surface, carvers, ores, populate lakes/dungeons/patches/trees/flora/springs/freeze —
  G1/G2/G3/G4a-d(U1-U6)/G5a-b landed, replaces approx worldgen outright) +
  perf base F1-F5 (2026-12-04, byte-identical 8-chunk A/B: dead-cols removal,
  flat write quads + int merge keys, freezeFast bucket rewrite, lights
  zero-alloc flat path, ore-vein direct walk; forest merge 17.6->1.8ms
  in-page, ores ~2-3x; seed-42 [1,-1] deterministic).
  Authoritative state: `docs/CURRENT_TASK.md` (the old `scratch/ctx-memory/`
  notes were removed in the layout redo).
- `app/adapter/mojang-source.js` — AssetSource fed from Mojang's CDN:
  jar (sha1-pinned, length-checked, retried) → in-memory unzip → blockstates/
  models/textures; entity models via ported JVM (`adapter/jvm.js` etc.);
  anything the jar lacks but the asset index carries (sounds.json, oggs)
  streams from `resources.download.minecraft.net` with kv caching, falling back
  to `root.superFetch` when the CDN blocks the browser (it did on 2026-11-24).
- `app/adapter/audit.js` — 11 headless 1:1 checks (jar/model/sound/entity/
  varint/NBT/chunk/login) + A10-A13 ported-lifecycle checks
  (config-session/slot/play-codec/corpus/metadata, all synthetic, no network).
  Run: page with `#audit`, or
  `await import("./app/adapter/audit.js")` then `runAudit(root)`.
- `app/js/net/config-session-777.js` — 777 configuration lifecycle
  (ported 1.20.6 state machine, 777 IDs only): known-pack negotiation with
  cached registry values, cookies (5 KiB), tags/features, resource-pack
  accept, transfer/disconnect/custom-payload plumbing. Used by the corpus
  runner; `session-modern.js` config gaps closed to match.
- `app/js/net/item-slot-777.js`, `play-codec-777.js`,
  `app/js/game/entity-metadata-777.js` — 777 Slot schema-engine and
  metadata wire engines (ported architecture, no 766 tables); field tables
  grow from 26.3 jar evidence. Coverage: `app/js/debug/`.
- `app/js/main.js` — ONE upstream hook: honors `globalThis.__mcjsAssetSource`.

## Iris shaders on WebGPU (translator + phase-1 runtime landed; verified in-page 2026-12-05)
- `app/js/render/iris-translate.js` — full-program Iris/OptiFine GLSL
  (120-style) -> GLSL 1.30 -> WGSL via naga. Pure functions (naga + file
  reader injected): `expandIrisIncludes` (relative + `/`-rooted includes),
  `preprocessIrisStage` (#define/#ifdef/#if/#elif with expression eval),
  `expandIrisMacros` (object-like + function-like, e.g. `diagonal3`),
  `rewriteIrisStage` (attribute/varying/gl_* legacy renames), sampler split
  (Vulkan-style texture+sampler pairs), `injectIrisBindings`
  (layout(binding=N) + call rewrites), `assignIrisLocations`, `declareFragOutputs`.
- Naga-30.2.0 gaps this works around (all found empirically, see
  `external/iris/work/dbg*.js` history): no `#version` lines (pass version via
  options), no `varying`/`attribute`/`uniform sampler*` (split all samplers),
  no `sampler2DShadow`/`texture_depth_2d` at all (shadow maps bind as plain
  depth textures + `shadow2D` emulated as manual compare returning vec4 so
  `.r` keeps working), no `textureSize`/`textureDimensions` (emulated as a
  runtime-filled ivec sizeof uniform), no matrix `in/out` varyings (split to
  4x vec4 + write/read rewrites), no `gl_VertexID` (emulated vertex input),
  every `in/out` global needs explicit `layout(location=)` (inputs in decl
  order, varyings in a shared alphabetical map across both stages),
  implicit-LOD `texture()` illegal in vertex (forced `textureLod(...,0.0)`)
  and in non-uniform fragment CF (single-level screen buffers forced to lod
  0 which is exact; mipmapped taps hoisted out of `if` bodies into uniform
  CF preserving filtering).
- Proven on MakeUp-UltraFast (user's example pack): 74/75 programs x
  world0/world-1/world1 translate (only world-1/shadow missing — the pack
  has no nether shadow), 148/148 WGSL modules pass Dawn
  `createShaderModule` validation in-page. Env: `MC_VERSION 12106`,
  `IS_IRIS`, dimension flags. Drivers: `external/iris/work/muuf.js` (battery),
  `external/iris/work/compile.js` (Dawn). Pack zip: `external/iris/work/makeup.zip`.
- Phase-1 runtime VERIFIED in-page 2026-12-05 (MakeUp-UltraFast, world0):
  composite1 -> colortex1 + final -> screen, zero console errors, zero GPU
  validation errors, day + night screenshots correct (tone-mapped detail,
  stars/moonlit snow at night). Key fixes beyond the workspace version:
  per-pass scene seeding (a self-read-write target like composite1's
  colortex1 must be seeded — "never-written" seeding accumulated bloom to
  white), highlights-only threshold seed for bloom-source bases (the
  skipped composite wrote ct0 = scene x bloom_luma, NOT the scene; raw
  seeding washed all detail out), bloomSources auto-detected in
  translatePostChain via the FragData x bloom_luma idiom + DRAWBUFFERS map,
  gaux3 seeded [1,0,0,0] so fixed exposure 1.0 (auto-exposure needs the
  deferred luminance write), GL-convention flip blit (scene rows are
  top-down, Iris texcoords bottom-up). Files: irisProgramToWGSLUnified
  (shared cross-stage bindings, 74/74 MakeUp headless-OK),
  render/iris-webgpu.js (translatePostChain + IrisWebGPUChain),
  gfx/webgpu.js withRawEncoder + copyColor blit (+COPY_SRC render targets),
  async WebGPU compile in ShaderPackFinal. WebGL2 final-pass + waving path
  untouched.
- NEXT: geometry routing through gbuffers programs, shadow pass, depthtex
  sampling (texture_depth_2d rewrite), MRT/deferred chains (needs
  multi-target passes), block.properties entity ids, CPU/GPU auto-exposure
  (currently fixed 1.0), colortex/depth target sizing from
  shaders.properties.

## Ground rules
- Never vendor Mojang bytes. Never "fix" base game code on suspicion: reproduce
  with the audit or a synthetic vanilla-format packet/world first (two real adapter
  bugs were caught this way: colormap namespace path, entity-model bundle shape).
- `window.MCRoot` (classic inline script in index.html) is how modules reach `root`
  (`root.kv`, `root.superFetch`) — bare `root` does not resolve in modules.
- Screenshots: direct canvas.toDataURL() with resultPath works for the
  WebGPU game canvas (used for all Iris verification 2026-12-05); never use
  snapshot.js (hangs on the cross-origin asset iframe). For pixel numbers,
  draw the dataURL into a 2D canvas in-page and use getImageData (GPU
  readback via copyTextureToBuffer is unreliable in automation browsers).
- One world-edit OR one capture per `page_eval`: combined edit+teleport+capture
  evals with long awaits can wedge the page (2026-11-30; recovered via
  page_refresh, world intact in kv). Small setBlock batches (≤24) with pauses
  between evals.
- Teleport is server-authoritative: set `game.localServer.pos` + `game.handlePacket`
  `{position}` together (client-only sets get reverted). Yaw/pitch are DEGREES;
  yaw 0 faces +z (south), 180 faces -z (north); MC pitch −90 = up, +90 = down.
- kv keys: `mcAssets:jar:<sha1>`, `mcAssets:mc-index-1.8`, `mcAssets:mc-em:<sha1>`,
  `mcAssets:res:<hash>` / `snd:<hash>`; localStorage `mc-own=yes` skips the gate.

## Verified — 26.3 single-mode (all live, from the preview, 2026-11-30)
- World boots to surface spawn (~0.5,75,16.5); day/night, rain, full survival HUD;
  held block renders (`grab-day-hud.png`, `redstone-*.png`).
- Dig accumulates per-tick (grass broke in 17 hits); place predicts + decrements.
- `/time /weather /tp /summon /gamemode` work end-to-end (server-authoritative).
- resolveState scan over 200×16 (id,meta): zero missing blockstate files.
- Pig + zombie render with 26.3 skins; zombies burn in daylight (`mobs-8.png`).
- Water blue in daylight (`water-10.png`, also the `$meta.image` listing art);
  lava lakes render with texture.
- Item-model scan over 385 ids: 0 real items missing (`inventory-audit.png` —
  26 formerly-broken icons all distinct).
- Sounds: 1.8 event names remapped to modern events, oggs stream via proxy
  fallback, `play()` returns a live voice.
- Dimensions: OW→Nether round trip via portal (dwell), Nether terrain/fog/lava,
  →End (island, pillars, dragon + boss bar, exit fountain), End→OW spawn.
- Redstone: rs_block→wire 15→14→13→12→lamp 123→124; lever toggles via the real
  `interactBlock` path (69:5↔69:13, lamp follows); piston extends 33:5→33:13
  + head 34:5 and pushes one block (`redstone-4/7/10.png`). Fixtures left
  in-world: circuit x10-18 y95-96 z16, piston bench x6-13 y82-83 z22.
- Multiplayer 777 join: BLOCKED — no server access/credentials (loopback only).

## Retired 1.8.9-era notes (base history, not current targets)
- Audit 11/11 (page_eval import + runAudit) covered the 1.8.9 asset path.
- Live 1.8 relay/server joins (Hypixel ping, MineBerry/BoholMC/SoulCraft/AppleMC
  INGAME, `mc-live*.png`) proved the old netcode; the modern path re-verifies
  rung by rung (777 loopback green so far).
- The old `tools/proxy/` kit is deleted. It was 1.8.9-era and unused in
  single-mode. The preloaded 1.8 server list in `app/index.html` is kept
  only as sample addresses; it is not a 26.3 join list.

## Known infra flakiness (handled, not hidden)
- `resources.download.minecraft.net` blocked full GETs from the preview browser
  (Range probe worked once, then all failed) → superFetch fallback + size check.
- First-ever jar download once hashed wrong (truncated stream) → length check + retry.
- `fetch('config.json')` 404 warning each boot is expected (embedded config used).
