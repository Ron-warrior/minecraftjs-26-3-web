#!/usr/bin/env node
// build-terrain-tables.mjs — compile the 26.3 terrain stage data into one
// compact binary the Rust core reads at start-up.
//
// The terrain stage is data driven: an aquifer made of density functions, a
// material rule/condition tree, and three carver configs. This tool reads the
// same datapack JSON the JS path reads (app/data/gen263.json), flattens those
// three tables into fixed-size int records, and writes:
//
//   app/data/mc263-terrain.bin
//
// The file is committed. `node tools/build-share.mjs` (and `npm run build`)
// regenerates it; `tools/build-gen263-data.mjs` embeds its bytes into
// app/data/gen263.json as base64 so the page and the workers can hand the
// tables to the core without another request.
//
// Layout (little endian):
//   u8[4] "T263"
//   u32   version (1)
//   u32   nScalars (16)
//   i32   scalars[16]
//   u32   nRecords;  i32 records[nRecords * 16]
//   u32   nPool;     i32 pool[nPool]
//   u32   nNames;    then per name: u32 len + utf8 bytes   (random_name list)
//   u32   nBiomeIds; i32 biomeIds[nBiomeIds]               (param row -> biome id)
//   u32   nCarvers;  i32 carvers[nCarvers * 64]            (cave, cave_extra, canyon)
//   u32   nRoots;    then per root: u32 kind, u32 len, utf8 bytes
//                    kind 0 = density function JSON, 1 = density function id,
//                    2 = noise registry name
//
// Scalars: 0..9 state ids (stone, water, lava, bedrock, grass, mycelium, dirt,
// plus nAir and 3 air ids), 14 = grid count placeholder, 15 spare. minY, height
// and sea level stay runtime parameters: the engine window can move them.
//
// Run: node tools/build-terrain-tables.mjs [--quiet]
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const QUIET = process.argv.includes('--quiet');
const read = (p) => JSON.parse(readFileSync(resolve(ROOT, p), 'utf8'));

export const REC = 16;

// Rule record kinds.
export const R_NULL = 0, R_SEQ = 1, R_COND = 2, R_BLOCK = 3, R_ORE = 4, R_COND_AS_RULE = 6;
// Condition record kinds.
export const C_FALSE = 64, C_NOT = 65, C_BIOME = 66, C_STONE_DEPTH = 67,
  C_WATER = 68, C_Y_ABOVE = 69, C_GRADIENT = 70, C_NOISE = 71,
  C_ABOVE_PRELIM = 72, C_HOLE = 73, C_STEEP = 74, C_TEMPERATURE = 75;
// Carver slots (64 i32 each).
export const CARVER_NAMES = [
  'minecraft:cave', 'minecraft:cave_extra_underground', 'minecraft:canyon',
];
// Anchor modes.
export const A_ABSOLUTE = 0, A_ABOVE_BOTTOM = 1, A_BELOW_TOP = 2;

const f32bits = (v) => {
  const buf = new ArrayBuffer(4);
  new Float32Array(buf)[0] = Math.fround(v);
  return new Int32Array(buf)[0];
};

/**
 * Compile the overworld terrain tables.
 * @param {object} [data] app/data/gen263.json (read from disk when omitted)
 */
export function compileTerrainTables(data) {
  const gen = data || read('app/data/gen263.json');
  const blocksData = read('app/data/mc263-blocks.json');
  const biomeData = read('app/data/mc263-biomes.json');

  // defaultState263(name) is the block's `defaultState`, not its first state
  // id (deepslate's default is its y-axis state, grass_block's is snowy=false).
  const stateId = new Map();
  for (const b of blocksData.blocks) stateId.set(b.name, b.defaultState);
  const airId = new Map();
  for (const b of blocksData.blocks) if (['air', 'cave_air', 'void_air'].includes(b.name)) airId.set(b.name, b.minStateId);
  const idForBlock = (name) => {
    const bare = String(name).replace('minecraft:', '');
    const id = stateId.get(bare);
    if (id === undefined) throw new Error('unknown block ' + name);
    return id;
  };
  const biomeId = new Map();
  for (const b of biomeData.biomes) {
    biomeId.set(b.name, b.id);
    biomeId.set('minecraft:' + b.name, b.id);
  }
  const idForBiome = (name) => {
    const id = biomeId.get(name);
    if (id === undefined) throw new Error('unknown biome ' + name);
    return id;
  };

  const rules = gen.rules;
  const conditions = gen.conditions;
  const records = [];
  const pool = [];
  const names = [];
  const nameIndex = new Map();
  const roots = [];
  const rootIndex = new Map();

  function addName(name) {
    let i = nameIndex.get(name);
    if (i === undefined) {
      i = names.length;
      names.push(name);
      nameIndex.set(name, i);
    }
    return i;
  }
  function addRoot(kind, text) {
    const key = kind + ':' + text;
    let i = rootIndex.get(key);
    if (i === undefined) {
      i = roots.length;
      roots.push({ kind, text });
      rootIndex.set(key, i);
    }
    return i;
  }
  function addDensityRoot(id) { return addRoot(1, id); }
  function addNoiseRoot(name) { return addRoot(2, name); }
  function addJsonRoot(json) { return addRoot(0, JSON.stringify(json)); }

  // Fixed random-name slots (Rust reads these three by index).
  addName('minecraft:ore');
  addName('minecraft:surface');
  addName('minecraft:aquifer');

  // Fixed root slots. Both sides rely on this prefix:
  //   0 final_density, 1..6 climate, 7 preliminary_surface_level,
  //   8..13 aquifer nodes (barrier, floodedness, spread, lava, exclusion,
  //   surface_level), 14 surface noise, 15 surface_secondary noise.
  addDensityRoot('minecraft:overworld/final_density');
  for (const id of [
    'minecraft:overworld/temperature', 'minecraft:overworld/vegetation',
    'minecraft:overworld/continents', 'minecraft:overworld/erosion',
    'minecraft:overworld/depth', 'minecraft:overworld/ridges',
  ]) addDensityRoot(id);
  addDensityRoot('minecraft:overworld/preliminary_surface_level');
  const aq = gen.settings.aquifers || {};
  for (const k of ['barrier', 'fluid_level_floodedness', 'fluid_level_spread', 'lava', 'exclusion', 'surface_level']) {
    addJsonRoot(aq[k]);
  }
  addNoiseRoot('minecraft:surface');
  addNoiseRoot('minecraft:surface_secondary');

  if (roots.length !== 16) throw new Error('root prefix changed: ' + roots.length);

  const rec = (kind, vals) => {
    const a = new Array(REC).fill(0);
    a[0] = kind;
    for (let i = 0; i < vals.length; i++) a[i + 1] = vals[i] | 0;
    records.push(a);
    return records.length - 1;
  };
  const pushPool = (items) => {
    const start = pool.length;
    for (const v of items) pool.push(v | 0);
    return start;
  };

  function anchor(a) {
    if (typeof a === 'number') return [A_ABSOLUTE, a | 0];
    if (a && typeof a === 'object') {
      if ('absolute' in a) return [A_ABSOLUTE, a.absolute | 0];
      if ('above_bottom' in a) return [A_ABOVE_BOTTOM, a.above_bottom | 0];
      if ('below_top' in a) return [A_BELOW_TOP, a.below_top | 0];
    }
    throw new Error('bad anchor ' + JSON.stringify(a));
  }

  const ruleMemo = new Map();
  const condMemo = new Map();

  function compileRuleByName(name) {
    if (ruleMemo.has(name)) return ruleMemo.get(name);
    let idx;
    if (!Object.prototype.hasOwnProperty.call(rules, name)) {
      if (Object.prototype.hasOwnProperty.call(conditions, name)) {
        idx = rec(R_COND_AS_RULE, [compileConditionByName(name)]);
      } else {
        idx = rec(R_NULL, []);
      }
    } else {
      idx = compileRule(rules[name]);
    }
    ruleMemo.set(name, idx);
    return idx;
  }

  function compileRule(node) {
    if (node === undefined || node === null) return rec(R_NULL, []);
    if (typeof node === 'string') return compileRuleByName(node);
    if (ruleMemo.has(node)) return ruleMemo.get(node);
    const type = String(node.type || '').replace('minecraft:', '');
    let idx;
    switch (type) {
      case 'sequence': {
        const kids = (node.sequence || []).map(compileRule);
        const start = pushPool(kids);
        idx = rec(R_SEQ, [kids.length, start]);
        break;
      }
      case 'condition':
        idx = rec(R_COND, [compileCondition(node.if_true), compileRule(node.then_run)]);
        break;
      case 'block':
        idx = rec(R_BLOCK, [idForBlock(node.result_state)]);
        break;
      case 'ore_vein': {
        const d = addDensityRoot(node.density);
        const r = addDensityRoot(node.richness);
        const f = addDensityRoot(node.filler_gap);
        idx = rec(R_ORE, [
          d, r, f,
          idForBlock(node.raw_ore_block), idForBlock(node.ore_block),
          idForBlock(node.filler_block), f32bits(node.raw_ore_chance),
        ]);
        break;
      }
      case 'bandlands':
        // The JS material context has no bandlands function in this build, so
        // the rule evaluates to null. Keep the same answer.
        idx = rec(R_NULL, []);
        break;
      default:
        idx = rec(R_NULL, []);
        break;
    }
    ruleMemo.set(node, idx);
    return idx;
  }

  function compileConditionByName(name) {
    const hit = condMemo.get(name);
    if (hit !== undefined) return hit;
    const idx = compileCondition(conditions[name]);
    condMemo.set(name, idx);
    return idx;
  }

  function compileCondition(c) {
    if (c === undefined || c === null) return rec(C_FALSE, []);
    if (typeof c === 'string') return compileConditionByName(c);
    if (condMemo.has(c)) return condMemo.get(c);
    const type = String(c.type || '').replace('minecraft:', '');
    let idx;
    switch (type) {
      case 'not':
        idx = rec(C_NOT, [compileCondition(c.invert)]);
        break;
      case 'biome': {
        const list = Array.isArray(c.biome_is) ? c.biome_is : [c.biome_is];
        const ids = [...new Set(list.map(idForBiome))].sort((a, b) => a - b);
        const start = pushPool(ids);
        idx = rec(C_BIOME, [start, ids.length]);
        break;
      }
      case 'stone_depth':
        idx = rec(C_STONE_DEPTH, [
          c.surface_type === 'ceiling' ? 1 : 0, c.add_surface_depth ? 1 : 0,
          c.secondary_depth_range | 0, c.offset | 0,
        ]);
        break;
      case 'water':
        idx = rec(C_WATER, [
          c.add_stone_depth ? 1 : 0, c.offset | 0, c.surface_depth_multiplier | 0,
        ]);
        break;
      case 'y_above': {
        const a = anchor(c.anchor);
        idx = rec(C_Y_ABOVE, [
          c.add_stone_depth ? 1 : 0, a[0], a[1], c.surface_depth_multiplier | 0,
        ]);
        break;
      }
      case 'vertical_gradient': {
        const t = anchor(c.true_at_and_below);
        const f = anchor(c.false_at_and_above);
        idx = rec(C_GRADIENT, [t[0], t[1], f[0], f[1], addName(c.random_name)]);
        break;
      }
      case 'noise_threshold':
        idx = rec(C_NOISE, [
          addNoiseRoot(c.noise), c.is_3d ? 1 : 0,
          f32bits(c.min_threshold), f32bits(c.max_threshold),
        ]);
        break;
      case 'above_preliminary_surface':
        idx = rec(C_ABOVE_PRELIM, []);
        break;
      case 'hole':
        idx = rec(C_HOLE, []);
        break;
      case 'steep':
        idx = rec(C_STEEP, []);
        break;
      case 'temperature':
        idx = rec(C_TEMPERATURE, []);
        break;
      default:
        idx = rec(C_FALSE, []);
        break;
    }
    condMemo.set(c, idx);
    return idx;
  }

  // Root rule: minecraft:overworld. Children compile first, so the root record
  // is not record 0; the runtime gets its index in scalar 15.
  const rootRule = compileRuleByName('minecraft:overworld');

  // ---- carvers -----------------------------------------------------------
  function floatProvider(p) {
    if (p === undefined || p === null) return [0, 0, 0, 0];
    if (typeof p === 'number') return [0, f32bits(p), 0, 0];
    const t = String(p.type || 'minecraft:constant').replace('minecraft:', '');
    if (t === 'constant') return [0, f32bits(p.value), 0, 0];
    if (t === 'uniform') return [1, f32bits(p.min_inclusive), f32bits(p.max_exclusive), 0];
    if (t === 'trapezoid') return [2, f32bits(p.min), f32bits(p.max), f32bits(p.plateau)];
    throw new Error('carver float provider ' + p.type);
  }
  function intProvider(p) {
    if (p === undefined || p === null) return [0, 0, 0];
    const t = String(p.type || 'minecraft:uniform').replace('minecraft:', '');
    if (t === 'constant') return [0, (p.value ?? p.min_inclusive ?? 0) | 0, 0];
    if (t === 'very_biased_to_bottom') return [2, p.min_inclusive | 0, p.max_inclusive | 0];
    return [1, p.min_inclusive | 0, p.max_inclusive | 0];
  }
  function heightProvider(p) {
    if (p === undefined || p === null) return [0, A_ABSOLUTE, 0, A_ABSOLUTE, 0];
    const t = String(p.type || '').replace('minecraft:', '');
    if (t === 'constant') {
      const a = anchor(p.value);
      return [0, a[0], a[1], A_ABSOLUTE, 0];
    }
    const lo = anchor(p.min_inclusive);
    const hi = anchor(p.max_inclusive);
    return [1, lo[0], lo[1], hi[0], hi[1]];
  }

  const carvers = new Array(CARVER_NAMES.length * 64).fill(0);
  CARVER_NAMES.forEach((name, ci) => {
    const cfg = gen.carvers[name];
    const at = ci * 64;
    if (!cfg) return;
    carvers[at] = 1;
    carvers[at + 1] = cfg.type === 'minecraft:canyon' ? 1 : 0;
    carvers[at + 2] = f32bits(cfg.probability);
    const put = (slot, vals) => { for (let i = 0; i < vals.length; i++) carvers[at + slot + i] = vals[i]; };
    const count = intProvider(cfg.count);
    put(3, count);
    const y = heightProvider(cfg.y);
    put(6, y);
    put(11, floatProvider(cfg.horizontal_radius_multiplier));
    put(15, floatProvider(cfg.vertical_radius_multiplier));
    put(19, cfg.start_vertical_radius_multiplier
      ? floatProvider(cfg.start_vertical_radius_multiplier) : [0, f32bits(1), 0, 0]);
    put(23, cfg.floor_level ? floatProvider(cfg.floor_level) : [0, f32bits(-1), 0, 0]);
    put(27, floatProvider(cfg.room_vertical_radius_multiplier));
    put(31, floatProvider(cfg.thickness));
    carvers[at + 35] = cfg.weird_thickness_bias ? 1 : 0;
    const shape = cfg.shape || {};
    put(36, floatProvider(shape.distance_factor));
    put(40, floatProvider(shape.horizontal_radius_factor));
    put(44, floatProvider(shape.thickness));
    put(48, floatProvider(cfg.vertical_rotation));
    put(52, floatProvider(shape.y_scale));
    carvers[at + 56] = shape.width_smoothness | 0;
    carvers[at + 57] = f32bits(shape.vertical_radius_default_factor ?? 0);
    carvers[at + 58] = f32bits(shape.vertical_radius_center_factor ?? 0);
    // probability is kept in full f64 precision: JS compares nextFloat() with
    // the JSON number, not with an f32.
    {
      const dv = new DataView(new ArrayBuffer(8));
      dv.setFloat64(0, +cfg.probability, true);
      carvers[at + 59] = dv.getInt32(0, true);
      carvers[at + 60] = dv.getInt32(4, true);
    }
  });

  // ---- biome ids per parameter row --------------------------------------
  const biomeIds = gen.biomeParameters.map((p) => idForBiome(p[0]));

  // ---- scalars -----------------------------------------------------------
  const airBlocks = ['air', 'cave_air', 'void_air'].map((n) => airId.get(n));
  const scalars = new Array(16).fill(0);
  scalars[0] = idForBlock('stone');
  scalars[1] = idForBlock('water');
  scalars[2] = idForBlock('lava');
  scalars[3] = idForBlock('bedrock');
  scalars[4] = idForBlock('grass_block');
  scalars[5] = idForBlock('mycelium');
  scalars[6] = idForBlock('dirt');
  scalars[7] = airBlocks.length;
  scalars[8] = airBlocks[0];
  scalars[9] = airBlocks[1];
  scalars[10] = airBlocks[2];
  scalars[15] = rootRule;

  return { scalars, records, pool, names, biomeIds, carvers, roots };
}

/** Serialize the compiled tables into the .bin byte layout. */
export function encodeTerrainTables(t) {
  const chunks = [];
  const u32 = (v) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v >>> 0, true);
    chunks.push(b);
  };
  const i32 = (v) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v | 0, true);
    chunks.push(b);
  };
  const text = (s) => {
    const b = new TextEncoder().encode(s);
    u32(b.length);
    chunks.push(b);
  };
  chunks.push(new TextEncoder().encode('T263'));
  u32(1);
  u32(t.scalars.length);
  for (const v of t.scalars) i32(v);
  u32(t.records.length);
  for (const r of t.records) for (let i = 0; i < REC; i++) i32(r[i]);
  u32(t.pool.length);
  for (const v of t.pool) i32(v);
  u32(t.names.length);
  for (const n of t.names) text(n);
  u32(t.biomeIds.length);
  for (const v of t.biomeIds) i32(v);
  u32(t.carvers.length / 64);
  for (const v of t.carvers) i32(v);
  u32(t.roots.length);
  for (const r of t.roots) { u32(r.kind); text(r.text); }
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** Read back the binary layout (used by the runtime bridge and tests). */
export function decodeTerrainTables(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder();
  let p = 0;
  const magic = dec.decode(bytes.subarray(0, 4));
  if (magic !== 'T263') throw new Error('terrain tables: bad magic');
  p = 4;
  const version = dv.getUint32(p, true); p += 4;
  if (version !== 1) throw new Error('terrain tables: version ' + version);
  const nScalars = dv.getUint32(p, true); p += 4;
  const scalars = new Int32Array(nScalars);
  for (let i = 0; i < nScalars; i++) { scalars[i] = dv.getInt32(p, true); p += 4; }
  const nRecords = dv.getUint32(p, true); p += 4;
  const records = new Int32Array(nRecords * REC);
  for (let i = 0; i < records.length; i++) { records[i] = dv.getInt32(p, true); p += 4; }
  const nPool = dv.getUint32(p, true); p += 4;
  const pool = new Int32Array(nPool);
  for (let i = 0; i < nPool; i++) { pool[i] = dv.getInt32(p, true); p += 4; }
  const nNames = dv.getUint32(p, true); p += 4;
  const names = [];
  for (let i = 0; i < nNames; i++) {
    const len = dv.getUint32(p, true); p += 4;
    names.push(dec.decode(bytes.subarray(p, p + len))); p += len;
  }
  const nBiomeIds = dv.getUint32(p, true); p += 4;
  const biomeIds = new Int32Array(nBiomeIds);
  for (let i = 0; i < nBiomeIds; i++) { biomeIds[i] = dv.getInt32(p, true); p += 4; }
  const nCarvers = dv.getUint32(p, true); p += 4;
  const carvers = new Int32Array(nCarvers * 64);
  for (let i = 0; i < carvers.length; i++) { carvers[i] = dv.getInt32(p, true); p += 4; }
  const nRoots = dv.getUint32(p, true); p += 4;
  const roots = [];
  for (let i = 0; i < nRoots; i++) {
    const kind = dv.getUint32(p, true); p += 4;
    const len = dv.getUint32(p, true); p += 4;
    roots.push({ kind, text: dec.decode(bytes.subarray(p, p + len)) }); p += len;
  }
  if (p !== bytes.length) throw new Error('terrain tables: trailing bytes');
  return { scalars, records, pool, names, biomeIds, carvers, roots };
}

export const TERRAIN_BIN_PATH = 'app/data/mc263-terrain.bin';

export function buildTerrainTables() {
  const t = compileTerrainTables();
  const bytes = encodeTerrainTables(t);
  writeFileSync(resolve(ROOT, TERRAIN_BIN_PATH), bytes);
  return { bytes, tables: t };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const { bytes, tables } = buildTerrainTables();
  if (!QUIET) {
    console.log(`terrain tables: ${TERRAIN_BIN_PATH} ${bytes.length} bytes, ` +
      `${tables.records.length} records, ${tables.pool.length} pool, ` +
      `${tables.roots.length} roots, ${tables.names.length} random names, ` +
      `${tables.biomeIds.length} biome rows, 3 carvers`);
  }
}
