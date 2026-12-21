// Exact 26.3 tag data gates (item 12, part 4).
//
// Checks the two tag data approximations fixed in item 12:
//   1. requiresCorrectToolForDrops is the exact per-block Blocks.class property
//      (470 of 1286 blocks), not a tag/tier/hand-free derivation. The old
//      derivation differed on 41 blocks (copper doors/lanterns/golem statues,
//      amethyst buds, packed_mud, crafter, command blocks, ...).
//   2. Villager food is the real 26.3 villager_food item component (bread,
//      carrot, potato, beetroot), not villager_plantable_seeds; animal
//      temptation uses real food/temptation tags and nautilus is state-aware.
// Also checks all 20 tag registries / 883 tag files from the 26.3 client jar
// (including worldgen/* and villager_trade) resolve with no leftovers.
//
// Run: node tests/test-tags-exact263.mjs
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import {
  REQUIRES_TOOL263, HAND_FREE_PICKAXE263, EXTRA_REQUIRES_TOOL263,
  blockNeedsTool263, blockRequiresTool263,
} from '../app/js/local/vanilla26/mining263.js';
import {
  TAG_FAMILIES, tagCounts263, listTags263, tag263, hasTag263, tagsOf263,
  villagerFood263, villagerFoodNames263, fuelInfo263,
} from '../app/js/local/vanilla26/tags263.js';
import {
  VILLAGER_FOOD_ITEMS263, villagerFoods263, isVillagerFood263, villagerFoodNutrition263,
  breedFoods263, isBreedFood263, loveFoodTagForMob263, temptItems263, isTemptItem263,
  isNautilusFood263, TEMPT_TAGS263, plantableSeeds263,
} from '../app/js/local/vanilla26/item-tags263.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks263 = load('app/data/mc263-blocks.json').blocks;
const blockNames = new Set(blocks263.map((b) => b.name));
const tagsJson = load('app/data/mc263-tags.json');

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sorted = (a) => [...a].sort();

// ---- exact per-block requiresCorrectToolForDrops ---------------------------
ok('exact requiresCorrectToolForDrops list has 470 of 1286 blocks', REQUIRES_TOOL263.length === 470 && blocks263.length === 1286, String(REQUIRES_TOOL263.length));
ok('hand-free pickaxe list has 80 blocks; non-pickaxe tool blocks have 8', HAND_FREE_PICKAXE263.length === 80 && EXTRA_REQUIRES_TOOL263.length === 8, `${HAND_FREE_PICKAXE263.length}/${EXTRA_REQUIRES_TOOL263.length}`);
ok('exact tool list is sorted and unique', eq(REQUIRES_TOOL263, sorted(new Set(REQUIRES_TOOL263))));
ok('every requires-tool name is a real 26.3 block', REQUIRES_TOOL263.every((n) => blockNames.has(n)));
ok('blockNeedsTool263 equals the exact Blocks.class property for all 1286 blocks',
  blocks263.every((b) => blockNeedsTool263(b.name) === REQUIRES_TOOL263.includes(b.name)));
const pickaxe = tag263('block', 'mineable/pickaxe');
const pickaxeSet = new Set(pickaxe);
ok('HAND_FREE_PICKAXE263 is exactly the mineable/pickaxe blocks with the property false',
  eq(HAND_FREE_PICKAXE263, sorted(pickaxe.filter((n) => !REQUIRES_TOOL263.includes(n)))));
ok('EXTRA_REQUIRES_TOOL263 is exactly the true blocks outside mineable/pickaxe',
  eq(EXTRA_REQUIRES_TOOL263, sorted(REQUIRES_TOOL263.filter((n) => !pickaxeSet.has(n)))));

// 36 blocks the old tag/tier/hand-free derivation wrongly marked tool-required.
const oldOver = [
  'packed_mud', 'bell', 'lantern', 'soul_lantern', 'copper_lantern',
  'exposed_copper_lantern', 'weathered_copper_lantern', 'oxidized_copper_lantern',
  'waxed_copper_lantern', 'waxed_exposed_copper_lantern', 'waxed_weathered_copper_lantern',
  'waxed_oxidized_copper_lantern', 'amethyst_cluster', 'large_amethyst_bud',
  'medium_amethyst_bud', 'small_amethyst_bud', 'copper_door', 'exposed_copper_door',
  'weathered_copper_door', 'oxidized_copper_door', 'waxed_copper_door',
  'waxed_exposed_copper_door', 'waxed_weathered_copper_door', 'waxed_oxidized_copper_door',
  'copper_golem_statue', 'exposed_copper_golem_statue', 'weathered_copper_golem_statue',
  'oxidized_copper_golem_statue', 'waxed_copper_golem_statue', 'waxed_exposed_copper_golem_statue',
  'waxed_weathered_copper_golem_statue', 'waxed_oxidized_copper_golem_statue',
  'pointed_dripstone', 'sulfur_spike', 'crafter', 'heavy_core',
];
ok('all 36 blocks wrongly required by the old derivation now drop by hand',
  oldOver.length === 36 && oldOver.every((n) => blockNames.has(n) && blockNeedsTool263(n) === false));
const oldUnder = ['command_block', 'repeating_command_block', 'chain_command_block', 'structure_block', 'jigsaw'];
ok('all 5 tool blocks outside mineable/pickaxe (command/structure/jigsaw) now require a tool',
  oldUnder.every((n) => blockNeedsTool263(n) === true));
for (const [n, want] of [
  ['copper_door', false], ['copper_trapdoor', true], ['exposed_copper_door', false],
  ['waxed_copper_trapdoor', true], ['iron_door', false], ['iron_trapdoor', true],
  ['lantern', false], ['bell', false], ['packed_mud', false], ['crafter', false],
  ['heavy_core', false], ['amethyst_cluster', false], ['pointed_dripstone', false],
  ['sulfur_spike', false], ['command_block', true], ['structure_block', true], ['jigsaw', true],
  ['deepslate_gold_ore', true], ['cobblestone_stairs', true], ['stone_stairs', true],
  ['stone_slab', true], ['white_concrete_stairs', true], ['oak_slab', false],
  ['snow', true], ['snow_block', true], ['cobweb', true], ['stone', true], ['dirt', false], ['oak_log', false],
]) ok(`exact requiresCorrectToolForDrops(${n}) = ${want}`, blockNeedsTool263(n) === want);
ok('explicit legacy row / opts override still wins over the exact table',
  blockNeedsTool263('copper_door', { requiresTool: true }) === true &&
  blockNeedsTool263('stone', { requiresTool: false }) === false &&
  blockRequiresTool263('stone', { requiresTool: false }) === false &&
  blockRequiresTool263('stone') === true);

// ---- all 20 tag registries from the 26.3 jar ------------------------------
const EXPECTED_COUNTS = {
  banner_pattern: 11, block: 300, damage_type: 36, dialog: 2, enchantment: 22,
  entity_type: 49, fluid: 10, game_event: 5, instrument: 3, item: 236,
  painting_variant: 1, point_of_interest_type: 3, potion: 5, timeline: 4,
  villager_trade: 73, 'worldgen/biome': 86, 'worldgen/feature': 1,
  'worldgen/flat_level_generator_preset': 1, 'worldgen/structure': 33, 'worldgen/world_preset': 2,
};
const counts = tagCounts263();
ok('all 20 real 26.3 tag registries are present', TAG_FAMILIES.length === 20 && eq(TAG_FAMILIES, sorted(Object.keys(EXPECTED_COUNTS))));
ok('tag counts match the 26.3 jar breakdown (883 tag files total)',
  eq(counts, EXPECTED_COUNTS) && Object.values(counts).reduce((a, b) => a + b, 0) === 883);
ok('the five core gameplay families keep 643 tags', counts.item + counts.block + counts.entity_type + counts.enchantment + counts.damage_type === 643);
ok('tag JSON counts and sorted registry names match runtime data',
  TAG_FAMILIES.every((f) => tagsJson.counts[f] === counts[f] && eq(tagsJson.registry[f], listTags263(f))));
ok('no unresolved node references and no unknown values in the full tag table',
  tagsJson.unresolvedRefs.length === 0 && tagsJson.unknownValues.length === 0, tagsJson.unresolvedRefs.slice(0, 5).join(','));
ok('every stored resolved list equals the runtime resolver for all 20 registries', (() => {
  for (const fam of TAG_FAMILIES) {
    for (const t of listTags263(fam)) {
      if (!eq(tagsJson.tags[fam][t].resolved, tag263(fam, t))) return false;
    }
  }
  return true;
})());
ok('worldgen/biome has_structure tags resolve their biome names',
  eq(tag263('worldgen/biome', 'has_structure/abandoned_camp_forest'), ['forest']) &&
  tag263('worldgen/biome', 'is_ocean').length === 9 && hasTag263('worldgen/biome', 'is_ocean', 'ocean') &&
  hasTag263('worldgen/biome', 'is_ocean', 'deep_ocean'));
ok('worldgen/structure ocean_ruin resolves cold + warm and is not mixed with biome tags',
  eq(sorted(tag263('worldgen/structure', 'ocean_ruin')), ['ocean_ruin_cold', 'ocean_ruin_warm']));
ok('worldgen/world_preset normal resolves its 5 presets',
  eq(sorted(tag263('worldgen/world_preset', 'normal')), ['amplified', 'flat', 'large_biomes', 'normal', 'single_biome_surface']));
ok('nested tag refs resolve inside villager_trade, instrument and timeline',
  eq(tag263('villager_trade', 'common_smith/level_1'), ['smith/1/coal_emerald']) &&
  tag263('instrument', 'goat_horns').length === 8 && hasTag263('instrument', 'goat_horns', 'ponder_goat_horn') &&
  tag263('timeline', 'in_end').length >= 1 && tag263('timeline', 'universal').length >= 1);
ok('fluid/game_event/banner_pattern/potion/point_of_interest/painting/dialog registries resolve',
  eq(sorted(tag263('fluid', 'water')), ['flowing_water', 'water']) &&
  eq(tag263('game_event', 'allay_can_listen'), ['note_block_play']) &&
  eq(tag263('banner_pattern', 'pattern_item/creeper'), ['creeper']) &&
  tag263('potion', 'tradeable').length === 41 && hasTag263('potion', 'tradeable', 'night_vision') &&
  eq(sorted(tag263('point_of_interest_type', 'bee_home')), ['bee_nest', 'beehive']) &&
  tag263('painting_variant', 'placeable').length === 47 &&
  tag263('dialog', 'quick_actions').length === 0 &&
  tag263('worldgen/feature', 'can_spawn_from_bone_meal').length >= 1);
ok('reverse lookup tagsOf263 works in the new registries', tagsOf263('fluid', 'water').includes('water') && tagsOf263('worldgen/biome', 'ocean').includes('is_ocean'));

// ---- real villager_food component ------------------------------------------
ok('villager_food component has exactly bread, carrot, potato, beetroot (nutrition 4/1/1/1)',
  eq(villagerFoodNames263(), ['beetroot', 'bread', 'carrot', 'potato']) &&
  eq(VILLAGER_FOOD_ITEMS263, ['beetroot', 'bread', 'carrot', 'potato']) &&
  eq(villagerFoods263(), ['beetroot', 'bread', 'carrot', 'potato']) &&
  villagerFood263('bread') === 4 && villagerFood263('carrot') === 1 &&
  villagerFood263('potato') === 1 && villagerFood263('beetroot') === 1 &&
  villagerFoodNutrition263('bread') === 4 && villagerFood263('wheat') === 0);
ok('villager breeding food uses villager_food, not villager_plantable_seeds',
  isVillagerFood263('bread') && isVillagerFood263('beetroot') && !isVillagerFood263('wheat_seeds') &&
  eq(breedFoods263('villager'), ['beetroot', 'bread', 'carrot', 'potato']) &&
  isBreedFood263('villager', 'bread') && isBreedFood263('villager', 'carrot') &&
  !isBreedFood263('villager', 'wheat_seeds') && !isBreedFood263('villager', 'wheat') &&
  loveFoodTagForMob263('villager') === null);
ok('villager_plantable_seeds stays the real farmer planting tag (seeds/potato/carrot, no bread)',
  eq(sorted(plantableSeeds263()), ['beetroot_seeds', 'carrot', 'pitcher_pod', 'potato', 'torchflower_seeds', 'wheat_seeds']));

// ---- exact temptation tags -------------------------------------------------
ok('animal temptation follows the real food tag (cow wheat, pig carrot, frog/tadpole slime_ball)',
  Object.keys(TEMPT_TAGS263).length === 33 &&
  eq(temptItems263('cow'), ['wheat']) && isTemptItem263('cow', 'wheat') && !isTemptItem263('cow', 'carrot') &&
  isTemptItem263('pig', 'carrot') && isTemptItem263('tadpole', 'slime_ball') &&
  isTemptItem263('frog', 'slime_ball') && isTemptItem263('parrot', 'wheat_seeds') === tag263('item', 'parrot_food').includes('wheat_seeds'));
ok('specific temptation tags stay exact (horse, llama, happy_ghast, strider, nautilus, zombie_horse, camel)',
  eq(sorted(temptItems263('horse')), ['enchanted_golden_apple', 'golden_apple', 'golden_carrot']) &&
  !isTemptItem263('horse', 'wheat') && isTemptItem263('llama', 'hay_block') &&
  isTemptItem263('happy_ghast', 'white_harness') && isTemptItem263('strider', 'warped_fungus_on_a_stick') &&
  isTemptItem263('nautilus', 'pufferfish_bucket') && isTemptItem263('zombie_horse', 'red_mushroom') &&
  isTemptItem263('camel', 'cactus') && isTemptItem263('camel_husk', 'rabbit_foot'));
ok('every TEMPT_TAGS263 target is a real non-empty item tag; villager is not food-tempted',
  Object.values(TEMPT_TAGS263).every((t) => listTags263('item').includes(t) && tag263('item', t).length > 0) &&
  !isTemptItem263('villager', 'bread'));
ok('nautilus isFood state uses taming items when untamed adult and nautilus_food when tamed/baby',
  isNautilusFood263('pufferfish') && isNautilusFood263('pufferfish_bucket') &&
  !isNautilusFood263('cod') && !isNautilusFood263('cod_bucket') &&
  isNautilusFood263('cod', { tamed: true }) && isNautilusFood263('cod_bucket', { tamed: true }) &&
  isNautilusFood263('salmon', { baby: true }));

// ---- fuel remainder and extractor check ------------------------------------
ok('fuel remainder uses the real craftRemainder (lava/water bucket -> bucket) and water is not a fuel',
  fuelInfo263('lava_bucket') !== null && fuelInfo263('water_bucket') === null);
const check = spawnSync(process.execPath, ['tools/build-tags263.mjs', '--check'], { encoding: 'utf8' });
ok('tools/build-tags263.mjs --check passes with all 20 registries and villager_food',
  check.status === 0, (check.stdout || '') + (check.stderr || ''));

if (failed) {
  console.error(`FAILURES (${failed}):`);
  for (const f of failures) console.error(' - ' + f);
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(1);
}
console.log(`${passed} passed, 0 failed`);
