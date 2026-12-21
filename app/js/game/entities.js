import { tickDroppedItem } from './dropped-item.js';
import{pickupVisual,pickupPosition,tickPickupVisuals}from'./item-pickup.js';
import {isSquid,initSquid,tickSquid,squidInWater} from './squid-animation.js';
import {detachRemovedEntities} from './riding-lifecycle.js';
import {placeLeashKnot} from './leash-knot.js';
import { tickFallingBlock } from './falling-block.js';
import { tickEntityEffects, tickDragonDeath, isDragon } from '../render/entity-effects.js';
// Client-side entity tracking (positions, interpolation, metadata, animation state).
import { simplify } from '../protocol/nbt.js';
import { blocks } from '../world/blocks.js';
import {
  entity263FieldsFromPacket, boatFromPacket263, cartFromPacket263, frameFromPacket263,
  frameBox263, bobberFromPacket263, leashKnotFromPacket263, paintingFromPacket263,
  paintingVariantInfo263, cloudFromPacket263, cloudRadiusUpdate263, displayFromPacket263, applyDisplayUpdate263,
  normalizeLeashHolder263, metadataEntityName263, mobEntityName263, objectEntityName263,
  unpackDisplayBrightness263, blockStateValue263, itemDisplayContext263, applyDisplayMetaPatch263,
  normalizeBillboard263, normalizeTransformation263, textJson263, componentPlainText263,
} from './other-entities263.js';
import {
  entityMetaField263, metadataFieldAlias263, POSE_NAMES263, POSE263,
} from '../world/entityMetadata263.js';
import { getEntity263ByName } from '../world/entities263.js';

// Entity.moveEntity / EntityLivingBase.collideWithNearbyEntities / applyEntityCollision (1.8.9).
// The docs call this the native nearby living-entity collision impulse and note that player
// collision rules are a 1.9+ feature: 1.8.9 keeps this older rule, so these are its constants.
// Spectators (noClip), sleeping, riding and coincident centres are excluded, as the note lists.
export const PUSH_MIN = 0.01;              // applyEntityCollision: d2 >= 0.009999999776482582
const PUSH_SCALE = Math.fround(0.05);      // d0 *= 0.05000000074505806F
const PUSH_EXPAND = Math.fround(0.2);      // boundingBox.expand(0.20000000298023224, 0, 0.20000000298023224)

// EntityLivingBase.canBePushed: !isDead. EntityItem, arrows, boats and exp orbs return false.
export function canBePushed(e) {
  if (!e || e.dead) return false;
  if (e.kind !== 'mob' && e.kind !== 'player' && e.kind !== 'armorstand') return false;
  return !e.noClip;
}

// Entity.applyEntityCollision. Returns the velocity pair both bodies gain, or null when the
// centres are too close (coincident centres push nothing).
export function entityCollisionImpulse(ax, az, bx, bz, aReduction = 0) {
  const dx = bx - ax, dz = bz - az;
  let d2 = Math.max(Math.abs(dx), Math.abs(dz)); // MathHelper.abs_max
  if (!(d2 >= PUSH_MIN)) return null;
  d2 = Math.fround(Math.sqrt(d2));               // MathHelper.sqrt_double is a float
  let ux = dx / d2, uz = dz / d2;
  let d3 = 1 / d2;
  if (d3 > 1) d3 = 1;
  ux *= d3 * PUSH_SCALE * (1 - aReduction);
  uz *= d3 * PUSH_SCALE * (1 - aReduction);
  return { ax: -ux, az: -uz, bx: ux, bz: uz };
}

// Applies the pair to two bodies in place. Riding in either direction pushes nothing.
export function applyEntityCollision(a, b) {
  if (!canBePushed(a) || !canBePushed(b)) return null;
  if (a.riding >= 0 || b.riding >= 0) return null;
  if (a.riding === b.id || b.riding === a.id) return null;
  const imp = entityCollisionImpulse(a.x, a.z, b.x, b.z, a.entityCollisionReduction ?? 0);
  if (!imp) return null;
  a.motionX += imp.ax; a.motionZ += imp.az;
  b.motionX += imp.bx; b.motionZ += imp.bz;
  return imp;
}

export function pushSearchBox(bb) {
  return [bb[0] - PUSH_EXPAND, bb[1], bb[2] - PUSH_EXPAND, bb[3] + PUSH_EXPAND, bb[4], bb[5] + PUSH_EXPAND];
}

export function bodyBox(e) {
  const hw = (e.width || 0.6) / 2;
  return [e.x - hw, e.y, e.z - hw, e.x + hw, e.y + (e.height || 1.8), e.z + hw];
}

const MOB_SIZES = {
  50: [0.6, 1.7, 1.445], 51: [0.6, 1.99, 1.74], 52: [1.4, 0.9, 0.65], 53: [3.6, 12, 10.44], 54: [0.6, 1.95, 1.74], 55: [0.52, 0.52, 0.325],
  56: [4, 4, 2.6], 57: [0.6, 1.95, 1.79], 58: [0.6, 2.9, 2.55], 59: [0.7, 0.5, 0.45], 60: [0.4, 0.3, 0.13], 61: [0.6, 1.8, 1.53],
  62: [0.52, 0.52, 0.325], 63: [16, 8, 6.8], 64: [0.9, 3.5, 2.975], 65: [0.5, 0.9, 0.45], 66: [0.6, 1.95, 1.62], 67: [0.4, 0.3, 0.13],
  68: [0.85, 0.85, 0.425],
  90: [0.9, 0.9, 0.765], 91: [0.9, 1.3, 1.235], 92: [0.9, 1.4, 1.3], 93: [0.4, 0.7, 0.644],
  94: [0.8, 0.8, 0.4], 95: [0.6, 0.85, 0.68], 96: [0.9, 1.4, 1.3], 97: [0.7, 1.9, 1.7], 98: [0.6, 0.7, 0.595],
  99: [1.4, 2.7, 2.295], 100: [1.396484, 1.6, 1.52], 101: [0.49, 0.6, 0.59], 120: [0.6, 1.95, 1.62],
  102: [1.2, 0.4, 0.34], 103: [0.6, 1.95, 1.74],
  104: [0.9, 0.5, 0.175], 105: [0.5, 0.3, 0.195], 106: [0.7, 0.4, 0.26],
  107: [0.7, 0.7, 0.455], 108: [0.5, 0.4, 0.26], 109: [0.9, 0.6, 0.3],
  110: [0.6, 1.95, 1.74], 111: [0.6, 1.99, 1.74], 112: [1.4, 1.4, 1.19],
  113: [0.6, 1.95, 1.6575], 114: [0.6, 1.95, 1.6575], 115: [0.4, 0.8, 0.51875], 116: [0.9, 1.87, 1.7765],
  117: [0.5, 0.9, 0.54],
  // 26.3 mobs (real 26.3 width, height, eye height)
  121: [0.35, 0.6, 0.36], 122: [0.7, 0.65, 0.26], 123: [0.75, 0.42, 0.2751],
  124: [0.55, 0.5, 0.3], 125: [0.6, 1.99, 1.74], 126: [0.6, 1.77, 1.3452],
  127: [1.7, 2.375, 2.275], 128: [1.7, 2.375, 2.275], 129: [0.6, 0.7, 0.35],
  130: [0.49, 0.98, 0.8125], 131: [0.9, 2.7, 2.3], 132: [1.9975, 1.9975, 0.99875],
  133: [0.6, 0.7, 0.4], 134: [0.5, 0.5, 0.425], 135: [4, 4, 2.6],
  136: [0.8, 0.8, 0.4], 137: [0.9, 1.3, 1.105], 138: [1.396484, 1.4, 1.19],
  139: [0.6, 1.95, 1.6575], 140: [1.396484, 1.6, 1.52], 141: [0.875, 0.95, 0.2751],
  142: [1.3, 1.25, 1.0625], 143: [0.6, 1.99, 1.74], 144: [0.6, 1.95, 1.79],
  145: [0.6, 1.95, 1.79], 146: [0.6, 1.95, 1.6575], 147: [1.95, 2.2, 1.87],
  148: [1.396484, 1.6, 1.52], 149: [1.9, 1.75, 1.05], 150: [0.9, 1.7, 1.445],
  151: [0.49, 0.49, 0.175], 152: [0.4, 0.3, 0.195], 153: [0.9, 1.87, 1.7765],
  154: [0.6, 1.95, 1.62], 155: [0.9, 2.9, 2.465], 156: [0.7, 2.4, 2.1],
  157: [1.396484, 1.4, 1.19], 158: [0.875, 0.95, 0.2751], 159: [0.6, 1.95, 1.74],
};
const MOB_NAMES = {
  50: 'Creeper', 51: 'Skeleton', 52: 'Spider', 53: 'Giant', 54: 'Zombie', 55: 'Slime', 56: 'Ghast', 57: 'PigZombie', 58: 'Enderman',
  59: 'CaveSpider', 60: 'Silverfish', 61: 'Blaze', 62: 'LavaSlime', 63: 'EnderDragon', 64: 'WitherBoss', 65: 'Bat', 66: 'Witch',
  67: 'Endermite', 68: 'Guardian', 90: 'Pig', 91: 'Sheep', 92: 'Cow', 93: 'Chicken', 94: 'Squid', 95: 'Wolf', 96: 'MushroomCow',
  97: 'SnowMan', 98: 'Ozelot', 99: 'VillagerGolem', 100: 'EntityHorse', 101: 'Rabbit', 120: 'Villager',
  102: 'Turtle', 103: 'Drowned',
  104: 'Phantom', 105: 'Cod', 106: 'Salmon', 107: 'Pufferfish',
  108: 'TropicalFish', 109: 'Dolphin',
  110: 'Husk', 111: 'Stray', 112: 'PolarBear',
  113: 'Vindicator', 114: 'Evoker', 115: 'Vex', 116: 'Llama',
  117: 'Parrot',
  // 26.3 mobs
  121: 'Allay', 122: 'Armadillo', 123: 'Axolotl', 124: 'Bee', 125: 'Bogged',
  126: 'Breeze', 127: 'Camel', 128: 'Camel Husk', 129: 'Cat', 130: 'Copper Golem',
  131: 'Creaking', 132: 'Elder Guardian', 133: 'Fox', 134: 'Frog', 135: 'Happy Ghast',
  136: 'Glow Squid', 137: 'Goat', 138: 'Hoglin', 139: 'Illusioner', 140: 'Mule',
  141: 'Nautilus', 142: 'Panda', 143: 'Parched', 144: 'Piglin', 145: 'Piglin Brute',
  146: 'Pillager', 147: 'Ravager', 148: 'Skeleton Horse', 149: 'Sniffer', 150: 'Strider',
  151: 'Sulfur Cube', 152: 'Tadpole', 153: 'Trader Llama', 154: 'Wandering Trader',
  155: 'Warden', 156: 'Wither Skeleton', 157: 'Zoglin', 158: 'Zombie Nautilus', 159: 'Zombie Villager',
};
const OBJECT_SIZES = {
  1: [1.375, 0.5625, 0.5625], 2: [0.25, 0.25, 0.2125], 10: [0.98, 0.7, 0.595], 50: [0.98, 0.98, 0.15], 51: [2, 2, 1.7], 60: [0.5, 0.5, 0.13], 61: [0.25, 0.25, 0.2125], 62: [0.25, 0.25, 0.2125],
  63: [1, 1, 0.85], 64: [0.3125, 0.3125, 0.265625], 65: [0.25, 0.25, 0.2125], 66: [0.25, 0.25, 0.2125], 70: [0.98, 0.98, 0.833], 71: [0.5, 0.5, 0], 72: [0.25, 0.25, 0.2125],
  73: [0.25, 0.25, 0.2125], 75: [0.25, 0.25, 0.2125], 76: [0.25, 0.25, 0.2125], 77: [0.375, 0.5, 0.0625], 78: [0.5, 1.975, 1.7775], 90: [0.25, 0.25, 0.2125],
};

const wrap = (a) => { a %= 360; if (a >= 180) a -= 360; if (a < -180) a += 360; return a; };

// EntityHanging.updateBoundingBox: hanging block centre pushed 0.46875 towards the wall, shifted half a
// block for even sizes, 1 pixel thick. facing: horizontal index (0 south, 1 west, 2 north, 3 east).
export function hangingBox(hx, hy, hz, facing, wPx, hPx) {
  const front = [[0, 1], [-1, 0], [0, -1], [1, 0]][facing] || [0, 1];
  const ccw = [[1, 0], [0, 1], [-1, 0], [0, -1]][facing] || [1, 0];
  const off = (px) => (px % 32 === 0 ? 0.5 : 0);
  const cx = hx + 0.5 - front[0] * 0.46875 + off(wPx) * ccw[0];
  const cy = hy + 0.5 + off(hPx);
  const cz = hz + 0.5 - front[1] * 0.46875 + off(wPx) * ccw[1];
  const alongZ = front[0] === 0; // facing north/south: the picture spans X
  const hx2 = (alongZ ? wPx : 1) / 32, hy2 = hPx / 32, hz2 = (alongZ ? 1 : wPx) / 32;
  return [cx - hx2, cy - hy2, cz - hz2, cx + hx2, cy + hy2, cz + hz2];
}

// ---- real 26.3 metadata helpers -------------------------------------------
const num263 = (v, d = 0) => { const n = typeof v === 'number' ? v : Number(v); return Number.isFinite(n) ? n : d; };
function metaAlias263(field) {
  let a = metadataFieldAlias263(field);
  if (a.startsWith('id_')) a = a.slice(3);
  return a;
}
function metaSame263(a, b) {
  if (a === b) return true;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
  }
  return false;
}
function vec3Arr263(v, d = [0, 0, 0]) {
  if (Array.isArray(v)) return [num263(v[0], d[0]), num263(v[1], d[1]), num263(v[2], d[2])];
  if (v && typeof v === 'object') return [num263(v.x, d[0]), num263(v.y, d[1]), num263(v.z, d[2])];
  return d.slice();
}
function quatArr263(v) {
  if (Array.isArray(v)) return [num263(v[0]), num263(v[1]), num263(v[2]), num263(v[3], 1)];
  if (v && typeof v === 'object') return [num263(v.x), num263(v.y), num263(v.z), num263(v.w, 1)];
  return [0, 0, 0, 1];
}
// 26.3 villager profession registry id -> the legacy 0..4 profession skin index.
const VILLAGER_PROFESSION_LEGACY263 = { 1: 3, 2: 4, 3: 0, 4: 2, 5: 0, 6: 0, 7: 0, 8: 0, 9: 1, 10: 0, 11: 0, 12: 0, 13: 3, 14: 3 };
const VILLAGER_PROFESSION_NAMES263 = ['none', 'armorer', 'butcher', 'cartographer', 'cleric', 'farmer', 'fisherman', 'fletcher', 'leatherworker', 'librarian', 'mason', 'nitwit', 'shepherd', 'toolsmith', 'weaponsmith'];
const ARMOR_POSE_ALIASES263 = { head_pose: 'head', body_pose: 'body', left_arm_pose: 'leftArm', right_arm_pose: 'rightArm', left_leg_pose: 'leftLeg', right_leg_pose: 'rightLeg' };
// 26.3 Direction enum id -> hanging facing index (0 south, 1 west, 2 north, 3 east).
const DIRECTION_TO_FACING263 = { 2: 2, 3: 0, 4: 1, 5: 3 };

// Random.nextGaussian (Box-Muller)
function gauss() { let u = 0; while (u === 0) u = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random()); }

export class EntityManager {
  constructor(game) {
    this.game = game;
    this.map = new Map();this.pickups=[];this.nextPickupId=-2147483649;
    this.fishingCast = false;
    // Item 3 packets (cloud, display) are dispatched by Game.handlePacket
    // through this['on_' + name]. Install those handlers on the game object
    // once so game.js does not need per-packet stubs.
    if (game && typeof game === 'object') {
      if (typeof game.on_spawn_entity_cloud !== 'function') game.on_spawn_entity_cloud = (p) => this.spawnCloud(p);
      if (typeof game.on_spawn_entity_display !== 'function') game.on_spawn_entity_display = (p) => this.spawnDisplay(p);
      if (typeof game.on_display_update !== 'function') game.on_display_update = (p) => this.updateDisplay(p);
    }
  }

  clear() {
    for (const e of this.map.values()) {
      this.game.entityRenderer.remove(e);
      if (e.rollSound) e.rollSound.stop();
      if (e.insideSound) e.insideSound.stop();
    }
    for(const e of this.pickups||[])this.game.entityRenderer.remove(e);this.pickups=[];
    this.map.clear();
    if (this.self) { this.game.entityRenderer.remove(this.self); this.self = null; }
  }

  get(id) { return this.map.get(id); }
  all() { return this.pickups?.length?this._allWithPickups():this.map.values(); }
  *_allWithPickups(){yield* this.map.values();yield* this.pickups;}
  count() { return this.map.size; }

  _base(id, x, y, z, yaw = 0, pitch = 0) {
    return {
      id, x, y, z, prevX: x, prevY: y, prevZ: z, lastTickX: x, lastTickY: y, lastTickZ: z,
      serverX: Math.round(x * 32), serverY: Math.round(y * 32), serverZ: Math.round(z * 32),
      newX: x, newY: y, newZ: z, newYaw: yaw, newPitch: pitch, inc: 0,
      yaw, pitch, prevYaw: yaw, prevPitch: pitch, headYaw: yaw, prevHeadYaw: yaw, bodyYaw: yaw, prevBodyYaw: yaw,
      limbSwing: 0, limbSwingAmount: 0, prevLimbSwingAmount: 0, swingProgress: 0, prevSwingProgress: 0, swingTicks: 0, swinging: false,
      onGround: false, metadata: {}, equipment: [null, null, null, null, null], ticks: 0, hurtTime: 0, deathTime: 0,
      motionX: 0, motionY: 0, motionZ: 0, pickable: true, width: 0.6, height: 1.8, eyeHeight: 1.62, riding: -1, passenger: -1,
      health: 20, maxHealth: 20, effects: new Map(), dead: false,
    };
  }

  add(e) {
    if(isSquid(e))initSquid(e);
    if(e.kind==='leash'){
      placeLeashKnot(e);
      // Fence holders that arrived before their knot (save load order) resolve now.
      const fx = Math.floor(e.x), fy = Math.floor(e.y), fz = Math.floor(e.z);
      for (const o of this.map.values()) {
        const f = o.leashHolderFence263;
        if (f && !Number.isInteger(o.leashHolder) && f.x === fx && f.y === fy && f.z === fz) {
          o.leashHolder = e.id; o.leashHolderWire263 = e.id;
        }
      }
    }
    const old = this.map.get(e.id);
    if (old) this.game.entityRenderer.remove(old);
    this.map.set(e.id, e);
  }

  spawnPlayer(p) {
    const e = this._base(p.entityId, p.x, p.y, p.z, p.yaw, p.pitch);
    e.kind = 'player';
    e.typeName = 'Player';
    e.name263 = 'minecraft:player'; e.entityName263 = 'player';
    e.entity263 = { id: null, name: 'player', width: 0.6, height: 1.8 };
    e.uuid = p.playerUUID;
    const info = this.game.scoreboard.players ? this.game.scoreboard.players.get(p.playerUUID) : null;
    e.name = info ? info.name : '';
    e.currentItem = p.currentItem;
    if (p.currentItem > 0) e.equipment[0] = { id: p.currentItem, count: 1, damage: 0 };
    e.width = 0.6; e.height = 1.8; e.eyeHeight = 1.62;
    e.metadata = p.metadata;
    this._applyMeta(e);
    this.add(e);
  }

  spawnMob(p) {
    const e = this._base(p.entityId, p.x, p.y, p.z, p.yaw, p.pitch);
    e.kind = 'mob';
    e.type = p.type;
    e.typeName = MOB_NAMES[p.type] || 'Mob';
    // 26.3 entity name for real metadata index lookup (packet field or legacy map).
    const mobName = p.name263 ? String(p.name263).replace(/^minecraft:/, '') : mobEntityName263(p.type);
    if (mobName) {
      e.entityName263 = mobName; e.name263 = 'minecraft:' + mobName;
      const f263 = p.entity263 && typeof p.entity263 === 'object' ? p.entity263 : {};
      const ent263 = getEntity263ByName(mobName);
      e.entity263 = { id: Number.isFinite(f263.id) ? f263.id | 0 : (ent263 ? ent263.id : null), name: mobName,
        width: ent263 ? ent263.width : (Number.isFinite(f263.width) ? f263.width : null),
        height: ent263 ? ent263.height : (Number.isFinite(f263.height) ? f263.height : null),
        eyeHeight: ent263 ? ent263.eyeHeight : null };
    }
    e.headYaw = e.prevHeadYaw = p.headPitch; // packet's "headPitch" is actually head yaw in 1.8
    const entSize263 = mobName ? getEntity263ByName(mobName) : null;
    if (entSize263) { e.width = entSize263.width; e.height = entSize263.height; e.eyeHeight = entSize263.eyeHeight; }
    else { const s = MOB_SIZES[p.type] || [0.6, 1.8, 1.62]; e.width = s[0]; e.height = s[1]; e.eyeHeight = s[2]; }
    e.motionX = p.velocity.x / 8000; e.motionY = p.velocity.y / 8000; e.motionZ = p.velocity.z / 8000;
    // EntityList id 30: handleSpawnMob creates a real armor stand (ViaRewind sends hologram stands this way)
    if (p.type === 30) { e.kind = 'armorstand'; e.typeName = 'ArmorStand'; const as263 = getEntity263ByName('armor_stand'); e.width = as263 ? as263.width : 0.5; e.height = as263 ? as263.height : 1.975; e.eyeHeight = as263 ? as263.eyeHeight : 1.7775; }
    e.metadata = p.metadata;
    this._applyMeta(e);
    this.add(e);
    return e;
  }

  spawnObject(p) {
    const e = this._base(p.entityId, p.x, p.y, p.z, p.yaw, p.pitch);
    e.kind = 'object';
    e.type = p.type;
    e.objectData = p.objectData;
    const objName = objectEntityName263(p.type);
    if (objName) { e.entityName263 = objName; e.name263 = 'minecraft:' + objName; }
    const s = OBJECT_SIZES[p.type] || [0.5, 0.5];
    e.width = s[0]; e.height = s[1]; e.eyeHeight = s.length > 2 ? s[2] : s[1] * 0.85;
    if (p.velocity) { e.motionX = p.velocity.x / 8000; e.motionY = p.velocity.y / 8000; e.motionZ = p.velocity.z / 8000; }
    switch (p.type) {
      case 1: {
        const b = boatFromPacket263(p);
        e.kind = 'boat'; e.typeName = b.chest ? 'Chest Boat' : 'Boat';
        e.width = b.width; e.height = b.height; e.eyeHeight = b.height * 0.85;
        e.boatType = b.wood; e.boatIndex = b.index; e.chest = b.chest; e.isChestBoat = b.chest;
        e.entityName263 = b.entityName; e.entity263 = b.entity263;
        e.name263 = b.name263; e.kind263 = b.entityName;
        e.width263 = b.width; e.height263 = b.height;
        break;
      }
      case 2: e.kind = 'item'; e.typeName = 'Item'; e.pickable = false; e.hoverStart = Math.random() * Math.PI * 2; break;
      case 10: {
        const c = cartFromPacket263(p);
        e.kind = 'minecart'; e.typeName = c.label; e.cartType = c.type; e.cartKind = c.kind;
        e.cartHasChest = c.type === 1; e.cartHasHopper = c.type === 5;
        e.width = c.width; e.height = c.height; e.eyeHeight = c.height * 0.85;
        e.entityName263 = c.entityName; e.entity263 = c.entity263;
        e.name263 = c.name263; e.kind263 = c.kind;
        e.width263 = c.width; e.height263 = c.height;
        break;
      }
      case 50: e.kind = 'tnt'; e.typeName = 'PrimedTnt'; e.pickable = false; e.fuse = 80; break;
      case 51: e.kind = 'crystal'; e.typeName = 'EnderCrystal'; break;
      case 60: e.kind = 'arrow'; e.typeName = 'Arrow'; e.pickable = false; break;
      case 61: case 62: case 65: case 72: case 73: case 75: case 64: case 63: case 66: case 76:
        e.kind = 'projectile'; e.typeName = 'Projectile'; e.pickable = false; break;
      case 70: {
        e.kind = 'falling'; e.typeName = 'FallingSand'; e.pickable = false;
        const id = p.objectData & 0xfff, meta = (p.objectData >> 12) & 15;
        e.blockState = (id << 4) | meta;
        break;
      }
      case 71: {
        const f = frameFromPacket263(p);
        e.kind = 'itemframe'; e.typeName = f.typeName;
        e.facing = p.objectData; // 0 south, 1 west, 2 north, 3 east
        e.glow = f.glow; e.frameKind = f.kind;
        e.entityName263 = f.entityName; e.entity263 = f.entity263;
        e.name263 = f.name263; e.kind263 = f.kind;
        e.width = f.width; e.height = f.height; e.eyeHeight = f.height * 0.85;
        e.width263 = f.width; e.height263 = f.height;
        e.x = e.prevX = e.newX = p.x; e.z = e.prevZ = e.newZ = p.z; e.y = e.prevY = e.newY = p.y;
        e.box = frameBox263(p.x, p.y, p.z, e.facing, f.width, f.height);
        break;
      }
      case 77: {
        const k = leashKnotFromPacket263(p);
        e.kind = 'leash'; e.typeName = 'LeashKnot';
        e.width263 = k.width; e.height263 = k.height;
        e.entityName263 = k.entityName; e.entity263 = k.entity263;
        e.name263 = k.name263;
        break;
      }
      case 78: e.kind = 'armorstand'; e.typeName = 'ArmorStand'; e.entityName263 = 'armor_stand'; e.name263 = 'minecraft:armor_stand'; e.width = 0.5; e.height = 1.975; e.eyeHeight = 1.975 * 0.85; break;
      case 90: {
        const b = bobberFromPacket263(p);
        e.kind = 'fishhook'; e.typeName = 'Fishing Float'; e.pickable = false;
        e.owner = p.objectData; e.ownerId = b.ownerId;
        e.width = b.width; e.height = b.height; e.eyeHeight = b.height * 0.85;
        e.width263 = b.width; e.height263 = b.height;
        e.entityName263 = b.entityName; e.entity263 = b.entity263;
        e.name263 = b.name263;
        break;
      }
      default: e.kind = 'projectile'; break;
    }
    const objEnt263 = e.entityName263 ? getEntity263ByName(e.entityName263) : null;
    if (objEnt263) { e.width = objEnt263.width; e.height = objEnt263.height; e.eyeHeight = objEnt263.eyeHeight; }
    const fields263 = entity263FieldsFromPacket(p);
    if (fields263) {
      if (!e.entity263) e.entity263 = fields263.entity263;
      if (!e.entityName263) e.entityName263 = fields263.entityName263;
      if (!e.name263) e.name263 = fields263.name263;
    }
    if(e.kind==='projectile'&&p.type===63)e.pickable=true; // Native large fireballs can be punched back.
    if (p.metadata) { e.metadata = Object.assign({}, p.metadata); this._applyMeta(e); }
    this.add(e);
    return e;
  }

  spawnPainting(p) {
    const info = paintingFromPacket263(p);
    const loc = info.location;
    const e = this._base(p.entityId, loc.x + 0.5, loc.y + 0.5, loc.z + 0.5);
    e.kind = 'painting';
    e.typeName = 'Painting';
    e.title = info.title;
    e.legacyTitle = info.legacyTitle;
    e.variant = info.variant; // 26.3 painting variant id (kebab, backyard, ...)
    e.paintingWidth = info.width; e.paintingHeight = info.height;
    e.texture = info.texture;
    e.facing = info.facing; // horizontal index: 0 south, 1 west, 2 north, 3 east
    e.blockPos = loc;
    e.width = 0.5; e.height = 0.5;
    e.entityName263 = 'painting';
    e.entity263 = info.entity263;
    e.name263 = info.name263;
    e.box = hangingBox(loc.x, loc.y, loc.z, info.facing, info.wPx, info.hPx);
    if (p.metadata) { e.metadata = Object.assign({}, p.metadata); this._applyMeta(e); }
    this.add(e);
    return e;
  }

  // Area effect cloud (spawn_entity_cloud packet). Server drives particles,
  // radius and effect application; the client tracks radius for rendering.
  spawnCloud(p) {
    const e = this._base(p.entityId, p.x, p.y, p.z);
    Object.assign(e, cloudFromPacket263(p));
    e.entityName263 = 'area_effect_cloud';
    e.name263 = 'minecraft:area_effect_cloud';
    e.prevX = e.x; e.prevY = e.y; e.prevZ = e.z;
    e.newX = e.x; e.newY = e.y; e.newZ = e.z;
    if (p.metadata) { e.metadata = Object.assign({}, p.metadata); this._applyMeta(e); }
    this.add(e);
    return e;
  }
  onSpawnEntityCloud(p) { return this.spawnCloud(p); }

  // Display entities (spawn_entity_display packet + display_update).
  spawnDisplay(p) {
    const e = this._base(p.entityId, p.x, p.y, p.z, p.yaw || 0, p.pitch || 0);
    const clientTick = this.game && Number.isFinite(this.game.ticks) ? (this.game.ticks | 0) : 0;
    const info = displayFromPacket263(p, 0, clientTick);
    e.kind = 'display';
    e.typeName = info.typeName;
    e.displayType = info.displayType;
    e.displayKind = info.displayType;
    e.entityName263 = info.entityName;
    e.entity263 = info.entity263;
    e.name263 = info.name263;
    e.data = info.data;
    e.prevData = null;
    e.interpStart = info.interpStart;
    e.interpolationStartTick = info.interpolationStartTick;
    e.displayServerInterpolationStart = info.displayServerInterpolationStart;
    e.interpolationDuration = info.interpolationDuration;
    e.displayUpdateCount = 0;
    e.width = info.data.width || 0;
    e.height = info.data.height || 0;
    e.eyeHeight = 0;
    if (p.metadata) {
      e.metadata = Object.assign({}, p.metadata);
      this._applyMeta(e);
      // The spawn packet metadata is the initial state: no interpolation or
      // update count runs for it.
      e.displayUpdateCount = 0; e.prevData = null;
      e.interpolationDuration = e.data.interpolation_duration | 0;
      e.interpStart = clientTick;
      e.interpolationStartTick = (e.ticks | 0) + Math.max(0, e.data.start_interpolation | 0);
      e.width = Number.isFinite(e.data.width) ? e.data.width : 0;
      e.height = Number.isFinite(e.data.height) ? e.data.height : 0;
    }
    this.add(e);
    return e;
  }
  onSpawnEntityDisplay(p) { return this.spawnDisplay(p); }

  updateDisplay(p) {
    const e = this.map.get(p.entityId);
    if (!e || e.kind !== 'display') return null;
    const clientTick = this.game && Number.isFinite(this.game.ticks) ? (this.game.ticks | 0) : undefined;
    applyDisplayUpdate263(e, p, clientTick);
    e.width = e.data.width || 0;
    e.height = e.data.height || 0;
    return e;
  }
  onDisplayUpdate(p) { return this.updateDisplay(p); }

  spawnXpOrb(p) {
    const e = this._base(p.entityId, p.x, p.y, p.z);
    e.kind = 'xp';
    e.typeName = 'XPOrb';
    e.entityName263 = 'experience_orb'; e.name263 = 'minecraft:experience_orb';
    e.count = p.count;
    e.pickable = false;
    e.width = 0.5; e.height = 0.5;
    this.add(e);
  }

  spawnLightning(p) {
    const e = this._base(p.entityId, p.x, p.y, p.z);
    e.kind = 'lightning';
    e.pickable = false;
    e.lightningState = 2;
    e.boltVertex = Math.floor(Math.random() * 1e9);
    e.flashes = Math.floor(Math.random() * 3) + 1;
    this.add(e);
  }

  destroy(ids) {
    detachRemovedEntities(this, ids);
    const removed = new Set(ids);
    for (const id of ids) {
      const e = this.map.get(id);
      if (!e) continue;
      this.game.entityRenderer.remove(e);
      this.map.delete(id);
      if (e.rollSound) e.rollSound.stop();
      if (e.insideSound) e.insideSound.stop();
      if (e.kind === 'fishhook') this.fishingCast = false;
    }
    // A removed holder (fence knot or mob) breaks its leash links.
    for (const v of this.map.values()) {
      if (v.leashHolder !== null && v.leashHolder !== undefined && removed.has(v.leashHolder)) v.leashHolder = null;
      if (v.leashHolderWire263 !== null && v.leashHolderWire263 !== undefined && removed.has(v.leashHolderWire263)) v.leashHolderWire263 = null;
    }
  }

  setVelocity(p) {
    const e = this.map.get(p.entityId);
    if (!e) return;
    e.motionX = p.velocity.x / 8000; e.motionY = p.velocity.y / 8000; e.motionZ = p.velocity.z / 8000;
  }

  _setTarget(e, x, y, z, yaw, pitch, inc = 3, teleport = false) {
    if (e.kind === 'painting') return;
    if(e.kind==='leash'){placeLeashKnot(e,x,y,z);return;}
    // EntityBoat.setPositionAndRotation2: the boat we ride only follows a teleport (game/vehicle.js)
    if (e.controlled) {
      if (teleport && e.onServerTeleport) e.onServerTeleport(x, y, z, yaw);
      return;
    }
    e.newX = x; e.newY = y; e.newZ = z;
    e.newYaw = yaw; e.newPitch = pitch;
    e.inc = inc;
    // EntityBoat.setPositionAndRotation2: increments + 5 (the boat we ride runs its own physics, game/vehicle.js);
    // EntityMinecart: turnProgress = increments + 2
    if (e.kind === 'boat') e.inc = inc + 5;
    else if (e.kind === 'minecart') e.inc = inc + 2;
    if (e.kind === 'item' || e.kind === 'xp' || e.kind === 'arrow' || e.kind === 'projectile' || e.kind === 'falling' || e.kind === 'tnt' || e.kind === 'fishhook') {
      // Non-living entities snap like vanilla's setPositionAndRotation for these
      e.inc = 1;
    }
  }

  relMove(p, move, look) {
    const e = this.map.get(p.entityId);
    if (!e) return;
    e.serverX += Math.round(p.dX * 32);
    e.serverY += Math.round(p.dY * 32);
    e.serverZ += Math.round(p.dZ * 32);
    const yaw = look ? p.yaw : (e.inc > 0 ? e.newYaw : e.yaw);
    const pitch = look ? p.pitch : (e.inc > 0 ? e.newPitch : e.pitch);
    this._setTarget(e, e.serverX / 32, e.serverY / 32, e.serverZ / 32, yaw, pitch);
    e.onGround = p.onGround;
  }

  look(p) {
    const e = this.map.get(p.entityId);
    if (!e) return;
    this._setTarget(e, e.inc > 0 ? e.newX : e.x, e.inc > 0 ? e.newY : e.y, e.inc > 0 ? e.newZ : e.z, p.yaw, p.pitch);
    e.onGround = p.onGround;
  }

  teleport(p) {
    const e = this.map.get(p.entityId);
    if (!e) return;
    e.serverX = Math.round(p.x * 32); e.serverY = Math.round(p.y * 32); e.serverZ = Math.round(p.z * 32);
    const td = e.kind === 'display' ? (p.teleport_duration | 0) : 0;
    if (td > 0) {
      // Display.teleportTo with teleport_duration: linear move over N ticks.
      e.displayTeleport263 = {
        start: e.ticks | 0, dur: Math.min(59, td),
        x0: e.x, y0: e.y, z0: e.z, x1: p.x, y1: p.y, z1: p.z,
        yaw0: e.yaw ?? 0, yaw1: p.yaw ?? e.yaw ?? 0,
        pitch0: e.pitch ?? 0, pitch1: p.pitch ?? e.pitch ?? 0,
      };
      e.inc = 0;
      e.onGround = p.onGround;
      return;
    }
    let y = p.y;
    // vanilla: if close enough to current, keep current y to avoid jitter on ground
    if (Math.abs(e.x - p.x) < 0.03125 && Math.abs(e.y - p.y) < 0.015625 && Math.abs(e.z - p.z) < 0.03125) y = e.y;
    this._setTarget(e, p.x, y, p.z, p.yaw, p.pitch, 3, true);
    e.onGround = p.onGround;
  }

  headLook(p) {
    const e = this.map.get(p.entityId);
    if (e) e.headYaw = p.headYaw;
  }

  setEquipment(id, slot, item) {
    const e = this.map.get(id);
    if (e && slot >= 0 && slot < 5) e.equipment[slot] = item;
  }

  setMetadata(id, meta) {
    const e = this.map.get(id);
    if (!e) return;
    e.metadata = Object.assign(e.metadata || {}, meta || {});
    this._applyMeta(e);
  }

  // Decode real 26.3 metadata indices by the entity's 26.3 class field table.
  _applyMeta(e) {
    const raw = e.metadata || {};
    const name = metadataEntityName263(e);
    if (!e.meta263) e.meta263 = {};
    for (const key of Object.keys(raw)) {
      const idx = Number(key);
      if (!Number.isInteger(idx)) continue;
      const entry = name ? entityMetaField263(name, idx) : null;
      if (!entry) continue;
      const value = raw[key];
      const alias = metaAlias263(entry.field);
      if (metaSame263(e.meta263[alias], value)) continue;
      e.meta263[alias] = value;
      this._applyMetaField263(e, entry, alias, value, name);
    }
    if (name === 'wither_skeleton') e.wither = true;
  }

  _applyDisplayMetaField263(e, entry, alias, value) {
    const patch = {};
    const kind = e.displayType || 'item';
    if (alias === 'transformation' || alias === 'transformations' || alias === 'transformation_interpolator') {
      if (!value || typeof value !== 'object') return false;
      patch.transformation = normalizeTransformation263({
        translation: value.translation, left_rotation: value.left_rotation,
        scale: value.scale, right_rotation: value.right_rotation,
      });
    } else if (alias === 'translation' || alias === 'scale' || alias === 'left_rotation' || alias === 'right_rotation') {
      const cur = normalizeTransformation263(e.data && e.data.transformation);
      const next = { ...cur };
      if (alias === 'translation' || alias === 'scale') next[alias] = vec3Arr263(value, alias === 'scale' ? [1, 1, 1] : [0, 0, 0]);
      else next[alias] = quatArr263(value);
      patch.transformation = next;
    } else if (alias === 'billboard' || alias === 'billboard_constraints' || alias === 'billboard_render_constraints') {
      patch.billboard = normalizeBillboard263(value);
    } else if (alias === 'brightness' || alias === 'brightness_override') {
      patch.brightness = unpackDisplayBrightness263(value);
    } else if (alias === 'view_range') patch.view_range = num263(value, 1);
    else if (alias === 'width' || alias === 'height') patch[alias] = num263(value, 0);
    else if (alias === 'glow_color_override') patch.glow_color_override = value | 0;
    else if (alias === 'shadow_radius') patch.shadow_radius = num263(value, 0);
    else if (alias === 'shadow_strength') patch.shadow_strength = num263(value, 1);
    else if (alias === 'interpolation_duration' || alias === 'transformation_interpolation_duration') patch.interpolation_duration = Math.max(0, value | 0);
    else if (alias === 'start_interpolation' || alias === 'transformation_interpolation_start_delta_ticks') patch.start_interpolation = Math.max(0, value | 0);
    else if (alias === 'teleport_duration' || alias === 'pos_rot_interpolation_duration') patch.teleport_duration = Math.max(0, Math.min(59, value | 0));
    else if (kind === 'item' && (alias === 'item' || alias === 'item_stack')) {
      if (!value) { patch.item = null; patch.item_stack = null; }
      else if (value && typeof value === 'object') {
        let item = value;
        const curItem = e.data && e.data.item;
        const curStack = e.data && e.data.item_stack;
        const vid = value.id !== undefined ? (value.id | 0) : null;
        if (!value.name && curItem && curItem.name && vid !== null) {
          const cid = curStack && curStack.id !== undefined ? (curStack.id | 0) : (curItem.id !== undefined ? (curItem.id | 0) : null);
          if (cid !== null && cid === vid) {
            const nm = String(curItem.name);
            item = { ...value, name: nm.includes(':') ? nm : 'minecraft:' + nm,
              bare: curItem.bare || nm.replace(/^minecraft:/, ''), count: value.count || curItem.count || 1 };
          }
        } else if (value.name) {
          const nm = String(value.name);
          item = { ...value, name: nm.includes(':') ? nm : 'minecraft:' + nm };
        }
        patch.item = item; patch.item_stack = value;
      } else { patch.item = value; patch.item_stack = value; }
    }
    else if (kind === 'item' && (alias === 'item_display' || alias === 'item_display_context' || alias === 'display_context')) {
      patch.item_display = typeof value === 'number' ? itemDisplayContext263(value) : String(value || 'none');
    } else if (kind === 'block' && (alias === 'block_state' || alias === 'block_state_id')) {
      const bs = blockStateValue263(value) || { name: 'minecraft:air', properties: {}, state: 0 };
      const cur = e.data && e.data.block_state;
      if (cur && typeof cur === 'object' && Number.isFinite(cur.state) && cur.state === bs.state && cur.name) {
        bs.name = cur.name;
        if (cur.properties && typeof cur.properties === 'object') bs.properties = cur.properties;
      }
      patch.block_state = bs;
    } else if (kind === 'text' && alias === 'text') { patch.text = value; patch.text_json = textJson263(value); }
    else if (kind === 'text' && alias === 'line_width') patch.line_width = value | 0;
    else if (kind === 'text' && (alias === 'background' || alias === 'background_color')) patch.background = value | 0;
    else if (kind === 'text' && alias === 'text_opacity') {
      // 26.3 DATA_TEXT_OPACITY_ID is a signed BYTE; Display uses the low 8
      // bits as an unsigned opacity and -1 (255) as the default.
      const u = (value | 0) & 0xff;
      patch.text_opacity = u === 255 ? -1 : u;
    }
    else if (kind === 'text' && (alias === 'style_flags' || alias === 'flags')) patch.flags = value | 0;
    else if (kind === 'text' && alias === 'default_background') patch.default_background = !!value;
    else if (kind === 'text' && alias === 'see_through') patch.see_through = !!value;
    else if (kind === 'text' && alias === 'alignment') patch.alignment = value;
    else if (kind === 'text' && (alias === 'text_shadow' || alias === 'shadow')) patch.shadow = !!value;
    else return false;
    const ct = this.game && Number.isFinite(this.game.ticks) ? (this.game.ticks | 0) : (e.ticks | 0);
    applyDisplayMetaPatch263(e, patch, ct, e.ticks | 0);
    e.width = Number.isFinite(e.data.width) ? e.data.width : (e.width || 0);
    e.height = Number.isFinite(e.data.height) ? e.data.height : (e.height || 0);
    return true;
  }

  _applyMetaField263(e, entry, alias, value, name) {
    const ser = String(entry.serializer || '').toUpperCase();
    if (e.kind === 'display' || e.kind === 'item_display' || e.kind === 'block_display' || e.kind === 'text_display') {
      if (this._applyDisplayMetaField263(e, entry, alias, value)) return;
    }
    if (e.kind === 'armorstand') {
      if (alias === 'client_flags' || alias === 'armor_stand_flags') {
        const f = value | 0;
        e.armorFlags = f;
        if (f & 16) { e.width = 0; e.height = 0; }
        else if (f & 1) { e.width = 0.25; e.height = 0.9875; }
        else { e.width = 0.5; e.height = 1.975; }
        return;
      }
      const poseKey = ARMOR_POSE_ALIASES263[alias];
      if (poseKey) {
        const v = value && typeof value === 'object' ? value : {};
        e.armorPose = e.armorPose || {};
        e.armorPose[poseKey] = [num263(v.x, num263(v.pitch, 0)), num263(v.y, num263(v.yaw, 0)), num263(v.z, num263(v.roll, 0))];
        return;
      }
    }
    if (name === 'elder_guardian') e.elder = true;
    if (e.kind === 'itemframe') {
      if (alias === 'item') {
        e.item = value || null;
        e.box = frameBox263(e.x, e.y, e.z, e.facing, e.width, e.height, e.item);
        return;
      }
      if (alias === 'rotation') { e.rotation = (value | 0) & 7; return; }
      if (alias === 'direction') {
        e.itemFrameDirection263 = value | 0;
        if (DIRECTION_TO_FACING263[value | 0] !== undefined) e.facing = DIRECTION_TO_FACING263[value | 0];
        e.box = frameBox263(e.x, e.y, e.z, e.facing, e.width, e.height, e.item);
        return;
      }
    }
    if (e.kind === 'painting' && alias === 'direction') {
      e.paintingDirection263 = value | 0;
      if (DIRECTION_TO_FACING263[value | 0] !== undefined) e.facing = DIRECTION_TO_FACING263[value | 0];
      return;
    }
    if (e.kind === 'projectile' || e.kind === 'arrow') {
      if (alias === 'item_stack' || alias === 'item' || alias === 'fireworks_item') { e.item = value || null; return; }
      if (e.kind === 'arrow' && (alias === 'flags' || alias === 'arrow_flags')) { e.critical = !!(value & 1); e.arrowFlags263 = value; return; }
      if (e.kind === 'arrow' && alias === 'pierce_level') { e.pierceLevel = value | 0; return; }
      if (e.kind === 'arrow' && alias === 'in_ground') { e.inGround = !!value; return; }
    }
    if (e.kind === 'tnt') {
      if (alias === 'fuse') { e.fuse = value | 0; return; }
      if (alias === 'block_state') { e.tntBlockState263 = value; return; }
    }
    if (e.kind === 'xp' && alias === 'value') { e.count = value | 0; e.value263 = value | 0; return; }
    if (e.kind === 'crystal' && alias === 'beam_target') { e.beamTarget = value || null; return; }
    if (e.kind === 'falling' && alias === 'start_pos') { e.startPos263 = value || null; return; }
    if (e.kind === 'painting' && (alias === 'painting_variant' || alias === 'variant')) {
      e.paintingVariant263 = value;
      const v = (typeof value === 'string' || typeof value === 'number') ? paintingVariantInfo263(value) : null;
      if (v) {
        e.variant = v.id; e.title = v.title; e.legacyTitle = v.title;
        e.paintingWidth = v.width; e.paintingHeight = v.height; e.texture = v.texture;
        e.wPx = v.wPx; e.hPx = v.hPx;
      }
      return;
    }
    if (e.kind === 'cloud' || e.kind === 'area_cloud' || e.kind === 'area_effect_cloud' || metadataEntityName263(e) === 'area_effect_cloud') {
      if (alias === 'radius') { cloudRadiusUpdate263(e, value); return; }
      if (alias === 'waiting') { e.waiting = !!value; return; }
      if (alias === 'particle') { e.particle = value; return; }
      if (alias === 'color' || alias === 'color_id' || alias === 'effect_color') { e.color = value | 0; return; }
    }
    if (e.kind === 'boat') {
      if (alias === 'hurt') { e.timeSinceHit = value | 0; return; }
      if (alias === 'hurtdir') { e.forwardDirection = value | 0; return; }
      if (alias === 'damage') { e.damageTaken = num263(value, 0); return; }
      if (alias === 'paddle_left') { e.leftPaddle = !!value; e.paddleState263 = (e.leftPaddle ? 1 : 0) | (e.rightPaddle ? 2 : 0); return; }
      if (alias === 'paddle_right') { e.rightPaddle = !!value; e.paddleState263 = (e.leftPaddle ? 1 : 0) | (e.rightPaddle ? 2 : 0); return; }
      if (alias.includes('bubble') || alias === 'water_level') { e.waterLevel263 = value | 0; e.bubbleTime263 = value | 0; return; }
      if (alias === 'broken' || alias === 'is_broken') { e.boatBroken = !!value; return; }
    }
    if (e.kind === 'minecart') {
      if (alias === 'hurt') { e.rollingAmplitude = value | 0; e.timeSinceHit = value | 0; return; }
      if (alias === 'hurtdir') { e.rollingDirection = value | 0; e.forwardDirection = value | 0; return; }
      if (alias === 'damage') { e.cartDamage = num263(value, 0); return; }
      if (alias === 'custom_display_block' || alias === 'display_block' || alias === 'custom_display_block_state') {
        const bs = blockStateValue263(value);
        e.displayBlockState263 = value;
        e.customDisplay = !!bs && bs.state !== undefined && bs.state !== 0;
        e.displayBlock = bs ? (bs.state !== undefined ? bs.state : null) : null;
        return;
      }
      if (alias === 'custom_display_offset' || alias === 'display_offset') { e.displayOffset = value | 0; return; }
      if (alias === 'show_custom_display' || alias === 'custom_display' || alias === 'showing_custom_display' || alias === 'show_custom_block') { e.customDisplay = !!value; return; }
      if (alias === 'command' || alias === 'command_name') { e.command = value == null ? '' : String(value); return; }
      if (alias === 'last_output' || alias === 'command_output') { e.commandOut = value == null ? '' : String(value); return; }
    }
    if (e.kind === 'fishhook') {
      if (alias === 'hooked_entity' || alias === 'hook_entity') { e.hookedEntity263 = (typeof value === 'number' && value > 0) ? value : (value || null); return; }
      if (alias === 'biting' || alias === 'bobber_biting' || alias === 'is_biting') { e.biting = !!value; e.bite263 = !!value; return; }
      if (alias === 'hook_time' || alias === 'hooked_time') { e.hookTime263 = value | 0; return; }
    }
    switch (alias) {
      case 'shared_flags': {
        const f = value | 0;
        e.onFire = !!(f & 1);
        e._flagSneak263 = !!(f & 2);
        e.sprinting = !!(f & 8);
        e._flagSwim263 = !!(f & 16);
        e.invisible = !!(f & 32);
        e.glowing = !!(f & 64);
        e.fallFlying = !!(f & 128);
        e.sneaking = !!e._flagSneak263 || !!e._poseSneak263;
        e.swimming = !!e._flagSwim263 || !!e._poseSwim263;
        e.sharedFlags263 = f;
        return;
      }
      case 'air_supply': e.air = value | 0; return;
      case 'custom_name': e.customName = value == null ? null : componentPlainText263(value); e.customNameComponent = value; return;
      case 'custom_name_visible': e.nameVisible = !!value; return;
      case 'silent': e.silent = !!value; return;
      case 'no_gravity': e.noGravity = !!value; return;
      case 'pose': {
        const ord = typeof value === 'number' ? (value | 0) : (POSE263[String(value || '').toUpperCase()] ?? 0);
        e.pose263 = ord; e.pose = POSE_NAMES263[ord] || 'standing';
        e._poseSwim263 = e.pose === 'swimming'; e._poseSneak263 = e.pose === 'crouching';
        e.swimming = !!e._flagSwim263 || e._poseSwim263;
        e.sneaking = !!e._flagSneak263 || e._poseSneak263;
        e.sleeping = e.pose === 'sleeping';
        return;
      }
      case 'ticks_frozen': e.ticksFrozen = value | 0; e.frozen = (value | 0) > 0; e.freezePercent = Math.max(0, Math.min(1, (value | 0) / 140)); return;
      case 'living_entity_flags': case 'living_flags': {
        const f = value | 0;
        e.livingFlags = f;
        e.handState = f & 3;
        e.usingItem = !!(f & 1);
        e.offHand = !!(f & 2);
        e.spinAttack = !!(f & 4);
        return;
      }
      case 'health': {
        const hp = Number(value);
        if (Number.isFinite(hp)) {
          const prev = e.health;
          e.health = hp;
          if (hp <= 0 && prev > 0) e.dead = true;
          if (e.kind === 'mob' && e.type === 95) e.wolfHealth = hp;
        }
        return;
      }
      case 'effect_particles':
        e.effectParticles = value;
        if (typeof value === 'number') e.effectColor = value | 0;
        else if (Array.isArray(value) && value[0] && typeof value[0] === 'object' && value[0].color !== undefined) e.effectColor = value[0].color | 0;
        return;
      case 'effect_color': e.effectColor = value | 0; return;
      case 'effect_ambience': e.effectAmbience = !!value; return;
      case 'arrow_count': e.arrowCount = value | 0; return;
      case 'stinger_count': e.stingerCount = value | 0; return;
      case 'sleeping_pos': {
        e.sleepingPos = value || null;
        if (value && typeof value === 'object') { e.bedPos = value; e.sleeping = true; }
        return;
      }
      case 'mob_flags': {
        const f = value | 0;
        e.mobFlags = f;
        e.noAI = !!(f & 1); e.leftHanded = !!(f & 2); e.aggressive = !!(f & 4);
        return;
      }
      case 'baby': e.child = !!value; e.baby = !!value; return;
      case 'item': case 'item_stack': case 'fireworks_item': e.item = value || null; return;
      case 'player_main_hand': e.mainHand = value | 0; return;
      case 'player_absorption': e.absorption = num263(value, 0); return;
      case 'score': e.score = value | 0; return;
      case 'shoulder_parrot_left': e.shoulderParrotLeft = value; return;
      case 'shoulder_parrot_right': e.shoulderParrotRight = value; return;
      case 'player_mode_customisation': case 'player_mode_customization': case 'skin_flags':
        if (e.kind === 'player') { e.skinFlags = value & 0x7f; return; }
        break;
      case 'wither': e.wither = !!value; return;
      case 'villager_zombie': e.villagerZombie = !!value; return;
      default: break;
    }
    if (e.kind === 'mob') this._applyMobMetaField263(e, alias, value, name, ser);
  }

  _applyMobMetaField263(e, alias, value, name, ser) {
    const t = e.type | 0;
    const iv = value | 0;
    // TameableAnimal flags (wolf/cat/ocelot/parrot): bit0 sitting, bit2 tamed.
    if (alias === 'flags' && (t === 95 || t === 98 || t === 129 || t === 117)) {
      e.animalFlags263 = iv;
      e.sitting = !!(iv & 1); e.tamed = !!(iv & 4);
      return;
    }
    switch (t) {
      case 50: // creeper
        if (alias === 'swell_dir' || alias === 'swelling') { e.creeperState = value === null ? -1 : iv; return; }
        if (alias === 'is_powered' || alias === 'powered') { e.powered = !!value; return; }
        if (alias === 'is_ignited' || alias === 'ignited') { e.ignited = !!value; return; }
        break;
      case 58: // enderman
        if (alias === 'carry_state' || alias === 'carried_block') {
          e.carriedBlockState = value;
          if (value && typeof value === 'object') e.carried = value.state !== undefined ? (value.state | 0) : 1;
          else e.carried = value === null || value === undefined ? 0 : (typeof value === 'number' ? value : 1);
          return;
        }
        if (alias === 'creepy' || alias === 'screaming') { e.screaming = !!value; return; }
        if (alias === 'stared_at') { e.staredAt = !!value; return; }
        break;
      case 91: // sheep
        if (alias === 'wool' || alias === 'wool_id') {
          const v = iv & 0xff;
          e.wool263 = v; e.fleece = v & 15; e.sheared = !!(v & 16);
          return;
        }
        break;
      case 55: case 62: // slime, magma cube
        if (alias === 'size') {
          const s = Math.max(1, iv);
          e.size = s; e.width = e.height = 0.51000005 * s;
          return;
        }
        break;
      case 56: // ghast
        if (alias === 'is_charging' || alias === 'charging') { e.charging = !!value; return; }
        break;
      case 61: // blaze
        if (alias === 'flags' || alias === 'is_charging') { e.blazeOnFire = ser === 'BOOLEAN' ? !!value : iv > 0; return; }
        break;
      case 66: // witch
        if (alias === 'using_item') { e.usingItem = !!value; e.witchAggressive = !!value; return; }
        if (alias === 'is_celebrating' || alias === 'celebrating') { e.celebrating = !!value; return; }
        break;
      case 65: // bat
        if (alias === 'flags') { e.hanging = !!(iv & 1); e.batResting = e.hanging; return; }
        break;
      case 95: // wolf
        if (alias === 'collar_color' || alias === 'collar') { e.collar = iv & 15; return; }
        if (alias === 'variant' || alias === 'variant_holder') { e.wolfVariant263 = value; return; }
        if (alias === 'remaining_anger_time' || alias === 'anger_time') { e.angry = iv > 0; return; }
        if (alias === 'anger_end_time') {
          e.angerEndTime263 = value;
          const now = (e._now263 !== undefined ? e._now263 : (this.game && this.game.world && Number.isFinite(this.game.world.time) ? this.game.world.time : null));
          e.angry = Number(value) > 0 && (now === null || Number(value) > now);
          return;
        }
        if (alias === 'owneruuid' || alias === 'owner_uuid' || alias === 'owner') { e.owner263 = value; return; }
        break;
      case 98: case 129: // ocelot, cat
        if (t === 98 && alias === 'trusting') { e.trusting = !!value; return; }
        if (alias === 'collar_color' || alias === 'collar') { e.collar = iv & 15; return; }
        if (alias === 'variant' || alias === 'category') { e.catType = typeof value === 'number' ? (iv & 15) : value; return; }
        if (alias === 'is_lying' || alias === 'lying') { e.lying = !!value; return; }
        if (alias === 'owneruuid' || alias === 'owner_uuid' || alias === 'owner') { e.owner263 = value; return; }
        break;
      case 100: case 118: case 119: case 140: case 148: // horse, zombie horse, donkey, mule, skeleton horse
        if (alias === 'flags' || alias === 'id_flags' || alias === 'horse_flags') {
          e.horseFlags = iv; e.tamed = !!(iv & 2); e.saddled = e.saddled || !!(iv & 4); e.chested = !!(iv & 8); return;
        }
        if (alias === 'type_variant' || alias === 'id_type_variant' || alias === 'horse_variant') {
          e.horseType = iv & 0xff; e.horseVariant = (iv >> 8) & 0xff; e.horseVariant263 = iv; return;
        }
        if (alias === 'chest' || alias === 'has_chest') { e.chested = !!value; return; }
        if (alias === 'owneruuid' || alias === 'owner_uuid' || alias === 'owner') { e.owner263 = value; return; }
        break;
      case 120: case 154: case 159: // villager, wandering trader, zombie villager
        if (alias === 'villager_data' || alias === 'profession') {
          if (alias === 'villager_data' && value && typeof value === 'object') {
            const prof = value.profession === undefined ? 0 : (value.profession | 0);
            const lvl = value.level === undefined ? 1 : (value.level | 0);
            e.villagerData = value;
            e.villagerType = value.type === undefined ? 0 : (value.type | 0);
            e.villagerProfession = prof; e.villagerLevel = lvl;
            e.villagerProfessionName = VILLAGER_PROFESSION_NAMES263[prof] || null;
            e.profession = Object.prototype.hasOwnProperty.call(VILLAGER_PROFESSION_LEGACY263, prof) ? VILLAGER_PROFESSION_LEGACY263[prof] : (prof <= 4 ? prof : 0);
          } else if (alias === 'profession') { e.profession = iv; }
          return;
        }
        if (alias === 'unhappy' || alias === 'unhappy_counter') { e.unhappy = iv; return; }
        break;
      case 101: // rabbit
        if (alias === 'type' || alias === 'rabbit_type') { e.rabbitType = iv; return; }
        break;
      case 133: // fox
        if (alias === 'type' || alias === 'fox_type') { e.foxType = typeof value === 'number' ? (iv & 1) : 0; return; }
        break;
      case 134: // frog
        if (alias === 'variant' || alias === 'frog_variant') { e.frogVariant263 = value; e.frogVariant = typeof value === 'number' ? iv : value; return; }
        break;
      case 142: // panda
        if (alias === 'main_gene') { e.pandaVariant = iv & 7; return; }
        if (alias === 'hidden_gene') { e.pandaHiddenGene = iv & 7; return; }
        if (alias === 'unhappy_counter') { e.pandaUnhappy = iv; return; }
        if (alias === 'flags') { e.pandaFlags263 = iv; return; }
        break;
      case 150: // strider
        if (alias === 'suffocating' || alias === 'strider_cold') { e.striderCold = !!value; return; }
        break;
      case 123: // axolotl
        if (alias === 'variant' || alias === 'axolotl_variant') { e.axolotlVariant = typeof value === 'number' ? (iv & 3) : 0; return; }
        break;
      case 116: case 153: // llama, trader llama
        if (alias === 'variant' || alias === 'llama_variant') {
          e.llamaVariant263 = value;
          e.llamaCoat = typeof value === 'number' ? (iv & 3) : 0;
          return;
        }
        break;
      case 117: // parrot
        if (alias === 'variant') { e.parrotVariant = typeof value === 'number' ? (iv & 7) : 0; return; }
        if (alias === 'dance' || alias === 'is_dancing' || alias === 'dancing') { e.dancing = !!value; return; }
        break;
      case 112: // polar bear
        if (alias === 'standing') { e.standing = !!value; return; }
        break;
      case 115: // vex
        if (alias === 'flags') { e.vexCharge = !!(iv & 1); return; }
        if (alias === 'is_charging' || alias === 'charging') { e.vexCharge = !!value; return; }
        break;
      case 104: // phantom
        if (alias === 'size') { e.phantomSize = Math.max(1, iv); return; }
        break;
      case 106: // salmon
        if (alias === 'type' || alias === 'size' || alias === 'salmon_size') { e.salmonSize = iv; return; }
        break;
      case 107: // pufferfish
        if (alias === 'puff_state' || alias === 'puff' || alias === 'puff_size') { e.puff = iv; return; }
        break;
      case 108: // tropical fish
        if (alias === 'variant' || alias === 'packed_variant' || alias === 'type_variant' || alias === 'id_type_variant') {
          e.tropVariant263 = value;
          if (typeof value === 'number') {
            // 26.3 TropicalFish.packVariant: Pattern.getPackedId() low 16 bits
            // = (Base.id << 8) | pattern index (0..5); base colour << 16;
            // pattern colour << 24 (DyeColor.getId() & 255 each).
            const v = value >>> 0;
            const packedPattern = v & 0xffff;
            e.tropShape = ((packedPattern >> 8) & 1) ? 1 : 0;
            e.tropPattern = (packedPattern & 0xff) + 1;
            e.tropBase = (v >>> 16) & 0xff;
            e.tropPatternColor = (v >>> 24) & 0xff;
          }
          return;
        }
        break;
      case 68: case 132: // guardian, elder guardian
        if (alias === 'is_elder' || alias === 'elder') { e.elder = !!value; if (e.elder) { e.width = e.height = 1.9975; } return; }
        if (alias === 'attack_target' || alias === 'id_attack_target' || alias === 'target') { e.guardianTarget = (typeof value === 'number' && (value > 0 || value > 0x7fffffff)) ? value : null; e.guardianBeamTicks = 0; return; }
        if (alias === 'moving' || alias === 'id_moving' || alias === 'is_moving') { e.guardianMoving = !!value; return; }
        break;
      case 63: // ender dragon
        if (alias === 'phase' || alias === 'dragon_phase') { e.dragonPhase = iv; return; }
        break;
      case 64: // wither
        if (alias === 'invulnerable_time' || alias === 'invul_time' || alias === 'inv') { e.invulTime = iv; return; }
        if (alias.startsWith('target_')) { e.witherTargets = e.witherTargets || {}; e.witherTargets[alias] = (typeof value === 'number' && value > 0) ? value : null; return; }
        break;
      case 69: // shulker
        if (alias === 'attach_face' || alias === 'direction') { e.attachFace = iv; return; }
        if (alias === 'peek' || alias === 'peek_amount') { e.peek = iv; return; }
        if (alias === 'color' || alias === 'color_id') { e.shulkerColor = iv & 15; return; }
        break;
      case 113: case 114: case 139: case 147: // vindicator, evoker, illusioner, ravager
        if (alias === 'is_celebrating' || alias === 'celebrating') { e.celebrating = !!value; return; }
        if (alias === 'spell_casting' || alias === 'spell_casting_id' || alias === 'spell_casting_time') { e.spellCasting = iv; return; }
        break;
      case 146: // pillager
        if (alias === 'is_celebrating' || alias === 'celebrating') { e.celebrating = !!value; return; }
        if (alias === 'is_charging_crossbow') { e.charging = !!value; e.chargingCrossbow = !!value; return; }
        break;
      case 144: // piglin
        if (alias === 'is_charging_crossbow') { e.charging = !!value; e.chargingCrossbow = !!value; return; }
        if (alias === 'is_dancing') { e.dancing = !!value; return; }
        break;
      case 126: // breeze
        if (alias === 'state') { e.breezeState = iv; return; }
        break;
      case 149: // sniffer
        if (alias === 'state') { e.snifferState = iv; return; }
        if (alias === 'drop_seed_at_tick') { e.dropSeedAtTick = iv; return; }
        break;
      case 122: // armadillo
        if (alias === 'state' || alias === 'armadillo_state') { e.armadilloState = iv; return; }
        break;
      case 130: // copper_golem
        if (alias === 'weather_state') { e.weatherState263 = iv; return; }
        if (alias === 'state' || alias === 'copper_state' || alias === 'copper_golem_state') { e.copperGolemState = iv; return; }
        break;
      case 131: // creaking
        if (alias === 'can_move') { e.canMove = !!value; return; }
        if (alias === 'active' || alias === 'is_active') { e.creakingActive = !!value; return; }
        if (alias === 'is_tearing_down') { e.tearingDown = !!value; return; }
        if (alias === 'home_pos') { e.homePos = value || null; return; }
        break;
      case 121: // allay
        if (alias === 'dancing' || alias === 'is_dancing') { e.dancing = !!value; return; }
        if (alias === 'can_duplicate') { e.canDuplicate = !!value; return; }
        break;
      case 127: case 128: // camel, camel_husk
        if (alias === 'dash' || alias === 'dashing' || alias === 'is_dashing') { e.dashing = !!value; return; }
        if (alias === 'last_pose_change_tick') { e.lastPoseChangeTick = value; return; }
        break;
      case 137: // goat
        if (alias === 'is_screaming_goat' || alias === 'screaming' || alias === 'is_screaming') { e.screaming = !!value; return; }
        if (alias === 'has_left_horn') { e.hasLeftHorn = !!value; return; }
        if (alias === 'has_right_horn') { e.hasRightHorn = !!value; return; }
        break;
      case 102: // turtle
        if (alias === 'has_egg') { e.hasEgg = !!value; return; }
        if (alias === 'laying_egg') { e.layingEgg = !!value; return; }
        break;
      case 109: // dolphin
        if (alias === 'got_fish') { e.gotFish = !!value; return; }
        if (alias === 'moistness_level') { e.moistness = iv; return; }
        break;
      case 136: // glow squid
        if (alias === 'dark_ticks_remaining') { e.darkTicksRemaining = iv; return; }
        break;
      case 52: case 59: // spider, cave spider
        if (alias === 'flags') { e.climbing = !!(iv & 1); e.spiderFlags263 = iv; return; }
        break;
      case 54: case 57: case 103: case 110: // zombie family
        if (alias === 'special_type') { e.zombieSpecialType = iv; if (iv === 1) e.villagerZombie = true; return; }
        if (alias === 'drowned_conversion') { e.drownedConversion = !!value; return; }
        break;
      case 125: // bogged
        if (alias === 'sheared') { e.boggedSheared = !!value; return; }
        break;
      case 51: // skeleton (stray conversion)
        if (alias === 'stray_conversion') { e.strayConversion = !!value; return; }
        if (alias === 'type' || alias === 'skeleton_type') { e.wither = iv === 1; return; }
        break;
      case 158: // zombie nautilus
        if (alias === 'variant') { e.zombieNautilusVariant263 = value; e.metaVariant = iv; return; }
        break;
      case 155: // warden
        if (alias === 'client_anger_level') { e.angerLevel = iv; return; }
        break;
      case 96: // mooshroom
        if (alias === 'type') { e.mooshroomType = iv; return; }
        break;
      case 92: // cow
        if (alias === 'variant') { e.cowVariant263 = value; return; }
        break;
      case 93: // chicken
        if (alias === 'variant') { e.chickenVariant263 = value; return; }
        break;
      case 90: // pig
        if (alias === 'boost_time') { e.boostTime263 = iv; return; }
        if (alias === 'variant') { e.pigVariant263 = value; return; }
        break;
      case 151: // sulfur_cube
        if (alias === 'size') { const s = Math.max(1, iv); e.size = s; e.width = e.height = 0.51000005 * s; return; }
        if (alias === 'max_fuse') { e.maxFuse263 = iv; return; }
        break;
      case 135: // happy_ghast
        if (alias === 'is_leash_holder') { e.isLeashHolder263 = !!value; return; }
        if (alias === 'stays_still') { e.staysStill = !!value; return; }
        break;
      case 141: case 158: // nautilus, zombie_nautilus
        if (alias === 'flags') { e.nautilusFlags263 = iv; e.tamed = !!(iv & 1); e.saddled = !!(iv & 2); return; }
        if (alias === 'dash') { e.dashing = !!value; return; }
        if (alias === 'variant') { e.nautilusVariant263 = value; return; }
        if (alias === 'owneruuid' || alias === 'owner_uuid' || alias === 'owner') { e.owner263 = value; return; }
        break;
      case 124: // bee
        if (alias === 'flags') { e.angry = !!(iv & 4); e.nectar = !!(iv & 8); e.hasStung = !!(iv & 16); e.beeFlags263 = iv; return; }
        if (alias === 'anger_end_time') {
          e.angerEndTime263 = value;
          const now = (this.game && this.game.world && Number.isFinite(this.game.world.time) ? this.game.world.time : null);
          if (now !== null) e.angry = e.angry || (Number(value) > now);
          return;
        }
        break;
      default: break;
    }
    if (name === 'wither_skeleton') e.wither = true;
  }

  setAttributes(p) {
    const e = this.map.get(p.entityId);
    if (!e) return;
    for (const prop of p.properties) if (prop.key === 'generic.maxHealth') e.maxHealth = prop.value;
  }

  addEffect(p) {
    const e = this.map.get(p.entityId);
    if (e) e.effects.set(p.effectId, p);
  }

  removeEffect(p) {
    const e = this.map.get(p.entityId);
    if (e) e.effects.delete(p.effectId);
  }

  onAnimation(p) {
    const e = this.map.get(p.entityId);
    const g = this.game;
    if (p.entityId === g.entityId) { if (p.animation === 0) g.interaction.swing && (g.interaction.swinging = true, g.interaction.swingTicks = -1); return; }
    if (!e) return;
    switch (p.animation) {
      case 0: if (!e.swinging || e.swingTicks >= 3 || e.swingTicks < 0) { e.swingTicks = -1; e.swinging = true; } break;
      case 1: e.hurtTime = 10; break;
      case 2: e.sleeping = false; break;
      case 4: g.particles.crit(e); break;
      case 5: g.particles.magicCrit(e); break;
      default: break;
    }
  }

  onStatus(p) {
    const e = this.map.get(p.entityId);
    const g = this.game;
    if (!e) return;
    switch (p.entityStatus) {
      case 19: if(isSquid(e)){if(!e.squid)initSquid(e);e.squid.phase=0;}break;
      // Server named_sound_effect owns mob hurt/death audio; status stays animation-only.
      case 2: e.hurtTime = 10; break;
      case 3: e.dead = true; e.health = 0; break;
      case 6: g.particles.entityEffect(e, 'smoke'); break;
      case 7: g.particles.entityEffect(e, 'heart'); break;
      case 10: e.eatingGrass = 40; break;
      case 12: case 18: g.particles.entityEffect(e, 'heart'); break;
      case 13: g.particles.entityEffect(e, 'angryVillager'); break;
      case 14: g.particles.entityEffect(e, 'happyVillager'); break;
      case 15: g.particles.entityEffect(e, 'witchMagic'); break;
      case 17: g.particles.fireworkExplode && g.particles.fireworkExplode(e); break;
      default: break;
    }
  }

  onBed(p) {
    const e = this.map.get(p.entityId);
    if (p.entityId === this.game.entityId) { this.game.sleeping = true; return; }
    if (e) { e.sleeping = true; e.bedPos = p.location; }
  }

  onCollect(p) {
    const e = this.map.get(p.collectedEntityId);
    const collector = p.collectorEntityId === this.game.entityId ? null : this.map.get(p.collectorEntityId);
    if (!e) return;
    // Native 1.8.9 RenderGlobal sound callbacks are no-ops; server packets own pickup audio.
    // The pickup survives removal or metadata changes of the real server entity.
    (this.pickups||=[]).push(pickupVisual(e,collector,this.nextPickupId--));

  }

  attach(id, vehicleId) {
    const e = this.map.get(id);
    if (e) {
      if (e.riding >= 0) { const v = this.map.get(e.riding); if (v) v.passenger = -1; }
      e.riding = vehicleId;
    }
    if (vehicleId >= 0) { const v = this.map.get(vehicleId); if (v) v.passenger = id; }
    if (id === this.game.entityId && vehicleId < 0) {
      // Dismounted: vanilla keeps position; nothing else to do
    }
  }

  setLeash(id, holder) {
    const e = this.map.get(id);
    if (!e) return;
    const gid = this.game && Number.isFinite(this.game.entityId) ? this.game.entityId : 1;
    const norm = normalizeLeashHolder263(holder, gid);
    if (norm.fence) {
      let knot = null;
      for (const o of this.map.values()) {
        if (o.kind === 'leash' && Math.floor(o.x) === norm.fence.x && Math.floor(o.y) === norm.fence.y && Math.floor(o.z) === norm.fence.z) { knot = o; break; }
      }
      e.leashHolderFence263 = norm.fence;
      e.leashHolder = knot ? knot.id : null;
      e.leashHolderWire263 = knot ? knot.id : null;
      return;
    }
    delete e.leashHolderFence263;
    e.leashHolder = norm.holder;
    e.leashHolderWire263 = norm.holder === null ? null : (typeof holder === 'number' ? holder : null);
  }

  isHorse(id) { const e = this.map.get(id); return !!e && e.kind === 'mob' && e.type === 100; }
  isLiving(id) { const e = this.map.get(id); return !!e && e.kind === 'mob'; }

  // Height offsets for riding (Entity.getMountedYOffset / getYOffset)
  // Entity.updateRiderPosition: on the vehicle at getMountedYOffset + the rider's getYOffset (players -0.35); boats
  // seat their rider 0.4 forward along the boat's yaw
  riderPos(v, rider) {
    const y = v.y + this.mountedOffset(v) + (rider === 'player' ? -0.35 : 0);
    if (v.kind !== 'boat') return [v.x, y, v.z];
    const a = v.yaw * Math.PI / 180;
    return [v.x + Math.cos(a) * 0.4, y, v.z + Math.sin(a) * 0.4];
  }

  mountedOffset(v) {
    if (v.kind === 'boat') return -0.3;     // EntityBoat.getMountedYOffset
    if (v.kind === 'minecart') return 0;    // EntityMinecart.getMountedYOffset
    if (v.kind === 'mob') {
      if (v.type === 90) return 0.9 * 0.75 - 0.3;
      if (v.type === 100) return v.height * 0.75 - 0.25;
      if (v.type === 52 || v.type === 59) return v.height * 0.5 - 0.15;
      return v.height * 0.75 - 0.35;
    }
    return v.height * 0.75;
  }

  isInteractive(e, held) {
    const heldName = held ? String(held.name263 || held.itemName || held.name || '').replace(/^minecraft:/, '') : '';
    const leadHeld = !!held && (held.id === 420 || Number(held.itemId263) === 1412 || heldName === 'lead');
    const shearsHeld = !!held && (held.id === 359 || heldName === 'shears');
    if (e.kind === 'leash') return leadHeld || shearsHeld;
    if (e.kind === 'mob') {
      if (e.type === 120 || e.type === 100) return true;
      if (held && (e.type === 92 || e.type === 96) && held.id === 325) return true;
      if (held && e.type === 91 && shearsHeld) return true;
      if (held && held.id === 421) return true;
      if (leadHeld) return true;
      if (e.type === 95 || e.type === 98) return !!e.tamed;
      if (e.type === 90 && e.saddled) return true;
    }
    if (e.kind === 'itemframe' || e.kind === 'armorstand' || e.kind === 'minecart' || e.kind === 'boat') return true;
    return false;
  }

  // Interpolated render position
  interp(e, partial) {
    if(e.pickupVisual)return pickupPosition(e,this.game.player,partial);
    return {
      x: e.prevX + (e.x - e.prevX) * partial,
      y: e.prevY + (e.y - e.prevY) * partial,
      z: e.prevZ + (e.z - e.prevZ) * partial,
    };
  }

  boss() {
    for (const e of this.map.values()) {
      if (e.kind === 'mob' && (e.type === 63 || e.type === 64)) {
        const max = e.type === 63 ? 200 : 300;
        const name = e.customName || (e.type === 63 ? 'Ender Dragon' : 'Wither');
        return { healthScale: Math.max(0, Math.min(1, (e.health || 0) / (e.maxHealth || max))), name };
      }
    }
    return null;
  }

  // Pseudo-entity mirroring the local player (rendered in third person)
  updateSelf() {
    const g = this.game;
    const pl = g.player;
    let s = this.self;
    if (!s) {
      s = this.self = this._base(-1, pl.x, pl.y, pl.z, pl.yaw, pl.pitch);
      s.kind = 'player'; s.typeName = 'Player'; s.pickable = false;
    }
    s.uuid = g.playerUuid || s.uuid; s.name = g.username;
    s.prevX = s.x; s.prevY = s.y; s.prevZ = s.z;
    s.prevYaw = s.yaw; s.prevPitch = s.pitch; s.prevHeadYaw = s.headYaw; s.prevBodyYaw = s.bodyYaw;
    s.prevLimbSwingAmount = s.limbSwingAmount;
    s.x = pl.x; s.y = pl.y; s.z = pl.z;
    s.sleeping=!!pl.sleeping;s.bedPos=g.bedPos;s.width=pl.width;s.height=pl.height;s.eyeHeight=pl.sleeping?.2:pl.sneaking?1.54:1.62;
    s.yaw = pl.yaw; s.pitch = pl.pitch; s.headYaw = pl.yaw;
    s.sneaking = pl.sneaking && !pl.flying; s.onGround = pl.onGround;
    s.swimming = !!pl.swimming;
    s.usingItem = pl.usingItem;
    s.riding = g.ridingEntityId;
    s.ticks++;
    const it = g.interaction;
    s.prevSwingProgress = it.prevSwingProgress; s.swingProgress = it.swingProgress;
    s.equipment = [g.inventory.held(), g.inventory.armor[0], g.inventory.armor[1], g.inventory.armor[2], g.inventory.armor[3]];
    s.hurtTime = g.hurtTime; s.deathTime = g.dead ? Math.min(20, (s.deathTime || 0) + 1) : 0;
    s.metadata = g.selfMetadata || s.metadata;
    if (s.metadata && s.metadata[10] !== undefined) s.skinFlags = s.metadata[10]; else s.skinFlags = g.settings.skinParts;
    s.invisible = !!(g.selfMetadata && (g.selfMetadata[0] & 32)) || g.effects.has(14);
    s.onFire = g.selfMetadata ? !!(g.selfMetadata[0] & 1) : false;
    // LayerCape's sway from the view bobbing of the local player
    s.prevCameraYaw = pl.prevCameraYaw; s.cameraYaw = pl.cameraYaw;
    s.prevDistanceWalked = pl.prevDistanceWalked; s.distanceWalked = pl.distanceWalked;
    this._livingUpdate(s);
    this._updateCape(s);
  }

  // EntityPlayer.updateCape: a point trailing the player (snaps when more than 10 blocks behind), for LayerCape
  _updateCape(e) {
    if (e.chasingX === undefined) { e.chasingX = e.prevChasingX = e.x; e.chasingY = e.prevChasingY = e.y; e.chasingZ = e.prevChasingZ = e.z; }
    e.prevChasingX = e.chasingX; e.prevChasingY = e.chasingY; e.prevChasingZ = e.chasingZ;
    for (const [c, p] of [['chasingX', 'x'], ['chasingY', 'y'], ['chasingZ', 'z']]) {
      const d = e[p] - e[c];
      if (d > 10 || d < -10) { e[c] = e[p]; e['prev' + c[0].toUpperCase() + c.slice(1)] = e[c]; }
    }
    e.chasingX += (e.x - e.chasingX) * 0.25; e.chasingY += (e.y - e.chasingY) * 0.25; e.chasingZ += (e.z - e.chasingZ) * 0.25;
  }

  // EntityBoat.onUpdate: the hurt wobble counts down on the client too
  _boatTick(e) {
    if (e.timeSinceHit > 0) e.timeSinceHit--;
    if (e.damageTaken > 0) e.damageTaken = Math.max(0, e.damageTaken - 1);
  }

  // EntityFireworkRocket.onUpdate (client): speeds up (x / z * 1.15, y + 0.04) between server updates; a spark every
  // tick at y - 0.3
  _fireworkTick(e) {
    if (!(e.inc > 0)) {
      e.motionX = (e.motionX || 0) * 1.15; e.motionZ = (e.motionZ || 0) * 1.15; e.motionY = (e.motionY || 0) + 0.04;
      e.x += e.motionX; e.y += e.motionY; e.z += e.motionZ;
    }
    this.game.particles.spark(e.x, e.y - 0.3, e.z, gauss() * 0.05, -(e.motionY || 0) * 0.5, gauss() * 0.05);
  }

  // EntityDragon.onLivingUpdate (client part): wing animation clock and the 64-tick (yaw, y) ring buffer
  // that drives the neck and tail
  _dragonUpdate(e) {
    if (!e.ring) {
      e.ring = Array.from({ length: 64 }, () => [e.yaw, e.y]);
      e.ringIdx = 0; e.animTime = 0; e.prevAnimTime = 0;
    }
    e.prevAnimTime = e.animTime;
    if (!e.dead) {
      const dx = e.x - e.prevX, dz = e.z - e.prevZ, dy = e.y - e.prevY;
      e.animTime += 0.2 / (Math.sqrt(dx * dx + dz * dz) * 10 + 1) * Math.pow(2, dy);
    }
    if (e.dead) { this._dragonParts(e); return; }
    e.ringIdx = (e.ringIdx + 1) & 63;
    e.ring[e.ringIdx] = [e.yaw, e.y];
    this._dragonParts(e);
  }

  // EntityDragon's EntityDragonPart hitboxes (the dragon itself cannot be hit). Entity ids follow the
  // dragon's: head +1, body +2, tail1..3 +3..+5, wing1 +6, wing2 +7 (order of creation in the constructor).
  _dragonParts(e) {
    if (!e.parts) {
      e.parts = ['head', 'body', 'tail1', 'tail2', 'tail3', 'wing1', 'wing2'].map((name, i) => ({
        id: e.id + 1 + i, kind: 'dragonPart', name, parent: e, pickable: true, metadata: {},
        x: e.x, y: e.y, z: e.z, prevX: e.x, prevY: e.y, prevZ: e.z, width: 0, height: 0,
      }));
    }
    const [head, body, tail1, tail2, tail3, wing1, wing2] = e.parts;
    const off = (i) => e.ring[(e.ringIdx - i) & 63]; // getMovementOffsets(i, 1.0F)
    const wrap = (a) => { a %= 360; if (a >= 180) a -= 360; if (a < -180) a += 360; return a; };
    const set = (p, x, y, z, w, h) => { p.prevX = p.x; p.prevY = p.y; p.prevZ = p.z; p.x = x; p.y = y; p.z = z; p.width = w; p.height = h; };
    const f1 = (off(5)[1] - off(10)[1]) * 10 / 180 * Math.PI;
    const f2 = Math.cos(f1), f11 = -Math.sin(f1);
    const f12 = e.yaw * Math.PI / 180, f13 = Math.sin(f12), f14 = Math.cos(f12);
    set(body, e.x + f13 * 0.5, e.y, e.z - f14 * 0.5, 5, 3);
    set(wing1, e.x + f14 * 4.5, e.y + 2, e.z + f13 * 4.5, 4, 2);
    set(wing2, e.x - f14 * 4.5, e.y + 2, e.z - f13 * 4.5, 4, 2);
    const a5 = off(5), a0 = off(0);
    set(head, e.x + f13 * 5.5 * f2, e.y + (a0[1] - a5[1]) + f11 * 5.5, e.z - f14 * 5.5 * f2, 3, 3);
    [tail1, tail2, tail3].forEach((p, j) => {
      const a = off(12 + j * 2);
      const r = f12 + wrap(a[0] - a5[0]) * Math.PI / 180;
      const f15 = Math.sin(r), f16 = Math.cos(r), f17 = 1.5, f18 = (j + 1) * 2;
      set(p, e.x - (f13 * f17 + f15 * f18) * f2, e.y + (a[1] - a5[1]) - (f18 + f17) * f11 + 1.5, e.z + (f14 * f17 + f16 * f18) * f2, 2, 2);
    });
  }

  // Every hittable box: normal entities plus dragon parts (instead of the dragon itself)
  *pickable() {
    for (const e of this.map.values()) {
      if (e.kind === 'mob' && e.type === 63) { if (e.parts) yield* e.parts; continue; }
      yield e;
    }
  }

  // MovingSoundMinecart (every cart) + MovingSoundMinecartRiding (the cart we sit in): looping rolling sounds
  // whose volume follows the cart's speed
  _minecartSounds() {
    const g = this.game, p = g.player;
    for (const e of this.map.values()) {
      if (e.kind !== 'minecart') continue;
      // Loops are inaudible beyond their range: free the voice instead of
      // mixing (and per-tick updating) hundreds of silent permanent loops
      // while flying over mineshaft terrain. Restarts on approach.
      const dx = e.x - p.x, dy = e.y - p.y, dz = e.z - p.z;
      if (dx * dx + dy * dy + dz * dz >= 1024) {
        if (e.rollSound) { try { e.rollSound.stop(); } catch {} e.rollSound = null; }
        e.rollSoundPending = false; e._rollVol = 0;
        continue;
      }
      const f = Math.hypot(e.x - e.prevX, e.z - e.prevZ);
      if (!e.rollSound && !e.rollSoundPending) {
        e.rollSoundPending = true;
        g.sound.playLoop('entity.minecart.riding', e.x, e.y, e.z).then((h) => { e.rollSound = h; if (!this.map.has(e.id) && h) h.stop(); });
      }
      if (e.rollSound) {
        // Stationary carts keep position and (already-zero) volume: skip
        // both WebAudio updates. Volume only re-sends on material change.
        if (f >= 0.0001) e.rollSound.setPosition([e.x, e.y, e.z]);
        const target = f >= 0.01 ? Math.min(f, 0.5) * 0.7 : 0;
        if (Math.abs((e._rollVol ?? -1) - target) > 0.005) { e._rollVol = target; e.rollSound.setVolume(target); }
      }
      const riding = g.ridingEntityId === e.id;
      let submerged = false;
      if (riding) {
        try {
          const wb = blocks[g.world.getState(Math.floor(e.x), Math.floor(e.y + 0.5), Math.floor(e.z)) >> 4];
          submerged = !!(wb && wb.isLiquid && /water/.test(wb.name || ''));
        } catch { submerged = false; }
      }
      const insideName = submerged ? 'entity.minecart.inside.underwater' : 'entity.minecart.inside';
      if (riding && e.insideSound && e.insideSoundName && e.insideSoundName !== insideName) {
        e.insideSound.stop(); e.insideSound = null; e.insideSoundPending = false;
      }
      if (riding && !e.insideSound && !e.insideSoundPending) {
        e.insideSoundPending = true;
        e.insideSoundName = insideName;
        g.sound.playLoop(insideName, 0, 0, 0, { global: true }).then((h) => { e.insideSound = h; });
      }
      if (e.insideSound) {
        if (!riding) { e.insideSound.stop(); e.insideSound = null; e.insideSoundPending = false; }
        else e.insideSound.setVolume(f >= 0.01 ? Math.min(f, 1) * 0.75 : 0);
      }
    }
  }

  tick() {
    const g = this.game;
    this.updateSelf();
    this._minecartSounds();
    tickPickupVisuals(this);
    for (const e of [...this.map.values()]) {
      // the vehicle we steer was already moved this tick (Game._tickRiding set its previous position)
      if (!e.controlled) {
        e.prevX = e.x; e.prevY = e.y; e.prevZ = e.z;
        e.prevYaw = e.yaw;
      }
      e.prevPitch = e.pitch;
      e.prevHeadYaw = e.headYaw;
      e.prevBodyYaw = e.bodyYaw;
      e.prevLimbSwingAmount = e.limbSwingAmount;
      e.prevSwingProgress = e.swingProgress;
      e.ticks++;
      if (e.id !== g.entityId) g.particles?.sprint?.(e);
      if (e.kind === 'lightning') {
        e.lightningState--;
        if (e.lightningState < 0) {
          if (e.flashes === 0) { this.map.delete(e.id); this.game.entityRenderer.remove(e); continue; }
          if (e.lightningState < -Math.floor(Math.random() * 10)) { e.flashes--; e.lightningState = 1; e.boltVertex = Math.floor(Math.random() * 1e9); g.renderer.lightningTicks = 2; }
        }
        continue;
      }
      // Display teleport interpolation (teleport_duration), then riding / move lerp.
      if (e.kind === 'display' && e.displayTeleport263) {
        const dt = e.displayTeleport263;
        const t = Math.max(0, Math.min(1, ((e.ticks | 0) - (dt.start | 0)) / Math.max(1, dt.dur | 0)));
        e.x = dt.x0 + (dt.x1 - dt.x0) * t;
        e.y = dt.y0 + (dt.y1 - dt.y0) * t;
        e.z = dt.z0 + (dt.z1 - dt.z0) * t;
        e.yaw = dt.yaw0 + wrap(dt.yaw1 - dt.yaw0) * t;
        e.pitch = dt.pitch0 + (dt.pitch1 - dt.pitch0) * t;
        if (t >= 1) {
          e.x = dt.x1; e.y = dt.y1; e.z = dt.z1; e.yaw = dt.yaw1; e.pitch = dt.pitch1;
          e.displayTeleport263 = null;
        }
      } else if (e.riding >= 0 && this.map.get(e.riding)) {
        e.inc = 0;
      } else if (e.inc > 0) {
        e.x += (e.newX - e.x) / e.inc;
        e.y += (e.newY - e.y) / e.inc;
        e.z += (e.newZ - e.z) / e.inc;
        e.yaw += wrap(e.newYaw - e.yaw) / e.inc;
        e.pitch += (e.newPitch - e.pitch) / e.inc;
        e.inc--;
      } else if(e.kind==='item'){
        tickDroppedItem(e,g.world);
      } else if(e.kind==='falling'){
        tickFallingBlock(e,g.world);
      } else if ((e.kind === 'item' || e.kind === 'xp' || e.kind === 'arrow' || e.kind === 'projectile' || e.kind === 'falling' || e.kind === 'tnt') && !(e.kind === 'projectile' && e.type === 76)) {
        // Client-side motion between server updates
        if (e.kind !== 'arrow' || !e.inGround) {
          e.x += e.motionX; e.y += e.motionY; e.z += e.motionZ;
          const drag = e.kind === 'item' || e.kind === 'xp' ? 0.98 : 0.99;
          e.motionX *= drag; e.motionY = (e.motionY - (e.kind === 'projectile' ? 0.03 : 0.04)) * 0.98; e.motionZ *= drag;
          // stop at the ground
          const st = g.world.getState(Math.floor(e.x), Math.floor(e.y), Math.floor(e.z));
          const b = blocks[st >> 4];
          if (b && b.opaque) { e.y = Math.floor(e.y) + 1; e.motionY = 0; e.motionX *= 0.5; e.motionZ *= 0.5; }
        }
      }
      tickEntityEffects(e, this);
      if (e.kind === 'mob' && e.type === 63) this._dragonUpdate(e);
      if (e.kind === 'tnt') e.fuse = Math.max(0, (e.fuse || 80) - 1);
      if (e.kind === 'display' && e.prevData && (e.data.interpolation_duration | 0) > 0 &&
        (e.ticks | 0) >= (e.interpolationStartTick | 0) + (e.data.interpolation_duration | 0)) e.prevData = null;
      if (e.kind === 'boat') this._boatTick(e);
      if (e.kind === 'minecart') { // EntityMinecart.onUpdate: both count down on the client too
        if (e.rollingAmplitude > 0) e.rollingAmplitude--;
        if (e.cartDamage > 0) e.cartDamage = Math.max(0, e.cartDamage - 1);
      }
      if (e.hurtTime > 0) e.hurtTime--;
      // status effects age on the client too, so a missed remove packet cannot
      // leave an entity glowing forever (the server also sends the remove)
      if (e.effects.size) for (const [fxId, fx] of e.effects) if (--fx.duration <= 0) e.effects.delete(fxId);
      if (e.dead) {
        e.deathTime++;
        // EntityLivingBase.onDeathUpdate: at 20 ticks the body is gone in a puff of smoke
        if (isDragon(e)) { tickDragonDeath(e, g); this._dragonParts(e); }
        else if (e.deathTime === 20 && (e.kind === 'mob' || e.kind === 'player')) g.particles.deathPoof(e);
      }
      if (e.kind === 'projectile' && e.type === 76) this._fireworkTick(e);
      if (e.eatingGrass > 0) e.eatingGrass--;
      // Swing progress
      if (e.swinging) {
        e.swingTicks++;
        if (e.swingTicks >= 6) { e.swingTicks = 0; e.swinging = false; }
      } else e.swingTicks = 0;
      e.swingProgress = e.swingTicks / 6;
      if (e.kind === 'player' || e.kind === 'mob' || e.kind === 'armorstand') this._livingUpdate(e);
      if(isSquid(e))tickSquid(e,squidInWater(e,g.world));
      if (e.kind === 'player') this._updateCape(e);
      if (e.onFire && Math.random() < 0.3) g.particles.entityFire && g.particles.entityFire(e);
      // EntityLivingBase.updatePotionEffects: colour in metadata 7, "ambient" (beacon) in 8
      const living = e.kind === 'player' || e.kind === 'mob' || e.kind === 'armorstand';
      const color = living ? e.metadata[7] | 0 : 0;
      if (color > 0) {
        const ambient = !!e.metadata[8];
        let spawn = e.invisible ? Math.random() < 1 / 15 : Math.random() < 0.5;
        if (ambient) spawn = spawn && Math.random() < 0.2;
        if (spawn) g.particles.potionSwirl && g.particles.potionSwirl(e, color, ambient);
      }
    }
    // EntityLivingBase.collideWithNearbyEntities for the local player. A sleeping player has no
    // body in the world, a spectator has noClip, a rider is moved by its vehicle.
    this._collidePlayerWithLiving();
    // Entity.updatePassenger: riders sit on their vehicle's new position (getMountedYOffset + the rider's getYOffset)
    for (const e of this.map.values()) {
      if (e.riding < 0) continue;
      const v = this.map.get(e.riding);
      if (v) [e.x, e.y, e.z] = this.riderPos(v, e.kind);
    }
  }

  _collidePlayerWithLiving() {
    const g = this.game, p = g.player;
    if (!p || p.dead || g.dead || p.noClip || p.spectator || g.sleeping || g.ridingEntityId >= 0) return;
    const q = pushSearchBox(bodyBox(p));
    for (const e of this.map.values()) {
      if (e === p || !canBePushed(e) || e.riding >= 0) continue;
      const eb = bodyBox(e);
      if (!(eb[3] > q[0] && eb[0] < q[3] && eb[4] > q[1] && eb[1] < q[4] && eb[5] > q[2] && eb[2] < q[5])) continue;
      applyEntityCollision(p, e);
    }
  }

  // EntityLivingBase.onUpdate: body yaw + limb swing
  _livingUpdate(e) {
    const d0 = e.x - e.prevX, d1 = e.z - e.prevZ;
    const f = d0 * d0 + d1 * d1;
    let f1 = e.bodyYaw;
    let f2 = 0;
    if (f > 0.0025000002) {
      f2 = Math.sqrt(f) * 3;
      f1 = Math.atan2(d1, d0) * 180 / Math.PI - 90;
    }
    if (e.swingProgress > 0) f1 = e.yaw;
    // func_110146_f
    const yawRef = e.kind === 'mob' ? e.headYaw : e.yaw;
    let df = wrap(f1 - e.bodyYaw);
    e.bodyYaw += df * 0.3;
    let f3 = wrap(yawRef - e.bodyYaw);
    if (f3 < -75) f3 = -75;
    if (f3 >= 75) f3 = 75;
    e.bodyYaw = yawRef - f3;
    if (f3 * f3 > 2500) e.bodyYaw += f3 * 0.2;
    if (e.kind === 'player') e.headYaw = e.yaw;
    // Limb swing
    const dy = e.kind === 'mob' && (e.type === 65 || e.type === 56 || e.type === 61) ? e.y - e.prevY : 0;
    let f4 = Math.sqrt(d0 * d0 + d1 * d1 + dy * dy) * 4;
    if (f4 > 1) f4 = 1;
    // riding: Entity.updateRidden moves the rider after its own update, so it sees no movement and the limbs settle
    if (e.riding >= 0) f4 = 0;
    e.limbSwingAmount += (f4 - e.limbSwingAmount) * 0.4;
    e.limbSwing += e.limbSwingAmount;
    void simplify;
  }
}

export { MOB_NAMES };
