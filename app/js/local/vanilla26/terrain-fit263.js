// terrain-fit263.js — post-generation terrain adaptation for 26.3 structures.
//
// Vanilla 26.3 applies TerrainAdjustment (Beardifier.java) as a density
// contribution while the base terrain is generated. This project generates
// terrain first and paints structure templates afterwards, so the same effect
// is applied here as a deterministic post-pass on the affected chunk columns:
//
//   beard_thin / beard_box : fill gaps under rigid pieces, then raise or lower
//                            the terrain ring up to 12 blocks out toward the
//                            piece ground level using the Beardifier kernel
//                            (exp(-distanceSquared / 16)).
//   bury                   : fill gaps under pieces, then cover the piece top
//                            with ground up to the surrounding terrain level.
//   encapsulate            : fill gaps under pieces and close air/fluid pockets
//                            in a shell around each piece (tuff in the
//                            Overworld, netherrack in the Nether, end stone
//                            in the End).
//
// Template cells (everything inside a piece bounding box, plus optional
// protectedCells / templateAir sets) are never replaced. Only air, water and
// lava cells are considered fillable. The pass is chunk-local and only writes
// cells inside the chunk clip.
//
// API:
//   applyTerrainFit263(world, chunk, pieces, opts) -> stats
//     world : FeatureWorld263-like (stateAt, setState, inWorld/chunkAt, heightAt)
//     chunk : {cx, cz} | [cx, cz] | clip [minX,minY,minZ,maxX,maxY,maxZ]
//     pieces: piece list, each {boundingBox:[minX,minY,minZ,maxX,maxY,maxZ] |
//             {minX,...}, projection, groundLevelDelta, junctions,
//             terrainAdaptation?, structureId}
//     opts  : {adaptation, clip, minY, height, dim, protectedCells:Set<string>,
//              templateAir:Set<string>, protectBoxes=true, underground?,
//              maxFillDepth=96, maxAdjust=32, encapsulateRadius=3,
//              beardRadius=12, structureId}
//
// Pure helpers exported for tests and other modules: beardKernel,
// beardContribution, buryContribution, sampleBeardifier,
// terrainAdaptationForPiece, pieceBox263, packCell263, normalizeCellSet263,
// normalizeAdaptation263.

import { blockForState, defaultState263, isAir263 } from '../../modules/shared.js';

export const BEARD_KERNEL_RADIUS = 12;
export const BEARD_KERNEL_SIZE = 24;
export const MAX_BURY_DISTANCE = 6;
export const TERRAIN_ADAPTATIONS = ['none', 'beard_thin', 'beard_box', 'bury', 'encapsulate'];

const UNDERGROUND_IDS = new Set(['ancient_city', 'trial_chambers', 'stronghold']);
const FLUID_NAMES = new Set(['water', 'lava', 'bubble_column', 'flowing_water', 'flowing_lava']);
// Plants and other non-ground cover do not stop a foundation fill or count as
// the terrain surface when scanning columns.
const SOFT_BLOCKS = new Set([
  'short_grass', 'tall_grass', 'fern', 'large_fern', 'dead_bush', 'seagrass', 'tall_seagrass',
  'kelp', 'kelp_plant', 'sugar_cane', 'bamboo', 'bamboo_sapling', 'cactus', 'snow',
  'vine', 'glow_lichen', 'hanging_roots', 'spore_blossom', 'big_dripleaf', 'small_dripleaf',
  'dandelion', 'poppy', 'blue_orchid', 'allium', 'azure_bluet', 'red_tulip', 'orange_tulip',
  'white_tulip', 'pink_tulip', 'oxeye_daisy', 'cornflower', 'lily_of_the_valley',
  'wither_rose', 'torchflower', 'closed_eyeblossom', 'open_eyeblossom', 'pink_petals',
  'wildflowers', 'leaf_litter', 'bush', 'firefly_bush', 'short_dry_grass', 'tall_dry_grass',
  'sunflower', 'lilac', 'rose_bush', 'peony', 'pitcher_plant', 'sweet_berry_bush',
  'oak_sapling', 'spruce_sapling', 'birch_sapling', 'jungle_sapling', 'acacia_sapling',
  'dark_oak_sapling', 'cherry_sapling', 'pale_oak_sapling',
]);

const stateCache = new Map();
function stateId(name) {
  let id = stateCache.get(name);
  if (id === undefined) {
    id = defaultState263(name);
    stateCache.set(name, id);
  }
  return id;
}
function airState() { return stateId('air'); }

function bareName(v) {
  return String(v ?? '').toLowerCase().replace(/^minecraft:/, '');
}

function blockNameOf(state) {
  const b = blockForState(state | 0);
  return b ? String(b.name).replace(/^minecraft:/, '') : '';
}

export function isFillableState263(state) {
  if (isAir263(state | 0)) return true;
  return FLUID_NAMES.has(blockNameOf(state));
}

export function isSoftState263(state) {
  return SOFT_BLOCKS.has(blockNameOf(state));
}

/** Normalize a TerrainAdjustment value (namespace, case, enum name). */
export function normalizeAdaptation263(v) {
  if (v === null || v === undefined) return 'none';
  const s = bareName(v).replace(/^terrain_adjustment\./, '');
  return TERRAIN_ADAPTATIONS.includes(s) ? s : 'none';
}

/** TerrainAdjustment used by a piece (piece field, else structure def). */
export function terrainAdaptationForPiece(piece, def) {
  return normalizeAdaptation263(
    piece?.terrainAdaptation ?? piece?.terrain_adaptation ??
    def?.terrain_adaptation ?? def?.terrainAdaptation ?? 'none',
  );
}

/** Normalize a piece bounding box to [minX,minY,minZ,maxX,maxY,maxZ]. */
export function pieceBox263(piece) {
  if (!piece) return null;
  let b = piece.boundingBox !== undefined ? piece.boundingBox : piece;
  if (Array.isArray(b) && b.length >= 6) {
    const out = [b[0] | 0, b[1] | 0, b[2] | 0, b[3] | 0, b[4] | 0, b[5] | 0];
    if (out[0] > out[3]) { const t = out[0]; out[0] = out[3]; out[3] = t; }
    if (out[1] > out[4]) { const t = out[1]; out[1] = out[4]; out[4] = t; }
    if (out[2] > out[5]) { const t = out[2]; out[2] = out[5]; out[5] = t; }
    return out;
  }
  if (b && typeof b === 'object' && Number.isFinite(b.minX)) {
    return [b.minX | 0, b.minY | 0, b.minZ | 0, b.maxX | 0, b.maxY | 0, b.maxZ | 0];
  }
  const pos = piece.position, size = piece.size;
  if (pos && Array.isArray(size) && size.length >= 3 && Number.isFinite(pos.x)) {
    const sx = (piece.rotation | 0) & 1 ? size[2] : size[0];
    const sz = (piece.rotation | 0) & 1 ? size[0] : size[2];
    return [pos.x | 0, pos.y | 0, pos.z | 0, (pos.x | 0) + sx - 1, (pos.y | 0) + size[1] - 1, (pos.z | 0) + sz - 1];
  }
  return null;
}

/** Cell key used by protectedCells / templateAir sets. */
export function packCell263(x, y, z) { return x + ',' + y + ',' + z; }

/** Convert a Set/array/Map of cells or keys into a Set of "x,y,z" keys. */
export function normalizeCellSet263(input) {
  if (!input) return null;
  if (input instanceof Set) {
    if (input.size === 0) return null;
    const out = new Set();
    for (const v of input) out.add(typeof v === 'string' ? v : (Array.isArray(v) ? v[0] + ',' + v[1] + ',' + v[2] : packCell263(v.x, v.y, v.z)));
    return out;
  }
  if (Array.isArray(input)) {
    if (input.length === 0) return null;
    const out = new Set();
    for (const v of input) {
      if (typeof v === 'string') out.add(v);
      else if (Array.isArray(v)) out.add(v[0] + ',' + v[1] + ',' + v[2]);
      else if (v && Number.isFinite(v.x)) out.add(packCell263(v.x, v.y, v.z));
    }
    return out;
  }
  return null;
}

// ---- Beardifier math (exact formulas from Beardifier.java) ----------------

/** Kernel table entry: computeBeardContribution(dx, dy, dz) = exp(-((dx)^2 + (dy+0.5)^2 + dz^2)/16). */
export function beardKernel(dx, dy, dz) {
  const d = dy + 0.5;
  return Math.exp(-(dx * dx + d * d + dz * dz) / 16);
}

export function isInKernelRange(xi) { return xi >= 0 && xi < BEARD_KERNEL_SIZE; }

/**
 * Beardifier.getBeardContribution(dx, dy, dz, yToGround).
 * dx/dy/dz are integer offsets from the piece box; yToGround is the vertical
 * distance used for the inverse-square term (dyToGround for thin/box, dy for
 * junctions).
 */
export function beardContribution(dx, dy, dz, yToGround = dy) {
  const xi = dx + 12, yi = dy + 12, zi = dz + 12;
  if (!isInKernelRange(xi) || !isInKernelRange(yi) || !isInKernelRange(zi)) return 0;
  const dyWithOffset = yToGround + 0.5;
  const distSqr = dx * dx + dyWithOffset * dyWithOffset + dz * dz;
  const inv = 1 / Math.sqrt(distSqr / 2);
  const value = -dyWithOffset * inv / 2;
  return value * beardKernel(dx, dy, dz);
}

/** Beardifier.getBuryContribution(dx, dy, dz). */
export function buryContribution(dx, dy, dz) {
  const d2 = dx * dx + dy * dy + dz * dz;
  if (d2 >= 36) return 0;
  return 1 - Math.sqrt(d2) / 6;
}

function normalizeRigidForSample(rigid) {
  const box = pieceBox263(rigid);
  const adaptation = normalizeAdaptation263(rigid?.terrainAdjustment ?? rigid?.terrain_adaptation ?? rigid?.adaptation ?? rigid?.terrainAdaptation);
  const gd = Number.isFinite(rigid?.groundLevelDelta) ? (rigid.groundLevelDelta | 0) : 0;
  return { box, adaptation, groundLevelDelta: gd };
}

/**
 * Exact Beardifier.sampleValueUnchecked(x, y, z) for a list of rigid pieces
 * and junctions ({sourceX, sourceGroundY, sourceZ}).
 */
export function sampleBeardifier(rigids, junctions, x, y, z) {
  let noise = 0;
  for (const raw of rigids || []) {
    const r = normalizeRigidForSample(raw);
    if (!r.box || r.adaptation === 'none') continue;
    const b = r.box;
    const dx = Math.max(0, Math.max(b[0] - x, x - b[3]));
    const dz = Math.max(0, Math.max(b[2] - z, z - b[5]));
    const groundY = b[1] + r.groundLevelDelta;
    const dyToGround = y - groundY;
    let dy;
    switch (r.adaptation) {
      case 'beard_thin': case 'bury': dy = dyToGround; break;
      case 'beard_box': dy = Math.max(0, Math.max(groundY - y, y - b[4])); break;
      case 'encapsulate': dy = Math.max(0, Math.max(b[1] - y, y - b[4])); break;
      default: dy = 0;
    }
    switch (r.adaptation) {
      case 'bury': noise += buryContribution(dx, dy / 2, dz); break;
      case 'beard_thin': case 'beard_box': noise += beardContribution(dx, dy, dz, dyToGround) * 0.8; break;
      case 'encapsulate': noise += buryContribution(dx / 2, dy / 2, dz / 2) * 0.8; break;
      default: break;
    }
  }
  for (const j of junctions || []) {
    const dx = x - (j.sourceX | 0);
    const dy = y - (j.sourceGroundY | 0);
    const dz = z - (j.sourceZ | 0);
    noise += beardContribution(dx, dy, dz, dy) * 0.4;
  }
  return noise;
}

// ---- helpers --------------------------------------------------------------

function clipFrom(chunk, opts, world) {
  let clip = opts.clip || (Array.isArray(chunk) && chunk.length === 6 ? chunk : null);
  let cx = opts.cx, cz = opts.cz;
  if (chunk && typeof chunk === 'object' && !Array.isArray(chunk)) {
    if (cx === undefined) cx = chunk.cx ?? chunk.chunkX;
    if (cz === undefined) cz = chunk.cz ?? chunk.chunkZ;
  } else if (Array.isArray(chunk) && chunk.length >= 2 && chunk.length !== 6) {
    if (cx === undefined) cx = chunk[0];
    if (cz === undefined) cz = chunk[1];
  }
  if (!clip) {
    if (cx === undefined || cz === undefined) return null;
    const minY = opts.minY ?? world.minY ?? -64;
    const height = opts.height ?? world.height ?? 384;
    clip = [cx * 16, minY, cz * 16, cx * 16 + 15, minY + height - 1, cz * 16 + 15];
  }
  return [clip[0] | 0, clip[1] | 0, clip[2] | 0, clip[3] | 0, clip[4] | 0, clip[5] | 0];
}

function inClip(clip, x, y, z) {
  return x >= clip[0] && x <= clip[3] && y >= clip[1] && y <= clip[4] && z >= clip[2] && z <= clip[5];
}

function nearXZ(bb, clip, margin) {
  return bb[0] <= clip[3] + margin && bb[3] >= clip[0] - margin &&
    bb[2] <= clip[5] + margin && bb[5] >= clip[2] - margin;
}

function insideBox(bb, x, y, z) {
  return x >= bb[0] && x <= bb[3] && y >= bb[1] && y <= bb[4] && z >= bb[2] && z <= bb[5];
}

function insideFootprint(bb, x, z) {
  return x >= bb[0] && x <= bb[3] && z >= bb[2] && z <= bb[5];
}

/**
 * Apply terrain adaptation for one chunk.
 * See the file header for the arguments.
 */
export function applyTerrainFit263(world, chunk, pieces, opts = {}) {
  const stats = {
    adaptation: '', pieces: 0, filled: 0, carved: 0, columns: 0, skipped: 0, buried: 0, shell: 0,
  };
  if (!world || typeof world.stateAt !== 'function' || typeof world.setState !== 'function') return stats;
  const clip = clipFrom(chunk, opts, world);
  if (!clip) return stats;

  const list = Array.isArray(pieces) ? pieces : [];
  const defaultAdapt = normalizeAdaptation263(opts.adaptation);
  const all = [];
  const rigid = [];
  const adaptSeen = new Set();

  for (const p of list) {
    const bb = pieceBox263(p);
    if (!bb) continue;
    const adapt = normalizeAdaptation263(
      p?.terrainAdaptation ?? p?.terrain_adaptation ?? (defaultAdapt !== 'none' ? defaultAdapt : 'none'),
    );
    const projection = String(p?.projection || 'rigid').replace(/^minecraft:/, '').toLowerCase();
    const entry = {
      bb, adapt, projection,
      gd: Number.isFinite(p?.groundLevelDelta) ? (p.groundLevelDelta | 0) : 0,
      piece: p,
      structureId: bareName(p?.structureId ?? opts.structureId ?? ''),
      underground: undefined,
    };
    entry.groundY = bb[1] + entry.gd;
    all.push(entry);
    if (adapt === 'none') continue;
    adaptSeen.add(adapt);
    // Vanilla Beardifier only adds RIGID pool pieces (terrain_matching pieces
    // already follow the terrain through GravityProcessor).
    if (projection === 'terrain_matching' && !opts.includeTerrainMatching) continue;
    if (!nearXZ(bb, clip, BEARD_KERNEL_RADIUS)) continue;
    rigid.push(entry);
  }
  stats.pieces = rigid.length;
  stats.adaptation = opts.adaptation ? defaultAdapt : Array.from(adaptSeen).join(',');
  if (rigid.length === 0) return stats;

  const dim = opts.dim | 0;
  const maxFillDepth = opts.maxFillDepth ?? 96;
  const maxAdjust = opts.maxAdjust ?? 32;
  const beardRadius = opts.beardRadius ?? BEARD_KERNEL_RADIUS;
  const encapRadius = opts.encapsulateRadius ?? 3;
  const protSet = normalizeCellSet263(opts.protectedCells);
  const airSet = normalizeCellSet263(opts.templateAir);
  const protectBoxes = opts.protectBoxes !== false;

  const worldHas = (x, z) => {
    if (typeof world.inWorld === 'function') return world.inWorld(x, z);
    if (typeof world.chunkAt === 'function') return !!world.chunkAt(x, z);
    return true;
  };
  const topCache = new Map();
  const topKey = (x, z) => x + ',' + z;
  function getTop(x, z) {
    const key = topKey(x, z);
    const hit = topCache.get(key);
    if (hit !== undefined) return hit;
    // Scan the column directly: the WG heightmap is frozen per decoration
    // pass and would not see fills/carves made earlier in this fit pass.
    const top = scanTop(x, z);
    topCache.set(key, top);
    return top;
  }
  function scanTop(x, z) {
    if (!worldHas(x, z)) return clip[1] - 1;
    for (let y = clip[4]; y >= clip[1]; y--) {
      const st = world.stateAt(x, y, z) | 0;
      if (!isFillableState263(st) && !isSoftState263(st)) return y;
    }
    return clip[1] - 1;
  }
  function resetTop(x, z) { topCache.delete(topKey(x, z)); }

  const protect = (x, y, z) => {
    if (!inClip(clip, x, y, z)) return true;
    const k = packCell263(x, y, z);
    if (protSet && protSet.has(k)) return true;
    if (airSet && airSet.has(k)) return true;
    if (!protectBoxes) return false;
    for (const e of all) if (insideBox(e.bb, x, y, z)) return true;
    return false;
  };

  const isUnderground = (e) => {
    if (e.underground !== undefined) return e.underground;
    let ug;
    if (opts.underground !== undefined) ug = !!opts.underground;
    else if (UNDERGROUND_IDS.has(e.structureId)) ug = true;
    else {
      // Estimate the natural terrain level just outside the piece footprint.
      const b = e.bb;
      let sum = 0, n = 0;
      const pts = [
        [b[0] - 2, b[2] - 2], [b[3] + 2, b[2] - 2], [b[0] - 2, b[5] + 2], [b[3] + 2, b[5] + 2],
        [((b[0] + b[3]) >> 1), b[2] - 2], [((b[0] + b[3]) >> 1), b[5] + 2],
        [b[0] - 2, ((b[2] + b[5]) >> 1)], [b[3] + 2, ((b[2] + b[5]) >> 1)],
      ];
      for (const [px, pz] of pts) {
        if (px < clip[0] || px > clip[3] || pz < clip[2] || pz > clip[5]) continue;
        if (insideFootprint(b, px, pz) || !worldHas(px, pz)) continue;
        const t = scanTop(px, pz);
        if (t >= clip[1]) { sum += t; n++; }
      }
      ug = n >= 4 && (sum / n) > e.groundY + 8;
    }
    e.underground = ug;
    return ug;
  };

  // Ground material for foundation/raise/carve-top cells.
  const materialState = (e, y, depth, isTop) => {
    if (dim === 1) return stateId('netherrack');
    if (dim === 2) return stateId('end_stone');
    if (e.adapt === 'encapsulate') return stateId('tuff');
    const ug = isUnderground(e);
    if (!ug) {
      if (isTop && depth === 0) return stateId('grass_block');
      if (depth <= 3) return stateId('dirt');
      return y < 0 ? stateId('deepslate') : stateId('stone');
    }
    return y < 0 ? stateId('deepslate') : stateId('stone');
  };

  // 1) Foundation: fill air/water gaps under every rigid piece footprint so
  //    no piece floats.
  for (const e of rigid) {
    const b = e.bb;
    // Fill directly under the piece's own bottom layer (not at its ground
    // level, which can be far below for pieces attached inside a parent).
    const targetBase = b[1] - 1;
    if (targetBase < clip[1]) continue;
    const x0 = Math.max(b[0], clip[0]), x1 = Math.min(b[3], clip[3]);
    const z0 = Math.max(b[2], clip[2]), z1 = Math.min(b[5], clip[5]);
    if (x0 > x1 || z0 > z1) continue;
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        if (!worldHas(x, z)) continue;
        const stTop = world.stateAt(x, targetBase, z) | 0;
        if (!isFillableState263(stTop)) continue; // already resting on ground
        const low = Math.max(clip[1], targetBase - maxFillDepth);
        let solid = -1;
        for (let y = targetBase; y >= low; y--) {
          const st = world.stateAt(x, y, z) | 0;
          if (!isFillableState263(st) && !isSoftState263(st)) { solid = y; break; }
        }
        const start = solid >= 0 ? solid + 1 : low;
        if (start > targetBase) continue;
        let wroteCol = false;
        for (let y = start; y <= targetBase; y++) {
          // Foundation fill may pass through another (parent/child) piece box:
          // only explicit protected/template-air cells are skipped, never
          // solid template blocks (the fillable test below keeps those).
          const ck = packCell263(x, y, z);
          if ((protSet && protSet.has(ck)) || (airSet && airSet.has(ck))) { stats.skipped++; continue; }
          const st = world.stateAt(x, y, z) | 0;
          if (!isFillableState263(st)) continue;
          const state = materialState(e, y, targetBase - y, y === targetBase);
          if (world.setState(x, y, z, state)) { stats.filled++; wroteCol = true; }
        }
        if (wroteCol) { stats.columns++; resetTop(x, z); }
      }
    }
  }

  // 2) Bury: cover the top of each piece with ground up to the surrounding
  //    terrain level.
  for (const e of rigid) {
    if (e.adapt !== 'bury') continue;
    const b = e.bb;
    if (!nearXZ(b, clip, 2)) continue;
    let refSum = 0, refN = 0;
    const addRef = (x, z) => {
      if (x < clip[0] || x > clip[3] || z < clip[2] || z > clip[5]) return;
      if (insideFootprint(b, x, z) || !worldHas(x, z)) return;
      const t = getTop(x, z);
      if (t >= clip[1]) { refSum += t; refN++; }
    };
    for (let d = 2; d <= 6; d += 2) {
      for (let x = Math.max(clip[0], b[0] - d); x <= Math.min(clip[3], b[3] + d); x++) { addRef(x, b[2] - d); addRef(x, b[5] + d); }
      for (let z = Math.max(clip[2], b[2] - d); z <= Math.min(clip[5], b[5] + d); z++) { addRef(b[0] - d, z); addRef(b[3] + d, z); }
    }
    if (refN === 0) {
      for (let z = clip[2]; z <= clip[5] && refN < 24; z += 2) {
        for (let x = clip[0]; x <= clip[3] && refN < 24; x += 2) addRef(x, z);
      }
    }
    const refTop = refN ? Math.round(refSum / refN) : b[4];
    const cap = Math.min(clip[4], Math.max(b[4] + 1, refTop + 1));
    const yStart = b[4] + 1;
    if (yStart > cap) continue;
    const x0 = Math.max(b[0], clip[0]), x1 = Math.min(b[3], clip[3]);
    const z0 = Math.max(b[2], clip[2]), z1 = Math.min(b[5], clip[5]);
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        if (!worldHas(x, z)) continue;
        for (let y = yStart; y <= cap; y++) {
          if (protect(x, y, z)) { stats.skipped++; continue; }
          const st = world.stateAt(x, y, z) | 0;
          // Only fill air/fluid above the piece top; existing natural ground is
          // left alone so bury never lowers or cuts into terrain.
          if (!isFillableState263(st)) continue;
          const state = materialState(e, y, cap - y, y === cap);
          if (world.setState(x, y, z, state)) { stats.filled++; stats.buried++; }
        }
        resetTop(x, z);
      }
    }
  }

  // 3) Encapsulate: fill gaps under the pieces and close air/fluid cells in a
  //    shell around each piece box (tuff / netherrack / end stone).
  for (const e of rigid) {
    if (e.adapt !== 'encapsulate') continue;
    const b = e.bb;
    if (!nearXZ(b, clip, 2)) continue;
    const mat = dim === 1 ? stateId('netherrack') : dim === 2 ? stateId('end_stone') : stateId('tuff');
    const R = encapRadius;
    const x0 = Math.max(clip[0], b[0] - R), x1 = Math.min(clip[3], b[3] + R);
    const y0 = Math.max(clip[1], b[1] - R), y1 = Math.min(clip[4], b[4] + R);
    const z0 = Math.max(clip[2], b[2] - R), z1 = Math.min(clip[5], b[5] + R);
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const dx = x < b[0] ? b[0] - x : (x > b[3] ? x - b[3] : 0);
          const dy = y < b[1] ? b[1] - y : (y > b[4] ? y - b[4] : 0);
          const dz = z < b[2] ? b[2] - z : (z > b[5] ? z - b[5] : 0);
          if (dx === 0 && dy === 0 && dz === 0) continue; // inside the piece box
          if (dx * dx + dy * dy + dz * dz > R * R) continue;
          if (!worldHas(x, z)) continue;
          if (protect(x, y, z)) { stats.skipped++; continue; }
          const st = world.stateAt(x, y, z) | 0;
          if (!isFillableState263(st)) continue;
          if (world.setState(x, y, z, mat)) { stats.filled++; stats.shell++; }
        }
      }
    }
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) resetTop(x, z);
  }

  // 4) Beard ring (beard_thin / beard_box): blend the terrain surface toward
  //    the piece ground level using the Beardifier kernel. Only columns
  //    outside all piece footprints are touched; columns inside a footprint
  //    were handled by the foundation step (or belong to another piece).
  const hasBeard = rigid.some((e) => e.adapt === 'beard_thin' || e.adapt === 'beard_box');
  const junctions = [];
  const seenJ = new Set();
  for (const e of rigid) {
    const js = e.piece && (e.piece.junctions || e.piece.junctions263);
    if (!Array.isArray(js)) continue;
    for (const j of js) {
      if (!j) continue;
      const jx = Number(j.sourceX), jy = Number(j.sourceGroundY), jz = Number(j.sourceZ);
      if (!Number.isFinite(jx) || !Number.isFinite(jy) || !Number.isFinite(jz)) continue;
      const k = jx + ',' + jy + ',' + jz;
      if (seenJ.has(k)) continue;
      seenJ.add(k);
      junctions.push({ x: jx | 0, y: jy | 0, z: jz | 0 });
    }
  }
  // Only beard_thin / beard_box (and junctions attached to them) use the
  // kernel ring. bury and encapsulate stop after their own step above.
  if (hasBeard) {
    const R2 = beardRadius * beardRadius;
    for (let z = clip[2]; z <= clip[5]; z++) {
      for (let x = clip[0]; x <= clip[3]; x++) {
        if (!worldHas(x, z)) continue;
        let inFoot = false;
        for (const e of all) if (insideFootprint(e.bb, x, z)) { inFoot = true; break; }
        if (inFoot) continue;
        let anyNear = false;
        for (const e of rigid) {
          const b = e.bb;
          const dx = x < b[0] ? b[0] - x : (x > b[3] ? x - b[3] : 0);
          const dz = z < b[2] ? b[2] - z : (z > b[5] ? z - b[5] : 0);
          if (dx * dx + dz * dz <= R2) { anyNear = true; break; }
        }
        if (!anyNear) {
          for (const j of junctions) {
            const dx = x - j.x, dz = z - j.z;
            if (dx * dx + dz * dz <= R2) { anyNear = true; break; }
          }
        }
        if (!anyNear) continue;
        const curTop = getTop(x, z);
        if (curTop < clip[1]) continue;
        let wSum = 0, wtSum = 0;
        let rep = null, repD = Infinity;
        for (const e of rigid) {
          if (e.adapt !== 'beard_thin' && e.adapt !== 'beard_box') continue;
          const b = e.bb;
          const dx = x < b[0] ? b[0] - x : (x > b[3] ? x - b[3] : 0);
          const dz = z < b[2] ? b[2] - z : (z > b[5] ? z - b[5] : 0);
          const d2 = dx * dx + dz * dz;
          if (d2 > R2) continue;
          const targetTop = e.groundY - 1;
          const dy = curTop - targetTop;
          const kern = beardKernel(dx, dy, dz);
          const w = kern * (e.adapt === 'beard_box' ? 0.8 : 1);
          if (w < 1e-4) continue;
          wSum += w;
          wtSum += w * targetTop;
          if (d2 < repD) { repD = d2; rep = e; }
        }
        for (const j of junctions) {
          const dx = x - j.x, dz = z - j.z;
          const d2 = dx * dx + dz * dz;
          if (d2 > R2) continue;
          const targetTop = j.y - 1;
          const dy = curTop - targetTop;
          const w = 0.4 * beardKernel(dx, dy, dz);
          if (w < 1e-4) continue;
          wSum += w;
          wtSum += w * targetTop;
        }
        if (wSum <= 0) continue;
        if (!rep) {
          // Only a junction contributes: use the closest beard piece for the
          // material, or the first rigid piece.
          rep = rigid.find((e) => e.adapt === 'beard_thin' || e.adapt === 'beard_box') || rigid[0];
        }
        const strength = Math.min(1, wSum);
        const target = Math.round(curTop + (wtSum / wSum - curTop) * strength);
        if (target === curTop) continue;
        if (target > curTop) {
          const end = Math.min(target, curTop + maxAdjust);
          let changed = false;
          for (let y = curTop + 1; y <= end; y++) {
            if (protect(x, y, z)) { stats.skipped++; continue; }
            const st = world.stateAt(x, y, z) | 0;
            if (!isFillableState263(st)) continue;
            const state = materialState(rep, y, end - y, y === end);
            if (world.setState(x, y, z, state)) { stats.filled++; changed = true; }
          }
          if (changed) stats.columns++;
        } else {
          const start = Math.max(target, curTop - maxAdjust);
          let changed = false;
          for (let y = curTop; y > start; y--) {
            if (protect(x, y, z)) { stats.skipped++; continue; }
            const st = world.stateAt(x, y, z) | 0;
            if (isFillableState263(st) || isSoftState263(st)) continue;
            const name = blockNameOf(st);
            if (name === 'bedrock' || name === 'barrier') continue;
            if (world.setState(x, y, z, airState())) { stats.carved++; changed = true; }
          }
          if (changed) stats.columns++;
        }
        resetTop(x, z);
      }
    }
  }

  return stats;
}

export default {
  applyTerrainFit263,
  beardKernel,
  beardContribution,
  buryContribution,
  sampleBeardifier,
  terrainAdaptationForPiece,
  pieceBox263,
  packCell263,
  normalizeCellSet263,
  normalizeAdaptation263,
  isFillableState263,
  isSoftState263,
  BEARD_KERNEL_RADIUS,
  MAX_BURY_DISTANCE,
};
