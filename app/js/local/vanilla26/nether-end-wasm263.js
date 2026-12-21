// nether-end-wasm263.js — live 26.3 Nether and End terrain stages.
//
// The two dimension stages run inside rustcore (`nether26_*` (its chunk call
// runs the 26.3 nether cave carver) and `end26_*`). This bridge compiles each
// stage's density roots into d263 tables in the free core memory between the
// convert scratch (28 MiB .. ~28.48 MiB) and the sim scratch (30 MiB):
// Nether 28.5625..28.9375 MiB, End 29.0625..29.4375 MiB. It runs the native
// chunk stage, converts its 26.3 states/biomes into the engine chunk layout,
// and runs the structures2 overlay on top of the native terrain.
// (The Rust fixed caches live at 24.0625..28 MiB: structures2, structures26,
// terrain26 and physics; convert uses 28..~28.48 MiB and sim starts at 30 MiB.)
// The 26.3 dimension types are both height 256 (min_y 0), sections 4..19
// (y = 0..255). The Nether native stage fills its logical height 128
// (y = 0..127, sections 4..11). The End native stage fills the full dimension
// height 256 (y = 0..255, sections 4..19) with exact 26.3 outer islands and
// End biome selection; End cities still build above the terrain in sections
// 12..19.
//
// The returned generator mirrors the legacy nethergen/endergen shape:
//   { genChunk(cx, cz), seed, structures2Info, structures2Chunk(cx, cz),
//     biomeAtQuart(qx, qy, qz), columns... }
// `genChunk` returns both `sections` (legacy 1.8 cells for gameplay) and
// `sections263` (native 26.3 flattened states for meshing/lighting) plus
// `nativeBiomes` (256 surface 26.3 biome ids) and `nativeBiomeCells` (the raw
// 4x4x4 native biome grid for diagnostics/tests).
//
// If the core exports or the datapack settings are missing, `ready` stays
// false with `info.error` set and the worker/server keeps the legacy JS
// generator for that dimension. Nothing throws out of this module.
import { loadDensityContext263, compileDensity263 } from './density263.js';
import { Xoroshiro263 } from './noise263.js';
import { mcrsSync } from '../../../mcrs/loader.js';
import {
  defaultState263, isAir263, stateWith263,
} from '../../modules/shared.js';
import {
  createLegacyStructures2, resolveBiomeIds263, emptyStructures2Info,
  NETHER_BIOME_IDS, END_BIOME_IDS,
} from './structures2-legacy263.js';
import { hasTemplatePack } from './template263.js';
import { createTemplatePass263 } from './templates-pass263.js';
import { writeBeardifierForWasm } from './density-wasm263.js';

export const DIM_MIN_Y = 0;
export const DIM_HEIGHT = 256; // 26.3 dimension_type height (min_y 0)
export const TERRAIN_MIN_Y = 0;
export const TERRAIN_HEIGHT = 128; // Nether logical height (noise_settings height)
export const END_TERRAIN_HEIGHT = 256; // End fills the full dimension height
const NBLOCKS = 16 * TERRAIN_HEIGHT * 16;
const NCELLS = (TERRAIN_HEIGHT >> 4) * 64;
const END_NBLOCKS = 16 * END_TERRAIN_HEIGHT * 16;
const END_NCELLS = (END_TERRAIN_HEIGHT >> 4) * 64;
const DIM_REGION = 384 * 1024;
// Convert tables + scratch occupy 28 MiB .. ~28.48 MiB; sim starts at 30 MiB.
// Keep both dimension plans out of every fixed Rust arena and convert scratch.
const NETHER_BASE = 28 * 1024 * 1024 + 576 * 1024; // 28.5625 MiB
const END_BASE = 29 * 1024 * 1024 + 64 * 1024; // 29.0625 MiB
const SEED_NAME_BYTES = 4 * 16; // 4 named factories x 4 i32
const STATE_BYTES = 16 * 4;
const GRADIENT = [
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
  1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
  0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
  1, 1, 0, 0, -1, 1, -1, 1, 0, 0, -1, -1,
];

const NETHER_STATE_NAMES = [
  'air', 'netherrack', 'lava', 'bedrock', 'basalt', 'blackstone', 'gravel',
  'soul_sand', 'soul_soil', 'warped_nylium', 'warped_wart_block',
  'crimson_nylium', 'nether_wart_block',
];
const NETHER_SEED_NAMES = [
  'minecraft:bedrock_floor', 'minecraft:bedrock_roof',
  'minecraft:surface', 'minecraft:surface_secondary',
];
const NETHER_MATERIAL_NOISES = [
  'minecraft:patch', 'minecraft:nether_state_selector', 'minecraft:gravel_layer',
  'minecraft:netherrack', 'minecraft:nether_wart', 'minecraft:soul_sand_layer',
  'minecraft:surface', 'minecraft:surface_secondary',
];
const NETHER_BIOME_NAMES = ['nether_wastes', 'soul_sand_valley', 'crimson_forest', 'warped_forest', 'basalt_deltas'];

const align16 = (n) => (n + 15) & ~15;

function bigWords(v) {
  const u = BigInt.asUintN(64, v);
  return [Number(u & 0xffffffffn) | 0, Number((u >> 32n) & 0xffffffffn) | 0];
}

function floorDiv(a, b) {
  return Math.floor(a / b);
}

function asMap(v) {
  if (v instanceof Map) return new Map(v);
  return new Map(Object.entries(v || {}));
}

function asStateTable(opts) {
  const st = (opts && opts.stateTable) ||
    (opts && opts.structures2 && opts.structures2.stateTable) || null;
  if (!st || typeof st.length !== 'number') throw new Error('native dim: state table missing');
  return st;
}

// The shared 26.3 -> 1.8 state table keeps the Overworld golden output
// unchanged, so the Nether/End bridge applies the few legacy gameplay cells
// those dimensions need on a private copy: spawner -> mob_spawner (52),
// nether_portal -> portal (90), and nether_wart age -> meta 0..3.
function dimStateTable(base) {
  const t = new Uint16Array(base);
  try {
    t[defaultState263('spawner')] = (52 << 4);
    const p0 = defaultState263('nether_portal');
    t[p0] = (90 << 4);
    t[p0 + 1] = (90 << 4);
    for (let age = 0; age <= 3; age++) {
      const s = stateWith('nether_wart', { age });
      t[s] = ((115 << 4) | age) & 0xffff;
    }
  } catch {}
  return t;
}

function stateWith(name, props) {
  try {
    if (typeof stateWith263 === 'function') return stateWith263(name, props);
  } catch {}
  return defaultState263(name);
}

// Upload one compiled density plan (d263 tables) at `base`. Mirrors
// dim-harness.mjs/compileFixturePlan exactly, plus the optional caller
// buffers (seed table, states, block/biome output volumes, carver mask).
function uploadPlan(api, base, plan, height, extras) {
  const D = api.mcrsMemory().buffer;
  const layerCount = plan.layerCount;
  const opBytes = plan.ops.length * 4;
  const tblBytes = (plan.intervals.length + plan.splines.length) * 4;
  const stackBytes = plan.stackCount * 8;
  const layerBytes = layerCount * 56;
  const gridBytes = plan.gridCount * 32;
  const valBytes = plan.opCount * 4;
  const dblBytes = plan.doubles.length * 8;
  const gradBytes = GRADIENT.length * 4;
  const permBytes = layerCount * 256;
  const nroots = plan.roots.length;
  const grids = plan.grids.map((g) => {
    const w = Math.ceil(16 / g.cellXZ) + 1;
    const h = Math.ceil(height / g.cellY) + 1;
    return { ...g, w, h, d: w, bytes: w * h * w * 4 };
  });
  const gridValBytes = grids.reduce((s, g) => s + g.bytes, 0);
  const rootBytes = nroots * 4;
  const extraTotal = extras.reduce((s, n) => s + align16(n), 0);
  const total = align16(opBytes) + align16(tblBytes) + align16(stackBytes) +
    align16(layerBytes) + align16(gridBytes) + align16(valBytes) * 2 +
    align16(gradBytes) + align16(dblBytes) + align16(permBytes) +
    grids.reduce((s, g) => s + align16(g.bytes), 0) + align16(rootBytes) + extraTotal;
  if (base + total > D.byteLength) {
    throw new Error('native dim: tables do not fit in core memory (' + total + ')');
  }
  if (base + total > base + DIM_REGION) {
    throw new Error('native dim: tables overlap the next memory region (' + total + ')');
  }
  let ptr = base;
  const alloc = (n) => { const p = ptr; ptr += align16(n); return p; };
  const opsPtr = alloc(opBytes);
  const tblPtr = alloc(tblBytes);
  const stackPtr = alloc(stackBytes);
  const layerPtr = alloc(layerBytes);
  const gridPtr = alloc(gridBytes);
  const valPtr = alloc(valBytes);
  const stampPtr = alloc(valBytes);
  const gradPtr = alloc(gradBytes);
  const dblPtr = alloc(dblBytes);
  const permPtr = alloc(permBytes);
  const gridVals = grids.map((g) => alloc(g.bytes));
  const rootsPtr = alloc(rootBytes);
  const extraPtrs = extras.map((n) => alloc(n));

  const i32 = new Int32Array(D);
  const u8 = new Uint8Array(D);
  const dv = new DataView(D);
  const intervalBytes = plan.intervals.length * 4;
  const ops = plan.ops.slice();
  for (let i = 0; i < plan.opCount; i++) {
    if (ops[i * 16] === 31) ops[i * 16 + 4] += intervalBytes;
  }
  i32.set(ops, opsPtr >> 2);
  i32.set(plan.intervals, tblPtr >> 2);
  i32.set(plan.splines, (tblPtr + intervalBytes) >> 2);
  if (plan.doubles.length) new Float64Array(D, dblPtr, plan.doubles.length).set(plan.doubles);
  new Float32Array(D, gradPtr, GRADIENT.length).set(GRADIENT);
  i32.set(plan.roots, rootsPtr >> 2);

  let permAt = permPtr;
  let layerAt = layerPtr;
  let layerIndex = 0;
  let stackAt = stackPtr;
  for (const stack of plan.stacks) {
    i32[(stackAt >> 2)] = layerIndex;
    i32[(stackAt >> 2) + 1] = stack.layers.length;
    stackAt += 8;
    for (const l of stack.layers) {
      const n = l.noise;
      const smeared = n.fudgeYScale !== undefined;
      u8.set(n.perms, permAt);
      i32[layerAt >> 2] = permAt;
      dv.setFloat64(layerAt + 4, n.offsetX, true);
      dv.setFloat64(layerAt + 12, n.offsetY, true);
      dv.setFloat64(layerAt + 20, n.offsetZ, true);
      dv.setFloat64(layerAt + 28, l.frequency, true);
      dv.setFloat32(layerAt + 36, l.amplitude, true);
      dv.setFloat64(layerAt + 40, smeared ? n.fudgeYScale : 0, true);
      i32[(layerAt + 48) >> 2] = smeared ? 1 : 0;
      permAt += 256;
      layerAt += 56;
      layerIndex++;
    }
  }
  grids.forEach((g, i) => {
    const at = gridPtr + i * 32;
    i32[(at >> 2)] = g.input;
    i32[(at >> 2) + 1] = g.cellXZ;
    i32[(at >> 2) + 2] = g.cellY;
    i32[(at >> 2) + 3] = g.w;
    i32[(at >> 2) + 4] = g.h;
    i32[(at >> 2) + 5] = g.d;
    i32[(at >> 2) + 6] = gridVals[i];
  });
  new Int32Array(D, stampPtr, plan.opCount).fill(0);
  new Float32Array(D, valPtr, plan.opCount).fill(0);

  return {
    D,
    ptrs: { opsPtr, tblPtr, stackPtr, layerPtr, gridPtr, valPtr, stampPtr, gradPtr, dblPtr },
    rootsPtr, nroots, extraPtrs,
  };
}

function writeSeedTable(i32, ptr, rootFactory, names) {
  for (let i = 0; i < names.length; i++) {
    const f = Xoroshiro263.fromHashOf(rootFactory, names[i]).forkPositional();
    const lo = bigWords(f.seedLo), hi = bigWords(f.seedHi);
    i32[(ptr >> 2) + i * 4] = lo[0];
    i32[(ptr >> 2) + i * 4 + 1] = lo[1];
    i32[(ptr >> 2) + i * 4 + 2] = hi[0];
    i32[(ptr >> 2) + i * 4 + 3] = hi[1];
  }
}

function pushTables(api, ptrs) {
  api.d263Setup(ptrs.opsPtr, ptrs.tblPtr, ptrs.stackPtr, ptrs.layerPtr, ptrs.gridPtr,
    ptrs.valPtr, ptrs.stampPtr, ptrs.gradPtr, ptrs.dblPtr);
}

function makeWorldWriter(sections263, cx, cz) {
  return {
    stateAt(x, y, z) {
      if (y < DIM_MIN_Y || y >= DIM_MIN_Y + DIM_HEIGHT) return 0;
      const lx = x - cx * 16, lz = z - cz * 16;
      if (lx < 0 || lx > 15 || lz < 0 || lz > 15) return 0;
      const sec = (y + 64) >> 4;
      if (sec < 4 || sec > 19) return 0;
      const n = sections263[sec];
      if (!n) return 0;
      return n[(((y + 64) & 15) << 8) | (lz << 4) | lx] || 0;
    },
    setState(x, y, z, state263) {
      if (y < DIM_MIN_Y || y >= DIM_MIN_Y + DIM_HEIGHT) return false;
      const lx = x - cx * 16, lz = z - cz * 16;
      if (lx < 0 || lx > 15 || lz < 0 || lz > 15) return false;
      const sec = (y + 64) >> 4;
      if (sec < 4 || sec > 19) return false;
      let n = sections263[sec];
      if (!n) {
        if (isAir263(state263)) return true;
        n = sections263[sec] = new Uint16Array(4096);
      }
      const idx = (((y + 64) & 15) << 8) | (lz << 4) | lx;
      n[idx] = state263;
      return true;
    },
  };
}

function writeColumnBlock(sections263, cx, cz, x, y, z, state263) {
  if (x < cx * 16 || x >= cx * 16 + 16 || z < cz * 16 || z >= cz * 16 + 16) return false;
  if (y < DIM_MIN_Y || y >= DIM_MIN_Y + DIM_HEIGHT) return false;
  const sec = (y + 64) >> 4;
  if (sec < 4 || sec > 19) return false;
  const air = isAir263(state263);
  let n = sections263[sec];
  if (!n) {
    if (air) return true;
    n = sections263[sec] = new Uint16Array(4096);
  }
  const idx = (((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15);
  n[idx] = state263;
  return true;
}

function convertTerrain(raw, stateTable, height = TERRAIN_HEIGHT) {
  const sections263 = new Array(24).fill(null);
  const secCount = height >> 4;
  const blocksLen = 16 * height * 16;
  const present = new Uint8Array(secCount);
  for (let i = 0; i < blocksLen; i++) {
    const s = raw.blocks[i];
    if (!s || isAir263(s)) continue;
    present[(i >> 8) >> 4] = 1;
  }
  for (let sy = 0; sy < secCount; sy++) {
    if (!present[sy]) continue;
    const sec = 4 + sy;
    const n = sections263[sec] = new Uint16Array(4096);
    for (let ly = 0; ly < 16; ly++) {
      const yi = sy * 16 + ly;
      const src = yi << 8;
      const dst = ly << 8;
      for (let col = 0; col < 256; col++) n[dst | col] = raw.blocks[src | col];
    }
  }
  return { sections263 };
}

// 24-section aligned 4x4x4 native biome grid from the dimension raw grid.
function alignedNativeBiomes(raw, terrainHeight, fallback) {
  const out = new Uint8Array(24 * 64);
  out.fill(fallback | 0);
  const secs = Math.min(16, terrainHeight >> 4);
  for (let rs = 0; rs < secs; rs++) {
    const si = 4 + rs;
    if (si >= 24) break;
    if (raw.biomes && raw.biomes.length >= rs * 64 + 64) out.set(raw.biomes.subarray(rs * 64, rs * 64 + 64), si * 64);
  }
  return out;
}

function surfaceFromAlignedBiomes(full, sampleY) {
  const out = new Uint8Array(256);
  const y = Math.max(0, Math.min(255, sampleY | 0));
  const si = Math.max(0, Math.min(23, (y + 64) >> 4));
  const qy = ((y + 64) & 15) >> 2;
  for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
    const cell = (qy << 4) | ((lz >> 2) << 2) | (lx >> 2);
    out[lz * 16 + lx] = full[si * 64 + cell] | 0;
  }
  return out;
}

// ---- Nether ---------------------------------------------------------------

export function createNether263Generator(opts = {}) {
  const seed = opts.seed;
  const info = {
    used: false, error: null, roots: 0, ops: 0, dim: -1,
    minY: DIM_MIN_Y, height: DIM_HEIGHT, terrainHeight: TERRAIN_HEIGHT,
    fillHeight: TERRAIN_HEIGHT, logicalHeight: 128,
  };
  let ready = false;
  let plan = null, ptrs = null, rootsPtr = 0, nroots = 0;
  let blocksPtr = 0, biomesPtr = 0;
  let seedLo = 0, seedHi = 0;
  let debugPtrs = null;
  let states = null;
  let stateTable = null;
  let api = null;
  let seaLevel = 32;
  const rawCache = new Map();
  const baseRawCache = new Map();
  const RAW_MAX = 96;
  let templatePass = null;
  const s2opts = opts && opts.structures2 ? opts.structures2 : null;
  const structuresEnabled = opts.structures !== false;
  const biomeIds = resolveBiomeIds263(opts.biomes263, NETHER_BIOME_IDS);
  const seedN = (Number(seed) | 0);
  const FORT_LATTICE = 24;

  function hash2(x, z, sd) {
    let h = (x * 374761393 + z * 668265263 + sd * 974634) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  }
  function hash3(x, y, z, sd) {
    let h = (Math.imul(x, 374761393) + Math.imul(y, 2246822519) + Math.imul(z, 668265263) + Math.imul(sd, 974634)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  }
  function fortressOriginFor(fx, fz) {
    if (hash2(fx, fz, seedN ^ 0xf07) < 0.5) return null;
    const ox = fx * FORT_LATTICE * 16 + 8 * 16 + Math.floor((hash2(fx, fz, seedN ^ 0xa1) - 0.5) * 128);
    const oz = fz * FORT_LATTICE * 16 + 8 * 16 + Math.floor((hash2(fx, fz, seedN ^ 0xb3) - 0.5) * 128);
    const deckY = 62 + Math.floor(hash2(fx, fz, seedN ^ 0xb2) * 8);
    return { ox, oz, deckY };
  }

  let s2Bridge = null;
  let s2Info = emptyStructures2Info('structures2 bridge not configured');
  if (!structuresEnabled) s2Info = emptyStructures2Info('structures disabled');

  try {
    api = mcrsSync();
    if (!api || api.impl !== 'wasm' || !api.nether26 || typeof api.nether26.chunk !== 'function') {
      throw new Error('core has no nether26 exports');
    }
    const data = opts.data;
    if (!data || !data.settingsNether) throw new Error('nether settings missing (settingsNether)');
    if (!data.density || !data.noise) throw new Error('nether density/noise tables missing');
    stateTable = dimStateTable(asStateTable(opts));
    const ns = data.settingsNether;
    const height = ns.noise && (ns.noise.height | 0);
    const minY = ns.noise && (ns.noise.min_y | 0);
    seaLevel = (ns.noise && (ns.noise.sea_level | 0)) || 32;
    if (height !== TERRAIN_HEIGHT || minY !== TERRAIN_MIN_Y) {
      throw new Error('nether settings height/min_y ' + height + '/' + minY);
    }
    const density = asMap(data.density), noise = asMap(data.noise);
    const defs = new Map(density);
    const router = ns.noise_router || {};
    defs.set('live26/nether/final_density', router.final_density);
    defs.set('live26/nether/temperature', router.temperature);
    defs.set('live26/nether/vegetation', router.vegetation);
    const rootIds = ['live26/nether/final_density', 'live26/nether/temperature', 'live26/nether/vegetation'];
    for (const name of NETHER_MATERIAL_NOISES) {
      if (!noise.has(name)) throw new Error('nether noise missing: ' + name);
      const id = 'live26/nether/n' + rootIds.length;
      defs.set(id, { type: 'minecraft:noise', noise: name, xz_scale: 1, y_scale: 1 });
      rootIds.push(id);
    }
    const ctx = loadDensityContext263({ seed, density: defs, noise });
    plan = compileDensity263(ctx, rootIds);
    info.roots = plan.roots.length;
    info.ops = plan.opCount;
    const up = uploadPlan(api, NETHER_BASE, plan, TERRAIN_HEIGHT,
      [SEED_NAME_BYTES, STATE_BYTES, NBLOCKS * 2, NCELLS]);
    ptrs = up.ptrs;
    debugPtrs = { ptrs: up.ptrs, rootsPtr: up.rootsPtr, extraPtrs: up.extraPtrs };
    rootsPtr = up.rootsPtr;
    nroots = up.nroots;
    const [seedsPtr, statesPtr] = up.extraPtrs;
    blocksPtr = up.extraPtrs[2];
    biomesPtr = up.extraPtrs[3];
    const D = api.mcrsMemory().buffer;
    const i32 = new Int32Array(D);
    states = NETHER_STATE_NAMES.map((n) => defaultState263(n));
    const stateIds = new Int32Array(16);
    for (let i = 0; i < states.length; i++) stateIds[i] = states[i];
    writeSeedTable(i32, seedsPtr, ctx.rootFactory, NETHER_SEED_NAMES);
    i32.set(stateIds, statesPtr >> 2);
    const rc = api.nether26.setup(rootsPtr, nroots, seedsPtr, statesPtr, TERRAIN_MIN_Y, TERRAIN_HEIGHT, seaLevel);
    if (rc !== 0) throw new Error('nether26_setup rc ' + rc);
    const sw = bigWords(BigInt(seed));
    seedLo = sw[0];
    seedHi = sw[1];
    pushTables(api, ptrs);
    ready = true;
    info.used = true;
    info.seedLo = seedLo;
    info.seedHi = seedHi;
  } catch (e) {
    info.error = String((e && e.message) || e);
    ready = false;
  }

  const airState = states ? states[0] : defaultState263('air');
  const bedrockState = states ? states[3] : defaultState263('bedrock');
  const lavaState = states ? states[2] : defaultState263('lava');

  // Final Nether terrain for one chunk. The 26.3 nether final_density ends in
  // a beardifier node (d263 op 33), so set the pieces near this chunk before
  // the Rust call and always clear the global state afterwards.
  function rawFor(cx, cz) {
    if (!ready) throw new Error(info.error || 'nether26 not ready');
    const key = cx + ',' + cz;
    const hit = rawCache.get(key);
    if (hit) {
      rawCache.delete(key);
      rawCache.set(key, hit);
      return hit;
    }
    let beard = null;
    if (templatePass) {
      try { beard = templatePass.beardifierNear(cx, cz, 0); } catch { beard = null; }
    }
    pushTables(api, ptrs);
    writeBeardifierForWasm(api, beard);
    let rc;
    try {
      rc = api.nether26.chunk(seedLo, seedHi, cx | 0, cz | 0, blocksPtr, biomesPtr);
    } finally {
      writeBeardifierForWasm(api, null);
    }
    if (rc !== 0) throw new Error('nether26_chunk rc ' + rc + ' at ' + cx + ',' + cz);
    const D2 = api.mcrsMemory().buffer;
    const raw = {
      blocks: new Uint16Array(D2, blocksPtr, NBLOCKS).slice(),
      biomes: new Uint8Array(D2, biomesPtr, NCELLS).slice(),
    };
    rawCache.set(key, raw);
    if (rawCache.size > RAW_MAX) rawCache.delete(rawCache.keys().next().value);
    return raw;
  }

  // Base Nether terrain without Beardifier: used for structure heights and
  // biome lookups while rawFor is assembling pieces, so those lookups never
  // recurse back into templatePass.beardifierNear.
  function rawBaseFor(cx, cz) {
    if (!ready) throw new Error(info.error || 'nether26 not ready');
    const key = cx + ',' + cz;
    const hit = baseRawCache.get(key);
    if (hit) {
      baseRawCache.delete(key);
      baseRawCache.set(key, hit);
      return hit;
    }
    pushTables(api, ptrs);
    writeBeardifierForWasm(api, null);
    let rc;
    try {
      rc = api.nether26.chunk(seedLo, seedHi, cx | 0, cz | 0, blocksPtr, biomesPtr);
    } finally {
      writeBeardifierForWasm(api, null);
    }
    if (rc !== 0) throw new Error('nether26_chunk rc ' + rc + ' at ' + cx + ',' + cz);
    const D2 = api.mcrsMemory().buffer;
    const raw = {
      blocks: new Uint16Array(D2, blocksPtr, NBLOCKS).slice(),
      biomes: new Uint8Array(D2, biomesPtr, NCELLS).slice(),
    };
    baseRawCache.set(key, raw);
    if (baseRawCache.size > RAW_MAX) baseRawCache.delete(baseRawCache.keys().next().value);
    return raw;
  }

  // First free Nether surface Y (vanilla getFirstFreeHeight(WORLD_SURFACE_WG)):
  // one above the highest non-air block in the column, base terrain only.
  function netherSurfaceHeightAt(x, z) {
    const bx = Math.floor(x), bz = Math.floor(z);
    const cx = floorDiv(bx, 16), cz = floorDiv(bz, 16);
    const raw = rawBaseFor(cx, cz);
    const lx = bx - cx * 16, lz = bz - cz * 16;
    const col = (lz << 4) | lx;
    for (let y = TERRAIN_HEIGHT - 1; y >= 0; y--) {
      const s = raw.blocks[(y << 8) | col] | 0;
      if (s && !isAir263(s)) return y + 1;
    }
    return TERRAIN_MIN_Y;
  }

  function biomeAtQuart(qx, qy, qz) {
    if (!ready) return biomeIds.nether_wastes;
    const cx = floorDiv(qx, 4), cz = floorDiv(qz, 4);
    const lx = qx - cx * 4, lz = qz - cz * 4;
    const cy = Math.max(TERRAIN_MIN_Y, Math.min(TERRAIN_MIN_Y + TERRAIN_HEIGHT - 1, qy * 4));
    const sy = Math.max(0, Math.min(7, Math.floor((cy - TERRAIN_MIN_Y) / 16)));
    const qyl = Math.max(0, Math.min(3, (cy - TERRAIN_MIN_Y - sy * 16) >> 2));
    const raw = rawBaseFor(cx, cz);
    return raw.biomes[((sy * 4 + qyl) << 4) + (lz << 2) + lx] | 0;
  }

  // structures2 height provider: markers in native blocks using the legacy
  // Nether convention (ignored: air/bedrock/lava; floor from y=40, top from 127).
  function heightChunk(cx, cz) {
    const raw = rawBaseFor(cx, cz);
    const blocks = new Uint16Array(16 * 128 * 16);
    for (let col = 0; col < 256; col++) {
      let floor = 40, top = 0;
      for (let y = 40; y < 128; y++) {
        const s = raw.blocks[(y << 8) | col];
        if (!s || isAir263(s) || s === bedrockState || s === lavaState) continue;
        floor = y;
        break;
      }
      for (let y = 127; y >= 0; y--) {
        const s = raw.blocks[(y << 8) | col];
        if (!s || isAir263(s) || s === bedrockState || s === lavaState) continue;
        top = y;
        break;
      }
      blocks[(floor << 8) | col] = 1;
      blocks[(top << 8) | col] = 1;
    }
    return { blocks, minY: 0, height: 128 };
  }

  if (structuresEnabled && s2opts) {
    s2Bridge = createLegacyStructures2({
      dim: 1, seed, tables: s2opts.tables, stateTable,
      js: s2opts.js === true, biomeAtQuart, heightChunk,
    });
    s2Info = s2Bridge.info;
    if (s2Bridge.ready && hasTemplatePack() && typeof s2Bridge.setTemplateMode === 'function') {
      s2Bridge.setTemplateMode(true);
      templatePass = createTemplatePass263({
        seed, primaryCtx: null, s2Bridge,
        surfaceHeightAt: netherSurfaceHeightAt,
        minY: DIM_MIN_Y, height: DIM_HEIGHT, dim: 1,
        startYForS2: (sid, px, pz, rec) => (
          sid === 'minecraft:bastion_remnant' ? 33 : (rec && rec.BB ? rec.BB[1] : 32)),
      });
    }
  }

  const nBrick = defaultState263('nether_bricks');
  const nFence = defaultState263('nether_brick_fence');
  const nSoulSand = defaultState263('soul_sand');
  const nWart3 = stateWith('nether_wart', { age: 3 });
  const nSpawner = defaultState263('spawner');

  function fortSet(sections263, cx, cz, x, y, z, state263) {
    return writeColumnBlock(sections263, cx, cz, x, y, z, state263);
  }
  function fortGet(sections263, raw, cx, cz, x, y, z) {
    if (x < cx * 16 || x >= cx * 16 + 16 || z < cz * 16 || z >= cz * 16 + 16) return 0;
    if (y < TERRAIN_MIN_Y || y >= TERRAIN_HEIGHT) return 0;
    const sec = (y + 64) >> 4;
    const s = sections263[sec];
    if (s) return s[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)] | 0;
    return raw.blocks[((y - TERRAIN_MIN_Y) << 8) | ((z & 15) << 4) | (x & 15)] | 0;
  }
  function isSolidNether(s) {
    return !!s && !isAir263(s) && s !== lavaState;
  }

  // Legacy fortress fallback, only when structures2 is off/failing (same
  // trigger as the legacy generator). Writes both native and legacy cells.
  function applyLegacyFortress(sections263, raw, cx, cz, starts) {
    const lfx = Math.floor(cx / FORT_LATTICE), lfz = Math.floor(cz / FORT_LATTICE);
    for (let dfx = -1; dfx <= 1; dfx++) for (let dfz = -1; dfz <= 1; dfz++) {
      const f = fortressOriginFor(lfx + dfx, lfz + dfz);
      if (!f) continue;
      const { ox, oz, deckY } = f;
      if (cx * 16 + 15 < ox - 21 || cx * 16 > ox + 21 || cz * 16 + 15 < oz - 21 || cz * 16 > oz + 21) continue;
      const set = (x, y, z, s) => fortSet(sections263, cx, cz, x, y, z, s);
      const onDeck = (x, z) =>
        (x >= ox - 20 && x <= ox + 20 && z >= oz - 8 && z <= oz + 8) ||
        (x >= ox - 6 && x <= ox + 6 && z >= oz - 20 && z <= oz + 20);
      const onEdge = (x, z) =>
        (x === ox - 20 || x === ox + 20 || z === oz - 8 || z === oz + 8 ||
         x === ox - 6 || x === ox + 6 || z === oz - 20 || z === oz + 20) && onDeck(x, z);
      for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) {
        const x = cx * 16 + lx, z = cz * 16 + lz;
        if (!onDeck(x, z)) continue;
        set(x, deckY, z, nBrick);
        for (let y = deckY + 1; y <= deckY + 4; y++) set(x, y, z, airState);
        for (let y = deckY - 1; y >= deckY - 28 && y > 4; y--) {
          const cur = fortGet(sections263, raw, cx, cz, x, y, z);
          if (isSolidNether(cur)) break;
          set(x, y, z, nBrick);
        }
        if (onEdge(x, z)) set(x, deckY + 1, z, nFence);
      }
      const sp1 = [ox - 12, deckY + 1, oz], sp2 = [ox + 12, deckY + 1, oz];
      for (const [sx, sy, sz] of [sp1, sp2]) {
        if (sx >= cx * 16 && sx < cx * 16 + 16 && sz >= cz * 16 && sz < cz * 16 + 16)
          set(sx, sy, sz, nSpawner);
      }
      if (Math.floor(ox / 16) === cx && Math.floor(oz / 16) === cz) {
        starts['minecraft:fortress'] = {
          id: 'minecraft:fortress', ChunkX: cx, ChunkZ: cz,
          BB: [ox - 21, deckY, oz - 21, ox + 21, deckY + 4, oz + 21],
          Children: [], pieces: [], reference: { x: ox, y: deckY, z: oz },
        };
      }
      for (let dx = 0; dx < 3; dx++) for (let dz = 0; dz < 3; dz++) {
        const x = ox + 14 + dx, z = oz + 4 + dz;
        if (x < cx * 16 || x >= cx * 16 + 16 || z < cz * 16 || z >= cz * 16 + 16) continue;
        set(x, deckY, z, nSoulSand);
        set(x, deckY + 1, z, nWart3);
      }
    }
  }

  function genChunk(cx, cz) {
    if (!ready) throw new Error(info.error || 'nether26 not ready');
    const raw = rawFor(cx, cz);
    const { sections263 } = convertTerrain(raw, stateTable, TERRAIN_HEIGHT);
    const starts = {};
    if (structuresEnabled) {
      let placed = false;
      if (s2Bridge && s2Bridge.ready) {
        const world = makeWorldWriter(sections263, cx, cz);
        placed = s2Bridge.placeChunk(0, cx, cz, world);
        if (placed) {
          if (templatePass) templatePass.paintChunk(world, cx, cz, { ctxIndex: 0 });
          for (const start of s2Bridge.startsForChunk(cx, cz)) starts[start.id] = start;
        }
      }
      if (!placed) applyLegacyFortress(sections263, raw, cx, cz, starts);
    }
    const biomes263 = alignedNativeBiomes(raw, TERRAIN_HEIGHT, raw.biomes && raw.biomes[0] || 8);
    const biomes = surfaceFromAlignedBiomes(biomes263, seaLevel);
    return {
      sections263,
      biomes, biomes263, nativeBiomes: biomes, nativeBiomeCells: raw.biomes.slice(),
      minY: DIM_MIN_Y, height: DIM_HEIGHT, stateFormat: 'mc263',
      structures: { starts, References: {} },
      fast: false,
    };
  }

  return {
    info,
    get ready() { return ready; },
    fail(e) { info.error = String((e && e.message) || e); ready = false; },
    seed, dim: -1, minY: DIM_MIN_Y, height: DIM_HEIGHT,
    terrainMinY: TERRAIN_MIN_Y, terrainHeight: TERRAIN_HEIGHT,
    fillHeight: TERRAIN_HEIGHT,
    logicalHeight: 128, seaLevel,
    genChunk,
    _rawFor: rawFor,
    _templatePass: () => templatePass,
    _debug: debugPtrs,
    biomeAtQuart,
    heightChunk,
    structures2Info: s2Info,
    structures2Chunk: (cx, cz) => (s2Bridge && s2Bridge.chunkStats
      ? s2Bridge.chunkStats(cx, cz) : { chunks: 0, placed: 0, blocks: 0, starts: 0 }),
    fortressOriginFor,
    fortLattice: FORT_LATTICE,
    biomeIds,
  };
}

// ---- End ------------------------------------------------------------------

export function createEnd263Generator(opts = {}) {
  const seed = opts.seed;
  const info = {
    used: false, error: null, roots: 0, ops: 0, dim: 1,
    minY: DIM_MIN_Y, height: DIM_HEIGHT, terrainHeight: END_TERRAIN_HEIGHT,
    fillHeight: END_TERRAIN_HEIGHT, logicalHeight: 256, version: 2,
    outerIslands: 'vanilla26.3', biomeSource: 'vanilla26.3-erosion',
  };
  let ready = false;
  let plan = null, ptrs = null, rootsPtr = 0, nroots = 0;
  let blocksPtr = 0, biomesPtr = 0;
  let seedLo = 0, seedHi = 0;
  let debugPtrs = null;
  let api = null;
  let stateTable = null;
  let airState = 0;
  const rawCache = new Map();
  const RAW_MAX = 96;
  const s2opts = opts && opts.structures2 ? opts.structures2 : null;
  const structuresEnabled = opts.structures !== false;
  const biomeIds = resolveBiomeIds263(opts.biomes263, END_BIOME_IDS);
  const seedBig = BigInt.asUintN(64, BigInt(seed));
  const R = 44;
  const pillars = [];
  {
    let r = (Number(seed) >>> 0) || 1;
    const rnd = () => (r = (Math.imul(r, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + rnd() * 0.3;
      const d = 14 + Math.floor(rnd() * 26);
      const h = 6 + Math.floor(rnd() * 18);
      pillars.push({ x: Math.round(Math.cos(a) * d), z: Math.round(Math.sin(a) * d), h });
    }
  }

  let s2Bridge = null;
  let s2Info = emptyStructures2Info('structures2 bridge not configured');
  if (!structuresEnabled) s2Info = emptyStructures2Info('structures disabled');

  try {
    api = mcrsSync();
    if (!api || api.impl !== 'wasm' || !api.end26 || typeof api.end26.chunk !== 'function') {
      throw new Error('core has no end26 exports');
    }
    const data = opts.data;
    if (!data || !data.settingsEnd) throw new Error('end settings missing (settingsEnd)');
    if (!data.density) throw new Error('end density tables missing');
    stateTable = dimStateTable(asStateTable(opts));
    const ns = data.settingsEnd;
    const height = ns.noise && (ns.noise.height | 0);
    const minY = ns.noise && (ns.noise.min_y | 0);
    if (height !== TERRAIN_HEIGHT || minY !== TERRAIN_MIN_Y) {
      throw new Error('end settings height/min_y ' + height + '/' + minY);
    }
    const density = asMap(data.density), noise = asMap(data.noise);
    if (!density.has('minecraft:end/base_3d_noise')) throw new Error('end base density root missing');
    const rootIds = ['minecraft:end/base_3d_noise'];
    const ctx = loadDensityContext263({ seed, density, noise });
    plan = compileDensity263(ctx, rootIds);
    info.roots = plan.roots.length;
    info.ops = plan.opCount;
    const up = uploadPlan(api, END_BASE, plan, END_TERRAIN_HEIGHT,
      [END_NBLOCKS * 2, END_NCELLS]);
    ptrs = up.ptrs;
    debugPtrs = { ptrs: up.ptrs, rootsPtr: up.rootsPtr, extraPtrs: up.extraPtrs };
    rootsPtr = up.rootsPtr;
    nroots = up.nroots;
    blocksPtr = up.extraPtrs[0];
    biomesPtr = up.extraPtrs[1];
    airState = defaultState263('air');
    const endStone = defaultState263('end_stone');
    const sw = bigWords(seedBig);
    seedLo = sw[0];
    seedHi = sw[1];
    const rc = api.end26.setup(seedLo, seedHi, plan.roots[0], endStone, airState);
    if (rc !== 0) throw new Error('end26_setup rc ' + rc);
    pushTables(api, ptrs);
    ready = true;
    info.used = true;
    info.seedLo = seedLo;
    info.seedHi = seedHi;
  } catch (e) {
    info.error = String((e && e.message) || e);
    ready = false;
  }

  function rawFor(cx, cz) {
    if (!ready) throw new Error(info.error || 'end26 not ready');
    const key = cx + ',' + cz;
    const hit = rawCache.get(key);
    if (hit) {
      rawCache.delete(key);
      rawCache.set(key, hit);
      return hit;
    }
    pushTables(api, ptrs);
    // End structures have no terrain_adaptation in 26.3; always clear the
    // shared d263 Beardifier so no Overworld pieces can leak into End terrain.
    writeBeardifierForWasm(api, null);
    let rc;
    try {
      rc = api.end26.chunk(cx | 0, cz | 0, blocksPtr, biomesPtr);
    } finally {
      writeBeardifierForWasm(api, null);
    }
    if (rc !== 0) throw new Error('end26_chunk rc ' + rc + ' at ' + cx + ',' + cz);
    const D2 = api.mcrsMemory().buffer;
    const raw = {
      blocks: new Uint16Array(D2, blocksPtr, END_NBLOCKS).slice(),
      biomes: new Uint8Array(D2, biomesPtr, END_NCELLS).slice(),
    };
    rawCache.set(key, raw);
    if (rawCache.size > RAW_MAX) rawCache.delete(rawCache.keys().next().value);
    return raw;
  }

  // Native 26.3 End biome source: 4x4x4 quart cells over the full 256 height
  // (64 quart-y cells, index ((iyCell * 4 + qz) * 4 + qx)).
  function biomeAtQuart(qx, qy, qz) {
    if (!ready) return biomeIds.the_end;
    const cx = floorDiv(qx, 4), cz = floorDiv(qz, 4);
    const lx = qx - cx * 4, lz = qz - cz * 4;
    const cy = Math.max(TERRAIN_MIN_Y,
      Math.min(TERRAIN_MIN_Y + END_TERRAIN_HEIGHT - 1, qy * 4));
    const sy = Math.max(0, Math.min((END_TERRAIN_HEIGHT >> 4) - 1,
      Math.floor((cy - TERRAIN_MIN_Y) / 16)));
    const qyl = Math.max(0, Math.min(3, (cy - TERRAIN_MIN_Y - sy * 16) >> 2));
    const raw = rawFor(cx, cz);
    return raw.biomes[((sy * 4 + qyl) << 4) + (lz << 2) + lx] | 0;
  }

  function columnTopRaw(raw, lx, lz) {
    const col = (lz << 4) | lx;
    for (let y = END_TERRAIN_HEIGHT - 1; y >= 0; y--) {
      const s = raw.blocks[(y << 8) | col];
      if (s && !isAir263(s)) return y;
    }
    return -1;
  }
  function columnTop(x, z) {
    if (!ready) return -1;
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    const raw = rawFor(cx, cz);
    return columnTopRaw(raw, x - cx * 16, z - cz * 16);
  }

  function heightChunk(cx, cz) {
    const raw = rawFor(cx, cz);
    const blocks = new Uint16Array(16 * 256 * 16);
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const top = columnTopRaw(raw, lx, lz);
        if (top >= 0) blocks[(top << 8) | ((lz << 4) | lx)] = 1;
      }
    }
    return { blocks, minY: 0, height: 256 };
  }

  let templatePass = null;
  if (structuresEnabled && s2opts) {
    s2Bridge = createLegacyStructures2({
      dim: 2, seed, tables: s2opts.tables, stateTable,
      js: s2opts.js === true, biomeAtQuart, heightChunk,
    });
    s2Info = s2Bridge.info;
    if (s2Bridge.ready && hasTemplatePack() && typeof s2Bridge.setTemplateMode === 'function') {
      s2Bridge.setTemplateMode(true);
      templatePass = createTemplatePass263({
        seed, primaryCtx: null, s2Bridge,
        surfaceHeightAt: () => 64,
        minY: DIM_MIN_Y, height: DIM_HEIGHT, dim: 2,
        startYForS2: (sid, px, pz, rec) => (rec && rec.BB ? rec.BB[1] : 64),
      });
    }
  }

  const endStone = defaultState263('end_stone');
  const obsidian = defaultState263('obsidian');
  const bedrock = defaultState263('bedrock');
  const endPortal = defaultState263('end_portal');

  function genChunk(cx, cz) {
    if (!ready) throw new Error(info.error || 'end26 not ready');
    const raw = rawFor(cx, cz);
    const { sections263 } = convertTerrain(raw, stateTable, END_TERRAIN_HEIGHT);
    const x0 = cx * 16, z0 = cz * 16;
    // Precompute native terrain tops of this chunk for the overlays.
    const tops = new Int16Array(256);
    for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
      tops[(lz << 4) | lx] = columnTopRaw(raw, lx, lz);
    }
    for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) {
      const x = x0 + lx, z = z0 + lz;
      const d = Math.hypot(x, z);
      const top = tops[(lz << 4) | lx];
      const set = (y, s) => writeColumnBlock(sections263, cx, cz, x, y, z, s);
      // Obsidian pillars (same 10 columns as the legacy generator), extended
      // down to the native terrain top so none float above the island.
      for (const p of pillars) {
        const dx = x - p.x, dz = z - p.z;
        if (dx >= -1 && dx <= 1 && dz >= -1 && dz <= 1 && d < R) {
          const y0 = top >= 0 ? Math.min(62, top + 1) : 62;
          for (let y = y0; y < 62 + p.h; y++) set(y, obsidian);
        }
      }
      // Exit fountain: end-stone support from native terrain up to y=62,
      // bedrock bowl at y=63/64 and the end portal at (2,64,2).
      if (Math.abs(x - 2) + Math.abs(z - 2) <= 4 && d < R) {
        if (top >= 0 && top < 62) {
          for (let y = top + 1; y <= 62; y++) set(y, endStone);
        }
        set(63, bedrock);
        if (Math.abs(x - 2) <= 1 && Math.abs(z - 2) <= 1 && !(x === 2 && z === 2)) set(64, bedrock);
        if (x === 2 && z === 2) set(64, endPortal);
      }
      // Obsidian entry platform at x=100,y=48 (arrival point away from island).
      if (Math.abs(x - 100) <= 2 && Math.abs(z) <= 2) {
        set(48, obsidian);
        for (let y = 49; y <= 51; y++) set(y, airState);
      }
    }
    const starts = {};
    if (structuresEnabled && s2Bridge && s2Bridge.ready) {
      const world = makeWorldWriter(sections263, cx, cz);
      if (s2Bridge.placeChunk(0, cx, cz, world)) {
        if (templatePass) templatePass.paintChunk(world, cx, cz, { ctxIndex: 0 });
        for (const start of s2Bridge.startsForChunk(cx, cz)) starts[start.id] = start;
      }
    }
    const biomes263 = alignedNativeBiomes(raw, END_TERRAIN_HEIGHT, raw.biomes && raw.biomes[0] || 9);
    const biomes = surfaceFromAlignedBiomes(biomes263, 0);
    return {
      sections263,
      biomes, biomes263, nativeBiomes: biomes, nativeBiomeCells: raw.biomes.slice(),
      minY: DIM_MIN_Y, height: DIM_HEIGHT, stateFormat: 'mc263',
      structures: { starts, References: {} },
      fast: false,
    };
  }

  return {
    info,
    get ready() { return ready; },
    fail(e) { info.error = String((e && e.message) || e); ready = false; },
    seed, dim: 1, minY: DIM_MIN_Y, height: DIM_HEIGHT,
    terrainMinY: TERRAIN_MIN_Y, terrainHeight: END_TERRAIN_HEIGHT,
    fillHeight: END_TERRAIN_HEIGHT, logicalHeight: 256,
    genChunk,
    _rawFor: rawFor,
    _debug: debugPtrs,
    biomeAtQuart,
    heightChunk,
    columnTop,
    pillars,
    structures2Info: s2Info,
    structures2Chunk: (cx, cz) => (s2Bridge && s2Bridge.chunkStats
      ? s2Bridge.chunkStats(cx, cz) : { chunks: 0, placed: 0, blocks: 0, starts: 0 }),
    biomeIds,
  };
}
