// Enrich the frozen legacy block rows (ids 0..342) with official 26.3
// display names, SoundType events and tool/harvest metadata.
//
// The legacy rows keep their 1.8 numeric ids and their 1.8 `name` so old
// saves, legacy id mapping and the 1.8 code paths stay unchanged. This tool
// only adds/updates presentation and break-behaviour fields, using the same
// 26.3 rules as tools/build-live-blocks263.mjs:
//   * displayName and variation display names from the official 26.3 lang
//     file for the 26.3 block that each meta maps to (blocktable263.js);
//   * sound (step/break/place events, volume, pitch);
//   * tool, harvestLevel, harvestTools, harvestToolNames, requiresTool from
//     the official mineable / needs_*_tool / shears / sword block tags.
//
// Sources already in the repo:
//   app/data/blocks.json, mc263-blocks.json, items.json
//   app/js/lib/blocktable263.js
//   app/assets/minecraft/lang/en_us.json.gz
//   tests/fixtures/263-data/data/minecraft/tags/block
//
// Run: node tools/enrich-legacy-blocks263.mjs
// Optional: --in <file> --out <file> to validate on a copy without touching
// app/data/blocks.json.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { blockStateFor } from '../app/js/lib/blocktable263.js';
import { initBlocks263, stateWith263 } from '../app/js/world/blocks263.js';
import { initRender263, lightOpacity263 } from '../app/js/world/render263.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const TAG_DIR = path.join(ROOT, 'tests/fixtures/263-data/data/minecraft/tags/block');
const LANG_FILE = path.join(ROOT, 'app/assets/minecraft/lang/en_us.json.gz');
const argVal = (flag) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
};
const inArg = argVal('--in');
const outArg = argVal('--out');
const inFile = inArg ? path.resolve(ROOT, inArg) : path.join(ROOT, 'app/data/blocks.json');
const outFile = outArg ? path.resolve(ROOT, outArg) : path.join(ROOT, 'app/data/blocks.json');

const liveRows = JSON.parse(fs.readFileSync(inFile, 'utf8'));
const blocks263File = readJson('app/data/mc263-blocks.json');
const blocks263 = blocks263File.blocks;
const block263ByName = new Map(blocks263.map((b) => [b.name, b]));
const legacyItems = readJson('app/data/items.json');
// Real 26.3 per-state light opacity: mc263-render.json values row [1] is
// BlockState.getLightBlock (0..15), the same field the new block rows use
// (tools/build-live-blocks263.mjs renderOpacity).
initBlocks263(blocks263File);
initRender263(readJson('app/data/mc263-render.json'));
const lang = JSON.parse(zlib.gunzipSync(fs.readFileSync(LANG_FILE)).toString('utf8'));

const bare = (s) => String(s || '').replace(/^minecraft:/, '');
const title = (s) => String(s || '').split('_').map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(' ');

// ---- official block tags (recursive) --------------------------------------
const tagCache = new Map();
function tagValues(name, seen = new Set()) {
  const key = bare(name);
  if (tagCache.has(key)) return tagCache.get(key);
  if (seen.has(key)) return new Set();
  seen.add(key);
  const file = path.join(TAG_DIR, key + '.json');
  const out = new Set();
  if (fs.existsSync(file)) {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const raw of j.values || []) {
      const v = typeof raw === 'string' ? raw : raw && raw.id;
      if (!v) continue;
      if (v.startsWith('#')) for (const n of tagValues(v.slice(1), seen)) out.add(n);
      else out.add(bare(v));
    }
  }
  seen.delete(key);
  tagCache.set(key, out);
  return out;
}

const tags = {
  pickaxe: tagValues('mineable/pickaxe'),
  axe: tagValues('mineable/axe'),
  shovel: tagValues('mineable/shovel'),
  hoe: tagValues('mineable/hoe'),
  shears: new Set([
    ...tagValues('shears_extreme_breaking_speed'),
    ...tagValues('shears_major_breaking_speed'),
    ...tagValues('shears_minor_breaking_speed'),
  ]),
  sword: new Set([...tagValues('sword_efficient'), ...tagValues('sword_instantly_mines')]),
  needsStone: tagValues('needs_stone_tool'),
  needsIron: tagValues('needs_iron_tool'),
  needsDiamond: tagValues('needs_diamond_tool'),
  leaves: tagValues('leaves'),
  planks: tagValues('planks'),
  logs: new Set([...tagValues('logs'), ...tagValues('logs_that_burn')]),
  wool: new Set([...tagValues('wool'), ...tagValues('wool_slabs'), ...tagValues('wool_stairs'), ...tagValues('wool_carpets')]),
  flowers: tagValues('flowers'),
  saplings: tagValues('saplings'),
  crops: tagValues('crops'),
  coralPlants: tagValues('coral_plants'),
  wooden: new Set([
    ...tagValues('planks'), ...tagValues('logs'), ...tagValues('wooden_fences'), ...tagValues('wooden_slabs'),
    ...tagValues('wooden_stairs'), ...tagValues('wooden_doors'), ...tagValues('wooden_trapdoors'),
    ...tagValues('wooden_buttons'), ...tagValues('wooden_pressure_plates'), ...tagValues('all_signs'),
    ...tagValues('hanging_signs'), ...tagValues('fence_gates'),
  ]),
};

// ---- tool metadata (same rules as build-live-blocks263.mjs) ---------------
// Frozen "needs the correct tool for drops" set for the frozen legacy ids,
// checked against 26.3 Blocks.java requiresCorrectToolForDrops() plus the
// needs_*_tool tags. Blocks that are only in a mineable/* tag (planks, dirt,
// pressure plates, doors, brewing stands, ender chests, shulker boxes,
// conduits) do NOT require a tool. Kept as data so re-running this tool stays
// idempotent. Snow layers/blocks require a shovel; dead coral plants, fans
// and wall fans require a pickaxe; cobweb requires a sword or shears.
const LEGACY_REQUIRES_TOOL_IDS = new Set([
  1, 4, 14, 15, 16, 21, 22, 23, 24, 30, 41, 42, 43, 44, 45, 48, 49, 52, 56, 57,
  61, 62, 67, 73, 74, 78, 80, 87, 98, 101, 108, 109, 112, 113, 114,
  116, 118, 121, 128, 129, 133, 139, 145, 152, 153, 154,
  155, 156, 158, 159, 167, 168, 172, 173, 179, 180, 181, 182, 198, 202, 203,
  204, 205, 206, 207, 213, 215, 216, 218, 220, 221, 222, 223, 224, 225,
  226, 227, 228, 229, 230, 231, 232, 233, 234, 235, 263, 264, 265, 266, 267,
  273, 274, 275, 276, 277, 280, 281, 282, 283,
  284, 285, 286, 314, 315, 316, 317, 318, 319, 320, 321, 322, 323, 324, 325,
  326, 327, 328, 329, 330,
  331, 332, 333, 334, 335, 336, 337, 340, 341,
]);
const TIER = { wooden: 0, golden: 0, copper: 1, stone: 1, iron: 2, diamond: 3, netherite: 4 };
function toolDefs() {
  const map = new Map();
  for (const it of legacyItems) {
    if (!it || !it.name) continue;
    if (it.name === 'shears') { map.set('shears', { id: it.id, tier: 0, kind: 'shears' }); continue; }
    const m = /^(wooden|golden|copper|stone|iron|diamond|netherite)_(pickaxe|axe|shovel|hoe|sword)$/.exec(it.name);
    if (m) map.set(it.name, { id: it.id, tier: TIER[m[1]], kind: m[2] });
  }
  return map;
}
const TOOLS = toolDefs();

function toolInfo(name) {
  // 26.3 tool rules give cobweb correct_for_drops for every sword and for
  // shears (mineable/sword_efficient does not list cobweb itself).
  if (name === 'cobweb') {
    const harvestTools = {};
    const harvestToolNames = new Set();
    for (const [n, t] of TOOLS) {
      if (t.kind !== 'sword' && t.kind !== 'shears') continue;
      harvestTools[String(t.id)] = true;
      harvestToolNames.add(n);
    }
    return { tool: 'sword', harvestLevel: 0, harvestTools, harvestToolNames: [...harvestToolNames].sort() };
  }
  let primary = 'none';
  let harvestLevel = -1;
  if (tags.pickaxe.has(name)) primary = 'pickaxe';
  else if (tags.axe.has(name)) primary = 'axe';
  else if (tags.shovel.has(name)) primary = 'shovel';
  else if (tags.hoe.has(name)) primary = 'hoe';
  if (primary === 'none' && tags.shears.has(name)) primary = 'shears';
  if (primary === 'none' && tags.sword.has(name)) primary = 'sword';

  if (tags.needsDiamond.has(name)) harvestLevel = 3;
  else if (tags.needsIron.has(name)) harvestLevel = 2;
  else if (tags.needsStone.has(name)) harvestLevel = 1;
  else if (primary !== 'none') harvestLevel = 0;

  const harvestTools = {};
  const harvestToolNames = new Set();
  if (primary !== 'none' && primary !== 'shears' && primary !== 'sword') {
    const need = Math.max(0, harvestLevel);
    for (const [n, t] of TOOLS) {
      if (t.kind !== primary || t.tier < need) continue;
      harvestTools[String(t.id)] = true;
      harvestToolNames.add(n);
    }
    for (const tier of Object.keys(TIER)) {
      if (TIER[tier] >= need) harvestToolNames.add(tier + '_' + primary);
    }
  }
  return { tool: primary, harvestLevel, harvestTools, harvestToolNames: [...harvestToolNames].sort() };
}

// ---- sound metadata (same rules as build-live-blocks263.mjs) --------------
function materialFor(name) {
  if (tags.leaves.has(name) || /leaves$/.test(name)) return 'leaves';
  if (tags.wool.has(name) || /(_wool|_carpet)$/.test(name)) return 'wool';
  if (tags.flowers.has(name) || tags.saplings.has(name) || tags.crops.has(name) ||
      tags.coralPlants.has(name) || /(sapling|flower|tulip|orchid|allium|daisy|rose|peony|lilac|sunflower|mushroom|fern|grass|bush|shrub|vine|coral_fan|coral$|kelp|seagrass|wart|crop|wheat|carrot|potato|beetroot|berry|azalea|propagule|root|stem|bud|cluster|lichen|moss|hanging_roots|spore_blossom|torchflower|pitcher|pink_petals|wildflowers|leaf_litter|bamboo_sapling|sugar_cane|reeds|dripleaf|cactus|dead_bush)/.test(name) && !/_(log|wood|planks|stairs|slab|fence|gate|door|trapdoor|sign|button|plate)$/.test(name)) return 'plant';
  if (/^(dirt|grass_block|coarse_dirt|podzol|mycelium|rooted_dirt|mud|clay|sand|red_sand|gravel|suspicious_sand|suspicious_gravel|soul_sand|soul_soil|farmland|muddy_mangrove_roots)$/.test(name)) return 'dirt';
  if (/glass|ice|sea_lantern|beacon|glowstone|redstone_lamp/.test(name)) return 'glass';
  if (tags.wooden.has(name) || /(planks|log|wood|bamboo_block|mosaic|crafting_table|chest|barrel|bookshelf|lectern|composter|loom|cartography_table|fletching_table|smithing_table|grindstone|note_block|jukebox|sign|door|trapdoor|fence|gate|stairs|slab|button|pressure_plate)$/.test(name)) return 'wood';
  return 'rock';
}

function soundFor(name, material) {
  let type = 'stone';
  let pitch = 1;
  if (name === 'slime_block') type = 'slime';
  else if (name === 'honey_block') type = 'honey';
  else if (/amethyst/.test(name)) type = 'amethyst';
  else if (/sculk/.test(name)) type = 'sculk';
  else if (/deepslate/.test(name)) type = 'deepslate';
  else if (/tuff/.test(name)) type = 'tuff';
  else if (/copper/.test(name)) type = 'copper';
  else if (/coral/.test(name)) type = 'coral';
  else if (/bamboo_wood|bamboo_mosaic|bamboo_block|bamboo_planks|bamboo_slab|bamboo_stairs|bamboo_fence|bamboo_gate|bamboo_door|bamboo_trapdoor|bamboo_sign|bamboo_button|bamboo_plate/.test(name)) type = 'bamboo_wood';
  else if (/^bamboo$/.test(name)) type = 'bamboo';
  else if (/crimson|warped|nether_wood/.test(name)) type = 'nether_wood';
  else if (/iron_bars|iron_door|iron_trapdoor|iron_block|gold_block|diamond_block|emerald_block|anvil|chain|lantern|bell|hopper|cauldron|piston|conduit|heavy_core|netherite|raw_iron_block|raw_gold_block|raw_copper_block/.test(name) && !/ore$/.test(name)) { type = 'metal'; pitch = 1.5; }
  else if (/glass|ice|sea_lantern|beacon|glowstone|redstone_lamp|froglight/.test(name)) type = 'glass';
  else if (/wool|carpet|bed$/.test(name)) type = 'cloth';
  else if (/^sand$|red_sand$|suspicious_sand|concrete_powder|soul_sand/.test(name)) type = 'sand';
  else if (/snow/.test(name)) type = 'snow';
  else if (/gravel|clay|suspicious_gravel/.test(name)) type = 'gravel';
  else if (/dirt|podzol|mycelium|farmland|rooted_dirt|mud$|mangrove_roots/.test(name)) type = 'gravel';
  else if (/grass_block|leaves|sapling|flower|tulip|orchid|allium|daisy|rose|peony|lilac|sunflower|mushroom|fern|bush|shrub|vine|coral_fan|kelp|seagrass|wart|crop|wheat|carrot|potato|beetroot|berry|azalea|propagule|root|stem|bud|cluster|lichen|moss|hanging_roots|spore_blossom|torchflower|pitcher|pink_petals|wildflowers|leaf_litter|sugar_cane|reeds|dripleaf|cactus|dead_bush|cocoa|nether_wart|tripwire|redstone_wire/.test(name)) type = 'grass';
  else if (tags.wooden.has(name) || material === 'wood') type = 'wood';
  else if (material === 'plant' || material === 'leaves') type = 'grass';
  else if (material === 'dirt') type = 'gravel';
  else if (material === 'wool') type = 'cloth';
  else if (material === 'glass') type = 'glass';

  const map = {
    stone: ['block.stone.step', 'block.stone.break', 'block.stone.place', 1, 1],
    wood: ['block.wood.step', 'block.wood.break', 'block.wood.place', 1, 1],
    gravel: ['block.gravel.step', 'block.gravel.break', 'block.gravel.place', 1, 1],
    grass: ['block.grass.step', 'block.grass.break', 'block.grass.place', 1, 1],
    metal: ['block.stone.step', 'block.metal.break', 'block.metal.place', 1, 1.5],
    glass: ['block.stone.step', 'block.glass.break', 'block.glass.place', 1, 1],
    cloth: ['block.wool.step', 'block.wool.break', 'block.wool.place', 1, 1],
    sand: ['block.sand.step', 'block.sand.break', 'block.sand.place', 1, 1],
    snow: ['block.snow.step', 'block.snow.break', 'block.snow.place', 1, 1],
    slime: ['block.slime_block.step', 'block.slime_block.break', 'block.slime_block.place', 1, 1],
    honey: ['block.honey_block.step', 'block.honey_block.break', 'block.honey_block.place', 1, 1],
    copper: ['block.copper.step', 'block.copper.break', 'block.copper.place', 1, 1],
    deepslate: ['block.deepslate.step', 'block.deepslate.break', 'block.deepslate.place', 1, 1],
    tuff: ['block.tuff.step', 'block.tuff.break', 'block.tuff.place', 1, 1],
    coral: ['block.coral_block.step', 'block.coral_block.break', 'block.coral_block.place', 1, 1],
    bamboo: ['block.bamboo.step', 'block.bamboo.break', 'block.bamboo.place', 1, 1],
    bamboo_wood: ['block.bamboo_wood.step', 'block.bamboo_wood.break', 'block.bamboo_wood.place', 1, 1],
    nether_wood: ['block.nether_wood.step', 'block.nether_wood.break', 'block.nether_wood.place', 1, 1],
    sculk: ['block.sculk.step', 'block.sculk.break', 'block.sculk.place', 1, 1],
    amethyst: ['block.amethyst_block.step', 'block.amethyst_block.break', 'block.amethyst_block.place', 1, 1],
  };
  const s = map[type] || map.stone;
  return { type, step: s[0], break: s[1], place: s[2], volume: s[3], pitch: pitch * s[4] };
}

// ---- display names ---------------------------------------------------------
function displayNameOf(name, fallback) {
  return lang['block.minecraft.' + name] || fallback || title(name);
}

function name263For(id, meta) {
  const s = blockStateFor(id, meta);
  return s ? bare(s.name) : null;
}

// Real 26.3 lightBlock for a legacy cell: map the cell to its 26.3 block state
// (name + properties from blocktable263) and read the state's render row.
function opacityFor(id, meta) {
  const s = blockStateFor(id, meta);
  if (!s) return null;
  try {
    const state = stateWith263(bare(s.name), s.properties || {});
    const v = lightOpacity263(state);
    return typeof v === 'number' ? v : null;
  } catch { return null; }
}

// Existing appended 26.3 rows are the reference for the exact sound/display
// fields the live table already uses for a 26.3 block name.
const rowBy263 = new Map();
for (const r of liveRows) if (r && r.name263) rowBy263.set(r.name263, r);

let changed = 0;
for (const row of liveRows) {
  if (!row || row.name263 !== undefined || !(row.id >= 0 && row.id <= 342)) continue;
  const n263 = name263For(row.id, 0);
  if (!n263 || !block263ByName.has(n263)) continue;
  const old = JSON.stringify({ d: row.displayName, v: row.variations, s: row.sound, t: row.tool, l: row.harvestLevel, ht: row.harvestTools, hn: row.harvestToolNames, r: row.requiresTool, o: row.opacity, om: row.opacityMeta });
  const ref = rowBy263.get(n263);
  const mat = materialFor(n263);
  row.displayName = displayNameOf(n263, block263ByName.get(n263).displayName);
  if (Array.isArray(row.variations)) {
    for (const v of row.variations) {
      const m = v.metadata | 0;
      const vn = name263For(row.id, m) || n263;
      const vref = rowBy263.get(vn);
      v.displayName = displayNameOf(vn, vref && vref.displayName);
    }
  }
  const info = toolInfo(n263);
  row.tool = info.tool;
  row.harvestLevel = info.harvestLevel;
  row.harvestToolNames = info.harvestToolNames;
  // Use only tools that match the 26.3 target's tool class and required tier.
  // items.json holds both the legacy 1.8 tool ids and the 26.3 tool rows, so
  // info.harvestTools already keeps the old ids where they are valid; old ids
  // of the wrong kind or below the required tier are dropped (cobweb swords,
  // low-tier pickaxes on ancient debris).
  const tools = info.harvestTools || {};
  const hasTools = Object.keys(tools).length > 0;
  if (hasTools) row.harvestTools = { ...tools };
  else delete row.harvestTools;
  // A block requires a tool only when the 26.3 target has a matching harvest
  // tool class/tier and the frozen 1.8 set (or a needs_*_tool tag) asks for it.
  row.requiresTool = hasTools && (LEGACY_REQUIRES_TOOL_IDS.has(row.id) || info.harvestLevel > 0);
  row.sound = ref && ref.sound ? { ...ref.sound } : soundFor(n263, mat);
  // Real 26.3 light opacity. Row `opacity` is the meta-0 mapped state's
  // lightBlock (same rule as new rows: their default state). A row whose
  // mapped meta variants have another lightBlock keeps them in opacityMeta
  // (16 entries, indexed by the legacy meta) so lighting can use them.
  const ops = new Array(16).fill(null);
  for (let m = 0; m < 16; m++) ops[m] = opacityFor(row.id, m);
  const op0 = ops[0];
  if (op0 !== null) {
    row.opacity = op0;
    if (ops.some((v) => v !== null && v !== op0)) row.opacityMeta = ops.map((v) => (v === null ? op0 : v));
    else delete row.opacityMeta;
  }
  const now = JSON.stringify({ d: row.displayName, v: row.variations, s: row.sound, t: row.tool, l: row.harvestLevel, ht: row.harvestTools, hn: row.harvestToolNames, r: row.requiresTool, o: row.opacity, om: row.opacityMeta });
  if (old !== now) changed++;
}

fs.writeFileSync(outFile, JSON.stringify(liveRows));
const legacy = liveRows.filter((r) => r.id <= 342 && r.name263 === undefined);
console.log(JSON.stringify({
  legacyRows: legacy.length,
  changed,
  rowsWithSound: legacy.filter((r) => r.sound).length,
  rowsWithTool: legacy.filter((r) => r.tool).length,
  rowsRequiringTool: legacy.filter((r) => r.requiresTool).length,
  rowsWithHarvestTools: legacy.filter((r) => r.harvestTools).length,
  rowsWithOpacity: legacy.filter((r) => typeof r.opacity === 'number').length,
  rowsWithOpacityMeta: legacy.filter((r) => Array.isArray(r.opacityMeta)).length,
  opacityHistogram: legacy.reduce((h, r) => { const k = String(r.opacity); h[k] = (h[k] || 0) + 1; return h; }, {}),
  sample: [legacy.find((r) => r.name === 'planks'), legacy.find((r) => r.name === 'tallgrass'), legacy.find((r) => r.name === 'log'), legacy.find((r) => r.name === 'water'), legacy.find((r) => r.name === 'snow_layer')],
}, null, 1));
