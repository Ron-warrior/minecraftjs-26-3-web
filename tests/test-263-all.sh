#!/usr/bin/env bash
# All Node-side 26.3 native gates. The Java oracle captures must already exist
# (tests/fixtures/263-oracle-seed42.* and tests/fixtures/263-oracle-seed0.*).
# The oracle captures are checked in; no Java server is needed to run this.
set -euo pipefail
cd "$(dirname "$0")/.."

echo '== docs pages in sync with markdown (npm run build:docs) =='
node tools/build-docs.mjs --check

echo '== doc numbers match the data (docs cannot drift) =='
node tests/test-doc-numbers263.mjs

echo '== 26.3 state table (35,723 states) =='
node tests/test-states263.mjs

echo '== 26.3 native block registry (1,286 blocks / 35,723 states) =='
node tests/test-blocks263.mjs

echo '== 26.3 native item/entity registries =='
node tests/test-registries263.mjs

echo '== 26.3 native item defaults/components =='
node tests/test-item-defaults263.mjs

echo '== 26.3 native ItemStack =='
node tests/test-item-stack263.mjs

echo '== 26.3 native block-entity/entity-data registries =='
node tests/test-data263.mjs

echo '== 26.3 native collision/selection shapes =='
node tests/test-shapes263.mjs

echo '== 26.3 native state -> blockstate resolver =='
node tests/test-blockstates263.mjs

echo '== 26.3 visual asset coverage =='
node tests/test-visual263.mjs

echo '== 26.3 native per-state render properties =='
node tests/test-render263.mjs

echo '== 26.3 native mesher (real assets + real Java chunks) =='
node tests/test-mesher263.mjs

echo '== 26.3 Rust section builder parity + speed (k_section_build) =='
node tests/test-mesh-wasm263.mjs

echo '== 26.3 Rust chunk decoder parity + speed (chunk26_abi) =='
node tests/test-chunk-wasm263.mjs

echo '== 26.3 native assets import + bundled/gzip source =='
node tests/test-assets263.mjs

echo '== 26.3 terrain section batching (section_batch + renderer/worker) =='
node tests/test-section-batch263.mjs

echo '== 26.3 native world store (both captures) =='
node tests/test-world263.mjs

echo '== 26.3 native chunk store (captured fixtures) =='
node tests/test-chunk263.mjs

echo '== 26.3 packet self-tests =='
node --input-type=module -e "import {runChunkModernSelfTest} from './app/js/protocol/chunk-modern.js'; const r=runChunkModernSelfTest(); console.log(JSON.stringify(r)); if(r.failed.length) process.exit(1)"
node --input-type=module -e "import {runConfigModernSelfTest} from './app/js/protocol/config-modern.js'; const r=runConfigModernSelfTest(); console.log(JSON.stringify(r)); if(r.failed.length) process.exit(1)"

echo '== Pumpkin 26.3 WASM network path (connect, join, chunk batch, keep-alive, tick end, teleport) =='
node tests/test-pumpkin-network263.mjs

echo '== real Java-server chunks (seed 42) =='
ORACLE_NAME=seed42 node tests/test-oracle263.mjs

echo '== real Java-server chunks (seed 0) =='
ORACLE_NAME=seed0 node tests/test-oracle263.mjs

echo '== 26.3 native generator (density + aquifers + material rules) =='
node tests/test-generator263.mjs

echo '== 26.3 native decoration (ores/disks/magma, seed 42) =='
GATE=1 node tests/test-features263.mjs

echo '== 26.3 biomes =='
node tests/test-biomes263.mjs

echo '== 26.3 biome colours =='
node tests/test-biome-colours263.mjs
node tests/test-biome-plumbing263.mjs
node tests/test-map-colours263.mjs

echo '== 26.3 worldgen: WASM density path vs JS path, byte for byte (200 chunks x 3 seeds) =='
echo '== 26.3 terrain sharing: shared terrain must decorate to the same bytes =='
node tests/test-gen263-terrain-share.mjs

node tests/test-worldgen-parity.mjs

echo '== 26.3 terrain stage in Rust (terrain26_chunk) vs JS terrain, block for block =='
node rustcore/tools/terrain-diff.mjs

echo '== 26.3 feature stage in Rust (features26_chunk) vs JS decoration, block for block =='
node rustcore/tools/features-diff.mjs

echo '== 26.3 structure stage in Rust (structures26_chunk) vs JS structures, block for block =='
node rustcore/tools/structures-diff.mjs

echo '== 26.3 block-state conversion in Rust (convert26_chunk) vs JS convert, block for block =='
node rustcore/tools/convert-diff.mjs

echo '== 26.3 global state round-trip (35,723 states) and native Rust/JS conversion =='
node rustcore/tools/states-diff.mjs

echo '== 26.3 fluid rules and block-tick queue in Rust (fluids26/ticks26) vs JS simulation =='
node rustcore/tools/fluids-diff.mjs

echo '== 26.3 redstone, diode, door, rail and piston logic in Rust (redstone26) vs JS =='
node rustcore/tools/redstone-diff.mjs

echo '== worldgen worker bundle =='
node tests/test-bundle-worldgen.mjs

echo '== singleplayer generation =='
node tests/test-gen-sp.mjs

echo '== java.util.Random limbs =='
node tests/test-jrandom-limbs.mjs

echo '== noise (seed 42) =='
node tests/test-noise263.mjs

echo '== terrain (no-features oracle) =='
node tests/test-terrain263.mjs

echo '== multi-chunk generation =='
node tests/test-multichunk263.mjs

echo '== batch cache =='
node tests/test-batch-cache.mjs

echo '== draw skip =='
node tests/test-drawskip.mjs

echo '== WebGPU loss fallback (unit) =='
node tests/test-webgpu-fallback.mjs

echo '== WebGPU boot fix: WGSL compile check, bounded create, loss code =='
node tests/test-webgpu-boot263.mjs || exit 1

echo '== mesh worker init timeout/fallback =='
node tests/test-mesh-pool-init.mjs || exit 1

echo '== survival parity (docs/parity.md) =='
node tests/test-mob-persistence.mjs
node tests/test-hunger-xp-furnace.mjs
node tests/test-arrow-parity.mjs
node tests/test-blast-farm-redstone.mjs
node tests/test-survival-parity.mjs

node tests/test-spawn-safe.mjs
node tests/test-gen263-adapter.mjs
node tests/test-chunkio263.mjs
node tests/test-native263-path.mjs
echo '== 26.3 native Nether/End wiring, flags, genStats and legacy saves =='
node tests/test-nether-end263.mjs
node tests/test-nether-end-save263.mjs

echo '== 26.3 End vanilla outer islands, biomes and full height 256 =='
node tests/test-end263-vanilla.mjs

echo '== End/Nether JS fallbacks and genStats =='
node tests/test-end-fallback263.mjs

node tests/test-gen263-worker.mjs
node tests/test-nbt-save.mjs
node tests/test-gen263-harness.mjs

node tests/test-structures263.mjs
node tests/test-structures3-263.mjs
node tests/test-templates263.mjs
node tests/test-structure-starts.mjs

echo '== 26.3 item 10: structure template engine (transforms, palettes, processors, air, records) =='
node tests/test-template-engine263.mjs || exit 1

echo '== 26.3 item 10: processor lists on real 26.3 data =='
node tests/test-processor-lists263.mjs || exit 1

echo '== 26.3 item 10: jigsaw assembler (pools, aliases, priorities, expansion hack, junctions) =='
node tests/test-jigsaw-engine263.mjs || exit 1

echo '== 26.3 item 10: non-jigsaw template families (shipwreck, ruins, portal, igloo, fossil, end city, mansion) =='
node tests/test-template-families263.mjs || exit 1

echo '== 26.3 item 10: Rust template painter vs JS parity and fallback flag =='
node tests/test-template-rust263.mjs || exit 1

echo '== 26.3 item 10: real structure loot tables and server chunk records =='
node tests/test-structure-loot-server263.mjs || exit 1

echo '== 26.3 item 10: chest loot and template records end-to-end =='
node tests/test-loot-integration263.mjs || exit 1

echo '== 26.3 item 10: terrain adaptation fit for template structures =='
node tests/test-terrain-fit263.mjs || exit 1

echo '== 26.3 item 10: structure spawn overrides and live mob placement =='
node tests/test-spawn-overrides263.mjs || exit 1

echo '== 26.3 item 10: biome gates and structure-set spacing =='
node tests/test-biome-gate263.mjs || exit 1

echo '== 26.3 item 10: live jigsaw starts, records and template pass =='
node tests/test-jigsaw-live263.mjs || exit 1

echo '== 26.3 item 10: worker/browser template pack plumbing =='
node tests/test-worker-template263.mjs || exit 1

echo '== 26.3 item 10: decorated pot template loot =='
node tests/test-pot-loot263.mjs || exit 1

echo '== 26.3 item 11: Beardifier core, formulas and fixed-column density values =='
node tests/test-beardifier263.mjs || exit 1

echo '== 26.3 item 11: one structure per family before and after terrain =='
node tests/test-beardifier-structures263.mjs || exit 1

echo '== 26.3 item 11: Rust vs JS Beardifier parity =='
node tests/test-rust-beardifier263.mjs || exit 1

echo '== 26.3 item 11: webcraft-derived aquifer, ore and structure-placement behaviour =='
node tests/test-webcraft-gaps263.mjs || exit 1

echo '== 26.3 item 12: piglin barter loot, entity eyeHeight, natural placement audit =='
node tests/test-entity-approx263.mjs || exit 1

echo '== 26.3 item 12: all 39 added-mob Rust handlers and 13 former stubs =='
node tests/test-rust-mobs-all263.mjs || exit 1
node tests/test-rust-stubs263.mjs || exit 1

echo '== 26.3 item 12: real sound loops, ambient blocks, jukebox 1010/1011 and crossbow timeline =='
node tests/test-sounds-loops263.mjs || exit 1

echo '== 26.3 item 12: exact 26.3 tags (20 registries, 883 tags) =='
node tests/test-tags-exact263.mjs || exit 1

echo '== 26.3 item 12: decorated pot wobble, clicks, comparator, brushing and archaeology loot =='
node tests/test-pot-behaviours263.mjs || exit 1

echo '== 26.3 item 12: chiseled bookshelf and hanging signs (block entities, comparator, editor, render) =='
node tests/test-bookshelf-signs263.mjs || exit 1

echo '== 26.3 item 12: rebuilt recipe tags =='
node tests/test-recipes-tags263.mjs || exit 1

echo '== 26.3 item 12: waterlogging neighbour fill, saved structure maps and ocean_monument fidelity =='
node tests/test-item12-part9-263.mjs || exit 1

echo '== 26.3 item 13: real ocean monument OceanMonumentPieces room graph, blocks and elders =='
node tests/test-ocean-monument263.mjs || exit 1

echo '== 26.3 item 13: exact template/fossil feature path for remaining JS template features =='
node tests/test-template-features263.mjs || exit 1

echo '== 26.3 item 14: Rust template/fossil features supported and JS parity =='
node tests/test-item14-rust263.mjs || exit 1

echo '== 26.3 item 14: 26.3 map-data packet wire layout in legacy and proto-modern codecs =='
node tests/test-map-packets263.mjs || exit 1

echo '== 26.3 item 14: sign editing over the network with side byte in 26.3 packet =='
node tests/test-sign-edit263.mjs || exit 1

echo '== 26.3 item 14: minecart Entity.move AABB collision and furnace propulsion =='
node tests/test-minecart-physics263.mjs || exit 1

echo '== 26.3 item 14: fishing gameplay/fishing RandomSequence per world roll =='
node tests/test-fishing-randomsequence263.mjs || exit 1

echo '== 26.3 item 13: real hanging-sign models (ceiling, wall, chains) and front/back editor =='
node tests/test-hanging-signs263.mjs || exit 1

echo '== 26.3 item 13: chiseled bookshelf per-item spine textures and models =='
node tests/test-chiseled-bookshelf263.mjs || exit 1

echo '== 26.3 item 13: vanilla fluid tick queue neighbour fill =='
node tests/test-fluid-tick-queue263.mjs || exit 1

echo '== 26.3 item 13: Rust piglin barter NBT and gap-1 loot/spawn fixes =='
node tests/test-piglin-rust-nbt263.mjs || exit 1

echo '== 26.3 item 13: leash/fishing/boat/minecart/conduit/display gaps =='
node tests/test-remaining-gaps263.mjs || exit 1

node tests/test-item-nbt.mjs
node tests/test-worlddata.mjs
node tests/test-save-complete.mjs
node tests/test-vanilla26.mjs
node tests/test-lan.mjs
node tests/test-lan-relay263.mjs || exit 1

echo '== 26.3 item 15: settings search, Fuzzy Leaves, lily pads, use completion, cauldron tint =='
node tests/test-item15-gameplay263.mjs || exit 1

echo '== glow outline post pass =='
node tests/test-glow-outline.mjs

echo '== shared facade: the built page can link every module import =='
node tests/test-shared-facade.mjs

echo '== mod api v1 =='
node tests/test-mod-api.mjs

echo '== shipped mod packs unchanged =='
node tests/test-mod-regression.mjs

echo '== resume path: console block writes + loading screen dismissal =='
node tests/test-resume-path.mjs

echo '== mod generator: vocabulary, templates, bad input =='
node tests/test-generator.mjs

echo '== fabric converter: jar -> pack, sodium, iris, shader packs =='
node tests/test-fabric-convert.mjs

echo '== containers: crafting table, furnace, chests (save round trip) =='
node tests/test-containers.mjs

echo '== block machines: hopper, dispenser/dropper, anvil, enchanting table =='
node tests/test-machines.mjs

echo '== fabric converter: big real jars (skips when the jars are absent) =='
node tests/test-fabric-big.mjs

echo '== schematic import: .schem, .schematic, .litematic =='
node tests/test-schematic.mjs

echo '== schematic mirror: X and Z, every directed block =='
node tests/test-schematic-mirror.mjs

echo '== schematic structure .nbt, block entity contents, paste and undo =='
node tests/test-schematic-paste.mjs

echo '== sign board texture (26.3 packs carry no entity/sign.png) =='
node tests/test-sign-texture.mjs

echo '== select world: fallback keys and default selection =='
node tests/test-select-world.mjs

echo '== touch + controller mapping, icons, options and wiring =='
node tests/test-touch.mjs

echo '== 26.3 brewing table: 279 recipes, potion codes, new effect potions =='
node tests/test-brewing-table263.mjs

echo '== 26.3 brewing stand: 5 slots, blaze powder fuel, 400-tick batches, table wiring =='
node tests/test-brewing-stand263.mjs

echo '== 26.3 brewing stand: save and load round trip =='
node tests/test-brewing-save263.mjs

echo '== 26.3 potion effects: infested, oozing, weaving, wind charged =='
node tests/test-brewing-effects263.mjs

echo '== 26.3 recipe book brewing tab =='
node tests/test-recipe-book-brewing263.mjs

echo '== 26.3 recipe book: tabs, search, craftable-only, ghost/action, touch keypad =='
node tests/test-recipe-book.mjs

echo '== 26.3 recipe book speed: open, tab switch, scroll draw, search (timed limits + click/placement) =='
node tests/test-recipe-book-speed.mjs

echo '== 26.3 creative tabs and search: vanilla 14 tabs, all items, search, touch tap, place =='
node tests/test-creative263-tabs.mjs

echo '== campfire block cooking: four slots, 600-tick timer, pop-out drops, save =='
node tests/test-campfire-block.mjs

echo '== campfire screen and four-slot container =='
node tests/test-campfire-screen.mjs

echo '== special recipes and campfire recipe-book actions =='
node tests/test-special-recipes.mjs

echo '== create-machines mod: shafts, cogwheels, belts, press, save and resume =='
node tests/test-machines-mod.mjs

echo '== world border: 1.8.9 one-sided bounds (edge for edge) =='
node tests/test-worldborder-189-bounds.mjs

echo '== swim pose: eye immersion sets the pose, water numbers unchanged =='
node tests/test-swim-pose.mjs

echo '== held item: UI reads 26.3 components, 1.8 damage/nbt fallback =='
node tests/test-item-components-ui.mjs

echo '== 26.3 registry consistency (blocks, items, entities, mossy_deepslate_bricks absent) =='
node tools/check-registry263.mjs
node tests/test-registry-consistency263.mjs

echo '== legacy 1.8 -> 26.3 ID mapping (blocks, items, entities) =='
node tests/test-ids263.mjs

echo '== legacy block rows: 26.3 names, sounds, tools and mapping stability =='
node tests/test-legacy-mapping263.mjs

echo '== 26.3 item data components for the live inventory =='
node tests/test-inventory263.mjs

echo '== 26.3 gameplay block state helpers =='
node tests/test-gameplay263.mjs

echo '== live 26.3 entity IDs and data =='
node tests/test-entities-live263.mjs

echo '== Rust entity loader wrapper =='
node tests/test-loader-entity263.mjs

echo '== Rust entity live bridge =='
node tests/test-entity-bridge263.mjs

echo '== entity bridge host defaults, villager stock and raised caps =='
node tests/test-entity-host263.mjs

echo '== entity kernel row/event conversion =='
node tests/test-entity-rows263.mjs

echo '== live mobs/items/projectiles on Rust paths, flags and genStats =='
node tests/test-entity-live263.mjs

echo '== production entity bridge smoke + paged world check =='
node rustcore/tools/entity-live-check.mjs

echo '== real 26.3 mob loot tables Rust vs JS =='
node tests/test-loot263.mjs

echo '== 39 added mobs: live spawn, AI, drops, eggs and natural spawn data =='
node tests/test-newmobs263.mjs

node tests/test-spawn-eggs263.mjs
node tests/test-mob-models263.mjs
node tests/test-entity-render-models263.mjs || exit 1
node tests/test-natural-spawns263.mjs
node tests/test-natural-live263.mjs

echo '== every mob type, stuck arrows, snowballs and death loot Rust vs JS =='
node tests/test-entity-full263.mjs

echo '== live IDs integration (server gameplay, inventory, drops) =='
node tests/test-ids-integration263.mjs

echo '== full 26.3 registry against official vanilla data =='
node tests/test-full263-registry.mjs || exit 1

echo '== full 26.3 crafting, cooking, stonecutting, smithing, placement and drops =='
node tests/test-full263-gameplay.mjs || exit 1

echo '== 26.3 block loot condition data (match_block, random_chance, limit_count, copy_components, copy_state) =='
node tests/test-loot-data263.mjs

echo '== 26.3 block loot conditions: match_block =='
node tests/test-loot-match-block263.mjs

echo '== 26.3 block loot conditions: random_chance and limit_count =='
node tests/test-loot-chance-limit263.mjs

echo '== 26.3 block loot conditions: copy_components and copy_state =='
node tests/test-loot-copy263.mjs

echo '== 26.3 legacy block rows: real loot table parity (all 341 rows x states x tools) =='
node tests/test-legacy-drops263.mjs || exit 1

echo '== 26.3 legacy block rows: harvest tool/tier tags and onDig gating =='
node tests/test-legacy-harvest263.mjs || exit 1

echo '== 26.3 legacy block rows: block-entity drops (banners, shulkers, skulls, pots, jukebox, anvils) =='
node tests/test-legacy-drops-copy263.mjs || exit 1

echo '== 26.3 shared block-loot rule engine (alternatives, fortune, state guards, neighbour checks) =='
node tests/test-loot-engine263.mjs || exit 1

echo '== 26.3 live break/place path: native state ids, slab/door loot, tool gate, legacy world =='
node tests/test-breakplace263.mjs

echo '== 26.3 other entities: boats and chest boats (22 types, ride, paddle, drops, chest) =='
node tests/test-boats263.mjs || exit 1

echo '== 26.3 other entities: minecarts (7 types, rail physics, cart contents, drops) =='
node tests/test-minecarts263.mjs || exit 1

echo '== 26.3 other entities: paintings (51 variants) and item/glow frames =='
node tests/test-frames-paintings263.mjs || exit 1

echo '== 26.3 other entities: fishing bobber and real 26.3 fishing tables =='
node tests/test-fishing263.mjs || exit 1

echo '== 26.3 other entities: lead, leash_knot ties and cuts =='
node tests/test-leash263.mjs || exit 1

echo '== 26.3 other entities: area effect cloud from lingering potions =='
node tests/test-area-cloud263.mjs || exit 1

echo '== 26.3 lingering potion cloud (real 26.3 cloud values, updated old test) =='
node tests/test-lingering-cloud.mjs || exit 1

echo '== 26.3 other entities: display entities (item, block, text) =='
node tests/test-displays263.mjs || exit 1

echo '== 26.3 other entities: conduit frame, range, effects and attack =='
node tests/test-conduit263.mjs || exit 1

echo '== 26.3 other entities: data coverage for all 38 types =='
node tests/test-other-entities263.mjs || exit 1

echo '== 26.3 other entities: real LocalServer end-to-end and save persistence =='
node tests/test-other-entities263-server.mjs || exit 1

echo '== 26.3 other entities: client entity packets =='
node tests/test-other-entities-client263.mjs || exit 1

echo '== 26.3 other entities: client renderer helpers =='
node tests/test-other-entities-render263.mjs || exit 1

echo '== 26.3 other entities: client item and interaction rules =='
node tests/test-other-entities-interact263.mjs || exit 1

echo '== 26.3 other entities: client entity and renderer wiring =='
node tests/test-other-entities-client-wiring263.mjs || exit 1

echo '== 26.3 other entities: client sound event resolution =='
node tests/test-other-entities-sounds263.mjs || exit 1

echo '== 26.3 sounds: real 26.3 sound event table (1,991 events, categories, ranges) =='
node tests/test-sound-data263.mjs || exit 1

echo '== 26.3 sounds: entity sound map for every mob and other entity =='
node tests/test-entity-sound-map263.mjs || exit 1

echo '== 26.3 sounds: client mixer 26.3 playback, entity follow, dedupe and wiring =='
node tests/test-sound-engine263.mjs || exit 1

echo '== 26.3 sounds: server mob hurt/death/ambient/step/attack (all 90 mob types) =='
node tests/test-mob-sounds263.mjs || exit 1

echo '== 26.3 sounds: server other-entity sounds (boats, carts, frames, fishing, leash, cloud, conduit) =='
node tests/test-other-entity-sounds263.mjs || exit 1

echo '== 26.3 sounds: server world/block/redstone/container/player/item rules =='
node tests/test-world-sounds263.mjs || exit 1

echo '== 26.3 sounds: client UI, touch, prediction, loops and ambient events =='
node tests/test-ui-sounds263.mjs || exit 1

echo '== 26.3 sounds: LAN host-to-guest sound packet forwarding =='
node tests/test-lan-sounds263.mjs || exit 1

echo '== 26.3 tags: real jar tag registry, enchantments, damage types and runtime data (643 tags) =='
node tests/test-tags-data263.mjs || exit 1

echo '== 26.3 tags: 4 mined-with block tags, tool speed, harvest tiers and correct-tool-for-drops =='
node tests/test-mining-tags263.mjs || exit 1

echo '== 26.3 tags: 51 damage types and damage type tag rules =='
node tests/test-damage-tags263.mjs || exit 1

echo '== 26.3 tags: enchanting table, anvil and loot enchantment tag rules =='
node tests/test-enchant-tags263.mjs || exit 1

echo '== 26.3 tags: item tag helpers (fuel, food, breed, plant, repair, tool, trim, bundles) =='
node tests/test-item-tags263.mjs || exit 1

echo '== 26.3 tags: 49 entity_type tags and named entity predicates =='
node tests/test-entity-tags263.mjs || exit 1

echo '== 26.3 tags: mob melee, breeding, loot context via real tags =='
node tests/test-mobs-tags263.mjs || exit 1

echo '== 26.3 tags: loot etype_tag and damage_tag conditions via real tags =='
node tests/test-loot-tags263.mjs || exit 1

echo '== 26.3 tags: server wiring (dig speed/harvest/drops, fuel, food, enchanting, anvil, damage) =='
node tests/test-tags-server263.mjs || exit 1

echo '== 26.3 tags: client enchantment names, lang keys and tag-based tool speed =='
node tests/test-client-tags263.mjs || exit 1

echo '== 26.3 tags: furnace minecart fuel item tag =='
node tests/test-minecart-tags263.mjs || exit 1

echo '== 26.3 audit item 7: legacy item names, display names and closest mappings =='
node tests/test-legacy-item-names263.mjs || exit 1

echo '== 26.3 audit item 7: legacy block opacity from real 26.3 lightBlock and lighting path =='
node tests/test-legacy-opacity263.mjs || exit 1

echo '== 26.3 audit item 7: wall post fallback models/shapes and 1,286 blockstate assets =='
node tests/test-wall-fallback263.mjs || exit 1

echo '== 26.3 audit item 7: decorated pot sherds, four block-entity faces, craft/place/drop/render =='
node tests/test-decorated-pot263.mjs || exit 1

echo '== 26.3 other entities: client right-click and chest boat riding use =='
node tests/test-other-entities-rideui263.mjs || exit 1

echo '== 26.3 other entities: renderer textures and models exist in assets =='
node tests/test-other-entities-render-assets263.mjs || exit 1

echo '== 26.3 entity metadata: jar-extracted tables and 161 entity mappings =='
node tests/test-entity-metadata-data263.mjs || exit 1

echo '== 26.3 entity metadata: module lookups, constants and 777 codec =='
node tests/test-entity-metadata263.mjs || exit 1

echo '== 26.3 entity metadata: mob server metadata (all legacy mob types, ticks, save) =='
node tests/test-mob-metadata263.mjs || exit 1

echo '== 26.3 entity metadata: other entities server metadata (items, frames, displays, boats, carts, hook, cloud) =='
node tests/test-other-metadata263.mjs || exit 1

echo '== 26.3 entity metadata: client decode and render/animation state =='
node tests/test-entity-metadata-client263.mjs || exit 1

echo '== 26.3 entity metadata: protocol-777 wire and set_entity_data =='
node tests/test-entity-metadata-wire263.mjs || exit 1

echo '== 26.3 entity metadata: real LocalServer end-to-end =='
node tests/test-entity-metadata-server263.mjs || exit 1

echo '== 26.3 entity metadata: save persistence round trips =='
node tests/test-entity-metadata-persist263.mjs || exit 1

echo '== 26.3 entity metadata: cross-module consistency =='
node tests/test-entity-metadata-consistency263.mjs || exit 1

echo '== 26.3 entity metadata: renderer consumption =='
node tests/test-entity-metadata-render263.mjs || exit 1

echo '== 26.3 entity metadata: spawn packet audit =='
node tests/test-entity-metadata-spawn263.mjs || exit 1

echo '== 26.3 entity metadata: all entities and legacy mappings coverage =='
node tests/test-entity-metadata-all-entities263.mjs || exit 1

echo '== 26.3 audit item 9: added-mob stats table (39 mobs, 26.3 data) =='
node tests/test-mob-stats263.mjs || exit 1

echo '== 26.3 audit item 9: added-mob spawn rules (biome, weight, group, light, height, blocks) =='
node tests/test-mob-spawn-rules263.mjs || exit 1

echo '== 26.3 audit item 9: added-mob AI live ticks (all 39 mobs via Mobs) =='
node tests/test-mob-ai-live263.mjs || exit 1

echo '== 26.3 audit item 9: natural spawn engine predicates for added mobs =='
node tests/test-spawn-engine263.mjs || exit 1

echo '== 26.3 audit item 9: spawn egg defaults for added mobs =='
node tests/test-spawn-defaults263.mjs || exit 1

echo '== 26.3 audit item 9: Rust vs JS tick parity for added mobs =='
node tests/test-mob-tick-parity263.mjs || exit 1

echo '== 26.3 audit item 9: per-mob AI state transitions and stats (39 added mobs + shulker, 40 files) =='
mob_ai_count=0
for t in tests/mobs263/ai-*.mjs; do
  if [ "$t" = "tests/mobs263/ai-harness.mjs" ]; then continue; fi
  echo "-- $t"
  node "$t" || exit 1
  mob_ai_count=$((mob_ai_count + 1))
done
if [ "$mob_ai_count" -ne 40 ]; then echo "expected 40 per-mob AI tests, got $mob_ai_count"; exit 1; fi

echo '== 26.3 module bundle exports and shared/publish/runtime shims =='
node tests/test-module-exports263.mjs || exit 1

echo '== 26.3 shulker peek, bullet, teleport and dye colour =='
node tests/test-shulker263.mjs || exit 1

echo '== 26.3 bogged poison arrows and added-mob save/load round trip =='
node tests/test-server-mob263.mjs || exit 1

echo '== vanilla parity locks from the 26.3 notes (movement, water, placement, blocks, entities, HUD, zoom, sound, signs, portal, doors, respawn, pushing, mob push, chest, layers, explosion, held item, golem, block entities, misc) =='
for t in tests/test-parity-*.mjs; do
  echo "-- $t"
  node "$t" || exit 1
done

if [ -f dist/play.html ]; then
  echo '== 26.3 built page boot: first frame in Node shim =='
  node tests/test-boot-first-frame263.mjs || exit 1
fi
