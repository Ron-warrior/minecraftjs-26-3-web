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
import { ContainerWindow, isIds263Ready, itemName263 } from '../../modules/shared.js';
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
    fuel: 0, slots: def.slots ? new Array(def.slots).fill(null) : null,
    hp: 2, age: 0, railDet: null,
    hurtTime: 0, hurtDir: 1, damageFloat: 0,
    displayBlockState: null, displayOffset: 6,
  };
  if (def.type === 5) c.enabled = true;
  if (def.type === 6) { c.cmd = ''; c.cmdOut = ''; }
  if (def.type === 4) {
    // Approximation: a fresh 26.3 spawner cart has empty SpawnData and spawns
    // nothing until configured. This port keeps pig (90) as the default type
    // because the existing server path and tests expect a spawning cart.
    c.spawnType = 90;
    c.spawnDelay = 200; c.minSpawnDelay = 200; c.maxSpawnDelay = 800;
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
    if (c.spawnType === undefined) c.spawnType = 90;
    if (c.spawnDelay === undefined) c.spawnDelay = 200;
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
  if ((c.fuel | 0) + 3600 <= 32000) {
    c.fuel = (c.fuel | 0) + 3600;
    if (!isCreative(s)) {
      held.count--;
      if (held.count <= 0) s.sinv.main[s.game.heldSlot] = null;
      if (typeof s.syncInventory === 'function') s.syncInventory();
    }
  }
  syncCartMeta263(s, c);
  if (c.fuel > 0) playSound263(s, 'entity.minecart.riding', c.x, c.y, c.z, 0.45, 1, { entityId: id });
  if (c.fuel > 0 && s.pos) {
    let dx = c.x - s.pos.x, dz = c.z - s.pos.z;
    const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
    c.vx += dx * 0.1; c.vz += dz * 0.1;
    const sp = Math.hypot(c.vx, c.vz);
    if (sp > 0.4) { c.vx *= 0.4 / sp; c.vz *= 0.4 / sp; }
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
  if (--c.hp > 0) {
    c.hurtTime = 10;
    c.hurtDir = 1;
    c.damageFloat = c.hp >= 2 ? 0 : 10;
    syncCartMeta263(s, c);
    // No dedicated cart hurt event in 26.3: real riding cue at the cart.
    playSound263(s, 'entity.minecart.riding', c.x, c.y, c.z, 0.45, 1.2, { entityId: id });
    return;
  }
  cartBreak263(s, id, false);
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

function solidCellAt(s, x, y, z) {
  const id = cellId(s.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)));
  if (id === 0) return false;
  if (typeof s.blockDef === 'function') {
    const d = s.blockDef(id);
    return !!(d && d.boundingBox === 'block');
  }
  return true;
}

export function cartMove263(s, id, c) {
  const cx = Math.floor(c.x), cz = Math.floor(c.z);
  let ry = -1;
  for (const yy of [Math.floor(c.y), Math.floor(c.y) + 1, Math.floor(c.y) - 1]) {
    if (isRailAt(s, cx, yy, cz)) { ry = yy; break; }
  }
  if (ry < 0) { cartDerailed263(s, id, c); return; } // off the rails
  const rs = s.getBlock(cx, ry, cz), rid = cellId(rs), meta = cellMeta(rs), shape = meta & 7, powered = (meta & 8) !== 0;
  c.railDet = rid === LEGACY_RAIL_DETECT ? (cx + ',' + ry + ',' + cz) : null;
  // Rail direction from shape + travel (BlockRailBase MATRIX exits).
  let dx = 0, dz = 0, slope = 0;
  if (shape === 0) dz = c.vz >= 0 ? 1 : -1;
  else if (shape === 1) dx = c.vx >= 0 ? 1 : -1;
  else if (shape >= 2 && shape <= 5) {
    if (shape === 2 || shape === 3) { dx = c.vx >= 0 ? 1 : -1; slope = dx * (shape === 2 ? 1 : -1); }
    else { dz = c.vz >= 0 ? 1 : -1; slope = dz * (shape === 5 ? 1 : -1); }
    if (Math.hypot(c.vx, c.vz) < 0.02) { // from rest: roll downhill
      if (shape === 2 || shape === 3) { dx = shape === 2 ? -1 : 1; dz = 0; }
      else { dz = shape === 5 ? -1 : 1; dx = 0; }
      slope = -1;
    }
  } else {
    const exits = { 6: [[1, 0], [0, 1]], 7: [[-1, 0], [0, 1]], 8: [[-1, 0], [0, -1]], 9: [[1, 0], [0, -1]] }[shape] || [[1, 0], [0, 1]];
    const sp0 = Math.hypot(c.vx, c.vz);
    if (sp0 < 0.02) { dx = 0; dz = 0; }
    else {
      const a = Math.abs(c.vx) >= Math.abs(c.vz) ? [Math.sign(c.vx), 0] : [0, Math.sign(c.vz)];
      let best = exits[0], bd = -2;
      for (const e of exits) { const d = e[0] * a[0] + e[1] * a[1]; if (d > bd) { bd = d; best = e; } }
      dx = best[0]; dz = best[1];
    }
  }
  const spd = Math.hypot(c.vx, c.vz);
  c.vx = dx * spd; c.vz = dz * spd;
  if (slope < 0) { c.vx += dx * 0.0075; c.vz += dz * 0.0075; } // roll downhill
  if (rid === LEGACY_RAIL_POWER) {
    if (powered) {
      const s2 = Math.hypot(c.vx, c.vz);
      if (s2 < 0.06) { c.vx = dx * 0.06; c.vz = dz * 0.06; }
      else { c.vx += dx * 0.02; c.vz += dz * 0.02; }
    } else { c.vx *= 0.5; c.vz *= 0.5; }
  } else { c.vx *= 0.96; c.vz *= 0.96; }
  if (c.type === 2 && c.fuel > 0) { // furnace cart burns on or off rail
    c.fuel--;
    let fx = c.vx, fz = c.vz; const fs = Math.hypot(fx, fz);
    if (fs < 0.01) { fx = dx; fz = dz; } else { fx /= fs; fz /= fs; }
    c.vx += fx * 0.0075; c.vz += fz * 0.0075;
    if (c.fuel === 0) syncCartMeta263(s, c);
  }
  let cap = Math.hypot(c.vx, c.vz);
  if (cap > 0.4) { c.vx *= 0.4 / cap; c.vz *= 0.4 / cap; } // 8 blocks/s cap
  if (rid === LEGACY_RAIL_ACTIV) {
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
  let mx = c.x + c.vx, mz = c.z + c.vz, bump = false;
  if (solidCellAt(s, mx, c.y + 0.1, c.z) || solidCellAt(s, mx, c.y + 0.65, c.z)) { mx = c.x; bump = true; }
  if (solidCellAt(s, mx, c.y + 0.1, mz) || solidCellAt(s, mx, c.y + 0.65, mz)) { mz = c.z; bump = true; }
  if (bump) { c.vx = 0; c.vz = 0; }
  c.x = mx; c.z = mz;
  let ty = ry + 0.35;
  const nx = Math.floor(c.x), nz = Math.floor(c.z);
  for (const yy of [Math.floor(c.y), Math.floor(c.y) + 1, Math.floor(c.y) - 1]) {
    if (isRailAt(s, nx, yy, nz)) {
      const sh2 = cellMeta(s.getBlock(nx, yy, nz)) & 7;
      ty = yy + 0.35;
      if (sh2 >= 2 && sh2 <= 5) {
        const alongX = sh2 === 2 || sh2 === 3;
        const up = sh2 === 2 ? 1 : sh2 === 3 ? -1 : sh2 === 5 ? 1 : -1;
        const prog = alongX ? c.x - nx : c.z - nz;
        ty = yy + 0.35 + (up > 0 ? prog : 1 - prog);
      }
      break;
    }
  }
  c.y = ty; c.vy = 0;
  if (Math.hypot(c.vx, c.vz) > 0.02) c.yaw = Math.atan2(-c.vx, c.vz) * 180 / Math.PI;
  if (id === s.ridingCart && s.pos) { s.pos.x = c.x; s.pos.y = c.y - 0.35; s.pos.z = c.z; }
  if ((s.tickN + id) % 3 === 0) s.send({ name: 'entity_teleport', entityId: id, x: c.x, y: c.y, z: c.z, yaw: c.yaw || 0, pitch: 0, onGround: true });
}

export function cartDerailed263(s, id, c) {
  c.railDet = null;
  c.vy = Math.max(-0.5, (c.vy || 0) - 0.04);
  c.x += c.vx; c.z += c.vz; c.y += c.vy;
  if (c.vy <= 0 && solidCellAt(s, c.x, Math.floor(c.y - 0.001), c.z)) {
    c.y = Math.floor(c.y - 0.001) + 1; c.vy = 0; c.vx *= 0.5; c.vz *= 0.5;
  } else { c.vx *= 0.95; c.vz *= 0.95; }
  if (Math.abs(c.vx) < 0.001) c.vx = 0;
  if (Math.abs(c.vz) < 0.001) c.vz = 0;
  if (id === s.ridingCart && s.pos) { s.pos.x = c.x; s.pos.y = c.y - 0.35; s.pos.z = c.z; }
  if ((s.tickN + id) % 3 === 0) s.send({ name: 'entity_teleport', entityId: id, x: c.x, y: c.y, z: c.z, yaw: c.yaw || 0, pitch: 0, onGround: false });
}

// ---- spawner cart ----------------------------------------------------------

export function spawnerCartTick263(s, _id, c) {
  if (!s.mobs) return;
  c.spawnDelay = (c.spawnDelay === undefined ? 200 : c.spawnDelay | 0) - 1;
  if (c.spawnDelay > 0) return;
  const px = s.pos ? s.pos.x : c.x, pz = s.pos ? s.pos.z : c.z;
  const playerRange = c.requiredPlayerRange ?? 16;
  if (Math.hypot(c.x - px, c.z - pz) > playerRange) { c.spawnDelay = 20; return; }
  const type = c.spawnType || 90;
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
  if (c.type === 2) out.Fuel = c.fuel | 0;
  if (c.type === 3) out.fuse = c.fuse ?? -1;
  if (c.type === 5) out.Enabled = c.enabled !== false;
  if (c.type === 4) {
    out.SpawnType = c.spawnType || 90;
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
  cartDropItemName263, cartMove263, cartDerailed263, spawnerCartTick263,
  cartsTick263, packCarts263, loadCarts263, cartNbt263,
};
