// Full 26.3 registry audit: count and compare the live block, item, recipe,
// cooking, stonecutting, smithing and loot tables against the official
// vanilla 26.3 data tables checked into app/data.
// Run: node tests/test-full263-registry.mjs
import fs from 'node:fs';
import { initBlocks, blocks as liveBlocks } from '../app/js/world/blocks.js';
import { blockStateFor } from '../app/js/lib/blocktable263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263, blockName263, itemName263 } from '../app/js/world/ids263.js';

const root = new URL('../', import.meta.url).pathname;
const read = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const readBin = (p) => new Uint8Array(fs.readFileSync(root + p));

const blocks18 = read('app/data/blocks.json');
const items18 = read('app/data/items.json');
const blocks263 = read('app/data/mc263-blocks.json');
const items263 = read('app/data/mc263-items.json');
const shapes263 = read('app/data/mc263-shapes.json');
const render263 = read('app/data/mc263-render.json');
const entities263 = read('app/data/mc263-entities.json');
const defaults263 = read('app/data/mc263-item-defaults.json');
const convert = readBin('app/data/mc263-convert.bin');
const creative = read('app/data/creative.json');
const recipes263 = read('app/data/recipes263.json');
const cooking263 = read('app/data/cooking263.json');
const stonecutting263 = read('app/data/stonecutting263.json');
const smithing263 = read('app/data/smithing263.json');
const loot263 = read('app/data/loot263.json');

initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convert });
initBlocks(blocks18, read('app/data/blockCollisionShapes.json'));

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

const bare = (n) => String(n || '').replace(/^minecraft:/, '');
const byId263 = new Map(blocks263.blocks.map((b) => [b.name, b]));
const liveItemsByName = new Map(items18.map((r) => [r.name, r]));
const newBlocks = blocks18.filter((r) => r.name263 !== undefined);
const blockItems = items18.filter((r) => r.legacyBlockId !== undefined);
const newPlainItems = items18.filter((r) => r.itemId263 !== undefined && r.legacyBlockId === undefined);

// ---- counts ---------------------------------------------------------------
ok('official 26.3 blocks = 1286', blocks263.blocks.length === 1286, String(blocks263.blocks.length));
ok('official 26.3 items = 1658', items263.items.length === 1658, String(items263.items.length));
ok('live block rows = 1360', blocks18.length === 1360, String(blocks18.length));
ok('new 26.3 block rows = 1019', newBlocks.length === 1019, String(newBlocks.length));
ok('new block item rows (incl air) = 892', blockItems.length === 892, String(blockItems.length));
ok('new plain item rows = 370', newPlainItems.length === 370, String(newPlainItems.length));
ok('live item rows = 1737', items18.length === 1737, String(items18.length));
ok('no duplicate block ids', new Set(blocks18.map((r) => r.id)).size === blocks18.length);
ok('new block ids cover 343..1361', newBlocks.length === 1019 &&
  newBlocks.slice().sort((a, b) => a.id - b.id).every((r, i) => r.id === 343 + i));

// ---- every official block resolves in the live table ----------------------
let badBlock = null, badItem = null;
for (const b of blocks263.blocks) {
  const row = blocks18.find((r) => r.block263Id === b.id) ||
    blocks18.find((r) => bare(blockName263(r.id, 0)) === b.name);
  if (!row || bare(blockName263(row.id, 0)) !== b.name) { badBlock = b.name; break; }
}
ok('all 1286 official blocks map to a live row', badBlock === null, String(badBlock));
for (const it of items263.items) {
  const row = liveItemsByName.get(it.name);
  if (!row || row.stackSize !== it.stackSize) { badItem = it.name; break; }
}
ok('all 1658 official items have live rows with matching stack size', badItem === null, String(badItem));

// ---- new block rows copy every official field -----------------------------
let fieldMismatch = null;
for (const row of newBlocks) {
  const off = byId263.get(row.name263);
  if (!off) { fieldMismatch = row.name263 + ' absent in official data'; break; }
  const checks = [
    ['block263Id', row.block263Id, off.id],
    ['hardness', row.hardness, off.hardness],
    ['resistance', row.resistance, off.resistance],
    ['stackSize', row.stackSize, off.stackSize],
    ['emitLight', row.emitLight, off.emitLight],
    ['filterLight', row.filterLight, off.filterLight],
    ['defaultState', row.defaultState, off.defaultState],
    ['minStateId', row.minStateId, off.minStateId],
    ['maxStateId', row.maxStateId, off.maxStateId],
    ['boundingBox', row.boundingBox, off.boundingBox],
  ];
  for (const [k, got, want] of checks) {
    if (got !== want) { fieldMismatch = row.name263 + '.' + k + ' ' + got + ' != ' + want; break; }
  }
  if (fieldMismatch) break;
  if (JSON.stringify(row.states) !== JSON.stringify(off.states)) {
    fieldMismatch = row.name263 + '.states'; break;
  }
  if (!Array.isArray(row.metaStates) || row.metaStates.length !== 16 ||
      row.metaStates.some((s) => s < off.minStateId || s > off.maxStateId)) {
    fieldMismatch = row.name263 + '.metaStates'; break;
  }
}
ok('every new block row matches the official 26.3 block record', fieldMismatch === null, String(fieldMismatch));

// ---- every new block row has a blocktable263 entry for meta 0 -------------
let btMismatch = null;
for (const row of newBlocks) {
  const s = blockStateFor(row.id, 0);
  if (!s || bare(s.name) !== row.name263) { btMismatch = row.name263 + ' -> ' + (s && s.name); break; }
  if (row.states.length) {
    const props = s.properties || {};
    const names = row.states.map((p) => p.name);
    if (!names.every((n) => Object.prototype.hasOwnProperty.call(props, n))) {
      btMismatch = row.name263 + ' missing properties ' + names.filter((n) => !(n in props)).join(',');
      break;
    }
  }
}
ok('blocktable263 covers every new block row at meta 0', btMismatch === null, String(btMismatch));

// ---- tools and harvest data sample from official tags ---------------------
const sampleTools = [
  ['granite', 'pickaxe', 0],
  ['deepslate_diamond_ore', 'pickaxe', 2],
  ['crying_obsidian', 'pickaxe', 3],
  ['pale_oak_log', 'axe', 0],
  ['straw_bed', 'hoe', 0],
  ['short_grass', 'none', -1],
  ['honey_block', 'none', -1],
];
let toolBad = null;
for (const [name, tool, lvl] of sampleTools) {
  const row = blocks18.find((r) => r.name263 === name) || blocks18.find((r) => r.name === name);
  if (!row || row.tool !== tool || row.harvestLevel !== lvl) {
    toolBad = name + ' tool=' + (row && row.tool) + ' lvl=' + (row && row.harvestLevel);
    break;
  }
}
ok('tool / harvest level samples match official tags', toolBad === null, String(toolBad));

// ---- shape boxes and render light from official data ----------------------
const shapeBox = (name, state) => {
  const raw = shapes263.blocks[name];
  let sid = raw;
  if (Array.isArray(raw)) sid = raw[Math.max(0, state - byId263.get(name).minStateId)];
  return sid === undefined || sid === null ? [] : (shapes263.shapes[sid] || []);
};
for (const name of ['granite', 'straw_bed', 'honey_block', 'short_grass']) {
  const row = blocks18.find((r) => r.name263 === name);
  const want = shapeBox(name, row.defaultState);
  ok('shape boxes ' + name, JSON.stringify(row.shapeBoxes) === JSON.stringify(want),
    JSON.stringify(row.shapeBoxes) + ' != ' + JSON.stringify(want));
}
{
  const row = blocks18.find((r) => r.name263 === 'tinted_glass');
  const idx = render263.states[row.defaultState];
  const want = Array.isArray(render263.values[idx]) ? render263.values[idx][1] : row.filterLight;
  ok('render opacity tinted_glass', row.opacity === want, row.opacity + ' != ' + want);
}

// ---- item metadata samples and ids ----------------------------------------
const itemSamples = [
  ['copper_ingot', 64], ['copper_pickaxe', 1], ['mace', 1], ['shield', 1],
  ['firework_rocket', 64], ['firework_star', 64], ['decorated_pot', 64],
  ['light_blue_cushion', 16], ['netherite_sword', 1],
];
for (const [name, stack] of itemSamples) {
  const row = liveItemsByName.get(name);
  const def = items263.items.find((x) => x.name === name);
  ok('item ' + name + ' stack ' + stack,
    !!row && row.stackSize === stack && !!def && def.stackSize === stack,
    String(row && row.stackSize) + '/' + String(def && def.stackSize));
}
ok('itemId263 unique per live row', (() => {
  const seen = new Set();
  let mapped = 0;
  for (const r of items18) {
    if (r.itemId263 === undefined) continue;
    mapped++;
    if (seen.has(r.itemId263)) return false;
    seen.add(r.itemId263);
  }
  return seen.size === mapped && mapped === 1262;
})());

// ---- creative tab coverage -------------------------------------------------
const search = creative.tabs.find((t) => t.label === 'search');
const searchIds = new Set(search ? search.items.map((x) => (Array.isArray(x) ? x[0] : x.id)) : []);
const liveRowFor263 = (it) => {
  const rows = items18.filter((r) => r.name === it.name);
  return rows.find((r) => r.itemId263 === it.id) || rows.find((r) => r.itemId263 !== undefined) || rows[0] || null;
};
ok('creative search contains every non-air 26.3 item', !!search && items263.items.filter((it) => it.name !== 'air').every((it) => {
  const row = liveRowFor263(it);
  return !!row && searchIds.has(row.id);
}));
ok('creative search contains every new block item', blockItems.filter((r) => r.name !== 'air').every((r) => searchIds.has(r.id)));
ok('creative search contains every new plain item', newPlainItems.every((r) => searchIds.has(r.id)));
ok('creative ingredients tab holds raw_copper', (creative.tabs.find((t) => t.label === 'ingredients').items || []).some((x) => (Array.isArray(x) ? x[0] : x.id) === 7003));

// ---- recipe / cooking / stonecutting / smithing / loot data ----------------
ok('crafting recipes total 1266', recipes263.recipes.length === 1266, String(recipes263.recipes.length));
ok('crafting shaped = 827', recipes263.recipes.filter((r) => r.type === 'minecraft:crafting_shaped').length === 827);
ok('crafting shapeless = 375', recipes263.recipes.filter((r) => r.type === 'minecraft:crafting_shapeless').length === 375);
ok('crafting special = 64', recipes263.recipes.filter((r) => !['minecraft:crafting_shaped', 'minecraft:crafting_shapeless'].includes(r.type)).length === 64);
ok('recipes263 count field matches', recipes263.count === 1266, String(recipes263.count));
ok('cooking smelting = 73', cooking263.smelting.length === 73, String(cooking263.smelting.length));
ok('cooking blasting = 25', cooking263.blasting.length === 25, String(cooking263.blasting.length));
ok('cooking smoking = 9', cooking263.smoking.length === 9, String(cooking263.smoking.length));
ok('cooking campfire = 9', cooking263.campfire.length === 9, String(cooking263.campfire.length));
ok('stonecutting = 351', stonecutting263.recipes.length === 351 && stonecutting263.count === 351);
ok('smithing transform = 12', smithing263.transform.length === 12, String(smithing263.transform.length));
ok('smithing trim = 18', smithing263.trim.length === 18, String(smithing263.trim.length));
ok('block loot tables = 1201', Object.keys(loot263.tables).length === 1201 && loot263.blockCount === 1201,
  Object.keys(loot263.tables).length + '/' + loot263.blockCount);

// ---- every recipe ingredient / result id exists in the live item table ----
const liveItemIds = new Set(items18.map((r) => r.id));
const refIdsOk = (ref) => {
  if (!ref) return false;
  if (Array.isArray(ref.ids)) return ref.ids.length > 0 && ref.ids.every((n) => liveItemIds.has(n));
  if (ref.id !== undefined) return liveItemIds.has(ref.id);
  return false;
};
let badRef = null;
for (const r of recipes263.recipes) {
  if (r.result && r.result.id !== undefined && !liveItemIds.has(r.result.id)) { badRef = r.id + ' result'; break; }
  if (r.key && Array.isArray(r.pattern)) {
    for (const ch of r.pattern.join('')) if (ch !== ' ' && !refIdsOk(r.key[ch])) { badRef = r.id + ' key ' + ch; break; }
  } else if (Array.isArray(r.ingredients)) {
    if (!r.ingredients.every(refIdsOk)) { badRef = r.id + ' ingredients'; break; }
  }
  if (badRef) break;
  for (const k of ['input', 'material', 'target', 'dye', 'banner', 'source', 'map', 'shell', 'fuel', 'star', 'back', 'front', 'left', 'right', 'template', 'base', 'addition']) {
    if (r[k] !== undefined && !refIdsOk(r[k])) { badRef = r.id + ' ' + k; break; }
  }
  if (badRef) break;
}
ok('every crafting ingredient/result id exists live', badRef === null, String(badRef));
let badCook = null;
for (const kind of ['smelting', 'blasting', 'smoking', 'campfire']) {
  for (const r of cooking263[kind]) {
    if (!refIdsOk(r.ingredient) || !refIdsOk(r.result)) { badCook = kind + ':' + r.id; break; }
  }
}
ok('every cooking ingredient/result id exists live', badCook === null, String(badCook));
let badCut = null;
for (const r of stonecutting263.recipes) {
  if (!refIdsOk(r.ingredient) || !refIdsOk(r.result)) { badCut = r.id; break; }
}
ok('every stonecutting ingredient/result id exists live', badCut === null, String(badCut));
let badSmith = null;
for (const r of [...smithing263.transform, ...smithing263.trim]) {
  const refs = [r.template, r.base, r.addition, r.result].filter((x) => x !== undefined);
  if (!refs.every(refIdsOk)) { badSmith = r.id; break; }
}
ok('every smithing ingredient/result id exists live', badSmith === null, String(badSmith));

// ---- itemName263 covers all live new item ids -----------------------------
let badItemName = null;
for (const r of items18) {
  if (r.id === 0) continue;
  const want = r.name;
  // Renamed legacy rows keep the official 26.3 name through itemName263; new
  // rows carry the official name directly.
  if (r.itemId263 !== undefined && bare(itemName263(r.id, 0)) !== want) {
    badItemName = r.id + ':' + want + ' -> ' + itemName263(r.id, 0); break;
  }
}
ok('itemName263 maps new item ids to their names', badItemName === null, String(badItemName));

if (failed) {
  console.error(failures.map((f) => 'FAIL ' + f).join('\n'));
  console.error(`full263-registry: ${passed} passed, ${failed} failed`);
  process.exit(1);
}
console.log(`full263-registry: ${passed} passed, 0 failed`);
