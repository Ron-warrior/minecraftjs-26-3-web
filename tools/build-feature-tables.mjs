// build-feature-tables.mjs — compile the 26.3 placed-feature data into a
// compact binary the Rust core reads (app/data/mc263-features.bin).
//
// Input: the same datapack JSON the JS feature path reads (app/data/gen263.json:
// features, placed, providers, featureTags, featureOrder) plus the block
// registry (app/data/mc263-blocks.json) and the biome registry
// (app/data/mc263-biomes.json).
//
// Output: one little-endian file. Nothing in it is Mojang code: it is the
// registry data the game ships as JSON, re-encoded as integers.
//
//   magic "F263" | u32 version | u32 nScalars | i32 scalars[]
//   u32 nStrings | (u32 len, bytes)*
//   u32 nStates  | u16 stateBlock[nStates]
//   u32 nBlocks  | (u32 name, u32 min, u32 max, u32 def, u32 nProps, u32 propsOff)*
//   u32 nProps   | (u32 name, u32 type, u32 numValues, u32 valuesOff)*
//   u32 nPropValues | u32 propValues[]
//   u32 nStateFlags | u8 stateFlags[nStates]
//   u32 nHmFlags | u8 hmFlags[nStates]
//   u32 nTagWords | u32 tagMask[nStates * nTagWords]
//   u32 nTags | u32 tagName[nTags]
//   u32 nProviders | (u32 name, u32 node)*
//   u32 nNodes | i32 nodes[nNodes * 12]
//   u32 nDoubles | f64 doubles[]
//   u32 nInts | i32 ints[]
//   u32 nPlaced | (u32 featureNode, u32 modOff, u32 modCount, u32 flags)*
//   u32 nBiomeRows | u32 nBiomeWords | u32 nBiomeRowIds | u32 biomeRow[nBiomeRowIds]
//   u32 biomeMasks[nBiomeRows * nBiomeWords]
//
// Node kinds are listed in rustcore/src/features.rs (same order).
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('../', import.meta.url).pathname);
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

const gen = read('app/data/gen263.json');
const blocks263 = read('app/data/mc263-blocks.json');
const biomes263 = read('app/data/mc263-biomes.json');

const features = new Map(Object.entries(gen.features));
const placed = new Map(Object.entries(gen.placed));
const providers = new Map(Object.entries(gen.providers || {}));
const rawTags = new Map(Object.entries(gen.featureTags || {}));
const biomeFeatures = gen.featureOrder.biomeFeatures;

// ---- string table ------------------------------------------------------
const strings = [];
const strIdx = new Map();
const S = (s) => {
  const key = String(s);
  let i = strIdx.get(key);
  if (i === undefined) { i = strings.length; strings.push(key); strIdx.set(key, i); }
  return i;
};

// ---- block / state tables ---------------------------------------------
const blockList = blocks263.blocks;
const stateCount = blockList.reduce((m, b) => Math.max(m, b.maxStateId + 1), 0);
const stateBlock = new Uint16Array(stateCount);
for (const b of blockList) for (let s = b.minStateId; s <= b.maxStateId; s++) stateBlock[s] = b.id;
const byName = new Map(blockList.map((b) => [b.name, b]));
const blockById = new Map(blockList.map((b) => [b.id, b]));

const blockNameIdx = new Int32Array(blockList.length);
const blockMin = new Int32Array(blockList.length);
const blockMax = new Int32Array(blockList.length);
const blockDef = new Int32Array(blockList.length);
const blockNProps = new Int32Array(blockList.length);
const blockPropsOff = new Int32Array(blockList.length);
const props = []; // {name, type, numValues, valuesOff}
const propValues = [];
for (const b of blockList) {
  blockNameIdx[b.id] = S(b.name);
  blockMin[b.id] = b.minStateId;
  blockMax[b.id] = b.maxStateId;
  blockDef[b.id] = b.defaultState;
  const schema = b.states || [];
  blockNProps[b.id] = schema.length;
  blockPropsOff[b.id] = props.length;
  for (const p of schema) {
    const valuesOff = propValues.length;
    if (p.type === 'bool') { propValues.push(S('true'), S('false')); }
    else for (const v of p.values || []) propValues.push(S(String(v)));
    props.push({ name: S(p.name), type: p.type === 'bool' ? 0 : 1, numValues: p.num_values, valuesOff });
  }
}

// state flags: bit0 air, bit1 solid (boundingBox block), bit2 blocksMotion,
// bit3 water fluid, bit4 lava fluid, bit5 leaf
const LEAF_NAMES = new Set(['oak_leaves', 'birch_leaves', 'spruce_leaves', 'jungle_leaves',
  'acacia_leaves', 'dark_oak_leaves', 'mangrove_leaves', 'cherry_leaves', 'pale_oak_leaves',
  'azalea_leaves', 'flowering_azalea_leaves']);
const WATER_FLUID_BLOCKS = new Set(['water', 'bubble_column', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant']);
const stateFlags = new Uint8Array(stateCount);
for (const b of blockList) {
  const air = b.name === 'air' || b.name === 'cave_air' || b.name === 'void_air';
  const solid = b.boundingBox === 'block';
  const motion = !air && b.name !== 'water' && b.name !== 'lava' && solid;
  const water = WATER_FLUID_BLOCKS.has(b.name);
  const lava = b.name === 'lava';
  const leaf = LEAF_NAMES.has(b.name);
  const f = (air ? 1 : 0) | (solid ? 2 : 0) | (motion ? 4 : 0) | (water ? 8 : 0) | (lava ? 16 : 0) | (leaf ? 32 : 0);
  for (let s = b.minStateId; s <= b.maxStateId; s++) stateFlags[s] = f;
}

// ---- tags --------------------------------------------------------------
// Resolve like features263.loadBlockTags263: a tag value may be a block name
// or "#other_tag".
// Only the tags the compiled nodes and the runtime predicates ask for are
// stored: index 0..7 are fixed (canSurvive + heightmaps), the rest are added
// on first use while compiling.
const tagList = ['minecraft:supports_vegetation', 'minecraft:supports_mangrove_propagule',
  'minecraft:dirt', 'minecraft:sand', 'minecraft:supports_small_dripleaf',
  'minecraft:blocks_motion_in_heightmap', 'minecraft:blocks_motion_in_heightmap_no_leaves',
  'minecraft:air'];
const tagIndex = new Map(tagList.map((t, i) => [t, i]));
const tagOf = (t) => {
  const name = String(t).replace(/^#/, '');
  let i = tagIndex.get(name);
  if (i === undefined) { i = tagList.length; tagList.push(name); tagIndex.set(name, i); }
  return i;
};
const resolvedTags = new Map();
const resolveTag = (tag, seen = new Set()) => {
  if (resolvedTags.has(tag)) return resolvedTags.get(tag);
  if (seen.has(tag)) return new Set();
  seen.add(tag);
  const out = new Set();
  for (const v of rawTags.get(tag) || []) {
    if (String(v).startsWith('#')) for (const b of resolveTag(String(v).slice(1), seen)) out.add(b);
    else out.add(String(v).replace(/^minecraft:/, ''));
  }
  resolvedTags.set(tag, out);
  return out;
};
// tagMask is built after compilation, when the tag list is final (see below).

// heightmap flags, same six types and same predicate as features263.heightmapFlags
const HM_TYPES = ['OCEAN_FLOOR_WG', 'WORLD_SURFACE_WG', 'OCEAN_FLOOR', 'WORLD_SURFACE',
  'MOTION_BLOCKING', 'MOTION_BLOCKING_NO_LEAVES'];
const hmFlags = new Uint8Array(stateCount);
{
  const motionTag = resolvedTags.get('minecraft:blocks_motion_in_heightmap');
  const motionNoLeavesTag = resolvedTags.get('minecraft:blocks_motion_in_heightmap_no_leaves');
  for (const b of blockList) {
    const air = b.name === 'air' || b.name === 'cave_air' || b.name === 'void_air';
    const solid = b.boundingBox === 'block' && b.name !== 'water' && b.name !== 'lava';
    const fluid = WATER_FLUID_BLOCKS.has(b.name) || b.name === 'lava';
    const motionHit = motionTag ? (motionTag.has(b.name) ? 1 : 0) : (solid ? 1 : 0);
    const noLeavesHit = motionNoLeavesTag ? (motionNoLeavesTag.has(b.name) ? 1 : 0)
      : (LEAF_NAMES.has(b.name) ? 0 : (solid ? 1 : 0));
    const f = motionHit | ((air ? 0 : 1) << 1) | (motionHit << 2) | ((air ? 0 : 1) << 3)
      | ((motionHit | (fluid ? 1 : 0)) << 4) | ((noLeavesHit | (fluid ? 1 : 0)) << 5);
    for (let s = b.minStateId; s <= b.maxStateId; s++) hmFlags[s] = f;
  }
}

// ---- node tables -------------------------------------------------------
const nodes = [];
const doubles = [];
const ints = [];
const D = (v) => { doubles.push(Number(v)); return doubles.length - 1; };
const L = (arr) => { const off = ints.length; for (const v of arr) ints.push(v | 0); return off; };
const N = (kind, ...fields) => {
  const idx = nodes.length / 12;
  const rec = new Array(12).fill(0);
  rec[0] = kind;
  for (let i = 0; i < fields.length; i++) rec[1 + i] = fields[i] | 0;
  nodes.push(...rec);
  return idx;
};

const K = {
  NONE: 0, INT_CONST: 1, INT_UNIFORM: 2, INT_BIASED: 3, INT_VBIASED: 4, INT_TRAPEZOID: 5,
  INT_CLAMPED: 6, INT_CLAMPED_NORMAL: 7, INT_WEIGHTED: 8,
  HEIGHT_CONST: 9, HEIGHT_UNIFORM: 10, HEIGHT_TRAPEZOID: 11, HEIGHT_VBIASED: 12, HEIGHT_BIASED: 13,
  STATE_CONST: 14, STATE_WEIGHTED: 15, STATE_RANDOMIZED: 16, STATE_RULE_BASED: 17,
  RULE_TAG: 18, RULE_BLOCK: 19, RULE_HEIGHT: 20, RULE_ALL: 21, RULE_ANY: 22, RULE_NOT: 23,
  PRED_TRUE: 24, PRED_FALSE: 25, PRED_BLOCKS: 26, PRED_TAG: 27, PRED_FLUIDS: 28, PRED_SOLID: 29,
  PRED_STURDY: 30, PRED_INSIDE_BOUNDS: 31, PRED_REPLACEABLE: 32, PRED_WOULD_SURVIVE: 33,
  PRED_UNOBSTRUCTED: 34, PRED_BIOMES: 35, PRED_ALL: 36, PRED_ANY: 37, PRED_NOT: 38,
  MOD_COUNT: 39, MOD_RARITY: 40, MOD_IN_SQUARE: 41, MOD_HEIGHT_RANGE: 42, MOD_HEIGHTMAP: 43,
  MOD_BLOCK_PRED: 44, MOD_SURF_REL: 45, MOD_OFFSET: 46, MOD_ENV_SCAN: 47, MOD_SURF_WATER: 48,
  MOD_COUNT_LAYER: 49, MOD_NOISE_THRESH: 50, MOD_NOISE_COUNT: 51, MOD_FIXED: 52, MOD_BIOME: 53,
  F_ORE: 54, F_DISK: 55, F_SIMPLE: 56, F_COLUMN: 57, F_MULTIFACE: 58, F_VINES: 59,
  F_VEGPATCH: 60, F_SPRING: 61, F_MAGMA: 62,
  F_SEL_RANDOM: 63, F_SEL_WEIGHTED: 64, F_SEL_SIMPLE: 65, F_SEL_BOOL: 66, F_SEQUENCE: 67,
};

const HM_INDEX = Object.fromEntries(HM_TYPES.map((t, i) => [t, i]));
const DIR_INDEX = { up: 0, down: 1, north: 2, south: 3, west: 4, east: 5 };
const ANCHOR = { absolute: 0, above_bottom: 1, below_top: 2, relative_to_sea_level: 3 };

const unsupported = new Map(); // reason -> count
const noteUnsupported = (why) => unsupported.set(why, (unsupported.get(why) || 0) + 1);
// A data node the JS feature path does not implement either: the placed
// feature is skipped entirely (unsupported), not an error.
class Unsup extends Error {}
const unsup = (why) => { noteUnsupported(why); return new Unsup(why); };

function anchorOf(a) {
  if (typeof a === 'number') return [0, a | 0];
  if (a && 'absolute' in a) return [ANCHOR.absolute, a.absolute | 0];
  if (a && 'above_bottom' in a) return [ANCHOR.above_bottom, a.above_bottom | 0];
  if (a && 'below_top' in a) return [ANCHOR.below_top, a.below_top | 0];
  if (a && 'relative_to_sea_level' in a) return [ANCHOR.relative_to_sea_level, a.relative_to_sea_level | 0];
  throw new Error('unknown vertical anchor ' + JSON.stringify(a));
}

function compileIntProvider(p) {
  if (typeof p === 'number') return N(K.INT_CONST, p);
  const type = p.type || (p.min_inclusive !== undefined || p.min !== undefined ? 'minecraft:uniform' : 'minecraft:constant');
  switch (type) {
    case 'minecraft:constant': return N(K.INT_CONST, p.value | 0);
    case 'minecraft:uniform':
      return N(K.INT_UNIFORM, p.min_inclusive | 0, p.max_inclusive | 0);
    case 'minecraft:clamped': {
      const src = compileIntProvider(p.source);
      return N(K.INT_CLAMPED, src, p.min_inclusive | 0, p.max_inclusive | 0);
    }
    case 'minecraft:clamped_normal': {
      const src = N(K.NONE);
      return N(K.INT_CLAMPED_NORMAL, src, (p.min_inclusive ?? p.min) | 0, (p.max_inclusive ?? p.max) | 0,
        D(Number(p.mean ?? 0)), D(Number(p.deviation ?? 1)));
    }
    case 'minecraft:biased_to_bottom':
      return N(K.INT_BIASED, (p.min_inclusive ?? p.min) | 0, (p.max_inclusive ?? p.max) | 0, (p.inner ?? 1) | 0);
    case 'minecraft:very_biased_to_bottom':
      return N(K.INT_VBIASED, (p.min_inclusive ?? p.min) | 0, (p.max_inclusive ?? p.max) | 0, (p.inner ?? 1) | 0);
    case 'minecraft:trapezoid':
      return N(K.INT_TRAPEZOID, (p.min ?? p.min_inclusive) | 0, (p.max ?? p.max_inclusive) | 0, p.plateau | 0);
    case 'minecraft:weighted_list': {
      const flat = [];
      for (const e of p.distribution) flat.push(e.weight | 0, compileIntProvider(e.data));
      return N(K.INT_WEIGHTED, L(flat), p.distribution.length);
    }
    default: throw unsup('int provider ' + type);
  }
}

function compileHeightProvider(p) {
  const [mnk, mnv] = anchorOf(p.min_inclusive);
  const [mxk, mxv] = anchorOf(p.max_inclusive);
  switch (p.type) {
    case 'minecraft:constant': return N(K.HEIGHT_CONST, mnk, mnv);
    case 'minecraft:uniform': return N(K.HEIGHT_UNIFORM, mnk, mnv, mxk, mxv);
    case 'minecraft:trapezoid': return N(K.HEIGHT_TRAPEZOID, mnk, mnv, mxk, mxv, p.plateau | 0);
    case 'minecraft:very_biased_to_bottom':
      return N(K.HEIGHT_VBIASED, mnk, mnv, mxk, mxv, (p.inner ?? 1) | 0);
    case 'minecraft:biased_to_bottom':
      return N(K.HEIGHT_BIASED, mnk, mnv, mxk, mxv, (p.inner ?? 1) | 0);
    default: throw new Error('height provider ' + p.type);
  }
}

function stateForName(name) {
  const b = byName.get(String(name).replace(/^minecraft:/, ''));
  if (!b) throw new Error('unknown block ' + name);
  return b.defaultState;
}
function stateWith(name, propsObj) {
  const b = byName.get(String(name).replace(/^minecraft:/, ''));
  if (!b) throw new Error('unknown block ' + name);
  const schema = b.states || [];
  if (!schema.length) return b.defaultState;
  let index = 0;
  for (let i = 0; i < schema.length; i++) {
    const p = schema[i];
    let stride = 1;
    for (let j = i + 1; j < schema.length; j++) stride *= schema[j].num_values;
    let pos = 0;
    if (p.type === 'bool') {
      let v = propsObj[p.name];
      if (v === undefined) v = valueOfState(b.defaultState, p.name);
      pos = (v === true || v === 'true') ? 0 : 1;
    } else {
      let v = propsObj[p.name];
      if (v === undefined) v = valueOfState(b.defaultState, p.name);
      pos = (p.values || []).indexOf(String(v));
      if (pos < 0) throw new Error('bad ' + name + '.' + p.name + ' = ' + v);
    }
    index += pos * stride;
  }
  return b.minStateId + index;
}
function valueOfState(state, propName) {
  const b = blockById.get(stateBlock[state]);
  let index = state - b.minStateId;
  for (const p of b.states || []) {
    let stride = 1;
    for (const q of (b.states || []).slice((b.states || []).indexOf(p) + 1)) stride *= q.num_values;
    const pos = Math.floor(index / stride) % p.num_values;
    if (p.name === propName) return p.type === 'bool' ? (pos === 0 ? 'true' : 'false') : (p.values || [])[pos];
  }
  return undefined;
}

function compileStateProvider(p) {
  if (p == null) return N(K.NONE);
  if (typeof p === 'string') {
    const id = p.startsWith('minecraft:') ? p : 'minecraft:' + p;
    const named = providers.get(id);
    if (named) return compileStateProvider(named);
    return N(K.STATE_CONST, stateForName(id));
  }
  if (p.id) {
    const name = String(p.id).replace(/^minecraft:/, '');
    return N(K.STATE_CONST, p.properties ? stateWith(name, p.properties) : stateForName(name));
  }
  switch (p.type) {
    case 'minecraft:simple_state_provider':
      return compileStateProvider(p.state);
    case 'minecraft:weighted_state_provider':
    case 'minecraft:weighted': {
      const entries = p.entries || [];
      const flat = [];
      for (const e of entries) flat.push(e.weight | 0, compileStateProvider(e.data));
      return N(K.STATE_WEIGHTED, L(flat), entries.length);
    }
    case 'minecraft:randomized_int_state_provider':
    case 'minecraft:randomized_int':
      return N(K.STATE_RANDOMIZED, compileStateProvider(p.source), compileIntProvider(p.values), S(p.property));
    case 'minecraft:rule_based_state_provider':
    case 'minecraft:rule_based': {
      const flat = [];
      for (const rule of p.rules || []) flat.push(compileBlockPredicate(rule.if_true), compileStateProvider(rule.then));
      return N(K.STATE_RULE_BASED, L(flat), (p.rules || []).length,
        p.fallback ? compileStateProvider(p.fallback) : N(K.NONE));
    }
        default: throw unsup('state provider ' + p.type);
  }
}

function compileRuleTest(r) {
  if (!r) return N(K.PRED_FALSE);
  switch (r.predicate_type) {
    case 'minecraft:tag_match': return N(K.RULE_TAG, tagOf(r.tag));
    case 'minecraft:block_match': return N(K.RULE_BLOCK, S(String(r.block).replace(/^minecraft:/, '')));
    case 'minecraft:height_match':
      return N(K.RULE_HEIGHT, r.min_inclusive ?? -2147483648, r.max_inclusive ?? 2147483647);
    case 'minecraft:all_of': return N(K.RULE_ALL, L(r.rules.map(compileRuleTest)), r.rules.length);
    case 'minecraft:any_of': return N(K.RULE_ANY, L(r.rules.map(compileRuleTest)), r.rules.length);
    case 'minecraft:not': return N(K.RULE_NOT, compileRuleTest(r.rule));
    default: throw new Error('rule test ' + r.predicate_type);
  }
}

function nameList(list) {
  const arr = Array.isArray(list) ? list : [list];
  const flat = [];
  for (const v of arr) {
    const s = String(v);
    if (s.startsWith('#')) flat.push(1, tagOf(s.slice(1)));
    else flat.push(0, S(s.replace(/^minecraft:/, '')));
  }
  return [L(flat), arr.length];
}

function compileBlockPredicate(p) {
  if (!p) return N(K.PRED_TRUE);
  const idx = compileBlockPredicateRaw(p);
  // Every block predicate carries a Vec3i offset the test applies before it
  // reads the world (testBlockPredicate263 offsets pos once at the top).
  const o = p.offset;
  if (o) {
    const ox = Array.isArray(o) ? (o[0] | 0) : (o.x | 0);
    const oy = Array.isArray(o) ? (o[1] | 0) : (o.y | 0);
    const oz = Array.isArray(o) ? (o[2] | 0) : (o.z | 0);
    if (ox || oy || oz) {
      nodes[idx * 12 + 9] = ox;
      nodes[idx * 12 + 10] = oy;
      nodes[idx * 12 + 11] = oz;
    }
  }
  return idx;
}

function compileBlockPredicateRaw(p) {
  switch (p.type) {
    case 'minecraft:true': return N(K.PRED_TRUE);
    case 'minecraft:false': return N(K.PRED_FALSE);
    case 'minecraft:matching_blocks': {
      const [off, n] = nameList(p.blocks);
      return N(K.PRED_BLOCKS, off, n);
    }
    case 'minecraft:matching_block_tag':
      return N(K.PRED_TAG, tagOf(p.tag));
    case 'minecraft:matching_fluids': {
      const [off, n] = nameList(p.fluids);
      return N(K.PRED_FLUIDS, off, n);
    }
    case 'minecraft:solid': return N(K.PRED_SOLID);
    case 'minecraft:has_sturdy_face': return N(K.PRED_STURDY);
    case 'minecraft:inside_world_bounds': return N(K.PRED_INSIDE_BOUNDS);
    case 'minecraft:replaceable': return N(K.PRED_REPLACEABLE);
    case 'minecraft:would_survive': {
      const s = p.state;
      let name, propsObj;
      if (typeof s === 'string') name = s.replace(/^minecraft:/, '');
      else {
        const nm = s.id || s.Name || s.state?.Name || s.state?.id;
        name = String(nm).replace(/^minecraft:/, '');
        propsObj = s.properties || s.Properties;
      }
      return N(K.PRED_WOULD_SURVIVE, propsObj ? stateWith(name, propsObj) : stateForName(name));
    }
    case 'minecraft:unobstructed': return N(K.PRED_UNOBSTRUCTED);
    case 'minecraft:matching_biomes': {
      const arr = Array.isArray(p.biomes) ? p.biomes : [p.biomes];
      const flat = arr.map((b) => S(String(b).replace(/^minecraft:/, '')));
      return N(K.PRED_BIOMES, L(flat), arr.length);
    }
    case 'minecraft:all_of': {
      const arr = p.predicates || [];
      return N(K.PRED_ALL, L(arr.map(compileBlockPredicate)), arr.length);
    }
    case 'minecraft:any_of': {
      const arr = p.predicates || [];
      return N(K.PRED_ANY, L(arr.map(compileBlockPredicate)), arr.length);
    }
    case 'minecraft:not': return N(K.PRED_NOT, compileBlockPredicate(p.predicate));
    default: throw unsup('predicate ' + p.type);
  }
}

function compileModifier(m) {
  switch (m.type) {
    case 'minecraft:count': return N(K.MOD_COUNT, compileIntProvider(m.count));
    case 'minecraft:rarity_filter': return N(K.MOD_RARITY, D(Number(m.chance)));
    case 'minecraft:in_square': return N(K.MOD_IN_SQUARE);
    case 'minecraft:height_range': return N(K.MOD_HEIGHT_RANGE, compileHeightProvider(m.height));
    case 'minecraft:heightmap': return N(K.MOD_HEIGHTMAP, HM_INDEX[m.heightmap] ?? 0);
    case 'minecraft:block_predicate_filter': return N(K.MOD_BLOCK_PRED, compileBlockPredicate(m.predicate));
    case 'minecraft:surface_relative_threshold_filter':
      return N(K.MOD_SURF_REL, HM_INDEX[m.heightmap] ?? 0,
        m.min_inclusive ?? -2147483648, m.max_inclusive ?? 2147483647);
    case 'minecraft:offset':
      return N(K.MOD_OFFSET, compileIntProvider(m.x), compileIntProvider(m.y), compileIntProvider(m.z));
    case 'minecraft:environment_scan':
      return N(K.MOD_ENV_SCAN, m.direction_of_search === 'up' ? 1 : -1, m.max_steps | 0,
        compileBlockPredicate(m.allowed_search_condition || { type: 'minecraft:true' }),
        compileBlockPredicate(m.target_condition));
    case 'minecraft:surface_water_depth_filter': return N(K.MOD_SURF_WATER, m.max_water_depth | 0);
    case 'minecraft:count_on_every_layer': return N(K.MOD_COUNT_LAYER, compileIntProvider(m.count));
    case 'minecraft:noise_threshold_count':
      return N(K.MOD_NOISE_THRESH, D(Number(m.noise_level)), m.below_noise | 0, m.above_noise | 0);
    case 'minecraft:noise_based_count':
      return N(K.MOD_NOISE_COUNT, D(Number(m.noise_factor)), D(Number(m.noise_offset || 0)),
        D(Number(m.noise_to_count_ratio)));
    case 'minecraft:fixed_placement': {
      const flat = [];
      for (const p of m.positions || []) {
        const bp = Array.isArray(p) ? p : [p.x, p.y, p.z];
        flat.push(bp[0] | 0, bp[1] | 0, bp[2] | 0);
      }
      return N(K.MOD_FIXED, L(flat), (m.positions || []).length);
    }
    case 'minecraft:biome': return N(K.MOD_BIOME);
    default: throw unsup('modifier ' + m.type);
  }
}

// ---- placed features ---------------------------------------------------
const placedEntries = []; // {featureNode, mods, supported}
const placedIndex = new Map(); // placed id -> index
const inlineIndex = new Map(); // JSON key -> index

function compileFeature(config) {
  if (!config) return -1;
  switch (config.type) {
    case 'minecraft:ore': {
      const flat = [];
      for (const t of config.targets || []) {
        flat.push(compileRuleTest(t.target), stateForName(t.state));
      }
      return N(K.F_ORE, config.size | 0, D(Math.fround(config.discard_chance_on_air_exposure || 0)),
        L(flat), (config.targets || []).length);
    }
    case 'minecraft:disk':
      return N(K.F_DISK, config.half_height | 0, compileIntProvider(config.radius),
        compileBlockPredicate(config.target), compileStateProvider(config.state_provider));
    case 'minecraft:simple_block':
      return N(K.F_SIMPLE, compileStateProvider(config.to_place));
    case 'minecraft:block_column': {
      const flat = [];
      for (const l of config.layers || []) flat.push(compileIntProvider(l.height), compileStateProvider(l.provider));
      return N(K.F_COLUMN, L(flat), (config.layers || []).length,
        DIR_INDEX[config.direction || 'up'] ?? 0, config.prioritize_tip ? 1 : 0,
        compileBlockPredicate(config.allowed_placement));
    }
    case 'minecraft:multiface_growth': {
      const [off, n] = nameList(config.can_be_placed_on);
      const flags = (config.can_place_on_floor ? 1 : 0) | (config.can_place_on_ceiling ? 2 : 0)
        | (config.can_place_on_wall ? 4 : 0);
      return N(K.F_MULTIFACE, S(String(config.block).replace(/^minecraft:/, '')),
        config.search_range ?? 10, flags, D(Number(config.chance_of_spreading ?? 0.5)), off, n);
    }
    case 'minecraft:vines': return N(K.F_VINES);
    case 'minecraft:vegetation_patch':
    case 'minecraft:waterlogged_vegetation_patch': {
      const [off, n] = nameList(config.replaceable);
      const nested = placedRef(config.vegetation_feature);
      const flags = (config.surface === 'ceiling' ? 1 : 0)
        | (config.type === 'minecraft:waterlogged_vegetation_patch' ? 2 : 0);
      return N(K.F_VEGPATCH, compileIntProvider(config.xz_radius), config.vertical_range | 0,
        D(Number(config.extra_edge_column_chance)), D(Number(config.extra_bottom_block_chance)),
        compileIntProvider(config.depth), compileStateProvider(config.ground_state),
        off, n, D(Number(config.vegetation_chance)), nested, flags);
    }
    case 'minecraft:spring_feature': {
      const [off, n] = nameList(config.valid_blocks);
      return N(K.F_SPRING, off, n, compileStateProvider(config.state),
        config.requires_block_below === false ? 0 : 1, config.rock_count ?? 4, config.hole_count ?? 1);
    }
    case 'minecraft:underwater_magma':
      return N(K.F_MAGMA, config.floor_search_range | 0, config.placement_radius_around_floor | 0,
        D(Math.fround(config.placement_probability_per_valid_position)));
    case 'minecraft:random_selector': {
      const flat = [];
      for (const e of config.features || []) flat.push(D(Number(e.chance)), placedRef(e.feature));
      return N(K.F_SEL_RANDOM, L(flat), (config.features || []).length, placedRef(config.default));
    }
    case 'minecraft:weighted_random_selector': {
      const flat = [];
      for (const e of config.features || []) flat.push(e.weight | 0, placedRef(e.data));
      return N(K.F_SEL_WEIGHTED, L(flat), (config.features || []).length);
    }
    case 'minecraft:simple_random_selector': {
      const flat = (config.features || []).map(placedRef);
      return N(K.F_SEL_SIMPLE, L(flat), flat.length);
    }
    case 'minecraft:random_boolean_selector':
      return N(K.F_SEL_BOOL, placedRef(config.feature_true), placedRef(config.feature_false));
    case 'minecraft:sequence': {
      const flat = (config.features || []).map(placedRef);
      return N(K.F_SEQUENCE, L(flat), flat.length);
    }
    default:
      noteUnsupported(config.type);
      return -1;
  }
}

function placedRef(ref) {
  if (typeof ref === 'string') {
    const id = ref.startsWith('minecraft:') ? ref : 'minecraft:' + ref;
    if (placedIndex.has(id)) return placedIndex.get(id);
    if (placed.has(id)) return addPlaced(id, placed.get(id));
    if (features.has(id)) return addInline({ feature: id, placement: [] }, 'f:' + id);
    throw new Error('unknown placed/feature ref ' + id);
  }
  if (ref && typeof ref === 'object') {
    const key = 'j:' + JSON.stringify(ref);
    if (inlineIndex.has(key)) return inlineIndex.get(key);
    return addInline(ref, key);
  }
  throw new Error('bad placed ref');
}

function addInline(ref, key) {
  const idx = placedEntries.length;
  placedEntries.push({ featureNode: -1, mods: [], supported: true, pending: ref });
  inlineIndex.set(key, idx);
  return idx;
}

function addPlaced(id, def) {
  const idx = placedEntries.length;
  placedIndex.set(id, idx);
  placedEntries.push({ featureNode: -1, mods: [], supported: true, pending: def });
  return idx;
}

// Register every placed feature first so refs resolve to stable indices.
for (const id of placed.keys()) addPlaced(id, placed.get(id));
// Then compile bodies (nested refs may add inline entries).
for (let i = 0; i < placedEntries.length; i++) {
  const e = placedEntries[i];
  if (!e.pending) continue;
  const def = e.pending;
  e.pending = null;
  const featureId = typeof def.feature === 'string'
    ? (def.feature.startsWith('minecraft:') ? def.feature : 'minecraft:' + def.feature)
    : null;
  const config = featureId ? features.get(featureId) : def.feature;
  try {
    e.featureNode = compileFeature(config);
    e.mods = (def.placement || []).map(compileModifier);
  } catch (err) {
    if (!(err instanceof Unsup)) throw err;
    e.featureNode = -1;
    e.mods = [];
  }
  e.supported = e.featureNode >= 0;
}

// A placed feature is Rust-supported only when every nested placed ref is.
let changed = true;
while (changed) {
  changed = false;
  for (const e of placedEntries) {
    if (!e.supported) continue;
    const node = e.featureNode;
    const kind = nodes[node * 12];
    let ok = true;
    const check = (idx) => { if (idx < 0 || !placedEntries[idx].supported) ok = false; };
    if (kind === K.F_SEL_RANDOM) {
      const off = nodes[node * 12 + 1], n = nodes[node * 12 + 2];
      for (let i = 0; i < n; i++) check(ints[off + i * 2 + 1]);
      check(nodes[node * 12 + 3]);
    } else if (kind === K.F_SEL_WEIGHTED) {
      const off = nodes[node * 12 + 1], n = nodes[node * 12 + 2];
      for (let i = 0; i < n; i++) check(ints[off + i * 2 + 1]);
    } else if (kind === K.F_SEL_SIMPLE || kind === K.F_SEQUENCE) {
      const off = nodes[node * 12 + 1], n = nodes[node * 12 + 2];
      for (let i = 0; i < n; i++) check(ints[off + i]);
    } else if (kind === K.F_SEL_BOOL) {
      check(nodes[node * 12 + 1]); check(nodes[node * 12 + 2]);
    } else if (kind === K.F_VEGPATCH) {
      check(nodes[node * 12 + 10]);
    }
    if (!ok) { e.supported = false; changed = true; }
  }
}

// ---- biome -> placed feature masks ------------------------------------
const biomeIdByName = new Map();
for (const b of biomes263.biomes || biomes263) {
  if (b && b.name) biomeIdByName.set(String(b.name).replace(/^minecraft:/, ''), b.id);
}
const biomeNames = Object.keys(biomeFeatures);
const nBiomeWords = Math.ceil(placedEntries.length / 32);
const rows = [];
const rowIndex = new Map();
for (const name of biomeNames) {
  const bits = new Uint32Array(nBiomeWords);
  for (const step of biomeFeatures[name] || []) {
    for (const id of step) {
      const idx = placedIndex.get(id);
      if (idx === undefined) continue;
      bits[idx >> 5] |= 1 << (idx & 31);
    }
  }
  const key = bits.join(',');
  if (!rowIndex.has(key)) { rowIndex.set(key, rows.length); rows.push(bits); }
}
const maxBiomeId = Math.max(...[...biomeIdByName.values()], 0);
const biomeRowIds = new Int32Array(maxBiomeId + 1).fill(-1);
for (const [name, id] of biomeIdByName) {
  const bits = new Uint32Array(nBiomeWords);
  for (const step of biomeFeatures['minecraft:' + name] || []) {
    for (const fid of step) {
      const idx = placedIndex.get(fid);
      if (idx === undefined) continue;
      bits[idx >> 5] |= 1 << (idx & 31);
    }
  }
  const key = bits.join(',');
  if (!rowIndex.has(key)) { rowIndex.set(key, rows.length); rows.push(bits); }
  biomeRowIds[id] = rowIndex.get(key);
}

// Finalize before writing: provider nodes and modifier lists append to the
// node / string / int tables, so they must be built before those sections are
// serialized.
const providerList = [...providers.entries()];
const providerNodes = providerList.map(([id, def]) => {
  try {
    return [S(id), compileStateProvider(def)];
  } catch (err) {
    if (!(err instanceof Unsup)) throw err;
    return [S(id), -1];
  }
});
for (const e of placedEntries) { e.modOff = L(e.mods); e.modCount = e.mods.length; }

// ---- tag masks (final tag list) ----------------------------------------
for (const t of tagList) resolveTag(t);
const tagWords = tagList.length <= 32 ? 1 : 2;
const tagMask = new Uint32Array(stateCount * tagWords);
for (let ti = 0; ti < tagList.length; ti++) {
  const set = resolvedTags.get(tagList[ti]);
  const w = ti >> 5, bit = 1 << (ti & 31);
  for (const name of set) {
    const b = byName.get(name);
    if (!b) continue;
    for (let s = b.minStateId; s <= b.maxStateId; s++) tagMask[s * tagWords + w] |= bit;
  }
}

// tag name string indices (after every tag is registered)
const tagNameIdxs = tagList.map((t) => S(t));

// ---- scalars -----------------------------------------------------------
const scalars = [
  -64, 384, 63,
  stateForName('air'), stateForName('water'), stateForName('lava'),
  stateForName('cave_air'), stateForName('ice'), stateForName('magma_block'),
  stateForName('stone'), stateForName('bedrock'),
  stateCount, tagList.length, placedEntries.length, rows.length, nBiomeWords,
];


// ---- write the file ----------------------------------------------------
const chunks = [];
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); chunks.push(b); };
const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(v | 0); chunks.push(b); };
const f64 = (v) => { const b = Buffer.alloc(8); b.writeDoubleLE(v); chunks.push(b); };
const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v & 0xffff); chunks.push(b); };
const u8 = (v) => { chunks.push(Buffer.from([v & 0xff])); };

chunks.push(Buffer.from('F263', 'ascii'));
u32(1);
u32(scalars.length);
for (const v of scalars) i32(v);
u32(strings.length);
for (const s of strings) { const b = Buffer.from(s, 'utf8'); u32(b.length); chunks.push(b); }
u32(stateCount);
for (let s = 0; s < stateCount; s++) u16(stateBlock[s]);
u32(blockList.length);
for (const b of blockList) {
  u32(blockNameIdx[b.id]); u32(blockMin[b.id]); u32(blockMax[b.id]); u32(blockDef[b.id]);
  u32(blockNProps[b.id]); u32(blockPropsOff[b.id]);
}
u32(props.length);
for (const p of props) { u32(p.name); u32(p.type); u32(p.numValues); u32(p.valuesOff); }
u32(propValues.length);
for (const v of propValues) u32(v);
u32(stateCount);
for (let s = 0; s < stateCount; s++) u8(stateFlags[s]);
u32(stateCount);
for (let s = 0; s < stateCount; s++) u8(hmFlags[s]);
u32(tagWords);
for (let s = 0; s < stateCount; s++) for (let w = 0; w < tagWords; w++) u32(tagMask[s * tagWords + w]);
u32(tagList.length);
for (const idx of tagNameIdxs) u32(idx);
u32(providerNodes.length);
for (const [nameIdx, node] of providerNodes) { u32(nameIdx); u32(node); }
u32(nodes.length / 12);
for (const v of nodes) i32(v);
u32(doubles.length);
for (const v of doubles) f64(v);
u32(ints.length);
for (const v of ints) i32(v);
u32(placedEntries.length);
for (const e of placedEntries) { u32(e.featureNode); u32(e.modOff); u32(e.modCount); u32(e.supported ? 1 : 0); }
u32(rows.length);
u32(nBiomeWords);
u32(biomeRowIds.length);
for (const v of biomeRowIds) i32(v);
for (const row of rows) for (const v of row) u32(v);

const bin = Buffer.concat(chunks);
const outPath = path.join(ROOT, 'app/data/mc263-features.bin');
fs.writeFileSync(outPath, bin);

// Embed in gen263.json so the worker needs no extra fetch.
gen.featuresTablesB64 = bin.toString('base64');
fs.writeFileSync(path.join(ROOT, 'app/data/gen263.json'), JSON.stringify(gen));

const supported = placedEntries.filter((e) => e.supported).length;
const byKind = new Map();
for (const e of placedEntries) {
  const kind = e.featureNode >= 0 ? nodes[e.featureNode * 12] : -1;
  byKind.set(kind, (byKind.get(kind) || 0) + 1);
}
console.log('tags: ' + tagList.map((t, i) => i + '=' + t).join(' '));
console.log(`feature tables: ${bin.length} bytes, ${strings.length} strings, ${stateCount} states, ` +
  `${tagList.length} tags (${tagWords} word(s)), ${nodes.length / 12} nodes, ${placedEntries.length} placed ` +
  `(${supported} in Rust), ${rows.length} biome rows`);
if (unsupported.size) {
  console.log('unsupported feature types (kept on the JS path): ' +
    [...unsupported.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} x${n}`).join(', '));
}
