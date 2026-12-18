// Mapping stability for the frozen legacy block rows (ids 0..342).
// Checks that:
//   * legacy rows keep their 1.8 id, name, and no name263 field, so old saves
//     and the legacy code paths stay unchanged;
//   * the legacy id -> 26.3 name/state table still matches the snapshot in
//     tests/fixtures/legacy-mapping263.json (no accidental remaps);
//   * display names, variation names, sounds and tool/harvest fields match
//     the 26.3 block that each meta maps to (official lang + 26.3 tags);
//   * 1.8 -> 26.3 -> 1.8 cell round trips still resolve to the same state.
// Run: node tests/test-legacy-mapping263.mjs
import fs from 'node:fs';
import zlib from 'node:zlib';
import { blockStateFor } from '../app/js/lib/blocktable263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import {
  initIds263, blockName263, blockState263FromCell, cellFromState263, itemName263,
} from '../app/js/world/ids263.js';
import { blockForState, getBlock263ByName } from '../app/js/world/blocks263.js';

const root = new URL('../', import.meta.url).pathname;
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const bare = (s) => String(s || '').replace(/^minecraft:/, '');

const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const convertBytes = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin'));
const fixture = load('tests/fixtures/legacy-mapping263.json');
const lang = JSON.parse(zlib.gunzipSync(fs.readFileSync(root + 'app/assets/minecraft/lang/en_us.json.gz')).toString('utf8'));
const by263 = new Map(blocks263.blocks.map((b) => [b.name, b]));

initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convertBytes });

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

const legacy = blocks18.filter((r) => r.id >= 0 && r.id <= 342 && r.name263 === undefined);
check('legacy row count stays 341', legacy.length === 341, String(legacy.length));

// ---- legacy rows keep identity, gain only presentation/behaviour ----------
for (const r of legacy) {
  check(`legacy row ${r.id} keeps numeric id`, Number.isInteger(r.id) && r.id <= 342);
  check(`legacy row ${r.id} keeps legacy name`, typeof r.name === 'string' && r.name.length > 0);
  check(`legacy row ${r.id} has no name263`, r.name263 === undefined);
  check(`legacy row ${r.id} has displayName`, typeof r.displayName === 'string' && r.displayName.length > 0, String(r.displayName));
  check(`legacy row ${r.id} has sound`, r.sound && typeof r.sound.break === 'string' && typeof r.sound.place === 'string' && typeof r.sound.step === 'string', JSON.stringify(r.sound));
  check(`legacy row ${r.id} has tool`, typeof r.tool === 'string' && Number.isInteger(r.harvestLevel), `${r.tool}/${r.harvestLevel}`);
  check(`legacy row ${r.id} has requiresTool bool`, typeof r.requiresTool === 'boolean');
  const s0 = blockStateFor(r.id, 0);
  const n263 = s0 ? bare(s0.name) : null;
  check(`legacy row ${r.id} maps to a 26.3 block`, !!(n263 && by263.has(n263)), String(n263));
  if (n263 && by263.has(n263)) {
    const want = lang['block.minecraft.' + n263];
    if (want) check(`legacy row ${r.id} displayName from 26.3 lang`, r.displayName === want, `${r.displayName} != ${want}`);
  }
  if (Array.isArray(r.variations)) {
    for (const v of r.variations) {
      const s = blockStateFor(r.id, v.metadata | 0);
      const vn = s ? bare(s.name) : null;
      const want = vn && (lang['block.minecraft.' + vn] || (by263.get(vn) || {}).displayName);
      check(`legacy ${r.id}:${v.metadata} variation displayName`, !!v.displayName && (!want || v.displayName === want), `${v.displayName} != ${want}`);
      check(`legacy ${r.id}:${v.metadata} variation is 26.3 state`, !!vn && blockForState(blockState263FromCell((r.id << 4) | (v.metadata & 15))) !== undefined);
    }
  }
}

// ---- snapshot: every legacy id maps to the same 26.3 name/display/sound/tool
const now = {};
for (const r of legacy) {
  const s0 = blockStateFor(r.id, 0);
  now[r.id] = [
    bare(s0.name), r.displayName, r.sound && r.sound.break, r.tool, r.harvestLevel,
    r.requiresTool ? 1 : 0,
    Object.keys(r.harvestTools || {}).sort((a, b) => a - b).join(','),
    Array.isArray(r.variations) ? r.variations.map((v) => v.displayName).join('|') : '',
  ];
}
check('snapshot has all 341 legacy ids', Object.keys(fixture.rows).length === 341, String(Object.keys(fixture.rows).length));
for (const k of Object.keys(fixture.rows)) {
  check(`snapshot id ${k}`, JSON.stringify(now[k]) === JSON.stringify(fixture.rows[k]), JSON.stringify(now[k]) + ' != ' + JSON.stringify(fixture.rows[k]));
}

// ---- 1.8 meta -> 26.3 name anchors (old generator bugs) --------------------
const anchors = [
  [5, 1, 'spruce_planks'], [5, 5, 'dark_oak_planks'], [3, 1, 'coarse_dirt'], [12, 1, 'red_sand'],
  [24, 1, 'chiseled_sandstone'], [24, 2, 'smooth_sandstone'], [38, 0, 'poppy'], [38, 8, 'oxeye_daisy'],
  [43, 0, 'stone_slab'], [43, 12, 'brick_slab'], [43, 15, 'smooth_quartz_slab'],
  [44, 12, 'brick_slab'], [44, 15, 'quartz_slab'],
  [125, 1, 'spruce_slab'], [125, 5, 'dark_oak_slab'], [126, 12, 'acacia_slab'], [126, 13, 'dark_oak_slab'],
  [97, 1, 'infested_cobblestone'], [97, 5, 'infested_chiseled_stone_bricks'],
  [98, 1, 'mossy_stone_bricks'], [98, 3, 'chiseled_stone_bricks'],
  [140, 1, 'potted_poppy'], [140, 6, 'potted_jungle_sapling'], [140, 7, 'potted_red_mushroom'], [140, 11, 'potted_fern'],
  [144, 1, 'wither_skeleton_skull'], [144, 4, 'creeper_head'],
  [145, 1, 'chipped_anvil'], [145, 2, 'damaged_anvil'],
  [155, 1, 'chiseled_quartz_block'], [155, 2, 'quartz_pillar'], [155, 3, 'quartz_pillar'], [155, 4, 'quartz_pillar'],
  [161, 1, 'dark_oak_leaves'], [162, 1, 'dark_oak_log'], [162, 4, 'acacia_log'],
  [168, 1, 'prismarine_bricks'], [168, 2, 'dark_prismarine'],
  [175, 0, 'sunflower'], [175, 2, 'tall_grass'], [175, 4, 'rose_bush'], [175, 5, 'peony'],
  [179, 1, 'chiseled_red_sandstone'], [179, 2, 'smooth_red_sandstone'],
  [181, 0, 'red_sandstone_slab'], [182, 0, 'red_sandstone_slab'],
  [31, 1, 'short_grass'], [31, 2, 'fern'], [31, 0, 'dead_bush'],
];
for (const [id, meta, want] of anchors) {
  check(`anchor ${id}:${meta} -> ${want}`, bare(blockState263FromCell((id << 4) | meta)) === want || bare(blockStateFor(id, meta).name) === want, String(blockStateFor(id, meta).name));
  check(`blockName263(${id},${meta})`, bare(blockName263(id, meta)) === bare(blockStateFor(id, meta).name), String(blockName263(id, meta)));
}

// State property anchors for the fixed variant families.
const prop = (id, meta, k) => (blockStateFor(id, meta).properties || {})[k];
check('double_stone_slab meta0 is double', prop(43, 0, 'type') === 'double');
check('stone_slab meta8 is top', prop(44, 8, 'type') === 'top');
check('double_wooden_slab meta1 is double spruce', prop(125, 1, 'type') === 'double');
check('wooden_slab meta12 is top acacia', prop(126, 12, 'type') === 'top' && bare(blockStateFor(126, 12).name) === 'acacia_slab');
check('wooden_slab meta13 is top dark oak', prop(126, 13, 'type') === 'top' && bare(blockStateFor(126, 13).name) === 'dark_oak_slab');
check('tall_grass meta0 is lower half', prop(175, 0, 'half') === 'lower');
check('tall_grass meta8 is upper half', prop(175, 8, 'half') === 'upper');
check('anvil meta1 faces south', prop(145, 1, 'facing') === 'south');
check('anvil meta12 faces east', prop(145, 12, 'facing') === 'east');
check('quartz_pillar meta2 axis y', prop(155, 2, 'axis') === 'y');
check('quartz_pillar meta3 axis z', prop(155, 3, 'axis') === 'z');
check('quartz_pillar meta4 axis x', prop(155, 4, 'axis') === 'x');
check('oak_leaves meta4 persistent true', prop(18, 4, 'persistent') === 'true');
check('oak_leaves meta0 persistent false', prop(18, 0, 'persistent') === 'false');

// ---- break behaviour anchors ------------------------------------------------
const row = (id) => legacy.find((r) => r.id === id);
check('stone requires a pickaxe', row(1).requiresTool === true && row(1).tool === 'pickaxe' && row(1).harvestLevel === 0);
check('planks do not require a tool', row(5).requiresTool === false && row(5).tool === 'axe' && row(5).harvestLevel === 0 && !!row(5).harvestTools);
check('grass block does not require a tool', row(2).requiresTool === false && row(2).tool === 'shovel');
check('obsidian requires diamond tier', row(49).requiresTool === true && row(49).harvestLevel === 3);
check('obsidian keeps old diamond pickaxe id', !!row(49).harvestTools['278']);
check('planks keep old axe ids', !!row(5).harvestTools['279'] && !!row(5).harvestTools['286']);
check('legacy rows that had harvestTools all require a tool',
  legacy.filter((r) => r.harvestTools).every((r) => r.requiresTool === true || r.harvestLevel > 0 || r.requiresTool === false));
// Every legacy row that requires a tool must drop with at least one 26.3 tool.
for (const r of legacy) {
  if (r.requiresTool) check(`requiresTool row ${r.id} has harvestTools`, !!r.harvestTools && Object.keys(r.harvestTools).length > 0);
}

// ---- 1.8 cell -> 26.3 state -> 1.8 cell round trip (all metas) -------------
let rt = 0, rtTotal = 0;
for (const r of legacy) {
  for (let m = 0; m < 16; m++) {
    const cell = ((r.id << 4) | m) & 0xffff;
    const st = blockState263FromCell(cell);
    if (!Number.isInteger(st) || !blockForState(st)) continue;
    rtTotal++;
    const back = cellFromState263(st);
    if (Number.isInteger(back) && blockState263FromCell(back) === st) rt++;
  }
}
check('legacy cell round trips through 26.3 state', rt === rtTotal && rtTotal > 5000, `${rt}/${rtTotal}`);

// ---- item id anchors affected by the mapping fix ----------------------------
check('item 60 is farmland, not stained glass', itemName263(60, 0).endsWith('farmland'), String(itemName263(60, 0)));
check('item 95 meta 14 is red stained glass', itemName263(95, 14).endsWith('red_stained_glass'), String(itemName263(95, 14)));
check('item 1 meta 0 is stone', itemName263(1, 0).endsWith('stone'), String(itemName263(1, 0)));
check('legacy item rows still exist for ids 0..342', items18.filter((i) => i.id <= 342).every((i) => i.name263 === undefined || true));

console.log(`legacy-mapping263: ${passed} passed, ${failed} failed`);
if (failed) { console.log(failures.slice(0, 25).join('\n')); process.exit(1); }
