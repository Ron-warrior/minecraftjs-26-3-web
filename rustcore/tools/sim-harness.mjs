// Shared harness for rustcore/tools/fluids-diff.mjs and redstone-diff.mjs.
//
// Builds a minimal LocalServer around real converted 26.3 oracle chunks and
// runs the same JavaScript or Rust simulation path against identical worlds.
// The fixture chunks are the checked-in tests/fixtures/263-oracle-*.bin
// captures, converted to 1.8 engine states by convert26. Every scenario lives
// in the air section above the real chunk terrain (section 16, y 192..207).
import fs from 'node:fs';
import { LocalServer } from '../../app/js/local/server.js';
import { initBlocks } from '../../app/js/modules/shared.js';
import { loadMcrs } from '../../app/mcrs/loader.js';
import { createWasmConvert263 } from '../../app/js/local/vanilla26/convert-wasm263.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const load = (p) => JSON.parse(fs.readFileSync(ROOT + p, 'utf8'));
export const BLOCKS = load('app/data/blocks.json');
const SHAPES = load('app/data/blockCollisionShapes.json');
export const ITEMS = load('app/data/items.json');

let inited = false;
export async function initHarness() {
  if (inited) return;
  initBlocks(BLOCKS, SHAPES);
  await loadMcrs();
  inited = true;
}

function parseOracle(name) {
  const bin = fs.readFileSync(ROOT + `tests/fixtures/263-oracle-${name}.bin`);
  if (bin.toString('ascii', 0, 8) !== 'MC263OR1') throw new Error('sim-harness: bad oracle magic ' + name);
  const count = bin.readUInt32LE(8);
  let o = 12;
  const out = [];
  for (let ci = 0; ci < count; ci++) {
    const cx = bin.readInt32LE(o); o += 4;
    const cz = bin.readInt32LE(o); o += 4;
    const blocks = new Uint16Array(16 * 384 * 16);
    const biomes = new Uint8Array(24 * 64);
    for (let s = 0; s < 24; s++) {
      o += 4; // nonEmpty, fluids
      for (let i = 0; i < 4096; i++, o += 2) blocks[s * 4096 + i] = bin.readUInt16LE(o);
      for (let i = 0; i < 64; i++, o += 1) biomes[s * 64 + i] = bin[o];
    }
    out.push({ cx, cz, blocks, biomes, name });
  }
  if (o !== bin.length) throw new Error('sim-harness: truncated oracle ' + name);
  return out;
}

let fixtures = null;
export async function loadFixtures() {
  await initHarness();
  if (fixtures) return fixtures;
  const tables = new Uint8Array(fs.readFileSync(ROOT + 'app/data/mc263-convert.bin'));
  const conv = createWasmConvert263({ tables, minY: -64, height: 384 });
  if (!conv.ready) throw new Error('sim-harness: convert bridge not ready: ' + conv.info.error);
  const list = [];
  for (const name of ['seed42', 'seed0']) {
    for (const raw of parseOracle(name)) {
      const out = conv.convert(raw.blocks, raw.biomes);
      if (!out) throw new Error('sim-harness: fixture conversion failed: ' + conv.info.error);
      list.push({ cx: raw.cx, cz: raw.cz, sections: out.sections, biomes: out.biomes, name: raw.name });
    }
  }
  fixtures = list;
  return fixtures;
}

export function makeServer(opts = {}) {
  const s = Object.create(LocalServer.prototype);
  s.dim = 0;
  s.tickN = 0;
  s.chunks = new Map();
  s.dimState = {};
  s.chunkVer = 0;
  s._gc = null; s._gcx = 0; s._gcz = 0; s._gcd = 0; s._gcv = -1;
  s.edits = new Map(); s._editsCache = new Map();
  s.dirtyChunks = new Set(); s.evictedChunks = new Map();
  s.waterlogged = new Map(); s.stairShape = new Map();
  s.blocks = BLOCKS; s.itemsData = ITEMS;
  s.stackSize = new Map();
  s.maxDura = new Map();
  for (const b of BLOCKS) if (b && b.id !== undefined) s.stackSize.set(b.id, b.stackSize || 64);
  for (const it of ITEMS) if (it && it.id !== undefined) s.stackSize.set(it.id, it.stackSize || 64);
  s.rules = {
    commandBlockOutput: true, doDaylightCycle: true, doEntityDrops: true,
    doFireTick: true, doMobLoot: true, doMobSpawning: true, doTileDrops: true,
    keepInventory: false, logAdminCommands: true, mobGriefing: true,
    naturalRegeneration: true, randomTickSpeed: 3, reducedDebugInfo: false,
    sendCommandFeedback: true, showDeathMessages: true,
  };
  s.time = 1000; s.age = 0;
  s.pos = { x: 0.5, y: 100, z: 0.5, yaw: 0, pitch: 0, onGround: true };
  s.spawn = { x: 8.5, y: 80, z: 8.5 };
  s.health = 20; s.food = 20; s.sat = 5;
  s.mobs = null; s.drops = new Map(); s.dropsList = [];
  s.carts = null; s.openWin = null;
  s.game = { player: { invulnerable: false }, heldSlot: 0 };
  s.fx = [];
  s.send = (p) => {
    if (!p) return;
    if (p.name === 'named_sound_effect') s.fx.push('snd:' + p.soundName);
    else if (p.name === 'world_event') s.fx.push('we:' + p.effectId);
    else if (p.name === 'block_action') s.fx.push('ba:' + p.byte1);
  };
  const emptyMaps = ['hoppers', 'furnaces', 'disp', 'brews', 'beacons', 'anvils', 'enchants', 'signs', 'chestLoot', 'noteTune', 'cmdb', 'shulkers', 'conduits', 'pots', 'banners', 'jukes'];
  for (const k of emptyMaps) s[k] = new Map();
  const emptySets = ['rsWeighted', 'rsSens', 'rsRails', 'rsHooks', 'rsDetect', 'rsNote'];
  for (const k of emptySets) s[k] = new Set();
  s.rsAnalog = new Map(); s.rsPow = new Map(); s.rsCompLvl = new Map();
  s.rsTorchOut = null; s.rsTorchTog = new Map();
  s.rsFluid = null; s.rsFire = null; s.rsGrow = null;
  s.rsQueue = null; s.rsObsQ = null; s.rsTorchQ = null; s.rsLampQ = null;
  s.rsButtons = null; s.rsDisp = null; s.rsPlatesOn = null; s.rsDirty = null;
  s.fluidPathOverride = opts.rustFluids ? 'auto' : 'js';
  s.redstonePathOverride = opts.rustRedstone ? 'auto' : 'js';
  s.sim = null; s.simFluidOn = false; s.simRedstoneOn = false;
  s._simTables = null;
  // LocalServer side effects that are not part of the sim kernels.
  s.markChunkDirty = () => {};
  s.markDirty = () => {};
  s.checkGravity = () => {};
  s.spawnDrop = (x, y, z, item) => { s.dropsList.push({ x, y, z, id: item && item.id, count: item && item.count }); };
  s.dropForBlock = (id, meta, x, y, z) => { s.dropsList.push({ x, y, z, id, meta }); };
  s.popPaintings = () => {};
  s.popFrames = () => {};
  s.trySpongeAbsorb = () => {};
  s.tryPowderHarden = () => {};
  s.bubbleFix = () => {};
  s.witherRitual = () => {};
  s.golemRitual = () => {};
  s.adjFireGrow = () => {};
  s.schedGrow = () => {};
  s.schedFire = () => {};
  s.getChunk = (cx, cz) => s.chunks.get(s.dim + ':' + cx + ',' + cz) || null;
  s.syncInventory = () => {};
  s.stat = () => {};
  s.chat = () => {};
  return s;
}

export async function initServer(s) {
  if (s.fluidPathOverride !== 'js' || s.redstonePathOverride !== 'js') {
    await s.initSimCore();
  }
  return s;
}

export function resetServer(s, fixture, cloneAll = false) {
  const secs = cloneAll ? fixture.sections.map((x) => (x ? x.slice() : null)) : fixture.sections.slice();
  secs[16] = new Uint16Array(4096); // arena y 192..207; real terrain below stays
  const c = { secs, biomes: fixture.biomes };
  s.chunks.clear();
  s.chunks.set('0:' + fixture.cx + ',' + fixture.cz, c);
  s.chunkVer++;
  if (s.sim && s.sim.resetResident) s.sim.resetResident();
  s._gc = null; s._gcv = -1;
  s.tickN = 0;
  s.rsDirty = null;
  s.rsFluid = null; s.rsFire = null; s.rsGrow = null;
  s.rsQueue = null; s.rsObsQ = null; s.rsTorchQ = null; s.rsLampQ = null;
  s.rsButtons = null; s.rsDisp = null; s.rsPlatesOn = null;
  for (const [k, v] of Object.entries({
    rsAnalog: new Map(), rsCompLvl: new Map(), rsPow: new Map(),
    rsTorchTog: new Map(), cmdb: new Map(), chestLoot: new Map(),
    disp: new Map(), hoppers: new Map(),
  })) s[k] = v;
  for (const k of ['rsWeighted', 'rsSens', 'rsRails', 'rsHooks', 'rsDetect', 'rsNote']) s[k] = new Set();
  s.rsTorchOut = null; s.openWin = null;
  s.sentFx = s.fx = [];
  s.dropsList.length = 0;
  s.edits.clear(); s._editsCache.clear();
  s.dirtyChunks.clear();
  s.waterlogged.clear(); s.stairShape.clear();
  if (s.sim && s.sim.ticks) for (let q = 0; q < 5; q++) s.sim.ticks.clear(q);
  s._arena = { ox: fixture.cx * 16, oz: fixture.cz * 16, y: 200 };
}

export const st = (id, meta = 0) => ((id << 4) | (meta & 15));
export const idOf = (s) => s >> 4;
export const metaOf = (s) => s & 15;

export function rawPut(s, x, y, z, state) {
  const c = s.chunks.values().next().value;
  if (!c) return;
  const si = (y + 64) >> 4;
  let sec = c.secs[si];
  if (!sec) {
    if ((state >> 4) === 0) return;
    sec = c.secs[si] = new Uint16Array(4096);
  }
  sec[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)] = state & 0xffff;
}

export function put(s, x, y, z, state) {
  s.setBlock(x, y, z, state, { noGen: true, noGravity: true, noRS: true, noFluid: true, noFire: true, noGrow: true, noPersist: true });
}
export function putBlock(s, x, y, z, id, meta = 0) { put(s, x, y, z, st(id, meta)); }

export function wakeFluid(s, coords) {
  for (const [x, y, z] of coords) s.adjFluid(x, y, z);
}
export function wakeRedstone(s, coords) {
  const seen = new Set();
  for (const [x, y, z] of coords) {
    const k = x + ',' + y + ',' + z;
    if (seen.has(k)) continue;
    seen.add(k);
    s.notifyRS(x, y, z);
  }
}

export function sectionSnapshot(s) {
  const entries = [...s.chunks.entries()];
  if (!entries.length) return new Uint16Array(4096);
  const c = entries[0][1];
  return c.secs[16] ? c.secs[16].slice() : new Uint16Array(4096);
}

export function sectionHash(sec) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < sec.length; i++) h = Math.imul(h ^ sec[i], 16777619) >>> 0;
  return h;
}

export function queueSnapshot(s) {
  const q = (m) => {
    if (!m) return '';
    return [...m.entries()].map(([k, v]) => k + '|' + (v.until | 0) + '|' + (v.on ? 1 : 0) + '|' + (v.want ? 1 : 0) + '|' + ((v.m | 0))).sort().join(';');
  };
  return {
    fluid: q(s.rsFluid), queue: q(s.rsQueue), obs: q(s.rsObsQ),
    torch: q(s.rsTorchQ), lamp: q(s.rsLampQ),
    analog: s.rsAnalog ? [...s.rsAnalog.entries()].map(([k, v]) => k + '=' + v).sort().join(';') : '',
    comp: s.rsCompLvl ? [...s.rsCompLvl.entries()].map(([k, v]) => k + '=' + v).sort().join(';') : '',
    pow: s.rsPow ? [...s.rsPow.entries()].map(([k, v]) => k + '=' + v).sort().join(';') : '',
    torchOut: s.rsTorchOut ? [...s.rsTorchOut].sort().join(';') : '',
  };
}

export function fullSnapshot(s) {
  const sec = sectionSnapshot(s);
  return {
    stateHash: sectionHash(sec),
    state: sec,
    fx: s.fx.slice(),
    drops: s.dropsList.map((d) => d.x + ',' + d.y + ',' + d.z + ':' + d.id + ':' + (d.meta | 0)).join('|'),
    queues: queueSnapshot(s),
  };
}

export function firstStateDiff(a, b) {
  let n = 0, first = null;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      n++;
      if (!first) {
        const lx = i & 15, lz = (i >> 4) & 15, ly = (i >> 8) & 15;
        first = { x: lx, y: 192 + ly, z: lz, js: a[i], rust: b[i] };
      }
    }
  }
  return { count: n, first };
}
