import {adventureAllows,LEGACY_UNRESTRICTED_USE} from './adventure.js';
import {entityPickRadius} from './entity-pick-radius.js';
import {isSlab,canMergeSlab,slabPlacementState} from './slab-placement.js';
import {consumeEffect} from '../audio/consume-sounds.js';
import {predictDoorPair,reconcileDoorPair} from './door-prediction.js';
import {staticCollisionBoxes} from '../world/blocks.js';
import {placementIntersects} from './placement-collision.js';
// Player interaction (port of PlayerControllerMP + Minecraft.clickMouse/rightClickMouse).
import { C } from '../protocol/packets.js';
import { blocks, blocksByName } from '../world/blocks.js';
import { toggleSoundEvent263 } from '../audio/sound263.js';
import { rayBox } from '../world/world.js';
import { copy } from './container.js';
import { runUseBlockHooks, runUseEntityHooks } from '../modules/game-api.js';
import { legacyTypeForEggItem } from '../lib/spawn-eggs263.js';
import { isIds263Ready, itemName263 } from '../world/ids263.js';
import { blockForState } from '../modules/shared.js';

const INTERACTIVE = new Set(['chest', 'trapped_chest', 'ender_chest', 'crafting_table', 'furnace', 'lit_furnace', 'dispenser', 'dropper',
  'hopper', 'brewing_stand', 'enchanting_table', 'anvil', 'beacon', 'wooden_door', 'spruce_door', 'birch_door', 'jungle_door',
  'acacia_door', 'dark_oak_door', 'trapdoor', 'iron_trapdoor', 'spruce_trapdoor', 'birch_trapdoor', 'jungle_trapdoor',
  'acacia_trapdoor', 'dark_oak_trapdoor', 'fence_gate', 'spruce_fence_gate', 'birch_fence_gate', 'jungle_fence_gate',
  'dark_oak_fence_gate', 'acacia_fence_gate', 'lever', 'stone_button', 'wooden_button', 'spruce_button', 'birch_button',
  'jungle_button', 'acacia_button', 'dark_oak_button', 'bed', 'white_bed', 'orange_bed',
  'magenta_bed', 'light_blue_bed', 'yellow_bed', 'lime_bed', 'pink_bed', 'gray_bed', 'light_gray_bed', 'cyan_bed',
  'purple_bed', 'blue_bed', 'brown_bed', 'green_bed', 'red_bed', 'black_bed', 'noteblock', 'jukebox',
  'unpowered_repeater', 'powered_repeater', 'unpowered_comparator', 'powered_comparator', 'cake', 'cauldron', 'flower_pot',
  'daylight_detector', 'daylight_detector_inverted', 'command_block', 'dragon_egg', 'standing_sign', 'wall_sign',
  'stonecutter', 'smithing_table']);

// Items whose onItemUse places/acts on the clicked block (returns true in vanilla)

// EnumFacing index -> direction (down, up, north, south, west, east)
const FACE_DIR = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
const EPS = 1e-6;

// ---- item 3: other-entity item families (real 26.3 items) ------------------
// Live stacks keep the 1.8 shape { id, count, damage, nbt }. 26.3 adds live
// rows (boats 6018..6039, glow item frame 6249) and canonical fields
// (itemId263/id263/name263); callers may also pass native 26.3 ids or names.
// These tables resolve every stack to its real 26.3 item and entity without
// importing the local-server modules (this file is part of the core page).
const BOAT_DIMS263 = Object.freeze({ width: 1.375, height: 0.5625 });
const CART_DIMS263 = Object.freeze({ width: 0.98, height: 0.7 });
const FRAME_DIMS263 = Object.freeze({ width: 0.5, height: 0.5 });

// [rowId, item263Id, itemName, wood, chest, entityId]. The row order is also
// the server spawn packet objectData index (0..21) and matches boats263.js.
const BOAT_ROWS263 = Object.freeze([
  [6018, 975, 'oak_boat', 'oak', false, 90], [6019, 976, 'oak_chest_boat', 'oak', true, 91],
  [6020, 977, 'spruce_boat', 'spruce', false, 128], [6021, 978, 'spruce_chest_boat', 'spruce', true, 129],
  [6022, 979, 'birch_boat', 'birch', false, 12], [6023, 980, 'birch_chest_boat', 'birch', true, 13],
  [6024, 981, 'jungle_boat', 'jungle', false, 75], [6025, 982, 'jungle_chest_boat', 'jungle', true, 76],
  [6026, 983, 'acacia_boat', 'acacia', false, 0], [6027, 984, 'acacia_chest_boat', 'acacia', true, 1],
  [6028, 985, 'cherry_boat', 'cherry', false, 23], [6029, 986, 'cherry_chest_boat', 'cherry', true, 24],
  [6030, 987, 'dark_oak_boat', 'dark_oak', false, 34], [6031, 988, 'dark_oak_chest_boat', 'dark_oak', true, 35],
  [6032, 989, 'pale_oak_boat', 'pale_oak', false, 95], [6033, 990, 'pale_oak_chest_boat', 'pale_oak', true, 96],
  [6034, 991, 'mangrove_boat', 'mangrove', false, 82], [6035, 992, 'mangrove_chest_boat', 'mangrove', true, 83],
  [6036, 993, 'poplar_boat', 'poplar', false, 106], [6037, 994, 'poplar_chest_boat', 'poplar', true, 107],
  [6038, 995, 'bamboo_raft', 'bamboo', false, 9], [6039, 996, 'bamboo_chest_raft', 'bamboo', true, 8],
]);
const BOAT_INFO263 = BOAT_ROWS263.map(([rowId, item263Id, itemName, wood, chest, entityId], index) => Object.freeze({
  kind: 'boat', itemName, entityName: itemName, wood, chest, index, rowId, item263Id, entityId,
  planks: wood + '_planks', width: BOAT_DIMS263.width, height: BOAT_DIMS263.height,
}));
const BOAT_BY_NAME = new Map(BOAT_INFO263.map((b) => [b.itemName, b]));
const BOAT_BY_ROW = new Map(BOAT_INFO263.map((b) => [b.rowId, b]));
const BOAT_BY_263 = new Map(BOAT_INFO263.map((b) => [b.item263Id, b]));

// Real 26.3 cart types 0..6. Spawner minecarts have no 26.3 item.
const CART_INFO263 = Object.freeze([
  { cartType: 0, kindName: 'minecart', itemName: 'minecart', rowId: 328, item263Id: 966, entityId: 86 },
  { cartType: 1, kindName: 'chest_minecart', itemName: 'chest_minecart', rowId: 342, item263Id: 967, entityId: 25 },
  { cartType: 2, kindName: 'furnace_minecart', itemName: 'furnace_minecart', rowId: 343, item263Id: 968, entityId: 57 },
  { cartType: 3, kindName: 'tnt_minecart', itemName: 'tnt_minecart', rowId: 407, item263Id: 969, entityId: 137 },
  { cartType: 4, kindName: 'spawner_minecart', itemName: null, rowId: null, item263Id: null, entityId: 125 },
  { cartType: 5, kindName: 'hopper_minecart', itemName: 'hopper_minecart', rowId: 408, item263Id: 970, entityId: 66 },
  { cartType: 6, kindName: 'command_block_minecart', itemName: 'command_block_minecart', rowId: 422, item263Id: 1414, entityId: 29 },
].map((c) => Object.freeze({ ...c, kind: 'cart', entityName: c.kindName, width: CART_DIMS263.width, height: CART_DIMS263.height })));
const CART_BY_ROW = new Map(CART_INFO263.filter((c) => c.rowId !== null).map((c) => [c.rowId, c]));
const CART_BY_NAME = new Map(CART_INFO263.filter((c) => c.itemName).map((c) => [c.itemName, c]));
const CART_BY_263 = new Map(CART_INFO263.filter((c) => c.item263Id !== null).map((c) => [c.item263Id, c]));
const CART_BY_TYPE = new Map(CART_INFO263.map((c) => [c.cartType, c]));

const FRAME_INFO263 = Object.freeze({
  item_frame: Object.freeze({ kind: 'frame', frameKind: 'item_frame', itemName: 'item_frame', entityName: 'item_frame', rowId: 389, item263Id: 1375, entityId: 74, glow: false, width: FRAME_DIMS263.width, height: FRAME_DIMS263.height }),
  glow_item_frame: Object.freeze({ kind: 'frame', frameKind: 'glow_item_frame', itemName: 'glow_item_frame', entityName: 'glow_item_frame', rowId: 6249, item263Id: 1376, entityId: 61, glow: true, width: FRAME_DIMS263.width, height: FRAME_DIMS263.height }),
});
const FRAME_BY_ROW = new Map([[389, FRAME_INFO263.item_frame], [6249, FRAME_INFO263.glow_item_frame]]);
const FRAME_BY_263 = new Map([[1375, FRAME_INFO263.item_frame], [1376, FRAME_INFO263.glow_item_frame]]);
const PAINTING_INFO263 = Object.freeze({ kind: 'painting', itemName: 'painting', entityName: 'painting', rowId: 321, item263Id: 1099, entityId: 94, width: 0.5, height: 0.5 });
const LEAD_INFO263 = Object.freeze({ kind: 'lead', itemName: 'lead', entityName: 'leash_knot', rowId: 420, item263Id: 1412, entityId: 77, width: 0.375, height: 0.5 });
const ROD_INFO263 = Object.freeze({ kind: 'fishing_rod', itemName: 'fishing_rod', entityName: 'fishing_bobber', rowId: 346, item263Id: 1186, entityId: 160, width: 0.25, height: 0.25 });
const LINGERING_INFO263 = Object.freeze({ kind: 'lingering_potion', itemName: 'lingering_potion', entityName: 'area_effect_cloud', rowId: 441, item263Id: 1445, entityId: 3, width: 6, height: 0.5 });

function bareName263(v) {
  return typeof v === 'string' ? v.replace(/^minecraft:/, '') : '';
}

function nameInfo263(name) {
  const n = bareName263(name);
  if (!n) return null;
  if (BOAT_BY_NAME.has(n)) return BOAT_BY_NAME.get(n);
  if (CART_BY_NAME.has(n)) return CART_BY_NAME.get(n);
  if (FRAME_INFO263[n]) return FRAME_INFO263[n];
  if (n === 'painting') return PAINTING_INFO263;
  if (n === 'lead') return LEAD_INFO263;
  if (n === 'fishing_rod') return ROD_INFO263;
  if (n === 'lingering_potion') return LINGERING_INFO263;
  return null;
}

/** Resolve an inventory stack to its 26.3 other-entity item family, or null. */
export function otherEntityItemInfo(stack) {
  if (!stack || typeof stack !== 'object') return null;
  // Explicit 26.3 names (server-normalised stacks carry name263).
  for (const key of ['name263', 'itemName', 'name', 'fullName']) {
    const hit = nameInfo263(stack[key]);
    if (hit) return hit;
  }
  // Explicit 26.3 item ids from the canonical item stack fields.
  for (const key of ['itemId263', 'id263']) {
    const v = Number(stack[key]);
    if (!Number.isFinite(v)) continue;
    if (BOAT_BY_263.has(v)) return BOAT_BY_263.get(v);
    if (CART_BY_263.has(v)) return CART_BY_263.get(v);
    if (FRAME_BY_263.has(v)) return FRAME_BY_263.get(v);
    if (v === PAINTING_INFO263.item263Id) return PAINTING_INFO263;
    if (v === LEAD_INFO263.item263Id) return LEAD_INFO263;
    if (v === ROD_INFO263.item263Id) return ROD_INFO263;
    if (v === LINGERING_INFO263.item263Id) return LINGERING_INFO263;
  }
  // Live rows and 1.8 legacy ids.
  if (Number.isFinite(stack.rowId) && BOAT_BY_ROW.has(stack.rowId | 0)) return BOAT_BY_ROW.get(stack.rowId | 0);
  const id = stack.id | 0;
  if (BOAT_BY_ROW.has(id)) return BOAT_BY_ROW.get(id);
  if (CART_BY_ROW.has(id)) return CART_BY_ROW.get(id);
  if (FRAME_BY_ROW.has(id)) return FRAME_BY_ROW.get(id);
  if (id === PAINTING_INFO263.rowId) return PAINTING_INFO263;
  if (id === LEAD_INFO263.rowId) return LEAD_INFO263;
  if (id === ROD_INFO263.rowId) return ROD_INFO263;
  if (id === LINGERING_INFO263.rowId) return LINGERING_INFO263;
  if (id === 333 && !(stack.damage | 0)) return BOAT_BY_NAME.get('oak_boat');
  // Native 26.3 numeric ids (no live legacy row uses 900..1500).
  if (id >= 975 && id <= 996) return BOAT_BY_263.get(id) || null;
  if (CART_BY_263.has(id)) return CART_BY_263.get(id);
  if (FRAME_BY_263.has(id)) return FRAME_BY_263.get(id);
  if (id === PAINTING_INFO263.item263Id) return PAINTING_INFO263;
  if (id === LEAD_INFO263.item263Id) return LEAD_INFO263;
  if (id === ROD_INFO263.item263Id) return ROD_INFO263;
  if (id === LINGERING_INFO263.item263Id) return LINGERING_INFO263;
  // Last: the shared 26.3 item mapping (covers any row an item table adds).
  if (id && isIds263Ready()) {
    try {
      const hit = nameInfo263(itemName263(id, stack.damage || 0));
      if (hit) return hit;
    } catch { }
  }
  return null;
}

export function isBoatItem263(stack) { const i = otherEntityItemInfo(stack); return !!i && i.kind === 'boat'; }
export function isMinecartItem263(stack) { const i = otherEntityItemInfo(stack); return !!i && i.kind === 'cart'; }
export function isFrameItem263(stack) { const i = otherEntityItemInfo(stack); return !!i && i.kind === 'frame'; }
export function isPaintingItem263(stack) { const i = otherEntityItemInfo(stack); return !!i && i.kind === 'painting'; }
export function isLeadItem263(stack) { const i = otherEntityItemInfo(stack); return !!i && i.kind === 'lead'; }
export function isFishingRodItem263(stack) { const i = otherEntityItemInfo(stack); return !!i && i.kind === 'fishing_rod'; }
export function isLingeringPotionItem263(stack) { const i = otherEntityItemInfo(stack); return !!i && i.kind === 'lingering_potion'; }

/** 26.3 block names a boat can be placed in: water and bubble columns. */
export function isBoatWaterBlockName263(name) {
  return /^(flowing_water|water|bubble_column)$/.test(bareName263(name));
}
/** 26.3 block names a minecart can be placed on: every rail. */
export function isRailBlockName263(name) {
  return /rail$/.test(bareName263(name));
}
/** 26.3 block names a lead can tie to: every fence (not fence gates). */
export function isFenceBlockName263(name) {
  const n = bareName263(name);
  return n === 'fence' || /_fence$/.test(n) || /fence$/.test(n) && !/gate$/.test(n);
}
/** Hanging entities hang on the four side faces only (2..5). */
export function isHangingSideFace263(face) {
  return face >= 2 && face <= 5;
}

/** Item a middle-click on an item-3 entity gives in creative mode, or null. */
export function pickStackForOtherEntity263(e) {
  if (!e) return null;
  const names = [e.name263, e.entityName263, e.entityName].map(bareName263);
  const label = names.find(Boolean) || '';
  if (e.kind === 'painting' || label === 'painting') return { id: PAINTING_INFO263.rowId, count: 1, damage: 0 };
  if (e.kind === 'itemframe' || label === 'item_frame' || label === 'glow_item_frame') {
    if (e.item) return copy(e.item);
    const glow = !!(e.glow || label === 'glow_item_frame' || e.frameKind === 'glow_item_frame');
    const info = glow ? FRAME_INFO263.glow_item_frame : FRAME_INFO263.item_frame;
    return { id: info.rowId, count: 1, damage: 0 };
  }
  if (e.kind === 'minecart' || /_minecart$/.test(label) || label === 'minecart') {
    let info = null;
    if (label) info = CART_BY_NAME.get(label) || CART_INFO263.find((c) => c.kindName === label) || null;
    if (!info) info = CART_BY_TYPE.get(e.cartType !== undefined ? (e.cartType | 0) : (e.objectData | 0)) || null;
    if (!info || info.rowId === null) return null;
    return { id: info.rowId, count: 1, damage: 0 };
  }
  if (e.kind === 'boat' || /(_boat|_chest_boat|_raft|_chest_raft)$/.test(label)) {
    let info = label ? BOAT_BY_NAME.get(label) || null : null;
    if (!info) {
      const idx = Number.isFinite(e.boatIndex) ? (e.boatIndex | 0) : (Number.isFinite(e.objectData) ? (e.objectData | 0) : 0);
      info = BOAT_INFO263[idx] || BOAT_INFO263[0];
    }
    return { id: info.rowId, count: 1, damage: 0 };
  }
  return null;
}

export const OTHER_ENTITY_ITEM263 = Object.freeze({
  boats: BOAT_INFO263,
  carts: CART_INFO263,
  frames: FRAME_INFO263,
  painting: PAINTING_INFO263,
  lead: LEAD_INFO263,
  fishingRod: ROD_INFO263,
  lingeringPotion: LINGERING_INFO263,
});

// ---- item 3: right-click routing for 26.3 other entities -------------------
// Spawn-packet / live boat index (0..21) when the boat is a chest boat or
// chest raft, else -1.
function chestBoatIndex263(e) {
  if (!e || typeof e !== 'object') return -1;
  let idx = -1;
  if (Number.isFinite(e.boatIndex)) idx = e.boatIndex | 0;
  else if (Number.isFinite(e.objectData)) idx = e.objectData | 0;
  if (idx < 0 || idx >= BOAT_INFO263.length) return -1;
  return BOAT_INFO263[idx] && BOAT_INFO263[idx].chest ? idx : -1;
}

/** True for a 26.3 chest boat / chest raft (flag, 26.3 name, or boat index). */
export function isChestBoatEntity263(e) {
  if (!e || typeof e !== 'object') return false;
  const names = [e.name263, e.entityName263, e.entityName, e.entityType263, e.kind263].map(bareName263);
  if (names.some((n) => /(_chest_boat|_chest_raft)$/.test(n))) return true;
  const isBoat = e.kind === 'boat' || names.some((n) => /(_boat|_raft)$/.test(n));
  if (e.kind !== undefined && !isBoat) return false;
  if (e.chest === true || e.isChestBoat === true) return true;
  return isBoat && chestBoatIndex263(e) >= 0;
}

/**
 * 26.3 chest boats: use/right-click while riding opens the 27-slot chest even
 * though the crosshair still targets the world. Returns { target, mouse, entity }
 * for the ridden chest boat, or null for every other vehicle.
 */
export function ridingChestBoatUse263(game) {
  const m = game || {};
  const id = Number.isFinite(m.ridingEntityId) ? (m.ridingEntityId | 0) : -1;
  if (id < 0) return null;
  const v = (m.player && m.player.ridingEntity && m.player.ridingEntity.id === id ? m.player.ridingEntity : null) ||
    (m.entities && typeof m.entities.get === 'function' ? m.entities.get(id) : null) || null;
  if (!v || (v.kind !== undefined && v.kind !== 'boat')) return null;
  if (!isChestBoatEntity263(v)) return null;
  return { target: id, mouse: 0, entity: v };
}

function leadOrShearsHeld263(held) {
  const n = held ? bareName263(held.name263 || held.itemName || held.name || '') : '';
  return {
    lead: !!held && (held.id === 420 || Number(held.itemId263) === 1412 || n === 'lead'),
    shears: !!held && (held.id === 359 || n === 'shears'),
  };
}

/**
 * Pure right-click decision for item 3 (used by rightClickMouse and tests).
 * - riding a chest boat: use_entity mouse 0 on the boat only; click consumed; arm swings
 * - boat / chest boat / minecart / item frame / glow frame: use_entity 2 + 0; no item use
 * - mob / leash knot: use_entity 2 + 0; item use only when the entity is not interactive (lead, shears, ...)
 * - armor stand (non-marker): interact_at only (existing rule)
 * Returns { route, target, entity, packets: [{ target, mouse, x?, y?, z? }], useItem, swing }.
 */
export function rightClickDecision263(game, target, held) {
  const g = game || {};
  const ride = ridingChestBoatUse263(g);
  if (ride) {
    return {
      route: 'riding_chest_boat', target: ride.target, entity: ride.entity,
      packets: [{ target: ride.target, mouse: 0 }], useItem: false, swing: true,
    };
  }
  if (!target || target.type !== 'entity' || !target.entity) {
    return { route: 'other', target: -1, entity: null, packets: [], useItem: true, swing: false };
  }
  const e = target.entity;
  const hit = target.hit || [e.x || 0, e.y || 0, e.z || 0];
  const p = (g.entities && typeof g.entities.interp === 'function') ? g.entities.interp(e, 1) : { x: e.x || 0, y: e.y || 0, z: e.z || 0 };
  const at = { target: e.id, mouse: 2, x: hit[0] - p.x, y: hit[1] - p.y, z: hit[2] - p.z };
  const use = { target: e.id, mouse: 0 };
  const names = [e.name263, e.entityName263, e.entityName, e.entityType263, e.kind263].map(bareName263);
  const label = names.find(Boolean) || '';
  let route = 'entity';
  if (e.kind === 'boat' || /(_boat|_raft)$/.test(label)) route = isChestBoatEntity263(e) ? 'chest_boat' : 'boat';
  else if (e.kind === 'minecart' || /_minecart$/.test(label)) route = 'minecart';
  else if (e.kind === 'itemframe' || label === 'item_frame' || label === 'glow_item_frame') {
    route = (e.glow || e.frameKind === 'glow_item_frame' || label === 'glow_item_frame') ? 'glow_frame' : 'frame';
  } else if (e.kind === 'leash' || label === 'leash_knot') route = 'knot';
  else if (e.kind === 'mob') route = 'mob';
  else if (e.kind === 'armorstand') route = 'armorstand';
  else if (e.kind === 'painting') route = 'painting';
  let interactive;
  if (g.entities && typeof g.entities.isInteractive === 'function') interactive = !!g.entities.isInteractive(e, held);
  else {
    const h = leadOrShearsHeld263(held);
    interactive = ['chest_boat', 'boat', 'minecart', 'frame', 'glow_frame', 'armorstand'].includes(route) ||
      (route === 'knot' && (h.lead || h.shears)) || (route === 'mob' && h.lead);
  }
  if (route === 'armorstand') {
    const takes = !((e.armorFlags || 0) & 16);
    return { route, target: e.id, entity: e, packets: takes ? [at] : [at, use], useItem: false, swing: false };
  }
  const consumes = interactive || ['chest_boat', 'boat', 'minecart', 'frame', 'glow_frame'].includes(route);
  return { route, target: e.id, entity: e, packets: [at, use], useItem: !consumes, swing: false };
}

// Block.canSupportCenter / BlockState.isFaceSturdy: a face holds an attachment
// when the block's own collision geometry covers that whole face at its
// boundary. A top slab covers its up face, a bottom slab and a stair do not.
// The old support test used the `opaque` flag, which is false for both slab
// halves, so a torch could not go on a top slab even though vanilla allows it.
export function faceSturdy(state, face) {
  const id = state >> 4;
  if (!id) return false;
  const def = blocks[id];
  if (!def || def.isLiquid) return false;
  for (const b of staticCollisionBoxes(id, state & 15)) {
    const x0 = b[0] <= EPS, y0 = b[1] <= EPS, z0 = b[2] <= EPS;
    const x1 = b[3] >= 1 - EPS, y1 = b[4] >= 1 - EPS, z1 = b[5] >= 1 - EPS;
    if (face === 0 && y0 && x0 && z0 && x1 && z1) return true;
    if (face === 1 && y1 && x0 && z0 && x1 && z1) return true;
    if (face === 2 && z0 && x0 && y0 && x1 && y1) return true;
    if (face === 3 && z1 && x0 && y0 && x1 && y1) return true;
    if (face === 4 && x0 && y0 && z0 && y1 && z1) return true;
    if (face === 5 && x1 && y0 && z0 && y1 && z1) return true;
  }
  return false;
}

export class Interaction {
  constructor(game) {
    this.game = game;
    this.isHitting = false;
    this.curBlock = { x: -1, y: -1, z: -1 }; // PlayerControllerMP.currentBlock
    this.curDamage = 0;
    this.prevDamage = 0;
    this.stepSoundCounter = 0;
    this.blockHitDelay = 0;
    this.rightClickDelay = 0;
    this.leftClickCounter = 0;
    this.useTicks = 0;
    this.target = null; // { type: 'block', ... } | { type: 'entity', entity, hit }
    this.remoteBreaks = new Map();
    this.swingProgress = 0;
    this.prevSwingProgress = 0;
    this.swingTicks = -1;
    this.swinging = false;
    this.equipProgress = 0;
    this.prevEquipProgress = 0;
    this.lastHeld = null;
  }

  get player() { return this.game.player; }

  reach() { return this.game.gameMode === 1 ? 5 : 4.5; }

  // Minecraft.getMouseOver
  updateTarget(partial = 1) {
    const g = this.game;
    const eye = g.eyePosition(partial);
    const look = g.lookVector(partial);
    const reach = this.reach();
    let hit = g.world.raycast(eye[0], eye[1], eye[2], look[0], look[1], look[2], reach);
    let entityReach = g.gameMode === 1 ? 6 : reach;
    // Entities
    let best = null;
    let bestDist = hit ? hit.dist : entityReach;
    for (const e of g.entities.pickable()) {
      if (!e.pickable || e.id === g.entityId || e.id === g.ridingEntityId) continue;
      const border = entityPickRadius(e);
      let r;
      if (e.box) { // hanging entities: exact box from EntityHanging.updateBoundingBox
        const b = e.box;
        r = rayBox(eye[0], eye[1], eye[2], look[0], look[1], look[2], b[0] - border, b[1] - border, b[2] - border, b[3] + border, b[4] + border, b[5] + border);
      } else {
        const p = g.entities.interp(e, partial);
        const w = e.width / 2 + border;
        r = rayBox(eye[0], eye[1], eye[2], look[0], look[1], look[2], p.x - w, p.y - border, p.z - w, p.x + w, p.y + e.height + border, p.z + w);
      }
      if (r && r.t < bestDist) { bestDist = r.t; best = { e, r }; }
    }
    if (best && (g.gameMode === 1 || best.r.t <= 3)) {
      this.target = { type: 'entity', entity: best.e, hit: [eye[0] + look[0] * best.r.t, eye[1] + look[1] * best.r.t, eye[2] + look[2] * best.r.t] };
    } else if (hit) {
      this.target = { type: 'block', ...hit };
    } else this.target = null;
    return this.target;
  }

  onSlotChanged() {
    if (this.isHitting) this.resetBreaking();
    this.player.usingItem = false;
    this.useTicks = 0;
    this.consumeSnapshot = null;
  }

  swing() {
    this.game.sendArmAnimation();
    // EntityLivingBase.swingItem: restart only past half of getArmSwingAnimationEnd()
    if (!this.swinging || this.swingTicks >= Math.floor((this.swingLength || 6) / 2) || this.swingTicks < 0) {
      this.swingTicks = -1;
      this.swinging = true;
    }
  }

  // ---------------------------------------------------------------- per tick

  tick(presses) {
    const g = this.game;
    const input = g.input;
    this.updateEquip();
    if (this.rightClickDelay > 0) this.rightClickDelay--;
    this.updateTarget();
    const k = g.settings.keys;
    const attackDown = input.isDown('attack');
    const useDown = input.isDown('use');
    if (this.leftClickCounter > 0) this.leftClickCounter--;

    if (this.player.usingItem) {
      this.useTicks++;
      if (!useDown) {
        this.stopUsingItem();
      } else {
        const held = g.inventory.held();
        const snap = this.consumeSnapshot;
        // Eating and drinking finish only when the server completes the use:
        // entity status 9 (game.js) or the server consuming/changing the held
        // stack. Do not stop at the local use duration.
        const serverFinished = !!snap && (!held || held.id !== snap.id ||
          (held.damage | 0) !== (snap.damage | 0) || ((held.count | 0) < (snap.count | 0)));
        if (serverFinished) {
          this.finishItemUse();
          this.player.usingItem = false;
          this.useTicks = 0;
        } else if (snap && this.useTicks > 4 && this.useTicks % 4 === 0) {
          consumeEffect(g, held || snap);
        }
      }
    } else {
      for (const code of presses) {
        if (g.gameMode === 3 && code === 'mouse1') continue; // the middle button goes to the spectator menu instead
        if (code === k.attack) this.clickMouse();
        if (code === k.use) this.rightClickMouse();
        if (code === k.pickItem) this.middleClick();
      }
      if (useDown && this.rightClickDelay === 0 && !this.player.usingItem) this.rightClickMouse();
    }
    this.sendClickBlockToController(attackDown);
    this.lastHeld = g.inventory.held();
    // EntityPlayer.updateArmSwingProgress runs in the player update, after this tick's clicks
    this.updateSwing();
  }

  tickIdle() {
    this.updateSwing();
    this.updateEquip();
    if (this.isHitting) this.resetBreaking();
    if (this.player.usingItem && !this.game.screens.current?.allowsMovement) this.stopUsingItem();
  }

  updateSwing() {
    this.prevSwingProgress = this.swingProgress;
    let haste = this.game.effects.get(3), fatigue = this.game.effects.get(4);
    const len = haste ? 6 - (1 + haste.amplifier) : fatigue ? 6 + (1 + fatigue.amplifier) * 2 : 6;
    if (this.swinging) {
      this.swingTicks++;
      if (this.swingTicks >= len) { this.swingTicks = 0; this.swinging = false; }
    } else this.swingTicks = 0;
    this.swingProgress = this.swingTicks / len;
    this.swingLength = len;
  }

  updateEquip() {
    // ItemRenderer.updateEquippedItem
    this.prevEquipProgress = this.equipProgress;
    const held = this.game.inventory.held();
    const same = (a, b) => (!a && !b) || (a && b && a.id === b.id && a.damage === b.damage);
    const flag = same(this._equipped, held);
    if (!this._equipped && !held) { /* nothing */ }
    const f1 = 0.4;
    const f2 = flag ? 1 : 0;
    let f3 = f2 - this.equipProgress;
    if (f3 < -f1) f3 = -f1;
    if (f3 > f1) f3 = f1;
    this.equipProgress += f3;
    if (this.equipProgress < 0.1) this._equipped = held ? copy(held) : null;
    if (flag && held) this._equipped = held;
  }

  // Minecraft.clickMouse
  clickMouse() {
    const g = this.game;
    if (this.leftClickCounter > 0) return;
    this.swing();
    const t = this.target;
    if (!t) {
      if (g.gameMode !== 1) this.leftClickCounter = 10;
      return;
    }
    if (t.type === 'entity') {
      this.attackEntity(t.entity);
    } else if (t.type === 'block') {
      const b = blocks[t.state >> 4];
      if (b && b.id !== 0) this.clickBlock(t, t.face);
    }
  }

  // PlayerControllerMP.attackEntity + client-side EntityPlayer.attackTargetEntityWithCurrentItem. On the client
  // only other players accept the hit (EntityOtherPlayerMP.attackEntityFrom), so only then does sprinting stop,
  // the 0.6 slowdown apply and crit particles appear locally; for mobs the server sends the crit animations.
  attackEntity(e) {
    const g = this.game, pl = this.player;
    g.send(C.useEntity(e.id, 1));
    if (g.gameMode === 3) return;
    if (e.kind === 'item' || e.kind === 'xp' || e.kind === 'arrow') return; // canAttackWithItem() is false
    if (e.kind !== 'player') return;
    const held = g.inventory.held();
    let i = g.items.enchantLevel(held, 19); // knockback
    if (pl.sprinting) i++;
    const f1 = g.items.enchantLevel(held, 16) * 1.25; // sharpness vs EnumCreatureAttribute.UNDEFINED
    const crit = pl.fallDistance > 0 && !pl.onGround && !pl.isOnLadder(g.world) && !pl.inWater && !g.effects.has(15) && !pl.ridingEntity;
    if (i > 0) {
      pl.motionX *= 0.6;
      pl.motionZ *= 0.6;
      pl.sprinting = false;
    }
    if (crit) g.particles.crit(e);
    if (f1 > 0) g.particles.magicCrit(e);
  }

  _holdingCreativeSword() {
    const g=this.game,held=g.inventory.held();
    return !!(g.gameMode === 1 && held && [267, 268, 272, 276, 283].includes(held.id));
  }

  // Do not ask the server to mine with a Creative sword. Adjacent fire still
  // uses START_DESTROY_BLOCK so extinguishing remains synchronized.
  _creativeSwordBlocksMining(pos,face) {
    if(!this._holdingCreativeSword())return false;
    const d=FACE_DIR[face]||[0,1,0],st=this.game.world.getState(pos.x+d[0],pos.y+d[1],pos.z+d[2]);
    return blocks[st >> 4]?.name!=='fire';
  }

  // PlayerControllerMP.clickBlock
  clickBlock(t, face) {
    const g = this.game;
    const pos = { x: t.x, y: t.y, z: t.z };
    if(g.gameMode===3||g.gameMode===2&&!adventureAllows(g,g.inventory.held(),'CanDestroy',pos))return false;
    if(this._creativeSwordBlocksMining(pos,face)){this.resetBreaking();return false;}
    if (g.gameMode === 1) {
      g.sendBlockDig(0, pos.x, pos.y, pos.z, face);
      if (!this._extinguishFire(pos, face)) this.destroyBlockClient(pos);
      this.blockHitDelay = 5;
      return;
    }
    if (!this.isHitting || !this._isHittingPos(pos)) {
      if (this.isHitting) g.sendBlockDig(1, this.curBlock.x, this.curBlock.y, this.curBlock.z, face);
      g.sendBlockDig(0, pos.x, pos.y, pos.z, face);
      const state = g.world.getState(pos.x, pos.y, pos.z);
      const b = blocks[state >> 4];
      const notAir = (b && b.id !== 0) || !!this._nativeBlock263At(pos);
      if (notAir && this.relativeHardness(b, pos) >= 1) {
        this.destroyBlockClient(pos);
      } else {
        this.isHitting = true;
        this.curBlock = pos;
        this.curFace = face;
        this.curDamage = 0;
        this.prevDamage = 0;
        this.stepSoundCounter = 0;
        this._hitItem = g.inventory.held();
      }
    }
  }

  _isHittingPos(pos) {
    const c = this.curBlock;
    const held = this.game.inventory.held();
    const sameItem = (!held && !this._hitItem) || (held && this._hitItem && held.id === this._hitItem.id && held.damage === this._hitItem.damage);
    return c && c.x === pos.x && c.y === pos.y && c.z === pos.z && sameItem;
  }

  // Native 26.3 block at a position: the live row for its real block name when
  // the chunk stores native sections, else null (legacy chunks keep the 1.8
  // path unchanged).
  _nativeBlock263At(pos) {
    const g = this.game;
    if (!pos || !g || !g.world || typeof g.world.getState263 !== 'function') return null;
    let st = 0;
    try { st = g.world.getState263(pos.x, pos.y, pos.z) | 0; } catch { return null; }
    if (!st) return null;
    let blk = null;
    try { blk = blockForState(st); } catch { blk = null; }
    if (!blk || !blk.name || blk.name === 'air') return null;
    // Live row from the core block table (rich rows carry name263); the
    // module bundle must not import live263.js directly.
    let row = null;
    if (Array.isArray(blocks)) {
      for (const r of blocks) if (r && r.name263 === blk.name) { row = r; break; }
      if (!row) for (const r of blocks) if (r && r.name === blk.name) { row = r; break; }
    }
    if (row) return row;
    return {
      name: blk.name, name263: blk.name, hardness: blk.hardness,
      tool: 'none', harvestLevel: -1, requiresTool: undefined,
    };
  }

  // Block.getPlayerRelativeBlockHardness
  // Block.getPlayerRelativeBlockHardness + EntityPlayer.getDigSpeed, in float like vanilla (the break progress sums
  // these floats, so the tick a block breaks on matches)
  relativeHardness(b, pos = null) {
    const g = this.game, f32 = Math.fround;
    // Native 26.3 path: read the real block name and use the tag-driven
    // speed / harvest rules (Items.miningInfo263). Legacy chunks pass pos but
    // _nativeBlock263At returns null, so they stay on the 1.8 path.
    const nativeDef = pos ? this._nativeBlock263At(pos) : null;
    const hardness = f32(nativeDef ? nativeDef.hardness : (b ? b.hardness : 0));
    if (hardness < 0) return 0;
    if (hardness === 0) return Infinity;
    const held = g.inventory.held();
    let info = null;
    let f;
    if (nativeDef) {
      info = g.items.miningInfo263(held, nativeDef);
      f = f32(info.speed);
    } else {
      f = f32(g.items.strVsBlock(held, b, { legacy: true }));
    }
    if (f > 1) {
      const eff = g.items.enchantLevel(held, 32);
      if (eff > 0 && held) f = f32(f + (eff * eff + 1));
    }
    const haste = g.effects.get(3);
    if (haste) f = f32(f * f32(1 + f32((haste.amplifier + 1) * f32(0.2))));
    const fatigue = g.effects.get(4);
    if (fatigue) f = f32(f * f32([0.3, 0.09, 0.0027][fatigue.amplifier] ?? 8.1e-4));
    if (this._eyesInWater() && !this._aquaAffinity() && !g.effects.has(29)) f = f32(f / 5);
    // B4d2: conduit power grants haste-II-equivalent mining speed underwater
    if (g.effects.has(29) && this._eyesInWater()) f = f32(f * 1.4);
    if (!this.player.onGround) f = f32(f / 5);
    const canHarvest = nativeDef ? info.canHarvest : g.items.canHarvest(held, b, { legacy: true });
    return f32(f32(f / hardness) / (canHarvest ? 30 : 100));
  }

  // Entity.isInsideOfMaterial(WATER): the eyes (EntityPlayer.getEyeHeight) below the water surface
  _eyesInWater() {
    const g = this.game, pl = this.player;
    let eye = g.sleeping ? Math.fround(0.2) : Math.fround(1.62);
    if (pl.sneaking) eye = Math.fround(eye - Math.fround(0.08));
    const d = pl.y + eye;
    const x = Math.floor(pl.x), y = Math.floor(d), z = Math.floor(pl.z);
    const st = g.world.getState(x, y, z), b = blocks[st >> 4];
    if (!b || !b.isWater) return false;
    const lvl = st & 15;
    const f = Math.fround(Math.fround(((lvl >= 8 ? 0 : lvl) + 1) / 9) - Math.fround(0.11111111));
    return d < Math.fround(Math.fround(y + 1) - f);
  }

  // EnchantmentHelper.getAquaAffinityModifier: Aqua Affinity on any armour piece
  _aquaAffinity() {
    const g = this.game;
    return g.inventory.armor.some((it) => it && g.items.enchantLevel(it, 6) > 0);
  }

  // Minecraft.sendClickBlockToController (leftClickCounter is decremented once per tick before the clicks)
  sendClickBlockToController(leftDown) {
    const g = this.game;
    if (!leftDown) this.leftClickCounter = 0;
    if (this.leftClickCounter <= 0 && !this.player.usingItem) {
      const t = this.target;
      if (leftDown && t && t.type === 'block') {
        const b = blocks[g.world.getState(t.x, t.y, t.z) >> 4];
        if (((b && b.id !== 0) || this._nativeBlock263At(t)) && this.onPlayerDamageBlock(t, t.face)) {
          g.particles.blockHit(t.x, t.y, t.z, t.face);
          this.swing();
        }
      } else this.resetBreaking();
    }
  }

  onPlayerDamageBlock(t, face) {
    const g = this.game;
    const pos = { x: t.x, y: t.y, z: t.z };
    if(g.gameMode===3||g.gameMode===2&&!adventureAllows(g,g.inventory.held(),'CanDestroy',pos))return false;
    if (this.blockHitDelay > 0) { this.blockHitDelay--; return true; }
    if(this._creativeSwordBlocksMining(pos,face)){this.resetBreaking();return false;}
    if (g.gameMode === 1) {
      this.blockHitDelay = 5;
      g.sendBlockDig(0, pos.x, pos.y, pos.z, face);
      if (!this._extinguishFire(pos, face)) this.destroyBlockClient(pos);
      return true;
    }
    if (g.gameMode === 3) return false;
    if (this._isHittingPos(pos)) {
      const state = g.world.getState(pos.x, pos.y, pos.z);
      const b = blocks[state >> 4];
      if ((!b || b.id === 0) && !this._nativeBlock263At(pos)) { this.isHitting = false; return false; }
      this.prevDamage = this.curDamage;
      this.curDamage = Math.fround(this.curDamage + this.relativeHardness(b, pos)); // curBlockDamageMP is a float
      if (this.stepSoundCounter % 4 === 0) g.sound.playBlockHit(pos.x, pos.y, pos.z, state);
      this.stepSoundCounter++;
      if (this.curDamage >= 1) {
        this.isHitting = false;
        g.sendBlockDig(2, pos.x, pos.y, pos.z, face);
        this.destroyBlockClient(pos);
        this.curDamage = 0;
        this.prevDamage = 0;
        this.stepSoundCounter = 0;
        this.blockHitDelay = 5;
      }
      return true;
    }
    this.clickBlock(t, face);
    return true;
  }

  resetBreaking() {
    if (this.isHitting && this.curBlock) {
      this.game.sendBlockDig(1, this.curBlock.x, this.curBlock.y, this.curBlock.z, this.curFace || 0);
    }
    this.isHitting = false;
    this.curDamage = 0;
    this.prevDamage = 0;
  }

  // PlayerControllerMP.onPlayerDestroyBlock
  destroyBlockClient(pos) {
    const g = this.game;
    const held = g.inventory.held();
    if (this._holdingCreativeSword()) return false;
    const state = g.world.getState(pos.x, pos.y, pos.z);
    const b = blocks[state >> 4];
    if (!b || b.id === 0) return false;
    g.particles.blockBreak(pos.x, pos.y, pos.z, state);
    g.sound.playBlockBreak(pos.x, pos.y, pos.z, state);
    g.world.setState(pos.x, pos.y, pos.z, 0);
    // Doors/double plants/beds: the other half goes too (server will confirm)
    if (b.isDoor) {
      const other = (state & 15) & 8 ? pos.y - 1 : pos.y + 1;
      if ((g.world.getState(pos.x, other, pos.z) >> 4) === b.id) g.world.setState(pos.x, other, pos.z, 0);
    }
    if (g.gameMode !== 1 && held && g.items.isDamageable(held)) {
      held.damage++;
      if (held.damage > g.items.maxDurability(held.id)) {
        g.inventory.setHeld(null);
        g.sound.playAtPlayer('random.break', 0.8, 0.8 + Math.random() * 0.4);
      }
    }
    // vanilla moves currentBlock below the world instead of clearing it; isHitting may still be true here (an
    // insta-broken block while another was being hit), and the next click aborts that position
    this.curBlock = { x: this.curBlock.x, y: -1, z: this.curBlock.z };
    return true;
  }

  onBlockChange(pos, state) {
    reconcileDoorPair(this,pos,state,(group,state)=>(state>>4)===(group.entries[0].previous>>4)&&((state&4)!==0)===group.opening);
  }

  _extinguishFire(pos, face) {
    const g = this.game;
    const d = FACE_DIR[face] || [0, 1, 0];
    const x = pos.x + d[0], y = pos.y + d[1], z = pos.z + d[2];
    const b = blocks[g.world.getState(x, y, z) >> 4];
    if (!b || b.name !== 'fire') return false;
    g.sound.onWorldEvent({ effectId: 1009, location: { x, y, z }, data: 0 });
    g.world.setState(x, y, z, 0);
    return true;
  }

  // ItemRenderer.resetEquippedProgress(2): the held item dips and comes back up
  resetEquipped() { this.equipProgress = 0; }

  // Minecraft.rightClickMouse
  rightClickMouse() {
    const g = this.game;
    if (this.isHitting) return;
    this.rightClickDelay = 4;
    const held = g.inventory.held();
    // 26.3 chest boats: use/right-click while riding opens the 27-slot chest,
    // even though the crosshair still targets the world (use_entity mouse 0).
    const rideUse = ridingChestBoatUse263(g);
    if (rideUse) {
      g.send(C.useEntity(rideUse.target, rideUse.mouse));
      this.swing();
      return;
    }
    let useItem = true;
    const t = this.target;
    if (t && t.type === 'entity') {
      const e = t.entity;
      // Modding API: a mod can take a right-click on an entity (a creature
      // battle, a capture ball) before the vanilla interact packet. A true
      // return consumes the click, so no interact packet is sent.
      if (runUseEntityHooks(e, { sneaking: !!this.player.sneaking, held: held ? { ...held } : null })) {
        useItem = false;
        this.swing();
      } else {
        // isPlayerRightClickingOnEntity: INTERACT_AT + INTERACT; armor stands
        // (not markers) accept interact_at only. 26.3 boats/carts/frames/knots
        // and lead/shears routing follow rightClickDecision263.
        const decision = rightClickDecision263(g, t, held);
        for (const pk of decision.packets) {
          if (pk.mouse === 2) g.send(C.useEntity(pk.target, 2, pk.x, pk.y, pk.z));
          else g.send(C.useEntity(pk.target, pk.mouse));
        }
        useItem = decision.useItem;
        if (decision.swing) this.swing();
        // EntityMinecartCommandBlock.interactFirst
        if (e.kind === 'minecart' && e.cartType === 6) g.openCommandBlock({ entity: e });
      }
    } else if (t && t.type === 'block') {
      const b = blocks[g.world.getState(t.x, t.y, t.z) >> 4];
      if (b && b.id !== 0) {
        const before = held ? held.count : 0;
        // Modding API: a mod block handles its own right-click (a machine
        // starts, shows its speed, takes an item). A true return consumes the
        // click, so no block is placed and no use packet is sent.
        if (runUseBlockHooks(t.x, t.y, t.z, g.world.getState(t.x, t.y, t.z), { face: t.face, sneaking: !!this.player.sneaking })) { useItem = false; this.swing(); }
        else if (this.onPlayerRightClick(t)) { useItem = false; this.swing(); }
        if (!held) return;
        if (held.count <= 0) g.inventory.setHeld(null);
        else if (held.count !== before || g.gameMode === 1) this.resetEquipped();
      }
    }
    if (useItem) {
      const h = g.inventory.held();
      if (h && this.sendUseItem(h)) this.resetEquipped();
    }
  }

  // PlayerControllerMP.onPlayerRightClick
  onPlayerRightClick(t) {
    const g = this.game;
    const held = g.inventory.held();
    const fx = t.hit[0] - t.x, fy = t.hit[1] - t.y, fz = t.hit[2] - t.z;
    const b = blocks[g.world.getState(t.x, t.y, t.z) >> 4];
    let activated = false;
    if (g.gameMode !== 3) {
      if ((!this.player.sneaking || !held) && b && INTERACTIVE.has(b.name) && b.name !== 'iron_door' && b.name !== 'iron_trapdoor') activated = true;
      // BlockCommandBlock.onBlockActivated: tryOpenEditCommandBlock, creative only
      if (activated && b.name === 'command_block' && g.gameMode !== 1) activated = false;
      // ItemBlock.canPlaceBlockOnSide: no packet at all when the block could not go there.
      // Item-3 entities (boat, cart, frame, painting, lead) are never block items,
      // even when a canonical stack carries a small placeholder id.
      if (!activated && held && !otherEntityItemInfo(held) && this._itemBlock(held) && !this._canPlaceBlockOnSide(t, held)) return false;
    }
    g.sendBlockPlace(t.x, t.y, t.z, t.face, held, Math.floor(fx * 16), Math.floor(fy * 16), Math.floor(fz * 16));
    if (activated) {
      if (b.name === 'command_block') g.openCommandBlock({ pos: { x: t.x, y: t.y, z: t.z } });
      if (b.isDoor || b.name === 'trapdoor' || b.name.endsWith('_trapdoor') || b.isFenceGate) this.predictToggle(t, b);
      return true;
    }
    if (g.gameMode === 3) return true;
    if (!held) return false;
    if (g.gameMode === 1) {
      // creative: onItemUse runs but the stack is restored
      const c = held.count, d = held.damage;
      const r = this._onItemUse(t, held);
      held.count = c; held.damage = d;
      return r;
    }
    return this._onItemUse(t, held);
  }

  // Plain items that share a name with a block (wheat is an item, the wheat
  // crop is a block; nether_wart and resin_clump are items too). They must
  // never resolve to the same-named block.
  // Block id an item places: shared ids <256, explicit 26.3 legacyBlockId, a
  // same-named 26.3 block for the 2100..3460 block-item rows, else the
  // post-1.8 N -> N+2100 convention.
  _itemBlockId(itemId) {
    // B3b colored beds place via the 2-block 355 path (placeBed), not ItemBlock
    if (itemId >= 2336 && itemId <= 2351) return -1;
    if (itemId === 3461) return 332; // polished_basalt (pre-26.3 post-1.8 item id)
    if (itemId === 3462) return 308; // dried_kelp_block
    if (itemId === 3463) return 1361; // stone_stairs (free-id fallback for block 1361)
    if (itemId > 0 && itemId < 256) return itemId;
    const g = this.game;
    const row = (g && g.assets && g.assets.itemsById && g.assets.itemsById.get && g.assets.itemsById.get(itemId)) ||
      (g && g.items && g.items.def && g.items.def(itemId)) || null;
    if (row && row.legacyBlockId !== undefined) return row.legacyBlockId | 0;
    // A mod block's creative item uses the block id as its item id, so the
    // player can put the block down straight from the creative tab.
    if (blocks[itemId] && blocks[itemId].modBlock) return itemId;
    if (row && itemId >= 2100 && itemId < 6000) {
      const name = row.name;
      if (name && name !== 'wheat' && name !== 'nether_wart' && name !== 'resin_clump') {
        const nb = blocksByName[name];
        if (nb) return nb.id;
      }
      // Rows in this range without a block name are plain items (dried_kelp,
      // phantom_membrane, totem_of_undying, music discs); do not guess id-2100.
      return -1;
    }
    const b = itemId - 2100;
    return (b >= 200 && b < 4096 && blocks[b]) ? b : -1;
  }

  _itemBlock(held) { return this._itemBlockId(held.id) >= 0; }

  // Block a placer item puts down (ItemBlock or ItemReed-style items)
  _placedBlock(held) {
    if(!held)return null;
    const bid = this._itemBlockId(held.id);
    if (bid >= 0) return blocks[bid];
    const n = { 331: 'redstone_wire', 338: 'reeds', 354: 'cake', 356: 'unpowered_repeater', 379: 'brewing_stand', 380: 'cauldron', 390: 'flower_pot',
      404: 'unpowered_comparator', 287: 'tripwire' }[held.id];
    return n ? blocksByName[n] || null : null;
  }

  _replaceable(st) {
    const b = blocks[st >> 4];
    if (!b || b.id === 0 || b.isLiquid) return true;
    if (b.name === 'snow_layer') return (st & 7) === 0; // one layer
    return /^(tallgrass|deadbush|vine|fire|double_plant)$/.test(b.name);
  }

  // World.canBlockBePlaced (+ Block.canPlaceBlockOnSide basics) at the position the item would use
  _placementPos(t, held) {
    const g = this.game;
    const cur = blocks[g.world.getState(t.x, t.y, t.z) >> 4];
    let face = t.face;
    let p = { x: t.x, y: t.y, z: t.z };
    if(canMergeSlab(g.world,this._placedBlock(held),held,p,t))return {p,face};
    if (cur && cur.name === 'snow_layer' && (g.world.getState(t.x, t.y, t.z) & 7) < 1) face = 1;
    else if (!this._replaceable(g.world.getState(t.x, t.y, t.z))) {
      const d = FACE_DIR[t.face] || [0, 1, 0];
      p = { x: t.x + d[0], y: t.y + d[1], z: t.z + d[2] };
    }
    return { p, face };
  }

  _canPlaceBlockOnSide(t, held) {
    const g = this.game, w = g.world;
    const nb = this._placedBlock(held);
    if (!nb) return false;
    const { p, face } = this._placementPos(t, held);
    if (p.y < -64 || p.y > 319) return false;
    if (!canMergeSlab(w,nb,held,p) && !this._replaceable(w.getState(p.x, p.y, p.z))) return false;
    // entities in the way of a block with a collision box (EntityLivingBase, boats, minecarts, TNT, falling blocks)
    const placed=isSlab(nb)?slabPlacementState(w,nb,held,p,t):(nb.id<<4)|(held.damage&15);
    const boxes=staticCollisionBoxes(placed>>4,placed&15);
    if(boxes.length){
      const hit=b=>placementIntersects(boxes,p,b);
      if (hit(this.player.bb())) return false;
      for (const e of g.entities.all()) {
        if(e.kind==='falling'&&w.getState(Math.floor(e.x),Math.floor(e.y),Math.floor(e.z))===e.blockState)continue;
        if (!['player', 'mob', 'armorstand', 'boat', 'minecart', 'tnt', 'falling'].includes(e.kind)) continue;
        const hw = (e.width || 0) / 2;
        if (hit([e.x - hw, e.y, e.z - hw, e.x + hw, e.y + (e.height || 0), e.z + hw])) return false;
      }
    }
    // support for blocks that need something under them / beside them
    const belowState = w.getState(p.x, p.y - 1, p.z);
    const below = blocks[belowState >> 4];
    const solidBelow = faceSturdy(belowState, 1);
    const n = nb.name;
    if (/^(redstone_wire|unpowered_repeater|unpowered_comparator|carpet|wooden_pressure_plate|stone_pressure_plate|spruce_pressure_plate|birch_pressure_plate|jungle_pressure_plate|acacia_pressure_plate|dark_oak_pressure_plate|light_weighted_pressure_plate|heavy_weighted_pressure_plate|rail|golden_rail|detector_rail|activator_rail|snow_layer|cake)$/.test(n) && !solidBelow) return false;
    if (/^(yellow_flower|red_flower|sapling|tallgrass|double_plant|deadbush)$/.test(n) && !(below && /^(grass|dirt|farmland|sand)$/.test(below.name) && (n !== 'deadbush' || below.name === 'sand'))) return false;
    if (/^(brown_mushroom|red_mushroom)$/.test(n) && !(below && below.opaque)) return false;
    if (n === 'reeds' && !(below && (below.name === 'reeds' || /^(grass|dirt|sand)$/.test(below.name)))) return false;
    if (/^(torch|redstone_torch|lever|stone_button|wooden_button|spruce_button|birch_button|jungle_button|acacia_button|dark_oak_button|ladder|wall_sign|tripwire_hook)$/.test(n)) {
      if (face === 0 && n !== 'lever' && !/button/.test(n)) return false;
      const d = FACE_DIR[face] || [0, 1, 0];
      if (!faceSturdy(w.getState(p.x - d[0], p.y - d[1], p.z - d[2]), face)) return false;
    }
    return true;
  }

  // ItemBoat / ItemMinecart / ItemHangingEntity / lead on a block face: the
  // client only predicts whether the use succeeds (the server places the
  // entity and consumes the stack, so no block state changes here).
  _boatUseTarget263(t) {
    const g = this.game, w = g.world;
    const nameAt = (x, y, z) => { const st = w.getState(x, y, z); const b = blocks[st >> 4]; return b ? b.name : ''; };
    if (isBoatWaterBlockName263(nameAt(t.x, t.y, t.z))) return true;
    const d = FACE_DIR[t.face] || [0, 1, 0];
    const x = t.x + d[0], y = t.y + d[1], z = t.z + d[2];
    return isBoatWaterBlockName263(nameAt(x, y, z)) || isBoatWaterBlockName263(nameAt(x, y - 1, z));
  }

  // Item.onItemUse on the client: whether the click "worked" (decides the swing), with the client-side effects
  _onItemUse(t, held) {
    const g = this.game, w = g.world, id = held.id;
    const eggType = legacyTypeForEggItem(id, held.damage || 0);
    const itemInfo = otherEntityItemInfo(held);
    const unrestricted = LEGACY_UNRESTRICTED_USE.has(id) || (itemInfo && itemInfo.kind === 'cart');
    if(g.gameMode===2&&!eggType&&!unrestricted&&!adventureAllows(g,held,'CanPlaceOn',t))return false;
    const st = w.getState(t.x, t.y, t.z), b = blocks[st >> 4];
    const above = (y) => blocks[w.getState(t.x, y, t.z) >> 4];
    const air = (bb) => !bb || bb.id === 0;
    // 26.3 BrushItem.useOn: right-clicking a block starts the 200-tick use;
    // the server starts brushing on its next ticks and sends block updates.
    const heldName = g.items && typeof g.items.name === 'function' ? g.items.name(held.id) : '';
    const heldDef = g.items && typeof g.items.def === 'function' ? g.items.def(held.id) : null;
    if ((heldName === 'brush' || heldName === 'minecraft:brush' || (heldDef && heldDef.name === 'brush')) && b && b.id !== 0) {
      this.player.usingItem = true;
      this.useTicks = 0;
      return true;
    }
    // Item-3 families (boats, carts, frames, paintings, lead) are never block
    // items, even when a caller hands in a canonical item with a placeholder
    // id; resolve them before the ItemBlock placer path.
    if (itemInfo) {
      switch (itemInfo.kind) {
        case 'boat': return this._boatUseTarget263(t);
        case 'cart': return !!(b && isRailBlockName263(b.name));
        case 'frame':
        case 'painting': return isHangingSideFace263(t.face);
        case 'lead': return !!(b && isFenceBlockName263(b.name));
        case 'fishing_rod': return false; // server casts through the use packet
        case 'lingering_potion': return false; // thrown by rightClickMouse/sendUseItem
        default: break;
      }
    }
    const placer = this._placedBlock(held);
    if (placer) {
      if (!this._canPlaceBlockOnSide(t, held)) return false;
      if (held.count <= 0) return false;
      const { p } = this._placementPos(t, held);
      this._predictPlace(p, held, placer,t);
      // Sound belongs to successful item use, including states left for the server to resolve.
      g.sound.playBlockPlace(p.x, p.y, p.z, (placer.id << 4) | (held.damage & 15));
      held.count--; // the server's slot update follows
      return true;
    }
    if (eggType > 0) return true; // 26.3 named spawn egg returns early on the client
    switch (id) {
      case 259: return true; // flint and steel
      case 295: case 361: case 362: case 391: case 392: // seeds / carrot / potato
        return t.face === 1 && b && b.name === 'farmland' && air(above(t.y + 1));
      case 372: return t.face === 1 && b && b.name === 'soul_sand' && air(above(t.y + 1));
      case 324: case 330: case 427: case 428: case 429: case 430: case 431: // doors
        return t.face === 1 && air(above(t.y + 1)) && air(above(t.y + 2)) && !!(b && b.opaque);
      case 355: return t.face === 1 && air(above(t.y + 1)); // bed
      case 2336: case 2337: case 2338: case 2339: case 2340: case 2341: case 2342: case 2343:
      case 2344: case 2345: case 2346: case 2347: case 2348: case 2349: case 2350: case 2351:
        return t.face === 1 && air(above(t.y + 1)); // B3b colored beds (same rule)
      case 323: case 425: case 397: return t.face !== 0 && !!(b && b.material !== 'plant' && b.boundingBox === 'block'); // sign, banner, skull
      case 328: case 342: case 343: case 407: case 408: case 422: return !!(b && /rail$/.test(b.name)); // minecarts
      case 383: return true; // spawn egg returns early on the client
      case 401: return false; // 1.8.9 ItemFirework succeeds only on the server
      case 389: case 321: return t.face >= 2; // item frame, painting
      case 416: return t.face !== 0; // armor stand
      case 290: case 291: case 292: case 293: case 294: // hoes
        return t.face !== 0 && air(above(t.y + 1)) && !!(b && (b.name === 'grass' || b.name === 'dirt'));
      case 351: return held.damage === 15 && !!(b && /^(sapling|wheat|carrots|potatoes|pumpkin_stem|melon_stem|grass|tallgrass|double_plant|brown_mushroom|red_mushroom|cocoa)$/.test(b.name));
      case 381: return !!(b && b.name === 'end_portal_frame' && !((st & 15) & 4)); // eye of ender into a frame
      default: return false;
    }
  }

  // ItemBlock.onItemUse sets the block on the client right away; only for blocks whose placed state is just
  // the item damage (no facing / orientation logic), the server's block change follows either way
  _predictPlace(p, held, nb,context=this.target) {
    if (!this._itemBlock(held)) return;
    if(isSlab(nb)&&context){const state=slabPlacementState(this.game.world,nb,held,p,context);this.game.world.setState(p.x,p.y,p.z,state);return;}
    const SIMPLE = /^(stone|grass|dirt|cobblestone|planks|sand|gravel|gold_ore|iron_ore|coal_ore|sponge|glass|lapis_ore|lapis_block|sandstone|wool|gold_block|iron_block|brick_block|tnt|bookshelf|mossy_cobblestone|obsidian|diamond_ore|diamond_block|crafting_table|snow|ice|clay|netherrack|soul_sand|glowstone|stonebrick|melon_block|mycelium|nether_brick|end_stone|redstone_lamp|emerald_ore|emerald_block|redstone_block|quartz_ore|stained_hardened_clay|stained_glass|slime|barrier|prismarine|sea_lantern|hardened_clay|coal_block|packed_ice|red_sandstone|noteblock|concrete|concrete_powder|purpur_block|purpur_pillar|purpur_stairs|purpur_slab|prismarine_stairs|prismarine_slab|conduit|smooth_stone|smooth_sandstone|smooth_quartz|smooth_red_sandstone|stripped_oak_log|stripped_spruce_log|stripped_birch_log|stripped_jungle_log|stripped_acacia_log|stripped_dark_oak_log|tube_coral_block|brain_coral_block|bubble_coral_block|fire_coral_block|horn_coral_block|dead_tube_coral_block|dead_brain_coral_block|dead_bubble_coral_block|dead_fire_coral_block|dead_horn_coral_block|end_bricks|grass_path|frosted_ice|magma|nether_wart_block|red_nether_bricks|bone_block|structure_block|shulker_box)$/;
    if (!SIMPLE.test(nb.name)) return;
    let meta = held.damage & 15;
    if (/^(stone|dirt|planks|sand|sandstone|wool|stonebrick|stained_hardened_clay|stained_glass|prismarine|red_sandstone|sponge|concrete|concrete_powder|purpur_pillar|bone_block|shulker_box)$/.test(nb.name) === false) meta = 0;
    this.game.world.setState(p.x, p.y, p.z, (nb.id << 4) | meta);
  }

  // Doors, trapdoors and gates toggle instantly client-side in vanilla
  predictToggle(t, b) {
    const g = this.game;
    let { x, y, z } = t;
    let st = g.world.getState(x, y, z);
    if (b.isDoor && ((st & 15) & 8)) { y -= 1; st = g.world.getState(x, y, z); }
    const meta = (st & 15) ^ 4;
    const predicted=((st>>4)<<4)|meta;
    if(b.isDoor){const upper=g.world.getState(x,y+1,z),entries=[{x,y,z,previous:st,predicted,confirms:true}];if((upper>>4)===(st>>4))entries.push({x,y:y+1,z,previous:upper,predicted:upper,confirms:false});predictDoorPair(this,entries,!!(meta&4),false);}else g.world.setState(x,y,z,predicted);
    const opening = !!(meta & 4);
    const sound = toggleSoundEvent263(b, opening) || (opening ? 'block.wooden_door.open' : 'block.wooden_door.close');
    const pitch = Math.random() * 0.1 + 0.9;
    if (typeof g.sound.playSound263 === 'function') g.sound.playSound263(sound, x + 0.5, y + 0.5, z + 0.5, 1, pitch);
    else g.sound.play(sound, x + 0.5, y + 0.5, z + 0.5, 1, pitch);
  }

  // PlayerControllerMP.sendUseItem: true when Item.onItemRightClick changed the stack (the item then dips)
  sendUseItem(held) {
    const g = this.game;
    if (g.gameMode === 3) return false;
    if (held.id === 386) {
      // ItemWritableBook opens the editor client-side
      import('../gui/screens/book.js').then((m) => g.screens.open(new m.BookScreen(g, held, true)));
    }
    g.sendBlockPlace(-1, -1, -1, 255, held, 0, 0, 0);
    const action = g.items.useAction(held);
    if (action !== 'none') {
      // ItemFood.onItemRightClick -> EntityPlayer.canEat(alwaysEdible): hungry (golden apples always) and not
      // invulnerable, so nothing is eaten in creative or spectator
      const canEat = (held.id === 322 || g.food < 20) && !this.player.invulnerable;
      const food = action === 'eat' && !canEat;
      if (!food) {
        this.player.usingItem = true;
        this.consumeSnapshot=action==='eat'||action==='drink'?copy(held):null;
        this.useTicks = 0;
      }
    }
    if (isFishingRodItem263(held)) this.swing(); // ItemFishingRod swings the arm itself
    const survival = g.gameMode !== 1;
    const t = this.target;
    const lookingAtFrame = t && t.type === 'block' && blocks[t.state >> 4] && blocks[t.state >> 4].name === 'end_portal_frame';
    const thrown = [332, 344, 368, 384].includes(held.id) || (held.id === 373 && (held.damage & 16384)) || (held.id === 381 && !lookingAtFrame) || isLingeringPotionItem263(held);
    if (thrown) {
      if (survival) {
        held.count--;
        if (held.count <= 0) g.inventory.setHeld(null);
      }
      return true;
    }
    // armour equips itself when that slot is empty
    if (held.id >= 298 && held.id <= 317) {
      const slot = 3 - ((held.id - 298) % 4);
      if (!g.inventory.armor[slot]) return true;
    }
    return false;
  }

  // The server's completion status also emits the final use effect locally.
  finishItemUse() {
    const item=this.consumeSnapshot;this.consumeSnapshot=null;
    this.useTicks = 0;
    if(item)consumeEffect(this.game,item,16);
  }

  stopUsingItem() {
    const g = this.game;
    g.sendBlockDig(5, 0, 0, 0, 0);
    this.player.usingItem = false;
    this.useTicks = 0;
    this.consumeSnapshot = null;
  }

  middleClick() {
    const g = this.game;
    const t = this.target;
    if (!t) return;
    let item = null;
    if (t.type === 'block') {
      const st = t.state;
      item = pickBlockItem(st, g);
    } else if (t.type === 'entity') {
      const e = t.entity;
      item = pickStackForOtherEntity263(e);
      if (!item && e.kind === 'mob' && e.type) item = { id: 383, count: 1, damage: e.type };
    }
    if (!item) return;
    const inv = g.inventory;
    // Already in hotbar?
    for (let i = 0; i < 9; i++) {
      const s = inv.main[i];
      if (s && s.id === item.id && (s.damage === item.damage || item.id === 383 && false)) { g.selectSlot(i); return; }
    }
    if (g.gameMode !== 1) {
      // Survival: swap from main inventory if present
      for (let i = 9; i < 36; i++) {
        const s = inv.main[i];
        if (s && s.id === item.id && s.damage === item.damage) {
          inv.click.call(inv, i, g.heldSlot, 2);
          return;
        }
      }
      return;
    }
    // Creative: put the item into the current hotbar slot (or the first empty one)
    let slot = g.heldSlot;
    if (inv.main[slot]) {
      for (let i = 0; i < 9; i++) if (!inv.main[i]) { slot = i; break; }
    }
    item.count = 1;
    inv.main[slot] = item;
    g.selectSlot(slot);
    g.sendCreativeSlot(36 + slot, item);
  }

  dropItem(all) {
    const g = this.game;
    const held = g.inventory.held();
    if (!held || g.gameMode === 3) return;
    g.sendBlockDig(all ? 3 : 4, 0, 0, 0, 0);
    if (all) g.inventory.setHeld(null);
    else { held.count--; if (held.count <= 0) g.inventory.setHeld(null); }
    this.swing();
  }

  setRemoteBreak(entityId, pos, stage) {
    if (stage < 0 || stage > 9) this.remoteBreaks.delete(entityId);
    else this.remoteBreaks.set(entityId, { pos, stage, time: this.game.ticks });
  }

  // Light for the crack overlay: the brightest sky and block light around the block (its exposed faces)
  _lightAround(p) {
    const w = this.game.world;
    let sky = 0, block = 0;
    for (const [dx, dy, dz] of [[0, 0, 0], [0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]) {
      sky = Math.max(sky, w.getSkyLight(p.x + dx, p.y + dy, p.z + dz));
      block = Math.max(block, w.getBlockLight(p.x + dx, p.y + dy, p.z + dz));
    }
    return { sky, block };
  }

  renderSelection(partial) {
    const g = this.game;
    const r = g.renderer;
    this.updateTarget(partial);
    const t = this.target;
    if (t && t.type === 'block' && !g.hideGui && g.gameMode !== 3) {
      const b = t.box;
      r.setOutline([t.x + b[0], t.y + b[1], t.z + b[2], t.x + b[3], t.y + b[4], t.z + b[5]]);
    } else r.setOutline(null);
    const entries = new Map();
    const add = (pos, stage) => {
      if (stage < 0) return;
      const key = `${pos.x},${pos.y},${pos.z}`, previous = entries.get(key);
      if (!previous || stage > previous.stage) entries.set(key, {pos, stage,
        state: g.world.getState(pos.x, pos.y, pos.z), light: this._lightAround(pos)});
    };
    for (const rb of this.remoteBreaks.values()) {
      const p = g.player;
      if (g.ticks - rb.time > 400 || (p && (p.x-rb.pos.x)**2 + (p.y-rb.pos.y)**2 + (p.z-rb.pos.z)**2 > 1024)) continue;
      add(rb.pos, rb.stage);
    }
    // Native destruction stages change on simulation ticks, without frame interpolation.
    if (this.isHitting && this.curBlock.y >= (g.world.minY ?? 0)) add(this.curBlock, Math.floor(this.curDamage * 10) - 1);
    r.setBreakProgresses([...entries.values()]);
  }
}

// Block.getPickBlock -> item for a block state
export function pickBlockItem(state, game) {
  let id = state >> 4;
  // post-1.8 convention: block N >= 200 is picked as item N + 2100
  if (id >= 200) id += 2100;
  const m = state & 15, b = blocks[state >> 4];
  if (!b || id === 0) return null;
  // B4e: wall fans have no item form (vanilla): pick gives the floor-fan item
  // (live 309-313 -> 2368-2372, dead 314-318 -> 2373-2377, i.e. block + 2059)
  if ((state >> 4) >= 309 && (state >> 4) <= 318) return { id: (state >> 4) + 2059, count: 1, damage: 0 };
  const map = {
    wooden_door: 324, iron_door: 330, spruce_door: 427, birch_door: 428, jungle_door: 429, acacia_door: 430, dark_oak_door: 431,
    standing_sign: 323, wall_sign: 323, reeds: 338, cake: 354, bed: 355, unpowered_repeater: 356, powered_repeater: 356,
    unpowered_comparator: 404, powered_comparator: 404, brewing_stand: 379, cauldron: 380, flower_pot: 390, skull: 397,
    redstone_wire: 331, wheat: 295, carrots: 391, potatoes: 392, nether_wart: 372, pumpkin_stem: 361, melon_stem: 362,
    cocoa: 351, tripwire: 287, standing_banner: 425, wall_banner: 425, lit_furnace: 61, lit_redstone_ore: 73,
    unlit_redstone_torch: 76, lit_redstone_lamp: 123, lit_pumpkin: 91, double_stone_slab: 44, double_wooden_slab: 126,
    double_stone_slab2: 182, piston_head: 33, redstone_lamp: 123, daylight_detector_inverted: 151, farmland: 3,
  };
  if (map[b.name] !== undefined) {
    let damage = 0;
    if (b.name === 'cocoa') damage = 3;
    if (b.name === 'double_stone_slab' || b.name === 'double_wooden_slab' || b.name === 'double_stone_slab2') damage = m & 7;
    return { id: map[b.name], count: 1, damage };
  }
  let damage = 0;
  const keepMeta = new Set(['stone', 'dirt', 'planks', 'sand', 'wool', 'stained_glass', 'stained_glass_pane', 'stained_hardened_clay', 'carpet',
    'red_flower', 'tallgrass', 'monster_egg', 'stonebrick', 'sandstone', 'red_sandstone', 'cobblestone_wall', 'prismarine', 'sponge', 'anvil',
    'concrete', 'concrete_powder', 'shulker_box']);
  if (keepMeta.has(b.name)) damage = b.name === 'anvil' ? (m >> 2) : m;
  if (b.name === 'log' || b.name === 'leaves' || b.name === 'sapling' || b.name === 'purpur_pillar' || b.name === 'bone_block') damage = m & 3;
  if (b.name === 'log2' || b.name === 'leaves2') damage = m & 1;
  if (b.name === 'stone_slab' || b.name === 'wooden_slab' || b.name === 'stone_slab2' || b.name === 'purpur_slab' || b.name === 'prismarine_slab') damage = m & 7;
  if (b.name === 'double_plant') damage = m & 7;
  if (b.name === 'quartz_block') damage = m >= 2 ? 2 : m;
  return { id, count: 1, damage };
}
