// vanilla26/item-tags263.js — 26.3 item-tag gameplay helpers.
//
// Reads the real 26.3 item tags (food, fuel, breed, plant, repair, tool,
// trimmable armor, bundles, beacon payments) and the item data components
// (cooking_fuel, food, consumable, enchantable, repairable) through tags263.
// Pure module: no server/world imports, safe in tests and in the singleplayer
// module bundle.
import {
  tag263, tagSet263, hasTag263, tagsOf263,
  fuelInfo263, fuelBurnTime263, fuelNames263, foodInfo263, foodNames263,
  villagerFood263, villagerFoodNames263,
  itemDefaults263, itemEnchantability263, repairItems263, canRepairWith263,
  toolComponent263,
} from './tags263.js';

const bare = (s) => String(s == null ? '' : s).replace(/^minecraft:/, '');

// ---- fuel (item cooking_fuel component + cooking tags) --------------------

/** Furnace burn ticks for a 26.3 item name. fast=true picks blast furnace/smoker. */
export function fuelBurnTimeFor263(itemName, fast = false) {
  return fuelBurnTime263(itemName, fast);
}
export function fuelInfoFor263(itemName) { return fuelInfo263(itemName); }
export function isFuelFor263(itemName) { return !!fuelInfo263(itemName); }
export function furnaceFuelItems263() { return fuelNames263(); }
/** Resolved items of a fuel-related item tag ('coals', 'furnace_minecart_fuel', 'furnace_fuel_bottom_takeable'). */
export function fuelTagItems263(tag) { return tag263('item', tag).slice(); }
/** Item left behind after burning this fuel, or null (lava bucket -> bucket). */
export function furnaceFuelRemainder263(itemName) {
  const n = bare(itemName);
  if (n === 'lava_bucket') return 'bucket';
  if (n === 'water_bucket') return 'bucket';
  return null;
}

// ---- food (food + consumable components) ----------------------------------

export const EFFECT_IDS263 = Object.freeze({
  speed: 1, slowness: 2, haste: 3, mining_fatigue: 4, strength: 5,
  instant_health: 6, instant_damage: 7, jump_boost: 8, nausea: 9,
  regeneration: 10, resistance: 11, fire_resistance: 12, water_breathing: 13,
  invisibility: 14, blindness: 15, night_vision: 16, hunger: 17, weakness: 18,
  poison: 19, wither: 20, health_boost: 21, absorption: 22, saturation: 23,
  glowing: 24, levitation: 25, luck: 26, unluck: 27, slow_falling: 28,
  conduit_power: 29, dolphins_grace: 30, bad_omen: 31, hero_of_the_village: 32,
  darkness: 33, trial_omen: 34, raid_omen: 35, wind_charged: 36,
  weaving: 37, oozing: 38, infested: 39,
});

function normalizeConsumeEffects(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw || typeof raw !== 'object') continue;
    const type = bare(raw.type || '');
    const probability = typeof raw.probability === 'number' ? raw.probability : 1;
    if (type === 'apply_effects') {
      const effects = [];
      for (const e of Array.isArray(raw.effects) ? raw.effects : []) {
        if (!e) continue;
        const effect = bare(e.id || e.effect || '');
        if (!effect) continue;
        effects.push({ effect, id: EFFECT_IDS263[effect] ?? null, amplifier: e.amplifier | 0, duration: e.duration | 0 });
      }
      if (effects.length) out.push({ type, probability, effects });
    } else if (type === 'remove_effects') {
      const names = (Array.isArray(raw.effects) ? raw.effects : [raw.effects]).map((x) => bare(x)).filter(Boolean);
      if (names.length) out.push({ type, probability, effects: names });
    } else if (type) {
      out.push({ type, probability });
    }
  }
  return out;
}

/** Food data for a 26.3 item name, or null when the item is not food. */
export function foodFor263(itemName) {
  const f = foodInfo263(itemName);
  if (!f) return null;
  const seconds = typeof f.consumeSeconds === 'number' ? f.consumeSeconds : 1.6;
  return {
    nutrition: f.nutrition | 0,
    saturation: f.saturation,
    canAlwaysEat: !!f.canAlwaysEat,
    consumeSeconds: seconds,
    consumeTicks: Math.round(seconds * 20),
    effects: normalizeConsumeEffects(f.effects),
  };
}
export function foodItems263() { return foodNames263(); }
export function canAlwaysEat263(itemName) {
  const f = foodInfo263(itemName);
  return !!(f && f.canAlwaysEat);
}
/** Flattened apply_effects list with this engine's 1.8 numeric effect ids. */
export function foodEffectEntries263(itemName) {
  const f = foodFor263(itemName);
  if (!f) return [];
  const out = [];
  for (const entry of f.effects) {
    if (entry.type !== 'apply_effects') continue;
    for (const e of entry.effects) {
      if (e.id === null) continue;
      out.push({ id: e.id, amplifier: e.amplifier, duration: e.duration, probability: entry.probability });
    }
  }
  return out;
}

// ---- breeding / temptation item tags --------------------------------------

// Mob name -> its 26.3 food tag. Vanilla Villager is not a tag: it uses the
// 26.3 villager_food item component (bread 4, carrot/potato/beetroot 1), so
// breedFoods263/isBreedFood263 special-case villagers with that real data.
export const BREED_TAGS263 = Object.freeze({
  pig: 'pig_food', sheep: 'sheep_food', cow: 'cow_food', chicken: 'chicken_food',
  wolf: 'wolf_food', cat: 'cat_food', ocelot: 'ocelot_food', rabbit: 'rabbit_food',
  horse: 'horse_food', donkey: 'horse_food', mule: 'horse_food',
  llama: 'llama_food', trader_llama: 'llama_food', turtle: 'turtle_food',
  panda: 'panda_food', fox: 'fox_food', bee: 'bee_food', goat: 'goat_food',
  camel: 'camel_food', camel_husk: 'camel_husk_food', armadillo: 'armadillo_food',
  axolotl: 'axolotl_food', frog: 'frog_food', hoglin: 'hoglin_food',
  happy_ghast: 'happy_ghast_food', nautilus: 'nautilus_food', parrot: 'parrot_food',
  strider: 'strider_food', sniffer: 'sniffer_food', sulfur_cube: 'sulfur_cube_food',
  zombie_horse: 'zombie_horse_food', mooshroom: 'cow_food',
});

// Real 26.3 villager_food component items and nutrition (no villager_food tag
// exists in the jar; ItemTags.VILLAGER_PLANTABLE_SEEDS is only for farmer
// planting).
export const VILLAGER_FOOD_ITEMS263 = Object.freeze(villagerFoodNames263());
export function villagerFoods263() { return villagerFoodNames263(); }
export function isVillagerFood263(itemName) { return villagerFood263(itemName) > 0; }
export function villagerFoodNutrition263(itemName) { return villagerFood263(itemName); }

// Mob name -> temptation item tag. Vanilla Animal temptation uses isFood() (the
// mob's food tag) unless a mob has a specific temptation/taming tag: horses,
// donkeys and mules use horse_tempt_items, llamas use llama_tempt_items,
// happy ghasts and striders have their own *_tempt_items, and an untamed adult
// nautilus uses nautilus_taming_items (tamed/baby nautilus uses nautilus_food).
// Tadpoles are tempted by frog_food via SensorType.FROG_TEMPTATIONS.
export const TEMPT_TAGS263 = Object.freeze({
  pig: 'pig_food', sheep: 'sheep_food', cow: 'cow_food', chicken: 'chicken_food',
  wolf: 'wolf_food', cat: 'cat_food', ocelot: 'ocelot_food', rabbit: 'rabbit_food',
  horse: 'horse_tempt_items', donkey: 'horse_tempt_items', mule: 'horse_tempt_items',
  llama: 'llama_tempt_items', trader_llama: 'llama_tempt_items', turtle: 'turtle_food',
  panda: 'panda_food', fox: 'fox_food', bee: 'bee_food', goat: 'goat_food',
  camel: 'camel_food', camel_husk: 'camel_husk_food', armadillo: 'armadillo_food',
  axolotl: 'axolotl_food', frog: 'frog_food', tadpole: 'frog_food', hoglin: 'hoglin_food',
  happy_ghast: 'happy_ghast_tempt_items', nautilus: 'nautilus_taming_items', parrot: 'parrot_food',
  strider: 'strider_tempt_items', sniffer: 'sniffer_food', sulfur_cube: 'sulfur_cube_food',
  zombie_horse: 'zombie_horse_food', mooshroom: 'cow_food',
});

export function loveFoodTagForMob263(mobName) {
  return BREED_TAGS263[bare(mobName)] || null;
}
/** Resolved breeding foods (26.3 item names) for a mob name. */
export function breedFoods263(mobName) {
  const n = bare(mobName);
  if (n === 'villager') return villagerFoodNames263();
  const t = BREED_TAGS263[n];
  return t ? tag263('item', t).slice() : [];
}
export function isBreedFood263(mobName, itemName) {
  const n = bare(mobName);
  if (n === 'villager') return villagerFood263(itemName) > 0;
  const t = BREED_TAGS263[n];
  return !!t && hasTag263('item', t, itemName);
}
/** Resolved temptation items for a mob name. */
export function temptItems263(mobName) {
  const t = TEMPT_TAGS263[bare(mobName)];
  return t ? tag263('item', t).slice() : [];
}
export function isTemptItem263(mobName, itemName) {
  const t = TEMPT_TAGS263[bare(mobName)];
  return !!t && hasTag263('item', t, itemName);
}
/** Exact AbstractNautilus.isFood: untamed adults use nautilus_taming_items, tamed/baby nautilus_food. */
export function isNautilusFood263(itemName, { tamed = false, baby = false } = {}) {
  return hasTag263('item', (!tamed && !baby) ? 'nautilus_taming_items' : 'nautilus_food', itemName);
}

// ---- planting --------------------------------------------------------------
export function plantableSeeds263() { return tag263('item', 'villager_plantable_seeds').slice(); }
export function isPlantableSeed263(itemName) { return hasTag263('item', 'villager_plantable_seeds', itemName); }
export function isEggItem263(itemName) { return hasTag263('item', 'eggs', itemName); }

// ---- tool / armor / item family helpers -----------------------------------

const TOOL_TAG_KINDS = [
  ['pickaxes', 'pickaxe'], ['axes', 'axe'], ['shovels', 'shovel'], ['hoes', 'hoe'], ['swords', 'sword'],
];
/** Tool class from the 26.3 item tags (pickaxes, axes, shovels, hoes, swords). */
export function toolKindFromTags263(itemName) {
  for (const [tag, kind] of TOOL_TAG_KINDS) if (hasTag263('item', tag, itemName)) return kind;
  return null;
}
export function toolItemsForTag263(tag) { return tag263('item', tag).slice(); }
/** True for shears: 26.3 has no shears item tag; shears is the item with shear tool rules. */
export function isShears263(itemName) {
  const n = bare(itemName);
  if (n === 'shears') return true;
  const tool = toolComponent263(n);
  return !!(tool && Array.isArray(tool.rules) && tool.rules.some((r) => r && typeof r.blocks === 'string' && /cobweb|shears_/.test(r.blocks)));
}
export function isTrimmableArmor263(itemName) { return hasTag263('item', 'trimmable_armor', itemName); }
export function isBundle263(itemName) { return hasTag263('item', 'bundles', itemName); }
export function isBeaconPayment263(itemName) { return hasTag263('item', 'beacon_payment_items', itemName); }
export function isSmeltsToGlass263(itemName) { return hasTag263('item', 'smelts_to_glass', itemName); }
export function isEnchantableItem263(itemName) { return itemEnchantability263(itemName) > 0; }
export function itemTagsOf263(itemName) { return tagsOf263('item', itemName).slice(); }

export { repairItems263, canRepairWith263, itemEnchantability263, itemDefaults263 };

export default {
  EFFECT_IDS263, BREED_TAGS263, TEMPT_TAGS263,
  fuelBurnTimeFor263, fuelInfoFor263, isFuelFor263, furnaceFuelItems263, fuelTagItems263,furnaceFuelRemainder263,
  foodFor263, foodItems263, canAlwaysEat263, foodEffectEntries263,
  loveFoodTagForMob263, breedFoods263, isBreedFood263, temptItems263, isTemptItem263,
  VILLAGER_FOOD_ITEMS263, villagerFoods263, isVillagerFood263, villagerFoodNutrition263,
  isNautilusFood263, plantableSeeds263, isPlantableSeed263, isEggItem263,
  toolKindFromTags263, toolItemsForTag263, isShears263, isTrimmableArmor263, isBundle263,
  isBeaconPayment263, isSmeltsToGlass263, isEnchantableItem263, itemTagsOf263,
  repairItems263, canRepairWith263, itemEnchantability263, itemDefaults263,
};
