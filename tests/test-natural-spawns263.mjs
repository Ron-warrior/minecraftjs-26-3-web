// Natural spawn data for the 39 mobs added in 26.3, checked against the real
// biome fixture JSON and the 26.3 biome id table.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const FIX_DIR = path.join(ROOT, 'tests/fixtures/263-data/data/minecraft/worldgen/biome');
const MOBS = [
  'allay', 'armadillo', 'axolotl', 'bee', 'bogged', 'breeze', 'camel', 'camel_husk',
  'cat', 'copper_golem', 'creaking', 'elder_guardian', 'fox', 'frog', 'happy_ghast',
  'glow_squid', 'goat', 'hoglin', 'illusioner', 'mule', 'nautilus', 'panda', 'parched',
  'piglin', 'piglin_brute', 'pillager', 'ravager', 'skeleton_horse', 'sniffer', 'strider',
  'sulfur_cube', 'tadpole', 'trader_llama', 'wandering_trader', 'warden', 'wither_skeleton',
  'zoglin', 'zombie_nautilus', 'zombie_villager',
];
const MOB_SET = new Set(MOBS);

let passed = 0;
function check(cond, msg) {
  assert.ok(cond, msg);
  passed++;
}

// Build the expected table directly from the 26.3 biome fixtures. Numeric
// counts are normalised to {min,max}; entry order inside a category does not
// matter for weighted spawning, so entries are compared sorted by mob.
const expected = {};
for (const file of fs.readdirSync(FIX_DIR)) {
  if (!file.endsWith('.json')) continue;
  const biome = file.slice(0, -5);
  const j = JSON.parse(fs.readFileSync(path.join(FIX_DIR, file), 'utf8'));
  const arg = j.attributes?.['minecraft:gameplay/natural_mob_spawns']?.argument || {};
  const costs = arg.spawn_costs || {};
  for (const [cat, list] of Object.entries(arg.spawns_by_category || {})) {
    for (const e of list) {
      const mob = String(e.type || '').replace(/^minecraft:/, '');
      if (!MOB_SET.has(mob)) continue;
      const c = e.count;
      const min = typeof c === 'number' ? c : Number(c?.min_inclusive);
      const max = typeof c === 'number' ? c : Number(c?.max_inclusive);
      check(Number.isFinite(min) && Number.isFinite(max) && Number.isFinite(e.weight),
        `${biome}/${cat}/${mob} fixture has numeric weight/count`);
      const entry = { mob, weight: e.weight, min, max };
      const cost = costs[e.type];
      if (cost) entry.cost = { charge: cost.charge, energy_budget: cost.energy_budget };
      (((expected[biome] ??= {})[cat] ??= [])).push(entry);
    }
  }
}
const sortBiome = (o) => {
  const out = {};
  for (const b of Object.keys(o).sort()) {
    out[b] = {};
    for (const c of Object.keys(o[b]).sort()) {
      out[b][c] = o[b][c].slice().sort((x, y) => x.mob.localeCompare(y.mob) || x.weight - y.weight);
    }
  }
  return out;
};

const mod = await import('../app/js/local/vanilla26/mob-spawn-data263.js');
const {
  NATURAL_SPAWNS263, NATURAL_SPAWNS263_BY_ID, NATURAL_SPAWN_MOBS263, naturalSpawns263,
} = mod;

check(NATURAL_SPAWNS263 && typeof NATURAL_SPAWNS263 === 'object' && !Array.isArray(NATURAL_SPAWNS263),
  'NATURAL_SPAWNS263 is a plain object');
check(mod.default === NATURAL_SPAWNS263, 'default export is NATURAL_SPAWNS263');

// Table must match the fixture exactly, with no invented biome/category/mob.
const expSorted = sortBiome(expected);
const actSorted = sortBiome(NATURAL_SPAWNS263);
assert.deepEqual(Object.keys(actSorted), Object.keys(expSorted), 'biome key set must match fixture');
passed++;
for (const biome of Object.keys(expSorted)) {
  assert.deepEqual(Object.keys(actSorted[biome]), Object.keys(expSorted[biome]),
    `${biome}: category key set must match fixture`);
  for (const cat of Object.keys(expSorted[biome])) {
    assert.deepEqual(actSorted[biome][cat], expSorted[biome][cat],
      `${biome}/${cat}: spawn entries must match fixture weight/count/cost`);
    passed++;
  }
}
check(Object.keys(expected).length === 60, `fixture has 60 biomes with added-mob spawns (got ${Object.keys(expected).length})`);

// Biome ids come from app/data/mc263-biomes.json.
const biomes = JSON.parse(fs.readFileSync(path.join(ROOT, 'app/data/mc263-biomes.json'), 'utf8')).biomes;
const idByName = new Map(biomes.map((b) => [b.name, b.id]));
check(Array.isArray(biomes) && biomes.length === 67, '26.3 biome table has 67 biomes');
check(NATURAL_SPAWNS263_BY_ID && typeof NATURAL_SPAWNS263_BY_ID === 'object', 'NATURAL_SPAWNS263_BY_ID exists');
const expectedIds = Object.keys(expected).map((n) => {
  check(idByName.has(n), `biome ${n} exists in mc263-biomes.json`);
  return String(idByName.get(n));
}).sort();
assert.deepEqual(Object.keys(NATURAL_SPAWNS263_BY_ID).sort(), expectedIds, 'BY_ID keys are the 26.3 ids of biomes with data');
passed++;
for (const name of Object.keys(expected)) {
  const id = String(idByName.get(name));
  assert.deepEqual(NATURAL_SPAWNS263_BY_ID[id], NATURAL_SPAWNS263[name], `BY_ID[${id}] equals ${name}`);
  passed++;
}
for (const [id, v] of Object.entries(NATURAL_SPAWNS263_BY_ID)) {
  check(!('' + id).startsWith('minecraft:') && Number.isInteger(Number(id)), `BY_ID key ${id} is numeric`);
  check(v && typeof v === 'object' && Object.keys(v).length > 0, `BY_ID[${id}] non-empty`);
}

// NATURAL_SPAWN_MOBS263 is the sorted list of missing mobs present in fixtures.
const expectedMobs = [...new Set(Object.values(expected).flatMap((b) => Object.values(b).flat().map((e) => e.mob)))].sort();
assert.deepEqual(NATURAL_SPAWN_MOBS263, expectedMobs, 'NATURAL_SPAWN_MOBS263 lists exactly the fixture-spawned missing mobs');
passed++;
check(expectedMobs.length === 16, `16 missing mobs have natural spawn data (got ${expectedMobs.length})`);
for (const m of ['allay', 'bee', 'cat', 'copper_golem', 'creaking', 'elder_guardian', 'happy_ghast',
  'illusioner', 'mule', 'piglin_brute', 'pillager', 'ravager', 'skeleton_horse', 'sniffer', 'tadpole',
  'trader_llama', 'wandering_trader', 'warden', 'wither_skeleton', 'zoglin', 'zombie_nautilus', 'camel_husk', 'breeze']) {
  check(!NATURAL_SPAWN_MOBS263.includes(m), `${m} has no biome-list natural spawn and must not be listed`);
  assert.deepEqual(naturalSpawns263(m, 'creature'), [], `${m} creature lookup is empty`);
  assert.deepEqual(naturalSpawns263(m, 'monster'), [], `${m} monster lookup is empty`);
  passed++;
}

// Lookup accepts id, bare name and minecraft: name, plus optional category.
const byMob = (biome, cat, mob) => (NATURAL_SPAWNS263[biome]?.[cat] || []).find((e) => e.mob === mob);
function expectEntry(biome, cat, mob, weight, min, max) {
  const id = idByName.get(biome);
  check(id !== undefined, `${biome} id known`);
  for (const arg of [id, biome, 'minecraft:' + biome]) {
    const full = naturalSpawns263(arg);
    assert.deepEqual(full, NATURAL_SPAWNS263[biome], `lookup ${arg} returns all categories`);
    const catList = naturalSpawns263(arg, cat);
    assert.deepEqual(catList, NATURAL_SPAWNS263[biome]?.[cat] || [], `lookup ${arg}/${cat}`);
    passed += 2;
  }
  const e = byMob(biome, cat, mob);
  check(!!e, `${biome}/${cat} has ${mob}`);
  check(e.weight === weight && e.min === min && e.max === max,
    `${biome}/${cat}/${mob} weight ${weight} count ${min}-${max} (got ${JSON.stringify(e)})`);
}
expectEntry('desert', 'creature', 'camel', 1, 1, 1);
expectEntry('desert', 'monster', 'parched', 50, 4, 4);
expectEntry('desert', 'monster', 'zombie_villager', 1, 1, 1);
expectEntry('swamp', 'monster', 'bogged', 30, 4, 4);
expectEntry('swamp', 'creature', 'frog', 10, 2, 5);
expectEntry('mangrove_swamp', 'monster', 'bogged', 30, 4, 4);
expectEntry('lush_caves', 'axolotls', 'axolotl', 10, 4, 6);
expectEntry('sulfur_caves', 'monster', 'sulfur_cube', 100, 2, 4);
expectEntry('crimson_forest', 'monster', 'hoglin', 9, 3, 4);
expectEntry('crimson_forest', 'monster', 'piglin', 5, 3, 4);
expectEntry('nether_wastes', 'monster', 'piglin', 15, 4, 4);
expectEntry('bamboo_jungle', 'creature', 'panda', 80, 1, 2);
expectEntry('jungle', 'creature', 'panda', 1, 1, 2);
expectEntry('savanna', 'creature', 'armadillo', 10, 2, 3);
expectEntry('badlands', 'creature', 'armadillo', 6, 1, 2);
expectEntry('taiga', 'creature', 'fox', 8, 2, 4);
expectEntry('frozen_peaks', 'creature', 'goat', 5, 1, 3);
expectEntry('snowy_slopes', 'creature', 'goat', 5, 1, 3);
expectEntry('jagged_peaks', 'creature', 'goat', 5, 1, 3);
expectEntry('old_growth_pine_taiga', 'monster', 'zombie_villager', 25, 1, 1);
expectEntry('cold_ocean', 'water_creature', 'nautilus', 2, 1, 1);
expectEntry('deep_cold_ocean', 'water_creature', 'nautilus', 2, 1, 1);
expectEntry('deep_ocean', 'water_creature', 'nautilus', 5, 1, 1);
expectEntry('warm_ocean', 'water_creature', 'nautilus', 5, 1, 1);
expectEntry('basalt_deltas', 'creature', 'strider', 60, 1, 2);
expectEntry('soul_sand_valley', 'creature', 'strider', 60, 1, 2);
expectEntry('warped_forest', 'creature', 'strider', 60, 1, 2);
const ssvStrider = byMob('soul_sand_valley', 'creature', 'strider');
check(ssvStrider.cost && ssvStrider.cost.charge === 0.7 && ssvStrider.cost.energy_budget === 0.15,
  'soul_sand_valley strider keeps its fixture spawn_cost');
for (const b of ['basalt_deltas', 'crimson_forest', 'nether_wastes', 'soul_sand_valley', 'warped_forest']) {
  check(!!byMob(b, 'creature', 'strider'), `nether biome ${b} spawns striders`);
}
for (const b of ['cold_ocean', 'deep_cold_ocean', 'deep_frozen_ocean', 'deep_lukewarm_ocean',
  'deep_ocean', 'frozen_ocean', 'lukewarm_ocean', 'ocean', 'warm_ocean']) {
  check(!!byMob(b, 'water_creature', 'nautilus'), `ocean biome ${b} spawns nautilus`);
}
const countMobBiomes = (mob) => Object.values(NATURAL_SPAWNS263)
  .filter((cats) => Object.values(cats).some((list) => list.some((e) => e.mob === mob))).length;
check(countMobBiomes('glow_squid') === 54, `glow_squid has 54 spawn biomes (got ${countMobBiomes('glow_squid')})`);
check(countMobBiomes('zombie_villager') === 54, `zombie_villager has 54 spawn biomes (got ${countMobBiomes('zombie_villager')})`);
const glow = naturalSpawns263('desert', 'underground_water_creature').find((e) => e.mob === 'glow_squid');
check(glow && glow.weight === 10 && glow.min === 4 && glow.max === 6,
  'glow_squid uses weight 10 and count 4-6 from the fixture');
check(!NATURAL_SPAWNS263.ocean.creature, 'ocean has no creature camel entry');

// Unknown biome/category lookups are empty and do not throw.
assert.deepEqual(naturalSpawns263('not_a_biome'), {});
assert.deepEqual(naturalSpawns263('not_a_biome', 'monster'), []);
assert.deepEqual(naturalSpawns263('desert', 'not_a_category'), []);
assert.deepEqual(naturalSpawns263(99999), {});
passed += 4;

console.log(`test-natural-spawns263: ${passed} checks passed, 60 biomes and ${expectedMobs.length} mobs match the fixture`);
