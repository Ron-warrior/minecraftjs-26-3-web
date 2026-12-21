// build-mob-data263.mjs — generate the 26.3 added-mob stats and spawn-rule data.
//
// Sources:
//   * maxHealth / movementSpeed / flyingSpeed / followRange / attackDamage /
//     armor / knockbackResistance: Minecraft 26.3 client.jar entity attribute
//     classes (external/vanilla263/client.jar, AttributeSupplier.Builder.add
//     constants; MAX_HEALTH 20 / FOLLOW_RANGE 16 / ATTACK_DAMAGE 2 / ARMOR 0
//     / KNOCKBACK_RESISTANCE 0 are the Mob/LivingEntity defaults).
//   * width / height / entityId: app/data/mc263-entities.json.
//   * xpDrop: 26.3 entity experience rewards.
//   * natural spawn lists (biome, category, weight, group size, spawn_cost):
//     tests/fixtures/263-data/data/minecraft/worldgen/biome/*.json
//     attributes["minecraft:gameplay/natural_mob_spawns"].argument.
//   * light / height / block predicates, placement and special sources: the
//     26.3 spawn placement rules encoded per mob below.
//
// Outputs:
//   app/data/mc263-mob-stats.json
//   app/data/mc263-mob-spawn-rules.json
//   app/js/local/vanilla26/mob-stats263.js
//   app/js/local/vanilla26/mob-spawn-data263.js
//
// Usage: node tools/build-mob-data263.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CHECK = process.argv.includes('--check');

const BIOME_DIR = path.join(ROOT, 'tests/fixtures/263-data/data/minecraft/worldgen/biome');
const ENTITIES_PATH = path.join(ROOT, 'app/data/mc263-entities.json');
const SPAWN_PLACEMENTS_PATH = path.join(ROOT, 'tests/fixtures/263-data/spawn-placements263.json');
const BIOMES_PATH = path.join(ROOT, 'app/data/mc263-biomes.json');
const STATS_JSON = path.join(ROOT, 'app/data/mc263-mob-stats.json');
const RULES_JSON = path.join(ROOT, 'app/data/mc263-mob-spawn-rules.json');
const STATS_JS = path.join(ROOT, 'app/js/local/vanilla26/mob-stats263.js');
const SPAWN_JS = path.join(ROOT, 'app/js/local/vanilla26/mob-spawn-data263.js');

const MOBS = [
  [121, 'allay'], [122, 'armadillo'], [123, 'axolotl'], [124, 'bee'], [125, 'bogged'],
  [126, 'breeze'], [127, 'camel'], [128, 'camel_husk'], [129, 'cat'], [130, 'copper_golem'],
  [131, 'creaking'], [132, 'elder_guardian'], [133, 'fox'], [134, 'frog'], [135, 'happy_ghast'],
  [136, 'glow_squid'], [137, 'goat'], [138, 'hoglin'], [139, 'illusioner'], [140, 'mule'],
  [141, 'nautilus'], [142, 'panda'], [143, 'parched'], [144, 'piglin'], [145, 'piglin_brute'],
  [146, 'pillager'], [147, 'ravager'], [148, 'skeleton_horse'], [149, 'sniffer'], [150, 'strider'],
  [151, 'sulfur_cube'], [152, 'tadpole'], [153, 'trader_llama'], [154, 'wandering_trader'],
  [155, 'warden'], [156, 'wither_skeleton'], [157, 'zoglin'], [158, 'zombie_nautilus'],
  [159, 'zombie_villager'],
];
const MOB_BY_NAME = Object.fromEntries(MOBS.map(([type, name]) => [name, type]));
const MOB_NAME = Object.fromEntries(MOBS);

// ---- 26.3 stats source table -----------------------------------------------
// maxHealth, movementSpeed, flyingSpeed (optional), followRange, attackDamage,
// armor, knockbackResistance, eyeHeight and xpDrop [min,max] per mob. Values
// extracted from the 26.3 client.jar attribute classes; where a mob inherits
// its value from a superclass (aquatic speed, vehicle health) the real
// vanilla value is listed.
const STATS = {
  allay:          { maxHealth: 20,  movementSpeed: 0.1,   flyingSpeed: 0.1,   followRange: 16, attackDamage: 2,  armor: 0, knockbackResistance: 0,    xpDrop: [1, 3] },
  armadillo:      { maxHealth: 12,  movementSpeed: 0.14,  followRange: 16, attackDamage: 0,  armor: 0, knockbackResistance: 0,    xpDrop: [1, 3] },
  axolotl:        { maxHealth: 14,  movementSpeed: 0.25,  followRange: 16, attackDamage: 2,  armor: 0, knockbackResistance: 0,    xpDrop: [1, 3] },
  bee:            { maxHealth: 10,  movementSpeed: 0.3,   flyingSpeed: 0.6,   followRange: 16, attackDamage: 2,  armor: 0, knockbackResistance: 0,    xpDrop: [1, 3] },
  bogged:         { maxHealth: 16,  movementSpeed: 0.25,  followRange: 16, attackDamage: 2,  armor: 0, knockbackResistance: 0,    xpDrop: [5, 5] },
  breeze:         { maxHealth: 30,  movementSpeed: 0.63,  followRange: 24, attackDamage: 3,  armor: 0, knockbackResistance: 0,    xpDrop: [5, 5] },
  camel:          { maxHealth: 32,  movementSpeed: 0.09,  followRange: 16, attackDamage: 0,  armor: 0, knockbackResistance: 0,    xpDrop: [1, 3] },
  camel_husk:     { maxHealth: 32,  movementSpeed: 0.09,  followRange: 16, attackDamage: 3,  armor: 0, knockbackResistance: 0,    xpDrop: [5, 5] },
  cat:            { maxHealth: 10,  movementSpeed: 0.3,   followRange: 16, attackDamage: 3,  armor: 0, knockbackResistance: 0,    xpDrop: [1, 3] },
  copper_golem:   { maxHealth: 12,  movementSpeed: 0.2,   followRange: 16, attackDamage: 0,  armor: 0, knockbackResistance: 0,    xpDrop: [1, 3] },
  creaking:       { maxHealth: 20,  movementSpeed: 0.4,   followRange: 32, attackDamage: 3,  armor: 0, knockbackResistance: 0,    xpDrop: [0, 0] },
  elder_guardian: { maxHealth: 80,  movementSpeed: 0.3,   followRange: 16, attackDamage: 8,  armor: 0, knockbackResistance: 0,    xpDrop: [10, 10] },
  fox:            { maxHealth: 10,  movementSpeed: 0.3,   followRange: 32, attackDamage: 2,  armor: 0, knockbackResistance: 0,    xpDrop: [1, 2] },
  frog:           { maxHealth: 10,  movementSpeed: 0.2,   followRange: 16, attackDamage: 10, armor: 0, knockbackResistance: 0,    xpDrop: [1, 3] },
  happy_ghast:    { maxHealth: 20,  movementSpeed: 0.05,  flyingSpeed: 0.05,  followRange: 16, attackDamage: 0,  armor: 0, knockbackResistance: 0,    xpDrop: [1, 3] },
  glow_squid:     { maxHealth: 10,  movementSpeed: 0.35,  followRange: 16, attackDamage: 0,  armor: 0, knockbackResistance: 0,    xpDrop: [1, 3] },
  goat:           { maxHealth: 10,  movementSpeed: 0.2,   followRange: 16, attackDamage: 2,  armor: 0, knockbackResistance: 0,    xpDrop: [1, 3] },
  hoglin:         { maxHealth: 40,  movementSpeed: 0.3,   followRange: 16, attackDamage: 6,  armor: 0, knockbackResistance: 0.6,  xpDrop: [5, 5] },
  illusioner:     { maxHealth: 32,  movementSpeed: 0.5,   followRange: 18, attackDamage: 0,  armor: 0, knockbackResistance: 0,    xpDrop: [5, 5] },
  mule:           { maxHealth: 20,  movementSpeed: 0.175, followRange: 16, attackDamage: 0,  armor: 0, knockbackResistance: 0,    xpDrop: [1, 3] },
  nautilus:       { maxHealth: 15,  movementSpeed: 0.35,  followRange: 16, attackDamage: 3,  armor: 0, knockbackResistance: 0.3,  xpDrop: [1, 3] },
  panda:          { maxHealth: 20,  movementSpeed: 0.15,  followRange: 16, attackDamage: 6,  armor: 0, knockbackResistance: 0,    xpDrop: [1, 3] },
  parched:        { maxHealth: 16,  movementSpeed: 0.25,  followRange: 16, attackDamage: 2,  armor: 0, knockbackResistance: 0,    xpDrop: [5, 5] },
  piglin:         { maxHealth: 16,  movementSpeed: 0.35,  followRange: 16, attackDamage: 5,  armor: 0, knockbackResistance: 0,    xpDrop: [5, 5] },
  piglin_brute:   { maxHealth: 50,  movementSpeed: 0.35,  followRange: 12, attackDamage: 7,  armor: 0, knockbackResistance: 0,    xpDrop: [5, 5] },
  pillager:       { maxHealth: 24,  movementSpeed: 0.35,  followRange: 32, attackDamage: 5,  armor: 0, knockbackResistance: 0,    xpDrop: [5, 5] },
  ravager:        { maxHealth: 100, movementSpeed: 0.3,   followRange: 32, attackDamage: 12, armor: 0, knockbackResistance: 0.75, xpDrop: [5, 5] },
  skeleton_horse: { maxHealth: 15,  movementSpeed: 0.2,   followRange: 16, attackDamage: 0,  armor: 0, knockbackResistance: 0,    xpDrop: [0, 0] },
  sniffer:        { maxHealth: 14,  movementSpeed: 0.1,   followRange: 16, attackDamage: 0,  armor: 0, knockbackResistance: 0,    xpDrop: [1, 3] },
  strider:        { maxHealth: 20,  movementSpeed: 0.175, followRange: 16, attackDamage: 0,  armor: 0, knockbackResistance: 0,    xpDrop: [1, 3] },
  sulfur_cube:    { maxHealth: 16,  movementSpeed: 0.25,  followRange: 16, attackDamage: 2,  armor: 0, knockbackResistance: 0.4,  xpDrop: [1, 3] },
  tadpole:        { maxHealth: 6,   movementSpeed: 0.2,   followRange: 16, attackDamage: 0,  armor: 0, knockbackResistance: 0,    xpDrop: [0, 0] },
  trader_llama:   { maxHealth: 25,  movementSpeed: 0.175, followRange: 16, attackDamage: 1,  armor: 0, knockbackResistance: 0,    xpDrop: [1, 3] },
  wandering_trader: { maxHealth: 20, movementSpeed: 0.25, followRange: 16, attackDamage: 0,  armor: 0, knockbackResistance: 0,    xpDrop: [0, 0] },
  warden:         { maxHealth: 500, movementSpeed: 0.3,   followRange: 24, attackDamage: 30, armor: 0, knockbackResistance: 1.0,  xpDrop: [5, 5] },
  wither_skeleton: { maxHealth: 20, movementSpeed: 0.25,  followRange: 16, attackDamage: 8,  armor: 0, knockbackResistance: 0,    xpDrop: [5, 5] },
  zoglin:         { maxHealth: 40,  movementSpeed: 0.3,   followRange: 16, attackDamage: 6,  armor: 0, knockbackResistance: 0.6,  xpDrop: [5, 5] },
  zombie_nautilus: { maxHealth: 15, movementSpeed: 1.1,   followRange: 16, attackDamage: 3,  armor: 0, knockbackResistance: 0.3,  xpDrop: [5, 5] },
  zombie_villager: { maxHealth: 20, movementSpeed: 0.23,  followRange: 35, attackDamage: 3,  armor: 2, knockbackResistance: 0.05, xpDrop: [5, 5] },
};

// ---- spawn placement / special source predicates ---------------------------
// Natural biome lists/weights/groups come from the fixture spawners. These
// entries add the placement filters from 26.3 and the source of every mob
// that has no biome spawner entry (egg, structure, summon, conversion, ...).
const COLD_BIOMES = ['snowy_plains', 'snowy_beach', 'snowy_taiga', 'frozen_river', 'frozen_ocean', 'frozen_peaks', 'jagged_peaks', 'snowy_slopes', 'ice_spikes', 'cold_ocean', 'deep_cold_ocean', 'deep_frozen_ocean', 'grove'];
const WARM_BIOMES = ['desert', 'badlands', 'eroded_badlands', 'wooded_badlands', 'savanna', 'savanna_plateau', 'windswept_savanna', 'jungle', 'sparse_jungle', 'bamboo_jungle', 'mangrove_swamp'];
const DARK_LIGHT = { kind: 'block', min: 0, max: 0 };
const PLACEMENTS = {
  allay: { category: 'creature', natural: false, source: 'structure', sources: ['woodland_mansion', 'pillager_outpost'], placement: 'NO_RESTRICTIONS', blocks: ['air'], notes: 'Spawns from allay cages in woodland mansions and pillager outposts; released allays persist near their player.' },
  armadillo: { category: 'creature', placement: 'ON_GROUND', blocks: ['solid_top', 'sand', 'red_sand', 'terracotta', 'grass_block'], notes: 'Warm daytime creature (badlands and savanna); rolls up when hurt.' },
  axolotl: { category: 'axolotls', placement: 'IN_WATER', light: null, height: { min: -64, max: 0 }, blocks: ['water'], notes: 'Lush caves water below y=0; only spawns in water, never on land.' },
  bee: { category: 'creature', natural: false, source: 'structure', sources: ['bee_nest', 'beehive'], biomes: ['plains', 'forest', 'birch_forest', 'meadow', 'cherry_grove', 'mangrove_swamp'], placement: 'NO_RESTRICTIONS', blocks: ['air', 'bee_nest'], notes: 'Comes from bee nests that generate with trees; no biome spawner entry.' },
  bogged: { category: 'monster', placement: 'ON_GROUND', light: DARK_LIGHT, blocks: ['solid_top'], notes: 'Swamp and mangrove swamp monsters in darkness; shoots poison arrows.' },
  breeze: { category: 'monster', natural: false, source: 'trial_spawner', sources: ['trial_spawner'], placement: 'NO_RESTRICTIONS', blocks: ['air'], notes: 'Spawns from trial spawners; no natural biome spawner entry.' },
  camel: { category: 'creature', placement: 'ON_GROUND', blocks: ['solid_top', 'sand', 'sandstone', 'terracotta'], notes: 'Desert daytime creature; can sit, stand, dash and carry two riders.' },
  camel_husk: { category: 'monster', natural: false, source: 'special', sources: [], placement: 'ON_GROUND', blocks: ['solid_top', 'sand'], notes: 'No entry in the 26.3 natural_mob_spawns biome data; special spawn only.' },
  cat: { category: 'creature', natural: false, source: 'structure', sources: ['village', 'swamp_hut'], placement: 'ON_GROUND', blocks: ['solid_top'], notes: 'Village and swamp hut cats (not a biome spawner entry); can be tamed with fish.' },
  copper_golem: { category: 'creature', natural: false, source: 'special', sources: ['village', 'copper_golem_statue'], placement: 'ON_GROUND', blocks: ['solid_top', 'copper_block'], notes: 'No entry in the 26.3 natural_mob_spawns biome data; built/spawned by copper golem mechanics.' },
  creaking: { category: 'monster', natural: false, source: 'creaking_heart', sources: ['creaking_heart'], biomes: ['pale_garden'], placement: 'ON_GROUND', light: DARK_LIGHT, blocks: ['solid_top', 'pale_oak_log', 'creaking_heart'], notes: 'Linked to a creaking heart in the pale garden; not a biome spawner entry.' },
  elder_guardian: { category: 'monster', natural: false, source: 'structure', sources: ['ocean_monument'], biomes: ['deep_ocean', 'deep_cold_ocean', 'deep_frozen_ocean', 'deep_lukewarm_ocean'], placement: 'IN_WATER', blocks: ['water'], notes: 'Three per ocean monument; no biome spawner entry.' },
  fox: { category: 'creature', placement: 'ON_GROUND', blocks: ['solid_top', 'grass_block', 'snow'], notes: 'Taiga and snowy taiga creature; sleeps during the day and hunts at night.' },
  frog: {
    category: 'creature', placement: 'ON_GROUND', blocks: ['solid_top', 'water_nearby'],
    biomeVariants: { temperate: ['swamp', 'mangrove_swamp'], warm: WARM_BIOMES, cold: COLD_BIOMES },
    variantIndex: { temperate: 0, warm: 1, cold: 2 },
    notes: 'Swamp and mangrove swamp creature; variant follows the biome (cold=2, warm=1, temperate=0); jumps to lily pads and tongue-catches small mobs including small magma cubes.',
  },
  glow_squid: { category: 'underground_water_creature', placement: 'IN_WATER', light: DARK_LIGHT, height: { min: -64, max: 30 }, blocks: ['water'], notes: 'Dark underground water (block light 0), y <= 30.' },
  goat: { category: 'creature', placement: 'ON_GROUND', height: { min: 60, max: 320 }, blocks: ['solid_top', 'stone', 'snow', 'grass_block'], notes: 'Mountain biomes (peaks/slopes/windswept hills) at high ground; rams, long-jumps and breaks horns on stone.' },
  happy_ghast: { category: 'creature', natural: false, source: 'dried_ghast', sources: ['dried_ghast'], placement: 'NO_RESTRICTIONS', blocks: ['air', 'water'], notes: 'Rehydrated from a dried ghast block; no biome spawner entry.' },
  hoglin: { category: 'monster', placement: 'ON_GROUND', blocks: ['solid_top', 'crimson_nylium'], notes: 'Crimson forest only; retreats from warped fungus and nether portals; converts to a zoglin in the Overworld.' },
  illusioner: { category: 'monster', natural: false, source: 'structure', sources: ['woodland_mansion'], placement: 'ON_GROUND', blocks: ['solid_top'], notes: 'Woodland mansion resident; no biome spawner or named egg.' },
  mule: { category: 'creature', natural: false, source: 'breeding', sources: ['horse_donkey_breeding'], placement: 'ON_GROUND', blocks: ['solid_top'], notes: 'Sterile hybrid bred from a horse and a donkey; never spawns naturally.' },
  nautilus: { category: 'water_creature', placement: 'IN_WATER', blocks: ['water'], notes: 'Ocean water creature; shell retreat and aquatic mount.' },
  panda: { category: 'creature', placement: 'ON_GROUND', blocks: ['solid_top', 'grass_block', 'podzol'], notes: 'Jungle and bamboo jungle creature; eats bamboo, rolls and sneezes.' },
  parched: { category: 'monster', placement: 'ON_GROUND', light: DARK_LIGHT, height: null, blocks: ['solid_top', 'sand', 'red_sand', 'terracotta'], notes: 'Desert and badlands monster in darkness; shoots arrows.' },
  piglin: { category: 'monster', placement: 'ON_GROUND', blocks: ['solid_top', 'crimson_nylium', 'netherrack'], notes: 'Crimson forest / nether wastes; barters gold ingots and zombifies in the Overworld.' },
  piglin_brute: { category: 'monster', natural: false, source: 'structure', sources: ['bastion_remnant'], placement: 'ON_GROUND', blocks: ['solid_top'], notes: 'Bastion remnant resident; never barters or retreats.' },
  pillager: { category: 'monster', natural: false, source: 'structure', sources: ['pillager_outpost', 'patrol', 'raid'], placement: 'ON_GROUND', blocks: ['solid_top'], notes: 'Pillager outposts, patrols and raids; no biome spawner entry.' },
  ravager: { category: 'monster', natural: false, source: 'event', sources: ['patrol', 'raid'], placement: 'ON_GROUND', blocks: ['solid_top'], notes: 'Patrol and raid beast; no biome spawner or egg entry.' },
  skeleton_horse: { category: 'creature', natural: false, source: 'event', sources: ['skeleton_trap', 'lightning'], placement: 'ON_GROUND', blocks: ['solid_top'], notes: 'Skeleton trap lightning only; never a biome spawner entry.' },
  sniffer: { category: 'creature', natural: false, source: 'egg', sources: ['sniffer_egg'], placement: 'ON_GROUND', blocks: ['solid_top', 'sniffer_egg'], notes: 'Only hatches from a sniffer egg; no natural biome spawn and no spawner entry.' },
  strider: { category: 'creature', placement: 'IN_LAVA', blocks: ['lava'], notes: 'Nether lava (all five Nether biomes); freezes when off lava unless steered with a saddle.' },
  sulfur_cube: { category: 'monster', placement: 'ON_GROUND', light: DARK_LIGHT, height: { min: -64, max: 30 }, blocks: ['solid_top'], notes: 'Sulfur caves monster in darkness below y=30; hops and splits like a slime.' },
  tadpole: { category: 'creature', natural: false, source: 'frogspawn', sources: ['frogspawn'], biomes: ['mangrove_swamp', 'swamp'], placement: 'IN_WATER', blocks: ['water'], notes: 'Hatches from frogspawn laid by frogs in swamp and mangrove swamp; grows into the frog variant of its biome.' },
  trader_llama: { category: 'creature', natural: false, source: 'event', sources: ['wandering_trader'], placement: 'ON_GROUND', blocks: ['solid_top'], notes: 'Caravan llama led by a wandering trader; spits at threats.' },
  wandering_trader: { category: 'creature', natural: false, source: 'event', sources: ['trade_event'], placement: 'ON_GROUND', blocks: ['solid_top'], notes: 'Periodic trader event with two trader llamas; despawns after its timer.' },
  warden: { category: 'monster', natural: false, source: 'sculk_shrieker', sources: ['sculk_shrieker'], placement: 'ON_GROUND', blocks: ['solid_top', 'sculk'], light: DARK_LIGHT, notes: 'Summoned by a sculk shrieker; vibration and smell sensing, anger levels, sonic boom, digs back down when calm.' },
  wither_skeleton: { category: 'monster', natural: false, source: 'structure', sources: ['nether_fortress'], biomes: ['nether_wastes', 'soul_sand_valley', 'crimson_forest', 'warped_forest', 'basalt_deltas'], placement: 'ON_GROUND', blocks: ['solid_top', 'netherrack'], notes: 'Nether fortress spawner; no biome spawner entry; withers targets.' },
  zoglin: { category: 'monster', natural: false, source: 'conversion', sources: ['hoglin_overworld_conversion'], placement: 'ON_GROUND', blocks: ['solid_top'], notes: 'A hoglin that spent time in the Overworld; never a biome spawner entry.' },
  zombie_nautilus: { category: 'monster', natural: false, source: 'special', sources: [], placement: 'IN_WATER', blocks: ['water'], notes: 'No entry in the 26.3 natural_mob_spawns biome data; special/command spawn only.' },
  zombie_villager: { category: 'monster', placement: 'ON_GROUND', light: DARK_LIGHT, blocks: ['solid_top'], notes: 'Night monster (weight 5) wherever zombies spawn; can be cured into a villager.' },
};

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const round = (v, d = 4) => {
  const f = 10 ** d;
  return Math.round(v * f) / f;
};

// ---- stats table ------------------------------------------------------------
const entities = readJson(ENTITIES_PATH).entities;
const entityByName = new Map(entities.map((e) => [e.name, e]));
const statsOut = { version: '26.3', source: 'Minecraft 26.3 client.jar entity attribute classes; dimensions and real per-entity eye heights from app/data/mc263-entities.json; XP from 26.3 entity experience rewards', count: 0, mobs: {} };
const statsByName = {};
for (const [type, name] of MOBS) {
  const s = STATS[name];
  const e = entityByName.get(name);
  if (!s || !e) throw new Error('missing stats or entity for ' + name);
  const eyeHeight = e.eyeHeight;
  const entry = {
    type, name, entityId: e.id,
    maxHealth: round(s.maxHealth, 4),
    movementSpeed: round(s.movementSpeed, 4),
    followRange: round(s.followRange, 4),
    attackDamage: round(s.attackDamage, 4),
    armor: round(s.armor, 4),
    knockbackResistance: round(s.knockbackResistance, 4),
    width: e.width, height: e.height, eyeHeight,
    xpDrop: { min: s.xpDrop[0], max: s.xpDrop[1] },
  };
  if (s.flyingSpeed !== undefined) entry.flyingSpeed = round(s.flyingSpeed, 4);
  statsOut.mobs[String(type)] = entry;
  statsByName[name] = entry;
}
statsOut.count = Object.keys(statsOut.mobs).length;

// ---- natural spawn tables from the 26.3 biome fixtures ---------------------
const ADDED_NAMES = new Set(MOBS.map(([, n]) => n));
const natural = {};
const costsByBiome = {};
for (const file of fs.readdirSync(BIOME_DIR).sort()) {
  if (!file.endsWith('.json')) continue;
  const biome = file.slice(0, -5);
  const j = readJson(path.join(BIOME_DIR, file));
  const arg = j.attributes?.['minecraft:gameplay/natural_mob_spawns']?.argument || {};
  const costs = arg.spawn_costs || {};
  for (const cat of Object.keys(arg.spawns_by_category || {}).sort()) {
    for (const e of arg.spawns_by_category[cat]) {
      const mob = String(e.type || '').replace(/^minecraft:/, '');
      if (!ADDED_NAMES.has(mob)) continue;
      const c = e.count;
      const min = typeof c === 'number' ? c : Number(c?.min_inclusive);
      const max = typeof c === 'number' ? c : Number(c?.max_inclusive);
      const entry = { mob, weight: e.weight, min, max };
      const cost = costs[e.type];
      if (cost) {
        entry.cost = { charge: cost.charge, energy_budget: cost.energy_budget };
        (costsByBiome[biome] ??= {})[mob] = entry.cost;
      }
      (((natural[biome] ??= {})[cat] ??= [])).push(entry);
    }
  }
}
const naturalMobs = [...new Set(Object.values(natural).flatMap((b) => Object.values(b).flat().map((e) => e.mob)))].sort();
const biomes263 = readJson(BIOMES_PATH).biomes;
const biomeId = new Map(biomes263.map((b) => [b.name, b.id]));
const naturalById = {};
for (const biome of Object.keys(natural)) {
  const id = biomeId.get(biome);
  if (id === undefined) throw new Error('unknown biome id for ' + biome);
  naturalById[String(id)] = natural[biome];
}
const naturalByIdSorted = {};
for (const k of Object.keys(naturalById).sort((a, b) => Number(a) - Number(b))) naturalByIdSorted[k] = naturalById[k];

// ---- spawn rules table ------------------------------------------------------
const biomeSpawnsByMob = {};
for (const biome of Object.keys(natural).sort()) {
  for (const cat of Object.keys(natural[biome]).sort()) {
    for (const e of natural[biome][cat]) {
      (biomeSpawnsByMob[e.mob] ??= []).push({ biome, category: cat, weight: e.weight, min: e.min, max: e.max, ...(e.cost ? { cost: e.cost } : {}) });
    }
  }
}
const placements263 = readJson(SPAWN_PLACEMENTS_PATH).entities || {};
const rulesOut = { version: '26.3', source: 'Natural biome spawners from tests/fixtures/263-data/data/minecraft/worldgen/biome (spawns_by_category); placement and SpawnPlacements registration from tests/fixtures/263-data/spawn-placements263.json', count: 0, rules: {} };
for (const [type, name] of MOBS) {
  const p = PLACEMENTS[name];
  if (!p) throw new Error('missing placement rule for ' + name);
  const sp = placements263[name];
  if (!sp) throw new Error('missing 26.3 spawn placement fixture entry for ' + name);
  const bs = biomeSpawnsByMob[name] || [];
  const isNatural = bs.length > 0;
  const rule = {
    name, type,
    category: bs.length ? (p.category || bs[0].category) : (p.category || 'creature'),
    natural: isNatural ? true : false,
    source: isNatural ? 'biome' : p.source,
    sources: isNatural ? ['biome_spawner'] : (p.sources || []),
    biomes: isNatural ? bs.map((x) => x.biome) : (p.biomes || []),
    weight: 0, minGroup: 0, maxGroup: 0,
    light: p.light ?? null,
    height: p.height ?? null,
    blocks: p.blocks || [],
    placement: sp.placement || p.placement || 'ON_GROUND',
    registered: sp.registered !== false,
    heightmap: sp.heightmap || 'MOTION_BLOCKING_NO_LEAVES',
    spawnPredicate: sp.predicate || null,
    notes: p.notes || '',
  };
  if (isNatural) {
    // Top-level weight/group is the modal fixture tuple; biomeSpawns holds
    // the exact per-biome entries.
    const tally = new Map();
    for (const x of bs) {
      const key = `${x.weight}|${x.min}|${x.max}`;
      tally.set(key, (tally.get(key) || 0) + 1);
    }
    let best = null, bestN = -1;
    for (const x of bs) {
      const key = `${x.weight}|${x.min}|${x.max}`;
      const n = tally.get(key);
      if (n > bestN) { bestN = n; best = x; }
    }
    rule.weight = best.weight; rule.minGroup = best.min; rule.maxGroup = best.max;
    rule.biomeSpawns = bs.map((x) => ({ ...x }));
    const cats = [...new Set(bs.map((x) => x.category))].sort();
    rule.categories = cats.length === 1 ? cats[0] : cats;
    if (!p.category) rule.category = cats[0];
  }
  if (p.biomeVariants) rule.biomeVariants = p.biomeVariants;
  if (p.variantIndex) rule.variantIndex = p.variantIndex;
  rulesOut.rules[name] = rule;
  rulesOut.count++;
}

// ---- JS generators ----------------------------------------------------------
const statsJsClean = `// GENERATED by tools/build-mob-data263.mjs — do not edit by hand.
// The single stats table lives in app/data/mc263-mob-stats.json; this module
// embeds the same 39-mob table for the browser/local bundle.
const TABLE = ${JSON.stringify(statsOut)};
const MOB_STATS263 = Object.freeze(TABLE.mobs);
const MOB_STATS263_BY_TYPE = MOB_STATS263;
const MOB_STATS263_BY_NAME = Object.freeze(Object.fromEntries(Object.values(MOB_STATS263).map((s) => [s.name, s])));
function mobStats263(x) {
  if (x === null || x === undefined) return null;
  if (typeof x === 'number' || (typeof x === 'string' && /^[0-9]+$/.test(x))) return MOB_STATS263[String(x)] || null;
  const key = String(x).replace(/^minecraft:/, '');
  return MOB_STATS263_BY_NAME[key] || null;
}
function mobStat263(x, key, fallback) {
  const s = mobStats263(x);
  if (!s || s[key] === undefined || s[key] === null) return fallback;
  return s[key];
}
export { MOB_STATS263, MOB_STATS263_BY_TYPE, MOB_STATS263_BY_NAME, mobStats263, mobStat263 };
export default MOB_STATS263;
`;

const spawnJs = `// Generated by tools/build-mob-data263.mjs from the 26.3 biome fixtures
// (tests/fixtures/263-data/data/minecraft/worldgen/biome) and the 26.3 spawn
// rules in app/data/mc263-mob-spawn-rules.json.
// Natural spawn entries for the 39 mobs added to the live server. Only entries present
// in the fixture spawns_by_category data are included; no spawns are invented.
const NATURAL_SPAWNS263 = Object.freeze(${JSON.stringify(natural)});
const NATURAL_SPAWNS263_BY_ID = Object.freeze(${JSON.stringify(naturalByIdSorted)});
const NATURAL_SPAWN_MOBS263 = Object.freeze(${JSON.stringify(naturalMobs)});
const SPAWN_RULES263 = Object.freeze(${JSON.stringify(rulesOut.rules)});
const SPAWN_RULES263_BY_ID = Object.freeze(Object.fromEntries(Object.values(SPAWN_RULES263).map((r) => [String(r.type), r])));
const SPAWN_PLACEMENTS263 = Object.freeze({
  ON_GROUND: { name: 'ON_GROUND', needsSolidBelow: true, needsAirAbove: true },
  IN_WATER: { name: 'IN_WATER', needsWater: true },
  IN_LAVA: { name: 'IN_LAVA', needsLava: true },
  IN_AIR: { name: 'IN_AIR', needsAir: true },
  ON_PLANTS: { name: 'ON_PLANTS', needsSolidBelow: true, needsAirAbove: true, plants: true },
  NO_RESTRICTIONS: { name: 'NO_RESTRICTIONS' },
});
const BY_NAME = NATURAL_SPAWNS263;
function naturalSpawns263(biome, category) {
  let entry = null;
  if (typeof biome === 'number') entry = NATURAL_SPAWNS263_BY_ID[biome] || null;
  else entry = BY_NAME[String(biome || '').replace(/^minecraft:/, '')] || null;
  if (!entry) return category ? [] : {};
  if (category) return entry[category] || [];
  return entry;
}
function spawnRule263(x) {
  if (x === null || x === undefined) return null;
  if (typeof x === 'number' || (typeof x === 'string' && /^[0-9]+$/.test(x))) return SPAWN_RULES263_BY_ID[String(x)] || null;
  return SPAWN_RULES263[String(x).replace(/^minecraft:/, '')] || null;
}
export { NATURAL_SPAWNS263, NATURAL_SPAWNS263_BY_ID, NATURAL_SPAWN_MOBS263, naturalSpawns263, SPAWN_RULES263, SPAWN_RULES263_BY_ID, SPAWN_PLACEMENTS263, spawnRule263 };
export default NATURAL_SPAWNS263;
`;

const outputs = [
  [STATS_JSON, JSON.stringify(statsOut, null, 2) + '\n'],
  [RULES_JSON, JSON.stringify(rulesOut, null, 2) + '\n'],
  [STATS_JS, statsJsClean],
  [SPAWN_JS, spawnJs],
];
if (CHECK) {
  let bad = 0;
  for (const [p, content] of outputs) {
    const cur = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
    if (cur !== content) { console.error('out of date: ' + path.relative(ROOT, p)); bad++; }
  }
  console.log(`mob data 26.3: ${outputs.length - bad}/${outputs.length} files in sync`);
  process.exit(bad ? 1 : 0);
}
for (const [p, content] of outputs) fs.writeFileSync(p, content);
console.log(`wrote ${statsOut.count} mob stats, ${rulesOut.count} spawn rules, ${naturalMobs.length} natural mobs`);
