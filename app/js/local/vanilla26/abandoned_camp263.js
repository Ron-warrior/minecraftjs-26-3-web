// vanilla26/abandoned_camp263.js — native 26.3 abandoned camp layout + paint.
//
// Data source: tests/fixtures/263-data/data/minecraft/worldgen/
//   structure/abandoned_camp_*.json, structure_set/abandoned_camp.json,
//   template_pool/abandoned_camp/{tent,camp,trees}/*.json
// Vanilla uses jigsaw templates (.nbt) which are not vendored in this repo;
// this module builds a deterministic, fixture-driven procedural equivalent:
//   * tent pool  tent/<variant>/tent_<variant>_1..10 (rng.nextInt(10)+1)
//   * camp pool  49 elements in fixture order (15 chest, 15 barrel, 15 special,
//                4 variant campsite pieces), rng.nextInt(49)
//   * trees      feature pools selected by variant, 1..3 trees (rng.nextInt(3)+1)
//   * beard_thin terrain fit under every piece column (dirt/coarse_dirt/mud/snow)
//
// RNG order (must stay in sync with rustcore/src/structures3_camp.rs):
//   rot       = rng.nextInt(4)                      -> NORTH,EAST,SOUTH,WEST
//   tentN     = rng.nextInt(10) + 1
//   campRoll  = rng.nextInt(49)
//   treeCount = rng.nextInt(3) + 1
//   per tree: key = TREE_POOLS[variant][rng.nextInt(keys.length)]
//             rng.nextInt(1)                        (tree pool has one element)
// Painting consumes no RNG.
//
// Coordinate convention (ported 1:1 by the Rust helper): pieces are painted in
// local coordinates 0..w-1, 0..h-1, 0..d-1 and transformed to world coordinates
// with the same transform as structures263.js StructurePiece263:
//   NONE/NORTH/SOUTH: wx = minX + lx
//   WEST: wx = maxX - lz ; EAST: wx = minX + lz
//   NORTH: wz = maxZ - lz ; SOUTH: wz = minZ + lz
//   WEST/EAST: wz = minZ + lx
//   y = minY + ly
// Block states with `facing` are chosen for the world-facing direction through
// `worldFacing(localFacing, orientation)` (mirror LEFT_RIGHT then CW90, the same
// orientation rule as structures263.js orientState263).

import { defaultState263, stateWith263, isAir263 } from '../../modules/shared.js';

export const CAMP_VARIANTS = [
  'bamboo_jungle', 'birch_forest', 'cherry_grove', 'dappled_forest', 'flower_forest',
  'forest', 'meadow', 'old_growth_pine_taiga', 'old_growth_birch_forest',
  'old_growth_spruce_taiga', 'pale_garden', 'savanna', 'snowy_taiga', 'sparse_jungle',
  'swamp', 'taiga', 'windswept_forest', 'wooded_badlands',
];

export const TREE_POOLS = {
  bamboo_jungle: ['bamboo'],
  birch_forest: ['birch', 'birch_bees'],
  cherry_grove: ['cherry', 'cherry_bees'],
  dappled_forest: ['oak', 'fancy_oak'],
  flower_forest: ['oak'],
  forest: ['oak', 'fancy_oak'],
  meadow: ['oak', 'fancy_oak'],
  old_growth_pine_taiga: ['pine'],
  old_growth_birch_forest: ['super_birch_bees'],
  old_growth_spruce_taiga: ['spruce'],
  pale_garden: ['pale_oak'],
  savanna: ['acacia'],
  snowy_taiga: ['spruce_on_snow'],
  sparse_jungle: ['jungle'],
  swamp: ['oak'],
  taiga: ['pine'],
  windswept_forest: ['oak', 'fancy_oak'],
  wooded_badlands: ['oak'],
};

export const TREE_PROFILES = {
  oak: { log: 'oak_log', leaves: 'oak_leaves', h: 4 },
  fancy_oak: { log: 'oak_log', leaves: 'oak_leaves', h: 5 },
  birch: { log: 'birch_log', leaves: 'birch_leaves', h: 5 },
  birch_bees: { log: 'birch_log', leaves: 'birch_leaves', h: 5, bee: true },
  super_birch_bees: { log: 'birch_log', leaves: 'birch_leaves', h: 6, bee: true },
  cherry: { log: 'cherry_log', leaves: 'cherry_leaves', h: 5 },
  cherry_bees: { log: 'cherry_log', leaves: 'cherry_leaves', h: 5, bee: true },
  pale_oak: { log: 'pale_oak_log', leaves: 'pale_oak_leaves', h: 5 },
  acacia: { log: 'acacia_log', leaves: 'acacia_leaves', h: 4 },
  jungle: { log: 'jungle_log', leaves: 'jungle_leaves', h: 6 },
  mega_jungle: { log: 'jungle_log', leaves: 'jungle_leaves', h: 6 },
  pine: { log: 'spruce_log', leaves: 'spruce_leaves', h: 6 },
  spruce: { log: 'spruce_log', leaves: 'spruce_leaves', h: 5 },
  spruce_on_snow: { log: 'spruce_log', leaves: 'spruce_leaves', h: 5 },
  mega_pine: { log: 'spruce_log', leaves: 'spruce_leaves', h: 6 },
  thick_spruce: { log: 'spruce_log', leaves: 'spruce_leaves', h: 6 },
  orange_poplar: { log: 'oak_log', leaves: 'oak_leaves', h: 5 },
  red_poplar: { log: 'oak_log', leaves: 'oak_leaves', h: 5 },
  yellow_poplar: { log: 'oak_log', leaves: 'oak_leaves', h: 5 },
  bamboo: { type: 'bamboo', log: 'bamboo', leaves: null, h: 5 },
};

// Per-variant palette and beard_thin ground blocks.
export const CAMP_STYLES = {
  bamboo_jungle: { planks: 'jungle_planks', log: 'jungle_log', woolA: 'lime_wool', woolB: 'green_wool', bed: 'white_bed', groundTop: 'grass_block', filler: 'dirt' },
  birch_forest: { planks: 'birch_planks', log: 'birch_log', woolA: 'light_gray_wool', woolB: 'white_wool', bed: 'light_gray_bed', groundTop: 'grass_block', filler: 'dirt' },
  cherry_grove: { planks: 'cherry_planks', log: 'cherry_log', woolA: 'pink_wool', woolB: 'white_wool', bed: 'white_bed', groundTop: 'grass_block', filler: 'dirt' },
  dappled_forest: { planks: 'oak_planks', log: 'oak_log', woolA: 'orange_wool', woolB: 'brown_wool', bed: 'red_bed', groundTop: 'grass_block', filler: 'dirt' },
  flower_forest: { planks: 'oak_planks', log: 'oak_log', woolA: 'pink_wool', woolB: 'magenta_wool', bed: 'red_bed', groundTop: 'grass_block', filler: 'dirt' },
  forest: { planks: 'oak_planks', log: 'oak_log', woolA: 'brown_wool', woolB: 'light_gray_wool', bed: 'white_bed', groundTop: 'grass_block', filler: 'dirt' },
  meadow: { planks: 'oak_planks', log: 'oak_log', woolA: 'yellow_wool', woolB: 'lime_wool', bed: 'white_bed', groundTop: 'grass_block', filler: 'dirt' },
  old_growth_pine_taiga: { planks: 'spruce_planks', log: 'spruce_log', woolA: 'brown_wool', woolB: 'white_wool', bed: 'white_bed', groundTop: 'podzol', filler: 'dirt' },
  old_growth_birch_forest: { planks: 'birch_planks', log: 'birch_log', woolA: 'light_gray_wool', woolB: 'white_wool', bed: 'light_gray_bed', groundTop: 'grass_block', filler: 'dirt' },
  old_growth_spruce_taiga: { planks: 'spruce_planks', log: 'spruce_log', woolA: 'brown_wool', woolB: 'white_wool', bed: 'white_bed', groundTop: 'podzol', filler: 'dirt' },
  pale_garden: { planks: 'pale_oak_planks', log: 'pale_oak_log', woolA: 'gray_wool', woolB: 'white_wool', bed: 'white_bed', groundTop: 'grass_block', filler: 'dirt' },
  savanna: { planks: 'acacia_planks', log: 'acacia_log', woolA: 'yellow_wool', woolB: 'orange_wool', bed: 'yellow_bed', groundTop: 'coarse_dirt', filler: 'coarse_dirt' },
  snowy_taiga: { planks: 'spruce_planks', log: 'spruce_log', woolA: 'white_wool', woolB: 'light_gray_wool', bed: 'white_bed', groundTop: 'snow_block', filler: 'snow_block' },
  sparse_jungle: { planks: 'jungle_planks', log: 'jungle_log', woolA: 'green_wool', woolB: 'lime_wool', bed: 'white_bed', groundTop: 'grass_block', filler: 'dirt' },
  swamp: { planks: 'oak_planks', log: 'oak_log', woolA: 'green_wool', woolB: 'brown_wool', bed: 'light_gray_bed', groundTop: 'mud', filler: 'mud' },
  taiga: { planks: 'spruce_planks', log: 'spruce_log', woolA: 'brown_wool', woolB: 'white_wool', bed: 'white_bed', groundTop: 'podzol', filler: 'dirt' },
  windswept_forest: { planks: 'oak_planks', log: 'oak_log', woolA: 'cyan_wool', woolB: 'light_gray_wool', bed: 'white_bed', groundTop: 'grass_block', filler: 'dirt' },
  wooded_badlands: { planks: 'oak_planks', log: 'oak_log', woolA: 'orange_wool', woolB: 'brown_wool', bed: 'yellow_bed', groundTop: 'coarse_dirt', filler: 'coarse_dirt' },
};

const FACINGS = ['north', 'east', 'south', 'west'];
const DIR_NAMES = ['NORTH', 'EAST', 'SOUTH', 'WEST'];

// ---- named states ---------------------------------------------------------

const NAMED_STATES = {};

function addNamed(key, block, props = null) {
  NAMED_STATES[key] = props ? [block, props] : [block, null];
}

function addDefault(name) {
  if (!NAMED_STATES[name]) addNamed(name, name, null);
}

const DEFAULT_BLOCKS = [
  'oak_planks', 'spruce_planks', 'birch_planks', 'jungle_planks', 'acacia_planks',
  'dark_oak_planks', 'cherry_planks', 'pale_oak_planks', 'bamboo_planks',
  'oak_log', 'spruce_log', 'birch_log', 'jungle_log', 'acacia_log', 'dark_oak_log',
  'cherry_log', 'pale_oak_log',
  'oak_leaves', 'spruce_leaves', 'birch_leaves', 'jungle_leaves', 'acacia_leaves',
  'dark_oak_leaves', 'cherry_leaves', 'pale_oak_leaves',
  'white_wool', 'light_gray_wool', 'gray_wool', 'black_wool', 'brown_wool', 'red_wool',
  'orange_wool', 'yellow_wool', 'lime_wool', 'green_wool', 'cyan_wool', 'light_blue_wool',
  'blue_wool', 'purple_wool', 'magenta_wool', 'pink_wool',
  'barrel', 'crafting_table', 'smoker', 'furnace', 'torch', 'bee_nest',
  'grass_block', 'dirt', 'coarse_dirt', 'podzol', 'mud', 'snow_block', 'dirt_path',
  'cave_air', 'bamboo', 'sand', 'gravel', 'stone',
];
for (const n of DEFAULT_BLOCKS) addDefault(n);

for (const f of FACINGS) {
  addNamed('chest:facing_' + f, 'chest', { facing: f, type: 'single', waterlogged: 'false' });
  addNamed('campfire:lit_' + f, 'campfire', { facing: f, lit: 'true', signal_fire: 'false', waterlogged: 'false' });
  for (const bed of ['white_bed', 'light_gray_bed', 'yellow_bed', 'red_bed']) {
    addNamed(bed + ':head_' + f, bed, { facing: f, occupied: 'false', part: 'head' });
    addNamed(bed + ':foot_' + f, bed, { facing: f, occupied: 'false', part: 'foot' });
  }
}
addNamed('lantern:ground', 'lantern', { hanging: 'false', waterlogged: 'false' });
export { NAMED_STATES };

// Every pieceType string the helper can emit (table builder adds these to the
// structure string table; rust helper resolves them with s3_str()).
const PIECE_NAMES = [];
for (const v of CAMP_VARIANTS) {
  for (let i = 1; i <= 10; i++) PIECE_NAMES.push(`abandoned_camp/tent/${v}/tent_${v}_${i}`);
  for (let i = 1; i <= 4; i++) PIECE_NAMES.push(`abandoned_camp/camp/${v}/campsite_${v}_${i}`);
}
for (let i = 1; i <= 15; i++) {
  PIECE_NAMES.push(`abandoned_camp/camp/default/campsite_default_chest_${i}`);
  PIECE_NAMES.push(`abandoned_camp/camp/default/campsite_default_barrel_${i}`);
  PIECE_NAMES.push(`abandoned_camp/camp/default/campsite_default_special_${i}`);
}
for (const key of Object.keys(TREE_PROFILES)) PIECE_NAMES.push(`abandoned_camp/trees/${key}`);
export { PIECE_NAMES };

const stateCache = new Map();
function stateFor(key) {
  let s = stateCache.get(key);
  if (s !== undefined) return s;
  const def = NAMED_STATES[key];
  if (!def) throw new Error('abandoned_camp263: unknown named state ' + key);
  s = def[1] ? stateWith263(def[0], def[1]) : defaultState263(def[0]);
  stateCache.set(key, s);
  return s;
}

// ---- helpers --------------------------------------------------------------

function floorMod(a, b) { return ((a % b) + b) % b; }

function normalizeVariant(v) {
  let s = String(v == null ? 'taiga' : v).replace(/^minecraft:/, '').replace(/^abandoned_camp_/, '');
  if (!CAMP_STYLES[s]) s = 'taiga';
  return s;
}

function orientationName(rot) { return DIR_NAMES[floorMod(rot, 4)]; }

function worldFacing(localFacing, orientation) {
  let d = String(localFacing).toUpperCase();
  if (orientation === 'SOUTH' || orientation === 'WEST') {
    if (d === 'EAST') d = 'WEST';
    else if (d === 'WEST') d = 'EAST';
  }
  if (orientation === 'WEST' || orientation === 'EAST') {
    const i = DIR_NAMES.indexOf(d);
    if (i >= 0) d = DIR_NAMES[(i + 1) % 4];
  }
  return d.toLowerCase();
}

function localToWorld(piece, lx, ly, lz) {
  const o = piece.orientation;
  const bb = piece.boundingBox;
  let wx, wz;
  if (o === 'NORTH' || o === 'SOUTH' || o === 'NONE') wx = bb.minX + lx;
  else if (o === 'WEST') wx = bb.maxX - lz;
  else wx = bb.minX + lz;
  if (o === 'NORTH') wz = bb.maxZ - lz;
  else if (o === 'SOUTH') wz = bb.minZ + lz;
  else if (o === 'WEST' || o === 'EAST') wz = bb.minZ + lx;
  else wz = bb.minZ + lz;
  return { x: wx, y: bb.minY + ly, z: wz };
}

function inChunk(chunkBB, x, y, z) {
  if (!chunkBB) return true;
  if (typeof chunkBB.isInside === 'function') return chunkBB.isInside(x, y, z);
  return x >= chunkBB.minX && x <= chunkBB.maxX
    && y >= chunkBB.minY && y <= chunkBB.maxY
    && z >= chunkBB.minZ && z <= chunkBB.maxZ;
}

function put(world, piece, lx, ly, lz, key, chunkBB, onlyAir = false) {
  const p = localToWorld(piece, lx, ly, lz);
  if (!inChunk(chunkBB, p.x, p.y, p.z)) return;
  if (onlyAir) {
    const cur = world.stateAt ? world.stateAt(p.x, p.y, p.z) : 0;
    if (!(cur === 0 || cur === undefined || cur === null || isAir263(cur))) return;
  }
  world.setState(p.x, p.y, p.z, stateFor(key));
}

function rotateOffset(dx, dz, rot) {
  const r = floorMod(rot, 4);
  if (r === 1) return [-dz, dx];
  if (r === 2) return [-dx, -dz];
  if (r === 3) return [dz, -dx];
  return [dx, dz];
}

const DIR_VEC = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const TREE_OFFSETS = [[22, 2], [-16, 20], [18, -18], [-20, -12]];

function campLocations(variant) {
  const out = [];
  for (let i = 1; i <= 15; i++) out.push(`abandoned_camp/camp/default/campsite_default_chest_${i}`);
  for (let i = 1; i <= 15; i++) out.push(`abandoned_camp/camp/default/campsite_default_barrel_${i}`);
  for (let i = 1; i <= 15; i++) out.push(`abandoned_camp/camp/default/campsite_default_special_${i}`);
  for (let i = 1; i <= 4; i++) out.push(`abandoned_camp/camp/${variant}/campsite_${variant}_${i}`);
  return out;
}

// ---- painting -------------------------------------------------------------

function applyBeardThin(world, piece, chunkBB, style, heightAt) {
  if (typeof heightAt !== 'function') return;
  const bb = piece.boundingBox;
  for (let z = bb.minZ; z <= bb.maxZ; z++) {
    for (let x = bb.minX; x <= bb.maxX; x++) {
      if (!inChunk(chunkBB, x, bb.minY, z)) continue;
      const h = heightAt(x, z, 'surface');
      if (!Number.isFinite(h)) continue;
      if (bb.minY > h) {
        for (let y = h; y < bb.minY; y++) {
          if (!inChunk(chunkBB, x, y, z)) continue;
          const key = y === bb.minY - 1 ? style.groundTop : style.filler;
          world.setState(x, y, z, stateFor(key));
        }
      }
    }
  }
}

function paintTent(world, piece, chunkBB, style) {
  const ori = piece.orientation;
  // floor (local 9x9 at ly=0)
  for (let lx = 0; lx < 9; lx++) for (let lz = 0; lz < 9; lz++) {
    put(world, piece, lx, 0, lz, style.planks, chunkBB);
  }
  // interior air (local 1..7, ly 1..3)
  for (let ly = 1; ly <= 3; ly++) for (let lx = 1; lx <= 7; lx++) for (let lz = 1; lz <= 7; lz++) {
    put(world, piece, lx, ly, lz, 'cave_air', chunkBB);
  }
  const topAt = (lx) => {
    const d = Math.abs(lx - 4);
    if (d <= 1) return 4;
    if (d <= 3) return 3;
    return 2;
  };
  // side walls
  for (let lz = 0; lz < 9; lz++) {
    for (let ly = 1; ly <= 2; ly++) {
      put(world, piece, 0, ly, lz, style.woolB, chunkBB);
      put(world, piece, 8, ly, lz, style.woolB, chunkBB);
    }
  }
  // gable ends + stepped roof
  for (let lx = 0; lx < 9; lx++) {
    const top = topAt(lx);
    for (let ly = 1; ly <= top; ly++) {
      put(world, piece, lx, ly, 0, style.woolA, chunkBB);
      put(world, piece, lx, ly, 8, style.woolA, chunkBB);
    }
    for (let lz = 0; lz < 9; lz++) {
      put(world, piece, lx, top, lz, style.woolA, chunkBB);
    }
  }
  // corner posts + ridge pole
  for (const [lx, lz] of [[0, 0], [0, 8], [8, 0], [8, 8]]) {
    for (let ly = 1; ly <= 3; ly++) put(world, piece, lx, ly, lz, style.log, chunkBB);
  }
  for (let lz = 0; lz < 9; lz++) put(world, piece, 4, 4, lz, style.log, chunkBB);
  // doorway in the lz=0 gable (local lx 3..5, ly 1..2)
  for (let lx = 3; lx <= 5; lx++) for (let ly = 1; ly <= 2; ly++) {
    put(world, piece, lx, ly, 0, 'cave_air', chunkBB);
  }
  // bed inside: foot at lz=3, head at lz=4
  const bedFacing = worldFacing('SOUTH', ori);
  put(world, piece, 6, 1, 3, style.bed + ':foot_' + bedFacing, chunkBB);
  put(world, piece, 6, 1, 4, style.bed + ':head_' + bedFacing, chunkBB);
  // interior torch
  put(world, piece, 2, 2, 2, 'torch', chunkBB);
}

function paintCamp(world, piece, chunkBB, style, campLoc) {
  const ori = piece.orientation;
  // platform 9x9 at ly=0
  for (let lx = 2; lx <= 10; lx++) for (let lz = 2; lz <= 10; lz++) {
    put(world, piece, lx, 0, lz, 'dirt_path', chunkBB);
  }
  for (let ly = 1; ly <= 2; ly++) {
    for (const [lx, lz] of [[2, 2], [2, 10], [10, 2], [10, 10]]) {
      put(world, piece, lx, ly, lz, style.log, chunkBB);
    }
  }
  // campfire + log seats at local (6,1,6)
  const fireFacing = worldFacing('SOUTH', ori);
  put(world, piece, 6, 1, 6, 'campfire:lit_' + fireFacing, chunkBB);
  for (const [lx, lz] of [[5, 6], [7, 6], [6, 5], [6, 7]]) {
    put(world, piece, lx, 1, lz, style.log, chunkBB);
  }
  const name = String(campLoc || '');
  if (name.includes('_chest_')) {
    put(world, piece, 9, 1, 4, 'chest:facing_' + worldFacing('SOUTH', ori), chunkBB);
  } else if (name.includes('_barrel_')) {
    put(world, piece, 9, 1, 4, 'barrel', chunkBB);
  } else {
    // special / variant campsite piece: small work area
    put(world, piece, 4, 1, 4, 'crafting_table', chunkBB);
    put(world, piece, 8, 1, 4, 'smoker', chunkBB);
    put(world, piece, 4, 1, 8, 'furnace', chunkBB);
  }
  put(world, piece, 4, 1, 3, 'lantern:ground', chunkBB);
  put(world, piece, 8, 1, 8, 'torch', chunkBB);
}

function paintTree(world, piece, chunkBB, profile) {
  const h = profile.h;
  if (profile.type === 'bamboo') {
    for (let ly = 0; ly < h; ly++) put(world, piece, 2, ly, 2, 'bamboo', chunkBB);
    for (const [lx, lz, hh] of [[1, 2, h - 1], [3, 2, h - 1], [2, 1, h - 1], [2, 3, h - 1]]) {
      for (let ly = 0; ly < hh; ly++) put(world, piece, lx, ly, lz, 'bamboo', chunkBB);
    }
    return;
  }
  // trunk
  for (let ly = 0; ly < h; ly++) put(world, piece, 2, ly, 2, profile.log, chunkBB);
  if (profile.bee) put(world, piece, 2, h - 2, 2, 'bee_nest', chunkBB);
  // canopy: radius 2 on the two lower layers, radius 1 on the top layer
  for (let dy = h - 2; dy <= h; dy++) {
    const r = dy === h ? 1 : 2;
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        if (r === 2 && Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
        put(world, piece, 2 + dx, dy, 2 + dz, profile.leaves, chunkBB, true);
      }
    }
  }
  // top center leaf is always air; the trunk stops at h-1 so it writes there.
}

// ---- pieces ---------------------------------------------------------------

function makePiece(pieceType, orientation, genDepth, bb) {
  const p = {
    pieceType,
    orientation,
    genDepth: genDepth | 0,
    boundingBox: bb,
    // convenience accessors for callers that treat helper pieces as structure pieces
    getBoundingBox() { return p.boundingBox; },
    getOrientation() { return p.orientation; },
    getGenDepth() { return p.genDepth; },
  };
  p.postProcess = (world, random, chunkBB) => { p._paint(world, chunkBB); };
  return p;
}

function boxAround(cx, y0, cz, half, height) {
  return {
    minX: cx - half, minY: y0, minZ: cz - half,
    maxX: cx + half, maxY: y0 + height - 1, maxZ: cz + half,
  };
}

/**
 * Generate the abandoned camp for one chunk.
 * @param {object} opts
 * @param {string} opts.variant camp variant without prefix (e.g. 'taiga')
 * @param {number} opts.cx
 * @param {number} opts.cz
 * @param {number} opts.startY surface height (WORLD_SURFACE_WG)
 * @param {object} opts.rng StructureRandom-like {nextInt(bound)}
 * @param {(x:number,z:number,mode?:string)=>number} [opts.heightAt]
 * @returns {{boundingBox:object,pieces:object[]}}
 */
export function generateAbandonedCamp(opts) {
  const o = opts || {};
  const variant = normalizeVariant(o.variant);
  const style = CAMP_STYLES[variant];
  const cx = o.cx | 0;
  const cz = o.cz | 0;
  const startY = Number.isFinite(o.startY) ? (o.startY | 0) : 64;
  const rng = o.rng;
  if (!rng || typeof rng.nextInt !== 'function') {
    throw new Error('abandoned_camp263: rng with nextInt(bound) is required');
  }
  const centerX = cx * 16 + 8;
  const centerZ = cz * 16 + 8;
  const heightAt = o.heightAt;

  // RNG order is shared with rustcore/src/structures3_camp.rs.
  const rot = rng.nextInt(4);
  const tentN = rng.nextInt(10) + 1;
  const campRoll = rng.nextInt(49);
  const treeCount = rng.nextInt(3) + 1;
  const ori = orientationName(rot);

  const pieces = [];

  // 1. tent start piece (9x5x9)
  const tentId = `abandoned_camp/tent/${variant}/tent_${variant}_${tentN}`;
  const tentBB = boxAround(centerX, startY, centerZ, 4, 5);
  const tent = makePiece(tentId, ori, 0, tentBB);
  tent._paint = (world, chunkBB) => {
    applyBeardThin(world, tent, chunkBB, style, heightAt);
    paintTent(world, tent, chunkBB, style);
  };
  pieces.push(tent);

  // 2. camp piece (13x3x13) 12 blocks away along (rot+2)%4
  const locs = campLocations(variant);
  const campLoc = locs[campRoll < locs.length ? campRoll : (campRoll % locs.length)];
  const back = DIR_VEC[(rot + 2) % 4];
  const campCx = centerX + back[0] * 12;
  const campCz = centerZ + back[1] * 12;
  const campBB = boxAround(campCx, startY, campCz, 6, 3);
  const camp = makePiece(campLoc, ori, 1, campBB);
  camp._paint = (world, chunkBB) => {
    applyBeardThin(world, camp, chunkBB, style, heightAt);
    paintCamp(world, camp, chunkBB, style, campLoc);
  };
  pieces.push(camp);

  // 3. trees (5x7x5 each)
  const keys = TREE_POOLS[variant] || ['oak'];
  for (let i = 0; i < treeCount; i++) {
    const key = keys[rng.nextInt(keys.length)];
    rng.nextInt(1); // tree pool fixture has exactly one feature element
    const profile = TREE_PROFILES[key] || TREE_PROFILES.oak;
    const off = TREE_OFFSETS[i % TREE_OFFSETS.length];
    const [rx, rz] = rotateOffset(off[0], off[1], rot);
    const tx = centerX + rx;
    const tz = centerZ + rz;
    let ty = startY;
    if (typeof heightAt === 'function') {
      const h = heightAt(tx, tz, 'surface');
      if (Number.isFinite(h)) ty = h | 0;
    }
    const treeId = `abandoned_camp/trees/${key}`;
    const treeBB = boxAround(tx, ty, tz, 2, 7);
    const tree = makePiece(treeId, ori, 1, treeBB);
    tree._paint = (world, chunkBB) => {
      applyBeardThin(world, tree, chunkBB, style, heightAt);
      paintTree(world, tree, chunkBB, profile);
    };
    pieces.push(tree);
  }

  const bb = {
    minX: Math.min(...pieces.map((p) => p.boundingBox.minX)),
    minY: Math.min(...pieces.map((p) => p.boundingBox.minY)),
    minZ: Math.min(...pieces.map((p) => p.boundingBox.minZ)),
    maxX: Math.max(...pieces.map((p) => p.boundingBox.maxX)),
    maxY: Math.max(...pieces.map((p) => p.boundingBox.maxY)),
    maxZ: Math.max(...pieces.map((p) => p.boundingBox.maxZ)),
  };
  return { boundingBox: bb, pieces, variant };
}

export default generateAbandonedCamp;
