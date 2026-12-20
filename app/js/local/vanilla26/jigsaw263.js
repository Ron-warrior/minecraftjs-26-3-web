// jigsaw263.js — exact 26.3 jigsaw structure assembler over real NBT templates.
//
// Port of JigsawStructure.findGenerationPoint + JigsawPlacement.addPieces /
// Placer.tryPlacingChildren from the 26.3 vanilla code (see
// out/vanilla-ref/pools/JigsawPlacement.java, StructurePoolElement.java,
// SinglePoolElement.java, ListPoolElement.java, FeaturePoolElement.java,
// StructureTemplatePool.java, alias/*.java and StructureTemplatePool.java).
//
// RNG order, weighted template lists (weight repeats in the pool array),
// Rotation.getShuffled, Util.shuffle for jigsaw blocks, selection/placement
// priorities, expansion hack, ground-level deltas, jigsaw junctions, pool
// aliases (PoolAliasLookup.create), rigid vs terrain_matching height handling,
// max_distance_from_center (free-space voxel shape emulated with cell boxes)
// and dimension padding all follow the vanilla source.
//
// Pieces carry a logical pool element (single / legacy / list / feature) and
// are painted through template263.js placeTemplate at placement time so
// position-dependent processors and terrain_matching gravity see the world.
//
// Geometry convention: `piece.position` is the minimum corner of the rotated
// template box (matching transformPosition()/transformedSize() in
// template263.js). For a logical list_pool_element, components carry an
// `offset` from that corner because vanilla places every component at the
// same pivot position.
//
// Approximations (documented in NOTES.md):
//  - multi-palette templates are not used by jigsaw template pools; only
//    palette 0 is read (shipwreck has 8 palettes and is not a pool element).
//  - feature_pool_element features are reported as pieces and optionally
//    handed to env.placeFeature; this module does not place feature blocks.
//  - location-dependent processors run inside template263 placeTemplate and
//    need the caller's world/heightAt callbacks.

import {
  resolveId,
  getTemplate,
  getPool,
  getProcessorList,
  getStructureDef,
  listTemplateIds,
  transformPosition,
  transformedSize,
  placeTemplate as _placeTemplate263,
  tryLoadDefaultPackNode,
  hasTemplatePack,
} from './template263.js';
import { valueOfState263 } from '../../world/blocks263.js';
import { JavaRandom } from '../../util/jrandom.js';

const OPP = { north: 'south', south: 'north', east: 'west', west: 'east', up: 'down', down: 'up' };
const DIRS_CW = ['north', 'east', 'south', 'west'];
const DIR_VEC = {
  north: [0, 0, -1], south: [0, 0, 1], east: [1, 0, 0], west: [-1, 0, 0],
  up: [0, 1, 0], down: [0, -1, 0],
};
const ROT_NAMES = ['NONE', 'CLOCKWISE_90', 'CLOCKWISE_180', 'COUNTERCLOCKWISE_90'];
const ZERO = { x: 0, y: 0, z: 0 };
const EMPTY_ELEMENT = Object.freeze({ type: 'empty_pool_element', projection: 'terrain_matching', location: '' });

function bare(id) {
  return resolveId(String(id ?? ''));
}

function ensurePack() {
  if (!hasTemplatePack()) {
    try { tryLoadDefaultPackNode(); } catch { /* browser callers set the pack */ }
  }
  return hasTemplatePack();
}

// ---- RNG --------------------------------------------------------------

/**
 * WorldgenRandom over LegacyRandomSource (java.util.Random LCG) with the
 * vanilla setLargeFeatureSeed. Used by generateJigsawStart when the caller
 * does not pass an already seeded rng.
 */
export class WorldgenRandom263 {
  constructor(seed = 0) {
    this.r = new JavaRandom(0);
    this.setSeed(seed);
  }
  setSeed(seed) { this.r.setSeed(BigInt.asIntN(64, BigInt(seed))); }
  setLargeFeatureSeed(seed, cx, cz) {
    const s = BigInt.asIntN(64, BigInt(seed));
    this.setSeed(s);
    const a = BigInt.asIntN(64, this.r.nextLong());
    const b = BigInt.asIntN(64, this.r.nextLong());
    this.setSeed(BigInt(cx) * a ^ BigInt(cz) * b ^ s);
  }
  next(bits) { return this.r.next(bits); }
  nextInt(n) { return n === undefined ? this.r.next(32) : this.r.nextInt(n); }
  nextFloat() { return this.r.nextFloat(); }
  nextDouble() { return this.r.nextDouble(); }
  nextBoolean() { return this.r.nextBoolean(); }
  nextLong() { return BigInt.asIntN(64, this.r.nextLong()); }
}

function wrapRng(r) {
  if (r && typeof r.nextInt === 'function') {
    return {
      nextInt(n) {
        if (n === undefined) return typeof r.next(32) === 'number' ? r.next(32) : r.nextInt(2147483647);
        n = n | 0;
        // Java nextInt(1) still consumes 31 bits from the LCG; never skip
        // the draw for n === 1 (pool of one template picks nextInt(1)).
        if (n <= 0) return 0;
        return ((r.nextInt(n) % n) + n) % n;
      },
      nextFloat() { return typeof r.nextFloat === 'function' ? r.nextFloat() : r.nextDouble(); },
      nextDouble() { return typeof r.nextDouble === 'function' ? r.nextDouble() : r.nextFloat(); },
      nextBoolean() {
        if (typeof r.nextBoolean === 'function') return !!r.nextBoolean();
        return ((r.nextFloat ? r.nextFloat() : r.nextDouble()) < 0.5);
      },
      nextLong() { return typeof r.nextLong === 'function' ? BigInt.asIntN(64, BigInt(r.nextLong())) : 0n; },
    };
  }
  return new WorldgenRandom263(r && r.seed !== undefined ? r.seed : 0);
}

function makeRng(env) {
  const r = env && env.rng;
  if (!r) return new WorldgenRandom263(env && env.seed !== undefined ? env.seed : 0);
  return wrapRng(r);
}

/** Mth.getSeed(x,y,z) — int x*3129871 overflow, long xor/mul, arithmetic >> 16. */
export function mthGetSeed(x, y, z) {
  const ix = Math.imul(x | 0, 3129871) | 0;
  let seed = BigInt.asIntN(64, BigInt(ix)) ^ BigInt.asIntN(64, BigInt(z | 0) * 116129781n) ^ BigInt(y | 0);
  seed = BigInt.asIntN(64, seed * seed * 42317861n + seed * 11n);
  return seed >> 16n;
}

/** Util.shuffle: for (i = size; i > 1; i--) swap(i-1, nextInt(i)). */
function shuffleInPlace(list, rng) {
  for (let i = list.length; i > 1; i--) {
    const j = rng.nextInt(i);
    const t = list[i - 1];
    list[i - 1] = list[j];
    list[j] = t;
  }
  return list;
}

function shuffledCopy(list, rng) {
  return shuffleInPlace(Array.from(list), rng);
}

// ---- directions / geometry --------------------------------------------

function rotateDirCW(dir, steps) {
  let d = String(dir || '').toLowerCase();
  const s = ((steps | 0) % 4 + 4) % 4;
  const i = DIRS_CW.indexOf(d);
  if (i < 0) return d;
  return DIRS_CW[(i + s) % 4];
}

function mirrorDir(d, mirror) {
  const m = typeof mirror === 'string' ? mirror.toLowerCase().replace(/^minecraft:/, '') : (mirror ? 'left_right' : 'none');
  let out = d;
  if (m === 'left_right' || m === 'left-right' || m === 'true') {
    if (out === 'north') out = 'south';
    else if (out === 'south') out = 'north';
  } else if (m === 'front_back' || m === 'front-back') {
    if (out === 'east') out = 'west';
    else if (out === 'west') out = 'east';
  }
  return out;
}

function mirrorKey(mirror) {
  if (typeof mirror === 'string') {
    const s = mirror.toLowerCase().replace(/^minecraft:/, '');
    if (s === 'front_back' || s === 'front-back') return 'FRONT_BACK';
    if (s === 'left_right' || s === 'left-right' || s === 'true') return 'LEFT_RIGHT';
    return 'NONE';
  }
  return mirror ? 'LEFT_RIGHT' : 'NONE';
}

/** Direction after vanilla mirror (true = LEFT_RIGHT) and clockwise rotation. */
export function transformDir(dir, rotation, mirror) {
  const d = mirrorDir(String(dir || '').toLowerCase(), mirror);
  return rotateDirCW(d, rotation);
}

function orientationName(rotation, mirror) {
  const r = ((rotation | 0) % 4 + 4) % 4;
  if (!mirror) return ['NORTH', 'EAST', 'SOUTH', 'WEST'][r];
  return ['SOUTH', 'WEST', 'NORTH', 'EAST'][r];
}

function bboxOf(templateSize, rotation, position) {
  const s = transformedSize(templateSize, rotation);
  const x = position.x | 0, y = position.y | 0, z = position.z | 0;
  return [x, y, z, x + s[0] - 1, y + s[1] - 1, z + s[2] - 1];
}

export function encapsulate(boxes) {
  let b = null;
  for (const bb of boxes) {
    if (!bb) continue;
    if (!b) { b = [bb[0], bb[1], bb[2], bb[3], bb[4], bb[5]]; continue; }
    if (bb[0] < b[0]) b[0] = bb[0];
    if (bb[1] < b[1]) b[1] = bb[1];
    if (bb[2] < b[2]) b[2] = bb[2];
    if (bb[3] > b[3]) b[3] = bb[3];
    if (bb[4] > b[4]) b[4] = bb[4];
    if (bb[5] > b[5]) b[5] = bb[5];
  }
  return b;
}

function boxesIntersect(a, b) {
  return a[0] <= b[3] && a[3] >= b[0]
    && a[1] <= b[4] && a[4] >= b[1]
    && a[2] <= b[5] && a[5] >= b[2];
}

function pointInBox(p, b) {
  return p[0] >= b[0] && p[0] <= b[3]
    && p[1] >= b[1] && p[1] <= b[4]
    && p[2] >= b[2] && p[2] <= b[5];
}

function insideClip(clip, x, y, z) {
  return x >= clip[0] && y >= clip[1] && z >= clip[2]
    && x <= clip[3] && y <= clip[4] && z <= clip[5];
}

// ---- jigsaw connectors ------------------------------------------------

const connectorCache = new Map();
const orientedCache = new Map();
const MAX_CACHE = 1024;
const templateSizeCache = new Map();

function cacheSet(map, key, value, max = MAX_CACHE) {
  if (map.size >= max) map.delete(map.keys().next().value);
  map.set(key, value);
  return value;
}

function templateSizeOf(templateId) {
  const id = bare(templateId);
  let s = templateSizeCache.get(id);
  if (s) return s;
  const t = getTemplate(id);
  s = t.size;
  cacheSet(templateSizeCache, id, s);
  return s;
}

function templateExists(templateId) {
  const id = bare(templateId);
  if (!id) return false;
  if (!knownTemplateIds || knownTemplateIds.size < 100) {
    knownTemplateIds = new Set(ensurePack() ? listTemplateIds() : []);
  }
  return knownTemplateIds.has(id);
}
let knownTemplateIds = null;

function parseOrientation(rawStr, fallbackFacing) {
  const parts = String(rawStr || '').toLowerCase().split('_');
  if (parts.length === 2 && DIR_VEC[parts[0]] && DIR_VEC[parts[1]]) {
    return { front: parts[0], top: parts[1] };
  }
  const f = String(fallbackFacing || 'north').toLowerCase();
  if (!DIR_VEC[f]) return { front: 'north', top: 'up' };
  return { front: f, top: f === 'up' || f === 'down' ? 'south' : 'up' };
}

/** Raw (template-local) jigsaw connector list for a template id or object. */
export function rawConnectors(templateIdOrObj) {
  const id = typeof templateIdOrObj === 'string' ? bare(templateIdOrObj) : bare(templateIdOrObj.id ?? '');
  let list = connectorCache.get(id);
  if (list) return list;
  const t = typeof templateIdOrObj === 'string' ? getTemplate(id) : templateIdOrObj;
  list = [];
  for (const b of t.blocks) {
    if (b.name !== 'jigsaw') continue;
    const nbt = b.nbt || {};
    const oriRaw = (() => { try { return valueOfState263(b.state, 'orientation'); } catch { return ''; } })();
    const faceRaw = (() => { try { return valueOfState263(b.state, 'facing'); } catch { return ''; } })();
    const { front, top } = parseOrientation(oriRaw, faceRaw);
    const rawJoint = nbt.joint ?? nbt.Joint;
    // StructureTemplate.getDefaultJointType: horizontal front -> ALIGNED,
    // vertical front -> ROLLABLE.
    const joint = rawJoint ? String(rawJoint).toLowerCase()
      : ((front === 'up' || front === 'down') ? 'rollable' : 'aligned');
    list.push({
      x: b.x | 0, y: b.y | 0, z: b.z | 0,
      face: front,
      front, top,
      orientation: oriRaw,
      name: bare(nbt.name ?? 'empty'),
      target: bare(nbt.target ?? 'empty'),
      pool: bare(nbt.pool ?? 'empty'),
      finalState: nbt.final_state ?? nbt.FinalState ?? '',
      joint,
      placementPriority: Number(nbt.placement_priority ?? 0) | 0,
      selectionPriority: Number(nbt.selection_priority ?? 0) | 0,
    });
  }
  cacheSet(connectorCache, id, list);
  return list;
}

function orientedConnectorTemplates(templateIdOrObj, rotation) {
  const t = typeof templateIdOrObj === 'string' ? null : templateIdOrObj;
  const id = bare(t ? (t.id ?? '') : templateIdOrObj);
  const r = ((rotation | 0) % 4 + 4) % 4;
  const key = id + '|' + r;
  let out = orientedCache.get(key);
  if (out) return out;
  const tmpl = t || getTemplate(id);
  const size = tmpl.size;
  out = [];
  for (const c of rawConnectors(tmpl)) {
    const [lx, ly, lz] = transformPosition(c.x, c.y, c.z, size, r, false);
    out.push({
      ...c,
      localPos: [lx, ly, lz],
      localFace: rotateDirCW(c.front, r),
      front: rotateDirCW(c.front, r),
      top: rotateDirCW(c.top, r),
    });
  }
  cacheSet(orientedCache, key, out);
  return out;
}

/**
 * Connectors of a template oriented with rotation/mirror, relative to the
 * piece's min corner (add the piece origin to get world positions).
 * mirror=true means vanilla LEFT_RIGHT (flips Z / north<->south).
 */
export function orientedConnectors(templateIdOrObj, rotation = 0, mirror = false) {
  if (!mirror) {
    return orientedConnectorTemplates(templateIdOrObj, rotation, false)
      .map((c) => ({ ...c, localPos: c.localPos.slice() }));
  }
  const tmpl = typeof templateIdOrObj === 'string' ? getTemplate(bare(templateIdOrObj)) : templateIdOrObj;
  const mKey = mirrorKey(mirror);
  const r = ((rotation | 0) % 4 + 4) % 4;
  const out = [];
  for (const c of rawConnectors(tmpl)) {
    const [lx, ly, lz] = transformPosition(c.x, c.y, c.z, tmpl.size, r, mKey);
    out.push({
      ...c,
      localPos: [lx, ly, lz],
      localFace: rotateDirCW(mirrorDir(c.front, mKey), r),
      front: rotateDirCW(mirrorDir(c.front, mKey), r),
      top: rotateDirCW(mirrorDir(c.top, mKey), r),
    });
  }
  return out;
}

/** World position (local to the piece min corner) of the named jigsaw block. */
export function findJigsawOffset(templateIdOrObj, name, rotation = 0, mirror = false) {
  const want = bare(name);
  if (!want) return [0, 0, 0];
  for (const c of orientedConnectors(templateIdOrObj, rotation, mirror)) {
    if (c.name === want || c.target === want) return c.localPos.slice();
  }
  return [0, 0, 0];
}

// ---- pools / elements -------------------------------------------------

function setProjectionDeep(el, projection) {
  el.projection = projection;
  if (el.type === 'list_pool_element' && Array.isArray(el.elements)) {
    for (const c of el.elements) setProjectionDeep(c, projection);
  }
  return el;
}

function normalizeElement(raw) {
  if (!raw || typeof raw !== 'object') return EMPTY_ELEMENT;
  const type = bare(raw.element_type ?? raw.type ?? 'minecraft:empty_pool_element');
  const projRaw = bare(raw.projection ?? 'rigid');
  const projection = projRaw === 'terrain_matching' ? 'terrain_matching' : (projRaw === 'rigid' ? 'rigid' : 'rigid');
  if (type === 'single_pool_element' || type === 'legacy_single_pool_element') {
    return {
      type,
      projection,
      location: bare(raw.location ?? raw.template ?? ''),
      processors: raw.processors ?? null,
    };
  }
  if (type === 'list_pool_element') {
    const children = (Array.isArray(raw.elements) ? raw.elements : []).map(normalizeElement)
      .map((c) => setProjectionDeep(c, projection));
    return { type, projection, elements: children };
  }
  if (type === 'feature_pool_element') {
    const f = raw.feature;
    const feature = typeof f === 'string' ? bare(f) : bare(f?.id ?? f?.feature ?? '');
    return { type, projection, feature };
  }
  return EMPTY_ELEMENT;
}

const poolNormCache = new Map();
function normalizedPool(poolId) {
  const id = bare(poolId);
  if (poolNormCache.has(id)) return poolNormCache.get(id);
  const j = getPool(id);
  let norm = null;
  if (j && Array.isArray(j.elements)) {
    const elements = [];
    const expanded = [];
    for (const e of j.elements) {
      const w = Number(e?.weight ?? 1) | 0;
      if (w <= 0) continue;
      const el = normalizeElement(e?.element);
      elements.push({ weight: w, element: el });
      for (let i = 0; i < w; i++) expanded.push(el);
    }
    norm = { id, elements, expanded, fallback: bare(j.fallback ?? 'empty') || 'empty', maxSize: undefined };
  }
  cacheSet(poolNormCache, id, norm, 512);
  return norm;
}

function pickRandomTemplate(pool, rng) {
  if (!pool || !pool.expanded.length) return null;
  return pool.expanded[rng.nextInt(pool.expanded.length)];
}

/** Weighted list pick (WeightedList.getRandomOrThrow): nextInt(totalWeight). */
function weightedPick(items, rng) {
  let total = 0;
  for (const it of items) total += Math.max(0, Number(it.weight ?? 1));
  if (total <= 0) return null;
  let sel = rng.nextInt(total);
  for (const it of items) {
    sel -= Math.max(0, Number(it.weight ?? 1));
    if (sel < 0) return it;
  }
  return items[items.length - 1];
}

// ---- pool aliases -----------------------------------------------------

function flattenAliasBindings(bindings, out, map) {
  for (const b of bindings || []) {
    if (!b) continue;
    const type = bare(b.type ?? '');
    if (type === 'direct') {
      map.set(bare(b.alias), bare(b.target));
    } else if (type === 'random') {
      const targets = (b.targets || []).map((t) => ({ weight: Math.max(0, Number(t?.weight ?? 1)), data: bare(t?.data ?? t?.target ?? '') }));
      const pick = weightedPick(targets, out.rng);
      if (pick) map.set(bare(b.alias), pick.data);
    } else if (type === 'random_group') {
      const groups = (b.groups || []).map((g) => ({ weight: Math.max(0, Number(g?.weight ?? 1)), data: g?.data || [] }));
      const pick = weightedPick(groups, out.rng);
      if (pick) flattenAliasBindings(pick.data, out, map);
    }
  }
}

/**
 * PoolAliasLookup.create(bindings, startPos, seed): RandomSource.create(seed)
 * .forkPositional() (consumes nextLong) .at(startPos), then resolve every
 * binding in list order. Returns alias -> target pool id (bare).
 */
export function makeAliasLookup(rawAliases, startPos = ZERO, seed = 0n) {
  const bindings = Array.isArray(rawAliases) ? rawAliases : [];
  if (!bindings.length) return (id) => bare(id);
  const base = new JavaRandom(0);
  base.setSeed(BigInt.asIntN(64, BigInt(seed)));
  const factorySeed = BigInt.asIntN(64, base.nextLong());
  const posSeed = mthGetSeed(startPos.x | 0, startPos.y | 0, startPos.z | 0);
  const rnd = new JavaRandom(0);
  rnd.setSeed(posSeed ^ factorySeed);
  const map = new Map();
  flattenAliasBindings(bindings, { rng: { nextInt: (n) => rnd.nextInt(n) } }, map);
  return (id) => {
    const k = bare(id);
    return map.has(k) ? map.get(k) : k;
  };
}

// ---- element geometry -------------------------------------------------

function elementT0(el, rotation) {
  if (el.type === 'single_pool_element' || el.type === 'legacy_single_pool_element') {
    let size;
    try { size = templateSizeOf(el.location); } catch { return [0, 0, 0]; }
    return transformPosition(0, 0, 0, size, rotation, false);
  }
  if (el.type === 'list_pool_element') {
    if (!el.elements.length) return [0, 0, 0];
    return elementT0(el.elements[0], rotation);
  }
  return [0, 0, 0];
}

function missingTemplateBBox(position, rotation) {
  // Vanilla StructureTemplateManager.getOrCreate returns a fresh empty
  // StructureTemplate (size 0,0,0). StructureTemplate.getBoundingBox() takes
  // corners transform((0,0,0)) and transform((-1,-1,-1)) and moves them by
  // the piece position. Rotation only (jigsaw pieces are never mirrored):
  // rot1 CW90 (-z,y,x) -> (1,-1,-1); rot2 (-x,y,-z) -> (1,-1,1);
  // rot3 CCW90 (z,y,-x) -> (-1,-1,1).
  const r = ((rotation | 0) % 4 + 4) % 4;
  const c2 = r === 1 ? [1, -1, -1] : r === 2 ? [1, -1, 1] : r === 3 ? [-1, -1, 1] : [-1, -1, -1];
  return [
    position.x + Math.min(0, c2[0]), position.y + Math.min(0, c2[1]), position.z + Math.min(0, c2[2]),
    position.x + Math.max(0, c2[0]), position.y + Math.max(0, c2[1]), position.z + Math.max(0, c2[2]),
  ];
}

function singleBBox(el, position, rotation) {
  let size;
  try { size = templateSizeOf(el.location); } catch {
    return missingTemplateBBox(position, rotation);
  }
  const s = transformedSize(size, rotation);
  return [position.x, position.y, position.z, position.x + s[0] - 1, position.y + s[1] - 1, position.z + s[2] - 1];
}

/** StructurePoolElement.getSize(manager, rotation) — component-wise max for lists. */
function elementSize(el, rotation) {
  if (!el) return [0, 0, 0];
  if (el.type === 'single_pool_element' || el.type === 'legacy_single_pool_element') {
    try { return transformedSize(templateSizeOf(el.location), rotation); } catch { return [0, 0, 0]; }
  }
  if (el.type === 'list_pool_element') {
    let sx = 0, sy = 0, sz = 0;
    for (const c of el.elements || []) {
      const s = elementSize(c, rotation);
      if (s[0] > sx) sx = s[0];
      if (s[1] > sy) sy = s[1];
      if (s[2] > sz) sz = s[2];
    }
    return [sx, sy, sz];
  }
  return [0, 0, 0];
}

/** Bounding box of a pool element at canonical position (component-0 min corner). */
function elementBBox(el, position, rotation) {
  if (!el) return null;
  if (el.type === 'single_pool_element' || el.type === 'legacy_single_pool_element') {
    return singleBBox(el, position, rotation);
  }
  if (el.type === 'list_pool_element') {
    const t0p = elementT0(el, rotation);
    let box = null;
    for (const c of el.elements) {
      const t0c = elementT0(c, rotation);
      // Vanilla places every component with the same position parameter;
      // in min-corner coordinates the first leaf's template sits at
      // `position`, and a child whose own min-corner offset is t0c sits at
      // position + (t0p - t0c).
      const p = {
        x: position.x + t0p[0] - t0c[0],
        y: position.y + t0p[1] - t0c[1],
        z: position.z + t0p[2] - t0c[2],
      };
      const b = elementBBox(c, p, rotation);
      if (!b) continue;
      box = box ? encapsulate([box, b]) : b.slice();
    }
    return box;
  }
  if (el.type === 'feature_pool_element') {
    return [position.x, position.y, position.z, position.x, position.y, position.z];
  }
  return null; // empty
}

function collectComponents(el, rotation, out, baseOffset) {
  if (!el) return;
  if (el.type === 'single_pool_element' || el.type === 'legacy_single_pool_element') {
    out.push({
      templateId: el.location,
      processors: el.processors ?? null,
      projection: el.projection || 'rigid',
      elementType: el.type,
      offset: baseOffset.slice(),
    });
    return;
  }
  if (el.type === 'list_pool_element') {
    const tp = elementT0(el, rotation);
    for (const c of el.elements) {
      const tc = elementT0(c, rotation);
      collectComponents(c, rotation, out, [
        baseOffset[0] + tp[0] - tc[0],
        baseOffset[1] + tp[1] - tc[1],
        baseOffset[2] + tp[2] - tc[2],
      ]);
    }
  }
}

function elementHasValidTemplates(el) {
  if (!el) return false;
  if (el.type === 'single_pool_element' || el.type === 'legacy_single_pool_element') {
    return templateExists(el.location);
  }
  if (el.type === 'list_pool_element') {
    return el.elements.length > 0 && el.elements.some((c) => elementHasValidTemplates(c));
  }
  return el.type === 'feature_pool_element' || el.type === 'empty_pool_element';
}

/**
 * Shuffled (then selection-priority sorted, stable) jigsaw blocks of a pool
 * element. `position` is in the component-0 min-corner frame (world for a
 * source piece, ZERO for a target element). Consumes RNG exactly like
 * StructurePoolElement.getShuffledJigsawBlocks.
 */
function elementJigsaws(el, position, rotation, rng) {
  if (!el) return [];
  if (el.type === 'single_pool_element' || el.type === 'legacy_single_pool_element') {
    let tmpl;
    try { tmpl = getTemplate(el.location); } catch { return []; }
    const out = [];
    for (const c of orientedConnectorTemplates(tmpl, rotation)) {
      out.push({
        ...c,
        localPos: c.localPos.slice(),
        pos: [position.x + c.localPos[0], position.y + c.localPos[1], position.z + c.localPos[2]],
      });
    }
    shuffleInPlace(out, rng);
    out.sort((a, b) => b.selectionPriority - a.selectionPriority);
    return out;
  }
  if (el.type === 'list_pool_element') {
    if (!el.elements.length) return [];
    return elementJigsaws(el.elements[0], position, rotation, rng);
  }
  if (el.type === 'feature_pool_element') {
    // FeaturePoolElement: one pseudo jigsaw at the position, front DOWN,
    // top SOUTH, ROLLABLE, empty pool/name/target.
    return [{
      x: 0, y: 0, z: 0,
      localPos: [0, 0, 0],
      pos: [position.x, position.y, position.z],
      front: 'down', top: 'south', face: 'down',
      // Feature pseudo-jigsaw: name is null (canAttach accepts any target).
      name: null, target: 'empty', pool: 'empty',
      joint: 'rollable', placementPriority: 0, selectionPriority: 0,
      finalState: '', pseudo: true, nameIsNull: true,
    }];
  }
  return [];
}

/** JigsawBlock.canAttach(source, target). */
function canAttach(source, target) {
  return source.front === OPP[target.front]
    && (source.joint === 'rollable' || source.top === target.top)
    && (target.name === null || target.name === undefined || source.target === target.name);
}

function poolMaxSize(pool) {
  if (!pool) return 0;
  if (pool.maxSize !== undefined) return pool.maxSize;
  let max = 0;
  for (const el of pool.expanded) {
    if (el.type === 'empty_pool_element') continue;
    const bb = elementBBox(el, ZERO, 0);
    if (!bb) continue;
    const span = bb[4] - bb[1] + 1;
    if (span > max) max = span;
  }
  pool.maxSize = max;
  return max;
}

// ---- free space (VoxelShape emulation) --------------------------------

/**
 * Vanilla collision test: Shapes.joinIsNotEmpty(free, Shapes.create(AABB.of(box)
 * .deflate(0.25)), ONLY_SECOND) rejects when any part of the deflated target
 * box lies outside the free shape (allowed box minus placed boxes).
 *
 * Because the boxes are integer-aligned, deflating by 0.25 makes two boxes
 * touch-compatible without overlapping: a target is allowed exactly when it
 * is fully inside `allowed` and shares no cell with an excluded box.
 */
function freeAllows(free, box) {
  const a = free.allowed;
  if (box[0] < a[0] || box[1] < a[1] || box[2] < a[2]
    || box[3] > a[3] || box[4] > a[4] || box[5] > a[5]) return false;
  const ex = free.excluded;
  for (let i = 0; i < ex.length; i++) {
    if (boxesIntersect(box, ex[i])) return false;
  }
  return true;
}

function freeRemove(free, box) {
  free.excluded.push([box[0], box[1], box[2], box[3], box[4], box[5]]);
}

// ---- sequenced priority iterator --------------------------------------

/** SequencedPriorityIterator: highest placement priority first, FIFO per priority. */
class SequencedPriorityQueue {
  constructor() {
    this.queues = new Map();
    this.highestPrio = -2147483648;
    this.highest = null;
  }
  add(item, priority) {
    const prio = priority | 0;
    let q = this.queues.get(prio);
    if (!q) { q = []; this.queues.set(prio, q); }
    q.push(item);
    if (prio >= this.highestPrio) {
      this.highestPrio = prio;
      this.highest = q;
    }
  }
  next() {
    if (!this.highest || this.highest.length === 0) return null;
    const item = this.highest.shift();
    if (this.highest.length === 0) this.switchNext();
    return item;
  }
  switchNext() {
    let found = -2147483648;
    let fq = null;
    for (const [p, q] of this.queues) {
      if (q.length > 0 && p > found) { found = p; fq = q; }
    }
    this.highestPrio = found;
    this.highest = fq;
  }
}

// ---- piece model ------------------------------------------------------

function makePiece({
  element, position, rotation, boundingBox, depth, groundLevelDelta = 1,
  keepJigsawBlocks = false, liquidSettings = null, parent = null,
  pool = null, sourcePool = null, elementTypeOverride = null,
}) {
  const comps = [];
  collectComponents(element, rotation, comps, [0, 0, 0]);
  const templateId = comps.length ? comps[0].templateId : null;
  const size = elementSize(element, rotation);
  const piece = {
    element,
    elementType: elementTypeOverride || element.type,
    components: comps,
    componentElements: element.type === 'list_pool_element' ? element.elements : undefined,
    templateId,
    size,
    position: { x: position.x | 0, y: position.y | 0, z: position.z | 0 },
    rotation: ((rotation | 0) % 4 + 4) % 4,
    mirror: false,
    projection: element.projection || 'rigid',
    processors: comps.length ? (comps[0].processors ?? null) : (element.processors ?? null),
    pool: pool || null,
    sourcePool: sourcePool || null,
    depth: depth | 0,
    groundLevelDelta: groundLevelDelta | 0,
    junctions: [],
    keepJigsawBlocks: !!keepJigsawBlocks,
    liquidSettings: liquidSettings || null,
    feature: element.type === 'feature_pool_element' ? element.feature : undefined,
    blocks: [],
    boundingBox: boundingBox || elementBBox(element, position, rotation) || [position.x, position.y, position.z, position.x, position.y, position.z],
    nonSolid: element.type === 'feature_pool_element',
  };
  Object.defineProperty(piece, 'parent', { value: parent, writable: true, enumerable: false });
  return piece;
}

function templateSizeOfSafe(templateId) {
  try { return templateSizeOf(templateId); } catch { return [0, 0, 0]; }
}

/** Template components of a piece, including offsets, for painting. */
export function pieceComponents(piece) {
  if (!piece) return [];
  if (Array.isArray(piece.components) && piece.components.length) return piece.components;
  if (piece.templateId) {
    return [{
      templateId: piece.templateId,
      processors: piece.processors ?? null,
      projection: piece.projection || 'rigid',
      elementType: piece.elementType || 'single_pool_element',
      offset: [0, 0, 0],
    }];
  }
  return [];
}

// ---- painter ----------------------------------------------------------

function normalizeProcessorSpec(spec) {
  if (!spec) return [];
  if (typeof spec === 'string') {
    let j = null;
    try { j = getProcessorList(spec); } catch { j = null; }
    if (j && Array.isArray(j.processors)) return j.processors;
    return [];
  }
  if (Array.isArray(spec)) return spec;
  if (typeof spec === 'object') {
    if (Array.isArray(spec.processors)) return spec.processors;
    if (spec.processor_type || spec.type) return [spec];
  }
  return [];
}

function buildPaintProcessors(component, piece, keepJigsaw) {
  const legacy = component.elementType === 'legacy_single_pool_element';
  const projection = (component.projection || piece.projection) === 'terrain_matching' ? 'terrain_matching' : 'rigid';
  // Each component carries its own processor list (a list_pool_element can mix
  // elements with different processors). Only fall back to piece.processors
  // when the component has no processors field at all (hand-built pieces).
  const rawProcs = component.processors !== undefined ? component.processors : piece.processors;
  const userProcs = normalizeProcessorSpec(rawProcs ?? null).slice();
  if (!legacy) {
    // SinglePoolElement.getSettings: template263 adds BlockIgnore(STRUCTURE_BLOCK),
    // JigsawReplacement (unless keepJigsaws), these processors, then Gravity
    // for terrain_matching when opts.projection is passed.
    return { processors: userProcs, projection };
  }
  // LegacySinglePoolElement.getSettings: super.getSettings() pops
  // BlockIgnore(STRUCTURE_BLOCK) and appends BlockIgnore(STRUCTURE_AND_AIR)
  // at the very end, after the element and projection processors. Gravity is
  // added explicitly here so it stays before the trailing air ignore.
  const procs = userProcs;
  if (projection === 'terrain_matching') {
    procs.push({ processor_type: 'minecraft:gravity', heightmap: 'WORLD_SURFACE_WG', offset: -1 });
  }
  procs.push({ processor_type: 'minecraft:block_ignore', blocks: ['minecraft:air', 'minecraft:structure_block'] });
  return { processors: procs, projection: 'rigid' };
}

/**
 * Paint a piece into a world or emit callback using template263 placeTemplate.
 * opts: {world|emit, clip:[minX,minY,minZ,maxX,maxY,maxZ] | {minX,...},
 *        placeAir=true, keepJigsawBlocks=false, heightAt(x,z,type),
 *        referencePos, rng/random, onBlock(x,y,z,state,info),
 *        onBlockEntity(x,y,z,nbt,info), onEntity(x,y,z,nbt,info)}
 * Template air is placed unless a processor (legacy element) ignores it.
 * Returns the number of blocks emitted.
 */
export function paintPiece(piece, opts = {}) {
  if (!piece) return 0;
  const comps = pieceComponents(piece);
  if (!comps.length) return 0; // feature / empty piece: no template blocks
  const clip = opts.clip
    ? (Array.isArray(opts.clip) ? opts.clip
      : [opts.clip.minX, opts.clip.minY, opts.clip.minZ, opts.clip.maxX, opts.clip.maxY, opts.clip.maxZ])
    : null;
  const world = opts.world || null;
  const hasEmit = typeof opts.emit === 'function';
  if (!hasEmit && !(world && typeof world.setState === 'function')) {
    throw new Error('paintPiece: no world.setState or emit');
  }
  const keepJigsaw = !!(opts.keepJigsawBlocks ?? piece.keepJigsawBlocks);
  const placeAir = opts.placeAir !== undefined ? !!opts.placeAir : true;
  const rotation = ((piece.rotation | 0) % 4 + 4) % 4;
  const base = piece.position || ZERO;
  const heightFn = opts.heightAt || piece.heightAt || ((x, z, type) => {
    if (world && typeof world.heightAt === 'function') return world.heightAt(x, z, type || 'WORLD_SURFACE_WG');
    if (typeof piece.heightAt === 'function') return piece.heightAt(x, z, type || 'WORLD_SURFACE_WG');
    return null;
  });
  let count = 0;
  const baseSeed = opts.seed ?? opts.worldSeed ?? 0;
  const givenRandom = opts.rng ?? opts.random ?? null;
  for (let ci = 0; ci < comps.length; ci++) {
    const component = comps[ci];
    if (!templateExists(component.templateId)) continue; // empty template (vanilla empty StructureTemplate)
    const off = component.offset || [0, 0, 0];
    const origin = { x: base.x + (off[0] | 0), y: base.y + (off[1] | 0), z: base.z + (off[2] | 0) };
    const built = buildPaintProcessors(component, piece, keepJigsaw);
    // Vanilla PoolElementStructurePiece.place uses the StructureStart
    // placement random (palette choice + LootTableSeed = random.nextLong()).
    // When the caller passes no random, use a deterministic seed from the
    // piece position so loot seeds stay stable and repeatable.
    const random = givenRandom || new JavaRandom(mthGetSeed(
      base.x + (off[0] | 0) + (opts.referencePos?.x ?? 0),
      base.y + (off[1] | 0) + ci,
      base.z + (off[2] | 0) + rotation + (typeof baseSeed === 'number' ? baseSeed | 0 : 0),
    ));
    const emitFn = (x, y, z, state, info) => {
      count++;
      if (hasEmit) opts.emit(x, y, z, state, info);
      else world.setState(x, y, z, state);
      if (typeof opts.onBlock === 'function') opts.onBlock(x, y, z, state, info || null);
    };
    const ptOpts = {
      origin,
      rotation,
      mirror: opts.mirror !== undefined ? opts.mirror : !!piece.mirror,
      processors: built.processors,
      projection: built.projection,
      rng: random,
      world: world || undefined,
      emit: emitFn,
      clip: clip || undefined,
      keepJigsawBlocks: keepJigsaw,
      placeAir,
      referencePos: opts.referencePos,
      heightAt: heightFn,
      worldHeightAt: heightFn,
      liquidSettings: piece.liquidSettings || undefined,
      onBlockEntity: opts.onBlockEntity,
      onEntity: opts.onEntity,
      elementType: component.elementType,
      worldSeed: opts.worldSeed ?? opts.seed,
    };
    placeTemplate263(component.templateId, ptOpts);
  }
  return count;
}

// template263.js placeTemplate; tolerate a numeric return value.
const placeTemplate263 = _placeTemplate263;

/** All piece blocks as world-space [x,y,z,state] (tests/validation). */
export function pieceWorldBlocks(piece, opts = {}) {
  const out = [];
  paintPiece(piece, {
    ...opts,
    clip: opts.clip,
    placeAir: opts.placeAir,
    keepJigsawBlocks: opts.keepJigsawBlocks,
    emit: (x, y, z, state) => out.push([x, y, z, state]),
  });
  return out;
}

/** Bounding box of a placed template piece. */
export function pieceBoundingBox(piece) {
  if (!piece) return null;
  if (piece.boundingBox) return piece.boundingBox.slice();
  return bboxOf(piece.size || [1, 1, 1], piece.rotation | 0, piece.position);
}

// ---- start records -----------------------------------------------------

export function startRecordFromPieces(structureId, cx, cz, pieces, opts = {}) {
  const bb = opts.boundingBox || encapsulate((pieces || []).map((p) => p.boundingBox))
    || [cx * 16 + 8, 0, cz * 16 + 8, cx * 16 + 8, 0, cz * 16 + 8];
  const children = [];
  for (const p of pieces || []) {
    const rot = p.rotation | 0;
    const mir = !!p.mirror;
    let id = 'empty';
    if (p.templateId) id = bare(p.templateId);
    else if (p.feature) id = bare(p.feature);
    children.push({
      id,
      BB: p.boundingBox ? p.boundingBox.slice() : [p.position.x, p.position.y, p.position.z, p.position.x, p.position.y, p.position.z],
      GD: p.depth | 0,
      Depth: p.depth | 0,
      depth: p.depth | 0,
      O: orientationName(rot, mir),
      orientation: orientationName(rot, mir),
      Mirror: mir ? 'LEFT_RIGHT' : 'NONE',
      mirror: mir ? 'LEFT_RIGHT' : 'NONE',
      Rot: ROT_NAMES[rot & 3],
      Rotation: ROT_NAMES[rot & 3],
    });
  }
  return {
    id: structureId,
    ChunkX: cx | 0,
    ChunkZ: cz | 0,
    BB: bb.slice(),
    Children: children,
    pieces: children,
    reference: {
      x: (cx | 0) * 16 + 8,
      y: bb[1],
      z: (cz | 0) * 16 + 8,
    },
  };
}

// ---- environment / planning helpers -----------------------------------

function normalizeMaxDistance(value, defaultVertical = 384) {
  if (value && typeof value === 'object') {
    const h = (Number.isInteger(value.horizontal) ? value.horizontal : 80) | 0;
    const v = (Number.isInteger(value.vertical) ? value.vertical : defaultVertical) | 0;
    return { horizontal: h, vertical: v };
  }
  const v = Number.isInteger(value) ? value | 0 : 80;
  return { horizontal: v, vertical: v };
}

function normalizeDimensionPadding(value) {
  if (typeof value === 'number') return { bottom: Math.max(0, value | 0), top: Math.max(0, value | 0) };
  if (value && typeof value === 'object') {
    return { bottom: Math.max(0, Number(value.bottom ?? 0) | 0), top: Math.max(0, Number(value.top ?? 0) | 0) };
  }
  return { bottom: 0, top: 0 };
}

function resolveHeightAnchor(anchor, minY, height) {
  if (typeof anchor === 'number') return anchor | 0;
  if (anchor && typeof anchor === 'object') {
    if ('absolute' in anchor) return anchor.absolute | 0;
    if ('above_bottom' in anchor) return minY + (anchor.above_bottom | 0);
    if ('below_top' in anchor) return minY + height - 1 - (anchor.below_top | 0);
  }
  return 0;
}

/** HeightProvider.sample for the providers used by jigsaw start_height. */
export function sampleStartHeight(provider, rng, minY = -64, height = 384) {
  if (!provider) return 0;
  const isTyped = provider && typeof provider === 'object' && typeof provider.type === 'string';
  const type = isTyped ? bare(provider.type) : 'constant';
  if (type === 'minecraft:uniform' || type === 'uniform') {
    const lo = resolveHeightAnchor(provider.min_inclusive, minY, height);
    const hi = resolveHeightAnchor(provider.max_inclusive, minY, height);
    if (hi < lo) throw new Error('Empty height range');
    // Mth.nextInt(random, min, max): min >= max returns min without a draw.
    return hi <= lo ? lo : lo + rng.nextInt(hi - lo + 1);
  }
  if (type === 'trapezoid') {
    const lo = resolveHeightAnchor(provider.min_inclusive, minY, height);
    const hi = resolveHeightAnchor(provider.max_inclusive, minY, height);
    const plateau = Math.max(0, Number(provider.plateau ?? 0) | 0);
    const range = hi - lo;
    if (range <= 0) return lo;
    const inner = range - plateau;
    const half = Math.floor(inner / 2);
    const rest = inner - half;
    return lo + rng.nextInt(rest + 1) + (plateau > 0 ? rng.nextInt(plateau + 1) : rng.nextInt(half + 1));
  }
  if (type === 'biased_to_bottom' || type === 'very_biased_to_bottom') {
    const lo = resolveHeightAnchor(provider.min_inclusive, minY, height);
    const hi = resolveHeightAnchor(provider.max_inclusive, minY, height);
    const n = hi - lo + 1;
    if (n <= 1) return lo;
    if (type === 'very_biased_to_bottom') return lo + rng.nextInt(rng.nextInt(rng.nextInt(n) + 1) + 1);
    return lo + rng.nextInt(rng.nextInt(n) + 1);
  }
  // ConstantHeight: {absolute: N} or {type: 'minecraft:constant', value: {...}}
  const value = isTyped ? provider.value : provider;
  return resolveHeightAnchor(value, minY, height);
}

/**
 * Shared engine: create the center pool element piece with vanilla start
 * anchoring, ground projection, dimension padding, free-space region and
 * breadth-first/priority expansion. `startInfo` supplies:
 *   { element, poolId, startPos (JigsawStructure position), seedBig,
 *     chunkRotation? (undefined -> rng.nextInt(4)), anchorMode (vanilla|
 *     direct), projectionHeightmap?, localAnchorPosition? }
 */
function runJigsaw(env, startInfo) {
  const rng = env.rng;
  const minY = env.minY ?? -64;
  const height = env.height ?? 384;
  const maxYDim = env.maxY ?? (minY + height - 1);
  const maxDepth = Math.max(0, Number(env.maxDepth ?? 0) | 0);
  const maxDist = normalizeMaxDistance(env.maxDistanceFromCenter ?? 80, height);
  const expansionHack = !!env.useExpansionHack;
  const keepJigsawBlocks = !!env.keepJigsawBlocks;
  // template263 expects APPLY_WATERLOGGING / IGNORE_WATERLOGGING.
  const liquidSettings = env.liquidSettings ? String(bare(env.liquidSettings)).toUpperCase() : null;
  const padding = normalizeDimensionPadding(env.dimensionPadding);
  const maxPieces = Number.isFinite(env.maxPieces) ? Math.max(1, env.maxPieces | 0) : Infinity;
  const trace = typeof env.trace === 'function' ? env.trace : null;
  const logWarn = env.logger && typeof env.logger.warn === 'function' ? (m) => env.logger.warn(m) : () => {};

  const firstFreeHeight = (x, z, type) => {
    const t = type || 'WORLD_SURFACE_WG';
    if (typeof env.firstFreeHeight === 'function') return env.firstFreeHeight(x, z, t) | 0;
    if (typeof env.heightAt === 'function') return env.heightAt(x, z, t) | 0;
    if (typeof env.terrainHeightAt === 'function') return env.terrainHeightAt(x, z, t) | 0;
    return env.fallbackHeight !== undefined ? env.fallbackHeight | 0 : 64;
  };

  const aliasLookup = startInfo.aliasLookup;
  const element = startInfo.element;
  const startPos = startInfo.startPos; // JigsawStructure position (generation point) or canonical pos for direct
  const startRotation = startInfo.rotation;
  const centerRotation = ((startRotation | 0) % 4 + 4) % 4;

  // ---- center element position (min-corner convention) ------------------
  let P;
  let localAnchorPosition = [0, 0, 0];
  if (startInfo.mode === 'vanilla') {
    const t0c = elementT0(element, centerRotation);
    if (startInfo.startJigsawName) {
      // getRandomNamedJigsaw: shuffled jigsaws at the generation point.
      const searchOrigin = { x: startPos.x - t0c[0], y: startPos.y - t0c[1], z: startPos.z - t0c[2] };
      const jigsaws = elementJigsaws(element, searchOrigin, centerRotation, rng);
      const anchor = jigsaws.find((j) => j.name === startInfo.startJigsawName);
      if (!anchor) {
        logWarn('jigsaw263: no starting jigsaw ' + startInfo.startJigsawName + ' in start pool ' + startInfo.poolId);
        return emptyResult(startInfo, maxDist, maxDepth, expansionHack, startPos, centerRotation, 'no-start-jigsaw');
      }
      // anchor.localPos is the min-corner offset of the anchor jigsaw; its
      // vanilla absolute position = startPos + T(local) and the canonical
      // center position that puts the anchor block at startPos is:
      P = { x: startPos.x - anchor.localPos[0], y: startPos.y - anchor.localPos[1], z: startPos.z - anchor.localPos[2] };
      // localAnchorPosition = anchoredPosition - position = T(localAnchor)
      localAnchorPosition = [anchor.localPos[0] - t0c[0], anchor.localPos[1] - t0c[1], anchor.localPos[2] - t0c[2]];
    } else {
      P = { x: startPos.x - t0c[0], y: startPos.y - t0c[1], z: startPos.z - t0c[2] };
    }
  } else {
    // Direct API: startSpec.position is the piece minimum corner.
    P = { x: startPos.x | 0, y: startPos.y | 0, z: startPos.z | 0 };
  }

  let bb = elementBBox(element, P, centerRotation);
  if (!bb) return emptyResult(startInfo, maxDist, maxDepth, expansionHack, startPos, centerRotation, 'empty-start-element');
  bb = bb.slice();
  const centerX = Math.trunc((bb[0] + bb[3]) / 2);
  const centerZ = Math.trunc((bb[2] + bb[5]) / 2);

  // ---- ground projection -----------------------------------------------
  let bottomY;
  if (startInfo.projectStartToHeightmap) {
    if (typeof env.couldStructureExistInColumn === 'function'
      && !env.couldStructureExistInColumn(centerX, centerZ, minY, maxYDim)) {
      return emptyResult(startInfo, maxDist, maxDepth, expansionHack, startPos, centerRotation, 'biome-column');
    }
    const hmType = startInfo.projectStartToHeightmap;
    const freeY = firstFreeHeight(centerX, centerZ, hmType);
    bottomY = startPos.y + freeY;
  } else {
    bottomY = P.y;
  }
  const oldAbsoluteGroundY = bb[1] + 1; // groundLevelDelta = 1 for all pool elements
  const moveDy = bottomY - oldAbsoluteGroundY;
  P.y += moveDy;
  bb[1] += moveDy;
  bb[4] += moveDy;

  // Dimension padding check for the start piece.
  if (padding.bottom !== 0 || padding.top !== 0) {
    if (bb[1] < minY + padding.bottom || bb[4] > maxYDim - padding.top) {
      return emptyResult(startInfo, maxDist, maxDepth, expansionHack, startPos, centerRotation, 'dimension-padding');
    }
  }
  const centerY = bottomY + localAnchorPosition[1];

  const centerPiece = makePiece({
    element,
    position: P,
    rotation: centerRotation,
    boundingBox: bb,
    depth: 0,
    groundLevelDelta: 1,
    keepJigsawBlocks,
    liquidSettings,
    pool: startInfo.poolId,
    sourcePool: startInfo.poolId,
  });

  const pieces = [centerPiece];

  // Free region: vanilla Shapes.create(aabb) minus center piece box.
  const allowed = [
    centerX - maxDist.horizontal,
    Math.max(centerY - maxDist.vertical, minY + padding.bottom),
    centerZ - maxDist.horizontal,
    centerX + maxDist.horizontal,
    Math.min(centerY + maxDist.vertical, maxYDim - padding.top),
    centerZ + maxDist.horizontal,
  ];
  const contextFree = { allowed, excluded: [bb] };

  // ---- Placer.tryPlacingChildren ---------------------------------------
  function tryPlacingChildren(sourcePiece, inheritedFree, depth) {
    const sourceElement = sourcePiece.element;
    const sourceBoxPosition = sourcePiece.position;
    const sourceRotation = sourcePiece.rotation;
    const sourceProjection = sourceElement.projection || 'rigid';
    const sourceRigid = sourceProjection === 'rigid';
    let sourceFree = null;
    const sourceBB = sourcePiece.boundingBox;
    const sourceBoxY = sourceBB[1];

    const sourceJigsaws = elementJigsaws(sourceElement, sourceBoxPosition, sourceRotation, rng);
    for (const sourceJigsaw of sourceJigsaws) {
      const sourceFront = sourceJigsaw.front;
      const step = DIR_VEC[sourceFront] || [0, 0, 0];
      const sourceJigsawPos = sourceJigsaw.pos;
      // targetJigsawPos = sourceJigsawPos.relative(sourceFront) (the cell in front)
      const targetJigsawPos = [sourceJigsawPos[0] + step[0], sourceJigsawPos[1] + step[1], sourceJigsawPos[2] + step[2]];
      const sourceJigsawLocalY = sourceJigsawPos[1] - sourceBoxY;
      let sourceJigsawBaseHeight = null;
      const poolKey = aliasLookup(bare(sourceJigsaw.pool || 'empty'));
      const targetPool = normalizedPool(poolKey);
      if (!targetPool) {
        logWarn('jigsaw263: empty or non-existent pool ' + poolKey);
        continue;
      }
      if (targetPool.expanded.length === 0 && poolKey !== 'empty') {
        logWarn('jigsaw263: empty or non-existent pool ' + poolKey);
        continue;
      }
      const fallbackKey = targetPool.fallback || 'empty';
      const fallbackPool = normalizedPool(fallbackKey);
      if ((!fallbackPool || fallbackPool.expanded.length === 0) && fallbackKey !== 'empty') {
        logWarn('jigsaw263: empty or non-existent fallback pool ' + fallbackKey);
        continue;
      }

      const attachInsideSource = pointInBox(targetJigsawPos, sourceBB);
      let childrenFree;
      if (attachInsideSource) {
        childrenFree = sourceFree;
        if (!sourceFree) {
          sourceFree = {
            allowed: [sourceBB[0], sourceBB[1], sourceBB[2], sourceBB[3], sourceBB[4], sourceBB[5]],
            excluded: [],
          };
          childrenFree = sourceFree;
        }
      } else {
        childrenFree = inheritedFree;
      }

      const targetPieces = [];
      if (depth !== maxDepth) targetPieces.push(...shuffledCopy(targetPool.expanded, rng));
      targetPieces.push(...shuffledCopy(fallbackPool ? fallbackPool.expanded : [], rng));
      const placementPriority = sourceJigsaw.placementPriority | 0;

      let attached = false;
      outer:
      for (const targetElement of targetPieces) {
        if (targetElement.type === 'empty_pool_element') break;
        // Missing template ids are NOT skipped: vanilla StructureTemplateManager
        // returns an empty StructureTemplate (2x2x2 bbox, no jigsaws) and the
        // rotation shuffle still consumes RNG. (e.g. the 26.3 jar references
        // ancient_city/walls/intact_horizontal_wall_stairs_5 which it lacks.)
        for (const targetRotation of shuffledCopy([0, 1, 2, 3], rng)) {
          const targetJigsaws = elementJigsaws(targetElement, ZERO, targetRotation, rng);
          const hackBox = elementBBox(targetElement, ZERO, targetRotation);
          let expandTo = 0;
          if (expansionHack && hackBox && (hackBox[4] - hackBox[1] + 1) <= 16) {
            for (const tj of targetJigsaws) {
              const fv = DIR_VEC[tj.front] || [0, 0, 0];
              const frontCell = [tj.pos[0] + fv[0], tj.pos[1] + fv[1], tj.pos[2] + fv[2]];
              if (!pointInBox(frontCell, hackBox)) continue;
              const childPool = normalizedPool(aliasLookup(bare(tj.pool || 'empty')));
              const childFallback = childPool ? normalizedPool(childPool.fallback) : null;
              const sz = Math.max(poolMaxSize(childPool), poolMaxSize(childFallback));
              if (sz > expandTo) expandTo = sz;
            }
          }
          for (const targetJigsaw of targetJigsaws) {
            if (!canAttach(sourceJigsaw, targetJigsaw)) continue;
            const rawTargetBoxPos = [
              targetJigsawPos[0] - targetJigsaw.localPos[0],
              targetJigsawPos[1] - targetJigsaw.localPos[1],
              targetJigsawPos[2] - targetJigsaw.localPos[2],
            ];
            const rawTargetBB = elementBBox(targetElement, { x: rawTargetBoxPos[0], y: rawTargetBoxPos[1], z: rawTargetBoxPos[2] }, targetRotation);
            if (!rawTargetBB) continue;
            const rawTargetY = rawTargetBB[1];
            const targetProjection = targetElement.projection || 'rigid';
            const targetRigid = targetProjection === 'rigid';
            const targetJigsawLocalY = targetJigsaw.localPos[1];
            const deltaY = sourceJigsawLocalY - targetJigsawLocalY + step[1];
            let targetBoxY;
            if (sourceRigid && targetRigid) {
              targetBoxY = sourceBoxY + deltaY;
            } else {
              if (sourceJigsawBaseHeight === null) sourceJigsawBaseHeight = firstFreeHeight(sourceJigsawPos[0], sourceJigsawPos[2], 'WORLD_SURFACE_WG');
              targetBoxY = sourceJigsawBaseHeight - targetJigsawLocalY;
            }
            const yOffset = targetBoxY - rawTargetY;
            const targetBoxPos = { x: rawTargetBoxPos[0], y: rawTargetBoxPos[1] + yOffset, z: rawTargetBoxPos[2] };
            const targetBB = [rawTargetBB[0], rawTargetBB[1] + yOffset, rawTargetBB[2], rawTargetBB[3], rawTargetBB[4] + yOffset, rawTargetBB[5]];
            if (expandTo > 0) {
              const newSize = Math.max(expandTo + 1, targetBB[4] - targetBB[1]);
              const newMaxY = targetBB[1] + newSize;
              if (newMaxY > targetBB[4]) targetBB[4] = newMaxY;
            }
            if (!freeAllows(childrenFree, targetBB)) continue;
            freeRemove(childrenFree, targetBB);

            const sourceGroundLevelDelta = sourcePiece.groundLevelDelta | 0;
            const targetGroundLevelDelta = targetRigid ? sourceGroundLevelDelta - deltaY : 1;
            let junctionY;
            if (sourceRigid) {
              junctionY = sourceBoxY + sourceJigsawLocalY;
            } else if (targetRigid) {
              junctionY = targetBoxY + targetJigsawLocalY;
            } else {
              if (sourceJigsawBaseHeight === null) sourceJigsawBaseHeight = firstFreeHeight(sourceJigsawPos[0], sourceJigsawPos[2], 'WORLD_SURFACE_WG');
              junctionY = sourceJigsawBaseHeight + Math.trunc(deltaY / 2);
            }
            const targetPiece = makePiece({
              element: targetElement,
              position: targetBoxPos,
              rotation: targetRotation,
              boundingBox: targetBB,
              depth: depth + 1,
              groundLevelDelta: targetGroundLevelDelta,
              keepJigsawBlocks,
              liquidSettings,
              parent: sourcePiece,
              pool: poolKey,
              sourcePool: targetPool.expanded.includes(targetElement) ? poolKey : fallbackKey,
            });
            Object.defineProperty(targetPiece, 'attach', {
              value: {
                parent: sourcePiece,
                sourceJigsawPos: sourceJigsawPos.slice(),
                targetJigsawPos: targetJigsawPos.slice(),
                sourceConnector: {
                  name: sourceJigsaw.name, target: sourceJigsaw.target, pool: poolKey,
                  front: sourceFront, top: sourceJigsaw.top, joint: sourceJigsaw.joint,
                },
                targetConnector: {
                  name: targetJigsaw.name, target: targetJigsaw.target, pool: targetJigsaw.pool,
                  front: targetJigsaw.front, top: targetJigsaw.top, joint: targetJigsaw.joint,
                  localPos: targetJigsaw.localPos.slice(),
                },
                deltaY, placementPriority, targetProjection, targetRotation, attachedInsideSource: attachInsideSource,
              },
              writable: true,
              enumerable: false,
            });
            sourcePiece.junctions.push({
              sourceX: targetJigsawPos[0],
              sourceGroundY: junctionY - sourceJigsawLocalY + sourceGroundLevelDelta,
              sourceZ: targetJigsawPos[2],
              deltaY,
              destProjection: targetProjection,
            });
            targetPiece.junctions.push({
              sourceX: sourceJigsawPos[0],
              sourceGroundY: junctionY - targetJigsawLocalY + targetGroundLevelDelta,
              sourceZ: sourceJigsawPos[2],
              deltaY: -deltaY,
              destProjection: sourceProjection,
            });
            pieces.push(targetPiece);
            if (trace) {
              trace('attach', {
                parent: sourcePiece.templateId, conn: sourceJigsaw.name + '->' + sourceJigsaw.target,
                pool: poolKey, piece: targetPiece.templateId, pos: targetPiece.position,
                rot: targetPiece.rotation, depth: targetPiece.depth, projection: targetProjection,
              });
            }
            if (depth + 1 <= maxDepth) {
              placer.add({ piece: targetPiece, free: childrenFree, depth: depth + 1 }, placementPriority);
            }
            attached = true;
            break outer; // next source jigsaw
          }
        }
      }
      if (!attached && trace) trace('unattached', { piece: sourcePiece.templateId, conn: sourceJigsaw.name + '->' + sourceJigsaw.target, pool: poolKey, depth });
    }
  }

  const placer = new SequencedPriorityQueue();
  if (maxDepth > 0 && pieces.length < maxPieces) {
    tryPlacingChildren(centerPiece, contextFree, 0);
    for (;;) {
      if (pieces.length >= maxPieces) break;
      const state = placer.next();
      if (!state) break;
      tryPlacingChildren(state.piece, state.free, state.depth);
    }
  }

  const boundingBox = encapsulate(pieces.map((p) => p.boundingBox).filter(Boolean));
  const result = {
    pieces,
    boundingBox,
    startPiece: centerPiece,
    centerPiece,
    startPool: startInfo.poolId,
    startTemplateId: centerPiece.templateId,
    structureId: startInfo.structureId || null,
    maxDepth,
    maxDistanceFromCenter: maxDist.horizontal === maxDist.vertical ? maxDist.horizontal : { horizontal: maxDist.horizontal, vertical: maxDist.vertical },
    maxDistanceHorizontal: maxDist.horizontal,
    maxDistanceVertical: maxDist.vertical,
    useExpansionHack: expansionHack,
    startBoundingBox: bb.slice(),
    startPos: { x: startPos.x, y: startPos.y, z: startPos.z },
    center: { x: centerX, y: centerY, z: centerZ },
    startHeight: startInfo.startHeight !== undefined ? startInfo.startHeight : startPos.y,
    rotation: centerRotation,
    localAnchorPosition: localAnchorPosition.slice(),
    dimensionPadding: padding,
    keepJigsawBlocks,
    liquidSettings,
    terrainAdaptation: env.terrainAdaptation || 'none',
    empty: false,
  };
  return result;
}

function emptyResult(startInfo, maxDist, maxDepth, expansionHack, startPos, rotation, error) {
  return {
    pieces: [],
    boundingBox: null,
    startPiece: null,
    centerPiece: null,
    startPool: startInfo.poolId || null,
    startTemplateId: null,
    structureId: startInfo.structureId || null,
    maxDepth,
    maxDistanceFromCenter: maxDist.horizontal === maxDist.vertical ? maxDist.horizontal : { horizontal: maxDist.horizontal, vertical: maxDist.vertical },
    maxDistanceHorizontal: maxDist.horizontal,
    maxDistanceVertical: maxDist.vertical,
    useExpansionHack: expansionHack,
    startBoundingBox: null,
    startPos: startPos ? { x: startPos.x, y: startPos.y, z: startPos.z } : null,
    startHeight: startInfo.startHeight !== undefined ? startInfo.startHeight : (startPos ? startPos.y : 0),
    rotation,
    empty: true,
    error: error || 'empty',
  };
}

// ---- start selection ---------------------------------------------------

function elementComponentsFromElement(el) {
  if (!el) return [];
  if (el.type === 'single_pool_element' || el.type === 'legacy_single_pool_element') {
    if (!el.location) return [];
    return [{
      templateId: el.location,
      processors: el.processors ?? null,
      projection: el.projection || 'rigid',
      elementType: el.type,
    }];
  }
  if (el.type === 'list_pool_element') {
    const out = [];
    for (const sub of el.elements || []) out.push(...elementComponentsFromElement(sub));
    return out;
  }
  return [];
}

/**
 * Choose the start pool element for a pool or structure id (legacy helper
 * kept for callers/tests). Uses the expanded weighted template list and
 * returns the first usable template element; empty/feature/missing elements
 * are retried like the old helper.
 */
export function pickStartTemplate(poolOrStructure, rng, opts = {}) {
  if (!ensurePack()) return null;
  const r = wrapRng(rng && typeof rng.nextInt === 'function' ? rng : (opts.rng || rng));
  const key = bare(poolOrStructure);
  let def = null;
  try { def = getStructureDef(key); } catch { def = null; }
  const poolId = opts.pool ? bare(opts.pool) : (def && def.start_pool ? bare(def.start_pool) : key);
  const aliasLookup = makeAliasLookup(opts.poolAliases ?? def?.pool_aliases ?? null, opts.startPos || ZERO, opts.seed ?? 0n);
  const resolvedPoolId = aliasLookup(poolId);
  const pool = normalizedPool(resolvedPoolId) || normalizedPool(poolId);
  if (!pool || !pool.expanded.length) return null;
  let chosen = null;
  const n = pool.expanded.length;
  for (let attempt = 0; attempt < Math.max(12, n) && !chosen; attempt++) {
    const el = pool.expanded[r.nextInt(n)];
    if (!el) break;
    const comps = elementComponentsFromElement(el);
    if (!comps.length || comps.some((c) => !templateExists(c.templateId))) continue;
    chosen = el;
  }
  if (!chosen) {
    for (let i = 0; i < n && !chosen; i++) {
      const el = pool.expanded[i];
      const comps = elementComponentsFromElement(el);
      if (comps.length && !comps.some((c) => !templateExists(c.templateId))) chosen = el;
    }
  }
  if (!chosen) return null;
  const comps = elementComponentsFromElement(chosen);
  return {
    templateId: comps[0].templateId,
    components: comps,
    processors: comps[0].processors ?? null,
    projection: comps[0].projection || chosen.projection || 'rigid',
    element: chosen,
    elementType: chosen.type,
    pool: resolvedPoolId,
    structureDef: def,
  };
}

// ---- direct assembler (templateId / pool + given position) -------------

/**
 * Assemble a jigsaw structure from real templates at a given piece position
 * (minimum corner). Kept API-compatible with callers that pass a templateId
 * or rely on the structure's start pool. For vanilla generation-point
 * placement (start height sampling, heightmap projection, anchor search and
 * pool aliases) use generateJigsawStart().
 */
export function assembleJigsaw(startSpec = {}, envIn = {}) {
  if (!ensurePack()) throw new Error('jigsaw263: template pack not loaded');
  const rng = makeRng({ ...envIn, seed: envIn.seed ?? envIn.rng?.seed ?? 0 });
  const env = { ...envIn, rng };

  let def = null;
  const structureBare = bare(startSpec.structureId ?? '');
  if (structureBare) {
    try { def = getStructureDef(structureBare); } catch { def = null; }
    if (def && def.type && bare(def.type) !== 'jigsaw') def = null;
  }
  const poolId = bare(startSpec.pool || def?.start_pool || '');
  if (!poolId && !startSpec.templateId) throw new Error('jigsaw263: no start pool for ' + (startSpec.structureId || 'start'));

  const maxDepth = Number.isInteger(startSpec.maxDepth) ? startSpec.maxDepth : (Number.isInteger(def?.size) ? def.size : 10);
  const maxDist = normalizeMaxDistance(
    startSpec.maxDistanceFromCenter !== undefined ? startSpec.maxDistanceFromCenter : def?.max_distance_from_center,
    env.height ?? 384,
  );
  const expansionHack = !!(startSpec.useExpansionHack ?? def?.use_expansion_hack ?? false);
  const keepJigsawBlocks = !!startSpec.keepJigsawBlocks;
  const startPos = startSpec.position || { x: 0, y: 64, z: 0 };
  const seedBig = BigInt.asIntN(64, BigInt(envIn.seed ?? 0));
  const aliasLookup = makeAliasLookup(startSpec.poolAliases ?? def?.pool_aliases ?? null, startPos, seedBig);

  // Direct helper RNG order (kept from the old helper): template first, then
  // rotation. generateJigsawStart() uses the vanilla rotation-first order and
  // samples the start height before those two draws.
  const hasRotation = startSpec.rotation !== undefined && startSpec.rotation !== null;
  let rotation = hasRotation ? (((startSpec.rotation | 0) % 4 + 4) % 4) : 0;

  let element;
  let startPoolUsed = poolId;
  if (startSpec.templateId) {
    if (!hasRotation) rotation = rng.nextInt(4) & 3;
    if (!templateExists(startSpec.templateId)) {
      throw new Error('jigsaw263: missing start template ' + startSpec.templateId);
    }
    element = {
      type: startSpec.legacy ? 'legacy_single_pool_element' : 'single_pool_element',
      projection: (startSpec.startProjection === 'terrain_matching' || startSpec.startProjection === 'rigid')
        ? startSpec.startProjection : 'rigid',
      location: bare(startSpec.templateId),
      processors: startSpec.processors ?? null,
    };
  } else {
    const resolved = aliasLookup(poolId);
    startPoolUsed = resolved;
    const pool = normalizedPool(resolved);
    if (!pool || !pool.expanded.length) throw new Error('jigsaw263: empty start pool ' + poolId);
    // Direct helper RNG order (kept from the old helper so existing seed
    // checks keep varying): pick the start element, then the start rotation.
    // generateJigsawStart uses the vanilla rotation-first order.
    element = pickRandomTemplate(pool, rng);
    if (!hasRotation) rotation = rng.nextInt(4) & 3;
    if (!element || element.type === 'empty_pool_element') {
      return emptyResult({ poolId: startPoolUsed, structureId: startSpec.structureId }, maxDist, maxDepth, expansionHack, startPos, rotation, 'empty-start-pool');
    }
    if (startSpec.startProjection !== undefined && startSpec.startProjection !== null) {
      element = { ...element, projection: startSpec.startProjection === 'terrain_matching' ? 'terrain_matching' : 'rigid' };
    }
  }

  const envRun = {
    ...env,
    rng,
    minY: env.minY ?? -64,
    height: env.height ?? 384,
    maxY: env.maxY,
    maxDepth,
    maxDistanceFromCenter: maxDist,
    useExpansionHack: expansionHack,
    keepJigsawBlocks,
    liquidSettings: startSpec.liquidSettings ?? def?.liquid_settings ?? null,
    dimensionPadding: startSpec.dimensionPadding ?? def?.dimension_padding ?? 0,
    maxPieces: env.maxPieces ?? startSpec.maxPieces,
    terrainAdaptation: def?.terrain_adaptation || 'none',
  };
  return runJigsaw(envRun, {
    mode: 'direct',
    element,
    poolId: startPoolUsed,
    startPos: { x: startPos.x | 0, y: startPos.y | 0, z: startPos.z | 0 },
    rotation,
    structureId: startSpec.structureId || null,
    startJigsawName: null,
    aliasLookup,
    projectStartToHeightmap: null,
    startHeight: startPos.y | 0,
  });
}

// ---- vanilla generation point -----------------------------------------

/**
 * JigsawStructure.findGenerationPoint + JigsawPlacement.addPieces for one
 * structure at chunk (opts.chunkX, opts.chunkZ).
 *
 * opts: { seed (number|string|bigint), chunkX, chunkZ, rng? (already seeded
 *         WorldgenRandom with setLargeFeatureSeed), minY=-64, height=384,
 *         maxY?, firstFreeHeight(x,z,type) | heightAt(x,z,type) |
 *         terrainHeightAt(x,z), couldStructureExistInColumn(x,z,minY,maxY),
 *         maxDepth?, maxDistanceFromCenter?, keepJigsawBlocks?,
 *         liquidSettings?, maxPieces?, logger?, trace? }
 * Returns null when the id has no jigsaw structure definition, else a result
 * object (empty:true when vanilla would return Optional.empty()).
 */
export function generateJigsawStart(structureId, opts = {}) {
  if (!ensurePack()) throw new Error('jigsaw263: template pack not loaded');
  const sBare = bare(structureId);
  let def = null;
  try { def = getStructureDef(sBare); } catch { def = null; }
  if (!def || (def.type && bare(def.type) !== 'jigsaw')) return null;

  const cx = opts.chunkX | 0, cz = opts.chunkZ | 0;
  const seedBig = BigInt.asIntN(64, BigInt(opts.seed ?? 0));
  const minY = opts.minY ?? -64;
  const height = opts.height ?? 384;
  const maxYDim = opts.maxY ?? (minY + height - 1);
  const rng = opts.rng ? wrapRng(opts.rng) : new WorldgenRandom263(0);
  if (!opts.rng) rng.setLargeFeatureSeed(seedBig, cx, cz);

  const startHeight = sampleStartHeight(def.start_height, rng, minY, height);
  const startPos = { x: cx * 16, y: startHeight, z: cz * 16 };
  const aliasLookup = makeAliasLookup(def.pool_aliases ?? null, startPos, seedBig);
  // Vanilla: pools.getOptional(poolAliasLookup.lookup(startPool)).orElse(startPool)
  const rawStartPoolId = bare(def.start_pool ?? '');
  const aliasedPoolId = aliasLookup(rawStartPoolId);
  const startPool = normalizedPool(aliasedPoolId) || (aliasedPoolId !== rawStartPoolId ? normalizedPool(rawStartPoolId) : null);
  const startPoolId = startPool ? startPool.id : aliasedPoolId;
  const maxDepth = Math.max(0, Number.isInteger(opts.maxDepth) ? opts.maxDepth
    : (Number.isInteger(def.size) ? def.size : 0)) | 0;
  const maxDist = normalizeMaxDistance(
    opts.maxDistanceFromCenter !== undefined ? opts.maxDistanceFromCenter : def.max_distance_from_center,
    height,
  );
  const expansionHack = !!(def.use_expansion_hack ?? false);
  const rotation = rng.nextInt(4) & 3;
  const startJigsawName = def.start_jigsaw_name ? bare(def.start_jigsaw_name) : null;
  const projectStartToHeightmap = def.project_start_to_heightmap ? bare(def.project_start_to_heightmap) : null;

  if (!startPool || !startPool.expanded.length) {
    // getRandomTemplate returns EmptyPoolElement.INSTANCE without consuming RNG.
    return emptyResult({ poolId: startPoolId, structureId: sBare, startHeight }, maxDist, maxDepth, expansionHack, startPos, rotation, 'empty-start-pool');
  }
  const element = pickRandomTemplate(startPool, rng);
  if (!element || element.type === 'empty_pool_element') {
    return emptyResult({ poolId: startPoolId, structureId: sBare, startHeight }, maxDist, maxDepth, expansionHack, startPos, rotation, 'empty-start-pool');
  }

  const envRun = {
    rng,
    minY,
    height,
    maxY: maxYDim,
    firstFreeHeight: opts.firstFreeHeight,
    heightAt: opts.heightAt,
    terrainHeightAt: opts.terrainHeightAt,
    fallbackHeight: opts.fallbackHeight,
    couldStructureExistInColumn: opts.couldStructureExistInColumn,
    maxDepth,
    maxDistanceFromCenter: maxDist,
    useExpansionHack: expansionHack,
    keepJigsawBlocks: !!opts.keepJigsawBlocks,
    liquidSettings: String(bare(opts.liquidSettings ?? def.liquid_settings ?? 'apply_waterlogging')).toUpperCase(),
    dimensionPadding: opts.dimensionPadding ?? def.dimension_padding ?? 0,
    maxPieces: opts.maxPieces,
    terrainAdaptation: bare(def.terrain_adaptation ?? 'none'),
    logger: opts.logger,
    trace: opts.trace,
  };
  return runJigsaw(envRun, {
    mode: 'vanilla',
    element,
    poolId: startPoolId,
    startPos,
    rotation,
    structureId: sBare,
    startJigsawName,
    aliasLookup,
    projectStartToHeightmap,
    startHeight,
  });
}

/** Clear module caches (call after setTemplatePack() from a different pack). */
export function resetJigsawCaches() {
  connectorCache.clear();
  orientedCache.clear();
  templateSizeCache.clear();
  poolNormCache.clear();
  knownTemplateIds = null;
}

// Read-only helpers exposed for tests and diagnostics (no API stability
// promise; callers use the named exports above).
export const jigsawInternals = {
  SequencedPriorityQueue,
  canAttach,
  freeAllows,
  sampleStartHeight,
  normalizedPool,
  poolMaxSize,
  elementBBox,
  elementT0,
  elementSize,
  elementJigsaws,
  shuffleInPlace,
  missingTemplateBBox,
};

export default {
  assembleJigsaw, generateJigsawStart, pickStartTemplate, paintPiece,
  pieceWorldBlocks, startRecordFromPieces, resetJigsawCaches,
};
