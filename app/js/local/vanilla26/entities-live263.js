// entities-live263.js — live 26.3 entity IDs and data for mobs, item drops and
// projectile entities.
//
// The live authoritative server still keys mobs/drops/projectiles by legacy
// 1.8 type ids for save and wire compatibility. This module is the single
// lookup from those legacy ids to real 26.3 EntityType registry entries
// (name, registry id, width, height, category) and to real 26.3 item/entity
// data. Registry data comes from app/data/mc263-entities.json via
// entities263.js (initialised by initIds263 or initEntitiesLive263).
//
// Call initEntitiesLive263({ entities263 }) once in Node (or rely on
// initIds263({ entities263 })).
import {
  initEntities263, getEntity263, getEntity263ByName,
} from '../../world/entities263.js';
import {
  entityName263, entityId263, entityLegacyFrom263, item263Data, itemName263,
} from '../../world/ids263.js';


export function initEntitiesLive263(opts = {}) {
  const data = opts.entities263 || opts.entities;
  if (data) {
    initEntities263(data);
  } else if (getEntity263(0)) {
  }
  refreshEntitiesLive263();
  return api;
}

// Legacy 1.8 mob type id -> 26.3 bare entity registry name. Covers the full
// live roster (mobs.js T table, spawn eggs and boss/special mobs).
export const LEGACY_MOB_ENTITY263 = Object.freeze({
  50: 'creeper', 51: 'skeleton', 52: 'spider', 53: 'giant', 54: 'zombie',
  55: 'slime', 56: 'ghast', 57: 'zombified_piglin', 58: 'enderman',
  59: 'cave_spider', 60: 'silverfish', 61: 'blaze', 62: 'magma_cube',
  63: 'ender_dragon', 64: 'wither', 65: 'bat', 66: 'witch', 67: 'endermite',
  68: 'guardian', 69: 'shulker', 90: 'pig', 91: 'sheep', 92: 'cow',
  93: 'chicken', 94: 'squid', 95: 'wolf', 96: 'mooshroom', 97: 'snow_golem',
  98: 'ocelot', 99: 'iron_golem', 100: 'horse', 101: 'rabbit', 102: 'turtle',
  103: 'drowned', 104: 'phantom', 105: 'cod', 106: 'salmon', 107: 'pufferfish',
  108: 'tropical_fish', 109: 'dolphin', 110: 'husk', 111: 'stray',
  112: 'polar_bear', 113: 'vindicator', 114: 'evoker', 115: 'vex',
  116: 'llama', 117: 'parrot', 118: 'zombie_horse', 119: 'donkey',
  120: 'villager',
  // Parity-audit 26.3 mobs (legacy type ids 121..159).
  121: 'allay', 122: 'armadillo', 123: 'axolotl', 124: 'bee', 125: 'bogged',
  126: 'breeze', 127: 'camel', 128: 'camel_husk', 129: 'cat', 130: 'copper_golem',
  131: 'creaking', 132: 'elder_guardian', 133: 'fox', 134: 'frog',
  135: 'happy_ghast', 136: 'glow_squid', 137: 'goat', 138: 'hoglin',
  139: 'illusioner', 140: 'mule', 141: 'nautilus', 142: 'panda', 143: 'parched',
  144: 'piglin', 145: 'piglin_brute', 146: 'pillager', 147: 'ravager',
  148: 'skeleton_horse', 149: 'sniffer', 150: 'strider', 151: 'sulfur_cube',
  152: 'tadpole', 153: 'trader_llama', 154: 'wandering_trader', 155: 'warden',
  156: 'wither_skeleton', 157: 'zoglin', 158: 'zombie_nautilus', 159: 'zombie_villager',
});

const LEGACY_MOB_NAME263 = (() => {
  const out = {};
  for (const [type, name] of Object.entries(LEGACY_MOB_ENTITY263)) out[name] = Number(type);
  return out;
})();

// Legacy browsing fallback sizes (used only when the 26.3 registry entry is
// missing, e.g. an uninitialised registry during an early boot path).
const LEGACY_SIZE_FALLBACK = {
  50: { width: 0.6, height: 1.7 }, 51: { width: 0.6, height: 1.99 },
  52: { width: 1.4, height: 0.9 }, 53: { width: 3.6, height: 12 },
  54: { width: 0.6, height: 1.95 }, 55: { width: 0.52, height: 0.52 },
  56: { width: 4, height: 4 }, 57: { width: 0.6, height: 1.95 },
  58: { width: 0.6, height: 2.9 }, 59: { width: 0.7, height: 0.5 },
  60: { width: 0.4, height: 0.3 }, 61: { width: 0.6, height: 1.8 },
  62: { width: 0.52, height: 0.52 }, 63: { width: 16, height: 8 },
  64: { width: 0.9, height: 3.5 }, 65: { width: 0.5, height: 0.9 },
  66: { width: 0.6, height: 1.95 }, 67: { width: 0.4, height: 0.3 },
  68: { width: 0.85, height: 0.85 }, 69: { width: 1, height: 1 },
  90: { width: 0.9, height: 0.9 }, 91: { width: 0.9, height: 1.3 },
  92: { width: 0.9, height: 1.4 }, 93: { width: 0.4, height: 0.7 },
  94: { width: 0.8, height: 0.8 }, 95: { width: 0.6, height: 0.85 },
  96: { width: 0.9, height: 1.4 }, 97: { width: 0.7, height: 1.9 },
  98: { width: 0.6, height: 0.7 }, 99: { width: 1.4, height: 2.7 },
  100: { width: 1.3964844, height: 1.6 }, 101: { width: 0.49, height: 0.6 },
  102: { width: 1.2, height: 0.4 }, 103: { width: 0.6, height: 1.95 },
  104: { width: 0.9, height: 0.5 }, 105: { width: 0.5, height: 0.3 },
  106: { width: 0.7, height: 0.4 }, 107: { width: 0.7, height: 0.7 },
  108: { width: 0.5, height: 0.4 }, 109: { width: 0.9, height: 0.6 },
  110: { width: 0.6, height: 1.95 }, 111: { width: 0.6, height: 1.99 },
  112: { width: 1.4, height: 1.4 }, 113: { width: 0.6, height: 1.95 },
  114: { width: 0.6, height: 1.95 }, 115: { width: 0.4, height: 0.8 },
  116: { width: 0.9, height: 1.87 }, 117: { width: 0.5, height: 0.9 },
  118: { width: 1.3964844, height: 1.6 }, 119: { width: 1.3964844, height: 1.5 },
  120: { width: 0.6, height: 1.95 },
  121: { width: 0.35, height: 0.6 }, 122: { width: 0.7, height: 0.65 },
  123: { width: 0.75, height: 0.42 }, 124: { width: 0.55, height: 0.5 },
  125: { width: 0.6, height: 1.99 }, 126: { width: 0.6, height: 1.77 },
  127: { width: 1.7, height: 2.375 }, 128: { width: 1.7, height: 2.375 },
  129: { width: 0.6, height: 0.7 }, 130: { width: 0.49, height: 0.98 },
  131: { width: 0.9, height: 2.7 }, 132: { width: 1.9975, height: 1.9975 },
  133: { width: 0.6, height: 0.7 }, 134: { width: 0.5, height: 0.5 },
  135: { width: 4, height: 4 }, 136: { width: 0.8, height: 0.8 },
  137: { width: 0.9, height: 1.3 }, 138: { width: 1.3964844, height: 1.4 },
  139: { width: 0.6, height: 1.95 }, 140: { width: 1.3964844, height: 1.6 },
  141: { width: 0.875, height: 0.95 }, 142: { width: 1.3, height: 1.25 },
  143: { width: 0.6, height: 1.99 }, 144: { width: 0.6, height: 1.95 },
  145: { width: 0.6, height: 1.95 }, 146: { width: 0.6, height: 1.95 },
  147: { width: 1.95, height: 2.2 }, 148: { width: 1.3964844, height: 1.6 },
  149: { width: 1.9, height: 1.75 }, 150: { width: 0.9, height: 1.7 },
  151: { width: 0.49, height: 0.49 }, 152: { width: 0.4, height: 0.3 },
  153: { width: 0.9, height: 1.87 }, 154: { width: 0.6, height: 1.95 },
  155: { width: 0.9, height: 2.9 }, 156: { width: 0.7, height: 2.4 },
  157: { width: 1.3964844, height: 1.4 }, 158: { width: 0.875, height: 0.95 },
  159: { width: 0.6, height: 1.95 },
};

function bare(name) { return String(name || '').replace(/^minecraft:/, ''); }
function full(name) { return 'minecraft:' + bare(name); }

function entryFromName(name) {
  const b = bare(name);
  const e = getEntity263ByName(b);
  if (!e) return null;
  return {
    name: e.name, fullName: 'minecraft:' + e.name, id: e.id,
    width: e.width, height: e.height, category: e.category || null,
    type: e.type || null,
  };
}

// Legacy mob type -> 26.3 EntityType data.
export function mobType263(legacyType) {
  const type = legacyType | 0;
  const name = LEGACY_MOB_ENTITY263[type] || bare(entityName263(type) || '');
  if (!name) return null;
  const e = entryFromName(name);
  if (e) return { ...e, networkId: e.id };
  // Registry not initialised: still give the canonical name/id from ids263.
  const id = entityId263(type);
  if (id === null && !name) return null;
  return {
    name, fullName: full(name), id, networkId: id,
    width: LEGACY_SIZE_FALLBACK[type]?.width ?? null,
    height: LEGACY_SIZE_FALLBACK[type]?.height ?? null,
    category: null, type: null,
  };
}

export function legacyTypeFromMob263(name) {
  const b = bare(name);
  if (Object.prototype.hasOwnProperty.call(LEGACY_MOB_NAME263, b)) return LEGACY_MOB_NAME263[b];
  const inv = entityLegacyFrom263(b);
  return inv === null ? null : inv;
}

export function mobDimensions263(legacyType) {
  const type = legacyType | 0;
  const e = mobType263(type);
  if (e && Number.isFinite(e.width) && Number.isFinite(e.height)) return { width: e.width, height: e.height };
  const fb = LEGACY_SIZE_FALLBACK[type];
  return fb ? { width: fb.width, height: fb.height } : null;
}

// ---- item drop entity -------------------------------------------------------
// The registry can be initialised after this module is imported (ES module
// evaluation order), so the exported maps are filled by refreshEntitiesLive263()
// on init and lazily on first use.
export const ITEM_ENTITY263 = { name: 'item', fullName: 'minecraft:item', id: 72, width: 0.25, height: 0.25 };

export function itemEntity263Name() {
  return ITEM_ENTITY263.fullName;
}

// ---- projectile entities ----------------------------------------------------
const PROJECTILE_NAMES = [
  'arrow', 'spectral_arrow', 'snowball', 'egg', 'ender_pearl', 'splash_potion',
  'lingering_potion', 'firework_rocket', 'trident', 'experience_bottle',
  'eye_of_ender', 'dragon_fireball', 'fireball', 'small_fireball',
  'wither_skull', 'shulker_bullet', 'wind_charge', 'breeze_wind_charge',
  'fishing_bobber', 'llama_spit', 'item', 'experience_orb', 'tnt',
  'falling_block', 'lightning_bolt',
];

// Kernel kind indexes from rustcore/src/entity.rs (P_KIND): 0 arrow,
// 1 snowball, 2 egg, 3 pear, 4 potion, 5 rocket.
const KERNEL_KIND_NAMES = ['arrow', 'snowball', 'egg', 'ender_pearl', 'splash_potion', 'firework_rocket'];

// Common 1.8 spawn_entity object type ids used by server.js sends.
const LEGACY_OBJECT_TYPE_NAMES = {
  2: 'item', 1: 'boat', 60: 'arrow', 61: 'snowball', 62: 'egg',
  63: 'fireball', 64: 'small_fireball', 65: 'ender_pearl',
  66: 'wither_skull', 67: 'shulker_bullet', 68: 'llama_spit',
  70: 'falling_block', 71: 'item_frame', 72: 'eye_of_ender',
  73: 'splash_potion', 75: 'unknown', 76: 'firework_rocket',
  77: 'leash_knot', 78: 'armor_stand', 79: 'end_crystal',
  90: 'fishing_bobber', 91: 'spectral_arrow',
};

export const PROJECTILE_ENTITY263 = {};

export function refreshEntitiesLive263() {
  const it = getEntity263ByName('item');
  if (it) {
    ITEM_ENTITY263.name = 'item';
    ITEM_ENTITY263.fullName = 'minecraft:item';
    ITEM_ENTITY263.id = it.id;
    ITEM_ENTITY263.width = it.width;
    ITEM_ENTITY263.height = it.height;
  }
  for (const name of PROJECTILE_NAMES) {
    const e = entryFromName(name);
    if (e) PROJECTILE_ENTITY263[name] = Object.freeze(e);
  }
  return api;
}

// Resolve a projectile kind: kernel index (0..5), 1.8 object type id, or a
// 26.3/legacy name. Returns the 26.3 entity registry entry or null.
export function projectileKind263(kindOrName) {
  if (!Object.keys(PROJECTILE_ENTITY263).length && getEntity263(0)) refreshEntitiesLive263();
  if (typeof kindOrName === 'string') {
    const b = bare(kindOrName);
    if (PROJECTILE_ENTITY263[b]) return PROJECTILE_ENTITY263[b];
    const n = entityName263(Number(kindOrName));
    if (n) return entryFromName(n);
    const e = entryFromName(b);
    return e || null;
  }
  const n = kindOrName | 0;
  // Kernel indexes first.
  if (n >= 0 && n < KERNEL_KIND_NAMES.length) {
    const e = PROJECTILE_ENTITY263[KERNEL_KIND_NAMES[n]];
    if (e) return e;
  }
  // Legacy spawn_entity object type ids.
  const legacyName = LEGACY_OBJECT_TYPE_NAMES[n];
  if (legacyName && PROJECTILE_ENTITY263[legacyName]) return PROJECTILE_ENTITY263[legacyName];
  // Legacy mob-type style ids passed in by callers.
  const entName = LEGACY_MOB_ENTITY263[n];
  if (entName) return PROJECTILE_ENTITY263[entName] || entryFromName(entName);
  return null;
}

// Item stack (legacy {id, damage}) -> real 26.3 item identity + item entity.
export function itemDrop263(item) {
  if (!Object.keys(PROJECTILE_ENTITY263).length && getEntity263(0)) refreshEntitiesLive263();
  const id = item && item.id !== undefined ? item.id : item;
  const damage = item && item.damage !== undefined ? item.damage : 0;
  const data = item263Data(id, damage);
  return {
    itemId: data.id263,
    name: data.name,
    fullName: data.fullName,
    stackSize: data.stackSize,
    entity: ITEM_ENTITY263,
  };
}

export function mobLoot263DropName(legacyItemId, damage = 0) {
  return itemName263(legacyItemId, damage);
}

export function validateLiveEntities263() {
  if (getEntity263(0)) refreshEntitiesLive263();
  const errors = [];
  for (const [type, name] of Object.entries(LEGACY_MOB_ENTITY263)) {
    const e = getEntity263ByName(name);
    if (!e) { errors.push(`legacy mob ${type} -> unknown 26.3 entity ${name}`); continue; }
    if (entityId263(Number(type)) !== e.id) errors.push(`legacy mob ${type} id mismatch`);
    if (entityName263(Number(type)) !== 'minecraft:' + name) errors.push(`legacy mob ${type} name mismatch`);
  }
  for (const name of PROJECTILE_NAMES) {
    if (!getEntity263ByName(name)) errors.push(`projectile ${name} missing from 26.3 entities`);
  }
  if (!getEntity263ByName('item')) errors.push('item entity missing from 26.3 entities');
  if (itemEntity263Name() !== 'minecraft:item') errors.push('item entity name mismatch');
  return { ok: errors.length === 0, errors };
}

const api = {
  initEntitiesLive263, LEGACY_MOB_ENTITY263, ITEM_ENTITY263, PROJECTILE_ENTITY263,
  mobType263, legacyTypeFromMob263, mobDimensions263, itemEntity263Name,
  projectileKind263, itemDrop263, mobLoot263DropName, validateLiveEntities263,
};
// If another module already initialised entities263 before this import ran.
if (getEntity263(0)) refreshEntitiesLive263();
export default api;
