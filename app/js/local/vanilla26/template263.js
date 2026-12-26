// template263.js — native 26.3 structure-template engine.
//
// Reads the packed 26.3 templates/pools/processor lists
// (`assets/minecraft/structure-templates.bin`, built by
// tools/build-structure-templates263.mjs), resolves palette entries to 26.3
// global block-state ids, rotates/mirrors block states and positions, runs
// data-driven processors and emits blocks into a callback world.
//
// Semantics mirror the 26.3 client classes:
//   StructureTemplate (transform, load ordering, placeInWorld, entities),
//   StructurePlaceSettings (random/palette/processor settings),
//   RuleProcessor / all RuleTest + PosRuleTest + RuleBlockEntityModifier
//   types, BlockRotProcessor, BlockAgeProcessor, GravityProcessor,
//   BlackstoneReplaceProcessor, ProtectedBlockProcessor, CappedProcessor,
//   JigsawReplacementProcessor, BlockIgnoreProcessor,
//   LavaSubmergedBlockProcessor, NopProcessor.
//
// Browser-safe ESM: no static node: imports. Node callers use
// tryLoadDefaultPackNode() (process.getBuiltinModule) or setTemplatePack().

import { readNbt, plain } from '../../world/nbt.js';
import {
  initBlocks263, blockForState, getBlock263ByName, stateWith263,
  valueOfState263, defaultState263, isAir263,
} from '../../world/blocks263.js';
import { JavaRandom } from '../../util/jrandom.js';

const MAGIC = 'MCT263P1';
const NS = 'minecraft:';
const MAX_TEMPLATE_CACHE = 384;
const MAX_JSON_CACHE = 512;

let packBytes = null;
let packView = null;
let packEntries = null; // relpath -> [offset, length]
let templateIdToPath = null;
let templateIdsSorted = null;

const templateCache = new Map();
const rawTemplateCache = new Map();
const poolCache = new Map();
const processorCache = new Map();
const structureCache = new Map();
const structureSetCache = new Map();
const tagCache = new Map();

export function resolveId(id) {
  const s = String(id ?? '');
  return s.startsWith(NS) ? s.slice(NS.length) : s;
}

export function hasTemplatePack() { return !!packEntries; }

export function setTemplatePack(bytes) {
  let b = bytes;
  if (b && !(b instanceof Uint8Array)) b = new Uint8Array(b);
  if (!b || b.length < 12) throw new Error('template pack: too short');
  const magic = String.fromCharCode(...b.subarray(0, 8));
  if (magic !== MAGIC) throw new Error('template pack: bad magic ' + JSON.stringify(magic));
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const hlen = dv.getUint32(8, true);
  if (hlen <= 0 || 12 + hlen > b.length) throw new Error('template pack: bad header length ' + hlen);
  let header;
  try {
    header = JSON.parse(new TextDecoder().decode(b.subarray(12, 12 + hlen)));
  } catch (e) {
    throw new Error('template pack: bad JSON header: ' + e.message);
  }
  if (!header || typeof header !== 'object' || !header.entries) {
    throw new Error('template pack: header has no entries');
  }
  packBytes = b;
  packView = new DataView(b.buffer, b.byteOffset, b.byteLength);
  packEntries = header.entries;
  templateIdToPath = null;
  templateIdsSorted = null;
  templateCache.clear();
  rawTemplateCache.clear();
  poolCache.clear();
  processorCache.clear();
  structureCache.clear();
  structureSetCache.clear();
  tagCache.clear();
}

function defaultPackPath() {
  if (typeof process === 'undefined' || typeof process.getBuiltinModule !== 'function') return null;
  const fs = process.getBuiltinModule('node:fs');
  const path = process.getBuiltinModule('node:path');
  if (!fs || !path) return null;
  const bases = [process.cwd(), path.join(process.cwd(), '..'), path.join(process.cwd(), '..', '..')];
  for (const base of bases) {
    const p = path.join(base, 'app', 'assets', 'minecraft', 'structure-templates.bin');
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/** Node convenience: load app/assets/minecraft/structure-templates.bin when present. */
export function tryLoadDefaultPackNode() {
  if (packEntries) return true;
  if (typeof process === 'undefined' || typeof process.getBuiltinModule !== 'function') return false;
  const p = defaultPackPath();
  if (!p) return false;
  try {
    const fs = process.getBuiltinModule('node:fs');
    setTemplatePack(new Uint8Array(fs.readFileSync(p)));
    return true;
  } catch (e) {
    return false;
  }
}

function readEntry(rel) {
  const ent = packEntries && packEntries[rel];
  if (!ent) return null;
  const start = 12 + packView.getUint32(8, true) + ent[0];
  const len = ent[1];
  if (start < 0 || start + len > packBytes.length) throw new Error('template pack: bad entry range ' + rel);
  return packBytes.subarray(start, start + len);
}

function readJsonEntry(rel) {
  const bytes = readEntry(rel);
  if (!bytes) return null;
  return JSON.parse(new TextDecoder().decode(bytes));
}

function jsonIdsUnder(prefix) {
  if (!packEntries) return [];
  const out = [];
  for (const rel of Object.keys(packEntries)) {
    if (rel.startsWith(prefix) && rel.endsWith('.json')) out.push(rel.slice(prefix.length, -5));
  }
  out.sort();
  return out;
}

let blockTagRawCache = null;
function findTagEntry(id) {
  const bare = resolveId(id).replace(/^#/, '');
  const direct = 'tags/block/' + bare + '.json';
  if (packEntries && packEntries[direct]) return direct;
  // Some packs keep a namespace folder.
  const alt = Object.keys(packEntries || {}).find((k) => k.startsWith('tags/block/') && k.endsWith('/' + bare + '.json'));
  return alt || null;
}

/** Block tag members as a Set of bare block names. Supports nested # tags. */
export function getBlockTag(id) {
  const key = resolveId(id).replace(/^#/, '');
  if (tagCache.has(key)) return tagCache.get(key);
  const out = new Set();
  const seen = new Set();
  const walk = (tid) => {
    const k = resolveId(tid).replace(/^#/, '');
    if (seen.has(k)) return;
    seen.add(k);
    const rel = findTagEntry(k);
    if (!rel) return;
    if (!blockTagRawCache) blockTagRawCache = new Map();
    let j = blockTagRawCache.get(rel);
    if (j === undefined) {
      j = readJsonEntry(rel);
      blockTagRawCache.set(rel, j);
    }
    for (const v of (j && j.values) || []) {
      const s = String(v);
      if (s.startsWith('#')) walk(s.slice(1));
      else out.add(resolveId(s));
    }
  };
  walk(key);
  if (tagCache.size >= MAX_JSON_CACHE) tagCache.delete(tagCache.keys().next().value);
  tagCache.set(key, out);
  return out;
}

export function listTemplateIds() {
  if (!packEntries) return [];
  if (!templateIdsSorted) {
    const ids = [];
    for (const rel of Object.keys(packEntries)) {
      if (rel.startsWith('structure/') && rel.endsWith('.nbt')) ids.push(rel.slice(10, -4));
    }
    ids.sort();
    templateIdsSorted = ids;
    templateIdToPath = new Map(ids.map((id) => [id, 'structure/' + id + '.nbt']));
  }
  return templateIdsSorted.slice();
}

export function listPoolIds() { return jsonIdsUnder('worldgen/template_pool/'); }
export function listProcessorListIds() { return jsonIdsUnder('worldgen/processor_list/'); }
export function listStructureIds() { return jsonIdsUnder('worldgen/structure/'); }
export function listStructureSetIds() { return jsonIdsUnder('worldgen/structure_set/'); }

function templateEntry(id) {
  if (!packEntries) return null;
  if (!templateIdToPath) listTemplateIds();
  const bare = resolveId(id).replace(/^structure\//, '').replace(/\.nbt$/, '');
  const rel = templateIdToPath.get(bare);
  return rel ? { id: bare, rel } : null;
}

function ensureBlocksReady() {
  if (blockForState(0)) return true;
  if (typeof process !== 'undefined' && typeof process.getBuiltinModule === 'function') {
    const fs = process.getBuiltinModule('node:fs');
    const path = process.getBuiltinModule('node:path');
    if (fs && path) {
      for (const base of [process.cwd(), path.join(process.cwd(), '..'), path.join(process.cwd(), '..', '..')]) {
        const p = path.join(base, 'app', 'data', 'mc263-blocks.json');
        if (fs.existsSync(p)) {
          const j = JSON.parse(fs.readFileSync(p, 'utf8'));
          initBlocks263(Array.isArray(j) ? j : j.blocks);
          return true;
        }
      }
    }
  }
  return false;
}

/** Palette entry ({Name, Properties} or {id, properties}) -> 26.3 global state id. */
export function stateFromPaletteEntry(entry) {
  ensureBlocksReady();
  if (entry == null) return 0;
  if (typeof entry === 'number') return entry;
  const name = resolveId(entry.Name ?? entry.id ?? entry.name ?? '');
  const rawProps = entry.Properties ?? entry.properties ?? null;
  if (!name) throw new Error('template palette: empty block name');
  if (!getBlock263ByName(name)) throw new Error('template palette: unknown block ' + name);
  if (!rawProps) return defaultState263(name);
  const props = {};
  for (const [k, v] of Object.entries(rawProps)) props[k] = typeof v === 'boolean' ? v : String(v);
  return stateWith263(name, props);
}

/** Parse "minecraft:oak_stairs[facing=north,half=bottom]" or {id,properties}. */
export function parseBlockStateString(str) {
  ensureBlocksReady();
  if (str == null) throw new Error('empty block state');
  if (typeof str === 'object') {
    const id = str.Name ?? str.id ?? str.name ?? str.state;
    if (typeof id === 'string') {
      if (str.Properties || str.properties) return stateFromPaletteEntry(str);
      return parseBlockStateString(id);
    }
    throw new Error('bad block state object');
  }
  let s = String(str).trim();
  let propsPart = '';
  const lb = s.indexOf('[');
  if (lb >= 0) {
    if (!s.endsWith(']')) throw new Error('bad block state ' + s);
    propsPart = s.slice(lb + 1, -1);
    s = s.slice(0, lb);
  }
  const name = resolveId(s);
  if (!getBlock263ByName(name)) throw new Error('unknown block in state ' + str);
  if (!propsPart) return defaultState263(name);
  const props = {};
  for (const kv of propsPart.split(',')) {
    if (!kv) continue;
    const eq = kv.indexOf('=');
    if (eq < 0) throw new Error('bad block state property ' + kv);
    props[kv.slice(0, eq).trim()] = kv.slice(eq + 1).trim();
  }
  return stateWith263(name, props);
}

// ---- geometry helpers --------------------------------------------------

/** Canonical mirror name: NONE, LEFT_RIGHT or FRONT_BACK. Boolean true is LEFT_RIGHT. */
export function mirrorName(mirror) {
  if (mirror === undefined || mirror === null || mirror === false || mirror === 0) return 'NONE';
  if (mirror === true || mirror === 1) return 'LEFT_RIGHT';
  const s = String(mirror).trim().toLowerCase().replace(/^minecraft:/, '');
  if (s === 'left_right' || s === 'left-right' || s === 'leftright' || s === 'true') return 'LEFT_RIGHT';
  if (s === 'front_back' || s === 'front-back' || s === 'frontback') return 'FRONT_BACK';
  return 'NONE';
}

/** Vanilla mirror code: 0 NONE, 1 LEFT_RIGHT, 2 FRONT_BACK. */
export function mirrorCode(mirror) {
  const m = mirrorName(mirror);
  return m === 'LEFT_RIGHT' ? 1 : m === 'FRONT_BACK' ? 2 : 0;
}

/** Output size after mirror + rotation (mirror keeps size; odd rotation swaps x/z). */
export function transformedSize(size, rotation) {
  const sx = size[0] | 0, sy = size[1] | 0, sz = size[2] | 0;
  const r = ((rotation | 0) % 4 + 4) % 4;
  return (r & 1) ? [sz, sy, sx] : [sx, sy, sz];
}

/**
 * Transform a template-local integer position to the min-corner-relative
 * coordinates of the rotated/mirrored box (StructureTemplate.transform with
 * the zero offset of getZeroPositionWithTransform folded in).
 * Mirror is applied first (LEFT_RIGHT flips Z, FRONT_BACK flips X), then
 * clockwise rotation: 0 NONE, 1 CLOCKWISE_90, 2 CLOCKWISE_180, 3 CCW_90.
 */
export function transformPosition(x, y, z, size, rotation, mirror) {
  const sx = size[0] | 0, sz = size[2] | 0;
  const m = typeof mirror === 'string' ? mirrorName(mirror) : (mirror ? 'LEFT_RIGHT' : 'NONE');
  let px = x | 0, pz = z | 0;
  if (m === 'FRONT_BACK') px = sx - 1 - px;
  else if (m === 'LEFT_RIGHT') pz = sz - 1 - pz;
  const r = ((rotation | 0) % 4 + 4) % 4;
  switch (r) {
    case 1: return [sz - 1 - pz, y | 0, px];
    case 2: return [sx - 1 - px, y | 0, sz - 1 - pz];
    case 3: return [pz, y | 0, sx - 1 - px];
    default: return [px, y | 0, pz];
  }
}

/**
 * Float variant (StructureTemplate.transform(Vec3,...) in min-corner box
 * coords). Entity positions lie in [0..size] on the max edge.
 */
export function transformVec3Position(x, y, z, size, rotation, mirror) {
  const sx = size[0] | 0, sz = size[2] | 0;
  const m = typeof mirror === 'string' ? mirrorName(mirror) : (mirror ? 'LEFT_RIGHT' : 'NONE');
  let px = Number(x), pz = Number(z);
  if (m === 'FRONT_BACK') px = sx - px;
  else if (m === 'LEFT_RIGHT') pz = sz - pz;
  const r = ((rotation | 0) % 4 + 4) % 4;
  switch (r) {
    case 1: return [sz - pz, Number(y), px];
    case 2: return [sx - px, Number(y), sz - pz];
    case 3: return [pz, Number(y), sx - px];
    default: return [px, Number(y), pz];
  }
}

const DIRS_CW = ['north', 'east', 'south', 'west'];
function isDirName(d) {
  return d === 'north' || d === 'south' || d === 'east' || d === 'west' || d === 'up' || d === 'down';
}
function mirrorDir(d, m) {
  if (m === 'LEFT_RIGHT') {
    if (d === 'north') return 'south';
    if (d === 'south') return 'north';
  } else if (m === 'FRONT_BACK') {
    if (d === 'east') return 'west';
    if (d === 'west') return 'east';
  }
  return d;
}
function rotDir(d, steps) {
  if (d === 'up' || d === 'down') return d;
  const i = DIRS_CW.indexOf(d);
  if (i < 0) return d;
  return DIRS_CW[(i + (steps | 0)) % 4];
}
function mapDir(d, steps, m) { return rotDir(mirrorDir(d, m), steps); }

// BaseRailBlock.rotate / .mirror for the 10 rail shapes.
const RAIL_SHAPES = new Set([
  'north_south', 'east_west', 'ascending_north', 'ascending_south', 'ascending_east', 'ascending_west',
  'south_east', 'south_west', 'north_west', 'north_east',
]);
const RAIL_CW = {
  north_south: 'east_west', east_west: 'north_south',
  ascending_north: 'ascending_east', ascending_east: 'ascending_south',
  ascending_south: 'ascending_west', ascending_west: 'ascending_north',
  south_east: 'south_west', south_west: 'north_west',
  north_west: 'north_east', north_east: 'south_east',
};
const RAIL_MIRROR_LR = {
  north_south: 'north_south', east_west: 'east_west',
  ascending_north: 'ascending_south', ascending_south: 'ascending_north',
  ascending_east: 'ascending_east', ascending_west: 'ascending_west',
  south_east: 'north_east', south_west: 'north_west',
  north_west: 'south_west', north_east: 'south_east',
};
const RAIL_MIRROR_FB = {
  north_south: 'north_south', east_west: 'east_west',
  ascending_north: 'ascending_north', ascending_south: 'ascending_south',
  ascending_east: 'ascending_west', ascending_west: 'ascending_east',
  south_east: 'south_west', south_west: 'south_east',
  north_west: 'north_east', north_east: 'north_west',
};
const STAIR_SHAPES = new Set(['straight', 'inner_left', 'inner_right', 'outer_left', 'outer_right']);

function railRotate(shape, steps) {
  let v = shape;
  for (let i = 0; i < steps; i++) v = RAIL_CW[v] || v;
  return v;
}

/**
 * Rotate/mirror one 26.3 global block state. Mirror is applied first
 * (LEFT_RIGHT flips Z / north<->south, FRONT_BACK flips X / east<->west),
 * then clockwise rotation. Mirrors the BlockState.mirror/rotate overrides in
 * the 26.3 block classes for every orientation-bearing property.
 */
export function orientStateFor(state, rotation, mirror) {
  ensureBlocksReady();
  const rotSteps = ((rotation | 0) % 4 + 4) % 4;
  const m = typeof mirror === 'string' ? mirrorName(mirror) : (mirror ? 'LEFT_RIGHT' : 'NONE');
  if (!rotSteps && m === 'NONE') return state;
  const block = blockForState(state);
  if (!block) return state;
  // FireBlock does not override rotate/mirror in vanilla.
  if (block.name === 'fire') return state;
  const schema = block.states || [];
  if (!schema.length) return state;
  // Fast skip: no orientation-sensitive property on this block.
  let sensitive = false;
  let rot16 = false;
  for (const p of schema) {
    const n = p.name;
    if (n === 'facing' || n === 'axis' || n === 'shape' || n === 'orientation' || n === 'hinge'
      || n === 'north' || n === 'east' || n === 'south' || n === 'west') { sensitive = true; break; }
    if (n === 'rotation' && p.num_values === 16) { sensitive = true; rot16 = true; break; }
  }
  if (!sensitive) return state;

  const props = {};
  for (const p of schema) props[p.name] = valueOfState263(state, p.name);
  let changed = false;
  const set = (k, v) => { if (v !== undefined && props[k] !== v) { props[k] = v; changed = true; } };

  // StairBlock.mirror (exact, then rotation only turns facing).
  if (STAIR_SHAPES.has(props.shape) && typeof props.facing === 'string') {
    let facing = props.facing;
    let shape = props.shape;
    if (m === 'LEFT_RIGHT' && (facing === 'north' || facing === 'south')) {
      facing = facing === 'north' ? 'south' : 'north';
      if (shape === 'outer_left') shape = 'outer_right';
      else if (shape === 'outer_right') shape = 'outer_left';
      else if (shape === 'inner_left') shape = 'inner_right';
      else if (shape === 'inner_right') shape = 'inner_left';
    } else if (m === 'FRONT_BACK' && (facing === 'east' || facing === 'west')) {
      facing = facing === 'east' ? 'west' : 'east';
      if (shape === 'outer_left') shape = 'outer_right';
      else if (shape === 'outer_right') shape = 'outer_left';
    }
    set('facing', rotDir(facing, rotSteps));
    set('shape', shape);
    return changed ? stateWith263(block.name, props) : state;
  }

  // DoorBlock.mirror: rotate by the mirror axis of the facing, toggle hinge.
  const isDoor = (props.hinge === 'left' || props.hinge === 'right')
    && typeof props.facing === 'string' && (props.half === 'upper' || props.half === 'lower')
    && /(^|_)door$/.test(block.name);

  // BaseRailBlock.rotate / .mirror.
  if (RAIL_SHAPES.has(props.shape)) {
    let shape = props.shape;
    if (m === 'LEFT_RIGHT') shape = RAIL_MIRROR_LR[shape] || shape;
    else if (m === 'FRONT_BACK') shape = RAIL_MIRROR_FB[shape] || shape;
    shape = railRotate(shape, rotSteps);
    set('shape', shape);
  }

  // Sign / banner / skull / hanging sign 16-way rotation.
  if (props.rotation !== undefined) {
    const rp = schema.find((p) => p.name === 'rotation');
    if (rot16 || (rp && rp.num_values === 16)) {
      let r = Number(props.rotation) | 0;
      if (m === 'LEFT_RIGHT') r = (8 - r) & 15;
      else if (m === 'FRONT_BACK') r = (16 - r) & 15;
      r = (r + rotSteps * 4) & 15;
      set('rotation', String(r));
    }
  }

  // FrontAndTop (jigsaw, crafter): OctahedralGroup rotates front and top.
  if (typeof props.orientation === 'string') {
    const s = props.orientation;
    const cut = s.indexOf('_');
    if (cut > 0) {
      let front = s.slice(0, cut);
      let top = s.slice(cut + 1);
      if (isDirName(front) && isDirName(top)) {
        front = mapDir(front, rotSteps, m);
        top = mapDir(top, rotSteps, m);
        const mapped = front + '_' + top;
        const allowed = schema.find((p) => p.name === 'orientation');
        if (!allowed || !allowed.values || allowed.values.includes(mapped)) set('orientation', mapped);
      }
    }
  }

  // Facing (all directional blocks; stairs/door resolve to the same map).
  if (typeof props.facing === 'string' && isDirName(props.facing)) {
    set('facing', mapDir(props.facing, rotSteps, m));
  }
  if (isDoor && m !== 'NONE') {
    set('hinge', props.hinge === 'left' ? 'right' : 'left');
  }

  // RotatedPillarBlock / NetherPortalBlock / CreakingHeartBlock axis.
  if (typeof props.axis === 'string' && (rotSteps & 1)) {
    if (props.axis === 'x') set('axis', 'z');
    else if (props.axis === 'z') set('axis', 'x');
  }

  // CrossCollisionBlock / WallBlock / VineBlock / TripWireBlock /
  // RedstoneWireBlock / MossyCarpetBlock / MultifaceBlock / HugeMushroomBlock.
  if (props.north !== undefined && props.east !== undefined
    && props.south !== undefined && props.west !== undefined) {
    const old = { north: props.north, east: props.east, south: props.south, west: props.west };
    const out = { north: old.north, east: old.east, south: old.south, west: old.west };
    for (const d of DIRS_CW) out[mapDir(d, rotSteps, m)] = old[d];
    set('north', out.north); set('east', out.east); set('south', out.south); set('west', out.west);
    if (props.up !== undefined && props.down !== undefined) {
      const ou = props.up, od = props.down;
      if (m === 'NONE' && !(rotSteps & 1)) { /* unchanged */ } else {
        // up/down are fixed by Y rotations and vertical mirrors.
        if (ou !== undefined && od !== undefined && mapDir('up', rotSteps, m) === 'up') { /* no-op */ }
      }
    }
  }
  return changed ? stateWith263(block.name, props) : state;
}

// ---- template parsing -------------------------------------------------

// ---- StructureTemplate.addToLists classification ------------------------
// 26.3:
//   nbt != null -> block entity list
//   else if (!block.hasDynamicShape() && state.isCollisionShapeFullBlock(
//            EmptyBlockGetter.INSTANCE, BlockPos.ZERO)) -> full-block list
//   else -> other-block list
// The exact per-state collision shapes come from app/data/mc263-shapes.json
// (Node auto-load; browser callers pass the same asset table through
// setTemplateShapeTable263 / gen263). Slab and piston states are checked
// with the real block tag and state property; the fallback without a shape
// table uses real block tags and properties instead of block-name regexes.
const DYNAMIC_SHAPE_BLOCKS263 = new Set([
  'bamboo', 'scaffolding', 'moving_piston', 'powder_snow', 'pointed_dripstone',
  // Blocks.shulkerBoxProperties: all 17 shulker boxes call dynamicShape();
  // their collision shape is a full cube but vanilla excludes them from the
  // full-block list because hasDynamicShape() is true.
  'shulker_box', 'white_shulker_box', 'orange_shulker_box', 'magenta_shulker_box',
  'light_blue_shulker_box', 'yellow_shulker_box', 'lime_shulker_box', 'pink_shulker_box',
  'gray_shulker_box', 'light_gray_shulker_box', 'cyan_shulker_box', 'purple_shulker_box',
  'blue_shulker_box', 'brown_shulker_box', 'green_shulker_box', 'red_shulker_box',
  'black_shulker_box',
]);

let shapeTable = null;
let shapeTableSet = false;
let nodeShapeTried = false;

/** Supply mc263-shapes.json for exact full-cube classification in any runtime. */
export function setTemplateShapeTable263(data) {
  shapeTable = data && data.blocks && data.shapes ? data : null;
  shapeTableSet = true;
  templateCache.clear();
  rawTemplateCache.clear();
}

function getShapeTable() {
  if (shapeTable) return shapeTable;
  if (shapeTableSet) return null;
  if (nodeShapeTried) return null;
  nodeShapeTried = true;
  if (typeof process !== 'undefined' && typeof process.getBuiltinModule === 'function') {
    const fs = process.getBuiltinModule('node:fs');
    const path = process.getBuiltinModule('node:path');
    if (fs && path) {
      for (const base of [process.cwd(), path.join(process.cwd(), '..'), path.join(process.cwd(), '..', '..')]) {
        const p = path.join(base, 'app', 'data', 'mc263-shapes.json');
        if (!fs.existsSync(p)) continue;
        try {
          const j = JSON.parse(fs.readFileSync(p, 'utf8'));
          if (j && j.blocks && j.shapes) { shapeTable = j; return shapeTable; }
        } catch { /* keep tag/property fallback */ }
      }
    }
  }
  return null;
}

let nonFullTagBlocks = null;
function getNonFullTagBlocks() {
  if (nonFullTagBlocks) return nonFullTagBlocks;
  nonFullTagBlocks = new Set();
  // Real 26.3 block tags whose members never have a full-block collision box
  // (slabs and pistons are state-dependent and handled separately above).
  for (const tag of ['air', 'stairs', 'walls', 'fences', 'fence_gates', 'doors', 'trapdoors',
    'standing_signs', 'wall_signs', 'ceiling_hanging_signs', 'wall_hanging_signs',
    'all_signs', 'all_hanging_signs', 'banners', 'buttons', 'pressure_plates',
    'wool_carpets', 'beds', 'candles', 'candle_cakes', 'rails', 'saplings', 'flowers',
    'small_flowers', 'crops', 'corals', 'wall_corals', 'chains', 'lanterns', 'bars',
    'cauldrons', 'flower_pots', 'anvil', 'shulker_boxes', 'skulls', 'campfires',
    'copper_golem_statues']) {
    const s = getBlockTag(tag);
    for (const n of s) nonFullTagBlocks.add(n);
  }
  return nonFullTagBlocks;
}

/** Exact BlockState.isCollisionShapeFullBlock for a 26.3 state. */
export function templateBlockIsFullCube263(state) {
  ensureBlocksReady();
  const b = blockForState(state);
  if (!b) return false;
  if (DYNAMIC_SHAPE_BLOCKS263.has(b.name)) return false;
  // #minecraft:slabs + type property: only the double slab is a full cube.
  if (getBlockTag('slabs').has(b.name)) return valueOfState263(state, 'type') === 'double';
  // PistonBaseBlock: the retracted piston base is a full cube; the extended
  // base (with the arm cut-out) is not.
  if (b.name === 'piston' || b.name === 'sticky_piston') {
    return valueOfState263(state, 'extended') !== 'true';
  }
  const st = getShapeTable();
  if (st) {
    const raw = st.blocks && st.blocks[b.name];
    if (raw !== undefined) {
      const local = state - b.minStateId;
      const sid = Array.isArray(raw) ? raw[local] : raw;
      const boxes = sid == null ? [] : ((st.shapes && st.shapes[sid]) || []);
      if (boxes.length !== 1) return false;
      const box = boxes[0];
      return Array.isArray(box) && box.length === 6
        && box[0] === 0 && box[1] === 0 && box[2] === 0
        && box[3] === 1 && box[4] === 1 && box[5] === 1;
    }
  }
  // Fallback without the shape report: real tag + property checks only.
  if (b.boundingBox === 'empty') return false;
  if (getNonFullTagBlocks().has(b.name)) return false;
  return true;
}

function classifyFullBlock(state, name) {
  void name; // kept in the call signature for diagnostics
  return templateBlockIsFullCube263(state);
}

function parseEntityRef(e) {
  if (!e || typeof e !== 'object') return null;
  let pos = e.pos;
  if (pos && !Array.isArray(pos)) pos = Array.isArray(pos.value) ? pos.value : [pos.x ?? pos[0], pos.y ?? pos[1], pos.z ?? pos[2]];
  let bp = e.blockPos ?? e.block_pos;
  if (bp && !Array.isArray(bp)) bp = Array.isArray(bp.value) ? bp.value : [bp.x ?? bp[0], bp.y ?? bp[1], bp.z ?? bp[2]];
  const nbt = e.nbt;
  if (!Array.isArray(pos) || !Array.isArray(bp) || !nbt || typeof nbt !== 'object') return null;
  return {
    pos: [Number(pos[0]) || 0, Number(pos[1]) || 0, Number(pos[2]) || 0],
    blockPos: [Number(bp[0]) | 0, Number(bp[1]) | 0, Number(bp[2]) | 0],
    nbt,
  };
}

function cmpPos(a, b) {
  return (a.y - b.y) || (a.x - b.x) || (a.z - b.z);
}

/** Sort like StructureTemplate.loadPalette: full cubes, then other, then NBT blocks; each by y,x,z. */
function orderTemplateBlocks(blocks) {
  const full = [], other = [], bes = [];
  for (const b of blocks) {
    if (b.nbt != null) bes.push(b);
    else if (classifyFullBlock(b.state, b.name)) full.push(b);
    else other.push(b);
  }
  full.sort(cmpPos); other.sort(cmpPos); bes.sort(cmpPos);
  return full.concat(other, bes);
}

function parseTemplateBytes(id, bytes) {
  ensureBlocksReady();
  const root = plain(readNbt(bytes).value);
  const sz = root.size || [0, 0, 0];
  const size = [Number(sz[0] ?? sz.x ?? 0) | 0, Number(sz[1] ?? sz.y ?? 0) | 0, Number(sz[2] ?? sz.z ?? 0) | 0];
  const rawPalettesList = Array.isArray(root.palettes) && root.palettes.length
    ? root.palettes
    : [Array.isArray(root.palette) ? root.palette : []];
  const rawBlocks = Array.isArray(root.blocks) ? root.blocks : [];
  const palettes = [];
  for (let pi = 0; pi < rawPalettesList.length; pi++) {
    const paletteEntries = rawPalettesList[pi] || [];
    const palette = new Int32Array(paletteEntries.length);
    const paletteNames = new Array(paletteEntries.length);
    for (let i = 0; i < paletteEntries.length; i++) {
      try {
        palette[i] = stateFromPaletteEntry(paletteEntries[i]);
      } catch (e) {
        throw new Error('template ' + id + ' palette[' + i + ']: ' + e.message);
      }
      const b = blockForState(palette[i]);
      paletteNames[i] = b ? b.name : '';
    }
    const blocks = [];
    for (let i = 0; i < rawBlocks.length; i++) {
      const rb = rawBlocks[i];
      const p = rb.pos || [0, 0, 0];
      const si = rb.state | 0;
      if (si < 0 || si >= palette.length) throw new Error('template ' + id + ': bad palette index ' + si);
      const state = palette[si];
      const name = paletteNames[si];
      const blk = { x: Number(p[0]) | 0, y: Number(p[1]) | 0, z: Number(p[2]) | 0, state, name };
      if (rb.nbt && typeof rb.nbt === 'object') blk.nbt = rb.nbt;
      blocks.push(blk);
    }
    const ordered = orderTemplateBlocks(blocks);
    palettes.push({ blocks: ordered, palette, paletteNames, rawPalette: paletteEntries });
  }
  const entities = [];
  const rawEntities = Array.isArray(root.entities) ? root.entities : [];
  for (const re of rawEntities) {
    const ent = parseEntityRef(re);
    if (ent) entities.push(ent);
  }
  const first = palettes[0] || { blocks: [], palette: new Int32Array(0), paletteNames: [], rawPalette: [] };
  return {
    id,
    size,
    palettes,
    palette: first.palette,
    paletteNames: first.paletteNames,
    rawPalette: first.rawPalette,
    rawPalettes: rawPalettesList,
    blocks: first.blocks,
    entities,
    dataVersion: root.DataVersion,
  };
}

/** Parse a template without caching (tests / validation). */
export function getTemplateRaw(id) {
  if (!packEntries) throw new Error('template pack not loaded');
  const ent = templateEntry(id);
  if (!ent) throw new Error('unknown template ' + id);
  const bytes = readEntry(ent.rel);
  if (!bytes) throw new Error('template ' + id + ' missing bytes');
  return parseTemplateBytes(ent.id, bytes);
}

export function getTemplate(id) {
  if (!packEntries) throw new Error('template pack not loaded');
  const ent = templateEntry(id);
  if (!ent) throw new Error('unknown template ' + id);
  if (templateCache.has(ent.id)) {
    const t = templateCache.get(ent.id);
    templateCache.delete(ent.id); templateCache.set(ent.id, t);
    return t;
  }
  const bytes = readEntry(ent.rel);
  const t = parseTemplateBytes(ent.id, bytes);
  if (templateCache.size >= MAX_TEMPLATE_CACHE) templateCache.delete(templateCache.keys().next().value);
  templateCache.set(ent.id, t);
  return t;
}

function getJsonCached(cache, id, relPrefix) {
  const bare = resolveId(id);
  if (cache.has(bare)) return cache.get(bare);
  if (!packEntries) return null;
  const j = readJsonEntry(relPrefix + bare + '.json');
  if (cache.size >= MAX_JSON_CACHE) cache.delete(cache.keys().next().value);
  cache.set(bare, j);
  return j;
}

export function getPool(id) { return getJsonCached(poolCache, id, 'worldgen/template_pool/'); }
export function getProcessorList(id) { return getJsonCached(processorCache, id, 'worldgen/processor_list/'); }
export function getStructureDef(id) { return getJsonCached(structureCache, id, 'worldgen/structure/'); }
export function getStructureSet(id) { return getJsonCached(structureSetCache, id, 'worldgen/structure_set/'); }

/** Get blocks of a template flagged as jigsaw blocks with their plain NBT. */
export function getJigsawBlocks(templateId) {
  const t = typeof templateId === 'string' ? getTemplate(templateId) : templateId;
  const out = [];
  for (const b of t.blocks) {
    if (b.name === 'jigsaw') out.push(b);
  }
  return out;
}

// ---- RNG helpers -------------------------------------------------------

/** Mth.getSeed(x,y,z): signed 64-bit BigInt exactly as Java 26.3. */
export function mthGetSeed(x, y, z) {
  const xi = Math.imul(x | 0, 3129871) | 0;
  let seed = BigInt(xi) ^ BigInt.asIntN(64, BigInt(z | 0) * 116129781n) ^ BigInt(y | 0);
  seed = BigInt.asIntN(64, seed);
  seed = BigInt.asIntN(64, seed * seed * 42317861n + seed * 11n);
  return seed >> 16n;
}

function positionalRandomAt(x, y, z) {
  return new JavaRandom(mthGetSeed(x | 0, y | 0, z | 0));
}

function normalizeRandom(r) {
  if (!r) return null;
  if (typeof r.nextInt !== 'function') return null;
  return {
    nextInt(n) { return r.nextInt(n); },
    nextFloat() { return typeof r.nextFloat === 'function' ? r.nextFloat() : 0; },
    nextBoolean() { return typeof r.nextBoolean === 'function' ? !!r.nextBoolean() : this.nextFloat() < 0.5; },
    nextLong() {
      if (typeof r.nextLong === 'function') return BigInt.asIntN(64, BigInt(r.nextLong()));
      // Java Random fallback: two 32-bit words.
      const hi = BigInt((r.nextInt ? r.nextInt(0x7fffffff) : 0) | 0);
      const lo = BigInt((r.nextInt ? r.nextInt(0x7fffffff) : 0) | 0);
      return BigInt.asIntN(64, (hi << 32n) | (lo & 0xffffffffn));
    },
  };
}

function finiteNumber(v, d = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

function normalizePos(p) {
  if (!p) return { x: 0, y: 0, z: 0 };
  if (Array.isArray(p)) return { x: finiteNumber(p[0]) | 0, y: finiteNumber(p[1]) | 0, z: finiteNumber(p[2]) | 0 };
  return { x: finiteNumber(p.x) | 0, y: finiteNumber(p.y) | 0, z: finiteNumber(p.z) | 0 };
}

function normalizeRotation(rot) {
  if (rot === undefined || rot === null) return 0;
  if (typeof rot === 'string') {
    const s = rot.trim().toLowerCase().replace(/^minecraft:/, '');
    if (s === 'clockwise_90' || s === 'cw90' || s === 'clockwise90') return 1;
    if (s === 'clockwise_180' || s === '180' || s === 'cw180') return 2;
    if (s === 'counterclockwise_90' || s === 'ccw90' || s === 'counterclockwise90') return 3;
    if (s === 'none' || s === '0') return 0;
  }
  return ((Number(rot) | 0) % 4 + 4) % 4;
}

function normalizeClip(clip) {
  if (!clip) return null;
  if (Array.isArray(clip)) return clip.length >= 6 ? clip.map((v) => Number(v) | 0) : null;
  if (typeof clip === 'object' && clip.minX !== undefined) {
    return [clip.minX | 0, clip.minY | 0, clip.minZ | 0, clip.maxX | 0, clip.maxY | 0, clip.maxZ | 0];
  }
  return null;
}

function insideClip(clip, x, y, z) {
  return x >= clip[0] && y >= clip[1] && z >= clip[2]
    && x <= clip[3] && y <= clip[4] && z <= clip[5];
}

function cloneNbt(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(cloneNbt);
  if (ArrayBuffer.isView(v)) {
    return typeof v.constructor.from === 'function' ? v.constructor.from(v) : v.slice();
  }
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = cloneNbt(x);
  return out;
}

function mergeNbt(dst, src) {
  for (const [k, v] of Object.entries(src || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v)
      && dst[k] && typeof dst[k] === 'object' && !Array.isArray(dst[k]) && !ArrayBuffer.isView(dst[k])) {
      dst[k] = mergeNbt({ ...dst[k] }, v);
    } else {
      dst[k] = cloneNbt(v);
    }
  }
  return dst;
}

function wrapDegrees(a) {
  let v = a % 360;
  if (v >= 180) v -= 360;
  if (v < -180) v += 360;
  return v;
}

// ---- processors -------------------------------------------------------

class FallbackRng {
  constructor(seed = 0x263263) { this.s = (Number(seed) >>> 0) || 1; }
  nextFloat() {
    this.s = (Math.imul(this.s, 1664525) + 1013904223) >>> 0;
    return this.s / 4294967296;
  }
  nextInt(n) { n = n | 0; return n <= 0 ? 0 : Math.floor(this.nextFloat() * n); }
  nextBoolean() { return this.nextFloat() < 0.5; }
  nextLong() {
    const a = BigInt(this.nextInt(0x7fffffff) | 0);
    const b = BigInt(this.nextInt(0x7fffffff) | 0);
    return BigInt.asIntN(64, (a << 32n) | (b & 0xffffffffn));
  }
}

function normalizeProcessorSpec(spec) {
  if (!spec) return [];
  if (typeof spec === 'string') {
    const j = getProcessorList(spec);
    return j ? normalizeProcessorSpec(j) : [];
  }
  if (Array.isArray(spec)) return spec;
  if (typeof spec === 'object') {
    if (Array.isArray(spec.processors)) return spec.processors;
    if (spec.processor_type || spec.type) return [spec];
    // Holder<StructureProcessorList> JSON ({id: "minecraft:fossil_rot"}).
    if (typeof spec.id === 'string') {
      const j = getProcessorList(spec.id);
      return j ? normalizeProcessorSpec(j) : [];
    }
  }
  return [];
}

function stateFromOutput(out) {
  if (out == null) return null;
  if (typeof out === 'number') return out;
  if (typeof out === 'string') return parseBlockStateString(out);
  if (typeof out === 'object') {
    if (out.Name !== undefined || out.id !== undefined || out.name !== undefined) return stateFromPaletteEntry(out);
    if (out.state !== undefined) return stateFromOutput(out.state);
  }
  return null;
}

function stripBlockProps(v) {
  if (typeof v === 'string') {
    const lb = v.indexOf('[');
    return resolveId(lb >= 0 ? v.slice(0, lb) : v);
  }
  if (v && typeof v === 'object') return resolveId(v.Name ?? v.id ?? v.name ?? '');
  return '';
}

/** RuleTest.test(state, pos, random) exactly per 26.3 classes. */
function testRuleTest(pred, stateId, pos, random) {
  if (!pred) return true;
  const type = resolveId(pred.predicate_type || pred.type || 'always_true');
  switch (type) {
    case 'always_true': return true;
    case 'block_match': {
      const want = stripBlockProps(pred.block);
      const b = blockForState(stateId);
      return !!want && !!b && b.name === want;
    }
    case 'blockstate_match': {
      let want;
      try { want = stateFromOutput(pred.block_state ?? pred.state ?? pred.block); } catch { return false; }
      return want !== null && stateId === want;
    }
    case 'tag_match': {
      const tag = getBlockTag(pred.tag ?? '');
      const b = blockForState(stateId);
      return !!b && tag.has(b.name);
    }
    case 'random_block_match': {
      const want = stripBlockProps(pred.block);
      const b = blockForState(stateId);
      if (!want || !b || b.name !== want) return false;
      return random.nextFloat() < Number(pred.probability ?? 1);
    }
    case 'random_blockstate_match': {
      let want;
      try { want = stateFromOutput(pred.block_state ?? pred.state ?? pred.block); } catch { return false; }
      if (want === null || stateId !== want) return false;
      return random.nextFloat() < Number(pred.probability ?? 1);
    }
    case 'all_of': {
      for (const r of pred.rules || []) if (!testRuleTest(r, stateId, pos, random)) return false;
      return true;
    }
    case 'any_of': {
      for (const r of pred.rules || []) if (testRuleTest(r, stateId, pos, random)) return true;
      return false;
    }
    case 'not': return !testRuleTest(pred.rule, stateId, pos, random);
    case 'height_match': {
      const min = Number(pred.min_inclusive ?? -Infinity);
      const max = Number(pred.max_inclusive ?? Infinity);
      return pos.y >= min && pos.y <= max;
    }
    default: return true;
  }
}

function testPosRuleTest(pred, templateRelativePos, worldPos, referencePos, random) {
  if (!pred) return true;
  const type = resolveId(pred.predicate_type || pred.type || 'always_true');
  if (type === 'always_true') return true;
  const minChance = Math.fround(Number(pred.min_chance ?? 0));
  const maxChance = Math.fround(Number(pred.max_chance ?? 0));
  const minDist = Number(pred.min_dist ?? pred.min_chunk ?? 0) | 0;
  const maxDist = Number(pred.max_dist ?? pred.max_chunk ?? 0) | 0;
  let dist;
  if (type === 'linear_pos') {
    dist = Math.abs(worldPos.x - referencePos.x) + Math.abs(worldPos.y - referencePos.y)
      + Math.abs(worldPos.z - referencePos.z);
  } else if (type === 'axis_aligned_linear_pos') {
    const axis = String(pred.axis ?? 'y').toLowerCase();
    if (axis === 'x') dist = Math.abs(worldPos.x - referencePos.x);
    else if (axis === 'z') dist = Math.abs(worldPos.z - referencePos.z);
    else dist = Math.abs(worldPos.y - referencePos.y);
  } else {
    return true;
  }
  // Vanilla LinearPosTest / AxisAlignedLinearPosTest: float math through
  // Mth.inverseLerp + Mth.clampedLerp, then compare with random.nextFloat().
  const rnd = Math.fround(random.nextFloat());
  const inv = Math.fround(Math.fround(Math.fround(dist) - Math.fround(minDist))
    / Math.fround(Math.fround(maxDist) - Math.fround(minDist)));
  let chance;
  if (inv < 0) chance = minChance;
  else if (inv > 1) chance = maxChance;
  else chance = Math.fround(minChance + Math.fround(inv * Math.fround(maxChance - minChance)));
  return rnd <= chance;
}

function withPropertiesOf(dstName, srcState) {
  const dst = getBlock263ByName(dstName);
  if (!dst) return null;
  const src = blockForState(srcState);
  const props = {};
  if (src) {
    for (const p of dst.states || []) {
      const v = valueOfState263(srcState, p.name);
      if (v === undefined) continue;
      if (p.type === 'bool') props[p.name] = v === 'true' || v === true;
      else if (!p.values || p.values.includes(String(v))) props[p.name] = String(v);
    }
  }
  try { return stateWith263(dstName, props); } catch { return defaultState263(dstName); }
}

/** HolderSet<Block> JSON: '#tag', block id, array of ids/objects, or {tag}. */
function parseBlockSet(v) {
  const set = new Set();
  if (typeof v === 'string') {
    if (v.startsWith('#')) return getBlockTag(v.slice(1));
    const n = stripBlockProps(v);
    if (n) set.add(n);
    return set;
  }
  if (Array.isArray(v)) {
    for (const x of v) for (const n of parseBlockSet(x)) set.add(n);
    return set;
  }
  if (v && typeof v === 'object') {
    if (typeof v.tag === 'string') return getBlockTag(v.tag.replace(/^#/, ''));
    const n = resolveId(v.Name ?? v.id ?? v.name ?? v.block ?? '');
    if (n) set.add(n);
  }
  return set;
}

const BLACKSTONE_REPLACE = {
  cobblestone: 'blackstone', mossy_cobblestone: 'blackstone',
  stone: 'polished_blackstone', stone_bricks: 'polished_blackstone_bricks',
  mossy_stone_bricks: 'polished_blackstone_bricks',
  cobblestone_stairs: 'blackstone_stairs', mossy_cobblestone_stairs: 'blackstone_stairs',
  stone_stairs: 'polished_blackstone_stairs', stone_brick_stairs: 'polished_blackstone_brick_stairs',
  mossy_stone_brick_stairs: 'polished_blackstone_brick_stairs',
  cobblestone_slab: 'blackstone_slab', mossy_cobblestone_slab: 'blackstone_slab',
  smooth_stone_slab: 'polished_blackstone_slab', stone_slab: 'polished_blackstone_slab',
  stone_brick_slab: 'polished_blackstone_brick_slab', mossy_stone_brick_slab: 'polished_blackstone_brick_slab',
  stone_brick_wall: 'polished_blackstone_brick_wall', mossy_stone_brick_wall: 'polished_blackstone_brick_wall',
  cobblestone_wall: 'blackstone_wall', mossy_cobblestone_wall: 'blackstone_wall',
  chiseled_stone_bricks: 'chiseled_polished_blackstone',
  cracked_stone_bricks: 'cracked_polished_blackstone_bricks',
  iron_bars: 'iron_chain',
};

function applyBlockEntityModifier(mod, random, existingTag) {
  if (!mod) return existingTag;
  const mt = resolveId(typeof mod === 'string' ? mod : (mod.type || mod.processor_type || 'pass'));
  if (mt === 'passthrough') return existingTag;
  if (mt === 'clear' || mt === 'clear_loot') return {};
  if (mt === 'append_static') {
    const base = existingTag ? cloneNbt(existingTag) : {};
    return mergeNbt(base, mod.data || {});
  }
  if (mt === 'append_loot') {
    const base = existingTag ? cloneNbt(existingTag) : {};
    if (mod.loot_table) {
      const lt = String(mod.loot_table);
      base.LootTable = lt.includes(':') ? lt : NS + lt;
    }
    base.LootTableSeed = BigInt.asIntN(64, random.nextLong());
    return base;
  }
  return existingTag;
}

function getRandomBlockFacingStairs(random, stairName) {
  const dirs = ['north', 'east', 'south', 'west'];
  const facing = dirs[random.nextInt(4)];
  // Half enum order: TOP, BOTTOM.
  const half = random.nextInt(2) === 0 ? 'top' : 'bottom';
  return stateWith263(stairName, { facing, half, shape: 'straight', waterlogged: false });
}

function replaceBlockOutput(info, newState) {
  const b = blockForState(newState);
  return { ...info, state: newState, name: b ? b.name : info.name };
}

function processBlockAge(ctx, info, mossiness, defaultRng) {
  const random = ctx.settings.processorRandom || defaultRng;
  const state = info.state;
  const name = info.name;
  let newState = null;
  if (name === 'stone_bricks' || name === 'stone' || name === 'chiseled_stone_bricks') {
    if (random.nextFloat() < 0.5) {
      // Vanilla builds both replacement arrays eagerly: the non-mossy stair
      // state and the mossy stair state each draw facing + half BEFORE the
      // mossiness roll and the final two-way pick.
      const nonMossyStairs = getRandomBlockFacingStairs(random, 'stone_brick_stairs');
      const mossyStairs = getRandomBlockFacingStairs(random, 'mossy_stone_brick_stairs');
      const nonMossy = [stateWith263('cracked_stone_bricks'), nonMossyStairs];
      const mossy = [stateWith263('mossy_stone_bricks'), mossyStairs];
      const arr = random.nextFloat() < mossiness ? mossy : nonMossy;
      newState = arr[random.nextInt(arr.length)];
    }
  } else if (isBlockTagged(name, 'stairs', '_stairs')) {
    if (random.nextFloat() < 0.5) {
      const nonMossy = [stateWith263('stone_slab'), stateWith263('stone_brick_slab')];
      const mossy = [withPropertiesOf('mossy_stone_brick_stairs', state), stateWith263('mossy_stone_brick_slab')];
      const arr = random.nextFloat() < mossiness ? mossy : nonMossy;
      newState = arr[random.nextInt(arr.length)];
    }
  } else if (isBlockTagged(name, 'slabs', '_slab')) {
    if (random.nextFloat() < mossiness) newState = withPropertiesOf('mossy_stone_brick_slab', state);
  } else if (isBlockTagged(name, 'walls', '_wall')) {
    if (random.nextFloat() < mossiness) newState = withPropertiesOf('mossy_stone_brick_wall', state);
  } else if (name === 'obsidian') {
    if (random.nextFloat() < 0.15) newState = stateWith263('crying_obsidian');
  }
  return newState != null ? replaceBlockOutput(info, newState) : info;
}

const tagSetCache = new Map();
function isBlockTagged(name, tag, fallbackRe) {
  let set = tagSetCache.get(tag);
  if (set === undefined) {
    set = getBlockTag(tag);
    tagSetCache.set(tag, set);
  }
  if (set.size > 0) return set.has(name);
  return fallbackRe ? fallbackRe.test(name) : false;
}

function makeProcessor(spec, env, settings) {
  const type = resolveId(spec.processor_type || spec.type || '');
  const ctxDefaultRng = (info) => new JavaRandom(mthGetSeed(info.pos.x | 0, info.pos.y | 0, info.pos.z | 0));

  if (type === 'rule') {
    const rules = Array.isArray(spec.rules) ? spec.rules : [];
    return {
      evaluatesEntirePieceState: false,
      processBlock(ctx, info) {
        const random = new JavaRandom(mthGetSeed(info.pos.x | 0, info.pos.y | 0, info.pos.z | 0));
        for (const rule of rules) {
          if (!testRuleTest(rule.input_predicate, info.state, info.pos, random)) continue;
          const loc = rule.location_predicate;
          if (loc) {
            const lt = resolveId(loc.predicate_type || loc.type || 'always_true');
            if (lt !== 'always_true') {
              const ws = ctx.worldState(info);
              if (!testRuleTest(loc, ws == null ? 0 : ws, info.pos, random)) continue;
            }
          }
          if (rule.position_predicate
            && !testPosRuleTest(rule.position_predicate, info.raw, info.pos, ctx.referencePos, random)) continue;
          let st;
          try { st = stateFromOutput(rule.output_state); } catch { st = null; }
          if (st == null) continue;
          const b = blockForState(st);
          const nb = { ...info, state: st, name: b ? b.name : info.name };
          nb.nbt = applyBlockEntityModifier(rule.block_entity_modifier, random, info.nbt);
          return nb;
        }
        return info;
      },
    };
  }

  if (type === 'block_rot') {
    const integrity = Number(spec.integrity ?? 1);
    const rottable = spec.rottable_blocks !== undefined && spec.rottable_blocks !== null
      ? parseBlockSet(spec.rottable_blocks) : null;
    return {
      evaluatesEntirePieceState: false,
      processBlock(ctx, info) {
        if (rottable && !rottable.has(info.name)) return info;
        const random = ctx.settings.processorRandom || ctxDefaultRng(info);
        return random.nextFloat() <= integrity ? info : null;
      },
    };
  }

  if (type === 'protected_blocks') {
    const set = parseBlockSet(spec.value);
    return {
      evaluatesEntirePieceState: false,
      processBlock(ctx, info) {
        const ws = ctx.worldState(info);
        if (ws == null) return info;
        const b = blockForState(ws);
        return b && set.has(b.name) ? null : info;
      },
    };
  }

  if (type === 'capped') {
    const delegateSpec = spec.delegate || {};
    const delegate = makeProcessor(delegateSpec, env, settings);
    const limitProv = spec.limit;
    return {
      evaluatesEntirePieceState: true,
      processBlock(ctx, info) { return info; },
      finalize(ctx, originalList, processedList) {
        const maxLimit = intProviderMax(limitProv);
        if (!maxLimit || !processedList.length) return processedList;
        if (originalList.length !== processedList.length) return processedList;
        const random = ctx.cappedRandom(ctx.targetPosition);
        const maxToReplace = Math.min(sampleIntProvider(limitProv, random), processedList.length);
        if (maxToReplace < 1) return processedList;
        const indices = [];
        for (let i = 0; i < processedList.length; i++) indices.push(i);
        // Util.shuffle: for (i = size; i > 1; i--) swap(i-1, nextInt(i))
        for (let i = indices.length; i > 1; i--) {
          const j = random.nextInt(i);
          const t = indices[i - 1]; indices[i - 1] = indices[j]; indices[j] = t;
        }
        let replaced = 0;
        const out = processedList.slice();
        for (let k = 0; k < indices.length && replaced < maxToReplace; k++) {
          const idx = indices[k];
          const original = originalList[idx];
          const current = out[idx];
          if (!delegate.processBlock) continue;
          const maybe = delegate.processBlock(ctx, current);
          if (maybe != null && !sameBlockInfo(current, maybe)) {
            replaced++;
            out[idx] = maybe;
          }
        }
        return out;
      },
    };
  }

  if (type === 'block_ignore') {
    const ignore = new Set();
    if (typeof spec.blocks === 'string') ignore.add(resolveId(spec.blocks));
    else if (Array.isArray(spec.blocks)) {
      for (const b of spec.blocks) ignore.add(typeof b === 'string' ? resolveId(stripBlockProps(b)) : resolveId(b?.Name ?? b?.id ?? b?.block ?? ''));
    }
    return {
      evaluatesEntirePieceState: false,
      processBlock(ctx, info) { return ignore.has(info.name) ? null : info; },
    };
  }

  if (type === 'jigsaw_replacement') {
    return {
      evaluatesEntirePieceState: false,
      processBlock(ctx, info) {
        if (info.name !== 'jigsaw') return info;
        const nbt = info.nbt;
        // Vanilla JigsawReplacementProcessor: a jigsaw with no NBT is kept
        // (warn, do not replace). Only NBT-bearing jigsaws are replaced.
        if (!nbt || typeof nbt !== 'object') return info;
        let fs = 'minecraft:air';
        if (nbt.final_state !== undefined && nbt.final_state !== null) fs = String(nbt.final_state);
        else if (nbt.FinalState !== undefined && nbt.FinalState !== null) fs = String(nbt.FinalState);
        let st;
        try { st = parseBlockStateString(fs); } catch { return null; }
        const b = blockForState(st);
        if (!b) return null;
        if (b.name === 'structure_void') return null;
        return { ...info, state: st, name: b.name, nbt: null };
      },
    };
  }

  if (type === 'gravity') {
    const heightmap = spec.heightmap || 'WORLD_SURFACE_WG';
    const offset = Number(spec.offset ?? 0) | 0;
    return {
      evaluatesEntirePieceState: false,
      processBlock(ctx, info) {
        const h = ctx.heightAt ? ctx.heightAt(info.pos.x, info.pos.z, heightmap) : null;
        if (h == null || !Number.isFinite(h)) return info;
        const y = Math.floor(h) + offset + (info.raw ? (info.raw.y | 0) : (info.pos.y | 0));
        return { ...info, pos: { x: info.pos.x, y, z: info.pos.z } };
      },
    };
  }

  if (type === 'blackstone_replace') {
    return {
      evaluatesEntirePieceState: false,
      processBlock(ctx, info) {
        const to = BLACKSTONE_REPLACE[info.name];
        if (!to) return info;
        const oldState = info.state;
        const props = {};
        for (const prop of ['facing', 'half', 'type']) {
          const v = valueOfState263(oldState, prop);
          if (v !== undefined) props[prop] = v;
        }
        let st;
        try { st = stateWith263(to, props); } catch { st = defaultState263(to); }
        return replaceBlockOutput(info, st);
      },
    };
  }

  if (type === 'block_age') {
    const mossiness = Number(spec.mossiness ?? 0);
    return {
      evaluatesEntirePieceState: false,
      processBlock(ctx, info) {
        return processBlockAge(ctx, info, mossiness, ctxDefaultRng(info));
      },
    };
  }

  if (type === 'lava_submerged_block') {
    return {
      evaluatesEntirePieceState: false,
      processBlock(ctx, info) {
        const ws = ctx.worldState(info);
        if (ws == null) return info;
        const wb = blockForState(ws);
        if (!wb || wb.name !== 'lava') return info;
        if (isFullShapeState(info.state)) return info;
        return replaceBlockOutput(info, defaultState263('lava'));
      },
    };
  }

  // nop and unknown processors are no-ops.
  return { evaluatesEntirePieceState: false, processBlock(ctx, info) { return info; } };
}

function sameBlockInfo(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.state !== b.state) return false;
  if (a.pos.x !== b.pos.x || a.pos.y !== b.pos.y || a.pos.z !== b.pos.z) return false;
  if (a.nbt === b.nbt) return true;
  if (!a.nbt || !b.nbt) return false;
  try { return JSON.stringify(a.nbt, bigintReplacer) === JSON.stringify(b.nbt, bigintReplacer); } catch { return false; }
}
function bigintReplacer(k, v) { return typeof v === 'bigint' ? v.toString() + 'n' : v; }

function isFullShapeState(state) {
  return templateBlockIsFullCube263(state);
}

function intProviderMax(provider) {
  if (typeof provider === 'number') return provider | 0;
  if (!provider || typeof provider !== 'object') return 0;
  if (provider.max_inclusive !== undefined) return Number(provider.max_inclusive) | 0;
  if (provider.value !== undefined) return Number(provider.value) | 0;
  return 0;
}

function sampleIntProvider(provider, random) {
  if (typeof provider === 'number') return provider | 0;
  if (!provider || typeof provider !== 'object') return 0;
  const t = resolveId(provider.type || 'constant');
  if (t === 'constant') return Number(provider.value ?? 0) | 0;
  const min = Number(provider.min_inclusive ?? 0) | 0;
  const max = Number(provider.max_inclusive ?? min) | 0;
  if (t === 'biased_to_bottom' && max - min > 1) {
    const n = max - min + 1;
    return min + random.nextInt(random.nextInt(random.nextInt(n) + 1) + 1);
  }
  const span = max - min + 1;
  return min + (span > 0 ? random.nextInt(span) : 0);
}

// ---- applyProcessors (standalone helper) ------------------------------

function makeCtx(env, settings) {
  const world = (env && env.world) || null;
  const hAt = (env && typeof env.heightAt === 'function') ? env.heightAt
    : (world && typeof world.heightAt === 'function') ? (x, z, t) => world.heightAt(x, z, t) : null;
  const worldSeed = settings.worldSeed ?? 0;
  return {
    world,
    settings,
    env: env || {},
    targetPosition: normalizePos((env && (env.position || env.targetPosition)) || { x: 0, y: 0, z: 0 }),
    referencePos: normalizePos((env && env.referencePos) || (env && (env.position || env.targetPosition)) || { x: 0, y: 0, z: 0 }),
    heightAt: hAt,
    cappedRandom(position) {
      const base = new JavaRandom(BigInt.asIntN(64, BigInt(worldSeed)));
      const forked = BigInt.asIntN(64, base.nextLong());
      const posSeed = mthGetSeed(position.x | 0, position.y | 0, position.z | 0);
      return new JavaRandom(BigInt.asIntN(64, posSeed ^ forked));
    },
    worldState(info) {
      if (env && typeof env.locationStateAt === 'function') {
        const s = env.locationStateAt(info.raw || info);
        return s == null ? null : s;
      }
      if (env && typeof env.locationBlockAt === 'function') {
        const n = env.locationBlockAt(info.raw || info);
        if (n == null) return null;
        const bb = getBlock263ByName(resolveId(String(n)));
        return bb ? bb.defaultState : null;
      }
      if (env && typeof env.stateAt === 'function') {
        const s = env.stateAt(info.pos.x, info.pos.y, info.pos.z);
        return s == null ? null : s;
      }
      if (world && typeof world.stateAt === 'function') {
        try {
          const s = world.stateAt(info.pos.x, info.pos.y, info.pos.z);
          return s == null ? 0 : s;
        } catch { return 0; }
      }
      return null;
    },
  };
}

/**
 * Run a processor list (array, {processors:[...]}, or processor-list id string)
 * over raw template-local blocks. Returns a new array (removed blocks are
 * dropped). Blocks keep their coordinates unless a processor (gravity) moves
 * them. env: {rng/random, seed, worldSeed, locationBlockAt, locationStateAt,
 * stateAt, world, heightAt, referencePos, position}.
 */
export function applyProcessors(blocks, processorsSpec, env = {}) {
  const list = normalizeProcessorSpec(processorsSpec);
  if (!list.length) return blocks.map((b) => ({ ...b }));
  const rng = normalizeRandom(env && (env.rng || env.random));
  const settings = {
    processorRandom: rng,
    worldSeed: env && (env.worldSeed ?? env.seed) !== undefined ? (env.worldSeed ?? env.seed) : 0,
  };
  const ctx = makeCtx(env || {}, settings);
  const procs = list.map((p) => makeProcessor(p, env || {}, settings));
  let originals = [], processed = [];
  for (const b of blocks) {
    const pos = { x: b.x | 0, y: b.y | 0, z: b.z | 0 };
    let info = { ...b, pos, raw: b, name: b.name ?? (blockForState(b.state)?.name ?? '') };
    for (const proc of procs) {
      if (!proc.processBlock) continue;
      info = proc.processBlock(ctx, info);
      if (info == null) break;
    }
    if (info != null) {
      originals.push(b);
      processed.push(info);
    }
  }
  for (const proc of procs) {
    if (proc.finalize) processed = proc.finalize(ctx, originals, processed);
  }
  return processed.map((info) => {
    const out = { ...(info.raw || {}) };
    out.x = info.pos.x | 0; out.y = info.pos.y | 0; out.z = info.pos.z | 0;
    out.state = info.state;
    out.name = info.name;
    if (info.nbt !== undefined) out.nbt = info.nbt;
    return out;
  });
}

// ---- placement --------------------------------------------------------

const RANDOMIZABLE_CONTAINERS = new Set([
  'chest', 'trapped_chest', 'barrel', 'hopper', 'dispenser', 'dropper', 'decorated_pot', 'crafter',
  'shulker_box', 'white_shulker_box', 'orange_shulker_box', 'magenta_shulker_box',
  'light_blue_shulker_box', 'yellow_shulker_box', 'lime_shulker_box', 'pink_shulker_box',
  'gray_shulker_box', 'light_gray_shulker_box', 'cyan_shulker_box', 'purple_shulker_box',
  'blue_shulker_box', 'brown_shulker_box', 'green_shulker_box', 'red_shulker_box',
  'black_shulker_box', 'copper_chest', 'exposed_copper_chest', 'weathered_copper_chest',
  'oxidized_copper_chest', 'waxed_copper_chest', 'waxed_exposed_copper_chest',
  'waxed_weathered_copper_chest', 'waxed_oxidized_copper_chest',
]);
function isRandomizableContainer(name) { return RANDOMIZABLE_CONTAINERS.has(name); }

function isStructureAndAirIgnoreSpec(spec) {
  if (!spec || typeof spec !== 'object') return false;
  const t = resolveId(spec.processor_type || spec.type || '');
  if (t !== 'block_ignore') return false;
  const blocks = Array.isArray(spec.blocks) ? spec.blocks : (spec.blocks ? [spec.blocks] : []);
  let air = false, structureBlock = false;
  for (const b of blocks) {
    const n = stripBlockProps(b);
    if (n === 'air') air = true;
    else if (n === 'structure_block') structureBlock = true;
  }
  return air && structureBlock;
}

function isAirName(name) {
  return name === 'air' || name === 'cave_air' || name === 'void_air';
}

// FluidState of a cell for StructureTemplate APPLY_WATERLOGGING: source and
// flowing water both count (SimpleWaterloggedBlock.placeLiquid accepts any
// water fluid state); lava never fills a waterloggable block. A waterlogged
// block's own fluid state is a water source. Neighbour fluids are not read
// here: vanilla applies the cell's own replaced fluid state and lets the
// scheduled fluid tick queue fill neighbours later.
function fluidStateAt(world, x, y, z) {
  if (!world || typeof world.stateAt !== 'function') return null;
  let st;
  try { st = world.stateAt(x, y, z); } catch { return null; }
  if (st == null) return null;
  const b = blockForState(st);
  if (!b) return null;
  if (b.name === 'water' || b.name === 'lava') {
    let lvl;
    try { lvl = valueOfState263(st, 'level'); } catch { lvl = undefined; }
    return { name: b.name, source: lvl === undefined || String(lvl) === '0' };
  }
  try {
    const wl = valueOfState263(st, 'waterlogged');
    if (wl === true || String(wl) === 'true') return { name: 'water', source: true };
  } catch { /* not waterloggable */ }
  return null;
}

function canAcceptWaterLiquid263(name, state) {
  // SlabBlock refuses LiquidBlockContainer placement on a double slab.
  if (/_slab$/.test(name || '')) {
    let type;
    try { type = valueOfState263(state, 'type'); } catch { type = undefined; }
    if (type !== undefined && String(type) === 'double') return false;
  }
  return true;
}

// Keep every rotated/mirrored property while flipping waterlogged true.
function withWaterloggedState263(state) {
  const b = blockForState(state);
  if (!b) return state;
  const props = {};
  for (const p of (b.states || [])) {
    try { props[p.name] = valueOfState263(state, p.name); } catch { /* keep */ }
  }
  props.waterlogged = true;
  try { return stateWith263(b.name, props); } catch { return state; }
}

function runTemplate(templateIdOrObj, optsIn, collector) {
  const opts = optsIn || {};
  const template = typeof templateIdOrObj === 'string' ? getTemplate(templateIdOrObj)
    : (templateIdOrObj && typeof templateIdOrObj === 'object' ? templateIdOrObj : null);
  if (!template) throw new Error('template263: unknown template ' + templateIdOrObj);
  ensureBlocksReady();
  const size = template.size || [0, 0, 0];
  const origin = normalizePos(opts.origin || opts.position || { x: 0, y: 0, z: 0 });
  const rotation = normalizeRotation(opts.rotation);
  const mirror = mirrorName(opts.mirror);
  const clip = normalizeClip(opts.clip);
  const referencePos = opts.referencePos ? normalizePos(opts.referencePos) : origin;
  const targetPosition = opts.targetPosition ? normalizePos(opts.targetPosition) : origin;
  const world = opts.world || null;
  const keepJigsaw = !!opts.keepJigsawBlocks;
  const placeAir = opts.placeAir !== false;
  const ignoreEntities = !!opts.ignoreEntities;
  const projection = opts.projection === 'terrain_matching' ? 'terrain_matching' : 'rigid';
  const random = normalizeRandom(opts.random || opts.rng || null);
  const worldSeed = opts.worldSeed !== undefined ? opts.worldSeed : (opts.seed !== undefined ? opts.seed : 0);
  const liquidSettings = opts.liquidSettings || 'APPLY_WATERLOGGING';
  const emitOpt = typeof opts.emit === 'function' ? opts.emit : null;
  const emitFn = emitOpt || (world && typeof world.setState === 'function'
    ? (x, y, z, state) => world.setState(x, y, z, state)
    : (collector ? () => {} : null));
  if (!emitFn) throw new Error('placeTemplate: no emit or world.setState');

  const heightAt = typeof opts.heightAt === 'function' ? opts.heightAt
    : (world && typeof world.heightAt === 'function' ? (x, z, t) => world.heightAt(x, z, t) : null);

  const palettes = Array.isArray(template.palettes) && template.palettes.length
    ? template.palettes
    : [{ blocks: template.blocks || [], palette: template.palette, paletteNames: template.paletteNames }];
  // StructurePlaceSettings.getRandomPalette(palettes, position):
  //   palettes.get(settings.getRandom(position).nextInt(palettes.size()))
  // settings.getRandom(pos) returns settings.random when set, otherwise a
  // fresh positional JavaRandom seeded with Mth.getSeed(pos). Single-palette
  // templates still make the nextInt(1) draw. `opts.palette` is only an
  // explicit override for callers that already made the draw (for example
  // the compiled Rust template painter).
  let paletteIdx = 0;
  if (opts.palette !== undefined) paletteIdx = (Number(opts.palette) | 0) >>> 0;
  else {
    const settingsRandom = normalizeRandom(opts.settingsRandom || null);
    const paletteRandom = settingsRandom || positionalRandomAt(targetPosition.x, targetPosition.y, targetPosition.z);
    paletteIdx = paletteRandom.nextInt(palettes.length) >>> 0;
  }
  const paletteBlocks = (palettes[paletteIdx % palettes.length] || palettes[0]).blocks || [];

  const settings = {
    processorRandom: normalizeRandom(opts.processorRandom || null),
    worldSeed,
    rotation,
    mirror,
    origin,
    referencePos,
    clip,
  };
  const env = { worldSeed, world, heightAt };
  const specs = [];
  // SinglePoolElement.getSettings adds BlockIgnore(STRUCTURE_BLOCK) first.
  // LegacySinglePoolElement.getSettings pops it and appends
  // BlockIgnore(STRUCTURE_AND_AIR) after the element + projection processors.
  const legacy = opts.legacy === true || opts.elementType === 'legacy_single_pool_element'
    || opts.poolElementType === 'legacy_single_pool_element';
  // TemplateFeature/FossilFeature build a bare StructurePlaceSettings: no
  // implicit BlockIgnore/JigsawReplacement processors are added.
  const bareSettings = !!opts.noDefaultProcessors;
  if (!bareSettings) {
    if (!legacy) specs.push({ processor_type: 'minecraft:block_ignore', blocks: ['minecraft:structure_block'] });
    if (!keepJigsaw) specs.push({ processor_type: 'minecraft:jigsaw_replacement' });
  }
  for (const p of normalizeProcessorSpec(opts.processors)) specs.push(p);
  if (projection === 'terrain_matching') {
    specs.push({ processor_type: 'minecraft:gravity', heightmap: 'WORLD_SURFACE_WG', offset: -1 });
  }
  if (!bareSettings && legacy && !(specs.length && isStructureAndAirIgnoreSpec(specs[specs.length - 1]))) {
    specs.push({ processor_type: 'minecraft:block_ignore', blocks: ['minecraft:air', 'minecraft:structure_block'] });
  }
  const procs = specs.map((s) => makeProcessor(s, env, settings));
  const processAll = procs.some((p) => p.evaluatesEntirePieceState);

  const ctx = makeCtx(env, settings);
  ctx.targetPosition = targetPosition;
  ctx.referencePos = referencePos;
  ctx.heightAt = heightAt;
  ctx.worldState = (info) => {
    if (!world || typeof world.stateAt !== 'function') return null;
    try {
      const s = world.stateAt(info.pos.x, info.pos.y, info.pos.z);
      return s == null ? 0 : s;
    } catch { return 0; }
  };

  const originals = [];
  let processed = [];
  for (const raw of paletteBlocks) {
    const [lx, ly, lz] = transformPosition(raw.x, raw.y, raw.z, size, rotation, mirror);
    const wx = origin.x + lx, wy = origin.y + ly, wz = origin.z + lz;
    if (clip && !processAll && !insideClip(clip, wx, wy, wz)) continue;
    let info = {
      pos: { x: wx, y: wy, z: wz },
      state: raw.state,
      name: raw.name ?? (blockForState(raw.state)?.name ?? ''),
      nbt: raw.nbt != null ? cloneNbt(raw.nbt) : null,
      raw,
    };
    for (const proc of procs) {
      if (!proc.processBlock) continue;
      info = proc.processBlock(ctx, info);
      if (info == null) break;
    }
    if (info != null) {
      originals.push(raw);
      processed.push(info);
    }
  }
  for (const proc of procs) {
    if (proc.finalize) processed = proc.finalize(ctx, originals, processed);
  }

  let count = 0;
  for (const info of processed) {
    const px = info.pos.x | 0, py = info.pos.y | 0, pz = info.pos.z | 0;
    if (clip && !insideClip(clip, px, py, pz)) continue;
    if (!info.name || info.name === 'structure_void' || info.name === 'structure_block') continue;
    const outState = orientStateFor(info.state, rotation, mirror);
    const fb = blockForState(outState);
    const finalName = fb ? fb.name : info.name;
    if (finalName === 'structure_void' || finalName === 'structure_block') continue;
    if (!placeAir && isAirName(info.raw?.name ?? '') && isAir263(outState)) continue;
    let emitState = outState;
    // APPLY_WATERLOGGING (StructureTemplate.placeInWorld): liquid replaced at
    // the block's own cell is passed to LiquidBlockContainer.placeLiquid.
    // Flowing water is a water fluid state too, so it waterlogs the cell;
    // lava and neighbour fluids do not (the fluid tick queue spreads later).
    if (liquidSettings !== 'IGNORE_WATERLOGGING' && world && typeof world.stateAt === 'function') {
      const prevFluid = fluidStateAt(world, px, py, pz);
      if (prevFluid && prevFluid.name === 'water' && fb && canAcceptWaterLiquid263(finalName, outState)) {
        let wl = false;
        for (const p of (fb.states || [])) if (p.name === 'waterlogged' && p.type === 'bool') { wl = true; break; }
        if (wl) emitState = withWaterloggedState263(outState);
      }
    }
    let nbt = info.nbt;
    if (nbt != null && typeof nbt === 'object') {
      if (random && isRandomizableContainer(finalName)) {
        nbt = { ...cloneNbt(nbt), LootTableSeed: random.nextLong() };
      }
    }
    const raw = info.raw || {};
    const emitInfo = {
      name: finalName, nbt: nbt == null ? undefined : nbt, template: template.id,
      lx: raw.x | 0, ly: raw.y | 0, lz: raw.z | 0,
    };
    emitFn(px, py, pz, emitState, emitInfo);
    count++;
    if (collector) {
      collector.blocks.push({ x: px, y: py, z: pz, state: emitState, info: emitInfo });
      if (nbt != null) collector.blockEntities.push({ x: px, y: py, z: pz, block: finalName, nbt });
    }
    if (nbt != null && typeof opts.onBlockEntity === 'function') {
      opts.onBlockEntity(px, py, pz, nbt, emitInfo);
    }
  }

  if (!ignoreEntities && Array.isArray(template.entities) && template.entities.length) {
    for (const ent of template.entities) {
      const bp = ent.blockPos || [0, 0, 0];
      const [blx, bly, blz] = transformPosition(bp[0] | 0, bp[1] | 0, bp[2] | 0, size, rotation, mirror);
      const wbx = origin.x + blx, wby = origin.y + bly, wbz = origin.z + blz;
      if (clip && !insideClip(clip, wbx, wby, wbz)) continue;
      const ep = ent.pos || [0, 0, 0];
      const [flx, fly, flz] = transformVec3Position(ep[0], ep[1], ep[2], size, rotation, mirror);
      const wx = origin.x + flx, wy = origin.y + fly, wz = origin.z + flz;
      const nbt = cloneNbt(ent.nbt || {});
      delete nbt.UUID;
      nbt.Pos = [wx, wy, wz];
      if (nbt.block_pos !== undefined) nbt.block_pos = new Int32Array([wbx, wby, wbz]);
      if (Array.isArray(nbt.Rotation) && nbt.Rotation.length >= 2) {
        let yaw = Number(nbt.Rotation[0]) || 0;
        if (mirror === 'LEFT_RIGHT') yaw = 180 - yaw;
        else if (mirror === 'FRONT_BACK') yaw = -yaw;
        yaw = wrapDegrees(yaw + rotation * 90);
        nbt.Rotation = [yaw, Number(nbt.Rotation[1]) || 0];
      }
      const eInfo = { template: template.id, blockX: wbx, blockY: wby, blockZ: wbz };
      if (collector) {
        collector.entities.push({ x: wx, y: wy, z: wz, nbt, blockX: wbx, blockY: wby, blockZ: wbz });
      }
      if (typeof opts.onEntity === 'function') opts.onEntity(wx, wy, wz, nbt, eInfo);
    }
  }
  return count;
}

/**
 * Run a template and return the placed blocks, block entities and entities.
 * Returns {blocks:[{x,y,z,state,info}], blockEntities:[{x,y,z,block,nbt}],
 * entities:[{x,y,z,nbt,blockX,blockY,blockZ}], count}.
 */
export function processTemplate(templateIdOrObj, opts = {}) {
  const out = { blocks: [], blockEntities: [], entities: [], count: 0 };
  out.count = runTemplate(templateIdOrObj, opts, out);
  return out;
}

/**
 * Place a template into a world. Returns the number of blocks emitted.
 * opts: {origin|position:{x,y,z}, rotation, mirror, processors,
 *        rng/random/seed/worldSeed, emit(x,y,z,state,info) or
 *        world.setState(x,y,z,state) + optional world.stateAt/heightAt,
 *        clip:[minX,minY,minZ,maxX,maxY,maxZ] | {minX,...},
 *        keepJigsawBlocks=false, placeAir=true, ignoreEntities=false,
 *        referencePos, heightAt, projection:'rigid'|'terrain_matching',
 *        liquidSettings:'APPLY_WATERLOGGING'|'IGNORE_WATERLOGGING',
 *        onBlockEntity(x,y,z,nbt,info), onEntity(x,y,z,nbt,info)}
 * Origin is the min corner of the rotated/mirrored box.
 */
export function placeTemplate(templateIdOrObj, opts = {}) {
  return runTemplate(templateIdOrObj, opts || {}, null);
}

/** Bounding box of a placed template: [minX,minY,minZ,maxX,maxY,maxZ]. */
export function templateBoundingBox(templateIdOrObj, origin, rotation, mirror) {
  const t = typeof templateIdOrObj === 'string' ? getTemplate(templateIdOrObj) : templateIdOrObj;
  const s = transformedSize(t.size, rotation);
  const x = origin.x | 0, y = origin.y | 0, z = origin.z | 0;
  return [x, y, z, x + s[0] - 1, y + s[1] - 1, z + s[2] - 1];
}

/** Pack statistics for diagnostics. */
export function packStats() {
  if (!packEntries) return { loaded: false };
  let templates = 0, pools = 0, processors = 0, structures = 0, tags = 0, sets = 0;
  for (const k of Object.keys(packEntries)) {
    if (k.startsWith('structure/') && k.endsWith('.nbt')) templates++;
    else if (k.startsWith('worldgen/template_pool/')) pools++;
    else if (k.startsWith('worldgen/processor_list/')) processors++;
    else if (k.startsWith('worldgen/structure/')) structures++;
    else if (k.startsWith('worldgen/structure_set/')) sets++;
    else if (k.startsWith('tags/block/')) tags++;
  }
  return { loaded: true, entries: Object.keys(packEntries).length, templates, pools, processors, structures, sets, tags };
}

export const TEMPLATE_INTERNALS = {
  get templateCacheSize() { return templateCache.size; },
  clearCaches() {
    templateCache.clear(); rawTemplateCache.clear(); poolCache.clear(); processorCache.clear();
    structureCache.clear(); structureSetCache.clear(); tagCache.clear(); tagSetCache.clear();
    blockTagRawCache = null; shapeTable = null; shapeTableSet = false; nodeShapeTried = false; nonFullTagBlocks = null;
  },
};

export default {
  resolveId, hasTemplatePack, setTemplatePack, tryLoadDefaultPackNode, getBlockTag,
  listTemplateIds, listStructureSetIds, getTemplate, getTemplateRaw, getPool,
  getProcessorList, getStructureDef, getStructureSet, transformPosition,
  transformVec3Position, transformedSize, orientStateFor, mirrorName, mirrorCode,
  mthGetSeed, applyProcessors, processTemplate, placeTemplate, templateBoundingBox,
  setTemplateShapeTable263, templateBlockIsFullCube263,
};
