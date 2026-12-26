// 26.3 per-mob spawn cluster/group data and SpawnPlacements registrations.
//
// Source: 26.3 client.jar (Mob.getMaxSpawnClusterSize / isMaxGroupSizeReached
// overrides, MobCategory enum, EntityTypes.Builder flags, SpawnPlacements
// <clinit>, and the SpawnPlacementTypes predicates). Kept in step with
// tests/fixtures/263-data/spawn-clusters263.json; the fixture documents the
// exact decompiled class and method for every entry. Iron golem and villager
// are MobCategory.MISC in 26.3 EntityTypes, so NaturalSpawner skips them; they
// come only from village/event spawns.
//
// Only real 26.3 values live here. Unregistered entity types fall back to the
// real SpawnPlacements defaults: NO_RESTRICTIONS, MOTION_BLOCKING_NO_LEAVES,
// no extra spawn predicate, cluster size 4, not fire immune, allowed in
// peaceful, and canSpawnFarFromPlayer = category CREATURE or MISC.

function bareName(v) {
  return String(v == null ? '' : v).replace(/^minecraft:/, '').replace(/^entity\./, '');
}

export const DEFAULT_MAX_SPAWN_CLUSTER_SIZE263 = 4;

// Mob.getMaxSpawnClusterSize() overrides in 26.3. AbstractHorse returns 6 for
// horse, donkey, mule, zombie_horse, skeleton_horse, llama, trader_llama,
// camel and camel_husk. Wolf returns 8. AbstractFish returns 8 (pufferfish,
// tadpole, and the schooling fish default); Salmon.getMaxSchoolSize overrides
// it to 5.
// Ghast, Pillager and HappyGhast return 1.
export const MOB_CLUSTER_SIZE263 = Object.freeze({
  camel: 6,
  camel_husk: 6,
  cod: 8,
  donkey: 6,
  ghast: 1,
  happy_ghast: 1,
  horse: 6,
  llama: 6,
  mule: 6,
  pillager: 1,
  pufferfish: 8,
  salmon: 5,
  skeleton_horse: 6,
  tadpole: 8,
  trader_llama: 6,
  tropical_fish: 8,
  wolf: 8,
  zombie_horse: 6,
});

export const MOB_GROUP_LIMIT263 = Object.freeze({
  tropical_fish: 'non_school',
});

export const MOB_CATEGORY263 = Object.freeze({
  monster: Object.freeze({ name: 'monster', debug: 'MO', maxInstancesPerChunk: 70, friendly: false, persistent: false, noDespawnDistance: 32, despawnDistance: 128 }),
  creature: Object.freeze({ name: 'creature', debug: 'C', maxInstancesPerChunk: 10, friendly: true, persistent: true, noDespawnDistance: 32, despawnDistance: 128 }),
  ambient: Object.freeze({ name: 'ambient', debug: 'AM', maxInstancesPerChunk: 15, friendly: true, persistent: false, noDespawnDistance: 32, despawnDistance: 128 }),
  axolotls: Object.freeze({ name: 'axolotls', debug: 'AX', maxInstancesPerChunk: 5, friendly: true, persistent: false, noDespawnDistance: 32, despawnDistance: 128 }),
  underground_water_creature: Object.freeze({ name: 'underground_water_creature', debug: 'UWC', maxInstancesPerChunk: 5, friendly: true, persistent: false, noDespawnDistance: 32, despawnDistance: 128 }),
  water_creature: Object.freeze({ name: 'water_creature', debug: 'WC', maxInstancesPerChunk: 5, friendly: true, persistent: false, noDespawnDistance: 32, despawnDistance: 128 }),
  water_ambient: Object.freeze({ name: 'water_ambient', debug: 'WA', maxInstancesPerChunk: 20, friendly: true, persistent: false, noDespawnDistance: 32, despawnDistance: 64 }),
  misc: Object.freeze({ name: 'misc', debug: 'MI', maxInstancesPerChunk: -1, friendly: true, persistent: true, noDespawnDistance: 32, despawnDistance: 128 }),
});

export const MOB_NOT_IN_PEACEFUL263 = Object.freeze(new Set([
  'blaze', 'bogged', 'breeze', 'cave_spider', 'creaking', 'creeper', 'drowned',
  'elder_guardian', 'enderman', 'endermite', 'evoker', 'ghast', 'giant', 'guardian',
  'hoglin', 'husk', 'illusioner', 'magma_cube', 'parched', 'phantom', 'piglin_brute',
  'pillager', 'ravager', 'silverfish', 'skeleton', 'slime', 'spider', 'stray', 'vex',
  'vindicator', 'warden', 'witch', 'wither', 'wither_skeleton', 'zoglin', 'zombie',
  'zombie_villager', 'zombified_piglin',
]));

export const MOB_FIRE_IMMUNE263 = Object.freeze(new Set([
  'blaze', 'ender_dragon', 'ghast', 'magma_cube', 'shulker', 'strider', 'vex',
  'warden', 'wither', 'wither_skeleton', 'zoglin', 'zombified_piglin',
]));

export const MOB_SPAWN_FAR_FROM_PLAYER_EXTRA263 = Object.freeze(new Set(['pillager', 'shulker']));

// Real 26.3 entity dimensions from app/data/mc263-entities.json (used for
// EntityType.getSpawnAABB collision checks; mob-stats263 covers added mobs).
export const MOB_DIMS263 = Object.freeze({
  allay: [0.35, 0.6], armadillo: [0.7, 0.65], axolotl: [0.75, 0.42], bat: [0.5, 0.9],
  bee: [0.55, 0.5], blaze: [0.6, 1.8], bogged: [0.6, 1.99], breeze: [0.6, 1.77],
  camel: [1.7, 2.375], camel_husk: [1.7, 2.375], cat: [0.6, 0.7], cave_spider: [0.7, 0.5],
  chicken: [0.4, 0.7], cod: [0.5, 0.3], copper_golem: [0.49, 0.98], cow: [0.9, 1.4],
  creaking: [0.9, 2.7], creeper: [0.6, 1.7], dolphin: [0.9, 0.6], donkey: [1.3964844, 1.5],
  drowned: [0.6, 1.95], elder_guardian: [1.9975, 1.9975], enderman: [0.6, 2.9],
  endermite: [0.4, 0.3], ender_dragon: [16, 8], evoker: [0.6, 1.95], fox: [0.6, 0.7],
  frog: [0.5, 0.5], ghast: [4, 4], happy_ghast: [4, 4], giant: [3.6, 12],
  glow_squid: [0.8, 0.8], goat: [0.9, 1.3], guardian: [0.85, 0.85], hoglin: [1.3964844, 1.4],
  horse: [1.3964844, 1.6], husk: [0.6, 1.95], illusioner: [0.6, 1.95], llama: [0.9, 1.87],
  magma_cube: [0.52, 0.52], mooshroom: [0.9, 1.4], mule: [1.3964844, 1.6],
  nautilus: [0.875, 0.95], ocelot: [0.6, 0.7], panda: [1.3, 1.25], parched: [0.6, 1.99],
  parrot: [0.5, 0.9], phantom: [0.9, 0.5], pig: [0.9, 0.9], piglin: [0.6, 1.95],
  piglin_brute: [0.6, 1.95], pillager: [0.6, 1.95], polar_bear: [1.4, 1.4],
  pufferfish: [0.7, 0.7], rabbit: [0.49, 0.6], ravager: [1.95, 2.2], salmon: [0.7, 0.4],
  sheep: [0.9, 1.3], shulker: [1, 1], silverfish: [0.4, 0.3], skeleton: [0.6, 1.99],
  skeleton_horse: [1.3964844, 1.6], slime: [0.52, 0.52], sniffer: [1.9, 1.75],
  spider: [1.4, 0.9], squid: [0.8, 0.8], stray: [0.6, 1.99], strider: [0.9, 1.7],
  sulfur_cube: [0.49, 0.49], tadpole: [0.4, 0.3], trader_llama: [0.9, 1.87],
  tropical_fish: [0.5, 0.4], turtle: [1.2, 0.4], vex: [0.4, 0.8], vindicator: [0.6, 1.95],
  wandering_trader: [0.6, 1.95], warden: [0.9, 2.9], witch: [0.6, 1.95], wither: [0.9, 3.5],
  wither_skeleton: [0.7, 2.4], wolf: [0.6, 0.85], zoglin: [1.3964844, 1.4],
  zombie: [0.6, 1.95], zombie_horse: [1.3964844, 1.6], zombie_nautilus: [0.875, 0.95],
  zombie_villager: [0.6, 1.95], zombified_piglin: [0.6, 1.95],
});

// Category of the named 26.3 mob. Unknown names use the base MobCategory
// default (monster is the only hostile category used by natural spawning;
// unknown creatures default to creature in the repo's data tables).
const MOB_CATEGORY_BY_NAME = Object.freeze({
  allay: 'creature', armadillo: 'creature', axolotl: 'axolotls', bee: 'creature',
  bogged: 'monster', breeze: 'monster', camel: 'creature', camel_husk: 'monster',
  cat: 'creature', copper_golem: 'misc', creaking: 'monster',
  elder_guardian: 'monster', fox: 'creature', frog: 'creature',
  happy_ghast: 'creature', glow_squid: 'underground_water_creature',
  goat: 'creature', hoglin: 'monster', illusioner: 'monster', mule: 'creature',
  nautilus: 'water_creature', panda: 'creature', parched: 'monster',
  piglin: 'monster', piglin_brute: 'monster', pillager: 'monster',
  ravager: 'monster', skeleton_horse: 'creature', sniffer: 'creature',
  strider: 'creature', sulfur_cube: 'monster', tadpole: 'creature',
  trader_llama: 'creature', wandering_trader: 'creature', warden: 'monster',
  wither_skeleton: 'monster', zoglin: 'monster', zombie_nautilus: 'monster',
  zombie_villager: 'monster',
  // Legacy repo mobs (natural + event spawns).
  bat: 'ambient', blaze: 'monster', cave_spider: 'monster', chicken: 'creature',
  cod: 'water_ambient', cow: 'creature', creeper: 'monster', dolphin: 'water_creature',
  donkey: 'creature', drowned: 'monster',
  enderman: 'monster', endermite: 'monster', ender_dragon: 'monster',
  evoker: 'monster', ghast: 'monster', giant: 'monster', guardian: 'monster',
  horse: 'creature', husk: 'monster', iron_golem: 'misc', llama: 'creature',
  magma_cube: 'monster', mooshroom: 'creature', ocelot: 'creature',
  parrot: 'creature', phantom: 'monster', pig: 'creature', polar_bear: 'creature',
  pufferfish: 'water_ambient', rabbit: 'creature', salmon: 'water_ambient',
  sheep: 'creature', shulker: 'monster', silverfish: 'monster', skeleton: 'monster',
  slime: 'monster', snow_golem: 'misc', spider: 'monster', squid: 'water_creature',
  stray: 'monster', tropical_fish: 'water_ambient', turtle: 'creature',
  vex: 'monster', villager: 'misc', vindicator: 'monster', witch: 'monster',
  wither: 'monster', wither_skeleton: 'monster', wolf: 'creature', zombie: 'monster',
  zombie_horse: 'monster', zombie_villager: 'monster', zombified_piglin: 'monster',
});

export function mobCategoryName263(name) {
  const key = bareName(name);
  return MOB_CATEGORY_BY_NAME[key] || 'creature';
}

export function mobCategory263(name) {
  return MOB_CATEGORY263[mobCategoryName263(name)] || MOB_CATEGORY263.creature;
}

export function maxSpawnClusterSize263(name) {
  const key = bareName(name);
  return Object.prototype.hasOwnProperty.call(MOB_CLUSTER_SIZE263, key)
    ? MOB_CLUSTER_SIZE263[key]
    : DEFAULT_MAX_SPAWN_CLUSTER_SIZE263;
}

// Mob.isMaxGroupSizeReached(int): base Mob returns false. TropicalFish returns
// !isSchool (set false during finalizeSpawn for the 10% non-school variant).
// Callers may pass { isSchool: false } / { school: false } to model that state.
export function isMaxGroupSizeReached263(name, groupSize, opts = {}) {
  const key = bareName(name);
  if (MOB_GROUP_LIMIT263[key] === 'non_school') {
    if (opts.isSchool === false || opts.school === false) return true;
  }
  return false;
}

export function isNotInPeaceful263(name) {
  return MOB_NOT_IN_PEACEFUL263.has(bareName(name));
}

export function isFireImmune263(name) {
  return MOB_FIRE_IMMUNE263.has(bareName(name));
}

export function canSpawnFarFromPlayer263(name) {
  const key = bareName(name);
  const cat = mobCategoryName263(key);
  if (cat === 'creature' || cat === 'misc') return true;
  return MOB_SPAWN_FAR_FROM_PLAYER_EXTRA263.has(key);
}

// SpawnPlacements.<clinit> registrations from the 26.3 client jar. `predicate`
// is the static method reference name; null uses the unregistered default
// (true). Types absent here use getPlacementType = NO_RESTRICTIONS,
// getHeightmapType = MOTION_BLOCKING_NO_LEAVES and checkSpawnRules = true.
// The 39 added mobs also carry the same data in
// tests/fixtures/263-data/spawn-placements263.json (spawnRule263).
export const LEGACY_SPAWN_PLACEMENTS263 = Object.freeze({
  axolotl: { placement: 'IN_WATER', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Axolotl.checkAxolotlSpawnRules' },
  cod: { placement: 'IN_WATER', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'WaterAnimal.checkSurfaceWaterAnimalSpawnRules' },
  dolphin: { placement: 'IN_WATER', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'AgeableWaterCreature.checkSurfaceAgeableWaterCreatureSpawnRules' },
  drowned: { placement: 'IN_WATER', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Drowned.checkDrownedSpawnRules' },
  guardian: { placement: 'IN_WATER', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Guardian.checkGuardianSpawnRules' },
  elder_guardian: { placement: 'IN_WATER', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Guardian.checkGuardianSpawnRules' },
  pufferfish: { placement: 'IN_WATER', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'WaterAnimal.checkSurfaceWaterAnimalSpawnRules' },
  salmon: { placement: 'IN_WATER', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'WaterAnimal.checkSurfaceWaterAnimalSpawnRules' },
  squid: { placement: 'IN_WATER', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'AgeableWaterCreature.checkSurfaceAgeableWaterCreatureSpawnRules' },
  tropical_fish: { placement: 'IN_WATER', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'TropicalFish.checkTropicalFishSpawnRules' },
  armadillo: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Armadillo.checkArmadilloSpawnRules' },
  bat: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Bat.checkBatSpawnRules' },
  blaze: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkAnyLightMonsterSpawnRules' },
  bogged: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  breeze: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkAnyLightMonsterSpawnRules' },
  camel: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Camel.checkCamelSpawnRules' },
  camel_husk: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkSurfaceMonstersSpawnRules' },
  cave_spider: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  chicken: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Animal.checkAnimalSpawnRules' },
  cow: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Animal.checkAnimalSpawnRules' },
  creeper: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  donkey: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Animal.checkAnimalSpawnRules' },
  enderman: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  endermite: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Endermite.checkEndermiteSpawnRules' },
  ender_dragon: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Mob.checkMobSpawnRules' },
  frog: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Frog.checkFrogSpawnRules' },
  ghast: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Ghast.checkGhastSpawnRules' },
  happy_ghast: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Animal.checkAnimalSpawnRules' },
  giant: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  glow_squid: { placement: 'IN_WATER', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'GlowSquid.checkGlowSquidSpawnRules' },
  goat: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Goat.checkGoatSpawnRules' },
  horse: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Animal.checkAnimalSpawnRules' },
  husk: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkSurfaceMonstersSpawnRules' },
  iron_golem: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Mob.checkMobSpawnRules' },
  llama: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Animal.checkAnimalSpawnRules' },
  magma_cube: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'MagmaCube.checkMagmaCubeSpawnRules' },
  sulfur_cube: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'SulfurCube.checkSulfurCubeSpawnRules' },
  mooshroom: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'MushroomCow.checkMushroomSpawnRules' },
  mule: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Animal.checkAnimalSpawnRules' },
  nautilus: { placement: 'IN_WATER', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'AbstractNautilus.checkNautilusSpawnRules' },
  ocelot: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING', predicate: 'Ocelot.checkOcelotSpawnRules' },
  parrot: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING', predicate: 'Parrot.checkParrotSpawnRules' },
  pig: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Animal.checkAnimalSpawnRules' },
  hoglin: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Hoglin.checkHoglinSpawnRules' },
  piglin: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Piglin.checkPiglinSpawnRules' },
  pillager: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'PatrollingMonster.checkPatrollingMonsterSpawnRules' },
  polar_bear: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'PolarBear.checkPolarBearSpawnRules' },
  rabbit: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Rabbit.checkRabbitSpawnRules' },
  sheep: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Animal.checkAnimalSpawnRules' },
  silverfish: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Silverfish.checkSilverfishSpawnRules' },
  skeleton: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  skeleton_horse: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'SkeletonHorse.checkSkeletonHorseSpawnRules' },
  slime: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Slime.checkSlimeSpawnRules' },
  snow_golem: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Mob.checkMobSpawnRules' },
  spider: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  stray: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Stray.checkStraySpawnRules' },
  parched: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkSurfaceMonstersSpawnRules' },
  strider: { placement: 'IN_LAVA', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Strider.checkStriderSpawnRules' },
  turtle: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Turtle.checkTurtleSpawnRules' },
  villager: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Mob.checkMobSpawnRules' },
  witch: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  wither: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  wither_skeleton: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  wolf: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Wolf.checkWolfSpawnRules' },
  zoglin: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkAnyLightMonsterSpawnRules' },
  creaking: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  zombie: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  zombie_horse: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  zombified_piglin: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'ZombifiedPiglin.checkZombifiedPiglinSpawnRules' },
  zombie_villager: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  cat: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Animal.checkAnimalSpawnRules' },
  evoker: { placement: 'NO_RESTRICTIONS', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  fox: { placement: 'NO_RESTRICTIONS', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Fox.checkFoxSpawnRules' },
  illusioner: { placement: 'NO_RESTRICTIONS', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  panda: { placement: 'NO_RESTRICTIONS', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Animal.checkAnimalSpawnRules' },
  phantom: { placement: 'NO_RESTRICTIONS', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Mob.checkMobSpawnRules' },
  ravager: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  shulker: { placement: 'NO_RESTRICTIONS', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Mob.checkMobSpawnRules' },
  trader_llama: { placement: 'NO_RESTRICTIONS', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Animal.checkAnimalSpawnRules' },
  vex: { placement: 'NO_RESTRICTIONS', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  vindicator: { placement: 'NO_RESTRICTIONS', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
  wandering_trader: { placement: 'ON_GROUND', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Mob.checkMobSpawnRules' },
  warden: { placement: 'NO_RESTRICTIONS', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: 'Monster.checkMonsterSpawnRules' },
});

export default {
  DEFAULT_MAX_SPAWN_CLUSTER_SIZE263,
  MOB_CLUSTER_SIZE263,
  MOB_GROUP_LIMIT263,
  MOB_CATEGORY263,
  MOB_NOT_IN_PEACEFUL263,
  MOB_FIRE_IMMUNE263,
  MOB_SPAWN_FAR_FROM_PLAYER_EXTRA263,
  MOB_DIMS263,
  LEGACY_SPAWN_PLACEMENTS263,
  mobCategoryName263,
  mobCategory263,
  maxSpawnClusterSize263,
  isMaxGroupSizeReached263,
  isNotInPeaceful263,
  isFireImmune263,
  canSpawnFarFromPlayer263,
};
