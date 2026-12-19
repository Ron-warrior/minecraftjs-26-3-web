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
  cloudFromPacket263, cloudRadiusUpdate263, displayFromPacket263, applyDisplayUpdate263,
  normalizeLeashHolder263,
} from './other-entities263.js';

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
  50: [0.6, 1.8, 1.62], 51: [0.6, 1.95, 1.74], 52: [1.4, 0.9, 0.65], 53: [3.6, 10.8, 10.44], 54: [0.6, 1.95, 1.74], 55: [0.51, 0.51, 0.31],
  56: [4, 4, 2.6], 57: [0.6, 1.95, 1.74], 58: [0.6, 2.9, 2.55], 59: [0.7, 0.5, 0.45], 60: [0.4, 0.3, 0.1], 61: [0.6, 1.8, 1.62],
  62: [0.51, 0.51, 0.31], 63: [16, 8, 6.8], 64: [0.9, 3.5, 3.15], 65: [0.5, 0.9, 0.81], 66: [0.6, 1.95, 1.62], 67: [0.4, 0.3, 0.1],
  68: [0.85, 0.85, 0.425], 90: [0.9, 0.9, 0.765], 91: [0.9, 1.3, 1.105], 92: [0.9, 1.3, 1.105], 93: [0.4, 0.7, 0.595],
  94: [0.95, 0.95, 0.475], 95: [0.6, 0.8, 0.68], 96: [0.9, 1.3, 1.105], 97: [0.7, 1.9, 1.7], 98: [0.6, 0.7, 0.595],
  99: [1.4, 2.9, 2.465], 100: [1.4, 1.6, 1.36], 101: [0.6, 0.7, 0.595], 120: [0.6, 1.95, 1.62],
  102: [1.2, 0.4, 0.3], 103: [0.6, 1.95, 1.74],
  104: [0.9, 0.5, 0.4], 105: [0.5, 0.3, 0.2], 106: [0.7, 0.4, 0.3],
  107: [0.7, 0.7, 0.35], 108: [0.5, 0.4, 0.3], 109: [0.9, 0.6, 0.4],
  110: [0.6, 1.95, 1.74], 111: [0.6, 1.95, 1.74], 112: [1.3, 1.4, 1.0],
  113: [0.6, 1.95, 1.74], 114: [0.6, 1.95, 1.74], 115: [0.4, 0.8, 0.4], 116: [0.9, 1.87, 1.62],
  117: [0.5, 0.9, 0.7],
  // 26.3 mobs (width, height, eye height)
  121: [0.35, 0.6, 0.51], 122: [0.7, 0.65, 0.55], 123: [0.75, 0.42, 0.36],
  124: [0.55, 0.5, 0.43], 125: [0.6, 1.99, 1.74], 126: [0.6, 1.77, 1.5],
  127: [1.7, 2.375, 2.02], 128: [1.7, 2.375, 2.02], 129: [0.6, 0.7, 0.6],
  130: [0.49, 0.98, 0.83], 131: [0.9, 2.7, 2.3], 132: [1.9975, 1.9975, 0.99875],
  133: [0.6, 0.7, 0.6], 134: [0.5, 0.5, 0.43], 135: [4, 4, 2.6],
  136: [0.8, 0.8, 0.64], 137: [0.9, 1.3, 1.1], 138: [1.3964844, 1.4, 1.19],
  139: [0.6, 1.95, 1.62], 140: [1.3964844, 1.6, 1.36], 141: [0.875, 0.95, 0.81],
  142: [1.3, 1.25, 1.06], 143: [0.6, 1.99, 1.74], 144: [0.6, 1.95, 1.62],
  145: [0.6, 1.95, 1.62], 146: [0.6, 1.95, 1.62], 147: [1.95, 2.2, 1.87],
  148: [1.3964844, 1.6, 1.36], 149: [1.9, 1.75, 1.49], 150: [0.9, 1.7, 1.445],
  151: [0.49, 0.49, 0.31], 152: [0.4, 0.3, 0.25], 153: [0.9, 1.87, 1.62],
  154: [0.6, 1.95, 1.62], 155: [0.9, 2.9, 2.465], 156: [0.7, 2.4, 2.1],
  157: [1.3964844, 1.4, 1.19], 158: [0.875, 0.95, 0.81], 159: [0.6, 1.95, 1.74],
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
  1: [1.5, 0.6], 2: [0.25, 0.25], 10: [0.98, 0.7], 50: [0.98, 0.98], 51: [2, 2], 60: [0.5, 0.5], 61: [0.25, 0.25], 62: [0.25, 0.25],
  63: [1, 1], 64: [0.3125, 0.3125], 65: [0.25, 0.25], 66: [0.3125, 0.3125], 70: [0.98, 0.98], 71: [0.5, 0.5], 72: [0.25, 0.25],
  73: [0.25, 0.25], 75: [0.25, 0.25], 76: [0.25, 0.25], 77: [0.375, 0.5], 78: [0.5, 1.975], 90: [0.25, 0.25],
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
    e.headYaw = e.prevHeadYaw = p.headPitch; // packet's "headPitch" is actually head yaw in 1.8
    const s = MOB_SIZES[p.type] || [0.6, 1.8, 1.62];
    e.width = s[0]; e.height = s[1]; e.eyeHeight = s[2];
    e.motionX = p.velocity.x / 8000; e.motionY = p.velocity.y / 8000; e.motionZ = p.velocity.z / 8000;
    // EntityList id 30: handleSpawnMob creates a real armor stand (ViaRewind sends hologram stands this way)
    if (p.type === 30) { e.kind = 'armorstand'; e.typeName = 'ArmorStand'; e.width = 0.5; e.height = 1.975; e.eyeHeight = 1.975 * 0.85; }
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
    const s = OBJECT_SIZES[p.type] || [0.5, 0.5];
    e.width = s[0]; e.height = s[1]; e.eyeHeight = s[1] * 0.85;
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
      case 78: e.kind = 'armorstand'; e.typeName = 'ArmorStand'; break;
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
    const fields263 = entity263FieldsFromPacket(p);
    if (fields263) {
      if (!e.entity263) e.entity263 = fields263.entity263;
      if (!e.entityName263) e.entityName263 = fields263.entityName263;
      if (!e.name263) e.name263 = fields263.name263;
    }
    if(e.kind==='projectile'&&p.type===63)e.pickable=true; // Native large fireballs can be punched back.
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
    Object.assign(e.metadata, meta);
    this._applyMeta(e);
  }

  _applyMeta(e) {
    const m = e.metadata;
    if (m[0] !== undefined) {
      e.onFire = !!(m[0] & 1);
      e.sneaking = !!(m[0] & 2);
      e.sprinting = !!(m[0] & 8);
      e.usingItem = !!(m[0] & 16);
      e.invisible = !!(m[0] & 32);
    }
    if (m[2] !== undefined) e.customName = m[2];
    if (m[3] !== undefined) e.nameVisible = !!m[3];
    if (m[6] !== undefined && (e.kind === 'mob' || e.kind === 'player')) {
      const prev = e.health;
      e.health = m[6];
      if (e.health <= 0 && prev > 0) e.dead = true;
    }
    if (e.kind === 'item' && m[10]) e.item = m[10];
    if (e.kind === 'itemframe') { e.item = m[8] || null; e.rotation = m[9] || 0; e.box = frameBox263(e.x, e.y, e.z, e.facing, e.width, e.height, e.item); }
    if (e.kind === 'cloud' && m[20] !== undefined) cloudRadiusUpdate263(e, m[20]);
    if (e.kind === 'armorstand' && m[10] !== undefined) {
      // EntityArmorStand.setSize: small = half size, marker = no box (name tag sits right at its feet + 0.5)
      e.armorFlags = m[10];
      const small = !!(m[10] & 1), marker = !!(m[10] & 16);
      if (marker) { e.width = 0; e.height = 0; } else if (small) { e.width = 0.25; e.height = 0.9875; } else { e.width = 0.5; e.height = 1.975; }
    }
    if (e.kind === 'projectile' && e.type === 76 && m[8]) e.item = m[8];
    if (e.kind === 'arrow' && m[16] !== undefined) e.critical = !!(m[16] & 1);
    if (e.kind === 'boat') {
      // EntityBoat: time since hit, forward direction and damage drive the hurt wobble
      if (m[17] !== undefined) e.timeSinceHit = m[17];
      if (m[18] !== undefined) e.forwardDirection = m[18];
      if (m[19] !== undefined) e.damageTaken = m[19];
    }
    if (e.kind === 'minecart') {
      // EntityMinecart: rolling amplitude / direction and damage drive the hurt wobble
      if (m[17] !== undefined) e.rollingAmplitude = m[17];
      if (m[18] !== undefined) e.rollingDirection = m[18];
      if (m[19] !== undefined) e.cartDamage = m[19];
      if (m[20] !== undefined) e.displayBlock = m[20];
      if (m[21] !== undefined) e.displayOffset = m[21];
      if (m[22] !== undefined) e.customDisplay = !!m[22];
    }
    if (e.kind === 'mob') {
      if (m[12] !== undefined) e.child = m[12] < 0;
      switch (e.type) {
        case 51: if (m[13] !== undefined) e.wither = m[13] === 1; break;
        case 54: case 57: if (m[13] !== undefined) e.villagerZombie = !!m[13]; if (m[12] !== undefined) e.child = m[12] === 1; break;
        case 55: case 62: if (m[16] !== undefined) { e.size = m[16]; e.width = e.height = 0.51000005 * e.size; } break;
        case 50: if (m[16] !== undefined) e.creeperState = m[16]; if (m[17] !== undefined) e.powered = !!m[17]; break;
        case 91: if (m[16] !== undefined) { e.fleece = m[16] & 15; e.sheared = !!(m[16] & 16); } break;
        case 90: if (m[16] !== undefined) e.saddled = !!m[16]; break;
        case 95: if (m[16] !== undefined) { e.sitting = !!(m[16] & 1); e.angry = !!(m[16] & 2); e.tamed = !!(m[16] & 4); }
          if (m[18] !== undefined) e.wolfHealth = m[18]; if (m[20] !== undefined) e.collar = m[20]; break;
        case 98: if (m[16] !== undefined) { e.sitting = !!(m[16] & 1); e.tamed = !!(m[16] & 4); } if (m[18] !== undefined) e.catType = m[18]; break;
        case 129: if (m[16] !== undefined) { e.sitting = !!(m[16] & 1); e.tamed = !!(m[16] & 4); } if (m[18] !== undefined) e.catType = m[18]; break;
        case 134: if (m[16] !== undefined) e.frogVariant = m[16] & 3; break;
        case 127: case 128: if (m[16] !== undefined) e.saddled = !!m[16]; break;
        case 123: if (m[17] !== undefined) e.axolotlVariant = m[17] & 3; break;
        case 133: if (m[17] !== undefined) e.foxType = m[17] & 1; break;
        case 150: if (m[17] !== undefined) e.striderCold = !!m[17]; break;
        case 142: if (m[17] !== undefined) e.pandaVariant = m[17] & 7; break;
        case 120: if (m[16] !== undefined) e.profession = m[16]; break;
        case 58: if (m[16] !== undefined) e.carried = m[16]; if (m[17] !== undefined) e.carriedMeta = m[17]; if (m[18] !== undefined) e.screaming = !!m[18]; break;
        case 65: if (m[16] !== undefined) e.hanging = !!(m[16] & 1); break;
        case 100: if (m[16] !== undefined) e.horseFlags = m[16]; if (m[19] !== undefined) e.horseType = m[19]; if (m[20] !== undefined) e.horseVariant = m[20]; if (m[22] !== undefined) e.horseArmor = m[22]; break;
        case 101: if (m[18] !== undefined) e.rabbitType = m[18]; break;
        case 68: if (m[17] !== undefined && e.guardianTarget !== m[17]) { e.guardianTarget = m[17]; e.guardianBeamTicks = 0; } if (m[16] !== undefined) { e.elder = !!(m[16] & 4); if (e.elder) { e.width = e.height = 1.9975; } } break;
        case 64: if (m[20] !== undefined) e.invulTime = m[20]; break;
        case 61: if (m[16] !== undefined) e.blazeOnFire = !!m[16]; break;
        case 66: if (m[21] !== undefined) e.witchAggressive = !!m[21]; break;
        case 104: if (m[16] !== undefined) e.phantomSize = m[16]; break;
        case 106: if (m[16] !== undefined) e.salmonSize = m[16]; break;
        case 107: if (m[16] !== undefined) e.puff = m[16]; break;
        case 108:
          if (m[16] !== undefined) e.tropShape = m[16];
          if (m[17] !== undefined) e.tropBase = m[17];
          if (m[18] !== undefined) e.tropPattern = m[18];
          if (m[19] !== undefined) e.tropPatternColor = m[19];
          break;
        case 112: if (m[16] !== undefined) e.standing = !!m[16]; break;
        case 115: if (m[16] !== undefined) e.vexCharge = !!m[16]; break;
        case 116: if (m[19] !== undefined) e.llamaCoat = m[19] || 0; break;
        // parrot: meta 16 bit0 sit + bit2 tame (wolf/ocelot convention), meta 19 variant (llama-coat pattern), meta 22 dancing (jukebox party)
        case 117: if (m[16] !== undefined) { e.sitting = !!(m[16] & 1); e.tamed = !!(m[16] & 4); } if (m[19] !== undefined) e.parrotVariant = m[19] || 0; if (m[22] !== undefined) e.dancing = !!m[22]; break;
        default: break;
      }
    }
    if (e.kind === 'player' && m[10] !== undefined) e.skinFlags = m[10];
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
      case 2: e.hurtTime = 10; g.sound.playEntityHurt(e); break;
      case 3: e.dead = true; e.health = 0; g.sound.playEntityDeath(e); break;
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
        g.sound.playLoop('minecart.base', e.x, e.y, e.z).then((h) => { e.rollSound = h; if (!this.map.has(e.id) && h) h.stop(); });
      }
      if (e.rollSound) {
        // Stationary carts keep position and (already-zero) volume: skip
        // both WebAudio updates. Volume only re-sends on material change.
        if (f >= 0.0001) e.rollSound.setPosition([e.x, e.y, e.z]);
        const target = f >= 0.01 ? Math.min(f, 0.5) * 0.7 : 0;
        if (Math.abs((e._rollVol ?? -1) - target) > 0.005) { e._rollVol = target; e.rollSound.setVolume(target); }
      }
      const riding = g.ridingEntityId === e.id;
      if (riding && !e.insideSound && !e.insideSoundPending) {
        e.insideSoundPending = true;
        g.sound.playLoop('minecart.inside', 0, 0, 0, { global: true }).then((h) => { e.insideSound = h; });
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
