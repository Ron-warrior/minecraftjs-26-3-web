// Focused test: every legacy 1.8 item row and metadata variation maps to a
// real 26.3 item name, with official 26.3 display names from the real lang.
// Run: node tests/test-legacy-item-names263.mjs
import fs from 'node:fs';
import zlib from 'node:zlib';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263, itemName263, item263Data, itemId263, validateRegistry263 } from '../app/js/world/ids263.js';
import { getItem263ByName } from '../app/js/world/items263.js';
import { ItemNames } from '../app/js/game/itemnames.js';

const root = new URL('../', import.meta.url).pathname;
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const items = load('app/data/items.json');
const items263 = load('app/data/mc263-items.json');
const blocks263 = load('app/data/mc263-blocks.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const blocks18 = load('app/data/blocks.json');
const lang = JSON.parse(zlib.gunzipSync(fs.readFileSync(root + 'app/assets/minecraft/lang/en_us.json.gz')).toString('utf8'));

initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18: items });

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

const bare = (s) => String(s || '').replace(/^minecraft:/, '');
const realNames = new Set(items263.items.map((it) => it.name));
const langName = (n) => lang['item.minecraft.' + n] ?? lang['block.minecraft.' + n] ?? null;
const legacy = items.filter((r) => r.itemId263 === undefined);
const byId = new Map(legacy.map((r) => [r.id, r]));

// ---- row counts unchanged ---------------------------------------------------
check('1737 live item rows', items.length === 1737, String(items.length));
check('475 legacy rows keep no itemId263', legacy.length === 475, String(legacy.length));
check('1262 new 26.3 rows keep itemId263', items.filter((r) => r.itemId263 !== undefined).length === 1262,
  String(items.filter((r) => r.itemId263 !== undefined).length));
check('new rows were not given name263', items.filter((r) => r.itemId263 !== undefined && r.name263 !== undefined).length === 0);

// ---- every legacy row: real name263 + official display name ---------------
let variantCount = 0;
let rowDisplayBad = 0, varDisplayBad = 0, rowNameBad = 0, varNameBad = 0;
for (const r of legacy) {
  const m0 = bare(itemName263(r.id, 0));
  if (!realNames.has(r.name263) || r.name263 !== m0 || !getItem263ByName(r.name263)) {
    rowNameBad++;
    failures.push(`row ${r.id} ${r.name}: name263 ${r.name263} mapped ${m0}`);
  }
  if (r.displayName !== langName(r.name263)) {
    rowDisplayBad++;
    failures.push(`row ${r.id} ${r.name}: displayName ${r.displayName} != ${langName(r.name263)}`);
  }
  for (const v of r.variations || []) {
    variantCount++;
    const vm = bare(itemName263(r.id, v.metadata | 0));
    if (!realNames.has(v.name263) || v.name263 !== vm || !getItem263ByName(v.name263)) {
      varNameBad++;
      failures.push(`variation ${r.id}:${v.metadata} ${r.name}: name263 ${v.name263} mapped ${vm}`);
    }
    if (v.displayName !== langName(v.name263)) {
      varDisplayBad++;
      failures.push(`variation ${r.id}:${v.metadata} ${r.name}: displayName ${v.displayName} != ${langName(v.name263)}`);
    }
  }
}
check('all 475 legacy rows carry a real 26.3 name263', rowNameBad === 0, String(rowNameBad));
check('all legacy row displayNames are the official 26.3 lang names', rowDisplayBad === 0, String(rowDisplayBad));
check('all 316 variation labels carry a real 26.3 name263', variantCount === 316 && varNameBad === 0,
  `${variantCount}, bad ${varNameBad}`);
check('all variation displayNames are the official 26.3 lang names', varDisplayBad === 0, String(varDisplayBad));
check('78 legacy rows had a 1.8-only name and all now map to a 26.3 name',
  legacy.filter((r) => !realNames.has(r.name)).length === 78 &&
  legacy.filter((r) => !realNames.has(r.name)).every((r) => realNames.has(r.name263)));

// ---- every legacy id x metadata 0..15 resolves to a real 26.3 item ----------
let metaChecked = 0;
let metaBad = null;
for (const r of legacy) {
  for (let m = 0; m < 16; m++) {
    const full = itemName263(r.id, m);
    const name = bare(full);
    const def = getItem263ByName(name);
    if (!full.startsWith('minecraft:') || !realNames.has(name) || !def) {
      metaBad = `${r.id}:${m} ${r.name} -> ${full}`;
      break;
    }
    if (itemId263(full) !== def.id) { metaBad = `${r.id}:${m} itemId263 ${full}`; break; }
    const data = item263Data(r.id, m);
    if (data.name !== name || data.id263 !== def.id || data.fullName !== full) {
      metaBad = `${r.id}:${m} item263Data ${JSON.stringify(data)}`;
      break;
    }
    metaChecked++;
  }
  if (metaBad) break;
}
check('every legacy row x meta 0..15 maps to a real 26.3 item', metaBad === null && metaChecked === 475 * 16,
  String(metaBad || metaChecked));

// ---- registry validation never hits the minecraft:stone fallback -----------
{
  const v = validateRegistry263();
  check('validateRegistry263 has no fallback item hits', v.ok && !v.errors.some((e) => e.includes('fallback items')),
    v.errors.slice(0, 5).join(' | '));
}

// ---- metadata variant anchors ----------------------------------------------
const anchors = [
  [1, 1, 'granite'], [5, 1, 'spruce_planks'], [5, 5, 'dark_oak_planks'], [6, 2, 'birch_sapling'],
  [17, 4, 'acacia_log'], [17, 5, 'dark_oak_log'], [19, 1, 'wet_sponge'],
  [24, 1, 'chiseled_sandstone'], [31, 0, 'dead_bush'], [31, 1, 'short_grass'], [31, 2, 'fern'],
  [35, 14, 'red_wool'], [38, 8, 'oxeye_daisy'], [44, 4, 'brick_slab'], [95, 14, 'red_stained_glass'],
  [97, 1, 'infested_cobblestone'], [98, 3, 'chiseled_stone_bricks'], [126, 5, 'dark_oak_slab'],
  [139, 0, 'cobblestone_wall'], [139, 1, 'mossy_cobblestone_wall'],
  [145, 0, 'anvil'], [145, 1, 'chipped_anvil'], [145, 2, 'damaged_anvil'],
  [155, 1, 'chiseled_quartz_block'], [161, 1, 'dark_oak_leaves'], [162, 1, 'dark_oak_log'],
  [168, 2, 'dark_prismarine'], [175, 2, 'tall_grass'], [182, 0, 'red_sandstone_slab'],
  [198, 15, 'black_concrete'], [263, 0, 'coal'], [263, 1, 'charcoal'],
  [322, 1, 'enchanted_golden_apple'], [349, 0, 'cod'], [349, 1, 'salmon'],
  [350, 0, 'cooked_cod'], [350, 1, 'cooked_salmon'],
  [351, 1, 'red_dye'], [351, 11, 'yellow_dye'], [355, 0, 'white_bed'],
  [383, 0, 'pig_spawn_egg'], [383, 50, 'creeper_spawn_egg'], [383, 53, 'pig_spawn_egg'],
  [383, 57, 'zombified_piglin_spawn_egg'], [383, 120, 'villager_spawn_egg'],
  [397, 3, 'player_head'], [425, 0, 'black_banner'], [425, 15, 'white_banner'],
  [2256, 0, 'music_disc_13'], [2306, 0, 'purpur_slab'], [2309, 0, 'end_stone_bricks'],
  [2430, 0, 'turtle_scute'],
];
for (const [id, meta, want] of anchors) {
  check(`anchor ${id}:${meta} -> ${want}`, itemName263(id, meta) === 'minecraft:' + want,
    String(itemName263(id, meta)));
}

// ---- display-name anchors (1.8 -> 26.3 lang) -------------------------------
const nameAnchors = [
  [5, 'Oak Planks'], [17, 'Oak Log'], [22, 'Block of Lapis Lazuli'], [31, 'Dead Bush'],
  [48, 'Mossy Cobblestone'], [53, 'Oak Stairs'], [116, 'Enchanting Table'],
  [147, 'Light Weighted Pressure Plate'], [148, 'Heavy Weighted Pressure Plate'],
  [295, 'Wheat Seeds'], [302, 'Chainmail Helmet'], [323, 'Oak Sign'], [349, 'Raw Cod'],
  [350, 'Cooked Cod'], [351, 'Ink Sac'], [2256, 'Music Disc'], [2306, 'Purpur Slab'],
  [2309, 'End Stone Bricks'], [2430, 'Turtle Scute'], [52, 'Monster Spawner'], [111, 'Lily Pad'],
  [175, 'Sunflower'], [383, 'Pig Spawn Egg'],
];
for (const [id, want] of nameAnchors) {
  check(`displayName ${id} = ${want}`, byId.get(id).displayName === want, `${byId.get(id).displayName} != ${want}`);
}
const varName = (id, meta) => (byId.get(id).variations.find((v) => v.metadata === meta) || {}).displayName;
const varAnchors = [
  [5, 0, 'Oak Planks'], [5, 1, 'Spruce Planks'], [5, 5, 'Dark Oak Planks'],
  [17, 0, 'Oak Log'], [17, 4, 'Acacia Log'], [17, 5, 'Dark Oak Log'],
  [19, 1, 'Wet Sponge'], [31, 0, 'Dead Bush'], [31, 1, 'Short Grass'], [31, 2, 'Fern'],
  [35, 3, 'Light Blue Wool'], [35, 8, 'Light Gray Wool'], [44, 2, 'Oak Slab'], [44, 4, 'Brick Slab'],
  [145, 1, 'Chipped Anvil'], [145, 2, 'Damaged Anvil'], [175, 2, 'Tall Grass'],
  [263, 1, 'Charcoal'], [351, 1, 'Red Dye'], [351, 11, 'Yellow Dye'],
  [383, 0, 'Pig Spawn Egg'], [383, 50, 'Creeper Spawn Egg'], [383, 53, 'Pig Spawn Egg'],
  [383, 90, 'Pig Spawn Egg'], [383, 120, 'Villager Spawn Egg'],
  [397, 3, 'Player Head'], [425, 15, 'White Banner'],
];
for (const [id, meta, want] of varAnchors) {
  check(`variation displayName ${id}:${meta} = ${want}`, varName(id, meta) === want,
    `${varName(id, meta)} != ${want}`);
}

// ---- items with no exact 26.3 equivalent -> closest real item --------------
const CLOSEST = [
  [383, 'spawn_egg', 'pig_spawn_egg'],
  [2306, 'double_purpur_slab', 'purpur_slab'],
  [2309, 'end_gateway', 'end_stone_bricks'],
  [2310, 'frosted_ice', 'ice'],
  [2353, 'kelp_plant', 'kelp'],
  [2355, 'tall_seagrass', 'seagrass'],
  [2382, 'double_prismarine_slab', 'prismarine_slab'],
];
for (const [id, legacyName, want] of CLOSEST) {
  const r = byId.get(id);
  check(`closest ${legacyName} -> ${want}`,
    !!r && r.name === legacyName && r.name263 === want && r.displayName === langName(want),
    r ? `${r.name263} ${r.displayName}` : 'missing row');
}
check('closest-equivalent list covers the 7 legacy rows with no exact 26.3 item', CLOSEST.length === 7);
// Generic spawn eggs that have no real 26.3 egg use the closest real egg.
check('legacy generic spawn egg metas fall back to pig_spawn_egg',
  itemName263(383, 1) === 'minecraft:pig_spawn_egg' && itemName263(383, 63) === 'minecraft:pig_spawn_egg' &&
  itemName263(383, 200) === 'minecraft:pig_spawn_egg');

// ---- client item naming path uses the real 26.3 keys for legacy specials --
{
  const names = new ItemNames({
    lang, langEn: lang, langVersion: 1,
    translate: (k, args = []) => {
      let s = lang[k] ?? k;
      let i = 0;
      return s.replace(/%(\d+\$)?[sd]/g, (m, pos) => {
        const idx = pos ? parseInt(pos, 10) - 1 : i++;
        return args[idx] !== undefined ? args[idx] : '';
      });
    },
  }, null);
  check('client name legacy spawn egg 50 = Creeper Spawn Egg',
    names.name({ id: 383, damage: 50 }, byId.get(383), 'Creeper Spawn Egg') === 'Creeper Spawn Egg',
    names.name({ id: 383, damage: 50 }, byId.get(383), 'Creeper Spawn Egg'));
  check('client name legacy spawn egg 53 (closest) = Pig Spawn Egg',
    names.name({ id: 383, damage: 53 }, byId.get(383), 'Pig Spawn Egg') === 'Pig Spawn Egg',
    names.name({ id: 383, damage: 53 }, byId.get(383), 'Pig Spawn Egg'));
  check('client name legacy record 2256 = Music Disc',
    names.name({ id: 2256, damage: 0 }, byId.get(2256), 'Music Disc') === 'Music Disc',
    names.name({ id: 2256, damage: 0 }, byId.get(2256), 'Music Disc'));
  check('client record description 2256 = C418 - 13', names.recordDescription(2256) === 'C418 - 13',
    String(names.recordDescription(2256)));
}

console.log(`legacy-item-names263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  if (failures.length > 30) console.log(`  ... ${failures.length - 30} more failures`);
  process.exit(1);
}
