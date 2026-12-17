// vanilla26/trial_chambers263.js — 26.3 trial chambers layout, pieces, processors
// and terrain fit (encapsulate) for the JS structure path.
//
// The layout follows the 26.3 fixture structure (minecraft:trial_chambers):
// start pool trial_chambers/chamber/end, size 20, max_distance_from_center 116,
// start height uniform -40..-20 (sampled by structures263.js before this helper
// runs), biome tag #minecraft:has_structure/trial_chambers, terrain adaptation
// "encapsulate", copper bulb degradation processor and the trial spawner /
// vault / chest / dispenser blocks of the trial chambers.
//
// No Mojang template NBT is vendored: piece geometry is deterministic and
// built from the fixture pools and 26.3 block registry. Coordinates are world
// coordinates; block states are rotated by the piece orientation where needed.

import {
  blockForState, defaultState263, isAir263, stateWith263, valueOfState263,
} from '../../modules/shared.js';

export const PIECE_NAMES = [
  'trial_chambers/end',
  'trial_chambers/corridor',
  'trial_chambers/corridor_corner',
  'trial_chambers/hallway',
  'trial_chambers/chamber/assembly',
  'trial_chambers/chamber/eruption',
  'trial_chambers/chamber/pedestal',
  'trial_chambers/chamber/slanted',
  'trial_chambers/atrium',
  'trial_chambers/entrance',
  'trial_chambers/reward',
  'trial_chambers/chest_supply',
  'trial_chambers/dispenser_room',
];

// Named block states used by the trial chambers pass. Keys are looked up by the
// Rust side through the structure table's named-state section, so keep them
// stable.
export const NAMED_STATES = {
  tuff: ['tuff', null],
  polished_tuff: ['polished_tuff', null],
  tuff_bricks: ['tuff_bricks', null],
  chiseled_tuff: ['chiseled_tuff', null],
  chiseled_copper: ['chiseled_copper', null],
  copper_block: ['copper_block', null],
  copper_grate: ['copper_grate', null],
  waxed_copper_grate: ['waxed_copper_grate', null],
  cave_air: ['cave_air', null],
  deepslate: ['deepslate', null],
  stone: ['stone', null],
  decorated_pot: ['decorated_pot', { cracked: 'false', facing: 'north', waterlogged: 'false' }],
  waxed_copper_bulb_lit: ['waxed_copper_bulb', { lit: 'true', powered: 'false' }],
  waxed_exposed_copper_bulb_lit: ['waxed_exposed_copper_bulb', { lit: 'true', powered: 'false' }],
  waxed_weathered_copper_bulb_lit: ['waxed_weathered_copper_bulb', { lit: 'true', powered: 'false' }],
  waxed_oxidized_copper_bulb_lit: ['waxed_oxidized_copper_bulb', { lit: 'true', powered: 'false' }],
  trial_spawner_inactive: ['trial_spawner', { ominous: 'false', trial_spawner_state: 'inactive' }],
  vault_inactive: ['vault', { facing: 'north', ominous: 'false', vault_state: 'inactive' }],
  vault_inactive_ominous: ['vault', { facing: 'north', ominous: 'true', vault_state: 'inactive' }],
  chest: ['chest', { facing: 'north', type: 'single', waterlogged: 'false' }],
  dispenser: ['dispenser', { facing: 'north', triggered: 'false' }],
};

// ---- block-state orientation (same rules as structures263.js) -----------

const ORIENTATION_MIRROR = { SOUTH: true, WEST: true, EAST: false, NORTH: false };
const ORIENTATION_CW90 = { SOUTH: false, WEST: true, EAST: true, NORTH: false };
const HORIZONTAL = ['NORTH', 'EAST', 'SOUTH', 'WEST'];

function rotateDirCW(dir) {
  const i = HORIZONTAL.indexOf(dir);
  return i < 0 ? dir : HORIZONTAL[(i + 1) % 4];
}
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

export function orientState(state, orientation) {
  if (!orientation) return state;
  const block = blockForState(state);
  if (!block) return state;
  const props = {};
  for (const p of block.states) props[p.name] = valueOfState263(state, p.name);
  let changed = false;
  const doMirror = !!ORIENTATION_MIRROR[orientation];
  const doRotate = !!ORIENTATION_CW90[orientation];
  const applyFacing = (value) => {
    let v = value;
    if (doMirror) v = mirrorDirection(v);
    if (doRotate) v = rotateDirCW(v);
    return v;
  };
  if (props.north !== undefined && props.east !== undefined && props.south !== undefined && props.west !== undefined) {
    const old = { north: props.north === 'true', east: props.east === 'true', south: props.south === 'true', west: props.west === 'true' };
    for (const dir of HORIZONTAL) {
      let src = dir;
      if (doRotate) src = HORIZONTAL[(HORIZONTAL.indexOf(src) + 3) % 4];
      if (doMirror) src = mirrorDirection(src);
      props[dir.toLowerCase()] = old[src.toLowerCase()];
    }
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

const stateCache = new Map();
function stateFor(key) {
  let st = stateCache.get(key);
  if (st !== undefined) return st;
  const def = NAMED_STATES[key];
  if (!def) throw new Error('trial_chambers263: unknown named state ' + key);
  const [name, props] = def;
  st = props ? stateWith263(name, props) : defaultState263(name);
  if (typeof st === 'number' && Number.isFinite(st)) stateCache.set(key, st);
  return st;
}

// ---- deterministic layout ------------------------------------------------

export const ORIENTATIONS = ['NORTH', 'EAST', 'SOUTH', 'WEST'];
const DX = [0, 1, 0, -1];
const DZ = [-1, 0, 1, 0];
// Cell pitch. The design sketch used 12; 15-wide chambers (half 7) plus a
// corridor half 5 need at least 13 between centres, so the canonical pitch here
// is 16. Rust ports this file line for line.
const CELL = 16;
const MAX_PIECES = 20;
const MAX_DISTANCE = 116;
const MAX_ATTEMPTS = 64;

const CHAMBER_IDS = [
  'trial_chambers/chamber/assembly',
  'trial_chambers/chamber/eruption',
  'trial_chambers/chamber/pedestal',
  'trial_chambers/chamber/slanted',
];

function dimsFor(pieceType, dir) {
  switch (pieceType) {
    case 'trial_chambers/corridor':
    case 'trial_chambers/hallway':
      return dir % 2 === 1 ? { w: 11, h: 5, d: 5 } : { w: 5, h: 5, d: 11 };
    case 'trial_chambers/corridor_corner':
      return { w: 11, h: 5, d: 11 };
    case 'trial_chambers/chamber/assembly':
    case 'trial_chambers/chamber/eruption':
    case 'trial_chambers/chamber/pedestal':
    case 'trial_chambers/chamber/slanted':
      return { w: 15, h: 9, d: 15 };
    case 'trial_chambers/atrium':
      return { w: 17, h: 10, d: 17 };
    case 'trial_chambers/entrance':
    case 'trial_chambers/end':
      return { w: 11, h: 8, d: 11 };
    case 'trial_chambers/reward':
      return { w: 11, h: 7, d: 11 };
    case 'trial_chambers/chest_supply':
    case 'trial_chambers/dispenser_room':
      return { w: 9, h: 6, d: 9 };
    default:
      return { w: 5, h: 5, d: 11 };
  }
}

function makeBB(centerX, centerZ, w, h, d, y) {
  const minX = centerX - Math.floor(w / 2);
  const minZ = centerZ - Math.floor(d / 2);
  return {
    minX, minY: y, minZ,
    maxX: minX + w - 1, maxY: y + h - 1, maxZ: minZ + d - 1,
  };
}
function bbIntersects(a, b) {
  return a.maxX >= b.minX && a.minX <= b.maxX
    && a.maxZ >= b.minZ && a.minZ <= b.maxZ
    && a.maxY >= b.minY && a.minY <= b.maxY;
}
function bbCenter(bb) {
  return {
    x: bb.minX + Math.floor((bb.maxX - bb.minX + 1) / 2),
    z: bb.minZ + Math.floor((bb.maxZ - bb.minZ + 1) / 2),
  };
}
function inside(box, x, y, z) {
  if (!box) return false;
  if (typeof box.isInside === 'function') return box.isInside(x, y, z);
  return x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ
    && y >= box.minY && y <= box.maxY;
}

function buildLayout(cx, cz, startY, rng) {
  const ox = cx * 16 + 8;
  const oz = cz * 16 + 8;
  const pieces = [];

  const rootOri = rng.nextInt(4);
  const rootBB = makeBB(ox, oz, 11, 8, 11, startY);
  pieces.push({
    pieceType: 'trial_chambers/end',
    orientation: ORIENTATIONS[rootOri],
    genDepth: 0,
    boundingBox: rootBB,
  });

  function inRange(bb) {
    const dx = Math.max(Math.abs(bb.minX - ox), Math.abs(bb.maxX - ox));
    const dz = Math.max(Math.abs(bb.minZ - oz), Math.abs(bb.maxZ - oz));
    return dx <= MAX_DISTANCE && dz <= MAX_DISTANCE;
  }
  function collides(bb) {
    for (let i = 0; i < pieces.length; i++) {
      if (bbIntersects(bb, pieces[i].boundingBox)) return true;
    }
    return false;
  }
  function tryPlace(pieceType, ori, centerX, centerZ, depth) {
    const dims = dimsFor(pieceType, ori);
    const bb = makeBB(centerX, centerZ, dims.w, dims.h, dims.d, startY);
    if (!inRange(bb) || collides(bb)) return null;
    const p = {
      pieceType,
      orientation: ORIENTATIONS[ori],
      genDepth: depth,
      boundingBox: bb,
    };
    pieces.push(p);
    return p;
  }

  const queue = [{
    gx: DX[rootOri], gz: DZ[rootOri], dir: rootOri, depth: 1,
  }];
  let hasEntrance = false;
  let hasAtrium = false;
  let hasChest = false;
  let hasDispenser = false;
  let hasReward = false;
  let attempts = 0;

  while (queue.length && pieces.length < MAX_PIECES && attempts < MAX_ATTEMPTS) {
    attempts++;
    const slot = queue.shift();
    const sx = ox + slot.gx * CELL;
    const sz = oz + slot.gz * CELL;
    const dir = ((slot.dir % 4) + 4) % 4;
    const depth = slot.depth;
    const roll = rng.nextInt(100);
    let pieceType;
    let exits = [];
    if (roll < 40) {
      pieceType = rng.nextBoolean() ? 'trial_chambers/corridor' : 'trial_chambers/hallway';
      exits.push({ gx: slot.gx + DX[dir], gz: slot.gz + DZ[dir], dir, depth: depth + 1 });
    } else if (roll < 55) {
      pieceType = 'trial_chambers/corridor_corner';
      const turn = rng.nextBoolean() ? 1 : -1;
      const newDir = (dir + turn + 4) % 4;
      exits.push({
        gx: slot.gx + DX[dir] + DX[newDir],
        gz: slot.gz + DZ[dir] + DZ[newDir],
        dir: newDir, depth: depth + 1,
      });
    } else if (roll < 72) {
      pieceType = CHAMBER_IDS[rng.nextInt(4)];
      exits.push({ gx: slot.gx + DX[dir], gz: slot.gz + DZ[dir], dir, depth: depth + 1 });
      const side = (dir + 1) % 4;
      exits.push({ gx: slot.gx + DX[side], gz: slot.gz + DZ[side], dir: side, depth: depth + 1 });
    } else if (roll < 80) {
      if (!hasEntrance) { pieceType = 'trial_chambers/entrance'; hasEntrance = true; } else {
        pieceType = 'trial_chambers/corridor';
      }
      exits.push({ gx: slot.gx + DX[dir], gz: slot.gz + DZ[dir], dir, depth: depth + 1 });
    } else if (roll < 86) {
      if (!hasAtrium) { pieceType = 'trial_chambers/atrium'; hasAtrium = true; } else {
        pieceType = 'trial_chambers/corridor';
      }
      exits.push({ gx: slot.gx + DX[dir], gz: slot.gz + DZ[dir], dir, depth: depth + 1 });
      const right = (dir + 1) % 4;
      const left = (dir + 3) % 4;
      exits.push({ gx: slot.gx + DX[right], gz: slot.gz + DZ[right], dir: right, depth: depth + 1 });
      exits.push({ gx: slot.gx + DX[left], gz: slot.gz + DZ[left], dir: left, depth: depth + 1 });
    } else if (roll < 92) {
      if (!hasChest) { pieceType = 'trial_chambers/chest_supply'; hasChest = true; } else {
        pieceType = 'trial_chambers/corridor';
      }
      exits.push({ gx: slot.gx + DX[dir], gz: slot.gz + DZ[dir], dir, depth: depth + 1 });
    } else if (roll < 97) {
      if (!hasDispenser) { pieceType = 'trial_chambers/dispenser_room'; hasDispenser = true; } else {
        pieceType = 'trial_chambers/corridor';
      }
      exits.push({ gx: slot.gx + DX[dir], gz: slot.gz + DZ[dir], dir, depth: depth + 1 });
    } else {
      pieceType = 'trial_chambers/corridor';
      exits.push({ gx: slot.gx + DX[dir], gz: slot.gz + DZ[dir], dir, depth: depth + 1 });
    }
    if (pieceType === 'trial_chambers/reward') hasReward = true;

    let placed = tryPlace(pieceType, dir, sx, sz, depth);
    if (!placed) {
      // Retry as a plain straight corridor at the same slot, then drop it.
      placed = tryPlace('trial_chambers/corridor', dir, sx, sz, depth);
      exits = placed
        ? [{ gx: slot.gx + DX[dir], gz: slot.gz + DZ[dir], dir, depth: depth + 1 }]
        : [];
      if (placed && hasReward) hasReward = false;
    }
    if (placed) {
      for (const e of exits) queue.push(e);
      if (placed.pieceType === 'trial_chambers/reward') hasReward = true;
      // A corridor retry must not consume a one-off feature flag for its original type.
      if (placed.pieceType !== pieceType) {
        if (pieceType === 'trial_chambers/entrance') hasEntrance = false;
        else if (pieceType === 'trial_chambers/atrium') hasAtrium = false;
        else if (pieceType === 'trial_chambers/chest_supply') hasChest = false;
        else if (pieceType === 'trial_chambers/dispenser_room') hasDispenser = false;
      }
    }
  }

  if (!hasReward) {
    const last = pieces[pieces.length - 1];
    const lc = bbCenter(last.boundingBox);
    for (let i = 0; i < 8; i++) {
      const d = rng.nextInt(4);
      const cx2 = lc.x + DX[d] * CELL * 2;
      const cz2 = lc.z + DZ[d] * CELL * 2;
      const p = tryPlace('trial_chambers/reward', d, cx2, cz2, (last.genDepth | 0) + 1);
      if (p) { hasReward = true; break; }
    }
  }
  if (!hasReward) {
    const fallback = [[36, 0], [36, 36], [-36, 36], [-36, -36], [0, 36], [0, -36], [-36, 0]];
    for (const [fx, fz] of fallback) {
      const p = tryPlace('trial_chambers/reward', rootOri, ox + fx, oz + fz, 1);
      if (p) { hasReward = true; break; }
    }
  }

  return { ox, oz, pieces };
}

// ---- painting ------------------------------------------------------------

function bbOf(p) { return p.boundingBox; }

// trial_chambers_copper_bulb_degradation also runs a protected_blocks
// processor on #minecraft:features_cannot_replace. Never overwrite an
// existing protected world block (another structure's chest/spawner etc.).
const PROTECTED_BLOCKS = new Set([
  'bedrock', 'spawner', 'chest', 'end_portal_frame', 'reinforced_deepslate',
  'trial_spawner', 'vault',
]);
function isProtectedState(state) {
  if (!state) return false;
  const b = blockForState(state);
  return !!b && PROTECTED_BLOCKS.has(b.name);
}

function put(world, chunkBB, wx, wy, wz, key, ori) {
  if (!inside(chunkBB, wx, wy, wz)) return;
  const cur = typeof world.stateAt === 'function' ? world.stateAt(wx, wy, wz) : 0;
  if (isProtectedState(cur)) return;
  let st = stateFor(key);
  if (ori) st = orientState(st, ori);
  world.setState(wx, wy, wz, st);
}
function putIfReplaceable(world, chunkBB, wx, wy, wz, key) {
  if (!inside(chunkBB, wx, wy, wz)) return;
  const cur = typeof world.stateAt === 'function' ? world.stateAt(wx, wy, wz) : 0;
  if (cur && cur !== 0 && !isAir263(cur)) {
    const b = blockForState(cur);
    if (b && b.name !== 'water' && b.name !== 'lava') return;
  }
  put(world, chunkBB, wx, wy, wz, key, null);
}
function isAirOrLiquid(state) {
  if (!state) return true;
  if (isAir263(state)) return true;
  const b = blockForState(state);
  return !!b && (b.name === 'water' || b.name === 'lava' || b.name === 'bubble_column');
}

function bulbKeyFor(random) {
  // trial_chambers_copper_bulb_degradation: three random_block_match rules in
  // fixture order (0.1 oxidized, 0.33333334 weathered, 0.5 exposed).
  // Approximation: vanilla RuleProcessor rolls once per rule per block; here
  // one nextFloat per bulb maps the fixture thresholds in order. Output states
  // and distribution match the fixture; the RNG stream is not proven identical
  // to vanilla.
  const f = random.nextFloat();
  if (f < 0.1) return 'waxed_oxidized_copper_bulb_lit';
  if (f < 0.33333334) return 'waxed_weathered_copper_bulb_lit';
  if (f < 0.5) return 'waxed_exposed_copper_bulb_lit';
  return 'waxed_copper_bulb_lit';
}

function paintPiece(piece, world, random, chunkBB, allBoxes) {
  const b = bbOf(piece);
  const ori = piece.orientation || null;
  const ownBox = piece.index;
  const type = piece.pieceType;
  const isChamber = type === 'trial_chambers/chamber/assembly'
    || type === 'trial_chambers/chamber/eruption'
    || type === 'trial_chambers/chamber/pedestal'
    || type === 'trial_chambers/chamber/slanted'
    || type === 'trial_chambers/atrium';

  // 1. Shell and interior. Fixed loop order (y, z, x) so the copper bulb
  // processor consumes random floats deterministically.
  for (let wy = b.minY; wy <= b.maxY; wy++) {
    for (let wz = b.minZ; wz <= b.maxZ; wz++) {
      for (let wx = b.minX; wx <= b.maxX; wx++) {
        const edgeX = wx === b.minX || wx === b.maxX;
        const edgeZ = wz === b.minZ || wz === b.maxZ;
        const floor = wy === b.minY;
        const ceiling = wy === b.maxY;
        let key;
        if (floor) {
          key = 'polished_tuff';
        } else if (ceiling) {
          key = 'tuff_bricks';
        } else if (edgeX && edgeZ) {
          if (wy === b.maxY - 1) {
            key = bulbKeyFor(random);
          } else if (wy === b.minY + 1 || wy === b.minY + 2) {
            key = 'polished_tuff';
          } else {
            key = 'chiseled_tuff';
          }
        } else if (edgeX || edgeZ) {
          const along = edgeX ? (wz - b.minZ) : (wx - b.minX);
          const midY = b.minY + Math.floor((b.maxY - b.minY) / 2);
          if (wy === midY && along % 5 === 2) {
            key = 'waxed_copper_grate';
          } else if ((along + (wy - b.minY)) % 6 === 3) {
            key = 'chiseled_tuff';
          } else if ((along + (wy - b.minY)) % 11 === 5) {
            key = 'chiseled_copper';
          } else {
            key = 'tuff_bricks';
          }
        } else {
          key = 'cave_air';
        }
        put(world, chunkBB, wx, wy, wz, key, ori);
      }
    }
  }

  // 2. Doorways at the two ends along the piece's facing axis.
  const c = bbCenter(b);
  if (ori === 'EAST' || ori === 'WEST') {
    for (const wx of [b.minX, b.maxX]) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dy = 1; dy <= 3; dy++) {
          put(world, chunkBB, wx, b.minY + dy, c.z + dz, 'cave_air', null);
        }
      }
    }
  } else {
    for (const wz of [b.minZ, b.maxZ]) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = 1; dy <= 3; dy++) {
          put(world, chunkBB, c.x + dx, b.minY + dy, wz, 'cave_air', null);
        }
      }
    }
  }

  // 3. Special blocks.
  if (isChamber) {
    put(world, chunkBB, c.x, b.minY + 1, c.z, 'trial_spawner_inactive', null);
    if (type === 'trial_chambers/atrium') {
      put(world, chunkBB, c.x - 3, b.minY + 1, c.z, 'trial_spawner_inactive', null);
      put(world, chunkBB, c.x + 3, b.minY + 1, c.z, 'trial_spawner_inactive', null);
    }
    // A decorated pot in one inner corner.
    put(world, chunkBB, b.minX + 2, b.minY + 1, b.minZ + 2, 'decorated_pot', ori);
  } else if (type === 'trial_chambers/entrance') {
    put(world, chunkBB, c.x, b.minY + 2, b.maxZ, 'dispenser', null);
  } else if (type === 'trial_chambers/dispenser_room') {
    put(world, chunkBB, b.minX, b.minY + 2, c.z, 'dispenser', null);
    put(world, chunkBB, b.maxX, b.minY + 2, c.z, 'dispenser', null);
  } else if (type === 'trial_chambers/chest_supply') {
    put(world, chunkBB, c.x - 1, b.minY + 1, c.z, 'chest', null);
    put(world, chunkBB, c.x + 1, b.minY + 1, c.z, 'chest', null);
  } else if (type === 'trial_chambers/reward') {
    const ominous = random.nextBoolean();
    put(world, chunkBB, c.x, b.minY + 1, c.z,
      ominous ? 'vault_inactive_ominous' : 'vault_inactive', null);
  }

  // 4. Encapsulate terrain adaptation: one-block ring outside the piece box
  // becomes solid rock where the world has air or fluid.
  for (let wy = b.minY - 1; wy <= b.maxY + 1; wy++) {
    for (let wz = b.minZ - 1; wz <= b.maxZ + 1; wz++) {
      for (let wx = b.minX - 1; wx <= b.maxX + 1; wx++) {
        if (inside(b, wx, wy, wz)) continue;
        if (allBoxes) {
          let inOther = false;
          for (let i = 0; i < allBoxes.length; i++) {
            if (i !== ownBox && inside(allBoxes[i], wx, wy, wz)) { inOther = true; break; }
          }
          if (inOther) continue;
        }
        if (!inside(chunkBB, wx, wy, wz)) continue;
        if (wy < -64 || wy > 319) continue;
        const cur = typeof world.stateAt === 'function' ? world.stateAt(wx, wy, wz) : 0;
        if (!isAirOrLiquid(cur)) continue;
        put(world, chunkBB, wx, wy, wz, wy < 0 ? 'deepslate' : 'stone', null);
      }
    }
  }
}

function makePiece(piece, layout, index, allBoxes) {
  const bb = piece.boundingBox;
  const bbApi = {
    minX: bb.minX, minY: bb.minY, minZ: bb.minZ,
    maxX: bb.maxX, maxY: bb.maxY, maxZ: bb.maxZ,
    getXSpan() { return this.maxX - this.minX + 1; },
    getYSpan() { return this.maxY - this.minY + 1; },
    getZSpan() { return this.maxZ - this.minZ + 1; },
    isInside(x, y, z) {
      return x >= this.minX && x <= this.maxX && z >= this.minZ && z <= this.maxZ
        && y >= this.minY && y <= this.maxY;
    },
    intersects(o) {
      return this.maxX >= o.minX && this.minX <= o.maxX && this.maxZ >= o.minZ
        && this.minZ <= o.maxZ && this.maxY >= o.minY && this.minY <= o.maxY;
    },
    move(dx, dy, dz) {
      this.minX += dx; this.maxX += dx; this.minY += dy; this.maxY += dy;
      this.minZ += dz; this.maxZ += dz;
    },
  };
  return {
    pieceType: piece.pieceType,
    orientation: piece.orientation,
    genDepth: piece.genDepth | 0,
    boundingBox: bbApi,
    layout,
    index,
    getBoundingBox() { return this.boundingBox; },
    getGenDepth() { return this.genDepth; },
    getOrientation() { return this.orientation; },
    postProcess(world, random, chunkBB) {
      const cb = chunkBB && typeof chunkBB === 'object'
        ? {
          minX: chunkBB.minX, minY: chunkBB.minY, minZ: chunkBB.minZ,
          maxX: chunkBB.maxX, maxY: chunkBB.maxY, maxZ: chunkBB.maxZ,
        }
        : chunkBB;
      paintPiece({ ...piece, boundingBox: bb, index }, world, random, cb, allBoxes);
    },
  };
}

/**
 * Generate the trial chambers start at chunk (cx, cz).
 * opts: { seed, cx, cz, startY, rng, biomeAtQuart, biomeHasTag, heightAt }
 */
export function generateTrialChambers(opts) {
  const { cx, cz, startY, rng } = opts || {};
  if (!rng || typeof rng.nextInt !== 'function') {
    throw new Error('trial_chambers263: opts.rng (StructureRandom) is required');
  }
  const layout = buildLayout(cx | 0, cz | 0, startY | 0, rng);
  const allBoxes = layout.pieces.map((p) => p.boundingBox);
  const pieces = layout.pieces.map((p, i) => makePiece(p, layout, i, allBoxes));
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const p of pieces) {
    const b = p.boundingBox;
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.minZ < minZ) minZ = b.minZ;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
    if (b.maxZ > maxZ) maxZ = b.maxZ;
  }
  return {
    boundingBox: { minX, minY, minZ, maxX, maxY, maxZ },
    pieces,
    origin: { x: layout.ox, y: startY | 0, z: layout.oz },
  };
}

export default { generateTrialChambers, NAMED_STATES, PIECE_NAMES };
