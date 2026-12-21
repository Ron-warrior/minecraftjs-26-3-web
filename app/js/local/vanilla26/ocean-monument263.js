// ocean-monument263.js — exact 26.3 OceanMonumentPieces generator.
//
// Ported line-for-line from the 26.3 OceanMonumentPieces class: the room
// graph (RoomDefinition grid, shuffles, source/loop closure, fitter order),
// the piece set (entry, core, double-X/Y/Z/XY/YZ rooms, simple rooms, simple
// top sponge rooms, wing rooms, penthouse) and every postProcess block/write
// order, including the decoration-RNG draws in SimpleRoom and SimpleTopRoom,
// water filling (sea level / ice keep), the gold core and the three elder
// guardian structure spawns.  No monument NBT templates exist in 26.3.
//
// The old deterministic shell painter in structures263.js stays as the
// fallback when this generator cannot run.

import { defaultState263, blockForState, isAir263 } from '../../modules/shared.js';

const HORIZONTAL = ['NORTH', 'EAST', 'SOUTH', 'WEST'];
const DIR = { DOWN: 0, UP: 1, NORTH: 2, SOUTH: 3, WEST: 4, EAST: 5 };
// OceanMonumentStructure.BIOME_RANGE_CHECK (MonumentBuilding.BIOME_RANGE_CHECK)
export const OCEAN_MONUMENT_BIOME_RANGE_CHECK = 29;
export const REQUIRED_OCEAN_MONUMENT_SURROUNDING_TAG = 'minecraft:required_ocean_monument_surrounding';
const OPPOSITE = [1, 0, 3, 2, 5, 4];
const DIR_STEP = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
const FILL_KEEP = new Set(['ice', 'packed_ice', 'blue_ice', 'water']);

let ST = null;
function states() {
  if (!ST) {
    ST = {
      gray: defaultState263('prismarine'),
      light: defaultState263('prismarine_bricks'),
      black: defaultState263('dark_prismarine'),
      lamp: defaultState263('sea_lantern'),
      water: defaultState263('water'),
      air: defaultState263('air'),
      gold: defaultState263('gold_block'),
      wetSponge: defaultState263('wet_sponge'),
    };
  }
  return ST;
}
function blockNameOf(state) {
  const b = blockForState(state);
  return b ? b.name : '';
}

export class MonumentBox {
  constructor(minX, minY, minZ, maxX, maxY, maxZ) {
    this.minX = minX; this.minY = minY; this.minZ = minZ;
    this.maxX = maxX; this.maxY = maxY; this.maxZ = maxZ;
  }
  move(dx, dy, dz) {
    this.minX += dx; this.maxX += dx;
    this.minY += dy; this.maxY += dy;
    this.minZ += dz; this.maxZ += dz;
    return this;
  }
  intersects(o) {
    return this.maxX >= o.minX && this.minX <= o.maxX && this.maxZ >= o.minZ && this.minZ <= o.maxZ
      && this.maxY >= o.minY && this.minY <= o.maxY;
  }
  isInside(x, y, z) {
    return x >= this.minX && x <= this.maxX && z >= this.minZ && z <= this.maxZ
      && y >= this.minY && y <= this.maxY;
  }
}

function fromCorners(a, b) {
  return new MonumentBox(
    Math.min(a.x, b.x), Math.min(a.y, b.y), Math.min(a.z, b.z),
    Math.max(a.x, b.x), Math.max(a.y, b.y), Math.max(a.z, b.z),
  );
}

function makeBox0(orientation, width, height, depth) {
  if (orientation === 'NORTH' || orientation === 'SOUTH') {
    return new MonumentBox(0, 0, 0, width - 1, height - 1, depth - 1);
  }
  return new MonumentBox(0, 0, 0, depth - 1, height - 1, width - 1);
}

function makeRoomBox(orientation, roomDef, roomWidth, roomHeight, roomDepth) {
  const roomIndex = roomDef.index;
  const roomX = roomIndex % 5;
  const roomZ = Math.floor(roomIndex / 5) % 5;
  const roomY = Math.floor(roomIndex / 25);
  const b = makeBox0(orientation, roomWidth * 8, roomHeight * 4, roomDepth * 8);
  if (orientation === 'NORTH') b.move(roomX * 8, roomY * 4, -(roomZ + roomDepth) * 8 + 1);
  else if (orientation === 'SOUTH') b.move(roomX * 8, roomY * 4, roomZ * 8);
  else if (orientation === 'WEST') b.move(-(roomZ + roomDepth) * 8 + 1, roomY * 4, roomX * 8);
  else b.move(roomZ * 8, roomY * 4, roomX * 8);
  return b;
}

function getRoomIndex(roomX, roomY, roomZ) {
  return roomY * 25 + roomZ * 5 + roomX;
}

export class RoomDefinition {
  constructor(roomIndex) {
    this.index = roomIndex;
    this.connections = new Array(6).fill(null);
    this.opening = new Array(6).fill(false);
    this.claimed = false;
    this.isSource = false;
    this.scanIndex = 0;
  }
  setConnection(direction, definition) {
    this.connections[direction] = definition;
    definition.connections[OPPOSITE[direction]] = this;
  }
  updateOpenings() {
    for (let i = 0; i < 6; i++) this.opening[i] = this.connections[i] != null;
  }
  findSource(scanIndex) {
    if (this.isSource) return true;
    this.scanIndex = scanIndex;
    for (let i = 0; i < 6; i++) {
      if (this.connections[i] != null && this.opening[i]
        && this.connections[i].scanIndex !== scanIndex && this.connections[i].findSource(scanIndex)) {
        return true;
      }
    }
    return false;
  }
  isSpecial() { return this.index >= 75; }
  countOpenings() {
    let c = 0;
    for (let i = 0; i < 6; i++) if (this.opening[i]) c++;
    return c;
  }
}

class MonumentPiece {
  constructor(pieceType, genDepth, orientation, boundingBox, seaLevel, roomDef = null) {
    this.pieceType = pieceType;
    this.genDepth = genDepth | 0;
    this.orientation = orientation;
    this.boundingBox = boundingBox;
    this.seaLevel = seaLevel | 0;
    this.roomDef = roomDef;
  }
  setOrientation(o) { this.orientation = o; }
  getOrientation() { return this.orientation; }
  getGenDepth() { return this.genDepth; }
  getBoundingBox() { return this.boundingBox; }
  getWorldX(x, z) {
    switch (this.orientation) {
      case 'NORTH': case 'SOUTH': return this.boundingBox.minX + x;
      case 'WEST': return this.boundingBox.maxX - z;
      case 'EAST': return this.boundingBox.minX + z;
      default: return x;
    }
  }
  getWorldY(y) { return y + this.boundingBox.minY; }
  getWorldZ(x, z) {
    switch (this.orientation) {
      case 'NORTH': return this.boundingBox.maxZ - z;
      case 'SOUTH': return this.boundingBox.minZ + z;
      case 'WEST': case 'EAST': return this.boundingBox.minZ + x;
      default: return z;
    }
  }
  getWorldPos(x, y, z) {
    return { x: this.getWorldX(x, z), y: this.getWorldY(y), z: this.getWorldZ(x, z) };
  }
  put(level, state, x, y, z, chunkBB) {
    const wx = this.getWorldX(x, z), wy = this.getWorldY(y), wz = this.getWorldZ(x, z);
    if (!chunkBB.isInside(wx, wy, wz)) return;
    level.setState(wx, wy, wz, state);
  }
  getBlock(level, x, y, z, chunkBB) {
    const wx = this.getWorldX(x, z), wy = this.getWorldY(y), wz = this.getWorldZ(x, z);
    if (!chunkBB.isInside(wx, wy, wz)) return 0;
    return level.stateAt(wx, wy, wz) | 0;
  }
  box(level, chunkBB, x0, y0, z0, x1, y1, z1, state) {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) this.put(level, state, x, y, z, chunkBB);
      }
    }
  }
  fillOnly(level, chunkBB, x0, y0, z0, x1, y1, z1, target) {
    const st = states();
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) {
          if (this.getBlock(level, x, y, z, chunkBB) === st.water) {
            this.put(level, target, x, y, z, chunkBB);
          }
        }
      }
    }
  }
  water(level, chunkBB, x0, y0, z0, x1, y1, z1) {
    const st = states();
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) {
          const block = this.getBlock(level, x, y, z, chunkBB);
          if (FILL_KEEP.has(blockNameOf(block))) continue;
          if (this.getWorldY(y) >= this.seaLevel && block !== st.water) {
            this.put(level, st.air, x, y, z, chunkBB);
          } else {
            this.put(level, st.water, x, y, z, chunkBB);
          }
        }
      }
    }
  }
  defaultFloor(level, chunkBB, xOff, zOff, downOpening) {
    const st = states();
    if (downOpening) {
      this.box(level, chunkBB, xOff + 0, 0, zOff + 0, xOff + 2, 0, zOff + 7, st.gray);
      this.box(level, chunkBB, xOff + 5, 0, zOff + 0, xOff + 7, 0, zOff + 7, st.gray);
      this.box(level, chunkBB, xOff + 3, 0, zOff + 0, xOff + 4, 0, zOff + 2, st.gray);
      this.box(level, chunkBB, xOff + 3, 0, zOff + 5, xOff + 4, 0, zOff + 7, st.gray);
      this.box(level, chunkBB, xOff + 3, 0, zOff + 2, xOff + 4, 0, zOff + 2, st.light);
      this.box(level, chunkBB, xOff + 3, 0, zOff + 5, xOff + 4, 0, zOff + 5, st.light);
      this.box(level, chunkBB, xOff + 2, 0, zOff + 3, xOff + 2, 0, zOff + 4, st.light);
      this.box(level, chunkBB, xOff + 5, 0, zOff + 3, xOff + 5, 0, zOff + 4, st.light);
    } else {
      this.box(level, chunkBB, xOff + 0, 0, zOff + 0, xOff + 7, 0, zOff + 7, st.gray);
    }
  }
  chunkIntersects(chunkBB, x0, z0, x1, z1) {
    const wx0 = this.getWorldX(x0, z0), wz0 = this.getWorldZ(x0, z0);
    const wx1 = this.getWorldX(x1, z1), wz1 = this.getWorldZ(x1, z1);
    return chunkBB.maxX >= Math.min(wx0, wx1) && chunkBB.minX <= Math.max(wx0, wx1)
      && chunkBB.maxZ >= Math.min(wz0, wz1) && chunkBB.minZ <= Math.max(wz0, wz1);
  }
  fillColumnDown(level, state, x, startY, z, chunkBB) {
    let wx = this.getWorldX(x, z), wy = this.getWorldY(startY), wz = this.getWorldZ(x, z);
    if (!chunkBB.isInside(wx, wy, wz)) return;
    const minY = Number.isFinite(level.minY) ? level.minY : -64;
    while (wy > minY + 1) {
      const cur = level.stateAt(wx, wy, wz) | 0;
      const name = blockNameOf(cur);
      const repl = isAir263(cur) || name === 'water' || name === 'lava' || name === 'bubble_column'
        || name === 'glow_lichen' || name === 'seagrass' || name === 'tall_seagrass';
      if (!repl) break;
      level.setState(wx, wy, wz, state);
      wy--;
    }
  }
  spawnElder(level, chunkBB, x, y, z) {
    const wx = this.getWorldX(x, z), wy = this.getWorldY(y), wz = this.getWorldZ(x, z);
    if (!chunkBB.isInside(wx, wy, wz)) return;
    const sink = level.__mc263StructureEntitySink;
    if (Array.isArray(sink)) {
      sink.push({
        x: wx + 0.5, y: wy, z: wz + 0.5,
        nbt: { id: 'minecraft:elder_guardian', Pos: [wx + 0.5, wy, wz + 0.5], Rotation: [0, 0] },
      });
    }
  }
}

function shuffle(list, random) {
  for (let i = list.length; i > 1; i--) {
    const j = random.nextInt(i);
    const t = list[i - 1]; list[i - 1] = list[j]; list[j] = t;
  }
  return list;
}

export class MonumentBuilding extends MonumentPiece {
  constructor(random, west, north, direction, seaLevel) {
    super('minecraft:omb', 0, direction,
      new MonumentBox(west, 39, north, west + 57, 61, north + 57), seaLevel, null);
    this.sourceRoom = null;
    this.coreRoom = null;
    this.childPieces = [];
    const roomDefinitions = this.generateRoomGraph(random);
    this.sourceRoom.claimed = true;
    this.childPieces.push(new OceanMonumentEntryRoom(direction, this.sourceRoom, seaLevel));
    this.childPieces.push(new OceanMonumentCoreRoom(direction, this.coreRoom, seaLevel));
    for (const definition of roomDefinitions) {
      if (!definition.claimed && !definition.isSpecial()) {
        for (const fitter of FITTERS) {
          if (fitter.fits(definition)) {
            this.childPieces.push(fitter.create(direction, definition, random, seaLevel));
            break;
          }
        }
      }
    }
    const offset = this.getWorldPos(9, 0, 22);
    for (const child of this.childPieces) child.getBoundingBox().move(offset.x, offset.y, offset.z);
    const leftWing = fromCorners(this.getWorldPos(1, 1, 1), this.getWorldPos(23, 8, 21));
    const rightWing = fromCorners(this.getWorldPos(34, 1, 1), this.getWorldPos(56, 8, 21));
    const penthouse = fromCorners(this.getWorldPos(22, 13, 22), this.getWorldPos(35, 17, 35));
    const wingRandom = random.nextInt();
    this.childPieces.push(new OceanMonumentWingRoom(direction, leftWing, wingRandom, seaLevel));
    this.childPieces.push(new OceanMonumentWingRoom(direction, rightWing, (wingRandom + 1) | 0, seaLevel));
    this.childPieces.push(new OceanMonumentPenthouse(direction, penthouse, seaLevel));
  }

  generateRoomGraph(random) {
    const roomGrid = new Array(75).fill(null);
    for (let x = 0; x < 5; x++) for (let z = 0; z < 4; z++) {
      const pos = getRoomIndex(x, 0, z); roomGrid[pos] = new RoomDefinition(pos);
    }
    for (let x = 0; x < 5; x++) for (let z = 0; z < 4; z++) {
      const pos = getRoomIndex(x, 1, z); roomGrid[pos] = new RoomDefinition(pos);
    }
    for (let x = 1; x < 4; x++) for (let z = 0; z < 2; z++) {
      const pos = getRoomIndex(x, 2, z); roomGrid[pos] = new RoomDefinition(pos);
    }
    this.sourceRoom = roomGrid[getRoomIndex(2, 0, 0)];
    for (let x = 0; x < 5; x++) {
      for (let z = 0; z < 5; z++) {
        for (let y = 0; y < 3; y++) {
          const pos = getRoomIndex(x, y, z);
          if (roomGrid[pos] == null) continue;
          for (let dir = 0; dir < 6; dir++) {
            const step = DIR_STEP[dir];
            const nx = x + step[0], ny = y + step[1], nz = z + step[2];
            if (nx >= 0 && nx < 5 && nz >= 0 && nz < 5 && ny >= 0 && ny < 3) {
              const npos = getRoomIndex(nx, ny, nz);
              if (roomGrid[npos] != null) {
                if (nz === z) roomGrid[pos].setConnection(dir, roomGrid[npos]);
                else roomGrid[pos].setConnection(OPPOSITE[dir], roomGrid[npos]);
              }
            }
          }
        }
      }
    }
    const roofRoom = new RoomDefinition(1003);
    const leftWing = new RoomDefinition(1001);
    const rightWing = new RoomDefinition(1002);
    roomGrid[getRoomIndex(2, 2, 0)].setConnection(DIR.UP, roofRoom);
    roomGrid[getRoomIndex(0, 1, 0)].setConnection(DIR.SOUTH, leftWing);
    roomGrid[getRoomIndex(4, 1, 0)].setConnection(DIR.SOUTH, rightWing);
    roofRoom.claimed = true;
    leftWing.claimed = true;
    rightWing.claimed = true;
    this.sourceRoom.isSource = true;
    this.coreRoom = roomGrid[getRoomIndex(random.nextInt(4), 0, 2)];
    this.coreRoom.claimed = true;
    this.coreRoom.connections[DIR.EAST].claimed = true;
    this.coreRoom.connections[DIR.NORTH].claimed = true;
    this.coreRoom.connections[DIR.EAST].connections[DIR.NORTH].claimed = true;
    this.coreRoom.connections[DIR.UP].claimed = true;
    this.coreRoom.connections[DIR.EAST].connections[DIR.UP].claimed = true;
    this.coreRoom.connections[DIR.NORTH].connections[DIR.UP].claimed = true;
    this.coreRoom.connections[DIR.EAST].connections[DIR.NORTH].connections[DIR.UP].claimed = true;
    const roomDefs = [];
    for (const definition of roomGrid) {
      if (definition != null) {
        definition.updateOpenings();
        roomDefs.push(definition);
      }
    }
    roofRoom.updateOpenings();
    shuffle(roomDefs, random);
    let scanIndex = 1;
    for (const definition of roomDefs) {
      let closeCount = 0;
      let attemptCount = 0;
      while (closeCount < 2 && attemptCount < 5) {
        attemptCount++;
        const f = random.nextInt(6);
        if (definition.opening[f]) {
          const of = OPPOSITE[f];
          definition.opening[f] = false;
          definition.connections[f].opening[of] = false;
          if (definition.findSource(scanIndex++) && definition.connections[f].findSource(scanIndex++)) {
            closeCount++;
          } else {
            definition.opening[f] = true;
            definition.connections[f].opening[of] = true;
          }
        }
      }
    }
    roomDefs.push(roofRoom, leftWing, rightWing);
    return roomDefs;
  }

  postProcess(level, random, chunkBB) {
    let waterHeight = Math.max(this.seaLevel, 64) - this.boundingBox.minY;
    this.water(level, chunkBB, 0, 0, 0, 58, waterHeight, 58);
    this.generateWing(false, 0, level, random, chunkBB);
    this.generateWing(true, 33, level, random, chunkBB);
    this.generateEntranceArchs(level, random, chunkBB);
    this.generateEntranceWall(level, random, chunkBB);
    this.generateRoofPiece(level, random, chunkBB);
    this.generateLowerWall(level, random, chunkBB);
    this.generateMiddleWall(level, random, chunkBB);
    this.generateUpperWall(level, random, chunkBB);

    for (let pillarX = 0; pillarX < 7; pillarX++) {
       let pillarZ = 0;

       while (pillarZ < 7) {
          if (pillarZ == 0 && pillarX == 3) {
             pillarZ = 6;
          }

          let bx = pillarX * 9;
          let bz = pillarZ * 9;

          for (let w = 0; w < 4; w++) {
             for (let d = 0; d < 4; d++) {
                this.put(level, ST.light, bx + w, 0, bz + d, chunkBB);
                this.fillColumnDown(level, ST.light, bx + w, -1, bz + d, chunkBB);
             }
          }

          if (pillarX != 0 && pillarX != 6) {
             pillarZ += 6;
          } else {
             pillarZ++;
          }
       }
    }

    for (let i = 0; i < 5; i++) {
       this.water(level, chunkBB, -1 - i, 0 + i * 2, -1 - i, -1 - i, 23, 58 + i);
       this.water(level, chunkBB, 58 + i, 0 + i * 2, -1 - i, 58 + i, 23, 58 + i);
       this.water(level, chunkBB, 0 - i, 0 + i * 2, -1 - i, 57 + i, 23, -1 - i);
       this.water(level, chunkBB, 0 - i, 0 + i * 2, 58 + i, 57 + i, 23, 58 + i);
    }

    for (const child of this.childPieces) {
       if (child.getBoundingBox().intersects(chunkBB)) child.postProcess(level, random, chunkBB);
    }

  }
  generateWing(isFlipped, xoff, level, random, chunkBB) {
    let sectionWidth = 24;
    if (this.chunkIntersects(chunkBB, xoff, 0, xoff + 23, 20)) {
       this.box(level, chunkBB, xoff + 0, 0, 0, xoff + 24, 0, 20, ST.gray);
       this.water(level, chunkBB, xoff + 0, 1, 0, xoff + 24, 10, 20);

       for (let i = 0; i < 4; i++) {
          this.box(level, chunkBB, xoff + i, i + 1, i, xoff + i, i + 1, 20, ST.light);
          this.box(level, chunkBB, xoff + i + 7, i + 5, i + 7, xoff + i + 7, i + 5, 20, ST.light);
          this.box(level, chunkBB, xoff + 17 - i, i + 5, i + 7, xoff + 17 - i, i + 5, 20, ST.light);
          this.box(level, chunkBB, xoff + 24 - i, i + 1, i, xoff + 24 - i, i + 1, 20, ST.light);
          this.box(level, chunkBB, xoff + i + 1, i + 1, i, xoff + 23 - i, i + 1, i, ST.light);
          this.box(level, chunkBB, xoff + i + 8, i + 5, i + 7, xoff + 16 - i, i + 5, i + 7, ST.light);
       }

       this.box(level, chunkBB, xoff + 4, 4, 4, xoff + 6, 4, 20, ST.gray);
       this.box(level, chunkBB, xoff + 7, 4, 4, xoff + 17, 4, 6, ST.gray);
       this.box(level, chunkBB, xoff + 18, 4, 4, xoff + 20, 4, 20, ST.gray);
       this.box(level, chunkBB, xoff + 11, 8, 11, xoff + 13, 8, 20, ST.gray);
       this.put(level, ST.light, xoff + 12, 9, 12, chunkBB);
       this.put(level, ST.light, xoff + 12, 9, 15, chunkBB);
       this.put(level, ST.light, xoff + 12, 9, 18, chunkBB);
       let leftPos = xoff + (isFlipped ? 19 : 5);
       let rightPos = xoff + (isFlipped ? 5 : 19);

       for (let z = 20; z >= 5; z -= 3) {
          this.put(level, ST.light, leftPos, 5, z, chunkBB);
       }

       for (let z = 19; z >= 7; z -= 3) {
          this.put(level, ST.light, rightPos, 5, z, chunkBB);
       }

       for (let i = 0; i < 4; i++) {
          let pos = isFlipped ? xoff + 24 - (17 - i * 3) : xoff + 17 - i * 3;
          this.put(level, ST.light, pos, 5, 5, chunkBB);
       }

       this.put(level, ST.light, rightPos, 5, 5, chunkBB);
       this.box(level, chunkBB, xoff + 11, 1, 12, xoff + 13, 7, 12, ST.gray);
       this.box(level, chunkBB, xoff + 12, 1, 11, xoff + 12, 7, 13, ST.gray);
    }

  }
  generateEntranceArchs(level, random, chunkBB) {
    if (this.chunkIntersects(chunkBB, 22, 5, 35, 17)) {
       this.water(level, chunkBB, 25, 0, 0, 32, 8, 20);

       for (let i = 0; i < 4; i++) {
          this.box(level, chunkBB, 24, 2, 5 + i * 4, 24, 4, 5 + i * 4, ST.light);
          this.box(level, chunkBB, 22, 4, 5 + i * 4, 23, 4, 5 + i * 4, ST.light);
          this.put(level, ST.light, 25, 5, 5 + i * 4, chunkBB);
          this.put(level, ST.light, 26, 6, 5 + i * 4, chunkBB);
          this.put(level, ST.lamp, 26, 5, 5 + i * 4, chunkBB);
          this.box(level, chunkBB, 33, 2, 5 + i * 4, 33, 4, 5 + i * 4, ST.light);
          this.box(level, chunkBB, 34, 4, 5 + i * 4, 35, 4, 5 + i * 4, ST.light);
          this.put(level, ST.light, 32, 5, 5 + i * 4, chunkBB);
          this.put(level, ST.light, 31, 6, 5 + i * 4, chunkBB);
          this.put(level, ST.lamp, 31, 5, 5 + i * 4, chunkBB);
          this.box(level, chunkBB, 27, 6, 5 + i * 4, 30, 6, 5 + i * 4, ST.gray);
       }
    }

  }
  generateEntranceWall(level, random, chunkBB) {
    if (this.chunkIntersects(chunkBB, 15, 20, 42, 21)) {
       this.box(level, chunkBB, 15, 0, 21, 42, 0, 21, ST.gray);
       this.water(level, chunkBB, 26, 1, 21, 31, 3, 21);
       this.box(level, chunkBB, 21, 12, 21, 36, 12, 21, ST.gray);
       this.box(level, chunkBB, 17, 11, 21, 40, 11, 21, ST.gray);
       this.box(level, chunkBB, 16, 10, 21, 41, 10, 21, ST.gray);
       this.box(level, chunkBB, 15, 7, 21, 42, 9, 21, ST.gray);
       this.box(level, chunkBB, 16, 6, 21, 41, 6, 21, ST.gray);
       this.box(level, chunkBB, 17, 5, 21, 40, 5, 21, ST.gray);
       this.box(level, chunkBB, 21, 4, 21, 36, 4, 21, ST.gray);
       this.box(level, chunkBB, 22, 3, 21, 26, 3, 21, ST.gray);
       this.box(level, chunkBB, 31, 3, 21, 35, 3, 21, ST.gray);
       this.box(level, chunkBB, 23, 2, 21, 25, 2, 21, ST.gray);
       this.box(level, chunkBB, 32, 2, 21, 34, 2, 21, ST.gray);
       this.box(level, chunkBB, 28, 4, 20, 29, 4, 21, ST.light);
       this.put(level, ST.light, 27, 3, 21, chunkBB);
       this.put(level, ST.light, 30, 3, 21, chunkBB);
       this.put(level, ST.light, 26, 2, 21, chunkBB);
       this.put(level, ST.light, 31, 2, 21, chunkBB);
       this.put(level, ST.light, 25, 1, 21, chunkBB);
       this.put(level, ST.light, 32, 1, 21, chunkBB);

       for (let i = 0; i < 7; i++) {
          this.put(level, ST.black, 28 - i, 6 + i, 21, chunkBB);
          this.put(level, ST.black, 29 + i, 6 + i, 21, chunkBB);
       }

       for (let i = 0; i < 4; i++) {
          this.put(level, ST.black, 28 - i, 9 + i, 21, chunkBB);
          this.put(level, ST.black, 29 + i, 9 + i, 21, chunkBB);
       }

       this.put(level, ST.black, 28, 12, 21, chunkBB);
       this.put(level, ST.black, 29, 12, 21, chunkBB);

       for (let i = 0; i < 3; i++) {
          this.put(level, ST.black, 22 - i * 2, 8, 21, chunkBB);
          this.put(level, ST.black, 22 - i * 2, 9, 21, chunkBB);
          this.put(level, ST.black, 35 + i * 2, 8, 21, chunkBB);
          this.put(level, ST.black, 35 + i * 2, 9, 21, chunkBB);
       }

       this.water(level, chunkBB, 15, 13, 21, 42, 15, 21);
       this.water(level, chunkBB, 15, 1, 21, 15, 6, 21);
       this.water(level, chunkBB, 16, 1, 21, 16, 5, 21);
       this.water(level, chunkBB, 17, 1, 21, 20, 4, 21);
       this.water(level, chunkBB, 21, 1, 21, 21, 3, 21);
       this.water(level, chunkBB, 22, 1, 21, 22, 2, 21);
       this.water(level, chunkBB, 23, 1, 21, 24, 1, 21);
       this.water(level, chunkBB, 42, 1, 21, 42, 6, 21);
       this.water(level, chunkBB, 41, 1, 21, 41, 5, 21);
       this.water(level, chunkBB, 37, 1, 21, 40, 4, 21);
       this.water(level, chunkBB, 36, 1, 21, 36, 3, 21);
       this.water(level, chunkBB, 33, 1, 21, 34, 1, 21);
       this.water(level, chunkBB, 35, 1, 21, 35, 2, 21);
    }

  }
  generateRoofPiece(level, random, chunkBB) {
    if (this.chunkIntersects(chunkBB, 21, 21, 36, 36)) {
       this.box(level, chunkBB, 21, 0, 22, 36, 0, 36, ST.gray);
       this.water(level, chunkBB, 21, 1, 22, 36, 23, 36);

       for (let i = 0; i < 4; i++) {
          this.box(level, chunkBB, 21 + i, 13 + i, 21 + i, 36 - i, 13 + i, 21 + i, ST.light);
          this.box(level, chunkBB, 21 + i, 13 + i, 36 - i, 36 - i, 13 + i, 36 - i, ST.light);
          this.box(level, chunkBB, 21 + i, 13 + i, 22 + i, 21 + i, 13 + i, 35 - i, ST.light);
          this.box(level, chunkBB, 36 - i, 13 + i, 22 + i, 36 - i, 13 + i, 35 - i, ST.light);
       }

       this.box(level, chunkBB, 25, 16, 25, 32, 16, 32, ST.gray);
       this.box(level, chunkBB, 25, 17, 25, 25, 19, 25, ST.light);
       this.box(level, chunkBB, 32, 17, 25, 32, 19, 25, ST.light);
       this.box(level, chunkBB, 25, 17, 32, 25, 19, 32, ST.light);
       this.box(level, chunkBB, 32, 17, 32, 32, 19, 32, ST.light);
       this.put(level, ST.light, 26, 20, 26, chunkBB);
       this.put(level, ST.light, 27, 21, 27, chunkBB);
       this.put(level, ST.lamp, 27, 20, 27, chunkBB);
       this.put(level, ST.light, 26, 20, 31, chunkBB);
       this.put(level, ST.light, 27, 21, 30, chunkBB);
       this.put(level, ST.lamp, 27, 20, 30, chunkBB);
       this.put(level, ST.light, 31, 20, 31, chunkBB);
       this.put(level, ST.light, 30, 21, 30, chunkBB);
       this.put(level, ST.lamp, 30, 20, 30, chunkBB);
       this.put(level, ST.light, 31, 20, 26, chunkBB);
       this.put(level, ST.light, 30, 21, 27, chunkBB);
       this.put(level, ST.lamp, 30, 20, 27, chunkBB);
       this.box(level, chunkBB, 28, 21, 27, 29, 21, 27, ST.gray);
       this.box(level, chunkBB, 27, 21, 28, 27, 21, 29, ST.gray);
       this.box(level, chunkBB, 28, 21, 30, 29, 21, 30, ST.gray);
       this.box(level, chunkBB, 30, 21, 28, 30, 21, 29, ST.gray);
    }

  }
  generateLowerWall(level, random, chunkBB) {
    if (this.chunkIntersects(chunkBB, 0, 21, 6, 58)) {
       this.box(level, chunkBB, 0, 0, 21, 6, 0, 57, ST.gray);
       this.water(level, chunkBB, 0, 1, 21, 6, 7, 57);
       this.box(level, chunkBB, 4, 4, 21, 6, 4, 53, ST.gray);

       for (let i = 0; i < 4; i++) {
          this.box(level, chunkBB, i, i + 1, 21, i, i + 1, 57 - i, ST.light);
       }

       for (let z = 23; z < 53; z += 3) {
          this.put(level, ST.light, 5, 5, z, chunkBB);
       }

       this.put(level, ST.light, 5, 5, 52, chunkBB);

       for (let i = 0; i < 4; i++) {
          this.box(level, chunkBB, i, i + 1, 21, i, i + 1, 57 - i, ST.light);
       }

       this.box(level, chunkBB, 4, 1, 52, 6, 3, 52, ST.gray);
       this.box(level, chunkBB, 5, 1, 51, 5, 3, 53, ST.gray);
    }

    if (this.chunkIntersects(chunkBB, 51, 21, 58, 58)) {
       this.box(level, chunkBB, 51, 0, 21, 57, 0, 57, ST.gray);
       this.water(level, chunkBB, 51, 1, 21, 57, 7, 57);
       this.box(level, chunkBB, 51, 4, 21, 53, 4, 53, ST.gray);

       for (let i = 0; i < 4; i++) {
          this.box(level, chunkBB, 57 - i, i + 1, 21, 57 - i, i + 1, 57 - i, ST.light);
       }

       for (let z = 23; z < 53; z += 3) {
          this.put(level, ST.light, 52, 5, z, chunkBB);
       }

       this.put(level, ST.light, 52, 5, 52, chunkBB);
       this.box(level, chunkBB, 51, 1, 52, 53, 3, 52, ST.gray);
       this.box(level, chunkBB, 52, 1, 51, 52, 3, 53, ST.gray);
    }

    if (this.chunkIntersects(chunkBB, 0, 51, 57, 57)) {
       this.box(level, chunkBB, 7, 0, 51, 50, 0, 57, ST.gray);
       this.water(level, chunkBB, 7, 1, 51, 50, 10, 57);

       for (let i = 0; i < 4; i++) {
          this.box(level, chunkBB, i + 1, i + 1, 57 - i, 56 - i, i + 1, 57 - i, ST.light);
       }
    }

  }
  generateMiddleWall(level, random, chunkBB) {
    if (this.chunkIntersects(chunkBB, 7, 21, 13, 50)) {
       this.box(level, chunkBB, 7, 0, 21, 13, 0, 50, ST.gray);
       this.water(level, chunkBB, 7, 1, 21, 13, 10, 50);
       this.box(level, chunkBB, 11, 8, 21, 13, 8, 53, ST.gray);

       for (let i = 0; i < 4; i++) {
          this.box(level, chunkBB, i + 7, i + 5, 21, i + 7, i + 5, 54, ST.light);
       }

       for (let z = 21; z <= 45; z += 3) {
          this.put(level, ST.light, 12, 9, z, chunkBB);
       }
    }

    if (this.chunkIntersects(chunkBB, 44, 21, 50, 54)) {
       this.box(level, chunkBB, 44, 0, 21, 50, 0, 50, ST.gray);
       this.water(level, chunkBB, 44, 1, 21, 50, 10, 50);
       this.box(level, chunkBB, 44, 8, 21, 46, 8, 53, ST.gray);

       for (let i = 0; i < 4; i++) {
          this.box(level, chunkBB, 50 - i, i + 5, 21, 50 - i, i + 5, 54, ST.light);
       }

       for (let z = 21; z <= 45; z += 3) {
          this.put(level, ST.light, 45, 9, z, chunkBB);
       }
    }

    if (this.chunkIntersects(chunkBB, 8, 44, 49, 54)) {
       this.box(level, chunkBB, 14, 0, 44, 43, 0, 50, ST.gray);
       this.water(level, chunkBB, 14, 1, 44, 43, 10, 50);

       for (let x = 12; x <= 45; x += 3) {
          this.put(level, ST.light, x, 9, 45, chunkBB);
          this.put(level, ST.light, x, 9, 52, chunkBB);
          if (x == 12 || x == 18 || x == 24 || x == 33 || x == 39 || x == 45) {
             this.put(level, ST.light, x, 9, 47, chunkBB);
             this.put(level, ST.light, x, 9, 50, chunkBB);
             this.put(level, ST.light, x, 10, 45, chunkBB);
             this.put(level, ST.light, x, 10, 46, chunkBB);
             this.put(level, ST.light, x, 10, 51, chunkBB);
             this.put(level, ST.light, x, 10, 52, chunkBB);
             this.put(level, ST.light, x, 11, 47, chunkBB);
             this.put(level, ST.light, x, 11, 50, chunkBB);
             this.put(level, ST.light, x, 12, 48, chunkBB);
             this.put(level, ST.light, x, 12, 49, chunkBB);
          }
       }

       for (let i = 0; i < 3; i++) {
          this.box(level, chunkBB, 8 + i, 5 + i, 54, 49 - i, 5 + i, 54, ST.gray);
       }

       this.box(level, chunkBB, 11, 8, 54, 46, 8, 54, ST.light);
       this.box(level, chunkBB, 14, 8, 44, 43, 8, 53, ST.gray);
    }

  }
  generateUpperWall(level, random, chunkBB) {
    if (this.chunkIntersects(chunkBB, 14, 21, 20, 43)) {
       this.box(level, chunkBB, 14, 0, 21, 20, 0, 43, ST.gray);
       this.water(level, chunkBB, 14, 1, 22, 20, 14, 43);
       this.box(level, chunkBB, 18, 12, 22, 20, 12, 39, ST.gray);
       this.box(level, chunkBB, 18, 12, 21, 20, 12, 21, ST.light);

       for (let i = 0; i < 4; i++) {
          this.box(level, chunkBB, i + 14, i + 9, 21, i + 14, i + 9, 43 - i, ST.light);
       }

       for (let z = 23; z <= 39; z += 3) {
          this.put(level, ST.light, 19, 13, z, chunkBB);
       }
    }

    if (this.chunkIntersects(chunkBB, 37, 21, 43, 43)) {
       this.box(level, chunkBB, 37, 0, 21, 43, 0, 43, ST.gray);
       this.water(level, chunkBB, 37, 1, 22, 43, 14, 43);
       this.box(level, chunkBB, 37, 12, 22, 39, 12, 39, ST.gray);
       this.box(level, chunkBB, 37, 12, 21, 39, 12, 21, ST.light);

       for (let i = 0; i < 4; i++) {
          this.box(level, chunkBB, 43 - i, i + 9, 21, 43 - i, i + 9, 43 - i, ST.light);
       }

       for (let z = 23; z <= 39; z += 3) {
          this.put(level, ST.light, 38, 13, z, chunkBB);
       }
    }

    if (this.chunkIntersects(chunkBB, 15, 37, 42, 43)) {
       this.box(level, chunkBB, 21, 0, 37, 36, 0, 43, ST.gray);
       this.water(level, chunkBB, 21, 1, 37, 36, 14, 43);
       this.box(level, chunkBB, 21, 12, 37, 36, 12, 39, ST.gray);

       for (let i = 0; i < 4; i++) {
          this.box(level, chunkBB, 15 + i, i + 9, 43 - i, 42 - i, i + 9, 43 - i, ST.light);
       }

       for (let x = 21; x <= 36; x += 3) {
          this.put(level, ST.light, x, 13, 38, chunkBB);
       }
    }

  }
}

class OceanMonumentCoreRoom extends MonumentPiece {
  constructor(orientation, roomDef, seaLevel) {
    super('minecraft:omcr', 1, orientation, makeRoomBox(orientation, roomDef, 2, 2, 2), seaLevel, roomDef);
  }
  postProcess(level, random, chunkBB) {
    this.fillOnly(level, chunkBB, 1, 8, 0, 14, 8, 14, ST.gray);
    let y = 7;
    let block = ST.light;
    this.box(level, chunkBB, 0, 7, 0, 0, 7, 15, block);
    this.box(level, chunkBB, 15, 7, 0, 15, 7, 15, block);
    this.box(level, chunkBB, 1, 7, 0, 15, 7, 0, block);
    this.box(level, chunkBB, 1, 7, 15, 14, 7, 15, block);

    for (let yx = 1; yx <= 6; yx++) {
       block = ST.light;
       if (yx == 2 || yx == 6) {
          block = ST.gray;
       }

       for (let x = 0; x <= 15; x += 15) {
          this.box(level, chunkBB, x, yx, 0, x, yx, 1, block);
          this.box(level, chunkBB, x, yx, 6, x, yx, 9, block);
          this.box(level, chunkBB, x, yx, 14, x, yx, 15, block);
       }

       this.box(level, chunkBB, 1, yx, 0, 1, yx, 0, block);
       this.box(level, chunkBB, 6, yx, 0, 9, yx, 0, block);
       this.box(level, chunkBB, 14, yx, 0, 14, yx, 0, block);
       this.box(level, chunkBB, 1, yx, 15, 14, yx, 15, block);
    }

    this.box(level, chunkBB, 6, 3, 6, 9, 6, 9, ST.black);
    this.box(level, chunkBB, 7, 4, 7, 8, 5, 8, ST.gold);

    for (let yx = 3; yx <= 6; yx += 3) {
       for (let x = 6; x <= 9; x += 3) {
          this.put(level, ST.lamp, x, yx, 6, chunkBB);
          this.put(level, ST.lamp, x, yx, 9, chunkBB);
       }
    }

    this.box(level, chunkBB, 5, 1, 6, 5, 2, 6, ST.light);
    this.box(level, chunkBB, 5, 1, 9, 5, 2, 9, ST.light);
    this.box(level, chunkBB, 10, 1, 6, 10, 2, 6, ST.light);
    this.box(level, chunkBB, 10, 1, 9, 10, 2, 9, ST.light);
    this.box(level, chunkBB, 6, 1, 5, 6, 2, 5, ST.light);
    this.box(level, chunkBB, 9, 1, 5, 9, 2, 5, ST.light);
    this.box(level, chunkBB, 6, 1, 10, 6, 2, 10, ST.light);
    this.box(level, chunkBB, 9, 1, 10, 9, 2, 10, ST.light);
    this.box(level, chunkBB, 5, 2, 5, 5, 6, 5, ST.light);
    this.box(level, chunkBB, 5, 2, 10, 5, 6, 10, ST.light);
    this.box(level, chunkBB, 10, 2, 5, 10, 6, 5, ST.light);
    this.box(level, chunkBB, 10, 2, 10, 10, 6, 10, ST.light);
    this.box(level, chunkBB, 5, 7, 1, 5, 7, 6, ST.light);
    this.box(level, chunkBB, 10, 7, 1, 10, 7, 6, ST.light);
    this.box(level, chunkBB, 5, 7, 9, 5, 7, 14, ST.light);
    this.box(level, chunkBB, 10, 7, 9, 10, 7, 14, ST.light);
    this.box(level, chunkBB, 1, 7, 5, 6, 7, 5, ST.light);
    this.box(level, chunkBB, 1, 7, 10, 6, 7, 10, ST.light);
    this.box(level, chunkBB, 9, 7, 5, 14, 7, 5, ST.light);
    this.box(level, chunkBB, 9, 7, 10, 14, 7, 10, ST.light);
    this.box(level, chunkBB, 2, 1, 2, 2, 1, 3, ST.light);
    this.box(level, chunkBB, 3, 1, 2, 3, 1, 2, ST.light);
    this.box(level, chunkBB, 13, 1, 2, 13, 1, 3, ST.light);
    this.box(level, chunkBB, 12, 1, 2, 12, 1, 2, ST.light);
    this.box(level, chunkBB, 2, 1, 12, 2, 1, 13, ST.light);
    this.box(level, chunkBB, 3, 1, 13, 3, 1, 13, ST.light);
    this.box(level, chunkBB, 13, 1, 12, 13, 1, 13, ST.light);
    this.box(level, chunkBB, 12, 1, 13, 12, 1, 13, ST.light);

  }
}

class OceanMonumentDoubleXRoom extends MonumentPiece {
  constructor(orientation, roomDef, seaLevel) {
    super('minecraft:omdxr', 1, orientation, makeRoomBox(orientation, roomDef, 2, 1, 1), seaLevel, roomDef);
  }
  postProcess(level, random, chunkBB) {
    let east = this.roomDef.connections[5];
    let west = this.roomDef;
    if (this.roomDef.index >= 25) {
       this.defaultFloor(level, chunkBB, 8, 0, east.opening[0]);
       this.defaultFloor(level, chunkBB, 0, 0, west.opening[0]);
    }

    if (west.connections[1] == null) {
       this.fillOnly(level, chunkBB, 1, 4, 1, 7, 4, 6, ST.gray);
    }

    if (east.connections[1] == null) {
       this.fillOnly(level, chunkBB, 8, 4, 1, 14, 4, 6, ST.gray);
    }

    this.box(level, chunkBB, 0, 3, 0, 0, 3, 7, ST.light);
    this.box(level, chunkBB, 15, 3, 0, 15, 3, 7, ST.light);
    this.box(level, chunkBB, 1, 3, 0, 15, 3, 0, ST.light);
    this.box(level, chunkBB, 1, 3, 7, 14, 3, 7, ST.light);
    this.box(level, chunkBB, 0, 2, 0, 0, 2, 7, ST.gray);
    this.box(level, chunkBB, 15, 2, 0, 15, 2, 7, ST.gray);
    this.box(level, chunkBB, 1, 2, 0, 15, 2, 0, ST.gray);
    this.box(level, chunkBB, 1, 2, 7, 14, 2, 7, ST.gray);
    this.box(level, chunkBB, 0, 1, 0, 0, 1, 7, ST.light);
    this.box(level, chunkBB, 15, 1, 0, 15, 1, 7, ST.light);
    this.box(level, chunkBB, 1, 1, 0, 15, 1, 0, ST.light);
    this.box(level, chunkBB, 1, 1, 7, 14, 1, 7, ST.light);
    this.box(level, chunkBB, 5, 1, 0, 10, 1, 4, ST.light);
    this.box(level, chunkBB, 6, 2, 0, 9, 2, 3, ST.gray);
    this.box(level, chunkBB, 5, 3, 0, 10, 3, 4, ST.light);
    this.put(level, ST.lamp, 6, 2, 3, chunkBB);
    this.put(level, ST.lamp, 9, 2, 3, chunkBB);
    if (west.opening[3]) {
       this.water(level, chunkBB, 3, 1, 0, 4, 2, 0);
    }

    if (west.opening[2]) {
       this.water(level, chunkBB, 3, 1, 7, 4, 2, 7);
    }

    if (west.opening[4]) {
       this.water(level, chunkBB, 0, 1, 3, 0, 2, 4);
    }

    if (east.opening[3]) {
       this.water(level, chunkBB, 11, 1, 0, 12, 2, 0);
    }

    if (east.opening[2]) {
       this.water(level, chunkBB, 11, 1, 7, 12, 2, 7);
    }

    if (east.opening[5]) {
       this.water(level, chunkBB, 15, 1, 3, 15, 2, 4);
    }

  }
}

class OceanMonumentDoubleXYRoom extends MonumentPiece {
  constructor(orientation, roomDef, seaLevel) {
    super('minecraft:omdxyr', 1, orientation, makeRoomBox(orientation, roomDef, 2, 2, 1), seaLevel, roomDef);
  }
  postProcess(level, random, chunkBB) {
    let east = this.roomDef.connections[5];
    let west = this.roomDef;
    let westUp = west.connections[1];
    let eastUp = east.connections[1];
    if (this.roomDef.index >= 25) {
       this.defaultFloor(level, chunkBB, 8, 0, east.opening[0]);
       this.defaultFloor(level, chunkBB, 0, 0, west.opening[0]);
    }

    if (westUp.connections[1] == null) {
       this.fillOnly(level, chunkBB, 1, 8, 1, 7, 8, 6, ST.gray);
    }

    if (eastUp.connections[1] == null) {
       this.fillOnly(level, chunkBB, 8, 8, 1, 14, 8, 6, ST.gray);
    }

    for (let y = 1; y <= 7; y++) {
       let block = ST.light;
       if (y == 2 || y == 6) {
          block = ST.gray;
       }

       this.box(level, chunkBB, 0, y, 0, 0, y, 7, block);
       this.box(level, chunkBB, 15, y, 0, 15, y, 7, block);
       this.box(level, chunkBB, 1, y, 0, 15, y, 0, block);
       this.box(level, chunkBB, 1, y, 7, 14, y, 7, block);
    }

    this.box(level, chunkBB, 2, 1, 3, 2, 7, 4, ST.light);
    this.box(level, chunkBB, 3, 1, 2, 4, 7, 2, ST.light);
    this.box(level, chunkBB, 3, 1, 5, 4, 7, 5, ST.light);
    this.box(level, chunkBB, 13, 1, 3, 13, 7, 4, ST.light);
    this.box(level, chunkBB, 11, 1, 2, 12, 7, 2, ST.light);
    this.box(level, chunkBB, 11, 1, 5, 12, 7, 5, ST.light);
    this.box(level, chunkBB, 5, 1, 3, 5, 3, 4, ST.light);
    this.box(level, chunkBB, 10, 1, 3, 10, 3, 4, ST.light);
    this.box(level, chunkBB, 5, 7, 2, 10, 7, 5, ST.light);
    this.box(level, chunkBB, 5, 5, 2, 5, 7, 2, ST.light);
    this.box(level, chunkBB, 10, 5, 2, 10, 7, 2, ST.light);
    this.box(level, chunkBB, 5, 5, 5, 5, 7, 5, ST.light);
    this.box(level, chunkBB, 10, 5, 5, 10, 7, 5, ST.light);
    this.put(level, ST.light, 6, 6, 2, chunkBB);
    this.put(level, ST.light, 9, 6, 2, chunkBB);
    this.put(level, ST.light, 6, 6, 5, chunkBB);
    this.put(level, ST.light, 9, 6, 5, chunkBB);
    this.box(level, chunkBB, 5, 4, 3, 6, 4, 4, ST.light);
    this.box(level, chunkBB, 9, 4, 3, 10, 4, 4, ST.light);
    this.put(level, ST.lamp, 5, 4, 2, chunkBB);
    this.put(level, ST.lamp, 5, 4, 5, chunkBB);
    this.put(level, ST.lamp, 10, 4, 2, chunkBB);
    this.put(level, ST.lamp, 10, 4, 5, chunkBB);
    if (west.opening[3]) {
       this.water(level, chunkBB, 3, 1, 0, 4, 2, 0);
    }

    if (west.opening[2]) {
       this.water(level, chunkBB, 3, 1, 7, 4, 2, 7);
    }

    if (west.opening[4]) {
       this.water(level, chunkBB, 0, 1, 3, 0, 2, 4);
    }

    if (east.opening[3]) {
       this.water(level, chunkBB, 11, 1, 0, 12, 2, 0);
    }

    if (east.opening[2]) {
       this.water(level, chunkBB, 11, 1, 7, 12, 2, 7);
    }

    if (east.opening[5]) {
       this.water(level, chunkBB, 15, 1, 3, 15, 2, 4);
    }

    if (westUp.opening[3]) {
       this.water(level, chunkBB, 3, 5, 0, 4, 6, 0);
    }

    if (westUp.opening[2]) {
       this.water(level, chunkBB, 3, 5, 7, 4, 6, 7);
    }

    if (westUp.opening[4]) {
       this.water(level, chunkBB, 0, 5, 3, 0, 6, 4);
    }

    if (eastUp.opening[3]) {
       this.water(level, chunkBB, 11, 5, 0, 12, 6, 0);
    }

    if (eastUp.opening[2]) {
       this.water(level, chunkBB, 11, 5, 7, 12, 6, 7);
    }

    if (eastUp.opening[5]) {
       this.water(level, chunkBB, 15, 5, 3, 15, 6, 4);
    }

  }
}

class OceanMonumentDoubleYRoom extends MonumentPiece {
  constructor(orientation, roomDef, seaLevel) {
    super('minecraft:omdyr', 1, orientation, makeRoomBox(orientation, roomDef, 1, 2, 1), seaLevel, roomDef);
  }
  postProcess(level, random, chunkBB) {
    if (this.roomDef.index >= 25) {
       this.defaultFloor(level, chunkBB, 0, 0, this.roomDef.opening[0]);
    }

    let above = this.roomDef.connections[1];
    if (above.connections[1] == null) {
       this.fillOnly(level, chunkBB, 1, 8, 1, 6, 8, 6, ST.gray);
    }

    this.box(level, chunkBB, 0, 4, 0, 0, 4, 7, ST.light);
    this.box(level, chunkBB, 7, 4, 0, 7, 4, 7, ST.light);
    this.box(level, chunkBB, 1, 4, 0, 6, 4, 0, ST.light);
    this.box(level, chunkBB, 1, 4, 7, 6, 4, 7, ST.light);
    this.box(level, chunkBB, 2, 4, 1, 2, 4, 2, ST.light);
    this.box(level, chunkBB, 1, 4, 2, 1, 4, 2, ST.light);
    this.box(level, chunkBB, 5, 4, 1, 5, 4, 2, ST.light);
    this.box(level, chunkBB, 6, 4, 2, 6, 4, 2, ST.light);
    this.box(level, chunkBB, 2, 4, 5, 2, 4, 6, ST.light);
    this.box(level, chunkBB, 1, 4, 5, 1, 4, 5, ST.light);
    this.box(level, chunkBB, 5, 4, 5, 5, 4, 6, ST.light);
    this.box(level, chunkBB, 6, 4, 5, 6, 4, 5, ST.light);
    let definition = this.roomDef;

    for (let y = 1; y <= 5; y += 4) {
       let z = 0;
       if (definition.opening[3]) {
          this.box(level, chunkBB, 2, y, z, 2, y + 2, z, ST.light);
          this.box(level, chunkBB, 5, y, z, 5, y + 2, z, ST.light);
          this.box(level, chunkBB, 3, y + 2, z, 4, y + 2, z, ST.light);
       } else {
          this.box(level, chunkBB, 0, y, z, 7, y + 2, z, ST.light);
          this.box(level, chunkBB, 0, y + 1, z, 7, y + 1, z, ST.gray);
       }

       let var13 = 7;
       if (definition.opening[2]) {
          this.box(level, chunkBB, 2, y, var13, 2, y + 2, var13, ST.light);
          this.box(level, chunkBB, 5, y, var13, 5, y + 2, var13, ST.light);
          this.box(level, chunkBB, 3, y + 2, var13, 4, y + 2, var13, ST.light);
       } else {
          this.box(level, chunkBB, 0, y, var13, 7, y + 2, var13, ST.light);
          this.box(level, chunkBB, 0, y + 1, var13, 7, y + 1, var13, ST.gray);
       }

       let x = 0;
       if (definition.opening[4]) {
          this.box(level, chunkBB, x, y, 2, x, y + 2, 2, ST.light);
          this.box(level, chunkBB, x, y, 5, x, y + 2, 5, ST.light);
          this.box(level, chunkBB, x, y + 2, 3, x, y + 2, 4, ST.light);
       } else {
          this.box(level, chunkBB, x, y, 0, x, y + 2, 7, ST.light);
          this.box(level, chunkBB, x, y + 1, 0, x, y + 1, 7, ST.gray);
       }

       let var14 = 7;
       if (definition.opening[5]) {
          this.box(level, chunkBB, var14, y, 2, var14, y + 2, 2, ST.light);
          this.box(level, chunkBB, var14, y, 5, var14, y + 2, 5, ST.light);
          this.box(level, chunkBB, var14, y + 2, 3, var14, y + 2, 4, ST.light);
       } else {
          this.box(level, chunkBB, var14, y, 0, var14, y + 2, 7, ST.light);
          this.box(level, chunkBB, var14, y + 1, 0, var14, y + 1, 7, ST.gray);
       }

       definition = above;
    }

  }
}

class OceanMonumentDoubleYZRoom extends MonumentPiece {
  constructor(orientation, roomDef, seaLevel) {
    super('minecraft:omdyzr', 1, orientation, makeRoomBox(orientation, roomDef, 1, 2, 2), seaLevel, roomDef);
  }
  postProcess(level, random, chunkBB) {
    let north = this.roomDef.connections[2];
    let south = this.roomDef;
    let northUp = north.connections[1];
    let southUp = south.connections[1];
    if (this.roomDef.index >= 25) {
       this.defaultFloor(level, chunkBB, 0, 8, north.opening[0]);
       this.defaultFloor(level, chunkBB, 0, 0, south.opening[0]);
    }

    if (southUp.connections[1] == null) {
       this.fillOnly(level, chunkBB, 1, 8, 1, 6, 8, 7, ST.gray);
    }

    if (northUp.connections[1] == null) {
       this.fillOnly(level, chunkBB, 1, 8, 8, 6, 8, 14, ST.gray);
    }

    for (let y = 1; y <= 7; y++) {
       let block = ST.light;
       if (y == 2 || y == 6) {
          block = ST.gray;
       }

       this.box(level, chunkBB, 0, y, 0, 0, y, 15, block);
       this.box(level, chunkBB, 7, y, 0, 7, y, 15, block);
       this.box(level, chunkBB, 1, y, 0, 6, y, 0, block);
       this.box(level, chunkBB, 1, y, 15, 6, y, 15, block);
    }

    for (let y = 1; y <= 7; y++) {
       let block = ST.black;
       if (y == 2 || y == 6) {
          block = ST.lamp;
       }

       this.box(level, chunkBB, 3, y, 7, 4, y, 8, block);
    }

    if (south.opening[3]) {
       this.water(level, chunkBB, 3, 1, 0, 4, 2, 0);
    }

    if (south.opening[5]) {
       this.water(level, chunkBB, 7, 1, 3, 7, 2, 4);
    }

    if (south.opening[4]) {
       this.water(level, chunkBB, 0, 1, 3, 0, 2, 4);
    }

    if (north.opening[2]) {
       this.water(level, chunkBB, 3, 1, 15, 4, 2, 15);
    }

    if (north.opening[4]) {
       this.water(level, chunkBB, 0, 1, 11, 0, 2, 12);
    }

    if (north.opening[5]) {
       this.water(level, chunkBB, 7, 1, 11, 7, 2, 12);
    }

    if (southUp.opening[3]) {
       this.water(level, chunkBB, 3, 5, 0, 4, 6, 0);
    }

    if (southUp.opening[5]) {
       this.water(level, chunkBB, 7, 5, 3, 7, 6, 4);
       this.box(level, chunkBB, 5, 4, 2, 6, 4, 5, ST.light);
       this.box(level, chunkBB, 6, 1, 2, 6, 3, 2, ST.light);
       this.box(level, chunkBB, 6, 1, 5, 6, 3, 5, ST.light);
    }

    if (southUp.opening[4]) {
       this.water(level, chunkBB, 0, 5, 3, 0, 6, 4);
       this.box(level, chunkBB, 1, 4, 2, 2, 4, 5, ST.light);
       this.box(level, chunkBB, 1, 1, 2, 1, 3, 2, ST.light);
       this.box(level, chunkBB, 1, 1, 5, 1, 3, 5, ST.light);
    }

    if (northUp.opening[2]) {
       this.water(level, chunkBB, 3, 5, 15, 4, 6, 15);
    }

    if (northUp.opening[4]) {
       this.water(level, chunkBB, 0, 5, 11, 0, 6, 12);
       this.box(level, chunkBB, 1, 4, 10, 2, 4, 13, ST.light);
       this.box(level, chunkBB, 1, 1, 10, 1, 3, 10, ST.light);
       this.box(level, chunkBB, 1, 1, 13, 1, 3, 13, ST.light);
    }

    if (northUp.opening[5]) {
       this.water(level, chunkBB, 7, 5, 11, 7, 6, 12);
       this.box(level, chunkBB, 5, 4, 10, 6, 4, 13, ST.light);
       this.box(level, chunkBB, 6, 1, 10, 6, 3, 10, ST.light);
       this.box(level, chunkBB, 6, 1, 13, 6, 3, 13, ST.light);
    }

  }
}

class OceanMonumentDoubleZRoom extends MonumentPiece {
  constructor(orientation, roomDef, seaLevel) {
    super('minecraft:omdzr', 1, orientation, makeRoomBox(orientation, roomDef, 1, 1, 2), seaLevel, roomDef);
  }
  postProcess(level, random, chunkBB) {
    let north = this.roomDef.connections[2];
    let south = this.roomDef;
    if (this.roomDef.index >= 25) {
       this.defaultFloor(level, chunkBB, 0, 8, north.opening[0]);
       this.defaultFloor(level, chunkBB, 0, 0, south.opening[0]);
    }

    if (south.connections[1] == null) {
       this.fillOnly(level, chunkBB, 1, 4, 1, 6, 4, 7, ST.gray);
    }

    if (north.connections[1] == null) {
       this.fillOnly(level, chunkBB, 1, 4, 8, 6, 4, 14, ST.gray);
    }

    this.box(level, chunkBB, 0, 3, 0, 0, 3, 15, ST.light);
    this.box(level, chunkBB, 7, 3, 0, 7, 3, 15, ST.light);
    this.box(level, chunkBB, 1, 3, 0, 7, 3, 0, ST.light);
    this.box(level, chunkBB, 1, 3, 15, 6, 3, 15, ST.light);
    this.box(level, chunkBB, 0, 2, 0, 0, 2, 15, ST.gray);
    this.box(level, chunkBB, 7, 2, 0, 7, 2, 15, ST.gray);
    this.box(level, chunkBB, 1, 2, 0, 7, 2, 0, ST.gray);
    this.box(level, chunkBB, 1, 2, 15, 6, 2, 15, ST.gray);
    this.box(level, chunkBB, 0, 1, 0, 0, 1, 15, ST.light);
    this.box(level, chunkBB, 7, 1, 0, 7, 1, 15, ST.light);
    this.box(level, chunkBB, 1, 1, 0, 7, 1, 0, ST.light);
    this.box(level, chunkBB, 1, 1, 15, 6, 1, 15, ST.light);
    this.box(level, chunkBB, 1, 1, 1, 1, 1, 2, ST.light);
    this.box(level, chunkBB, 6, 1, 1, 6, 1, 2, ST.light);
    this.box(level, chunkBB, 1, 3, 1, 1, 3, 2, ST.light);
    this.box(level, chunkBB, 6, 3, 1, 6, 3, 2, ST.light);
    this.box(level, chunkBB, 1, 1, 13, 1, 1, 14, ST.light);
    this.box(level, chunkBB, 6, 1, 13, 6, 1, 14, ST.light);
    this.box(level, chunkBB, 1, 3, 13, 1, 3, 14, ST.light);
    this.box(level, chunkBB, 6, 3, 13, 6, 3, 14, ST.light);
    this.box(level, chunkBB, 2, 1, 6, 2, 3, 6, ST.light);
    this.box(level, chunkBB, 5, 1, 6, 5, 3, 6, ST.light);
    this.box(level, chunkBB, 2, 1, 9, 2, 3, 9, ST.light);
    this.box(level, chunkBB, 5, 1, 9, 5, 3, 9, ST.light);
    this.box(level, chunkBB, 3, 2, 6, 4, 2, 6, ST.light);
    this.box(level, chunkBB, 3, 2, 9, 4, 2, 9, ST.light);
    this.box(level, chunkBB, 2, 2, 7, 2, 2, 8, ST.light);
    this.box(level, chunkBB, 5, 2, 7, 5, 2, 8, ST.light);
    this.put(level, ST.lamp, 2, 2, 5, chunkBB);
    this.put(level, ST.lamp, 5, 2, 5, chunkBB);
    this.put(level, ST.lamp, 2, 2, 10, chunkBB);
    this.put(level, ST.lamp, 5, 2, 10, chunkBB);
    this.put(level, ST.light, 2, 3, 5, chunkBB);
    this.put(level, ST.light, 5, 3, 5, chunkBB);
    this.put(level, ST.light, 2, 3, 10, chunkBB);
    this.put(level, ST.light, 5, 3, 10, chunkBB);
    if (south.opening[3]) {
       this.water(level, chunkBB, 3, 1, 0, 4, 2, 0);
    }

    if (south.opening[5]) {
       this.water(level, chunkBB, 7, 1, 3, 7, 2, 4);
    }

    if (south.opening[4]) {
       this.water(level, chunkBB, 0, 1, 3, 0, 2, 4);
    }

    if (north.opening[2]) {
       this.water(level, chunkBB, 3, 1, 15, 4, 2, 15);
    }

    if (north.opening[4]) {
       this.water(level, chunkBB, 0, 1, 11, 0, 2, 12);
    }

    if (north.opening[5]) {
       this.water(level, chunkBB, 7, 1, 11, 7, 2, 12);
    }

  }
}

class OceanMonumentEntryRoom extends MonumentPiece {
  constructor(orientation, roomDef, seaLevel) {
    super('minecraft:omentry', 1, orientation, makeRoomBox(orientation, roomDef, 1, 1, 1), seaLevel, roomDef);
  }
  postProcess(level, random, chunkBB) {
    this.box(level, chunkBB, 0, 3, 0, 2, 3, 7, ST.light);
    this.box(level, chunkBB, 5, 3, 0, 7, 3, 7, ST.light);
    this.box(level, chunkBB, 0, 2, 0, 1, 2, 7, ST.light);
    this.box(level, chunkBB, 6, 2, 0, 7, 2, 7, ST.light);
    this.box(level, chunkBB, 0, 1, 0, 0, 1, 7, ST.light);
    this.box(level, chunkBB, 7, 1, 0, 7, 1, 7, ST.light);
    this.box(level, chunkBB, 0, 1, 7, 7, 3, 7, ST.light);
    this.box(level, chunkBB, 1, 1, 0, 2, 3, 0, ST.light);
    this.box(level, chunkBB, 5, 1, 0, 6, 3, 0, ST.light);
    if (this.roomDef.opening[2]) {
       this.water(level, chunkBB, 3, 1, 7, 4, 2, 7);
    }

    if (this.roomDef.opening[4]) {
       this.water(level, chunkBB, 0, 1, 3, 1, 2, 4);
    }

    if (this.roomDef.opening[5]) {
       this.water(level, chunkBB, 6, 1, 3, 7, 2, 4);
    }

  }
}

class OceanMonumentSimpleTopRoom extends MonumentPiece {
  constructor(orientation, roomDef, seaLevel) {
    super('minecraft:omsimplet', 1, orientation, makeRoomBox(orientation, roomDef, 1, 1, 1), seaLevel, roomDef);
  }
  postProcess(level, random, chunkBB) {
    if (this.roomDef.index >= 25) {
       this.defaultFloor(level, chunkBB, 0, 0, this.roomDef.opening[0]);
    }

    if (this.roomDef.connections[1] == null) {
       this.fillOnly(level, chunkBB, 1, 4, 1, 6, 4, 6, ST.gray);
    }

    for (let x = 1; x <= 6; x++) {
       for (let z = 1; z <= 6; z++) {
          if (random.nextInt(3) != 0) {
             let y0 = 2 + (random.nextInt(4) == 0 ? 0 : 1);
             let wetSponge = ST.wetSponge;
             this.box(level, chunkBB, x, y0, z, x, 3, z, wetSponge);
          }
       }
    }

    this.box(level, chunkBB, 0, 1, 0, 0, 1, 7, ST.light);
    this.box(level, chunkBB, 7, 1, 0, 7, 1, 7, ST.light);
    this.box(level, chunkBB, 1, 1, 0, 6, 1, 0, ST.light);
    this.box(level, chunkBB, 1, 1, 7, 6, 1, 7, ST.light);
    this.box(level, chunkBB, 0, 2, 0, 0, 2, 7, ST.black);
    this.box(level, chunkBB, 7, 2, 0, 7, 2, 7, ST.black);
    this.box(level, chunkBB, 1, 2, 0, 6, 2, 0, ST.black);
    this.box(level, chunkBB, 1, 2, 7, 6, 2, 7, ST.black);
    this.box(level, chunkBB, 0, 3, 0, 0, 3, 7, ST.light);
    this.box(level, chunkBB, 7, 3, 0, 7, 3, 7, ST.light);
    this.box(level, chunkBB, 1, 3, 0, 6, 3, 0, ST.light);
    this.box(level, chunkBB, 1, 3, 7, 6, 3, 7, ST.light);
    this.box(level, chunkBB, 0, 1, 3, 0, 2, 4, ST.black);
    this.box(level, chunkBB, 7, 1, 3, 7, 2, 4, ST.black);
    this.box(level, chunkBB, 3, 1, 0, 4, 2, 0, ST.black);
    this.box(level, chunkBB, 3, 1, 7, 4, 2, 7, ST.black);
    if (this.roomDef.opening[3]) {
       this.water(level, chunkBB, 3, 1, 0, 4, 2, 0);
    }

  }
}

class OceanMonumentSimpleRoom extends MonumentPiece {
  constructor(orientation, roomDef, random, seaLevel) {
    super('minecraft:omsimple', 1, orientation, makeRoomBox(orientation, roomDef, 1, 1, 1), seaLevel, roomDef);
    this.mainDesign = random.nextInt(3);
  }
  postProcess(level, random, chunkBB) {
    if (this.roomDef.index >= 25) {
       this.defaultFloor(level, chunkBB, 0, 0, this.roomDef.opening[0]);
    }

    if (this.roomDef.connections[1] == null) {
       this.fillOnly(level, chunkBB, 1, 4, 1, 6, 4, 6, ST.gray);
    }

    let centerPillar = this.mainDesign != 0
       && random.nextBoolean()
       && !this.roomDef.opening[0]
       && !this.roomDef.opening[1]
       && this.roomDef.countOpenings() > 1;
    if (this.mainDesign == 0) {
       this.box(level, chunkBB, 0, 1, 0, 2, 1, 2, ST.light);
       this.box(level, chunkBB, 0, 3, 0, 2, 3, 2, ST.light);
       this.box(level, chunkBB, 0, 2, 0, 0, 2, 2, ST.gray);
       this.box(level, chunkBB, 1, 2, 0, 2, 2, 0, ST.gray);
       this.put(level, ST.lamp, 1, 2, 1, chunkBB);
       this.box(level, chunkBB, 5, 1, 0, 7, 1, 2, ST.light);
       this.box(level, chunkBB, 5, 3, 0, 7, 3, 2, ST.light);
       this.box(level, chunkBB, 7, 2, 0, 7, 2, 2, ST.gray);
       this.box(level, chunkBB, 5, 2, 0, 6, 2, 0, ST.gray);
       this.put(level, ST.lamp, 6, 2, 1, chunkBB);
       this.box(level, chunkBB, 0, 1, 5, 2, 1, 7, ST.light);
       this.box(level, chunkBB, 0, 3, 5, 2, 3, 7, ST.light);
       this.box(level, chunkBB, 0, 2, 5, 0, 2, 7, ST.gray);
       this.box(level, chunkBB, 1, 2, 7, 2, 2, 7, ST.gray);
       this.put(level, ST.lamp, 1, 2, 6, chunkBB);
       this.box(level, chunkBB, 5, 1, 5, 7, 1, 7, ST.light);
       this.box(level, chunkBB, 5, 3, 5, 7, 3, 7, ST.light);
       this.box(level, chunkBB, 7, 2, 5, 7, 2, 7, ST.gray);
       this.box(level, chunkBB, 5, 2, 7, 6, 2, 7, ST.gray);
       this.put(level, ST.lamp, 6, 2, 6, chunkBB);
       if (this.roomDef.opening[3]) {
          this.box(level, chunkBB, 3, 3, 0, 4, 3, 0, ST.light);
       } else {
          this.box(level, chunkBB, 3, 3, 0, 4, 3, 1, ST.light);
          this.box(level, chunkBB, 3, 2, 0, 4, 2, 0, ST.gray);
          this.box(level, chunkBB, 3, 1, 0, 4, 1, 1, ST.light);
       }

       if (this.roomDef.opening[2]) {
          this.box(level, chunkBB, 3, 3, 7, 4, 3, 7, ST.light);
       } else {
          this.box(level, chunkBB, 3, 3, 6, 4, 3, 7, ST.light);
          this.box(level, chunkBB, 3, 2, 7, 4, 2, 7, ST.gray);
          this.box(level, chunkBB, 3, 1, 6, 4, 1, 7, ST.light);
       }

       if (this.roomDef.opening[4]) {
          this.box(level, chunkBB, 0, 3, 3, 0, 3, 4, ST.light);
       } else {
          this.box(level, chunkBB, 0, 3, 3, 1, 3, 4, ST.light);
          this.box(level, chunkBB, 0, 2, 3, 0, 2, 4, ST.gray);
          this.box(level, chunkBB, 0, 1, 3, 1, 1, 4, ST.light);
       }

       if (this.roomDef.opening[5]) {
          this.box(level, chunkBB, 7, 3, 3, 7, 3, 4, ST.light);
       } else {
          this.box(level, chunkBB, 6, 3, 3, 7, 3, 4, ST.light);
          this.box(level, chunkBB, 7, 2, 3, 7, 2, 4, ST.gray);
          this.box(level, chunkBB, 6, 1, 3, 7, 1, 4, ST.light);
       }
    } else if (this.mainDesign == 1) {
       this.box(level, chunkBB, 2, 1, 2, 2, 3, 2, ST.light);
       this.box(level, chunkBB, 2, 1, 5, 2, 3, 5, ST.light);
       this.box(level, chunkBB, 5, 1, 5, 5, 3, 5, ST.light);
       this.box(level, chunkBB, 5, 1, 2, 5, 3, 2, ST.light);
       this.put(level, ST.lamp, 2, 2, 2, chunkBB);
       this.put(level, ST.lamp, 2, 2, 5, chunkBB);
       this.put(level, ST.lamp, 5, 2, 5, chunkBB);
       this.put(level, ST.lamp, 5, 2, 2, chunkBB);
       this.box(level, chunkBB, 0, 1, 0, 1, 3, 0, ST.light);
       this.box(level, chunkBB, 0, 1, 1, 0, 3, 1, ST.light);
       this.box(level, chunkBB, 0, 1, 7, 1, 3, 7, ST.light);
       this.box(level, chunkBB, 0, 1, 6, 0, 3, 6, ST.light);
       this.box(level, chunkBB, 6, 1, 7, 7, 3, 7, ST.light);
       this.box(level, chunkBB, 7, 1, 6, 7, 3, 6, ST.light);
       this.box(level, chunkBB, 6, 1, 0, 7, 3, 0, ST.light);
       this.box(level, chunkBB, 7, 1, 1, 7, 3, 1, ST.light);
       this.put(level, ST.gray, 1, 2, 0, chunkBB);
       this.put(level, ST.gray, 0, 2, 1, chunkBB);
       this.put(level, ST.gray, 1, 2, 7, chunkBB);
       this.put(level, ST.gray, 0, 2, 6, chunkBB);
       this.put(level, ST.gray, 6, 2, 7, chunkBB);
       this.put(level, ST.gray, 7, 2, 6, chunkBB);
       this.put(level, ST.gray, 6, 2, 0, chunkBB);
       this.put(level, ST.gray, 7, 2, 1, chunkBB);
       if (!this.roomDef.opening[3]) {
          this.box(level, chunkBB, 1, 3, 0, 6, 3, 0, ST.light);
          this.box(level, chunkBB, 1, 2, 0, 6, 2, 0, ST.gray);
          this.box(level, chunkBB, 1, 1, 0, 6, 1, 0, ST.light);
       }

       if (!this.roomDef.opening[2]) {
          this.box(level, chunkBB, 1, 3, 7, 6, 3, 7, ST.light);
          this.box(level, chunkBB, 1, 2, 7, 6, 2, 7, ST.gray);
          this.box(level, chunkBB, 1, 1, 7, 6, 1, 7, ST.light);
       }

       if (!this.roomDef.opening[4]) {
          this.box(level, chunkBB, 0, 3, 1, 0, 3, 6, ST.light);
          this.box(level, chunkBB, 0, 2, 1, 0, 2, 6, ST.gray);
          this.box(level, chunkBB, 0, 1, 1, 0, 1, 6, ST.light);
       }

       if (!this.roomDef.opening[5]) {
          this.box(level, chunkBB, 7, 3, 1, 7, 3, 6, ST.light);
          this.box(level, chunkBB, 7, 2, 1, 7, 2, 6, ST.gray);
          this.box(level, chunkBB, 7, 1, 1, 7, 1, 6, ST.light);
       }
    } else if (this.mainDesign == 2) {
       this.box(level, chunkBB, 0, 1, 0, 0, 1, 7, ST.light);
       this.box(level, chunkBB, 7, 1, 0, 7, 1, 7, ST.light);
       this.box(level, chunkBB, 1, 1, 0, 6, 1, 0, ST.light);
       this.box(level, chunkBB, 1, 1, 7, 6, 1, 7, ST.light);
       this.box(level, chunkBB, 0, 2, 0, 0, 2, 7, ST.black);
       this.box(level, chunkBB, 7, 2, 0, 7, 2, 7, ST.black);
       this.box(level, chunkBB, 1, 2, 0, 6, 2, 0, ST.black);
       this.box(level, chunkBB, 1, 2, 7, 6, 2, 7, ST.black);
       this.box(level, chunkBB, 0, 3, 0, 0, 3, 7, ST.light);
       this.box(level, chunkBB, 7, 3, 0, 7, 3, 7, ST.light);
       this.box(level, chunkBB, 1, 3, 0, 6, 3, 0, ST.light);
       this.box(level, chunkBB, 1, 3, 7, 6, 3, 7, ST.light);
       this.box(level, chunkBB, 0, 1, 3, 0, 2, 4, ST.black);
       this.box(level, chunkBB, 7, 1, 3, 7, 2, 4, ST.black);
       this.box(level, chunkBB, 3, 1, 0, 4, 2, 0, ST.black);
       this.box(level, chunkBB, 3, 1, 7, 4, 2, 7, ST.black);
       if (this.roomDef.opening[3]) {
          this.water(level, chunkBB, 3, 1, 0, 4, 2, 0);
       }

       if (this.roomDef.opening[2]) {
          this.water(level, chunkBB, 3, 1, 7, 4, 2, 7);
       }

       if (this.roomDef.opening[4]) {
          this.water(level, chunkBB, 0, 1, 3, 0, 2, 4);
       }

       if (this.roomDef.opening[5]) {
          this.water(level, chunkBB, 7, 1, 3, 7, 2, 4);
       }
    }

    if (centerPillar) {
       this.box(level, chunkBB, 3, 1, 3, 4, 1, 4, ST.light);
       this.box(level, chunkBB, 3, 2, 3, 4, 2, 4, ST.gray);
       this.box(level, chunkBB, 3, 3, 3, 4, 3, 4, ST.light);
    }

  }
}

class OceanMonumentPenthouse extends MonumentPiece {
  constructor(orientation, boundingBox, seaLevel) {
    super('minecraft:ompenthouse', 1, orientation, boundingBox, seaLevel, null);
  }
  postProcess(level, random, chunkBB) {
    this.box(level, chunkBB, 2, -1, 2, 11, -1, 11, ST.light);
    this.box(level, chunkBB, 0, -1, 0, 1, -1, 11, ST.gray);
    this.box(level, chunkBB, 12, -1, 0, 13, -1, 11, ST.gray);
    this.box(level, chunkBB, 2, -1, 0, 11, -1, 1, ST.gray);
    this.box(level, chunkBB, 2, -1, 12, 11, -1, 13, ST.gray);
    this.box(level, chunkBB, 0, 0, 0, 0, 0, 13, ST.light);
    this.box(level, chunkBB, 13, 0, 0, 13, 0, 13, ST.light);
    this.box(level, chunkBB, 1, 0, 0, 12, 0, 0, ST.light);
    this.box(level, chunkBB, 1, 0, 13, 12, 0, 13, ST.light);

    for (let i = 2; i <= 11; i += 3) {
       this.put(level, ST.lamp, 0, 0, i, chunkBB);
       this.put(level, ST.lamp, 13, 0, i, chunkBB);
       this.put(level, ST.lamp, i, 0, 0, chunkBB);
    }

    this.box(level, chunkBB, 2, 0, 3, 4, 0, 9, ST.light);
    this.box(level, chunkBB, 9, 0, 3, 11, 0, 9, ST.light);
    this.box(level, chunkBB, 4, 0, 9, 9, 0, 11, ST.light);
    this.put(level, ST.light, 5, 0, 8, chunkBB);
    this.put(level, ST.light, 8, 0, 8, chunkBB);
    this.put(level, ST.light, 10, 0, 10, chunkBB);
    this.put(level, ST.light, 3, 0, 10, chunkBB);
    this.box(level, chunkBB, 3, 0, 3, 3, 0, 7, ST.black);
    this.box(level, chunkBB, 10, 0, 3, 10, 0, 7, ST.black);
    this.box(level, chunkBB, 6, 0, 10, 7, 0, 10, ST.black);
    let x = 3;

    for (let i = 0; i < 2; i++) {
       for (let z = 2; z <= 8; z += 3) {
          this.box(level, chunkBB, x, 0, z, x, 2, z, ST.light);
       }

       x = 10;
    }

    this.box(level, chunkBB, 5, 0, 10, 5, 2, 10, ST.light);
    this.box(level, chunkBB, 8, 0, 10, 8, 2, 10, ST.light);
    this.box(level, chunkBB, 6, -1, 7, 7, -1, 8, ST.black);
    this.water(level, chunkBB, 6, -1, 3, 7, -1, 4);
    this.spawnElder(level, chunkBB, 6, 1, 6);

  }
}

class OceanMonumentWingRoom extends MonumentPiece {
  constructor(orientation, boundingBox, randomValue, seaLevel) {
    super('minecraft:omwr', 1, orientation, boundingBox, seaLevel, null);
    this.mainDesign = randomValue & 1;
  }
  postProcess(level, random, chunkBB) {
    if (this.mainDesign == 0) {
       for (let i = 0; i < 4; i++) {
          this.box(level, chunkBB, 10 - i, 3 - i, 20 - i, 12 + i, 3 - i, 20, ST.light);
       }

       this.box(level, chunkBB, 7, 0, 6, 15, 0, 16, ST.light);
       this.box(level, chunkBB, 6, 0, 6, 6, 3, 20, ST.light);
       this.box(level, chunkBB, 16, 0, 6, 16, 3, 20, ST.light);
       this.box(level, chunkBB, 7, 1, 7, 7, 1, 20, ST.light);
       this.box(level, chunkBB, 15, 1, 7, 15, 1, 20, ST.light);
       this.box(level, chunkBB, 7, 1, 6, 9, 3, 6, ST.light);
       this.box(level, chunkBB, 13, 1, 6, 15, 3, 6, ST.light);
       this.box(level, chunkBB, 8, 1, 7, 9, 1, 7, ST.light);
       this.box(level, chunkBB, 13, 1, 7, 14, 1, 7, ST.light);
       this.box(level, chunkBB, 9, 0, 5, 13, 0, 5, ST.light);
       this.box(level, chunkBB, 10, 0, 7, 12, 0, 7, ST.black);
       this.box(level, chunkBB, 8, 0, 10, 8, 0, 12, ST.black);
       this.box(level, chunkBB, 14, 0, 10, 14, 0, 12, ST.black);

       for (let z = 18; z >= 7; z -= 3) {
          this.put(level, ST.lamp, 6, 3, z, chunkBB);
          this.put(level, ST.lamp, 16, 3, z, chunkBB);
       }

       this.put(level, ST.lamp, 10, 0, 10, chunkBB);
       this.put(level, ST.lamp, 12, 0, 10, chunkBB);
       this.put(level, ST.lamp, 10, 0, 12, chunkBB);
       this.put(level, ST.lamp, 12, 0, 12, chunkBB);
       this.put(level, ST.lamp, 8, 3, 6, chunkBB);
       this.put(level, ST.lamp, 14, 3, 6, chunkBB);
       this.put(level, ST.light, 4, 2, 4, chunkBB);
       this.put(level, ST.lamp, 4, 1, 4, chunkBB);
       this.put(level, ST.light, 4, 0, 4, chunkBB);
       this.put(level, ST.light, 18, 2, 4, chunkBB);
       this.put(level, ST.lamp, 18, 1, 4, chunkBB);
       this.put(level, ST.light, 18, 0, 4, chunkBB);
       this.put(level, ST.light, 4, 2, 18, chunkBB);
       this.put(level, ST.lamp, 4, 1, 18, chunkBB);
       this.put(level, ST.light, 4, 0, 18, chunkBB);
       this.put(level, ST.light, 18, 2, 18, chunkBB);
       this.put(level, ST.lamp, 18, 1, 18, chunkBB);
       this.put(level, ST.light, 18, 0, 18, chunkBB);
       this.put(level, ST.light, 9, 7, 20, chunkBB);
       this.put(level, ST.light, 13, 7, 20, chunkBB);
       this.box(level, chunkBB, 6, 0, 21, 7, 4, 21, ST.light);
       this.box(level, chunkBB, 15, 0, 21, 16, 4, 21, ST.light);
       this.spawnElder(level, chunkBB, 11, 2, 16);
    } else if (this.mainDesign == 1) {
       this.box(level, chunkBB, 9, 3, 18, 13, 3, 20, ST.light);
       this.box(level, chunkBB, 9, 0, 18, 9, 2, 18, ST.light);
       this.box(level, chunkBB, 13, 0, 18, 13, 2, 18, ST.light);
       let x = 9;
       let z = 20;
       let y = 5;

       for (let i = 0; i < 2; i++) {
          this.put(level, ST.light, x, 6, 20, chunkBB);
          this.put(level, ST.lamp, x, 5, 20, chunkBB);
          this.put(level, ST.light, x, 4, 20, chunkBB);
          x = 13;
       }

       this.box(level, chunkBB, 7, 3, 7, 15, 3, 14, ST.light);
       let var14 = 10;

       for (let i = 0; i < 2; i++) {
          this.box(level, chunkBB, var14, 0, 10, var14, 6, 10, ST.light);
          this.box(level, chunkBB, var14, 0, 12, var14, 6, 12, ST.light);
          this.put(level, ST.lamp, var14, 0, 10, chunkBB);
          this.put(level, ST.lamp, var14, 0, 12, chunkBB);
          this.put(level, ST.lamp, var14, 4, 10, chunkBB);
          this.put(level, ST.lamp, var14, 4, 12, chunkBB);
          var14 = 12;
       }

       var14 = 8;

       for (let i = 0; i < 2; i++) {
          this.box(level, chunkBB, var14, 0, 7, var14, 2, 7, ST.light);
          this.box(level, chunkBB, var14, 0, 14, var14, 2, 14, ST.light);
          var14 = 14;
       }

       this.box(level, chunkBB, 8, 3, 8, 8, 3, 13, ST.black);
       this.box(level, chunkBB, 14, 3, 8, 14, 3, 13, ST.black);
       this.spawnElder(level, chunkBB, 11, 5, 13);
    }

  }
}


const FITTERS = [
  { // FitDoubleXYRoom
    fits(d) {
      if (d.opening[DIR.EAST] && !d.connections[DIR.EAST].claimed
        && d.opening[DIR.UP] && !d.connections[DIR.UP].claimed) {
        const east = d.connections[DIR.EAST];
        return east.opening[DIR.UP] && !east.connections[DIR.UP].claimed;
      }
      return false;
    },
    create(o, d, r, sea) {
      d.claimed = true;
      d.connections[DIR.EAST].claimed = true;
      d.connections[DIR.UP].claimed = true;
      d.connections[DIR.EAST].connections[DIR.UP].claimed = true;
      return new OceanMonumentDoubleXYRoom(o, d, sea);
    },
  },
  { // FitDoubleYZRoom
    fits(d) {
      if (d.opening[DIR.NORTH] && !d.connections[DIR.NORTH].claimed
        && d.opening[DIR.UP] && !d.connections[DIR.UP].claimed) {
        const north = d.connections[DIR.NORTH];
        return north.opening[DIR.UP] && !north.connections[DIR.UP].claimed;
      }
      return false;
    },
    create(o, d, r, sea) {
      d.claimed = true;
      d.connections[DIR.NORTH].claimed = true;
      d.connections[DIR.UP].claimed = true;
      d.connections[DIR.NORTH].connections[DIR.UP].claimed = true;
      return new OceanMonumentDoubleYZRoom(o, d, sea);
    },
  },
  { // FitDoubleZRoom
    fits(d) { return d.opening[DIR.NORTH] && !d.connections[DIR.NORTH].claimed; },
    create(o, d, r, sea) {
      let source = d;
      if (!d.opening[DIR.NORTH] || d.connections[DIR.NORTH].claimed) source = d.connections[DIR.SOUTH];
      source.claimed = true;
      source.connections[DIR.NORTH].claimed = true;
      return new OceanMonumentDoubleZRoom(o, source, sea);
    },
  },
  { // FitDoubleXRoom
    fits(d) { return d.opening[DIR.EAST] && !d.connections[DIR.EAST].claimed; },
    create(o, d, r, sea) {
      d.claimed = true;
      d.connections[DIR.EAST].claimed = true;
      return new OceanMonumentDoubleXRoom(o, d, sea);
    },
  },
  { // FitDoubleYRoom
    fits(d) { return d.opening[DIR.UP] && !d.connections[DIR.UP].claimed; },
    create(o, d, r, sea) {
      d.claimed = true;
      d.connections[DIR.UP].claimed = true;
      return new OceanMonumentDoubleYRoom(o, d, sea);
    },
  },
  { // FitSimpleTopRoom
    fits(d) {
      return !d.opening[DIR.WEST] && !d.opening[DIR.EAST] && !d.opening[DIR.NORTH]
        && !d.opening[DIR.SOUTH] && !d.opening[DIR.UP];
    },
    create(o, d, r, sea) {
      d.claimed = true;
      return new OceanMonumentSimpleTopRoom(o, d, sea);
    },
  },
  { // FitSimpleRoom
    fits() { return true; },
    create(o, d, r, sea) {
      d.claimed = true;
      return new OceanMonumentSimpleRoom(o, d, r, sea);
    },
  },
];

/**
 * OceanMonumentStructure.findGenerationPoint's 29-block biome check.
 *
 * Vanilla calls context.biomeResolver().getBiomesWithin(chunkMinX + 9,
 * seaLevel, chunkMinZ + 9, 29), which samples every quart cell in the cube
 * [x-29, x+29] x [y-29, y+29] x [z-29, z+29] (`BiomeSource.getBiomesWithin`
 * converts both ends with QuartPos.fromBlock and includes them). Every biome
 * in the set must be in #minecraft:required_ocean_monument_surrounding.
 *
 * Returns the quart bounds and distinct/offending biomes for tests and
 * diagnostics; `ok` is the vanilla all-in-tag result.
 */
export function oceanMonumentSurroundingCheck263(opts) {
  const { cx, cz, biomeAtQuart, biomeAllowed } = opts;
  const seaLevel = Number.isFinite(opts.seaLevel) ? opts.seaLevel | 0 : 63;
  const centerX = (cx | 0) * 16 + 9;
  const centerZ = (cz | 0) * 16 + 9;
  const r = OCEAN_MONUMENT_BIOME_RANGE_CHECK;
  const minQx = Math.floor((centerX - r) / 4);
  const maxQx = Math.floor((centerX + r) / 4);
  const minQy = Math.floor((seaLevel - r) / 4);
  const maxQy = Math.floor((seaLevel + r) / 4);
  const minQz = Math.floor((centerZ - r) / 4);
  const maxQz = Math.floor((centerZ + r) / 4);
  const biomes = new Set();
  const badBiomes = new Set();
  // Vanilla iterates row(z) -> column(x) -> depth(y) and collects a Set of
  // biome holders before checking the tag; skipping already-seen biomes here
  // is the same predicate over the same set of biome names.
  for (let qz = minQz; qz <= maxQz; qz++) {
    for (let qx = minQx; qx <= maxQx; qx++) {
      for (let qy = minQy; qy <= maxQy; qy++) {
        const raw = biomeAtQuart(qx, qy, qz);
        const name = String(raw == null ? '' : raw).replace(/^minecraft:/, '');
        if (biomes.has(name)) continue;
        biomes.add(name);
        if (!biomeAllowed(name)) badBiomes.add(name);
      }
    }
  }
  return {
    ok: badBiomes.size === 0,
    biomes: [...biomes],
    badBiomes: [...badBiomes],
    bounds: { minQx, maxQx, minQy, maxQy, minQz, maxQz },
    samples: (maxQx - minQx + 1) * (maxQy - minQy + 1) * (maxQz - minQz + 1),
  };
}

/**
 * Build the vanilla start piece for one monument chunk. `rng` must already be
 * seeded with WorldgenRandom.setLargeFeatureSeed(seed, cx, cz).
 */
export function createOceanMonumentStart263(opts) {
  const { rng, cx, cz, seaLevel = 63 } = opts;
  const structureId = opts.structureId || 'minecraft:monument';
  const orientation = HORIZONTAL[rng.nextInt(4)];
  const building = new MonumentBuilding(rng, cx * 16 - 29, cz * 16 - 29, orientation, seaLevel);
  return {
    structure: structureId, chunkX: cx, chunkZ: cz,
    pieces: [building], boundingBox: building.boundingBox,
  };
}

export const OCEAN_MONUMENT_PIECE_IDS = [
  'minecraft:omb', 'minecraft:omcr', 'minecraft:omdxr', 'minecraft:omdxyr',
  'minecraft:omdyr', 'minecraft:omdyzr', 'minecraft:omdzr', 'minecraft:omentry',
  'minecraft:ompenthouse', 'minecraft:omsimple', 'minecraft:omsimplet', 'minecraft:omwr',
];
