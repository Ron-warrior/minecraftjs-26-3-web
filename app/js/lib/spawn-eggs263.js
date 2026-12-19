// spawn-eggs263.js — spawn egg item resolution shared by the local server and
// the client interaction code.
//
// The live engine uses 1.8-shaped stacks ({id, damage}). There are two spawn
// egg forms:
//   * legacy base egg: item id 383, damage = legacy mob type id (50..159);
//   * named 26.3 egg rows: item ids 6158..6245 from app/data/items.json, e.g.
//     6191 = allay_spawn_egg. These rows are what creative tabs and /give use.
// Both resolve to the same legacy mob type id used by mobs.js, so the server
// spawns a real 26.3 entity and the client can recognise the egg use.
//
// This module is dependency-free (no imports) so both the core browser page
// and the singleplayer module bundle can import it without crossing the
// js/modules/shared.js boundary.

// Legacy mob type id -> 26.3 EntityType registry id (from app/data/mc263-entities.json)
// for every mob that owns a real 26.3 named spawn egg.
export const ENTITY_263_BY_LEGACY = Object.freeze({
  50: 32, 51: 118, 52: 127, 54: 154, 55: 120, 56: 58, 57: 158, 58: 42, 59: 22, 60: 117,
  61: 14, 62: 81, 63: 44, 64: 149, 65: 10, 66: 148, 67: 43, 68: 64, 69: 115, 90: 101,
  91: 114, 92: 30, 93: 26, 94: 130, 95: 152, 96: 87, 97: 124, 98: 92, 99: 71, 100: 67,
  101: 111, 102: 141, 103: 39, 104: 100, 105: 27, 106: 113, 107: 110, 108: 140, 109: 36, 110: 68,
  111: 131, 112: 105, 113: 144, 114: 47, 115: 142, 116: 79, 117: 99, 118: 155, 119: 37, 120: 143,
  121: 2, 122: 4, 123: 7, 124: 11, 125: 16, 126: 17, 127: 19, 128: 20, 129: 21, 130: 28,
  131: 31, 132: 41, 133: 55, 134: 56, 135: 59, 136: 62, 137: 63, 138: 65, 140: 88, 141: 89,
  142: 97, 143: 98, 144: 102, 145: 103, 146: 104, 147: 112, 148: 119, 149: 122, 150: 132, 151: 133,
  152: 134, 153: 138, 154: 145, 155: 146, 156: 150, 157: 153, 158: 156, 159: 157,
});

export const SPAWN_EGG_ITEM_ID = 383;
export const NAMED_SPAWN_EGG_FIRST_ID = 6158;

// Legacy mob type ids for every 26.3 spawn egg item name (bare mob name).
// Kept in sync with LEGACY_MOB_ENTITY263 in entities-live263.js.
export const LEGACY_SPAWN_EGG_TYPES = Object.freeze({
  creeper: 50, skeleton: 51, spider: 52, zombie: 54, slime: 55, ghast: 56,
  zombified_piglin: 57, enderman: 58, cave_spider: 59, silverfish: 60, blaze: 61,
  magma_cube: 62, ender_dragon: 63, wither: 64, bat: 65, witch: 66, endermite: 67,
  guardian: 68, shulker: 69, pig: 90, sheep: 91, cow: 92, chicken: 93, squid: 94,
  wolf: 95, mooshroom: 96, snow_golem: 97, ocelot: 98, iron_golem: 99, horse: 100,
  rabbit: 101, turtle: 102, drowned: 103, phantom: 104, cod: 105, salmon: 106,
  pufferfish: 107, tropical_fish: 108, dolphin: 109, husk: 110, stray: 111,
  polar_bear: 112, vindicator: 113, evoker: 114, vex: 115, llama: 116, parrot: 117,
  zombie_horse: 118, donkey: 119, villager: 120,
  allay: 121, armadillo: 122, axolotl: 123, bee: 124, bogged: 125, breeze: 126,
  camel: 127, camel_husk: 128, cat: 129, copper_golem: 130, creaking: 131,
  elder_guardian: 132, fox: 133, frog: 134, happy_ghast: 135, glow_squid: 136,
  goat: 137, hoglin: 138, illusioner: 139, mule: 140, nautilus: 141, panda: 142,
  parched: 143, piglin: 144, piglin_brute: 145, pillager: 146, ravager: 147,
  skeleton_horse: 148, sniffer: 149, strider: 150, sulfur_cube: 151, tadpole: 152,
  trader_llama: 153, wandering_trader: 154, warden: 155, wither_skeleton: 156,
  zoglin: 157, zombie_nautilus: 158, zombie_villager: 159,
});

// Item row ids 6158..6245 from app/data/items.json, in row order.
export const NAMED_SPAWN_EGG_ORDER = Object.freeze([
  'chicken', 'cow', 'pig', 'sheep', 'camel', 'donkey', 'horse', 'mule', 'cat',
  'parrot', 'wolf', 'armadillo', 'bat', 'bee', 'fox', 'goat', 'llama', 'ocelot',
  'panda', 'polar_bear', 'rabbit', 'axolotl', 'cod', 'dolphin', 'frog',
  'glow_squid', 'nautilus', 'pufferfish', 'salmon', 'squid', 'tadpole',
  'tropical_fish', 'turtle', 'allay', 'mooshroom', 'sniffer', 'sulfur_cube',
  'copper_golem', 'iron_golem', 'snow_golem', 'trader_llama', 'villager',
  'wandering_trader', 'bogged', 'camel_husk', 'drowned', 'husk', 'parched',
  'skeleton', 'skeleton_horse', 'stray', 'wither', 'wither_skeleton', 'zombie',
  'zombie_horse', 'zombie_nautilus', 'zombie_villager', 'cave_spider', 'spider',
  'breeze', 'creaking', 'creeper', 'elder_guardian', 'guardian', 'phantom',
  'silverfish', 'slime', 'warden', 'witch', 'evoker', 'pillager', 'ravager',
  'vindicator', 'vex', 'blaze', 'ghast', 'happy_ghast', 'hoglin', 'magma_cube',
  'piglin', 'piglin_brute', 'strider', 'zoglin', 'zombified_piglin',
  'ender_dragon', 'enderman', 'endermite', 'shulker',
]);

function namedRow(rowId, name) {
  const type = LEGACY_SPAWN_EGG_TYPES[name] | 0;
  const row = {
    rowId,
    name,
    egg: name + '_spawn_egg',
    type,
  };
  Object.defineProperty(row, 'entity263Id', {
    enumerable: true,
    get() { return ENTITY_263_BY_LEGACY[type] ?? null; },
  });
  return Object.freeze(row);
}

// Named 26.3 egg item row id -> { rowId, name, egg, type, entity263Id }.
export const NAMED_SPAWN_EGG_ROWS = Object.freeze(Object.fromEntries(
  NAMED_SPAWN_EGG_ORDER.map((name, i) => [NAMED_SPAWN_EGG_FIRST_ID + i, namedRow(NAMED_SPAWN_EGG_FIRST_ID + i, name)])
));

const ROW_BY_LEGACY_TYPE = (() => {
  const out = new Map();
  for (const row of Object.values(NAMED_SPAWN_EGG_ROWS)) out.set(row.type, row);
  return out;
})();

// Legacy mob type id -> named egg row (or null).
export function namedEggRowForLegacy(type) {
  return ROW_BY_LEGACY_TYPE.get(type | 0) || null;
}

// Bare 26.3 spawn egg item name for a legacy mob type (e.g. 155 -> 'warden_spawn_egg').
export function spawnEggItemNameForLegacy(type) {
  return ROW_BY_LEGACY_TYPE.get(type | 0)?.egg || null;
}

// Named egg item row id -> legacy mob type id (0 when not a named egg).
export function namedEggLegacyType(itemId) {
  const row = NAMED_SPAWN_EGG_ROWS[itemId | 0];
  return row ? row.type : 0;
}

// All legacy types that have a real 26.3 egg item (base egg meta or named row).
const LEGACY_SPAWN_EGG_TYPES_BY_TYPE = new Set(Object.values(LEGACY_SPAWN_EGG_TYPES));

// Base egg item 383 (damage = mob type) or a named 26.3 egg row id -> legacy
// mob type id. Returns 0 for non-egg items or an empty base egg.
export function legacyTypeForEggItem(itemId, damage = 0) {
  const id = itemId | 0;
  if (id === SPAWN_EGG_ITEM_ID) {
    const t = damage | 0;
    return LEGACY_SPAWN_EGG_TYPES_BY_TYPE.has(t) ? t : 0;
  }
  const row = NAMED_SPAWN_EGG_ROWS[id];
  return row ? row.type : 0;
}

export function isSpawnEggItem(itemId, damage = 0) {
  return legacyTypeForEggItem(itemId, damage) !== 0;
}

const api = {
  SPAWN_EGG_ITEM_ID, NAMED_SPAWN_EGG_FIRST_ID, ENTITY_263_BY_LEGACY,
  LEGACY_SPAWN_EGG_TYPES, NAMED_SPAWN_EGG_ORDER, NAMED_SPAWN_EGG_ROWS,
  namedEggRowForLegacy, spawnEggItemNameForLegacy, namedEggLegacyType,
  legacyTypeForEggItem, isSpawnEggItem,
};
export default api;
