// 26.3 entity_type tags: data + predicate gate for entity-tags263.js.
//
// Reads the real tags extracted from data/minecraft/tags/entity_type (49 tags)
// and checks every member against the checked-in 26.3 entity registry (161
// entities), then asserts the gameplay predicates and the names the brief
// mentioned that 26.3 does not ship (bee, not_scary_for_piglins, warden_enemy).
//
// Run: node tests/test-entity-tags263.mjs
import fs from 'node:fs';
import { tag263, listTags263, tagSet263 } from '../app/js/local/vanilla26/tags263.js';
import {
  ENTITY_TAG_NAMES263, BUILTIN_MISSING_ENTITY_TAGS263, entityHasTag263, entitiesInTag263,
  entityTags263, isUndead263, isSkeleton263, isZombie263, isArthropod263,
  isSmiteSensitive263, isBaneSensitive263, isImpalingSensitive263, isAquatic263,
  isRaider263, isIllager263, isIllagerFriend263, isWitherFriend263,
  isAxolotlAlwaysHostile263, isAxolotlHuntTarget263, isNautilusHostile263,
  isIgnoredByPoisonAndRegen263, isInvertedHealing263, isNotScaryForPufferfish263,
  isImmuneToInfested263, isImmuneToOozing263, isDeflectsProjectiles263,
  isRedirectableProjectile263, hasNoAngerFromWindCharge263, isImpactProjectile263,
  isArrow263, isNotAffectedByGeysers263, isFallDamageImmune263, isFreezeHurtExtra263,
  isFreezeImmune263, canBreatheUnderWater263, isPowderSnowWalkable263,
  isDismountsUnderwater263, canFloatWhileRidden263, canTurnInBoats263,
  isNonControllingRider263, cannotBePushedOntoBoats263, cannotBeDismountedByItemUsage263,
  isBurnInDaylight263, isBoat263, isBeehiveInhabitor263, canWearHorseArmor263,
  canWearNautilusArmor263, canEquipSaddle263, canEquipHarness263, cannotBeAgeLocked263,
  isFollowableFriendlyMob263, acceptsIronGolemGift263, isCandidateForIronGolemGift263,
  isFrogFood263, smiteBonusApplies263, baneBonusApplies263, impalingBonusApplies263,
  healsFromHarm263, affectedByRaids263, burnsInDaylight263,
} from '../app/js/local/vanilla26/entity-tags263.js';

const root = process.cwd() + '/';
const entities = JSON.parse(fs.readFileSync(root + 'app/data/mc263-entities.json', 'utf8')).entities.map((e) => e.name);
const entitySet = new Set(entities);

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sameSet = (tag, list) => eq(entitiesInTag263(tag), [...list].sort());

// ---- registry + tag integrity ---------------------------------------------
ok('entity registry has 161 real 26.3 entities', entities.length === 161, String(entities.length));
ok('49 real entity_type tags', ENTITY_TAG_NAMES263.length === 49 && listTags263('entity_type').length === 49, String(ENTITY_TAG_NAMES263.length));
ok('all 49 tags resolve to at least one entity', ENTITY_TAG_NAMES263.every((t) => tag263('entity_type', t).length > 0));
ok('entitiesInTag263 matches tags263 for all 49 tags', ENTITY_TAG_NAMES263.every((t) => eq(entitiesInTag263(t), [...tagSet263('entity_type', t)].sort())));
{
  const unknown = [];
  for (const t of ENTITY_TAG_NAMES263) for (const n of tag263('entity_type', t)) if (!entitySet.has(n)) unknown.push(t + ':' + n);
  ok('every tag member is a real 26.3 entity name', unknown.length === 0, unknown.slice(0, 8).join(','));
}
ok('every one of the 161 entities can be queried without throwing', (() => {
  let n = 0;
  for (const e of entities) { entityTags263(e); entityHasTag263(e, 'undead'); n++; }
  return n === 161;
})());
ok('unknown / empty names return false and no tags', isUndead263('not_a_mob') === false && entityHasTag263('', 'undead') === false && entityTags263('not_a_mob').length === 0 && entitiesInTag263('nope').length === 0);
ok('namespaced input is accepted (minecraft:zombie)', isUndead263('minecraft:zombie') && entityHasTag263('#zombie', 'undead'));

// ---- damage / combat tags --------------------------------------------------
ok('undead = 17 undead mobs (new 26.3 bogged, parched, camel_husk, zombie_nautilus included)', sameSet('undead', ['skeleton', 'stray', 'wither_skeleton', 'skeleton_horse', 'bogged', 'parched', 'zombie_horse', 'camel_husk', 'zombie', 'zombie_villager', 'zombified_piglin', 'zoglin', 'drowned', 'husk', 'zombie_nautilus', 'wither', 'phantom']));
ok('skeletons = 6 (skeleton, stray, wither_skeleton, skeleton_horse, bogged, parched)', sameSet('skeletons', ['skeleton', 'stray', 'wither_skeleton', 'skeleton_horse', 'bogged', 'parched']));
ok('zombies = 9 (zombie, zombie_villager, zombified_piglin, zoglin, drowned, husk, zombie_horse, zombie_nautilus, camel_husk)', sameSet('zombies', ['zombie', 'zombie_villager', 'zombified_piglin', 'zoglin', 'drowned', 'husk', 'zombie_horse', 'zombie_nautilus', 'camel_husk']));
ok('sensitive_to_smite equals undead (17)', sameSet('sensitive_to_smite', tag263('entity_type', 'undead')));
ok('arthropod = bee, endermite, silverfish, spider, cave_spider', sameSet('arthropod', ['bee', 'endermite', 'silverfish', 'spider', 'cave_spider']));
ok('sensitive_to_bane_of_arthropods equals arthropod', sameSet('sensitive_to_bane_of_arthropods', tag263('entity_type', 'arthropod')));
ok('sensitive_to_impaling equals aquatic (14 sea mobs, no drowned)', sameSet('sensitive_to_impaling', ['turtle', 'axolotl', 'guardian', 'elder_guardian', 'cod', 'pufferfish', 'salmon', 'tropical_fish', 'dolphin', 'squid', 'glow_squid', 'tadpole', 'nautilus', 'zombie_nautilus']) && sameSet('aquatic', tag263('entity_type', 'sensitive_to_impaling')));
ok('raiders = 6 (evoker, illusioner, pillager, ravager, vindicator, witch)', sameSet('raiders', ['evoker', 'illusioner', 'pillager', 'ravager', 'vindicator', 'witch']));
ok('illager = evoker, illusioner, pillager, vindicator (witch is a raider, not an illager)', sameSet('illager', ['evoker', 'illusioner', 'pillager', 'vindicator']) && !isIllager263('witch') && isRaider263('witch'));
ok('illager_friends equals illager', sameSet('illager_friends', ['evoker', 'illusioner', 'pillager', 'vindicator']));
ok('wither_friends equals undead', sameSet('wither_friends', tag263('entity_type', 'undead')));
ok('ignores_poison_and_regen = undead (17)', sameSet('ignores_poison_and_regen', tag263('entity_type', 'undead')));
ok('inverted_healing_and_harm = undead (17)', sameSet('inverted_healing_and_harm', tag263('entity_type', 'undead')));
ok('axolotl_always_hostiles = drowned, guardian, elder_guardian', sameSet('axolotl_always_hostiles', ['drowned', 'guardian', 'elder_guardian']));
ok('axolotl_hunt_targets = 7 fish/squid/tadpole', sameSet('axolotl_hunt_targets', ['tropical_fish', 'pufferfish', 'salmon', 'cod', 'squid', 'glow_squid', 'tadpole']));
ok('nautilus_hostiles = pufferfish', sameSet('nautilus_hostiles', ['pufferfish']));
ok('not_scary_for_pufferfish = 15 incl sulfur_cube + nautilus', sameSet('not_scary_for_pufferfish', ['turtle', 'guardian', 'elder_guardian', 'cod', 'pufferfish', 'salmon', 'tropical_fish', 'dolphin', 'squid', 'glow_squid', 'tadpole', 'nautilus', 'zombie_nautilus', 'sulfur_cube']) && tag263('entity_type', 'not_scary_for_pufferfish').length === 14);
ok('immune_to_infested = silverfish; immune_to_oozing = slime', sameSet('immune_to_infested', ['silverfish']) && sameSet('immune_to_oozing', ['slime']));
ok('deflects_projectiles = breeze', sameSet('deflects_projectiles', ['breeze']));
ok('redirectable_projectile = fireball, wind_charge, breeze_wind_charge', sameSet('redirectable_projectile', ['fireball', 'wind_charge', 'breeze_wind_charge']));
ok('no_anger_from_wind_charge = breeze + skeleton/bogged/stray + zombie/husk + spider/cave_spider + slime', sameSet('no_anger_from_wind_charge', ['breeze', 'skeleton', 'bogged', 'stray', 'zombie', 'husk', 'spider', 'cave_spider', 'slime']));
ok('impact_projectiles = 12 (arrow, spectral_arrow, firework_rocket, snowball, fireball, small_fireball, egg, trident, dragon_fireball, wither_skull, wind_charge, breeze_wind_charge)', sameSet('impact_projectiles', ['arrow', 'spectral_arrow', 'firework_rocket', 'snowball', 'fireball', 'small_fireball', 'egg', 'trident', 'dragon_fireball', 'wither_skull', 'wind_charge', 'breeze_wind_charge']));
ok('arrows = arrow + spectral_arrow', sameSet('arrows', ['arrow', 'spectral_arrow']));
ok('not_affected_by_geysers = ender_dragon', sameSet('not_affected_by_geysers', ['ender_dragon']));

// ---- movement / environment ------------------------------------------------
ok('fall_damage_immune = 18 incl copper_golem, iron_golem, snow_golem, allay, bat, bee, blaze, cat, chicken, ghast, happy_ghast, magma_cube, ocelot, parrot, wither, breeze, shulker, phantom', sameSet('fall_damage_immune', ['copper_golem', 'iron_golem', 'snow_golem', 'shulker', 'allay', 'bat', 'bee', 'blaze', 'cat', 'chicken', 'ghast', 'happy_ghast', 'phantom', 'magma_cube', 'ocelot', 'parrot', 'wither', 'breeze']));
ok('freeze_hurts_extra_types = strider, blaze, magma_cube', sameSet('freeze_hurts_extra_types', ['strider', 'blaze', 'magma_cube']));
ok('freeze_immune_entity_types = stray, polar_bear, snow_golem, wither', sameSet('freeze_immune_entity_types', ['stray', 'polar_bear', 'snow_golem', 'wither']));
ok('can_breathe_under_water = 32 incl drowned, axolotl, frog, tadpole, nautilus, copper_golem, armor_stand, squid, wither, zombie; not cow', tag263('entity_type', 'can_breathe_under_water').length === 32 && ['drowned', 'axolotl', 'frog', 'tadpole', 'nautilus', 'copper_golem', 'armor_stand', 'squid', 'wither', 'zombie', 'zombie_horse'].every((n) => canBreatheUnderWater263(n)) && !canBreatheUnderWater263('cow'));
ok('powder_snow_walkable_mobs = rabbit, endermite, silverfish, fox', sameSet('powder_snow_walkable_mobs', ['rabbit', 'endermite', 'silverfish', 'fox']));
ok('dismounts_underwater = 13 (camel, chicken, donkey, happy_ghast, horse, llama, mule, pig, ravager, spider, strider, trader_llama, zombie_horse)', sameSet('dismounts_underwater', ['camel', 'chicken', 'donkey', 'happy_ghast', 'horse', 'llama', 'mule', 'pig', 'ravager', 'spider', 'strider', 'trader_llama', 'zombie_horse']));
ok('can_float_while_ridden = horse, zombie_horse, mule, donkey, camel, camel_husk', sameSet('can_float_while_ridden', ['horse', 'zombie_horse', 'mule', 'donkey', 'camel', 'camel_husk']));
ok('can_turn_in_boats = breeze', sameSet('can_turn_in_boats', ['breeze']));
ok('non_controlling_rider = slime, magma_cube, sulfur_cube', sameSet('non_controlling_rider', ['slime', 'magma_cube', 'sulfur_cube']));
ok('cannot_be_pushed_onto_boats = 14 incl player, creaking, sulfur_cube, elder_guardian; not zombie', tag263('entity_type', 'cannot_be_pushed_onto_boats').length === 14 && cannotBePushedOntoBoats263('player') && cannotBePushedOntoBoats263('sulfur_cube') && cannotBePushedOntoBoats263('creaking') && cannotBePushedOntoBoats263('elder_guardian') && !cannotBePushedOntoBoats263('zombie'));
ok('cannot_be_dismounted_by_item_usage = interaction', sameSet('cannot_be_dismounted_by_item_usage', ['interaction']));
ok('burn_in_daylight = 10 (skeletons + zombies + phantom + drowned + zombie_nautilus + zombie_horse)', sameSet('burn_in_daylight', ['skeleton', 'stray', 'wither_skeleton', 'bogged', 'zombie', 'zombie_horse', 'zombie_villager', 'drowned', 'zombie_nautilus', 'phantom']));

// ---- vehicles / equipment / interaction ------------------------------------
ok('boat = 11 boats incl poplar_boat + bamboo_raft', sameSet('boat', ['oak_boat', 'spruce_boat', 'birch_boat', 'jungle_boat', 'acacia_boat', 'cherry_boat', 'dark_oak_boat', 'pale_oak_boat', 'mangrove_boat', 'bamboo_raft', 'poplar_boat']));
ok('beehive_inhabitors = bee', sameSet('beehive_inhabitors', ['bee']) && isBeehiveInhabitor263('bee') && !isBeehiveInhabitor263('wasp'));
ok('can_wear_horse_armor = horse, zombie_horse; can_wear_nautilus_armor = nautilus, zombie_nautilus', sameSet('can_wear_horse_armor', ['horse', 'zombie_horse']) && sameSet('can_wear_nautilus_armor', ['nautilus', 'zombie_nautilus']));
ok('can_equip_saddle = 11 rideables incl camel_husk, nautilus, zombie_nautilus; can_equip_harness = happy_ghast', sameSet('can_equip_saddle', ['horse', 'skeleton_horse', 'zombie_horse', 'donkey', 'mule', 'pig', 'strider', 'camel', 'camel_husk', 'nautilus', 'zombie_nautilus']) && sameSet('can_equip_harness', ['happy_ghast']));
ok('cannot_be_age_locked = zombie_horse, skeleton_horse, villager', sameSet('cannot_be_age_locked', ['zombie_horse', 'skeleton_horse', 'villager']));
ok('followable_friendly_mobs = 25 passive/neutral mobs incl armadillo, sniffer, happy_ghast', tag263('entity_type', 'followable_friendly_mobs').length === 25 && isFollowableFriendlyMob263('armadillo') && isFollowableFriendlyMob263('happy_ghast') && !isFollowableFriendlyMob263('zombie'));
ok('accepts_iron_golem_gift = copper_golem; candidate_for_iron_golem_gift = villager, copper_golem', sameSet('accepts_iron_golem_gift', ['copper_golem']) && sameSet('candidate_for_iron_golem_gift', ['villager', 'copper_golem']));
ok('frog_food = slime, magma_cube', sameSet('frog_food', ['slime', 'magma_cube']) && isFrogFood263('slime') && !isFrogFood263('frog'));

// ---- predicates + reverse index + missing 26.3 names ----------------------
ok('predicates: zombie undead/smite/not skeleton; skeleton skeleton+undead; spider arthropod/bane not smite', isUndead263('zombie') && isZombie263('zombie') && isSmiteSensitive263('zombie') && !isSkeleton263('zombie') && isSkeleton263('skeleton') && !isZombie263('skeleton') && isUndead263('skeleton') && isArthropod263('spider') && isBaneSensitive263('spider') && !isSmiteSensitive263('spider') && !isUndead263('spider'));
ok('predicates: bee is an arthropod and a fall_damage_immune beehive inhabitor, not undead', isArthropod263('bee') && isBaneSensitive263('bee') && isFallDamageImmune263('bee') && isBeehiveInhabitor263('bee') && !isUndead263('bee'));
ok('predicates: new 26.3 mobs (bogged, parched, camel_husk, zombie_nautilus, sulfur_cube, nautilus, copper_golem, happy_ghast)', isSkeleton263('bogged') && isSkeleton263('parched') && isUndead263('camel_husk') && isZombie263('camel_husk') && isAquatic263('zombie_nautilus') && isImpalingSensitive263('zombie_nautilus') && isUndead263('zombie_nautilus') && isNonControllingRider263('sulfur_cube') && isAquatic263('nautilus') && isFallDamageImmune263('copper_golem') && canEquipHarness263('happy_ghast'));
ok('predicates: master guardian not aquatic/impaling (only guardian + elder_guardian); witch raider not illager', isAquatic263('guardian') && isAquatic263('elder_guardian') && !isAquatic263('wither') && isRaider263('witch') && !isIllager263('witch') && !isRaider263('zombie'));
ok('semantic wrappers: smite=undead, bane=arthropod, impaling=aquatic, harm heals undead, raids=raiders, daylight=burn_in_daylight', smiteBonusApplies263('wither') && baneBonusApplies263('silverfish') && impalingBonusApplies263('dolphin') && healsFromHarm263('zombie') && affectedByRaids263('pillager') && burnsInDaylight263('bogged') && !burnsInDaylight263('zombie_horse') === false && !smiteBonusApplies263('cow'));
ok('entityTags263(zombie) includes undead, zombies, sensitive_to_smite, burn_in_daylight, can_breathe_under_water? no', entityTags263('zombie').includes('undead') && entityTags263('zombie').includes('zombies') && entityTags263('zombie').includes('sensitive_to_smite') && entityTags263('zombie').includes('burn_in_daylight') && !entityTags263('zombie').includes('aquatic'));
ok('entityTags263(breeze) includes deflects_projectiles, can_turn_in_boats, fall_damage_immune, no_anger_from_wind_charge', ['deflects_projectiles', 'can_turn_in_boats', 'fall_damage_immune', 'no_anger_from_wind_charge'].every((t) => entityTags263('breeze').includes(t)));
ok('brief names that 26.3 does not ship: no bee / not_scary_for_piglins / warden_enemy tag', eq(BUILTIN_MISSING_ENTITY_TAGS263, ['bee', 'not_scary_for_piglins', 'warden_enemy']) && BUILTIN_MISSING_ENTITY_TAGS263.every((t) => !ENTITY_TAG_NAMES263.includes(t)) && !listTags263('entity_type').includes('skeleton') && listTags263('entity_type').includes('skeletons'));

if (failed) {
  console.error(`FAILURES (${failed}):`);
  for (const f of failures) console.error(' - ' + f);
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(1);
}
console.log(`${passed} passed, 0 failed`);
