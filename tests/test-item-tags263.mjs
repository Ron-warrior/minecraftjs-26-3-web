// 26.3 item tags: fuel, food, breed/tempt, plant, repair, tool and armor tag
// helpers (app/js/local/vanilla26/item-tags263.js).
//
// Values come from the real 26.3 client jar item data components (cooking_fuel,
// food, consumable) and the data/minecraft/tags/item registry.
//
// Run: node tests/test-item-tags263.mjs
import fs from 'node:fs';
import {
  EFFECT_IDS263, BREED_TAGS263, TEMPT_TAGS263,
  fuelBurnTimeFor263, fuelInfoFor263, isFuelFor263, furnaceFuelItems263, fuelTagItems263,
  furnaceFuelRemainder263, foodFor263, foodItems263, canAlwaysEat263, foodEffectEntries263,
  loveFoodTagForMob263, breedFoods263, isBreedFood263, temptItems263, isTemptItem263,
  plantableSeeds263, isPlantableSeed263, isEggItem263, toolKindFromTags263, toolItemsForTag263,
  isShears263, isTrimmableArmor263, isBundle263, isBeaconPayment263, isSmeltsToGlass263,
  isEnchantableItem263, itemTagsOf263, repairItems263, canRepairWith263, itemEnchantability263,
  VILLAGER_FOOD_ITEMS263, villagerFoods263, isVillagerFood263, villagerFoodNutrition263, isNautilusFood263,
} from '../app/js/local/vanilla26/item-tags263.js';
import { tag263, hasTag263, listTags263 } from '../app/js/local/vanilla26/tags263.js';

const root = process.cwd() + '/';
const items263 = JSON.parse(fs.readFileSync(root + 'app/data/mc263-items.json', 'utf8')).items;
const itemNames = new Set(items263.map((r) => r.name));

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}
const near = (a, b) => Math.abs(a - b) < 1e-4;

// ---- fuel (cooking_fuel component) ----------------------------------------
ok('347 fuel items in the 26.3 cooking_fuel component', furnaceFuelItems263().length === 347, String(furnaceFuelItems263().length));
ok('coal 1600 / fast 800; charcoal 1600', fuelBurnTimeFor263('coal') === 1600 && fuelBurnTimeFor263('coal', true) === 800 && fuelBurnTimeFor263('charcoal') === 1600);
ok('coal_block 16000 / 8000; blaze_rod 2400 / 1200; lava_bucket 20000 / 10000', fuelBurnTimeFor263('coal_block') === 16000 && fuelBurnTimeFor263('coal_block', true) === 8000 && fuelBurnTimeFor263('blaze_rod') === 2400 && fuelBurnTimeFor263('blaze_rod', true) === 1200 && fuelBurnTimeFor263('lava_bucket') === 20000 && fuelBurnTimeFor263('lava_bucket', true) === 10000);
ok('oak_planks 300, oak_log 300, oak_slab 150, oak_stairs 300, stick 100, oak_sapling 100', fuelBurnTimeFor263('oak_planks') === 300 && fuelBurnTimeFor263('oak_log') === 300 && fuelBurnTimeFor263('oak_slab') === 150 && fuelBurnTimeFor263('oak_stairs') === 300 && fuelBurnTimeFor263('stick') === 100 && fuelBurnTimeFor263('oak_sapling') === 100);
ok('poplar_planks 300, white_wool 100, white_carpet 67, white_wool_slab 50', fuelBurnTimeFor263('poplar_planks') === 300 && fuelBurnTimeFor263('white_wool') === 100 && fuelBurnTimeFor263('white_carpet') === 67 && fuelBurnTimeFor263('white_wool_slab') === 50);
ok('wooden_pickaxe 200, wooden_sword 200, bowl 100, fishing_rod 300, bow 300, crossbow 300', fuelBurnTimeFor263('wooden_pickaxe') === 200 && fuelBurnTimeFor263('wooden_sword') === 200 && fuelBurnTimeFor263('bowl') === 100 && fuelBurnTimeFor263('fishing_rod') === 300 && fuelBurnTimeFor263('bow') === 300 && fuelBurnTimeFor263('crossbow') === 300);
ok('ladder 300, crafting_table 300, chest 300, bookshelf 300, composter 300', ['ladder', 'crafting_table', 'chest', 'bookshelf', 'composter'].every((n) => fuelBurnTimeFor263(n) === 300));
ok('scaffolding 50 (26.3 uses the bamboo fuel provider, not 400)', fuelBurnTimeFor263('scaffolding') === 50 && fuelBurnTimeFor263('bamboo') === 50 && fuelBurnTimeFor263('bamboo', true) === 25);
ok('dried_kelp_block 4001 / fast 2000 (26.3 provider 4001)', fuelBurnTimeFor263('dried_kelp_block') === 4001 && fuelBurnTimeFor263('dried_kelp_block', true) === 2000);
ok('boats 1200, hanging signs 800, buttons 100, doors 200', fuelBurnTimeFor263('oak_boat') === 1200 && fuelBurnTimeFor263('oak_hanging_sign') === 800 && fuelBurnTimeFor263('oak_button') === 100 && fuelBurnTimeFor263('oak_door') === 200);
ok('every fuel has a positive normal and fast burn time and speed 1/2', furnaceFuelItems263().every((n) => { const f = fuelInfoFor263(n); return f.burnTime > 0 && f.fastBurnTime > 0 && f.speed === 1 && f.fastSpeed === 2; }));
ok('non-fuels: diamond, dirt, iron_pickaxe, white_candle, fire_charge', ['diamond', 'dirt', 'iron_pickaxe', 'white_candle', 'fire_charge'].every((n) => fuelBurnTimeFor263(n) === 0 && !isFuelFor263(n)));
ok('fuel remainder: lava_bucket -> bucket, water_bucket -> bucket, coal -> null', furnaceFuelRemainder263('lava_bucket') === 'bucket' && furnaceFuelRemainder263('water_bucket') === 'bucket' && furnaceFuelRemainder263('coal') === null);
ok('fuel tags: coals = coal + charcoal, furnace_minecart_fuel = coal + charcoal', JSON.stringify(fuelTagItems263('coals').sort()) === JSON.stringify(['charcoal', 'coal']) && JSON.stringify(fuelTagItems263('furnace_minecart_fuel').sort()) === JSON.stringify(['charcoal', 'coal']));
ok('fuel tag furnace_fuel_bottom_takeable = water_bucket + bucket', JSON.stringify(fuelTagItems263('furnace_fuel_bottom_takeable').sort()) === JSON.stringify(['bucket', 'water_bucket']));
ok('every fuel name exists in the 26.3 item registry', furnaceFuelItems263().every((n) => itemNames.has(n)));

// ---- food (food + consumable components) ----------------------------------
const foods = foodItems263();
ok('44 food items in the 26.3 food component', foods.length === 44, String(foods.length));
ok('every food has nutrition, saturation and consumeTicks > 0', foods.every((n) => { const f = foodFor263(n); return f && f.nutrition >= 0 && typeof f.saturation === 'number' && f.consumeTicks > 0; }));
ok('apple 4 / 2.4 / 1.6s = 32 ticks', (() => { const f = foodFor263('apple'); return f.nutrition === 4 && f.saturation === 2.4 && f.consumeSeconds === 1.6 && f.consumeTicks === 32 && !f.canAlwaysEat; })());
ok('bread 5 / 6; cooked_beef 8 / 12.8; cooked_porkchop 8 / 12.8; golden_carrot 6 / ~14.4', (() => { const b = foodFor263('bread'), c = foodFor263('cooked_beef'), g = foodFor263('golden_carrot'); return b.nutrition === 5 && b.saturation === 6 && c.nutrition === 8 && near(c.saturation, 12.8) && g.nutrition === 6 && near(g.saturation, 14.4); })());
ok('dried_kelp eats in 16 ticks (0.8s)', foodFor263('dried_kelp').consumeTicks === 16);
ok('golden_apple canAlwaysEat, regen II 100t + absorption 2400t -> ids 10 + 22', (() => { const f = foodFor263('golden_apple'); const e = foodEffectEntries263('golden_apple'); return f.canAlwaysEat && e.length === 2 && e[0].id === 10 && e[0].amplifier === 1 && e[0].duration === 100 && e[1].id === 22 && e[1].duration === 2400 && e[1].amplifier === 0; })());
ok('enchanted_golden_apple: regen II 400, resistance 6000, fire_resistance 6000, absorption IV 2400', (() => { const e = foodEffectEntries263('enchanted_golden_apple'); return e.length === 4 && e[0].id === 10 && e[0].duration === 400 && e[1].id === 11 && e[1].duration === 6000 && e[2].id === 12 && e[3].id === 22 && e[3].amplifier === 3 && e[3].duration === 2400; })());
ok('rotten_flesh: nutrition 4 / 0.8, 80% hunger 600t id 17', (() => { const f = foodFor263('rotten_flesh'); const e = foodEffectEntries263('rotten_flesh'); return f.nutrition === 4 && f.saturation === 0.8 && e.length === 1 && e[0].id === 17 && e[0].duration === 600 && e[0].probability === 0.8; })());
ok('spider_eye: poison 100t id 19; poisonous_potato: 60% poison 100t', (() => { const s = foodEffectEntries263('spider_eye'), p = foodEffectEntries263('poisonous_potato'); return s.length === 1 && s[0].id === 19 && s[0].duration === 100 && s[0].probability === 1 && p.length === 1 && p[0].id === 19 && p[0].probability === 0.6; })());
ok('pufferfish: poison II 1200, hunger III 300, nausea 300', (() => { const e = foodEffectEntries263('pufferfish'); return e.length === 3 && e[0].id === 19 && e[0].amplifier === 1 && e[0].duration === 1200 && e[1].id === 17 && e[1].amplifier === 2 && e[2].id === 9 && e[2].duration === 300; })());
ok('raw chicken: 30% hunger 600t (26.3 food component, no legacy special case needed)', (() => { const e = foodEffectEntries263('chicken'); return e.length === 1 && e[0].id === 17 && e[0].duration === 600 && e[0].probability === 0.3; })());
ok('honey_bottle: nutrition 6 / 1.2, canAlwaysEat, 40 ticks, removes poison', (() => { const f = foodFor263('honey_bottle'); return f.nutrition === 6 && f.saturation === 1.2 && f.canAlwaysEat && f.consumeTicks === 40 && f.effects.some((x) => x.type === 'remove_effects' && x.effects.includes('poison')); })());
ok('chorus_fruit: canAlwaysEat + teleport_randomly effect; suspicious_stew canAlwaysEat', (() => { const c = foodFor263('chorus_fruit'), s = foodFor263('suspicious_stew'); return c.canAlwaysEat && c.effects.some((x) => x.type === 'teleport_randomly') && s.canAlwaysEat && s.nutrition === 6; })());
ok('milk_bucket and ominous_bottle are not food items', foodFor263('milk_bucket') === null && foodFor263('ominous_bottle') === null && !foodItems263().includes('milk_bucket'));
ok('bucket fish food entries are real 26.3 data (cod_bucket, salmon_bucket, tropical_fish_bucket, pufferfish_bucket)', ['cod_bucket', 'salmon_bucket', 'tropical_fish_bucket', 'pufferfish_bucket'].every((n) => foodFor263(n) !== null));
ok('canAlwaysEat263: golden_apple true, apple false, honey_bottle true', canAlwaysEat263('golden_apple') === true && canAlwaysEat263('apple') === false && canAlwaysEat263('honey_bottle') === true);
ok('all food names exist in the 26.3 item registry', foods.every((n) => itemNames.has(n)));
ok('EFFECT_IDS263 maps the classic + 26.3 effect names', EFFECT_IDS263.regeneration === 10 && EFFECT_IDS263.absorption === 22 && EFFECT_IDS263.hunger === 17 && EFFECT_IDS263.infested === 39 && EFFECT_IDS263.raid_omen === 35);

// ---- breeding / temptation tags -------------------------------------------
ok('BREED_TAGS263 has 32 mob entries and every tag resolves non-empty', Object.keys(BREED_TAGS263).length === 32 && Object.entries(BREED_TAGS263).every(([mob, tag]) => listTags263('item').includes(tag) && breedFoods263(mob).length > 0));
ok('villager food is the real 26.3 villager_food component (bread, carrot, potato, beetroot), not villager_plantable_seeds', JSON.stringify(VILLAGER_FOOD_ITEMS263) === JSON.stringify(['beetroot', 'bread', 'carrot', 'potato']) && JSON.stringify(villagerFoods263()) === JSON.stringify(['beetroot', 'bread', 'carrot', 'potato']) && villagerFoodNutrition263('bread') === 4 && villagerFoodNutrition263('carrot') === 1 && villagerFoodNutrition263('potato') === 1 && villagerFoodNutrition263('beetroot') === 1 && isVillagerFood263('bread') && !isVillagerFood263('wheat_seeds') && JSON.stringify(breedFoods263('villager')) === JSON.stringify(['beetroot', 'bread', 'carrot', 'potato']) && isBreedFood263('villager', 'bread') && isBreedFood263('villager', 'beetroot') && !isBreedFood263('villager', 'wheat_seeds') && loveFoodTagForMob263('villager') === null);
ok('every breeding food name exists in the 26.3 item registry', Object.keys(BREED_TAGS263).every((mob) => breedFoods263(mob).every((n) => itemNames.has(n))));
ok('pig food = carrot, potato, beetroot', JSON.stringify(breedFoods263('pig').slice().sort()) === JSON.stringify(['beetroot', 'carrot', 'potato']) && isBreedFood263('pig', 'carrot') && !isBreedFood263('pig', 'wheat'));
ok('cow and sheep food = wheat; mooshroom uses cow food', JSON.stringify(breedFoods263('cow')) === JSON.stringify(['wheat']) && JSON.stringify(breedFoods263('sheep')) === JSON.stringify(['wheat']) && breedFoods263('mooshroom').includes('wheat'));
ok('chicken food = 6 seed items (wheat_seeds, melon_seeds, pumpkin_seeds, beetroot_seeds, torchflower_seeds, pitcher_pod)', breedFoods263('chicken').length === 6 && ['wheat_seeds', 'melon_seeds', 'pumpkin_seeds', 'beetroot_seeds', 'torchflower_seeds', 'pitcher_pod'].every((n) => isBreedFood263('chicken', n)));
ok('wolf food = 18 meats incl beef, chicken, rotten_flesh, cod, rabbit_stew', breedFoods263('wolf').length === 18 && ['beef', 'chicken', 'rotten_flesh', 'cod', 'cooked_salmon', 'rabbit_stew'].every((n) => isBreedFood263('wolf', n)));
ok('cat and ocelot food = cod + salmon', JSON.stringify(breedFoods263('cat').slice().sort()) === JSON.stringify(['cod', 'salmon']) && JSON.stringify(breedFoods263('ocelot').slice().sort()) === JSON.stringify(['cod', 'salmon']));
ok('rabbit food = carrot, golden_carrot, dandelion; horse/donkey/mule food = 8 items incl hay_block + golden_apple', JSON.stringify(breedFoods263('rabbit').slice().sort()) === JSON.stringify(['carrot', 'dandelion', 'golden_carrot']) && breedFoods263('horse').length === 8 && breedFoods263('donkey').includes('hay_block') && breedFoods263('mule').includes('golden_apple'));
ok('26.3 mobs: camel cactus, camel_husk rabbit_foot, armadillo spider_eye, axolotl tropical_fish_bucket, fox sweet_berries, frog slime_ball', isBreedFood263('camel', 'cactus') && isBreedFood263('camel_husk', 'rabbit_foot') && isBreedFood263('armadillo', 'spider_eye') && isBreedFood263('axolotl', 'tropical_fish_bucket') && isBreedFood263('fox', 'sweet_berries') && isBreedFood263('frog', 'slime_ball'));
ok('26.3 mobs: bee 29 flowers, goat wheat, hoglin crimson_fungus, happy_ghast snowball, strider warped_fungus, sniffer torchflower_seeds, sulfur_cube slime_ball, zombie_horse red_mushroom', breedFoods263('bee').length === 29 && isBreedFood263('goat', 'wheat') && isBreedFood263('hoglin', 'crimson_fungus') && isBreedFood263('happy_ghast', 'snowball') && isBreedFood263('strider', 'warped_fungus') && isBreedFood263('sniffer', 'torchflower_seeds') && isBreedFood263('sulfur_cube', 'slime_ball') && isBreedFood263('zombie_horse', 'red_mushroom'));
ok('turtle food = seagrass, panda bamboo, parrot 6 seeds, llama wheat + hay_block, nautilus 10 fish items', isBreedFood263('turtle', 'seagrass') && isBreedFood263('panda', 'bamboo') && breedFoods263('parrot').length === 6 && isBreedFood263('llama', 'hay_block') && breedFoods263('nautilus').length === 10);
ok('unknown mob names have no breeding foods', breedFoods263('creeper').length === 0 && loveFoodTagForMob263('enderman') === null);
ok('TEMPT_TAGS263: horse golden_carrot/golden_apple/enchanted_golden_apple, llama hay_block, happy_ghast snowball + 16 harnesses, strider warped_fungus_on_a_stick, nautilus pufferfish_bucket', temptItems263('horse').length === 3 && isTemptItem263('horse', 'golden_carrot') && isTemptItem263('llama', 'hay_block') && temptItems263('happy_ghast').length === 17 && isTemptItem263('happy_ghast', 'white_harness') && isTemptItem263('strider', 'warped_fungus_on_a_stick') && isTemptItem263('nautilus', 'pufferfish_bucket'));
ok('TEMPT_TAGS263 covers normal Animal food-tag temptation and tadpole/frog (cow wheat, pig carrot, tadpole slime_ball)', Object.keys(TEMPT_TAGS263).length === 33 && isTemptItem263('cow', 'wheat') && isTemptItem263('pig', 'carrot') && isTemptItem263('tadpole', 'slime_ball') && isTemptItem263('frog', 'slime_ball') && !isTemptItem263('cow', 'carrot') && !isTemptItem263('villager', 'bread'));
ok('nautilus isFood state: untamed adult taming items (pufferfish), tamed/baby nautilus_food (cod)', isNautilusFood263('pufferfish') && !isNautilusFood263('cod') && isNautilusFood263('cod', { tamed: true }) && isNautilusFood263('salmon', { baby: true }) && isNautilusFood263('cod_bucket', { tamed: true }));
ok('every TEMPT_TAGS263 tag resolves and every item exists', Object.values(TEMPT_TAGS263).every((t) => tag263('item', t).length > 0 && tag263('item', t).every((n) => itemNames.has(n))));

// ---- planting / eggs -------------------------------------------------------
ok('plantable seeds = wheat_seeds, potato, carrot, beetroot_seeds, torchflower_seeds, pitcher_pod', JSON.stringify(plantableSeeds263().slice().sort()) === JSON.stringify(['beetroot_seeds', 'carrot', 'pitcher_pod', 'potato', 'torchflower_seeds', 'wheat_seeds']) && isPlantableSeed263('carrot') && !isPlantableSeed263('bread'));
ok('eggs tag = egg, blue_egg, brown_egg (spawn eggs are not in it)', JSON.stringify(tag263('item', 'eggs').slice().sort()) === JSON.stringify(['blue_egg', 'brown_egg', 'egg']) && isEggItem263('egg') && isEggItem263('blue_egg') && !isEggItem263('pig_spawn_egg'));

// ---- tool / armor / item family helpers -----------------------------------
ok('toolKindFromTags263: wooden/stone/copper/iron/diamond/golden/netherite pickaxe -> pickaxe; axes/shovels/hoes/swords', ['wooden_pickaxe', 'stone_pickaxe', 'copper_pickaxe', 'iron_pickaxe', 'diamond_pickaxe', 'golden_pickaxe', 'netherite_pickaxe'].every((n) => toolKindFromTags263(n) === 'pickaxe') && toolKindFromTags263('copper_axe') === 'axe' && toolKindFromTags263('diamond_shovel') === 'shovel' && toolKindFromTags263('golden_hoe') === 'hoe' && toolKindFromTags263('netherite_sword') === 'sword');
ok('toolKindFromTags263: stick, dirt, apple -> null; shears not in a tool tag', toolKindFromTags263('stick') === null && toolKindFromTags263('dirt') === null && toolKindFromTags263('apple') === null && toolKindFromTags263('shears') === null);
ok('toolItemsForTag263: pickaxes 7, axes 7, shovels 7, hoes 7, swords 7', ['pickaxes', 'axes', 'shovels', 'hoes', 'swords'].every((t) => toolItemsForTag263(t).length === 7));
ok('isShears263: shears true, iron_pickaxe false', isShears263('shears') && !isShears263('iron_pickaxe'));
ok('trimmable armor 29 incl copper_boots, leather_boots, turtle_helmet; not elytra', tag263('item', 'trimmable_armor').length === 29 && isTrimmableArmor263('copper_boots') && isTrimmableArmor263('turtle_helmet') && !isTrimmableArmor263('elytra'));
ok('bundles tag has 17 colored bundles; isBundle263 true for bundle + white_bundle, false for chest', tag263('item', 'bundles').length === 17 && isBundle263('bundle') && isBundle263('white_bundle') && !isBundle263('chest'));
ok('beacon payments: netherite_ingot, emerald, diamond, gold_ingot, iron_ingot', ['netherite_ingot', 'emerald', 'diamond', 'gold_ingot', 'iron_ingot'].every((n) => isBeaconPayment263(n)) && !isBeaconPayment263('coal'));
ok('smelts_to_glass: sand + red_sand', isSmeltsToGlass263('sand') && isSmeltsToGlass263('red_sand') && !isSmeltsToGlass263('gravel'));
ok('enchantable items: diamond_pickaxe true, dirt false; values wood 15, golden 22, iron 14, diamond 10, netherite 15, stone 5, leather 15', isEnchantableItem263('diamond_pickaxe') && !isEnchantableItem263('dirt') && itemEnchantability263('wooden_pickaxe') === 15 && itemEnchantability263('golden_sword') === 22 && itemEnchantability263('iron_pickaxe') === 14 && itemEnchantability263('diamond_sword') === 10 && itemEnchantability263('netherite_sword') === 15 && itemEnchantability263('stone_pickaxe') === 5 && itemEnchantability263('leather_boots') === 15);
ok('repair tags: diamond_pickaxe <- diamond, leather_boots <- leather, elytra <- phantom_membrane, turtle_helmet <- turtle_scute', canRepairWith263('diamond_pickaxe', 'diamond') && !canRepairWith263('diamond_pickaxe', 'iron_ingot') && repairItems263('leather_boots').includes('leather') && repairItems263('elytra').includes('phantom_membrane') && repairItems263('turtle_helmet').includes('turtle_scute'));
ok('itemTagsOf263: diamond_pickaxe is in pickaxes, enchantable/mining, enchantable/durability, not in axes', itemTagsOf263('diamond_pickaxe').includes('pickaxes') && itemTagsOf263('diamond_pickaxe').includes('enchantable/mining') && itemTagsOf263('diamond_pickaxe').includes('enchantable/durability') && !itemTagsOf263('diamond_pickaxe').includes('axes'));
ok('hasTag263 item: white_wool in wool, torchflower in small_flowers', hasTag263('item', 'wool', 'white_wool') && hasTag263('item', 'small_flowers', 'torchflower'));
ok('every breeding food resolves through hasTag263 (isBreedFood263 consistent)', Object.keys(BREED_TAGS263).every((mob) => breedFoods263(mob).every((n) => isBreedFood263(mob, n))));

if (failed) {
  console.error(`FAILURES (${failed}):`);
  for (const f of failures) console.error(' - ' + f);
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(1);
}
console.log(`${passed} passed, 0 failed`);
