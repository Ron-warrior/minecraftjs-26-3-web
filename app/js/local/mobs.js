// Local-SP mobs: simple authoritative mobs for the integrated server.
// Rendering/sound/animation all happen client-side from spawn packets; this
// module only simulates position, health, targeting and drops.
import { chunkRandom, JavaRandom } from './random.js';
import { newEffects, addEffect, effectAmp, tickEffects, packEffects, unpackEffects } from './vanilla/effects.js';
import { SKELETON_SPEED, skeletonUncertainty, skeletonArrowDamage, tippedDuration } from './vanilla/arrow.js';
import { getPotionEffects, isIds263Ready, itemName263 as _itemName263, getBiome263 } from '../modules/shared.js';
import { applyInfestedOnHurt, applyDeathEffects } from './vanilla/potion-effects263.js';
import { SUPPORTED_MOB_TYPES, mobEligible, mobToRow, mobToExtras, rowToMob, eventToLive, isAddedMobRustReady } from './vanilla26/entity-rows263.js';
import { rollMobLoot } from './vanilla26/loot263.js';
import { isSmiteSensitive263, isArthropod263 } from './vanilla26/entity-tags263.js';
import { isBreedFood263 } from './vanilla26/item-tags263.js';
import { smeltsLootEnchant263 } from './vanilla26/enchant263.js';
import { enchantment263 } from './vanilla26/tags263.js';
import { NATURAL_SPAWNS263_BY_ID, SPAWN_RULES263, spawnRule263 } from './vanilla26/mob-spawn-data263.js';
import { mobSpawnOverridesAt263, repoMobTypeForName263, naturalSpawnGroupPlacement263, spawnPlacementValid263, maxSpawnClusterFor263, blockCollisionBoxesAtRest263 } from './vanilla26/spawn-overrides263.js';
import { MOB_STATS263, mobStats263 } from './vanilla26/mob-stats263.js';
import { MOB_AI263, mobAI263 } from './vanilla26/ai263.js';
import { mobMetadata263, sendMobMeta263, mobMetaForFields263, recordMobMeta263, mobMetaIndex263, mobEntityName263, ownerUuidFor263 } from './vanilla26/mob-meta263.js';
import { playSound263, playEntitySound263, playBlockSound263, entitySoundName263, entitySoundOptions263 } from './vanilla26/sounds263.js';
import { entitySound263 } from '../audio/entity-sounds263.js';
// (S5: the custom-ring stronghold gate is retired — exact portal-room
// spawners arrive pre-typed via rec.spawners in server getChunk.)

const T = {
  creeper: 50, skeleton: 51, spider: 52, zombie: 54, enderman: 58,
  ghast: 56, pigman: 57, blaze: 61, magma: 62, witch: 66,
  guardian: 68,
  pig: 90, sheep: 91, cow: 92, chicken: 93, squid: 94, villager: 120,
  ocelot: 98, mooshroom: 96,
  bat: 65, rabbit: 101, snowman: 97,
  horse: 100,
  slime: 55,
  wolf: 95,
  golem: 99,
  cavespider: 59,
  silverfish: 60,
  turtle: 102,
  drowned: 103,
  phantom: 104, cod: 105, salmon: 106, puffer: 107, tropical: 108,
  dolphin: 109,
  husk: 110, stray: 111, bear: 112,
  vindicator: 113, evoker: 114, vex: 115, llama: 116,
  parrot: 117,
  // 26.3 missing mobs (legacy ids 121-159, audit order)
  allay: 121, armadillo: 122, axolotl: 123, bee: 124, bogged: 125, breeze: 126,
  camel: 127, camel_husk: 128, cat: 129, copper_golem: 130, creaking: 131,
  elder_guardian: 132, fox: 133, frog: 134, happy_ghast: 135, glow_squid: 136,
  goat: 137, hoglin: 138, illusioner: 139, mule: 140, nautilus: 141,
  panda: 142, parched: 143, piglin: 144, piglin_brute: 145, pillager: 146,
  ravager: 147, skeleton_horse: 148, sniffer: 149, strider: 150,
  sulfur_cube: 151, tadpole: 152, trader_llama: 153, wandering_trader: 154,
  warden: 155, wither_skeleton: 156, zoglin: 157, zombie_nautilus: 158,
  zombie_villager: 159,
};
const HOSTILE = new Set([50, 51, 52, 54, 55, 58, 59, 60, 63, 64, 56, 61, 62, 66, 68, 103, 104, 110, 111, 113, 114, 115,
  // 26.3 hostile mobs
  125, 126, 128, 131, 132, 138, 139, 143, 144, 145, 146, 147, 151, 155, 156, 157, 158, 159]);
// 26.3 hostiles that hunt in daylight too (the rest use the night/cave rule).
const ALWAYS_HOSTILE = new Set([125, 126, 128, 131, 132, 138, 139, 143, 144, 145, 146, 147, 151, 155, 156, 157, 158, 159]);
const AQUATIC = new Set([123, 136, 141, 152, 158]);
const FLYING = new Set([121, 124, 126, 135]);
const NEW_RANGED = new Set([125, 139, 143, 146]); // bogged, illusioner, parched, pillager
const MELEE = { 50: 0, 51: 2, 52: 2, 59: 2, 60: 1, 54: 3, 55: 2, 58: 4, 63: 10, 64: 8, 56: 0, 57: 5, 61: 3, 62: 4, 95: 4, 103: 3, 104: 6, 109: 3, 110: 3, 111: 2, 112: 6, 113: 13, 115: 14, 117: 0 }; // legacy base damage
// stray skeletons replace skeletons in these (folded) biomes, vanilla 80%:
// frozenOcean 10, frozenRiver 11, icePlains 12, coldBeach 26, coldTaiga 30
const SNOWY = new Set([10, 11, 12, 26, 30]);
// wild wolf 8 HP / tamed 20 HP (vanilla): table holds wild; tameWolf upgrades + re-sends maxHealth
const MAXHP = { 50: 20, 51: 20, 52: 16, 59: 12, 60: 8, 54: 20, 58: 40, 90: 10, 91: 8, 92: 10, 93: 4, 94: 10, 63: 200, 64: 300, 56: 10, 57: 20, 61: 20, 62: 16, 69: 30, 120: 20, 100: 20, 95: 8, 99: 100, 66: 26, 68: 30, 65: 6, 97: 4, 101: 3, 98: 10, 96: 10, 102: 30, 103: 20, 104: 20, 105: 3, 106: 3, 107: 3, 108: 3, 109: 10, 110: 20, 111: 20, 112: 30, 113: 24, 114: 24, 115: 14, 116: 20, 117: 6 };
const SPEED = { 50: 0.23, 51: 0.25, 52: 0.3, 59: 0.3, 60: 0.25, 54: 0.23, 55: 0.2, 58: 0.3, 90: 0.15, 91: 0.12, 92: 0.15, 93: 0.15, 94: 0.1, 56: 0.3, 57: 0.23, 61: 0.3, 62: 0.2, 64: 0.45, 120: 0.12, 100: 0.25, 95: 0.3, 99: 0.25, 66: 0.25, 68: 0.25, 65: 0.25, 97: 0.2, 101: 0.3, 98: 0.3, 96: 0.15, 102: 0.15, 103: 0.23, 104: 0.3, 105: 0.15, 106: 0.15, 107: 0.12, 108: 0.15, 109: 0.25, 110: 0.23, 111: 0.25, 112: 0.25, 113: 0.35, 114: 0.3, 115: 0.3, 116: 0.2, 117: 0.2 };
// Added 26.3 mobs (ids 121..159) read HP, speed, melee damage and dimensions
// from the single data-layer table app/data/mc263-mob-stats.json (via
// mob-stats263.js). No added-mob stats live in this file.
const isAddedMob263 = (type) => type >= 121 && type <= 159;
function maxHp263(type) {
  if (isAddedMob263(type)) { const st = mobStats263(type); if (st) return st.maxHealth; }
  return MAXHP[type] || 10;
}
function speed263(type, fallback = 0.2) {
  if (isAddedMob263(type)) { const st = mobStats263(type); if (st) return st.movementSpeed; }
  return SPEED[type] || fallback;
}
function melee263(type) {
  if (isAddedMob263(type)) { const st = mobStats263(type); return st ? st.attackDamage : 0; }
  return MELEE[type] !== undefined ? MELEE[type] : 2;
}
function dims263(type) {
  if (isAddedMob263(type)) { const st = mobStats263(type); if (st) return [st.width, st.height]; }
  return NEW_DIMS[type] || null;
}
// 26.3 idle/variant one-shot events from the real entity table. The ambient
// timer alternates base ambient voices and these real variants so idle
// sounds are not just a second copy of the ambient event.
const IDLE_VARIANTS263 = Object.freeze({
  allay: ['ambient_with_item', 'ambient_without_item'],
  armadillo: ['peek', 'roll', 'eat'],
  axolotl: ['idle_water', 'idle_air', 'swim', 'splash'],
  bee: ['pollinate', 'loop_aggressive'],
  breeze: ['idle_air', 'idle_ground', 'slide', 'whirl'],
  camel: ['eat', 'sit', 'stand'],
  camel_husk: ['eat', 'sit', 'stand'],
  cat: ['purr', 'purreow', 'stray_ambient', 'beg_for_food', 'eat'],
  cod: ['flop'], salmon: ['flop'], tropical_fish: ['flop'],
  creaking: ['sway', 'twitch'],
  dolphin: ['ambient_water', 'play', 'jump', 'swim', 'eat'],
  donkey: ['eat', 'angry', 'jump'], mule: ['eat', 'angry', 'jump'],
  drowned: ['ambient_water', 'swim'],
  elder_guardian: ['ambient_land', 'flop'], guardian: ['ambient_land', 'flop'],
  fox: ['sniff', 'sleep', 'eat', 'screech'],
  frog: ['eat', 'lay_spawn'],
  goat: ['eat', 'long_jump'],
  hoglin: ['retreat', 'angry'],
  horse: ['breathe', 'gallop', 'eat', 'angry'],
  llama: ['eat', 'angry'], trader_llama: ['eat', 'angry'],
  nautilus: ['swim', 'eat', 'ambient_land'], zombie_nautilus: ['swim', 'eat', 'ambient_land'],
  panda: ['worried_ambient', 'aggressive_ambient', 'pre_sneeze', 'sneeze', 'eat'],
  parrot: ['imitate.creeper', 'imitate.zombie', 'imitate.skeleton', 'imitate.spider', 'imitate.enderman', 'imitate.witch', 'imitate.warden', 'imitate.ghast', 'imitate.blaze', 'imitate.piglin', 'eat'],
  pig: ['eat'],
  piglin: ['jealous', 'retreat', 'celebrate', 'admiring_item'],
  piglin_brute: ['angry'],
  polar_bear: ['ambient_baby', 'warning'],
  rabbit: ['jump'],
  sniffer: ['sniffing', 'searching', 'scenting', 'happy', 'digging'],
  strider: ['happy', 'retreat'],
  turtle: ['ambient_land', 'swim', 'shamble'],
  wandering_trader: ['trade', 'yes', 'no', 'drink_milk'],
  warden: ['sniff', 'heartbeat', 'agitated', 'listening', 'tendril_clicks'],
  wolf: ['pant', 'whine', 'growl', 'shake'],
  zombie_horse: ['eat', 'angry'],
  zombified_piglin: ['angry'], zoglin: ['angry'],
});
const VILLAGER_WORK263 = ['work_farmer', 'work_librarian', 'work_cleric', 'work_weaponsmith', 'work_butcher'];
// vanilla 1.8 breeding foods (babies eat the same foods to grow faster). 120:
// villagers go willing on bread/carrots/potatoes (door-gated in breedMate)
// 26.3 mobs use the real vanilla foods (26.3 item row ids where needed).
const LOVE_FOOD = { 90: [391, 392], 91: [296], 92: [296], 93: [295, 361, 362, 372], 96: [296], 95: [319, 320, 363, 364, 365, 366, 367], 98: [349], 101: [391, 396, 38], 100: [296, 353, 170, 260, 322, 396], 120: [297, 391, 392], 102: [2354], 116: [170],
  // 26.3 mobs: armadillo spider eye, axolotl tropical fish bucket, bee flowers,
  // camel cactus, cat raw fish, fox sweet berries, frog slimeball, goat wheat,
  // hoglin crimson fungus, happy ghast snowball, panda bamboo, strider warped fungus,
  // trader llama hay bale. Mules are sterile (not listed).
  122: [375], 123: [6073], 124: [37, 38, 2596, 2599, 2600, 2601, 2602, 2603, 2604, 2605, 2606, 2607, 2598, 2976],
  127: [81], 129: [6114, 6115, 349], 133: [6319], 134: [341], 135: [332], 137: [296],
  138: [3146], 142: [3066], 150: [3137], 153: [170] };
const NEW_DIMS = {};
// 26.3 natural-spawn names -> legacy live type ids.
const NAT263_TYPE = { armadillo: 122, axolotl: 123, bogged: 125, camel: 127, fox: 133,
  frog: 134, glow_squid: 136, goat: 137, hoglin: 138, nautilus: 141, panda: 142,
  parched: 143, piglin: 144, strider: 150, sulfur_cube: 151, zombie_villager: 159 };

// EntityLivingBase.collideWithNearbyEntities / Entity.applyEntityCollision (1.8.9).
// The numbers are copied exactly from app/js/game/entities.js (the client copy of the same
// rule): the search box is grown 0.2 in x/z, the centre threshold is 0.01, the axis is
// normalised by the float sqrt of the larger axis difference, 1/d is capped at 1.0 and the
// scale is 0.05. Spectators (noClip), sleeping, mounted bodies and coincident centres push
// nothing. docs/pushing-leads-and-shader-settings.md: rules that say "1.9+" do not apply;
// 1.8.9 keeps this older rule.
export const MOB_PUSH_MIN = 0.01;
export const MOB_PUSH_SCALE = Math.fround(0.05);
export const MOB_PUSH_EXPAND = Math.fround(0.2);

export function mobCollisionImpulse(ax, az, bx, bz, aReduction = 0) {
  const dx = bx - ax, dz = bz - az;
  let d = Math.max(Math.abs(dx), Math.abs(dz)); // MathHelper.abs_max
  if (!(d >= MOB_PUSH_MIN)) return null;
  d = Math.fround(Math.sqrt(d));               // MathHelper.sqrt_double is a float
  let ux = dx / d, uz = dz / d;
  let inv = 1 / d;
  if (inv > 1) inv = 1;
  ux *= inv * MOB_PUSH_SCALE * (1 - aReduction);
  uz *= inv * MOB_PUSH_SCALE * (1 - aReduction);
  return { ax: -ux, az: -uz, bx: ux, bz: uz };
}

export function mobBox(e) {
  const hw = (e.width || 0.6) / 2;
  return [e.x - hw, e.y, e.z - hw, e.x + hw, e.y + (e.height || 1.8), e.z + hw];
}

// The 0.2 x/z grown hit boxes overlap: that is what lets the impulse fire.
export function mobBoxesTouch(a, b) {
  const A = mobBox(a), B = mobBox(b);
  return A[3] + MOB_PUSH_EXPAND > B[0] && A[0] - MOB_PUSH_EXPAND < B[3] &&
         A[4] > B[1] && A[1] < B[4] &&
         A[5] + MOB_PUSH_EXPAND > B[2] && A[2] - MOB_PUSH_EXPAND < B[5];
}

// Legacy mob type id -> real 26.3 entity name (same table as server.js's
// mapped_entity_type response). Used for entity_type tag lookups.
const MOB_NAME263 = {
  50: 'creeper', 51: 'skeleton', 52: 'spider', 53: 'giant', 54: 'zombie', 55: 'slime', 56: 'ghast',
  57: 'zombified_piglin', 58: 'enderman', 59: 'cave_spider', 60: 'silverfish', 61: 'blaze',
  62: 'magma_cube', 63: 'ender_dragon', 64: 'wither', 65: 'bat', 66: 'witch', 67: 'endermite',
  68: 'guardian', 69: 'shulker', 90: 'pig', 91: 'sheep', 92: 'cow', 93: 'chicken', 94: 'squid', 95: 'wolf',
  96: 'mooshroom', 97: 'snow_golem', 98: 'ocelot', 99: 'iron_golem', 100: 'horse', 101: 'rabbit',
  102: 'turtle', 103: 'drowned', 104: 'phantom', 105: 'cod', 106: 'salmon', 107: 'pufferfish',
  108: 'tropical_fish', 109: 'dolphin', 110: 'husk', 111: 'stray', 112: 'polar_bear',
  113: 'vindicator', 114: 'evoker', 115: 'vex', 116: 'llama', 117: 'parrot', 118: 'zombie_horse',
  119: 'donkey', 120: 'villager',
  121: 'allay', 122: 'armadillo', 123: 'axolotl', 124: 'bee', 125: 'bogged',
  126: 'breeze', 127: 'camel', 128: 'camel_husk', 129: 'cat', 130: 'copper_golem',
  131: 'creaking', 132: 'elder_guardian', 133: 'fox', 134: 'frog', 135: 'happy_ghast',
  136: 'glow_squid', 137: 'goat', 138: 'hoglin', 139: 'illusioner', 140: 'mule',
  141: 'nautilus', 142: 'panda', 143: 'parched', 144: 'piglin', 145: 'piglin_brute',
  146: 'pillager', 147: 'ravager', 148: 'skeleton_horse', 149: 'sniffer', 150: 'strider',
  151: 'sulfur_cube', 152: 'tadpole', 153: 'trader_llama', 154: 'wandering_trader',
  155: 'warden', 156: 'wither_skeleton', 157: 'zoglin', 158: 'zombie_nautilus',
  159: 'zombie_villager',
};

export function mobName263(type) {
  return MOB_NAME263[type | 0] || null;
}

const bareName = (s) => String(s == null ? '' : s).replace(/^minecraft:/, '');

// Villager willingness quota per 26.3 item name (bread 3; crops 12).
const VILLAGER_FOOD_QUOTA263 = { bread: 3, carrot: 12, potato: 12, beetroot: 12 };

export class Mobs {
  constructor(server) {
    this.s = server;
    this.HOSTILE = HOSTILE; // exposed for server-side arrow-avenge (same set as melee)
    this.list = new Map(); // id -> mob
    this.spits = new Map(); // id -> llama spit {x,y,z,vx,vy,vz,age,by}
    this.fireballs = new Map(); // id -> fireball (ghast/blaze shots, explode on touch)
    this.spawners = new Map(); // "x,y,z" -> {type, cd}
    this.rnd = chunkRandom(server.seed, 777, 999);
    // UUIDs for saved mobs: deterministic per (seed, spawn counter) so a
    // reloaded mob keeps the same identity across boots (vanilla UUIDMost/
    // UUIDLeast). New spawns never reuse a saved slot: restoreMob() only
    // stamps a UUID when the save is loaded once.
    this._uuidN = 0;
  }

  // True in native 26.3 worlds: item/entity/enchantment tags drive gameplay.
  // Legacy 1.8 worlds (and test stubs without a generator) keep the old path.
  tags263On() {
    return !!(this.s && this.s.generator === '263');
  }

  // Bare 26.3 item name for a live stack (item tags live in 26.3 names).
  heldName263(held) {
    if (!held) return '';
    const direct = bareName(held.name || held.itemName263 || '');
    if (direct) return direct;
    try { if (isIds263Ready()) return bareName(_itemName263(held.id | 0, held.damage || 0)); } catch {}
    try {
      if (this.s && typeof this.s.itemLabel === 'function') {
        const l = this.s.itemLabel(held.id);
        if (l && l !== String(held.id)) return bareName(l);
      }
    } catch {}
    return '';
  }

  mobUuid() {
    this._uuidN = (this._uuidN || 0) + 1;
    let seed = 0n;
    try { seed = BigInt(this.s.seedString || this.s.seed || 0); } catch { seed = 0n; }
    const jr = new JavaRandom(BigInt.asIntN(64, seed + BigInt(this._uuidN) * 0x9E3779B97F4A7C15n));
    return [jr.nextLong().toString(), jr.nextLong().toString()]; // strings: JSON-safe, exact
  }

  // ---- persistence (chunk entity NBT, vanilla-shaped) ---------------------
  // packMob serializes one live mob to a plain object; restoreMob rebuilds
  // it field-identical. Ephemeral AI state (wander targets, cooldowns) is
  // dropped on purpose: vanilla also re-plans after a reload.
  packMob(m) {
    const o = {
      uuid: m.uuid || null, type: m.type,
      x: m.x, y: m.y, z: m.z, yaw: m.yaw || 0, vx: m.vx || 0, vy: m.vy || 0, vz: m.vz || 0,
      health: m.health, maxHp: m.maxHp || null, age: m.age || 0,
      tame: !!m.tame, sitting: !!m.sitting, owner: m.owner || null, ownerUuid: ownerUuidFor263(m.ownerUuid ?? m.owner) || null,
      name: m.customName || m.name || null, nameVisible: !!m.nameVisible,
      baby: m.baby || 0, love: m.love || 0, cool: m.cool || 0,
      fleece: m.fleece ?? null, sheared: !!m.sheared,
      prof: m.prof ?? null, tradeSeed: m.tradeSeed ?? null,
      size: m.size ?? null, horseType: m.horseType ?? null, variant: m.variant ?? null,
      armor: m.armor ?? null, saddled: !!m.saddled, hasChest: !!m.hasChest,
      temper: m.temper ?? null, maxTemper: m.maxTemper ?? null,
      slots: m.slots ? m.slots.map((sl) => (sl ? { ...sl } : null)) : null,
      collar: m.collar ?? null, catType: m.catType ?? null, rabbitType: m.rabbitType ?? null,
      shroom: m.shroom ?? null, elder: !!m.elder, puff: m.puff ?? null,
      foxType: m.foxType ?? null, frogVariant: m.frogVariant ?? null, pandaVariant: m.pandaVariant ?? null,
      striderCold: m.striderCold ?? null, llamaCoat: m.llamaCoat ?? null, axolotlVariant: m.axolotlVariant ?? null,
      phantomSize: m.phantomSize ?? null, anchor: m.anchor ? { ...m.anchor } : null,
      homeBeach: m.homeBeach ? { ...m.homeBeach } : null,
      angry: !!m.angry, anger: m.anger || 0,
      leashHolder: m.leashHolder ?? null,
      effects: packEffects(m.effects),
      persisted: !!m.persisted,
      silent: !!m.silent, noGravity: !!m.noGravity, glowing: !!m.glowing, air: m.air ?? null,
      powered: !!m.powered, villagerType: m.villagerType ?? null, villagerLevel: m.villagerLevel ?? null,
      burnT: m.burnT || 0, carried: m.carried || 0, carriedMeta: m.carriedMeta || 0,
    };
    return o;
  }

  restoreMob(o) {
    // Spawn through the normal path (packets + attributes), then overwrite
    // the persistent fields. The spawn packet already raced out with the
    // table max; the metadata/attribute re-sends below correct it.
    const m = this.spawn(o.type, o.x, o.y, o.z);
    m.uuid = o.uuid || this.mobUuid();
    m.x = o.x; m.y = o.y; m.z = o.z; m.yaw = o.yaw || 0;
    m.vx = o.vx || 0; m.vy = o.vy || 0; m.vz = o.vz || 0;
    m.health = o.health; m.age = o.age || 0;
    m.tame = !!o.tame; m.sitting = !!o.sitting; m.owner = o.owner || null;
    m.ownerUuid = o.ownerUuid || (o.owner ? ownerUuidFor263(o.owner) : null);
    m.burnT = o.burnT || 0;
    m.carried = o.carried || 0; m.carriedMeta = o.carriedMeta || 0;
    m.customName = o.name || null; m.name = o.name || null; m.nameVisible = !!o.nameVisible;
    m.baby = o.baby || 0; m.love = o.love || 0; m.cool = o.cool || 0;
    if (o.fleece != null && m.type === 91) { m.fleece = o.fleece; }
    if (o.sheared) m.sheared = true;
    if (o.prof != null) m.prof = o.prof;
    if (o.tradeSeed != null) m.tradeSeed = o.tradeSeed;
    if (o.size != null) m.size = o.size;
    if (o.horseType != null) m.horseType = o.horseType;
    if (o.variant != null) m.variant = o.variant;
    if (o.armor != null) m.armor = o.armor;
    if (o.saddled) m.saddled = true;
    if (o.hasChest) m.hasChest = true;
    if (o.temper != null) m.temper = o.temper;
    if (o.maxTemper != null) m.maxTemper = o.maxTemper;
    if (o.slots) m.slots = o.slots.map((sl) => (sl ? { ...sl } : null));
    if (o.collar != null) m.collar = o.collar;
    if (o.catType != null) m.catType = o.catType;
    if (o.rabbitType != null) m.rabbitType = o.rabbitType;
    if (o.shroom != null) m.shroom = o.shroom;
    if (o.foxType != null) m.foxType = o.foxType;
    if (o.frogVariant != null) m.frogVariant = o.frogVariant;
    if (o.pandaVariant != null) m.pandaVariant = o.pandaVariant;
    if (o.striderCold != null) m.striderCold = o.striderCold;
    if (o.llamaCoat != null) m.llamaCoat = o.llamaCoat;
    if (o.axolotlVariant != null) m.axolotlVariant = o.axolotlVariant;
    if (o.elder) m.elder = true;
    if (o.puff != null) m.puff = o.puff;
    if (o.phantomSize != null) m.phantomSize = o.phantomSize;
    if (o.anchor) m.anchor = { ...o.anchor };
    if (o.homeBeach) m.homeBeach = { ...o.homeBeach };
    m.anger = o.anger || 0;
    m.leashHolder = o.leashHolder ?? null;
    m.persisted = o.persisted !== undefined ? !!o.persisted : false;
    m.effects = unpackEffects(o.effects || o.fx); // o.fx: pre-effects saves
    m.silent = !!o.silent; m.noGravity = !!o.noGravity; m.glowing = !!o.glowing;
    if (o.air != null) m.air = o.air;
    m.powered = !!o.powered;
    if (o.villagerType != null) m.villagerType = o.villagerType;
    if (o.villagerLevel != null) m.villagerLevel = o.villagerLevel;
    // max health: slime size drives it; saved maxHp wins over the table
    const maxHp = o.maxHp || (o.size != null && (o.type === 55 || o.type === 62) ? o.size * o.size : maxHp263(o.type));
    if (maxHp) {
      m.maxHp = maxHp;
      this.s.send({ name: 'update_attributes', entityId: m.id, properties: [{ key: 'generic.maxHealth', value: maxHp }] });
    }
    m.hpSent = Math.ceil(m.health);
    sendMobMeta263(this.s, m, { force: true });
    m.restored = true;
    return m;
  }

  pendingMobsInChunk(cx, cz, dim) {
    // Saved mobs waiting for their chunk to stream in. The server keeps
    // this list per dimension (dimState.savedMobs) and feeds it here on
    // chunk send; restored mobs are removed so a chunk can never
    // duplicate them, and a second stream of the same chunk finds none.
    const all = this.savedMobs && this.savedMobs.get(dim);
    if (!all || !all.length) return [];
    const here = [], rest = [];
    for (const o of all) (Math.floor(o.x / 16) === cx && Math.floor(o.z / 16) === cz) ? here.push(o) : rest.push(o);
    this.savedMobs.set(dim, rest);
    return here;
  }


  isNight() {
    const t = ((Math.floor(this.s.time) % 24000) + 24000) % 24000;
    return t > 13000 && t < 23000;
  }

  solidAt(x, y, z) {
    const id = (this.s.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)) >> 4);
    const d = this.s.blockDef(id);
    if (!d || id === 0) return false;
    if (d.isLiquid) return false;
    return d.boundingBox === 'block';
  }

  // Exact block collision hook for spawn placement and other mob checks.
  // Uses real 26.3 per-state collision shapes when available, then the
  // extracted legacy/26.3 shapes, with the solidAt fallback kept below.
  blockCollisionBoxes263(x, y, z) {
    try { return blockCollisionBoxesAtRest263(this, x, y, z); } catch { return []; }
  }

  blockHasCollision263(x, y, z) {
    try { return this.blockCollisionBoxes263(x, y, z).length > 0; } catch { return false; }
  }

  groundY(x, z, fromY) {
    for (let y = Math.min(319, Math.floor(fromY)); y >= -64; y--) {
      if (this.solidAt(x, y, z)) return y + 1;
    }
    return 1;
  }

  topY(x, z, fromY) {
    // vanilla getTopSolidOrLiquidBlock + 1 (water surface counts):
    // natural water spawns key off the surface, not the seabed.
    // NOTE: water blockDefs carry no isLiquid flag (server detects water
    // by id), so match ids 8/9 explicitly; solids reuse solidAt exactly.
    for (let y = Math.min(319, Math.floor(fromY)); y >= -64; y--) {
      const id = (this.s.getBlock(Math.floor(x), y, Math.floor(z)) >> 4);
      if (id === 8 || id === 9) return y + 1;
      if (this.solidAt(x, y, z)) return y + 1;
    }
    return 1;
  }

  skyOpen(x, y, z) {
    // vanilla canBlockSeeTheSky: blocked by opaque cubes. The dataset has no
    // `opaque` field (transparent:false marks stone-class blocks); air, water,
    // glass and leaves all read transparent and let the sky through.
    for (let yy = Math.floor(y) + 1; yy <= 319; yy++) {
      const id = (this.s.getBlock(Math.floor(x), yy, Math.floor(z)) >> 4);
      if (id === 0) continue;
      const d = this.s.blockDef(id);
      if (d && d.transparent === false) return false;
    }
    return true;
  }

  // ---- vanilla light model for spawn checks (World/EntityMob MCP) ----
  lightOpacityOf(id) {
    // vanilla Block.getLightOpacity: opaque cube 255 (Block.java:295),
    // leaves/web 1, water/ice 3, single slabs + stairs + farmland 255
    // (BlockSlab/BlockStairs/BlockFarmland ctors); everything else 0.
    if (id === 18 || id === 161 || id === 30 || id === 200) return 1;
    if (id === 8 || id === 9 || id === 79 || id === 210) return 3;
    const d = this.s.blockDef(id);
    if (d && d.opaque) return 255;
    if (id === 44 || id === 126 || id === 205 || id === 206 || id === 60 || this.s.isStairs(id)) return 255;
    return 0;
  }

  skyRawAt(bx, by, bz) {
    // vanilla stored SKY light at the cell (vertical-path value: 15 at the
    // top, minus max(1,opacity) per cell downward; World.getRawLight).
    if (by < -64) return 0;
    if (by > 319) return 15;
    let s = 15;
    for (let y = 319; y >= by; y--) {
      if (s <= 0) return 0;
      const id = (this.s.getBlock(bx, y, bz) >> 4);
      if (id !== 0) s -= Math.max(1, this.lightOpacityOf(id));
    }
    return Math.max(0, s);
  }

  skySub() {
    // vanilla World.calculateSkylightSubtracted, clear weather
    // (World.java + WorldProvider.calculateCelestialAngle): 0 by day, 11 at
    // full night, ramping across dusk/dawn.
    const i = ((Math.floor(this.s.time) % 24000) + 24000) % 24000;
    let f = i / 24000 - 0.25;
    if (f < 0) f += 1;
    if (f > 1) f -= 1;
    const fc = 1 - (Math.cos(f * Math.PI) + 1) / 2;
    const g = f + (fc - f) / 3;
    let h = 1 - (Math.cos(g * Math.PI * 2) * 2 + 0.5);
    h = Math.max(0, Math.min(1, h));
    return Math.trunc(h * 11);
  }

  blockLitAbove(bx, by, bz, R) {
    // vanilla BLOCK-light flood (World.checkLightFor/getRawLight): Dijkstra
    // from the candidate cell, step cost max(1,opacity), sources are
    // emissive blocks (MCP Block registry lightValues). True if any path
    // proves light > R (caller draws R first, so the search prunes at
    // cost >= 15 - R and stays tiny).
    const EMIT = { 10: 15, 11: 15, 39: 1, 40: 1, 50: 14, 51: 15, 62: 13, 74: 9, 76: 7, 89: 15, 90: 11, 91: 15, 117: 1, 119: 15, 120: 1, 122: 1, 124: 15, 130: 7, 138: 15, 150: 9, 169: 15 };
    const s = this.s;
    const seen = new Map();
    const buckets = [];
    const push = (dx, dy, dz, c) => {
      if (dx < -16 || dx > 16 || dy < -16 || dy > 16 || dz < -16 || dz > 16) return;
      const k = ((dx + 16) * 64 + (dy + 16)) * 64 + (dz + 16);
      const prev = seen.get(k);
      if (prev !== undefined && prev <= c) return;
      seen.set(k, c);
      (buckets[c] = buckets[c] || []).push(dx, dy, dz);
    };
    push(0, 0, 0, 0);
    for (let c = 0; c <= 15; c++) {
      const b = buckets[c];
      if (!b) continue;
      for (let n = 0; n < b.length; n += 3) {
        const dx = b[n], dy = b[n + 1], dz = b[n + 2];
        const k = ((dx + 16) * 64 + (dy + 16)) * 64 + (dz + 16);
        if (seen.get(k) !== c) continue; // a cheaper path won since
        const y = by + dy;
        if (y < -64 || y > 319) continue;
        const id = (s.getBlock(bx + dx, y, bz + dz) >> 4);
        if ((EMIT[id] || 0) - c > R) return true;
        if (c >= 15) continue;
        const nc = c + Math.max(1, this.lightOpacityOf(id));
        if (nc > 15 || 15 - nc <= R) continue; // nothing beyond can beat R
        push(dx + 1, dy, dz, nc); push(dx - 1, dy, dz, nc);
        push(dx, dy + 1, dz, nc); push(dx, dy - 1, dz, nc);
        push(dx, dy, dz + 1, nc); push(dx, dy, dz - 1, nc);
      }
    }
    return false;
  }

  // Max block-light level at a cell (same bounded Dijkstra as blockLitAbove).
  blockLightAt(bx, by, bz) {
    const EMIT = { 10: 15, 11: 15, 39: 1, 40: 1, 50: 14, 51: 15, 62: 13, 74: 9, 76: 7, 89: 15, 90: 11, 91: 15, 117: 1, 119: 15, 120: 1, 122: 1, 124: 15, 130: 7, 138: 15, 150: 9, 169: 15 };
    const s = this.s;
    const seen = new Map();
    const buckets = [];
    const push = (dx, dy, dz, c) => {
      if (dx < -16 || dx > 16 || dy < -16 || dy > 16 || dz < -16 || dz > 16) return;
      const k = ((dx + 16) * 64 + (dy + 16)) * 64 + (dz + 16);
      const prev = seen.get(k);
      if (prev !== undefined && prev <= c) return;
      seen.set(k, c);
      (buckets[c] = buckets[c] || []).push(dx, dy, dz);
    };
    push(0, 0, 0, 0);
    let best = 0;
    for (let c = 0; c <= 15; c++) {
      const b = buckets[c];
      if (!b) continue;
      for (let n = 0; n < b.length; n += 3) {
        const dx = b[n], dy = b[n + 1], dz = b[n + 2];
        const k = ((dx + 16) * 64 + (dy + 16)) * 64 + (dz + 16);
        if (seen.get(k) !== c) continue;
        const y = by + dy;
        if (y < -64 || y > 319) continue;
        const id = (s.getBlock(bx + dx, y, bz + dz) >> 4);
        const lv = (EMIT[id] || 0) - c;
        if (lv > best) best = lv;
        if (c >= 15) continue;
        const nc = c + Math.max(1, this.lightOpacityOf(id));
        if (nc > 15) continue;
        push(dx + 1, dy, dz, nc); push(dx - 1, dy, dz, nc);
        push(dx, dy + 1, dz, nc); push(dx, dy - 1, dz, nc);
        push(dx, dy, dz + 1, nc); push(dx, dy, dz - 1, nc);
      }
    }
    return Math.max(0, best);
  }
  getSkyBrightness263(bx, by, bz) {
    return Math.max(0, this.skyRawAt(Math.floor(bx), Math.floor(by), Math.floor(bz)) - this.skySub());
  }
  getBlockBrightness263(bx, by, bz) {
    return this.blockLightAt(Math.floor(bx), Math.floor(by), Math.floor(bz));
  }
  rawBrightness263(bx, by, bz, ambient = 0) {
    return Math.max(this.getSkyBrightness263(bx, by, bz), this.getBlockBrightness263(bx, by, bz), ambient);
  }

  spawnLightOk(bx, by, bz) {
    // vanilla EntityMob.isValidLightLevel (EntityMob.java): raw sky above a
    // rand(32) roll fails; combined max(sky - subtracted, block) above a
    // rand(8) roll fails. (The thunderstorm re-check never fires here:
    // surface spawns only run at night, underground sky is 0.)
    const sky = this.skyRawAt(bx, by, bz);
    if (sky > this.rnd.nextInt(32)) return false;
    const R = this.rnd.nextInt(8);
    if (Math.max(sky - this.skySub(), 0) > R) return false;
    return !this.blockLitAbove(bx, by, bz, R);
  }

  lightZeroAt(bx, by, bz) {
    // Brief rule: hostile mobs need light level 0 (combined sky after the
    // time subtraction, and block light). Vanilla 1.8 uses the rand(32)/
    // rand(8) rolls in spawnLightOk; the strict-0 form is the brief's rule.
    const skyNet = Math.max(this.skyRawAt(bx, by, bz) - this.skySub(), 0);
    if (skyNet > 0) return false;
    return !this.blockLitAbove(bx, by, bz, 0);
  }

  savedCountFor(dim) {
    // Pending (unrestored) saved mobs still count against the caps, so a
    // world full of turtles never spawns more once chunks stream in.
    let h = 0, p = 0;
    try {
      const list = (this.savedMobs && this.savedMobs.get(dim)) || this.s.savedMobs || [];
      for (const o of list || []) { if (HOSTILE.has(o.type)) h++; else p++; }
    } catch {}
    return { h, p };
  }

  scanChunk(cx, cz, c) {
    // register spawners when chunks stream in. Keys are dim-prefixed so a
    // nether fortress blaze spawner can't fire while walking the overworld
    // at the same numeric coords (and vice versa). Nether fortresses sit at
    // y~62-70, above the overworld dungeon band, so scan higher there.
    // PERF: scans the stored sections directly (no getBlock Map lookups, no
    // per-cell key strings — the old path burned ~4ms/chunk in string allocs
    // at streaming rates). The nest check still uses getBlock: it only runs
    // for actual spawner cells (rare), including cross-chunk edges.
    const dim = this.s.dim;
    const ylo = dim === -1 ? 55 : 10, yhi = dim === -1 ? 80 : 55;
    c = c || this.s.chunks.get(dim + ':' + cx + ',' + cz);
    if (!c || !c.secs) return;
    const secs = c.secs;
    for (let y = ylo; y < yhi; y++) {
      const sec = secs[(y + 64) >> 4];
      if (!sec) continue;
      const base = ((y + 64) & 15) << 8;
      for (let lz = 0; lz < 16; lz++) {
        const zb = base | (lz << 4);
        const wz = cz * 16 + lz;
        for (let lx = 0; lx < 16; lx++) {
          const st = sec[zb | lx];
          if ((st >> 4) !== 52) continue;
          const wx = cx * 16 + lx;
          const key = dim + ':' + wx + ',' + y + ',' + wz;
          if (this.spawners.has(key)) continue;
          // vanilla dungeon spawners carry their type in the block meta
          // (1-4 = Skeleton/Zombie/Zombie/Spider, rolled at gen); meta 0 is
          // legacy custom content (mineshaft/stronghold/nether rules).
          const dMeta = st & 15;
          const dtype = (dim === 0 && dMeta >= 1 && dMeta <= 4) ? [51, 54, 54, 52][dMeta - 1] : null;
          if (dtype) { this.spawners.set(key, { type: dtype, cd: 100, x: wx, y, z: wz }); continue; }
          // mineshaft signature (rails/planks/fence nearby) marks a
          // cave-spider nest (vanilla gates them to mineshafts)
          let nest = false;
          for (let ox = -3; ox <= 3 && !nest; ox++) for (let oy = -2; oy <= 2 && !nest; oy++) for (let oz = -3; oz <= 3 && !nest; oz++) {
            const nid = (this.s.getBlock(wx + ox, y + oy, wz + oz) >> 4);
            if (nid === 66 || nid === 5 || nid === 85) nest = true;
          }
          const type = dim === -1 ? 61 : nest ? 59 : [54, 51, 52][this.rnd.nextInt(3)];
          this.spawners.set(key, { type, cd: 100, x: wx, y, z: wz });
          // (S5: the old custom-ring stronghold gate lived here — exact
          // portal-room silverfish spawners now arrive pre-typed 60 via
          // rec.spawners in getChunk, which also runs the pre-lit check.)
        }
      }
    }
  }

  spawn(type, x, y, z) {
    const id = this.s.nextEid++;
    const hp = maxHp263(type);
    const m = { id, type, x, y, z, yaw: this.rnd.nextFloat() * 360, vx: 0, vy: 0, vz: 0, health: hp, maxHealth: hp, maxHp: hp, age: 0, atkCd: 0, fuse: -1, wanderT: 0, wx: 0, wz: 0, panic: 0, onGround: false, uuid: this.mobUuid(), persisted: false, effects: newEffects() };
    m.sndAmbientT = 80 + this.rnd.nextInt(220);
    m._sndStepAcc = 0;
    // vanilla persistence: named or leashed mobs never despawn; tames get
    // flagged in their tame helpers (wolf/ocelot/horse/parrot set it too)
    if (m.uuid) m.persisted = m.persisted; // saved by dimState regardless
    const dims = dims263(type);
    if (dims) { m.width = dims[0]; m.height = dims[1]; }
    this.list.set(id, m);
    if (type === 91) {
      // natural fleece variety (vanilla-ish weights: mostly white, rare
      // brown/black/gray/light-gray); breeding inherits (breedMate)
      const r = this.rnd.nextInt(100);
      m.fleece = r < 3 ? 12 : r < 8 ? 15 : r < 13 ? 7 : r < 18 ? 8 : 0;
    }
    // 26.3 mob variants and state (sent with the real 26.3 metadata indices)
    if (type === 123) {
      m.axolotlVariant = this.rnd.nextInt(4);
    } else if (type === 129) {
      m.tame = false; m.sitting = false; m.catType = this.rnd.nextInt(11);
    } else if (type === 132) {
      m.elder = true;
    } else if (type === 133) {
      m.foxType = this.rnd.nextInt(2);
    } else if (type === 134) {
      m.frogVariant = this.rnd.nextInt(3);
    } else if (type === 140) {
      m.horseType = 2;
    } else if (type === 142) {
      m.pandaVariant = this.rnd.nextInt(7);
    } else if (type === 148) {
      m.horseType = 4; m.tame = false;
    } else if (type === 150) {
      m.striderCold = this.rnd.nextInt(2);
    } else if (type === 153) {
      m.llamaCoat = this.rnd.nextInt(4);
    } else if (type === 159) {
      if (this.rnd.nextInt(20) === 0) { m.baby = 24000; }
    }
    if (FLYING.has(type)) m.homeY = y;
    const aiDef = mobAI263(type);
    if (aiDef && typeof aiDef.defaults === 'function') { try { aiDef.defaults(m, this); } catch {} }
    const md = mobMetadata263(m);
    m._meta263Sent = md;
    this.s.send({ name: 'spawn_entity_living', entityId: id, type, x, y, z, yaw: m.yaw, pitch: 0, headPitch: 0, velocity: { x: 0, y: 0, z: 0 }, name263: mobEntityName263(m), metadata: md });
    // maxHealth attribute drives the client boss bar (boss() falls back
    // to 300/200 only when unset); 26.3 health rides as a float (DATA_HEALTH_ID)
    this.s.send({ name: 'update_attributes', entityId: id, properties: [{ key: 'generic.maxHealth', value: hp }] });
    m.hpSent = Math.ceil(m.health);
    return m;
  }

  remove(id, quiet) {
    if (!this.list.has(id)) return;
    this.list.delete(id);
    if (!quiet) this.s.send({ name: 'entity_destroy', entityIds: [id] });
  }

  // ---- 26.3 entity sounds (server rule path, every mob type) ----
  _mobSnd263(m, action, opts = {}) {
    if (!m) return null;
    try {
      const o = { jitter: opts.jitter === undefined ? 0.2 : opts.jitter, ...opts };
      const ev = playEntitySound263(this.s, m, action, o);
      if (ev) return ev;
      // A few 26.3 mobs have no dedicated hurt voice (creaking); use their
      // real ambient voice instead of dropping the server hurt event.
      if (action === 'hurt' && !opts.event) return playEntitySound263(this.s, m, 'ambient', o);
      return null;
    } catch { return null; }
  }

  _mobStep263(m, ox, oz) {
    if (!m || m.riding || m.riderOf || m.noClip || !m.onGround) return;
    const moved = Math.hypot((m.x || 0) - ox, (m.z || 0) - oz);
    if (!(moved > 0)) return;
    const total = (m._sndStepAcc || 0) + moved;
    if (total < 0.75) { m._sndStepAcc = total; return; }
    m._sndStepAcc = 0;
    const ev = this._mobSnd263(m, 'step', { volume: 0.15, pitch: 1, jitter: 0.1, yOffset: 0 });
    if (ev) return;
    // Mobs without their own step voice use the block's real 26.3 step event.
    try {
      const bx = Math.floor(m.x), by = Math.floor((m.y || 0) - 0.01), bz = Math.floor(m.z);
      const cell = this.s.getBlock(bx, by, bz);
      const bd = this.s.blockDef ? this.s.blockDef(cell >> 4) : null;
      if (bd) playBlockSound263(this.s, bd, 'step', bx, by, bz, { pitch: 1 });
    } catch {}
  }

  _mobIdleWater263(m, name) {
    let wet = false;
    try { wet = this.inWaterCell(m); } catch { wet = false; }
    switch (name) {
      case 'axolotl': return wet ? 'idle_water' : 'idle_air';
      case 'breeze': return m.onGround ? 'idle_ground' : 'idle_air';
      case 'drowned': case 'dolphin': return wet ? 'ambient_water' : 'ambient';
      case 'nautilus': case 'zombie_nautilus': case 'guardian': case 'elder_guardian':
        return wet ? 'ambient' : 'ambient_land';
      case 'cod': case 'salmon': case 'tropical_fish': return wet ? 'ambient' : 'flop';
      default: return 'ambient';
    }
  }

  _mobIdleCandidates263(m, name) {
    let list;
    if (name === 'villager') {
      const w = VILLAGER_WORK263[((m.prof | 0) % VILLAGER_WORK263.length + VILLAGER_WORK263.length) % VILLAGER_WORK263.length];
      list = [w, 'trade', 'yes', 'no', 'work_farmer', 'work_librarian', 'work_armorer', 'work_toolsmith', 'work_cartographer'];
    } else {
      list = IDLE_VARIANTS263[name] || [];
    }
    let wet = false;
    try { wet = this.inWaterCell(m); } catch { wet = false; }
    if (name === 'axolotl') {
      list = list.filter((a) => a !== (wet ? 'idle_air' : 'idle_water'));
      list = [wet ? 'idle_water' : 'idle_air', ...list];
    } else if (name === 'breeze') {
      list = list.filter((a) => a !== (m.onGround ? 'idle_air' : 'idle_ground'));
    } else if (wet && (name === 'drowned' || name === 'dolphin')) {
      list = ['ambient_water', ...list];
    } else if (name === 'nautilus' || name === 'zombie_nautilus') {
      if (wet) list = ['swim', ...list.filter((a) => a !== 'ambient_land')];
      else list = ['ambient_land', ...list.filter((a) => a !== 'swim')];
    } else if (name === 'guardian' || name === 'elder_guardian') {
      if (wet) list = list.filter((a) => a !== 'ambient_land' && a !== 'flop');
      else list = ['ambient_land', ...list.filter((a) => a !== 'flop')];
    } else if (name === 'cod' || name === 'salmon' || name === 'tropical_fish') {
      list = wet ? [] : ['flop'];
    }
    // Keep only actions that resolve to a real event for this mob/variant.
    const o = entitySoundOptions263(m, 'idle');
    const out = [];
    for (const a of list) {
      if (out.includes(a)) continue;
      if (entitySound263(name, a, o)) out.push(a);
    }
    return out;
  }

  _mobAmbientTick263(m, dist) {
    if (!m || !(m.health > 0) || !(dist < 48)) return;
    if (m.sndAmbientT === undefined) m.sndAmbientT = 80 + this.rnd.nextInt(220);
    if (--m.sndAmbientT > 0) return;
    m.sndAmbientT = 100 + this.rnd.nextInt(240);
    const name = entitySoundName263(m) || '';
    const base = this._mobIdleWater263(m, name);
    // Alternate the base ambient/idle voice and a real idle variant. The
    // variant cursor cycles deterministically, so every mapped idle sound
    // fires within a few ambient intervals instead of one rare roll.
    const n = (m._sndIdleCount263 = (m._sndIdleCount263 || 0) + 1);
    const cands = this._mobIdleCandidates263(m, name);
    let action = base;
    if ((n & 1) && cands.length) {
      const idx = (m._sndIdleIdx263 || 0) % cands.length;
      m._sndIdleIdx263 = (idx + 1) % cands.length;
      action = cands[idx];
    }
    if (this._mobSnd263(m, action, { jitter: 0.25 })) return;
    if (base !== 'ambient' && this._mobSnd263(m, base, { jitter: 0.25 })) return;
    this._mobSnd263(m, 'ambient', { jitter: 0.25 });
  }

  _zombieDoorKnock263(door) {
    playSound263(this.s, 'entity.zombie.attack_wooden_door', door[0] + 0.5, door[1] + 0.5, door[2] + 0.5, 1, 0.9 + Math.random() * 0.2);
  }

  _zombieDoorBreak263(door) {
    playSound263(this.s, 'entity.zombie.break_wooden_door', door[0] + 0.5, door[1] + 0.5, door[2] + 0.5, 1, 0.9 + Math.random() * 0.2);
  }


  despawnHostiles() {
    // P9: vanilla 1.8 — switching to Peaceful despawns all hostiles at once
    for (const m of [...this.list.values()]) {
      if (HOSTILE.has(m.type)) this.remove(m.id);
    }
  }

  sendMeta263(m, opts = {}) {
    return sendMobMeta263(this.s, m, opts);
  }

  sendBurnMeta(m) {
    // 26.3 shared flags bit 0 (on fire) rides the real metadata helper
    try { this.sendMeta263(m, { force: true }); } catch { }
  }
  // ---- status effects (vanilla/effects.js: id -> {duration, amplifier}) ----
  addEffect(m, id, duration, amplifier = 0) {
    if (!m.effects) m.effects = newEffects();
    if (id === 6) { m.health = Math.min(m.maxHp || maxHp263(m.type), m.health + (4 << amplifier)); return; } // instant health
    if (id === 7) { // instant damage
      m.health -= (6 << amplifier);
      if (m.health <= 0) this.kill(m.id);
      return;
    }
    addEffect(m.effects, id, duration, amplifier);
  }

  // Tipped arrow: potion duration / 8, same amplifier (vanilla)
  applyPotionArrow(m, potionDamage) {
    for (const e of getPotionEffects(potionDamage)) this.addEffect(m, e.id, tippedDuration(e.duration), e.amplifier || 0);
  }

  // Slowness -15% per level, Speed +20% per level (vanilla attribute modifiers)
  effectSpeedMul(m) {
    const slow = effectAmp(m.effects, 2) + 1;
    const fast = effectAmp(m.effects, 1) + 1;
    return Math.max(0, 1 - 0.15 * slow) * (1 + 0.2 * fast);
  }

  tickMobEffects(m) {
    if (!m.effects || m.effects.size === 0) return;
    for (const [id, e] of [...m.effects]) {
      const period = id === 19 ? (25 >> e.amplifier) : id === 20 ? (40 >> e.amplifier) : id === 10 ? (50 >> e.amplifier) : 0;
      if (period > 0 && e.duration % Math.max(1, period) === 0) {
        if (id === 19) { if (m.health > 1) { m.health -= 1; this._mobSnd263(m, 'hurt', { volume: 0.6, jitter: 0.2 }); } } // poison never kills
        else if (id === 20) { m.health -= 1; if (m.health <= 0) { tickEffects(m.effects); this.kill(m.id); return; } this._mobSnd263(m, 'hurt', { volume: 0.6, jitter: 0.2 }); }
        else if (id === 10 && m.health < (m.maxHp || maxHp263(m.type))) m.health += 1;
        try { this.s.send({ name: 'entity_status', entityId: m.id, entityStatus: 2 }); } catch {}
      }
    }
    tickEffects(m.effects);
  }

  hurt(id, n, fromX, fromZ, kbMul = 1, loot = 0, pk = 0, kv = null) {
    const m = this.list.get(id);
    if (!m || m.health <= 0) return;
    if (m.type === 64 && (m.armorT || 0) > 0) return; // spawn armor: invulnerable while growing
    // horse armor (vanilla: iron 5 / gold 7 / diamond 11 defense points,
    // same (25-pts)/25 curve as player armor)
    if (m.type === 100 && m.armor) {
      const pts = [0, 5, 7, 11][m.armor] || 0;
      n = n * (25 - Math.min(20, pts)) / 25;
    }
    // closed shulker shell: 20 armor points = 80% damage reduction (vanilla)
    if (m.type === 69 && (m.aiT || 0) <= 0) n = n * 5 / 25;
    m.health -= n;
    m.panic = 40;
    if (m.health > 0) {
      this._mobSnd263(m, 'hurt', { jitter: 0.2 });
      const aiHurt = mobAI263(m.type);
      if (aiHurt && typeof aiHurt.onHurt === 'function') { try { aiHurt.onHurt(this, m, n, fromX, fromZ); } catch {} }
    }
    // 26.3 infested: a hurt holder can spawn silverfish (10% per level)
    if (m.effects && m.effects.has(31) && n > 0) {
      try { applyInfestedOnHurt(this.s, { x: m.x, y: m.y, z: m.z, width: m.width, height: m.height }, m.effects.get(31)); } catch {}
    }
    if (m.type === 57) {
      // zombie pigmen: group anger (vanilla ~20-40s + nearby pack joins)
      m.anger = 400;
      for (const o of this.list.values()) {
        if (o.type === 57 && o !== m && Math.abs(o.x - m.x) < 16 && Math.abs(o.z - m.z) < 16) o.anger = 400;
      }
    }
    if (m.type === 60) {
      // silverfish call for help (vanilla 21x11x21): nearby fish join in
      for (const o of this.list.values()) {
        if (o.type === 60 && o !== m && o.health > 0 && Math.abs(o.x - m.x) < 11 && Math.abs(o.z - m.z) < 11 && Math.abs(o.y - m.y) < 6) o.panic = 40;
      }
    }
    // knockback away from source (knockback ench multiplies, vanilla).
    // kv overrides it: arrows pass vanilla Punch's 0.6*level push + 0.1 up.
    const dx = m.x - fromX, dz = m.z - fromZ;
    const l = Math.hypot(dx, dz) || 1;
    if (kv) { m.vx += kv.x; m.vz += kv.z; m.vy = Math.max(m.vy, kv.y); }
    else { m.vx += (dx / l) * 0.4 * kbMul; m.vz += (dz / l) * 0.4 * kbMul; m.vy = Math.max(m.vy, 0.3); }
    this.s.send({ name: 'entity_status', entityId: id, entityStatus: 2 });
    // face attacker
    m.yaw = Math.atan2(-dx, dz) * 180 / Math.PI;
    // hurting an enderman provokes it (vanilla: scream + teleport)
    if (m.type === 58) this.aggrivateEnderman(m);
    // hurting a wild wolf angers it + the nearby wild pack (vanilla);
    // hitting your own tamed wolf just hurts it (noted as faithful)
    if (m.type === 95 && !m.tame) {
      m.anger = 400;
      for (const o of this.list.values()) {
        if (o.type === 95 && o !== m && !o.tame && Math.hypot(o.x - m.x, o.z - m.z) < 16) o.anger = 400;
      }
      this.sendWolfMeta(m);
    }
    // hurting an adult polar bear provokes it + nearby adults (vanilla);
    // cubs never fight (adults defend them via bearTick below)
    if (m.type === 112 && !(m.baby > 0)) {
      m.anger = 400;
      for (const o of this.list.values()) {
        if (o.type === 112 && o !== m && !(o.baby > 0) && Math.abs(o.x - m.x) < 16 && Math.abs(o.z - m.z) < 16) o.anger = 400;
      }
      this.sendBearMeta(m);
    }
    // hurting a llama makes it spit at the attacker + nearby llamas join in
    // (vanilla EntityLlama: spit retaliation, herd alerts within 16)
    if (m.type === 116 || m.type === 153) {
      this.llamaSpit(m, fromX, fromZ);
      for (const o of this.list.values()) {
        if ((o.type === 116 || o.type === 153) && o !== m && Math.hypot(o.x - m.x, o.z - m.z) < 16) this.llamaSpit(o, fromX, fromZ);
      }
    }
    // warden / hostile 26.3 beasts stay aggressive once hurt
    if (m.type === 155) m.anger = 600;
    // hurting a parrot stands it up (vanilla: damage clears the sit order)
    if (m.type === 117 && m.sitting) { m.sitting = false; this.sendParrotMeta(m); }
    if (m.health <= 0) this.kill(id, loot, pk);
    else m._lootDmg = null; // a non-lethal hit never brands a later death
  }

  _lootRngState() {
    const r = this.rnd;
    return (BigInt(r.s0 || 0) | (BigInt(r.s1 || 0) << 16n) | (BigInt(r.s2 || 0) << 32n)) & ((1n << 48n) - 1n);
  }

  _setLootRngState(state) {
    const s = BigInt(state) & ((1n << 48n) - 1n);
    this.rnd.s0 = Number(s & 0xffffn);
    this.rnd.s1 = Number((s >> 16n) & 0xffffn);
    this.rnd.s2 = Number((s >> 32n) & 0xffffn);
  }

  _lootCtx(m, pk = 0, loot = 0) {
    const ctx = new Array(17).fill(0);
    ctx[0] = m.type | 0;
    ctx[1] = pk ? 1 : 0;
    ctx[2] = loot | 0;
    ctx[3] = (m.burnT || 0) > 0 ? 1 : 0;
    ctx[4] = 0;
    // 26.3 worlds: mainhand_smelts comes from the smelts_loot enchantment tag
    // (fire_aspect). Legacy worlds keep the historical 0.
    if (this.tags263On()) {
      try {
        const held = this.s.sinv && this.s.sinv.main ? this.s.sinv.main[(this.s.game && this.s.game.heldSlot) || 0] : null;
        if (held && typeof this.s.anvilEnchPairs === 'function') {
          for (const [eid] of this.s.anvilEnchPairs(held)) {
            const e = enchantment263(eid | 0);
            if (e && smeltsLootEnchant263(e.name)) { ctx[4] = 1; break; }
          }
        }
      } catch {}
    }
    ctx[5] = (m.baby || 0) > 0 ? 1 : 0;
    ctx[6] = m.fleece === undefined ? 0 : (m.fleece | 0);
    ctx[7] = m.sheared ? 1 : 0;
    ctx[8] = m.size === undefined ? 1 : (m.size | 0);
    const mount = m.riderOf ? this.list.get(m.riderOf) : null;
    ctx[9] = mount ? (mount.type | 0) : 0;
    ctx[16] = (m.type === 51 && m.wither ? 1 : 0) | (m.type === 68 && m.elder ? 2 : 0);
    // 26.3 worlds: attacker/direct/source legacy type ids and the killing
    // blow's damage tags, set by server.js in m._lootDmg before hurt/kill.
    if (this.tags263On() && m._lootDmg) {
      const d = m._lootDmg;
      ctx[10] = d.attacker | 0;
      ctx[11] = d.direct | 0;
      ctx[12] = d.source | 0;
      ctx[13] = d.directEntity | 0;
      ctx[15] = (d.projectile ? 1 : 0) | (d.lightning ? 2 : 0) | (d.explosion ? 4 : 0) | (d.fire ? 8 : 0);
    }
    return ctx;
  }

  // Drop real 26.3 loot-table stacks with the shared Java LCG stream.
  _dropLootTable(m, pk = 0, loot = 0) {
    const { drops, rngState } = rollMobLoot(this._lootCtx(m, pk, loot), this._lootRngState());
    this._setLootRngState(rngState);
    for (const d of drops) {
      this.s.spawnDrop(m.x, m.y + 0.5, m.z, {
        id: d.id, count: d.count, damage: d.damage || 0,
        potion: d.potion || 0, nbt: null,
      });
    }
  }

  kill(id, loot = 0, pk = 0, opts = {}) {
    const m = this.list.get(id);
    if (!m) return;
    // 26.3 oozing / weaving / wind_charged trigger on death.
    if (m.effects && m.effects.size) {
      try { applyDeathEffects(this.s, { x: m.x, y: m.y, z: m.z, id: m.id }, m.effects); } catch {}
    }
    // 1.8 gates dropFewItems/dropEquipment and the death XP in onDeathUpdate
    // with doMobLoot. Slime splits, the dragon egg and horse chest spills are
    // outside that gate in vanilla.
    const lootOn = this.s.rules?.doMobLoot !== false;
    if (pk && m) { try { this.s.onMobKilledByPlayer(m); } catch {} }
    // villager death with the trade window open: close it (inputs return)
    if (m.type === 120) this.s.closeTrade(id);
    // horse death while ridden: drop the rider beside it
    if (this.s.ridingHorse === id) this.s.dismountHorse();
    // pig death while ridden: drop the rider beside it
    if (this.s.ridingPig === id) this.s.dismountPig();
    // jockey links: mount death drops the rider to continue on foot,
    // rider death frees the mount's saddle
    if (m.rider) {
      const r = this.list.get(m.rider);
      if (r) { r.riderOf = 0; this.s.send({ name: 'attach_entity', entityId: r.id, vehicleId: -1, leash: false }); }
    }
    // horse death: chest + full contents spill (vanilla dropChestItems:
    // every chest slot incl. saddle/armor, then the chest block itself)
    if (m.type === 100 && m.hasChest) {
      if (m.slots) for (const sl of m.slots) if (sl) this.s.spawnDrop(m.x, m.y + 0.5, m.z, { id: sl.id, count: sl.count || 1, damage: sl.damage || 0, nbt: sl.nbt || null });
      this.s.spawnDrop(m.x, m.y + 0.5, m.z, { id: 54, count: 1, damage: 0, nbt: null });
    }
    if (m.riderOf) {
      const v = this.list.get(m.riderOf);
      if (v && v.rider === m.id) v.rider = 0;
    }
    if (m.type === 64) { // wither: nether star + 50 XP, no mob drops
      if (lootOn) {
        this.s.spawnDrop(m.x, m.y + 0.5, m.z, { id: 399, count: 1, damage: 0, nbt: null });
        this.s.addXp(50);
      }
      this._mobSnd263(m, 'death', { jitter: 0.15 });
      this.remove(id);
      return;
    }
    if (m.type === 63) { // ender dragon: 12k XP shower + egg, no mob drops
      if (lootOn) this.s.addXp(12000);
      this._mobSnd263(m, 'death', { jitter: 0.1 });
      this.remove(id);
      this.s.onDragonKilled(m);
      return;
    }
    // slime/magma split (vanilla): 2-4 children at half size, no loot
    // for the parent (children drop on their own kills). On Rust deaths the
    // kernel already spawned the split children and emitted the sound.
    if (!opts.rustLoot && (m.type === 55 || m.type === 62) && (m.size || 1) > 1) {
      const half = Math.max(1, (m.size || 2) >> 1);
      const n = 2 + Math.floor(Math.random() * 3);
      for (let k = 0; k < n; k++) {
        const c = this.spawn(m.type, m.x + (Math.random() - 0.5), m.y + 0.5, m.z + (Math.random() - 0.5));
        this.setSlimeSize(c, half);
        c.vx = (Math.random() - 0.5) * 0.6; c.vz = (Math.random() - 0.5) * 0.6; c.vy = 0.4;
      }
      this._mobSnd263(m, 'death', { jitter: 0.2 });
      this.remove(id);
      return;
    }
    // Real 26.3 loot tables (all mob types, looting, burning/Fire-Aspect
    // smelt, sheep colour, slime size, frog variants, skeleton tags, etc.).
    // On Rust deaths the kernel already emitted the table drops as event 3.
    if (lootOn && !opts.rustLoot) this._dropLootTable(m, pk, loot);
    m._lootDmg = null;
    // Code-only drops that are not in the vanilla entity tables.
    if (lootOn) {
      // enderman drops its carried block (vanilla)
      if (m.type === 58 && m.carried) this.s.spawnDrop(m.x, m.y + 0.5, m.z, { id: m.carried, count: 1, damage: 0, nbt: null });
      // saddled pig drops its saddle (vanilla)
      if (m.type === 90 && m.saddled) this.s.spawnDrop(m.x, m.y + 0.5, m.z, { id: 329, count: 1, damage: 0, nbt: null });
    }
    if (lootOn) {
      // mob-kill XP becomes real orbs at the corpse (vanilla)
      let xpAmt = 0;
      if (HOSTILE.has(m.type) || m.type === 57) xpAmt = m.elder ? 10 : 3 + Math.floor(Math.random() * 3);
      else if (![64, 63].includes(m.type)) xpAmt = 1 + Math.floor(Math.random() * 3);
      if (xpAmt > 0) this.s.spawnXp(m.x, m.y + 0.5, m.z, xpAmt);
    }
    this._mobSnd263(m, 'death', { jitter: 0.2 });
    this.remove(id);
  }

  onUseEntity(p) {
    // end crystals are server-tracked object entities, not mobs
    if (this.s.crystalAt && this.s.crystalAt(p.target)) { this.s.breakCrystal(p.target); return; }
    const m = this.list.get(p.target);
    if (p.mouse !== 1) {
      // interact: villagers open the trade window (6-block range, vanilla)
      // creative may trade too (vanilla: inputs not consumed); only
      // spectators (and the dead) are barred — noHarm() is also true in
      // creative, so it must not gate this.
      if (m && m.type === 120 && this.s.health > 0 && this.s.gameMode !== 3) {
        if (Math.hypot(m.x - this.s.pos.x, m.z - this.s.pos.z) < 6) this.s.openTrade(m.id);
      }
      // interact: horses mount (6-block range). Untamed: temper+5 per
      // attempt, tames past maxTemper (vanilla); failed attempts buck
      // the rider off after ~30 ticks. Tamed: mounts (saddle gates
      // steering, not mounting — H1b). Golden apple/carrot feeds tamed
      // adults into love (foals: growth) instead of mounting — vanilla.
      if (m && m.type === 100 && this.s.health > 0 && this.s.gameMode !== 3) {
        if (Math.hypot(m.x - this.s.pos.x, m.z - this.s.pos.z) < 6) {
          const held = this.s.sinv.main[this.s.game.heldSlot];
          if (!this.s.sneaking && this.horseInteract(m, held)) { /* fed */ }
          else this.tryTameOrMount(m);
        }
      }
      // interact: name tag (421) renames any mob (vanilla ItemNameTag):
      // sets CustomName + visible, persists the mob, consumes one tag
      if (m && this.s.health > 0 && this.s.gameMode !== 3) {
        const heldTag = this.s.sinv.main[this.s.game.heldSlot];
        if (heldTag && heldTag.id === 421 && Math.hypot(m.x - this.s.pos.x, m.z - this.s.pos.z) < 6) {
          const nm = typeof this.s.anvilCustomName === 'function' ? this.s.anvilCustomName(heldTag) : null;
          if (nm) {
            m.customName = nm; m.name = nm; m.nameVisible = true; m.persisted = true;
            sendMobMeta263(this.s, m, { force: true });
            if (!this.s.isCreative()) { heldTag.count--; if (heldTag.count <= 0) this.s.sinv.main[this.s.game.heldSlot] = null; this.s.syncInventory(); }
            this.s.markDirty && this.s.markDirty();
          }
        }
      }
      // interact: wolves (6-block range). Bone tames, dye re-collars,
      // meat heals, empty hand sits/stands (tamed only).
      if (m && m.type === 95 && this.s.health > 0 && this.s.gameMode !== 3) {
        if (Math.hypot(m.x - this.s.pos.x, m.z - this.s.pos.z) < 6) {
          const held = this.s.sinv.main[this.s.game.heldSlot];
          this.wolfInteract(m, held);
        }
      }
      // interact: ocelots (6-block range). Raw fish tames 1/3, fish heals,
      // empty hand sits/stands (tamed only).
      if (m && m.type === 98 && this.s.health > 0 && this.s.gameMode !== 3) {
        if (Math.hypot(m.x - this.s.pos.x, m.z - this.s.pos.z) < 6) {
          const held = this.s.sinv.main[this.s.game.heldSlot];
          this.ocelotInteract(m, held);
        }
      }
      // interact: cats (26.3 cat type 129). Raw cod/salmon tames 1/3 and heals;
      // empty hand sits/stands; fish also triggers breeding below.
      if (m && m.type === 129 && this.s.health > 0 && this.s.gameMode !== 3) {
        if (Math.hypot(m.x - this.s.pos.x, m.z - this.s.pos.z) < 6) {
          const held = this.s.sinv.main[this.s.game.heldSlot];
          if (this.catInteract(m, held)) return;
        }
      }
      // interact: buckets milk cows + mooshrooms, bowls stew mooshrooms,
      // shears revert mooshrooms to cows (6-block range).
      if (m && (m.type === 96 || m.type === 92) && this.s.health > 0 && this.s.gameMode !== 3) {
        if (Math.hypot(m.x - this.s.pos.x, m.z - this.s.pos.z) < 6) {
          const held = this.s.sinv.main[this.s.game.heldSlot];
          this.mooshInteract(m, held);
        }
      }
      // interact: sheep shearing (6-block range). Shears cut wool off
      // unsheared sheep; other items fall through to breeding below.
      if (m && m.type === 91 && this.s.health > 0 && this.s.gameMode !== 3) {
        if (Math.hypot(m.x - this.s.pos.x, m.z - this.s.pos.z) < 6) {
          const held = this.s.sinv.main[this.s.game.heldSlot];
          if (this.sheepInteract(m, held)) return;
        }
      }
      // interact: pigs (6-block range). Saddle (329) on an unsaddled
      // adult saddles it; right-clicking a saddled adult mounts it.
      // Breeding foods are handled by the breeding block below first
      // (vanilla: feeding takes precedence over mounting).
      if (m && m.type === 90 && this.s.health > 0 && this.s.gameMode !== 3) {
        if (Math.hypot(m.x - this.s.pos.x, m.z - this.s.pos.z) < 6) {
          const held = this.s.sinv.main[this.s.game.heldSlot];
          if (this.pigInteract(m, held)) return;
        }
      }
      // interact: llamas (6-block range). Wheat heals hurt adults (+2) or
      // grows babies; hay woos via the shared love path (vanilla).
      if (m && m.type === 116 && this.s.health > 0 && this.s.gameMode !== 3) {
        if (Math.hypot(m.x - this.s.pos.x, m.z - this.s.pos.z) < 6) {
          const held = this.s.sinv.main[this.s.game.heldSlot];
          this.llamaInteract(m, held);
        }
      }
      // interact: parrots (6-block range). Seeds tame 1/10, cookies kill,
      // anything else sits/stands a grounded tamed bird (vanilla).
      if (m && m.type === 117 && this.s.health > 0 && this.s.gameMode !== 3) {
        if (Math.hypot(m.x - this.s.pos.x, m.z - this.s.pos.z) < 6) {
          const held = this.s.sinv.main[this.s.game.heldSlot];
          this.parrotInteract(m, held);
        }
      }
      // interact: livestock + rabbit breeding (6-block range). Breeding
      // foods put adults in love mode (600t, hearts); the same foods
      // grow babies ~10% per use. Runs after milking (different items).
      if (m && (m.type === 90 || m.type === 91 || m.type === 92 || m.type === 93 || m.type === 96 || m.type === 101 || m.type === 120) && this.s.health > 0 && this.s.gameMode !== 3) {
        if (Math.hypot(m.x - this.s.pos.x, m.z - this.s.pos.z) < 6) {
          const held = this.s.sinv.main[this.s.game.heldSlot];
          this.breedFeed(m, held);
        }
      }
      return;
    }
    // Return to Sender: punching a ghast fireball deflects it back (vanilla);
    // a deflected charge that kills a ghast unlocks the achievement
    if (!m && p.mouse === 1 && this.fireballs && this.fireballs.has(p.target)) {
      const f = this.fireballs.get(p.target);
      try {
        f.vx = -f.vx; f.vy = -f.vy + 0.2; f.vz = -f.vz; f.deflected = true;
        this.s.send({ name: 'entity_teleport', entityId: p.target, x: f.x, y: f.y, z: f.z, yaw: 0, pitch: 0, onGround: false });
      } catch {}
      return;
    }
    if (!m) return;
    const held = this.s.sinv.main[this.s.game.heldSlot];
    let dmg = !held ? 1 : ({ 268: 4, 272: 5, 267: 6, 276: 7, 283: 4, 275: 5, 271: 1 }[held.id] || 1);
    // 1.8 melee enchants (stolen shape: wk7f0dh3go survival.js meleeEnchants,
    // re-keyed to 1.8 numeric ids via server.anvilEnchPairs): sharpness +1
    // first / +0.5 per extra level; smite/bane +2.5 per level vs undead/
    // arthropods; fire aspect 4s per level; knockback multiplies knockback;
    // looting rides to kill() drops
    let kbMul = 1, loot = 0, fireSecs = 0;
    if (held) {
      try {
        const pairs = this.s.anvilEnchPairs(held);
        const lv = (id) => { let t = 0; for (const [eid, l] of pairs) if (eid === id) t += l; return t; };
        const sh = lv(16);
        // vanilla EnchantmentDamage.calcDamageByCreature: sharpness =
        // level * 1.25 (MCP 1.8.9, both MCP trees agree)
        if (sh > 0) dmg += 1.25 * sh;
        const is263 = this.tags263On();
        const mname263 = is263 ? mobName263(m.type) : null;
        const UNDEAD = [54, 51, 64, 57, 110, 111], ARTHRO = [52, 59, 60, 67];
        const sm = lv(17);
        const smiteHit = is263 ? !!mname263 && isSmiteSensitive263(mname263) : UNDEAD.includes(m.type);
        if (sm > 0 && smiteHit) dmg += 2.5 * sm;
        const bo = lv(18);
        const baneHit = is263 ? !!mname263 && isArthropod263(mname263) : ARTHRO.includes(m.type);
        if (bo > 0 && baneHit) {
          dmg += 2.5 * bo;
          // vanilla EnchantmentDamage.onEntityDamaged: bane inflicts
          // Slowness IV (amp 3) for 20 + rand(10*lv) ticks
          this.addEffect(m, 2, 20 + this.rnd.nextInt(10 * bo), 3); // Slowness IV (effect 2, amp 3)
        }
        const fa = lv(20);
        if (fa > 0) fireSecs = 4 * fa;
        const kb = lv(19);
        if (kb > 0) kbMul = 1 + kb;
        loot = lv(21);
      } catch { }
    }
    // critical hits (vanilla: falling attacks deal +50% with crit particles;
    // needs airborne + descending + not riding + not swimming + not on a
    // ladder/vine + no blindness (fx 15))
    let crit = false;
    {
      const sp = this.s.pos;
      if (!sp.onGround && (this.s.fallStart || 0) > sp.y &&
        this.s.ridingBoat < 0 && this.s.ridingCart < 0 && this.s.ridingHorse < 0 && this.s.ridingPig < 0) {
        const feet = this.s.getBlock(Math.floor(sp.x), Math.floor(sp.y), Math.floor(sp.z)) >> 4;
        const head = this.s.getBlock(Math.floor(sp.x), Math.floor(sp.y + 1), Math.floor(sp.z)) >> 4;
        const onClimb = feet === 65 || feet === 106 || head === 65 || head === 106;
        const blind = this.s.fx && this.s.fx.has(15);
        if (feet !== 8 && feet !== 9 && !onClimb && !blind) crit = true;
      }
    }
    if (crit) {
      dmg *= 1.5;
      this.s.send({ name: 'world_particles', particleId: 9, particles: 8, x: m.x, y: m.y + 1, z: m.z, offsetX: 0.3, offsetY: 0.3, offsetZ: 0.3, particleData: 0.5, data: [] });
    }
    // player-dealt damage stat + Overkill (18+ in one hit, vanilla)
    try {
      this.s.stat('stat.damageDealt', Math.round(dmg * 10));
      if (dmg >= 18) this.s.achUnlock('overkill');
    } catch {}
    // tool damage
    if (held && (this.s.maxDura.get(held.id) || 0) > 0 && !this.s.isCreative()) {
      held.damage = (held.damage || 0) + 1;
      if (held.damage >= (this.s.maxDura.get(held.id) || 1)) {
        this.s.sinv.main[this.s.game.heldSlot] = null;
        try { this.s.stat('stat.breakItem.' + held.id); } catch {}
      }
      this.s.syncInventory();
    }
    // tamed standing wolves avenge the owner's target (vanilla; melee path —
    // the arrow path mirrors this in server.js shotHit; hostiles only —
    // wolves don't help you punch livestock)
    if (m.type !== 95 && HOSTILE.has(m.type)) for (const o of this.list.values()) {
      if (o.type === 95 && o.tame && !o.sitting && (!o.target || !this.list.get(o.target))) o.target = m.id;
    }
    // guardian spikes (vanilla thorns): melee attackers take 2 back
    // (creative is gated inside damage via noHarm)
    if (m && m.type === 68 && p.mouse === 1) this.s.damage(2, 'mob', m.id);
    // fire aspect lights the target (vanilla 4s per level, 1 hp/s)
    if (fireSecs > 0 && !this.s.isCreative()) { m.burnT = fireSecs * 20; this.sendBurnMeta(m); }
    if (m) m._lootDmg = { attacker: 0 }; // 26.3: melee blow, not a projectile/bolt
    this.hurt(p.target, this.s.isCreative() ? 1000 : dmg, this.s.pos.x, this.s.pos.z, kbMul, loot, 1);
    // vanilla: a landed melee attack costs 0.1 exhaustion
    if (!this.s.isCreative()) this.s.addExhaustion(0.1);
  }

  sendAgeMeta(m) {
    // 26.3 mob metadata carries a BOOLEAN baby flag (DATA_BABY_ID)
    this.sendMeta263(m, { force: true });
  }
  breedFeed(m, held) {
    // shared love-mode entry (vanilla 1.8): adults eat one breeding
    // food into 600t love (hearts); babies eat to grow ~10% faster.
    // Already-in-love / cooling-down adults ignore the food (no consume).
    // Villagers are the exception (below): food accumulates in their own
    // inventory toward willingness, never love.
    const foods = LOVE_FOOD[m.type];
    let foodOk;
    if (this.tags263On()) {
      // 26.3: the mob's *_food item tag decides (no hardcoded id lists).
      const nm = mobName263(m.type);
      const iname = this.heldName263(held);
      foodOk = !!nm && !!iname && isBreedFood263(nm, iname);
    } else {
      foodOk = !!foods && !!held && foods.includes(held.id);
    }
    if (!foodOk) return false;
    const s = this.s;
    const takeOne = () => {
      if (s.isCreative()) return;
      const inv = s.sinv.main[s.game.heldSlot];
      if (inv && inv.count > 0) { inv.count--; if (inv.count <= 0) s.sinv.main[s.game.heldSlot] = null; s.syncInventory(); }
    };
    if ((m.baby || 0) > 0) {
      m.baby = Math.floor(m.baby * 0.9);
      takeOne();
      if (m.baby <= 0) { m.baby = 0; this.sendAgeMeta(m); }
      return true;
    }
    if (m.type === 120) return this.villagerFeed(m, held, takeOne);
    // mules (standalone 26.3 type 140) are sterile like horse-type mules: they eat but never enter love mode
    if (m.type === 100 && (m.horseType || 0) === 2) return false;
    if ((m.love || 0) > 0 || (m.cool || 0) > 0) return true;
    m.love = 600;
    takeOne();
    this.s.send({ name: 'entity_status', entityId: m.id, entityStatus: 7 });
    return true;
  }
  villagerFeed(m, held, takeOne) {
    // vanilla EntityVillager.getIsWillingToMate(true): bread/carrots/
    // potatoes accumulate in the villager's own 8-slot inventory; 3 bread
    // or 12 carrots/potatoes (consumed) flips willingness on (hearts).
    m.vinv = m.vinv || [];
    let slot = null;
    for (const sl of m.vinv) if (sl && sl.id === held.id && (sl.count || 0) < 64) { slot = sl; break; }
    if (!slot) {
      if (m.vinv.length >= 8) return true; // full pockets: food refused
      slot = { id: held.id, count: 0, damage: 0, nbt: null };
      m.vinv.push(slot);
    }
    slot.count++;
    takeOne();
    if (!m.willing && this.villagerWilling(m)) {
      m.willing = true;
      this.s.send({ name: 'entity_status', entityId: m.id, entityStatus: 7 });
    }
    return true;
  }
  villagerWilling(m) {
    // consume the willingness quota out of the villager inventory when met
    if (this.tags263On()) {
      // 26.3: quota by item name (bread 3; carrot/potato/beetroot 12).
      const vname = (sl) => {
        if (sl && sl.name) return bareName(sl.name);
        try { if (isIds263Ready()) return bareName(_itemName263(sl.id | 0, sl.damage || 0)); } catch {}
        return '';
      };
      for (const [name, n] of Object.entries(VILLAGER_FOOD_QUOTA263)) {
        let have = 0;
        for (const sl of (m.vinv || [])) if (sl && vname(sl) === name) have += sl.count || 0;
        if (have >= n) {
          let left = n;
          for (const sl of m.vinv) {
            if (!sl || vname(sl) !== name || left <= 0) continue;
            const take = Math.min(sl.count || 0, left);
            sl.count -= take; left -= take;
          }
          m.vinv = m.vinv.filter((sl) => sl && (sl.count || 0) > 0);
          return true;
        }
      }
      return false;
    }
    const need = [{ id: 297, n: 3 }, { id: 391, n: 12 }, { id: 392, n: 12 }];
    for (const { id, n } of need) {
      let have = 0;
      for (const sl of (m.vinv || [])) if (sl && sl.id === id) have += sl.count || 0;
      if (have >= n) {
        let left = n;
        for (const sl of m.vinv) {
          if (!sl || sl.id !== id || left <= 0) continue;
          const take = Math.min(sl.count || 0, left);
          sl.count -= take; left -= take;
        }
        m.vinv = m.vinv.filter((sl) => sl && (sl.count || 0) > 0);
        return true;
      }
    }
    return false;
  }
  farmerTick(m) {
    // vanilla EntityAIHarvestFarmland (mobGriefing-gated): adult farmers
    // break mature (age-7) wheat/carrots/potatoes and replant seeds/
    // potatoes/carrots from their own inventory. Harvest only when not
    // already holding plenty (farmers hoard 5x quota: 15 bread / 60
    // potato / 60 carrot / 45 wheat); plant whenever holding a farm item.
    // Replant priority: seeds > potato > carrot (vanilla order).
    const s = this.s, x0 = Math.floor(m.x), y0 = Math.floor(m.y), z0 = Math.floor(m.z);
    const CROPS = { 59: 1, 141: 1, 142: 1 };
    const has = (id) => (m.vinv || []).some((sl) => sl && sl.id === id && (sl.count || 0) > 0);
    const farmItem = has(295) || has(391) || has(392);
    let bread = 0, pot = 0, car = 0, wheat = 0;
    for (const sl of (m.vinv || [])) {
      if (!sl) continue;
      if (sl.id === 297) bread += sl.count || 0;
      else if (sl.id === 392) pot += sl.count || 0;
      else if (sl.id === 391) car += sl.count || 0;
      else if (sl.id === 296) wheat += sl.count || 0;
    }
    const quota = bread >= 15 || pot >= 60 || car >= 60 || wheat >= 45;
    let best = null, bestD2 = 1e9, bestPlant = null, bestPlantD2 = 1e9;
    for (let dx = -16; dx <= 16; dx++) for (let dz = -16; dz <= 16; dz++) for (let dy = -3; dy <= 3; dy++) {
      const st = s.getBlock(x0 + dx, y0 + dy, z0 + dz);
      if ((st >> 4) !== 60) continue; // farmland
      const above = s.getBlock(x0 + dx, y0 + dy + 1, z0 + dz), aid = above >> 4, am = above & 15;
      const d2 = dx * dx + dz * dz + dy * dy;
      if (!quota && CROPS[aid] && am === 7 && d2 < bestD2) { bestD2 = d2; best = [x0 + dx, y0 + dy + 1, z0 + dz]; }
      else if (farmItem && aid === 0 && d2 < bestPlantD2) { bestPlantD2 = d2; bestPlant = [x0 + dx, y0 + dy + 1, z0 + dz]; }
    }
    const go = (t) => {
      const dx = t[0] + 0.5 - m.x, dz = t[2] + 0.5 - m.z, d = Math.hypot(dx, dz) || 1;
      m.wx = dx / d; m.wz = dz / d; m.wanderT = 30;
    };
    if (best) {
      if (bestD2 > 6.25) { go(best); return; }
      const aid = (s.getBlock(best[0], best[1], best[2]) >> 4);
      s.setBlock(best[0], best[1], best[2], 0, { noGravity: true });
      const drop = (id, n) => { for (let k = 0; k < n; k++) s.spawnDrop(best[0] + 0.5, best[1] + 0.5, best[2] + 0.5, { id, count: 1, damage: 0, nbt: null }); };
      if (aid === 59) { drop(296, 1); drop(295, this.rnd.nextInt(4)); }
      else if (aid === 141) drop(391, 1 + this.rnd.nextInt(4));
      else if (aid === 142) drop(392, 1 + this.rnd.nextInt(4));
      return;
    }
    if (bestPlant) {
      if (bestPlantD2 > 6.25) { go(bestPlant); return; }
      const order = [295, 392, 391], block = { 295: 59, 392: 142, 391: 141 };
      for (const pid of order) {
        const sl = (m.vinv || []).find((x) => x && x.id === pid && (x.count || 0) > 0);
        if (!sl) continue;
        if (--sl.count <= 0) m.vinv = m.vinv.filter((x) => x && (x.count || 0) > 0);
        s.setBlock(bestPlant[0], bestPlant[1], bestPlant[2], (block[pid] << 4), { noGravity: true });
        break;
      }
    }
  }
  villageSupports(m) {
    // vanilla 1.8 EntityAIVillagerMate: villagers mate while population <
    // int(doors*0.35) — NO +1. Doors = bottom halves of any WOODEN door
    // (64/193-197; iron 71 never counts) within 16 XZ and +-8 y of the
    // pair; pop = villagers in the same box.
    // Throttled by the caller (breedMate checks every 100 ticks).
    const s = this.s;
    const WOOD = { 64: 1, 193: 1, 194: 1, 195: 1, 196: 1, 197: 1 };
    let doors = 0, pop = 0;
    const x0 = Math.floor(m.x), y0 = Math.floor(m.y), z0 = Math.floor(m.z);
    for (let dx = -16; dx <= 16; dx++) for (let dz = -16; dz <= 16; dz++) {
      for (let dy = -8; dy <= 8; dy++) {
        const st = s.getBlock(x0 + dx, y0 + dy, z0 + dz);
        if (WOOD[st >> 4] && !((st & 15) & 8)) { doors++; break; }
      }
    }
    for (const o of this.list.values()) {
      if (o.type !== 120 || (o.health || 0) <= 0) continue;
      if (Math.abs(o.x - m.x) > 16 || Math.abs(o.z - m.z) > 16 || Math.abs(o.y - m.y) > 8) continue;
      pop++;
    }
    return pop < Math.floor(doors * 0.35);
  }
  breedMate(m) {
    // mating scan (vanilla 1.8): two adults of a kind in love within 8
    // blocks make a baby. Caller guarantees m is a lovestruck adult.
    // Villagers work on willingness instead of love (fed into their own
    // inventory: 3 bread / 12 carrot / 12 potato) + the door-gated box
    // scan (checked every 100 ticks — love lasts 600t so nothing is
    // missed); mating consumes both villagers' willingness.
    if (m.type === 120) {
      if ((this.s.tickN + m.id) % 100 !== 0) return false;
      if (!this.villageSupports(m)) return false;
      if (!m.willing) return false;
    }
    for (const o of this.list.values()) {
      if (o === m || o.type !== m.type || (o.baby || 0) > 0) continue;
      if (m.type === 120 ? !o.willing : ((o.love || 0) <= 0 || (o.cool || 0) > 0)) continue;
      if (Math.abs(o.y - m.y) > 4 || Math.hypot(o.x - m.x, o.z - m.z) > 8) continue;
      if (m.type === 102) {
        // vanilla turtles birth no live young: one becomes pregnant and
        // returns to its home beach to dig a nest (turtleTick lays 257)
        m.hasEgg = true; m.love = 0; o.love = 0;
        m.cool = 6000; o.cool = 6000;
        if (!m.homeBeach) m.homeBeach = { x: Math.floor(m.x), z: Math.floor(m.z) };
        return true;
      }
      // the pair settles down; both take the 5-minute cooldown (vanilla:
      // growingAge 6000 doubles as the adult re-mate timer)
      if (m.type === 120) { m.willing = false; o.willing = false; }
      else { m.love = 0; o.love = 0; }
      m.cool = 6000; o.cool = 6000;
      const b = this.spawnByType(m.type, (m.x + o.x) / 2, Math.max(m.y, o.y), (m.z + o.z) / 2);
      b.baby = 24000; // 20 minutes to adulthood (vanilla)
      if (m.type === 91) {
        // lambs inherit one parent's fleece at random (vanilla); the
        // client tints wool from metadata 16 (entities.js)
        b.fleece = (this.rnd.nextInt(2) === 0 ? m.fleece : o.fleece) || 0;
        sendMobMeta263(this.s, b, { force: true });
      }
      if (m.type === 96) b.shroom = m.shroom || 'red'; // coat inherited
      if (m.type === 116) {
        // cria strength rolls up to the stronger parent (vanilla LlamaEntity
        // createChild); HP follows, coat stays random (spawnLlama)
        b.strength = 1 + this.rnd.nextInt(Math.max(1, Math.min(5, Math.max(m.strength || 1, o.strength || 1))));
        const bhp = Math.min(30, 10 + 5 * b.strength);
        b.health = bhp;
        this.s.send({ name: 'update_attributes', entityId: b.id, properties: [{ key: 'generic.maxHealth', value: bhp }] });
        b.hpSent = bhp;
        sendMobMeta263(this.s, b, { force: true });
      }
      if (m.type === 95) {
        // pups are born tamed into the owner's pack (vanilla), collar
        // from one parent at random
        b.tame = true; b.sitting = false; b.anger = 0; b.target = 0;
        b.health = 20; b.collar = (this.rnd.nextInt(2) === 0 ? m.collar : o.collar) || 14;
        this.s.send({ name: 'update_attributes', entityId: b.id, properties: [{ key: 'generic.maxHealth', value: 20 }] });
        b.hpSent = 20;
        sendMobMeta263(this.s, b, { force: true });
        this.sendWolfMeta(b);
      }
      if (m.type === 98) {
        // kittens are born tamed (vanilla) with a random coat
        b.tame = true; b.sitting = false; b.catType = this.rnd.nextInt(3);
        this.sendOcelotMeta(b);
      }
      if (m.type === 101) {
        // bunnies inherit one parent's skin at random
        b.rabbitType = (this.rnd.nextInt(2) === 0 ? m.rabbitType : o.rabbitType) || 0;
        sendMobMeta263(this.s, b, { force: true });
      }
      // 26.3 offspring: kittens are born tamed; the other variants inherit
      // one parent's look (vanilla).
      if (m.type === 129) {
        b.tame = true; b.sitting = false; b.catType = this.rnd.nextInt(11);
        this.sendCatMeta(b);
      }
      if (m.type === 133) { b.foxType = this.rnd.nextInt(2) === 0 ? m.foxType : o.foxType; }
      if (m.type === 134) { b.frogVariant = this.rnd.nextInt(2) === 0 ? m.frogVariant : o.frogVariant; sendMobMeta263(this.s, b, { force: true }); }
      if (m.type === 142) { b.pandaVariant = this.rnd.nextInt(2) === 0 ? m.pandaVariant : o.pandaVariant; }
      if (m.type === 150) { b.striderCold = this.rnd.nextInt(2) === 0 ? m.striderCold : o.striderCold; }
      if (m.type === 153) { b.llamaCoat = this.rnd.nextInt(2) === 0 ? m.llamaCoat : o.llamaCoat; }
      if (m.type === 123) { b.axolotlVariant = this.rnd.nextInt(2) === 0 ? m.axolotlVariant : o.axolotlVariant; }
      if (m.type === 100) {
        // foals are born untamed (tame once grown — vanilla); the coat
        // mixes one parent's color + one parent's markings at random
        // (variant = color | markings<<8); no saddle/armor, HP averages
        // both parents + a fresh roll over 3 (vanilla createChild)
        b.tame = false; b.temper = 0; b.maxTemper = this.rnd.nextInt(100);
        const tA = m.horseType || 0, tB = o.horseType || 0;
        b.horseType = (tA === 1 && tB === 1) ? 1 : (tA !== tB) ? 2 : 0;
        b.saddled = false; b.armor = 0; b.eating = false; b.hasChest = false;
        b.slots = [null, null];
        const hpA = m.maxHp || 20, hpB = o.maxHp || 20;
        const fhp = Math.round((hpA + hpB + 15 + this.rnd.nextInt(8) + this.rnd.nextInt(9)) / 3);
        b.health = fhp; b.maxHp = fhp; b.hpSent = fhp;
        this.s.send({ name: 'update_attributes', entityId: b.id, properties: [{ key: 'generic.maxHealth', value: fhp }] });
        sendMobMeta263(this.s, b, { force: true });
        const cA = (m.variant || 0) & 255, cB = (o.variant || 0) & 255;
        const kA = ((m.variant || 0) >> 8) & 255, kB = ((o.variant || 0) >> 8) & 255;
        b.variant = (this.rnd.nextInt(2) === 0 ? cA : cB) | ((this.rnd.nextInt(2) === 0 ? kA : kB) << 8);
        this.sendHorseMeta(b);
      }
      this.sendAgeMeta(b);
      for (const p of [m, o, b]) this.s.send({ name: 'entity_status', entityId: p.id, entityStatus: 7 });
      this.s.addXp(1 + this.rnd.nextInt(6)); // 1-7 XP (vanilla drops orbs; engine grants directly)
      try { this.s.stat('stat.animalsBred'); if (m.type === 92) this.s.achUnlock('breedCow'); } catch {}
      return true;
    }
    return false;
  }

  spawnByType(type, x, y, z) {
    // shared spawner: /summon, spawn eggs, dispensers route here so every
    // mob gets its metadata-rich constructor (vanilla behavior per type)
    if (type === 120) return this.spawnVillager(x, y, z);
    if (type === 100) return this.spawnHorse(x, y, z);
    if (type === 102) return this.spawnTurtle(x, y, z);
    if (type === 51) return this.spawnSkeleton(x, y, z, false);
    if (type === 55) return this.spawnSlime(x, y, z, 1);
    if (type === 95) return this.spawnWolf(x, y, z);
    if (type === 101) return this.spawnRabbit(x, y, z);
    if (type === 98) return this.spawnOcelot(x, y, z);
    if (type === 96) return this.spawnMooshroom(x, y, z);
    if (type === 104) return this.spawnPhantom(x, y, z, 0);
    if (type === 105) return this.spawnCod(x, y, z);
    if (type === 106) return this.spawnSalmon(x, y, z);
    if (type === 107) return this.spawnPuffer(x, y, z);
    if (type === 108) return this.spawnTropical(x, y, z);
    if (type === 109) return this.spawnDolphin(x, y, z);
      if (type === 116) return this.spawnLlama(x, y, z);
      if (type === 117) return this.spawnParrot(x, y, z);
      return this.spawn(type, x, y, z);
  }
  spawnJockey(x, y, z) {
    // spider jockey (vanilla ~1% of spider spawns): a skeleton rides the
    // spider — the client seats passengers natively (riderPos), the
    // server links them and drives the pair from the mount
    const sp = this.spawn(52, x, y, z);
    const sk = this.spawn(51, x, y + 0.5, z);
    sp.rider = sk.id; sk.riderOf = sp.id;
    this.s.send({ name: 'attach_entity', entityId: sk.id, vehicleId: sp.id, leash: false });
    return sp;
  }
  spawnChickenJockey(x, y, z) {
    // chicken jockey (vanilla): a baby zombie riding a chicken — same link
    // shape as the spider jockey; the rider bites (jockeyRiderTick) and the
    // mount chases (wander branch below)
    const ch = this.spawn(93, x, y, z);
    const zb = this.spawn(54, x, y + 0.5, z);
    zb.baby = 24000; this.sendAgeMeta(zb);
    ch.rider = zb.id; zb.riderOf = ch.id;
    this.s.send({ name: 'attach_entity', entityId: zb.id, vehicleId: ch.id, leash: false });
    return ch;
  }
  jockeyRiderTick(m) {
    // skeleton passengers ride the mount (no self-motion); they shoot
    // from the saddle while the spider below seeks prey. Baby-zombie
    // chicken riders bite instead (vanilla: 3 damage).
    const s = this.s, mount = this.list.get(m.riderOf || 0);
    if (!mount || mount.rider !== m.id) {
      m.riderOf = 0;
      s.send({ name: 'attach_entity', entityId: m.id, vehicleId: -1, leash: false });
      return false; // dismounted: walk as a normal skeleton
    }
    m.x = mount.x; m.y = mount.y + 0.5; m.z = mount.z;
    m.vx = 0; m.vy = 0; m.vz = 0; m.yaw = mount.yaw;
    // daylight burns the rider too (vanilla; the shared burn is skipped
    // with the rest of normal AI)
    if (!this.isNight() && m.y > 60 && this.skyOpen(m.x, m.y, m.z)) {
      m.health -= 0.5;
      if (m.health <= 0) { this.kill(m.id); return true; }
    }
    if ((m.atkCd || 0) > 0) m.atkCd--;
    const pd = Math.hypot(s.pos.x - m.x, s.pos.z - m.z);
    if (m.type === 51 && pd > 3 && pd < 18 && s.health > 0 && !s.noHarm() && (m.atkCd || 0) <= 0) {
      m.atkCd = 50 + this.rnd.nextInt(30); this.shoot(m);
    } else     if (m.type === 54 && pd < 2.2 && s.health > 0 && !s.noHarm() && (m.atkCd || 0) <= 0) {
      m.atkCd = 20;
      this._mobSnd263(m, 'attack', { jitter: 0.2 });
      s.damage(3 * (s.difficulty === 1 ? 0.5 : s.difficulty === 3 ? 1.5 : 1), 'mob', m.id);
    }
    if ((s.tickN + m.id) % 4 === 0) s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: m.onGround });
    return true;
  }
  spawnSkeleton(x, y, z, wither) {
    // wither variant: black texture via meta 13 (client entities.js),
    // melee-only + no daylight burn (vanilla); normal otherwise
    const m = this.spawn(51, x, y, z);
    m.wither = !!wither;
    this.sendMeta263(m, { force: true });
    return m;
  }
  spawnElder(x, y, z) {
    // real 26.3 elder guardian (legacy 132): 80 HP; the elder flag keeps
    // guardianTick damage/aura behavior and old save compatibility. The
    // legacy 68+elder flag still works for existing saved mobs.
    const m = this.spawn(132, x, y, z);
    m.elder = true; m.health = 80; m.maxHp = 80; m.maxHealth = 80;
    this.s.send({ name: 'update_attributes', entityId: m.id, properties: [{ key: 'generic.maxHealth', value: 80 }] });
    m.hpSent = 80;
    this.sendMeta263(m, { force: true });
    return m;
  }
  spawnVillager(x, y, z) {
    // profession 0-4 (farmer/librarian/priest/blacksmith/butcher); the
    // client renders the robe from metadata 16 (entities.js:336)
    const m = this.spawn(120, x, y, z);
    m.prof = this.rnd.nextInt(5);
    this.sendMeta263(m, { force: true });
    return m;
  }

  spawnRabbit(x, y, z) {
    // 1.8 rabbit: metadata 18 selects the skin 0-5 via onInitialSpawn
    // rand.nextInt(6) — killer 99 never spawns naturally (ITEM-1: two MCP
    // trees agree; the old 1/1000 roll was un-vanilla, removed)
    const m = this.spawn(101, x, y, z);
    m.rabbitType = this.rnd.nextInt(6);
    this.sendMeta263(m, { force: true });
    return m;
  }

  spawnHorse(x, y, z, type = 0) {
    // 1.8 horse: metadata 16 flags (bit1=0x02 tamed, bit2=0x04 saddled,
    // bit3=0x08 chested; renderer reads bit2 for the saddle layer),
    // 19 type (0 horse, 1 donkey, 2 mule), 20 variant (color +
    // markings<<8), 22 armor (0 none, 1 iron, 2 gold, 3 diamond)
    const m = this.spawn(100, x, y, z);
    m.tame = false; m.temper = 0; m.maxTemper = this.rnd.nextInt(100);
    m.horseType = type || 0; m.variant = this.rnd.nextInt(7) | (this.rnd.nextInt(5) << 8);
    m.armor = 0; m.buckT = 0; m.saddled = false; m.hasChest = false;
    m.slots = [null, null]; // saddle, armor (donkey/mule: +15 chest on equip)
    // vanilla getModifiedMaxHealth: 15 + nextInt(8) + nextInt(9)
    // (undead types 3/4 sit at flat 15)
    const hp = (m.horseType === 3 || m.horseType === 4) ? 15 : 15 + this.rnd.nextInt(8) + this.rnd.nextInt(9);
    m.health = hp; m.maxHp = hp; m.hpSent = hp;
    this.s.send({ name: 'update_attributes', entityId: m.id, properties: [{ key: 'generic.maxHealth', value: hp }] });
    this.sendMeta263(m, { force: true });
    this.sendHorseMeta(m);
    return m;
  }

  spawnHorseWild(x, y, z, group) {
    // plains/savanna natural herds (vanilla EntityHorse.onInitialSpawn):
    // 1/10 donkeys, 1/5 babies; mules never spawn wild (bred only).
    // GroupData (threaded through the pack): the herd shares one type +
    // coat color, markings re-rolled per member.
    const m = group ? this.spawnHorse(x, y, z, group.type) : this.spawnHorse(x, y, z, this.rnd.nextInt(10) === 0 ? 1 : 0);
    if (group) m.variant = (group.color & 255) | (this.rnd.nextInt(5) << 8);
    if (this.rnd.nextInt(5) === 0) { m.baby = 24000; this.sendAgeMeta(m); }
    return m;
  }

  setSlimeSize(m, size) {
    // 1.8 slime/magma: HP = size^2, damage = size, render scale from
    // metadata 16 (client case 55/62)
    m.size = size; m.health = size * size;
    this.s.send({ name: 'update_attributes', entityId: m.id, properties: [{ key: 'generic.maxHealth', value: size * size }] });
    m.hpSent = Math.ceil(m.health);
    this.sendMeta263(m, { force: true });
  }
  spawnSlime(x, y, z, size) {
    const m = this.spawn(55, x, y, z);
    this.setSlimeSize(m, size || 1);
    return m;
  }

  spawnTurtle(x, y, z) {
    // home beach = spawn sand (vanilla EntityTurtle remembers its
    // birth beach; egg-layers return to it in turtleTick)
    const m = this.spawn(102, x, y, z);
    m.homeBeach = { x: Math.floor(x), z: Math.floor(z) };
    return m;
  }

  spawnPhantom(x, y, z, size) {
    // size 0-64 from days-since-rest (vanilla PhantomEntity spawn:
    // size = days-3 clamped); scale + damage derive from it client-side
    const m = this.spawn(104, x, y, z);
    m.phantomSize = Math.max(0, Math.min(64, size || 0));
    m.anchor = { x, y, z };
    m.phase = 0; m.swoopCd = 60 + this.rnd.nextInt(80);
    this.sendMeta263(m, { force: true });
    return m;
  }

  spawnCod(x, y, z) { return this.spawn(105, x, y, z); }

  spawnSalmon(x, y, z) {
    // small/medium/large 30/50/15 (vanilla SalmonEntity random_spawn_variant)
    const r = this.rnd.nextInt(95);
    const v = r < 30 ? 0 : r < 80 ? 1 : 2;
    const m = this.spawn(106, x, y, z);
    m.salmonSize = v;
    const sc = [0.5, 1, 1.5][v];
    m.width = 0.7 * sc; m.height = 0.4 * sc;
    this.sendMeta263(m, { force: true });
    return m;
  }

  spawnPuffer(x, y, z) {
    const m = this.spawn(107, x, y, z);
    m.puff = 0; m.inflate = 0; m.deflateT = 0;
    this.sendMeta263(m, { force: true });
    return m;
  }
  sendPufferMeta(m) {
    this.sendMeta263(m, { force: true });
  }

  spawnTropical(x, y, z, force) {
    // 90% common variants (vanilla TropicalFishEntity): kob white/white
    // default; shape A/B, dye body + pattern colors, pattern 1-6
    const m = this.spawn(108, x, y, z);
    let shape = 0, base = 0, pat = 1, pcol = 0;
    const r = this.rnd.nextFloat();
    if (r < 0.9) {
      const commons = [
        [0, 14, 1, 14], [0, 14, 2, 14], [0, 4, 1, 0], [1, 5, 5, 4],
        [1, 1, 6, 1], [0, 9, 2, 0], [1, 11, 4, 11], [0, 13, 3, 13],
      ];
      [shape, base, pat, pcol] = commons[this.rnd.nextInt(commons.length)];
    } else {
      shape = this.rnd.nextInt(2); base = this.rnd.nextInt(16);
      pat = 1 + this.rnd.nextInt(6); pcol = this.rnd.nextInt(16);
    }
    if (force) [shape, base, pat, pcol] = force;
    m.tropShape = shape; m.tropBase = base; m.tropPattern = pat; m.tropPatternColor = pcol;
    this.sendMeta263(m, { force: true });
    return m;
  }

  spawnDolphin(x, y, z) {
    const m = this.spawn(109, x, y, z);
    m.moist = 2400; // vanilla TOTAL_MOISTNESS_LEVEL
    return m;
  }

  spawnLlama(x, y, z) {
    // strength 1-5 rolls coat + HP (vanilla 15-30 by strength: 10+5*str
    // would overshoot, so str 5 caps at 30 like the jar's attribute clamp)
    const m = this.spawn(116, x, y, z);
    m.strength = 1 + this.rnd.nextInt(5);
    const hp = Math.min(30, 10 + 5 * m.strength);
    m.health = hp;
    this.s.send({ name: 'update_attributes', entityId: m.id, properties: [{ key: 'generic.maxHealth', value: hp }] });
    m.hpSent = hp;
    m.coat = this.rnd.nextInt(4); // 0 brown, 1 creamy, 2 gray, 3 white (renderer order)
    this.sendMeta263(m, { force: true });
    return m;
  }

  llamaSpit(m, tx, tz) {
    // vanilla EntityLlama spit: 1 damage projectile, ~40t between spits
    if ((m.spitCd || 0) > 0 || m.health <= 0) return;
    m.spitCd = 40;
    const s = this.s;
    const dx = tx - m.x, dz = tz - m.z, d = Math.hypot(dx, dz) || 1;
    const sp = 1.5;
    const id = s.nextEid++;
    this.spits.set(id, { x: m.x, y: m.y + 1.5, z: m.z, vx: dx / d * sp, vy: 0.25, vz: dz / d * sp, age: 0, by: m.id });
    s.send({ name: 'spawn_entity', entityId: id, type: 74, x: m.x, y: m.y + 1.5, z: m.z, pitch: 0, yaw: 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 } });
    this._mobSnd263(m, 'spit', { jitter: 0.1 });
  }

  spitsTick() {
    // llama-spit flight (vanilla EntityLlamaSpit sped up to arrow shape):
    // gravity arc, hurts the player (1) or any mob but the shooter (1)
    const s = this.s;
    for (const [id, a] of [...this.spits]) {
      a.age++;
      a.vy = Math.max(-2, a.vy - 0.05);
      a.x += a.vx; a.y += a.vy; a.z += a.vz;
      let hitMob = null;
      for (const [mid, m] of this.list) {
        if (mid === a.by || m.health <= 0) continue;
        const d2 = (a.x - m.x) ** 2 + ((a.y - 0.5) - (m.y + 0.5)) ** 2 + (a.z - m.z) ** 2;
        if (d2 < 1.0) { hitMob = mid; break; }
      }
      if (hitMob !== null) {
        this.spits.delete(id);
        s.send({ name: 'world_particles', particleId: 31, particles: 6, x: a.x, y: a.y, z: a.z, offsetX: 0.2, offsetY: 0.2, offsetZ: 0.2, particleData: 0.5, data: [] });
        s.send({ name: 'entity_destroy', entityIds: [id] });
        this.hurt(hitMob, 1, a.x - a.vx, a.z - a.vz);
        continue;
      }
      const hitP = Math.hypot(a.x - s.pos.x, (a.y - 0.5) - (s.pos.y + 0.9), a.z - s.pos.z) < 1.0;
      const hitB = this.solidAt(a.x, a.y, a.z);
      if (hitP && s.health > 0 && !s.noHarm()) {
        this.spits.delete(id);
        s.send({ name: 'entity_destroy', entityIds: [id] });
        s.damage(1, 'mob', a.by);
        continue;
      }
      if (hitB || a.age > 200 || a.y < -64) {
        this.spits.delete(id);
        s.send({ name: 'entity_destroy', entityIds: [id] });
        continue;
      }
      if ((s.tickN + id) % 2 === 0) {
        s.send({ name: 'entity_teleport', entityId: id, x: a.x, y: a.y, z: a.z, yaw: 0, pitch: 0, onGround: false });
      }
    }
  }

  sendVexMeta(m) {
    this.sendMeta263(m, { force: true });
  }

  evokerTick(m, dist) {
    // spell-casting only (movement is the normal seek below; evokers never
    // punch — guarded in the melee branch like witches). Spell rhythm:
    // one spell per ~3-6s (vanilla SpellCastingGoal), summon preferred.
    const s = this.s;
    if ((m.spellCd || 0) > 0) { m.spellCd--; }
    else if (s.health > 0 && !s.noHarm() && dist < 16) {
      let vexes = 0;
      for (const o of this.list.values()) if (o.type === 115 && o.owner === m.id) vexes++;
      if (vexes < 8 && dist < 16) {
        // summon 3 vexes (vanilla SummonSpell: the capped "limited group")
        m.spellCd = 60 + this.rnd.nextInt(60);
        this._mobSnd263(m, 'prepare_summon', { pitch: 1, jitter: 0 });
        this._mobSnd263(m, 'cast_spell', { pitch: 1, jitter: 0 });
        for (let k = 0; k < 3; k++) {
          const v = this.spawn(115, m.x + (this.rnd.nextFloat() - 0.5) * 4, m.y + 1, m.z + (this.rnd.nextFloat() - 0.5) * 4);
          v.owner = m.id;
        }
      } else if (dist <= 12) {
        // fang line toward the target (vanilla AttackSpell): 16 fangs snap
        // shut after a 20t warmup for 6 damage (no fang entity in this
        // engine — particles + delayed damage at the same cells)
        m.spellCd = 60 + this.rnd.nextInt(60);
        const dx = s.pos.x - m.x, dz = s.pos.z - m.z, d = Math.hypot(dx, dz) || 1;
        m.fangs = { dx: dx / d, dz: dz / d, t: 20 };
        this._mobSnd263(m, 'prepare_attack', { pitch: 1, jitter: 0 });
      } else {
        m.spellCd = 20;
      }
    } else m.spellCd = 20;
    // fang snap (warmup done): damage anyone still standing in the line
    if (m.fangs && --m.fangs.t <= 0) {
      const f = m.fangs; m.fangs = null;
      this._mobSnd263(m, 'cast_spell', { pitch: 1, jitter: 0 });
      let px = s.pos.x - m.x, pz = s.pos.z - m.z;
      const along = px * f.dx + pz * f.dz;
      const perp = Math.abs(px * f.dz - pz * f.dx);
      if (s.health > 0 && !s.noHarm() && along > 0 && along < 16 && perp < 1.2) s.damage(6, 'mob', m.id);
      const mx = m.x + f.dx * 8, mz = m.z + f.dz * 8, my = this.groundY(m.x + f.dx * 8, m.z + f.dz * 8, m.y + 2);
      s.send({ name: 'world_particles', particleId: 9, particles: 12, x: mx, y: my + 0.5, z: mz, offsetX: 2, offsetY: 0.5, offsetZ: 2, particleData: 0.5, data: [] });
    }
    // wololo: blue sheep in sight turn red (vanilla WololoSpell, iconic)
    if ((s.tickN + m.id) % 100 === 0) {
      for (const o of this.list.values()) {
        if (o.type === 91 && (o.fleece || 0) === 11 && Math.hypot(o.x - m.x, o.z - m.z) < 16 && !(o.baby > 0)) {
          o.fleece = 14;
          sendMobMeta263(s, o, { force: true });
          this._mobSnd263(m, 'prepare_wololo', { pitch: 1, jitter: 0 });
          s.send({ name: 'entity_status', entityId: o.id, entityStatus: 7 });
          break;
        }
      }
    }
  }

  vexTick(m, dist) {
    // noclip flight (vanilla VexEntity MoveHelper: straight through walls),
    // swoop the player for 14, charging texture via meta 16, limited life
    const s = this.s;
    if (m.life === undefined) m.life = (33 + this.rnd.nextInt(76)) * 20; // 33-108s (vanilla)
    if (--m.life <= 0) { this.kill(m.id); return; }
    if ((m.hitCd || 0) > 0) m.hitCd--;
    m.swoopCd = Math.max(0, (m.swoopCd || 0) - 1);
    let tx, ty, tz, sp;
    if (s.health > 0 && !s.noHarm() && (m.phase === 1 || (m.swoopCd <= 0 && dist < 64))) {
      if (m.phase !== 1) {
        m.phase = 1; this.sendVexMeta(m);
        this._mobSnd263(m, 'charge', { pitch: 1, jitter: 0 });
      }
      tx = s.pos.x; ty = s.pos.y + 1; tz = s.pos.z; sp = 0.9;
      const d2 = (tx - m.x) * (tx - m.x) + (tz - m.z) * (tz - m.z);
      if (d2 <= 4 && Math.abs(ty - m.y) < 2.5 && (m.hitCd || 0) <= 0) {
        m.hitCd = 20;
        s.damage(14, 'mob', m.id);
        this._mobSnd263(m, 'hurt', { volume: 0.7, pitch: 1, jitter: 0 });
        m.phase = 0; this.sendVexMeta(m);
        m.swoopCd = 100 + this.rnd.nextInt(100);
      }
    } else {
      // drift around the summon point / spawn (vanilla: owner-following is
      // evoker-tethered; anchor here)
      if (m.phase !== 0) { m.phase = 0; this.sendVexMeta(m); m.swoopCd = Math.max(m.swoopCd, 40); }
      if (!m.anchor) m.anchor = { x: m.x, y: m.y, z: m.z };
      const t = (s.tickN + m.id) * 0.05;
      tx = m.anchor.x + Math.cos(t) * 6; ty = m.anchor.y + Math.sin(t * 1.7); tz = m.anchor.z + Math.sin(t) * 6;
      sp = 0.45;
    }
    const dx = tx - m.x, dy = ty - m.y, dz = tz - m.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    m.vx += ((dx / d) * sp - m.vx) * 0.1;
    m.vy += ((dy / d) * sp - m.vy) * 0.1;
    m.vz += ((dz / d) * sp - m.vz) * 0.1;
    m.x += m.vx; m.y += m.vy; m.z += m.vz; // no clip: through walls (vanilla)
    m.yaw = Math.atan2(-m.vx, m.vz) * 180 / Math.PI;
    if ((s.tickN + m.id) % 4 === 0)
      s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: false });
  }

  llamaTick(m, dist) {
    // caravan: drift toward the nearest llama in 10 blocks (vanilla
    // caravan-train following); spit rate-limit ticks down here
    if ((m.spitCd || 0) > 0) m.spitCd--;
    let bx = null, bd = 100;
    for (const o of this.list.values()) {
      if (o.type !== 116 || o === m) continue;
      const d = Math.hypot(o.x - m.x, o.z - m.z);
      if (d < bd && d < 10 && d > 2) { bd = d; bx = o; }
    }
    if (bx) {
      const dx = bx.x - m.x, dz = bx.z - m.z, d = Math.hypot(dx, dz) || 1;
      m.wx = dx / d; m.wz = dz / d;
      m.wanderT = Math.max(m.wanderT, 10);
    }
    void dist;
  }

  llamaInteract(m, held) {
    // wheat heals hurt adults (+2) or grows babies; hay woos via breedFeed
    // (vanilla EntityLlama: wheat = heal/grow, hay block = breeding item)
    const s = this.s, maxHp = Math.min(30, 10 + 5 * (m.strength || 1));
    const takeOne = () => {
      if (s.isCreative() || !held) return;
      const inv = s.sinv.main[s.game.heldSlot];
      if (inv && inv.count > 0) { inv.count--; if (inv.count <= 0) s.sinv.main[s.game.heldSlot] = null; s.syncInventory(); }
    };
    if (held && held.id === 296) {
      if ((m.baby || 0) > 0) {
        m.baby = Math.floor(m.baby * 0.9);
        takeOne();
        if (m.baby <= 0) { m.baby = 0; this.sendAgeMeta(m); }
        return;
      }
      if (m.health < maxHp) {
        m.health = Math.min(maxHp, m.health + 2); takeOne();
        sendMobMeta263(s, m, { force: true });
        return;
      }
    }
    this.breedFeed(m, held);
  }

  // ---- Parrot (1.12; Pumpkin-verified numbers: tame 1/10 on seeds,
  // cookie = Poison 900t + lethal damage, mimic 400t/50%/20-block,
  // ambient 1000t, variant NBT clamped, ride cooldown 100t) ----
  spawnParrot(x, y, z) {
    const m = this.spawn(117, x, y, z);
    m.tame = false; m.sitting = false;
    m.variant = this.rnd.nextInt(5); // red_blue, blue, green, yellow_blue, grey (renderer order)
    this.sendParrotMeta(m);
    return m;
  }
  sendParrotMeta(m) {
    this.sendMeta263(m, { force: true });
  }
  tameParrot(m) {
    // tamed parrots keep 6 HP and stand (vanilla)
    m.tame = true; m.sitting = false;
    this.sendParrotMeta(m);
    this.s.send({ name: 'entity_status', entityId: m.id, entityStatus: 7 });
  }
  parrotPitch() {
    // vanilla ParrotEntity pitch jitter for eat + mimic
    return 1.0 + (this.rnd.nextFloat() - this.rnd.nextFloat()) * 0.2;
  }
  parrotInteract(m, held) {
    // seeds (wheat/melon/pumpkin/beetroot) tame untamed 1/10 with an eat
    // sound; cookies poison (900t) then kill; anything non-poisonous
    // toggles sit on a grounded tamed parrot (vanilla mobInteract order)
    const s = this.s, creative = s.isCreative();
    const takeOne = () => {
      if (creative || !held) return;
      const inv = s.sinv.main[s.game.heldSlot];
      if (inv && inv.count > 0) { inv.count--; if (inv.count <= 0) s.sinv.main[s.game.heldSlot] = null; s.syncInventory(); }
    };
    if (!m.tame && held && (held.id === 295 || held.id === 361 || held.id === 362 || held.id === 7000)) {
      takeOne();
      this._mobSnd263(m, 'eat', { pitch: this.parrotPitch(), jitter: 0 });
      if (this.rnd.nextInt(10) === 0) this.tameParrot(m);
      return true;
    }
    if (held && held.id === 357) {
      // chocolate is fatal to parrots (vanilla: Poison 900t + lethal
      // damage; this engine has no mob-side effect visuals, so the
      // observable — instant death — comes from the damage alone)
      takeOne();
      this.hurt(m.id, 1000, m.x + 1, m.z);
      return true;
    }
    if (m.tame && m.onGround && (!held || held.id !== 357)) {
      m.sitting = !m.sitting;
      this.sendParrotMeta(m);
      return true;
    }
    return false;
  }

  // hostile types nearby parrots can imitate (no enderman/bat/bear event
  // exists in 26.3 sounds.json — vanilla has none either; Pumpkin parity)
  parrotImit(m) {
    const T = { 50: 'creeper', 52: 'spider', 59: 'spider', 54: 'zombie', 55: 'slime', 56: 'ghast', 60: 'silverfish', 61: 'blaze', 62: 'magma_cube', 64: 'wither', 66: 'witch', 67: 'endermite', 103: 'drowned', 104: 'phantom', 110: 'husk', 111: 'stray', 113: 'vindicator', 114: 'evoker', 115: 'vex' };
    const cands = [];
    for (const o of this.list.values()) {
      if (o.health <= 0) continue;
      let k = T[o.type];
      if (o.type === 51) k = o.wither ? 'wither_skeleton' : 'skeleton';
      if (o.type === 68) k = o.elder ? 'elder_guardian' : 'guardian';
      if (!k) continue;
      if (Math.abs(o.x - m.x) > 20 || Math.abs(o.y - m.y) > 20 || Math.abs(o.z - m.z) > 20) continue;
      cands.push(k);
    }
    if (!cands.length) return null;
    return cands[this.rnd.nextInt(cands.length)];
  }
  parrotFly(m, sp) {
    // air waypoints (fishSwim shape, vanilla WaterAvoidingRandomFlying):
    // flutter 1-6 blocks out, stay 1-6 above the ground, land on timer
    const s = this.s;
    m.wpT = (m.wpT || 0) - 1;
    if (!m.wp || m.wpT <= 0 || Math.hypot(m.wp.x - m.x, m.wp.y - m.y, m.wp.z - m.z) < 1) {
      const gy = this.groundY(m.x, m.z, m.y + 2);
      const a = this.rnd.nextFloat() * Math.PI * 2, r = 2 + this.rnd.nextFloat() * 6;
      m.wp = { x: m.x + Math.cos(a) * r, y: Math.max(gy + 1, Math.min(gy + 6, m.y + (this.rnd.nextFloat() * 4 - 2))), z: m.z + Math.sin(a) * r };
      m.wpT = 60 + this.rnd.nextInt(80);
    }
    if (this.solidAt(m.wp.x, m.wp.y, m.wp.z)) { m.wpT = 0; m.flyT = 0; return; }
    const dx = m.wp.x - m.x, dy = m.wp.y - m.y, dz = m.wp.z - m.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    m.vx += ((dx / d) * sp - m.vx) * 0.1;
    m.vy += ((dy / d) * sp - m.vy) * 0.1;
    m.vz += ((dz / d) * sp - m.vz) * 0.1;
    const nx = m.x + m.vx, ny = m.y + m.vy, nz = m.z + m.vz;
    if (this.solidAt(nx, ny, nz)) { m.wpT = 0; m.flyT = 0; m.vx = m.vy = m.vz = 0; }
    else { m.x = nx; m.y = ny; m.z = nz; }
    if (Math.hypot(m.vx, m.vz) > 0.05) m.yaw = Math.atan2(-m.vx, m.vz) * 180 / Math.PI;
    if ((s.tickN + m.id) % 4 === 0)
      s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: false });
  }

  parrotTick(m, dist) {
    // flight bursts + glide, owner follow/teleport, shoulder perch,
    // dance, mimic (400t) + ambient (1000t); moves + syncs inside
    const s = this.s;
    // jukebox party: any playing disc within 3 blocks (vanilla dance;
    // this.jukes maps "x,y,z" -> record id while the disc plays)
    let party = false;
    for (const key of s.jukes.keys()) {
      const [jx, jy, jz] = key.split(',').map(Number);
      if (Math.hypot(jx + 0.5 - m.x, jy + 0.5 - m.y, jz + 0.5 - m.z) < 3) { party = true; break; }
    }
    if (party !== !!m.dancing) { m.dancing = party; this.sendParrotMeta(m); }
    // shoulder perch: pos-locked to the owner, no AI, no despawn
    if (m.shouldered) {
      const dy = s.pos.y - (m.lastPy === undefined ? s.pos.y : m.lastPy);
      const feetId = (s.getBlock(Math.floor(s.pos.x), Math.floor(s.pos.y), Math.floor(s.pos.z)) >> 4);
      const inWater = feetId === 8 || feetId === 9;
      const jumped = dy > 0.25 && s.pos.onGround;
      const flying = s.gameMode === 1 && !s.pos.onGround;
      if (s.health <= 0 || (m.lastHp !== undefined && s.health < m.lastHp) || inWater || s.sleeping || jumped || flying || s.ridingBoat >= 0) {
        // dismount beside the owner (vanilla: hop off on jump/fall/water/sleep/damage)
        m.shouldered = null;
        const yr = s.pos.yaw * Math.PI / 180;
        m.x = s.pos.x - Math.sin(yr); m.y = s.pos.y; m.z = s.pos.z + Math.cos(yr);
        m.vx = m.vy = m.vz = 0;
        s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: false });
      } else {
        const yr = s.pos.yaw * Math.PI / 180;
        const fx = -Math.sin(yr), fz = Math.cos(yr);
        const side = m.shouldered === 'L' ? 1 : -1;
        m.x = s.pos.x + fz * 0.45 * side; m.z = s.pos.z - fx * 0.45 * side; m.y = s.pos.y + 1.25;
        m.vx = m.vy = m.vz = 0; m.yaw = s.pos.yaw;
        if ((s.tickN + m.id) % 4 === 0)
          s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: true });
      }
      m.lastPy = s.pos.y; m.lastHp = s.health;
      return;
    }
    m.lastPy = s.pos.y; m.lastHp = s.health;
    // land on the owner's shoulder: tamed, standing, old enough, bbox
    // overlap, owner on foot on land (vanilla LandOnShoulderGoal gates)
    if (m.tame && !m.sitting && (m.age || 0) > 100 && dist < 1.2 && Math.abs(s.pos.y - m.y) < 1.5 &&
        s.health > 0 && s.gameMode !== 3 && s.gameMode !== 1) {
      const feetId = (s.getBlock(Math.floor(s.pos.x), Math.floor(s.pos.y), Math.floor(s.pos.z)) >> 4);
      if (feetId !== 8 && feetId !== 9 && !s.sleeping && s.ridingBoat < 0) {
        let side = 'L';
        for (const o of this.list.values()) if (o.type === 117 && o.shouldered === 'L' && o !== m) { side = 'R'; break; }
        let taken = false;
        for (const o of this.list.values()) if (o.type === 117 && o.shouldered === side && o !== m) taken = true;
        if (!taken) { m.shouldered = side; m.wp = null; m.flyT = 0; m.vx = m.vy = m.vz = 0; return; }
      }
    }
    // mimic nearby mobs every 400t (50% gate, 20-block box, vol 0.7);
    // ambient every 1000t: random imitation, or the plain ambient on peaceful
    if ((s.tickN + m.id) % 400 === 0 && this.rnd.nextInt(2) === 0) {
      const k = this.parrotImit(m);
      if (k) playSound263(s, 'entity.parrot.imitate.' + k, m.x, m.y, m.z, 0.7, this.parrotPitch(), { entityId: m.id });
    }
    if ((s.tickN + m.id) % 1000 === 0) {
      const avail = ['blaze', 'creeper', 'drowned', 'endermite', 'evoker', 'ghast', 'guardian', 'husk', 'magma_cube', 'phantom', 'silverfish', 'skeleton', 'slime', 'spider', 'stray', 'vex', 'vindicator', 'witch', 'wither', 'zombie'];
      const snd = s.difficulty === 0 ? 'entity.parrot.ambient'
        : 'entity.parrot.imitate.' + avail[this.rnd.nextInt(avail.length)];
      playSound263(s, snd, m.x, m.y, m.z, 1, this.parrotPitch(), { entityId: m.id });
    }
    if (m.sitting) { m.wx = 0; m.wz = 0; m.vx = 0; m.vz = 0; m.wanderT = 10; }
    if (!m.tame || m.sitting) { this.moveMob(m); return; }
    // flight bursts between perches (vanilla flutters; ground seek below
    // would walk — flying uses air waypoints + syncs inside)
    if ((m.flyT || 0) > 0) {
      m.flyT--;
      if (m.onGround && this.rnd.nextInt(50) === 0) m.flyT = 0;
      else {
        if (m.vy < 0 && (s.tickN + m.id) % 20 === 0)
          this._mobSnd263(m, 'fly', { volume: 0.15, pitch: 1, jitter: 0 });
        this.parrotFly(m, SPEED[117] || 0.2);
        // follow the owner home while airborne (walk-teleport below covers ground)
        if (dist > 12) { m.wp = { x: s.pos.x, y: s.pos.y + 2, z: s.pos.z }; m.wpT = Math.max(m.wpT || 0, 10); }
        return;
      }
    } else if (m.onGround && this.rnd.nextInt(300) === 0) m.flyT = 100 + this.rnd.nextInt(100);
    this.moveMob(m);
    // glide: falling speed damps 0.6x airborne (vanilla slow fall)
    if (!m.onGround && m.vy < 0) m.vy *= 0.6;
    // follow the owner (wander-blended), teleport home when lost
    if (dist > 3) {
      const dx = s.pos.x - m.x, dz = s.pos.z - m.z, d = Math.hypot(dx, dz) || 1;
      if (dist > 24) {
        m.x = s.pos.x + 1; m.z = s.pos.z + 1; m.y = s.pos.y; m.vx = m.vy = m.vz = 0; m.flyT = 0;
        s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: m.onGround });
      } else { m.wx = dx / d; m.wz = dz / d; m.wanderT = 10; }
    }
  }

  sendBearMeta(m) {
    this.sendMeta263(m, { force: true });
  }

  bearTick(m) {
    // neutral adults rear up + retaliate when hurt (hurt()) or when the
    // player crowds a cub (vanilla); the pose mirrors anger for the client
    const s = this.s;
    if (!(m.baby > 0) && (m.anger || 0) <= 0 && s.health > 0 && !s.noHarm()) {
      for (const o of this.list.values()) {
        if (o.type === 112 && (o.baby || 0) > 0 && Math.hypot(o.x - m.x, o.z - m.z) < 16 &&
            Math.hypot(s.pos.x - o.x, s.pos.z - o.z) < 16) { m.anger = 400; this.sendBearMeta(m); break; }
      }
    }
    const st = ((m.anger || 0) > 0 && !(m.baby > 0)) ? 1 : 0;
    if (st !== m.standSent) { m.standSent = st; this.sendBearMeta(m); }
  }

  turtleTick(m) {
    // pregnant turtles path home and dig a 1-4 egg nest on sand
    // (vanilla EntityTurtle AIMoveToRest + dig timer, mobGriefing-gated)
    const s = this.s;
    if (!m.hasEgg) { m.digT = 0; return; }
    if (!m.homeBeach) m.homeBeach = { x: Math.floor(m.x), z: Math.floor(m.z) };
    const dx = m.homeBeach.x + 0.5 - m.x, dz = m.homeBeach.z + 0.5 - m.z;
    const d = Math.hypot(dx, dz);
    if (d > 2) {
      // steer the wander target home (the wander branch below drives)
      m.wx = dx / d; m.wz = dz / d; m.wanderT = Math.max(m.wanderT, 20);
      m.digT = 0;
      return;
    }
    const bx = Math.floor(m.x), by = Math.floor(m.y - 1), bz = Math.floor(m.z);
    if ((s.getBlock(bx, by, bz) >> 4) !== 12 || (s.getBlock(bx, by + 1, bz) >> 4) !== 0) { m.digT = 0; return; }
    if (!s.rules.mobGriefing) return;
    m.wx = 0; m.wz = 0;
    m.digT = (m.digT || 0) + 1;
    if ((s.tickN + m.id) % 20 === 0) this._mobSnd263(m, 'lay_egg', { volume: 0.5, pitch: 1, jitter: 0 });
    if (m.digT >= 200) {
      m.digT = 0; m.hasEgg = false;
      const n = 1 + this.rnd.nextInt(4); // clutch 1-4 (vanilla)
      s.setBlock(bx, by + 1, bz, ((257 << 4) | ((n - 1) & 3)), { noGravity: true });
      s.send({ name: 'entity_status', entityId: m.id, entityStatus: 7 });
    }
  }

  inWaterCell(m) {
    const id = (this.s.getBlock(Math.floor(m.x), Math.floor(m.y + 0.3), Math.floor(m.z)) >> 4);
    return id === 8 || id === 9 || id === 279;
  }

  fishSwim(m, sp) {
    // 3D wander swim (vanilla AbstractFish): drift toward a water waypoint,
    // repick on arrival or when blocked; waypoints stay wet
    const s = this.s;
    m.wpT = (m.wpT || 0) - 1;
    if (!m.wp || m.wpT <= 0 || Math.hypot(m.wp.x - m.x, m.wp.y - m.y, m.wp.z - m.z) < 1) {
      const a = Math.random() * Math.PI * 2, r = 2 + Math.random() * 6;
      m.wp = { x: m.x + Math.cos(a) * r, y: m.y + (Math.random() * 4 - 2), z: m.z + Math.sin(a) * r };
      m.wpT = 60 + this.rnd.nextInt(80);
    }
    const wid = (s.getBlock(Math.floor(m.wp.x), Math.floor(m.wp.y), Math.floor(m.wp.z)) >> 4);
    if (wid !== 8 && wid !== 9 && wid !== 279) { m.wp.y = m.y; m.wpT = 0; }
    const dx = m.wp.x - m.x, dy = m.wp.y - m.y, dz = m.wp.z - m.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    m.vx += ((dx / d) * sp - m.vx) * 0.1;
    m.vy += ((dy / d) * sp - m.vy) * 0.1;
    m.vz += ((dz / d) * sp - m.vz) * 0.1;
    const nx = m.x + m.vx, ny = m.y + m.vy, nz = m.z + m.vz;
    if (this.solidAt(nx, ny, nz)) { m.wpT = 0; m.vx = m.vy = m.vz = 0; }
    else { m.x = nx; m.y = ny; m.z = nz; }
    if (Math.hypot(m.vx, m.vz) > 0.05) m.yaw = Math.atan2(-m.vx, m.vz) * 180 / Math.PI;
    if ((s.tickN + m.id) % 4 === 0)
      s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: false });
  }

  fishFlop(m) {
    // beached flop (vanilla): flail on the ground + suffocate after ~10s
    const s = this.s;
    m.outT = (m.outT || 0) + 1;
    this.moveMob(m);
    if (m.onGround && (s.tickN + m.id) % 10 === 0) {
      m.vy = 0.4; const a = Math.random() * Math.PI * 2;
      m.vx = Math.cos(a) * 0.2; m.vz = Math.sin(a) * 0.2;
      m.yaw = Math.random() * 360;
    }
    if (m.outT > 200 && (s.tickN + m.id) % 20 === 0) {
      m.health -= 1;
      if (m.health <= 0) { this.kill(m.id); return true; }
    }
    if ((s.tickN + m.id) % 4 === 0)
      s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: m.onGround });
    return false;
  }

  fishTick(m, dist) {
    if (this.inWaterCell(m)) { m.outT = 0; this.fishSwim(m, SPEED[m.type] || 0.15); }
    else if (this.fishFlop(m)) return;
  }

  pufferTick(m, dist) {
    // puff state machine (vanilla PufferfishPuffGoal): inflate near the
    // player (mid immediately, full past 40t + blow_up), deflate to mid
    // after 60t away; sting on contact (1 + state + Poison 60t x state)
    const s = this.s;
    this.fishTick(m, dist);
    if (!this.list.has(m.id)) return;
    const near = dist < 2 && s.health > 0;
    if (near) m.inflate = (m.inflate || 0) + 1;
    else m.inflate = Math.max(0, (m.inflate || 0) - 1);
    if (m.inflate > 0 && m.puff === 0) { m.puff = 1; this.sendPufferMeta(m); }
    if (m.inflate > 40 && m.puff === 1) {
      m.puff = 2; this.sendPufferMeta(m);
      this._mobSnd263(m, 'blow_up', { pitch: 1, jitter: 0 });
    }
    if (m.puff === 2) {
      if (!near) {
        m.deflateT = (m.deflateT || 0) + 1;
        if (m.deflateT > 60) { m.puff = 1; m.inflate = 0; m.deflateT = 0; this.sendPufferMeta(m); }
      } else m.deflateT = 0;
    }
    const dy = Math.abs((s.pos.y + 0.9) - (m.y + 0.3));
    if (m.puff > 0 && dist < 0.8 && dy < 1.2 && s.health > 0 && !s.noHarm() && (m.stingCd || 0) <= 0) {
      m.stingCd = 20;
      s.damage(1 + m.puff, 'mob', m.id);
      s.addFx(19, 60 * m.puff, 1); // Poison II
      this._mobSnd263(m, 'sting', { pitch: 1, jitter: 0 });
    } else if ((m.stingCd || 0) > 0) m.stingCd--;
  }

  dolphinTick(m, dist) {
    // swims, follows the player's boat, jumps, breathes air at the
    // surface, dries out past 2400t ashore (vanilla DolphinEntity)
    const s = this.s;
    if (this.inWaterCell(m)) {
      m.moist = 2400; m.air = 4800;
      // follow a ridden boat nearby (vanilla DolphinEntity boat-chase)
      if (s.ridingBoat >= 0 && dist < 14) {
        m.wp = { x: s.pos.x, y: s.pos.y, z: s.pos.z };
        m.wpT = Math.max(m.wpT || 0, 10);
      }
      this.fishSwim(m, SPEED[109] || 0.25);
      // playful jump (vanilla): leap + splash near the surface
      if (this.rnd.nextInt(400) === 0) {
        m.vy = 0.9;
        this._mobSnd263(m, 'jump', { pitch: 1, jitter: 0 });
      }
      // grace for nearby swimmers (vanilla Dolphin's Grace I, 5s refresh)
      const feetId = (s.getBlock(Math.floor(s.pos.x), Math.floor(s.pos.y), Math.floor(s.pos.z)) >> 4);
      if ((feetId === 8 || feetId === 9) && dist < 9 && (s.tickN + m.id) % 100 === 0) s.addFx(30, 100, 0);
    } else {
      m.moist = (m.moist === undefined ? 2400 : m.moist) - 1;
      if (m.moist <= 0) {
        m.health -= 1;
        if (m.health <= 0) { this.kill(m.id); return; }
      }
      this.moveMob(m);
      if ((s.tickN + m.id) % 4 === 0)
        s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: m.onGround });
    }
  }

  phantomTick(m, dist) {
    // circle the anchor, swoop the player, burn by day, fear cats,
    // flap every 25t (vanilla PhantomEntity, size scales damage)
    const s = this.s;
    if (!m.anchor) m.anchor = { x: m.x, y: m.y, z: m.z };
    if (!this.isNight() && m.y > 60 && this.skyOpen(m.x, m.y, m.z)) {
      m.health -= 0.5;
      if (m.health <= 0) { this.kill(m.id); return; }
    }
    if ((s.tickN + m.id) % 25 === 0)
      this._mobSnd263(m, 'flap', { pitch: 1, jitter: 0 });
    const cat = this.nearestTameCat ? this.nearestTameCat(m.x, m.z, 16) : null;
    m.swoopCd = Math.max(0, (m.swoopCd || 0) - 1);
    let tx, ty, tz, sp;
    if (!cat && s.health > 0 && !s.noHarm() && (m.phase === 1 || (m.swoopCd <= 0 && dist < 64))) {
      // swoop at the player (vanilla AttackPhase.SWOOP)
      if (m.phase !== 1) {
        m.phase = 1;
        this._mobSnd263(m, 'swoop', { pitch: 1, jitter: 0 });
      }
      tx = s.pos.x; ty = s.pos.y + 1; tz = s.pos.z; sp = 0.7;
      const d2 = (tx - m.x) * (tx - m.x) + (tz - m.z) * (tz - m.z);
      if (d2 <= 4 && Math.abs(ty - m.y) < 2.5 && (m.hitCd || 0) <= 0) {
        m.hitCd = 20;
        this._mobSnd263(m, 'attack', { jitter: 0.2 });
        s.damage(6 + (m.phantomSize || 0), 'mob', m.id);
        m.phase = 0; m.swoopCd = 100 + this.rnd.nextInt(100);
      }
    } else {
      // circle the anchor (vanilla CircleMovementGoal)
      if (m.phase !== 0) { m.phase = 0; m.swoopCd = Math.max(m.swoopCd, 40); }
      const t = (s.tickN + m.id) * 0.03;
      tx = m.anchor.x + Math.cos(t) * 10; ty = m.anchor.y; tz = m.anchor.z + Math.sin(t) * 10;
      sp = 0.45;
    }
    if ((m.hitCd || 0) > 0) m.hitCd--;
    const dx = tx - m.x, dy = ty - m.y, dz = tz - m.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    m.vx += ((dx / d) * sp - m.vx) * 0.08;
    m.vy += ((dy / d) * sp - m.vy) * 0.08;
    m.vz += ((dz / d) * sp - m.vz) * 0.08;
    const nx = m.x + m.vx, ny = m.y + m.vy, nz = m.z + m.vz;
    if (this.solidAt(nx, ny, nz)) { m.vx = m.vy = m.vz = 0; if (m.phase === 1) { m.phase = 0; m.swoopCd = 60; } }
    else { m.x = nx; m.y = ny; m.z = nz; }
    m.yaw = Math.atan2(-m.vx, m.vz) * 180 / Math.PI;
    if ((s.tickN + m.id) % 4 === 0)
      s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: false });
  }

  isSlimeChunk(cx, cz) {
    // vanilla 1.8.9 slime-chunk hash (Chunk/World: seed + cx*cx*4987142 +
    // cx*5947611 + cz*cz*4392871 + cz*389711, XOR 987234911, nextInt(10)==0).
    // 64-bit long wrap at every step; JavaRandom takes the exact long.
    const X = BigInt(cx), Z = BigInt(cz), S = BigInt(this.s.seed);
    const base = BigInt.asIntN(64, S
      + X * X * 4987142n + X * 5947611n
      + Z * Z * 4392871n + Z * 389711n);
    const h = BigInt.asIntN(64, base ^ 987234911n);
    return new JavaRandom(h).nextInt(10) === 0;
  }

  spawnWolf(x, y, z) {
    // wild: 8 HP, standing, no collar; tame state in metadata 16/18/20
    const m = this.spawn(95, x, y, z);
    m.tame = false; m.sitting = false; m.anger = 0; m.target = 0;
    m.collar = 14; // red, vanilla default (shown once tamed)
    this.sendWolfMeta(m);
    return m;
  }
  sendWolfMeta(m) {
    this.sendMeta263(m, { force: true });
  }
  tameWolf(m) {
    // 1.8: 20 HP tamed (wild 8), standing, red collar, hearts
    m.tame = true; m.persisted = true; m.owner = this.s.game && this.s.game.username ? String(this.s.game.username) : (m.owner || null); m.ownerUuid = ownerUuidFor263(m.owner); m.sitting = false; m.anger = 0; m.target = 0;
    m.health = 20; m.collar = 14;
    this.s.send({ name: 'update_attributes', entityId: m.id, properties: [{ key: 'generic.maxHealth', value: 20 }] });
    m.hpSent = 20;
    this.sendMeta263(m, { force: true });
    this.sendWolfMeta(m);
    this.s.send({ name: 'entity_status', entityId: m.id, entityStatus: 7 });
  }
  wolfInteract(m, held) {
    const s = this.s, creative = s.isCreative();
    const takeOne = () => {
      if (creative || !held) return;
      const inv = s.sinv.main[s.game.heldSlot];
      if (inv && inv.count > 0) { inv.count--; if (inv.count <= 0) s.sinv.main[s.game.heldSlot] = null; s.syncInventory(); }
    };
    if (!m.tame) {
      // bone (352): 1/3 tame per bone (vanilla)
      if (held && held.id === 352) {
        takeOne();
        if (this.rnd.nextInt(3) === 0) this.tameWolf(m);
        return true;
      }
      return false; // wild wolves ignore clicks otherwise
    }
    // tamed: dye (351) re-collars, meat heals when hurt, meat woos
    // when healthy (breeding), empty-hand toggles sit
    if (held && held.id === 351) {
      m.collar = held.damage || 0; takeOne(); this.sendWolfMeta(m);
      return true;
    }
    if (held && [319, 320, 363, 364, 365, 366, 367].includes(held.id)) {
      if (m.health < 20) {
        m.health = Math.min(20, m.health + 4); takeOne(); this.sendWolfMeta(m);
        sendMobMeta263(this.s, m, { force: true });
        return true;
      }
      return this.breedFeed(m, held);
    }
    if (!held) { m.sitting = !m.sitting; this.sendWolfMeta(m); return true; }
    return false;
  }
  wolfTick(m, dist) {
    const s = this.s;
    // tail follows HP (vanilla renders tail angle from meta 18)
    const hpNow = Math.max(1, Math.ceil(m.health));
    if (m.hpWolfSent !== hpNow) { m.hpWolfSent = hpNow; sendMobMeta263(s, m); }
    // anger flag mirror (the shared grudge line decays m.anger)
    const ag = (m.anger || 0) > 0;
    if (!!ag !== !!m.angrySent) { m.angrySent = ag; this.sendWolfMeta(m); }
    // sitting wolves hold position (vanilla) — pin the wander state too
    if (m.sitting) { m.wx = 0; m.wz = 0; m.vx = 0; m.vz = 0; m.wanderT = 10; }
    if (!m.tame || m.sitting) return;
    // follow the owner (wander-blended), teleport home when lost
    // (before the shared cull — lost pets come back, never despawn)
    if ((!m.target || !this.list.get(m.target)) && dist > 3) {
      m.target = 0;
      const dx = s.pos.x - m.x, dz = s.pos.z - m.z, d = Math.hypot(dx, dz) || 1;
      if (dist > 24) {
        m.x = s.pos.x + 1; m.z = s.pos.z + 1; m.y = s.pos.y; m.vx = m.vy = m.vz = 0;
        s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: m.onGround });
        return;
      } else { m.wx = dx / d; m.wz = dz / d; m.wanderT = 10; }
    }
  }

  spawnOcelot(x, y, z) {
    // wild: 10 HP, standing, shy; tame state in metadata 16 + skin 18
    const m = this.spawn(98, x, y, z);
    m.tame = false; m.sitting = false; m.catType = 0;
    this.sendOcelotMeta(m);
    return m;
  }
  sendOcelotMeta(m) {
    this.sendMeta263(m, { force: true });
  }
  sendCatMeta(m) {
    this.sendMeta263(m, { force: true });
  }
  catInteract(m, held) {
    const s = this.s, creative = s.isCreative();
    const isFish = (it) => !!it && (it.id === 6114 || it.id === 6115 || it.id === 349);
    const takeOne = () => {
      if (creative || !held) return;
      const inv = s.sinv.main[s.game.heldSlot];
      if (inv && inv.count > 0) { inv.count--; if (inv.count <= 0) s.sinv.main[s.game.heldSlot] = null; s.syncInventory(); }
    };
    if (!m.tame) {
      if (isFish(held)) {
        takeOne();
        if (this.rnd.nextInt(3) === 0) {
          m.tame = true; m.sitting = false; m.persisted = true;
          m.owner = s.game && s.game.username ? String(s.game.username) : null;
          m.ownerUuid = ownerUuidFor263(m.owner);
          this.sendCatMeta(m);
          s.send({ name: 'entity_status', entityId: m.id, entityStatus: 7 });
        }
        return true;
      }
      return false;
    }
    if (!held) { m.sitting = !m.sitting; this.sendCatMeta(m); return true; }
    if (isFish(held)) {
      if (m.health < 10) {
        m.health = Math.min(10, m.health + 4); takeOne();
        sendMobMeta263(s, m, { force: true });
        return true;
      }
      return this.breedFeed(m, held);
    }
    return false;
  }
  tameOcelot(m) {
    // 1.8: tamed strays keep 10 HP, stand, gain a random cat skin, hearts
    m.persisted = true; m.owner = this.s.game && this.s.game.username ? String(this.s.game.username) : (m.owner || null);
    m.ownerUuid = ownerUuidFor263(m.owner);
    m.tame = true; m.sitting = false;
    m.catType = this.rnd.nextInt(3);
    this.sendOcelotMeta(m);
    this.s.send({ name: 'entity_status', entityId: m.id, entityStatus: 7 });
  }
  ocelotInteract(m, held) {
    const s = this.s, creative = s.isCreative();
    const takeOne = () => {
      if (creative || !held) return;
      const inv = s.sinv.main[s.game.heldSlot];
      if (inv && inv.count > 0) { inv.count--; if (inv.count <= 0) s.sinv.main[s.game.heldSlot] = null; s.syncInventory(); }
    };
    if (!m.tame) {
      // raw fish (349): 1/3 tame per fish (vanilla)
      if (held && held.id === 349) {
        takeOne();
        if (this.rnd.nextInt(3) === 0) this.tameOcelot(m);
        return true;
      }
      return false; // wild strays ignore clicks otherwise
    }
    // tamed: empty hand sits/stands, fish heals when hurt, fish woos
    // when healthy (breeding)
    if (!held) { m.sitting = !m.sitting; this.sendOcelotMeta(m); return true; }
    if (held && held.id === 349) {
      if (m.health < 10) {
        m.health = Math.min(10, m.health + 4); takeOne();
        sendMobMeta263(s, m, { force: true });
        return true;
      }
      return this.breedFeed(m, held);
    }
    return false;
  }
  sheepInteract(m, held) {
    // 1.8 shearing: shears on an unsheared sheep drop 1-3 wool of the
    // fleece color and set the sheared bit (client reads meta 16);
    // wool regrows when the sheep grazes (produce tick below)
    const s = this.s;
    if (!held || held.id !== 359 || m.sheared) return false;
    const n = 1 + this.rnd.nextInt(3);
    for (let k = 0; k < n; k++) s.spawnDrop(m.x, m.y + 1, m.z, { id: 35, count: 1, damage: m.fleece || 0, nbt: null });
    m.sheared = true; m.grazeT = 200 + this.rnd.nextInt(600);
    sendMobMeta263(s, m, { force: true });
    this._mobSnd263(m, 'shear', { pitch: 1, jitter: 0 });
    if (!s.isCreative()) {
      held.damage = (held.damage || 0) + 1;
      if (held.damage >= (s.maxDura.get(359) || 238)) s.sinv.main[s.game.heldSlot] = null;
      s.syncInventory();
    }
    return true;
  }
  spawnMooshroom(x, y, z) {
    // 1.8 mooshroom: 10 HP red cow; lightning flips the coat server-side
    // (no client meta exists for brown, so shear drops verify the swap)
    const m = this.spawn(96, x, y, z);
    m.shroom = 'red';
    return m;
  }
  mooshInteract(m, held) {
    const s = this.s, creative = s.isCreative(), slot = s.game.heldSlot;
    if (!held) return false;
    const takeOne = () => {
      if (creative) return;
      const inv = s.sinv.main[slot];
      if (inv && inv.count > 0) { inv.count--; if (inv.count <= 0) s.sinv.main[slot] = null; s.syncInventory(); }
    };
    const give = (id) => {
      // single items transmute (cauldron-bucket idiom); a stack consumes
      // one into the inventory (overflow drops at the feet, vanilla)
      const inv = s.sinv.main[slot];
      if (!creative && inv && inv.count === 1) { inv.id = id; inv.damage = 0; s.syncInventory(); }
      else { if (!creative) takeOne(); s.addToPlayer({ id, count: 1, damage: 0, nbt: null }); s.syncInventory(); }
    };
    // bucket (325) milks cows + mooshrooms (vanilla)
    if (held.id === 325) { give(335); return true; }
    if (m.type !== 96) return false;
    // bowl (281) milks stew from mooshrooms (vanilla)
    if (held.id === 281) { give(282); return true; }
    // shears (359) revert to cow + drop 5 coat mushrooms (vanilla)
    if (held.id === 359) {
      const mid = m.shroom === 'brown' ? 39 : 40;
      for (let k = 0; k < 5; k++) s.spawnDrop(m.x, m.y + 0.8, m.z, { id: mid, count: 1, damage: 0, nbt: null });
      this._mobSnd263(m, 'shear', { pitch: 1, jitter: 0 });
      if (!creative) {
        held.damage = (held.damage || 0) + 1;
        if (held.damage >= (s.maxDura.get(359) || 238)) s.sinv.main[slot] = null;
        s.syncInventory();
      }
      this.remove(m.id);
      this.spawn(92, m.x, m.y, m.z);
      return true;
    }
    return false;
  }
  nearestTameCat(x, z, r) {
    let best = null, bd = r * r;
    for (const o of this.list.values()) {
      if (o.type !== 98 || !o.tame || (o.health || 0) <= 0) continue;
      const dx = o.x - x, dz = o.z - z, d2 = dx * dx + dz * dz;
      if (d2 < bd) { bd = d2; best = o; }
    }
    return best;
  }
  ocelotTick(m, dist) {
    const s = this.s;
    // sitting cats hold position (vanilla) — pin the wander state too
    if (m.sitting) { m.wx = 0; m.wz = 0; m.vx = 0; m.vz = 0; m.wanderT = 10; }
    if (!m.tame) {
      // shy strays bolt from nearby players (vanilla 10 blocks;
      // sneaking softens the scare to 4)
      if (dist < (s.sneaking ? 4 : 10) && Math.abs(s.pos.y - m.y) < 4) {
        const ax = m.x - s.pos.x, az = m.z - s.pos.z, ad = Math.hypot(ax, az) || 1;
        m.wx = ax / ad * 2; m.wz = az / ad * 2; m.wanderT = 10;
        m.panic = Math.max(m.panic || 0, 10);
        return;
      }
      // hunt chickens + rabbits within 10 (vanilla 3 dmg)
      let best = null, bd = 10;
      for (const o of this.list.values()) {
        if ((o.type !== 93 && o.type !== 101) || (o.health || 0) <= 0) continue;
        const d = Math.hypot(o.x - m.x, o.z - m.z);
        if (d < bd) { bd = d; best = o; }
      }
      if (best) {
        const hx = best.x - m.x, hz = best.z - m.z, hd = Math.hypot(hx, hz) || 1;
        m.yaw = Math.atan2(-hx, hz) * 180 / Math.PI;
        if (hd < 1.9) {
          m.atkCd = (m.atkCd || 0) - 1;
          if (m.atkCd <= 0) { m.atkCd = 20; this._mobSnd263(m, 'attack', { jitter: 0.2 }); this.hurt(best.id, 3, m.x, m.z); }
        } else { m.wx = hx / hd * 2; m.wz = hz / hd * 2; m.wanderT = 10; }
      }
      return; // strays wander below
    }
    if (m.sitting) return;
    // tamed cats follow the owner + teleport home when lost (wolf idiom)
    if (m.target && !this.list.get(m.target)) m.target = 0;
    if (dist > 3) {
      const dx = s.pos.x - m.x, dz = s.pos.z - m.z, d = Math.hypot(dx, dz) || 1;
      if (dist > 24) {
        m.x = s.pos.x + 1; m.z = s.pos.z + 1; m.y = s.pos.y; m.vx = m.vy = m.vz = 0;
        s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: m.onGround });
      } else { m.wx = dx / d; m.wz = dz / d; m.wanderT = 10; }
    }
  }

  golemTick(m) {
    // village guard (vanilla): nearest hostile within 16 becomes the
    // target; retaliation vs players is a later rung (hurt() lacks
    // attacker attribution)
    let best = 0, bd = 16;
    for (const o of this.list.values()) {
      if (!HOSTILE.has(o.type)) continue;
      const d = Math.hypot(o.x - m.x, o.z - m.z);
      if (d < bd) { bd = d; best = o.id; }
    }
    m.target = best;
  }

  throwWitch(m, dist) {
    // vanilla ranged attack: slowness at 8+ blocks, harming up close
    // (splash ids = drinkable | 16384: slowness 8202, harming 8204)
    const s = this.s;
    const dmg = dist >= 8 ? 24586 : 24588;
    const dx = s.pos.x - m.x, dy = (s.pos.y + 0.9) - (m.y + 1.5), dz = s.pos.z - m.z;
    const d = Math.hypot(dx, dy, dz) || 1, sp = 1.2;
    const id = s.nextEid++;
    s.potions.set(id, { x: m.x, y: m.y + 1.5, z: m.z, vx: dx / d * sp, vy: dy / d * sp + 0.25, vz: dz / d * sp, age: 0, dmg });
    s.send({ name: 'spawn_entity', entityId: id, type: 73, x: m.x, y: m.y + 1.5, z: m.z, pitch: 0, yaw: 0, objectData: dmg, velocity: { x: 0, y: 0, z: 0 } });
    this._mobSnd263(m, 'throw', { volume: 0.7, pitch: 1, jitter: 0.1 });
  }

  witchTick(m, dist) {
    // vanilla defense: aggressive robe (meta 21) while engaged, splash
    // throws on cooldown, drinks healing when hurt (no potion item —
    // mobs carry bare HP; the drink sound + heal is the visible seam)
    const s = this.s;
    const foe = dist < 16 && s.health > 0 && !s.noHarm();
    const ag = foe ? 1 : 0;
    if (ag !== (m.wag || 0)) { m.wag = ag; sendMobMeta263(s, m, { force: true }); }
    if (!foe) return;
    if ((m.throwCd || 0) > 0) m.throwCd--;
    else { this.throwWitch(m, dist); m.throwCd = 60 + this.rnd.nextInt(40); }
    if (m.health < 26) {
      if ((m.drinkCd || 0) <= 0) {
        m.drinkCd = 150; m.health = Math.min(26, m.health + 6);
        this._mobSnd263(m, 'drink', { volume: 0.6, pitch: 0.9, jitter: 0 });
      } else m.drinkCd--;
    } else m.drinkCd = 0;
  }
  newMobTick(m, dist) {
    // Dispatch to the per-mob 26.3 goal handler (ai-passive263.js,
    // ai-nature263.js, ai-hostile263.js, ai-special263.js via ai263.js).
    // Handlers get the live ctx; true means the handler already moved +
    // synced the mob (or removed it), so the generic tick step is skipped.
    const h = mobAI263(m.type);
    if (!h || typeof h.tick !== 'function') return false;
    const s = this.s;
    const dx = s.pos.x - m.x, dz = s.pos.z - m.z;
    const ctx = {
      dist, dx, dz,
      foe: s.health > 0 && !s.noHarm() && dist < 16,
      night: this.isNight(), px: s.pos.x, py: s.pos.y, pz: s.pos.z,
    };
    return h.tick(this, m, ctx) === true;
  }

  guardianTick(m, dist) {
    // vanilla laser (EntityGuardian.AIGuardianAttack, two mirrors agree):
    // tickCounter starts at -10 on acquire (10 silent ticks), beam target
    // (meta 17) appears at 0, fires at func_175464_ck = 80 normal / 60
    // elder, then re-acquires (windup restarts). Non-elders cancel inside
    // 3 blocks (continueExecuting needs distSq > 9; spikes cover close
    // range). Damage = magic f (1 +2 hard +2 elder, armor-bypass) +
    // attackDamage attribute (6 normal / 8 elder, armor applies).
    const s = this.s;
    const inRange = dist < 16 && s.health > 0 && !s.noHarm();
    const foe = inRange && (m.elder || dist > 3);
    const ck = m.elder ? 60 : 80;
    if (!foe) m.beamCd = -10;
    else m.beamCd = (m.beamCd ?? -10) + 1;
    const tgt = (foe && m.beamCd >= 0) ? 1 : 0;
    if (tgt !== (m.beamT ?? -1)) { m.beamT = tgt; sendMobMeta263(s, m); }
    // elder aura (vanilla): 50m even outside beam range, mining fatigue
    // III for 5 min, reapplied ~1/min with curse sound + HUD ghost
    // (client game_state 10); dim-0 only
    if (m.elder && dist < 50 && s.dim === 0 && s.health > 0 && !s.noHarm() && (m.auraCd || 0) <= s.tickN) {
      m.auraCd = s.tickN + 1200;
      s.addFx(4, 6000, 2);
      s.send({ name: 'game_state_change', reason: 10, value: 0 });
    }
    if (!foe) return;
    if (m.beamCd >= ck) {
      m.beamCd = -10;
      let f = 1;
      if (s.difficulty === 3) f += 2;
      if (m.elder) f += 2;
      s.hurtCd = 0; // beams punch through i-frames (both halves land)
      s.damage(f, 'magic', m.id); // vanilla causeIndirectMagicDamage (armor-bypass)
      s.hurtCd = 0;
      this._mobSnd263(m, 'attack', { jitter: 0.2 });
      s.damage(m.elder ? 8 : 6, 'mob', m.id); // vanilla attackDamage attribute
    }
  }

  batTick(m, dist) {
    // erratic flight (vanilla-ish): flap between nearby air waypoints;
    // flown here (not in the ground seek/wander below), returns true
    const s = this.s;
    if (!m.wp || Math.hypot(m.wp.x - m.x, m.wp.y - m.y, m.wp.z - m.z) < 1 || (m.wpT = (m.wpT || 0) - 1) <= 0) {
      m.wp = { x: m.x + (this.rnd.nextFloat() - 0.5) * 10, y: m.y + (this.rnd.nextFloat() - 0.5) * 4, z: m.z + (this.rnd.nextFloat() - 0.5) * 10 };
      m.wpT = 60 + this.rnd.nextInt(60);
    }
    const dx = m.wp.x - m.x, dy = m.wp.y - m.y, dz = m.wp.z - m.z;
    const d = Math.hypot(dx, dy, dz) || 1, sp = 0.3;
    m.vx = dx / d * sp; m.vz = dz / d * sp;
    m.vy = Math.max(-0.2, Math.min(0.2, dy / d * sp));
    m.yaw = Math.atan2(-dx, dz) * 180 / Math.PI;
    this.moveMob(m);
    if (!this.list.has(m.id)) return true; // removed (void)
    if ((s.tickN + m.id) % 4 === 0) s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: m.onGround });
    return true;
  }

  snowTick(m, dist) {
    // snow trail + snowball pelts (vanilla; blaze takes 3 via snowHit)
    const s = this.s;
    if ((s.tickN + m.id) % 10 === 0) {
      const bx = Math.floor(m.x), by = Math.floor(m.y), bz = Math.floor(m.z);
      if ((s.getBlock(bx, by, bz) >> 4) === 0) {
        const below = s.getBlock(bx, by - 1, bz) >> 4;
        const bd = s.blockDef(below);
        if (below !== 0 && bd && bd.boundingBox === 'block') s.setBlock(bx, by, bz, (78 << 4) | 0, { noGravity: true });
      }
    }
    let best = 0, bd = 10;
    for (const o of this.list.values()) {
      if (!HOSTILE.has(o.type)) continue;
      const d = Math.hypot(o.x - m.x, o.z - m.z);
      if (d < bd) { bd = d; best = o.id; }
    }
    if (best && (m.snowCd || 0) <= 0) {
      m.snowCd = 30;
      const t = this.list.get(best);
      const dx = t.x - m.x, dy = (t.y + 0.5) - (m.y + 1.5), dz = t.z - m.z;
      const d = Math.hypot(dx, dy, dz) || 1, sp = 1.5;
      const id = s.nextEid++;
      s.snows.set(id, { x: m.x, y: m.y + 1.5, z: m.z, vx: dx / d * sp, vy: dy / d * sp + 0.15, vz: dz / d * sp, age: 0, kind: 'snow' });
      s.send({ name: 'spawn_entity', entityId: id, type: 61, x: m.x, y: m.y + 1.5, z: m.z, pitch: 0, yaw: 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 } });
      this._mobSnd263(m, 'shoot', { volume: 0.7, pitch: 1, jitter: 0.1 });
    } else if ((m.snowCd || 0) > 0) m.snowCd--;
  }

  sendHorseMeta(m) {
    this.sendMeta263(m, { force: true });
  }

  refreshHorseGear(m) {
    // saddle slot 0 (329) + armor slot 1 (417/418/419, horses only —
    // vanilla bars armor on donkeys/mules) -> flags + armor meta
    const s0 = m.slots && m.slots[0], s1 = m.slots && m.slots[1];
    const sad = !!(s0 && s0.id === 329);
    // vanilla getHorseArmorIndex: iron 1, gold 2, diamond 3
    const arm = (m.horseType || 0) === 0 && s1 ? ({ 418: 1, 417: 2, 419: 3 }[s1.id] || 0) : 0;
    if (sad !== m.saddled || arm !== m.armor) {
      m.saddled = sad; m.armor = arm;
      this.sendHorseMeta(m);
    }
  }

  isUndeadHorse(m) {
    // vanilla EntityHorse types 3 (zombie) / 4 (skeleton): exist in 1.8.9
    // (summon/egg NBT only — no natural spawns, no traps; traps are 1.9+).
    // Untamed undead refuse all interaction; tamed ones feed/ride, never breed.
    return m && m.type === 100 && ((m.horseType || 0) === 3 || (m.horseType || 0) === 4);
  }
  horseInteract(m, held) {
    // horse feeds (vanilla EntityHorse.interact): wheat/sugar/hay/apple/
    // golden carrot/golden apple per MCP table (see below). Chest (54) on a tamed adult
    // donkey/mule equips 15 pack slots (vanilla, irreversible).
    // False = fall through to mount.
    const s = this.s;
    if (held && held.id === 54 && m.tame && !(m.baby > 0) &&
        ((m.horseType || 0) === 1 || (m.horseType || 0) === 2) && !m.hasChest) {
      if (!s.isCreative()) {
        const inv = s.sinv.main[s.game.heldSlot];
        if (inv && inv.count > 0) { inv.count--; if (inv.count <= 0) s.sinv.main[s.game.heldSlot] = null; s.syncInventory(); }
      }
      m.hasChest = true;
      m.slots = [m.slots[0] || null, null,
        null, null, null, null, null, null, null, null, null, null, null, null, null, null, null];
      this.sendHorseMeta(m);
      return true;
    }
    // vanilla EntityHorse.interact (MCP 1.8.9): wheat 2/20/3, sugar 1/30/3,
    // hay 20/180/-, apple 3/60/3, golden carrot 4/60/5+love, golden apple
    // 10/240/10+love (heal/growth-secs/temper). Heal when hurt, growth
    // (addGrowth = j*20 ticks) for foals, temper when (flag || untamed);
    // any of them consumes one item. Untamed adults CAN be fed
    // (tame-first was our bug); love needs tame + adult + full health.
    const FEED = { 296: { f: 2, j: 20, k: 3 }, 353: { f: 1, j: 30, k: 3 }, 170: { f: 20, j: 180, k: 0 }, 260: { f: 3, j: 60, k: 3 }, 396: { f: 4, j: 60, k: 5, love: true }, 322: { f: 10, j: 240, k: 10, love: true } };
    if (!held || !FEED[held.id]) return false;
    if (!m.tame && this.isUndeadHorse(m)) return false;
    const fd = FEED[held.id];
    // vanilla order: love-flag first (golden foods set it inside the feed
    // branch), then heal, then growth, then temper gated on (flag||untamed)
    let flag = false;
    const maxHp = 20;
    if (fd.love && m.tame && !(m.baby > 0) && (m.horseType || 0) !== 2 && !this.isUndeadHorse(m)) {
      // vanilla setInLove (no love/cool gate in EntityHorse itself; the
      // shared breedMate scan enforces cooldowns, this just woos)
      m.love = 600;
      flag = true;
      try { s.send({ name: 'entity_status', entityId: m.id, entityStatus: 7 }); } catch {}
    }
    if ((m.health || maxHp) < maxHp && fd.f > 0) {
      m.health = Math.min(maxHp, (m.health || 0) + fd.f);
      sendMobMeta263(s, m, { force: true });
      flag = true;
    }
    if ((m.baby || 0) > 0 && fd.j > 0) {
      m.baby = Math.max(0, (m.baby || 0) - fd.j * 20);
      if (m.baby <= 0) { m.baby = 0; this.sendAgeMeta(m); }
      flag = true;
    }
    if (fd.k > 0 && (flag || !m.tame) && fd.k < (m.maxTemper || 100)) {
      m.temper = Math.min(m.maxTemper || 100, (m.temper || 0) + fd.k);
      flag = true;
    }
    if (flag) {
      if (!s.isCreative()) {
        const inv = s.sinv.main[s.game.heldSlot];
        if (inv && inv.count > 0) { inv.count--; if (inv.count <= 0) s.sinv.main[s.game.heldSlot] = null; s.syncInventory(); }
      }
      return true;
    }
    return false;
  }

  tryTameOrMount(m) {
    if (!m.tame && this.isUndeadHorse(m)) return; // untamed undead ignore you (vanilla)
    // vanilla mount attempt: foals can't be ridden (not yet grown);
    // untamed horses gain temper and may tame (hearts, status 7);
    // failures buck the rider off (angry, status 6)
    // (sneak-use on a tamed horse opens its inventory instead — H1b)
    if ((m.baby || 0) > 0) return;
    if (m.tame && this.s.sneaking) { this.s.openHorseInv(m.id); return; }
    if (!m.tame) {
      m.temper += 5;
      if (m.temper > m.maxTemper) {
        m.tame = true; m.buckT = 0;
        this.sendHorseMeta(m);
        this.s.send({ name: 'entity_status', entityId: m.id, entityStatus: 7 });
      } else {
        m.buckT = 30;
        this.sendHorseMeta(m);
      }
    }
    this.s.tryMountHorse(m.id);
  }
  horseTick(m, dist) {
    // buck-off countdown for failed tames; ridden horses are driven
    // from steer input (saddled + tamed only — vanilla)
    if ((m.buckT || 0) > 0) {
      m.buckT--;
      if (m.buckT <= 0 && !m.tame) {
        this.s.send({ name: 'entity_status', entityId: m.id, entityStatus: 6 });
        this.s.dismountHorse();
      }
    }
    if (this.s.ridingHorse === m.id) {
      if (m.tame && m.saddled) {
        const inp = this.s.horseInput || { fwd: 0, side: 0 };
        const a = this.s.pos.yaw * Math.PI / 180;
        const sp = 0.25 * (inp.fwd || 0), st = 0.2 * (inp.side || 0);
        m.vx = -Math.sin(a) * sp + Math.cos(a) * st;
        m.vz = Math.cos(a) * sp + Math.sin(a) * st;
        m.yaw = this.s.pos.yaw;
      } else { m.vx *= 0.8; m.vz *= 0.8; } // unsaddled: no control
      const hx0 = m.x, hz0 = m.z;
      this.moveMob(m);
      if (!this.list.has(m.id)) return true; // removed (void)
      try {
        const hd = Math.hypot(m.x - hx0, m.z - hz0);
        if (hd > 0.0005) this.s.stat('stat.horseOneCm', Math.round(hd * 100));
      } catch {}
      // absolute sync: deltas can't express teleports, and the rider's
      // client predicts locally — teleport keeps them converged
      if ((this.s.tickN + m.id) % 4 === 0) this.s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: m.onGround });
      return true; // ridden: skip AI
    }
    return false;
  }
  pigInteract(m, held) {
    // vanilla EntityPig.interact order: breeding food on a breedable
    // adult feeds (love) instead of mounting; saddle (329) saddles an
    // unsaddled adult; right-clicking a saddled adult mounts. Carrot
    // stick (398) while riding boosts instead of mounting. False =
    // fall through to the breeding block (or nothing).
    const s = this.s;
    if ((m.baby || 0) > 0) return false;
    const foods = LOVE_FOOD[90] || [];
    const pigFood = this.tags263On() ? isBreedFood263('pig', this.heldName263(held)) : (!!held && foods.includes(held.id));
    if (held && pigFood && !(m.love > 0) && !(m.cool > 0)) return false;
    if (s.ridingPig === m.id) {
      if (held && held.id === 398) { s.pigBoost(); return true; }
      return false;
    }
    if (!m.saddled) {
      if (held && held.id === 329) {
        if (!s.isCreative()) {
          const inv = s.sinv.main[s.game.heldSlot];
          if (inv && inv.count > 0) { inv.count--; if (inv.count <= 0) s.sinv.main[s.game.heldSlot] = null; s.syncInventory(); }
        }
        m.saddled = true;
        this.sendPigMeta(m);
        return true;
      }
      return false;
    }
    s.tryMountPig(m.id);
    return true;
  }
  sendPigMeta(m) {
    // 26.3 pig metadata: DATA_SADDLED BOOLEAN + DATA_BOOST_TIME
    this.sendMeta263(m, { force: true });
  }
  pigTick(m, dist) {
    // ridden pigs are player-driven (vanilla): yaw steers, forward
    // moves, carrot-stick boost surges. Unridden pigs use normal AI.
    if (this.s.ridingPig !== m.id) return false;
    if ((m.boostT || 0) > 0) m.boostT--;
    const inp = this.s.pigInput || { fwd: 0, side: 0 };
    const a = this.s.pos.yaw * Math.PI / 180;
    const sp = ((m.boostT || 0) > 0 ? 0.4 : 0.2) * (inp.fwd || 0);
    const st = 0.15 * (inp.side || 0);
    m.vx = -Math.sin(a) * sp + Math.cos(a) * st;
    m.vz = Math.cos(a) * sp + Math.sin(a) * st;
    m.yaw = this.s.pos.yaw;
    const px0 = m.x, pz0 = m.z;
    this.moveMob(m);
    if (!this.list.has(m.id)) return true; // removed (void)
    try {
      const pd = Math.hypot(m.x - px0, m.z - pz0);
      if (pd > 0.0005) this.s.stat('stat.pigOneCm', Math.round(pd * 100));
      // Fly a Pig: 5+ block fall while ridden (vanilla peak-to-landing)
      if (!m.onGround) m.pigPeak = Math.max(m.pigPeak ?? m.y, m.y);
      else if (m.pigPeak !== undefined) {
        if (m.pigPeak - m.y >= 5) this.s.achUnlock('flyPig');
        m.pigPeak = undefined;
      }
    } catch {}
    if ((this.s.tickN + m.id) % 4 === 0) this.s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: m.onGround });
    return true; // ridden: skip AI
  }

  aggrivateEnderman(m) {
    // provoked: scream (meta 18) + near-term teleport (vanilla)
    if (!m.angry) { m.angry = 1; this.sendMeta263(m, { force: true }); }
    m.angry = 1; m.teleCd = 0;
  }
  calmEnderman(m) {
    if (!m.angry && !m.carried) return;
    m.angry = 0;
    this.sendMeta263(m, { force: true });
  }
  enderTeleport(m) {
    // vanilla-style: random ±32 xz landing on dry ground with 2 air above
    for (let k = 0; k < 16; k++) {
      const nx = m.x + (this.rnd.nextFloat() - 0.5) * 64, nz = m.z + (this.rnd.nextFloat() - 0.5) * 64;
      const ny = this.groundY(nx, nz, m.y + 4);
      if (ny < -62 || ny > 317) continue;
      const bx = Math.floor(nx), bz = Math.floor(nz);
      const surf = (this.s.getBlock(bx, Math.floor(ny) - 1, bz) >> 4);
      if (surf === 8 || surf === 9) continue; // never into water
      if ((this.s.getBlock(bx, Math.floor(ny), bz) >> 4) !== 0) continue;
      if ((this.s.getBlock(bx, Math.floor(ny) + 1, bz) >> 4) !== 0) continue;
      m.x = nx; m.y = ny; m.z = nz; m.vx = m.vy = m.vz = 0;
      this.s.send({ name: 'entity_teleport', entityId: m.id, x: nx, y: ny, z: nz, yaw: m.yaw, pitch: 0, onGround: m.onGround });
      this._mobSnd263(m, 'teleport', { x: nx, y: ny, z: nz, pitch: 1, jitter: 0.1 });
      return true;
    }
    return false;
  }
  enderPickup(m) {
    // rare block theft (mobGriefing-gated, vanilla-ish carriable set)
    const SET = [2, 3, 12, 13, 37, 38, 39, 40, 46, 81, 82];
    for (let k = 0; k < 6; k++) {
      const bx = Math.floor(m.x) + this.rnd.nextInt(5) - 2, by = Math.floor(m.y) + this.rnd.nextInt(3) - 1, bz = Math.floor(m.z) + this.rnd.nextInt(5) - 2;
      const id = (this.s.getBlock(bx, by, bz) >> 4);
      if (SET.includes(id)) {
        this.s.setBlock(bx, by, bz, 0, { noGravity: true });
        m.carried = id;
        this.sendMeta263(m, { force: true });
        return true;
      }
    }
    return false;
  }
  endermanTick(m, dist) {
    const s = this.s;
    // stare provocation (vanilla: look ray within threshold, <= 64 blocks;
    // line-of-sight raycast is a later rung)
    if (!m.angry && s.health > 0 && dist < 64) {
      const yawR = s.pos.yaw * Math.PI / 180, pitchR = s.pos.pitch * Math.PI / 180;
      const lx = -Math.sin(yawR) * Math.cos(pitchR), ly = -Math.sin(pitchR), lz = Math.cos(yawR) * Math.cos(pitchR);
      const dx = m.x - s.pos.x, dy = (m.y + 1.5) - (s.pos.y + 1.6), dz = m.z - s.pos.z;
      const d = Math.hypot(dx, dy, dz) || 1;
      if ((lx * dx + ly * dy + lz * dz) / d > 1 - 0.025 / d) this.aggrivateEnderman(m);
    }
    if (m.angry) {
      // water + rain hurt (vanilla) and force a teleport out
      const feet = (s.getBlock(Math.floor(m.x), Math.floor(m.y), Math.floor(m.z)) >> 4);
      if (feet === 8 || feet === 9 || (s.raining && this.skyOpen(m.x, m.y, m.z))) {
        m.health -= 1;
        if (m.health <= 0) { this.kill(m.id); return; }
        this.enderTeleport(m);
      } else if (((m.teleCd ?? 40) - 1) <= 0) {
        m.teleCd = 40 + this.rnd.nextInt(60);
        this.enderTeleport(m);
      } else m.teleCd = (m.teleCd ?? 40) - 1;
      if (!m.carried && s.rules.mobGriefing && this.rnd.nextInt(2000) === 0) this.enderPickup(m);
    }
  }

  blast(x, y, z, R, mul = 1, srcId = null) {
    // Creeper, charged creeper, ghast/blaze fireballs and every other mob
    // explosion go through the one vanilla blast path on the server (rays,
    // blast resistance, exposure damage with armour/Resistance, knockback).
    this.s.explode(x, y, z, R, srcId);
  }

  explode(m) {
    // charged creepers blow power 6 (vanilla), normal power 3
    const charged = m.type === 50 && m.charged;
    this.blast(m.x, m.y, m.z, charged ? 6 : 3, charged ? 2 : 1, m.id);
    this.remove(m.id);
  }

  moveMob(m) {
    // gravity / 26.3 flight and swimming
    const stepX = m.x, stepZ = m.z;
    const footId = (this.s.getBlock(Math.floor(m.x), Math.floor(m.y + 0.3), Math.floor(m.z)) >> 4);
    const wet = AQUATIC.has(m.type) && (footId === 8 || footId === 9 || footId === 279);
    if (FLYING.has(m.type)) {
      const home = m.homeY ?? m.y;
      if (m.onGround) m.vy = 0.12;
      else m.vy *= 0.8;
      if (m.y < home + 1) m.vy += 0.04;
      else if (m.y > home + 3.5) m.vy -= 0.04;
    } else if (wet) {
      m.vy = Math.max(-0.08, Math.min(0.08, m.vy * 0.6 + 0.03));
    } else {
      m.vy = Math.max(-3, m.vy - 0.08);
    }
    // B4d3: bubble columns drag mobs (BlockBubbleColumn; meta bit = down)
    {
      const cell = this.s.getBlock(Math.floor(m.x), Math.floor(m.y + 0.3), Math.floor(m.z));
      if ((cell >> 4) === 279) {
        if (cell & 1) m.vy = Math.max(-0.9, m.vy - 0.04);
        else m.vy = Math.min(1.8, m.vy + 0.7);
      }
    }
    // integrate with axis-separated collision (feet box 0.6 wide, height 1.7;
    // 26.3 mobs use their real height)
    const w = 0.3, h = m.type === 59 ? 0.5 : (m.type === 52 || m.type === 93) ? 1.0
      : (dims263(m.type) ? Math.max(0.3, dims263(m.type)[1] - 0.3) : 1.7);
    const grounded = m.onGround; // last tick's landing (reset below)
    m.onGround = false;
    const tryMove = (nx, ny, nz) => {
      // check corners
      for (const cx of [Math.floor(nx - w), Math.floor(nx + w)]) {
        for (const cy of [Math.floor(ny), Math.floor(ny + h - 0.2)]) {
          for (const cz of [Math.floor(nz - w), Math.floor(nz + w)]) {
            if (this.solidAt(cx + 0.5, cy + 0.5, cz + 0.5)) return false;
          }
        }
      }
      m.x = nx; m.y = ny; m.z = nz;
      return true;
    };
    m.onGround = false;
    // spiders crawl up walls instead of hopping (vanilla Spider.single)
    const climb = m.type === 52 || m.type === 59;
    let blocked = false;
    if (!tryMove(m.x + m.vx, m.y, m.z)) {
      // blocked horizontally: hop 1 block if grounded (vanilla jump needs
      // ground; ungated vy would elevator up any wall while pressed to it)
      blocked = true;
      if (climb) m.vy = Math.max(m.vy, 0.25);
      else {
        if (grounded && m.type !== 94 && !this.solidAt(m.x, m.y + 1.6, m.z)) {
          m.vy = 0.42;
        }
        m.vx = 0; m.vz = 0;
      }
    }
    // NOTE: upstream axis separation dropped the Z pass (mobs only ever
    // moved in X). Restored: vanilla integrates each axis separately.
    if (!tryMove(m.x, m.y, m.z + m.vz)) {
      blocked = true;
      if (climb) m.vy = Math.max(m.vy, 0.25);
      else {
        if (grounded && m.type !== 94 && !this.solidAt(m.x, m.y + 1.6, m.z)) {
          m.vy = 0.42;
        }
        m.vx = 0; m.vz = 0;
      }
    }
    m.climbing = blocked && climb;
    if (!tryMove(m.x, m.y + m.vy, m.z)) {
      if (m.vy < 0) { m.onGround = true; }
      m.vy = 0;
    }
    m.vx *= 0.8; m.vz *= 0.8;
    if (m.onGround) this._mobStep263(m, stepX, stepZ);
    if (m.y < -64) { this.remove(m.id); return; }
  }

  dragonTick(m, distToPlayer) {
    // vanilla-1.8-flavored ender dragon: circles the island, swoops the
    // player, smashes through soft blocks, regenerates near crystals
    const s = this.s;
    m.wpT = (m.wpT || 0) - 1;
    if (!m.wp || m.wpT <= 0) {
      if (s.health > 0 && !s.noHarm() && Math.random() < 0.3) {
        m.wp = { x: s.pos.x, y: s.pos.y + 1, z: s.pos.z }; // swoop!
        m.wpT = 200; m.swoop = true;
      } else {
        const a = Math.random() * Math.PI * 2;
        m.wp = { x: Math.cos(a) * 28, y: 72 + Math.random() * 14, z: Math.sin(a) * 28 };
        m.wpT = 300; m.swoop = false;
      }
    }
    const dx = m.wp.x - m.x, dy = m.wp.y - m.y, dz = m.wp.z - m.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    const sp = m.swoop ? 0.9 : 0.55;
    m.vx += ((dx / d) * sp - m.vx) * 0.08;
    m.vy += ((dy / d) * sp - m.vy) * 0.08;
    m.vz += ((dz / d) * sp - m.vz) * 0.08;
    const ox = m.x, oy = m.y, oz = m.z, oyaw = m.yaw;
    m.x += m.vx; m.y += m.vy; m.z += m.vz;
    if (Math.hypot(m.x, m.z) > 150) { m.x *= 0.9; m.z *= 0.9; } // leash
    m.yaw = Math.atan2(-m.vx, m.vz) * 180 / Math.PI;
    // smash soft blocks in the flight path (no drops, vanilla)
    for (let bx = -1; bx <= 1; bx++) for (let by = -1; by <= 2; by++) for (let bz = -1; bz <= 1; bz++) {
      const x = Math.floor(m.x) + bx, y = Math.floor(m.y) + by, z = Math.floor(m.z) + bz;
      const bid = (s.getBlock(x, y, z) >> 4);
      if (bid && bid !== 7 && bid !== 49 && bid !== 121 && bid !== 90 && bid !== 119 && bid !== 120)
        s.setBlock(x, y, z, 0, { noGravity: true });
    }
    // swoop contact (vanilla hits hard)
    if (distToPlayer < 4 && s.health > 0 && !s.noHarm() && (m.atkCd-- <= 0)) {
      m.atkCd = 20;
      const mul = s.difficulty === 0 ? 0 : s.difficulty === 1 ? 0.5 : s.difficulty === 3 ? 1.5 : 1;
      this._mobSnd263(m, 'attack', { jitter: 0.2 });
      s.damage(10 * mul, 'mob', m.id);
    }
    // crystals heal 1/s within 32 (vanilla beam)
    if (s.crystals && (s.tickN % 20) === 0) {
      for (const c of s.crystals) {
        if (!c.alive) continue;
        if (Math.hypot(c.x - m.x, (c.y - 1) - m.y, c.z - m.z) < 32) {
          if (m.health < 200) { m.health = Math.min(200, m.health + 1); }
          break;
        }
      }
    }
    // network sync (same cadence as ground mobs)
    if ((s.tickN + m.id) % 4 === 0) {
      const ddx = (m.x - ox) * 32, ddy = (m.y - oy) * 32, ddz = (m.z - oz) * 32;
      if (Math.abs(m.x - ox) > 4 || Math.abs(m.y - oy) > 4 || Math.abs(m.z - oz) > 4)
        s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: false });
      else if (ddx || ddy || ddz)
        s.send({ name: 'rel_entity_move', entityId: m.id, dX: Math.max(-4, Math.min(3.9, ddx)) / 32, dY: Math.max(-4, Math.min(3.9, ddy)) / 32, dZ: Math.max(-4, Math.min(3.9, ddz)) / 32, onGround: false });
      if (Math.abs(m.yaw - oyaw) > 2) s.send({ name: 'entity_look', entityId: m.id, yaw: m.yaw, pitch: 0, onGround: false });
    }
  }

  fireAt(m, objType, power, skull) {
    // ghast (63, r3) / blaze (64, r2) fireball toward the player's chest;
    // wither skulls (66, r1 + wither II) reuse the same flight map
    const s = this.s;
    const dx = s.pos.x - m.x, dy = (s.pos.y + 1.2) - (m.y + 1.5), dz = s.pos.z - m.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    const sp = skull ? 1.2 : 1.0;
    const id = s.nextEid++;
    this.fireballs.set(id, { x: m.x, y: m.y + 1.5, z: m.z, vx: dx / d * sp, vy: dy / d * sp, vz: dz / d * sp, age: 0, power, skull: !!skull, src: m.id });
    s.send({ name: 'spawn_entity', entityId: id, type: objType, x: m.x, y: m.y + 1.5, z: m.z, pitch: 0, yaw: 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 } });
    this._mobSnd263(m, 'shoot', { event: objType === 66 ? 'entity.wither.shoot' : objType === 63 ? 'entity.ghast.shoot' : 'entity.blaze.shoot', pitch: 1, jitter: 0.1 });
  }

  fireballsTick() {
    const s = this.s;
    for (const [id, f] of [...this.fireballs]) {
      f.age++;
      f.x += f.vx; f.y += f.vy; f.z += f.vz;
      const hitP = s.health > 0 && Math.hypot(f.x - s.pos.x, (f.y - 0.5) - (s.pos.y + 0.9), f.z - s.pos.z) < 1.2;
      const hitB = this.solidAt(f.x, f.y, f.z);
      // deflected charges kill ghasts (vanilla Return to Sender)
      let hitG = null;
      if (f.deflected) {
        for (const o of this.list.values()) {
          if (o.type === 56 && (o.health || 0) > 0 && Math.hypot(f.x - o.x, (f.y - 0.5) - (o.y + 1), f.z - o.z) < 2) { hitG = o; break; }
        }
      }
      if (hitP || hitB || hitG || f.age > 200 || f.y < -64) {
        this.fireballs.delete(id);
        s.send({ name: 'entity_destroy', entityIds: [id] });
        if (hitG) { try { s.achUnlock('ghast'); } catch {} this.hurt(hitG.id, 1000, f.x, f.z, 1, 0, 1); continue; }
        if (hitP || hitB) this.blast(f.x, f.y, f.z, f.power, 1, f.src);
        if (hitP && f.skull && s.health > 0 && !s.noHarm()) s.addFx(20, 100, 1); // wither II 5s
        continue;
      }
      if ((s.tickN + id) % 2 === 0) {
        s.send({ name: 'entity_teleport', entityId: id, x: f.x, y: f.y, z: f.z, yaw: 0, pitch: 0, onGround: false });
      }
    }
  }

  ghastTick(m, dist) {
    // vanilla-flavored ghast: drifts on waypoints near the player, faces it,
    // lobs an explosive charge every ~3s within 48 blocks
    const s = this.s;
    m.wpT = (m.wpT || 0) - 1;
    const dw = m.wp ? Math.hypot(m.wp.x - m.x, m.wp.y - m.y, m.wp.z - m.z) : 99;
    if (!m.wp || m.wpT <= 0 || dw < 2) {
      const a = Math.random() * Math.PI * 2, r = 8 + Math.random() * 12;
      m.wp = { x: s.pos.x + Math.cos(a) * r, y: Math.max(60, s.pos.y + (Math.random() * 10 - 3)), z: s.pos.z + Math.sin(a) * r };
      m.wpT = 120;
    }
    const dx = m.wp.x - m.x, dy = m.wp.y - m.y, dz = m.wp.z - m.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    const sp = 0.35;
    m.vx += ((dx / d) * sp - m.vx) * 0.06;
    m.vy += ((dy / d) * sp - m.vy) * 0.06;
    m.vz += ((dz / d) * sp - m.vz) * 0.06;
    const nx = m.x + m.vx, ny = m.y + m.vy, nz = m.z + m.vz;
    if (this.solidAt(nx, ny, nz)) { m.wpT = 0; m.vx = m.vy = m.vz = 0; } // bumped rock: repick
    else { m.x = nx; m.y = ny; m.z = nz; }
    m.yaw = Math.atan2(-(s.pos.x - m.x), s.pos.z - m.z) * 180 / Math.PI;
    if ((m.atkCd || 0) > 0) m.atkCd--;
    else if (dist < 48 && dist > 4 && s.health > 0 && !s.noHarm()) { m.atkCd = 60; this.fireAt(m, 63, 3); }
    if ((s.tickN + m.id) % 4 === 0) {
      s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: false });
    }
  }

  blazeTick(m, dist, hostileNow) {
    // vanilla-flavored blaze: hovers ~1 above ground, strafes the player,
    // fires 3-shot bursts within 18 blocks
    const s = this.s;
    if (hostileNow && dist < 16 && dist > 2) {
      m.vx += ((s.pos.x - m.x) / (dist || 1)) * 0.2 * 0.3;
      m.vz += ((s.pos.z - m.z) / (dist || 1)) * 0.2 * 0.3;
      m.yaw = Math.atan2(-(s.pos.x - m.x), s.pos.z - m.z) * 180 / Math.PI;
    }
    const gy = this.groundY(m.x, m.z, m.y + 2);
    if (m.y < gy + 1 && m.vy < 0.3) m.vy = Math.min(0.4, m.vy + 0.12); // hover lift
    else if (m.y > gy + 3) m.vy -= 0.05; // settle back down
    if ((m.burst || 0) > 0) {
      if (--m.burstT <= 0) { m.burstT = 10; m.burst--; this.fireAt(m, 64, 2); }
    } else if ((m.atkCd || 0) > 0) m.atkCd--;
    else if (hostileNow && dist < 18 && dist > 2 && s.health > 0 && !s.noHarm()) {
      m.atkCd = 60; m.burst = 3; m.burstT = 0;
    }
  }

  witherTick(m, dist) {
    // vanilla-flavored wither: spawn-armor growth (invulnerable, then a
    // power-7 birth explosion), hovering waypoint flight, skull volleys,
    // contact damage, block grief, 1 HP/s regen, boss-bar HP sync
    const s = this.s;
    if ((m.armorT || 0) > 0) {
      m.armorT--;
      sendMobMeta263(s, m);
      if (m.armorT <= 0) {
        if (s.rules.mobGriefing) this.blast(m.x, m.y, m.z, 7);
        else {
          s.send({ name: 'explosion', x: m.x, y: m.y, z: m.z, radius: 7, records: [], motionX: 0, motionY: 0, motionZ: 0 });
          // the client's explosion handler plays random.explode at volume 4 with the
          // native pitch; a second named send made every mob explosion play twice.
        }
        this._mobSnd263(m, 'spawn', { event: 'entity.wither.spawn', pitch: 1, jitter: 0 });
      }
      if ((s.tickN + m.id) % 4 === 0)
        s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: false });
      return;
    }
    if ((s.tickN % 20) === 0 && m.health < 300) m.health = Math.min(300, m.health + 1); // regen
    m.wpT = (m.wpT || 0) - 1;
    const dw = m.wp ? Math.hypot(m.wp.x - m.x, m.wp.y - m.y, m.wp.z - m.z) : 99;
    if (!m.wp || m.wpT <= 0 || dw < 3) {
      const a = Math.random() * Math.PI * 2, r = 6 + Math.random() * 10;
      m.wp = { x: s.pos.x + Math.cos(a) * r, y: s.pos.y + 4 + Math.random() * 4, z: s.pos.z + Math.sin(a) * r };
      m.wpT = 100;
    }
    const dx = m.wp.x - m.x, dy = m.wp.y - m.y, dz = m.wp.z - m.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    const sp = 0.5;
    m.vx += ((dx / d) * sp - m.vx) * 0.08;
    m.vy += ((dy / d) * sp - m.vy) * 0.08;
    m.vz += ((dz / d) * sp - m.vz) * 0.08;
    const nx = m.x + m.vx, ny = m.y + m.vy, nz = m.z + m.vz;
    if (this.solidAt(nx, ny, nz)) { m.wpT = 0; m.vx = m.vy = m.vz = 0; } // bumped rock: repick
    else { m.x = nx; m.y = ny; m.z = nz; }
    m.yaw = Math.atan2(-(s.pos.x - m.x), s.pos.z - m.z) * 180 / Math.PI;
    // contact grief (mobGriefing-gated, no drops; bedrock/portal/command/spawner immune)
    if (s.rules.mobGriefing) {
      for (let bx = -1; bx <= 1; bx++) for (let by = -1; by <= 2; by++) for (let bz = -1; bz <= 1; bz++) {
        const x = Math.floor(m.x) + bx, y = Math.floor(m.y) + by, z = Math.floor(m.z) + bz;
        const bid = (s.getBlock(x, y, z) >> 4);
        if (bid && bid !== 7 && bid !== 90 && bid !== 119 && bid !== 120 && bid !== 137 && bid !== 52)
          s.setBlock(x, y, z, 0, { noGravity: true });
      }
    }
    // contact damage (vanilla hits hard)
    if (dist < 3 && s.health > 0 && !s.noHarm() && ((m.atkCd2 || 0) <= 0)) {
      m.atkCd2 = 20;
      const mul = s.difficulty === 0 ? 0 : s.difficulty === 1 ? 0.5 : s.difficulty === 3 ? 1.5 : 1;
      s.damage(8 * mul, 'mob', m.id);
    } else if ((m.atkCd2 || 0) > 0) m.atkCd2--;
    // skull volley within 48 blocks
    if ((m.atkCd || 0) > 0) m.atkCd--;
    else if (dist < 48 && dist > 2 && s.health > 0 && !s.noHarm()) { m.atkCd = 40; this.fireAt(m, 66, 1, true); }
    if ((s.tickN + m.id) % 4 === 0) {
      s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: false });
    }
  }

  // Server counterpart of the client's applyEntityCollision pass. Before this, mobs moved
  // with no separation at all, so a herd stacked on one spot and a player could stand inside
  // a mob. The impulse only adds to the velocity the next move uses (max 0.05 per tick); the
  // existing per-type horizontal cap in tick() still bounds the total.
  separateMobs(px, pz) {
    const s = this.s;
    const bodies = [];
    for (const m of this.list.values()) {
      if (!(m.health > 0) || m.noClip || m.riding >= 0 || m.rider) continue;
      bodies.push(m);
    }
    // the player pushes nearby mobs away (vanilla server moves the mob, not the guest)
    if (s.health > 0 && !s.sleeping && !s.riding && s.gameMode !== 3) {
      const pl = { x: px, y: s.pos.y, z: pz, width: 0.6, height: 1.8 };
      for (const m of bodies) {
        if (Math.abs(m.x - px) > 2 || Math.abs(m.z - pz) > 2) continue;
        if (!mobBoxesTouch(pl, m)) continue;
        const imp = mobCollisionImpulse(px, pz, m.x, m.z);
        if (imp) { m.vx += imp.bx; m.vz += imp.bz; }
      }
    }
    // mob vs mob (the pair is symmetric, so both bodies move apart)
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j];
        if (Math.abs(a.x - b.x) > 2 || Math.abs(a.z - b.z) > 2 || Math.abs(a.y - b.y) > 2) continue;
        if (!mobBoxesTouch(a, b)) continue;
        const imp = mobCollisionImpulse(a.x, a.z, b.x, b.z, a.pushReduction || 0);
        if (!imp) continue;
        a.vx += imp.ax; a.vz += imp.az;
        b.vx += imp.bx; b.vz += imp.bz;
      }
    }
  }

  shoot(m) {
    const s = this.s;
    const ey = m.y + 1.5;
    const dx = s.pos.x - m.x, dy = (s.pos.y + 1.2) - ey, dz = s.pos.z - m.z;
    const dist = Math.hypot(dx, dy, dz);
    // vanilla AbstractSkeleton/EntitySkeleton: launch speed 1.6, uncertainty
    // 14 - 4*difficulty, aim raised 0.2 blocks per block of range, no crit.
    // 26.3 ranged mobs: bogged/parched arrows 2, pillager/illusioner bolts 4.
    const baseDamage = NEW_RANGED.has(m.type)
      ? ((m.type === 125 || m.type === 143) ? 2 : 4)
      : skeletonArrowDamage(s.difficulty, () => this.rnd.nextFloat());
    s.fireArrow({
      x: m.x, y: ey, z: m.z,
      dx, dy: dy + dist * 0.2, dz,
      speed: SKELETON_SPEED,
      inaccuracy: skeletonUncertainty(s.difficulty),
      baseDamage,
      fromPlayer: false, owner: m.id,
      slow: m.type === 111, // stray arrows: Slowness I 30 s on hit
    });
    if (m.type === 146 || m.type === 139) this._mobSnd263(m, 'shoot', { event: 'item.crossbow.shoot', pitch: 1, jitter: 0.1 });
    else if (!this._mobSnd263(m, 'shoot', { pitch: 1, jitter: 0.1 })) this._mobSnd263(m, 'attack', { pitch: 1, jitter: 0.1 });
  }

  // ---- live Rust mob path (entity_mobs_tick) behind ?mobs=js / JS fallback --
  // The generic land-mob kernel covers the 18 supported types (entity-rows263
  // mobEligible). Special mobs, tamed/wolf targets, active effects, breeding,
  // hard-mode door battering, charged creepers and anything outside the dense
  // 32x48x32 grid around the player keep the exact JS tick path. Stats live on
  // the shared bridge (genStats().wasm.entityStats.mobs).
  _mobsRustForced() {
    const s = this.s;
    if (s.mobsPathOverride === 'js') return true;
    try { if (typeof s.mobsPath === 'function' && s.mobsPath() === 'js') return true; } catch {}
    return false;
  }

  _mobsRustEligible(px, py, pz) {
    const s = this.s, b = s.entityBridge;
    if (!b || !b.ready) return false;
    if (this.list.size === 0 || this.list.size > ((b.caps && b.caps.mobs) || 4096)) return false;
    // mobsTick fills the world with the player + every mob; only check readiness here.
    if (!b.beginWorld(px, py, pz, { skipFill: true })) return false;
    for (const m of this.list.values()) {
      if (!mobEligible(m)) return false;
      // The Rust mob kernel covers the 51 legacy land types plus the added
      // 26.3 mobs whose Rust tick is ready (ADDED_MOB_RUST_READY in
      // entity-rows263.js). Added mobs flagged not ready keep the JS tick
      // path so both paths stay usable.
      if (!SUPPORTED_MOB_TYPES.has(m.type)) {
        if (!(m.type >= 121 && m.type <= 159) || !isAddedMobRustReady(m.type)) return false;
      }
    }
    return true;
  }

  _spawnRustRow(row, extra) {
    const s = this.s;
    const id = row[0] | 0;
    const type = row[1] | 0;
    const m = {
      id, type, x: row[2], y: row[3], z: row[4], yaw: row[5], vx: 0, vy: 0, vz: 0,
      health: row[9], age: row[10], atkCd: 0, fuse: -1, wanderT: 0, wx: 0, wz: 0, panic: 0,
      onGround: false, uuid: this.mobUuid(), persisted: false, effects: newEffects(),
    };
    const addedSpawn = type >= 121 && type <= 159;
    if (!addedSpawn) {
      const aiDef = mobAI263(type);
      if (aiDef && typeof aiDef.defaults === 'function') { try { aiDef.defaults(m, this); } catch {} }
    }
    rowToMob(row, m, extra);
    if (m.fuse === undefined) m.fuse = -1;
    if (m.eggT === undefined) m.eggT = -1;
    if (s.nextEid <= id) s.nextEid = id + 1;
    this.list.set(id, m);
    const slime = type === 55 || type === 62;
    const maxHp = slime && (m.size || 0) > 0 ? m.size * m.size : maxHp263(type);
    m.maxHealth = maxHp; m.maxHp = maxHp;
    const md = mobMetadata263(m); m._meta263Sent = md;
    s.send({ name: 'spawn_entity_living', entityId: id, type, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, headPitch: 0, velocity: { x: 0, y: 0, z: 0 }, name263: mobEntityName263(m), metadata: md });
    s.send({ name: 'update_attributes', entityId: id, properties: [{ key: 'generic.maxHealth', value: maxHp }] });
    m.hpSent = Math.ceil(m.health);
    if (type === 103) {
      // zombie -> drowned conversion (the kernel's only spawn path)
      s.send({ name: 'entity_status', entityId: id, entityStatus: 2 });
      playSound263(s, 'entity.zombie.converted_to_drowned', m.x, m.y, m.z, 1, 1, { entityId: m.id });
    }
    const amb = extra && extra[39] > 0 ? extra[39] : 0;
    m.sndAmbientT = amb > 0 ? amb : 80 + this.rnd.nextInt(220);
    m._sndStepAcc = 0;
    return m;
  }

  _applyRustMobEvent(ev) {
    const s = this.s;
    const e = eventToLive(ev);
    switch (e.kind) {
      case 'damagePlayer': {
        const m = this.list.get(e.attackerId | 0);
        s.damage(e.amount, 'mob', e.attackerId);
        if (m) {
          this._mobSnd263(m, 'attack', { jitter: 0.2 });
          const dx = s.pos.x - m.x, dz = s.pos.z - m.z;
          const dist = Math.hypot(dx, dz) || 1;
          s.send({ name: 'entity_velocity', entityId: 1, velocity: { x: Math.round((dx / dist) * -4000), y: 3000, z: Math.round((dz / dist) * -4000) } });
        } else {
          s.send({ name: 'entity_velocity', entityId: 1, velocity: { x: 0, y: 3000, z: 0 } });
        }
        break;
      }
      case 'addFx':
        if (s.health > 0) s.addFx(e.effectId, e.duration, e.amplifier || 0);
        break;
      case 'spawnDrop':
        s.spawnDrop(e.x, e.y, e.z, { id: e.itemId, count: e.count, damage: e.damage || 0, potion: e.potion || 0, nbt: e.nbt || null });
        if (e.itemId === 344) {
          // chicken egg plop (kernel event 3 carries the drop only)
          try { playSound263(s, 'entity.chicken.egg', e.x, e.y - 0.5, e.z, 1, 1, {}); } catch {}
        }
        break;
      case 'fireArrow': {
        s.fireArrow({
          x: e.x, y: e.y, z: e.z, dx: e.dx, dy: e.dy, dz: e.dz,
          speed: e.speed, inaccuracy: e.inaccuracy || 0, baseDamage: e.baseDamage,
          fromPlayer: false, owner: e.owner, slow: !!e.slow, poison: e.poison || 0,
        });
        // Mobs.shoot() plays the bow sound at the shooter (the kernel event
        // carries the launch point, so recover the shooter when still alive)
        if (!e.suppressAuto) {
          const sh = this.list.get(e.owner | 0);
          try {
            if (sh) this._mobSnd263(sh, 'shoot', { pitch: 1, jitter: 0.1 });
            else playSound263(s, 'entity.skeleton.shoot', e.x, e.y - 1.5, e.z, 1, 1, {});
          } catch {}
        }
        break;
      }
      case 'explode':
        this.blast(e.x, e.y, e.z, e.radius, 1, e.sourceId);
        break;
      case 'death': {
        const m = this.list.get(e.mobId | 0);
        if (!m) break;
        if (e.flags & 6) {
          if (m.effects && m.effects.size) {
            try { applyDeathEffects(s, { x: m.x, y: m.y, z: m.z, id: m.id }, m.effects); } catch {}
          }
          this.remove(m.id);
          break;
        }
        this.kill(m.id, 0, e.killedByPlayer ? 1 : 0, { rustLoot: true });
        break;
      }
      case 'fireball': {
        const id = s.nextEid++;
        if (e.fireKind === 3) {
          // snow golem snowball (vanilla EntitySnowman attack)
          if (!s.snows) s.snows = new Map();
          s.snows.set(id, { x: e.x, y: e.y, z: e.z, vx: e.vx, vy: e.vy, vz: e.vz, age: 0, kind: 'snow' });
          s.send({ name: 'spawn_entity', entityId: id, type: 61, x: e.x, y: e.y, z: e.z, pitch: 0, yaw: 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 } });
          break;
        }
        const objType = e.fireKind === 0 ? 63 : e.fireKind === 1 ? 64 : 66;
        this.fireballs.set(id, {
          x: e.x, y: e.y, z: e.z, vx: e.vx, vy: e.vy, vz: e.vz, age: 0,
          power: e.power, skull: e.fireKind === 2, src: e.ownerId,
        });
        s.send({ name: 'spawn_entity', entityId: id, type: objType, x: e.x, y: e.y, z: e.z, pitch: 0, yaw: 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 } });
        try { playSound263(s, objType === 66 ? 'entity.wither.shoot' : objType === 63 ? 'entity.ghast.shoot' : 'entity.blaze.shoot', e.x, e.y - 1.5, e.z, 1, 1, { entityId: e.ownerId }); } catch {}
        break;
      }
      case 'teleport': {
        const m = this.list.get(e.mobId | 0);
        if (m) {
          m.x = e.x; m.y = e.y; m.z = e.z;
          if (Number.isFinite(e.yaw)) m.yaw = e.yaw;
          s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: false });
        }
        break;
      }
      case 'setBlock': {
        try { s.setBlock(e.x, e.y, e.z, e.state | 0, { noGravity: true }); } catch {}
        break;
      }
      case 'potionThrow': {
        try {
          const id = s.nextEid++;
          const dmg = e.damage || 24588;
          if (!s.potions) s.potions = new Map();
          s.potions.set(id, { x: e.x, y: e.y, z: e.z, vx: e.vx, vy: e.vy, vz: e.vz, age: 0, dmg });
          s.send({ name: 'spawn_entity', entityId: id, type: 73, x: e.x, y: e.y, z: e.z, pitch: 0, yaw: 0, objectData: dmg, velocity: { x: 0, y: 0, z: 0 } });
        } catch {}
        break;
      }
      case 'hurtMob': {
        const t = this.list.get(e.targetId | 0);
        const atk = e.attackerId ? this.list.get(e.attackerId | 0) : null;
        if (atk) this._mobSnd263(atk, 'attack', { jitter: 0.2 });
        if (t && (t.health || 0) > 0) this.hurt(e.targetId | 0, e.amount || 0, atk ? atk.x : t.x, atk ? atk.z : t.z, 1, 0);
        break;
      }
      case 'sound': {
        const names = {
          1: 'entity.skeleton.shoot', 2: 'entity.chicken.egg', 3: 'entity.zombie_villager.cure', 4: 'entity.witch.drink',
          5: 'entity.witch.throw', 6: 'entity.ghast.warn', 7: 'entity.blaze.shoot', 8: 'entity.enderman.teleport',
          9: 'entity.enderman.scream', 10: 'entity.splash_potion.break', 11: 'entity.generic.explode', 12: 'entity.sheep.ambient',
          13: 'entity.villager.yes', 14: 'entity.villager.trade', 15: 'entity.slime.squish', 16: 'entity.turtle.lay_egg',
          17: 'entity.puffer_fish.blow_up', 18: 'entity.puffer_fish.sting', 19: 'entity.dolphin.jump',
          20: 'entity.evoker.prepare_attack', 21: 'entity.evoker.prepare_wololo',
          22: 'entity.evoker.prepare_summon', 23: 'entity.evoker.cast_spell',
          24: 'entity.vex.charge', 25: 'entity.vex.hurt', 26: 'entity.wither.spawn', 27: 'entity.wither.shoot',
          29: 'entity.parrot.ambient', 30: 'entity.parrot.ambient', 31: 'entity.parrot.fly', 32: 'entity.horse.armor',
          33: 'entity.phantom.flap', 34: 'entity.phantom.swoop',
        };
        const sn = names[e.soundCode] || null;
        if (sn) { try { playSound263(s, sn, e.x, e.y, e.z, e.volume || 1, e.pitch || 1, { entityId: e.mobId }); } catch {} }
        break;
      }
      case 'meta': {
        const m = this.list.get(e.mobId | 0);
        if (!m) break;
        const sendMeta = () => { try { sendMobMeta263(s, m, { force: true }); } catch {} };
        const kind = e.metaKind | 0, v = e.value;
        if (m.type === 58 && kind === 12) { m.angry = 1; sendMeta(); break; }
        if (m.type === 58 && kind === 13) { m.carried = v | 0; sendMeta(); break; }
        if (m.type === 66 && kind === 14) { m.wag = v; sendMeta(); break; }
        if (m.type === 64 && kind === 12) { m.armorT = v; sendMeta(); break; }
        if (m.type === 68 && kind === 13) { m.beamT = v; sendMeta(); break; }
        switch (kind) {
          case 0: m.age = v; break;
          case 1: m.sheared = !!v; m.fleece = v; sendMeta(); break;
          case 2: m.prof = v; sendMeta(); break;
          case 3: m.fuse = v; sendMeta(); break;
          case 4: m.rabbitType = v; sendMeta(); break;
          case 5: m.size = v; sendMeta(); break;
          case 6: m.puff = v; sendMeta(); break;
          case 7: m.variant = v; sendMeta(); break;
          case 10: m.elder = !!v; break;
          case 11: m.sitting = !!v; sendMeta(); break;
          case 15: m.hpWolfSent = v; break;
          case 18: m.bearStand = v; sendMeta(); break;
          case 19: m.phase = v; sendMeta(); break;
          case 20: m.parrotParty = v; m.dancing = !!v; sendMeta(); break;
          default: break;
        }
        break;
      }
      case 'entitySound': {
        const m = this.list.get(e.mobId | 0);
        if (!m) break;
        const actions = ['', 'ambient', 'attack', 'shoot', 'hurt', 'death', 'eat', 'angry', 'retreat', 'tongue',
          'jump', 'squirt', 'ram', 'long_jump', 'horn_break', 'shell', 'roll', 'sneeze', 'sniffing', 'searching',
          'digging', 'happy', 'spit', 'trade', 'drink_milk', 'dig', 'admiring_item', 'celebrate', 'cast_spell',
          'prepare_mirror', 'stand', 'sit', 'dash', 'stray_ambient', 'beg_for_food', 'pounce', 'item_given',
          'item_pickup', 'item_give', 'press_button', 'screech', 'sleep', 'cure'];
        const events = ['', 'item.crossbow.shoot', 'entity.goat.horn_break', 'entity.illusioner.cast_spell',
          'entity.illusioner.prepare_mirror', 'entity.warden.sonic_boom'];
        const act = actions[e.action | 0] || 'ambient';
        const opts = { pitch: Number.isFinite(e.pitch) ? e.pitch : 1, jitter: Number.isFinite(e.jitter) ? e.jitter : 0.2 };
        const ev = events[e.explicit | 0];
        if (ev) opts.event = ev;
        try { this._mobSnd263(m, act, opts); } catch {}
        break;
      }
      case 'playerVelocity': {
        s.send({ name: 'entity_velocity', entityId: 1, velocity: { x: e.x, y: e.y, z: e.z } });
        break;
      }
      case 'addPlayerItem': {
        try { if (typeof s.addToPlayer === 'function') s.addToPlayer({ id: e.itemId | 0, count: e.count | 0, damage: 0, nbt: null }); } catch {}
        break;
      }
      case 'hurtMobAt': {
        const t = this.list.get(e.targetId | 0);
        if (t && (t.health || 0) > 0) this.hurt(e.targetId | 0, e.amount || 0, e.x, e.z, 1, 0);
        break;
      }
      case 'gameState': {
        s.send({ name: 'game_state_change', reason: e.reason | 0, value: e.value | 0 });
        break;
      }
      case 'removeMob': {
        this.remove(e.mobId | 0);
        break;
      }
      case 'damagePlayerPlain': {
        if (e.force) s.hurtCd = 0;
        const m = this.list.get(e.attackerId | 0);
        s.damage(e.amount, e.magic ? 'magic' : 'mob', m ? m.id : e.attackerId);
        break;
      }
      case 'entityStatus': {
        s.send({ name: 'entity_status', entityId: e.mobId | 0, entityStatus: e.status | 0 });
        break;
      }
      case 'setMobField': {
        const m = this.list.get(e.mobId | 0);
        if (!m) break;
        if (e.code === 1) m.villagerType = e.value | 0;
        else if (e.code === 2) m.villagerLevel = e.value | 0;
        break;
      }
      default:
        break;
    }
  }

  _tickRust(px, py, pz, night) {
    const s = this.s, b = s.entityBridge;
    const old = [];
    const rows = [];
    const extras = [];
    const villagers = [];
    const byId = new Map();
    for (const m of this.list.values()) {
      byId.set(m.id, m);
      old.push({
        m, id: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw,
        health: m.health, fuse: typeof m.fuse === 'number' ? m.fuse : -1,
        burn: (m.burnT || 0) > 0,
      });
      rows.push(mobToRow(m));
      const ex = mobToExtras(m);
      if (m.type >= 121 && m.type <= 159) {
        let bio = -1;
        try { if (typeof this.biome263At === 'function') bio = this.biome263At(m.x, m.y, m.z) | 0; } catch {}
        ex[61] = bio;
      }
      extras.push(ex);
      villagers.push(m.type === 120 && Array.isArray(m.vinv) ? m.vinv : null);
    }
    const rnd = this.rnd;
    const rngState = BigInt(rnd.s0) + (BigInt(rnd.s1) << 16n) + (BigInt(rnd.s2) << 32n);
    const armor = s.sinv && Array.isArray(s.sinv.armor) ? s.sinv.armor : null;
    const goldArmor = s.goldArmor !== undefined ? !!s.goldArmor
      : !!armor && armor.some((it) => it && (it.id === 314 || it.id === 315 || it.id === 316 || it.id === 317));
    const shots = [];
    try {
      if (s.incomingProjectile && typeof s.incomingProjectile.x === 'number') shots.push([s.incomingProjectile.x, s.incomingProjectile.z]);
      if (s.incomingProjectiles && typeof s.incomingProjectiles[Symbol.iterator] === 'function') {
        for (const p of s.incomingProjectiles) if (p && typeof p.x === 'number') shots.push([p.x, p.z]);
      }
      if (s.shots && typeof s.shots.values === 'function') {
        for (const p of s.shots.values()) if (p && typeof p.x === 'number') shots.push([p.x, p.z]);
      } else if (Array.isArray(s.shots)) {
        for (const p of s.shots) if (p && typeof p.x === 'number') shots.push([p.x, p.z]);
      }
    } catch {}
    const res = b.mobsTick(rows, {
      // The kernel only uses the health pointer as an alive/dead flag (ph > 0)
      // and subtracts raw melee damage from it. Live damage goes through
      // s.damage() below (armour, blocking, hurtCd, totem, death); keep the
      // kernel's flag alive whenever the player is alive so its attack gates
      // match JS, and ignore result.playerHealth.
      playerX: px, playerY: py, playerZ: pz, playerHealth: 1e9,
      tickN: s.tickN, difficulty: s.difficulty, dim: s.dim,
      night: night ? 1 : 0, raining: (s.raining || s.thundering) ? 1 : 0,
      rngState, nextEid: s.nextEid, extras,
      playerYaw: s.pos?.yaw ?? 0, playerPitch: s.pos?.pitch ?? 0,
      mobGriefing: s.rules ? !!s.rules.mobGriefing : true,
      villagers,
      sneaking: !!s.sneaking,
      noHarm: typeof s.noHarm === 'function' ? !!s.noHarm() : false,
      sprinting: !!(s.sprinting || s.playerSprinting),
      goldArmor,
      fishHeld: !!s.fishHeld,
      ridingHorse: Number.isFinite(s.ridingHorse) ? s.ridingHorse : -1,
      ridingStrider: Number.isFinite(s.ridingStrider) ? s.ridingStrider : -1,
      steered: !!s.steered,
      shots,
    });
    if (!res || res.rc < 0) return false;
    // Too many rows for the kernel: fall back to the JS loop so nothing is dropped.
    if (res.truncated) return false;
    // shared RNG + entity id counter stay in lockstep with the kernel
    const st = BigInt(res.rngState);
    rnd.s0 = Number(st & 0xffffn);
    rnd.s1 = Number((st >> 16n) & 0xffffn);
    rnd.s2 = Number((st >> 32n) & 0xffffn);
    s.nextEid = res.nextEid;

    const applied = new Set();
    const spawned = new Set();
    const rowIds = new Set();
    const resExtras = res.extras || [];
    let ri = 0;
    for (const row of res.rows || []) {
      const id = row[0] | 0;
      rowIds.add(id);
      const ex = resExtras[ri++];
      let m = byId.get(id);
      if (m) {
        rowToMob(row, m, ex);
        if (m.fuse === undefined) m.fuse = -1;
        if (m.eggT === undefined) m.eggT = -1;
        applied.add(m);
      } else {
        m = this._spawnRustRow(row, ex);
        spawned.add(m);
      }
    }
    // events run after state sync so blast/damage see the final rows
    for (const ev of res.events || []) this._applyRustMobEvent(ev);
    // Farmer villagers consume seeds/crops inside the kernel; copy the updated
    // stock back to the live mobs (same slots as the JS farmerTick path).
    if (Array.isArray(res.villagers)) {
      for (let i = 0; i < old.length && i < res.villagers.length; i++) {
        const m = old[i].m;
        if (m.type !== 120 || !Array.isArray(m.vinv)) continue;
        const stock = res.villagers[i];
        if (!Array.isArray(stock)) continue;
        m.vinv = stock.map(([id, count]) => ({ id, count, damage: 0, nbt: null }));
      }
    }
    // mobs the kernel removed: damage deaths (daylight/fire) use kill() for
    // loot/XP/sound; void, despawn, creeper blast and drowned conversion use
    // remove() like the JS tick does.
    for (const o of old) {
      const m = o.m;
      if (!this.list.has(m.id) || applied.has(m) || spawned.has(m) || rowIds.has(m.id)) continue;
      const sunBurn = (m.type === 54 || m.type === 51 || m.type === 111) && !m.wither && !night && m.y > 60 && this.skyOpen(m.x, m.y, m.z);
      const diedByDamage = (o.health <= 0.5 && sunBurn) || (o.burn && o.health <= 1 && (s.tickN % 20) === 0);
      if (diedByDamage) this.kill(m.id); else this.remove(m.id);
    }
    // HP/burn/fuse metadata + the same 4-tick network sync as the JS loop
    for (const o of old) {
      const m = o.m;
      if (!applied.has(m) || !this.list.has(m.id)) continue;
      const hpNow = Math.max(0, Math.ceil(m.health));
      if (m.hpSent !== hpNow) { m.hpSent = hpNow; sendMobMeta263(s, m); }
      const burnNow = (m.burnT || 0) > 0;
      if (burnNow !== o.burn) this.sendBurnMeta(m);
      sendMobMeta263(s, m);
      const distNow = Math.hypot(px - m.x, pz - m.z);
      this._mobStep263(m, o.x, o.z);
      this._mobAmbientTick263(m, distNow);
      if (m.type === 50 && o.fuse < 0 && m.fuse >= 0 && m.health > 0) {
        sendMobMeta263(s, m);
      }
      if ((s.tickN + m.id) % 4 === 0) {
        const ddx = (m.x - o.x) * 32, ddy = (m.y - o.y) * 32, ddz = (m.z - o.z) * 32;
        if (Math.abs(ddx) > 3.9 || Math.abs(ddy) > 3.9 || Math.abs(ddz) > 3.9 || Math.abs(m.x - o.x) > 4 || Math.abs(m.y - o.y) > 4 || Math.abs(m.z - o.z) > 4) {
          s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: m.onGround });
        } else if (ddx || ddy || ddz) {
          s.send({ name: 'rel_entity_move', entityId: m.id, dX: Math.max(-4, Math.min(3.9, ddx)) / 32, dY: Math.max(-4, Math.min(3.9, ddy)) / 32, dZ: Math.max(-4, Math.min(3.9, ddz)) / 32, onGround: m.onGround });
        }
        // Note: the JS tick snapshots yaw after its seek/wander update (so its
        // moveMob does not change yaw and it sends no entity_look there); the
        // Rust tick owns that yaw update, so match JS by not sending a look
        // packet from this batch either.
      }
    }
    return true;
  }

  _tryRustTick(px, py, pz, night) {
    const s = this.s, b = s.entityBridge || null;
    if (this._mobsRustForced()) {
      if (b) {
        const st = b.stats && b.stats.mobs;
        if (st) st.calls++;
        if (typeof b.markJs === 'function') b.markJs('mobs');
      }
      return false;
    }
    if (!b) return false;
    if (this.list.size === 0) return false; // nothing to tick; no JS/Rust call counted
    const st = b.stats && b.stats.mobs;
    if (!b.ready) {
      if (st) { st.calls++; st.fallback++; }
      return false;
    }
    if (!this._mobsRustEligible(px, py, pz)) {
      if (st) { st.calls++; st.fallback++; }
      return false;
    }
    return this._tickRust(px, py, pz, night);
  }

  tick() {
    const s = this.s;
    const px = s.pos.x, py = s.pos.y, pz = s.pos.z;
    // spawners (dim-prefixed keys; legacy keyless keys read as overworld).
    // Coords ride on the value (no per-tick string split); legacy entries
    // without them fall back to parsing. Unloaded-chunk entries are purged
    // once/sec so the map stays bounded on long flights (re-stream re-adds
    // with a fresh cooldown — spawners only tick near the player anyway).
    const purge = (s.tickN & 63) === 0;
    for (const [key, sp] of this.spawners) {
      const ci = key.indexOf(':');
      const kd = ci < 0 ? 0 : Number(key.slice(0, ci));
      if (kd !== s.dim) continue;
      let x, y, z;
      if (sp.x !== undefined) { x = sp.x; y = sp.y; z = sp.z; }
      else [x, y, z] = (ci < 0 ? key : key.slice(ci + 1)).split(',').map(Number);
      if (purge && !s.chunks.has(kd + ':' + Math.floor(x / 16) + ',' + Math.floor(z / 16))) { this.spawners.delete(key); continue; }
      if (Math.abs(x - px) > 16 || Math.abs(z - pz) > 16) continue;
      sp.cd--;
      if (sp.cd <= 0) {
        sp.cd = 200 + this.rnd.nextInt(200);
        let near = 0;
        for (const m of this.list.values()) if (Math.abs(m.x - x) < 8 && Math.abs(m.z - z) < 8) near++;
        if (near < 4) this.spawn(sp.type, x + 0.5, y + 1, z + 0.5);
      }
    }
    // natural spawns every ~4s (overworld roster; the End gets endermen).
    // doMobSpawning=false stops natural spawning only; spawner blocks and
    // /summon still work (vanilla).
    if ((s.tickN % 80) === 0 && s.rules.doMobSpawning !== false) {
      if (s.dim === 0) this.trySpawn();
      else if (s.dim === 1) this.trySpawnEnd();
      else if (s.dim === -1) this.trySpawnNether();
    }
    this.spitsTick();
    this.fireballsTick();
    const night = this.isNight();
    let hostile = 0, passive = 0;
    for (const m of this.list.values()) {
      if (HOSTILE.has(m.type)) hostile++; else passive++;
    }
    const rustUsed = this._tryRustTick(px, py, pz, night);
    if (!rustUsed) for (const m of [...this.list.values()]) {
      m.age++;
      this.tickMobEffects(m);
      if (!this.list.has(m.id)) continue; // killed by poison/wither this tick
      // P9: Peaceful culls hostiles (vanilla 1.8 despawns them, no attacks)
      if (s.difficulty === 0 && HOSTILE.has(m.type)) { this.remove(m.id); continue; }
      // boss-bar + hurt visuals: mirror HP into metadata 6 on change only
      // (also repairs the dragon bar, which previously stayed full)
      const hpNow = Math.max(0, Math.ceil(m.health));
      if (m.hpSent !== hpNow) { m.hpSent = hpNow; sendMobMeta263(s, m); }
      sendMobMeta263(s, m);
      let dx = px - m.x, dz = pz - m.z;
      // defending wolves focus their target, not the player (vanilla)
      // village guards do the same (nearest hostile, golemTick)
      if ((m.type === 95 && m.tame && m.target) || (m.type === 99 && m.target)) {
        const t = this.list.get(m.target);
        if (t) { dx = t.x - m.x; dz = t.z - m.z; } else m.target = 0;
      }
      const dist = Math.hypot(dx, dz);
      this._mobAmbientTick263(m, dist);
      if (m.type === 63) { this.dragonTick(m, dist); continue; } // custom flight + sync inside
      if (m.type === 64) { this.witherTick(m, dist); continue; } // custom flight + sync inside
      if (m.type === 56) { this.ghastTick(m, dist); continue; } // custom flight + sync inside
      if (m.type === 65 && this.batTick(m, dist)) continue; // erratic flight + sync inside
      if (m.type === 100 && this.horseTick(m, dist)) continue; // ridden: hold for H1b steering
      if (m.type === 90 && this.pigTick(m, dist)) continue; // ridden: hold for P1 steering
      if (m.type === 58) this.endermanTick(m, dist); // stare/water/pickup/teleport; uses normal seek below
      if (m.type === 95) this.wolfTick(m, dist); // tail HP, owner follow/teleport; uses focused seek below
      if (m.type === 98) this.ocelotTick(m, dist); // shy flee, hunts, pet follow; uses wander below
      if (m.type === 66) this.witchTick(m, dist); // aggressive robe, throws + drinks; seeks below
      if (m.type === 68 || m.type === 132) this.guardianTick(m, dist); // laser beam + charge; seeks below
      if (m.type === 69 || (m.type >= 121 && m.type <= 159)) { if (this.newMobTick(m, dist)) continue; } // 26.3 per-mob AI handlers (shulker 69 + added 121..159)
      if (m.type === 97) this.snowTick(m, dist); // snow trail + snowball pelts; uses normal wander below
      if (m.type === 102) this.turtleTick(m); // home-beach nesting; uses wander below
      if (m.type === 104) { this.phantomTick(m, dist); continue; } // flight + swoop + sync inside
      if (m.type === 105 || m.type === 106 || m.type === 108) { this.fishTick(m, dist); continue; } // swim/flop + sync inside
      if (m.type === 107) { this.pufferTick(m, dist); continue; } // swim + puff/sting + sync inside
      if (m.type === 109) { this.dolphinTick(m, dist); continue; } // swim/jump/grace + sync inside
      if (m.type === 112) this.bearTick(m); // neutral: cub defense + stand pose; uses seek below
      if (m.type === 114) this.evokerTick(m, dist); // spell-casting; seeks below, never punches
      if (m.type === 115) { this.vexTick(m, dist); continue; } // flight + swoop + sync inside
      if (m.type === 116) this.llamaTick(m, dist); // caravan follow + spit cooldown; uses wander below
      if (m.type === 117) { this.parrotTick(m, dist); continue; } // flight/perch/mimic/dance/shoulder + sync inside
      if (m.riderOf && (m.type === 51 || m.type === 54) && this.jockeyRiderTick(m)) continue; // passengers ride + shoot/bite; skip normal AI
      // provoked endermen hold their grudge (vanilla: no despawn while angry)
      // tamed wolves never despawn (vanilla pets persist; lost ones teleport home in wolfTick)
      // ridden mounts never despawn under their rider (vanilla: ridden
      // entities persist — mob jockey mounts via .rider, player mounts via
      // the server's riding slots); riders themselves use normal rules
      // chunk-residency: a mob whose chunk is not loaded is asleep, never
      // despawned by distance (vanilla chunk entity lists). Distance cull
      // only applies inside loaded chunks; named/leashed/persisted mobs
      // are exempt everywhere (vanilla setPersistenceRequired).
      const mobChunkLoaded = s.chunks.has(s.key(Math.floor(m.x / 16), Math.floor(m.z / 16)));
      const mobPersistent = m.persisted || !!m.customName || !!m.name || m.leashHolder != null;
      if (mobChunkLoaded && dist > 128 && !mobPersistent && !(m.type === 58 && m.angry) && !(m.type === 95 && m.tame) && !(m.type === 98 && m.tame) && !(m.type === 115) && !(m.type === 117 && (m.tame || m.shouldered)) && !(m.love > 0) && !(m.baby > 0) && !(m.rider && this.list.get(m.rider)) && s.ridingHorse !== m.id && s.ridingPig !== m.id) { this.remove(m.id); continue; }
      // wolves: wild anger chases (grudge-decayed); tamed standing wolves
      // defend their target even in creative (vanilla: your dog fights on)
      const wolfFoe = m.type === 95 && !m.sitting && (((m.anger || 0) > 0 && !m.tame) || (m.tame && m.target && this.list.get(m.target)));
      // golems guard against their golemTick-picked target in any mode
      if (m.type === 99) this.golemTick(m);
      const golemFoe = m.type === 99 && m.target && this.list.get(m.target);
      // witches hunt day or night (vanilla) but never in creative
      const witchFoe = m.type === 66 && dist < 16 && s.health > 0 && !s.noHarm();
      // guardians hunt day or night (vanilla) but never in creative
      const guardianFoe = (m.type === 68 || m.type === 132) && dist < 16 && s.health > 0 && !s.noHarm();
      // killer rabbits hunt day or night (vanilla) but never in creative
      const killerFoe = m.type === 101 && m.rabbitType === 99 && dist < 16 && s.health > 0 && !s.noHarm();
      // provoked adult polar bears hunt day or night (vanilla), never in creative; cubs never fight
      const bearFoe = m.type === 112 && !(m.baby > 0) && (m.anger || 0) > 0 && dist < 16 && s.health > 0 && !s.noHarm();
      // daylight burn (wither skeletons are immune — vanilla; husks never burn — vanilla)
      if ((m.type === 54 || m.type === 51 || m.type === 111) && !m.wither && !night && m.y > 60 && this.skyOpen(m.x, m.y, m.z)) {
        m.health -= 0.5;
        if (m.health <= 0) { this.kill(m.id); continue; }
      }
      // fire-aspect / flame burn: 1 hp/s while lit (vanilla); unflag at 0;
      // rain quenches exposed flames (precipitation + sky, vanilla)
      if ((m.burnT || 0) > 0) {
        if ((s.raining || s.thundering) && this.skyOpen(m.x, m.y, m.z)) { m.burnT = 0; this.sendBurnMeta(m); }
        else {
          m.burnT--;
          if (s.tickN % 20 === 0) {
            m.health -= 1;
            if (m.health <= 0) { this.kill(m.id); continue; }
          }
          if (m.burnT <= 0) this.sendBurnMeta(m);
        }
      }
      // provoked endermen hunt day or night (vanilla); spiders day-neutral unless panicked (already here)
      // drowned hunt in water day or night (vanilla EntityDrowned)
      // husks hunt day or night (vanilla EntityHusk: no daylight burn)
      const hostileNow = HOSTILE.has(m.type) && (night || s.dim === -1 || m.y < 55 || m.type === 50 || ((m.type === 52 || m.type === 59) && m.panic > 0) || (m.type === 58 && (m.angry || 0) > 0) || m.type === 103 || m.type === 110 || m.type === 113 || m.type === 114 || m.type === 115 || ALWAYS_HOSTILE.has(m.type)) || wolfFoe || golemFoe || guardianFoe || killerFoe || bearFoe;
      if ((m.anger || 0) > 0) m.anger--; // pigman grudge decay
      if ((m.leapCd || 0) > 0) m.leapCd--; // spider pounce cooldown
      // breeding clocks: love decays (hearts every 30t), post-mating
      // cooldown ticks down, babies grow (adult at 0, meta re-sent)
      if ((m.love || 0) > 0) { m.love--; if ((s.tickN + m.id) % 30 === 0) s.send({ name: 'entity_status', entityId: m.id, entityStatus: 7 }); }
      if ((m.cool || 0) > 0) m.cool--;
      if ((m.baby || 0) > 0) {
        m.baby--;
        if (m.baby <= 0) {
          m.baby = 0; this.sendAgeMeta(m);
          // growing turtles drop a scute (vanilla EntityTurtle)
          if (m.type === 102) {
            s.spawnDrop(m.x, m.y + 0.5, m.z, { id: 2430, count: 1, damage: 0, nbt: null });
            this._mobSnd263(m, 'egg_hatch', { event: 'entity.turtle.egg_hatch', pitch: 1, jitter: 0.1 });
          }
        }
      }
      // submerged zombies convert to drowned after 30s (vanilla 1.13, 600t)
      if (m.type === 54 && !(m.baby > 0)) {
        const headId = (s.getBlock(Math.floor(m.x), Math.floor(m.y + 1), Math.floor(m.z)) >> 4);
        if (headId === 8 || headId === 9 || headId === 279) {
          m.drownT = (m.drownT || 0) + 1;
          if (m.drownT >= 600) {
            const hp = m.health;
            this.remove(m.id);
            const d = this.spawn(103, m.x, m.y, m.z);
            d.health = Math.min(20, hp);
            s.send({ name: 'entity_status', entityId: d.id, entityStatus: 2 });
            playSound263(s, 'entity.zombie.converted_to_drowned', m.x, m.y, m.z, 1, 1, { entityId: d.id });
            continue;
          }
        } else m.drownT = 0;
      }
      // mating scan for lovestruck adults (villagers: willing adults;
      // cooldowns excluded). Cooldowns tick below.
      if ((m.type === 120 ? !!m.willing : (m.love || 0) > 0) && (m.cool || 0) <= 0 && !(m.baby > 0)) this.breedMate(m);
      // animal produce (vanilla): adult chickens lay an egg every
      // 6000-12000 ticks; sheared sheep graze grass to regrow wool;
      // adult farmer villagers tend crops (farmerTick below)
      if (m.type === 120 && !(m.baby > 0) && (m.prof || 0) === 0 && s.rules.mobGriefing && (s.tickN + m.id) % 20 === 0) this.farmerTick(m);
      if (m.type === 93 && !(m.baby > 0)) {
        if (m.eggT === undefined) m.eggT = 6000 + this.rnd.nextInt(6000);
        if (--m.eggT <= 0) {
          m.eggT = 6000 + this.rnd.nextInt(6000);
          s.spawnDrop(m.x, m.y + 0.5, m.z, { id: 344, count: 1, damage: 0, nbt: null });
          this._mobSnd263(m, 'egg', { pitch: 1, jitter: 0.1 });
        }
      }
      if (m.type === 91 && m.sheared) {
        if (m.grazeT === undefined) m.grazeT = 200 + this.rnd.nextInt(600);
        if (--m.grazeT <= 0) {
          const fx = Math.floor(m.x), fy = Math.floor(m.y - 1), fz = Math.floor(m.z);
          const below = (s.getBlock(fx, fy, fz) >> 4);
          // vanilla EntityAIEatGrass also eats the tall-grass plant at the
          // feet (snow layers above grass don't block: down() still hits 2)
          const atFeet = (s.getBlock(fx, Math.floor(m.y), fz) >> 4);
          m.grazeT = 200 + this.rnd.nextInt(600);
          if (atFeet === 31) {
            s.setBlock(fx, Math.floor(m.y), fz, 0); // eaten plant pops (no drop, vanilla)
            m.sheared = false;
            sendMobMeta263(s, m);
          } else if (below === 2) {
            m.sheared = false;
            s.setBlock(fx, fy, fz, (3 << 4)); // grazed grass becomes dirt (vanilla)
            sendMobMeta263(s, m);
          }
        }
      }
      const pigAngry = m.type === 57 && (m.anger || 0) > 0;
      // Hard-mode zombies/husks batter CLOSED wooden doors (vanilla EntityAIBreakDoor:
      // mobGriefing-gated, 240 ticks, 1/20 knock 1010 per tick, break-progress
      // overlay, break only on HARD with 1012 + 2001, drops nothing; iron immune)
      if ((m.type === 54 || m.type === 110) && s.difficulty === 3 && m.health > 0 && s.rules.mobGriefing) {
        let door = null;
        const mx = Math.floor(m.x), my = Math.floor(m.y), mz = Math.floor(m.z);
        for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          for (const yy of [my, my + 1]) {
            const stt = s.getBlock(mx + ox, yy, mz + oz), did = stt >> 4, dm = stt & 15;
            if (did === 64 || did === 193 || did === 194 || did === 195 || did === 196 || did === 197) {
              const lm = (dm & 8) ? (s.getBlock(mx + ox, yy - 1, mz + oz) & 15) : dm;
              if ((dm & 8) && ((s.getBlock(mx + ox, yy - 1, mz + oz) >> 4) !== did || (lm & 8))) continue;
              if (lm & 4) continue; // open doors are never battered (shouldExecute)
              door = [mx + ox, yy, mz + oz, did]; break;
            }
          }
          if (door) break;
        }
        if (door) {
          m.doorT = (m.doorT || 0) + 1;
          if (Math.random() < 0.05) this._zombieDoorKnock263(door);
          const stage = Math.floor(m.doorT / 240 * 10);
          if (stage !== (m.doorStage ?? -1)) { m.doorStage = stage; s.send({ name: 'block_break_animation', entityId: m.id, location: { x: door[0], y: door[1], z: door[2] }, destroyStage: stage }); }
          if (m.doorT >= 240) {
            const brokeAt = [door[0], door[1], door[2]];
            m.doorT = 0; m.doorStage = -1;
            let lx = door[0], ly = door[1];
            const dm = s.getBlock(lx, ly, door[2]) & 15;
            if (dm & 8) ly -= 1;
            const ls = s.getBlock(lx, ly, door[2]);
            if ((ls >> 4) === door[3]) {
              s.setBlock(lx, ly, door[2], 0);
              s.doorPairClear(lx, ly, door[2], door[3], ls & 15);
              s.send({ name: 'block_break_animation', entityId: m.id, location: { x: brokeAt[0], y: brokeAt[1], z: brokeAt[2] }, destroyStage: -1 });
              // Real 26.3 zombie break voice; do not also send legacy
              // world_event 1012/2001 block-break sound (that doubled it).
              this._zombieDoorBreak263([lx, ly, door[2]]);
            }
          }
        } else {
          if (m.doorT) s.send({ name: 'block_break_animation', entityId: m.id, location: { x: Math.floor(m.x), y: Math.floor(m.y), z: Math.floor(m.z) }, destroyStage: -1 });
          m.doorT = 0; m.doorStage = -1;
        }
      } else if (m.type === 54 || m.type === 110) { if (m.doorT) { try { s.send({ name: 'block_break_animation', entityId: m.id, location: { x: Math.floor(m.x), y: Math.floor(m.y), z: Math.floor(m.z) }, destroyStage: -1 }); } catch {} } m.doorT = 0; m.doorStage = -1; }
      if (m.type === 50 && dist < 4 && m.fuse < 0 && s.health > 0 && !this.nearestTameCat(m.x, m.z, 6)) {
        m.fuse = 30; // creeper starts fuse (cats scatter them)
        sendMobMeta263(s, m); // 26.3 creeper swelling metadata starts
      }
      if (m.fuse >= 0) {
        m.fuse--;
        if (m.fuse <= 0) { this.explode(m); continue; }
      } else if ((hostileNow || pigAngry || witchFoe || guardianFoe || killerFoe || bearFoe) && dist < 16 && s.health > 0 && (!s.noHarm() || (m.type === 95 && m.tame) || m.type === 99 || witchFoe || guardianFoe || killerFoe || bearFoe)) {
        // seek (slowness/speed effects use vanilla's attribute modifiers:
        // Slowness -15% per level, Speed +20% per level; baby zombies/husks
        // get +50% (vanilla EntityZombie baby speed boost))
        const sp = speed263(m.type) * this.effectSpeedMul(m) * ((m.type === 54 || m.type === 110) && (m.baby || 0) > 0 ? 1.5 : 1);
        // vanilla: creepers keep their distance from tamed ocelots
        const catFlee = m.type === 50 && m.fuse < 0 ? this.nearestTameCat(m.x, m.z, 6) : null;
        if (catFlee) {
          const cx = m.x - catFlee.x, cz = m.z - catFlee.z, cd = Math.hypot(cx, cz) || 1;
          m.vx += (cx / cd) * sp * 0.35; m.vz += (cz / cd) * sp * 0.35;
          m.yaw = Math.atan2(-cx, cz) * 180 / Math.PI;
        } else {
          m.vx += (dx / (dist || 1)) * sp * 0.3;
          m.vz += (dz / (dist || 1)) * sp * 0.3;
          m.yaw = Math.atan2(-dx, dz) * 180 / Math.PI;
        }
        if (catFlee) {
          // fleeing creepers neither fuse nor strike this tick
        } else if ((m.type === 51 || m.type === 111 || (NEW_RANGED.has(m.type) && !(mobAI263(m.type) && mobAI263(m.type).handlesRanged))) && !(m.type === 51 && m.wither) && dist > 3 && dist < 18) {
          // skeleton/stray/bogged/parched archers and pillager/illusioner
          // crossbowmen keep distance and shoot (wither skeletons are melee-only)
          m.vx -= (dx / (dist || 1)) * sp * 0.25;
          m.vz -= (dz / (dist || 1)) * sp * 0.25;
          if (m.atkCd-- <= 0) { m.atkCd = 50 + this.rnd.nextInt(30); this.shoot(m); }
        } else if ((m.type === 52 || m.type === 59) && dist > 2.2 && dist < 4.5 && m.onGround && (m.leapCd || 0) <= 0 && s.health > 0) {
          // spider pounce: leap at nearby prey (vanilla)
          m.leapCd = 50;
          m.vx = (dx / (dist || 1)) * 0.4; m.vz = (dz / (dist || 1)) * 0.4; m.vy = 0.5;
        } else if (dist < 2.2 && (m.atkCd-- <= 0)) {
          m.atkCd = 20;
          // witches + guardians + evokers + ranged-only 26.3 mobs never punch
          // — throws/laser/spells/bolts come from their ticks; hold range
          if (m.type === 66 || m.type === 68 || m.type === 114 || m.type === 126 || m.type === 132 || m.type === 139 || m.type === 146) { /* ranged only */ }
          else {
            // slime/magma damage = size (vanilla), not the type table;
            // wither skeletons hit 5/8/12 by difficulty (vanilla)
            const base = (m.type === 55 || m.type === 62) ? (m.size || 1)
              : ((m.type === 51 && m.wither) || m.type === 156) ? (s.difficulty === 1 ? 5 : s.difficulty === 3 ? 12 : 8)
              : (m.type === 101 && m.rabbitType === 99) ? 8 // killer bunny (vanilla)
              : melee263(m.type);
            // ITEM-1 researched (two MCP 1.8.9 trees): melee carries NO
            // difficulty scaling anywhere in the path (only Explosion has
            // setDifficultyScaled) — flat base for everything incl. wolves.
            const dmg = base;
            if (dmg <= 0) { /* non-attacking mob: no melee hit */ } else
            // defending wolves bite the mob, not the player (vanilla)
            // guards + defending wolves bite the mob, not the player
            // (vanilla EntityIronGolem.attackEntityAsMob: flat 7+rand(15),
            // no difficulty scaling anywhere in the path; launch += 0.4)
            if (((m.type === 95 && m.tame) || m.type === 99) && m.target && this.list.get(m.target)) {
              const tid = m.target;
              const blow = m.type === 99 ? (7 + this.rnd.nextInt(15)) : dmg;
              this.hurt(tid, blow, m.x, m.z);
              const tm = this.list.get(tid);
              if (tm) { if (m.type === 99) tm.vy += 0.4; }
              else m.target = 0;
            } else {
              this._mobSnd263(m, 'attack', { jitter: 0.2 });
              s.damage(dmg, 'mob', m.id);
              // wither skeletons inflict Wither I for 10s (vanilla);
              // cave spider venom (vanilla: easy none, normal 7s, hard 15s)
              if (((m.type === 51 && m.wither) || m.type === 156) && s.health > 0) s.addFx(20, 200, 0);
              if (m.type === 110 && s.health > 0) s.addFx(17, 140, 0); // husk Hunger I 7s (vanilla)
              if (m.type === 59 && s.difficulty >= 2 && s.health > 0) s.addFx(19, s.difficulty === 3 ? 300 : 140, 0);
              s.send({ name: 'entity_velocity', entityId: 1, velocity: { x: Math.round((dx / (dist || 1)) * -4000), y: 3000, z: Math.round((dz / (dist || 1)) * -4000) } });
            }
          }
        }
      } else {
        // jockey mounts chase prey (vanilla: ridden chickens run at you —
        // EntityChicken moveSpeed 0.25, not the 0.15 wander dawdle)
        if (m.type === 93 && m.rider && this.list.get(m.rider) && s.health > 0 && !s.noHarm()) {
          const sp = 0.25;
          m.vx += (dx / (dist || 1)) * sp * 0.3; m.vz += (dz / (dist || 1)) * sp * 0.3;
          m.yaw = Math.atan2(-dx, dz) * 180 / Math.PI;
        } else {
        // wander
        if (m.wanderT-- <= 0) {
          m.wanderT = 40 + this.rnd.nextInt(80);
          const a = this.rnd.nextFloat() * Math.PI * 2;
          m.wx = Math.cos(a); m.wz = Math.sin(a);
          if (this.rnd.nextInt(3) === 0) { m.wx = 0; m.wz = 0; }
        }
        if (m.panic > 0) { m.panic--; m.wx *= 2; m.wz *= 2; }
        // baby zombies wander fast too (same x1.5 boost as seek)
        const sp = speed263(m.type, 0.15) * (m.panic > 0 ? 2 : 1) * this.effectSpeedMul(m) * ((m.type === 54 || m.type === 110) && (m.baby || 0) > 0 ? 1.5 : 1);
        m.vx += m.wx * sp * 0.2; m.vz += m.wz * sp * 0.2;
        if (m.wx || m.wz) m.yaw = Math.atan2(-m.wx, m.wz) * 180 / Math.PI;
        }
      }
      // cap horizontal speed (baby-zombie x1.5 headroom matches seek/wander)
      const hs = Math.hypot(m.vx, m.vz), max = speed263(m.type) * 2 * ((m.type === 54 || m.type === 110) && (m.baby || 0) > 0 ? 1.5 : 1);
      if (hs > max) { m.vx = m.vx / hs * max; m.vz = m.vz / hs * max; }
      if (m.type === 61) this.blazeTick(m, dist, hostileNow); // hover lift + burst fire
      // slimes + magma cubes hop (vanilla locomotion); legacy magma
      // cubes spawned size-less get sized on first sight
      if (m.type === 62 && m.size === undefined) this.setSlimeSize(m, [1, 2, 4][this.rnd.nextInt(3)]);
      if ((m.type === 62 || m.type === 55) && m.onGround) m.vy = 0.55;
      // rabbits hop like slimes (vanilla locomotion, uncalibrated)
      if (m.type === 101 && m.onGround) m.vy = 0.5;
      // beached 26.3 water mobs flop a little
      if (AQUATIC.has(m.type) && m.onGround && !this.inWaterCell(m)) m.vy = 0.14;
      const ox = m.x, oy = m.y, oz = m.z, oyaw = m.yaw;
      this.moveMob(m);
      if (!this.list.has(m.id)) continue; // removed (void)
      // network update every 4 ticks if moved
      if ((s.tickN + m.id) % 4 === 0) {
        const ddx = (m.x - ox) * 32, ddy = (m.y - oy) * 32, ddz = (m.z - oz) * 32;
        if (Math.abs(ddx) > 3.9 || Math.abs(ddy) > 3.9 || Math.abs(ddz) > 3.9 || Math.abs(m.x - ox) > 4 || Math.abs(m.y - oy) > 4 || Math.abs(m.z - oz) > 4) {
          s.send({ name: 'entity_teleport', entityId: m.id, x: m.x, y: m.y, z: m.z, yaw: m.yaw, pitch: 0, onGround: m.onGround });
        } else if (ddx || ddy || ddz) {
          s.send({ name: 'rel_entity_move', entityId: m.id, dX: Math.max(-4, Math.min(3.9, ddx)) / 32, dY: Math.max(-4, Math.min(3.9, ddy)) / 32, dZ: Math.max(-4, Math.min(3.9, ddz)) / 32, onGround: m.onGround });
        }
        if (Math.abs(m.yaw - oyaw) > 2) s.send({ name: 'entity_look', entityId: m.id, yaw: m.yaw, pitch: 0, onGround: m.onGround });
      }
    }
    if (!rustUsed) this.separateMobs(px, pz);
    void hostile; void passive;
  }

  // vanilla 1.8.9 biome spawn lists (BiomeGenBase constructor defaults +
  // per-biome constructors; verified against two independent MCP 1.8.9
  // decompiles; weights + pack sizes exact; mutated variants >= 128 fold
  // to base (M mirrors base lists; 161 redwood-hills -> 33 mega-hills)).
  creatureTable(biome) {
    const b = biome >= 128 ? biome - 128 : biome;
    if (b === 14 || b === 15) return [{ t: 96, w: 8, min: 4, max: 8 }]; // mooshroom isle: mooshrooms only
    switch (b) { // vanilla clears the creature list: nothing spawns by day
      case 0: case 2: case 7: case 10: case 11: case 12: case 13: case 16:
      case 17: case 24: case 25: case 26: case 37: case 38: case 39: return null;
    }
    const tab = [
      { t: 91, w: 12, min: 4, max: 4 }, { t: 101, w: 10, min: 3, max: 3 },
      { t: 90, w: 10, min: 4, max: 4 }, { t: 93, w: 10, min: 4, max: 4 },
      { t: 92, w: 8, min: 4, max: 4 },
    ];
    if (b === 1) tab.push({ t: 100, w: 5, min: 2, max: 6 }); // plains horses
    if (b === 35 || b === 36) tab.push({ t: 100, w: 1, min: 2, max: 6 }); // savanna horses
    if (b === 4 || b === 18) tab.push({ t: 95, w: 5, min: 4, max: 4 }); // forest wolves
    if (b === 5 || b === 19 || b === 30 || b === 31 || b === 32 || b === 33) tab.push({ t: 95, w: 8, min: 4, max: 4 }); // taiga wolves
    if (b === 21 || b === 22 || b === 23) tab.push({ t: 93, w: 10, min: 4, max: 4 }); // jungle: second chicken entry (20 total)
    return tab;
  }
  monsterTable(biome) {
    const b = biome >= 128 ? biome - 128 : biome;
    if (b === 14 || b === 15) return []; // mooshroom isle: no monsters
    const tab = [
      { t: 52, w: 100, min: 4, max: 4 }, { t: 54, w: 100, min: 4, max: 4 },
      { t: 51, w: 100, min: 4, max: 4 }, { t: 50, w: 100, min: 4, max: 4 },
      { t: 55, w: 100, min: 4, max: 4 }, { t: 58, w: 10, min: 1, max: 4 },
      { t: 66, w: 5, min: 1, max: 1 },
    ];
    if (b === 21 || b === 22 || b === 23) tab.push({ t: 98, w: 2, min: 1, max: 1 }); // jungle ocelots spawn at NIGHT (monster list)
    if (b === 6) tab.push({ t: 55, w: 1, min: 1, max: 1 }); // swamp bonus slime
    return tab;
  }
  pickWeighted(tab) { // vanilla WeightedRandom.getRandomItem scan
    let total = 0; for (const e of tab) total += e.w;
    let r = this.rnd.nextInt(total);
    for (const e of tab) { r -= e.w; if (r < 0) return e; }
    return tab[tab.length - 1];
  }

  waterNear(x, y, z, r) {
    // water within r blocks horizontally at/below the feet (for beach spawns)
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
      for (let dy = -2; dy <= 0; dy++) {
        const id = (this.s.getBlock(Math.floor(x) + dx, Math.floor(y) + dy, Math.floor(z) + dz) >> 4);
        if (id === 8 || id === 9) return true;
      }
    }
    return false;
  }

  // 26.3 biome id at a world position (exact native biome grid; returns -1
  // for legacy-shaped chunks that have no 26.3 biome data).
  biome263At(x, y, z) {
    const s = this.s;
    if (!s || !s.chunks || typeof s.key !== 'function') return -1;
    const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
    const c = s.chunks.get(s.key(fx >> 4, fz >> 4));
    if (!c) return -1;
    const g = c.biomes263;
    if (g && g.length === 1536) {
      const minY = Number.isFinite(c.minY) ? c.minY : -64;
      const rel = fy - minY;
      const sy = Math.max(0, Math.min(23, rel >> 4));
      const qy = (rel & 15) >> 2;
      const idx = sy * 64 + ((qy << 4) | (((fz & 15) >> 2) << 2) | ((fx & 15) >> 2));
      return g[idx] | 0;
    }
    if (g && g.length === 256) return g[((fz & 15) << 4) | (fx & 15)] | 0;
    if (c.biomes && c.biomes.length >= 256 && (c.stateFormat === 'mc263' || c.sections263)) {
      return c.biomes[((fz & 15) << 4) | (fx & 15)] | 0;
    }
    if (c.sections263 && typeof s.mapBiome263 === 'function') {
      const id = s.mapBiome263(fx, fz);
      if (id >= 0) return id;
    }
    return -1;
  }

  pickNatural263(entries) {
    if (!entries || !entries.length) return null;
    let total = 0;
    for (const e of entries) total += e.weight || 0;
    if (!(total > 0)) return null;
    let r = this.rnd.nextInt(total);
    for (const e of entries) { r -= e.weight || 0; if (r < 0) return e; }
    return entries[entries.length - 1];
  }

  // ---- 26.3 spawn-rule predicates (app/data/mc263-mob-spawn-rules.json) ----
  // Every natural spawn of an added mob goes through the rule's biome list,
  // height range, light range and block/placement predicate. This is the same
  // spawn engine the legacy mobs use.
  biomeName263At(x, y, z) {
    const id = this.biome263At(x, y, z);
    if (id < 0) return null;
    let name = null;
    try { const b = getBiome263(id); if (b && b.name) name = String(b.name).replace(/^minecraft:/, ''); } catch {}
    if (name) return name;
    try {
      if (typeof this.s.biomeName263 === 'function') {
        const n = this.s.biomeName263(Math.floor(x), Math.floor(z));
        if (n) return String(n).replace(/^minecraft:/, '');
      }
    } catch {}
    return null;
  }
  frogVariantForBiome263(biomeName) {
    const rule = spawnRule263('frog');
    if (!rule || !rule.biomeVariants) return 0;
    const idx = rule.variantIndex || { temperate: 0, warm: 1, cold: 2 };
    const n = String(biomeName || '').replace(/^minecraft:/, '');
    if ((rule.biomeVariants.cold || []).includes(n)) return idx.cold;
    if ((rule.biomeVariants.warm || []).includes(n)) return idx.warm;
    return idx.temperate;
  }
  _ruleBiomeOk263(rule, x, y, z) {
    const id = this.biome263At(x, y, z);
    if (id < 0) return false;
    const name = this.biomeName263At(x, y, z);
    if (name) return rule.biomes.includes(name);
    const ent = NATURAL_SPAWNS263_BY_ID[id];
    return !!(ent && Object.values(ent).some((list) => Array.isArray(list) && list.some((e) => e.mob === rule.name)));
  }
  _ruleBlocksOk263(rule, x, y, z) {
    const s = this.s;
    const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    const feetId = s.getBlock(bx, by, bz) >> 4;
    const floorId = s.getBlock(bx, by - 1, bz) >> 4;
    if (rule.placement === 'IN_WATER') return feetId === 8 || feetId === 9 || floorId === 8 || floorId === 9;
    if (rule.placement === 'IN_LAVA') return feetId === 10 || feetId === 11 || floorId === 10 || floorId === 11;
    const blocks = rule.blocks || [];
    if (!blocks.length) return true;
    const solidSet = new Set([1, 2, 3, 12, 13, 24, 78, 79, 80, 82, 110, 172, 87, 88, 112]);
    const map = {
      solid_top: solidSet, grass_block: new Set([2, 3]), dirt: new Set([3]), podzol: new Set([3]),
      sand: new Set([12]), red_sand: new Set([12, 172]), sandstone: new Set([24]), terracotta: new Set([172, 12]),
      snow: new Set([78, 80]), stone: new Set([1, 79]), gravel: new Set([13]), clay: new Set([82]),
      mycelium: new Set([110]), netherrack: new Set([87, 88, 112]), crimson_nylium: new Set([87, 88, 112]),
    };
    if (blocks.includes('water_nearby') && !this.waterNear(x, y, z, 4)) return false;
    if (blocks.includes('air') && feetId !== 0) return false;
    const specific = blocks.filter((n) => !['solid_top', 'water_nearby', 'air'].includes(n));
    if (specific.length) return specific.some((n) => map[n] && map[n].has(floorId));
    if (blocks.includes('solid_top')) return solidSet.has(floorId);
    return true;
  }
  _ruleLightOk263(rule, x, y, z) {
    const l = rule && rule.light;
    if (!l) return true;
    const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    const max = l.max === undefined ? 15 : l.max;
    if (l.kind === 'block') return !this.blockLitAbove(bx, by, bz, max);
    const sky = Math.max(this.skyRawAt(bx, by, bz) - this.skySub(), 0);
    if (sky > max) return false;
    if (max === 0) return this.lightZeroAt(bx, by, bz);
    return !this.blockLitAbove(bx, by, bz, max);
  }
  _ruleOk263(rule, x, y, z) {
    if (!rule || !rule.natural) return false;
    if (rule.height) {
      if (rule.height.min !== undefined && y < rule.height.min) return false;
      if (rule.height.max !== undefined && y > rule.height.max) return false;
    }
    if (!this._ruleBiomeOk263(rule, x, y - 1, z)) return false;
    if (!this._ruleLightOk263(rule, x, y, z)) return false;
    if (!this._ruleBlocksOk263(rule, x, y, z)) return false;
    return true;
  }
  _pickNaturalRule263(entries, x, y, z) {
    const ok = [];
    for (const e of entries || []) {
      const rule = spawnRule263(e.mob);
      if (!rule || !rule.natural) continue;
      if (this._ruleOk263(rule, x, y, z)) ok.push(e);
    }
    if (!ok.length) return null;
    return this.pickNatural263(ok);
  }

  // ---- 26.3 structure spawn overrides (ChunkGenerator.getMobsAt) ----------
  // Active starts come from loaded chunk structures (never forces generation).
  _structureOverridesAt263(x, y, z) {
    try { return mobSpawnOverridesAt263(this.s, x, y, z); } catch { return null; }
  }
  _spawnOverrideAt263(ovs, category) {
    if (!ovs || typeof ovs.at !== 'function') return null;
    try { return ovs.at(category, this.rnd); } catch { return null; }
  }
  // NaturalSpawner pre-pick/post-pick placement gate for ordinary natural
  // spawns: loaded chunk, >24 blocks from the player/respawn point, then the
  // real SpawnPlacements/collision check once the weighted pick names a mob.
  _naturalSpawnSpot263(px, py, pz, typeName) {
    const s = this.s;
    // The start chunk was already checked by trySpawn/trySpawnNether; the
    // random walk stays within a few blocks of it and must not consume the
    // caller's one-chunk-per-ray gate.
    let distSq = Infinity;
    try {
      if (s.pos) {
        const dx = (Math.floor(px) + 0.5) - s.pos.x;
        const dy = py - s.pos.y;
        const dz = (Math.floor(pz) + 0.5) - s.pos.z;
        distSq = dx * dx + dy * dy + dz * dz;
        if (distSq <= 576) return { ok: false, distSq };
      }
    } catch { /* keep the position */ }
    try {
      if (s.dim === 0 && s.spawn && Number.isFinite(s.spawn.x)) {
        const dx = px - s.spawn.x, dy = py - s.spawn.y, dz = pz - s.spawn.z;
        if (dx * dx + dy * dy + dz * dz < 576) return { ok: false, distSq };
      }
    } catch { /* keep the position */ }
    if (typeName === undefined) return { ok: true, distSq };
    let ok = false;
    try { ok = spawnPlacementValid263(typeName, this, px, py, pz, { rng: this.rnd, distanceSq: distSq }); } catch { ok = false; }
    return { ok, distSq };
  }

  // Ordinary 26.3 natural pack helper: same group placement walk and real
  // per-mob cluster caps as the structure-override path, with SpawnPlacements
  // validity checked per member.
  _spawnNaturalPack263(cands, x, y, z, cap, opts = {}) {
    if (!Array.isArray(cands) || !cands.length || !(cap > 0)) return 0;
    const spawns = cands.map((e) => ({
      type: e.mob || e.type,
      weight: e.weight,
      minCount: e.min !== undefined ? e.min : (e.minCount !== undefined ? e.minCount : 1),
      maxCount: e.max !== undefined ? e.max : (e.maxCount !== undefined ? e.maxCount : 1),
    })).filter((e) => e.type);
    if (!spawns.length) return 0;
    return naturalSpawnGroupPlacement263({
      startX: x, startY: Math.floor(y), startZ: z, spawns, rng: this.rnd, cap, groupAttempts: 1,
      validSpawn: (px, py, pz, typeName) => this._naturalSpawnSpot263(px, py, pz, typeName).ok,
      onSpawn: (name, px, py, pz, entry) => {
        const type = repoMobTypeForName263(name);
        if (type < 0) return false;
        const sp = this.spawn(type, px, py, pz);
        if (sp && typeof opts.onSpawn === 'function') {
          try { opts.onSpawn(sp, px, py, pz, name, entry); } catch { /* variant hook */ }
        }
        return !!sp;
      },
    });
  }

  // Real NaturalSpawner.spawnCategoryForPosition group placement for a spawn
  // override list (three group attempts, random walk offsets, weighted pick
  // and count sample per group, cluster/group limits).
  _spawnOverridePack263(ov, category, x, y, z, cap) {
    if (!ov || ov.empty || !Array.isArray(ov.spawns) || !ov.spawns.length || cap <= 0) return 0;
    const s = this.s;
    const validSpawn = (px, py, pz, typeName) => {
      // NaturalSpawner.isRightDistanceToPlayerAndSpawnPoint: >24 blocks from
      // the nearest player (3D distanceToSqr), not within 24 of the respawn
      // point, and the chunk equals the start chunk or is spawnable/loaded.
      const cx = Math.floor(px / 16), cz = Math.floor(pz / 16);
      try {
        if (s.chunks && typeof s.chunks.has === 'function' && !s.chunks.has(s.key(cx, cz))) return false;
      } catch { /* keep the position */ }
      let distSq = Infinity;
      try {
        if (s.pos) {
          const dx = (Math.floor(px) + 0.5) - s.pos.x;
          const dy = py - s.pos.y;
          const dz = (Math.floor(pz) + 0.5) - s.pos.z;
          distSq = dx * dx + dy * dy + dz * dz;
          if (distSq <= 576) return false;
        }
      } catch { /* keep the position */ }
      try {
        if (s.dim === 0 && s.spawn && Number.isFinite(s.spawn.x)) {
          const dx = px - s.spawn.x, dy = py - s.spawn.y, dz = pz - s.spawn.z;
          if (dx * dx + dy * dy + dz * dz < 576) return false;
        }
      } catch { /* keep the position */ }
      if (typeName === undefined) return true; // pre-pick gate (no type yet)
      // Real SpawnPlacements: placement type/block/fluid/heightmap, spawn
      // predicate (block tags, light) and entity AABB collision.
      return spawnPlacementValid263(typeName, this, px, py, pz, { rng: this.rnd, distanceSq: distSq });
    };
    return naturalSpawnGroupPlacement263({
      startX: x, startY: y, startZ: z, spawns: ov.spawns, rng: this.rnd, cap,
      validSpawn,
      onSpawn: (name, px, py, pz) => {
        const type = repoMobTypeForName263(name);
        if (type < 0) return false;
        this.spawn(type, px, py, pz);
        return true;
      },
    });
  }

  trySpawn() {
    const s = this.s;
    if (s.difficulty === 0) return;
    let hostile = 0, passive = 0;
    for (const m of this.list.values()) { if (HOSTILE.has(m.type)) hostile++; else passive++; }
    { const sc = this.savedCountFor(0); hostile += sc.h; passive += sc.p; }
    const night = this.isNight();
    for (let i = 0; i < 3; i++) {
      const a = this.rnd.nextFloat() * Math.PI * 2;
      const r = 24 + this.rnd.nextFloat() * 20;
      const x = s.pos.x + Math.cos(a) * r, z = s.pos.z + Math.sin(a) * r;
      const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
      if (!s.chunks.has(s.key(cx, cz))) continue; // only in loaded chunks
      // vanilla getTopSolidOrLiquidBlock: the water SURFACE counts, so
      // squid/guardian/drowned classify off surfId water (a solid-only
      // groundY can never see water and the whole inWater branch was dead —
      // no natural water spawns at all, since 1.8)
      const gy = this.topY(x, z, s.pos.y + 10);
      if (gy < -63 || gy > 200) continue; // 26.3 caves reach y=-64
      const surfId = (s.getBlock(Math.floor(x), Math.floor(gy - 1), Math.floor(z)) >> 4);
      const inWater = surfId === 8 || surfId === 9;
      // exact vanilla 1.8.9 biome spawn tables (creatureTable/monsterTable
      // above); ocean/river water biomes grow no surface mobs.
      let biome = -1;
      try { biome = s.gen && s.gen.biomeAt ? s.gen.biomeAt(Math.floor(x), Math.floor(z)) : -1; } catch {}
      const oceanBio = biome === 0 || biome === 7 || biome === 10 || biome === 11 || biome === 24;
      const bio263 = this.biome263At(x, Math.floor(gy - 1), z);
      const nat = bio263 >= 0 ? NATURAL_SPAWNS263_BY_ID[bio263] : null;
      // Structure spawn overrides: inside a structure box the override list
      // replaces the biome's list for that mob category; an empty list blocks
      // natural spawns of that category there (vanilla getMobsAt).
      const sov = this._structureOverridesAt263(x, gy, z);
      const ovCheck = (cat) => (sov && typeof sov.has === 'function') ? sov.has(cat) : this._spawnOverrideAt263(sov, cat);
      const ovMonster = ovCheck('monster');
      const ovCreature = ovCheck('creature');
      if (ovMonster && !ovMonster.empty && hostile < 70) {
        const ovy = inWater ? Math.max(gy - 2, this.groundY(x, z, gy) + 1) : gy;
        hostile += this._spawnOverridePack263(ovMonster, 'monster', x, ovy, z, 70 - hostile);
      }
      if (ovCreature && !ovCreature.empty && passive < 10) {
        passive += this._spawnOverridePack263(ovCreature, 'creature', x, gy, z, 10 - passive);
      }
      if (night && hostile < 70 && !inWater && gy > 55 && !oceanBio && !ovMonster && this.lightZeroAt(Math.floor(x), Math.floor(gy), Math.floor(z))) {
        // vanilla weighted monster list + pack sizes (SpawnerAnimals);
        // witch/enderman/jungle-ocelot all come from the table now.
        // Desert zombies rise as husks, snowy skeletons as strays (vanilla 80%).
        const b = biome >= 128 ? biome - 128 : biome;
        const mtab = this.monsterTable(biome);
        if (mtab.length) {
          const e = this.pickWeighted(mtab);
          const n = e.min + this.rnd.nextInt(e.max - e.min + 1);
          for (let k = 0; k < n && hostile < 70; k++) {
            const px = x + (k ? (this.rnd.nextFloat() - 0.5) * 4 : 0), pz = z + (k ? (this.rnd.nextFloat() - 0.5) * 4 : 0);
            // spider jockeys: ~1/50 spider spawns carry a skeleton (vanilla)
            if (e.t === 52 && this.rnd.nextInt(50) === 0) this.spawnJockey(px, gy, pz);
            // chicken jockeys: 5% of zombies spawn as babies (vanilla), 1/20 of
            // those ride a chicken (exact jockey share unverified — rare by design)
            else if (e.t === 54 && this.rnd.nextInt(20) === 0) {
              const zb = this.spawn(((b === 2 || b === 17) && this.rnd.nextInt(100) < 80) ? 110 : 54, px, gy, pz);
              zb.baby = 24000; this.sendAgeMeta(zb);
              if (this.rnd.nextInt(20) === 0) {
                const ch = this.spawn(93, px, gy, pz);
                ch.rider = zb.id; zb.riderOf = ch.id;
                this.s.send({ name: 'attach_entity', entityId: zb.id, vehicleId: ch.id, leash: false });
              }
            }
            else if (e.t === 55) this.spawnSlime(px, gy, pz, [1, 2, 4][this.rnd.nextInt(3)]);
            else if (e.t === 98) this.spawnOcelot(px, gy, pz);
            // desert zombies rise as husks, snowy skeletons as strays (vanilla 80%).
            else if (e.t === 54 && (b === 2 || b === 17) && this.rnd.nextInt(100) < 80) this.spawn(110, px, gy, pz);
            else if (e.t === 51 && SNOWY.has(b) && this.rnd.nextInt(100) < 80) this.spawn(111, px, gy, pz);
            else this.spawn(e.t, px, gy, pz);
            hostile++;
          }
        }
        // swamp moonlit slimes (vanilla EntitySlime swamp branch:
        // y in (50,70), nextFloat()<0.5 AND nextFloat()<moonPhaseFactor,
        // inline getLightFromNeighbors <= rand(8); flat worlds roll 1/4;
        // night branch gates gy>55)
        const ph = ((Math.floor(s.time / 24000) % 8) + 8) % 8;
        const moonF = [1.0, 0.75, 0.5, 0.25, 0, 0.25, 0.5, 0.75][ph];
        if (biome === 6 && gy > 50 && gy < 70 && (s.worldType !== 'flat' || this.rnd.nextInt(4) === 1) &&
          this.rnd.nextFloat() < 0.5 && this.rnd.nextFloat() < moonF &&
          this.spawnLightOk(Math.floor(x), Math.floor(gy), Math.floor(z))) {
          this.spawnSlime(x, gy, z, [1, 2, 4][this.rnd.nextInt(3)]);
          hostile++;
        }
      } else if (!night && passive < 10 && !ovCreature && !inWater && !oceanBio && surfId === 12 && biome === 16 && this.waterNear(x, gy, z, 4) && this.rnd.nextInt(3) === 0) {
        // sea turtles: beach sand near water, day (vanilla EntityTurtle
        // spawning; beaches are otherwise cleared of day spawns)
        const n = 1 + this.rnd.nextInt(4); // groups up to 5 (vanilla)
        for (let k = 0; k < n && passive < 5; k++) {
          this.spawnTurtle(x + (k ? (this.rnd.nextFloat() - 0.5) * 4 : 0), gy, z + (k ? (this.rnd.nextFloat() - 0.5) * 4 : 0));
          passive++;
        }
      } else if (!night && passive < 10 && !ovCreature && !inWater && !oceanBio && (biome === 12 || biome === 140) && (surfId === 2 || surfId === 78 || surfId === 80) && this.rnd.nextInt(3) === 0) {
        // polar bears: ice-plains groups of 1-2 (vanilla)
        const n = 1 + this.rnd.nextInt(2);
        for (let k = 0; k < n && passive < 10; k++) {
          this.spawn(112, x + (k ? (this.rnd.nextFloat() - 0.5) * 4 : 0), gy, z + (k ? (this.rnd.nextFloat() - 0.5) * 4 : 0));
          passive++;
        }
      } else if (!night && passive < 10 && !ovCreature && !inWater && !oceanBio && (surfId === 2 || surfId === 3) && (biome === 35 || biome === 36 || biome === 3 || biome === 34 || biome === 20) && this.rnd.nextInt(3) === 0) {
      } else if (!night && passive < 10 && !ovCreature && !inWater && !oceanBio && (surfId === 2 || surfId === 3 || surfId === 18 || surfId === 19 || surfId === 17) && (biome === 21 || biome === 22 || biome === 23) && this.rnd.nextInt(3) === 0) {
        // parrots: jungle day groups of 1-2 on grass/dirt/leaves/logs (vanilla EntityParrot spawning)
        const n = 1 + this.rnd.nextInt(2);
        for (let k = 0; k < n && passive < 10; k++) {
          this.spawnParrot(x + (k ? (this.rnd.nextFloat() - 0.5) * 4 : 0), gy, z + (k ? (this.rnd.nextFloat() - 0.5) * 4 : 0));
          passive++;
        }
      } else if (!night && passive < 10 && !ovCreature && !inWater && !oceanBio && (surfId === 2 || surfId === 3) && (biome === 35 || biome === 36 || biome === 3 || biome === 34 || biome === 20) && this.rnd.nextInt(3) === 0) {
        // llamas: savanna + extreme-hills packs of 4-6 (vanilla EntityLlama
        // spawning; mansion mobs 113-115 never spawn naturally — no mansions)
        const n = 4 + this.rnd.nextInt(3);
        for (let k = 0; k < n && passive < 10; k++) {
          this.spawnLlama(x + (k ? (this.rnd.nextFloat() - 0.5) * 4 : 0), gy, z + (k ? (this.rnd.nextFloat() - 0.5) * 4 : 0));
          passive++;
        }
      } else if (!night && passive < 10 && !ovCreature && !inWater && !oceanBio && (surfId === 2 || surfId === 3 || surfId === 110)) {
        // vanilla weighted creature list + pack sizes (SpawnerAnimals).
        // Cleared biomes (desert/mesa/beach/ocean/river/snow) grow nothing
        // by day; mooshrooms only on 14/15; jungle ocelots come at night.
        // EntityMooshroom.spawnableBlock is mycelium (EntityAnimal is grass):
        // on mycelium only mooshroom entries may spawn, on grass anything
        // except mooshrooms (vanilla per-entry block check).
        const ctab = this.creatureTable(biome);
        const allowed = ctab ? ctab.filter((e) => (surfId === 110) === (e.t === 96)) : null;
        if (allowed && allowed.length) {
          const e = this.pickWeighted(allowed);
          const n = e.min + this.rnd.nextInt(e.max - e.min + 1);
          // vanilla GroupData: a horse pack shares one type + coat color
          // (markings re-rolled per member inside spawnHorseWild)
          const herd = e.t === 100 ? { type: this.rnd.nextInt(10) === 0 ? 1 : 0, color: this.rnd.nextInt(7) } : null;
          for (let k = 0; k < n && passive < 10; k++) {
            const px = x + (k ? (this.rnd.nextFloat() - 0.5) * 4 : 0), pz = z + (k ? (this.rnd.nextFloat() - 0.5) * 4 : 0);
            if (e.t === 100) this.spawnHorseWild(px, gy, pz, herd);
            else if (e.t === 95) this.spawnWolf(px, gy, pz);
            else if (e.t === 101) this.spawnRabbit(px, gy, pz);
            else if (e.t === 96) this.spawnMooshroom(px, gy, pz);
            else this.spawn(e.t, px, gy, pz);
            passive++;
          }
        }
      } else if (inWater && passive < 10 && this.rnd.nextInt(3) === 0) {
        // water column: solid seafloor below the surface, swimmable depth
        // between (vanilla spawns mid-column, not inside the seabed)
        const solGy = this.groundY(x, z, gy);
        const swimY = solGy + (gy - 1 > solGy ? this.rnd.nextInt(gy - solGy) : 0);
        // guardians: vanilla gates them to ocean monuments (any light — day
        // or night); squid stay day-only. RS-6c: monument proximity via
        // s.gen.monumentNear (nether/end gens lack it -> squid-only, as before).
        const nearMon = solGy < 55 && s.gen && s.gen.monumentNear && s.gen.monumentNear(x, z);
        if (ovMonster) {
          // Water structure monster override (ocean monument: guardians); an
          // empty override blocks drowned inside the box.
          if (!ovMonster.empty) {
            passive += this._spawnOverridePack263(ovMonster, 'monster', x, swimY, z, Math.max(0, 10 - passive));
          } else if (!night) { this.spawn(94, x, swimY, z); passive++; }
        } else if (nearMon && this.rnd.nextInt(8) === 0) { this.spawn(68, x, swimY, z); passive++; }
        // drowned: night (or deep day) ocean water (vanilla EntityDrowned);
        // night surface at/below sea level, day only over a deep floor.
        // They spawn mid-column and walk the bottom, hunting day or night.
        else if (night ? (oceanBio && gy <= 63) : (oceanBio && solGy < 55 && this.rnd.nextInt(6) === 0)) { this.spawn(103, x, swimY, z); passive++; }
        else {
          // 1.13 water creatures (vanilla OceanSpawner): squid day-only;
          // tropical/puffer in warm oceans (0/deep-24 approx), dolphins in
          // ocean groups, cod in oceans, salmon in rivers + oceans
          const roll = this.rnd.nextInt(100);
          const warm = oceanBio && (biome === 0 || biome === 24);
          const river = biome === 7 || biome === 11;
          if (warm && roll < 14) {
            const n = 1 + this.rnd.nextInt(3);
            for (let k = 0; k < n && passive < 10; k++) { this.spawnTropical(x, swimY, z); passive++; }
          } else if (warm && roll < 18) { this.spawnPuffer(x, swimY, z); passive++; }
          else if (oceanBio && roll < 24) {
            const n = 1 + this.rnd.nextInt(3);
            for (let k = 0; k < n && passive < 10; k++) { this.spawnDolphin(x, swimY, z); passive++; }
          } else if (oceanBio && roll < 50) {
            const n = 1 + this.rnd.nextInt(4);
            for (let k = 0; k < n && passive < 10; k++) { this.spawnCod(x, swimY, z); passive++; }
          } else if ((river || oceanBio) && roll < 72) {
            const n = 1 + this.rnd.nextInt(river ? 5 : 3);
            for (let k = 0; k < n && passive < 10; k++) { this.spawnSalmon(x, swimY, z); passive++; }
          } else if (!night) { this.spawn(94, x, swimY, z); passive++; }
        }
      } else if (!ovMonster && gy < 50 && hostile < 70 && this.rnd.nextInt(2) === 0) {
        // underground: vanilla EntityMob.isValidLightLevel (raw sky above
        // rand(32) fails; combined light above rand(8) fails; block light is
        // the torch/lava flood). Slimes bypass light (vanilla EntitySlime
        // underground branch has no light gate — collision only); flat
        // worlds roll 1/4 for slimes.
        if (gy < 40 && (s.worldType !== 'flat' || this.rnd.nextInt(4) === 1) &&
          this.rnd.nextInt(10) === 0 && this.isSlimeChunk(cx, cz)) {
          this.spawnSlime(x, gy, z, [1, 2, 4][this.rnd.nextInt(3)]);
          hostile++;
        } else if (this.spawnLightOk(Math.floor(x), Math.floor(gy), Math.floor(z))) {
          // bats roost in dark caves (vanilla; no hanging pose yet)
          if (this.rnd.nextInt(6) === 0) this.spawn(65, x, gy + 1, z);
          // P11: no random cave-spider branch — vanilla spawns them ONLY from
          // mineshaft spawners (exact mineshafts place 52:0, typed 59 by the
          // scanChunk nest rule), never from random dark spawns
          else { const pick = [54, 51, 52][this.rnd.nextInt(3)]; this.spawn(pick, x, gy, z); }
          hostile++;
        }
      }
      // ---- 26.3 natural spawns (biome/height/light/block rules) ----
      if (bio263 >= 0 && nat) {
        // 26.3 surface monster packs (parched, bogged, zombie villager).
        // SpawnPlacements decides surface sky + light rolls, so this does not
        // sit behind the legacy light-0 gate.
        if (night && hostile < 70 && !inWater && !oceanBio && !ovMonster && Array.isArray(nat.monster)) {
          const cands = nat.monster.filter((e) => { const r = spawnRule263(e.mob); return r && r.natural && this._ruleOk263(r, x, gy, z); });
          let total = 0;
          for (const e of cands) total += e.weight || 0;
          if (total > 0 && this.rnd.nextInt(100) < Math.min(50, 8 + total)) {
            hostile += this._spawnNaturalPack263(cands, x, gy, z, 70 - hostile);
          }
        }
        // day land creatures: camel (desert), armadillo, fox, frog, goat, panda
        if (!night && !inWater && passive < 10 && !oceanBio && !ovCreature && Array.isArray(nat.creature) &&
            (surfId === 2 || surfId === 3 || surfId === 12 || surfId === 13 || surfId === 82 || surfId === 110 ||
             surfId === 78 || surfId === 80 || surfId === 1 || surfId === 79 || surfId === 24 || surfId === 172)) {
          const cands = nat.creature.filter((e) => { const r = spawnRule263(e.mob); return r && r.natural && this._ruleOk263(r, x, gy, z); });
          let total = 0;
          for (const e of cands) total += e.weight || 0;
          if (total > 0 && this.rnd.nextInt(100) < Math.min(50, 8 + total)) {
            passive += this._spawnNaturalPack263(cands, x, gy, z, 10 - passive, {
              onSpawn: (sp, px, py, pz) => {
                if (sp.type === 134) {
                  sp.frogVariant = this.frogVariantForBiome263(this.biomeName263At(px, py - 1, pz));
                  sendMobMeta263(s, sp, { force: true });
                }
              },
            });
          }
        }
        // water creature: nautilus in the 9 ocean biomes (mid-column)
        if (inWater && passive < 10 && Array.isArray(nat.water_creature)) {
          const solGy = this.groundY(x, z, gy);
          const wy = solGy + Math.max(0, Math.floor((gy - solGy - 1) / 2));
          const cands = nat.water_creature.filter((e) => { const r = spawnRule263(e.mob); return r && r.natural && this._ruleOk263(r, x, wy, z); });
          let total = 0;
          for (const e of cands) total += e.weight || 0;
          if (total > 0 && this.rnd.nextInt(100) < Math.min(50, 8 + total)) {
            passive += this._spawnNaturalPack263(cands, x, wy, z, 10 - passive);
          }
        }
        // underground cave biomes: glow squid (underground water), axolotl
        // (lush caves water under y=0), sulfur cube (sulfur caves dark floor)
        if (gy < 50) {
          const ub = this.biome263At(x, Math.floor(gy), z);
          const unat = ub >= 0 ? NATURAL_SPAWNS263_BY_ID[ub] : null;
          if (unat) {
            if (Array.isArray(unat.axolotls) && passive < 10 && this.waterNear(x, gy, z, 3) && this.rnd.nextInt(100) < 25) {
              const wy = Math.max(-63, Math.min(gy - 1, this.groundY(x, z, gy)));
              const cands = unat.axolotls.filter((e) => { const r = spawnRule263(e.mob); return r && r.natural && this._ruleOk263(r, x, wy, z); });
              passive += this._spawnNaturalPack263(cands, x, wy, z, 10 - passive);
            }
            if (Array.isArray(unat.underground_water_creature) && passive < 10 && this.waterNear(x, gy, z, 2) && this.rnd.nextInt(100) < 15) {
              const gwy = Math.max(gy - 1, -63);
              const cands = unat.underground_water_creature.filter((e) => { const r = spawnRule263(e.mob); return r && r.natural && this._ruleOk263(r, x, gwy, z); });
              passive += this._spawnNaturalPack263(cands, x, gwy, z, 10 - passive);
            }
            if (Array.isArray(unat.monster) && hostile < 70 && this.spawnLightOk(Math.floor(x), Math.floor(gy), Math.floor(z)) && this.rnd.nextInt(100) < 20) {
              const cands = unat.monster.filter((e) => { const r = spawnRule263(e.mob); return r && r.natural && this._ruleOk263(r, x, gy, z); });
              hostile += this._spawnNaturalPack263(cands, x, gy, z, 70 - hostile);
            }
          }
        }
      }
    }
    // phantoms: night + exposed sky + 3+ days since rest (vanilla
    // PhantomSpawner: group 1 + rnd(difficulty + 1), size = days - 3)
    if (night && hostile < 70 && (s.tickN - (s.lastSleepTick || 0)) >= 72000 &&
      this.skyOpen(s.pos.x, s.pos.y + 1, s.pos.z) && this.rnd.nextInt(2) === 0) {
      const days = Math.floor(s.time / 24000);
      const size = Math.max(0, Math.min(64, days - 3));
      const n = 1 + this.rnd.nextInt((s.difficulty || 2) + 1);
      for (let k = 0; k < n && hostile < 70; k++) {
        this.spawnPhantom(s.pos.x + (this.rnd.nextFloat() - 0.5) * 20,
          s.pos.y + 18 + this.rnd.nextInt(6), s.pos.z + (this.rnd.nextFloat() - 0.5) * 20, size);
        hostile++;
      }
    }
  }

  trySpawnNether() {
    // the Nether: pigmen packs on netherrack, magma cubes anywhere dark,
    // ghasts in open air (flyers get their AI in N-3b(ii); they spawn now)
    const s = this.s;
    if (s.difficulty === 0) return;
    let hostile = 0;
    for (const m of this.list.values()) if (HOSTILE.has(m.type) || m.type === 57) hostile++;
    hostile += this.savedCountFor(-1).h;
    if (hostile >= 70) return;
    for (let i = 0; i < 3; i++) {
      const a = this.rnd.nextFloat() * Math.PI * 2;
      const r = 24 + this.rnd.nextFloat() * 20;
      const x = s.pos.x + Math.cos(a) * r, z = s.pos.z + Math.sin(a) * r;
      const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
      if (!s.chunks.has(s.key(cx, cz))) continue; // only in loaded chunks
      const gy = this.groundY(x, z, s.pos.y + 10);
      if (gy < 2 || gy > 200) continue;
      const surf = (s.getBlock(Math.floor(x), Math.floor(gy - 1), Math.floor(z)) >> 4);
      // Structure monster override (nether fortress piece boxes).
      const sovN = this._structureOverridesAt263(x, gy, z);
      const ovMonsterN = (sovN && typeof sovN.has === 'function') ? sovN.has('monster') : this._spawnOverrideAt263(sovN, 'monster');
      if (ovMonsterN && !ovMonsterN.empty && hostile < 70) {
        hostile += this._spawnOverridePack263(ovMonsterN, 'monster', x, gy, z, 70 - hostile);
      }
      const roll = this.rnd.nextFloat();
      if (ovMonsterN) {
        // override replaces the monster list inside the fortress piece
      } else if (surf === 112 && roll < 0.4) {
        // fortress crews walk the brickwork (vanilla): wither skeletons
        // (blazes also come from the deck spawners); pigmen below still
        // spawn on brick via the pack branch
        this.spawn(156, x, gy, z);
        hostile++;
      } else if (roll < 0.55 && (surf === 87 || surf === 88 || surf === 112)) {
        // pigman pack: 1-3 together (vanilla spawns in groups)
        const n = 1 + this.rnd.nextInt(3);
        for (let k = 0; k < n && hostile < 70; k++) {
          this.spawn(57, x + k * 1.5, gy, z);
          hostile++;
        }
      } else if (roll < 0.8 && (surf === 87 || surf === 88)) {
        this.spawn(62, x, gy, z);
        hostile++;
      } else if (roll >= 0.8) {
        this.spawn(56, x, s.pos.y + 4 + this.rnd.nextFloat() * 6, z);
        hostile++;
      }
      // 26.3 Nether natural spawns: striders on lava, hoglin/piglin packs
      // in crimson forest / nether wastes (fixture data).
      const nbio = this.biome263At(x, Math.floor(gy - 1), z);
      const nnat = nbio >= 0 ? NATURAL_SPAWNS263_BY_ID[nbio] : null;
      if (nnat) {
        if (Array.isArray(nnat.creature) && this.rnd.nextInt(100) < 22) {
          let ly = -1;
          for (let yy = Math.floor(gy) - 4; yy <= Math.floor(gy) + 2; yy++) {
            const sid = s.getBlock(Math.floor(x), yy, Math.floor(z)) >> 4;
            if (sid === 10 || sid === 11) { ly = yy; break; }
          }
          const y0 = ly >= 0 ? ly : gy;
          const cands = nnat.creature.filter((e) => { const r = spawnRule263(e.mob); return r && r.natural && this._ruleOk263(r, x, y0, z); });
          this._spawnNaturalPack263(cands, x, y0, z, 10);
        }
        if (!ovMonsterN && Array.isArray(nnat.monster) && hostile < 70 && this.rnd.nextInt(100) < 25) {
          const cands = nnat.monster.filter((e) => { const r = spawnRule263(e.mob); return r && r.natural && this._ruleOk263(r, x, gy, z); });
          hostile += this._spawnNaturalPack263(cands, x, gy, z, 70 - hostile);
        }
      }
    }
  }

  trySpawnEnd() {
    // the End: endermen on end stone, capped (vanilla-ish density)
    const s = this.s;
    if (s.difficulty === 0) return; // P9: Peaceful spawns nothing hostile
    let n = 0;
    for (const m of this.list.values()) if (m.type === 58) n++;
    { const sv = (this.savedMobs && this.savedMobs.get(1)) || this.s.savedMobs || []; for (const o of sv) if (o.type === 58) n++; }
    if (n >= 70) return;
    for (let i = 0; i < 3; i++) {
      const a = this.rnd.nextFloat() * Math.PI * 2;
      const r = 24 + this.rnd.nextFloat() * 20;
      const x = s.pos.x + Math.cos(a) * r, z = s.pos.z + Math.sin(a) * r;
      const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
      if (!s.chunks.has(s.key(cx, cz))) continue;
      const gy = this.groundY(x, z, s.pos.y + 10);
      if (gy < 2 || gy > 200) continue;
      if ((s.getBlock(Math.floor(x), Math.floor(gy - 1), Math.floor(z)) >> 4) === 121)
        this.spawn(58, x, gy, z);
    }
  }
}
