// Legacy block opacity coverage and the lighting path (parity-audit item 7).
//
// Every legacy block row (ids 0..342) now carries the real 26.3 lightBlock
// (BlockState.getLightBlock, mc263-render.json values[state][1]) for its mapped
// 26.3 state instead of leaving the field empty. Rows whose mapped meta
// variants differ keep the per-meta values in `opacityMeta` (piston /
// sticky_piston extended=true, snow layers=8).
//
// Checks:
//   1. data: all 341 legacy rows have `opacity`, equal to the raw 26.3 render
//      lightBlock of their mapped state; opacityMeta only for differing rows;
//      all 1019 new rows keep their official opacity;
//   2. app/js/world/blocks.js copies the fields, app/js/world/world.js
//      opacity(cell) uses opacity / opacityMeta and keeps the old fallback for
//      rows without opacity;
//   3. legacy and native lighting agree: world._nativeOpacity(state) equals
//      world.opacity(cell) for every legacy cell;
//   4. lighting paths really use the data: anvil.computeLights and
//      chunkio.computeLightsFlat (Rust 24-section kernel) propagate light by
//      real 26.3 lightBlock (farmland opacity 0 passes light; old filterLight
//      15 blocked it; water opacity 1 attenuates 2, not 4);
//   5. legacy filterLight values stay untouched for old code.
// Run: node tests/test-legacy-opacity263.mjs
import fs from 'node:fs';
import { blockStateFor } from '../app/js/lib/blocktable263.js';
import { initBlocks263, stateWith263 } from '../app/js/world/blocks263.js';
import { initRender263, lightOpacity263 } from '../app/js/world/render263.js';
import { initBlocks, blocks } from '../app/js/world/blocks.js';
import { World } from '../app/js/world/world.js';
import { computeLights } from '../app/js/world/anvil.js';
import { computeLightsFlat } from '../app/js/local/chunkio.js';

const root = new URL('../', import.meta.url).pathname;
const read = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const bare = (s) => String(s || '').replace(/^minecraft:/, '');

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail !== '' ? ': ' + detail : ''));
}

// ---- 1. real 26.3 data vs blocks.json --------------------------------------
const blocks263File = read('app/data/mc263-blocks.json');
const render263 = read('app/data/mc263-render.json');
initBlocks263(blocks263File);
initRender263(render263);
const rawLightBlock = (state) => {
  const row = render263.values[render263.states[state]];
  return Array.isArray(row) ? row[1] : null;
};
function mappedState(id, meta) {
  const e = blockStateFor(id, meta);
  if (!e) return null;
  try { return stateWith263(bare(e.name), e.properties || {}); } catch { return null; }
}
function expectedOpacity(id, meta) {
  const st = mappedState(id, meta);
  return st === null ? null : rawLightBlock(st);
}

const blocks263Names = new Set(blocks263File.blocks.map((b) => b.name));
const blocks18 = read('app/data/blocks.json');
const legacy = blocks18.filter((r) => r && r.id >= 0 && r.id <= 342 && r.name263 === undefined);
const newer = blocks18.filter((r) => r && r.id > 342);
check('legacy row count is 341', legacy.length === 341, String(legacy.length));
check('new row count is 1019', newer.length === 1019, String(newer.length));

const hist = {};
let noOpacity = 0, wrongOpacity = 0, wrongMeta = 0, unexpectedMeta = 0, missingMeta = 0;
const metaRows = [];
for (const r of legacy) {
  if (typeof r.opacity !== 'number' || !Number.isInteger(r.opacity) || r.opacity < 0 || r.opacity > 15) {
    noOpacity++;
    continue;
  }
  hist[r.opacity] = (hist[r.opacity] || 0) + 1;
  const e0 = expectedOpacity(r.id, 0);
  if (e0 === null || r.opacity !== e0) wrongOpacity++;
  const vals = [];
  for (let m = 0; m < 16; m++) vals.push(expectedOpacity(r.id, m));
  const mapped = vals.filter((v) => v !== null);
  const differs = mapped.some((v) => v !== e0);
  if (differs) {
    metaRows.push(r.id + ':' + r.name);
    if (!Array.isArray(r.opacityMeta) || r.opacityMeta.length !== 16) missingMeta++;
    else if (vals.some((v, m) => v !== null && r.opacityMeta[m] !== v)) wrongMeta++;
  } else if (r.opacityMeta !== undefined) {
    unexpectedMeta++;
  }
}
check('all 341 legacy rows have integer opacity 0..15', noOpacity === 0, String(noOpacity));
check('341/341 legacy opacity equals real 26.3 lightBlock of the mapped meta-0 state', wrongOpacity === 0, String(wrongOpacity));
check('opacityMeta exists only for rows whose mapped metas differ', unexpectedMeta === 0, String(unexpectedMeta));
check('differing rows carry all 16 per-meta lightBlock values', missingMeta === 0 && wrongMeta === 0, `${missingMeta}/${wrongMeta}`);
check('opacityMeta rows are piston, sticky_piston and snow layers', metaRows.sort().join(',') === '29:sticky_piston,33:piston,78:snow_layer', metaRows.join(','));
check('opacity histogram 0:154, 1:54, 15:133', hist[0] === 154 && hist[1] === 54 && hist[15] === 133 && Object.keys(hist).length === 3, JSON.stringify(hist));

let newWrong = 0, newMissing = 0;
for (const r of newer) {
  if (typeof r.opacity !== 'number') { newMissing++; continue; }
  const e = rawLightBlock(r.defaultState);
  if (e !== null && r.opacity !== e) newWrong++;
}
check('all 1019 new rows still carry their official opacity', newMissing === 0 && newWrong === 0, `${newMissing}/${newWrong}`);
check('opacity source is real 26.3 render lightBlock (not filterLight)', (() => {
  const byName = new Map(legacy.map((r) => [r.name, r]));
  // Anchors where the old 1.8 filterLight differs from the real lightBlock.
  const anchors = [
    ['water', 1, 2], ['flowing_water', 1, 2], ['ice', 1, 2], ['leaves', 1, 0],
    ['web', 1, 0], ['farmland', 0, 15], ['stone_slab', 0, 0], ['oak_stairs', 0, 15],
    ['glowstone', 15, 0], ['sea_lantern', 15, 0], ['redstone_lamp', 15, 0],
    ['slime', 1, 0], ['mob_spawner', 1, 0], ['portal', 0, 15], ['end_portal', 0, 15],
    ['piston_head', 0, 15], ['double_plant', 0, 15], ['shulker_box', 1, 15],
    ['chorus_plant', 1, 15], ['end_gateway', 1, 15],
  ];
  return anchors.every(([n, op, rawFilter]) => {
    const r = byName.get(n);
    return r && r.opacity === op && r.filterLight === rawFilter;
  });
})(), 'anchor mismatch');
check('anchor: stone 15, glass 0, bedrock 15, torch 0, lava 1, snow 15, barrier 0', (() => {
  const byName = new Map(legacy.map((r) => [r.name, r]));
  const want = { stone: 15, glass: 0, bedrock: 15, torch: 0, lava: 1, snow: 15, barrier: 0, chest: 0, cactus: 0, end_stone: 15 };
  return Object.entries(want).every(([n, v]) => byName.get(n) && byName.get(n).opacity === v);
})());
check('anchor: piston meta 0..7 = 15, meta 8..15 = 0', (() => {
  const r = legacy.find((x) => x.id === 33);
  return r && r.opacity === 15 && Array.isArray(r.opacityMeta) && r.opacityMeta.slice(0, 8).every((v) => v === 15) && r.opacityMeta.slice(8).every((v) => v === 0);
})());
check('anchor: snow layers meta 0..6 = 0, meta 7 = 15, meta 15 = 15', (() => {
  const r = legacy.find((x) => x.id === 78);
  return r && r.opacity === 0 && Array.isArray(r.opacityMeta) && r.opacityMeta.slice(0, 7).every((v) => v === 0) && r.opacityMeta[7] === 15 && r.opacityMeta[8] === 0 && r.opacityMeta[15] === 15;
})());

// Every mapped legacy state agrees with the real 26.3 table on both paths.
let nativeMismatch = 0;
for (const r of legacy) {
  for (let m = 0; m < 16; m++) {
    const st = mappedState(r.id, m);
    if (st === null) continue;
    if (lightOpacity263(st) !== expectedOpacity(r.id, m)) nativeMismatch++;
  }
}
check('render263 lightOpacity263 agrees with raw render table for all legacy mapped states', nativeMismatch === 0, String(nativeMismatch));

// ---- 2. blocks.js defs + world.opacity --------------------------------------
initBlocks(blocks18, read('app/data/blockCollisionShapes.json'));
const w = new World();

let defBad = 0, worldBad = 0, nativeBad = 0;
for (const r of legacy) {
  const d = blocks[r.id];
  if (!d || d.opacity !== r.opacity) { defBad++; continue; }
  if (r.opacityMeta) {
    if (!Array.isArray(d.opacityMeta) || d.opacityMeta.length !== 16 || r.opacityMeta.some((v, m) => d.opacityMeta[m] !== v)) defBad++;
  } else if (d.opacityMeta) defBad++;
  for (let m = 0; m < 16; m++) {
    const cell = (r.id << 4) | m;
    const want = r.opacityMeta ? r.opacityMeta[m] : r.opacity;
    if (w.opacity(cell) !== want) worldBad++;
    const st = mappedState(r.id, m);
    if (st !== null && w._nativeOpacity(st) !== want) nativeBad++;
  }
}
check('blocks.js defs keep row opacity and opacityMeta', defBad === 0, String(defBad));
check('world.opacity(cell) equals row opacity (or opacityMeta[meta]) for all 341x16 legacy cells', worldBad === 0, String(worldBad));
check('legacy world.opacity(cell) equals native _nativeOpacity(state) for every legacy cell', nativeBad === 0, String(nativeBad));
check('world.opacity(air) = 0 and unknown block = 0', w.opacity(0) === 0 && w.opacity((4090 << 4)) === 0);
check('world.opacity anchors use 26.3 data (water 1, farms 0, glowstone 15, snow layer 7 = 15, piston 8 = 0)',
  w.opacity((9 << 4)) === 1 && w.opacity((60 << 4)) === 0 && w.opacity((89 << 4)) === 15 &&
  w.opacity((78 << 4) | 7) === 15 && w.opacity((33 << 4) | 8) === 0);
check('old runtime filterLight overrides stay for legacy code', blocks[9].filterLight === 3 && blocks[18].filterLight === 1 && blocks[30].filterLight === 1 && blocks[60].filterLight === 15 && blocks[44].filterLight === 15 && blocks[53].filterLight === 15);
// Fallback for rows without opacity: the old opaque/filterLight rule. Rows
// built by initBlocks without an opacity field stand in for older tables and
// mod rows (added past the engine range).
const extraRows = blocks18.concat([
  { id: 1500, name: 'opacity_test_cube', displayName: 'Test Cube', boundingBox: 'block', stackSize: 64 },
  { id: 1501, name: 'opacity_test_plant', displayName: 'Test Plant', boundingBox: 'empty', material: 'plant', stackSize: 64 },
]);
initBlocks(extraRows, read('app/data/blockCollisionShapes.json'));
const modOpaque = blocks[1500], modAiry = blocks[1501];
check('fallback keeps opaque -> 15 when opacity is absent', modOpaque && modOpaque.opacity === undefined && modOpaque.opaque === true && w.opacity((1500 << 4)) === 15, String(w.opacity((1500 << 4))));
check('fallback keeps filterLight rule when opacity is absent', modAiry && modAiry.opacity === undefined && modAiry.filterLight === 0 && w.opacity((1501 << 4)) === 0, `${modAiry && modAiry.filterLight}/${w.opacity((1501 << 4))}`);

// ---- 3/4. lighting paths use the real opacity -------------------------------
// Legacy cells, 24 sections y -64..319, index (y+64)>>4 with 4096 cells.
const SECTIONS = 24, CELLS = 4096;
function legacyChunk() {
  const sections = new Array(SECTIONS).fill(null);
  const sec = (y) => {
    const si = (y + 64) >> 4;
    return sections[si] || (sections[si] = new Uint16Array(CELLS));
  };
  const at = (x, y, z, cell) => { sec(y)[((((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15))] = cell; };
  // Torch at (1,100,1); row x=2 holds farmland (opacity 0, old filter 15)
  // on y=100 and water (opacity 1, old filterLight 3) on y=101.
  at(1, 100, 1, 50 << 4);
  at(2, 100, 1, 60 << 4); // farmland
  at(2, 101, 1, 9 << 4);  // water
  return { cx: 0, cz: 0, sections, biomes: new Uint8Array(256) };
}
const emitOf = (id) => (blocks[id] && blocks[id].emitLight) || 0;
const legacyFilter = (id) => (blocks[id] && blocks[id].filterLight) || 0;
const chunk = legacyChunk();
const L = (arr, x, y, z) => arr[((y + 64) << 8) | ((z & 15) << 4) | (x & 15)];
const dataLights = computeLights(chunk, { emitLight: emitOf }); // no filterLight: data opacity
const oldLights = computeLights(chunk, { emitLight: emitOf, filterLight: legacyFilter });
// Torch emits 14. Data: farmland opacity 0 -> atten 1; water opacity 1 -> atten 2.
check('anvil.computeLights default uses data opacity: farmland passes light (13)', L(dataLights.block, 2, 100, 1) === 13, String(L(dataLights.block, 2, 100, 1)));
check('anvil.computeLights default: air after farmland is 12', L(dataLights.block, 3, 100, 1) === 12, String(L(dataLights.block, 3, 100, 1)));
check('anvil.computeLights default: water opacity 1 attenuates 2 (11)', L(dataLights.block, 2, 101, 1) === 11, String(L(dataLights.block, 2, 101, 1)));
check('old filterLight callback still blocks through farmland (opacity 15)', L(oldLights.block, 2, 100, 1) === 0 && L(oldLights.block, 3, 100, 1) === 10, `${L(oldLights.block, 2, 100, 1)}/${L(oldLights.block, 3, 100, 1)}`);
check('old filterLight callback keeps old water attenuation 4 (9)', L(oldLights.block, 2, 101, 1) === 9, String(L(oldLights.block, 2, 101, 1)));

// chunkio 24-section Rust kernel (lights_compute24): same torch layout.
const flat = computeLightsFlat(chunk.sections);
const flatNibble = (buf, x, y, z) => {
  const si = (y + 64) >> 4;
  const i = ((((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15));
  const b = buf[si * 2048 + (i >> 1)];
  return (i & 1) ? ((b >> 4) & 15) : (b & 15);
};
check('chunkio 24-section light uses row opacity: farmland cell 13', flatNibble(flat.blkFlat, 2, 100, 1) === 13, String(flatNibble(flat.blkFlat, 2, 100, 1)));
check('chunkio 24-section light uses row opacity: air after farmland 12', flatNibble(flat.blkFlat, 3, 100, 1) === 12, String(flatNibble(flat.blkFlat, 3, 100, 1)));
check('chunkio 24-section light: water opacity 1 -> 11', flatNibble(flat.blkFlat, 2, 101, 1) === 11, String(flatNibble(flat.blkFlat, 2, 101, 1)));

console.log(`legacy-opacity263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
