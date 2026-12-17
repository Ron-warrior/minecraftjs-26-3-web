// Focused test for 26.3-native gameplay block access (gameplay263.js).
// Run: node tests/test-gameplay263.mjs
import fs from 'node:fs';
import {
  state263At, block263At, blockDef263At, blockName263At,
  isAirState263At, hardness263At, setState263At,
  isValidState263, legacyCellName263, blockExists263,
} from '../app/js/local/vanilla26/gameplay263.js';
import { initIds263, blockState263FromCell, cellFromState263, blockName263 } from '../app/js/world/ids263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { defaultState263, getBlock263ByName, blockForState } from '../app/js/world/blocks263.js';

const root = new URL('../', import.meta.url).pathname;
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const convertBytes = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin'));

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

initItemDefaults263(load('app/data/mc263-item-defaults.json'));
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convertBytes });

// Minimal server fake with the same storage behavior as LocalServer:
// chunks keyed "dim:cx,cz", 24 sections (y -64..319), rawSet nulls sections263.
class FakeServer {
  constructor() {
    this.dim = 0;
    this.generator = '263';
    this.chunks = new Map();
    this.sent = [];
  }
  yInWorld(y) {
    const h = this.generator === '263' && (this.dim === -1 || this.dim === 1);
    return h ? (y >= 0 && y <= 255) : (y >= -64 && y <= 319);
  }
  chunkAt(cx, cz) { return this.chunks.get(this.dim + ':' + cx + ',' + cz) || null; }
  getChunk(cx, cz) {
    const k = this.dim + ':' + cx + ',' + cz;
    let c = this.chunks.get(k);
    if (!c) { c = { secs: new Array(24).fill(null), biomes: new Uint8Array(256), sections263: null }; this.chunks.set(k, c); }
    return c;
  }
  rawSet(c, x, y, z, state) {
    if (c.sections263) c.sections263 = null;
    let s = c.secs[(y + 64) >> 4];
    if (!s) {
      if ((state >> 4) === 0) return;
      s = c.secs[(y + 64) >> 4] = new Uint16Array(4096);
    }
    s[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)] = state;
  }
  rawGet(c, x, y, z) {
    const s = c.secs[(y + 64) >> 4];
    return s ? s[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)] : 0;
  }
  getBlock(x, y, z) {
    if (!this.yInWorld(y)) return 0;
    const c = this.chunkAt(Math.floor(x / 16), Math.floor(z / 16));
    return c ? this.rawGet(c, x, y, z) : 0;
  }
  setBlock(x, y, z, state, opts = {}) {
    if (!this.yInWorld(y)) return false;
    const c = opts.noGen ? this.chunkAt(Math.floor(x / 16), Math.floor(z / 16))
      : this.getChunk(Math.floor(x / 16), Math.floor(z / 16));
    if (!c) return false;
    const prev = this.rawGet(c, x, y, z);
    if (prev === state) return true;
    this.rawSet(c, x, y, z, state);
    this.sent.push({ x, y, z, state });
    return true;
  }
}

const deepBricks = defaultState263('deepslate_bricks');
const deepTiles = defaultState263('deepslate_tiles');
const stoneState = defaultState263('stone');
const airState = defaultState263('air');

// ---- native sections read directly ----------------------------------------
{
  const s = new FakeServer();
  const c = s.getChunk(0, 0);
  c.sections263 = new Array(24).fill(null);
  const sec = (y) => {
    const i = (y + 64) >> 4;
    if (!c.sections263[i]) c.sections263[i] = new Uint16Array(4096);
    return c.sections263[i];
  };
  const idx = (x, y, z) => (((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15);
  sec(-10)[idx(3, -10, 4)] = deepBricks;
  sec(5)[idx(1, 5, 1)] = deepTiles;
  // Legacy store says stone there; native must win. Write the legacy cell
  // directly because rawSet() is allowed to invalidate the native copy.
  const lsec = new Uint16Array(4096);
  lsec[idx(3, -10, 4)] = 1 << 4;
  c.secs[(-10 + 64) >> 4] = lsec;
  check('native state at negative y', state263At(s, 3, -10, 4) === deepBricks);
  check('native block name at negative y', block263At(s, 3, -10, 4).name === 'deepslate_bricks');
  check('native block def from 26.3 registry', blockDef263At(s, 3, -10, 4) === getBlock263ByName('deepslate_bricks'));
  check('native hardness from 26.3 registry', hardness263At(s, 3, -10, 4) === getBlock263ByName('deepslate_bricks').hardness);
  check('native name helper', blockName263At(s, 1, 5, 1) === 'deepslate_tiles');
  check('native non-air', !isAirState263At(s, 3, -10, 4));
  check('empty native cell is air', state263At(s, 2, 0, 2) === airState && isAirState263At(s, 2, 0, 2));
  check('null native section is air', state263At(s, 0, 200, 0) === 0);
  check('outside world y 320 is air', state263At(s, 0, 320, 0) === 0);
  check('outside world y -65 is air', state263At(s, 0, -65, 0) === 0);
}

// ---- fallback conversion when no sections263 --------------------------------
{
  const s = new FakeServer();
  const c = s.getChunk(0, 0);
  c.sections263 = null;
  s.rawSet(c, 2, 64, 5, (1 << 4)); // stone
  s.rawSet(c, 4, 65, 6, (7 << 4)); // bedrock
  check('fallback converts legacy stone to 26.3 state', state263At(s, 2, 64, 5) === stoneState);
  check('fallback block name is stone', blockName263At(s, 2, 64, 5) === 'stone');
  check('fallback bedrock maps to 26.3 bedrock', blockName263At(s, 4, 65, 6) === 'bedrock');
  check('unloaded chunk reads air', state263At(s, 500, 64, 500) === 0);
  const b = block263At(s, 2, 64, 5);
  check('block263At shape', b.state === stoneState && b.name === 'stone' && b.block && b.block.name === 'stone');
  check('air state helper on legacy air', isAirState263At(s, 9, 64, 9));
}

// ---- setState263At keeps both stores consistent -----------------------------
{
  const s = new FakeServer();
  const c = s.getChunk(0, 0);
  c.sections263 = new Array(24).fill(null);
  const si = (-20 + 64) >> 4;
  c.sections263[si] = new Uint16Array(4096);
  const idx = (x, y, z) => (((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15);
  c.sections263[si][idx(7, -20, 8)] = deepTiles;

  const r = setState263At(s, 7, -20, 9, deepBricks);
  check('setState263At reports native write', r.wroteNative === true && r.state263 === deepBricks);
  check('native array kept after edit (rawSet null does not clear it)', Array.isArray(c.sections263));
  check('neighbour native state preserved', state263At(s, 7, -20, 8) === deepTiles);
  check('written native state reads back', state263At(s, 7, -20, 9) === deepBricks);
  check('written block name is real 26.3 block', blockName263At(s, 7, -20, 9) === 'deepslate_bricks');
  check('legacy cell synced to mapped cell', s.getBlock(7, -20, 9) === cellFromState263(deepBricks));
  // deepslate_bricks has no 1.8 block form: the legacy store gets the closest
  // stand-in cell, while the native store keeps the real 26.3 state.
  check('legacy cell maps to the stand-in 26.3 state',
    blockState263FromCell(s.getBlock(7, -20, 9)) === blockState263FromCell(cellFromState263(deepBricks)));
  check('block_change packet sent', s.sent.length === 1 && s.sent[0].state === cellFromState263(deepBricks));

  // Replace a native block with air.
  const r2 = setState263At(s, 7, -20, 9, airState);
  check('set air writes native air', r2.wroteNative && state263At(s, 7, -20, 9) === airState);
  check('set air clears legacy cell', s.getBlock(7, -20, 9) === 0);

  // Legacy-only chunk: default does not create a native copy; native:true does.
  const s2 = new FakeServer();
  s2.getChunk(0, 0).sections263 = null;
  const r3 = setState263At(s2, 1, 70, 1, deepBricks);
  const expectedStandIn = blockState263FromCell(cellFromState263(deepBricks));
  check('legacy chunk edit writes legacy cell', r3.wroteNative === false && blockState263FromCell(s2.getBlock(1, 70, 1)) === expectedStandIn);
  check('legacy chunk gets no native copy by default', s2.chunkAt(0, 0).sections263 === null);
  const r4 = setState263At(s2, 2, 70, 2, deepTiles, { native: true });
  check('native:true creates a native copy', r4.wroteNative === true && Array.isArray(s2.chunkAt(0, 0).sections263));
  check('created native copy holds the state', state263At(s2, 2, 70, 2) === deepTiles);
  check('created native copy also synced legacy', blockState263FromCell(s2.getBlock(2, 70, 2)) === blockState263FromCell(cellFromState263(deepTiles)));
  // A legacy-representable block round-trips exactly through both stores.
  const oakLog = blockState263FromCell((17 << 4) | 4);
  const r5 = setState263At(s2, 3, 70, 3, oakLog);
  check('legacy-representable block round-trips legacy->263',
    blockState263FromCell(s2.getBlock(3, 70, 3)) === oakLog && r5.cell === ((17 << 4) | 4));

  // Out-of-bounds and invalid state handling.
  const bad = setState263At(s, 1, 999, 1, deepBricks);
  check('out of bounds y is refused', bad.wroteNative === false && !!bad.error);
  const bad2 = setState263At(s, 1, 70, 1, 999999);
  check('invalid 26.3 state is refused', bad2.wroteNative === false && !!bad2.error);
  check('isValidState263 anchors', isValidState263(0) && isValidState263(deepBricks) && !isValidState263(35723) && !isValidState263(-1));
}

// ---- Nether/End height rules (y 0..255 in 26.3 worlds) ----------------------
{
  const s = new FakeServer();
  s.dim = -1;
  s.generator = '263';
  s.getChunk(0, 0).sections263 = new Array(24).fill(null);
  const r = setState263At(s, 3, 100, 4, defaultState263('netherrack'));
  check('nether native set at y=100 works', r.wroteNative === true && blockName263At(s, 3, 100, 4) === 'netherrack');
  const secIdx = (100 + 64) >> 4;
  check('nether y=100 uses engine section 10', secIdx === 10 && s.chunkAt(0, 0).sections263[10] instanceof Uint16Array);
  const out = setState263At(s, 3, 300, 4, defaultState263('netherrack'));
  check('nether y=300 out of 0..255 bounds is refused', out.wroteNative === false && !!out.error);
  check('nether y=300 reads air', state263At(s, 3, 300, 4) === 0);
}

// ---- registry truth: mossy_deepslate_bricks is not a 26.3 block -------------
{
  check('mossy_deepslate_bricks is not a 26.3 block', !blockExists263('mossy_deepslate_bricks'));
  check('deepslate_bricks is a 26.3 block', blockExists263('deepslate_bricks') && blockExists263('minecraft:cracked_deepslate_bricks'));
  let emitted = false;
  for (const b of blocks18) for (let m = 0; m < 16; m++) {
    if (blockName263(b.id, m) === 'mossy_deepslate_bricks') emitted = true;
  }
  check('legacy mapping never emits mossy_deepslate_bricks', !emitted);
  check('legacy cell name helper uses real 26.3 name', legacyCellName263((1 << 4)) === 'stone');
  check('mossy_cobblestone still maps to mossy_cobblestone', legacyCellName263((48 << 4)) === 'mossy_cobblestone');
}

console.log(`gameplay263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 25)) console.log('  FAIL ' + f);
  process.exit(1);
}
