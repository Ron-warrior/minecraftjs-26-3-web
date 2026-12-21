// 26.3 added-mob spawn rules: biome list, weight, group size, light, height,
// block predicates and special sources for all 39 added mobs.
// Run: node tests/test-mob-spawn-rules263.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  NATURAL_SPAWNS263, NATURAL_SPAWNS263_BY_ID, NATURAL_SPAWN_MOBS263, naturalSpawns263,
  SPAWN_RULES263, SPAWN_RULES263_BY_ID, SPAWN_PLACEMENTS263, spawnRule263,
} from '../app/js/local/vanilla26/mob-spawn-data263.js';

let passed = 0, failed = 0;
const fails = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++; fails.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
}

const MOBS = [
  [121, 'allay'], [122, 'armadillo'], [123, 'axolotl'], [124, 'bee'], [125, 'bogged'],
  [126, 'breeze'], [127, 'camel'], [128, 'camel_husk'], [129, 'cat'], [130, 'copper_golem'],
  [131, 'creaking'], [132, 'elder_guardian'], [133, 'fox'], [134, 'frog'], [135, 'happy_ghast'],
  [136, 'glow_squid'], [137, 'goat'], [138, 'hoglin'], [139, 'illusioner'], [140, 'mule'],
  [141, 'nautilus'], [142, 'panda'], [143, 'parched'], [144, 'piglin'], [145, 'piglin_brute'],
  [146, 'pillager'], [147, 'ravager'], [148, 'skeleton_horse'], [149, 'sniffer'], [150, 'strider'],
  [151, 'sulfur_cube'], [152, 'tadpole'], [153, 'trader_llama'], [154, 'wandering_trader'],
  [155, 'warden'], [156, 'wither_skeleton'], [157, 'zoglin'], [158, 'zombie_nautilus'], [159, 'zombie_villager'],
];
const MOB_NAMES = new Set(MOBS.map(([, n]) => n));

const json = JSON.parse(fs.readFileSync('app/data/mc263-mob-spawn-rules.json', 'utf8'));
const rules = json.rules;
ok('spawn rules version 26.3', json.version === '26.3');
ok('spawn rules count 39', json.count === 39 && Object.keys(rules).length === 39);
ok('JS SPAWN_RULES263 matches JSON', JSON.stringify(SPAWN_RULES263) === JSON.stringify(rules));
ok('BY_ID has 39 entries', Object.keys(SPAWN_RULES263_BY_ID).length === 39);

for (const [type, name] of MOBS) {
  const r = rules[name];
  ok(`rule ${type} ${name} exists`, !!r);
  if (!r) continue;
  ok(`rule ${type} type/name`, r.type === type && r.name === name);
  ok(`rule ${type} natural boolean`, typeof r.natural === 'boolean');
  ok(`rule ${type} has source + sources array`, typeof r.source === 'string' && r.source.length > 0 && Array.isArray(r.sources));
  ok(`rule ${type} biomes array`, Array.isArray(r.biomes));
  ok(`rule ${type} numeric weight/group`, Number.isFinite(r.weight) && Number.isFinite(r.minGroup) && Number.isFinite(r.maxGroup));
  ok(`rule ${type} light null or range`, r.light === null || (Number.isFinite(r.light.min) && Number.isFinite(r.light.max) && r.light.min <= r.light.max));
  ok(`rule ${type} height null or range`, r.height === null || (Number.isFinite(r.height.min) && Number.isFinite(r.height.max) && r.height.min <= r.height.max));
  ok(`rule ${type} blocks array`, Array.isArray(r.blocks));
  ok(`rule ${type} placement known`, SPAWN_PLACEMENTS263[r.placement] !== undefined, r.placement);
  ok(`rule ${type} lookups`, spawnRule263(name) === SPAWN_RULES263[name] && spawnRule263(type) === SPAWN_RULES263[name] && spawnRule263(String(type)) === SPAWN_RULES263[name] && spawnRule263('minecraft:' + name) === SPAWN_RULES263[name] && SPAWN_RULES263_BY_ID[String(type)] === SPAWN_RULES263[name]);
  if (r.natural) {
    ok(`rule ${type} natural has biomes/weight/group`, r.biomes.length > 0 && r.weight > 0 && r.minGroup >= 1 && r.maxGroup >= r.minGroup);
    ok(`rule ${type} biome list unique+sorted`, JSON.stringify(r.biomes) === JSON.stringify([...new Set(r.biomes)].sort()));
    ok(`rule ${type} biomeSpawns`, Array.isArray(r.biomeSpawns) && r.biomeSpawns.length === r.biomes.length);
  } else {
    ok(`rule ${type} non-natural zero weight/group`, r.weight === 0 && r.minGroup === 0 && r.maxGroup === 0);
  }
}

// Natural rules must match the 26.3 biome fixture exactly.
const FIX_DIR = 'tests/fixtures/263-data/data/minecraft/worldgen/biome';
const expectedByMob = {};
for (const file of fs.readdirSync(FIX_DIR).sort()) {
  if (!file.endsWith('.json')) continue;
  const biome = file.slice(0, -5);
  const j = JSON.parse(fs.readFileSync(path.join(FIX_DIR, file), 'utf8'));
  const arg = j.attributes?.['minecraft:gameplay/natural_mob_spawns']?.argument || {};
  const costs = arg.spawn_costs || {};
  for (const [cat, list] of Object.entries(arg.spawns_by_category || {})) {
    for (const e of list) {
      const mob = String(e.type || '').replace(/^minecraft:/, '');
      if (!MOB_NAMES.has(mob)) continue;
      const c = e.count;
      const min = typeof c === 'number' ? c : Number(c?.min_inclusive);
      const max = typeof c === 'number' ? c : Number(c?.max_inclusive);
      const rec = { biome, category: cat, weight: e.weight, min, max };
      if (costs[e.type]) rec.cost = { charge: costs[e.type].charge, energy_budget: costs[e.type].energy_budget };
      (expectedByMob[mob] ??= []).push(rec);
    }
  }
}
const naturalMobs = Object.keys(expectedByMob).sort();
ok('16 natural mobs in fixture', naturalMobs.length === 16 && json.count === 39);
ok('NATURAL_SPAWN_MOBS263 unchanged', JSON.stringify(NATURAL_SPAWN_MOBS263) === JSON.stringify(naturalMobs));
ok('NATURAL_SPAWNS263 still has 60 biomes', Object.keys(NATURAL_SPAWNS263).length === 60);
ok('naturalSpawns263 lookup still works', naturalSpawns263('desert', 'creature')[0].mob === 'camel' && naturalSpawns263(1, 'creature')[0].mob === 'panda');

let naturalRuleCount = 0;
for (const [name, list] of Object.entries(expectedByMob)) {
  const r = rules[name];
  naturalRuleCount++;
  ok(`natural rule ${name} flagged natural`, r && r.natural === true);
  if (!r) continue;
  const expSorted = list.slice().sort((a, b) => a.biome.localeCompare(b.biome) || a.category.localeCompare(b.category));
  const got = (r.biomeSpawns || []).slice().sort((a, b) => a.biome.localeCompare(b.biome) || a.category.localeCompare(b.category));
  ok(`natural rule ${name} biomeSpawns match fixture`, JSON.stringify(got) === JSON.stringify(expSorted), `${JSON.stringify(got)} vs ${JSON.stringify(expSorted)}`);
  ok(`natural rule ${name} biome list matches fixture`, JSON.stringify(r.biomes) === JSON.stringify([...new Set(list.map((x) => x.biome))].sort()));
  // Top-level weight/group must be a real fixture tuple.
  const tuples = new Set(list.map((x) => `${x.weight}|${x.min}|${x.max}`));
  ok(`natural rule ${name} weight/group from fixture`, tuples.has(`${r.weight}|${r.minGroup}|${r.maxGroup}`), `${r.weight}|${r.minGroup}|${r.maxGroup}`);
  const cats = new Set(list.map((x) => x.category));
  ok(`natural rule ${name} category from fixture`, cats.has(r.category));
}
ok('exactly 16 natural rules', naturalRuleCount === 16 && Object.values(rules).filter((r) => r.natural).length === 16);

// Special source rules (no biome spawner entry) must not claim natural spawning.
const special = {
  sniffer: { source: 'egg', sources: ['sniffer_egg'] },
  warden: { source: 'sculk_shrieker' },
  tadpole: { source: 'frogspawn' },
  allay: { source: 'structure' },
  breeze: { source: 'trial_spawner' },
  piglin_brute: { source: 'structure' },
  elder_guardian: { source: 'structure' },
  ravager: { source: 'event' },
  skeleton_horse: { source: 'event' },
  wandering_trader: { source: 'event' },
  trader_llama: { source: 'event' },
  zoglin: { source: 'conversion' },
  mule: { source: 'breeding' },
  cat: { source: 'structure' },
  happy_ghast: { source: 'dried_ghast' },
  creaking: { source: 'creaking_heart' },
  pillager: { source: 'structure' },
  illusioner: { source: 'structure' },
  wither_skeleton: { source: 'structure' },
  copper_golem: { source: 'special' },
  camel_husk: { source: 'special' },
  zombie_nautilus: { source: 'special' },
};
for (const [name, exp] of Object.entries(special)) {
  const r = rules[name];
  ok(`special ${name} non-natural`, r && r.natural === false);
  ok(`special ${name} source ${exp.source}`, r && r.source === exp.source, r && r.source);
  if (exp.sources) ok(`special ${name} sources`, r && exp.sources.every((s) => r.sources.includes(s)), r && JSON.stringify(r.sources));
  ok(`special ${name} not in NATURAL_SPAWN_MOBS263`, !NATURAL_SPAWN_MOBS263.includes(name));
  ok(`special ${name} naturalSpawns263 empty`, naturalSpawns263(name, 'monster').length === 0 && naturalSpawns263(name, 'creature').length === 0);
}

// Real placement predicates required by the audit.
const dark = (r) => r.light && r.light.kind === 'block' && r.light.min === 0 && r.light.max === 0;
ok('frog biomes swamp + mangrove_swamp', JSON.stringify(rules.frog.biomes) === JSON.stringify(['mangrove_swamp', 'swamp']));
ok('frog biome variants', rules.frog.biomeVariants && rules.frog.biomeVariants.temperate.includes('swamp') &&
  rules.frog.biomeVariants.warm.includes('desert') && rules.frog.biomeVariants.cold.includes('snowy_plains') &&
  rules.frog.variantIndex.temperate === 0 && rules.frog.variantIndex.warm === 1 && rules.frog.variantIndex.cold === 2);
ok('axolotl lush caves under y=0 water', JSON.stringify(rules.axolotl.biomes) === JSON.stringify(['lush_caves']) &&
  rules.axolotl.placement === 'IN_WATER' && rules.axolotl.blocks.includes('water') &&
  rules.axolotl.height && rules.axolotl.height.max <= 0);
ok('glow squid dark water', rules.glow_squid.placement === 'IN_WATER' && rules.glow_squid.blocks.includes('water') &&
  dark(rules.glow_squid) && rules.glow_squid.height && rules.glow_squid.height.max <= 30);
ok('goat on mountains', rules.goat.biomes.every((b) => /peak|slope|windswept|grove|taiga/.test(b)) &&
  rules.goat.biomes.includes('frozen_peaks') && rules.goat.height && rules.goat.height.min >= 60 &&
  rules.goat.blocks.includes('stone') && rules.goat.blocks.includes('snow'));
ok('hoglin crimson forest', JSON.stringify(rules.hoglin.biomes) === JSON.stringify(['crimson_forest']) &&
  rules.hoglin.blocks.includes('crimson_nylium'));
ok('strider on lava in all nether biomes', rules.strider.placement === 'IN_LAVA' && rules.strider.blocks.includes('lava') &&
  ['basalt_deltas', 'crimson_forest', 'nether_wastes', 'soul_sand_valley', 'warped_forest'].every((b) => rules.strider.biomes.includes(b)));
ok('sniffer only from egg', rules.sniffer.natural === false && rules.sniffer.source === 'egg' && rules.sniffer.sources.includes('sniffer_egg') && rules.sniffer.biomes.length === 0);
ok('warden summoned by sculk shrieker', rules.warden.source === 'sculk_shrieker' && rules.warden.sources.includes('sculk_shrieker'));
ok('tadpole from frogspawn', rules.tadpole.source === 'frogspawn' && rules.tadpole.placement === 'NO_RESTRICTIONS' && rules.tadpole.blocks.includes('water'));
ok('camel desert day', JSON.stringify(rules.camel.biomes) === JSON.stringify(['desert']));
ok('nautilus ocean water', rules.nautilus.placement === 'IN_WATER' && rules.nautilus.blocks.includes('water') && rules.nautilus.biomes.length >= 8);
ok('sulfur cube dark sulfur caves', JSON.stringify(rules.sulfur_cube.biomes) === JSON.stringify(['sulfur_caves']) && dark(rules.sulfur_cube));
ok('bogged/parched dark monsters', dark(rules.bogged) && dark(rules.parched) && rules.bogged.placement === 'ON_GROUND');
ok('skeleton_horse/ravager not natural', rules.skeleton_horse.natural === false && rules.ravager.natural === false);
ok('all 39 mobs referenced in creature/other registry entities', MOBS.every(([, n]) => !!rules[n]));

const chk = spawnSync(process.execPath, ['tools/build-mob-data263.mjs', '--check'], { encoding: 'utf8' });
ok('generator --check passes', chk.status === 0, (chk.stdout || '') + (chk.stderr || ''));

console.log(`mob-spawn-rules263: ${passed} passed, ${failed} failed`);
if (failed) { console.log(fails.slice(0, 20).join('\n')); process.exit(1); }
