// boats263.js — real 26.3 boats and chest boats for the live server.
//
// 26.3 has 11 wood types x 2 (boat/chest boat) = 22 entity types and 22 items.
// Entity ids, names and dimensions come from app/data/mc263-entities.json via
// entities263.js; item ids come from app/data/mc263-items.json. The live server
// keeps legacy wire type 1 + objectData index so the old client still boots,
// and adds name263/entity263/boatType/chest on every spawn packet.
//
// All functions take the LocalServer as the first argument. Buffy wires the
// LocalServer methods to these exports.
import { getEntity263ByName } from '../../world/entities263.js';
import { getItem263ByName } from '../../world/items263.js';
import { ContainerWindow } from '../../modules/shared.js';
import { baseEntityValues263, spawnMeta263, sendMetaDiff263 } from './other-meta263.js';
import { playSound263 as emitSound263 } from './sounds263.js';

export const BOAT_WOODS263 = Object.freeze([
  'oak', 'spruce', 'birch', 'jungle', 'acacia', 'cherry', 'dark_oak',
  'pale_oak', 'mangrove', 'poplar', 'bamboo',
]);

// Live items.json rows and 26.3 item ids for the 22 boat items.
const ITEM_ROWS = Object.freeze({
  oak_boat: [6018, 975], oak_chest_boat: [6019, 976],
  spruce_boat: [6020, 977], spruce_chest_boat: [6021, 978],
  birch_boat: [6022, 979], birch_chest_boat: [6023, 980],
  jungle_boat: [6024, 981], jungle_chest_boat: [6025, 982],
  acacia_boat: [6026, 983], acacia_chest_boat: [6027, 984],
  cherry_boat: [6028, 985], cherry_chest_boat: [6029, 986],
  dark_oak_boat: [6030, 987], dark_oak_chest_boat: [6031, 988],
  pale_oak_boat: [6032, 989], pale_oak_chest_boat: [6033, 990],
  mangrove_boat: [6034, 991], mangrove_chest_boat: [6035, 992],
  poplar_boat: [6036, 993], poplar_chest_boat: [6037, 994],
  bamboo_raft: [6038, 995], bamboo_chest_raft: [6039, 996],
});

const DEFAULTS = Object.freeze({ width: 1.375, height: 0.5625 });

// Real 26.3 entity registry ids (app/data/mc263-entities.json), embedded so
// the table is usable before the registry is initialised. boatEntity263()
// still reads the live registry when it is available.
const ENTITY_IDS = Object.freeze({
  oak_boat: 90, oak_chest_boat: 91, spruce_boat: 128, spruce_chest_boat: 129,
  birch_boat: 12, birch_chest_boat: 13, jungle_boat: 75, jungle_chest_boat: 76,
  acacia_boat: 0, acacia_chest_boat: 1, cherry_boat: 23, cherry_chest_boat: 24,
  dark_oak_boat: 34, dark_oak_chest_boat: 35, pale_oak_boat: 95,
  pale_oak_chest_boat: 96, mangrove_boat: 82, mangrove_chest_boat: 83,
  poplar_boat: 106, poplar_chest_boat: 107, bamboo_raft: 9, bamboo_chest_raft: 8,
});

function buildTypes() {
  const out = [];
  for (const wood of BOAT_WOODS263) {
    const raft = wood === 'bamboo';
    for (const chest of [false, true]) {
      const itemName = raft
        ? (chest ? 'bamboo_chest_raft' : 'bamboo_raft')
        : (chest ? wood + '_chest_boat' : wood + '_boat');
      const row = ITEM_ROWS[itemName] || [null, null];
      const ent = getEntity263ByName(itemName);
      out.push(Object.freeze({
        index: out.length,
        wood,
        chest,
        raft,
        itemName,
        entityName: itemName,
        entityId: ent ? ent.id : ENTITY_IDS[itemName],
        entityWidth: ent ? ent.width : DEFAULTS.width,
        entityHeight: ent ? ent.height : DEFAULTS.height,
        item263Id: row[1],
        rowId: row[0],
        planks: wood + '_planks',
      }));
    }
  }
  return Object.freeze(out);
}

export const BOATS263 = buildTypes();
const BY_NAME = new Map(BOATS263.map((b) => [b.itemName, b]));
const BY_ROW = new Map(BOATS263.map((b) => [b.rowId, b]));
const BY_263 = new Map(BOATS263.map((b) => [b.item263Id, b]));

function bare(name) { return String(name || '').replace(/^minecraft:/, ''); }

export function boatInfoByName(name) {
  return BY_NAME.get(bare(name)) || null;
}

export function boatInfoByIndex(i) {
  return BOATS263[i | 0] || null;
}

// Resolve a live inventory stack to a real 26.3 boat type. Handles the legacy
// 1.8 oak boat (item 333), the 22 live canonical rows (6018..6039), itemId263
// 975..996 and bare/namespaced stack names.
export function boatInfoForStack(stack) {
  if (!stack) return null;
  if (Number.isFinite(stack.rowId) && BY_ROW.has(stack.rowId | 0)) return BY_ROW.get(stack.rowId | 0);
  if (BY_ROW.has(stack.id | 0)) return BY_ROW.get(stack.id | 0);
  if (Number.isFinite(stack.itemId263) && BY_263.has(stack.itemId263 | 0)) return BY_263.get(stack.itemId263 | 0);
  if (typeof stack.name === 'string') {
    const hit = BY_NAME.get(bare(stack.name));
    if (hit) return hit;
  }
  if ((stack.id | 0) === 333 && !(stack.damage | 0)) return BY_NAME.get('oak_boat');
  return null;
}

export function boatEntity263(info) {
  const ent = info ? getEntity263ByName(info.entityName) : null;
  return ent
    ? { id: ent.id, name: ent.name, width: ent.width, height: ent.height }
    : { id: info ? info.entityId : null, name: info ? info.entityName : null, width: DEFAULTS.width, height: DEFAULTS.height };
}

// Real 26.3 item stack (live items.json row id + 26.3 name via itemName263).
export function boatStack263(info, server) {
  let id = info.rowId;
  if (server && typeof server.itemId263ForDrop === 'function') {
    const r = server.itemId263ForDrop(info.itemName);
    if (r !== null && r !== undefined) id = r | 0;
  }
  return { id, count: 1, damage: 0, nbt: null };
}

// Real 26.3 metadata values for a boat or chest boat: Entity shared fields,
// VehicleEntity hurt/damage and AbstractBoat paddles/bubble time.
export function boatMetaValues263(b, info) {
  const ent = info || boatInfoByIndex(b && b.typeIndex) || BOATS263[0];
  void ent;
  return {
    ...baseEntityValues263({}),
    DATA_ID_HURT: b.hurtTime | 0,
    DATA_ID_HURTDIR: b.hurtDir === undefined ? 1 : (b.hurtDir | 0),
    DATA_ID_DAMAGE: Number.isFinite(b.dmg) ? b.dmg : 0,
    DATA_ID_PADDLE_LEFT: !!b.paddleLeft,
    DATA_ID_PADDLE_RIGHT: !!b.paddleRight,
    DATA_ID_BUBBLE_TIME: b.bubbleTime | 0,
  };
}

export function boatSpawnPacket(s, id, b) {
  const info = boatInfoByIndex(b.typeIndex) || BY_NAME.get('oak_boat');
  const b263 = boatEntity263(info);
  const metadata = spawnMeta263(info.entityName, boatMetaValues263(b, info), b);
  return {
    name: 'spawn_entity', entityId: id, type: 1,
    x: b.x, y: b.y, z: b.z, pitch: 0, yaw: b.yaw || 0,
    objectData: info.index, velocity: { x: 0, y: 0, z: 0 },
    boatType: info.wood, chest: !!info.chest,
    name263: 'minecraft:' + info.entityName, entity263: b263,
    metadata,
  };
}

function cellId(s, x, y, z) {
  return (s.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)) >> 4) & 0xfff;
}

// Vanilla AbstractBoat breaks the lily pad it touches. The legacy cell is
// waterlily (111); a native chunk may report lily_pad directly.
function isLilyPad263(s, x, y, z, id) {
  if (id === 111 || id === 661) return true;
  if (s && typeof s.nativeBlock263At === 'function') {
    try {
      const nb = s.nativeBlock263At(x, y, z);
      const n = nb && !nb.air ? String(nb.name || '').replace(/^minecraft:/, '') : '';
      if (n === 'lily_pad') return true;
    } catch {}
  }
  return false;
}

function breakLilyPads263(s, b, W, H) {
  if (!s || typeof s.getBlock !== 'function') return 0;
  const x0 = Math.floor(b.x - W / 2), x1 = Math.floor(b.x + W / 2);
  const z0 = Math.floor(b.z - W / 2), z1 = Math.floor(b.z + W / 2);
  const ys = [];
  const y0 = Math.floor(b.y), y1 = Math.floor(b.y + H - 1e-6);
  for (let y = y0; y <= y1; y++) ys.push(y);
  if (H > 0) ys.push(Math.floor(b.y - 0.25));
  const seen = new Set();
  let broken = 0;
  for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) for (const y of [...new Set(ys)]) {
    const key = x + ',' + y + ',' + z;
    if (seen.has(key)) continue;
    seen.add(key);
    let cell = 0;
    try { cell = s.getBlock(x, y, z) | 0; } catch { cell = 0; }
    const id = (cell >> 4) & 0xfff;
    if (!isLilyPad263(s, x, y, z, id)) continue;
    let native = null;
    if (typeof s.nativeBlock263At === 'function') { try { native = s.nativeBlock263At(x, y, z); } catch {} }
    // 26.3 has only the block.lily_pad.place event; vanilla's lily-pad sound
    // type uses it for breaking too (pitch 0.8).
    if (typeof s.playSoundEvent263 === 'function') {
      try { s.playSoundEvent263('block.lily_pad.place', x + 0.5, y + 0.5, z + 0.5, 1, 0.8 + Math.random() * 0.1); } catch {}
    } else if (typeof s.blockSoundAt263 === 'function') {
      try { s.blockSoundAt263('break', x, y, z, id === 661 ? 111 : id, cell & 15); } catch {}
    }
    if (typeof s.setBlock === 'function') s.setBlock(x, y, z, 0, { noGravity: true });
    if (typeof s.dropForBlock === 'function') {
      try { s.dropForBlock(111, 0, x, y, z, null, native); } catch {}
    } else if (typeof s.spawnDrop === 'function') {
      const dropId = typeof s.itemId263ForDrop === 'function' ? s.itemId263ForDrop('lily_pad') : 111;
      if (dropId !== null && dropId !== undefined) {
        try { s.spawnDrop(x + 0.5, y + 0.5, z + 0.5, { id: dropId, count: 1, damage: 0, nbt: null }); } catch {}
      }
    }
    broken++;
  }
  return broken;
}

function isWaterId(id) { return id === 8 || id === 9 || id === 279; } // water, flowing water, bubble column

// Real 26.3 fluid height at a block cell (water source/infinite water 8/9).
function boatFluid263(s, x, y, z) {
  let cell = 0;
  try { cell = (s.getBlock(x | 0, y | 0, z | 0) | 0); } catch { cell = 0; }
  const id = (cell >> 4) & 0xfff, meta = cell & 15;
  if (id === 279) return { water: true, source: true, height: 8 / 9 };
  if (id === 8 || id === 9) {
    const source = meta === 0;
    return { water: true, source, height: source ? 8 / 9 : Math.max(0, (8 - meta) / 9) };
  }
  return { water: false, source: false, height: 0 };
}

function boatBBox263(b, W, H) {
  return [b.x - W / 2, b.y, b.z - W / 2, b.x + W / 2, b.y + H, b.z + W / 2];
}

function boatCollides263(s, b, W, H, nx, ny, nz) {
  const hw = W / 2;
  for (const sx of [-hw, hw]) for (const sz of [-hw, hw]) for (const sy of [0, H]) {
    const px = nx + sx, py = ny + sy, pz = nz + sz;
    const bid = cellId(s, px, py, pz);
    if (bid === 0 || isWaterId(bid) || bid === 10 || bid === 11) continue;
    if (typeof s.boatSolidAt === 'function') { if (s.boatSolidAt(px, py, pz)) return true; }
    else if (bid !== 0) return true;
  }
  return false;
}

// AbstractBoat.getWaterLevelAbove (26.3).
export function boatWaterLevelAbove263(s, bb, lastYd = 0) {
  const minX = Math.floor(bb[0]), maxX = Math.ceil(bb[3]);
  const minY = Math.floor(bb[4]);
  const maxY = Math.ceil(bb[4] - (Number.isFinite(lastYd) ? lastYd : 0));
  const minZ = Math.floor(bb[2]), maxZ = Math.ceil(bb[5]);
  for (let y = minY; y < maxY; y++) {
    let blockHeight = 0;
    let full = false;
    for (let x = minX; x < maxX && !full; x++) {
      for (let z = minZ; z < maxZ; z++) {
        const f = boatFluid263(s, x, y, z);
        if (f.water) blockHeight = Math.max(blockHeight, f.height);
        if (blockHeight >= 1) { full = true; break; }
      }
    }
    if (full) continue;
    if (blockHeight < 1) return y + blockHeight;
  }
  return maxY + 1;
}

// AbstractBoat.getGroundFriction: average block friction under the boat box.
function boatGroundFriction263(s, bb) {
  const box = [bb[0], bb[1] - 0.001, bb[2], bb[3], bb[1], bb[5]];
  const x0 = Math.floor(box[0]) - 1, x1 = Math.ceil(box[3]) + 1;
  const y0 = Math.floor(box[1]) - 1, y1 = Math.ceil(box[4]) + 1;
  const z0 = Math.floor(box[2]) - 1, z1 = Math.ceil(box[5]) + 1;
  let friction = 0, count = 0;
  for (let x = x0; x < x1; x++) for (let z = z0; z < z1; z++) {
    const edges = (x !== x0 && x !== x1 - 1 ? 0 : 1) + (z !== z0 && z !== z1 - 1 ? 0 : 1);
    if (edges === 2) continue;
    for (let y = y0; y < y1; y++) {
      if (edges > 0 && y !== y0 && y !== y1 - 1) continue;
      let cell = 0;
      try { cell = s.getBlock(x, y, z) | 0; } catch { cell = 0; }
      const bid = (cell >> 4) & 0xfff;
      if (!bid || isWaterId(bid) || bid === 10 || bid === 11) continue;
      let solid = false;
      if (typeof s.boatSolidAt === 'function') solid = !!s.boatSolidAt(x, y, z);
      else solid = true;
      if (!solid) continue;
      let f = 0.6;
      try {
        if (typeof s.blockDef === 'function') {
          const d = s.blockDef(bid);
          if (d && Number.isFinite(d.friction)) f = d.friction;
        }
      } catch {}
      friction += f; count++;
    }
  }
  return count ? friction / count : 0;
}

function boatCheckInWater263(s, bb) {
  const minX = Math.floor(bb[0]), maxX = Math.ceil(bb[3]);
  const minY = Math.floor(bb[1]), maxY = Math.ceil(bb[1] + 0.001);
  const minZ = Math.floor(bb[2]), maxZ = Math.ceil(bb[5]);
  let inWater = false, waterLevel = -Number.MAX_VALUE;
  for (let x = minX; x < maxX; x++) for (let y = minY; y < maxY; y++) for (let z = minZ; z < maxZ; z++) {
    const f = boatFluid263(s, x, y, z);
    if (!f.water) continue;
    const height = y + f.height;
    if (height > waterLevel) waterLevel = height;
    if (bb[1] < height) inWater = true;
  }
  return { inWater, waterLevel };
}

function boatUnderwater263(s, bb) {
  const maxY = bb[4] + 0.001;
  const x0 = Math.floor(bb[0]), x1 = Math.ceil(bb[3]);
  const y0 = Math.floor(bb[4]), y1 = Math.ceil(maxY);
  const z0 = Math.floor(bb[2]), z1 = Math.ceil(bb[5]);
  let underWater = false;
  for (let x = x0; x < x1; x++) for (let y = y0; y < y1; y++) for (let z = z0; z < z1; z++) {
    const f = boatFluid263(s, x, y, z);
    if (!f.water) continue;
    if (maxY < y + f.height) {
      if (!f.source) return 'UNDER_FLOWING_WATER';
      underWater = true;
    }
  }
  return underWater ? 'UNDER_WATER' : null;
}

// AbstractBoat.getStatus (26.3).
export function boatStatus263(s, b, info) {
  const W = (info && info.entityWidth) || DEFAULTS.width;
  const H = (info && info.entityHeight) || DEFAULTS.height;
  const bb = boatBBox263(b, W, H);
  const underwater = boatUnderwater263(s, bb);
  if (underwater) return { status: underwater, waterLevel: bb[4], landFriction: 0 };
  const inWater = boatCheckInWater263(s, bb);
  if (inWater.inWater) return { status: 'IN_WATER', waterLevel: inWater.waterLevel, landFriction: 0 };
  const friction = boatGroundFriction263(s, bb);
  if (friction > 0) return { status: 'ON_LAND', waterLevel: 0, landFriction: friction };
  return { status: 'IN_AIR', waterLevel: 0, landFriction: 0 };
}

export function placeBoat263(s, tx, ty, tz, stack) {
  const tid = cellId(s, tx, ty, tz);
  const below = cellId(s, tx, ty - 1, tz);
  let waterY = -1;
  if (isWaterId(tid)) waterY = ty;
  else if (isWaterId(below)) waterY = ty - 1;
  else return false;
  const held = stack !== undefined ? stack : (s.sinv && s.sinv.main ? s.sinv.main[s.game.heldSlot] : null);
  const info = boatInfoForStack(held);
  if (!info) return !s.isCreative();
  if (!s.isCreative() && !held) return true;
  const id = s.nextEid++;
  const b = {
    id, eid: id, x: tx + 0.5, y: waterY + 1, z: tz + 0.5, yaw: s.pos ? (s.pos.yaw || 0) : 0,
    vx: 0, vy: 0, vz: 0, speed: 0.07, age: 0, dmg: 0,
    hurtTime: 0, hurtDir: 1, paddleLeft: false, paddleRight: false, bubbleTime: 0,
    typeIndex: info.index, chest: info.chest, entityName: info.entityName,
    slots: info.chest ? new Array(27).fill(null) : null,
  };
  if (!s.boats) s.boats = new Map();
  s.boats.set(id, b);
  s.send(boatSpawnPacket(s, id, b));
  // 26.3 has no boat-place event; the boat enters water with its real paddle
  // water sound at the boat position, following the new entity id.
  emitSound263(s, 'entity.boat.paddle_water', b.x, b.y, b.z, 0.6, 1, { entityId: id });
  if (!s.isCreative() && held) {
    held.count--;
    if (held.count <= 0) s.sinv.main[s.game.heldSlot] = null;
    if (typeof s.syncInventory === 'function') s.syncInventory();
  }
  if (typeof s.markDirty === 'function') s.markDirty();
  return true;
}

export function spawnBoats263(s) {
  if (!s.boats || !s.boats.size) return;
  for (const [id, b] of s.boats) {
    if (b.id === undefined) b.id = id;
    if (b.typeIndex === undefined) {
      const info = boatInfoForStack({ id: 333, damage: 0 }) || BOATS263[0];
      b.typeIndex = info.index;
      b.chest = !!info.chest;
      b.entityName = info.entityName;
      if (b.chest && !b.slots) b.slots = new Array(27).fill(null);
    }
    if (b.eid === undefined || b.eid === null) b.eid = id;
    s.send(boatSpawnPacket(s, id, b));
  }
}

export function boatBreakHit263(s, id) {
  const b = s.boats && s.boats.get(id);
  if (!b) return;
  let atk = 1;
  try {
    const held = s.sinv.main[s.game.heldSlot];
    atk = !held ? 1 : ({ 268: 4, 272: 5, 267: 6, 276: 7, 283: 4, 275: 5, 271: 1 }[held.id] || 1);
  } catch {}
  b.dmg = (Number.isFinite(b.dmg) ? b.dmg : 0) + Math.max(1, Math.round(atk * 10));
  b.hurtTime = 10;
  b.hurtDir = 1;
  const info = boatInfoByIndex(b.typeIndex) || BOATS263[0];
  sendMetaDiff263(s, b, info.entityName, boatMetaValues263(b, info));
  // No dedicated boat hurt event in 26.3: use the real water paddle cue.
  emitSound263(s, 'entity.boat.paddle_water', b.x, b.y + 0.25, b.z, 0.4, 1.1, { entityId: id });
  if (b.dmg > 40) boatBreak263(s, id, false, s.isCreative());
}

export function boatBreak263(s, id, crash, noDrop = false) {
  const b = s.boats && s.boats.get(id);
  if (!b) return;
  const info = boatInfoByIndex(b.typeIndex) || BOATS263[0];
  const wasRiding = s.ridingBoat === id;
  // Break/crash cue: 26.3 only has the boat paddle water/land events. Use the
  // land paddle for a crash and the water paddle for a normal break; no
  // entity id because the boat is removed in the same tick.
  emitSound263(s, crash ? 'entity.boat.paddle_land' : 'entity.boat.paddle_water', b.x, b.y + 0.25, b.z, 0.8, crash ? 0.8 : 1);
  s.boats.delete(id);
  s.send({ name: 'entity_destroy', entityIds: [id] });
  const dropsAllowed = !noDrop && s.rules && s.rules.doEntityDrops !== false;
  // 26.3 AbstractBoat has no fast-crash shatter: every destroyed boat (damage
  // > 40 or removed) drops its own boat/chest-boat item, never planks/sticks.
  if (dropsAllowed) {
    s.spawnDrop(b.x, b.y + 0.5, b.z, boatStack263(info, s));
  }
  if (b.slots && dropsAllowed) {
    for (const it of b.slots) if (it) s.spawnDrop(b.x, b.y + 0.5, b.z, it);
  }
  if (wasRiding) {
    s.ridingBoat = -1;
    s.send({ name: 'attach_entity', entityId: 1, vehicleId: -1, leash: false });
    if (s.pos) { s.pos.x = b.x; s.pos.y = b.y + 1; s.pos.z = b.z; }
    if (s.game && typeof s.game.handlePacket === 'function' && s.pos) {
      s.game.handlePacket({ name: 'position', x: s.pos.x, y: s.pos.y, z: s.pos.z, yaw: s.pos.yaw, pitch: s.pos.pitch, flags: 0 });
    }
    if (typeof s.markDirty === 'function') s.markDirty();
  }
}

// Real 26.3 AbstractBoat tick / floatBoat / controlBoat / bubble columns /
// paddle phase sounds. The server owns the authoritative motion; the rider
// input comes from s.boatInput (fwd/side).
export function boatsTick263(s) {
  if (!s.boats || !s.boats.size) return;
  for (const [id, b] of [...s.boats]) {
    b.age = (b.age || 0) + 1;
    if (b.dmg > 0) b.dmg = Math.max(0, b.dmg - 1);
    if ((b.hurtTime | 0) > 0) b.hurtTime = (b.hurtTime | 0) - 1;
    const info = boatInfoByIndex(b.typeIndex) || BOATS263[0];
    const W = info.entityWidth || DEFAULTS.width;
    const H = info.entityHeight || DEFAULTS.height;
    const riding = id === s.ridingBoat;
    if (!Number.isFinite(b.vx)) b.vx = 0;
    if (!Number.isFinite(b.vy)) b.vy = 0;
    if (!Number.isFinite(b.vz)) b.vz = 0;
    if (!Number.isFinite(b.yaw)) b.yaw = 0;
    if (!Array.isArray(b.paddlePositions)) b.paddlePositions = [0, 0];
    if (!Number.isFinite(b.deltaRotation)) b.deltaRotation = 0;
    if (!Number.isFinite(b.landFriction)) b.landFriction = 0;
    if (!Number.isFinite(b.lastYd)) b.lastYd = 0;

    // AbstractBoat.tick: oldStatus/status computed at the start of the tick.
    const oldStatus = b.boatStatus || 'IN_WATER';
    if (oldStatus === 'UNDER_WATER' || oldStatus === 'UNDER_FLOWING_WATER') {
      b.outOfControlTicks = (b.outOfControlTicks || 0) + 1;
      if (riding && b.outOfControlTicks >= 60) dismountBoat263(s);
    } else b.outOfControlTicks = 0;
    breakLilyPads263(s, b, W, H);
    let st = boatStatus263(s, b, info);
    b.boatStatus = st.status;
    b.waterLevel = st.waterLevel;
    if (st.landFriction > 0) b.landFriction = st.landFriction;

    // BubbleColumnBlock.entityInside -> AbstractBoat.onAboveBubbleColumn.
    let bubbleCell = 0;
    for (const yy of [Math.floor(b.y), Math.floor(b.y - 0.01), Math.floor(b.y + 0.1)]) {
      const cell = s.getBlock(Math.floor(b.x), yy, Math.floor(b.z)) | 0;
      if (((cell >> 4) & 0xfff) === 279) { bubbleCell = cell; break; }
    }
    b.isAboveBubbleColumn = bubbleCell !== 0;
    if (bubbleCell !== 0) {
      b.bubbleColumnDirectionIsDown = (bubbleCell & 1) !== 0;
      if ((b.bubbleTime | 0) === 0) b.bubbleTime = 60;
    }
    // AbstractBoat.tickBubbleColumn (server branch).
    if (!b.isAboveBubbleColumn) b.bubbleTime = 0;
    if ((b.bubbleTime | 0) > 0) {
      const oldBubble = b.bubbleTime | 0;
      b.bubbleTime = oldBubble - 1;
      const diff = 60 - (b.bubbleTime | 0) - 1;
      if (diff > 0 && (b.bubbleTime | 0) === 0) {
        b.bubbleTime = 0;
        if (b.bubbleColumnDirectionIsDown) {
          if (riding) dismountBoat263(s);
          b.vy -= 0.7;
        } else {
          b.vy = 0.6;
        }
        b.bubbleColumnDirectionIsDown = false;
      }
      b.isAboveBubbleColumn = false;
    }

    // AbstractBoat.floatBoat.
    let vspeed = -0.04;
    let buoyancy = 0;
    let invFriction = 0.05;
    if (oldStatus === 'IN_AIR' && st.status !== 'IN_AIR' && st.status !== 'ON_LAND') {
      b.waterLevel = b.y + H;
      const bbTop = boatBBox263(b, W, H);
      const targetY = boatWaterLevelAbove263(s, bbTop, b.lastYd) - H + 0.101;
      if (!boatCollides263(s, b, W, H, b.x, targetY, b.z)) {
        b.y = targetY;
        b.vx *= 1; b.vy = 0; b.vz *= 1;
        b.lastYd = 0;
      }
      b.boatStatus = 'IN_WATER';
      st = { ...st, status: 'IN_WATER' };
    } else {
      if (st.status === 'IN_WATER') {
        buoyancy = (b.waterLevel - b.y) / H;
        invFriction = 0.9;
      } else if (st.status === 'UNDER_FLOWING_WATER') {
        vspeed = -7.0e-4; invFriction = 0.9;
      } else if (st.status === 'UNDER_WATER') {
        buoyancy = 0.01; invFriction = 0.45;
      } else if (st.status === 'IN_AIR') {
        invFriction = 0.9;
      } else if (st.status === 'ON_LAND') {
        invFriction = b.landFriction;
        if (riding) b.landFriction /= 2;
      }
      b.vx *= invFriction;
      b.vy = b.vy + vspeed;
      b.vz *= invFriction;
      b.deltaRotation *= invFriction;
      if (buoyancy > 0) {
        b.vy = (b.vy + buoyancy * (0.04 / 0.65)) * 0.75;
      }
    }

    // AbstractBoat.controlBoat (only with the rider controlling the boat).
    const inp = s.boatInput || { fwd: 0, side: 0 };
    if (riding) {
      const inputUp = (inp.fwd | 0) > 0;
      const inputDown = (inp.fwd | 0) < 0;
      const inputLeft = (inp.side | 0) > 0;
      const inputRight = (inp.side | 0) < 0;
      let acceleration = 0;
      if (inputLeft) b.deltaRotation -= 1;
      if (inputRight) b.deltaRotation += 1;
      if (inputRight !== inputLeft && !inputUp && !inputDown) acceleration += 0.005;
      b.yaw += b.deltaRotation;
      if (inputUp) acceleration += 0.04;
      if (inputDown) acceleration -= 0.005;
      const yawRad = b.yaw * Math.PI / 180;
      b.vx += -Math.sin(yawRad) * acceleration;
      b.vz += Math.cos(yawRad) * acceleration;
      b.paddleLeft = (inputRight && !inputLeft) || inputUp;
      b.paddleRight = (inputLeft && !inputRight) || inputUp;
    } else {
      b.paddleLeft = false;
      b.paddleRight = false;
    }
    const d3 = Math.hypot(b.vx, b.vz);
    if (b.speed === undefined) b.speed = 0.07;
    if (d3 > b.speed && b.speed < 0.35) b.speed = Math.min(0.35, b.speed + (0.35 - b.speed) / 35);
    else b.speed = Math.max(0.07, b.speed - (b.speed - 0.07) / 35);

    // Axis-separated collision with the real 26.3 boat box (1.375 x 0.5625).
    // 26.3 boats stop on collision; they do not shatter on impact (only
    // damage > 40 destroys the entity with VehicleEntity.destroy).
    let collH = false;
    const ox = b.x, oy = b.y, oz = b.z;
    if (!boatCollides263(s, b, W, H, ox + b.vx, oy, oz)) b.x = ox + b.vx; else { b.vx = 0; collH = true; }
    if (!boatCollides263(s, b, W, H, b.x, oy + b.vy, oz)) b.y = oy + b.vy; else b.vy = 0;
    if (!boatCollides263(s, b, W, H, b.x, b.y, oz + b.vz)) b.z = oz + b.vz; else { b.vz = 0; collH = true; }
    // Face the travel direction after moving (OldMinecart/AbstractBoat update).
    const mdx = ox - b.x, mdz = oz - b.z;
    if (mdx * mdx + mdz * mdz > 0.001 && !riding) {
      const want = Math.atan2(mdz, mdx) * 180 / Math.PI;
      let d = want - b.yaw; d = ((d + 540) % 360) - 180;
      b.yaw = (((b.yaw + Math.max(-20, Math.min(20, d))) + 540) % 360) - 180;
    }
    b.lastYd = oy - b.y;
    breakLilyPads263(s, b, W, H);

    // Paddle animation positions and real paddle sound phase (PI/8 per tick,
    // crossing PI/4 plays entity.boat.paddle_water/paddle_land at 1.0/0.8+0.4r).
    const PADDLE = Math.PI / 8;
    const PADDLE_SOUND = Math.PI / 4;
    for (let side = 0; side <= 1; side++) {
      const paddling = side === 0 ? !!b.paddleLeft : !!b.paddleRight;
      if (paddling) {
        const oldPos = b.paddlePositions[side] || 0;
        const oldMod = ((oldPos % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        const newMod = ((oldPos + PADDLE) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
        if (oldMod <= PADDLE_SOUND && newMod >= PADDLE_SOUND) {
          let sound = null;
          if (b.boatStatus === 'IN_WATER' || b.boatStatus === 'UNDER_WATER' || b.boatStatus === 'UNDER_FLOWING_WATER') sound = 'entity.boat.paddle_water';
          else if (b.boatStatus === 'ON_LAND') sound = 'entity.boat.paddle_land';
          if (sound && !b.silent) {
            const yawRad = b.yaw * Math.PI / 180;
            const vx = -Math.sin(yawRad), vz = Math.cos(yawRad);
            const dx = side === 1 ? -vz : vz;
            const dz = side === 1 ? vx : -vx;
            emitSound263(s, sound, b.x + dx, b.y, b.z + dz, 1.0, 0.8 + 0.4 * Math.random(), { entityId: id });
          }
        }
        b.paddlePositions[side] = oldPos + PADDLE;
      } else {
        b.paddlePositions[side] = 0;
      }
    }

    // Rider position: boat mounted offset -0.3 + player -0.35, 0.4 forward.
    if (riding && s.pos) {
      const ra = b.yaw * Math.PI / 180;
      s.pos.x = b.x + Math.cos(ra) * 0.4;
      s.pos.y = b.y - 0.65;
      s.pos.z = b.z + Math.sin(ra) * 0.4;
    }
    try {
      const bd = Math.hypot(b.x - ox, b.z - oz);
      if (riding && bd > 0.0005 && typeof s.stat === 'function') s.stat('stat.boatOneCm', Math.round(bd * 100));
    } catch {}
    if ((s.tickN + id) % 20 === 0) s.send({ name: 'entity_teleport', entityId: id, x: b.x, y: b.y, z: b.z, yaw: b.yaw, pitch: 0, onGround: false });
    sendMetaDiff263(s, b, info.entityName, boatMetaValues263(b, info));
  }
}

export function tryBoardBoat263(s, id) {
  const b = s.boats && s.boats.get(id);
  if (!b || s.ridingBoat >= 0 || s.gameMode === 3 || s.health <= 0) return;
  if (Math.hypot(b.x - s.pos.x, b.y - s.pos.y, b.z - s.pos.z) > 6) return;
  s.ridingBoat = id;
  s.boatInput = { fwd: 0, side: 0 };
  s.send({ name: 'attach_entity', entityId: 1, vehicleId: id, leash: false });
}

export function dismountBoat263(s) {
  const id = s.ridingBoat;
  if (id < 0) return;
  const b = s.boats && s.boats.get(id);
  s.ridingBoat = -1;
  s.boatInput = { fwd: 0, side: 0 };
  s.send({ name: 'attach_entity', entityId: 1, vehicleId: -1, leash: false });
  if (b) {
    const by = Math.floor(b.y);
    let placed = false;
    for (const [ox, oz] of [[1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]]) {
      const px = b.x + ox, pz = b.z + oz;
      const bx = Math.floor(px), bz = Math.floor(pz);
      const a1 = cellId(s, bx, by + 1, bz), a2 = cellId(s, bx, by + 2, bz);
      if (a1 === 0 && a2 === 0) { s.pos.x = px; s.pos.y = by + 1; s.pos.z = pz; placed = true; break; }
    }
    if (!placed) { s.pos.x = b.x; s.pos.y = b.y + 1; s.pos.z = b.z; }
    if (s.game && typeof s.game.handlePacket === 'function') {
      s.game.handlePacket({ name: 'position', x: s.pos.x, y: s.pos.y, z: s.pos.z, yaw: s.pos.yaw, pitch: s.pos.pitch, flags: 0 });
    }
    if (typeof s.markDirty === 'function') s.markDirty();
  }
}

export function boatUse263(s, id, held, sneaking) {
  const b = s.boats && s.boats.get(id);
  if (!b) return false;
  // 26.3 AbstractChestBoat.interact: sneak-use opens the chest; normal use rides.
  if (b.chest && sneaking) { openBoatChest263(s, id); return true; }
  tryBoardBoat263(s, id);
  return true;
}

export function openBoatChest263(s, id) {
  const b = s.boats && s.boats.get(id);
  if (!b || !b.chest) return false;
  if (!b.slots) b.slots = new Array(27).fill(null);
  if (s.openWin && typeof s.onCloseWindow === 'function') {
    try { s.onCloseWindow({ windowId: s.openWin.id }); } catch {}
  }
  const idW = 19;
  const win = new ContainerWindow(s.sinv.game, idW, 'minecraft:chest', 'Boat with Chest', 27, 0);
  win.container = b.slots.slice();
  s.openWin = {
    win, id: idW, chestKey: null, furnaceKey: null, hopperKey: null, dispKey: null,
    brewKey: null, beaconKey: null, anvilKey: null, enchantKey: null, cartKey: null, boatKey: id,
  };
  const title = JSON.stringify({ text: 'Boat with Chest' });
  s.send({ name: 'open_window', windowId: idW, inventoryType: 'minecraft:chest', windowTitle: title, slotCount: 27 });
  const items = [];
  for (let i = 0; i < win.slots.length; i++) items.push(win.get(i));
  s.send({ name: 'window_items', windowId: idW, items });
  // 26.3 has no separate chest-boat open event; use the real chest open event
  // at the boat position, following the chest-boat entity.
  emitSound263(s, 'block.chest.open', b.x, b.y, b.z, 0.5, 0.9 + Math.random() * 0.1, { entityId: id });
  return true;
}

export function syncBoatWindows263(s, id) {
  if (!s.openWin || s.openWin.boatKey !== id) return;
  const b = s.boats && s.boats.get(id);
  if (!b || !b.slots) return;
  s.openWin.win.container = b.slots.slice();
  const items = [];
  for (let i = 0; i < s.openWin.win.slots.length; i++) items.push(s.openWin.win.get(i));
  s.send({ name: 'window_items', windowId: s.openWin.id, items });
}

// ---- save persistence ------------------------------------------------------
export function packBoats263(s) {
  if (!s.boats) return [];
  return [...s.boats.entries()].map(([id, b]) => ({
    id, x: b.x, y: b.y, z: b.z, yaw: b.yaw || 0, vx: b.vx || 0, vy: b.vy || 0, vz: b.vz || 0,
    speed: b.speed || 0.07, age: b.age || 0, dmg: b.dmg || 0,
    typeIndex: b.typeIndex === undefined ? 0 : b.typeIndex, chest: !!b.chest,
    entityName: b.entityName || (boatInfoByIndex(b.typeIndex) || BOATS263[0]).entityName,
    slots: b.slots ? b.slots.map((it) => (it ? { ...it } : null)) : null,
  }));
}

export function loadBoats263(s, arr) {
  const out = new Map();
  for (const b of arr || []) {
    if (!b || !Number.isFinite(b.x)) continue;
    const id = b.id | 0;
    out.set(id, {
      id, eid: id, x: b.x, y: b.y, z: b.z, yaw: b.yaw || 0,
      vx: 0, vy: 0, vz: 0, speed: b.speed || 0.07, age: b.age || 0, dmg: b.dmg || 0,
      hurtTime: 0, hurtDir: 1, paddleLeft: false, paddleRight: false, bubbleTime: 0,
      typeIndex: b.typeIndex === undefined ? 0 : (b.typeIndex | 0),
      chest: !!b.chest,
      entityName: b.entityName || (boatInfoByIndex(b.typeIndex) || BOATS263[0]).entityName,
      slots: b.slots ? b.slots.map((it) => (it ? { ...it } : null)) : (b.chest ? new Array(27).fill(null) : null),
    });
  }
  s.boats = out;
  return out;
}

// Vanilla-style save entity tag for the world file (exported for chunkExtras).
export function boatSaveNbt263(b, itemNameForId) {
  const info = boatInfoByIndex(b && b.typeIndex) || BOATS263[0];
  const nbt = { id: 'minecraft:' + info.entityName };
  if (info.chest && b && b.slots) {
    nbt.Items = b.slots
      .map((it, i) => (it ? { Slot: i, id: itemNameForId ? itemNameForId(it.id) : null, Count: it.count | 0 } : null))
      .filter(Boolean);
  }
  return nbt;
}

export const BOAT_COUNTS263 = Object.freeze({ entityTypes: 22, items: 22, woodTypes: 11 });

const api = {
  BOAT_WOODS263, BOATS263, BOAT_COUNTS263, boatInfoByName, boatInfoByIndex,
  boatInfoForStack, boatEntity263, boatStack263, boatSpawnPacket, boatMetaValues263,
  placeBoat263, spawnBoats263, boatBreakHit263, boatBreak263, boatsTick263,
  boatStatus263, boatWaterLevelAbove263,
  tryBoardBoat263, dismountBoat263, boatUse263, openBoatChest263,
  syncBoatWindows263, packBoats263, loadBoats263, boatSaveNbt263,
};
export default api;
