// vanilla26/structures263.js — native 26.3 structure pipeline (mineshaft).
//
// Ports the pieces of Java 26.3 used by the abandoned mineshaft, verified
// against the decompiled classes:
//   MineshaftStructure (+ Type), MineshaftPieces (Room/Corridor/Crossing/
//   Stairs/MineShaftPiece), StructurePiece/PiecesBuilder/BoundingBox,
//   StructureStart.placeInChunk, RandomSpreadStructurePlacement +
//   FrequencyReductionMethod.LEGACY_TYPE_3 and ChunkGenerator
//   .createStructures/tryGenerateStructure (weighted structure selection).
//
// No Mojang bytes are vendored: structure/structure_set JSON, biome tags and
// the block palette are passed in by the caller.

import { CarverRandom } from './carver263.js';
import { generateTrialChambers } from './trial_chambers263.js';
import { generateAbandonedCamp } from './abandoned_camp263.js';
import {
  createOceanMonumentStart263, oceanMonumentSurroundingCheck263,
  REQUIRED_OCEAN_MONUMENT_SURROUNDING_TAG,
} from './ocean-monument263.js';
import { JavaRandom } from '../../modules/shared.js';
import {
  blockForState, defaultState263, isAir263, properties263, valueOfState263, stateWith263,
} from '../../modules/shared.js';
import {
  getStructureDef, getStructureSet, listStructureSetIds, listStructureIds, hasTemplatePack,
  tryLoadDefaultPackNode,
} from './template263.js';

const chunkKey = (cx, cz) => cx + ',' + cz;
let STRUCT_SEED = 0;

// ---- random -----------------------------------------------------------

/** WorldgenRandom over LegacyRandomSource (structures use the LCG, not Xoroshiro). */
export class StructureRandom extends CarverRandom {
  nextBoolean() { return this.r.nextBoolean(); }
  nextDouble() { return this.r.nextDouble(); }
  setFeatureSeed(seed, index, step) {
    const v = BigInt.asIntN(64, BigInt(STRUCT_SEED) + BigInt(index | 0) + BigInt((10000 * (step | 0)) | 0));
    this.setSeed(v);
  }
}

// ---- directions -------------------------------------------------------

const AXIS = { NORTH: 'z', SOUTH: 'z', WEST: 'x', EAST: 'x' };
const OPPOSITE = { NORTH: 'SOUTH', SOUTH: 'NORTH', WEST: 'EAST', EAST: 'WEST' };
const HORIZONTAL = ['NORTH', 'EAST', 'SOUTH', 'WEST'];

// ---- block-state rotation --------------------------------------------
// StructurePiece applies Mirror.LEFT_RIGHT then Rotation.CLOCKWISE_90 to every
// placed state (mirror first); the mirror/rotation come from the orientation:
//   SOUTH mirror, WEST mirror+CW90, EAST CW90, NORTH none.
const ORIENTATION_MIRROR = { SOUTH: true, WEST: true, EAST: false, NORTH: false };
const ORIENTATION_CW90 = { SOUTH: false, WEST: true, EAST: true, NORTH: false };

function rotateDirCW(dir) {
  const i = HORIZONTAL.indexOf(dir);
  return i < 0 ? dir : HORIZONTAL[(i + 1) % 4];
}

function rotateDir180(dir) {
  return OPPOSITE[dir] || dir;
}

// Mirror.LEFT_RIGHT swaps east/west, keeps north/south and the axis.
function mirrorDirection(dir) {
  if (dir === 'EAST') return 'WEST';
  if (dir === 'WEST') return 'EAST';
  return dir;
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

/** Returns state rotated/mirrored for a piece orientation (may return input). */
export function orientState263(state, orientation) {
  if (!orientation) return state;
  const block = blockForState(state);
  if (!block) return state;
  const props = {};
  for (const p of block.states) props[p.name] = valueOfState263(state, p.name);
  let changed = false;
  const doMirror = ORIENTATION_MIRROR[orientation];
  const doRotate = ORIENTATION_CW90[orientation];
  const apply = (fn) => { changed = true; fn(); };
  const rotFacing = (dir) => (doMirror ? mirrorDirection(dir) : dir);
  const applyFacing = (value) => {
    let v = value;
    if (doMirror) v = rotFacing(v);
    if (doRotate) v = rotateDirCW(v);
    return v;
  };
  // CrossCollisionBlock / fence-like connections (north/east/south/west).
  if (props.north !== undefined && props.east !== undefined && props.south !== undefined && props.west !== undefined) {
    const old = { north: props.north === 'true', east: props.east === 'true', south: props.south === 'true', west: props.west === 'true' };
    const out = {};
    for (const dir of HORIZONTAL) {
      // Find the old direction that lands on `dir`.
      let src = dir;
      if (doRotate) src = HORIZONTAL[(HORIZONTAL.indexOf(src) + 3) % 4];
      if (doMirror) src = mirrorDirection(src);
      out[dir.toLowerCase()] = old[src.toLowerCase()];
    }
    Object.assign(props, out);
    changed = true;
  }
  if (typeof props.facing === 'string') {
    const v = applyFacing(props.facing);
    if (v !== props.facing) { props.facing = v; changed = true; }
  }
  if (typeof props.axis === 'string' && props.axis !== 'y') {
    const v = doRotate ? (props.axis === 'x' ? 'z' : 'x') : props.axis;
    if (v !== props.axis) { props.axis = v; changed = true; }
  }
  if (typeof props.shape === 'string' && RAIL_SHAPE_CW[props.shape]) {
    let v = props.shape;
    if (doMirror) v = RAIL_SHAPE_MIRROR[v];
    if (doRotate) v = RAIL_SHAPE_CW[v];
    if (v !== props.shape) { props.shape = v; changed = true; }
  }
  return changed ? stateWith263(block.name, props) : state;
}
const ALL_DIRECTIONS = ['DOWN', 'UP', 'NORTH', 'SOUTH', 'WEST', 'EAST'];
const DIR_VEC = {
  DOWN: [0, -1, 0], UP: [0, 1, 0], NORTH: [0, 0, -1], SOUTH: [0, 0, 1], WEST: [-1, 0, 0], EAST: [1, 0, 0],
};

// ---- bounding box -----------------------------------------------------

export class BoundingBox263 {
  constructor(minX, minY, minZ, maxX, maxY, maxZ) {
    this.minX = Math.min(minX, maxX);
    this.minY = Math.min(minY, maxY);
    this.minZ = Math.min(minZ, maxZ);
    this.maxX = Math.max(minX, maxX);
    this.maxY = Math.max(minY, maxY);
    this.maxZ = Math.max(minZ, maxZ);
  }

  static encapsulate(boxes) {
    let b = null;
    for (const box of boxes) {
      if (!b) { b = new BoundingBox263(box.minX, box.minY, box.minZ, box.maxX, box.maxY, box.maxZ); continue; }
      b.minX = Math.min(b.minX, box.minX); b.minY = Math.min(b.minY, box.minY); b.minZ = Math.min(b.minZ, box.minZ);
      b.maxX = Math.max(b.maxX, box.maxX); b.maxY = Math.max(b.maxY, box.maxY); b.maxZ = Math.max(b.maxZ, box.maxZ);
    }
    return b;
  }

  move(dx, dy, dz) {
    this.minX += dx; this.maxX += dx;
    this.minY += dy; this.maxY += dy;
    this.minZ += dz; this.maxZ += dz;
  }

  getXSpan() { return this.maxX - this.minX + 1; }
  getYSpan() { return this.maxY - this.minY + 1; }
  getZSpan() { return this.maxZ - this.minZ + 1; }

  getCenter() {
    return {
      x: this.minX + Math.floor((this.maxX - this.minX + 1) / 2),
      y: this.minY + Math.floor((this.maxY - this.minY + 1) / 2),
      z: this.minZ + Math.floor((this.maxZ - this.minZ + 1) / 2),
    };
  }

  intersects(o) {
    return this.maxX >= o.minX && this.minX <= o.maxX && this.maxZ >= o.minZ && this.minZ <= o.maxZ
      && this.maxY >= o.minY && this.minY <= o.maxY;
  }

  isInside(x, y, z) {
    return x >= this.minX && x <= this.maxX && z >= this.minZ && z <= this.maxZ && y >= this.minY && y <= this.maxY;
  }
}

// ---- block helpers ----------------------------------------------------

const NAMESPACE = 'minecraft:';

function stateOf(name, props) {
  if (props) return stateWith263(name, props);
  return defaultState263(name);
}

function blockName(state) {
  const b = blockForState(state);
  return b ? b.name : '';
}

function isSolid(state) {
  const b = blockForState(state);
  return !!b && b.boundingBox === 'block';
}

const FALLING = new Set(['sand', 'red_sand', 'gravel', 'suspicious_sand', 'suspicious_gravel']);

function isLiquidState(state) {
  const name = blockName(state);
  if (name === 'water' || name === 'lava' || name === 'bubble_column') return true;
  return false;
}

function isReplaceableByStructures(state) {
  const name = blockName(state);
  return isAir263(state) || isLiquidState(state) || name === 'glow_lichen' || name === 'seagrass' || name === 'tall_seagrass';
}

// ---- pieces -----------------------------------------------------------

class StructurePiecesBuilder {
  constructor() {
    this.pieces = [];
  }

  addPiece(piece) { this.pieces.push(piece); }

  getBoundingBox() { return BoundingBox263.encapsulate(this.pieces.map((p) => p.boundingBox)); }

  findCollisionPiece(box) {
    for (const piece of this.pieces) if (piece.boundingBox.intersects(box)) return piece;
    return null;
  }

  offsetPiecesVertically(dy) {
    for (const piece of this.pieces) piece.move(0, dy, 0);
  }

  moveBelowSeaLevel(seaLevel, minY, random, offset) {
    const maxY = seaLevel - offset;
    const bb = this.getBoundingBox();
    let y1Pos = bb.getYSpan() + minY + 1;
    if (y1Pos < maxY) y1Pos += random.nextInt(maxY - y1Pos);
    const dy = y1Pos - bb.maxY;
    this.offsetPiecesVertically(dy);
    return dy;
  }
}

class StructurePiece263 {
  constructor(type, genDepth, boundingBox, orientation = null) {
    this.pieceType = type;
    this.genDepth = genDepth | 0;
    this.boundingBox = boundingBox;
    this.orientation = orientation;
  }

  setOrientation(direction) { this.orientation = direction; }
  getOrientation() { return this.orientation; }
  getGenDepth() { return this.genDepth; }
  getBoundingBox() { return this.boundingBox; }

  move(dx, dy, dz) { this.boundingBox.move(dx, dy, dz); }

  getWorldX(x, z) {
    switch (this.orientation) {
      case 'NORTH': case 'SOUTH': return this.boundingBox.minX + x;
      case 'WEST': return this.boundingBox.maxX - z;
      case 'EAST': return this.boundingBox.minX + z;
      default: return x;
    }
  }

  getWorldY(y) {
    return this.orientation == null ? y : y + this.boundingBox.minY;
  }

  getWorldZ(x, z) {
    switch (this.orientation) {
      case 'NORTH': return this.boundingBox.maxZ - z;
      case 'SOUTH': return this.boundingBox.minZ + z;
      case 'WEST': case 'EAST': return this.boundingBox.minZ + x;
      default: return z;
    }
  }

  canBeReplaced(world, x, y, z, chunkBB) { return true; }

  placeBlock(world, state, x, y, z, chunkBB) {
    const wx = this.getWorldX(x, z), wy = this.getWorldY(y), wz = this.getWorldZ(x, z);
    if (!chunkBB.isInside(wx, wy, wz)) return;
    if (!this.canBeReplaced(world, x, y, z, chunkBB)) return;
    const oriented = orientState263(state, this.orientation);
    world.setState(wx, wy, wz, oriented);
    if (world.noteStructureShape) world.noteStructureShape(wx, wy, wz, oriented);
  }

  getBlock(world, x, y, z, chunkBB) {
    const wx = this.getWorldX(x, z), wy = this.getWorldY(y), wz = this.getWorldZ(x, z);
    if (!chunkBB.isInside(wx, wy, wz)) return 0;
    return world.stateAt(wx, wy, wz);
  }

  isInterior(world, x, y, z, chunkBB) {
    const wx = this.getWorldX(x, z), wy = this.getWorldY(y + 1), wz = this.getWorldZ(x, z);
    if (!chunkBB.isInside(wx, wy, wz)) return false;
    return wy < this.heightAt(world, wx, wz);
  }

  heightAt(world, x, z) { return world.heightAt(x, z, 'OCEAN_FLOOR_WG'); }

  generateBox(world, chunkBB, x0, y0, z0, x1, y1, z1, edgeState, fillState, skipAir) {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) {
          if (skipAir && isAir263(this.getBlock(world, x, y, z, chunkBB))) continue;
          if (y === y0 || y === y1 || x === x0 || x === x1 || z === z0 || z === z1) {
            this.placeBlock(world, edgeState, x, y, z, chunkBB);
          } else {
            this.placeBlock(world, fillState, x, y, z, chunkBB);
          }
        }
      }
    }
  }

  generateMaybeBox(world, chunkBB, random, probability, x0, y0, z0, x1, y1, z1, edgeState, fillState, skipAir, hasToBeInside) {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) {
          if (random.nextFloat() > probability) continue;
          if (skipAir && isAir263(this.getBlock(world, x, y, z, chunkBB))) continue;
          if (hasToBeInside && !this.isInterior(world, x, y, z, chunkBB)) continue;
          if (y === y0 || y === y1 || x === x0 || x === x1 || z === z0 || z === z1) {
            this.placeBlock(world, edgeState, x, y, z, chunkBB);
          } else {
            this.placeBlock(world, fillState, x, y, z, chunkBB);
          }
        }
      }
    }
  }

  maybeGenerateBlock(world, chunkBB, random, probability, x, y, z, state) {
    if (random.nextFloat() < probability) this.placeBlock(world, state, x, y, z, chunkBB);
  }

  generateUpperHalfSphere(world, chunkBB, x0, y0, z0, x1, y1, z1, fillState, skipAir) {
    const diagX = x1 - x0 + 1;
    const diagY = y1 - y0 + 1;
    const diagZ = z1 - z0 + 1;
    const cx = x0 + diagX / 2;
    const cz = z0 + diagZ / 2;
    for (let y = y0; y <= y1; y++) {
      const ny = (y - y0) / diagY;
      for (let x = x0; x <= x1; x++) {
        const nx = (x - cx) / (diagX * 0.5);
        for (let z = z0; z <= z1; z++) {
          if (skipAir && isAir263(this.getBlock(world, x, y, z, chunkBB))) continue;
          const nz = (z - cz) / (diagZ * 0.5);
          if (nx * nx + ny * ny + nz * nz <= 1.05) this.placeBlock(world, fillState, x, y, z, chunkBB);
        }
      }
    }
  }
}

// Item 12: procedural ocean monument. 26.3 has no monument .nbt templates
// (OceanMonumentPieces is generated in code), so this lays out the real
// 58x23x58 footprint at y39..61 with prismarine brick shell, dark prismarine
// frame/corners, sea lantern windows, four water entrances, flooded interior,
// four sponge wings, pillars and a gold-core treasure room. It is still a
// procedural approximation (no vanilla room graph/RNG), never a template.
function paintMonument263(world, bb, chunkBB) {
  const x0 = bb.minX, y0 = bb.minY, z0 = bb.minZ;
  const darkS = stateOf('dark_prismarine'), brickS = stateOf('prismarine_bricks');
  const roughS = stateOf('prismarine'), lanternS = stateOf('sea_lantern');
  const goldS = stateOf('gold_block'), spongeS = stateOf('sponge'), waterS = stateOf('water');
  const put = (rx, ry, rz, st) => {
    const x = x0 + rx, y = y0 + ry, z = z0 + rz;
    if (chunkBB && !chunkBB.isInside(x, y, z)) return;
    world.setState(x, y, z, st);
  };
  const rough = (rx, ry, rz) => ((rx * 7 + ry * 13 + rz * 17) & 15) === 0;
  // base slab (y 0)
  for (let rx = 0; rx < 58; rx++) for (let rz = 0; rz < 58; rz++) {
    const corner = (rx < 6 || rx > 51) && (rz < 6 || rz > 51);
    put(rx, 0, rz, corner ? darkS : brickS);
  }
  // outer walls (thickness 4, y 1..20) with four water entrances and interior water
  for (let ry = 1; ry <= 20; ry++) for (let rx = 0; rx < 58; rx++) for (let rz = 0; rz < 58; rz++) {
    const edge = rx < 4 || rx > 53 || rz < 4 || rz > 53;
    if (!edge) { put(rx, ry, rz, waterS); continue; }
    const ns = rz < 4 || rz > 53;
    const opening = ((ns && rx >= 27 && rx <= 30) || (!ns && rz >= 27 && rz <= 30)) && ry >= 7 && ry <= 13;
    if (opening) { put(rx, ry, rz, waterS); continue; }
    const u = ns ? rx : rz;
    const corner = (rx < 8 || rx > 49) && (rz < 8 || rz > 49);
    const darkBand = corner || ry === 1 || ry >= 19 || (u % 10 === 4) || (u % 10 === 5);
    const lantern = !darkBand && (u % 12 === 8) && (ry === 4 || ry === 10 || ry === 16);
    put(rx, ry, rz, darkBand ? darkS : lantern ? lanternS : (rough(rx, ry, rz) ? roughS : brickS));
  }
  // entrance arches: dark prismarine frames + lanterns on all four sides
  for (let x = 25; x <= 32; x++) for (let y = 6; y <= 14; y++) {
    const open = x >= 27 && x <= 30 && y >= 7 && y <= 13;
    if (open) continue;
    for (let z = 0; z <= 3; z++) { put(x, y, z, darkS); put(x, y, 57 - z, darkS); }
  }
  for (let z = 25; z <= 32; z++) for (let y = 6; y <= 14; y++) {
    const open = z >= 27 && z <= 30 && y >= 7 && y <= 13;
    if (open) continue;
    for (let x = 0; x <= 3; x++) { put(x, y, z, darkS); put(57 - x, y, z, darkS); }
  }
  put(26, 15, 1, lanternS); put(31, 15, 1, lanternS); put(26, 15, 56, lanternS); put(31, 15, 56, lanternS);
  put(1, 15, 26, lanternS); put(1, 15, 31, lanternS); put(56, 15, 26, lanternS); put(56, 15, 31, lanternS);
  // tiered roof (y 21 full, y 22 inset)
  for (let rx = 0; rx < 58; rx++) for (let rz = 0; rz < 58; rz++) {
    const edge = rx < 4 || rx > 53 || rz < 4 || rz > 53;
    const lantern = !edge && rx % 8 === 5 && rz % 8 === 5;
    put(rx, 21, rz, edge ? darkS : lantern ? lanternS : (rough(rx, 21, rz) ? roughS : brickS));
  }
  for (let rx = 7; rx <= 50; rx++) for (let rz = 7; rz <= 50; rz++) {
    const edge = rx === 7 || rx === 50 || rz === 7 || rz === 50;
    const lantern = (rx === 28 || rx === 29) && (rz === 28 || rz === 29);
    put(rx, 22, rz, edge ? darkS : lantern ? lanternS : brickS);
  }
  // four corner sponge wings
  const rooms = [[14, 14], [43, 14], [14, 43], [43, 43]];
  for (const [ccx, ccz] of rooms) {
    for (let rx = ccx - 6; rx <= ccx + 6; rx++) for (let rz = ccz - 6; rz <= ccz + 6; rz++) {
      put(rx, 6, rz, darkS);
      put(rx, 15, rz, darkS);
      for (let ry = 7; ry <= 14; ry++) {
        const wall = rx === ccx - 6 || rx === ccx + 6 || rz === ccz - 6 || rz === ccz + 6;
        if (!wall) { put(rx, ry, rz, waterS); continue; }
        const corner = (rx === ccx - 6 || rx === ccx + 6) && (rz === ccz - 6 || rz === ccz + 6);
        const doorway = ry >= 8 && ry <= 11 && (
          (rx === ccx + (ccx < 28 ? 6 : -6) && (rz === ccz - 1 || rz === ccz)) ||
          (rz === ccz + (ccz < 28 ? 6 : -6) && (rx === ccx - 1 || rx === ccx)));
        put(rx, ry, rz, doorway ? waterS : corner ? darkS : brickS);
      }
    }
    put(ccx, 15, ccz, lanternS);
    put(ccx, 8, ccz, spongeS); put(ccx + 1, 8, ccz, spongeS); put(ccx, 9, ccz, spongeS);
  }
  // central gold-core treasure room
  for (let rx = 22; rx <= 35; rx++) for (let rz = 22; rz <= 35; rz++) {
    put(rx, 10, rz, darkS);
    put(rx, 18, rz, darkS);
  }
  for (let ry = 11; ry <= 17; ry++) for (let rx = 22; rx <= 35; rx++) for (let rz = 22; rz <= 35; rz++) {
    const wall = rx === 22 || rx === 35 || rz === 22 || rz === 35;
    if (!wall) { put(rx, ry, rz, waterS); continue; }
    const corner = (rx === 22 || rx === 35) && (rz === 22 || rz === 35);
    const doorway = ry >= 13 && ry <= 15 && (
      ((rx === 22 || rx === 35) && rz >= 27 && rz <= 30) ||
      ((rz === 22 || rz === 35) && rx >= 27 && rx <= 30));
    put(rx, ry, rz, doorway ? waterS : corner ? darkS : brickS);
  }
  for (const [lx, lz] of [[22, 22], [22, 35], [35, 22], [35, 35]]) put(lx, 18, lz, lanternS);
  for (let gy = 11; gy <= 12; gy++) for (let rx = 28; rx <= 29; rx++) for (let rz = 28; rz <= 29; rz++) put(rx, gy, rz, goldS);
  put(28, 13, 28, lanternS); put(29, 13, 29, lanternS);
  // four dark prismarine pillars with lanterns
  for (const [px, pz] of [[21, 12], [36, 12], [21, 45], [36, 45]]) {
    for (let ry = 1; ry <= 20; ry++) put(px, ry, pz, (ry === 9 || ry === 16) ? lanternS : darkS);
  }
}

function paintStructure(kind, piece, world, random, bb, chunkBB) {
  const minX = bb.minX, minY = bb.minY, minZ = bb.minZ;
  const maxX = bb.maxX, maxY = bb.maxY, maxZ = bb.maxZ;
  const cx = Math.floor((minX + maxX) / 2);
  const cz = Math.floor((minZ + maxZ) / 2);
  const pillars = (blockName) => {
    for (const [x, z] of [[minX, minZ], [minX, maxZ], [maxX, minZ], [maxX, maxZ]]) {
      for (let y = minY; y <= maxY; y++) world.setState(x, y, z, stateOf(blockName));
    }
  };
  switch (kind) {
    case 'desert':
      piece.generateBox(world, bb, minX, minY, minZ, maxX, maxY, maxZ, stateOf('cut_sandstone'), stateOf('sandstone'), false);
      break;
    case 'shipwreck':
      piece.generateBox(world, bb, minX, minY, minZ, maxX, maxY, maxZ, stateOf('spruce_stairs'), stateOf('oak_planks'), false);
      break;
    case 'buried_treasure':
      piece.generateBox(world, bb, minX, minY, minZ, maxX, maxY, maxZ, stateOf('sandstone'), stateOf('sand'), false);
      world.setState(cx, minY, cz, stateOf('chest'));
      break;
    case 'jungle':
      piece.generateBox(world, bb, minX, minY, minZ, maxX, maxY, maxZ, stateOf('mossy_cobblestone'), stateOf('stone_bricks'), false);
      break;
    case 'igloo':
      piece.generateBox(world, bb, minX, minY, minZ, maxX, maxY, maxZ, stateOf('snow_block'), stateOf('snow_block'), false);
      piece.generateBox(world, bb, minX, minY, minZ, maxX, minY, maxZ, stateOf('stone_bricks'), stateOf('stone_bricks'), false);
      break;
    case 'swamp':
      piece.generateBox(world, bb, minX, minY, minZ, maxX, maxY, maxZ, stateOf('oak_fence'), stateOf('oak_planks'), false);
      pillars('oak_log');
      break;
    case 'monument':
      paintMonument263(world, bb, chunkBB);
      break;
    case 'ocean_ruin':
      piece.generateBox(world, bb, minX, minY, minZ, maxX, maxY, maxZ, stateOf('stone_bricks'), stateOf('cobblestone'), false);
      break;
    case 'ruined_portal':
      piece.generateBox(world, bb, minX, minY, minZ, maxX, maxY, maxZ, stateOf('obsidian'), stateOf('obsidian'), false);
      world.setState(minX, minY, minZ, stateOf('crying_obsidian'));
      world.setState(maxX, minY, minZ, stateOf('crying_obsidian'));
      world.setState(minX, minY, maxZ, stateOf('crying_obsidian'));
      world.setState(maxX, minY, maxZ, stateOf('crying_obsidian'));
      break;
    case 'pillager_outpost':
      piece.generateBox(world, bb, minX, minY, minZ, maxX, maxY, maxZ, stateOf('cobblestone'), stateOf('oak_planks'), false);
      pillars('oak_log');
      break;
    case 'village':
      piece.generateBox(world, bb, minX, minY, minZ, maxX, maxY, maxZ, stateOf('cobblestone'), stateOf('oak_planks'), false);
      pillars('oak_log');
      break;
    default:
      piece.generateBox(world, bb, minX, minY, minZ, maxX, maxY, maxZ, stateOf('stone'), stateOf('stone'), false);
      break;
  }
}

class SimpleStructurePiece extends StructurePiece263 {
  constructor(pieceType, genDepth, boundingBox, kind) {
    super(pieceType, genDepth, boundingBox, null);
    this.kind = kind;
  }
  postProcess(world, random, chunkBB) {
    const b = this.boundingBox;
    const fullBB = new BoundingBox263(b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ);
    paintStructure(this.kind, this, world, random, fullBB, chunkBB);
  }
}

const CAVE_AIR = 'cave_air';
const COBWEB = 'cobweb';
const RAIL = 'rail';
const WALL_TORCH = 'wall_torch';
const IRON_CHAIN = 'iron_chain';

class MineShaftPiece263 extends StructurePiece263 {
  constructor(pieceType, genDepth, type, boundingBox) {
    super(pieceType, genDepth, boundingBox);
    this.type = type;
  }

  canBeReplaced(world, x, y, z, chunkBB) {
    const state = this.getBlock(world, x, y, z, chunkBB);
    const name = blockName(state);
    return name !== this.type.planks && name !== this.type.wood && name !== this.type.fence && name !== IRON_CHAIN;
  }

  isSupportingBox(world, chunkBB, x0, x1, y1, z0) {
    for (let x = x0; x <= x1; x++) {
      if (!isAir263(this.getBlock(world, x, y1 + 1, z0, chunkBB))) continue;
      return false;
    }
    return true;
  }

  isInInvalidLocation(world, chunkBB) {
    const b = this.boundingBox;
    const x0 = Math.max(b.minX - 1, chunkBB.minX);
    const y0 = Math.max(b.minY - 1, chunkBB.minY);
    const z0 = Math.max(b.minZ - 1, chunkBB.minZ);
    const x1 = Math.min(b.maxX + 1, chunkBB.maxX);
    const y1 = Math.min(b.maxY + 1, chunkBB.maxY);
    const z1 = Math.min(b.maxZ + 1, chunkBB.maxZ);
    const cx = Math.floor((x0 + x1) / 2), cy = Math.floor((y0 + y1) / 2), cz = Math.floor((z0 + z1) / 2);
    if (world.biomeHasTagFuzzed(cx, cy, cz, 'minecraft:mineshaft_blocking')) return true;
    for (let x = x0; x <= x1; x++) {
      for (let z = z0; z <= z1; z++) {
        if (isLiquidState(world.stateAt(x, y0, z))) return true;
        if (!isLiquidState(world.stateAt(x, y1, z))) continue;
        return true;
      }
    }
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        if (isLiquidState(world.stateAt(x, y, z0))) return true;
        if (!isLiquidState(world.stateAt(x, y, z1))) continue;
        return true;
      }
    }
    for (let z = z0; z <= z1; z++) {
      for (let y = y0; y <= y1; y++) {
        if (isLiquidState(world.stateAt(x0, y, z))) return true;
        if (!isLiquidState(world.stateAt(x1, y, z))) continue;
        return true;
      }
    }
    return false;
  }

  setPlanksBlock(world, chunkBB, planksState, x, y, z) {
    if (!this.isInterior(world, x, y, z, chunkBB)) return;
    const wx = this.getWorldX(x, z), wy = this.getWorldY(y), wz = this.getWorldZ(x, z);
    const current = world.stateAt(wx, wy, wz);
    if (!isSolid(current)) world.setState(wx, wy, wz, planksState);
  }
}

// ---- crossing ---------------------------------------------------------

class MineShaftCrossing263 extends MineShaftPiece263 {
  constructor(genDepth, boundingBox, direction, type) {
    super('crossing', genDepth, type, boundingBox);
    this.direction = direction;
    this.isTwoFloored = boundingBox.getYSpan() > 3;
  }

  static findCrossing(builder, random, footX, footY, footZ, direction) {
    const y1 = random.nextInt(4) === 0 ? 6 : 2;
    let box;
    switch (direction) {
      case 'SOUTH': box = new BoundingBox263(-1, 0, 0, 3, y1, 4); break;
      case 'WEST': box = new BoundingBox263(-4, 0, -1, 0, y1, 3); break;
      case 'EAST': box = new BoundingBox263(0, 0, -1, 4, y1, 3); break;
      default: box = new BoundingBox263(-1, 0, -4, 3, y1, 0); break;
    }
    box.move(footX, footY, footZ);
    if (builder.findCollisionPiece(box) != null) return null;
    return box;
  }

  addChildren(startPiece, builder, random) {
    const depth = this.getGenDepth();
    const b = this.boundingBox;
    switch (this.direction) {
      case 'SOUTH': {
        generateAndAddPiece(startPiece, builder, random, b.minX + 1, b.minY, b.maxZ + 1, 'SOUTH', depth);
        generateAndAddPiece(startPiece, builder, random, b.minX - 1, b.minY, b.minZ + 1, 'WEST', depth);
        generateAndAddPiece(startPiece, builder, random, b.maxX + 1, b.minY, b.minZ + 1, 'EAST', depth);
        break;
      }
      case 'WEST': {
        generateAndAddPiece(startPiece, builder, random, b.minX + 1, b.minY, b.minZ - 1, 'NORTH', depth);
        generateAndAddPiece(startPiece, builder, random, b.minX + 1, b.minY, b.maxZ + 1, 'SOUTH', depth);
        generateAndAddPiece(startPiece, builder, random, b.minX - 1, b.minY, b.minZ + 1, 'WEST', depth);
        break;
      }
      case 'EAST': {
        generateAndAddPiece(startPiece, builder, random, b.minX + 1, b.minY, b.minZ - 1, 'NORTH', depth);
        generateAndAddPiece(startPiece, builder, random, b.minX + 1, b.minY, b.maxZ + 1, 'SOUTH', depth);
        generateAndAddPiece(startPiece, builder, random, b.maxX + 1, b.minY, b.minZ + 1, 'EAST', depth);
        break;
      }
      default: {
        generateAndAddPiece(startPiece, builder, random, b.minX + 1, b.minY, b.minZ - 1, 'NORTH', depth);
        generateAndAddPiece(startPiece, builder, random, b.minX - 1, b.minY, b.minZ + 1, 'WEST', depth);
        generateAndAddPiece(startPiece, builder, random, b.maxX + 1, b.minY, b.minZ + 1, 'EAST', depth);
        break;
      }
    }
    if (this.isTwoFloored) {
      if (random.nextBoolean()) generateAndAddPiece(startPiece, builder, random, b.minX + 1, b.minY + 4, b.minZ - 1, 'NORTH', depth);
      if (random.nextBoolean()) generateAndAddPiece(startPiece, builder, random, b.minX - 1, b.minY + 4, b.minZ + 1, 'WEST', depth);
      if (random.nextBoolean()) generateAndAddPiece(startPiece, builder, random, b.maxX + 1, b.minY + 4, b.minZ + 1, 'EAST', depth);
      if (random.nextBoolean()) generateAndAddPiece(startPiece, builder, random, b.minX + 1, b.minY + 4, b.maxZ + 1, 'SOUTH', depth);
    }
  }

  postProcess(world, random, chunkBB) {
    if (this.isInInvalidLocation(world, chunkBB)) return;
    const b = this.boundingBox;
    const planks = stateOf(this.type.planks);
    const air = stateOf(CAVE_AIR);
    if (this.isTwoFloored) {
      this.generateBox(world, chunkBB, b.minX + 1, b.minY, b.minZ, b.maxX - 1, b.minY + 2, b.maxZ, air, air, false);
      this.generateBox(world, chunkBB, b.minX, b.minY, b.minZ + 1, b.maxX, b.minY + 2, b.maxZ - 1, air, air, false);
      this.generateBox(world, chunkBB, b.minX + 1, b.maxY - 2, b.minZ, b.maxX - 1, b.maxY, b.maxZ, air, air, false);
      this.generateBox(world, chunkBB, b.minX, b.maxY - 2, b.minZ + 1, b.maxX, b.maxY, b.maxZ - 1, air, air, false);
      this.generateBox(world, chunkBB, b.minX + 1, b.minY + 3, b.minZ + 1, b.maxX - 1, b.minY + 3, b.maxZ - 1, air, air, false);
    } else {
      this.generateBox(world, chunkBB, b.minX + 1, b.minY, b.minZ, b.maxX - 1, b.maxY, b.maxZ, air, air, false);
      this.generateBox(world, chunkBB, b.minX, b.minY, b.minZ + 1, b.maxX, b.maxY, b.maxZ - 1, air, air, false);
    }
    this.placeSupportPillar(world, chunkBB, b.minX + 1, b.minY, b.minZ + 1, b.maxY);
    this.placeSupportPillar(world, chunkBB, b.minX + 1, b.minY, b.maxZ - 1, b.maxY);
    this.placeSupportPillar(world, chunkBB, b.maxX - 1, b.minY, b.minZ + 1, b.maxY);
    this.placeSupportPillar(world, chunkBB, b.maxX - 1, b.minY, b.maxZ - 1, b.maxY);
    const y = b.minY - 1;
    for (let x = b.minX; x <= b.maxX; x++) {
      for (let z = b.minZ; z <= b.maxZ; z++) this.setPlanksBlock(world, chunkBB, planks, x, y, z);
    }
  }

  placeSupportPillar(world, chunkBB, x, y0, z, y1) {
    if (!isAir263(this.getBlock(world, x, y1 + 1, z, chunkBB))) {
      this.generateBox(world, chunkBB, x, y0, z, x, y1, z, stateOf(this.type.planks), stateOf(CAVE_AIR), false);
    }
  }
}

// ---- stairs -----------------------------------------------------------

class MineShaftStairs263 extends MineShaftPiece263 {
  constructor(genDepth, boundingBox, direction, type) {
    super('stairs', genDepth, type, boundingBox);
    this.setOrientation(direction);
  }

  static findStairs(builder, random, footX, footY, footZ, direction) {
    let box;
    switch (direction) {
      case 'SOUTH': box = new BoundingBox263(0, -5, 0, 2, 2, 8); break;
      case 'WEST': box = new BoundingBox263(-8, -5, 0, 0, 2, 2); break;
      case 'EAST': box = new BoundingBox263(0, -5, 0, 8, 2, 2); break;
      default: box = new BoundingBox263(0, -5, -8, 2, 2, 0); break;
    }
    box.move(footX, footY, footZ);
    if (builder.findCollisionPiece(box) != null) return null;
    return box;
  }

  addChildren(startPiece, builder, random) {
    const depth = this.getGenDepth();
    const b = this.boundingBox;
    switch (this.getOrientation()) {
      case 'SOUTH': generateAndAddPiece(startPiece, builder, random, b.minX, b.minY, b.maxZ + 1, 'SOUTH', depth); break;
      case 'WEST': generateAndAddPiece(startPiece, builder, random, b.minX - 1, b.minY, b.minZ, 'WEST', depth); break;
      case 'EAST': generateAndAddPiece(startPiece, builder, random, b.maxX + 1, b.minY, b.minZ, 'EAST', depth); break;
      default: generateAndAddPiece(startPiece, builder, random, b.minX, b.minY, b.minZ - 1, 'NORTH', depth); break;
    }
  }

  postProcess(world, random, chunkBB) {
    if (this.isInInvalidLocation(world, chunkBB)) return;
    const air = stateOf(CAVE_AIR);
    this.generateBox(world, chunkBB, 0, 5, 0, 2, 7, 1, air, air, false);
    this.generateBox(world, chunkBB, 0, 0, 7, 2, 2, 8, air, air, false);
    for (let i = 0; i < 5; i++) {
      this.generateBox(world, chunkBB, 0, 5 - i - (i < 4 ? 1 : 0), 2 + i, 2, 7 - i, 2 + i, air, air, false);
    }
  }
}

// ---- corridor ---------------------------------------------------------

class MineShaftCorridor263 extends MineShaftPiece263 {
  constructor(genDepth, random, boundingBox, direction, type) {
    super('corridor', genDepth, type, boundingBox);
    this.setOrientation(direction);
    this.hasRails = random.nextInt(3) === 0;
    this.spiderCorridor = !this.hasRails && random.nextInt(23) === 0;
    this.hasPlacedSpider = false;
    this.numSections = AXIS[this.getOrientation()] === 'z'
      ? Math.floor(boundingBox.getZSpan() / 5)
      : Math.floor(boundingBox.getXSpan() / 5);
  }

  static findCorridorSize(builder, random, footX, footY, footZ, direction) {
    let corridorLength = random.nextInt(3) + 2;
    while (corridorLength > 0) {
      const blockLength = corridorLength * 5;
      let box;
      switch (direction) {
        case 'SOUTH': box = new BoundingBox263(0, 0, 0, 2, 2, blockLength - 1); break;
        case 'WEST': box = new BoundingBox263(-(blockLength - 1), 0, 0, 0, 2, 2); break;
        case 'EAST': box = new BoundingBox263(0, 0, 0, blockLength - 1, 2, 2); break;
        default: box = new BoundingBox263(0, 0, -(blockLength - 1), 2, 2, 0); break;
      }
      box.move(footX, footY, footZ);
      if (builder.findCollisionPiece(box) == null) return box;
      --corridorLength;
    }
    return null;
  }

  addChildren(startPiece, builder, random) {
    const depth = this.getGenDepth();
    const endSelection = random.nextInt(4);
    const orientation = this.getOrientation();
    const b = this.boundingBox;
    switch (orientation) {
      case 'SOUTH': {
        if (endSelection <= 1) {
          generateAndAddPiece(startPiece, builder, random, b.minX, b.minY - 1 + random.nextInt(3), b.maxZ + 1, orientation, depth);
        } else if (endSelection === 2) {
          generateAndAddPiece(startPiece, builder, random, b.minX - 1, b.minY - 1 + random.nextInt(3), b.maxZ - 3, 'WEST', depth);
        } else {
          generateAndAddPiece(startPiece, builder, random, b.maxX + 1, b.minY - 1 + random.nextInt(3), b.maxZ - 3, 'EAST', depth);
        }
        break;
      }
      case 'WEST': {
        if (endSelection <= 1) {
          generateAndAddPiece(startPiece, builder, random, b.minX - 1, b.minY - 1 + random.nextInt(3), b.minZ, orientation, depth);
        } else if (endSelection === 2) {
          generateAndAddPiece(startPiece, builder, random, b.minX, b.minY - 1 + random.nextInt(3), b.minZ - 1, 'NORTH', depth);
        } else {
          generateAndAddPiece(startPiece, builder, random, b.minX, b.minY - 1 + random.nextInt(3), b.maxZ + 1, 'SOUTH', depth);
        }
        break;
      }
      case 'EAST': {
        if (endSelection <= 1) {
          generateAndAddPiece(startPiece, builder, random, b.maxX + 1, b.minY - 1 + random.nextInt(3), b.minZ, orientation, depth);
        } else if (endSelection === 2) {
          generateAndAddPiece(startPiece, builder, random, b.maxX - 3, b.minY - 1 + random.nextInt(3), b.minZ - 1, 'NORTH', depth);
        } else {
          generateAndAddPiece(startPiece, builder, random, b.maxX - 3, b.minY - 1 + random.nextInt(3), b.maxZ + 1, 'SOUTH', depth);
        }
        break;
      }
      default: {
        if (endSelection <= 1) {
          generateAndAddPiece(startPiece, builder, random, b.minX, b.minY - 1 + random.nextInt(3), b.minZ - 1, orientation, depth);
        } else if (endSelection === 2) {
          generateAndAddPiece(startPiece, builder, random, b.minX - 1, b.minY - 1 + random.nextInt(3), b.minZ, 'WEST', depth);
        } else {
          generateAndAddPiece(startPiece, builder, random, b.maxX + 1, b.minY - 1 + random.nextInt(3), b.minZ, 'EAST', depth);
        }
        break;
      }
    }
    if (depth >= 8) return;
    if (orientation === 'NORTH' || orientation === 'SOUTH') {
      let z = b.minZ + 3;
      while (z + 3 <= b.maxZ) {
        const selection = random.nextInt(5);
        if (selection === 0) {
          generateAndAddPiece(startPiece, builder, random, b.minX - 1, b.minY, z, 'WEST', depth + 1);
        } else if (selection === 1) {
          generateAndAddPiece(startPiece, builder, random, b.maxX + 1, b.minY, z, 'EAST', depth + 1);
        }
        z += 5;
      }
    } else {
      let x = b.minX + 3;
      while (x + 3 <= b.maxX) {
        const selection = random.nextInt(5);
        if (selection === 0) {
          generateAndAddPiece(startPiece, builder, random, x, b.minY, b.minZ - 1, 'NORTH', depth + 1);
        } else if (selection === 1) {
          generateAndAddPiece(startPiece, builder, random, x, b.minY, b.maxZ + 1, 'SOUTH', depth + 1);
        }
        x += 5;
      }
    }
  }

  postProcess(world, random, chunkBB) {
    if (this.isInInvalidLocation(world, chunkBB)) return;
    const length = this.numSections * 5 - 1;
    const planks = stateOf(this.type.planks);
    const air = stateOf(CAVE_AIR);
    this.generateBox(world, chunkBB, 0, 0, 0, 2, 1, length, air, air, false);
    this.generateMaybeBox(world, chunkBB, random, 0.8, 0, 2, 0, 2, 2, length, air, air, false, false);
    if (this.spiderCorridor) {
      this.generateMaybeBox(world, chunkBB, random, 0.6, 0, 0, 0, 2, 1, length, stateOf(COBWEB), air, false, true);
    }
    for (let section = 0; section < this.numSections; section++) {
      const z = 2 + section * 5;
      this.placeSupport(world, chunkBB, 0, 0, z, 2, 2, random);
      this.maybePlaceCobWeb(world, chunkBB, random, 0.1, 0, 2, z - 1);
      this.maybePlaceCobWeb(world, chunkBB, random, 0.1, 2, 2, z - 1);
      this.maybePlaceCobWeb(world, chunkBB, random, 0.1, 0, 2, z + 1);
      this.maybePlaceCobWeb(world, chunkBB, random, 0.1, 2, 2, z + 1);
      this.maybePlaceCobWeb(world, chunkBB, random, 0.05, 0, 2, z - 2);
      this.maybePlaceCobWeb(world, chunkBB, random, 0.05, 2, 2, z - 2);
      this.maybePlaceCobWeb(world, chunkBB, random, 0.05, 0, 2, z + 2);
      this.maybePlaceCobWeb(world, chunkBB, random, 0.05, 2, 2, z + 2);
      if (random.nextInt(100) === 0) this.createChest(world, chunkBB, random, 2, 0, z - 1);
      if (random.nextInt(100) === 0) this.createChest(world, chunkBB, random, 0, 0, z + 1);
      if (!this.spiderCorridor || this.hasPlacedSpider) continue;
      const newZ = z - 1 + random.nextInt(3);
      const pos = { x: this.getWorldX(1, newZ), y: this.getWorldY(0), z: this.getWorldZ(1, newZ) };
      if (!chunkBB.isInside(pos.x, pos.y, pos.z) || !this.isInterior(world, 1, 0, newZ, chunkBB)) continue;
      this.hasPlacedSpider = true;
      world.setState(pos.x, pos.y, pos.z, stateOf('spawner'));
    }
    for (let x = 0; x <= 2; x++) {
      for (let z = 0; z <= length; z++) this.setPlanksBlock(world, chunkBB, planks, x, -1, z);
    }
    this.placeDoubleLowerOrUpperSupport(world, chunkBB, 0, -1, 2);
    if (this.numSections > 1) this.placeDoubleLowerOrUpperSupport(world, chunkBB, 0, -1, length - 2);
    if (this.hasRails) {
      const railNorthSouth = stateWith263(RAIL, { shape: 'north_south' });
      for (let z = 0; z <= length; z++) {
        const floor = this.getBlock(world, 1, -1, z, chunkBB);
        if (isAir263(floor) || !isSolid(floor)) continue;
        const probability = this.isInterior(world, 1, 0, z, chunkBB) ? 0.7 : 0.9;
        this.maybeGenerateBlock(world, chunkBB, random, probability, 1, 0, z, railNorthSouth);
      }
    }
  }

  createChest(world, chunkBB, random, x, y, z) {
    const wx = this.getWorldX(x, z), wy = this.getWorldY(y), wz = this.getWorldZ(x, z);
    if (!chunkBB.isInside(wx, wy, wz)) return false;
    if (!isAir263(world.stateAt(wx, wy, wz))) return false;
    if (isAir263(world.stateAt(wx, wy - 1, wz))) return false;
    const shape = random.nextBoolean() ? 'north_south' : 'east_west';
    world.setState(wx, wy, wz, orientState263(stateWith263(RAIL, { shape }), this.orientation));
    random.nextLong(); // loot table seed of the minecart chest entity
    return true;
  }

  placeDoubleLowerOrUpperSupport(world, chunkBB, x, y, z) {
    const wood = stateOf(this.type.wood);
    const planksName = this.type.planks;
    if (blockName(this.getBlock(world, x, y, z, chunkBB)) === planksName) this.fillPillarDownOrChainUp(world, wood, x, y, z, chunkBB);
    if (blockName(this.getBlock(world, x + 2, y, z, chunkBB)) === planksName) this.fillPillarDownOrChainUp(world, wood, x + 2, y, z, chunkBB);
  }

  fillPillarDownOrChainUp(world, pillarState, x, y, z, chunkBB) {
    const wx = this.getWorldX(x, z), wy = this.getWorldY(y), wz = this.getWorldZ(x, z);
    if (!chunkBB.isInside(wx, wy, wz)) return;
    const worldY = wy;
    let distance = 1;
    let checkBelow = true;
    let checkAbove = true;
    const minWorldY = world.minY;
    const maxWorldY = world.minY + world.height - 1;
    while (checkBelow || checkAbove) {
      if (checkBelow) {
        const by = worldY - distance;
        const belowState = world.stateAt(wx, by, wz);
        const emptyBelow = isReplaceableByStructures(belowState) && blockName(belowState) !== 'lava';
        if (!emptyBelow && isSolid(belowState)) {
          for (let py = worldY - distance + 1; py < worldY; py++) world.setState(wx, py, wz, pillarState);
          return;
        }
        checkBelow = distance <= 20 && emptyBelow && by > minWorldY + 1;
      }
      if (checkAbove) {
        const ay = worldY + distance;
        const aboveState = world.stateAt(wx, ay, wz);
        const emptyAbove = isReplaceableByStructures(aboveState);
        if (!emptyAbove && isSolid(aboveState) && !FALLING.has(blockName(aboveState))) {
          const fenceState = orientState263(stateOf(this.type.fence), this.orientation);
          world.setState(wx, worldY + 1, wz, fenceState);
          if (world.noteStructureShape) world.noteStructureShape(wx, worldY + 1, wz, fenceState);
          for (let py = worldY + 2; py < worldY + distance; py++) world.setState(wx, py, wz, stateOf(IRON_CHAIN));
          return;
        }
        checkAbove = distance <= 50 && emptyAbove && ay < maxWorldY;
      }
      ++distance;
    }
  }

  placeSupport(world, chunkBB, x0, y0, z, y1, x1, random) {
    if (!this.isSupportingBox(world, chunkBB, x0, x1, y1, z)) return;
    const planks = stateOf(this.type.planks);
    const fenceWest = stateWith263(this.type.fence, { west: true });
    const fenceEast = stateWith263(this.type.fence, { east: true });
    const air = stateOf(CAVE_AIR);
    this.generateBox(world, chunkBB, x0, y0, z, x0, y1 - 1, z, fenceWest, air, false);
    this.generateBox(world, chunkBB, x1, y0, z, x1, y1 - 1, z, fenceEast, air, false);
    if (random.nextInt(4) === 0) {
      this.generateBox(world, chunkBB, x0, y1, z, x0, y1, z, planks, air, false);
      this.generateBox(world, chunkBB, x1, y1, z, x1, y1, z, planks, air, false);
    } else {
      this.generateBox(world, chunkBB, x0, y1, z, x1, y1, z, planks, air, false);
      this.maybeGenerateBlock(world, chunkBB, random, 0.05, x0 + 1, y1, z - 1, stateWith263(WALL_TORCH, { facing: 'south' }));
      this.maybeGenerateBlock(world, chunkBB, random, 0.05, x0 + 1, y1, z + 1, stateWith263(WALL_TORCH, { facing: 'north' }));
    }
  }

  maybePlaceCobWeb(world, chunkBB, random, probability, x, y, z) {
    if (this.isInterior(world, x, y, z, chunkBB) && random.nextFloat() < probability && this.hasSturdyNeighbours(world, chunkBB, x, y, z, 2)) {
      this.placeBlock(world, stateOf(COBWEB), x, y, z, chunkBB);
    }
  }

  hasSturdyNeighbours(world, chunkBB, x, y, z, count) {
    let wx = this.getWorldX(x, z), wy = this.getWorldY(y), wz = this.getWorldZ(x, z);
    let sturdy = 0;
    for (const dir of ALL_DIRECTIONS) {
      const [dx, dy, dz] = DIR_VEC[dir];
      wx += dx; wy += dy; wz += dz;
      if (chunkBB.isInside(wx, wy, wz) && isSolid(world.stateAt(wx, wy, wz)) && ++sturdy >= count) return true;
      wx -= dx; wy -= dy; wz -= dz;
    }
    return false;
  }
}

// ---- room -------------------------------------------------------------

class MineShaftRoom263 extends MineShaftPiece263 {
  constructor(genDepth, random, west, north, type) {
    super('room', genDepth, type, new BoundingBox263(
      west, 50, north,
      west + 7 + random.nextInt(6),
      54 + random.nextInt(6),
      north + 7 + random.nextInt(6),
    ));
    this.childEntranceBoxes = [];
  }

  addChildren(startPiece, builder, random) {
    const b = this.boundingBox;
    const depth = this.getGenDepth();
    let heightSpace = b.getYSpan() - 3 - 1;
    if (heightSpace <= 0) heightSpace = 1;
    const xSpan = b.getXSpan();
    let pos = 0;
    while (pos < xSpan) {
      pos += random.nextInt(xSpan);
      if (pos + 3 > xSpan) break;
      const child = generateAndAddPiece(startPiece, builder, random, b.minX + pos, b.minY + random.nextInt(heightSpace) + 1, b.minZ - 1, 'NORTH', depth);
      if (child != null) {
        const cb = child.getBoundingBox();
        this.childEntranceBoxes.push(new BoundingBox263(cb.minX, cb.minY, b.minZ, cb.maxX, cb.maxY, b.minZ + 1));
      }
      pos += 4;
    }
    pos = 0;
    while (pos < xSpan) {
      pos += random.nextInt(xSpan);
      if (pos + 3 > xSpan) break;
      const child = generateAndAddPiece(startPiece, builder, random, b.minX + pos, b.minY + random.nextInt(heightSpace) + 1, b.maxZ + 1, 'SOUTH', depth);
      if (child != null) {
        const cb = child.getBoundingBox();
        this.childEntranceBoxes.push(new BoundingBox263(cb.minX, cb.minY, b.maxZ - 1, cb.maxX, cb.maxY, b.maxZ));
      }
      pos += 4;
    }
    const zSpan = b.getZSpan();
    pos = 0;
    while (pos < zSpan) {
      pos += random.nextInt(zSpan);
      if (pos + 3 > zSpan) break;
      const child = generateAndAddPiece(startPiece, builder, random, b.minX - 1, b.minY + random.nextInt(heightSpace) + 1, b.minZ + pos, 'WEST', depth);
      if (child != null) {
        const cb = child.getBoundingBox();
        this.childEntranceBoxes.push(new BoundingBox263(b.minX, cb.minY, cb.minZ, b.minX + 1, cb.maxY, cb.maxZ));
      }
      pos += 4;
    }
    pos = 0;
    while (pos < zSpan) {
      pos += random.nextInt(zSpan);
      if (pos + 3 > zSpan) break;
      const child = generateAndAddPiece(startPiece, builder, random, b.maxX + 1, b.minY + random.nextInt(heightSpace) + 1, b.minZ + pos, 'EAST', depth);
      if (child != null) {
        const cb = child.getBoundingBox();
        this.childEntranceBoxes.push(new BoundingBox263(b.maxX - 1, cb.minY, cb.minZ, b.maxX, cb.maxY, cb.maxZ));
      }
      pos += 4;
    }
  }

  postProcess(world, random, chunkBB) {
    if (this.isInInvalidLocation(world, chunkBB)) return;
    const b = this.boundingBox;
    const air = stateOf(CAVE_AIR);
    this.generateBox(world, chunkBB, b.minX, b.minY + 1, b.minZ, b.maxX, Math.min(b.minY + 3, b.maxY), b.maxZ, air, air, false);
    for (const entrance of this.childEntranceBoxes) {
      this.generateBox(world, chunkBB, entrance.minX, entrance.maxY - 2, entrance.minZ, entrance.maxX, entrance.maxY, entrance.maxZ, air, air, false);
    }
    this.generateUpperHalfSphere(world, chunkBB, b.minX, b.minY + 4, b.minZ, b.maxX, b.maxY, b.maxZ, air, false);
  }

  move(dx, dy, dz) {
    super.move(dx, dy, dz);
    for (const box of this.childEntranceBoxes) box.move(dx, dy, dz);
  }
}

// ---- piece generation -------------------------------------------------

function generateAndAddPiece(startPiece, builder, random, footX, footY, footZ, direction, depth) {
  if (depth > 8) return null;
  if (Math.abs(footX - startPiece.getBoundingBox().minX) > 80 || Math.abs(footZ - startPiece.getBoundingBox().minZ) > 80) return null;
  const type = startPiece.type;
  const piece = createRandomShaftPiece(builder, random, footX, footY, footZ, direction, depth + 1, type);
  if (piece != null) {
    builder.addPiece(piece);
    piece.addChildren(startPiece, builder, random);
  }
  return piece;
}

function createRandomShaftPiece(builder, random, footX, footY, footZ, direction, genDepth, type) {
  const selection = random.nextInt(100);
  if (selection >= 80) {
    const box = MineShaftCrossing263.findCrossing(builder, random, footX, footY, footZ, direction);
    if (box != null) return new MineShaftCrossing263(genDepth, box, direction, type);
  } else if (selection >= 70) {
    const box = MineShaftStairs263.findStairs(builder, random, footX, footY, footZ, direction);
    if (box != null) return new MineShaftStairs263(genDepth, box, direction, type);
  } else {
    const box = MineShaftCorridor263.findCorridorSize(builder, random, footX, footY, footZ, direction);
    if (box != null) return new MineShaftCorridor263(genDepth, random, box, direction, type);
  }
  return null;
}

// ---- structure start --------------------------------------------------

const TYPES = {
  'minecraft:mineshaft': { id: 'normal', wood: 'oak_log', planks: 'oak_planks', fence: 'oak_fence' },
  'minecraft:mineshaft_mesa': { id: 'mesa', wood: 'dark_oak_log', planks: 'dark_oak_planks', fence: 'dark_oak_fence' },
};
export const STRUCTURE_TYPES = TYPES;

// 26.3 structure sets: the 21 real structure_set JSONs from the template pack
// (worldgen/structure_set/*), refreshed in place when the pack loads. The
// first 14 keep their original order so the feature-seed indices used by the
// existing placement oracle do not move; the 7 sets owned by the structures2
// Rust bridge (ancient cities, trail ruins, woodland mansions, strongholds,
// nether complexes, nether fossils, end cities) are appended.
const SET_ORDER = [
  'mineshafts', 'buried_treasures', 'desert_pyramids', 'jungle_temples',
  'igloos', 'swamp_huts', 'ocean_monuments', 'ocean_ruins', 'shipwrecks',
  'ruined_portals', 'pillager_outposts', 'villages', 'trial_chambers',
  'abandoned_camp',
  'ancient_cities', 'end_cities', 'nether_complexes', 'nether_fossils',
  'strongholds', 'trail_ruins', 'woodland_mansions',
];

// Sets whose starts/blocks come from the structures2 bridge (Rust or JS S2),
// not from the structures263 placements in this file.
export const S2_OWNED_SETS = new Set([
  'ancient_cities', 'trail_ruins', 'woodland_mansions', 'strongholds',
  'nether_complexes', 'nether_fossils', 'end_cities',
]);

// Fallback copies of the 21 real structure_set JSONs. Used only before the
// template pack is loaded (browser boot) or when it is absent; refreshSets263()
// replaces these objects with the pack data as soon as the pack is available.
export const SETS = [
  { name: 'mineshafts', placementType: 'random_spread', spacing: 1, separation: 0, salt: 0, frequency: 0.004, reduction: 'legacy_type_3', spread: 'linear',
    entries: [{ structure: 'minecraft:mineshaft', weight: 1 }, { structure: 'minecraft:mineshaft_mesa', weight: 1 }] },
  { name: 'buried_treasures', placementType: 'random_spread', spacing: 1, separation: 0, salt: 0, frequency: 0.01, reduction: 'legacy_type_2', spread: 'linear', locateOffset: [9, 0, 9],
    entries: [{ structure: 'minecraft:buried_treasure', weight: 1 }] },
  { name: 'desert_pyramids', placementType: 'random_spread', spacing: 32, separation: 8, salt: 14357617, frequency: 1, reduction: 'default', spread: 'linear',
    entries: [{ structure: 'minecraft:desert_pyramid', weight: 1 }] },
  { name: 'jungle_temples', placementType: 'random_spread', spacing: 32, separation: 8, salt: 14357619, frequency: 1, reduction: 'default', spread: 'linear',
    entries: [{ structure: 'minecraft:jungle_pyramid', weight: 1 }] },
  { name: 'igloos', placementType: 'random_spread', spacing: 32, separation: 8, salt: 14357618, frequency: 1, reduction: 'default', spread: 'linear',
    entries: [{ structure: 'minecraft:igloo', weight: 1 }] },
  { name: 'swamp_huts', placementType: 'random_spread', spacing: 32, separation: 8, salt: 14357620, frequency: 1, reduction: 'default', spread: 'linear',
    entries: [{ structure: 'minecraft:swamp_hut', weight: 1 }] },
  { name: 'ocean_monuments', placementType: 'random_spread', spacing: 32, separation: 5, salt: 10387313, frequency: 1, reduction: 'default', spread: 'triangular',
    entries: [{ structure: 'minecraft:monument', weight: 1 }] },
  { name: 'ocean_ruins', placementType: 'random_spread', spacing: 20, separation: 8, salt: 14357621, frequency: 1, reduction: 'default', spread: 'linear',
    entries: [{ structure: 'minecraft:ocean_ruin_cold', weight: 1 }, { structure: 'minecraft:ocean_ruin_warm', weight: 1 }] },
  { name: 'shipwrecks', placementType: 'random_spread', spacing: 24, separation: 4, salt: 165745295, frequency: 1, reduction: 'default', spread: 'linear',
    entries: [{ structure: 'minecraft:shipwreck', weight: 1 }, { structure: 'minecraft:shipwreck_beached', weight: 1 }] },
  { name: 'ruined_portals', placementType: 'random_spread', spacing: 40, separation: 15, salt: 34222645, frequency: 1, reduction: 'default', spread: 'linear',
    entries: [
      { structure: 'minecraft:ruined_portal', weight: 1 },
      { structure: 'minecraft:ruined_portal_desert', weight: 1 },
      { structure: 'minecraft:ruined_portal_jungle', weight: 1 },
      { structure: 'minecraft:ruined_portal_swamp', weight: 1 },
      { structure: 'minecraft:ruined_portal_mountain', weight: 1 },
      { structure: 'minecraft:ruined_portal_ocean', weight: 1 },
      { structure: 'minecraft:ruined_portal_nether', weight: 1 },
    ] },
  { name: 'pillager_outposts', placementType: 'random_spread', spacing: 32, separation: 8, salt: 165745296, frequency: 0.2, reduction: 'legacy_type_1', spread: 'linear', exclusionZone: { chunkCount: 10, otherSet: 'villages' },
    entries: [{ structure: 'minecraft:pillager_outpost', weight: 1 }] },
  { name: 'villages', placementType: 'random_spread', spacing: 34, separation: 8, salt: 10387312, frequency: 1, reduction: 'default', spread: 'linear',
    entries: [
      { structure: 'minecraft:village_plains', weight: 1 },
      { structure: 'minecraft:village_desert', weight: 1 },
      { structure: 'minecraft:village_savanna', weight: 1 },
      { structure: 'minecraft:village_snowy', weight: 1 },
      { structure: 'minecraft:village_taiga', weight: 1 },
    ] },
  { name: 'trial_chambers', placementType: 'random_spread', spacing: 34, separation: 12, salt: 94251327, frequency: 1, reduction: 'default', spread: 'linear',
    entries: [{ structure: 'minecraft:trial_chambers', weight: 1 }] },
  { name: 'abandoned_camp', placementType: 'random_spread', spacing: 37, separation: 8, salt: 91231127, frequency: 1, reduction: 'default', spread: 'linear',
    entries: [
      { structure: 'minecraft:abandoned_camp_bamboo_jungle', weight: 1 },
      { structure: 'minecraft:abandoned_camp_birch_forest', weight: 1 },
      { structure: 'minecraft:abandoned_camp_cherry_grove', weight: 1 },
      { structure: 'minecraft:abandoned_camp_dappled_forest', weight: 1 },
      { structure: 'minecraft:abandoned_camp_flower_forest', weight: 1 },
      { structure: 'minecraft:abandoned_camp_forest', weight: 1 },
      { structure: 'minecraft:abandoned_camp_meadow', weight: 1 },
      { structure: 'minecraft:abandoned_camp_old_growth_pine_taiga', weight: 1 },
      { structure: 'minecraft:abandoned_camp_old_growth_birch_forest', weight: 1 },
      { structure: 'minecraft:abandoned_camp_old_growth_spruce_taiga', weight: 1 },
      { structure: 'minecraft:abandoned_camp_pale_garden', weight: 1 },
      { structure: 'minecraft:abandoned_camp_savanna', weight: 1 },
      { structure: 'minecraft:abandoned_camp_snowy_taiga', weight: 1 },
      { structure: 'minecraft:abandoned_camp_sparse_jungle', weight: 1 },
      { structure: 'minecraft:abandoned_camp_swamp', weight: 1 },
      { structure: 'minecraft:abandoned_camp_taiga', weight: 1 },
      { structure: 'minecraft:abandoned_camp_windswept_forest', weight: 1 },
      { structure: 'minecraft:abandoned_camp_wooded_badlands', weight: 1 },
    ] },
  { name: 'ancient_cities', placementType: 'random_spread', spacing: 24, separation: 8, salt: 20083232, frequency: 1, reduction: 'default', spread: 'linear',
    entries: [{ structure: 'minecraft:ancient_city', weight: 1 }] },
  { name: 'end_cities', placementType: 'random_spread', spacing: 20, separation: 11, salt: 10387313, frequency: 1, reduction: 'default', spread: 'triangular',
    entries: [{ structure: 'minecraft:end_city', weight: 1 }] },
  { name: 'nether_complexes', placementType: 'random_spread', spacing: 27, separation: 4, salt: 30084232, frequency: 1, reduction: 'default', spread: 'linear',
    entries: [{ structure: 'minecraft:fortress', weight: 2 }, { structure: 'minecraft:bastion_remnant', weight: 3 }] },
  { name: 'nether_fossils', placementType: 'random_spread', spacing: 2, separation: 1, salt: 14357921, frequency: 1, reduction: 'default', spread: 'linear',
    entries: [{ structure: 'minecraft:nether_fossil', weight: 1 }] },
  { name: 'strongholds', placementType: 'concentric_rings', spacing: 1, separation: 0, salt: 0, frequency: 1, reduction: 'default', spread: 'linear',
    distance: 32, count: 128, ringSpread: 3, entries: [{ structure: 'minecraft:stronghold', weight: 1 }] },
  { name: 'trail_ruins', placementType: 'random_spread', spacing: 34, separation: 8, salt: 83469867, frequency: 1, reduction: 'default', spread: 'linear',
    entries: [{ structure: 'minecraft:trail_ruins', weight: 1 }] },
  { name: 'woodland_mansions', placementType: 'random_spread', spacing: 80, separation: 20, salt: 10387319, frequency: 1, reduction: 'default', spread: 'triangular',
    entries: [{ structure: 'minecraft:mansion', weight: 1 }] },
];

const stripNs = (s) => String(s ?? '').replace(/^minecraft:/, '');

function normalizeSetFromPack(name, json) {
  const p = (json && json.placement) || {};
  const ptype = stripNs(p.type || 'random_spread');
  const out = {
    name,
    placementType: ptype,
    spacing: p.spacing !== undefined ? (p.spacing | 0) : 1,
    separation: p.separation !== undefined ? (p.separation | 0) : 0,
    salt: p.salt !== undefined ? (p.salt | 0) : 0,
    frequency: p.frequency !== undefined ? +p.frequency : 1,
    reduction: stripNs(p.frequency_reduction_method || 'default'),
    spread: stripNs(p.spread_type || 'linear') === 'triangular' ? 'triangular' : 'linear',
    entries: ((json && json.structures) || []).map((e) => ({
      structure: 'minecraft:' + stripNs(e.structure), weight: e.weight !== undefined ? (e.weight | 0) : 1,
    })),
  };
  if (Array.isArray(p.locate_offset)) out.locateOffset = p.locate_offset.map((v) => v | 0);
  if (p.preferred_biomes !== undefined) out.preferredBiomes = String(p.preferred_biomes);
  if (p.exclusion_zone) {
    out.exclusionZone = {
      chunkCount: p.exclusion_zone.chunk_count | 0,
      otherSet: stripNs(p.exclusion_zone.other_set),
    };
  }
  if (ptype === 'concentric_rings') {
    out.distance = p.distance | 0;
    out.count = p.count | 0;
    out.ringSpread = p.spread !== undefined ? (p.spread | 0) : 0;
  }
  return out;
}

let setsFromPack = false;

/** Rebuild the exported SETS array in place from the loaded template pack. */
export function refreshSets263(force = false) {
  if (!hasTemplatePack()) {
    if (force) { try { tryLoadDefaultPackNode(); } catch { /* keep fallback */ } }
    if (!hasTemplatePack()) return false;
  }
  if (setsFromPack && !force) return true;
  let ids = [];
  try { ids = listStructureSetIds(); } catch { ids = []; }
  if (!ids.length) return false;
  const bareIds = ids.map(stripNs);
  const ordered = [];
  for (const n of SET_ORDER) if (bareIds.includes(n)) ordered.push(n);
  for (const n of bareIds.sort()) if (!ordered.includes(n)) ordered.push(n);
  const next = [];
  for (const n of ordered) {
    let j = null;
    try { j = getStructureSet(n); } catch { j = null; }
    if (j) next.push(normalizeSetFromPack(n, j));
  }
  if (!next.length) return false;
  SETS.length = 0;
  for (const s of next) SETS.push(s);
  setsFromPack = true;
  return true;
}

try { refreshSets263(); } catch { /* fallback stays */ }

// ---- dimensions and biome gates ------------------------------------------

const NETHER_ONLY = new Set(['fortress', 'bastion_remnant', 'nether_fossil', 'ruined_portal_nether']);
const END_ONLY = new Set(['end_city']);

/** Dimensions (0 overworld, 1 nether, 2 end) a structure id may generate in. */
export function structureDimensions263(structureId) {
  const n = stripNs(structureId);
  if (NETHER_ONLY.has(n)) return [1];
  if (END_ONLY.has(n)) return [2];
  return [0];
}

export function dimensionAllowsStructure263(structureId, dim) {
  return structureDimensions263(structureId).includes(dim | 0);
}

/** Real 26.3 structure definitions keyed by bare id (empty map without pack). */
export function structureDefs263() {
  const out = {};
  if (!hasTemplatePack()) { try { tryLoadDefaultPackNode(); } catch { /* none */ } }
  try {
    for (const id of listStructureIds()) {
      const n = stripNs(id);
      const def = getStructureDef(n);
      if (def) out[n] = def;
    }
  } catch { /* empty */ }
  return out;
}

/** Biome tag of a structure JSON (`#minecraft:has_structure/...` -> bare tag). */
export function structureTag(structureId) {
  const name = stripNs(structureId);
  try {
    const def = getStructureDef(name);
    if (def && typeof def.biomes === 'string') {
      const b = def.biomes.replace(/^#/, '');
      if (b.startsWith('minecraft:')) return b;
      return 'minecraft:' + (b.startsWith('has_structure/') ? b : 'has_structure/' + b);
    }
  } catch { /* fallback below */ }
  if (name === 'monument') return 'minecraft:has_structure/ocean_monument';
  if (name.startsWith('ocean_ruin_')) return 'minecraft:has_structure/ocean_ruin_' + name.replace('ocean_ruin_', '');
  if (name === 'ruined_portal') return 'minecraft:has_structure/ruined_portal_standard';
  if (name.startsWith('ruined_portal')) return 'minecraft:has_structure/ruined_portal_' + name.replace('ruined_portal', '').replace(/^_/, '');
  if (name.startsWith('village_')) return 'minecraft:has_structure/village_' + name.replace('village_', '');
  if (name === 'jungle_pyramid') return 'minecraft:has_structure/jungle_temple';
  if (name === 'mansion') return 'minecraft:has_structure/woodland_mansion';
  return 'minecraft:has_structure/' + name;
}

/**
 * Real biome gate for a structure id. Returns { tag, tagKey, biomes } where
 * biomes lists the bare biome names from the structure JSON's biomes tag (or
 * inline biome list). `biomeTags` is the Map from app/data/gen263.json
 * (tag -> Set of bare biome names); when omitted, the global data table is
 * read in Node.
 */
export function structureDefBiomes263(structureId, biomeTags) {
  const name = stripNs(structureId);
  let spec = null;
  try {
    const def = getStructureDef(name);
    if (def && def.biomes !== undefined) spec = def.biomes;
  } catch { /* fallback */ }
  if (Array.isArray(spec)) {
    return { tag: null, tagKey: null, biomes: spec.map(stripNs) };
  }
  let tag = typeof spec === 'string' ? spec.replace(/^#/, '') : structureTag(structureId);
  if (!tag.startsWith('minecraft:')) tag = 'minecraft:' + tag;
  let set = null;
  if (biomeTags && typeof biomeTags.get === 'function') set = biomeTags.get(tag);
  if (!set) set = GLOBAL_BIOME_TAGS.get(tag);
  const biomes = set ? [...set].map(stripNs) : [];
  return { tag, tagKey: tag, biomes };
}

let GLOBAL_BIOME_TAGS = new Map();

/** Install the biome tag table (Map tag -> Set of biome names) for gates. */
export function setBiomeTags263(biomeTags) {
  if (!biomeTags) { GLOBAL_BIOME_TAGS = new Map(); return; }
  if (biomeTags instanceof Map) { GLOBAL_BIOME_TAGS = biomeTags; return; }
  const m = new Map();
  for (const [k, v] of Object.entries(biomeTags)) m.set(k, v instanceof Set ? v : new Set(v || []));
  GLOBAL_BIOME_TAGS = m;
}

try {
  if (typeof process !== 'undefined' && typeof process.getBuiltinModule === 'function') {
    const fs = process.getBuiltinModule('node:fs');
    const path = process.getBuiltinModule('node:path');
    for (const base of [process.cwd(), path.join(process.cwd(), '..'), path.join(process.cwd(), '..', '..')]) {
      const p = path.join(base, 'app', 'data', 'gen263.json');
      if (fs.existsSync(p)) {
        const d = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (d && d.biomeTags) setBiomeTags263(d.biomeTags);
        break;
      }
    }
  }
} catch { /* no global biome tags */ }

/** True when `biomeName` is in the structure's own 26.3 biome tag. */
export function biomeAllowedForStructure263(structureId, biomeName, biomeTags) {
  const n = stripNs(biomeName);
  const info = structureDefBiomes263(structureId, biomeTags);
  if (info.biomes.length) return info.biomes.includes(n);
  const tags = biomeTags || GLOBAL_BIOME_TAGS;
  let set = tags && typeof tags.get === 'function' ? tags.get(info.tag) : null;
  if (!set) return false;
  for (const b of set) if (stripNs(b) === n) return true;
  return false;
}

function pieceTouchesChunk(piece, chunkBB) {
  const b = piece.getBoundingBox();
  if (b.intersects(chunkBB)) return true;
  const m = piece.paintMargin | 0;
  if (!m) return false;
  return b.maxX + m >= chunkBB.minX && b.minX - m <= chunkBB.maxX
    && b.maxZ + m >= chunkBB.minZ && b.minZ - m <= chunkBB.maxZ
    && b.maxY + m >= chunkBB.minY && b.minY - m <= chunkBB.maxY;
}

function floorDiv(a, b) { return Math.floor(a / b); }

function potentialChunk(set, cx, cz) {
  const rx = floorDiv(cx, set.spacing);
  const rz = floorDiv(cz, set.spacing);
  const r = new JavaRandom(0);
  const seedVal = BigInt(rx) * 341873128712n + BigInt(rz) * 132897987541n + BigInt(STRUCT_SEED) + BigInt(set.salt);
  r.setSeed(seedVal);
  const range = set.spacing - set.separation;
  const triangular = set.spread === 'triangular';
  const ox = triangular ? (r.nextInt(range) + r.nextInt(range)) >> 1 : r.nextInt(range);
  const oz = triangular ? (r.nextInt(range) + r.nextInt(range)) >> 1 : r.nextInt(range);
  return { x: rx * set.spacing + ox, z: rz * set.spacing + oz };
}

function frequencyPass(set, cx, cz) {
  if (set.frequency >= 1) return true;
  const r = new JavaRandom(0);
  if (set.reduction === 'legacy_type_1') {
    const i = cx >> 4;
    const j = cz >> 4;
    r.setSeed(BigInt(i) ^ (BigInt(j) << 4n) ^ BigInt(STRUCT_SEED));
    r.nextInt();
    return r.nextInt(Math.trunc(1 / set.frequency)) === 0;
  }
  if (set.reduction === 'legacy_type_2') {
    r.setSeed(BigInt(STRUCT_SEED) + 0n);
    // correct legacy_type_2: setRegionSeed(seed, cx, cz, 10387320)
    const val = BigInt(STRUCT_SEED) + BigInt(cx) * 132897987541n + BigInt(10387320);
    // Actually setRegionSeed(seed, regionX=cx, regionZ=cz, salt=10387320): l = cx*341873128712 + cz*132897987541 + seed + 10387320
    r.setSeed(BigInt(cx) * 341873128712n + BigInt(cz) * 132897987541n + BigInt(STRUCT_SEED) + 10387320n);
    return r.nextFloat() < set.frequency;
  }
  if (set.reduction === 'legacy_type_3') {
    r.setSeed(BigInt(STRUCT_SEED));
    const a = r.nextLong();
    const b = r.nextLong();
    r.setSeed(BigInt(cx) * a ^ BigInt(cz) * b ^ BigInt(STRUCT_SEED));
    return r.nextDouble() < set.frequency;
  }
  // default: setRegionSeed(seed, salt, chunkX, chunkZ)
  r.setSeed(BigInt(set.salt) * 341873128712n + BigInt(cx) * 132897987541n + BigInt(STRUCT_SEED) + BigInt(cz));
  return r.nextFloat() < set.frequency;
}

/**
 * @param {object} opts
 * @param {bigint|number} opts.seed level seed
 * @param {number} opts.minY
 * @param {number} opts.height
 * @param {number} opts.seaLevel
 * @param {(qx:number,qy:number,qz:number)=>string} opts.biomeAtQuart noise biome at quart coords
 * @param {Map<string,Set<string>>} opts.biomeTags biome tags by id (names without namespace)
 */
export function createStructureContext263(opts) {
  const { seed, minY, height, seaLevel, biomeAtQuart, biomeTags, heightAt } = opts;
  const dim = Number.isInteger(opts.dim) ? opts.dim | 0 : 0;
  const skipPaintIds = opts.skipPaintIds instanceof Set ? opts.skipPaintIds : null;
  STRUCT_SEED = seed;
  refreshSets263();
  if (biomeTags) setBiomeTags263(biomeTags);
  const starts = new Map(); // chunk key -> { [structureId]: start|null }
  const chunkEntityRecords = new Map(); // chunk key -> elder guardian records from monument pieces
  // The structures2 bridge owns its sets (they are placed and gated in Rust;
  // templates-pass paints their templates from those start records). Keep the
  // original structures263 sets and order here so feature-seed indices match.
  const JS_SETS = SETS.filter((s) => !S2_OWNED_SETS.has(s.name) && s.placementType !== 'concentric_rings');
  const ALL_STRUCTURE_IDS = JS_SETS.flatMap((s) => s.entries.map((e) => e.structure));

  function biomeHasTag(biomeName, tag) {
    if (!biomeTags) return false;
    let set = biomeTags.get(tag);
    if (!set && !String(tag).startsWith(NAMESPACE)) set = biomeTags.get(NAMESPACE + tag);
    if (!set) return false;
    const b = String(biomeName || '').replace(NAMESPACE, '');
    for (const v of set) if (String(v).replace(NAMESPACE, '') === b) return true;
    return false;
  }

  function mineshaftGenerate(structureId, cx, cz) {
    const type = TYPES[structureId];
    if (!type) return null;
    const rng = new StructureRandom(0);
    rng.setLargeFeatureSeed(BigInt.asIntN(64, BigInt(STRUCT_SEED)), cx, cz);
    rng.nextDouble(); // MineshaftStructure.findGenerationPoint
    const west = cx * 16 + 2;
    const north = cz * 16 + 2;
    const room = new MineShaftRoom263(0, rng, west, north, type);
    const builder = new StructurePiecesBuilder();
    builder.addPiece(room);
    room.addChildren(room, builder, rng);
    let dy = 0;
    if (type.id === 'mesa') {
      const center = builder.getBoundingBox().getCenter();
      const surface = Math.max(builder.getBoundingBox().maxY, seaLevel);
      const target = surface <= seaLevel ? seaLevel : seaLevel + rng.nextInt(surface - seaLevel + 1);
      dy = target - center.y;
      builder.offsetPiecesVertically(dy);
    } else {
      dy = builder.moveBelowSeaLevel(seaLevel, minY, rng, 10);
    }
    const startPos = { x: cx * 16 + 8, y: 50 + dy, z: cz * 16 };
    const biome = biomeAtQuart(startPos.x >> 2, startPos.y >> 2, startPos.z >> 2);
    const tag = structureId === 'minecraft:mineshaft_mesa'
      ? 'minecraft:has_structure/mineshaft_mesa'
      : 'minecraft:has_structure/mineshaft';
    if (!biomeHasTag(biome, tag)) return null;
    return { structure: structureId, chunkX: cx, chunkZ: cz, dy, pieces: builder.pieces, boundingBox: builder.getBoundingBox() };
  }

  // Wrap helper pieces (trial_chambers263.js / abandoned_camp263.js) in the
  // StructurePiece shape the rest of the pass serializes and post-processes.
  function wrapHelperStart(structureId, cx, cz, result) {
    if (!result || !Array.isArray(result.pieces) || result.pieces.length === 0) return null;
    const builder = new StructurePiecesBuilder();
    for (const hp of result.pieces) {
      const hb = hp && (hp.boundingBox || hp.BB);
      if (!hb) return null;
      const box = new BoundingBox263(
        hb.minX | 0, hb.minY | 0, hb.minZ | 0,
        hb.maxX | 0, hb.maxY | 0, hb.maxZ | 0,
      );
      const ori = hp.orientation || hp.O || 'NONE';
      const depth = hp.genDepth | 0;
      const helper = hp;
      builder.addPiece({
        pieceType: hp.pieceType || 'piece',
        orientation: ori,
        genDepth: depth,
        boundingBox: box,
        // Trial chambers encapsulate terrain in a 1-block ring outside the
        // piece box; paint such pieces when that ring touches the chunk.
        paintMargin: 1,
        getOrientation() { return this.orientation; },
        getGenDepth() { return this.genDepth; },
        getBoundingBox() { return this.boundingBox; },
        postProcess(world, random, chunkBB) {
          if (helper && typeof helper.postProcess === 'function') {
            helper.postProcess(world, random, chunkBB);
          }
        },
      });
    }
    const bb = result.boundingBox
      ? new BoundingBox263(result.boundingBox.minX, result.boundingBox.minY, result.boundingBox.minZ,
        result.boundingBox.maxX, result.boundingBox.maxY, result.boundingBox.maxZ)
      : builder.getBoundingBox();
    return {
      structure: structureId, chunkX: cx, chunkZ: cz,
      pieces: builder.pieces, boundingBox: bb,
    };
  }

  function simpleGenerate(structureId, cx, cz) {
    const id = String(structureId);
    const kind = id === 'minecraft:desert_pyramid' ? 'desert'
      : id.startsWith('minecraft:shipwreck') ? 'shipwreck'
      : id === 'minecraft:buried_treasure' ? 'buried_treasure'
      : id === 'minecraft:jungle_pyramid' ? 'jungle'
      : id === 'minecraft:igloo' ? 'igloo'
      : id === 'minecraft:swamp_hut' ? 'swamp'
      : id === 'minecraft:monument' ? 'monument'
      : id.startsWith('minecraft:ocean_ruin') ? 'ocean_ruin'
      : id.startsWith('minecraft:ruined_portal') ? 'ruined_portal'
      : id === 'minecraft:pillager_outpost' ? 'pillager_outpost'
      : id.startsWith('minecraft:village_') ? 'village'
      : id === 'minecraft:trial_chambers' ? 'trial_chambers'
      : id.startsWith('minecraft:abandoned_camp_') ? 'abandoned_camp'
      : 'default';
    if (kind === 'trial_chambers') {
      const tag = structureTag(structureId);
      const rng = new StructureRandom(0);
      rng.setLargeFeatureSeed(BigInt(seed), cx, cz);
      const startY = -40 + rng.nextInt(21);
      const biome = biomeAtQuart((cx * 16 + 8) >> 2, startY >> 2, (cz * 16 + 8) >> 2);
      if (!biomeHasTag(biome, tag)) return null;
      try {
        const result = generateTrialChambers({
          seed, cx, cz, startY, rng, biomeAtQuart, biomeHasTag, heightAt,
        });
        return wrapHelperStart(structureId, cx, cz, result);
      } catch (e) {
        return null;
      }
    }
    if (kind === 'monument') {
      const tag = structureTag(structureId);
      const sea = Number.isFinite(seaLevel) ? seaLevel : 63;
      // OceanMonumentStructure.findGenerationPoint rejects the start unless
      // every quart biome within 29 blocks of chunkMin+9 at sea level is in
      // #minecraft:required_ocean_monument_surrounding. No RNG is drawn on a
      // rejected candidate, matching the lazy GenerationStub in vanilla.
      const surround = oceanMonumentSurroundingCheck263({
        cx, cz, seaLevel: sea, biomeAtQuart,
        biomeAllowed: (b) => biomeHasTag(b, REQUIRED_OCEAN_MONUMENT_SURROUNDING_TAG),
      });
      if (!surround.ok) return null;
      // Structure.findValidGenerationPoint checks the structure's own biome
      // at onTopOfChunkCenter's stub: chunk middle x/z and
      // getFirstOccupiedHeight(OCEAN_FLOOR_WG) = getBaseHeight - 1. The
      // column precheck (couldValidBiomeExistOnTopOfChunkCenter) is implied by
      // this at-height check because that height lies inside the column.
      const midX = cx * 16 + 8, midZ = cz * 16 + 8;
      let centerY = 64; // existing fallback when no terrain height source is supplied
      if (typeof heightAt === 'function') {
        const base = heightAt(midX, midZ, 'ocean');
        if (Number.isFinite(base)) centerY = base - 1;
      }
      const biome = biomeAtQuart(Math.floor(midX / 4), Math.floor(centerY / 4), Math.floor(midZ / 4));
      if (!biomeHasTag(biome, tag)) return null;
      try {
        const rng = new StructureRandom(0);
        rng.setLargeFeatureSeed(BigInt.asIntN(64, BigInt(seed)), cx, cz);
        return createOceanMonumentStart263({
          rng, structureId, cx, cz, seaLevel: sea,
        });
      } catch (e) {
        // Fall through to the deterministic shell fallback below.
      }
    }
    if (kind === 'abandoned_camp') {
      const tag = structureTag(structureId);
      const variant = id.slice('minecraft:abandoned_camp_'.length);
      let startY = 64;
      if (typeof heightAt === 'function') {
        const h = heightAt(cx * 16 + 8, cz * 16 + 8, 'surface');
        startY = Number.isFinite(h) ? h : 64;
      }
      const biome = biomeAtQuart((cx * 16 + 8) >> 2, startY >> 2, (cz * 16 + 8) >> 2);
      if (!biomeHasTag(biome, tag)) return null;
      const rng = new StructureRandom(0);
      rng.setLargeFeatureSeed(BigInt(seed), cx, cz);
      try {
        const result = generateAbandonedCamp({
          seed, cx, cz, startY, variant, rng, biomeAtQuart, biomeHasTag, heightAt,
        });
        return wrapHelperStart(structureId, cx, cz, result);
      } catch (e) {
        return null;
      }
    }
    const tag = structureTag(structureId);
    const biome = biomeAtQuart((cx * 16 + 8) >> 2, 64 >> 2, (cz * 16 + 8) >> 2);
    if (!biomeHasTag(biome, tag)) return null;
    const ocean = kind === 'shipwreck' || kind === 'buried_treasure' || kind === 'monument' || kind === 'ocean_ruin';
    const center = { x: cx * 16 + 4, z: cz * 16 + 4 };
    let baseY = 64;
    if (typeof heightAt === 'function') {
      if (kind === 'buried_treasure') {
        const h = heightAt(center.x, center.z, 'ocean');
        baseY = (Number.isFinite(h) ? h - 3 : 60);
      } else if (ocean) {
        const h = heightAt(center.x, center.z, 'ocean');
        baseY = (Number.isFinite(h) ? h - 1 : 60);
      } else {
        const h = heightAt(center.x, center.z, 'surface');
        baseY = (Number.isFinite(h) ? h : 64);
      }
    }
    const isMonument = kind === 'monument';
    const mx = cx * 16 + 8, mz = cz * 16 + 8;
    const piece = new SimpleStructurePiece(
      structureId.replace(/^minecraft:/, ''), 0,
      isMonument
        ? new BoundingBox263(mx - 29, 39, mz - 29, mx + 28, 61, mz + 28)
        : new BoundingBox263(cx * 16 + 12, baseY, cz * 16 + 12, cx * 16 + 19, baseY + 7, cz * 16 + 19),
      kind,
    );
    const builder = new StructurePiecesBuilder();
    builder.addPiece(piece);
    return { structure: structureId, chunkX: cx, chunkZ: cz, pieces: builder.pieces, boundingBox: builder.getBoundingBox() };
  }

  function generateStart(set, entry, cx, cz) {
    if (!entry || !dimensionAllowsStructure263(entry.structure, dim)) return null;
    if (set.name === 'mineshafts') return mineshaftGenerate(entry.structure, cx, cz);
    return simpleGenerate(entry.structure, cx, cz);
  }

  function selectEntry(set, cx, cz) {
    const allowed = set.entries.filter((e) => dimensionAllowsStructure263(e.structure, dim));
    if (!allowed.length) return null;
    if (allowed.length === 1) return allowed[0];
    // Choose the first entry whose own 26.3 biome tag matches the chunk.
    // Abandoned camps pick by the biome at the projected surface start height.
    let qy = 64 >> 2;
    if (set.name === 'abandoned_camp') {
      let startY = 64;
      if (typeof heightAt === 'function') {
        const h = heightAt(cx * 16 + 8, cz * 16 + 8, 'surface');
        startY = Number.isFinite(h) ? h : 64;
      }
      qy = startY >> 2;
    }
    const biome = biomeAtQuart((cx * 16 + 8) >> 2, qy, (cz * 16 + 8) >> 2);
    for (const e of allowed) {
      if (dimensionAllowsStructure263(e.structure, dim) && biomeHasTag(biome, structureTag(e.structure))) return e;
    }
    return null;
  }

  function chunkStarts(cx, cz) {
    const key = cx + ',' + cz;
    if (starts.has(key)) return starts.get(key);
    const result = {};
    for (const sid of ALL_STRUCTURE_IDS) result[sid] = null;

    for (const set of JS_SETS) {
      // exclusion zone
      if (set.exclusionZone) {
        let excluded = false;
        const cc = set.exclusionZone.chunkCount;
        const otherSet = SETS.find((s) => s.name === set.exclusionZone.otherSet);
        if (otherSet) {
          for (let dx = -cc; dx <= cc && !excluded; dx++) {
            for (let dz = -cc; dz <= cc; dz++) {
              if (Math.max(Math.abs(dx), Math.abs(dz)) > cc) continue;
              const pc = potentialChunk(otherSet, cx + dx, cz + dz);
              if (pc.x === cx + dx && pc.z === cz + dz && frequencyPass(otherSet, cx + dx, cz + dz)) {
                excluded = true; break;
              }
            }
          }
        }
        if (excluded) continue;
      }
      if (set.placementType === 'concentric_rings' || !set.spacing) continue;
      const pc = potentialChunk(set, cx, cz);
      if (pc.x !== cx || pc.z !== cz) continue;
      if (!frequencyPass(set, cx, cz)) continue;
      const entry = selectEntry(set, cx, cz);
      if (!entry) continue;
      const start = generateStart(set, entry, cx, cz);
      if (start) result[start.structure] = start;
    }
    starts.set(key, result);
    return result;
  }

  function startForChunk(structureId, cx, cz) {
    const r = chunkStarts(cx, cz);
    return r ? (r[structureId] || null) : null;
  }

  // Fence connections are not final at placement time: vanilla marks fences
  // for post-processing and recomputes every side from the finished chunk.
  // Collect the positions and settle them after the decoration pass.
  const shapePositions = new Set();
  function noteShape(x, y, z, state) {
    const b = blockForState(state);
    if (b && (b.name.endsWith('_fence') || b.name === 'iron_bars')) shapePositions.add(x + ',' + y + ',' + z);
  }

  const WOODEN = (name) => name.endsWith('_fence') && name !== 'nether_brick_fence';
  function fenceConnects(neighbourState, selfState) {
    const nb = blockForState(neighbourState);
    if (!nb) return false;
    if (nb.name.endsWith('_fence') && WOODEN(nb.name) === WOODEN(blockForState(selfState).name)) return true;
    return !!nb.boundingBox && nb.boundingBox === 'block' && !nb.transparent && !isAir263(neighbourState);
  }

  function finishShapes(world) {
    for (const key of shapePositions) {
      const [x, y, z] = key.split(',').map(Number);
      const state = world.stateAt(x, y, z);
      const b = blockForState(state);
      if (!b || !b.name.endsWith('_fence')) continue;
      const props = {};
      for (const p of b.states) props[p.name] = valueOfState263(state, p.name) === 'true';
      props.north = fenceConnects(world.stateAt(x, y, z - 1), state);
      props.east = fenceConnects(world.stateAt(x + 1, y, z), state);
      props.south = fenceConnects(world.stateAt(x, y, z + 1), state);
      props.west = fenceConnects(world.stateAt(x - 1, y, z), state);
      world.setState(x, y, z, stateWith263(b.name, props));
    }
    shapePositions.clear();
  }

  function gatherStarts(cx, cz, structureId, radius = 8) {
    const found = [];
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const start = startForChunk(structureId, cx + dx, cz + dz);
        if (start) found.push(start);
      }
    }
    return found;
  }

  function takeStructureEntities(cx, cz) {
    const k = cx + ',' + cz;
    const list = chunkEntityRecords.get(k);
    if (!list || !list.length) return [];
    chunkEntityRecords.delete(k);
    return list;
  }

  // GenerationStep.Decoration ordinal 3 (underground_structures). Vanilla
  // groups the whole structure registry by step and calls
  // setFeatureSeed(decorationSeed, registryIndexWithinStep, 3) once per entry,
  // whether or not it has starts in this chunk. The server loads its datapack
  // resources in key order, so the step-3 indices are
  // buried_treasure=0, mineshaft=1, mineshaft_mesa=2, trail_ruins=3,
  // trial_chambers=4. Sweeping all five indices against the seed-42 oracle
  // (tests/structindex263.mjs, chunk 0,0) confirms it: index 1 leaves 3
  // mineshaft cells, index 0 leaves 23, and index 4 (the order
  // VanillaRegistries.createWorldLookup reports) leaves 30. The other three
  // structures are not implemented yet but still occupy their index.
  const STEP = 3;
  const REGISTRY_ORDER = [
    null, // minecraft:buried_treasure (index 0)
    'minecraft:mineshaft', // index 1
    'minecraft:mineshaft_mesa', // index 2
    null, // minecraft:trail_ruins (index 3)
    null, // minecraft:trial_chambers (index 4)
  ];
  // Diagnostic override for the mineshaft feature-seed index (see
  // tests/structindex263.mjs); unset in normal runs.
  if (globalThis.__MC263_MINESHAFT_INDEX !== undefined) {
    for (let i = 0; i < REGISTRY_ORDER.length; i++) {
      if (REGISTRY_ORDER[i] === 'minecraft:mineshaft') REGISTRY_ORDER[i] = null;
    }
    REGISTRY_ORDER[globalThis.__MC263_MINESHAFT_INDEX] = 'minecraft:mineshaft';
  }

  // Vanilla-shaped NBT for a single structure start (or INVALID when null).
  function serializeStart(start) {
    if (!start) return { id: 'INVALID' };
    const bb = start.boundingBox;
    const orientOf = (p) => (p && typeof p.getOrientation === 'function') ? (p.getOrientation() || 'NONE') : (p && p.orientation) || 'NONE';
    const genDepthOf = (p) => (p && typeof p.getGenDepth === 'function') ? (p.getGenDepth() | 0) : ((p && (p.genDepth | 0)) || 0);
    const bbOf = (p) => {
      const b = (p && typeof p.getBoundingBox === 'function') ? p.getBoundingBox() : (p && p.boundingBox);
      return [b.minX | 0, b.minY | 0, b.minZ | 0, b.maxX | 0, b.maxY | 0, b.maxZ | 0];
    };
    const pieces = (start.pieces || []).map((p) => {
      const orientation = orientOf(p);
      const mirror = (orientation === 'SOUTH' || orientation === 'WEST') ? 'LEFT_RIGHT' : 'NONE';
      const rotation = (orientation === 'WEST' || orientation === 'EAST') ? 'CLOCKWISE_90' : 'NONE';
      return {
        id: (p && p.pieceType) ? String(p.pieceType) : 'piece',
        BB: bbOf(p),
        GD: genDepthOf(p),
        Depth: genDepthOf(p),
        depth: genDepthOf(p),
        O: orientation,
        orientation: orientation,
        Mirror: mirror,
        mirror: mirror,
        Rot: rotation,
        Rotation: rotation,
      };
    });
    const topBB = [bb.minX | 0, bb.minY | 0, bb.minZ | 0, bb.maxX | 0, bb.maxY | 0, bb.maxZ | 0];
    return {
      id: start.structure,
      ChunkX: start.chunkX | 0,
      ChunkZ: start.chunkZ | 0,
      BB: topBB,
      Children: pieces,
      pieces: pieces,
      reference: { x: (start.chunkX | 0) * 16 + 8, y: 0, z: (start.chunkZ | 0) * 16 + 8 },
    };
  }

  return {
    seed, minY, height, seaLevel, biomeHasTag,
    startForChunk, gatherStarts, finishShapes, takeStructureEntities,
    /** Add a fence/bars position collected by another placement pass. */
    addShape(x, y, z) { shapePositions.add(x + ',' + y + ',' + z); },
    serializeStart,
    structureIds: () => ALL_STRUCTURE_IDS.slice(),
    /** world must expose stateAt/setState/heightAt/minY/height/biomeHasTag. */
    placeStructureStep(world, cx, cz, decoSeed, random, options = null) {
      world.noteStructureShape = noteShape;
      const chunkBB = new BoundingBox263(cx * 16, minY + 1, cz * 16, cx * 16 + 15, minY + height - 1, cz * 16 + 15);
      const onlyIds = options && options.onlyIds ? new Set(options.onlyIds) : null;
      const prevSink = world.__mc263StructureEntitySink;
      const sink = [];
      world.__mc263StructureEntitySink = sink;
      try {
        for (let index = 0; index < ALL_STRUCTURE_IDS.length; index++) {
          const structureId = ALL_STRUCTURE_IDS[index];
          if (!structureId) continue;
          if (onlyIds && !onlyIds.has(structureId)) continue;
          random.setSeed(BigInt.asIntN(64, BigInt(decoSeed) + BigInt(index) + BigInt(10000 * STEP)));
          const monumentOnly = onlyIds && onlyIds.has('minecraft:monument');
          const starts = gatherStarts(cx, cz, structureId, monumentOnly ? 2 : 8);
          if (skipPaintIds && skipPaintIds.has(structureId)) continue;
          for (const start of starts) {
            for (const piece of start.pieces) {
              if (!pieceTouchesChunk(piece, chunkBB)) continue;
              piece.postProcess(world, random, chunkBB);
            }
          }
        }
      } finally {
        world.__mc263StructureEntitySink = prevSink;
        if (sink.length) {
          const key = cx + ',' + cz;
          let list = chunkEntityRecords.get(key);
          if (!list) { list = []; chunkEntityRecords.set(key, list); }
          for (const r of sink) list.push(r);
        }
      }
    },
    placeInChunk(world, cx, cz, random) {
      const chunkBB = new BoundingBox263(cx * 16, minY + 1, cz * 16, cx * 16 + 15, minY + height - 1, cz * 16 + 15);
      const prevSink = world.__mc263StructureEntitySink;
      const sink = [];
      world.__mc263StructureEntitySink = sink;
      try {
        for (const structureId of ALL_STRUCTURE_IDS) {
          if (!structureId) continue;
          if (skipPaintIds && skipPaintIds.has(structureId)) continue;
          for (const start of gatherStarts(cx, cz, structureId)) {
            for (const piece of start.pieces) {
              if (!pieceTouchesChunk(piece, chunkBB)) continue;
              piece.postProcess(world, random, chunkBB);
            }
          }
        }
      } finally {
        world.__mc263StructureEntitySink = prevSink;
        if (sink.length) {
          const key = cx + ',' + cz;
          let list = chunkEntityRecords.get(key);
          if (!list) { list = []; chunkEntityRecords.set(key, list); }
          for (const r of sink) list.push(r);
        }
      }
    },
  };
}

export { MineShaftRoom263, MineShaftCorridor263, MineShaftCrossing263, MineShaftStairs263, StructurePiecesBuilder };
