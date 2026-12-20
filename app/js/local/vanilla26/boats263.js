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

function isWaterId(id) { return id === 8 || id === 9 || id === 279; } // water, flowing water, bubble column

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
  if (crash) {
    if (dropsAllowed) {
      const planksId = s.itemId263ForDrop ? s.itemId263ForDrop(info.planks) : s.itemId263ForDrop && s.itemId263ForDrop('oak_planks');
      const stickId = s.itemId263ForDrop ? s.itemId263ForDrop('stick') : null;
      if (planksId !== null && planksId !== undefined) s.spawnDrop(b.x, b.y + 0.5, b.z, { id: planksId, count: 3, damage: 0, nbt: null });
      if (stickId !== null && stickId !== undefined) s.spawnDrop(b.x, b.y + 0.5, b.z, { id: stickId, count: 2, damage: 0, nbt: null });
    }
  } else if (dropsAllowed) {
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

export function boatsTick263(s) {
  if (!s.boats || !s.boats.size) return;
  for (const [id, b] of [...s.boats]) {
    b.age = (b.age || 0) + 1;
    if (b.dmg > 0) b.dmg = Math.max(0, b.dmg - 1);
    if ((b.hurtTime | 0) > 0) b.hurtTime = (b.hurtTime | 0) - 1;
    const info = boatInfoByIndex(b.typeIndex) || BOATS263[0];
    if (id !== s.ridingBoat) {
      if ((b.bubbleTime | 0) > 0) b.bubbleTime = (b.bubbleTime | 0) - 1;
      if (b.paddleLeft || b.paddleRight) { b.paddleLeft = false; b.paddleRight = false; }
      sendMetaDiff263(s, b, info.entityName, boatMetaValues263(b, info));
      continue;
    }
    const W = info.entityWidth || DEFAULTS.width;
    const H = info.entityHeight || DEFAULTS.height;
    const F = Math.fround;
    const inp = s.boatInput || { fwd: 0, side: 0 };
    // Water fraction in five slices, using the real 26.3 boat box height.
    let d0 = 0;
    for (let i = 0; i < 5; i++) {
      const yy = b.y + H * i / 5 - 0.125;
      const wid = cellId(s, b.x, yy + 0.1, b.z);
      if (isWaterId(wid)) d0 += 0.2;
    }
    if (d0 < 1) b.vy = F(F(b.vy) + F(0.04 * (d0 * 2 - 1)));
    else { if (b.vy < 0) b.vy = F(b.vy / 2); b.vy = F(F(b.vy) + F(0.007)); }
    // Bubble columns push boats up or down (vanilla); DATA_ID_BUBBLE_TIME is
    // set to 60 while above a bubble column and counts down afterwards.
    {
      const cell = s.getBlock(Math.floor(b.x), Math.floor(b.y + 0.1), Math.floor(b.z));
      if (((cell >> 4) & 0xfff) === 279) {
        if (cell & 1) b.vy = F(Math.max(-0.5, F(b.vy) - 0.1));
        else b.vy = F(Math.min(0.7, F(b.vy) + 0.15));
        if (!((b.bubbleTime | 0) > 0)) b.bubbleTime = 60;
      } else if ((b.bubbleTime | 0) > 0) {
        b.bubbleTime = (b.bubbleTime | 0) - 1;
      }
    }
    // AbstractBoat.controlBoat paddle formula.
    {
      const inputUp = (inp.fwd | 0) > 0;
      const inputLeft = (inp.side | 0) > 0;
      const inputRight = (inp.side | 0) < 0;
      b.paddleLeft = (inputRight && !inputLeft) || inputUp;
      b.paddleRight = (inputLeft && !inputRight) || inputUp;
      // Paddle sound on input while moving, at most once every 12 ticks (the
      // real 26.3 water/land paddle events); follows the boat entity id.
      if (((inp.fwd | 0) !== 0 || (inp.side | 0) !== 0) && (b.paddleLeft || b.paddleRight)) {
        const now = s.tickN | 0;
        const last = b._paddleSndT === undefined ? -999 : (b._paddleSndT | 0);
        if (now - last >= 12) {
          b._paddleSndT = now;
          emitSound263(s, d0 >= 0.5 ? 'entity.boat.paddle_water' : 'entity.boat.paddle_land',
            b.x, b.y + 0.25, b.z, 0.6, 0.8 + Math.random() * 0.4, { entityId: id });
        }
      }
    }
    const f = F((s.pos ? s.pos.yaw : 0) + F(-inp.side * 90));
    const a = F(F(f * F(Math.PI)) / 180);
    const d3 = Math.sqrt(b.vx * b.vx + b.vz * b.vz);
    b.vx = F(F(b.vx) + F(F(F(-Math.sin(a)) * b.speed) * inp.fwd * 0.05));
    b.vz = F(F(b.vz) + F(F(Math.cos(a) * b.speed) * inp.fwd * 0.05));
    let d4 = Math.sqrt(b.vx * b.vx + b.vz * b.vz);
    if (d4 > 0.35) { const k = 0.35 / d4; b.vx = F(b.vx * k); b.vz = F(b.vz * k); d4 = 0.35; }
    if (d4 > d3 && b.speed < 0.35) b.speed = Math.min(0.35, b.speed + (0.35 - b.speed) / 35);
    else b.speed = Math.max(0.07, b.speed - (b.speed - 0.07) / 35);
    // Axis-separated collision with the real 26.3 boat box (1.375 x 0.5625).
    let collH = false;
    const hw = W / 2;
    const hit = (nx, ny, nz) => {
      for (const sx of [-hw, hw]) for (const sz of [-hw, hw]) for (const sy of [0, H]) {
        const bid = cellId(s, nx + sx, ny + sy, nz + sz);
        if (bid === 0 || isWaterId(bid) || bid === 10 || bid === 11) continue;
        if (typeof s.boatSolidAt === 'function') { if (s.boatSolidAt(nx + sx, ny + sy, nz + sz)) return true; }
        else if (bid !== 0) return true;
      }
      return false;
    };
    const ox = b.x, oy = b.y, oz = b.z;
    if (!hit(ox + b.vx, oy, oz)) b.x = ox + b.vx; else collH = true;
    if (!hit(b.x, oy + b.vy, oz)) b.y = oy + b.vy; else b.vy = 0;
    if (!hit(b.x, b.y, oz + b.vz)) b.z = oz + b.vz; else collH = true;
    if (collH && d3 > 0.2975) { boatBreak263(s, id, true); continue; } // fast crash shatters
    if (!collH) { b.vx = F(b.vx * 0.99); b.vy = F(b.vy * 0.95); b.vz = F(b.vz * 0.99); }
    // Face the travel direction, at most 20 degrees a tick.
    const mdx = ox - b.x, mdz = oz - b.z;
    if (mdx * mdx + mdz * mdz > 0.001) {
      const want = Math.atan2(mdz, mdx) * 180 / Math.PI;
      let d = want - b.yaw; d = ((d + 540) % 360) - 180;
      b.yaw = (((b.yaw + Math.max(-20, Math.min(20, d))) + 540) % 360) - 180;
      if (b.yaw < -180) b.yaw += 360;
    }
    // Rider position: boat mounted offset -0.3 + player -0.35, 0.4 forward.
    const ra = b.yaw * Math.PI / 180;
    if (s.pos) {
      s.pos.x = b.x + Math.cos(ra) * 0.4;
      s.pos.y = b.y - 0.65;
      s.pos.z = b.z + Math.sin(ra) * 0.4;
    }
    try {
      const bd = Math.hypot(b.x - ox, b.z - oz);
      if (bd > 0.0005 && typeof s.stat === 'function') s.stat('stat.boatOneCm', Math.round(bd * 100));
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
  tryBoardBoat263, dismountBoat263, boatUse263, openBoatChest263,
  syncBoatWindows263, packBoats263, loadBoats263, boatSaveNbt263,
};
export default api;
