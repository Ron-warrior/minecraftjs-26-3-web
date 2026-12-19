// template263.js — native 26.3 structure-template engine.
//
// Reads the packed 26.3 templates/pools/processor lists
// (`assets/minecraft/structure-templates.bin`, built by
// tools/build-structure-templates263.mjs), resolves palette entries to 26.3
// global block-state ids, rotates/mirrors block states and positions, runs
// data-driven processors and emits blocks into a callback world.
//
// Browser-safe ESM: no static node: imports. Node callers use
// tryLoadDefaultPackNode() (process.getBuiltinModule) or setTemplatePack().

import { readNbt, plain } from '../../world/nbt.js';
import {
  initBlocks263, blockForState, getBlock263ByName, stateWith263,
  valueOfState263, defaultState263,
} from '../../world/blocks263.js';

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
    if (typeof id === 'string') return parseBlockStateString(id);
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

/** Output size after mirror + rotation (mirror keeps size; odd rotation swaps x/z). */
export function transformedSize(size, rotation) {
  const sx = size[0] | 0, sy = size[1] | 0, sz = size[2] | 0;
  const r = ((rotation | 0) % 4 + 4) % 4;
  return (r & 1) ? [sz, sy, sx] : [sx, sy, sz];
}

/**
 * Transform a template-local position. Mirror (LEFT_RIGHT) is applied first,
 * then clockwise rotation, using the raw template size (vanilla semantics).
 * rotation: 0 NONE, 1 CLOCKWISE_90, 2 CLOCKWISE_180, 3 COUNTERCLOCKWISE_90.
 */
export function transformPosition(x, y, z, size, rotation, mirror) {
  const sx = size[0] | 0, sz = size[2] | 0;
  let px = x | 0, pz = z | 0;
  if (mirror) px = sx - 1 - px;
  const r = ((rotation | 0) % 4 + 4) % 4;
  switch (r) {
    case 1: return [sz - 1 - pz, y | 0, px];
    case 2: return [sx - 1 - px, y | 0, sz - 1 - pz];
    case 3: return [pz, y | 0, sx - 1 - px];
    default: return [px, y | 0, pz];
  }
}

const DIR_CW = { north: 'east', east: 'south', south: 'west', west: 'north', up: 'up', down: 'down' };
const DIR_OPP = { north: 'south', south: 'north', east: 'west', west: 'east', up: 'down', down: 'up' };
const DIRS_CW = ['north', 'east', 'south', 'west'];
function rotDir(d, steps) {
  d = String(d);
  if (d === 'up' || d === 'down') return d;
  const i = DIRS_CW.indexOf(d);
  if (i < 0) return d;
  return DIRS_CW[(i + steps) % 4];
}
function mirrorDir(d) {
  if (d === 'east') return 'west';
  if (d === 'west') return 'east';
  return d;
}
const RAIL_SHAPE_CW = {
  north_south: 'east_west', east_west: 'north_south',
  ascending_north: 'ascending_east', ascending_east: 'ascending_south',
  ascending_south: 'ascending_west', ascending_west: 'ascending_north',
  south_east: 'south_west', south_west: 'north_west',
  north_west: 'north_east', north_east: 'south_east',
};
const RAIL_SHAPE_MIRROR = {
  north_south: 'north_south', east_west: 'east_west',
  ascending_north: 'ascending_north', ascending_south: 'ascending_south',
  ascending_east: 'ascending_west', ascending_west: 'ascending_east',
  south_east: 'south_west', south_west: 'south_east',
  north_east: 'north_west', north_west: 'north_east',
};
const RAIL_SHAPES = new Set(Object.keys(RAIL_SHAPE_CW));
const STAIR_SHAPES = new Set(['straight', 'inner_left', 'inner_right', 'outer_left', 'outer_right']);

function mapFacingValue(v, rotSteps, mirror) {
  let d = String(v);
  if (!(d in DIR_CW)) return v;
  if (mirror) d = mirrorDir(d);
  return rotDir(d, rotSteps);
}

/**
 * Rotate/mirror one 26.3 global block state. Mirror is applied first, then
 * clockwise rotation. Unknown blocks or unmapped properties return the state
 * unchanged.
 */
export function orientStateFor(state, rotation, mirror) {
  ensureBlocksReady();
  const rotSteps = ((rotation | 0) % 4 + 4) % 4;
  if (!rotSteps && !mirror) return state;
  const block = blockForState(state);
  if (!block) return state;
  const schema = block.states || [];
  if (!schema.length) return state;
  const props = {};
  for (const p of schema) props[p.name] = valueOfState263(state, p.name);
  let changed = false;
  const set = (k, v) => { if (props[k] !== v) { props[k] = v; changed = true; } };

  // full horizontal connections: north/east/south/west (fences, walls, wires,
  // vines, mushroom blocks, ...).
  let handled4 = false;
  if (props.north !== undefined && props.east !== undefined && props.south !== undefined && props.west !== undefined) {
    handled4 = true;
    const old = { north: props.north, east: props.east, south: props.south, west: props.west };
    const out = {};
    for (const dir of DIRS_CW) {
      // old direction that ends up at `dir`
      let src = DIRS_CW[(DIRS_CW.indexOf(dir) - rotSteps + 4) % 4];
      if (mirror) src = mirrorDir(src);
      out[dir] = old[src];
    }
    set('north', out.north); set('east', out.east); set('south', out.south); set('west', out.west);
  }

  if (typeof props.facing === 'string' && (props.facing in DIR_CW)) {
    set('facing', mapFacingValue(props.facing, rotSteps, mirror));
  }
  if (typeof props.axis === 'string' && props.axis !== 'y' && (rotSteps & 1)) {
    set('axis', props.axis === 'x' ? 'z' : props.axis === 'z' ? 'x' : props.axis);
  }
  if (typeof props.shape === 'string') {
    if (RAIL_SHAPES.has(props.shape)) {
      let v = props.shape;
      if (mirror) v = RAIL_SHAPE_MIRROR[v];
      for (let i = 0; i < rotSteps; i++) v = RAIL_SHAPE_CW[v];
      set('shape', v);
    } else if (STAIR_SHAPES.has(props.shape) && mirror) {
      const m = { inner_left: 'inner_right', inner_right: 'inner_left', outer_left: 'outer_right', outer_right: 'outer_left' };
      if (m[props.shape]) set('shape', m[props.shape]);
    }
  }
  if (typeof props.hinge === 'string' && (props.hinge === 'left' || props.hinge === 'right') && mirror) {
    set('hinge', props.hinge === 'left' ? 'right' : 'left');
  }
  if (typeof props.rotation === 'string' || typeof props.rotation === 'number') {
    const allowed = schema.find((p) => p.name === 'rotation');
    if (allowed && allowed.values && allowed.values.length === 16) {
      let r = Number(props.rotation) | 0;
      if (mirror) r = (16 - r) & 15;
      r = (r + rotSteps * 4) & 15;
      set('rotation', String(r));
    }
  }
  if (typeof props.orientation === 'string') {
    // Jigsaw-like orientation "<front>_<top>", both directions.
    const s = props.orientation;
    const allowed = schema.find((p) => p.name === 'orientation');
    const prefixes = ['north', 'south', 'east', 'west', 'up', 'down'];
    let mapped = s;
    for (const f of prefixes) {
      if (s.startsWith(f + '_')) {
        const top = s.slice(f.length + 1);
        if (prefixes.includes(top)) {
          let nf = mirror ? mirrorDir(f) : f;
          let nt = top;
          nf = rotDir(nf, rotSteps);
          nt = rotDir(nt, rotSteps);
          mapped = nf + '_' + nt;
        }
        break;
      }
    }
    if (allowed && (!allowed.values || allowed.values.includes(mapped))) set('orientation', mapped);
  }
  // Wall/fence "east"/"west" short/tall style string props.
  for (const k of handled4 ? [] : ['east', 'west']) {
    if (typeof props[k] === 'string' && props[k] !== 'true' && props[k] !== 'false' && mirror) {
      const other = k === 'east' ? 'west' : 'east';
      if (typeof props[other] === 'string') {
        const v = props[k];
        // Swap the east/west values (wall sides: none/low/tall).
        if (rotSteps & 1) {
          // handled by the 4-way connection block above if present
        } else {
          set(k, props[other]); set(other, v);
        }
      }
    }
  }
  return changed ? stateWith263(block.name, props) : state;
}

// ---- template parsing -------------------------------------------------

function parseTemplateBytes(id, bytes) {
  ensureBlocksReady();
  const root = plain(readNbt(bytes).value);
  const sz = root.size || [0, 0, 0];
  const size = [Number(sz[0] ?? sz.x ?? 0) | 0, Number(sz[1] ?? sz.y ?? 0) | 0, Number(sz[2] ?? sz.z ?? 0) | 0];
  const rawPalettes = Array.isArray(root.palettes) && root.palettes.length ? root.palettes
    : Array.isArray(root.palette) ? [root.palette] : [[]];
  const paletteEntries = rawPalettes[0] || [];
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
  const rawBlocks = Array.isArray(root.blocks) ? root.blocks : [];
  const blocks = [];
  for (let i = 0; i < rawBlocks.length; i++) {
    const rb = rawBlocks[i];
    const p = rb.pos || [0, 0, 0];
    const pi = rb.state | 0;
    if (pi < 0 || pi >= palette.length) throw new Error('template ' + id + ': bad palette index ' + pi);
    const state = palette[pi];
    const name = paletteNames[pi];
    const blk = { x: Number(p[0]) | 0, y: Number(p[1]) | 0, z: Number(p[2]) | 0, state, name };
    if (rb.nbt && typeof rb.nbt === 'object') blk.nbt = rb.nbt;
    blocks.push(blk);
  }
  const entities = Array.isArray(root.entities) ? root.entities : [];
  return { id, size, palette, paletteNames, rawPalette: paletteEntries, blocks, entities, dataVersion: root.DataVersion };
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

/** Get blocks of a template flagged as jigsaw blocks with their plain NBT. */
export function getJigsawBlocks(templateId) {
  const t = typeof templateId === 'string' ? getTemplate(templateId) : templateId;
  const out = [];
  for (const b of t.blocks) {
    if (b.name === 'jigsaw') out.push(b);
  }
  return out;
}

// ---- processors -------------------------------------------------------

class FallbackRng {
  constructor(seed = 0x263263) { this.s = (seed >>> 0) || 1; }
  nextFloat() {
    this.s = (Math.imul(this.s, 1664525) + 1013904223) >>> 0;
    return this.s / 4294967296;
  }
  nextInt(n) { return Math.floor(this.nextFloat() * n); }
  nextBoolean() { return this.nextFloat() < 0.5; }
}

function makeRng(env) {
  const r = env && env.rng;
  if (r && typeof r.nextFloat === 'function') return r;
  const r2 = env && env.random;
  if (r2 && typeof r2.nextFloat === 'function') return r2;
  return new FallbackRng(env && env.seed !== undefined ? Number(env.seed) : 0x263263);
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
  }
  return [];
}

function stateFromOutput(out) {
  if (out == null) return null;
  if (typeof out === 'number') return out;
  if (typeof out === 'string') return parseBlockStateString(out);
  if (typeof out === 'object') {
    if (out.Name !== undefined || out.id !== undefined) return stateFromPaletteEntry(out);
    if (out.state !== undefined) return stateFromOutput(out.state);
  }
  return null;
}

function testInputPredicate(pred, block, env, rng) {
  if (!pred) return true;
  const type = resolveId(pred.predicate_type || pred.type || 'always_true');
  switch (type) {
    case 'always_true': return true;
    case 'block_match': {
      const want = resolveId(pred.block ?? pred.blocks?.[0] ?? '');
      return !!want && block.name === want;
    }
    case 'blockstate_match': {
      const bs = pred.block_state ?? pred.state ?? pred.block;
      let want;
      try { want = stateFromOutput(bs); } catch { return false; }
      return want !== null && block.state === want;
    }
    case 'tag_match': {
      const tag = getBlockTag(pred.tag ?? '');
      return tag.has(block.name);
    }
    case 'random_block_match': {
      const want = resolveId(pred.block ?? '');
      if (!want || block.name !== want) return false;
      const p = Number(pred.probability ?? 1);
      return rng.nextFloat() < p;
    }
    default:
      return true;
  }
}

function testLocationPredicate(pred, block, env, rng) {
  if (!pred) return true;
  const type = resolveId(pred.predicate_type || pred.type || 'always_true');
  if (type === 'always_true') return true;
  const worldName = env && typeof env.locationBlockAt === 'function' ? env.locationBlockAt(block) : null;
  if (worldName == null) return false;
  switch (type) {
    case 'block_match': return worldName === resolveId(pred.block ?? '');
    case 'blockstate_match': {
      let want;
      try { want = stateFromOutput(pred.block_state ?? pred.state ?? pred.block); } catch { return false; }
      if (want === null) return false;
      const ws = env.locationStateAt ? env.locationStateAt(block) : null;
      return ws != null ? ws === want : worldName === resolveId(pred.block_state?.id ?? '');
    }
    case 'tag_match': return getBlockTag(pred.tag ?? '').has(worldName);
    case 'random_block_match': {
      const want = resolveId(pred.block ?? '');
      if (worldName !== want) return false;
      return rng.nextFloat() < Number(pred.probability ?? 1);
    }
    default: return true;
  }
}

function testPositionPredicate(pred, block, env, rng) {
  if (!pred) return true;
  const type = resolveId(pred.predicate_type || pred.type || 'always_true');
  if (type === 'always_true') return true;
  if (type === 'axis_aligned_linear_pos') {
    const axis = String(pred.axis ?? 'y').toLowerCase();
    const v = axis === 'x' ? block.x : axis === 'z' ? block.z : block.y;
    const minDist = Number(pred.min_dist ?? pred.min_chunk ?? 0);
    const maxDist = Number(pred.max_dist ?? pred.max_chunk ?? 1);
    const minChance = Number(pred.min_chance ?? 0);
    const maxChance = Number(pred.max_chance ?? 0);
    const t = maxDist === minDist ? 1 : Math.max(0, Math.min(1, (v - minDist) / (maxDist - minDist)));
    const chance = minChance + (maxChance - minChance) * t;
    return rng.nextFloat() < chance;
  }
  return true;
}

function makeRuleProcessor(proc, env, rng) {
  const rules = Array.isArray(proc.rules) ? proc.rules : [];
  return (block) => {
    for (const rule of rules) {
      if (!testInputPredicate(rule.input_predicate, block, env, rng)) continue;
      if (rule.location_predicate && !testLocationPredicate(rule.location_predicate, block, env, rng)) continue;
      if (rule.position_predicate && !testPositionPredicate(rule.position_predicate, block, env, rng)) continue;
      let st;
      try { st = stateFromOutput(rule.output_state); } catch { continue; }
      if (st == null) continue;
      const b = blockForState(st);
      const nb = { ...block, state: st, name: b ? b.name : block.name };
      if (b && (b.name === 'air' || b.name === 'cave_air' || b.name === 'void_air')) nb._processedAir = true;
      if (rule.block_entity_modifier) {
        const mod = rule.block_entity_modifier;
        const mt = resolveId(mod.type || '');
        if (mt === 'append_loot' && mod.loot_table) {
          nb.nbt = { ...(block.nbt || {}), LootTable: resolveId(mod.loot_table), LootTableSeed: 0, _lootTable: resolveId(mod.loot_table) };
        } else if (mt === 'clear_loot' || mt === 'passthrough') {
          if (nb.nbt) { nb.nbt = { ...nb.nbt }; delete nb.nbt.LootTable; delete nb.nbt._lootTable; }
        }
      }
      return nb;
    }
    return block;
  };
}

function makeProcessorFn(proc, env, rng) {
  const type = resolveId(proc.processor_type || proc.type || '');
  switch (type) {
    case 'rule':
      return makeRuleProcessor(proc, env, rng);
    case 'block_rot': {
      const integrity = Number(proc.integrity ?? 1);
      const rottable = proc.rottable_blocks ? getBlockTag(proc.rottable_blocks) : null;
      return (block) => {
        if (rottable && !rottable.has(block.name)) return block;
        return rng.nextFloat() <= integrity ? block : null;
      };
    }
    case 'protected_blocks': {
      let set;
      if (typeof proc.value === 'string' && proc.value.startsWith('#')) set = getBlockTag(proc.value.slice(1));
      else if (Array.isArray(proc.value)) set = new Set(proc.value.map(resolveId));
      else if (typeof proc.value === 'string') { set = new Set(); set.add(resolveId(proc.value)); }
      else set = new Set();
      return (block) => {
        const wn = env && typeof env.locationBlockAt === 'function' ? env.locationBlockAt(block) : null;
        if (wn != null && set.has(wn)) return null; // existing world block is protected
        return block;
      };
    }
    case 'capped': {
      const limit = Number(proc.limit ?? 0);
      let used = 0;
      const delegate = makeProcessorFn(proc.delegate || {}, env, rng);
      return (block) => {
        if (used >= limit) return block;
        const res = delegate(block);
        if (res == null) return null;
        if (res !== block && (res.state !== block.state || res.x !== block.x || res.y !== block.y || res.z !== block.z)) used++;
        return res;
      };
    }
    case 'block_ignore': {
      const ignore = new Set();
      if (typeof proc.blocks === 'string') ignore.add(resolveId(proc.blocks));
      else if (Array.isArray(proc.blocks)) for (const b of proc.blocks) ignore.add(resolveId(typeof b === 'string' ? b : b.Name ?? b.id ?? b.block ?? ''));
      return (block) => (ignore.has(block.name) ? null : block);
    }
    case 'jigsaw_replacement':
      return (block) => block; // handled at placement time via final_state
    case 'block_age':
    case 'nop':
    case 'blackstone_replace':
      return (block) => block;
    default:
      return (block) => block;
  }
}

/**
 * Run a processor list (array, {processors:[...]}, or processor-list id string)
 * over raw template-local blocks. Returns a new array (removed blocks are
 * dropped). Blocks are not transformed.
 */
export function applyProcessors(blocks, processorsSpec, env = {}) {
  const list = normalizeProcessorSpec(processorsSpec);
  if (!list.length) return blocks.map((b) => ({ ...b }));
  const rng = makeRng(env);
  let out = blocks.map((b) => ({ ...b }));
  for (const proc of list) {
    if (!proc) continue;
    const fn = makeProcessorFn(proc, env, rng);
    const next = [];
    for (const block of out) {
      const res = fn(block);
      if (!res) continue;
      next.push(res);
    }
    out = next;
  }
  return out;
}

// ---- placement --------------------------------------------------------

function inClip(clip, x, y, z) {
  return x >= clip[0] && y >= clip[1] && z >= clip[2] && x <= clip[3] && y <= clip[4] && z <= clip[5];
}

/**
 * Place a template into a world. Returns the number of blocks emitted.
 * opts: {origin:{x,y,z}, rotation, mirror, processors, rng/random/seed,
 *        emit(x,y,z,state,info) or world.setState(x,y,z,state),
 *        clip:[minX,minY,minZ,maxX,maxY,maxZ] | {minX,...},
 *        ignoreJigsaw=true, placeAir=false, keepJigsawBlocks=false,
 *        protectedWorldCheck=true}
 * World positions: origin + transformed local position (origin is the min
 * corner of the rotated/mirrored box).
 */
export function placeTemplate(templateIdOrObj, opts = {}) {
  const template = typeof templateIdOrObj === 'string' ? getTemplate(templateIdOrObj) : templateIdOrObj;
  const origin = opts.origin || { x: 0, y: 0, z: 0 };
  const rotation = ((opts.rotation | 0) % 4 + 4) % 4;
  const mirror = !!opts.mirror;
  const size = template.size;
  const world = opts.world || null;
  const emitFn = typeof opts.emit === 'function'
    ? opts.emit
    : world && typeof world.setState === 'function'
      ? (x, y, z, state) => world.setState(x, y, z, state)
      : null;
  if (!emitFn) throw new Error('placeTemplate: no emit or world.setState');

  let clip = opts.clip || null;
  if (clip && !Array.isArray(clip)) {
    clip = [clip.minX, clip.minY, clip.minZ, clip.maxX, clip.maxY, clip.maxZ];
  }

  // location predicates and protected_blocks see the existing world block at
  // the transformed world position of each raw block.
  const transformed = new Map(); // block -> [wx, wy, wz]
  if (world && typeof world.stateAt === 'function') {
    for (const b of template.blocks) {
      const [tx, ty, tz] = transformPosition(b.x, b.y, b.z, size, rotation, mirror);
      transformed.set(b, [origin.x + tx, origin.y + ty, origin.z + tz]);
    }
  }
  // Cache world state ids per raw block so location predicates/state checks
  // stay cheap.
  const worldStateCache = new Map();
  const worldStateOf = (block) => {
    if (worldStateCache.has(block)) return worldStateCache.get(block);
    let st = null;
    if (world && typeof world.stateAt === 'function') {
      const p = transformed.get(block) || transformPositionToWorld(block, size, rotation, mirror, origin);
      st = world.stateAt(p[0], p[1], p[2]);
    }
    worldStateCache.set(block, st);
    return st;
  };
  const env = {
    rng: opts.rng || opts.random,
    seed: opts.seed,
    locationBlockAt: (block) => {
      const st = worldStateOf(block);
      if (st == null) return null;
      const b = blockForState(st);
      return b ? b.name : null;
    },
    locationStateAt: (block) => worldStateOf(block),
  };
  const processed = applyProcessors(template.blocks, opts.processors, env);

  const keepJigsaw = !!opts.keepJigsawBlocks;
  const placeAir = !!opts.placeAir;
  const rawAir = new Set();
  if (!placeAir) {
    for (const b of template.blocks) {
      if (b.name === 'air' || b.name === 'cave_air' || b.name === 'void_air') rawAir.add(b);
    }
  }
  let count = 0;
  for (const b of processed) {
    if (rawAir.has(b)) {
      // original template air is never written (unless placeAir)
      if (!b._processedAir) continue;
    }
    if (b.name === 'structure_block' || b.name === 'structure_void') continue;
    let state = b.state;
    let name = b.name;
    let nbt = b.nbt;
    if (name === 'jigsaw') {
      if (keepJigsaw) {
        // leave the jigsaw block as-is
      } else {
        const fs = nbt && (nbt.final_state ?? nbt.FinalState);
        if (!fs) continue;
        let parsed;
        try { parsed = parseBlockStateString(fs); } catch { continue; }
        const fb = blockForState(parsed);
        if (!fb) continue;
        state = parsed; name = fb.name;
        nbt = undefined;
        if (name === 'air' || name === 'cave_air' || name === 'void_air') continue;
        if (name === 'structure_block' || name === 'structure_void') continue;
      }
    }
    if (name === 'structure_block' || name === 'structure_void') continue;
    const isAir = name === 'air' || name === 'cave_air' || name === 'void_air';
    if (isAir && !placeAir && !b._processedAir) continue;
    const [lx, ly, lz] = transformPosition(b.x, b.y, b.z, size, rotation, mirror);
    const wx = origin.x + lx, wy = origin.y + ly, wz = origin.z + lz;
    if (clip && !inClip(clip, wx, wy, wz)) continue;
    let outState = state;
    if (!(keepJigsaw && name === 'jigsaw')) outState = orientStateFor(state, rotation, mirror);
    emitFn(wx, wy, wz, outState, { name, nbt, template: template.id, lx: b.x, ly: b.y, lz: b.z });
    count++;
  }
  return count;
}

function transformPositionToWorld(block, size, rotation, mirror, origin) {
  const [tx, ty, tz] = transformPosition(block.x, block.y, block.z, size, rotation, mirror);
  return [origin.x + tx, origin.y + ty, origin.z + tz];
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
  clearCaches() { templateCache.clear(); rawTemplateCache.clear(); poolCache.clear(); processorCache.clear(); structureCache.clear(); tagCache.clear(); blockTagRawCache = null; },
};
