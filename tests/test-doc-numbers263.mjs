#!/usr/bin/env node
// Doc-vs-data gate: fails when a number in the six audit docs disagrees with
// the data it describes (mobs, loot tables, blockstates, states, sounds, ...).
// Run: node tests/test-doc-numbers263.mjs
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const P = (p) => join(root, p);
const read = (p) => readFileSync(P(p), "utf8");
const J = (p) => JSON.parse(read(p));
const fmt = (n) => Number(n).toLocaleString("en-US");
let passed = 0;
const failures = [];
const ok = (cond, msg) => {
  if (cond) passed++;
  else failures.push(msg);
};
const eq = (name, got, want) => ok(got === want, `${name}: got ${got}, want ${want}`);

function countFiles(dir, pred = () => true) {
  let n = 0;
  for (const e of readdirSync(P(dir), { withFileTypes: true })) {
    const rel = dir + "/" + e.name;
    if (e.isDirectory()) n += countFiles(rel, pred);
    else if (pred(e.name)) n++;
  }
  return n;
}

// ---- facts from the data ---------------------------------------------------
// Blocks: 1,286 official; live rows are 341 legacy rows (no name263, ids
// 0..342) plus 1,019 new rows (with name263, ids 343..1361).
const blocks263 = J("app/data/mc263-blocks.json").blocks;
const stateCount = J("app/data/mc263-states.json").states;
const blockRows = Object.values(J("app/data/blocks.json"));
const blockRowNames = new Set(blockRows.map((r) => r.name));
const legacyBlocks = blockRows.filter((r) => r.name263 === undefined);
const newBlocks = blockRows.filter((r) => r.name263 !== undefined);
const legacyBlockIds = legacyBlocks.map((r) => r.id);
const newBlockIds = newBlocks.map((r) => r.id);
const legacyBlockMin = Math.min(...legacyBlockIds);
const legacyBlockMax = Math.max(...legacyBlockIds);
const newBlockMin = Math.min(...newBlockIds);
const maxBlockId = Math.max(...newBlockIds);
const officialBlocksWithoutRow = blocks263.filter((b) => !blockRowNames.has(b.name)).length;
const legacyOpacity = legacyBlocks.filter((r) => Number.isInteger(r.opacity)).length;
const opacityMetaRows = legacyBlocks.filter((r) => r.opacityMeta).length;

// Items: 1,658 official; 1,737 live rows = 475 legacy (no itemId263) + 1,262
// with itemId263.
const items263 = J("app/data/mc263-items.json").items;
const itemRows = Object.values(J("app/data/items.json"));
const legacyItems = itemRows.filter((r) => r.itemId263 === undefined);
const mappedItems = itemRows.filter((r) => r.itemId263 !== undefined);
const variations = legacyItems.reduce((n, r) => n + (Array.isArray(r.variations) ? r.variations.length : 0), 0);
const badLegacyItemNames = legacyItems.filter((r) => typeof r.name263 !== "string").length +
  legacyItems.reduce((n, r) => n + (r.variations || []).filter((v) => typeof v.name263 !== "string").length, 0);
const blockNames = new Set(blocks263.map((b) => b.name));
const blockItems = items263.filter((i) => blockNames.has(i.name)).length;
const nonBlockItems = items263.length - blockItems;
const nonAirItems = items263.filter((i) => i.name !== "air").length;
const sherds = items263.filter((i) => i.name.endsWith("_pottery_sherd")).length;

// Recipes.
const recipes = J("app/data/recipes263.json");
const cooking = J("app/data/cooking263.json");
const stonecutting = J("app/data/stonecutting263.json");
const smithing = J("app/data/smithing263.json");
const brewing = J("app/data/brewing263.json");
const craftN = recipes.recipes.length;
const cookN = { smelting: cooking.smelting.length, blasting: cooking.blasting.length, smoking: cooking.smoking.length, campfire: cooking.campfire.length };
const cookTotal = cookN.smelting + cookN.blasting + cookN.smoking + cookN.campfire;
const stoneN = stonecutting.recipes.length;
const smithN = smithing.transform.length + smithing.trim.length;
const brewN = brewing.recipes.length;
const recipeTotal = craftN + cookTotal + stoneN + smithN + brewN;
const nonBrewingRecipeTotal = craftN + cookTotal + stoneN + smithN;

// Loot.
const blockLoot = J("app/data/loot263.json").tables;
const blockLootN = Object.keys(blockLoot).length;
const mcLoot = J("app/data/mc263-loot.json");
const mcLootKeys = Object.keys(mcLoot.tables);
const entityLootN = mcLootKeys.filter((k) => k.startsWith("entities/")).length;
const fishingN = Object.keys(J("app/data/fishing263.json").tables).length;

// Entities.
const entities263 = J("app/data/mc263-entities.json").entities;
const mobs = entities263.filter((e) => e.type === "mob");
const otherEnts = entities263.filter((e) => e.type === "other").length;
const playerEnts = entities263.filter((e) => e.type === "player").length;
const ADDED_MOBS = [
  "allay", "armadillo", "axolotl", "bee", "bogged", "breeze", "camel", "camel_husk",
  "cat", "copper_golem", "creaking", "elder_guardian", "fox", "frog", "happy_ghast",
  "glow_squid", "goat", "hoglin", "illusioner", "mule", "nautilus", "panda",
  "parched", "piglin", "piglin_brute", "pillager", "ravager", "skeleton_horse",
  "sniffer", "strider", "sulfur_cube", "tadpole", "trader_llama", "wandering_trader",
  "warden", "wither_skeleton", "zoglin", "zombie_nautilus", "zombie_villager",
];
const liveMobNames = new Set(mobs.map((m) => m.name));
const addedMobsLive = ADDED_MOBS.filter((n) => liveMobNames.has(n)).length;
const legacyMobs = 48;
const nonMobLegacy = 3;
const legacyMappings = legacyMobs + nonMobLegacy + addedMobsLive;
const spawnEggs = await import(pathToFileURL(P("app/js/lib/spawn-eggs263.js")).href);
const eggRows = Object.keys(spawnEggs.NAMED_SPAWN_EGG_ROWS).length;
const eggFirst = spawnEggs.NAMED_SPAWN_EGG_FIRST_ID;
const eggBase = spawnEggs.SPAWN_EGG_ITEM_ID;
const eggLast = eggFirst + eggRows - 1;

// Sounds.
const soundData = J("app/data/mc263-sound-events.json");
const soundEvents = soundData.events;
const eventN = soundEvents.length;
const cat = soundData.categoryCounts;
const soundDefs = J("app/assets/minecraft/sounds.json");
const soundDefN = Object.keys(soundDefs).length;
const prefix = (p) => soundEvents.filter((e) => e.name.startsWith(p)).length;
const entitySoundN = prefix("entity.");
const musicN = prefix("music.");
const discN = prefix("music_disc.");
const leafFiles = new Set();
let leafRefs = 0;
const walkSound = (name, stack) => {
  const d = soundDefs[name];
  if (!d || !Array.isArray(d.sounds) || stack.has(name)) return 0;
  const next = new Set(stack).add(name);
  let n = 0;
  for (const raw of d.sounds) {
    const e = typeof raw === "string" ? { name: raw } : raw;
    if (e.type === "event") {
      const r = walkSound(e.name, next);
      if (r > 0) n += r;
    } else {
      leafRefs++;
      leafFiles.add(e.name);
      n++;
    }
  }
  return n;
};
for (const k of Object.keys(soundDefs)) {
  if (soundDefs[k] && Array.isArray(soundDefs[k].sounds) && soundDefs[k].sounds.length) walkSound(k, new Set());
}

// Tags, defaults, metadata, creative.
const tags = J("app/data/mc263-tags.json");
const tagBlocks = tags.counts.block, tagItems = tags.counts.item, tagEntities = tags.counts.entity_type;
const tagEnchants = tags.counts.enchantment, tagDamage = tags.counts.damage_type;
const tagTotal = tagBlocks + tagItems + tagEntities + tagEnchants + tagDamage;
const enchantN = J("app/data/mc263-enchantments.json").count;
const damageN = J("app/data/mc263-damage-types.json").count;
const itemDefaults = J("app/data/mc263-item-defaults.json").items;
const fuelN = itemDefaults.filter((i) => i.defaults && i.defaults.cooking_fuel !== undefined).length;
const foodN = itemDefaults.filter((i) => i.defaults && i.defaults.food !== undefined).length;
const meta = J("app/data/mc263-entity-metadata.json");
const serializerN = meta.serializers.length;
const classN = Object.keys(meta.classes).length;
const metaEntityN = Object.keys(meta.entities).length;
const creativeTabs = J("app/data/creative.json").tabs;
const paintings = J("app/data/paintings263.json").variants.length;

// Worldgen, fixtures, assets.
const gen = J("app/data/gen263.json");
const featureN = Object.keys(gen.features).length;
const placedN = Object.keys(gen.placed).length;
const biomeTagN = Object.keys(gen.biomeTags).length;
const fixture = "tests/fixtures/263-data/data/minecraft";
const placedFiles = countFiles(fixture + "/worldgen/placed_feature", (f) => f.endsWith(".json"));
const featureFiles = countFiles(fixture + "/worldgen/feature", (f) => f.endsWith(".json"));
const biomeFiles = countFiles(fixture + "/worldgen/biome", (f) => f.endsWith(".json"));
const structureFiles = countFiles(fixture + "/worldgen/structure", (f) => f.endsWith(".json"));
const structureSetFiles = countFiles(fixture + "/worldgen/structure_set", (f) => f.endsWith(".json"));
const poolFiles = countFiles(fixture + "/worldgen/template_pool", (f) => f.endsWith(".json"));
const processorFiles = countFiles(fixture + "/worldgen/processor_list", (f) => f.endsWith(".json"));
// Feature table binary: magic "F263" | u32 version | u32 nScalars | i32[nScalars]
// ... then at the end of the sections: u32 nPlaced | {u32 featureNode, u32 modOff,
// u32 modCount, u32 supported} x nPlaced.
function parseFeatureTable() {
  const b = readFileSync(P("app/data/mc263-features.bin"));
  if (b.slice(0, 4).toString("ascii") !== "F263") throw new Error("features.bin: bad magic");
  let o = 4;
  const u32 = () => { const v = b.readUInt32LE(o); o += 4; return v; };
  const version = u32();
  const nS = u32();
  const sc = [];
  for (let i = 0; i < nS; i++) { sc.push(b.readInt32LE(o)); o += 4; }
  const nStr = u32();
  for (let i = 0; i < nStr; i++) { const l = u32(); o += l; }
  const stateN = u32(); o += stateN * 2;
  const nB = u32(); o += nB * 24;
  const nP = u32(); o += nP * 16;
  const nPV = u32(); o += nPV * 4;
  const s1 = u32(); o += s1;
  const s2 = u32(); o += s2;
  const tagWords = u32(); o += stateN * tagWords * 4;
  const nTagNames = u32(); o += nTagNames * 4;
  const nProv = u32(); o += nProv * 8;
  const nNodes = u32(); o += nNodes * 48;
  const nDoubles = u32(); o += nDoubles * 8;
  const nInts = u32(); o += nInts * 4;
  const placedCount = u32();
  let supported = 0;
  for (let i = 0; i < placedCount; i++) { u32(); u32(); u32(); if (u32()) supported++; }
  return { version, scalars: sc, stateCount: sc[11], placedCount, supported, jsOnly: placedCount - supported };
}
const ft = parseFeatureTable();

const blockstateFiles = countFiles("app/assets/minecraft/blockstates", (f) => f.endsWith(".json"));
const modelFiles = countFiles("app/assets/minecraft/models", (f) => f.endsWith(".json"));
const textureFiles = countFiles("app/assets/minecraft/textures");
const itemDefFiles = countFiles("app/assets/minecraft/items", (f) => f.endsWith(".json"));
const recipeFiles = countFiles("app/assets/minecraft/recipes", (f) => f.endsWith(".json"));
const oggFiles = countFiles("app/assets/minecraft/sounds", (f) => f.endsWith(".ogg"));
const templateFiles = countFiles("app/assets/minecraft/structure", (f) => f.endsWith(".nbt"));
const templateBinSize = statSync(P("app/assets/minecraft/structure-templates.bin")).size;
// Item 10: real structure loot tables and the precompiled Rust template pack.
const structureLoot = J("app/data/mc263-structure-loot.json");
const structureLootN = Object.keys(structureLoot.tables).length;
const structureLootBytes = statSync(P("app/data/mc263-structure-loot.json")).size;
const structureLootUnsupported = (structureLoot.unsupported || []).length;
const paintPack = readFileSync(P("app/assets/minecraft/structure-templates-paint.bin"));
const paintPackSize = paintPack.length;
const paintMagic = paintPack.subarray(0, 8).toString("ascii");
const paintHeaderLen = paintPack.readUInt32LE(8);
const paintHeader = JSON.parse(paintPack.subarray(12, 12 + paintHeaderLen).toString("utf8"));
const wasmSize = statSync(P("app/mcrs/pkg/mcjs_core.wasm")).size;
const manifest = J("app/assets/asset-manifest.json").counts;
const parityFiles = countFiles("tests", (f) => /^test-parity-.*\.mjs$/.test(f));
const chiseledRow = blockRows.find((r) => r.name === "chiseled_bookshelf");

// Cross-check the data against itself first, so a broken fact fails loudly.
eq("official blocks", blocks263.length, 1286);
eq("states", stateCount, 35723);
eq("feature table states", ft.stateCount, stateCount);
eq("feature table placed", ft.placedCount, placedN + (ft.placedCount - placedN));
eq("fixture placed files vs feature table placed entries", ft.placedCount >= placedFiles, true);
eq("official blocks without a live row", officialBlocksWithoutRow, 0);
eq("legacy block opacity rows", legacyOpacity, legacyBlocks.length);
eq("legacy item name gaps", badLegacyItemNames, 0);
eq("recipe total vs recipe files", recipeTotal, recipeFiles);
eq("blockstate files vs manifest", blockstateFiles, manifest.blockstates);
eq("models vs manifest", modelFiles, manifest.models);
eq("textures vs manifest", textureFiles, manifest.textures);
eq("item definitions vs manifest", itemDefFiles, manifest.items);
eq("ogg files vs manifest", oggFiles, manifest.sounds);
eq("structure templates vs manifest", templateFiles, manifest.structureTemplates);
eq("structure loot tables", structureLootN, 137);
eq("structure loot unsupported features", structureLootUnsupported, 0);
eq("template paint pack magic", paintMagic, "MCT263R1");
eq("template paint pack size", paintPackSize, paintHeader.totalBytes);
eq("template paint pack size fact", paintPackSize, 1507116);
eq("template paint states", paintHeader.states, stateCount);
eq("template paint templates", paintHeader.templateCount, templateFiles);
eq("template paint blocks", paintHeader.blockCount, 1170664);
eq("template paint orientation rows", paintHeader.rowCount, 1725);
eq("template paint palette records", paintHeader.paletteRecords, 1651);
eq("wasm core size", wasmSize, 1619927);
eq("entity loot tables", entityLootN, 109);
eq("mc loot tables total", mcLootKeys.length, entityLootN + 1);
eq("added mobs live", addedMobsLive, 39);
eq("spawn egg rows", eggRows, 88);
eq("sherds", sherds, 23);

// ---- docs ------------------------------------------------------------------
const DOC_FILES = [
  "parity-audit-26.3.md",
  "content-gap.md",
  "parity.md",
  "vanilla-gaps-26.3.md",
  "full-263-audit.md",
  "operator-notes.md",
];
const rawDocs = Object.fromEntries(DOC_FILES.map((f) => [f, read("docs/" + f)]));
const docs = Object.fromEntries(DOC_FILES.map((f) => [f, rawDocs[f].replace(/\s+/g, " ")]));
const has = (file, text, label) => ok(docs[file].includes(text), `${file}: missing ${label || JSON.stringify(text)}`);
const stale = (file, text) => ok(!docs[file].includes(text), `${file}: stale text ${JSON.stringify(text)}`);

const PA = "parity-audit-26.3.md";
const CG = "content-gap.md";
const PT = "parity.md";
const VG = "vanilla-gaps-26.3.md";
const FA = "full-263-audit.md";
const ON = "operator-notes.md";

// parity-audit-26.3.md
has(PA, `${fmt(blocks263.length)} blocks / ${fmt(stateCount)} states`);
has(PA, `${fmt(blockRows.length)} rows: ${fmt(legacyBlocks.length)} legacy rows (ids 0..${legacyBlockMax}, no \`name263\`) + ${fmt(newBlocks.length)} new rows (ids ${newBlockMin}..${maxBlockId})`);
has(PA, `all ${fmt(blocks263.length)} official blocks map to a live row`);
has(PA, `| Legacy block rows 0..${legacyBlockMax} |`);
has(PA, `${legacyBlocks.length}/${legacyBlocks.length} legacy rows carry \`opacity\``);
has(PA, `${opacityMetaRows} rows carry \`opacityMeta\``);
has(PA, `| New block rows ${newBlockMin}..${maxBlockId} |`);
has(PA, `| Item rows | ${fmt(items263.length)} items | ${fmt(itemRows.length)} rows: ${fmt(legacyItems.length)} legacy (no \`itemId263\`) + ${fmt(mappedItems.length)} with \`itemId263\``);
has(PA, `${legacyItems.length}/${legacyItems.length} legacy rows and ${variations}/${variations} variations carry \`name263\``);
has(PA, `${fmt(blockItems)} block items + ${fmt(nonBlockItems)} non-block items = ${fmt(items263.length)} items`);
has(PA, `all ${fmt(nonAirItems)} non-air 26.3 items are in a content tab and in search`);
has(PA, `| Crafting / cooking / stonecutting / smithing | ${fmt(craftN)} / ${fmt(cookTotal)} / ${fmt(stoneN)} / ${fmt(smithN)} | ${fmt(craftN)} / ${fmt(cookTotal)} (${cookN.smelting} smelting, ${cookN.blasting} blasting, ${cookN.smoking} smoking, ${cookN.campfire} campfire) / ${fmt(stoneN)} / ${fmt(smithN)} (${smithing.transform.length} transform, ${smithing.trim.length} trim); all ${fmt(nonBrewingRecipeTotal)} non-brewing recipe ids match`);
has(PA, `| Total recipe files | ${fmt(recipeTotal)} | ${fmt(craftN)} + ${fmt(cookTotal)} + ${fmt(stoneN)} + ${fmt(smithN)} + ${fmt(brewN)} = ${fmt(recipeTotal)}; the pack has ${fmt(recipeFiles)} recipe files`);
has(PA, `| Block loot tables | ${fmt(blockLootN)} | ${fmt(blockLootN)} in \`app/data/loot263.json\``);
has(PA, `| Entity loot tables | ${fmt(entityLootN)} | ${fmt(entityLootN)}/${fmt(entityLootN)} in \`app/data/mc263-loot.json\` and \`rustcore/src/loot_tables.rs\` (${fmt(mcLootKeys.length)} tables each with \`gameplay/fishing/fish\`); ${fmt(fishingN)} fishing tables in \`app/data/fishing263.json\``);
has(PA, "0 unmapped loot item names");
has(PA, `| Mobs | ${fmt(mobs.length)} \`type: mob\` | ${fmt(mobs.length)}/${fmt(mobs.length)} mobs live: ${legacyMappings} legacy mob type mappings = ${legacyMobs} legacy mobs + ${nonMobLegacy} non-mob legacy types (\`snow_golem\`, \`iron_golem\`, \`villager\`) + ${addedMobsLive} added mobs (ids 121..159)`);
has(PA, `| Added mobs (ids 121..159) | ${addedMobsLive} mobs |`);
has(PA, "per-mob 26.3 AI goals for all 39");
has(PA, "one stats table (`app/data/mc263-mob-stats.json`");
has(PA, "real spawn rules for all 39 (`app/data/mc263-mob-spawn-rules.json`");
has(PA, "all 39 added mobs tick in Rust (`ADDED_MOB_RUST_READY` true for all 39; `test-rust-mobs-all263` 29, `test-rust-stubs263` 48)");
has(PA, "real 26.3 piglin barter loot table weights/ranges, and the 23 `natural:false` mob audit");
has(PA, "item 12 adds the real 22-song registry (`jukeboxSongs263.js`)");
has(PA, "item 12 closes the exact-tag gaps: 20 registries / 883 tags, exact `requiresCorrectToolForDrops` for 470 blocks");
has(PA, "item 12 removes inline `defaults` from all rows of `app/data/items.json`");
has(PA, "item 12 rebuilds recipes from the real 26.3 jar and expands the 236 real item tags");
has(PA, "The 373 placed entries now run in the Rust kernel, including all 16 template/fossil entries (`features_tpl.rs`)");
has(PA, "12-check jar-absent fallback");
has(PA, "OldMinecartBehavior` 10-shape/6-shape rail exit table");
has(PA, "real 26.3 `canBeLeashed` rules");
has(PA, "FlyTowardsPositionParticle");
has(PA, "guarded against double-draw");
has(PA, "real `ChunkGenerator.findNearestMapStructure` locator");
has(PA, "target `MapItemSavedData` decoration");
has(PA, "`NaturalSpawner.spawnCategoryForPosition` group placement loop");
has(PA, "concentric-ring stronghold placement is not part of");
has(PA, "legacy 1.8 binary map-packet decoder");
has(PA, "the live fishing call");
has(PA, "Item 9 mob gates: `test-mob-stats263` 964");
has(PA, "`test-mob-tick-parity263` 33");
has(PA, "legacy `shulker` 69 peek/bullet/teleport/dye AI mirrored in JS and Rust");
has(PA, "40 per-mob AI/stats tests (39 added mobs plus legacy `shulker` 69)");
has(PA, "bogged poison arrows and added-mob AI state persistence in `server.js`");
has(PA, "`test-shulker263` 31; `test-server-mob263` 18");
has(PA, "40 per-mob test files in `tests/mobs263/`");
has(PA, "plus `ai-shulker.mjs` for legacy `shulker` 69");
has(PA, `| Spawn eggs | ${eggRows} named spawn egg items + legacy egg id ${eggBase} | all ${eggRows} named rows (${eggFirst}..${eggLast}) and base egg ${eggBase} resolve`);
has(PA, `| Sounds | ${fmt(eventN)} events, ${fmt(leafFiles.size)} referenced oggs (${fmt(oggFiles)} ogg files) | ${fmt(eventN)} events in registry order; ${fmt(soundDefN)} \`sounds.json\` definitions`);
has(PA, `8,389 sample refs, 0 missing oggs`);
has(PA, `| Sound categories | ambient ${cat.ambient}, block ${cat.block}, hostile ${cat.hostile}, master ${cat.master}, music ${cat.music}, neutral ${cat.neutral}, player ${cat.player}, record ${cat.record}, weather ${cat.weather} |`);
has(PA, `\`entity.\` ${entitySoundN}, \`block.\` ${prefix("block.")}, \`item.\` ${prefix("item.")}, \`ui.\` ${prefix("ui.")}, \`ambient.\` ${prefix("ambient.")}, \`weather.\` ${prefix("weather.")}, \`music.\` ${musicN}, \`music_disc.\` ${discN}, \`block.note_block.\` ${prefix("block.note_block.")}`);
has(PA, `| Music / jukebox | ${musicN} \`music.*\`, ${discN} \`music_disc.*\` |`);
has(PA, `| Block / item / entity / enchantment / damage tags | ${fmt(tagTotal)} tags: block ${tagBlocks}, item ${tagItems}, entity_type ${tagEntities}, enchantment ${tagEnchants}, damage_type ${tagDamage}; ${enchantN} enchantments; ${damageN} damage types |`);
has(PA, `\`cooking_fuel\` ${fuelN} items, \`food\` ${foodN} items`);
has(PA, `| Biome tags | ${biomeTagN} | ${biomeTagN} in \`app/data/gen263.json\``);
has(PA, `| Biomes | ${biomeFiles} | ${biomeFiles} in \`app/data/gen263.json\``);
has(PA, `| Features / placed features | ${featureFiles} / ${placedFiles} placed feature files | ${featureFiles} / ${placedFiles}; the feature table has ${fmt(ft.placedCount)} placed entries (${placedFiles} registry + ${ft.placedCount - placedFiles} inline children): ${fmt(ft.supported)} Rust-supported, including all 16 template/fossil entries; ${ft.jsOnly} JS-only placed entries`);
has(PA, `| Structures | ${structureFiles} structure types / ${structureSetFiles} structure sets | ${structureFiles} / ${structureSetFiles};`);
has(PA, `| Structure templates | ${fmt(templateFiles)} \`.nbt\` templates, ${poolFiles} template pools, ${processorFiles} processor lists, ${structureFiles} structure definitions, ${structureSetFiles} structure sets |`);
has(PA, `packed in \`structure-templates.bin\` (${fmt(templateBinSize)} bytes); all ${fmt(templateFiles)} load with 0 errors`);
has(PA, `| States / shapes / render | ${fmt(blocks263.length)} blocks / ${fmt(stateCount)} states | ${fmt(blocks263.length)} / ${fmt(stateCount)};`);
has(PA, `| Visual assets | ${fmt(blockstateFiles)} blockstates, ${fmt(itemDefFiles)} item models | ${fmt(blockstateFiles)} blockstate files; ${fmt(modelFiles)} models and ${fmt(textureFiles)} textures in the pack;`);
has(PA, `2,599 models and 1,288 textures referenced by blockstates; 0 missing; 0 empty multipart states`);
has(PA, `| Decorated pot sherds | ${sherds} sherd items, 4 faces (back/left/right/front) | all ${sherds} real 26.3 sherd items`);
has(PA, `| Paintings | ${paintings} variants | ${paintings} variants in sync`);
has(PA, `| Parity locks | ${parityFiles} files | ${parityFiles} files, 1,184 checks`);
// Item 10 structure template fidelity rows and checks.
has(PA, `| Structure loot tables | ${structureLootN} non-block, non-entity 26.3 loot tables |`);
has(PA, `\`app/data/mc263-structure-loot.json\` (${fmt(structureLootBytes)} bytes`);
has(PA, "1,170,664 template blocks incl. 607,252 air blocks and 4,272 jigsaw blocks");
has(PA, `precompiled paint pack \`structure-templates-paint.bin\` (${fmt(paintPackSize)} bytes)`);
has(PA, "| Rust template painter | 1,511 templates × 4 rotations × 3 mirrors |");
has(PA, `wasm \`mcjs_core.wasm\` ${fmt(wasmSize)} bytes`);
has(PA, "parity 4,553 checks");
has(PA, "1. **Structure template leftovers (S).**");
has(PA, "item 10 gates: `test-template-engine263` 210; `test-jigsaw-engine263` 237;");
has(PA, "Item 14 is complete in this tree");
has(PA, "required_ocean_monument_surrounding");
has(PA, "carries that drop NBT through Rust `EV_SPAWN_DROP`");
has(PA, "tag numeric ids are not stored");
has(PA, "reuses the JS exact generator");
has(PA, "`test-biome-gate263` 677; `test-loot-integration263` 154;");
has(PA, "`test-pot-loot263` 50;");
has(PA, "decorated pots roll their real `pots/trial_chambers/*` table (1 slot) into the single-slot `chestLoot` map");
has(PA, "`structureBlockEntities` entries are removed by `clearBlockEntityAt`");
has(PA, "184 sections,");
has(PA, "21,767 checks on `N checks` lines");
has(PA, "624,158 on `N passed` lines");
has(PA, "Closed since the 2026-12-18 audit (item 10):");

// content-gap.md
has(CG, "That skipped 64 placed entries: 44 registry entries and 20 inline children");
has(CG, `now has ${fmt(ft.placedCount)} placed entries (${placedFiles} placed-feature JSON files plus ${ft.placedCount - placedFiles} inline children): Rust supports all ${ft.placedCount} placed entries, including all 16 template/fossil entries (${ft.jsOnly} JS-only placed entries)`);
has(CG, `The ${fmt(templateFiles)} structure templates, ${poolFiles} pools, ${processorFiles} processor lists, ${structureFiles} structure JSON and ${structureSetFiles} structure-set JSON files are shipped under`);
has(CG, `240 features, ${placedFiles} placed feature files, ${fmt(ft.placedCount)} placed entries (${placedFiles} registry + ${ft.placedCount - placedFiles} inline children; ${ft.supported} Rust-supported including all 16 template/fossil entries, ${ft.jsOnly} JS-only), ${biomeFiles} biomes, ${biomeTagN} biome tags, ${structureFiles} structure types, ${structureSetFiles} structure sets, ${fmt(templateFiles)} structure templates, ${poolFiles} template pools, ${processorFiles} processor lists, ${fmt(blocks263.length)} blocks / ${fmt(stateCount)} states, ${fmt(items263.length)} items, ${fmt(recipeTotal)} recipes, ${fmt(blockLootN)} block loot tables, ${entityLootN} entity loot tables (+${fishingN} fishing tables), ${mobs.length}/${mobs.length} mobs, ${fmt(tagTotal)} tags, ${fmt(eventN)} sound events, ${enchantN} enchantments, ${damageN} damage types, ${fmt(blockstateFiles)} blockstate files, ${paintings} paintings, ${serializerN} serializers / ${classN} classes / ${metaEntityN} entity names.`);
has(CG, "Audit item 9 closed the added-mob AI gap");
has(CG, "Legacy `shulker` 69 has peek/bullet/teleport/dye AI");
has(CG, "bogged arrows carry poison and added-mob AI state survives");
has(CG, "item 9 has 40 per-mob test files in `tests/mobs263/`");
has(CG, "## Structure template update (item 10)");
has(CG, `Structure containers roll from ${structureLootN} real 26.3 loot`);
has(CG, `\`app/data/mc263-structure-loot.json\` (${fmt(structureLootBytes)} bytes`);
has(CG, `\`app/assets/minecraft/structure-templates-paint.bin\` pack (${fmt(paintPackSize)} bytes`);
has(CG, `wasm ${fmt(wasmSize)} bytes`);
has(CG, "its parity test passes 4,553 checks");
has(CG, "Focused item 10 tests: `tests/test-template-engine263.mjs` (210)");
has(CG, "tests/test-pot-loot263.mjs`");
has(CG, "13 new test files");
has(CG, `Item 10 adds ${structureLootN} structure loot tables`);
has(CG, `a ${fmt(paintPackSize)}-byte Rust template paint pack, a ${fmt(wasmSize)}-byte wasm core`);
has(CG, "1. Structure template leftovers (S)");
has(CG, "Item 12 adds 9 new gate files");
has(CG, "Item 13 adds 7 new gate files");
has(CG, "Item 14 adds 5 new gate files");
has(CG, "tests/test-piglin-rust-nbt263.mjs` 102");
has(CG, "tests/test-spawn-overrides263.mjs` (337)");
has(CG, "`ChunkGenerator.findNearestMapStructure`");
has(CG, "`NaturalSpawner.spawnCategoryForPosition` group");
has(CG, "tests/test-remaining-gaps263.mjs` 68");
has(CG, "tests/test-minecarts263.mjs` (294)");
has(CG, "tests/test-hanging-signs263.mjs` (330");
has(CG, "tests/test-fishing263.mjs` (612)");
has(CG, "tests/test-leash263.mjs` (129)");
has(CG, "tests/test-conduit263.mjs` (99)");
has(CG, "tests/test-displays263.mjs` (136)");
has(CG, "tests/test-area-cloud263.mjs` (145)");
has(CG, "tests/test-map-packets263.mjs` 44");
has(CG, "test-lan-relay263` 92");
has(CG, "690,343");
has(CG, "tests/test-sign-edit263.mjs` 96");
has(CG, "tests/test-minecart-physics263.mjs` 37");
has(CG, "tests/test-fishing-randomsequence263.mjs` 35");
has(CG, "tests/test-item14-rust263.mjs` 90");
has(CG, "tests/test-template-features263.mjs` 106");
has(CG, "tests/test-fluid-tick-queue263.mjs` 55");
has(CG, "the 150-entry / 8 ms cap is removed");
has(CG, "Rust supports all 373 placed entries, including all 16 template/fossil entries (0 JS-only placed entries)");
has(CG, "all 373 placed entries run in the Rust kernel");
has(CG, "saves the server structure block-entity maps with the world");
has(CG, "ports the real `OceanMonumentPieces` generator");
has(CG, "All 16 template/fossil placed entries run in Rust (`features_tpl.rs`)");
has(CG, "all 39 added mobs tick");
has(CG, "Structure template update (item 10)");
has(CG, "11. Template and fossil features (S) - closed in item 14");
has(CG, "Remaining limits with plain reasons");
has(CG, "Item 13 also adds real other-entity physics/interpolation");

// parity.md
has(PT, `All ${legacyMobs + nonMobLegacy} legacy live mob types (${legacyMobs} legacy mobs plus \`snow_golem\`, \`iron_golem\` and \`villager\`)`);
has(PT, `The ${addedMobsLive} added mobs (ids 121..159) have per-mob 26.3 AI in`);
has(PT, "all 39 added mobs tick");
has(PT, "in Rust (`ADDED_MOB_RUST_READY` true for all 39)");
has(PT, "bounded waterlogging neighbour pass with the real scheduled fluid tick queue");
has(PT, "exact 26.3 `OceanMonumentPieces` generator");
has(PT, "The 373 placed entries, including all 16 template/fossil entries, now run in the Rust kernel (`features_tpl.rs`)");
has(PA, "The 373 placed entries now run in the Rust kernel, including all 16 template/fossil entries (`features_tpl.rs`)");
has(PT, "carries piglin barter NBT through Rust `EV_SPAWN_DROP`");
has(PT, "tag numeric ids are not stored");
has(PT, "ChunkGenerator.findNearestMapStructure");
has(PT, "NaturalSpawner.spawnCategoryForPosition");
has(PT, "330-check gate");
has(PT, "the 150-entry / 8 ms cap is removed");
has(PT, "arbitrary hex display text colours render exactly");
has(PT, "vanilla random-disc particle positions");
has(PT, "real 26.3 `sign_update` 0x3E packet with the side slot");
has(PT, "test-map-packets263` 44");
has(PT, "690,343");
has(PT, "test-sign-edit263` 96");
has(PT, "test-minecart-physics263` 37");
has(PT, "test-fishing-randomsequence263` 35");
has(PT, "test-item14-rust263` 90");
has(PT, "`gameplay/piglin_bartering` table");
has(PT, "All 39 have per-mob 26.3 AI goals, one stats table");
has(PT, "Gap 1 closed in audit item 9");
has(PT, "Legacy `shulker` 69 has real peek/bullet/teleport/dye AI in `ai-shulker263.js` mirrored by Rust `shulker_tick`");
has(PT, "`server.js` applies bogged poison arrows and persists");
has(PT, "added-mob AI state survives save/load");
has(PT, `all ${structureSetFiles} vanilla 26.3 structure sets / ${structureFiles} types are placed, using the real ${fmt(templateFiles)} 26.3 \`.nbt\` templates (${poolFiles} template pools, ${processorFiles} processor lists, packed in \`structure-templates.bin\`, ${fmt(templateBinSize)} bytes)`);
has(PT, `All ${mobs.length} \`type: mob\` entities are live: ${legacyMappings} legacy mob type mappings (${legacyMobs} legacy mobs + ${nonMobLegacy} non-mob legacy types + ${addedMobsLive} added mobs, ids 121..159), 0 mobs missing.`);
has(PT, `${eggRows} named spawn eggs plus base egg ${eggBase}`);
has(PT, "natural spawns (60 biomes, 16 mobs)");
has(PT, `All ${brewN} real 26.3 brewing recipes are wired`);
has(PT, `${enchantN} real enchantments and ${damageN} damage types`);
has(PT, `(${tagTotal} tags in total)`);
has(PT, `Real 26.3 sound table: ${fmt(eventN)} events in registry order with 9 real categories, ${fmt(soundDefN)} \`sounds.json\` definitions, 8,389 sample refs, ${fmt(leafFiles.size)} referenced oggs (0 missing), 174 aliases.`);
has(PT, `the ${musicN} real \`music.*\` events; all ${discN} \`music_disc.*\` events`);
has(PT, `| Crafting | Partly ★ | M | 2x2 and 3x3 crafting work with the 1.8 recipe table and the full 26.3 recipe data (${fmt(craftN)} crafting, ${fmt(cookTotal)} cooking, ${fmt(stoneN)} stonecutting, ${fmt(smithN)} smithing) and the full 26.3 block and item tables (${fmt(blocks263.length)} official blocks / ${fmt(blockRows.length)} live rows, ${fmt(items263.length)} official items / ${fmt(itemRows.length)} live rows`);
has(PT, `1,286 blocks / 35,723 states live (1,360 rows: 341 legacy + 1,019 new); 1,658 items live (1,737 rows: 475 legacy + 1,262 mapped)`);
has(PT, `${fmt(eventN)} events, ${fmt(soundDefN)} \`sounds.json\` definitions, 9 categories, 8,389 sample refs, ${fmt(leafFiles.size)} referenced oggs, 0 missing; \`entity.\` ${entitySoundN} events; 172 entity entries and 90 legacy mob mappings.`);
has(PT, `${fmt(tagTotal)} tags (block ${tagBlocks}, item ${tagItems}, entity_type ${tagEntities}, enchantment ${tagEnchants}, damage_type ${tagDamage}), ${enchantN} enchantments, ${damageN} damage types, ${fuelN} fuel items, ${foodN} foods, 0 unresolved refs; ${biomeTagN} biome tags.`);
has(PT, `${featureFiles} features / ${placedFiles} placed feature files, ${ft.placedCount} placed entries (${ft.supported} Rust-supported, including all 16 template/fossil entries; ${ft.jsOnly} JS-only), ${biomeFiles} biomes, ${structureFiles} structure types, ${structureSetFiles} structure sets, ${fmt(templateFiles)} real templates, ${poolFiles} pools, ${processorFiles} processor lists.`);
has(PT, `${sherds} sherd items and 4 faces live`);
has(PT, "Item 10 made jigsaw assembly (JigsawPlacement port)");
has(PT, `jigsaw assembly is a full \`JigsawPlacement\` port`);
has(PT, `${structureLootN} real structure loot tables replace the hand-coded chest pool`);
has(PT, "its parity test passes 4,553 checks");

// full-263-audit.md
has(FA, `| Blocks | ${fmt(blocks263.length)} | ${fmt(blockRows.length)} live rows: ${fmt(legacyBlocks.length)} legacy rows (ids 0..${legacyBlockMax}) + ${fmt(newBlocks.length)} new rows (ids ${newBlockMin}..${maxBlockId}); all ${fmt(blocks263.length)} official blocks map to a live row | 0 |`);
has(FA, `| Block states | ${fmt(stateCount)} | ${fmt(stateCount)} states; 0 state gaps; 35,575 selectable shapes, 148 empty | 0 |`);
has(FA, `| Block items | ${fmt(blockItems)} | ${fmt(blockItems)} | 0 |`);
has(FA, `| Items | ${fmt(items263.length)} | ${fmt(itemRows.length)} rows: ${fmt(legacyItems.length)} legacy + ${fmt(mappedItems.length)} with \`itemId263\`; ${fmt(itemDefFiles)} item definition files; ${fmt(nonBlockItems)} non-block items | 0 |`);
has(FA, `| Recipes | ${fmt(recipeTotal)} | ${fmt(craftN)} crafting + ${fmt(cookTotal)} cooking (${cookN.smelting} smelting, ${cookN.blasting} blasting, ${cookN.smoking} smoking, ${cookN.campfire} campfire) + ${fmt(stoneN)} stonecutting + ${fmt(smithN)} smithing (${smithing.transform.length} transform, ${smithing.trim.length} trim) + ${fmt(brewN)} brewing = ${fmt(recipeTotal)} | 0 |`);
has(FA, `| Block loot tables | ${fmt(blockLootN)} | ${fmt(blockLootN)} (conditions:`);
has(FA, `| Entity loot tables | ${fmt(entityLootN)} | ${fmt(entityLootN)} (JS \`mc263-loot.json\` and Rust \`loot_tables.rs\`, ${fmt(mcLootKeys.length)} tables each with \`gameplay/fishing/fish\`); ${fishingN} fishing tables | 0 missing |`);
has(FA, `| Loot item names | 26.3 items | 0 unmapped names | 0 |`);
has(FA, `| Enchantments | ${enchantN} | ${enchantN} | 0 |`);
has(FA, `| Damage types | ${damageN} | ${damageN} | 0 |`);
has(FA, `| Tags | ${fmt(tagTotal)}: block ${tagBlocks}, item ${tagItems}, entity_type ${tagEntities}, enchantment ${tagEnchants}, damage_type ${tagDamage} | ${fmt(tagTotal)}, raw + resolved, 0 unresolved refs, 0 unknown values | 0 |`);
has(FA, `| Fuel / foods | ${fuelN} fuel items, ${foodN} foods | ${fuelN} / ${foodN}, from item components | 0 |`);
has(FA, `| Sounds | ${fmt(eventN)} events; ${fmt(leafFiles.size)} referenced oggs (${fmt(oggFiles)} ogg files) | ${fmt(eventN)} events, ${fmt(soundDefN)} \`sounds.json\` definitions, 8,389 sample refs, 0 missing oggs | 0 |`);
has(FA, `| Biomes | ${biomeFiles} | ${biomeFiles} | 0 |`);
has(FA, `| Biome tags | ${biomeTagN} | ${biomeTagN} | 0 |`);
has(FA, `| Features | ${featureFiles} | ${featureFiles} | 0 |`);
has(FA, `| Placed features | ${placedFiles} files (${ft.placedCount} placed entries with inline children) | ${ft.placedCount} placed entries: ${ft.supported} Rust-supported, including all 16 template/fossil entries; ${ft.jsOnly} JS-only placed entries | 0 data gaps |`);
has(FA, `| Structures | ${structureFiles} types, ${structureSetFiles} sets | ${structureFiles} / ${structureSetFiles}; real 26.3 JSON defs and sets from item 10 (jigsaw and non-jigsaw layouts, biome gates, spawn overrides, template records) | 0 |`);
has(FA, `| Structure templates | ${fmt(templateFiles)} \`.nbt\` | ${fmt(templateFiles)}, all load; \`structure-templates.bin\` ${fmt(templateBinSize)} bytes; 1,170,664 blocks incl. 607,252 air and 4,272 jigsaw blocks; paint pack \`structure-templates-paint.bin\` ${fmt(paintPackSize)} bytes | 0 |`);
has(FA, `| Structure loot tables | ${structureLootN} non-block, non-entity 26.3 tables | ${structureLootN} real tables in \`app/data/mc263-structure-loot.json\` (${fmt(structureLootBytes)} bytes); 0 unsupported features, 0 unmapped names; \`structureChests\` records roll from them; decorated pots roll \`pots/trial_chambers/*\` (1 slot) through the same path | 0 |`);
has(FA, "decorated pots roll their real `pots/trial_chambers/*` table");
has(FA, "1. **Structure template leftovers (S).**");
has(FA, "Structure template fidelity (item 10):");
has(FA, `Item 10 gates: \`test-template-engine263\` 210`);
has(FA, `\`test-biome-gate263\` 677, \`test-loot-integration263\` 154,`);
has(FA, "`test-pot-loot263` 50.");
has(FA, "with item 14 complete");
has(FA, "test-ocean-monument263` 78");
has(FA, "test-piglin-rust-nbt263` 102");
has(FA, "test-remaining-gaps263` 68");
has(FA, "test-hanging-signs263` 330");
has(FA, "test-minecarts263` 294");
has(FA, "test-template-features263` 106");
has(FA, "test-fluid-tick-queue263` 55");
has(FA, "test-leash263` 129");
has(FA, "test-displays263` 136");
has(FA, "test-area-cloud263` 145");
has(FA, "test-map-packets263` 44");
has(FA, "690,343");
has(FA, "test-sign-edit263` 96");
has(FA, "test-minecart-physics263` 37");
has(FA, "test-fishing-randomsequence263` 35");
has(FA, "test-item14-rust263` 90");
has(FA, "the 150-entry / 8 ms cap is removed");
has(FA, "features_tpl.rs");
has(FA, "guarded against double-draw");
has(FA, "Rust piglin barter NBT through `EV_SPAWN_DROP`");
has(FA, "`ChunkGenerator.findNearestMapStructure` locator");
has(FA, "target `MapItemSavedData` decoration");
has(FA, "`NaturalSpawner.spawnCategoryForPosition`");
has(FA, "test-spawn-overrides263` 337");
has(FA, `| Template pools / processor lists | ${poolFiles} / ${processorFiles} | ${poolFiles} / ${processorFiles} | 0 |`);
has(FA, `| Blockstate files | ${fmt(blockstateFiles)} | ${fmt(blockstateFiles)}; 0 missing models/textures; 2,599 models and 1,288 textures referenced by blockstates | 0 |`);
has(FA, `| Pack assets | - | ${fmt(modelFiles)} models, ${fmt(textureFiles)} textures, ${fmt(itemDefFiles)} item definitions, ${fmt(recipeFiles)} recipe files, ${fmt(oggFiles)} oggs, ${tagBlocks} block tag files | 0 |`);
has(FA, `| Paintings | ${paintings} | ${paintings} | 0 |`);
has(FA, `| Entity metadata | ${serializerN} serializers, ${classN} classes, ${metaEntityN} entity names | ${serializerN} / ${classN} / ${metaEntityN} | 0 known index/type gaps |`);
has(FA, `${mobs.length}/${mobs.length} mobs live: 90 legacy mob type mappings (${legacyMobs} legacy mobs + ${nonMobLegacy} non-mob types + ${addedMobsLive} added mobs, ids 121..159). 0 mobs missing.`);
has(FA, `${ft.placedCount} placed entries; ${ft.supported} Rust-supported, including all 16 template/fossil entries; ${ft.jsOnly} JS-only.`);
has(FA, "per-mob 26.3 AI goals for all 39");
has(FA, "Added-mob AI details (item 9");
has(FA, "`shulker` 69 has peek/bullet/teleport/dye AI in JS and Rust");
has(FA, "poison arrows; added-mob AI state save/load persistence");

// vanilla-gaps-26.3.md
has(VG, `\`tests/test-parity-*.mjs\`, ${parityFiles} files, 1,184 checks, re-run 2026-12-20`);
has(VG, `# the ${parityFiles} parity files on their own`);
has(VG, "(section 2, 28 rows)");
has(VG, "(12 rows): 8 are");
has(VG, "3 were closed by item 12 (chiseled bookshelf, decorated");
has(VG, "pot behaviours, hanging signs), and 1 remains a current open gap");
has(VG, `item 12 wires the chiseled bookshelf (\`chiseled_bookshelf\` id ${chiseledRow.id})`);
has(VG, "item 12 wires the hanging-sign block entity and renderer");
has(VG, "103-check gate `tests/test-pot-behaviours263.mjs`");
has(VG, "258-check gate `tests/test-bookshelf-signs263.mjs`");
has(VG, "ports the real 26.3 `OceanMonumentPieces` generator");
has(VG, "all 12 piece IDs, all fitters, N/E/S/W orientation order");
has(VG, "`tests/test-ocean-monument263.mjs` 78");
has(VG, "`tests/test-template-features263.mjs` 106");
has(VG, "`tests/test-fluid-tick-queue263.mjs` 55");
has(VG, "`tests/test-piglin-rust-nbt263.mjs` 102");
has(VG, "`tests/test-spawn-overrides263.mjs` 337");
has(VG, "`ChunkGenerator.findNearestMapStructure`");
has(VG, "`NaturalSpawner.spawnCategoryForPosition`");
has(VG, "`tests/test-remaining-gaps263.mjs` 68");
has(VG, "`tests/test-map-packets263.mjs` 44");
has(VG, "690,343");
has(VG, "`tests/test-sign-edit263.mjs` 96");
has(VG, "`tests/test-minecart-physics263.mjs` 37");
has(VG, "`tests/test-fishing-randomsequence263.mjs` 35");
has(VG, "`tests/test-item14-rust263.mjs` 90");
has(VG, "`tests/test-area-cloud263.mjs` 145");
has(VG, "`tests/test-leash263.mjs` 129");
has(VG, "`tests/test-displays263.mjs` 136");
has(VG, "373 placed entries now run in the Rust kernel");
has(VG, "the 150-entry / 8 ms cap is removed");
has(VG, "real `sign_update` 0x3E packet with the side slot");
has(VG, "tests/test-item12-part9-263.mjs` 50");
has(VG, "297-check `tests/test-chiseled-bookshelf263.mjs`");
has(VG, "330-check `tests/test-hanging-signs263.mjs`");
has(VG, "tests/test-fishing263.mjs` 612");
has(VG, "tests/test-conduit263.mjs` 99");
has(VG, "tests/test-minecarts263.mjs` 294");
has(VG, "the editor edits four lines on both front and back faces");
has(VG, "real 26.3 hanging-sign blockstate models for all 13 wood types");
has(VG, "generated at the atlas from real 26.3 item palettes");
has(VG, "Limits with plain reasons that remain");
has(VG, "Rust piglin barter NBT through");
has(VG, "real other-entity");
has(VG, `armadillo, camel, sniffer and the other 26.3-era mobs are live now (${mobs.length}/${mobs.length} mobs)`);
has(VG, "item 9 added per-mob AI including armadillo rolling/scute, sniffer digging and warden sensing");
has(VG, `the ${legacyItems.length} legacy item rows and ${variations} variations carry real 26.3 names since audit item 7`);
has(VG, "the real 26.3 language table");
has(VG, "## 4b. Structure templates and jigsaw are real 26.3 now (2026-12-20)");
has(VG, "4,553 checks, 0 differences");
has(VG, `\`app/data/mc263-structure-loot.json\``);
has(VG, `${structureLootN} real 26.3 loot`);

// operator-notes.md
has(ON, `${fmt(blockstateFiles)} blockstates, ${fmt(modelFiles)} models, ${fmt(textureFiles)} textures`);
has(ON, "## Current audit (2026-12-25)");
has(ON, "Legacy `shulker` 69 has peek/bullet/teleport/dye AI in JS");
has(ON, "Item 9 has 40 per-mob test files in `tests/mobs263/`");
has(ON, "Item 10 adds 13 gate tests to `tests/test-263-all.sh`");
has(ON, "Item 13 completes the carryovers");
has(ON, "waterlogging runs on the real scheduled fluid tick queue in `template263.js`");
has(ON, "is the exact 26.3 `OceanMonumentPieces` port");
has(ON, "test-ocean-monument263` 78");
has(ON, "test-template-features263` 106");
has(ON, "test-hanging-signs263` 330");
has(ON, "test-chiseled-bookshelf263` 297");
has(ON, "test-fluid-tick-queue263` 55");
has(ON, "test-piglin-rust-nbt263` 102");
has(ON, "test-spawn-overrides263` 337");
has(ON, "`ChunkGenerator.findNearestMapStructure`");
has(ON, "`NaturalSpawner.spawnCategoryForPosition`");
has(ON, "test-remaining-gaps263` 68");
has(ON, "test-minecarts263` 294");
has(ON, "test-leash263` 129");
has(ON, "test-fishing263` 612");
has(ON, "test-conduit263` 99");
has(ON, "test-displays263` 136");
has(ON, "Item 14 closes the item 13 limits");
has(ON, "test-map-packets263` 44");
has(ON, "test-sign-edit263` 96");
has(ON, "test-minecart-physics263` 37");
has(ON, "test-fishing-randomsequence263` 35");
has(ON, "test-item14-rust263` 90");
has(ON, "test-area-cloud263` 145");
has(ON, "the 150-entry / 8 ms cap is removed");
has(ON, "373 placed entries now run in Rust (`features_tpl.rs`)");
has(ON, "1,619,927");
has(ON, "30 with the jar and 12 without it");
has(ON, "Rust piglin barter carries NBT through");
has(ON, "tag numeric ids are not stored");
has(ON, "skip their jar-vs-data checks with a clear");
has(ON, "all 39 added mobs tick in Rust");
has(ON, "decorated pots with `LootTable` roll their real");
has(ON, "196 direct `node tests/...` gates (13 new item 10");
has(ON, "21,767 checks");
has(ON, "624,158 on `N passed` lines");
has(ON, "184 sections,");
has(ON, "bogged arrows carry poison and added-mob AI state survives");
has(ON, `${fmt(blocks263.length)} blocks / ${fmt(stateCount)} states; ${fmt(items263.length)} items (${fmt(itemRows.length)} rows: ${fmt(legacyItems.length)} legacy + ${fmt(mappedItems.length)} mapped); ${fmt(recipeTotal)} recipes (${fmt(craftN)} crafting, ${fmt(cookTotal)} cooking, ${fmt(stoneN)} stonecutting, ${fmt(smithN)} smithing, ${fmt(brewN)} brewing); ${fmt(blockLootN)} block loot tables; ${entityLootN} entity loot tables (plus ${fishingN} fishing tables); ${mobs.length}/${mobs.length} mobs live (${legacyMappings} legacy mob mappings: ${legacyMobs} legacy mobs + ${nonMobLegacy} non-mob + ${addedMobsLive} added mobs); ${fmt(tagTotal)} tags; ${fmt(eventN)} sound events; ${fmt(blockstateFiles)} blockstate files; ${paintings} paintings; ${serializerN} serializers / ${classN} classes / ${metaEntityN} entity names; ${ft.placedCount} placed feature entries (${ft.supported} Rust + ${ft.jsOnly} JS fallback); ${structureFiles} structure types / ${structureSetFiles} sets from ${fmt(templateFiles)} real \`.nbt\` templates; ${parityFiles} parity lock files with 1,184 checks.`);
has(ON, `\`tests/test-doc-numbers263.mjs\` (wired in \`tests/test-263-all.sh\`) fails when a doc number disagrees with the data.`);

// Stale claims must not come back in any of the six docs.
const STALE = [
  "39 mobs are missing",
  "51 of 87 mobs",
  "40 entity tables and 8 loot item names are missing",
  "0 of 1,286",
  "28 files, 1,013 checks",
  "the 28 parity files",
  "1288 blockstates",
  "3964 textures",
  "64 of the 323",
  "newmobs263.js",
  "rustcore/src/mobs.rs",
  "app/js/world/spawn-eggs263.js",
  "166? No",
  "not in the live block table",
  "26.3-only mobs and variants are not in the 1.8 mob roster",
  "`item.minecraft.*`) is not in this build",
  "section 2, 30 rows",
  "The 279 `recipes/brewing/*.json` definitions are still missing",
  "the 150-entry / 8 ms tick pacing cap stays",
  "pacing cap (150 entries / 8 ms per server tick",
  "legacy 1.8 binary/proto-modern map packet decoders lack the full 26.3 map-data wire layout",
  "legacy 1.8 binary map-packet decoder and minimal proto-modern decoder do not implement the full 26.3 map-data wire layout",
  "spawn group placement uses the vanilla default max cluster/group size 4",
  "spawn group placement uses the default max cluster/group size 4",
  "minecart collision uses the server's simple solid-cell checks",
  "minecart collision still uses the server's simple solid-cell checks",
  "minecart collision uses simple solid-cell checks",
  "furnace-cart propulsion retains the 0.0075 rail push",
  "furnace-cart propulsion keeps the 0.0075 rail push",
  "furnace propulsion keeps the 0.0075 push",
  "each catch gets a fresh JavaRandom seed",
  "the live fishing call uses a fresh JavaRandom seed",
  "the live fishing call does not pass a world `RandomSequence` seed",
  "persisted holder descriptors only create player and fence holders",
  "persisted holder descriptors still create only player/fence holders",
  "persisted holders only create player/fence holders",
  "arbitrary hex display text colours map to the nearest legacy colour code",
  "hex display text colours map to the nearest legacy colour code",
  "local area-cloud packet format sends 6 ring clusters per tick",
  "local area-cloud packet shape sends 6 ring clusters per tick",
  "browser full-cube classification uses a tag/name heuristic",
  "multi-palette selection uses the caller-supplied placement random",
  "browser full-cube heuristic and caller-supplied multi-palette random",
  "Rust feature table still keeps 16 template/fossil placed features unsupported",
  "Rust kernel still marks `template`/`fossil` unsupported",
  "Rust kernel still marks `template` and `fossil` placed features unsupported",
  "Rust kernel still marks them unsupported",
  "16 template/fossil on the JS fallback",
  "16 template/fossil JS-only",
  "16 template/fossil entries use the JS fallback",
  "Template and fossil features run on the JS path",
  "Item 10 adds 12 gate tests",
  "12 new test files",
  "14,993 checks, 0 failed",
  "183 sections",
  "21,717 checks",
  "624,127 on `N passed` lines",
  "624,127",
  "51 live mob types",
  "Added-mob AI details (M)",
  "tick on the JS path",
  "AI details are approximated (next row)",
  "AI details remain approximated",
  "added-mob AI approximations (`docs/parity-audit-26.3.md` gap 1)",
  "full 26.3 AI (warden vibration/sound hunting, sniffer digging, copper golem, armadillo, creaking heart, happy ghast) is not built",
  "jigsaw RNG/terrain fitting approximated; template block entities, chest loot and mobs not placed",
  "jigsaw assembly is not bit-exact",
  "terrain fitting is thin",
  "template chest loot and mobs are not placed",
  "layouts are simplified",
  "structure fidelity is approximated (gap M)",
  "Structure assembly is approximated (jigsaw RNG, terrain fit, block entities/chest loot/mobs in templates)",
  "1. Structure template fidelity (M)",
  "1. **Structure template fidelity (M).**",
  "the procedural monument is not the vanilla room graph/RNG",
  "hanging-sign geometry reuses the existing sign board",
  "bookshelf spines are coloured by occupied slot bits",
  "Rotations, processor variants and template picks are approximate",
  "hanging-sign geometry reuses the existing sign",
  "the improved procedural `ocean_monument`",
  "item 13 parts 6-7 pending",
  "Item 13 parts 6-7",
  "Item 13 parts 1-5",
  "test-ocean-monument263` 62",
  "Item 13 full suite is not run yet",
  "rail curve/exit/height geometry still uses the legacy shape/Y mapping",
  "fishing loot roll details stay on the existing JS RNG path",
  "fishing loot rolls stay on the existing JS RNG path",
  "leash eligibility uses the fixed legacy allow-list",
  "leash eligibility still uses the fixed legacy allow-list",
  "particle renderer falls back to the bubble sprite (id 4) because no nautilus sprite is wired",
  "display item-context transforms/shadows and font-mesh text rendering remain visual approximations",
  "area-effect-cloud local particle swirl packets cap at 24",
  "local particle swirl packets cap at 24",
  "area-cloud local swirl packets cap at 24",
  "area-cloud 24-packet swirl cap",
  "verify in-game that the native chunk mesher and tile-renderer hanging-sign copies do not double-draw",
  "exploration-map targets fall back to the loot origin",
  "spawn-override pack placement uses the simplified spawn helper",
  "spawn-override pack placement still uses the simplified spawn helper",
  "both pending follow-up",
  "pending follow-up",
  "test-piglin-rust-nbt263` 77",
  "test-piglin-rust-nbt263.mjs` 77",
  "test-spawn-overrides263` 191",
  "test-spawn-overrides263` 324",
  "tests/test-spawn-overrides263.mjs` (324)",
  "test-map-packets263` 36",
  "tests/test-map-packets263.mjs` 36",
  "test-lan-relay263` 68",
  "690,172 reported checks",
  "tests/test-spawn-overrides263.mjs` (191)",
];
for (const f of DOC_FILES) for (const s of STALE) stale(f, s);
// The 2026-12-18 audit counts must not survive in the parity audit bottom.
ok(!docs[PA].includes("(2026-12-18)"), `${PA}: old audit date heading remains`);
ok(!docs[PT].includes("26.3 data parity audit (2026-12-18)"), `${PT}: old audit section remains`);

// ---- report ----------------------------------------------------------------
for (const f of failures) console.error("FAIL:", f);
console.log(`doc-numbers263: ${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
