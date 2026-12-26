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
import * as tm from '../app/js/local/vanilla26/template263.js';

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

// ---- template / fossil feature support (Rust) --------------------------
// TemplateFeature and FossilFeature configs reference real .nbt templates
// and processor lists. The Rust kernel needs the template blocks in NBT
// order plus the 12 precomputed state orientations, and processor holders
// resolved to inline JSON so it can run block_rot / rule / protected_blocks.
if (!tm.tryLoadDefaultPackNode()) {
  throw new Error('feature tables: structure template pack not found');
}
const FEATURE_TEMPLATE_IDS = new Set();
const FEATURE_PROCESSOR_OUTPUTS = new Set();

function bareType(t) {
  return String(t ?? '').replace(/^minecraft:/, '');
}

function normalizeProcessorHolder(spec) {
  if (spec === undefined || spec === null) return undefined;
  if (typeof spec === 'string') {
    const id = spec.startsWith('minecraft:') ? spec : 'minecraft:' + spec;
    const j = tm.getProcessorList(id);
    if (!j) throw new Error('feature tables: processor list missing ' + spec);
    return normalizeProcessorHolder(j);
  }
  const normOne = (p) => {
    if (!p || typeof p === 'object') {
      const out = { ...(p || {}) };
      if (out.delegate !== undefined) {
        const h = normalizeProcessorHolder(out.delegate);
        out.delegate = h && h.processors && h.processors.length === 1 ? h.processors[0] : h;
      }
      return out;
    }
    return p;
  };
  if (Array.isArray(spec)) return { processors: spec.map(normOne) };
  if (typeof spec === 'object') {
    if (Array.isArray(spec.processors)) return { processors: spec.processors.map(normOne) };
    if (spec.processor_type || spec.type) return { processors: [normOne(spec)] };
    if (typeof spec.id === 'string') return normalizeProcessorHolder(spec.id);
  }
  throw new Error('feature tables: bad processor holder ' + JSON.stringify(spec));
}

function noteOutputState(v) {
  if (typeof v === 'string') {
    try { FEATURE_PROCESSOR_OUTPUTS.add(tm.parseBlockStateString(v) | 0); } catch { /* not a state */ }
  } else if (v && typeof v === 'object') {
    try { FEATURE_PROCESSOR_OUTPUTS.add(tm.parseBlockStateString(v) | 0); } catch { /* not a state */ }
  }
}

function noteProcessorOutputs(holder) {
  if (!holder || !Array.isArray(holder.processors)) return;
  const walkProc = (p) => {
    if (!p || typeof p !== 'object') return;
    if (p.output_state !== undefined) noteOutputState(p.output_state);
    if (Array.isArray(p.rules)) for (const r of p.rules) {
      if (r) noteOutputState(r.output_state);
    }
    if (p.delegate) {
      if (Array.isArray(p.delegate.processors)) noteProcessorOutputs(p.delegate);
      else walkProc(p.delegate);
    }
  };
  for (const p of holder.processors) walkProc(p);
}

function templateChoiceList(config) {
  let raw = config.templates;
  if (raw === undefined) raw = config.template;
  if (raw === undefined && config.feature && typeof config.feature === 'object') {
    raw = config.feature.templates ?? config.feature.template;
  }
  if (raw === undefined) return [];
  return Array.isArray(raw) ? raw : [raw];
}

function collectTemplateFeatureData() {
  const seen = new WeakSet();
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const v of node) visit(v); return; }
    if (seen.has(node)) return;
    seen.add(node);
    if (typeof node.type === 'string') {
      const ty = bareType(node.type);
      if (ty === 'template') {
        for (const e of templateChoiceList(node)) {
          let id = null;
          if (typeof e === 'string') id = e;
          else if (e && typeof e === 'object') {
            const d = e.data !== undefined ? e.data : e;
            if (typeof d === 'string') id = d;
            else if (d && typeof d === 'object') id = d.id ?? d.template ?? d.location ?? null;
          }
          if (id) FEATURE_TEMPLATE_IDS.add(String(id).replace(/^minecraft:/, ''));
        }
        if (node.processors !== undefined) noteProcessorOutputs(normalizeProcessorHolder(node.processors));
      } else if (ty === 'fossil') {
        for (const key of ['fossil_structures', 'overlay_structures']) {
          for (const id of (Array.isArray(node[key]) ? node[key] : [])) {
            if (id) FEATURE_TEMPLATE_IDS.add(String(id).replace(/^minecraft:/, ''));
          }
        }
        if (node.fossil_processors !== undefined) noteProcessorOutputs(normalizeProcessorHolder(node.fossil_processors));
        if (node.overlay_processors !== undefined) noteProcessorOutputs(normalizeProcessorHolder(node.overlay_processors));
      }
    }
    for (const v of Object.values(node)) visit(v);
  };
  visit(gen.features);
  visit(gen.placed);
}
collectTemplateFeatureData();

function resolvedTemplatePayload(config) {
  const out = { ...config };
  if (bareType(config.type) === 'template') {
    if (out.processors !== undefined) out.processors = normalizeProcessorHolder(out.processors);
  } else if (bareType(config.type) === 'fossil') {
    if (out.fossil_processors !== undefined) out.fossil_processors = normalizeProcessorHolder(out.fossil_processors);
    if (out.overlay_processors !== undefined) out.overlay_processors = normalizeProcessorHolder(out.overlay_processors);
  }
  return out;
}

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
// bit3 water fluid, bit4 lava fluid, bit5 leaf, bit6 solidRender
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
// solidRender (BlockStateBase.isSolidRender) bits from blocks263.js
{
  const src = fs.readFileSync(path.join(ROOT, 'app/js/world/blocks263.js'), 'utf8');
  const m = src.match(/const SOLID_RENDER_B64 = '([^']+)'/);
  if (!m) throw new Error('SOLID_RENDER_B64 not found');
  const sr = Buffer.from(m[1], 'base64');
  for (let s = 0; s < stateCount; s++) {
    if (((sr[s >> 3] >> (s & 7)) & 1) === 1) stateFlags[s] |= 64;
  }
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
  'minecraft:air', 'minecraft:replaceable_by_trees', 'minecraft:logs', 'minecraft:leaves',
  'minecraft:prevents_nearby_leaf_decay', 'minecraft:replaceable_by_mushrooms',
  'minecraft:features_cannot_replace'];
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
  const motionTag = resolveTag('minecraft:blocks_motion_in_heightmap');
  const motionNoLeavesTag = resolveTag('minecraft:blocks_motion_in_heightmap_no_leaves');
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
  F_TREE: 68, F_LAKE: 69, F_FALLEN: 70, F_HUGE_MUSHROOM: 71, F_MONSTER_ROOM: 72, F_GEODE: 73, F_NOOP: 74,
  TRUNK_STRAIGHT: 80, TRUNK_FORKING: 81, TRUNK_GIANT: 82, TRUNK_MEGA_JUNGLE: 83,
  TRUNK_DARK_OAK: 84, TRUNK_FANCY: 85, TRUNK_UPWARDS: 86, TRUNK_BENDING: 87,
  TRUNK_CHERRY: 88, TRUNK_POPLAR: 89,
  FOL_BLOB: 100, FOL_FANCY: 101, FOL_DARK_OAK: 102, FOL_SPRUCE: 103, FOL_PINE: 104,
  FOL_MEGA_PINE: 105, FOL_JUNGLE: 106, FOL_ACACIA: 107, FOL_CHERRY: 108, FOL_BUSH: 109,
  FOL_RANDOM_SPREAD: 110, FOL_POPLAR: 111,
  DECO_BEEHIVE: 120, DECO_PLACE_ON_GROUND: 121, DECO_COCOA: 122, DECO_TRUNK_VINE: 123,
  DECO_LEAVE_VINE: 124, DECO_ATTACHED_TO_LEAVES: 125, DECO_ALTER_GROUND: 126,
  SIZE_TWO_LAYERS: 130, SIZE_THREE_LAYERS: 131,
  FDECO_ATTACHED_TO_LOGS: 150, FDECO_TRUNK_VINE: 151, FDECO_SHELF_MUSHROOM: 152,
  F_GAP: 160,
  J_OBJ: 170, J_ARR: 171, J_STR: 172, J_NUM: 173, J_BOOL: 174, J_NULL: 175, J_REF: 176,
  STATE_GAP: 177, PRED_GAP: 178, MOD_RANDOM_CHANCE: 179, MOD_RANDOMLY_SELECTED: 180, MOD_CUBOID: 181,
};

// Feature types the gap pass implements from the generic config AST (Rust) and
// the raw JSON (JS). The table encodes the whole config as a JSON tree under
// F_GAP so Rust can evaluate any of these without a per-type field layout.
const GAP_FEATURES = new Set([
  'minecraft:bamboo', 'minecraft:overlay', 'minecraft:blue_ice',
  'minecraft:speleothem_cluster', 'minecraft:speleothem', 'minecraft:fossil',
  'minecraft:freeze_top_layer', 'minecraft:random_neighbor_spread', 'minecraft:spike',
  'minecraft:iceberg', 'minecraft:large_dripstone', 'minecraft:block_pile',
  'minecraft:root_system', 'minecraft:stepped_column_cluster', 'minecraft:sculk_patch',
  'minecraft:coral_tree', 'minecraft:coral_claw', 'minecraft:block_blob',
  'minecraft:netherrack_replace_blobs', 'minecraft:huge_fungus', 'minecraft:delta_feature',
  'minecraft:end_gateway', 'minecraft:end_island', 'minecraft:end_platform', 'minecraft:end_spike',
  'minecraft:chorus_plant', 'minecraft:scattered_ore', 'minecraft:void_start_platform',
  'minecraft:single_block_pillar', 'minecraft:projected_random_patchy_square', 'minecraft:template',
]);

const jsonCache = new WeakMap();
function compileJson(v) {
  if (v === null || v === undefined) return N(K.J_NULL);
  if (typeof v === 'boolean') return N(K.J_BOOL, v ? 1 : 0);
  if (typeof v === 'number') return N(K.J_NUM, D(v));
  if (typeof v === 'string') {
    if (v.startsWith('#')) tagOf(v.slice(1));
    return N(K.J_STR, S(v));
  }
  if (typeof v === 'object' && jsonCache.has(v)) return jsonCache.get(v);
  if (Array.isArray(v)) {
    const kids = v.map(compileJson);
    const idx = N(K.J_ARR, L(kids), kids.length);
    jsonCache.set(v, idx);
    return idx;
  }
  // A placed feature reference: { feature: ..., placement: [...] }.
  if (v && typeof v === 'object' && 'feature' in v && Array.isArray(v.placement)) {
    const idx = N(K.J_REF, placedRef(v));
    jsonCache.set(v, idx);
    return idx;
  }
  const flat = [];
  let count = 0;
  for (const [key, val] of Object.entries(v)) {
    if (key === 'tag' && typeof val === 'string') tagOf(val.replace(/^#/, ''));
    flat.push(S(key), compileJson(val));
    count++;
  }
  const idx = N(K.J_OBJ, L(flat), count);
  jsonCache.set(v, idx);
  return idx;
}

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
    case 'minecraft:random_block':
    case 'minecraft:rotated':
      return N(K.STATE_GAP, compileJson(p));
    // The JS path has no implementation for noise providers: it returns
    // null, so the caller places nothing. Encode that as NONE (same result).
    default: return N(K.NONE);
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
    case 'minecraft:volume_match': return N(K.PRED_GAP, compileJson(p));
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
    case 'minecraft:random_chance': return N(K.MOD_RANDOM_CHANCE, D(Number(m.chance)));
    case 'minecraft:randomly_selected': {
      const subs = (m.placements || []).map(compileModifier);
      return N(K.MOD_RANDOMLY_SELECTED, L(subs), subs.length);
    }
    case 'minecraft:cuboid':
      return N(K.MOD_CUBOID, compileIntProvider(m.xz_size), compileIntProvider(m.y_size),
        m.include_edges ? 1 : 0, m.include_interior ? 1 : 0);
    default: return N(0); // modifier on a feature the JS path skips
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
    case 'minecraft:tree': return compileTree(config);
    case 'minecraft:lake': {
      return N(K.F_LAKE, compileStateProvider(config.fluid), compileStateProvider(config.barrier),
        compileBlockPredicate(config.can_place_feature),
        compileBlockPredicate(config.can_replace_with_air_or_fluid),
        compileBlockPredicate(config.can_replace_with_barrier));
    }
    case 'minecraft:fallen_tree': {
      const stump = (config.stump_decorators || []).map(compileFallenDeco).filter((n) => n >= 0);
      const log = (config.log_decorators || []).map(compileFallenDeco).filter((n) => n >= 0);
      return N(K.F_FALLEN, compileStateProvider(config.trunk_provider),
        compileIntProvider(config.log_length), L(stump), stump.length, L(log), log.length);
    }
    case 'minecraft:huge_brown_mushroom':
    case 'minecraft:huge_red_mushroom': {
      return N(K.F_HUGE_MUSHROOM, config.type === 'minecraft:huge_red_mushroom' ? 1 : 0,
        (config.foliage_radius ?? 2) | 0, compileBlockPredicate(config.can_place_on),
        compileStateProvider(config.cap_provider), compileStateProvider(config.stem_provider));
    }
    case 'minecraft:monster_room': return N(K.F_MONSTER_ROOM);
    case 'minecraft:geode': return compileGeode(config);
    case 'minecraft:no_op': return N(K.F_NOOP);
    default:
      if (GAP_FEATURES.has(config.type)) {
        const payload = (bareType(config.type) === 'template' || bareType(config.type) === 'fossil')
          ? resolvedTemplatePayload(config) : config;
        return N(K.F_GAP, S(config.type), compileJson(payload));
      }
      // The JS decoration path skips feature types it has no implementation
      // for (makeImpl returns null). The Rust stage runs the same no-op, so
      // every placed entry is dispatched in Rust with identical output.
      noteUnsupported('skipped by JS: ' + config.type);
      return N(K.F_NOOP);
  }
}

const TREE_DIR = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 };
const DIR_INDEX_T = { up: 0, down: 1, north: 2, south: 3, west: 4, east: 5 };

function compileSize(cfg) {
  const type = String(cfg.type).replace(/^minecraft:/, '');
  const minClipped = cfg.min_clipped_height == null ? -10000 : (cfg.min_clipped_height | 0);
  if (type === 'two_layers_feature_size') {
    return N(K.SIZE_TWO_LAYERS, cfg.limit ?? 1, cfg.lower_size ?? 0, cfg.upper_size ?? 1, minClipped);
  }
  if (type === 'three_layers_feature_size') {
    return N(K.SIZE_THREE_LAYERS, cfg.limit ?? 1, cfg.lower_size ?? 0, cfg.upper_size ?? 1,
      minClipped, cfg.upper_limit ?? 1, cfg.middle_size ?? 1);
  }
  throw new Error('feature size ' + type);
}

function compileTrunk(cfg) {
  const type = String(cfg.type).replace(/^minecraft:/, '');
  const base = cfg.base_height | 0, ra = cfg.height_rand_a | 0, rb = cfg.height_rand_b | 0;
  switch (type) {
    case 'straight_trunk_placer': return N(K.TRUNK_STRAIGHT, base, ra, rb);
    case 'forking_trunk_placer': return N(K.TRUNK_FORKING, base, ra, rb);
    case 'giant_trunk_placer': return N(K.TRUNK_GIANT, base, ra, rb);
    case 'mega_jungle_trunk_placer': return N(K.TRUNK_MEGA_JUNGLE, base, ra, rb);
    case 'dark_oak_trunk_placer': return N(K.TRUNK_DARK_OAK, base, ra, rb);
    case 'fancy_trunk_placer': return N(K.TRUNK_FANCY, base, ra, rb);
    case 'upwards_branching_trunk_placer': {
      const cgt = cfg.can_grow_through;
      const tag = typeof cgt === 'string' ? tagOf(cgt) : -1;
      return N(K.TRUNK_UPWARDS, base, ra, rb, compileIntProvider(cfg.extra_branch_length),
        compileIntProvider(cfg.extra_branch_steps), D(Number(cfg.place_branch_per_log_probability)), tag);
    }
    case 'bending_trunk_placer':
      return N(K.TRUNK_BENDING, base, ra, rb, cfg.min_height_for_leaves ?? 1,
        compileIntProvider(cfg.bend_length));
    case 'cherry_trunk_placer': {
      const bs = cfg.branch_start_offset_from_top;
      const second = { type: 'minecraft:uniform', min_inclusive: bs.min_inclusive | 0,
        max_inclusive: (bs.max_inclusive | 0) - 1 };
      return N(K.TRUNK_CHERRY, base, ra, rb, compileIntProvider(cfg.branch_count),
        compileIntProvider(cfg.branch_horizontal_length), compileIntProvider(bs),
        compileIntProvider(cfg.branch_end_offset_from_top), compileIntProvider(second));
    }
    case 'poplar_trunk_placer':
      return N(K.TRUNK_POPLAR, base, ra, rb, compileIntProvider(cfg.trunk_height_above_branches),
        compileIntProvider(cfg.branch_amount));
    default: throw new Error('trunk placer ' + type);
  }
}

function compileFoliage(cfg) {
  const type = String(cfg.type).replace(/^minecraft:/, '');
  const radius = compileIntProvider(cfg.radius ?? 0);
  const offset = compileIntProvider(cfg.offset ?? 0);
  switch (type) {
    case 'blob_foliage_placer': return N(K.FOL_BLOB, radius, offset, cfg.height | 0);
    case 'fancy_foliage_placer': return N(K.FOL_FANCY, radius, offset, cfg.height | 0);
    case 'dark_oak_foliage_placer': return N(K.FOL_DARK_OAK, radius, offset);
    case 'spruce_foliage_placer': return N(K.FOL_SPRUCE, radius, offset, compileIntProvider(cfg.trunk_height));
    case 'pine_foliage_placer': return N(K.FOL_PINE, radius, offset, compileIntProvider(cfg.height));
    case 'mega_pine_foliage_placer':
      return N(K.FOL_MEGA_PINE, radius, offset, compileIntProvider(cfg.crown_height));
    case 'jungle_foliage_placer':
    case 'mega_jungle_foliage_placer': return N(K.FOL_JUNGLE, radius, offset, cfg.height | 0);
    case 'acacia_foliage_placer': return N(K.FOL_ACACIA, radius, offset);
    case 'cherry_foliage_placer':
      return N(K.FOL_CHERRY, radius, offset, compileIntProvider(cfg.height),
        D(Number(cfg.wide_bottom_layer_hole_chance ?? 0)), D(Number(cfg.corner_hole_chance ?? 0)),
        D(Number(cfg.hanging_leaves_chance ?? 0)), D(Number(cfg.hanging_leaves_extension_chance ?? 0)));
    case 'bush_foliage_placer': return N(K.FOL_BUSH, radius, offset, cfg.height | 0);
    case 'random_spread_foliage_placer':
      return N(K.FOL_RANDOM_SPREAD, radius, offset, compileIntProvider(cfg.foliage_height),
        cfg.leaf_placement_attempts | 0);
    case 'poplar_foliage_placer':
      return N(K.FOL_POPLAR, radius, offset, compileIntProvider(cfg.height),
        D(Number(cfg.side_hole_chance ?? 0)));
    default: throw new Error('foliage placer ' + type);
  }
}

function compileDecorator(cfg) {
  const type = String(cfg.type).replace(/^minecraft:/, '');
  switch (type) {
    case 'beehive': return N(K.DECO_BEEHIVE, D(Number(cfg.probability)));
    case 'place_on_ground':
      return N(K.DECO_PLACE_ON_GROUND, compileStateProvider(cfg.block_state_provider),
        cfg.tries ?? 128, cfg.radius ?? 2, cfg.height ?? 1);
    case 'cocoa': return N(K.DECO_COCOA, D(Number(cfg.probability)));
    case 'trunk_vine': return N(K.DECO_TRUNK_VINE);
    case 'leave_vine': return N(K.DECO_LEAVE_VINE, D(Number(cfg.probability)));
    case 'attached_to_leaves': {
      const dirs = (cfg.directions || []).map((d) => {
        const nm = typeof d === 'string' ? d.replace(/^minecraft:/, '') : d;
        return TREE_DIR[nm] ?? 0;
      });
      return N(K.DECO_ATTACHED_TO_LEAVES, compileStateProvider(cfg.block_provider),
        L(dirs), dirs.length, cfg.exclusion_radius_xz | 0, cfg.exclusion_radius_y | 0,
        cfg.required_empty_blocks | 0, D(Number(cfg.probability)));
    }
    case 'alter_ground': return N(K.DECO_ALTER_GROUND, compileStateProvider(cfg.provider));
    default: return -1; // JS makeDecorator default: no-op
  }
}

function compileTree(cfg) {
  const trunk = compileTrunk(cfg.trunk_placer);
  const foliage = compileFoliage(cfg.foliage_placer);
  const size = compileSize(cfg.minimum_size);
  const deco = [];
  for (const d of cfg.decorators || []) {
    const n = compileDecorator(d);
    if (n >= 0) deco.push(n);
  }
  return N(K.F_TREE, trunk, foliage, size, L(deco), deco.length,
    compileStateProvider(cfg.trunk_provider), compileStateProvider(cfg.foliage_provider),
    compileStateProvider(cfg.below_trunk_provider), cfg.ignore_vines ? 1 : 0);
}

function compileFallenDeco(cfg) {
  const type = String(cfg.type).replace(/^minecraft:/, '');
  switch (type) {
    case 'attached_to_logs': {
      const dirs = (cfg.directions || []).map((d) => DIR_INDEX_T[String(d).replace(/^minecraft:/, '')] ?? 0);
      return N(K.FDECO_ATTACHED_TO_LOGS, compileStateProvider(cfg.block_provider),
        L(dirs), dirs.length, D(Number(cfg.probability)));
    }
    case 'trunk_vine': return N(K.FDECO_TRUNK_VINE);
    case 'shelf_mushroom': return N(K.FDECO_SHELF_MUSHROOM, D(Number(cfg.probability)));
    default: return -1;
  }
}

function compileGeode(config) {
  const bs = config.blocks || {};
  // The JS geode passes these straight to stateTag; tags are stored without
  // the leading '#', so a "#minecraft:..." value resolves to no tag there.
  const geodeTag = (v) => (String(v).startsWith('#') ? -1 : tagOf(v));
  const layer = config.layers || {};
  const crack = config.crack || {};
  const names = (bs.inner_placements || []).map((id) => S(String(id).replace(/^minecraft:/, '')));
  const intsArr = [
    compileStateProvider(bs.filling_provider), compileStateProvider(bs.inner_layer_provider),
    compileStateProvider(bs.alternate_inner_layer_provider), compileStateProvider(bs.middle_layer_provider),
    compileStateProvider(bs.outer_layer_provider),
    geodeTag(bs.invalid_blocks), geodeTag(bs.cannot_replace),
    config.invalid_blocks_threshold === undefined ? 2147483647 : (config.invalid_blocks_threshold | 0),
    compileIntProvider(config.outer_wall_distance || { type: 'minecraft:uniform', min_inclusive: 4, max_inclusive: 5 }),
    compileIntProvider(config.distribution_points || { type: 'minecraft:uniform', min_inclusive: 3, max_inclusive: 4 }),
    compileIntProvider(config.point_offset || { type: 'minecraft:uniform', min_inclusive: 1, max_inclusive: 2 }),
    config.min_gen_offset ?? -16, config.max_gen_offset ?? 16,
    L(names), names.length,
  ];
  const dvals = [
    layer.filling ?? 1.7, layer.inner_layer ?? 2.2, layer.middle_layer ?? 3.2, layer.outer_layer ?? 4.2,
    crack.generate_crack_chance ?? 1.0, crack.base_crack_size ?? 2.0, crack.crack_point_offset ?? 2,
    config.use_potential_placements_chance ?? 0.35,
    config.use_alternate_layer0_chance ?? 0.0,
    (config.placements_require_layer0_alternate ?? true) ? 1 : 0,
    config.noise_multiplier ?? 0.05,
  ];
  const dOff = doubles.length;
  for (const v of dvals) doubles.push(Number(v));
  return N(K.F_GEODE, L(intsArr), dOff);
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
    // A feature the JS path skips is skipped before its placement chain runs.
    if (e.featureNode >= 0 && nodes[e.featureNode * 12] === K.F_NOOP) e.mods = [];
    else e.mods = (def.placement || []).map(compileModifier);
  } catch (err) {
    if (!(err instanceof Unsup)) throw err;
    e.featureNode = -1;
    e.mods = [];
  }
  e.supported = e.featureNode >= 0;
}

// A placed feature is Rust-supported only when every nested placed ref is,
// and when its feature tree does not reach a gap feature the Rust side has
// no implementation for (template/fossil are placed by the JS fallback with
// the real NBT templates). This covers inline placed refs inside the JSON
// config of gap features (e.g. desert_well overlay -> inline template).
const JS_ONLY_GAP = new Set(); // template and fossil are implemented in Rust
function nodeNeedsJs(node, seen) {
  if (node < 0) return false;
  const base = node * 12;
  const kind = nodes[base];
  if (kind === K.F_GAP) {
    const tyIdx = nodes[base + 1];
    if (JS_ONLY_GAP.has(strings[tyIdx])) return true;
    return nodeNeedsJs(nodes[base + 2], seen);
  }
  if (kind === K.J_REF) {
    const idx = nodes[base + 1];
    return idx < 0 || idx >= placedEntries.length || !placedEntries[idx].supported;
  }
  if (kind === K.J_ARR) {
    const off = nodes[base + 1], n = nodes[base + 2];
    for (let i = 0; i < n; i++) if (nodeNeedsJs(ints[off + i], seen)) return true;
    return false;
  }
  if (kind === K.J_OBJ) {
    const off = nodes[base + 1], n = nodes[base + 2];
    for (let i = 0; i < n; i++) if (nodeNeedsJs(ints[off + i * 2 + 1], seen)) return true;
    return false;
  }
  if (kind === K.F_SEL_RANDOM) {
    const off = nodes[base + 1], n = nodes[base + 2];
    for (let i = 0; i < n; i++) {
      const idx = ints[off + i * 2 + 1];
      if (idx < 0 || !placedEntries[idx].supported) return true;
    }
    const def = nodes[base + 3];
    return def < 0 || !placedEntries[def].supported;
  }
  if (kind === K.F_SEL_WEIGHTED) {
    const off = nodes[base + 1], n = nodes[base + 2];
    for (let i = 0; i < n; i++) {
      const idx = ints[off + i * 2 + 1];
      if (idx < 0 || !placedEntries[idx].supported) return true;
    }
    return false;
  }
  if (kind === K.F_SEL_SIMPLE || kind === K.F_SEQUENCE) {
    const off = nodes[base + 1], n = nodes[base + 2];
    for (let i = 0; i < n; i++) {
      const idx = ints[off + i];
      if (idx < 0 || !placedEntries[idx].supported) return true;
    }
    return false;
  }
  if (kind === K.F_SEL_BOOL) {
    const a = nodes[base + 1], b = nodes[base + 2];
    return a < 0 || b < 0 || !placedEntries[a].supported || !placedEntries[b].supported;
  }
  if (kind === K.F_VEGPATCH) {
    const idx = nodes[base + 10];
    return idx < 0 || !placedEntries[idx].supported;
  }
  return false;
}
let changed = true;
while (changed) {
  changed = false;
  for (const e of placedEntries) {
    if (!e.supported) continue;
    if (nodeNeedsJs(e.featureNode, new Set())) {
      e.supported = false;
      changed = true;
    }
  }
}

// Tags that gap feature module code checks by name (not via config predicates).
tagOf('minecraft:supports_chorus_plant');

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
// Template ids are stored in the appended feature-template section; register
// them before the string table is serialized.
for (const id of [...FEATURE_TEMPLATE_IDS].sort()) S(id);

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
// Appended biome temperature table (read by Rust for freeze_top_layer).
const biomeTemps = new Float64Array(maxBiomeId + 1);
const biomeFrozen = new Uint8Array(maxBiomeId + 1);
for (const b of biomes263.biomes || biomes263) {
  if (!b || b.id == null) continue;
  biomeTemps[b.id] = Number(b.temperature ?? 0);
  biomeFrozen[b.id] = b.temperature_modifier === 'frozen' ? 1 : 0;
}
u32(biomeTemps.length);
for (const v of biomeTemps) f64(v);
for (const v of biomeFrozen) u8(v);

// Appended feature-template section (read by Rust TemplateFeature/FossilFeature).
//   u32 nTemplates
//     per template: u32 idStrIdx, u16 sx, u16 sy, u16 sz, u16 paletteCount
//       per palette: u32 blockCount, blockCount x (u16 x, u16 y, u16 z, u16 state, u8 nbtKind)
//   u32 nOrient
//     per state (sorted ascending): u16 state, u16[12] oriented states
//       (rotation 0..3 x mirror NONE/LEFT_RIGHT/FRONT_BACK; Rust uses mirror NONE)
const featureTemplateIds = [...FEATURE_TEMPLATE_IDS].sort();
const featureTemplates = [];
const featureOrientStates = new Set(FEATURE_PROCESSOR_OUTPUTS);
const MIRROR_NAMES = ['NONE', 'LEFT_RIGHT', 'FRONT_BACK'];
for (const id of featureTemplateIds) {
  const t = tm.getTemplate(id);
  const size = t.size || [0, 0, 0];
  const palettes = [];
  for (const pal of (t.palettes || [])) {
    const blocks = [];
    for (const b of (pal.blocks || [])) {
      let nbtKind = 0;
      if (b.nbt !== undefined && b.nbt !== null) {
        const nid = String(b.nbt.id ?? b.nbt.Id ?? '').replace(/^minecraft:/, '');
        if (nid !== 'brushable_block') {
          throw new Error('feature template ' + id + ': unsupported raw block-entity NBT for ' + (b.name || b.state));
        }
        nbtKind = 1;
      }
      const st = b.state | 0;
      featureOrientStates.add(st);
      blocks.push({ x: b.x | 0, y: b.y | 0, z: b.z | 0, state: st, nbtKind });
    }
    palettes.push(blocks);
  }
  featureTemplates.push({ id, sx: size[0] | 0, sy: size[1] | 0, sz: size[2] | 0, palettes });
}
const featureOrientSorted = [...featureOrientStates].sort((a, b) => a - b);
const featureOrientRows = featureOrientSorted.map((st) => {
  const row = [];
  for (let rot = 0; rot < 4; rot++) {
    for (let m = 0; m < 3; m++) row.push(tm.orientStateFor(st, rot, MIRROR_NAMES[m]) | 0);
  }
  return row;
});
u32(featureTemplates.length);
for (const t of featureTemplates) {
  u32(S(t.id)); u16(t.sx); u16(t.sy); u16(t.sz); u16(t.palettes.length);
  for (const blocks of t.palettes) {
    u32(blocks.length);
    for (const b of blocks) { u16(b.x); u16(b.y); u16(b.z); u16(b.state); u8(b.nbtKind); }
  }
}
u32(featureOrientRows.length);
for (let i = 0; i < featureOrientRows.length; i++) {
  u16(featureOrientSorted[i]);
  for (const v of featureOrientRows[i]) u16(v);
}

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
  `(${supported} in Rust), ${rows.length} biome rows, ${featureTemplates.length} templates, ` +
  `${featureOrientRows.length} orientations`);
if (unsupported.size) {
  console.log('unsupported feature types (kept on the JS path): ' +
    [...unsupported.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} x${n}`).join(', '));
}
