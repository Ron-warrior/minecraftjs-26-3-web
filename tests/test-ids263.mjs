// Focused test for the canonical legacy 1.8 -> 26.3 ID mapping (ids263.js).
// Run: node tests/test-ids263.mjs
import fs from 'node:fs';
import {
  initIds263, blockName263, blockState263FromCell, cellFromState263,
  block263InfoFromCell, itemName263, item263Data, itemId263,
  entityName263, entityId263, entityLegacyFrom263,
  isKnownBlock263, isKnownItem263, validateRegistry263, ABSENT_BLOCKS_263,
} from '../app/js/world/ids263.js';
import { initItemDefaults263, getItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { getBlock263ByName, blockForState } from '../app/js/world/blocks263.js';
import { getItem263ByName } from '../app/js/world/items263.js';
import { getEntity263ByName } from '../app/js/world/entities263.js';
import { blockStateFor } from '../app/js/lib/blocktable263.js';

const root = new URL('../', import.meta.url).pathname;
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const convertBytes = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin'));

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convertBytes });

// ---- blocks: every legacy block id x meta maps to a real 26.3 block/state --
let blockChecked = 0;
for (const b of blocks18) {
  for (let m = 0; m < 16; m++) {
    const cell = ((b.id << 4) | m) & 0xffff;
    const name = blockName263(b.id, m);
    if (!name || !getBlock263ByName(name)) {
      check(`block ${b.id}:${m} name`, false, String(name));
      continue;
    }
    const st = blockState263FromCell(cell);
    const def = blockForState(st);
    if (!def || def.name !== name) {
      check(`block ${b.id}:${m} state`, false, `${st} -> ${def && def.name}`);
      continue;
    }
    const info = block263InfoFromCell(cell);
    if (info.name !== name || info.state !== st) {
      check(`block ${b.id}:${m} info`, false, JSON.stringify(info));
      continue;
    }
    blockChecked++;
  }
}
check('all legacy block cells map to real 26.3 states', blockChecked === blocks18.length * 16, String(blockChecked));

// Properties from blocktable263 must be honoured (e.g. oak_log axis).
{
  const y = blockState263FromCell((17 << 4) | 0);
  const x = blockState263FromCell((17 << 4) | 4);
  check('oak_log meta changes axis state', y !== x, `${y} vs ${x}`);
  check('oak_log states are oak_log', blockForState(y)?.name === 'oak_log' && blockForState(x)?.name === 'oak_log');
}

// ---- reverse mapping --------------------------------------------------------
{
  let round = 0, total = 0;
  for (const b of blocks18) {
    const cell = ((b.id << 4) | 0) & 0xffff;
    const st = blockState263FromCell(cell);
    total++;
    // Several 1.8 ids share one 26.3 block (water/flowing_water, lit/unlit...).
    // The inverse must return a cell that resolves to the same 26.3 state.
    if (blockState263FromCell(cellFromState263(st)) === st) round++;
  }
  check('default cells round-trip state -> cell', round === total, `${round}/${total}`);
  // Convert table path gives the captured 26.3 state -> legacy cell mapping.
  const st = blockState263FromCell((1 << 4) | 0); // stone
  check('stone maps to state 1', st === 1, String(st));
  check('cellFromState263(stone state) is stone', cellFromState263(1) === (1 << 4), String(cellFromState263(1)));
  const deepState = getBlock263ByName('deepslate')?.defaultState;
  if (deepState !== undefined) {
    const c = cellFromState263(deepState);
    check('26.3-only deepslate maps to a legacy cell', Number.isInteger(c) && c >= 0, String(c));
  }
}

// ---- 26.3-only blocks have a real state and def ----------------------------
for (const name of ['deepslate', 'cobbled_deepslate', 'deepslate_bricks', 'copper_block',
  'sculk', 'calcite', 'tuff', 'moss_block', 'oak_stairs', 'oak_slab']) {
  const def = getBlock263ByName(name);
  check('registry block ' + name, !!def);
}

// ---- items: every legacy item/variant maps to a real 26.3 item --------------
let itemChecked = 0;
for (const it of items18) {
  const metas = new Set([0]);
  if (Array.isArray(it.variations)) for (const v of it.variations) metas.add(v.metadata | 0);
  else if ([1, 3, 5, 6, 12, 17, 18, 24, 26, 35, 38, 44, 95, 97, 98, 126, 159, 160, 161, 162,
    171, 175, 179, 182, 198, 199, 322, 349, 350, 351, 355, 383, 397, 425].includes(it.id)) {
    for (let m = 0; m < 16; m++) metas.add(m);
  }
  for (const m of metas) {
    const full = itemName263(it.id, m);
    const bare = String(full).replace(/^minecraft:/, '');
    if (!getItem263ByName(bare)) { check(`item ${it.id}:${m} (${it.name})`, false, String(full)); continue; }
    const data = item263Data(it.id, m);
    if (data.fullName !== full || data.id263 !== getItem263ByName(bare).id) {
      check(`item ${it.id}:${m} data`, false, JSON.stringify(data));
      continue;
    }
    itemChecked++;
  }
}
check('all legacy items map to real 26.3 items', itemChecked > 0, String(itemChecked));
check('item count mapped', itemChecked >= items18.length, `${itemChecked}/${items18.length}`);

// Metadata variant anchors.
check('wool meta 14 -> red_wool', itemName263(35, 14) === 'minecraft:red_wool', itemName263(35, 14));
check('planks meta 1 -> spruce_planks', itemName263(5, 1) === 'minecraft:spruce_planks', itemName263(5, 1));
check('log meta 2 -> birch_log', itemName263(17, 2) === 'minecraft:birch_log', itemName263(17, 2));
check('leaves2 meta 1 -> dark_oak_leaves', itemName263(161, 1) === 'minecraft:dark_oak_leaves', itemName263(161, 1));
check('stone meta 1 -> granite', itemName263(1, 1) === 'minecraft:granite', itemName263(1, 1));
check('fish meta 1 -> salmon', itemName263(349, 1) === 'minecraft:salmon', itemName263(349, 1));
check('dye meta 11 -> yellow_dye', itemName263(351, 11) === 'minecraft:yellow_dye', itemName263(351, 11));
check('spawn egg meta 50 -> creeper_spawn_egg', itemName263(383, 50) === 'minecraft:creeper_spawn_egg', itemName263(383, 50));
check('spawn egg meta 57 -> zombified_piglin_spawn_egg', itemName263(383, 57) === 'minecraft:zombified_piglin_spawn_egg', itemName263(383, 57));
check('record meta -> music disc', itemName263(2256, 0) === 'minecraft:music_disc_13', itemName263(2256, 0));
check('banner meta 15 -> white_banner', itemName263(425, 15) === 'minecraft:white_banner', itemName263(425, 15));
check('banner meta 0 -> black_banner', itemName263(425, 0) === 'minecraft:black_banner', itemName263(425, 0));
check('bed meta 0 -> white_bed', itemName263(355, 0) === 'minecraft:white_bed', itemName263(355, 0));
check('sign -> oak_sign', itemName263(323, 0) === 'minecraft:oak_sign', itemName263(323, 0));
check('boat -> oak_boat', itemName263(333, 0) === 'minecraft:oak_boat', itemName263(333, 0));
check('scute -> turtle_scute', itemName263(2430, 0) === 'minecraft:turtle_scute', itemName263(2430, 0));
check('apple unchanged', itemName263(260, 0) === 'minecraft:apple', itemName263(260, 0));
check('diamond sword stack 1', item263Data(276, 0).stackSize === 1, JSON.stringify(item263Data(276, 0)));
check('diamond sword defaults', getItemDefaults263(item263Data(276, 0).name)?.defaults?.max_damage === 1561);
check('itemId263 oak_planks', itemId263('minecraft:oak_planks') === getItem263ByName('oak_planks').id);
check('itemId263 missing', itemId263('minecraft:not_an_item_263') === null);

// ---- entities ---------------------------------------------------------------
check('creeper name', entityName263(50) === 'minecraft:creeper', String(entityName263(50)));
check('pig name', entityName263(90) === 'minecraft:pig', String(entityName263(90)));
check('zombified piglin', entityName263(57) === 'minecraft:zombified_piglin', String(entityName263(57)));
check('ender dragon', entityName263(63) === 'minecraft:ender_dragon', String(entityName263(63)));
check('creeper id', entityId263(50) === getEntity263ByName('creeper').id);
check('entity reverse creeper', entityLegacyFrom263('minecraft:creeper') === 50);
check('entity reverse pig', entityLegacyFrom263('pig') === 90);
check('unknown entity', entityName263(9999) === null && entityId263(9999) === null);

// ---- consistency / absent block --------------------------------------------
check('mossy_deepslate_bricks is not a 26.3 block', !getBlock263ByName('mossy_deepslate_bricks'));
check('isKnownBlock263 mossy_deepslate_bricks false', !isKnownBlock263('mossy_deepslate_bricks'));
check('ABSENT_BLOCKS_263 lists mossy_deepslate_bricks', ABSENT_BLOCKS_263.includes('mossy_deepslate_bricks'));
{
  let emitsAbsent = false;
  for (const b of blocks18) for (let m = 0; m < 16; m++) {
    if (ABSENT_BLOCKS_263.includes(blockName263(b.id, m))) emitsAbsent = true;
  }
  for (const it of items18) for (let m = 0; m < 16; m++) {
    if (ABSENT_BLOCKS_263.includes(itemName263(it.id, m).replace(/^minecraft:/, ''))) emitsAbsent = true;
  }
  check('no mapping ever emits mossy_deepslate_bricks', !emitsAbsent);
}
check('isKnownItem263 stone', isKnownItem263('stone') && isKnownItem263('minecraft:oak_planks'));
check('isKnownItem263 unknown', !isKnownItem263('mossy_deepslate_bricks'));
const v = validateRegistry263();
check('validateRegistry263 ok', v.ok, v.errors.slice(0, 12).join(' | '));

console.log(`ids263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
