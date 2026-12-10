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
import {
  blockForState, defaultState263, isAir263, properties263, valueOfState263, stateWith263,
} from '../../world/blocks263.js';

const chunkKey = (cx, cz) => cx + ',' + cz;

// ---- random -----------------------------------------------------------

/** WorldgenRandom over LegacyRandomSource (structures use the LCG, not Xoroshiro). */
export class StructureRandom extends CarverRandom {
  nextBoolean() { return this.r.nextBoolean(); }
  nextDouble() { return this.r.nextDouble(); }
  setFeatureSeed(seed, index, step) {
    const v = BigInt.asIntN(64, BigInt(seed) + BigInt(index | 0) + BigInt((10000 * (step | 0)) | 0));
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

/**
 * @param {object} opts
 * @param {bigint|number} opts.seed level seed
 * @param {number} opts.minY
 * @param {number} opts.height
 * @param {number} opts.seaLevel
 * @param {(qx:number,qy:number,qz:number)=>string} opts.biomeAtQuart noise biome at quart coords
 * @param {Map<string,Set<string>>} opts.biomeTags biome tags by id (names without namespace)
 * @param {object} [opts.placedStructureSets] ignored (mineshaft fixed)
 */
export function createStructureContext263(opts) {
  const { seed, minY, height, seaLevel, biomeAtQuart, biomeTags } = opts;
  const starts = new Map(); // "structure|cx,cz" -> start | null

  // structure_set/mineshafts.json: spacing 1, separation 0, salt 0,
  // frequency 0.004, legacy_type_3, two weight-1 entries.
  const SET = {
    spacing: 1, separation: 0, salt: 0, frequency: 0.004,
    entries: [
      { structure: 'minecraft:mineshaft', weight: 1 },
      { structure: 'minecraft:mineshaft_mesa', weight: 1 },
    ],
  };

  function biomeHasTag(biomeName, tag) {
    if (!biomeTags) return false;
    const set = biomeTags.get(tag);
    return !!set && set.has(biomeName.replace(NAMESPACE, ''));
  }

  function frequencyPass(cx, cz) {
    const r = new StructureRandom(0);
    r.setLargeFeatureSeed(BigInt.asIntN(64, BigInt(seed)), cx, cz);
    return r.nextDouble() < SET.frequency;
  }

  function selectStructure(cx, cz) {
    const r = new StructureRandom(0);
    r.setLargeFeatureSeed(BigInt.asIntN(64, BigInt(seed)), cx, cz);
    const options = SET.entries.slice();
    let total = 0;
    for (const e of options) total += e.weight;
    while (options.length) {
      let choice = r.nextInt(total);
      let index = 0;
      while (choice - options[index].weight >= 0) {
        choice -= options[index].weight;
        index++;
      }
      const selected = options[index];
      if (selected) return selected;
      options.splice(index, 1);
      total -= selected.weight;
    }
    return null;
  }

  function generateStart(structureId, cx, cz) {
    const type = TYPES[structureId];
    if (!type) return null;
    const rng = new StructureRandom(0);
    rng.setLargeFeatureSeed(BigInt.asIntN(64, BigInt(seed)), cx, cz);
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
    // GenerationContext.isValidBiome at the stub position.
    const startPos = { x: cx * 16 + 8, y: 50 + dy, z: cz * 16 };
    const biome = biomeAtQuart(startPos.x >> 2, startPos.y >> 2, startPos.z >> 2);
    const tag = structureId === 'minecraft:mineshaft_mesa'
      ? 'minecraft:has_structure/mineshaft_mesa'
      : 'minecraft:has_structure/mineshaft';
    if (!biomeHasTag(biome, tag)) return null;
    return {
      structure: structureId, chunkX: cx, chunkZ: cz, dy,
      pieces: builder.pieces,
      boundingBox: builder.getBoundingBox(),
    };
  }

  // One structure_set placement per chunk: the frequency gate and the
  // weighted selection run once, and only the first structure whose biome
  // check passes becomes a start (tryGenerateStructure order).
  function chunkStart(cx, cz) {
    const key = cx + ',' + cz;
    if (starts.has(key)) return starts.get(key);
    let start = null;
    if (frequencyPass(cx, cz)) {
      const selected = selectStructure(cx, cz);
      if (selected) {
        const order = [selected, ...SET.entries.filter((e) => e !== selected)];
        for (const entry of order) {
          start = generateStart(entry.structure, cx, cz);
          if (start) break;
        }
      }
    }
    starts.set(key, start);
    return start;
  }

  function startForChunk(structureId, cx, cz) {
    const start = chunkStart(cx, cz);
    return start && start.structure === structureId ? start : null;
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

  function gatherStarts(cx, cz, structureId) {
    const found = [];
    for (let dz = -8; dz <= 8; dz++) {
      for (let dx = -8; dx <= 8; dx++) {
        const start = startForChunk(structureId, cx + dx, cz + dz);
        if (start) found.push(start);
      }
    }
    return found;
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

  return {
    seed, minY, height, seaLevel, biomeHasTag,
    startForChunk, gatherStarts, finishShapes,
    /** world must expose stateAt/setState/heightAt/minY/height/biomeHasTag. */
    placeStructureStep(world, cx, cz, decoSeed, random) {
      world.noteStructureShape = noteShape;
      const chunkBB = new BoundingBox263(cx * 16, minY + 1, cz * 16, cx * 16 + 15, minY + height - 1, cz * 16 + 15);
      for (let index = 0; index < REGISTRY_ORDER.length; index++) {
        const structureId = REGISTRY_ORDER[index];
        if (!structureId) continue;
        // Feature RNG is the caller's Xoroshiro WorldgenRandom: vanilla
        // setFeatureSeed(decorationSeed, index, 3) is setSeed(seed+i+10000*step).
        random.setSeed(BigInt.asIntN(64, BigInt(decoSeed) + BigInt(index) + BigInt(10000 * STEP)));
        const starts = gatherStarts(cx, cz, structureId);
        for (const start of starts) {
          for (const piece of start.pieces) {
            if (!piece.getBoundingBox().intersects(chunkBB)) continue;
            piece.postProcess(world, random, chunkBB);
          }
        }
      }
    },
    placeInChunk(world, cx, cz, random) {
      const chunkBB = new BoundingBox263(cx * 16, minY + 1, cz * 16, cx * 16 + 15, minY + height - 1, cz * 16 + 15);
      for (const structureId of REGISTRY_ORDER) {
        if (!structureId) continue;
        for (const start of gatherStarts(cx, cz, structureId)) {
          for (const piece of start.pieces) {
            if (!piece.getBoundingBox().intersects(chunkBB)) continue;
            piece.postProcess(world, random, chunkBB);
          }
        }
      }
    },
  };
}

export { MineShaftRoom263, MineShaftCorridor263, MineShaftCrossing263, MineShaftStairs263, StructurePiecesBuilder };
