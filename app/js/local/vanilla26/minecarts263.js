// minecarts263.js — real 26.3 minecarts for the live server.
//
// Seven 26.3 EntityTypes: minecart (86), chest_minecart (25), furnace_minecart
// (57), tnt_minecart (137), spawner_minecart (125), hopper_minecart (66) and
// command_block_minecart (29). All are 0.98 x 0.7 in the 26.3 entity registry.
// The live server keeps legacy wire type 10 plus the legacy cart type 0..6 so
// the old client still renders carts; every spawn packet also carries the real
// 26.3 name (`name263`) and registry entry (`entity263`).
//
// Every function takes the LocalServer (`s`) as its first argument. Buffy wires
// these exports into the old LocalServer minecart methods (see the report).
//
// Real 26.3 rules used here:
//   * breaking a cart drops its own item (since 1.19; not minecart + block):
//     minecart, chest_minecart (+ contents), furnace_minecart, tnt_minecart,
//     hopper_minecart (+ contents); spawner and command-block carts drop one
//     plain minecart item;
//   * an exploded TNT cart drops nothing;
//   * furnace cart fuel takes the 26.3 item tag furnace_minecart_fuel
//     (coal + charcoal) and adds 3,600 ticks per item, capped at 32,000;
//   * spawner cart defaults: pig, delay 200..800, spawn count 4, range 4,
//     required player range 16, max nearby entities 6;
//   * TNT cart fuse is 80 ticks; explosion power 4 unless NBT explosion_power
//     is set.
import { getEntity263ByName } from '../../world/entities263.js';
import { ContainerWindow, isIds263Ready, itemName263, describeState263, isSolidRender263, staticCollisionBoxes } from '../../modules/shared.js';
import { hasTag263, tag263 } from './tags263.js';
import { baseEntityValues263, spawnMeta263, sendMetaDiff263 } from './other-meta263.js';
import { playSound263 } from './sounds263.js';

const LEGACY_RAIL = 66;
const LEGACY_RAIL_POWER = 27;
const LEGACY_RAIL_DETECT = 28;
const LEGACY_RAIL_ACTIV = 157;
const LEGACY_COAL = 263;
const LEGACY_CHARCOAL = 6044;

const bare = (n) => String(n || '').replace(/^minecraft:/, '');
const cellId = (cell) => ((cell | 0) >> 4) & 0xfff;
const cellMeta = (cell) => (cell | 0) & 15;
const isCreative = (s) => !!(s && typeof s.isCreative === 'function' && s.isCreative());

function entityInfo(name, fallbackId, width, height) {
  let reg = null;
  try { reg = getEntity263ByName(name); } catch { reg = null; }
  return Object.freeze({
    name,
    fullName: 'minecraft:' + name,
    id: reg ? reg.id : fallbackId,
    width: reg ? reg.width : width,
    height: reg ? reg.height : height,
  });
}

// Legacy cart type index -> real 26.3 data. `rowId` is the live items.json row
// (the legacy item id for the six obtainable carts; 0 when no item exists).
const DEFS = [
  { type: 0, kind: 'minecart', entity: ['minecart', 86], itemName: 'minecart', item263Id: 966, legacyItem: 328, rowId: 328, slots: 0 },
  { type: 1, kind: 'chest_minecart', entity: ['chest_minecart', 25], itemName: 'chest_minecart', item263Id: 967, legacyItem: 342, rowId: 342, slots: 27 },
  { type: 2, kind: 'furnace_minecart', entity: ['furnace_minecart', 57], itemName: 'furnace_minecart', item263Id: 968, legacyItem: 343, rowId: 343, slots: 0 },
  { type: 3, kind: 'tnt_minecart', entity: ['tnt_minecart', 137], itemName: 'tnt_minecart', item263Id: 969, legacyItem: 407, rowId: 407, slots: 0 },
  { type: 4, kind: 'spawner_minecart', entity: ['spawner_minecart', 125], itemName: null, item263Id: null, legacyItem: null, rowId: null, slots: 0 },
  { type: 5, kind: 'hopper_minecart', entity: ['hopper_minecart', 66], itemName: 'hopper_minecart', item263Id: 970, legacyItem: 408, rowId: 408, slots: 5 },
  { type: 6, kind: 'command_block_minecart', entity: ['command_block_minecart', 29], itemName: 'command_block_minecart', item263Id: 1414, legacyItem: 422, rowId: 422, slots: 0 },
];

export const CART_TYPES263 = Object.freeze(DEFS.map((d) => Object.freeze({
  type: d.type,
  kind: d.kind,
  entityName: d.entity[0],
  entity: entityInfo(d.entity[0], d.entity[1], 0.98, 0.7),
  entityId: entityInfo(d.entity[0], d.entity[1], 0.98, 0.7).id,
  width: 0.98,
  height: 0.7,
  itemName: d.itemName,
  item263Id: d.item263Id,
  legacyItem: d.legacyItem,
  rowId: d.rowId,
  slots: d.slots,
  obtainable: !!d.itemName,
})));

const BY_TYPE = new Map(CART_TYPES263.map((c) => [c.type, c]));
const BY_NAME = new Map(CART_TYPES263.map((c) => [c.kind, c]));
const BY_ITEM_NAME = new Map(CART_TYPES263.filter((c) => c.itemName).map((c) => [c.itemName, c]));
const BY_LEGACY = new Map();
const BY_ITEM263 = new Map();
for (const c of CART_TYPES263) {
  if (c.rowId !== null) BY_LEGACY.set(c.rowId, c);
  if (c.legacyItem !== null) BY_LEGACY.set(c.legacyItem, c);
  if (c.item263Id !== null) BY_ITEM263.set(c.item263Id, c);
}

// Names accepted by /summon (26.3 and a few classic spellings).
const SUMMON_NAMES = {
  minecart: 0, rideable: 0,
  chest_minecart: 1, chest: 1,
  furnace_minecart: 2, furnace: 2,
  tnt_minecart: 3, tnt: 3,
  spawner_minecart: 4, spawner: 4,
  hopper_minecart: 5, hopper: 5,
  command_block_minecart: 6, commandblock: 6, command_block: 6,
};

export function cartInfoForType(type) {
  if (type === null || type === undefined || type === '') return null;
  return BY_TYPE.get(Number(type) | 0) || null;
}

// Resolve a live item stack to a cart type. Accepts:
//   * live items.json rows (legacy ids 328/342/343/407/408/422),
//   * canonical 26.3 item names (oak-style: `chest_minecart`),
//   * `itemId263` values from mc263-items.json (966..970, 1414).
export function cartInfoForStack(stack) {
  if (!stack) return null;
  if (typeof stack === 'string') return BY_ITEM_NAME.get(bare(stack)) || null;
  const id = stack.id === undefined || stack.id === null ? null : (stack.id | 0);
  if (id !== null && BY_LEGACY.has(id)) return BY_LEGACY.get(id);
  const iid = stack.itemId263 === undefined || stack.itemId263 === null ? null : (stack.itemId263 | 0);
  if (iid !== null && BY_ITEM263.has(iid)) return BY_ITEM263.get(iid);
  const nm = bare(stack.name);
  if (nm && BY_ITEM_NAME.has(nm)) return BY_ITEM_NAME.get(nm);
  return null;
}

// Legacy helpers kept for callers that pass a numeric item id.
export function cartTypeOf263(itemOrStack) {
  const info = typeof itemOrStack === 'object' ? cartInfoForStack(itemOrStack) : cartInfoForStack({ id: itemOrStack });
  return info ? info.type : 0;
}

export function cartItemOf263(type) {
  const info = cartInfoForType(type);
  return info && info.legacyItem !== null ? info.legacyItem : 328;
}

export function cartEntity263(c) {
  const info = cartInfoForType(c && c.type) || CART_TYPES263[0];
  const e = info.entity;
  return { id: e.id, name: e.name, fullName: e.fullName, width: e.width, height: e.height, type: 'other' };
}

export function cartKindName263(c) {
  const info = cartInfoForType(c && c.type) || CART_TYPES263[0];
  return info.kind;
}

// Real 26.3 metadata values for a minecart: Entity shared fields, VehicleEntity
// hurt/damage, AbstractMinecart custom display block/offset and the furnace
// fuel flag or command-block command name/last output.
export function cartMetaValues263(c) {
  const info = cartInfoForType(c && c.type) || CART_TYPES263[0];
  const values = {
    ...baseEntityValues263({}),
    DATA_ID_HURT: c.hurtTime | 0,
    DATA_ID_HURTDIR: c.hurtDir === undefined ? 1 : (c.hurtDir | 0),
    DATA_ID_DAMAGE: c.damageFloat === undefined ? 0 : c.damageFloat,
    DATA_ID_CUSTOM_DISPLAY_BLOCK: c.displayBlockState === undefined ? null : c.displayBlockState,
    DATA_ID_DISPLAY_OFFSET: c.displayOffset === undefined ? 6 : (c.displayOffset | 0),
  };
  if (info.type === 2) values.DATA_ID_FUEL = (c.fuel | 0) > 0;
  if (info.type === 6) {
    values.DATA_ID_COMMAND_NAME = String(c.cmd || '');
    values.DATA_ID_LAST_OUTPUT = String(c.cmdOut || '');
  }
  return values;
}

/** Send changed real metadata entries for a cart (diff against the last snapshot). */
export function syncCartMeta263(s, cart) {
  if (!cart) return {};
  const info = cartInfoForType(cart.type) || CART_TYPES263[0];
  return sendMetaDiff263(s, cart, info.entityName, cartMetaValues263(cart));
}

export function cartSpawnPacket(id, c) {
  const info = cartInfoForType(c && c.type) || CART_TYPES263[0];
  const e = info.entity;
  if (c && typeof c === 'object') { c.id = id; c.eid = id; }
  const metadata = spawnMeta263(info.entityName, cartMetaValues263(c), c);
  return {
    name: 'spawn_entity', entityId: id, type: 10,
    x: c.x, y: c.y, z: c.z, pitch: c.pitch || 0, yaw: c.yaw || 0,
    objectData: info.type, velocity: { x: 0, y: 0, z: 0 },
    name263: info.entity.fullName,
    entity263: { id: e.id, name: e.name, width: e.width, height: e.height },
    cartKind: info.kind,
    metadata,
  };
}

export function makeCart263(info, x, y, z, extra = {}) {
  const type = info && typeof info === 'object' ? info.type : (info | 0);
  const def = cartInfoForType(type) || CART_TYPES263[0];
  const c = {
    x, y, z, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0,
    type: def.type, kind: def.kind,
    entityName: def.entityName, entityId: def.entityId,
    fuel: 0, push: { x: 0, y: 0, z: 0 },
    slots: def.slots ? new Array(def.slots).fill(null) : null,
    hp: 2, age: 0, railDet: null, onGround: false,
    hurtTime: 0, hurtDir: 1, damageFloat: 0,
    displayBlockState: null, displayOffset: 6,
  };
  if (def.type === 5) c.enabled = true;
  if (def.type === 6) { c.cmd = ''; c.cmdOut = ''; }
  if (def.type === 4) {
    // BaseSpawner defaults: empty SpawnData (no entity), delay 20, 200..800,
    // count 4, range 4, player range 16, max nearby 6. An unconfigured cart
    // spawns nothing until SpawnData/SpawnPotentials are set.
    c.spawnType = null;
    c.spawnDelay = 20; c.minSpawnDelay = 200; c.maxSpawnDelay = 800;
    c.spawnCount = 4; c.spawnRange = 4; c.requiredPlayerRange = 16; c.maxNearbyEntities = 6;
  }
  return Object.assign(c, extra);
}

function normalizeCart263(c) {
  if (!c || typeof c !== 'object') return c;
  const def = cartInfoForType(c.type) || CART_TYPES263[0];
  if (!Number.isFinite(c.vx)) c.vx = 0;
  if (!Number.isFinite(c.vy)) c.vy = 0;
  if (!Number.isFinite(c.vz)) c.vz = 0;
  if (!Number.isFinite(c.yaw)) c.yaw = 0;
  if (!Number.isFinite(c.pitch)) c.pitch = 0;
  c.kind = def.kind;
  c.entityName = def.entityName;
  c.entityId = def.entityId;
  if (!Number.isFinite(c.fuel)) c.fuel = 0;
  const px = c.push && Number.isFinite(c.push.x) ? c.push.x : 0;
  const pz = c.push && Number.isFinite(c.push.z) ? c.push.z : 0;
  c.push = { x: px, y: 0, z: pz };
  c.onGround = !!c.onGround;
  if (c.hp === undefined) c.hp = 2;
  if (c.age === undefined) c.age = 0;
  if (c.hurtTime === undefined) c.hurtTime = 0;
  if (c.hurtDir === undefined) c.hurtDir = 1;
  if (c.damageFloat === undefined) c.damageFloat = 0;
  if (c.displayBlockState === undefined) c.displayBlockState = null;
  if (c.displayOffset === undefined) c.displayOffset = 6;
  if (def.slots) {
    if (!Array.isArray(c.slots)) c.slots = new Array(def.slots).fill(null);
    while (c.slots.length < def.slots) c.slots.push(null);
    if (c.slots.length > def.slots) c.slots.length = def.slots;
  } else {
    c.slots = null;
  }
  if (def.type === 5) { if (c.enabled === undefined) c.enabled = true; else c.enabled = !!c.enabled; }
  if (def.type === 6) { if (c.cmd === undefined) c.cmd = ''; if (c.cmdOut === undefined) c.cmdOut = ''; }
  if (def.type === 4) {
    if (c.spawnType === undefined) c.spawnType = null;
    if (c.spawnDelay === undefined) c.spawnDelay = 20;
    if (c.minSpawnDelay === undefined) c.minSpawnDelay = 200;
    if (c.maxSpawnDelay === undefined) c.maxSpawnDelay = 800;
    if (c.spawnCount === undefined) c.spawnCount = 4;
    if (c.spawnRange === undefined) c.spawnRange = 4;
    if (c.requiredPlayerRange === undefined) c.requiredPlayerRange = 16;
    if (c.maxNearbyEntities === undefined) c.maxNearbyEntities = 6;
  }
  return c;
}

// ---- spawn / place ---------------------------------------------------------

export function spawnCarts263(s) {
  if (!s.carts) return;
  for (const [id, c0] of s.carts) {
    const c = normalizeCart263(c0);
    if (id >= (s.nextEid || 0)) s.nextEid = id + 1;
    s.send(cartSpawnPacket(id, c));
    if (c.type === 6) syncCartMeta263(s, c);
  }
}

export function spawnCmdCart263(s, x, y, z) {
  if (!s.carts) s.carts = new Map();
  const id = s.nextEid++;
  const cart = makeCart263(cartInfoForType(6), x + 0.5, y, z + 0.5);
  s.carts.set(id, cart);
  s.send(cartSpawnPacket(id, cart));
  syncCartMeta263(s, cart);
  s.markDirty();
  return cart;
}

// /summon support for every cart type (and spawner/command carts without items).
export function summonCart263(s, typeOrName, x, y, z) {
  let type = null;
  if (typeof typeOrName === 'number') type = typeOrName | 0;
  else {
    const key = bare(typeOrName).toLowerCase().replace(/^minecraft:/, '');
    if (Object.prototype.hasOwnProperty.call(SUMMON_NAMES, key)) type = SUMMON_NAMES[key];
  }
  const info = cartInfoForType(type);
  if (!info) return null;
  if (!s.carts) s.carts = new Map();
  const id = s.nextEid++;
  const cart = makeCart263(info, Math.floor(x) + 0.5, y, Math.floor(z) + 0.5);
  s.carts.set(id, cart);
  s.send(cartSpawnPacket(id, cart));
  if (cart.type === 6) syncCartMeta263(s, cart);
  s.markDirty();
  return cart;
}

function isRailAt(s, x, y, z) {
  if (typeof s.isRailAt === 'function') return !!s.isRailAt(x, y, z);
  const id = cellId(s.getBlock(x, y, z));
  return id === LEGACY_RAIL || id === LEGACY_RAIL_POWER || id === LEGACY_RAIL_DETECT || id === LEGACY_RAIL_ACTIV;
}

function isWaterCell263(s, x, y, z) {
  let cell = 0;
  try { cell = s.getBlock(x, y, z) | 0; } catch { cell = 0; }
  const id = cellId(cell);
  if (id === 8 || id === 9 || id === 279) return true;
  try {
    if (typeof s.blockName263At === 'function') {
      const n = String(s.blockName263At(x, y, z) || '').replace(/^minecraft:/, '');
      return n === 'water' || n === 'bubble_column';
    }
  } catch {}
  return false;
}

export function placeCart263(s, tx, ty, tz, itemOrStack) {
  // Vanilla ItemMinecart: place onto a rail cell (or the rail below the cell).
  const held = s.sinv && s.sinv.main && s.game ? s.sinv.main[s.game.heldSlot] : null;
  let info = null;
  if (itemOrStack && typeof itemOrStack === 'object') info = cartInfoForStack(itemOrStack);
  else if (itemOrStack !== undefined && itemOrStack !== null) {
    info = cartInfoForStack({ id: itemOrStack }) || cartInfoForStack(held);
  } else info = cartInfoForStack(held);
  if (!info) return false;
  let ry = -1;
  if (isRailAt(s, tx, ty, tz)) ry = ty;
  else if (isRailAt(s, tx, ty - 1, tz)) ry = ty - 1;
  else return false;
  const heldInfo = cartInfoForStack(held);
  if (!isCreative(s) && (!held || !heldInfo || heldInfo.type !== info.type)) return true;
  if (!s.carts) s.carts = new Map();
  const id = s.nextEid++;
  const cart = makeCart263(info, tx + 0.5, ry + 0.35, tz + 0.5);
  cart.onRails = true;
  s.carts.set(id, cart);
  s.send(cartSpawnPacket(id, cart));
  if (cart.type === 6) syncCartMeta263(s, cart);
  // 26.3 has no separate minecart place event; a short real riding cue marks
  // the cart landing on its rail, following the cart entity id.
  playSound263(s, 'entity.minecart.riding', cart.x, cart.y, cart.z, 0.5, 1, { entityId: id });
  if (!isCreative(s) && held) {
    held.count--;
    if (held.count <= 0) s.sinv.main[s.game.heldSlot] = null;
    if (typeof s.syncInventory === 'function') s.syncInventory();
  }
  s.markDirty();
  return true;
}

// ---- interaction -----------------------------------------------------------

export function useCart263(s, id, mouse) {
  const c = s.carts && s.carts.get(id);
  if (!c) return;
  if (mouse === 1) { cartPunch263(s, id); return; }
  if (c.type === 2) { fuelCart263(s, id); return; }
  if (c.type === 1) { openCartChest263(s, id); return; }
  if (c.type === 6) {
    // 26.3 MinecartCommandBlock.interact opens the command screen when the
    // player can use game master blocks; it never boards. The server has no
    // command-cart editor hook yet, so this only calls one if present.
    if (typeof s.openCmdCart === 'function') s.openCmdCart(id, c);
    return;
  }
  if (c.type !== 0) return; // TNT / spawner / hopper carts have no GUI
  tryBoardCart263(s, id);
}

export function openCartChest263(s, id) {
  const c = s.carts && s.carts.get(id);
  if (!c || !c.slots) return;
  const idW = 11;
  const game = s.sinv && s.sinv.game ? s.sinv.game : s.game;
  const win = new ContainerWindow(game, idW, 'minecraft:chest', 'Minecart with Chest', 27, 0);
  win.container = c.slots.slice();
  s.openWin = {
    win, id: idW, chestKey: null, furnaceKey: null, hopperKey: null, dispKey: null,
    brewKey: null, beaconKey: null, anvilKey: null, enchantKey: null, cartKey: id,
  };
  s.send({ name: 'open_window', windowId: idW, inventoryType: 'minecraft:chest', windowTitle: JSON.stringify({ text: 'Minecart with Chest' }), slotCount: 27 });
  const items = [];
  for (let i = 0; i < win.slots.length; i++) items.push(win.get(i));
  s.send({ name: 'window_items', windowId: idW, items });
  // 26.3 has no separate chest-minecart open event; use the real chest open
  // event at the cart position, following the chest-minecart entity.
  playSound263(s, 'block.chest.open', c.x, c.y, c.z, 0.5, 0.9 + Math.random() * 0.1, { entityId: id });
}

export function syncCartWindows263(s, id) {
  if (!s.openWin || s.openWin.cartKey !== id) return;
  const cc = s.carts && s.carts.get(id);
  if (!cc || !cc.slots) return;
  s.openWin.win.container = cc.slots.slice();
  const items = [];
  for (let i = 0; i < s.openWin.win.slots.length; i++) items.push(s.openWin.win.get(i));
  s.send({ name: 'window_items', windowId: s.openWin.id, items });
}

export function cartSlotsAt263(s, x, y, z) {
  if (!s.carts) return null;
  for (const c of s.carts.values()) {
    if (!c.slots) continue;
    if (Math.floor(c.x) === x && Math.floor(c.y) === y && Math.floor(c.z) === z) return c.slots;
  }
  return null;
}

export function suckCart263(s, id, c) {
  if (!c || !c.slots) return;
  const cx = Math.floor(c.x), cy = Math.floor(c.y), cz = Math.floor(c.z);
  if (typeof s.hopperInv === 'function' && typeof s.moveOneView === 'function') {
    const above = s.hopperInv(cx, cy + 1, cz);
    if (above) {
      const pullIdx = typeof s.hopperPullIdx === 'function' ? s.hopperPullIdx(cx, cy + 1, cz) : 0;
      if (s.moveOneView(above, pullIdx, c.slots, c.slots.map((_, i) => i))) {
        syncCartWindows263(s, id); s.markDirty(); return;
      }
    }
  }
  if (!s.drops) return;
  for (const [eid, d] of s.drops) {
    if (!d || !d.item) continue;
    const dx = d.x - c.x, dy = d.y - (c.y + 0.5), dz = d.z - c.z;
    if (dx * dx + dy * dy + dz * dz > 1.44) continue; // 1.2-block radius
    const max = (s.stackSize && s.stackSize.get(d.item.id)) || 64;
    let placed = false;
    for (let i = 0; i < c.slots.length && !placed; i++) {
      const t = c.slots[i];
      if (!t) { c.slots[i] = { ...d.item }; placed = true; }
      else if (t.id === d.item.id && (t.damage || 0) === (d.item.damage || 0) && t.count + d.item.count <= max) {
        t.count += d.item.count; placed = true;
      }
    }
    if (placed) {
      s.drops.delete(eid);
      s.send({ name: 'entity_destroy', entityIds: [eid] });
      syncCartWindows263(s, id); s.markDirty();
    }
    break; // one entity per tick (vanilla cadence)
  }
}

// 26.3 item name of a held stack (bare, no namespace). Works with the live
// ids table when it is ready and with plain stack fixtures that carry `name`.
function heldName263(s, held) {
  if (!held) return '';
  const id = held.id | 0, dmg = held.damage | 0;
  if (id === LEGACY_COAL && dmg === 1) return 'charcoal'; // 1.8 coal:1
  const own = bare(held.name263 || held.name || '');
  if (own && !/\s/.test(own) && !/^[A-Z]/.test(own)) return own;
  // A stack with no explicit name and the legacy coal ids is 1.8 coal; the
  // id-space lookup would otherwise return an unrelated 26.3 item/block.
  if (id === LEGACY_COAL) return 'coal';
  if (id === LEGACY_CHARCOAL) return 'charcoal';
  try {
    if (isIds263Ready()) {
      const n = bare(itemName263(id, dmg));
      if (n) return n;
    }
  } catch { }
  return own;
}

// 26.3 furnace_minecart_fuel tag members (resolved: charcoal, coal).
export function furnaceMinecartFuels263() {
  return tag263('item', 'furnace_minecart_fuel').slice();
}

function fuelStack263(s, held) {
  const name = heldName263(s, held);
  if (name && hasTag263('item', 'furnace_minecart_fuel', name)) return true;
  // legacy fallback (1.8 ids) when no name is available
  if (!name) {
    const id = held.id | 0;
    return id === LEGACY_COAL || id === LEGACY_CHARCOAL;
  }
  return false;
}

export function fuelCart263(s, id) {
  // MinecartFurnace.interact: a furnace_minecart_fuel item adds 3,600 fuel
  // ticks up to 32,000 and pushes the cart away from the player.
  const c = s.carts && s.carts.get(id);
  if (!c) return;
  const held = s.sinv && s.sinv.main && s.game ? s.sinv.main[s.game.heldSlot] : null;
  if (!fuelStack263(s, held)) return;
  let added = false;
  if ((c.fuel | 0) + 3600 <= 32000) {
    c.fuel = (c.fuel | 0) + 3600;
    added = true;
    if (!isCreative(s)) {
      held.count--;
      if (held.count <= 0) s.sinv.main[s.game.heldSlot] = null;
      if (typeof s.syncInventory === 'function') s.syncInventory();
    }
  }
  syncCartMeta263(s, c);
  if (added && c.fuel > 0) {
    playSound263(s, 'entity.minecart.riding', c.x, c.y, c.z, 0.45, 1, { entityId: id });
    // MinecartFurnace.addFuel: push = cart position - player position, horizontal.
    // The push is applied next tick by applyNaturalSlowdown, not as instant speed.
    if (s.pos) c.push = { x: c.x - s.pos.x, y: 0, z: c.z - s.pos.z };
  }
  s.markDirty();
}

export function tryBoardCart263(s, id) {
  const c = s.carts && s.carts.get(id);
  if (!c || (s.ridingCart | 0) >= 0 || (s.ridingBoat | 0) >= 0 || s.gameMode === 3 || (s.health | 0) <= 0) return;
  if (Math.hypot(c.x - s.pos.x, c.y - s.pos.y, c.z - s.pos.z) > 6) return;
  s.ridingCart = id;
  s.send({ name: 'attach_entity', entityId: 1, vehicleId: id, leash: false });
}

export function dismountCart263(s) {
  const id = s.ridingCart;
  if (!(id >= 0)) return;
  const c = s.carts && s.carts.get(id);
  s.ridingCart = -1;
  s.send({ name: 'attach_entity', entityId: 1, vehicleId: -1, leash: false });
  if (!c) return;
  const by = Math.floor(c.y);
  let placed = false;
  for (const [ox, oz] of [[1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]]) {
    const px = c.x + ox, pz = c.z + oz;
    const bx = Math.floor(px), bz = Math.floor(pz);
    const a1 = cellId(s.getBlock(bx, by + 1, bz)), a2 = cellId(s.getBlock(bx, by + 2, bz));
    if (a1 === 0 && a2 === 0) { s.pos.x = px; s.pos.y = by + 1; s.pos.z = pz; placed = true; break; }
  }
  if (!placed) { s.pos.x = c.x; s.pos.y = c.y + 1; s.pos.z = c.z; }
  if (s.game && typeof s.game.handlePacket === 'function') {
    s.game.handlePacket({ name: 'position', x: s.pos.x, y: s.pos.y, z: s.pos.z, yaw: s.pos.yaw, pitch: s.pos.pitch, flags: 0 });
  }
  s.markDirty();
}

export function cartPunch263(s, id) {
  const c = s.carts && s.carts.get(id);
  if (!c) return;
  // VehicleEntity.hurtServer (26.3): flip hurt direction, hurt time 10,
  // damage += damage * 10, destroy when damage > 40 (after the hit).
  let atk = 1;
  try {
    const held = s.sinv && s.sinv.main && s.game ? s.sinv.main[s.game.heldSlot] : null;
    atk = !held ? 1 : ({ 268: 4, 272: 5, 267: 6, 276: 7, 283: 4, 275: 5, 271: 1 }[held.id] || 1);
  } catch {}
  c.hurtDir = -(Number.isFinite(c.hurtDir) ? c.hurtDir : 1);
  c.hurtTime = 10;
  c.damageFloat = (Number.isFinite(c.damageFloat) ? c.damageFloat : 0) + Math.max(1, Math.round(atk * 10));
  c.hp = Math.max(1, 2 - Math.floor(c.damageFloat / 20));
  syncCartMeta263(s, c);
  // No dedicated cart hurt event in 26.3: real riding cue at the cart.
  playSound263(s, 'entity.minecart.riding', c.x, c.y, c.z, 0.45, 1.2, { entityId: id });
  if (c.damageFloat > 40) cartBreak263(s, id, false);
}

// Item dropped when a cart is broken (not exploded). Real 26.3 / 1.19+ rule.
export function cartDropItemName263(type) {
  const t = type | 0;
  if (t === 1) return 'chest_minecart';
  if (t === 2) return 'furnace_minecart';
  if (t === 3) return 'tnt_minecart';
  if (t === 5) return 'hopper_minecart';
  return 'minecart'; // rideable, spawner and command-block carts drop a minecart
}

function dropCartItem263(s, name, x, y, z) {
  let id = null;
  if (typeof s.itemId263ForDrop === 'function') {
    try { id = s.itemId263ForDrop(name); } catch { id = null; }
  }
  if (id === null || id === undefined) {
    const info = BY_NAME.get(bare(name));
    id = info && info.rowId !== null ? info.rowId : 328;
  }
  s.spawnDrop(x, y, z, { id: id | 0, count: 1, damage: 0, nbt: null });
}

export function cartBreak263(s, id, exploded) {
  const c = s.carts && s.carts.get(id);
  if (!c) return;
  const wasRiding = s.ridingCart === id;
  // Real 26.3 has no cart break event; use the riding cue for a normal break
  // (TNT carts already played entity.tnt.primed and the explosion packet owns
  // the blast sound). No entity id because the cart is removed now.
  if (!exploded) playSound263(s, 'entity.minecart.riding', c.x, c.y, c.z, 0.6, 0.8);
  s.carts.delete(id);
  s.send({ name: 'entity_destroy', entityIds: [id] });
  if (wasRiding) {
    s.ridingCart = -1;
    s.send({ name: 'attach_entity', entityId: 1, vehicleId: -1, leash: false });
    s.pos.x = c.x; s.pos.y = c.y + 1; s.pos.z = c.z;
    if (s.game && typeof s.game.handlePacket === 'function') {
      s.game.handlePacket({ name: 'position', x: s.pos.x, y: s.pos.y, z: s.pos.z, yaw: s.pos.yaw, pitch: s.pos.pitch, flags: 0 });
    }
  }
  if (exploded) { s.markDirty(); return; } // TNT blast drops nothing
  if (s.rules && s.rules.doEntityDrops === false) { s.markDirty(); return; }
  dropCartItem263(s, cartDropItemName263(c.type), c.x, c.y + 0.35, c.z);
  if (c.slots) for (const it of c.slots) if (it) s.spawnDrop(c.x, c.y + 0.35, c.z, { ...it });
  s.markDirty();
}

// ---- rail physics ----------------------------------------------------------
// Port of 26.3 OldMinecartBehavior (AbstractMinecart EXITS, getPos,
// moveAlongTrack and getRedstoneDirection). The engine stores cart entity y
// 0.35 above the block base (clients use y - 0.35 for the rider); vanilla's
// rail surface is block base + 0.0625, so the stored Y adds 0.2875 to the
// vanilla rail position.
const RAIL_SHAPES10 = [
  'north_south', 'east_west', 'ascending_east', 'ascending_west', 'ascending_north',
  'ascending_south', 'south_east', 'south_west', 'north_west', 'north_east',
];
const RAIL_SHAPES6 = [
  'north_south', 'east_west', 'ascending_east', 'ascending_west', 'ascending_north', 'ascending_south',
];
const RAIL_EXITS263 = Object.freeze({
  north_south: [[0, 0, -1], [0, 0, 1]],
  east_west: [[-1, 0, 0], [1, 0, 0]],
  ascending_east: [[-1, -1, 0], [1, 0, 0]],
  ascending_west: [[-1, 0, 0], [1, -1, 0]],
  ascending_north: [[0, 0, -1], [0, -1, 1]],
  ascending_south: [[0, -1, -1], [0, 0, 1]],
  south_east: [[0, 0, 1], [1, 0, 0]],
  south_west: [[0, 0, 1], [-1, 0, 0]],
  north_west: [[0, 0, -1], [-1, 0, 0]],
  north_east: [[0, 0, -1], [1, 0, 0]],
});
const CART_RAIL_Y_OFFSET = 0.35 - 0.0625;

function railExits263(shape) {
  return RAIL_EXITS263[shape] || RAIL_EXITS263.north_south;
}

/** Real 26.3 rail block at a cell: kind, shape (10 or 6 values), powered. */
export function railInfoAt263(s, x, y, z) {
  const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
  let cell = 0;
  try { cell = s.getBlock(bx, by, bz) | 0; } catch { return null; }
  const id = cellId(cell), meta = cellMeta(cell);
  // Native 26.3 state first: the legacy 1.8 cell can lose rail shape bits in
  // the reverse conversion for rare waterlogged 26.3 states, while sections263
  // holds the authoritative real shape/powered properties.
  try {
    if (typeof s.state263At === 'function' && typeof describeState263 === 'function') {
      const st = s.state263At(bx, by, bz) | 0;
      if (st > 0) {
        const d = describeState263(st);
        const nm = d ? bare(d.name) : '';
        if (nm === 'rail' || nm === 'powered_rail' || nm === 'detector_rail' || nm === 'activator_rail') {
          return {
            x: bx, y: by, z: bz, kind: nm, shape: (d.props && d.props.shape) || 'north_south',
            powered: !!(d.props && d.props.powered === 'true'), legacy: id === LEGACY_RAIL || id === LEGACY_RAIL_POWER || id === LEGACY_RAIL_DETECT || id === LEGACY_RAIL_ACTIV, cell,
          };
        }
      }
    }
  } catch { /* fall through */ }
  if (id === LEGACY_RAIL) {
    return { x: bx, y: by, z: bz, kind: 'rail', shape: RAIL_SHAPES10[meta & 15] || 'north_south', powered: false, legacy: true, cell };
  }
  if (id === LEGACY_RAIL_POWER) {
    return { x: bx, y: by, z: bz, kind: 'powered_rail', shape: RAIL_SHAPES6[meta & 7] || 'north_south', powered: (meta & 8) !== 0, legacy: true, cell };
  }
  if (id === LEGACY_RAIL_DETECT) {
    return { x: bx, y: by, z: bz, kind: 'detector_rail', shape: RAIL_SHAPES6[meta & 7] || 'north_south', powered: (meta & 8) !== 0, legacy: true, cell };
  }
  if (id === LEGACY_RAIL_ACTIV) {
    return { x: bx, y: by, z: bz, kind: 'activator_rail', shape: RAIL_SHAPES6[meta & 7] || 'north_south', powered: (meta & 8) !== 0, legacy: true, cell };
  }
  return null;
}

// AbstractMinecart.getCurrentBlockPosOrRailBelow: the current cell or the cell
// directly below it (never the cell above).
function currentRail263(s, x, y, z) {
  const xt = Math.floor(x), zt = Math.floor(z);
  let yt = Math.floor(y);
  const below = railInfoAt263(s, xt, yt - 1, zt);
  if (below) yt--;
  return railInfoAt263(s, xt, yt, zt);
}

// OldMinecartBehavior.getPos: exact point on the rail line nearest (x, y, z).
export function railPos263(s, x, y, z) {
  const xt = Math.floor(x), zt = Math.floor(z);
  let yt = Math.floor(y);
  if (railInfoAt263(s, xt, yt - 1, zt)) yt--;
  const info = railInfoAt263(s, xt, yt, zt);
  if (!info) return null;
  const exits = railExits263(info.shape);
  const exit0 = exits[0], exit1 = exits[1];
  const x0 = xt + 0.5 + exit0[0] * 0.5;
  const y0 = yt + 0.0625 + exit0[1] * 0.5;
  const z0 = zt + 0.5 + exit0[2] * 0.5;
  const x1 = xt + 0.5 + exit1[0] * 0.5;
  const y1 = yt + 0.0625 + exit1[1] * 0.5;
  const z1 = zt + 0.5 + exit1[2] * 0.5;
  const xD = x1 - x0;
  const yD = (y1 - y0) * 2.0;
  const zD = z1 - z0;
  let progress;
  if (xD === 0) progress = z - zt;
  else if (zD === 0) progress = x - xt;
  else progress = ((x - x0) * xD + (z - z0) * zD) * 2.0;
  let px = x0 + xD * progress;
  let py = y0 + yD * progress;
  let pz = z0 + zD * progress;
  if (yD < 0) py += 1;
  else if (yD > 0) py += 0.5;
  return { x: px, y: py, z: pz };
}

// ---- real Entity.move AABB collision for carts -----------------------------
// Minecart dimensions are 0.98 x 0.7. These helpers port Entity.collide /
// collideBoundingBox / collideWithShapes (Y first, then X/Z order chosen by
// |dx| < |dz|) over the exact block collision shapes from staticCollisionBoxes.
const CART_HALF_WIDTH263 = 0.49;
const CART_HEIGHT263 = 0.7;
const CART_COLLISION_EPS263 = 1e-7;
const CART_EQUAL_EPS263 = 1e-5;

const LEGACY_FLUID_IDS263 = new Set([8, 9, 10, 11, 255, 279]);

function blockCollisionBoxes263(s, bx, by, bz) {
  let cell = 0;
  try { cell = s.getBlock(bx, by, bz) | 0; } catch { return []; }
  const id = cellId(cell), meta = cellMeta(cell);
  if (!id || LEGACY_FLUID_IDS263.has(id)) return [];
  let boxes = null;
  try { boxes = staticCollisionBoxes(id, meta); } catch { boxes = null; }
  if (Array.isArray(boxes) && boxes.length) return boxes;
  if (typeof s.blockDef === 'function') {
    const d = s.blockDef(id);
    if (d && (d.isLiquid || d.name === 'water' || d.name === 'flowing_water' || d.name === 'lava' || d.name === 'flowing_lava')) return [];
    if (d && Array.isArray(d.shapeBoxes) && d.shapeBoxes.length) return d.shapeBoxes;
    if (d && d.boundingBox === 'block') return [[0, 0, 0, 1, 1, 1]];
  }
  return [];
}

function collectCartCollisionBoxes263(s, minX, minY, minZ, maxX, maxY, maxZ) {
  const boxes = [];
  const eps = CART_COLLISION_EPS263;
  const x0 = Math.floor(minX) - 1, x1 = Math.floor(maxX) + 1;
  const y0 = Math.floor(minY) - 1, y1 = Math.floor(maxY) + 1;
  const z0 = Math.floor(minZ) - 1, z1 = Math.floor(maxZ) + 1;
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        const local = blockCollisionBoxes263(s, x, y, z);
        for (const b of local) {
          const w = [x + b[0], y + b[1], z + b[2], x + b[3], y + b[4], z + b[5]];
          if (w[3] > minX && w[0] < maxX && w[4] > minY && w[1] < maxY && w[5] > minZ && w[2] < maxZ) boxes.push(w);
        }
      }
    }
  }
  return boxes;
}

// Shapes.collide(axis, movingBox, shapes, distance) for a list of boxes.
function collideCartAxis263(axis, box, boxes, distance) {
  if (Math.abs(distance) < CART_COLLISION_EPS263) return 0;
  const idx = axis === 'x' ? 0 : (axis === 'y' ? 1 : 2);
  const other = axis === 'x' ? [1, 2] : (axis === 'y' ? [0, 2] : [0, 1]);
  const eps = CART_COLLISION_EPS263;
  for (const b of boxes) {
    if (Math.abs(distance) < eps) return 0;
    let overlap = true;
    for (const o of other) {
      if (!(b[o + 3] > box[o] + eps && b[o] < box[o + 3] - eps)) { overlap = false; break; }
    }
    if (!overlap) continue;
    if (distance > 0) {
      const gap = b[idx] - box[idx + 3];
      if (gap >= -eps) distance = Math.min(distance, gap);
    } else {
      const gap = b[idx + 3] - box[idx];
      if (gap <= eps) distance = Math.max(distance, gap);
    }
  }
  return Math.abs(distance) < eps ? 0 : distance;
}

/**
 * Real Entity.move collision step for a cart (width 0.98, height 0.7) at
 * bottom-centre position (x, y, z). Resolves Y first, then X/Z in
 * Direction.axisStepOrder (YZX when |dx| < |dz|, else YXZ), against exact
 * block collision shapes. Returns the new position, resolved movement, and
 * collision flags (restitution 0 for carts, so callers zero hit velocity).
 */
export function cartMoveAabb263(s, x, y, z, dx, dy, dz) {
  const hw = CART_HALF_WIDTH263, h = CART_HEIGHT263;
  const base = [x - hw, y, z - hw, x + hw, y + h, z + hw];
  const minX = base[0] + Math.min(0, dx), maxX = base[3] + Math.max(0, dx);
  const minY = base[1] + Math.min(0, dy), maxY = base[4] + Math.max(0, dy);
  const minZ = base[2] + Math.min(0, dz), maxZ = base[5] + Math.max(0, dz);
  const boxes = collectCartCollisionBoxes263(s, minX, minY, minZ, maxX, maxY, maxZ);
  const order = Math.abs(dx) < Math.abs(dz) ? ['y', 'z', 'x'] : ['y', 'x', 'z'];
  const resolved = { x: 0, y: 0, z: 0 };
  for (const axis of order) {
    const amount = axis === 'x' ? dx : (axis === 'y' ? dy : dz);
    if (amount === 0) continue;
    const moving = [base[0] + resolved.x, base[1] + resolved.y, base[2] + resolved.z,
      base[3] + resolved.x, base[4] + resolved.y, base[5] + resolved.z];
    resolved[axis] = collideCartAxis263(axis, moving, boxes, amount);
  }
  const collisionX = Math.abs(dx - resolved.x) > CART_EQUAL_EPS263;
  const collisionY = Math.abs(dy - resolved.y) > CART_EQUAL_EPS263;
  const collisionZ = Math.abs(dz - resolved.z) > CART_EQUAL_EPS263;
  return {
    x: x + resolved.x, y: y + resolved.y, z: z + resolved.z,
    dx: resolved.x, dy: resolved.y, dz: resolved.z,
    collisionX, collisionY, collisionZ,
    onGround: collisionY && dy < 0,
  };
}

function cartInWater263(s, c) {
  const y = Number.isFinite(c.y) ? c.y : 0;
  return isWaterCell263(s, Math.floor(c.x), Math.floor(y), Math.floor(c.z));
}

/** AbstractMinecart/MinecartFurnace getMaxSpeed (26.3). */
export function cartMaxSpeed263(c, inWater = false) {
  const base = inWater ? 0.2 : 0.4;
  if (c && c.type === 2) return base * (inWater ? 0.75 : 0.5);
  return base;
}

/** AbstractMinecart.applyNaturalSlowdown with MinecartFurnace override. */
export function applyNaturalSlowdown263(s, id, c, delta, inWater = null) {
  if (inWater === null || inWater === undefined) inWater = cartInWater263(s, c);
  let x = Number.isFinite(delta && delta.x) ? delta.x : 0;
  let z = Number.isFinite(delta && delta.z) ? delta.z : 0;
  if (c && c.type === 2) {
    const push = c.push && Number.isFinite(c.push.x) && Number.isFinite(c.push.z)
      ? { x: c.push.x, y: 0, z: c.push.z } : { x: 0, y: 0, z: 0 };
    const pushLenSqr = push.x * push.x + push.z * push.z;
    if (pushLenSqr > 1e-7) {
      const movementLenSqr = x * x + z * z;
      let newPush = push;
      if (pushLenSqr > 1e-4 && movementLenSqr > 0.001) {
        const dot = push.x * x + push.z * z;
        const projX = x * dot / movementLenSqr;
        const projZ = z * dot / movementLenSqr;
        const projLen = Math.sqrt(projX * projX + projZ * projZ);
        const normX = projLen < 1e-5 ? 0 : projX / projLen;
        const normZ = projLen < 1e-5 ? 0 : projZ / projLen;
        const pushLen = Math.sqrt(pushLenSqr);
        newPush = { x: normX * pushLen, y: 0, z: normZ * pushLen };
      }
      c.push = newPush;
      x = x * 0.8 + newPush.x;
      z = z * 0.8 + newPush.z;
      if (inWater) { x *= 0.1; z *= 0.1; }
    } else {
      c.push = push;
      x *= 0.98; z *= 0.98;
    }
  }
  const factor = c && id === s.ridingCart ? 0.997 : 0.96;
  x *= factor; z *= factor;
  if (inWater) { x *= 0.95; z *= 0.95; }
  return { x, y: 0, z };
}

function tickFurnaceCart263(s, _id, c) {
  if (!c || c.type !== 2) return;
  const hadFuel = (c.fuel | 0) > 0;
  if ((c.fuel | 0) > 0) c.fuel = (c.fuel | 0) - 1;
  if ((c.fuel | 0) <= 0) { c.fuel = 0; c.push = { x: 0, y: 0, z: 0 }; }
  if (hadFuel !== ((c.fuel | 0) > 0)) syncCartMeta263(s, c);
}

function isRedstoneConductorAt263(s, x, y, z) {
  if (typeof s.isRedstoneConductor === 'function') {
    try { return !!s.isRedstoneConductor(x, y, z); } catch { /* fall through */ }
  }
  try {
    if (typeof s.state263At === 'function' && typeof isSolidRender263 === 'function') {
      const st = s.state263At(x, y, z) | 0;
      if (st > 0) return !!isSolidRender263(st);
    }
  } catch { /* fall through */ }
  if (typeof s.isOpaqueCube === 'function') {
    try { return !!s.isOpaqueCube(x, y, z); } catch { /* fall through */ }
  }
  let cell = 0;
  try { cell = s.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)) | 0; } catch { return false; }
  const id = cellId(cell);
  if (!id) return false;
  if (typeof s.blockDef === 'function') {
    const d = s.blockDef(id);
    return !!(d && d.boundingBox === 'block');
  }
  return true;
}

export function cartMove263(s, id, c) {
  const info = currentRail263(s, c.x, c.y, c.z);
  if (!info) {
    // OldMinecartBehavior.tick applies gravity before comeOffTrack. A cart
    // leaving a rail converts its engine-only +0.2875 rail render offset back
    // to the real vanilla entity Y before the AABB move.
    if (c.onRails) { c.y -= CART_RAIL_Y_OFFSET; c.onRails = false; }
    const inWater = cartInWater263(s, c);
    c.vy = (Number.isFinite(c.vy) ? c.vy : 0) - (inWater ? 0.005 : 0.04);
    cartDerailed263(s, id, c);
    tickFurnaceCart263(s, id, c);
    return;
  }
  c.onRails = true;
  const pos = info;
  const shape = info.shape || 'north_south';
  const exits = railExits263(shape);
  const exit0 = exits[0], exit1 = exits[1];
  const inWater = isWaterCell263(s, Math.floor(c.x), Math.floor(c.y), Math.floor(c.z));
  c.railDet = info.kind === 'detector_rail' ? (pos.x + ',' + pos.y + ',' + pos.z) : null;

  const oldPos = railPos263(s, c.x, c.y, c.z);
  const sx = c.x, sz = c.z;
  let simY = pos.y;
  const powerTrack = info.kind === 'powered_rail' && info.powered;
  const haltTrack = info.kind === 'powered_rail' && !info.powered;
  const slideSpeed = 0.0078125 * (inWater ? 0.2 : 1);

  // RailShape slope: add slide speed and raise the move height (vanilla y++).
  if (shape === 'ascending_east') { c.vx -= slideSpeed; simY++; }
  else if (shape === 'ascending_west') { c.vx += slideSpeed; simY++; }
  else if (shape === 'ascending_north') { c.vz += slideSpeed; simY++; }
  else if (shape === 'ascending_south') { c.vz -= slideSpeed; simY++; }

  // Project movement onto the rail exit line; flip it against current travel.
  let xD = exit1[0] - exit0[0], zD = exit1[2] - exit0[2];
  const length = Math.hypot(xD, zD) || 1;
  const flip = c.vx * xD + c.vz * zD;
  if (flip < 0) { xD = -xD; zD = -zD; }
  const pow = Math.min(2.0, Math.hypot(c.vx, c.vz));
  c.vx = pow * xD / length;
  c.vz = pow * zD / length;

  // Unpowered powered rail brake: stop below 0.03, otherwise halve speed.
  if (haltTrack) {
    const speedLength = Math.hypot(c.vx, c.vz);
    if (speedLength < 0.03) { c.vx = 0; c.vz = 0; }
    else { c.vx *= 0.5; c.vz *= 0.5; }
  }

  // Snap x/z to the nearest point on the rail segment.
  const x0 = pos.x + 0.5 + exit0[0] * 0.5;
  const z0 = pos.z + 0.5 + exit0[2] * 0.5;
  const x1 = pos.x + 0.5 + exit1[0] * 0.5;
  const z1 = pos.z + 0.5 + exit1[2] * 0.5;
  const segX = x1 - x0, segZ = z1 - z0;
  let progress;
  if (segX === 0) progress = sz - pos.z;
  else if (segZ === 0) progress = sx - pos.x;
  else progress = ((sx - x0) * segX + (sz - z0) * segZ) * 2.0;
  c.x = x0 + segX * progress;
  c.z = z0 + segZ * progress;

  // OldMinecartBehavior.getMaxSpeed: 0.2 in water, 0.4 on land; furnace carts
  // use 0.75x in water and 0.5x on land; riding is a 0.75 movement scale.
  const maxSpeed = cartMaxSpeed263(c, inWater);
  const moveScale = id === s.ridingCart ? 0.75 : 1.0;
  const moveDx = Math.max(-maxSpeed, Math.min(maxSpeed, moveScale * c.vx));
  const moveDz = Math.max(-maxSpeed, Math.min(maxSpeed, moveScale * c.vz));
  // Entity.move(MoverType.SELF, delta) with the cart's 0.98 x 0.7 AABB at the
  // vanilla position (block base y, or y++ on a slope).
  const moved = cartMoveAabb263(s, c.x, simY, c.z, moveDx, 0, moveDz);
  c.x = moved.x; c.z = moved.z;
  if (moved.collisionX) c.vx = 0;
  if (moved.collisionZ) c.vz = 0;

  // Slope exit height: crossing into an exit with a non-zero Y moves the cart.
  if (exit0[1] !== 0 && Math.floor(c.x) - pos.x === exit0[0] && Math.floor(c.z) - pos.z === exit0[2]) {
    simY += exit0[1];
  } else if (exit1[1] !== 0 && Math.floor(c.x) - pos.x === exit1[0] && Math.floor(c.z) - pos.z === exit1[2]) {
    simY += exit1[1];
  }

  // AbstractMinecart.applyNaturalSlowdown (MinecartFurnace overrides it with
  // push projection + 0.8 decay / water 0.1 scale).
  const slowed = applyNaturalSlowdown263(s, id, c, { x: c.vx, y: 0, z: c.vz }, inWater);
  c.vx = slowed.x; c.vz = slowed.z;

  // Rail height velocity adjustment after moving, and redirect when crossing
  // into a new block (OldMinecartBehavior.moveAlongTrack).
  const newPos = railPos263(s, c.x, simY, c.z);
  if (newPos && oldPos) {
    const speed = (oldPos.y - newPos.y) * 0.05;
    const otherPow = Math.hypot(c.vx, c.vz);
    if (otherPow > 0) {
      const factor = (otherPow + speed) / otherPow;
      c.vx *= factor; c.vz *= factor;
    }
    simY = newPos.y;
  }
  const xn = Math.floor(c.x), zn = Math.floor(c.z);
  if (xn !== pos.x || zn !== pos.z) {
    const otherPow = Math.hypot(c.vx, c.vz);
    c.vx = otherPow * (xn - pos.x);
    c.vz = otherPow * (zn - pos.z);
  }

  // Powered rail acceleration / redstone conductor direction.
  if (powerTrack) {
    const speedLength = Math.hypot(c.vx, c.vz);
    if (speedLength > 0.01) {
      c.vx += c.vx / speedLength * 0.06;
      c.vz += c.vz / speedLength * 0.06;
    } else if (shape === 'east_west') {
      if (isRedstoneConductorAt263(s, pos.x - 1, pos.y, pos.z)) c.vx = 0.02;
      else if (isRedstoneConductorAt263(s, pos.x + 1, pos.y, pos.z)) c.vx = -0.02;
    } else if (shape === 'north_south') {
      if (isRedstoneConductorAt263(s, pos.x, pos.y, pos.z - 1)) c.vz = 0.02;
      else if (isRedstoneConductorAt263(s, pos.x, pos.y, pos.z + 1)) c.vz = -0.02;
    }
  }

  if (info.kind === 'activator_rail') {
    const powered = info.powered;
    // MinecartHopper.activateMinecart: powered disables suction, unpowered enables it.
    if (c.type === 5) {
      const want = !powered;
      if (c.enabled !== want) { c.enabled = want; if (typeof s.markDirty === 'function') s.markDirty(); }
    }
    if (powered) {
      if (id === s.ridingCart) dismountCart263(s);
      if (c.type === 3 && c.fuse === undefined) {
        c.fuse = 80;
        playSound263(s, 'entity.tnt.primed', c.x, c.y, c.z, 1, 1, { entityId: id });
      }
      // Command minecarts run their command every 4 ticks on a powered activator rail.
      if (c.type === 6 && (c.cmd || '') && (c.age % 4 === 0) && typeof s.cmdbExec === 'function') s.cmdbExec(0, 0, 0, id);
    }
  }

  c.y = simY + CART_RAIL_Y_OFFSET;
  c.vy = 0;
  tickFurnaceCart263(s, id, c);
  if (Math.hypot(c.vx, c.vz) > 0.02) c.yaw = Math.atan2(-c.vx, c.vz) * 180 / Math.PI;
  if (id === s.ridingCart && s.pos) { s.pos.x = c.x; s.pos.y = c.y - 0.35; s.pos.z = c.z; }
  if ((s.tickN + id) % 3 === 0) s.send({ name: 'entity_teleport', entityId: id, x: c.x, y: c.y, z: c.z, yaw: c.yaw || 0, pitch: 0, onGround: true });
}

// AbstractMinecart.comeOffTrack: clamp X/Z to getMaxSpeed, half velocity when
// already on ground, full Entity.move AABB resolution, then 0.95 air drag when
// still airborne. Entity.move restitution 0 zeroes each hit velocity axis.
export function cartDerailed263(s, id, c) {
  c.railDet = null;
  c.onRails = false;
  const inWater = cartInWater263(s, c);
  const maxSpeed = cartMaxSpeed263(c, inWater);
  c.vx = Math.max(-maxSpeed, Math.min(maxSpeed, Number.isFinite(c.vx) ? c.vx : 0));
  c.vy = Number.isFinite(c.vy) ? c.vy : 0;
  c.vz = Math.max(-maxSpeed, Math.min(maxSpeed, Number.isFinite(c.vz) ? c.vz : 0));
  if (c.onGround) {
    c.vx *= 0.5; c.vy *= 0.5; c.vz *= 0.5;
  }
  const moved = cartMoveAabb263(s, c.x, c.y, c.z, c.vx, c.vy, c.vz);
  c.x = moved.x; c.y = moved.y; c.z = moved.z;
  if (moved.collisionX) c.vx = 0;
  if (moved.collisionY) c.vy = 0;
  if (moved.collisionZ) c.vz = 0;
  c.onGround = moved.onGround;
  if (!c.onGround) {
    c.vx *= 0.95; c.vy *= 0.95; c.vz *= 0.95;
  }
  if (Math.abs(c.vx) < 0.001) c.vx = 0;
  if (Math.abs(c.vz) < 0.001) c.vz = 0;
  if (id === s.ridingCart && s.pos) { s.pos.x = c.x; s.pos.y = c.y - 0.35; s.pos.z = c.z; }
  if ((s.tickN + id) % 3 === 0) s.send({ name: 'entity_teleport', entityId: id, x: c.x, y: c.y, z: c.z, yaw: c.yaw || 0, pitch: 0, onGround: !!c.onGround });
}

// ---- spawner cart ----------------------------------------------------------

export function spawnerCartTick263(s, _id, c) {
  if (!s.mobs) return;
  // BaseSpawner with empty SpawnData/SpawnPotentials has no entity to spawn.
  if (c.spawnType === null || c.spawnType === undefined) return;
  c.spawnDelay = (c.spawnDelay === undefined ? 20 : c.spawnDelay | 0) - 1;
  if (c.spawnDelay > 0) return;
  const px = s.pos ? s.pos.x : c.x, pz = s.pos ? s.pos.z : c.z;
  const playerRange = c.requiredPlayerRange ?? 16;
  if (Math.hypot(c.x - px, c.z - pz) > playerRange) { c.spawnDelay = 20; return; }
  const type = c.spawnType;
  const range = c.spawnRange ?? 4;
  const maxNearby = c.maxNearbyEntities ?? 6;
  let nearby = 0;
  const list = s.mobs.list;
  if (list && typeof list.values === 'function') {
    for (const m of list.values()) {
      if (!m || (m.type !== undefined && m.type !== type)) continue;
      if (Math.hypot(m.x - c.x, m.z - c.z) <= range * 2 + 1) nearby++;
    }
  }
  if (nearby < maxNearby) {
    const spawnFn = typeof s.mobs.spawn === 'function' ? s.mobs.spawn.bind(s.mobs)
      : (typeof s.mobs.spawnByType === 'function' ? s.mobs.spawnByType.bind(s.mobs) : null);
    if (spawnFn) {
      const count = c.spawnCount ?? 4;
      let spawned = 0;
      for (let i = 0; i < count; i++) {
        const ox = (Math.random() * 2 - 1) * range, oz = (Math.random() * 2 - 1) * range;
        try { const m = spawnFn(type, c.x + ox, c.y, c.z + oz); if (m) spawned++; } catch { /* keep the cart alive */ }
      }
      c.spawned = (c.spawned | 0) + spawned;
      c.spawnDelay = 200 + Math.floor(Math.random() * 600); // 200..799 (BaseSpawner nextInt(max-min))
      return;
    }
  }
  const minD = c.minSpawnDelay ?? 200, maxD = c.maxSpawnDelay ?? 800;
  c.spawnDelay = minD + Math.floor(Math.random() * Math.max(1, maxD - minD)); // upper bound exclusive
}

// ---- tick driver -----------------------------------------------------------

export function cartsTick263(s) {
  if (!s.carts) return;
  const detOn = new Set();
  for (const [id, c0] of [...s.carts]) {
    const c = normalizeCart263(c0);
    c.age++;
    if ((c.hurtTime | 0) > 0) c.hurtTime = (c.hurtTime | 0) - 1;
    if (c.damageFloat > 0) c.damageFloat = Math.max(0, c.damageFloat - 1);
    if (c.fuse !== undefined) {
      if (--c.fuse <= 0) {
        const power = c.explosionPower ?? 4;
        if (typeof s.explode === 'function') s.explode(c.x, c.y, c.z, power);
        cartBreak263(s, id, true);
        continue;
      }
    }
    if (s.pos && (Math.abs(c.x - s.pos.x) > 96 || Math.abs(c.z - s.pos.z) > 96)) continue; // frozen past hopper range
    const cx0 = c.x, cz0 = c.z;
    cartMove263(s, id, c);
    try {
      if (id === s.ridingCart && typeof s.stat === 'function') {
        const cd = Math.hypot(c.x - cx0, c.z - cz0);
        if (cd > 0.0005) {
          const v = s.stat('stat.minecartOneCm', Math.round(cd * 100));
          if (v >= 100000 && typeof s.achUnlock === 'function') s.achUnlock('onARail');
        }
      }
    } catch { /* stats are best effort */ }
    if (c.railDet) detOn.add(c.railDet);
    if (c.type === 5 && c.slots && c.enabled !== false) suckCart263(s, id, c);
    if (c.type === 4) spawnerCartTick263(s, id, c);
    syncCartMeta263(s, c);
  }
  // Detector rails follow cart occupancy.
  if (s.rsDetect) {
    for (const k of [...s.rsDetect]) {
      const [x, y, z] = k.split(',').map(Number);
      if (typeof s.chunkLoaded === 'function' && !s.chunkLoaded(x, z)) continue;
      const cell = s.getBlock(x, y, z);
      if (cellId(cell) !== LEGACY_RAIL_DETECT) { s.rsDetect.delete(k); continue; }
      const want = detOn.has(k);
      if (want !== ((cellMeta(cell) & 8) !== 0)) {
        if (typeof s.setBlock === 'function') {
          s.setBlock(x, y, z, (LEGACY_RAIL_DETECT << 4) | ((cellMeta(cell) & 7) | (want ? 8 : 0)), { noGravity: true, noRS: true });
        }
        if (typeof s.notifyRS === 'function') s.notifyRS(x, y, z);
      }
    }
  }
}

// ---- persistence -----------------------------------------------------------

export function packCarts263(s) {
  if (!s.carts) return [];
  return [...s.carts.entries()].map(([id, c0]) => {
    const c = normalizeCart263({ ...c0 });
    return {
      id, ...c,
      slots: c.slots ? c.slots.map((it) => (it ? { ...it } : null)) : null,
    };
  });
}

export function loadCarts263(s, arr) {
  const map = new Map();
  for (const row of arr || []) {
    if (!row || row.id === undefined) continue;
    const c = normalizeCart263({ ...row, slots: Array.isArray(row.slots) ? row.slots.slice() : null });
    map.set(row.id, c);
  }
  s.carts = map;
  return map;
}

// Plain summary for chunk entity NBT (Buffy converts to Nbt tags). Real 26.3
// entity id/name and contents are included.
export function cartNbt263(c) {
  const info = cartInfoForType(c && c.type) || CART_TYPES263[0];
  const e = info.entity;
  const out = {
    id: 'minecraft:' + info.entityName,
    kind: info.kind,
    entity263: { id: e.id, name: e.name, width: e.width, height: e.height },
    Pos: [c.x, c.y, c.z],
    Motion: [c.vx || 0, c.vy || 0, c.vz || 0],
    Rotation: [c.yaw || 0, c.pitch || 0],
  };
  if (c.slots) {
    out.Items = [];
    for (let i = 0; i < c.slots.length; i++) if (c.slots[i]) out.Items.push({ Slot: i, item: { ...c.slots[i] } });
  }
  if (c.type === 2) {
    out.Fuel = c.fuel | 0;
    out.PushX = c.push && Number.isFinite(c.push.x) ? c.push.x : 0;
    out.PushZ = c.push && Number.isFinite(c.push.z) ? c.push.z : 0;
  }
  if (c.type === 3) out.fuse = c.fuse ?? -1;
  if (c.type === 5) out.Enabled = c.enabled !== false;
  if (c.type === 4) {
    if (c.spawnType !== null && c.spawnType !== undefined) out.SpawnType = c.spawnType | 0;
    out.Delay = c.spawnDelay | 0;
    out.MinSpawnDelay = c.minSpawnDelay ?? 200;
    out.MaxSpawnDelay = c.maxSpawnDelay ?? 800;
    out.SpawnCount = c.spawnCount ?? 4;
    out.SpawnRange = c.spawnRange ?? 4;
    out.RequiredPlayerRange = c.requiredPlayerRange ?? 16;
    out.MaxNearbyEntities = c.maxNearbyEntities ?? 6;
  }
  if (c.type === 6) { out.Command = c.cmd || ''; out.CommandOutput = c.cmdOut || ''; }
  if (c.displayBlockState !== null && c.displayBlockState !== undefined) out.DisplayState = c.displayBlockState | 0;
  if ((c.displayOffset === undefined ? 6 : (c.displayOffset | 0)) !== 6) out.DisplayOffset = c.displayOffset | 0;
  return out;
}

export default {
  CART_TYPES263, cartInfoForType, cartInfoForStack, cartTypeOf263, cartItemOf263,
  cartEntity263, cartKindName263, cartSpawnPacket, cartMetaValues263, syncCartMeta263, makeCart263,
  spawnCarts263, spawnCmdCart263, summonCart263, placeCart263,
  useCart263, openCartChest263, syncCartWindows263, cartSlotsAt263, suckCart263,
  fuelCart263, tryBoardCart263, dismountCart263, cartPunch263, cartBreak263,
  cartDropItemName263, cartMove263, cartDerailed263, cartMoveAabb263,
  cartMaxSpeed263, applyNaturalSlowdown263, spawnerCartTick263,
  railInfoAt263, railPos263,
  cartsTick263, packCarts263, loadCarts263, cartNbt263,
};
