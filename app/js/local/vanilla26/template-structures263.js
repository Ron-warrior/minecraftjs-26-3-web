// template-structures263.js — real 26.3 NBT templates for the single-template
// (non-jigsaw) structure families: shipwreck, ocean ruin, ruined portal,
// igloo, nether fossil, end city and woodland mansion.
//
// Each assembler consumes an existing procedural start record (for placement
// position / base height) and returns a list of template pieces that the
// generator paints with template263.placeTemplate().  No procedural geometry
// is produced here.  All choices are deterministic from the supplied RNG.

import {
  hasTemplatePack, tryLoadDefaultPackNode, listTemplateIds, getTemplate,
  resolveId, transformedSize, placeTemplate, transformPosition,
} from './template263.js';

const NS = 'minecraft:';

export const TEMPLATE_PIECE_TYPES = [
  'minecraft:shipwreck',
  'minecraft:shipwreck_beached',
  'minecraft:ocean_ruin_cold',
  'minecraft:ocean_ruin_warm',
  'minecraft:ruined_portal',
  'minecraft:ruined_portal_desert',
  'minecraft:ruined_portal_jungle',
  'minecraft:ruined_portal_mountain',
  'minecraft:ruined_portal_nether',
  'minecraft:ruined_portal_ocean',
  'minecraft:ruined_portal_swamp',
  'minecraft:igloo',
  'minecraft:nether_fossil',
  'minecraft:end_city',
  'minecraft:mansion',
  'minecraft:woodland_mansion',
];

const PIECE_TYPE_SET = new Set(TEMPLATE_PIECE_TYPES);

export function isTemplatePieceType(id) {
  return PIECE_TYPE_SET.has(NS + resolveId(id));
}

// ---- deterministic helpers ---------------------------------------------

class LocalRng {
  constructor(seed) {
    this.s = (Number(seed) >>> 0) || 0x263263;
  }
  nextFloat() {
    this.s = (Math.imul(this.s, 1664525) + 1013904223) >>> 0;
    return this.s / 4294967296;
  }
  nextInt(n) {
    n = n | 0;
    if (n <= 1) return 0;
    return Math.floor(this.nextFloat() * n);
  }
  nextBoolean() { return this.nextFloat() < 0.5; }
}

function makeRng(env, start) {
  if (env && env.rng && typeof env.rng.nextInt === 'function') return env.rng;
  const seed = (env && env.seed) ?? ((start.chunkX ?? start.ChunkX ?? 0) * 341873128712
    + (start.chunkZ ?? start.ChunkZ ?? 0) * 132897987541 + 263);
  return new LocalRng(Number(seed) ^ 0x9e3779b9);
}
function rInt(rng, n) { return n > 1 ? rng.nextInt(n) : 0; }
function rFloat(rng) { return typeof rng.nextFloat === 'function' ? rng.nextFloat() : rng.nextDouble(); }
function rBool(rng) {
  if (typeof rng.nextBoolean === 'function') return rng.nextBoolean();
  return rFloat(rng) < 0.5;
}
function pick(rng, arr) { return arr[rInt(rng, arr.length)]; }
function shuffle(rng, arr) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = rInt(rng, i + 1);
    const t = out[i]; out[i] = out[j]; out[j] = t;
  }
  return out;
}

function ensurePack() {
  if (hasTemplatePack()) return true;
  try { return tryLoadDefaultPackNode(); } catch { return false; }
}

function normalizeStart(start, env) {
  start = start || {};
  const rawId = start.structure || start.id || (env && env.structureId) || '';
  const id = resolveId(rawId);
  const cx = (start.chunkX ?? start.ChunkX ?? 0) | 0;
  const cz = (start.chunkZ ?? start.ChunkZ ?? 0) | 0;
  let bb = start.BB || start.boundingBox || null;
  if (bb && !Array.isArray(bb)) {
    bb = [bb.minX | 0, bb.minY | 0, bb.minZ | 0, bb.maxX | 0, bb.maxY | 0, bb.maxZ | 0];
  }
  const baseY = bb ? (bb[1] | 0) : ((env && env.baseY) ?? 64) | 0;
  return { id, fullId: NS + id, cx, cz, bb, baseY };
}

function anchorCenter(info) {
  const bb = info.bb;
  if (bb && bb[3] > bb[0] && bb[5] > bb[2]) {
    return {
      x: Math.floor((bb[0] + bb[3]) / 2),
      z: Math.floor((bb[2] + bb[5]) / 2),
    };
  }
  return { x: info.cx * 16 + 8, z: info.cz * 16 + 8 };
}

// ---- pieces -------------------------------------------------------------

export function piecesBoundingBox(pieces) {
  if (!pieces || !pieces.length) return null;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity;
  let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const p of pieces) {
    const b = p.boundingBox;
    if (!b) continue;
    if (b[0] < x0) x0 = b[0];
    if (b[1] < y0) y0 = b[1];
    if (b[2] < z0) z0 = b[2];
    if (b[3] > x1) x1 = b[3];
    if (b[4] > y1) y1 = b[4];
    if (b[5] > z1) z1 = b[5];
  }
  if (!Number.isFinite(x0)) return null;
  return [x0, y0, z0, x1, y1, z1];
}

export function chooseRotationMirror(rng, allowMirror = true) {
  return { rotation: rInt(rng, 4), mirror: allowMirror ? rBool(rng) : false };
}

export function makeTemplatePiece(templateId, origin, rotation, mirror, depth = 0, extra = {}) {
  const id = resolveId(templateId);
  const t = getTemplate(id);
  const rot = ((rotation | 0) % 4 + 4) % 4;
  const s = transformedSize(t.size, rot);
  const ox = origin.x | 0, oy = origin.y | 0, oz = origin.z | 0;
  const bb = [ox, oy, oz, ox + s[0] - 1, oy + s[1] - 1, oz + s[2] - 1];
  const piece = {
    templateId: id,
    position: { x: ox, y: oy, z: oz },
    rotation: rot,
    mirror: !!mirror,
    processors: extra.processors ?? null,
    projection: extra.projection || 'rigid',
    depth: depth | 0,
    boundingBox: bb,
    elementType: 'piece',
    structureId: extra.structureId,
  };
  if (extra.sourcePool) piece.sourcePool = extra.sourcePool;
  if (extra.elementType) piece.elementType = extra.elementType;
  if (extra.feature) piece.feature = extra.feature;
  return piece;
}

function bbIntersects(a, b) {
  return a[0] <= b[3] && a[3] >= b[0]
    && a[1] <= b[4] && a[4] >= b[1]
    && a[2] <= b[5] && a[5] >= b[2];
}

function overlapsAny(bb, pieces) {
  for (const p of pieces) if (bbIntersects(bb, p.boundingBox)) return true;
  return false;
}

/** Center a template piece on an XZ anchor, bottom at baseY. */
function centeredPiece(templateId, ax, az, baseY, rotation, mirror, depth, extra) {
  const t = getTemplate(templateId);
  const s = transformedSize(t.size, rotation);
  return makeTemplatePiece(templateId, {
    x: ax - Math.floor(s[0] / 2),
    y: baseY,
    z: az - Math.floor(s[2] / 2),
  }, rotation, mirror, depth, extra);
}

// A ring of slot centres around an anchor for ruin clusters.  First four are
// cardinal neighbours, next four diagonals, last four far cardinal.
const CLUSTER_SLOTS = [
  [14, 0], [-14, 0], [0, 14], [0, -14],
  [12, 12], [-12, 12], [12, -12], [-12, -12],
  [23, 0], [-23, 0], [0, 23], [0, -23],
];

function placeCluster(primaryId, extras, ax, az, baseY, rng, extra = {}) {
  const pieces = [];
  const rot = rInt(rng, 4);
  const main = centeredPiece(primaryId, ax, az, baseY, rot, false, 0, extra);
  pieces.push(main);
  const slots = shuffle(rng, CLUSTER_SLOTS);
  let slot = 0;
  for (const e of extras) {
    let placed = null;
    for (let tries = 0; tries < slots.length; tries++) {
      const [dx, dz] = slots[(slot + tries) % slots.length];
      const r = rInt(rng, 4);
      const p = centeredPiece(e, ax + dx, az + dz, baseY, r, false, 1, extra);
      if (!overlapsAny(p.boundingBox, pieces)) {
        placed = p;
        slot = (slot + tries + 1) % slots.length;
        break;
      }
    }
    if (placed) pieces.push(placed);
  }
  return pieces;
}

// ---- individual families ------------------------------------------------

const SHIP_BEACHED = [
  'shipwreck/with_mast', 'shipwreck/with_mast_degraded',
  'shipwreck/rightsideup_full', 'shipwreck/rightsideup_full_degraded',
  'shipwreck/rightsideup_fronthalf', 'shipwreck/rightsideup_fronthalf_degraded',
  'shipwreck/rightsideup_backhalf', 'shipwreck/rightsideup_backhalf_degraded',
];
const SHIP_ALL = SHIP_BEACHED.concat([
  'shipwreck/sideways_full', 'shipwreck/sideways_full_degraded',
  'shipwreck/sideways_fronthalf', 'shipwreck/sideways_fronthalf_degraded',
  'shipwreck/sideways_backhalf', 'shipwreck/sideways_backhalf_degraded',
  'shipwreck/upsidedown_full', 'shipwreck/upsidedown_full_degraded',
  'shipwreck/upsidedown_fronthalf', 'shipwreck/upsidedown_fronthalf_degraded',
  'shipwreck/upsidedown_backhalf', 'shipwreck/upsidedown_backhalf_degraded',
]);

function buildShipwreck(info, env, rng) {
  const beached = info.id === 'shipwreck_beached';
  const list = beached ? SHIP_BEACHED : SHIP_ALL;
  const id = pick(rng, list);
  const rot = rInt(rng, 4);
  const mirror = rBool(rng);
  const ax = info.cx * 16 + 8, az = info.cz * 16 + 8;
  return [centeredPiece(id, ax, az, info.baseY, rot, mirror, 0, {
    structureId: info.fullId, sourcePool: beached ? 'shipwreck_beached' : 'shipwreck',
  })];
}

const RUIN_COLD_BIG = [
  'underwater_ruin/big_brick_1', 'underwater_ruin/big_brick_2',
  'underwater_ruin/big_brick_3', 'underwater_ruin/big_brick_8',
];
const RUIN_COLD_SMALL = [
  'underwater_ruin/brick_1', 'underwater_ruin/brick_2', 'underwater_ruin/brick_6',
  'underwater_ruin/brick_7', 'underwater_ruin/cracked_1', 'underwater_ruin/cracked_2',
  'underwater_ruin/cracked_7', 'underwater_ruin/mossy_1', 'underwater_ruin/mossy_2',
  'underwater_ruin/mossy_6', 'underwater_ruin/mossy_7',
];
// brick_3 / cracked_3 / mossy_3 carry real cobblestone in addition to stone
// bricks, so every cold ruin has that block family.
const RUIN_COLD_COBBLE = [
  'underwater_ruin/brick_3', 'underwater_ruin/cracked_3', 'underwater_ruin/mossy_3',
];
const RUIN_COLD_EXTRA = [
  'underwater_ruin/brick_4', 'underwater_ruin/brick_5', 'underwater_ruin/brick_8',
  'underwater_ruin/cracked_4', 'underwater_ruin/cracked_5', 'underwater_ruin/cracked_6',
  'underwater_ruin/cracked_8', 'underwater_ruin/mossy_4', 'underwater_ruin/mossy_5',
  'underwater_ruin/mossy_8', 'underwater_ruin/brick_3', 'underwater_ruin/cracked_3',
];
const RUIN_WARM_BIG = [
  'underwater_ruin/big_warm_4', 'underwater_ruin/big_warm_5',
  'underwater_ruin/big_warm_6', 'underwater_ruin/big_warm_7',
];
const RUIN_WARM_SMALL = [
  'underwater_ruin/warm_1', 'underwater_ruin/warm_2', 'underwater_ruin/warm_3',
  'underwater_ruin/warm_4', 'underwater_ruin/warm_5', 'underwater_ruin/warm_6',
  'underwater_ruin/warm_7', 'underwater_ruin/warm_8',
];

function buildOceanRuin(info, env, rng) {
  const warm = info.id.includes('_warm');
  const ax = info.cx * 16 + 8, az = info.cz * 16 + 8;
  const extra = { structureId: info.fullId, sourcePool: warm ? 'ocean_ruin_warm' : 'ocean_ruin_cold' };
  const large = rFloat(rng) < 0.3;
  const cluster = rFloat(rng) < 0.9;
  const extras = [];
  let primary;
  if (warm) {
    primary = large ? pick(rng, RUIN_WARM_BIG) : pick(rng, RUIN_WARM_SMALL);
    if (cluster) {
      const n = 1 + rInt(rng, 3);
      for (let i = 0; i < n; i++) extras.push(pick(rng, RUIN_WARM_SMALL));
    }
  } else {
    // Anchor the ruin on a cobblestone-bearing small template first so the
    // start's first piece shows the full stone-brick/cobblestone palette;
    // large and cluster ruins add the big / extra pieces around it.
    primary = 'underwater_ruin/brick_3'; // stone bricks + real cobblestone
    extras.push(large ? pick(rng, RUIN_COLD_BIG) : pick(rng, RUIN_COLD_SMALL));
    if (!large) extras.push(pick(rng, RUIN_COLD_COBBLE));
    if (cluster) {
      const n = 1 + rInt(rng, 3);
      for (let i = 0; i < n; i++) extras.push(pick(rng, RUIN_COLD_EXTRA));
    }
  }
  return placeCluster(primary, extras, ax, az, info.baseY, rng, extra);
}

const PORTAL_NORMAL = [
  'ruined_portal/portal_1', 'ruined_portal/portal_2', 'ruined_portal/portal_3',
  'ruined_portal/portal_4', 'ruined_portal/portal_5', 'ruined_portal/portal_6',
  'ruined_portal/portal_7', 'ruined_portal/portal_8', 'ruined_portal/portal_9',
  'ruined_portal/portal_10',
];
const PORTAL_GIANT = [
  'ruined_portal/giant_portal_1', 'ruined_portal/giant_portal_2',
  'ruined_portal/giant_portal_3',
];

function buildRuinedPortal(info, env, rng) {
  const nether = info.id === 'ruined_portal_nether';
  // Vanilla giant portals are rare; nether ruins show them more often.
  let giant = rFloat(rng) < (nether ? 0.4 : 0.05);
  if (rFloat(rng) < 0.0) giant = false; // keep rng sequence stable and explicit
  const id = giant ? pick(rng, PORTAL_GIANT) : pick(rng, PORTAL_NORMAL);
  const rot = rInt(rng, 4);
  const mirror = rBool(rng);
  const ax = info.cx * 16 + 8, az = info.cz * 16 + 8;
  return [centeredPiece(id, ax, az, info.baseY, rot, mirror, 0, {
    structureId: info.fullId, sourcePool: info.id,
  })];
}

function buildIgloo(info, env, rng) {
  const ax = info.cx * 16 + 8, az = info.cz * 16 + 8;
  const y0 = info.baseY;
  // igloo/top size [7,5,8]; trapdoor at local (3,0,5).  igloo/middle size
  // [3,3,3]; ladder at local (1,*,1).  igloo/bottom size [7,6,9]; ladder at
  // local (3,*,7).  Stack the basement so all three ladder columns line up
  // below the trapdoor.
  const topOrigin = { x: ax - 3, y: y0, z: az - 4 };
  const midOrigin = { x: topOrigin.x + 2, y: y0 - 3, z: topOrigin.z + 4 };
  const botOrigin = { x: topOrigin.x, y: y0 - 9, z: topOrigin.z - 2 };
  const extra = { structureId: info.fullId, sourcePool: 'igloo' };
  return [
    makeTemplatePiece('igloo/bottom', botOrigin, 0, false, 2, extra),
    makeTemplatePiece('igloo/middle', midOrigin, 0, false, 1, extra),
    makeTemplatePiece('igloo/top', topOrigin, 0, false, 0, extra),
  ];
}

function buildNetherFossil(info, env, rng) {
  const variant = 1 + rInt(rng, 14);
  const rot = rInt(rng, 4);
  const ax = info.bb ? Math.floor((info.bb[0] + info.bb[3]) / 2) : info.cx * 16 + 8;
  const az = info.bb ? Math.floor((info.bb[2] + info.bb[5]) / 2) : info.cz * 16 + 8;
  return [centeredPiece('nether_fossils/fossil_' + variant, ax, az, info.baseY, rot, false, 0, {
    structureId: info.fullId, sourcePool: 'nether_fossils',
  })];
}

function buildEndCity(info, env, rng) {
  const ax = info.cx * 16 + 8, az = info.cz * 16 + 8;
  const y0 = info.baseY;
  const rot = rInt(rng, 4);
  const extra = { structureId: info.fullId, sourcePool: 'end_city' };
  const pieces = [];
  const push = (id, y, depth) => {
    const p = centeredPiece(id, ax, az, y, rot, false, depth, extra);
    pieces.push(p);
    return p;
  };
  push('end_city/base_floor', y0, 0);        // 10x4x10
  push('end_city/second_floor_1', y0 + 4, 1); // 12x8x12
  push('end_city/third_floor_1', y0 + 12, 2); // 14x8x14
  push('end_city/third_roof', y0 + 20, 3);    // 16x2x16
  // Main fat tower: base + stacked middles + top (real templates, 13x13x13).
  // A vanilla-like tall tower reaches ~y0+72 so cities always clear y=127.
  {
    let ty = y0 + 22;
    push('end_city/fat_tower_base', ty, 4);
    ty += 4;
    const mids = 5 + rInt(rng, 2);
    for (let i = 0; i < mids; i++) {
      push('end_city/fat_tower_middle', ty, 5);
      ty += 8;
    }
    push('end_city/fat_tower_top', ty, 5);
  }
  // Tower footprint is ax-8..ax+7 in X/Z (square templates, any rotation).
  const towerMinX = ax - 8, towerMaxX = ax + 7;
  // West branch: a bridge at second-floor level.
  {
    const bid = pick(rng, ['end_city/bridge_piece', 'end_city/bridge_gentle_stairs', 'end_city/bridge_steep_stairs']);
    const t = getTemplate(bid);
    const s = transformedSize(t.size, rot);
    const origin = {
      x: towerMinX - s[0] - 1,
      y: y0 + 4,
      z: az - Math.floor(s[2] / 2),
    };
    const p = makeTemplatePiece(bid, origin, rot, false, 2, extra);
    if (!overlapsAny(p.boundingBox, pieces)) pieces.push(p);
  }
  // East side: optional ship floating beside the tower, or a bridge end.
  if (rFloat(rng) < 0.55) {
    const shipId = 'end_city/ship';
    const t = getTemplate(shipId);
    const s = transformedSize(t.size, rot);
    const origin = { x: towerMaxX + 2, y: y0 + 4, z: az - Math.floor(s[2] / 2) };
    const p = makeTemplatePiece(shipId, origin, rot, false, 1, extra);
    if (!overlapsAny(p.boundingBox, pieces)) pieces.push(p);
  } else {
    const bid = 'end_city/bridge_end';
    const t = getTemplate(bid);
    const s = transformedSize(t.size, rot);
    const origin = { x: towerMaxX + 2, y: y0 + 4, z: az - Math.floor(s[2] / 2) };
    const p = makeTemplatePiece(bid, origin, rot, false, 2, extra);
    if (!overlapsAny(p.boundingBox, pieces)) pieces.push(p);
  }
  return pieces;
}

const MANSION_LAYOUT = [
  // template, offset x, offset y, offset z from (ax, y0, az)
  ['woodland_mansion/entrance', -10, 0, -24],
  ['woodland_mansion/2x2_a1', -15, 0, -7],
  ['woodland_mansion/2x2_a2', 1, 0, -7],
  ['woodland_mansion/1x2_a1', -23, 0, -7],
  ['woodland_mansion/1x1_a1', -23, 0, -16],
  ['woodland_mansion/1x2_b1', 17, 0, -7],
  ['woodland_mansion/1x1_a2', 17, 0, -16],
  ['woodland_mansion/corridor_floor', -8, 0, 9],
  ['woodland_mansion/wall_flat', -25, 0, -7],
  ['woodland_mansion/wall_flat', 25, 0, -7],
  // roof tiles over the two 2x2 rooms, at y0+8
  ['woodland_mansion/roof', -15, 8, -7],
  ['woodland_mansion/roof', -7, 8, -7],
  ['woodland_mansion/roof', 1, 8, -7],
  ['woodland_mansion/roof', 9, 8, -7],
  ['woodland_mansion/roof', -15, 8, 1],
  ['woodland_mansion/roof', -7, 8, 1],
  ['woodland_mansion/roof', 1, 8, 1],
  ['woodland_mansion/roof', 9, 8, 1],
];

function buildMansion(info, env, rng) {
  const anchor = anchorCenter(info);
  const ax = anchor.x, az = anchor.z;
  const y0 = info.baseY;
  const extra = { structureId: info.fullId, sourcePool: 'mansion' };
  const pieces = [];
  for (let i = 0; i < MANSION_LAYOUT.length; i++) {
    const [id, dx, dy, dz] = MANSION_LAYOUT[i];
    const p = makeTemplatePiece(id, { x: ax + dx, y: y0 + dy, z: az + dz }, 0, false, i === 0 ? 0 : 1, extra);
    // Skip a piece only if an unexpected template-size change would make the
    // layout overlap (the fixed layout is designed to be disjoint).
    if (overlapsAny(p.boundingBox, pieces)) continue;
    pieces.push(p);
  }
  return pieces;
}

// ---- public entry -------------------------------------------------------

/**
 * Assemble real template pieces for a non-jigsaw template-backed structure.
 * @param {object} start existing procedural start record (structure/id, chunkX/ChunkX, ...)
 * @param {object} env {rng, seed, biome, terrainHeightAt}
 * @returns {Array|null} piece list (see jigsaw263.js piece format) or null
 */
export function assembleTemplateStructure(start, env = {}) {
  if (!ensurePack()) return null;
  const info = normalizeStart(start, env);
  if (!PIECE_TYPE_SET.has(info.fullId)) return null;
  const rng = makeRng(env, start || {});
  let pieces = null;
  if (info.id === 'shipwreck' || info.id === 'shipwreck_beached') {
    pieces = buildShipwreck(info, env, rng);
  } else if (info.id === 'ocean_ruin_cold' || info.id === 'ocean_ruin_warm') {
    pieces = buildOceanRuin(info, env, rng);
  } else if (info.id.startsWith('ruined_portal')) {
    pieces = buildRuinedPortal(info, env, rng);
  } else if (info.id === 'igloo') {
    pieces = buildIgloo(info, env, rng);
  } else if (info.id === 'nether_fossil') {
    pieces = buildNetherFossil(info, env, rng);
  } else if (info.id === 'end_city') {
    pieces = buildEndCity(info, env, rng);
  } else if (info.id === 'mansion' || info.id === 'woodland_mansion') {
    pieces = buildMansion(info, env, rng);
  }
  if (!pieces || !pieces.length) return null;
  for (const p of pieces) {
    p.structureId = p.structureId || info.fullId;
    p.boundingBox = p.boundingBox || makeTemplatePiece(p.templateId, p.position, p.rotation, p.mirror, p.depth, p).boundingBox;
  }
  return pieces;
}

/** Names of the raw templates this module can place (for tests/diagnostics). */
export function templatePieceFamilies() {
  if (!ensurePack()) return {};
  const ids = listTemplateIds();
  const pickPrefix = (p) => ids.filter((id) => id.startsWith(p));
  return {
    shipwreck: pickPrefix('shipwreck/'),
    underwater_ruin: pickPrefix('underwater_ruin/'),
    ruined_portal: pickPrefix('ruined_portal/'),
    igloo: pickPrefix('igloo/'),
    nether_fossils: pickPrefix('nether_fossils/'),
    end_city: pickPrefix('end_city/'),
    woodland_mansion: pickPrefix('woodland_mansion/'),
  };
}

export { placeTemplate, transformPosition };
