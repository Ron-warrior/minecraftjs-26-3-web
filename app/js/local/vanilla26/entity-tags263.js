// vanilla26/entity-tags263.js — pure 26.3 entity_type tag helpers.
//
// All lookups work on bare 26.3 entity names ("zombie", "cave_spider", ...)
// and read the real 26.3 tags extracted from data/minecraft/tags/entity_type
// (49 tags, see tags263.js). No server or world imports; unknown names simply
// return false. Legacy mob type ids are mapped to these names by the caller
// (entities-live263.js LEGACY_MOB_ENTITY263 / mobEntityName263).
//
// Three tags named in older checklists do not exist in the 26.3 jar:
//   * "bee"                 -> no entity tag; use beehive_inhabitors for bees
//   * "not_scary_for_piglins" -> not shipped; the real tag is not_scary_for_pufferfish
//   * "warden_enemy"        -> not shipped; no entity tag lists warden enemies
// Real names that differ from the brief: skeletons (not skeleton),
// freeze_hurts_extra_types, freeze_immune_entity_types, sensitive_to_*.
import { bare263Tag, tag263, hasTag263, tagsOf263, listTags263 } from './tags263.js';

/** The 49 real 26.3 entity_type tags. */
export const ENTITY_TAG_NAMES263 = Object.freeze(listTags263('entity_type'));

/** Names from the brief that the 26.3 jar does not ship (kept explicit). */
export const BUILTIN_MISSING_ENTITY_TAGS263 = Object.freeze(['bee', 'not_scary_for_piglins', 'warden_enemy']);

/** True when the bare/namespaced 26.3 entity name is a member of `tag`. */
export function entityHasTag263(entityName, tag) {
  const n = bare263Tag(entityName);
  if (!n) return false;
  return hasTag263('entity_type', tag, n);
}

/** Sorted member names of an entity_type tag. */
export function entitiesInTag263(tag) {
  return tag263('entity_type', tag).slice().sort();
}

/** Sorted entity_type tags that contain this entity name. */
export function entityTags263(entityName) {
  return tagsOf263('entity_type', bare263Tag(entityName)).slice();
}

const pred = (tag) => (name) => entityHasTag263(name, tag);

// ---- damage / combat tags --------------------------------------------------
export const isUndead263 = pred('undead');
export const isSkeleton263 = pred('skeletons');
export const isZombie263 = pred('zombies');
export const isArthropod263 = pred('arthropod');
export const isSmiteSensitive263 = pred('sensitive_to_smite');
export const isBaneSensitive263 = pred('sensitive_to_bane_of_arthropods');
export const isImpalingSensitive263 = pred('sensitive_to_impaling');
export const isAquatic263 = pred('aquatic');
export const isRaider263 = pred('raiders');
export const isIllager263 = pred('illager');
export const isIllagerFriend263 = pred('illager_friends');
export const isWitherFriend263 = pred('wither_friends');
export const isAxolotlAlwaysHostile263 = pred('axolotl_always_hostiles');
export const isAxolotlHuntTarget263 = pred('axolotl_hunt_targets');
export const isNautilusHostile263 = pred('nautilus_hostiles');
export const isIgnoredByPoisonAndRegen263 = pred('ignores_poison_and_regen');
export const isInvertedHealing263 = pred('inverted_healing_and_harm');
export const isNotScaryForPufferfish263 = pred('not_scary_for_pufferfish');
export const isImmuneToInfested263 = pred('immune_to_infested');
export const isImmuneToOozing263 = pred('immune_to_oozing');
export const isDeflectsProjectiles263 = pred('deflects_projectiles');
export const isRedirectableProjectile263 = pred('redirectable_projectile');
export const hasNoAngerFromWindCharge263 = pred('no_anger_from_wind_charge');
export const isImpactProjectile263 = pred('impact_projectiles');
export const isArrow263 = pred('arrows');
export const isNotAffectedByGeysers263 = pred('not_affected_by_geysers');

// ---- movement / environment tags ------------------------------------------
export const isFallDamageImmune263 = pred('fall_damage_immune');
export const isFreezeHurtExtra263 = pred('freeze_hurts_extra_types');
export const isFreezeImmune263 = pred('freeze_immune_entity_types');
export const canBreatheUnderWater263 = pred('can_breathe_under_water');
export const isPowderSnowWalkable263 = pred('powder_snow_walkable_mobs');
export const isDismountsUnderwater263 = pred('dismounts_underwater');
export const canFloatWhileRidden263 = pred('can_float_while_ridden');
export const canTurnInBoats263 = pred('can_turn_in_boats');
export const isNonControllingRider263 = pred('non_controlling_rider');
export const cannotBePushedOntoBoats263 = pred('cannot_be_pushed_onto_boats');
export const cannotBeDismountedByItemUsage263 = pred('cannot_be_dismounted_by_item_usage');
export const isBurnInDaylight263 = pred('burn_in_daylight');

// ---- vehicles / equipment / interaction tags ------------------------------
export const isBoat263 = pred('boat');
export const isBeehiveInhabitor263 = pred('beehive_inhabitors');
export const canWearHorseArmor263 = pred('can_wear_horse_armor');
export const canWearNautilusArmor263 = pred('can_wear_nautilus_armor');
export const canEquipSaddle263 = pred('can_equip_saddle');
export const canEquipHarness263 = pred('can_equip_harness');
export const cannotBeAgeLocked263 = pred('cannot_be_age_locked');
export const isFollowableFriendlyMob263 = pred('followable_friendly_mobs');
export const acceptsIronGolemGift263 = pred('accepts_iron_golem_gift');
export const isCandidateForIronGolemGift263 = pred('candidate_for_iron_golem_gift');
export const isFrogFood263 = pred('frog_food');

// ---- gameplay semantics that read the tags --------------------------------
/** Smite bonus damage applies only to sensitive_to_smite (undead) mobs. */
export const smiteBonusApplies263 = isSmiteSensitive263;
/** Bane of Arthropods bonus damage applies to sensitive_to_bane_of_arthropods. */
export const baneBonusApplies263 = isBaneSensitive263;
/** Impaling bonus damage applies to sensitive_to_impaling (aquatic) mobs. */
export const impalingBonusApplies263 = isImpalingSensitive263;
/** Undead mobs are healed by Harm and hurt by Heal (inverted_healing_and_harm). */
export const healsFromHarm263 = isInvertedHealing263;
/** Raid / bad omen affected mobs. */
export const affectedByRaids263 = isRaider263;
/** Mobs that splash/rain extinguish (burn_in_daylight). */
export const burnsInDaylight263 = isBurnInDaylight263;

export default {
  ENTITY_TAG_NAMES263, BUILTIN_MISSING_ENTITY_TAGS263,
  entityHasTag263, entitiesInTag263, entityTags263,
  isUndead263, isSkeleton263, isZombie263, isArthropod263, isSmiteSensitive263,
  isBaneSensitive263, isImpalingSensitive263, isAquatic263, isRaider263, isIllager263,
  isIllagerFriend263, isWitherFriend263, isAxolotlAlwaysHostile263, isAxolotlHuntTarget263,
  isNautilusHostile263, isIgnoredByPoisonAndRegen263, isInvertedHealing263,
  isNotScaryForPufferfish263, isImmuneToInfested263, isImmuneToOozing263,
  isDeflectsProjectiles263, isRedirectableProjectile263, hasNoAngerFromWindCharge263,
  isImpactProjectile263, isArrow263, isNotAffectedByGeysers263, isFallDamageImmune263,
  isFreezeHurtExtra263, isFreezeImmune263, canBreatheUnderWater263,
  isPowderSnowWalkable263, isDismountsUnderwater263, canFloatWhileRidden263,
  canTurnInBoats263, isNonControllingRider263, cannotBePushedOntoBoats263,
  cannotBeDismountedByItemUsage263, isBurnInDaylight263, isBoat263, isBeehiveInhabitor263,
  canWearHorseArmor263, canWearNautilusArmor263, canEquipSaddle263, canEquipHarness263,
  cannotBeAgeLocked263, isFollowableFriendlyMob263, acceptsIronGolemGift263,
  isCandidateForIronGolemGift263, isFrogFood263, smiteBonusApplies263, baneBonusApplies263,
  impalingBonusApplies263, healsFromHarm263, affectedByRaids263, burnsInDaylight263,
};
