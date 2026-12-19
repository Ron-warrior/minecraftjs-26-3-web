// jigsaw263.js — generic 26.3 jigsaw structure assembler over real NBT templates.
//
// Uses the template pack in template263.js (templates, template pools,
// processor lists, structure JSON). Builds a start piece from the structure's
// start pool, then expands connectors breadth-first: parent jigsaw block
// "name" selects a child connector whose "target" matches, the parent
// "pool" (after pool_aliases) picks the child element, and the child piece is
// placed one block in front of the parent jigsaw facing the opposite way.
//
// Pieces carry pre-processed blocks (processors run once at assembly time) so
// painting a piece into different chunks stays deterministic. Use
// paintPiece(piece, {world|emit, clip}) for chunk-clipped placement and
// startRecordFromPieces() for a vanilla-shaped structure start record.
//
// Approximations (documented in NOTES.md):
//  - terrain_matching children sit on env.terrainHeightAt(x,z)-1 (top solid
//    block), not the exact vanilla heightmap projection.
//  - list_pool_element places every component at the same origin/rotation,
//    like vanilla ListPoolElement.place.
//  - connector priorities (selection/placement) are ignored.
//  - location-dependent processor predicates (protected_blocks, location
//    predicates) see no world state at assembly time.
//  - start position is the template's world min corner; anchor helpers are
//    exported for callers.

import {
  resolveId,
  getTemplate,
  getPool,
  getStructureDef,
  listTemplateIds,
  transformPosition,
  transformedSize,
  orientStateFor,
  applyProcessors,
  parseBlockStateString,
  tryLoadDefaultPackNode,
  hasTemplatePack,
} from './template263.js';
import { blockForState, valueOfState263 } from '../../world/blocks263.js';

const NS = 'minecraft:';
const OPP = { north: 'south', south: 'north', east: 'west', west: 'east', up: 'down', down: 'up' };
const DIRS_CW = ['north', 'east', 'south', 'west'];
const STEP = {
  north: [0, 0, -1], south: [0, 0, 1], east: [1, 0, 0], west: [-1, 0, 0],
  up: [0, 1, 0], down: [0, -1, 0],
};
const ROT_NAMES = ['NONE', 'CLOCKWISE_90', 'CLOCKWISE_180', 'COUNTERCLOCKWISE_90'];
const DEFAULT_FALLBACK = 'empty';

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

function makeRng(env) {
  const r = env && env.rng;
  if (r && typeof r.nextFloat === 'function') {
    return {
      nextInt(n) {
        n = n | 0;
        if (n <= 1) return 0;
        if (typeof r.nextInt === 'function') return ((r.nextInt(n) % n) + n) % n;
        return Math.min(n - 1, Math.floor(r.nextFloat() * n));
      },
      nextFloat() { return r.nextFloat(); },
      nextBoolean() {
        if (typeof r.nextBoolean === 'function') return !!r.nextBoolean();
        return r.nextFloat() < 0.5;
      },
    };
  }
  // Deterministic LCG fallback (template263 uses the same idea).
  let s = ((env && env.seed !== undefined ? Number(env.seed) : 0x263263) >>> 0) || 1;
  const nextFloat = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  return {
    nextFloat,
    nextInt(n) { n = n | 0; return n <= 0 ? 0 : Math.floor(nextFloat() * n); },
    nextBoolean() { return nextFloat() < 0.5; },
  };
}

// ---- directions / geometry --------------------------------------------

export function transformDir(dir, rotation, mirror) {
  let d = String(dir || '').toLowerCase();
  if (mirror) {
    if (d === 'east') d = 'west';
    else if (d === 'west') d = 'east';
  }
  const steps = ((rotation | 0) % 4 + 4) % 4;
  const i = DIRS_CW.indexOf(d);
  if (i >= 0) d = DIRS_CW[(i + steps) % 4];
  return d;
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

function overlaps(a, b) {
  return a[0] <= b[3] && a[3] >= b[0]
    && a[1] <= b[4] && a[4] >= b[1]
    && a[2] <= b[5] && a[5] >= b[2];
}

function insideClip(clip, x, y, z) {
  return x >= clip[0] && y >= clip[1] && z >= clip[2]
    && x <= clip[3] && y <= clip[4] && z <= clip[5];
}

// ---- jigsaw connectors ------------------------------------------------

const connectorCache = new Map();
const MAX_CONNECTOR_CACHE = 512;
const templateSizeCache = new Map();

function templateSizeOf(templateId) {
  const id = bare(templateId);
  let s = templateSizeCache.get(id);
  if (s) return s;
  const t = getTemplate(id);
  s = t.size;
  if (templateSizeCache.size >= MAX_CONNECTOR_CACHE) templateSizeCache.delete(templateSizeCache.keys().next().value);
  templateSizeCache.set(id, s);
  return s;
}

function rawJigsawState(block) {
  let ori = '';
  try { ori = valueOfState263(block.state, 'orientation'); } catch { ori = ''; }
  if (!ori) { try { ori = valueOfState263(block.state, 'facing'); } catch { ori = ''; } }
  const face = String(ori || 'north').split('_')[0].toLowerCase();
  return face;
}

/** Raw (template-local) jigsaw connector list for a template id or object. */
export function rawConnectors(templateIdOrObj) {
  const id = typeof templateIdOrObj === 'string' ? bare(templateIdOrObj) : templateIdOrObj.id;
  let list = connectorCache.get(id);
  if (list) return list;
  const t = typeof templateIdOrObj === 'string' ? getTemplate(id) : templateIdOrObj;
  list = [];
  for (const b of t.blocks) {
    if (b.name !== 'jigsaw') continue;
    const nbt = b.nbt || {};
    const name = bare(nbt.name ?? '');
    const target = bare(nbt.target ?? '');
    const pool = bare(nbt.pool ?? '');
    list.push({
      x: b.x | 0, y: b.y | 0, z: b.z | 0,
      face: rawJigsawState(b),
      orientation: (() => { try { return valueOfState263(b.state, 'orientation'); } catch { return ''; } })(),
      name, target, pool,
      finalState: nbt.final_state ?? nbt.FinalState ?? '',
      joint: nbt.joint || 'aligned',
      placementPriority: Number(nbt.placement_priority ?? 0) | 0,
      selectionPriority: Number(nbt.selection_priority ?? 0) | 0,
    });
  }
  if (connectorCache.size >= MAX_CONNECTOR_CACHE) connectorCache.delete(connectorCache.keys().next().value);
  connectorCache.set(id, list);
  return list;
}

/**
 * Connectors of a template oriented with rotation/mirror, relative to the
 * piece's min corner (add the piece origin to get world positions).
 */
export function orientedConnectors(templateIdOrObj, rotation = 0, mirror = false) {
  const t = typeof templateIdOrObj === 'string' ? getTemplate(bare(templateIdOrObj)) : templateIdOrObj;
  const size = t.size;
  const r = ((rotation | 0) % 4 + 4) % 4;
  const m = !!mirror;
  const out = [];
  for (const c of rawConnectors(t)) {
    const [x, y, z] = transformPosition(c.x, c.y, c.z, size, r, m);
    out.push({
      ...c,
      localPos: [x, y, z],
      localFace: transformDir(c.face, r, m),
    });
  }
  return out;
}

/** World position of the named jigsaw block (for start_jigsaw_name anchors). */
export function findJigsawOffset(templateIdOrObj, name, rotation = 0, mirror = false) {
  const want = bare(name);
  if (!want) return [0, 0, 0];
  for (const c of orientedConnectors(templateIdOrObj, rotation, mirror)) {
    if (c.name === want || c.target === want) return c.localPos.slice();
  }
  return [0, 0, 0];
}

// ---- pools / elements -------------------------------------------------

function normalizeElement(el) {
  if (!el || typeof el !== 'object') return { type: 'empty_pool_element' };
  const rawType = el.element_type ?? el.type ?? 'minecraft:empty_pool_element';
  const type = bare(rawType);
  const projection = bare(el.projection ?? 'rigid') === 'terrain_matching' ? 'terrain_matching' : 'rigid';
  const out = {
    type,
    projection,
    processors: el.processors ?? null,
  };
  if (el.location !== undefined) out.location = bare(el.location);
  if (el.feature !== undefined) out.feature = bare(typeof el.feature === 'string' ? el.feature : (el.feature?.id ?? el.feature?.feature ?? ''));
  if (Array.isArray(el.elements)) out.elements = el.elements.map(normalizeElement);
  return out;
}

const poolNormCache = new Map();
function normalizedPool(poolId) {
  const id = bare(poolId);
  if (poolNormCache.has(id)) return poolNormCache.get(id);
  const j = getPool(id);
  let norm = null;
  if (j && Array.isArray(j.elements)) {
    const elements = [];
    let total = 0;
    for (const e of j.elements) {
      const w = Number(e?.weight ?? 1) | 0;
      if (w <= 0) continue;
      elements.push({ weight: w, element: normalizeElement(e?.element) });
      total += w;
    }
    norm = { elements, total, fallback: bare(j.fallback ?? DEFAULT_FALLBACK) || DEFAULT_FALLBACK };
  }
  if (poolNormCache.size >= 512) poolNormCache.delete(poolNormCache.keys().next().value);
  poolNormCache.set(id, norm);
  return norm;
}

function weightedPick(items, rng) {
  if (!items || !items.length) return null;
  let total = 0;
  for (const it of items) total += Math.max(0, Number(it.weight ?? 1));
  if (total <= 0) return items[Math.floor(rng.nextFloat() * items.length) % items.length];
  let r = rng.nextInt(total);
  for (const it of items) {
    r -= Math.max(0, Number(it.weight ?? 1));
    if (r < 0) return it;
  }
  return items[items.length - 1];
}

function pickWeightedElement(pool, rng) {
  if (!pool || !pool.elements.length) return null;
  return weightedPick(pool.elements, rng)?.element ?? null;
}

// ---- pool aliases -----------------------------------------------------

function buildAliasState(rawAliases) {
  const rules = { groups: [], random: [], direct: [] };
  if (!Array.isArray(rawAliases)) return rules;
  for (const a of rawAliases) {
    if (!a) continue;
    const type = bare(a.type ?? '');
    if (type === 'random_group') {
      const groups = [];
      for (const g of a.groups || []) {
        const data = [];
        for (const d of g.data || []) {
          if (bare(d.type ?? '') === 'direct') data.push({ alias: bare(d.alias), target: bare(d.target) });
        }
        if (data.length) groups.push({ weight: Math.max(1, Number(g.weight ?? 1)), data });
      }
      if (groups.length) rules.groups.push({ groups, chosen: null });
    } else if (type === 'random') {
      const targets = [];
      for (const t of a.targets || []) targets.push({ weight: Math.max(1, Number(t.weight ?? 1)), data: bare(t.data) });
      if (targets.length) rules.random.push({ alias: bare(a.alias), targets, chosen: null });
    } else if (type === 'direct') {
      rules.direct.push({ alias: bare(a.alias), target: bare(a.target) });
    }
  }
  return rules;
}

function resolveAlias(poolId, aliasState, rng) {
  let cur = bare(poolId);
  if (!aliasState || (!aliasState.groups.length && !aliasState.random.length && !aliasState.direct.length)) return cur;
  const seen = new Set();
  for (let depth = 0; depth < 8 && cur; depth++) {
    if (seen.has(cur)) break;
    seen.add(cur);
    let hit = null;
    for (const gg of aliasState.groups) {
      if (!gg.groups.some((g) => g.data.some((d) => d.alias === cur))) continue;
      if (!gg.chosen) gg.chosen = weightedPick(gg.groups, rng);
      const d = gg.chosen?.data.find((x) => x.alias === cur);
      if (d) { hit = d.target; break; }
    }
    if (hit == null) {
      for (const rr of aliasState.random) {
        if (rr.alias !== cur) continue;
        if (rr.chosen == null) rr.chosen = weightedPick(rr.targets, rng)?.data ?? null;
        hit = rr.chosen;
        break;
      }
    }
    if (hit == null) {
      for (const rd of aliasState.direct) {
        if (rd.alias === cur) { hit = rd.target; break; }
      }
    }
    if (hit == null || hit === cur) break;
    cur = hit;
  }
  return cur;
}

// ---- template existence & processors -----------------------------------

let knownTemplateIds = null;
function templateExists(templateId) {
  const id = bare(templateId);
  if (!id) return false;
  if (!knownTemplateIds || knownTemplateIds.size < 100) {
    knownTemplateIds = new Set(ensurePack() ? listTemplateIds() : []);
  }
  return knownTemplateIds.has(id);
}

function processComponents(components, env) {
  // components: [{templateId, processors}]
  const out = [];
  for (const c of components) {
    const t = getTemplate(c.templateId);
    let blocks;
    try {
      blocks = applyProcessors(t.blocks, c.processors ?? null, { rng: env.rng });
    } catch {
      blocks = t.blocks.map((b) => ({ ...b }));
    }
    out.push({ templateId: c.templateId, size: t.size, blocks, processors: c.processors ?? null });
  }
  return out;
}

// ---- piece painting ----------------------------------------------------

/**
 * Paint a piece (with its pre-processed blocks) into a world or emit callback.
 * opts: {world|emit, clip:[minX,minY,minZ,maxX,maxY,maxZ], placeAir=false,
 *        keepJigsawBlocks=false}
 * Returns the number of blocks emitted. Jigsaw blocks are replaced by their
 * (rotated) final_state; final_state structure_void/air is skipped like
 * vanilla StructureTemplate (structure_void/air in a template are not placed).
 */
export function paintPiece(piece, opts = {}) {
  if (!piece || !piece.blocks || !piece.blocks.length) return 0;
  const size = piece.size || transformedSize([1, 1, 1], 0);
  const origin = piece.position;
  const rotation = piece.rotation | 0;
  const mirror = !!piece.mirror;
  const clip = opts.clip
    ? (Array.isArray(opts.clip) ? opts.clip
      : [opts.clip.minX, opts.clip.minY, opts.clip.minZ, opts.clip.maxX, opts.clip.maxY, opts.clip.maxZ])
    : null;
  const world = opts.world || null;
  const emit = typeof opts.emit === 'function'
    ? opts.emit
    : world && typeof world.setState === 'function'
      ? (x, y, z, state) => world.setState(x, y, z, state)
      : null;
  if (!emit) throw new Error('paintPiece: no world.setState or emit');
  const keepJigsaw = !!(opts.keepJigsawBlocks ?? piece.keepJigsawBlocks);
  const placeAir = !!opts.placeAir;
  let count = 0;
  for (const b of piece.blocks) {
    let state = b.state;
    let name = b.name;
    let nbt = b.nbt;
    if (name === 'jigsaw') {
      if (!keepJigsaw) {
        const fs = nbt && (nbt.final_state ?? nbt.FinalState);
        if (!fs) continue;
        let parsed;
        try { parsed = parseBlockStateString(fs); } catch { continue; }
        const fb = blockForState(parsed);
        if (!fb) continue;
        state = parsed;
        name = fb.name;
        nbt = undefined;
      }
    }
    if (name === 'structure_block' || name === 'structure_void') continue;
    const isAir = name === 'air' || name === 'cave_air' || name === 'void_air';
    if (isAir && !placeAir && !b._processedAir) continue;
    const [lx, ly, lz] = transformPosition(b.x, b.y, b.z, size, rotation, mirror);
    const wx = origin.x + lx, wy = origin.y + ly, wz = origin.z + lz;
    if (clip && !insideClip(clip, wx, wy, wz)) continue;
    const outState = (keepJigsaw && name === 'jigsaw') ? state : orientStateFor(state, rotation, mirror);
    emit(wx, wy, wz, outState, { name, nbt, piece, template: piece.templateId, lx: b.x, ly: b.y, lz: b.z });
    count++;
  }
  return count;
}

/** All piece blocks as world-space [x,y,z,state] (tests/validation). */
export function pieceWorldBlocks(piece, opts = {}) {
  const out = [];
  paintPiece(piece, {
    clip: opts.clip,
    placeAir: opts.placeAir,
    keepJigsawBlocks: opts.keepJigsawBlocks,
    emit: (x, y, z, state) => out.push([x, y, z, state]),
  });
  return out;
}

/** Bounding box of a placed template piece. */
export function pieceBoundingBox(piece) {
  return bboxOf(piece.size || [1, 1, 1], piece.rotation | 0, piece.position);
}

// ---- start records -----------------------------------------------------

export function startRecordFromPieces(structureId, cx, cz, pieces, opts = {}) {
  const bb = opts.boundingBox || encapsulate((pieces || []).map((p) => p.boundingBox)) || [cx * 16 + 8, 0, cz * 16 + 8, cx * 16 + 8, 0, cz * 16 + 8];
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

// ---- start selection ---------------------------------------------------

function elementComponents(el, inheritedProcessors = null) {
  if (!el) return [];
  const type = el.type;
  if (type === 'single_pool_element' || type === 'legacy_single_pool_element') {
    if (!el.location) return [];
    return [{
      templateId: el.location,
      processors: el.processors ?? inheritedProcessors ?? null,
      projection: el.projection || 'rigid',
      elementType: type,
    }];
  }
  if (type === 'list_pool_element') {
    const out = [];
    for (const sub of el.elements || []) out.push(...elementComponents(sub, inheritedProcessors));
    return out;
  }
  return [];
}

/**
 * Choose the weighted start pool element for a pool or structure id.
 * Returns {templateId, components, processors, projection, element, elementType,
 * pool, structureDef} or null. Only template elements are considered; empty and
 * feature elements cannot start a jigsaw structure.
 */
export function pickStartTemplate(poolOrStructure, rng, opts = {}) {
  if (!ensurePack()) return null;
  const r = makeRng(rng && typeof rng.nextInt === 'function' ? { rng } : (rng || opts));
  const key = bare(poolOrStructure);
  let def = null;
  try { def = getStructureDef(key); } catch { def = null; }
  const poolId = opts.pool ? bare(opts.pool) : (def && def.start_pool ? bare(def.start_pool) : key);
  let pool = normalizedPool(poolId);
  if (!pool || !pool.elements.length) return null;
  const aliasState = buildAliasState(opts.poolAliases ?? def?.pool_aliases ?? null);
  const resolvedPoolId = resolveAlias(poolId, aliasState, r);
  if (resolvedPoolId !== poolId) pool = normalizedPool(resolvedPoolId) || pool;
  const valid = [];
  for (const it of pool.elements) {
    const comps = elementComponents(it.element);
    if (!comps.length) continue;
    if (comps.some((c) => !templateExists(c.templateId))) continue;
    valid.push({ weight: it.weight, element: it.element, comps });
  }
  if (!valid.length) return null;
  const pick = weightedPick(valid, r);
  const el = pick.element;
  const comps = pick.comps;
  return {
    templateId: comps[0].templateId,
    components: comps,
    processors: comps[0].processors ?? null,
    projection: comps[0].projection || el.projection || 'rigid',
    element: el,
    elementType: el.type,
    pool: resolvedPoolId,
    structureDef: def,
  };
}

// ---- assembler ---------------------------------------------------------

function buildPiece({ templateId, size, position, rotation, mirror, projection, processors, elementType, pool, sourcePool, depth }) {
  const piece = {
    templateId: bare(templateId),
    size: size || templateSizeOf(templateId),
    position: { x: position.x | 0, y: position.y | 0, z: position.z | 0 },
    rotation: ((rotation | 0) % 4 + 4) % 4,
    mirror: !!mirror,
    projection: projection || 'rigid',
    processors: processors ?? null,
    elementType: elementType || 'single_pool_element',
    pool: pool || null,
    sourcePool: sourcePool || null,
    depth: depth | 0,
    blocks: [],
    boundingBox: null,
    nonSolid: false,
  };
  piece.boundingBox = bboxOf(piece.size, piece.rotation, piece.position);
  return piece;
}

/**
 * Assemble a jigsaw structure from real templates.
 * See the module header and caller docs for startSpec/env fields.
 */
export function assembleJigsaw(startSpec = {}, envIn = {}) {
  if (!ensurePack()) throw new Error('jigsaw263: template pack not loaded');
  const env = {
    ...envIn,
    rng: makeRng(envIn),
  };
  const rng = env.rng;

  let def = null;
  const structureBare = bare(startSpec.structureId ?? '');
  if (structureBare) {
    try { def = getStructureDef(structureBare); } catch { def = null; }
    if (def && def.type && bare(def.type) !== 'jigsaw') def = null;
  }
  const poolId = bare(startSpec.pool || def?.start_pool || '');
  if (!poolId) throw new Error('jigsaw263: no start pool for ' + (startSpec.structureId || 'start'));
  const aliasState = buildAliasState(startSpec.poolAliases ?? def?.pool_aliases ?? null);
  const maxDepth = Number.isInteger(startSpec.maxDepth) ? startSpec.maxDepth : (Number.isInteger(def?.size) ? def.size : 10);
  const maxDistance = Number.isInteger(startSpec.maxDistanceFromCenter) ? startSpec.maxDistanceFromCenter
    : (Number.isInteger(def?.max_distance_from_center) ? def.max_distance_from_center : 80);
  const maxPieces = Math.max(1, Number(env.maxPieces ?? startSpec.maxPieces ?? 512) | 0);
  const minY = env.minY ?? -64;
  const maxY = env.maxY ?? 319;
  const keepJigsawBlocks = !!startSpec.keepJigsawBlocks;
  const startName = bare(startSpec.startName ?? def?.start_jigsaw_name ?? '');
  const expansionHack = startSpec.useExpansionHack ?? def?.use_expansion_hack ?? false;

  // ---- start element ---------------------------------------------------
  let startComps;
  let startProcessors = startSpec.processors;
  let startProjection = startSpec.startProjection ?? null;
  let startElementType = 'single_pool_element';
  if (startSpec.templateId) {
    if (!templateExists(startSpec.templateId)) {
      throw new Error('jigsaw263: missing start template ' + startSpec.templateId);
    }
    startComps = [{
      templateId: bare(startSpec.templateId),
      processors: startSpec.processors ?? null,
      projection: startProjection || 'rigid',
    }];
  } else {
    const pool = normalizedPool(poolId);
    const resolved = resolveAlias(poolId, aliasState, rng);
    const resolvedPool = resolved !== poolId ? normalizedPool(resolved) : pool;
    const usePool = resolvedPool || pool;
    if (!usePool || !usePool.elements.length) throw new Error('jigsaw263: empty start pool ' + poolId);
    // Weighted pick among valid template elements (retry a few times when an
    // empty/feature/missing element wins the weighted roll).
    let chosen = null;
    for (let attempt = 0; attempt < 12 && !chosen; attempt++) {
      const el = pickWeightedElement(usePool, rng);
      if (!el) break;
      const comps = elementComponents(el);
      if (!comps.length || comps.some((c) => !templateExists(c.templateId))) continue;
      chosen = { el, comps };
    }
    if (!chosen) throw new Error('jigsaw263: start pool has no usable template: ' + poolId);
    startComps = chosen.comps;
    startElementType = chosen.el.type;
    if (startSpec.processors === undefined) startProcessors = chosen.comps[0].processors ?? null;
    if (startProjection == null) {
      startProjection = def?.project_start_to_heightmap
        ? 'terrain_matching'
        : (chosen.comps[0].projection || chosen.el.projection || 'rigid');
    }
  }

  const startRotation = startSpec.rotation !== undefined && startSpec.rotation !== null
    ? (((startSpec.rotation | 0) % 4 + 4) % 4)
    : rng.nextInt(4);
  const startMirror = !!startSpec.mirror;
  const startPos = startSpec.position || { x: 0, y: 64, z: 0 };
  const startPosition = { x: startPos.x | 0, y: startPos.y | 0, z: startPos.z | 0 };

  const pieces = [];
  const occupied = []; // bounding boxes participating in collision checks
  const missingTemplates = new Set();
  const queue = [];

  function addProcessedBlocks(piece) {
    if (!piece.templateId) return;
    try {
      const t = getTemplate(piece.templateId);
      piece.blocks = applyProcessors(t.blocks, piece.processors ?? null, { rng });
      piece.size = t.size;
      piece.boundingBox = bboxOf(piece.size, piece.rotation, piece.position);
    } catch (e) {
      piece.blocks = [];
      if (env.logger && env.logger.warn) env.logger.warn('jigsaw263: ' + e.message);
    }
    if (keepJigsawBlocks) piece.keepJigsawBlocks = true;
  }

  function queueConnectors(piece) {
    if (!piece.templateId) return;
    for (const c of orientedConnectors(piece.templateId, piece.rotation, piece.mirror)) {
      if (startName && c.name === startName && (!c.pool || c.pool === 'empty')) continue;
      queue.push({ piece, conn: c });
    }
  }

  // Start components (list_pool_element expands into several templates at the
  // same origin/rotation).
  const startPieces = [];
  for (const c of startComps) {
    const p = buildPiece({
      templateId: c.templateId,
      position: startPosition,
      rotation: startRotation,
      mirror: startMirror,
      projection: startProjection || c.projection || 'rigid',
      processors: startProcessors !== undefined ? startProcessors : (c.processors ?? null),
      elementType: startElementType,
      pool: poolId,
      sourcePool: poolId,
      depth: 0,
    });
    addProcessedBlocks(p);
    p.boundingBox = bboxOf(p.size, p.rotation, p.position);
    startPieces.push(p);
  }
  for (const p of startPieces) {
    pieces.push(p);
    occupied.push({ bb: p.boundingBox, piece: p });
  }
  const startBoundingBox = encapsulate(occupied);
  const centerX = Math.floor((startBoundingBox[0] + startBoundingBox[3]) / 2);
  const centerZ = Math.floor((startBoundingBox[2] + startBoundingBox[5]) / 2);
  for (const p of startPieces) queueConnectors(p);

  // ---- attachment helpers ----------------------------------------------
  function inRange(bb) {
    if (bb[0] < centerX - maxDistance || bb[3] > centerX + maxDistance) return false;
    if (bb[2] < centerZ - maxDistance || bb[5] > centerZ + maxDistance) return false;
    return true;
  }

  function inWorldY(bb) {
    return bb[1] >= minY && bb[4] <= maxY;
  }

  // Attached pieces may nest inside their parent piece (trial-chamber vaults,
  // spawners and dispensers sit in cavities of the piece they attach to), so
  // the collision test ignores the parent piece's own box like vanilla.
  function collides(bb, parentPiece) {
    let ignore = null;
    let groups = null;
    if (parentPiece) {
      ignore = new Set();
      groups = new Set();
      for (let p = parentPiece; p; p = p.parent || null) {
        ignore.add(p);
        if (p.group) groups.add(p.group);
      }
    }
    for (let i = 0; i < occupied.length; i++) {
      const ent = occupied[i];
      if (ignore && ignore.has(ent.piece)) continue;
      if (groups && ent.piece.group && groups.has(ent.piece.group)) continue;
      if (overlaps(bb, ent.bb)) return true;
    }
    return false;
  }

  function terrainShift(bb, origin, projection) {
    if (projection !== 'terrain_matching' || typeof env.terrainHeightAt !== 'function') return { origin, bb };
    const cx = Math.floor((bb[0] + bb[3]) / 2);
    const cz = Math.floor((bb[2] + bb[5]) / 2);
    let ty;
    try { ty = env.terrainHeightAt(cx, cz); } catch { ty = null; }
    if (!Number.isFinite(ty)) return { origin, bb };
    const dy = Math.floor(ty) - 1 - bb[1];
    if (!dy) return { origin, bb };
    const no = { x: origin.x, y: origin.y + dy, z: origin.z };
    const nbb = [bb[0], bb[1] + dy, bb[2], bb[3], bb[4] + dy, bb[5]];
    return { origin: no, bb: nbb };
  }

  function makeCandidate(comps, projection, rotation, origin, parentPiece) {
    // Components share the same origin and rotation (list elements).
    const boxes = [];
    for (const c of comps) {
      let size;
      try { size = templateSizeOf(c.templateId); } catch { return null; }
      boxes.push(bboxOf(size, rotation, origin));
    }
    let bb = encapsulate(boxes);
    let pos = origin;
    if (projection === 'terrain_matching') {
      const shifted = terrainShift(bb, pos, projection);
      pos = shifted.origin;
      bb = shifted.bb;
    }
    if (!inWorldY(bb) || !inRange(bb) || collides(bb, parentPiece)) return null;
    return { pos, bb };
  }

  const trace = typeof env.trace === 'function' ? env.trace : null;
  function tryElementForConnector(parentPiece, parentConn, parentWorld, parentWorldFace, el, depth, poolIdNow) {
    if (!el) return false;
    const childDepth = depth + 1;
    if (childDepth > maxDepth) return false;
    // feature_pool_element: place a feature at the connector front cell.
    if (el.type === 'feature_pool_element') {
      const attach = [parentWorld[0] + STEP[parentWorldFace][0], parentWorld[1] + STEP[parentWorldFace][1], parentWorld[2] + STEP[parentWorldFace][2]];
      if (!inRange([attach[0], attach[1], attach[2], attach[0], attach[1], attach[2]])) return false;
      if (!inWorldY([attach[0], attach[1], attach[2], attach[0], attach[1], attach[2]])) return false;
      if (env.maxFeatures !== undefined && pieces.filter((p) => p.feature).length >= env.maxFeatures) return true;
      const pseudo = {
        templateId: null, feature: el.feature || null, size: null,
        position: { x: attach[0], y: attach[1], z: attach[2] },
        rotation: 0, mirror: false, projection: el.projection || 'rigid',
        processors: el.processors ?? null, elementType: el.type, pool: poolIdNow,
        depth: childDepth, blocks: [], boundingBox: [attach[0], attach[1], attach[2], attach[0], attach[1], attach[2]],
        nonSolid: true,
      };
      Object.defineProperty(pseudo, 'parent', { value: parentPiece, writable: true, enumerable: false });
      pieces.push(pseudo);
      if (typeof env.placeFeature === 'function' && pseudo.feature) {
        try { env.placeFeature(pseudo.feature, attach[0], attach[1], attach[2], pseudo); } catch { /* optional */ }
      }
      return true;
    }
    if (el.type === 'empty_pool_element') return false;
    const comps = elementComponents(el);
    if (!comps.length) return false;
    for (const c of comps) {
      if (missingTemplates.has(c.templateId) || !templateExists(c.templateId)) {
        missingTemplates.add(c.templateId);
        return false;
      }
    }
    const projection = el.projection === 'terrain_matching' ? 'terrain_matching' : (comps[0].projection || 'rigid');
    // Candidate connectors across components whose name == the parent
    // connector's target (vanilla jigsaw matching: the parent target names the
    // child connector that must receive it).
    const parentTarget = parentConn.target;
    if (!parentTarget || parentTarget === 'empty') return false;
    const wantFace = OPP[parentWorldFace];
    const conns = [];
    for (let ci = 0; ci < comps.length; ci++) {
      let size;
      try { size = templateSizeOf(comps[ci].templateId); } catch { return false; }
      for (const rc of rawConnectors(comps[ci].templateId)) {
        if (rc.name !== parentTarget) continue;
        // Deduplicate by component+coords+face later; collect rotation options.
        conns.push({ ci, rc, size });
      }
    }
    if (!conns.length) return false;
    // Shuffle candidate connectors deterministically (Fisher-Yates).
    for (let i = conns.length - 1; i > 0; i--) {
      const j = rng.nextInt(i + 1);
      const t = conns[i]; conns[i] = conns[j]; conns[j] = t;
    }
    const attach = [
      parentWorld[0] + STEP[parentWorldFace][0],
      parentWorld[1] + STEP[parentWorldFace][1],
      parentWorld[2] + STEP[parentWorldFace][2],
    ];
    for (const cand of conns) {
      const { rc, size } = cand;
      const rotations = [];
      for (let r = 0; r < 4; r++) {
        if (transformDir(rc.face, r, false) === wantFace) rotations.push(r);
      }
      if (!rotations.length) continue;
      // Vertical connectors have 4 equivalent rotations; roll randomly for
      // rollable joints, else use the first.
      let rot;
      if (rotations.length > 1) {
        rot = (String(rc.joint) === 'rollable' || rc.face === 'up' || rc.face === 'down')
          ? rotations[rng.nextInt(rotations.length)] : rotations[0];
      } else {
        rot = rotations[0];
      }
      const [tlx, tly, tlz] = transformPosition(rc.x, rc.y, rc.z, size, rot, false);
      const origin = { x: attach[0] - tlx, y: attach[1] - tly, z: attach[2] - tlz };
      const made = makeCandidate(comps, projection, rot, origin, parentPiece);
      if (!made) continue;
      // Accept: create real pieces for each component.
      const newPieces = [];
      const listGroup = comps.length > 1 ? {} : null;
      for (const c of comps) {
        const p = buildPiece({
          templateId: c.templateId,
          position: made.pos,
          rotation: rot,
          mirror: false,
          projection,
          processors: c.processors ?? el.processors ?? null,
          elementType: c.elementType || el.type,
          pool: poolIdNow,
          sourcePool: poolIdNow,
          depth: childDepth,
        });
        Object.defineProperty(p, 'parent', { value: parentPiece, writable: true, enumerable: false });
        if (listGroup) Object.defineProperty(p, 'group', { value: listGroup, writable: true, enumerable: false });
        addProcessedBlocks(p);
        p.boundingBox = bboxOf(p.size, p.rotation, p.position);
        newPieces.push(p);
      }
      // Recompute union box after processors (size is unchanged, but keep exact).
      const unionBox = encapsulate(newPieces.map((p) => p.boundingBox));
      if (collides(unionBox, parentPiece)) continue;
      for (const p of newPieces) {
        pieces.push(p);
        occupied.push({ bb: p.boundingBox, piece: p });
        queueConnectors(p);
        if (trace) trace('attach', { parent: parentPiece.templateId, conn: parentConn.name + '->' + parentConn.target, pool: poolIdNow, piece: p.templateId, pos: p.position, rot: p.rotation, depth: p.depth });
      }
      return true;
    }
    return false;
  }

  function attachConnector(item) {
    const { piece, conn } = item;
    if ((piece.depth | 0) >= maxDepth) return;
    if (pieces.length >= maxPieces) return;
    const size = piece.size;
    const [cx, cy, cz] = conn.localPos;
    const parentWorld = [piece.position.x + cx, piece.position.y + cy, piece.position.z + cz];
    const parentWorldFace = conn.localFace;
    if (!conn.pool || conn.pool === 'empty' || conn.pool === 'minecraft:empty') {
      if (trace) trace('skip-pool', { piece: piece.templateId, conn: conn.name + '->' + conn.target, pool: conn.pool, depth: piece.depth });
      return;
    }
    const rawPool = resolveAlias(conn.pool, aliasState, rng);
    if (!rawPool || rawPool === 'empty') {
      if (trace) trace('skip-alias', { piece: piece.templateId, conn: conn.name + '->' + conn.target, pool: conn.pool, depth: piece.depth });
      return;
    }

    const mainAttempts = Math.max(1, Number(env.attemptsPerConnector ?? 12) | 0);
    const fallbackAttempts = Math.max(1, Number(env.fallbackAttempts ?? 4) | 0);
    const seenPools = new Set();
    const tryPool = (pid, attempts) => {
      pid = bare(pid);
      if (!pid || pid === 'empty' || seenPools.has(pid)) return false;
      seenPools.add(pid);
      const norm = normalizedPool(pid);
      if (!norm || !norm.elements.length) return false;
      const tried = new Set();
      for (let a = 0; a < attempts; a++) {
        if (pieces.length >= maxPieces) return true;
        let el = null;
        for (let roll = 0; roll < attempts * 4 + 4; roll++) {
          const cand = pickWeightedElement(norm, rng);
          if (!cand) break;
          if (tried.has(cand)) continue;
          el = cand;
          break;
        }
        if (!el) break;
        tried.add(el);
        if (el.type === 'empty_pool_element') continue;
        if (tryElementForConnector(piece, conn, parentWorld, parentWorldFace, el, piece.depth | 0, pid)) return true;
      }
      if (norm.fallback && norm.fallback !== pid && norm.fallback !== 'empty' && !seenPools.has(norm.fallback)) {
        const fb = normalizedPool(norm.fallback);
        if (fb && fb.elements.length) {
          seenPools.add(norm.fallback);
          const triedFb = new Set();
          for (let a = 0; a < fallbackAttempts; a++) {
            if (pieces.length >= maxPieces) return true;
            let el = null;
            for (let roll = 0; roll < fallbackAttempts * 4 + 4; roll++) {
              const cand = pickWeightedElement(fb, rng);
              if (!cand) break;
              if (triedFb.has(cand)) continue;
              el = cand;
              break;
            }
            if (!el) break;
            triedFb.add(el);
            if (el.type === 'empty_pool_element') continue;
            if (tryElementForConnector(piece, conn, parentWorld, parentWorldFace, el, piece.depth | 0, norm.fallback)) return true;
          }
        }
      }
      return false;
    };

    tryPool(rawPool, mainAttempts);
  }

  // ---- breadth-first expansion -----------------------------------------
  for (let qi = 0; qi < queue.length; qi++) {
    if (pieces.length >= maxPieces) break;
    attachConnector(queue[qi]);
  }

  // Encapsulated bounding box is recomputed from final piece boxes.
  const boundingBox = encapsulate(pieces.map((p) => p.boundingBox).filter(Boolean));
  const startPiece = startPieces[0] || null;
  return {
    pieces,
    boundingBox,
    startPiece,
    startPool: poolId,
    startTemplateId: startPiece ? startPiece.templateId : null,
    structureId: startSpec.structureId || null,
    maxDepth,
    maxDistanceFromCenter: maxDistance,
    useExpansionHack: expansionHack,
    startBoundingBox,
  };
}

/** Clear module caches (call after setTemplatePack() from a different pack). */
export function resetJigsawCaches() {
  connectorCache.clear();
  templateSizeCache.clear();
  poolNormCache.clear();
  knownTemplateIds = null;
}

export default { assembleJigsaw, pickStartTemplate, paintPiece, startRecordFromPieces, resetJigsawCaches };
