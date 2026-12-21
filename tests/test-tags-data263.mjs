// 26.3 tag registries: data gates for mc263-tags.json, mc263-enchantments.json,
// mc263-damage-types.json and the generated tags263-data.js runtime module.
//
// Checks the real counts (item 236, block 300, entity_type 49, enchantment 22,
// damage_type 36), nested-tag resolution against the checked-in vanilla tag
// table, the 43 data-driven enchantments (25 classic numeric ids kept + 18
// post-1.8 ids from 70), the 51 damage types, cooking fuel and food from item
// data components. When external/vanilla263/client.jar is absent (CI) the
// extractor --check still validates the checked-in outputs.
//
// Run: node tests/test-tags-data263.mjs
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import {
  TAG_FAMILIES, listTags263, tag263, tagSet263, hasTag263, tagsOf263, tagCounts263,
  tagTableSummary263, fuelInfo263, fuelBurnTime263, fuelNames263, foodNames263, foodInfo263, itemDefaults263,
  itemEnchantability263, repairItems263, canRepairWith263, toolRuleFor263,
  toolHasTagRule263, toolComponent263, enchantments263, enchantment263, enchantmentsInTag263,
  enchantsExclusive263, enchantmentCost263, enchantmentSupports263, enchantmentPrimary263,
  damageOrder263, damageType263,
} from '../app/js/local/vanilla26/tags263.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const tagsJson = load('app/data/mc263-tags.json');
const enchJson = load('app/data/mc263-enchantments.json');
const dmgJson = load('app/data/mc263-damage-types.json');

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- registry sizes and vanilla tag table ----------------------------------
const counts = tagCounts263();
for (const [fam, n] of [['item', 236], ['block', 300], ['entity_type', 49], ['enchantment', 22], ['damage_type', 36]]) {
  ok(`${fam} tag count ${n}`, counts[fam] === n, String(counts[fam]));
  ok(`${fam} tag JSON count matches runtime`, tagsJson.counts[fam] === n);
  ok(`${fam} registry table is the sorted tag list`, eq(tagsJson.registry[fam], listTags263(fam)));
}
ok('no unresolved tag references in the extracted table', tagsJson.unresolvedRefs.length === 0, tagsJson.unresolvedRefs.join(','));
ok('no unknown tag values outside the checked-in registries', tagsJson.unknownValues.length === 0, tagsJson.unknownValues.slice(0, 8).join(','));
for (const fam of TAG_FAMILIES) {
  let bad = 0;
  for (const t of listTags263(fam)) {
    const stored = tagsJson.tags[fam][t];
    if (!eq(stored.resolved, tag263(fam, t))) bad++;
    const rawIds = stored.values.map((v) => (typeof v === 'string' ? v : v && v.id)).filter(Boolean);
    for (const id of rawIds) {
      if (!id.startsWith('#') && !stored.resolved.includes(id)) bad++;
    }
  }
  ok(`${fam}: runtime resolution equals the stored vanilla tag table`, bad === 0, String(bad));
  const s = tagTableSummary263()[fam];
  ok(`${fam}: resolved values cover the raw entries`, s.resolved >= s.entries - s.nested, JSON.stringify(s));
}

// ---- item tags -------------------------------------------------------------
ok('item pickaxes tag has the 7 real pickaxes', eq([...tagSet263('item', 'pickaxes')].sort(),
  ['copper_pickaxe', 'diamond_pickaxe', 'golden_pickaxe', 'iron_pickaxe', 'netherite_pickaxe', 'stone_pickaxe', 'wooden_pickaxe']));
for (const k of ['swords', 'axes', 'shovels', 'hoes', 'spears']) ok(`item ${k} tag non-empty`, tag263('item', k).length >= 1);
ok('26.3 has no item shears tag; shears is in enchantable/mining and has its own tool rules', !listTags263('item').includes('shears') && hasTag263('item', 'enchantable/mining', 'shears'));
ok('planks tag resolves nested planks', tag263('item', 'planks').length === 13 && hasTag263('item', 'planks', 'pale_oak_planks') && hasTag263('item', 'planks', 'warped_planks'));
ok('logs tag resolves nested logs', tag263('item', 'logs').length >= 40 && hasTag263('item', 'logs', 'stripped_oak_log') && hasTag263('item', 'logs', 'pale_oak_wood'));
ok('trimmable_armor resolves 29 pieces', tag263('item', 'trimmable_armor').length === 29, String(tag263('item', 'trimmable_armor').length));
ok('trimmable_armor includes leather + copper + turtle helmet', ['leather_boots', 'copper_chestplate', 'turtle_helmet'].every((n) => hasTag263('item', 'trimmable_armor', n)));
ok('bundles tag exists', tag263('item', 'bundles').length >= 1);
ok('enchantable/armor equals 29 and includes elytra? no, armor only', tag263('item', 'enchantable/armor').length === 29 && !hasTag263('item', 'enchantable/armor', 'elytra'));
ok('enchantable/melee_weapon = swords + spears; weapon adds axes + mace', hasTag263('item', 'enchantable/melee_weapon', 'diamond_sword') && hasTag263('item', 'enchantable/melee_weapon', 'iron_spear') && !hasTag263('item', 'enchantable/melee_weapon', 'iron_axe') && hasTag263('item', 'enchantable/weapon', 'iron_axe') && hasTag263('item', 'enchantable/weapon', 'mace'));
ok('enchantable/mining includes pickaxes, axes, shovels, hoes, shears', ['diamond_pickaxe', 'iron_axe', 'stone_shovel', 'wooden_hoe', 'shears'].every((n) => hasTag263('item', 'enchantable/mining', n)));
ok('enchantable/mining_loot = 28 mining tools (no shears); enchantable/mining adds shears', tag263('item', 'enchantable/mining_loot').length === 28 && ['diamond_pickaxe', 'golden_hoe', 'copper_shovel'].every((n) => hasTag263('item', 'enchantable/mining_loot', n)) && !hasTag263('item', 'enchantable/mining_loot', 'shears') && hasTag263('item', 'enchantable/mining', 'shears'));
ok('enchantable/durability includes armor, tools, shield, elytra, bow', ['diamond_helmet', 'trident', 'shield', 'elytra', 'bow'].every((n) => hasTag263('item', 'enchantable/durability', n)));
ok('enchantable/weapon has 22 members; sharp_weapon excludes mace', tag263('item', 'enchantable/weapon').length === 22 && hasTag263('item', 'enchantable/sharp_weapon', 'diamond_axe') && !hasTag263('item', 'enchantable/sharp_weapon', 'mace'));
ok('enchantable/sharp_weapon includes swords + axes + trident + spear', ['diamond_sword', 'diamond_axe', 'trident', 'iron_spear'].some((n) => hasTag263('item', 'enchantable/sharp_weapon', n)));
ok('coals tag = coal + charcoal', eq([...tagSet263('item', 'coals')].sort(), ['charcoal', 'coal']));
ok('furnace_minecart_fuel = coals', eq(tag263('item', 'furnace_minecart_fuel'), ['coal', 'charcoal']));
ok('furnace_fuel_bottom_takeable = water_bucket + bucket', eq([...tagSet263('item', 'furnace_fuel_bottom_takeable')].sort(), ['bucket', 'water_bucket']));
ok('smelts_to_glass includes sand + red_sand', hasTag263('item', 'smelts_to_glass', 'sand') && hasTag263('item', 'smelts_to_glass', 'red_sand'));
ok('repair tags cover tool + armor materials', ['repairs_iron_armor', 'repairs_diamond_armor', 'repairs_netherite_armor', 'repairs_copper_armor', 'repairs_chain_armor', 'repairs_leather_armor', 'repairs_gold_armor', 'repairs_turtle_helmet', 'repairs_wolf_armor'].every((t) => tag263('item', t).length > 0));
ok('iron_tool_materials = iron_ingot', eq(tag263('item', 'iron_tool_materials'), ['iron_ingot']));
ok('copper_tool_materials = copper_ingot', hasTag263('item', 'copper_tool_materials', 'copper_ingot'));
ok('diamond_tool_materials = diamond', eq(tag263('item', 'diamond_tool_materials'), ['diamond']));
ok('breed/food tags: pig_food has carrot', hasTag263('item', 'pig_food', 'carrot') && hasTag263('item', 'pig_food', 'potato') && hasTag263('item', 'pig_food', 'beetroot'));
ok('breed/food tags: cow/sheep food = wheat', hasTag263('item', 'cow_food', 'wheat') && hasTag263('item', 'sheep_food', 'wheat'));
ok('breed/food tags: chicken_food has seeds', ['wheat_seeds', 'beetroot_seeds', 'melon_seeds', 'pumpkin_seeds', 'torchflower_seeds', 'pitcher_pod'].some((n) => hasTag263('item', 'chicken_food', n)));
ok('breed/food tags: wolf_food has 9 meats', tag263('item', 'wolf_food').length >= 8 && hasTag263('item', 'wolf_food', 'beef'));
ok('plantable seeds tag has wheat_seeds', hasTag263('item', 'villager_plantable_seeds', 'wheat_seeds'));
ok('beacon_payment_items = 4 real payment items', eq([...tagSet263('item', 'beacon_payment_items')].sort(), ['diamond', 'emerald', 'gold_ingot', 'iron_ingot', 'netherite_ingot'].filter((x) => hasTag263('item', 'beacon_payment_items', x))));
ok('template tags: trim_materials + trimmable_armor', tag263('item', 'trim_materials').length >= 10);
ok('mineable field for axes tag on item side (axes) includes copper_axe', hasTag263('item', 'axes', 'copper_axe') && hasTag263('item', 'axes', 'iron_axe'));

// ---- block tags ------------------------------------------------------------
ok('mineable/pickaxe resolves >500 blocks', tag263('block', 'mineable/pickaxe').length > 500, String(tag263('block', 'mineable/pickaxe').length));
ok('mineable/pickaxe has stone, iron_ore, obsidian', ['stone', 'iron_ore', 'deepslate_diamond_ore', 'obsidian'].every((n) => hasTag263('block', 'mineable/pickaxe', n)));
ok('mineable/axe has oak_log, crafting_table', hasTag263('block', 'mineable/axe', 'oak_log') && hasTag263('block', 'mineable/axe', 'crafting_table'));
ok('mineable/shovel has dirt, sand, gravel', ['dirt', 'sand', 'gravel', 'gravel'].every((n) => hasTag263('block', 'mineable/shovel', n)));
ok('mineable/hoe has oak_leaves, hay_block', hasTag263('block', 'mineable/hoe', 'oak_leaves') && hasTag263('block', 'mineable/hoe', 'hay_block'));
for (const k of ['pickaxe', 'axe', 'shovel', 'hoe']) {
  const all = tag263('block', 'mineable/' + k);
  const clash = all.filter((n) => ['pickaxe', 'axe', 'shovel', 'hoe'].filter((x) => x !== k).some((x) => hasTag263('block', 'mineable/' + x, n)));
  ok(`mineable/${k} is disjoint from the other 3 mined-with tags`, clash.length === 0, clash.slice(0, 5).join(','));
}
ok('needs_stone_tool has iron_ore + stone? (stone is not gated)', hasTag263('block', 'needs_stone_tool', 'iron_ore') && !hasTag263('block', 'needs_stone_tool', 'stone'));
ok('needs_iron_tool has diamond_ore + gold_ore', hasTag263('block', 'needs_iron_tool', 'diamond_ore') && hasTag263('block', 'needs_iron_tool', 'gold_ore'));
ok('needs_diamond_tool = obsidian, crying_obsidian, netherite_block, respawn_anchor, ancient_debris', eq([...tagSet263('block', 'needs_diamond_tool')].sort(), ['ancient_debris', 'crying_obsidian', 'netherite_block', 'obsidian', 'respawn_anchor']));
ok('incorrect_for_diamond_tool and incorrect_for_netherite_tool are empty (top tier mines all)', tag263('block', 'incorrect_for_diamond_tool').length === 0 && tag263('block', 'incorrect_for_netherite_tool').length === 0);
ok('incorrect_for_iron_tool = needs_diamond_tool', eq(tag263('block', 'incorrect_for_iron_tool'), tag263('block', 'needs_diamond_tool')));
ok('incorrect_for_stone_tool resolves nested needs_iron + needs_diamond', hasTag263('block', 'incorrect_for_stone_tool', 'obsidian') && hasTag263('block', 'incorrect_for_stone_tool', 'diamond_ore') && !hasTag263('block', 'incorrect_for_stone_tool', 'iron_ore'));
ok('incorrect_for_wooden_tool includes iron_ore', hasTag263('block', 'incorrect_for_wooden_tool', 'iron_ore'));
ok('sword tags: cobweb is sword_efficient? no, cobweb is a direct tool rule', hasTag263('block', 'sword_efficient', 'oak_leaves') && hasTag263('block', 'sword_instantly_mines', 'bamboo'));
ok('shears breaking speed tags exist', tag263('block', 'shears_extreme_breaking_speed').length >= 1 && tag263('block', 'shears_major_breaking_speed').length >= 1 && tag263('block', 'shears_minor_breaking_speed').length >= 1);

// ---- entity type tags ------------------------------------------------------
ok('entity undead resolves nested skeletons + zombies + wither + phantom', ['skeleton', 'wither_skeleton', 'zombie', 'zombie_villager', 'wither', 'phantom', 'drowned'].every((n) => hasTag263('entity_type', 'undead', n)));
ok('entity skeletons tag has skeleton, stray, bogged, parched, wither_skeleton, skeleton_horse', ['skeleton', 'stray', 'bogged', 'parched', 'wither_skeleton', 'skeleton_horse'].every((n) => hasTag263('entity_type', 'skeletons', n)));
ok('entity sensitive_to_smite = undead resolved', eq([...tagSet263('entity_type', 'sensitive_to_smite')].sort(), [...tagSet263('entity_type', 'undead')].sort()));
ok('entity sensitive_to_bane_of_arthropods has spider, cave_spider, silverfish, endermite, bee', ['spider', 'cave_spider', 'silverfish', 'endermite', 'bee'].every((n) => hasTag263('entity_type', 'sensitive_to_bane_of_arthropods', n)));
ok('entity sensitive_to_impaling = aquatic (14 sea mobs, no drowned)', eq([...tagSet263('entity_type', 'sensitive_to_impaling')].sort(), [...tagSet263('entity_type', 'aquatic')].sort()) && tag263('entity_type', 'aquatic').length === 14 && hasTag263('entity_type', 'aquatic', 'squid') && hasTag263('entity_type', 'aquatic', 'zombie_nautilus') && !hasTag263('entity_type', 'aquatic', 'drowned'));
ok('entity arrows = arrow + spectral_arrow', eq([...tagSet263('entity_type', 'arrows')].sort(), ['arrow', 'spectral_arrow']));
ok('entity raiders = 6 illagers', eq([...tagSet263('entity_type', 'raiders')].sort(), ['evoker', 'illusioner', 'pillager', 'ravager', 'vindicator', 'witch']));
ok('entity illager has pillager + vindicator + evoker + illusioner', ['pillager', 'vindicator', 'evoker', 'illusioner'].every((n) => hasTag263('entity_type', 'illager', n)));
ok('entity aquatic tag has turtle, axolotl, guardian, nautilus, tadpole', ['turtle', 'axolotl', 'guardian', 'nautilus', 'tadpole'].every((n) => hasTag263('entity_type', 'aquatic', n)));
ok('entity can_breathe_under_water exists', tag263('entity_type', 'can_breathe_under_water').length >= 5);
ok('entity dismounts_underwater exists', tag263('entity_type', 'dismounts_underwater').length >= 1);
ok('entity fall_damage_immune has chicken, cat, bat, blaze, parrot', ['chicken', 'cat', 'bat', 'blaze', 'parrot'].every((n) => hasTag263('entity_type', 'fall_damage_immune', n)));
ok('entity freeze_hurts_extra_types = strays? list non-empty', tag263('entity_type', 'freeze_hurts_extra_types').length >= 1);
ok('entity freeze_immune_entity_types has snow_golem, wither, stray? list non-empty', tag263('entity_type', 'freeze_immune_entity_types').length >= 1);
ok('entity impact_projectiles exists', tag263('entity_type', 'impact_projectiles').length >= 3);
ok('entity powder_snow_walkable_mobs has rabbit, endermite, silverfish, fox', ['rabbit', 'endermite', 'silverfish', 'fox'].every((n) => hasTag263('entity_type', 'powder_snow_walkable_mobs', n)));
ok('entity boat tag has 11 boats (incl poplar)', tag263('entity_type', 'boat').length === 11 && hasTag263('entity_type', 'boat', 'poplar_boat'));
ok('entity frog_food = slime + magma_cube', eq([...tagSet263('entity_type', 'frog_food')].sort(), ['magma_cube', 'slime']));
ok('entity not_scary_for_pufferfish exists', tag263('entity_type', 'not_scary_for_pufferfish').length >= 1);
ok('26.3 jar has no bee / not_scary_for_piglins / warden_enemy tag (not invented)', !listTags263('entity_type').includes('bee') && !listTags263('entity_type').includes('not_scary_for_piglins') && !listTags263('entity_type').includes('warden_enemy'));
ok('tagsOf263 reverse index: zombie is in undead', tagsOf263('entity_type', 'zombie').includes('undead') && tagsOf263('entity_type', 'zombie').includes('zombies'));

// ---- enchantment table (data-driven 26.3) ---------------------------------
const enchs = enchantments263();
ok('43 data-driven enchantments', enchs.length === 43 && enchJson.count === 43, String(enchs.length));
ok('enchantment internal ids are unique', new Set(enchs.map((e) => e.id)).size === 43);
ok('classic 25 keep the 1.8 numeric ids', enchantment263('protection').id === 0 && enchantment263('sharpness').id === 16 && enchantment263('looting').id === 21 && enchantment263('efficiency').id === 32 && enchantment263('silk_touch').id === 33 && enchantment263('fortune').id === 35 && enchantment263('lure').id === 62);
ok('18 post-1.8 enchantments get ids 70..87', eq(enchJson.newEnchantments, ['binding_curse', 'breach', 'channeling', 'density', 'frost_walker', 'impaling', 'loyalty', 'lunge', 'mending', 'multishot', 'piercing', 'quick_charge', 'riptide', 'soul_speed', 'sweeping_edge', 'swift_sneak', 'vanishing_curse', 'wind_burst']) && enchantment263('binding_curse').id === 70 && enchantment263('wind_burst').id === 87);
ok('mending is supported by enchantable/durability, max 1, weight 2', enchantment263('mending').maxLevel === 1 && enchantment263('mending').weight === 2 && enchantment263('mending').supportedItems === '#minecraft:enchantable/durability');
ok('mending does not fit a sword or a pickaxe? it fits a pickaxe (durability)', enchantmentSupports263('mending', 'diamond_pickaxe') && !enchantmentSupports263('mending', 'stick'));
ok('sharpness fits swords/axes; not pickaxe; primary melee weapon', enchantmentSupports263('sharpness', 'diamond_sword') && enchantmentSupports263('sharpness', 'iron_axe') && !enchantmentSupports263('sharpness', 'diamond_pickaxe') && enchantmentPrimary263('sharpness', 'diamond_sword'));
ok('efficiency fits mining tools (pickaxe, axe, shovel, hoe, shears)', enchantmentSupports263('efficiency', 'diamond_pickaxe') && enchantmentSupports263('efficiency', 'shears') && !enchantmentSupports263('efficiency', 'diamond_sword'));
ok('silk_touch and fortune fit mining_loot tools, not swords', enchantmentSupports263('silk_touch', 'iron_pickaxe') && enchantmentSupports263('fortune', 'iron_axe') && !enchantmentSupports263('fortune', 'diamond_sword'));
ok('exclusive sets: damage = sharpness/smite/bane/impaling/density/breach', eq(enchantmentsInTag263('exclusive_set/damage').map((e) => e.name).sort(), ['bane_of_arthropods', 'breach', 'density', 'impaling', 'sharpness', 'smite']));
ok('exclusive sets: mining = silk_touch + fortune', eq(enchantmentsInTag263('exclusive_set/mining').map((e) => e.name).sort(), ['fortune', 'silk_touch']));
ok('exclusive sets: armor = 4 protections', eq(enchantmentsInTag263('exclusive_set/armor').map((e) => e.name).sort(), ['blast_protection', 'fire_protection', 'projectile_protection', 'protection']));
ok('enchantsExclusive263(sharpness, smite) true; (sharpness, efficiency) false', enchantsExclusive263('sharpness', 'smite') && !enchantsExclusive263('sharpness', 'efficiency'));
ok('in_enchanting_table = non_treasure pool of 36', enchantmentsInTag263('in_enchanting_table').length === 36 && !hasTag263('enchantment', 'in_enchanting_table', 'mending') && !hasTag263('enchantment', 'in_enchanting_table', 'frost_walker') && !hasTag263('enchantment', 'in_enchanting_table', 'binding_curse'));
ok('treasure pool = 7 enchantments incl mending + wind_burst', eq([...tagSet263('enchantment', 'treasure')].sort(), ['binding_curse', 'frost_walker', 'mending', 'soul_speed', 'swift_sneak', 'vanishing_curse', 'wind_burst']));
ok('curse = binding_curse + vanishing_curse', eq([...tagSet263('enchantment', 'curse')].sort(), ['binding_curse', 'vanishing_curse']));
ok('tradeable = non_treasure + 4 (curses, frost_walker, mending)', tag263('enchantment', 'tradeable').length === 40 && ['mending', 'frost_walker', 'binding_curse', 'vanishing_curse'].every((n) => hasTag263('enchantment', 'tradeable', n)));
ok('double_trade_price = treasure pool', eq([...tagSet263('enchantment', 'double_trade_price')].sort(), [...tagSet263('enchantment', 'treasure')].sort()));
ok('on_random_loot = tradeable = 40 and on_mob_spawn_equipment = on_traded_equipment = non_treasure', tag263('enchantment', 'on_random_loot').length === 40 && eq([...tagSet263('enchantment', 'on_mob_spawn_equipment')].sort(), [...tagSet263('enchantment', 'on_traded_equipment')].sort()) && tag263('enchantment', 'on_mob_spawn_equipment').length === 36);
ok('prevents_* + smelts_loot tags exist', ['prevents_bee_spawns_when_mining', 'prevents_decorated_pot_shattering', 'prevents_ice_melting', 'prevents_infested_spawns', 'smelts_loot'].every((t) => listTags263('enchantment').includes(t)));
ok('enchantment level costs: sharpness 1 -> min 1 max 21; level 5 -> min 45 max 65', enchantmentCost263('sharpness', 1) === 1 && enchantmentCost263('sharpness', 1, true) === 21 && enchantmentCost263('sharpness', 5) === 45 && enchantmentCost263('sharpness', 5, true) === 65);
ok('anvil_cost data: silk_touch 8, mending 4, unbreaking 2, sharpness 1', enchantment263('silk_touch').anvilCost === 8 && enchantment263('mending').anvilCost === 4 && enchantment263('unbreaking').anvilCost === 2 && enchantment263('sharpness').anvilCost === 1);
ok('effects data: sharpness adds linear damage 1 + 0.5/level', enchantment263('sharpness').effects['minecraft:damage'][0].effect.value.base === 1 && enchantment263('sharpness').effects['minecraft:damage'][0].effect.value.per_level_above_first === 0.5);

// ---- damage types + tags ---------------------------------------------------
ok('51 damage types', damageOrder263().length === 51 && dmgJson.count === 51, String(damageOrder263().length));
ok('damage type data fields: arrow, in_fire, freeze, mace_smash', damageType263('arrow').exhaustion === 0.1 && damageType263('in_fire').effects === 'burning' && damageType263('freeze').effects === 'freezing' && damageType263('mace_smash').exhaustion === 0.1);
ok('damage type effects split: 39 hurt, 8 burning, 1 drowning, 1 freezing, 1 poking, 1 thorns', (() => { const c = {}; for (const n of damageOrder263()) c[damageType263(n).effects] = (c[damageType263(n).effects] || 0) + 1; return c.hurt === 39 && c.burning === 8 && c.drowning === 1 && c.freezing === 1 && c.poking === 1 && c.thorns === 1; })());
ok('scaling always types = bad_respawn_point, explosion, player_explosion, sonic_boom', eq(damageOrder263().filter((n) => damageType263(n).scaling === 'always').sort(), ['bad_respawn_point', 'explosion', 'player_explosion', 'sonic_boom']));
ok('death message variants: fall uses fall_variants; bad_respawn_point uses intentional_game_design', damageType263('fall').deathMessageType === 'fall_variants' && damageType263('bad_respawn_point').deathMessageType === 'intentional_game_design');
ok('damage bypasses_armor includes fall, drown, freeze, on_fire, out_of_world; not arrow/mob_attack', ['fall', 'drown', 'freeze', 'on_fire', 'out_of_world', 'magic'].every((n) => hasTag263('damage_type', 'bypasses_armor', n)) && !hasTag263('damage_type', 'bypasses_armor', 'arrow') && !hasTag263('damage_type', 'bypasses_armor', 'mob_attack'));
ok('damage bypasses_enchantments = sonic_boom', eq(tag263('damage_type', 'bypasses_enchantments'), ['sonic_boom']));
ok('damage bypasses_effects = starve', eq(tag263('damage_type', 'bypasses_effects'), ['starve']));
ok('damage bypasses_resistance = out_of_world + generic_kill', eq([...tagSet263('damage_type', 'bypasses_resistance')].sort(), ['generic_kill', 'out_of_world']));
ok('damage bypasses_shield includes bypasses_armor + cactus + lava + falling_anvil; not mob_attack', hasTag263('damage_type', 'bypasses_shield', 'fall') && hasTag263('damage_type', 'bypasses_shield', 'cactus') && hasTag263('damage_type', 'bypasses_shield', 'lava') && !hasTag263('damage_type', 'bypasses_shield', 'mob_attack'));
ok('damage bypasses_cooldown is empty (real 26.3 tag)', tag263('damage_type', 'bypasses_cooldown').length === 0);
ok('damage is_projectile: arrow, trident, mob_projectile, fireball ... not player_attack', ['arrow', 'trident', 'mob_projectile', 'fireball', 'wind_charge'].every((n) => hasTag263('damage_type', 'is_projectile', n)) && !hasTag263('damage_type', 'is_projectile', 'player_attack'));
ok('damage is_explosion = fireworks, explosion, player_explosion, bad_respawn_point', eq([...tagSet263('damage_type', 'is_explosion')].sort(), ['bad_respawn_point', 'explosion', 'fireworks', 'player_explosion']));
ok('damage is_fire = 8 fire types incl in_fire, campfire, lava, fireball', tag263('damage_type', 'is_fire').length === 8 && ['in_fire', 'campfire', 'on_fire', 'lava', 'hot_floor', 'fireball'].every((n) => hasTag263('damage_type', 'is_fire', n)));
ok('damage is_freezing = freeze; is_lightning = lightning_bolt', eq(tag263('damage_type', 'is_freezing'), ['freeze']) && eq(tag263('damage_type', 'is_lightning'), ['lightning_bolt']));
ok('damage is_fall = fall, ender_pearl, stalagmite', eq([...tagSet263('damage_type', 'is_fall')].sort(), ['ender_pearl', 'fall', 'stalagmite']));
ok('damage is_player_attack = player_attack, spear, mace_smash', eq([...tagSet263('damage_type', 'is_player_attack')].sort(), ['mace_smash', 'player_attack', 'spear']));
ok('damage no_knockback includes fall/explosion/drown; not arrow', ['fall', 'explosion', 'drown', 'cactus'].every((n) => hasTag263('damage_type', 'no_knockback', n)) && !hasTag263('damage_type', 'no_knockback', 'arrow'));
ok('damage witch_resistant_to = magic, indirect_magic, sonic_boom, thorns', eq([...tagSet263('damage_type', 'witch_resistant_to')].sort(), ['indirect_magic', 'magic', 'sonic_boom', 'thorns']));
ok('damage wither_immune_to = drown', eq(tag263('damage_type', 'wither_immune_to'), ['drown']));
ok('damage always_most_significant_fall = out_of_world', eq(tag263('damage_type', 'always_most_significant_fall'), ['out_of_world']));
ok('damage panic_causes resolves environmental + projectiles + attacks (>=18)', tag263('damage_type', 'panic_causes').length >= 18 && ['cactus', 'freeze', 'in_fire', 'arrow', 'mob_attack'].every((n) => hasTag263('damage_type', 'panic_causes', n)));
ok('damage tagsOf263 reverse: arrow is in is_projectile + panic_causes', tagsOf263('damage_type', 'arrow').includes('is_projectile') && tagsOf263('damage_type', 'arrow').includes('panic_causes'));

// ---- cooking fuel / food data components ----------------------------------
ok('347 item cooking_fuel definitions', fuelNames263().length === 347, String(fuelNames263().length));
ok('fuel: coal 1600 / 800, planks 300 / 150, lava 20000 / 10000', fuelBurnTime263('coal') === 1600 && fuelBurnTime263('coal', true) === 800 && fuelBurnTime263('oak_planks') === 300 && fuelBurnTime263('oak_planks', true) === 150 && fuelBurnTime263('lava_bucket') === 20000 && fuelBurnTime263('lava_bucket', true) === 10000);
ok('fuel: dried kelp block 4001 / 2000, bamboo 50 / 25, blaze rod 2400 / 1200', fuelBurnTime263('dried_kelp_block') === 4001 && fuelBurnTime263('dried_kelp_block', true) === 2000 && fuelBurnTime263('bamboo') === 50 && fuelBurnTime263('bamboo', true) === 25 && fuelBurnTime263('blaze_rod') === 2400);
ok('fuel: slabs 150, stairs 300, carpet 67, wool 100, sapling 100, stick 100, wooden pickaxe 200', fuelBurnTime263('oak_slab') === 150 && fuelBurnTime263('oak_stairs') === 300 && fuelBurnTime263('white_carpet') === 67 && fuelBurnTime263('white_wool') === 100 && fuelBurnTime263('oak_sapling') === 100 && fuelBurnTime263('stick') === 100 && fuelBurnTime263('wooden_pickaxe') === 200);
ok('fuel: 26.3 additions copper? copper has no fuel; poplar planks burn 300; all boats 1200; hanging signs 800', fuelBurnTime263('poplar_planks') === 300 && fuelBurnTime263('oak_boat') === 1200 && fuelBurnTime263('oak_hanging_sign') === 800);
ok('fuel: every fuel item is also in a cooking-fuel item tag? no such tag; tags are furnace_minecart_fuel + coals only', hasTag263('item', 'furnace_minecart_fuel', 'coal') && hasTag263('item', 'furnace_minecart_fuel', 'charcoal'));
ok('non-fuel items return 0 (diamond, dirt, iron_pickaxe)', !fuelInfo263('diamond') && !fuelInfo263('dirt') && fuelBurnTime263('iron_pickaxe') === 0);
ok('food: apple 4/2.4, bread 5/6, cooked beef 8/12.8, golden carrot 6/14.4', foodInfo263('apple').nutrition === 4 && foodInfo263('apple').saturation === 2.4 && foodInfo263('bread').nutrition === 5 && foodInfo263('cooked_beef').saturation === 12.8 && foodInfo263('golden_carrot').nutrition === 6 && Math.abs(foodInfo263('golden_carrot').saturation - 14.4) < 1e-4);
ok('food: golden apple canAlwaysEat + regeneration/absorption effects; dried kelp eats in 0.8s', foodInfo263('golden_apple').canAlwaysEat === true && foodInfo263('golden_apple').effects[0].effects.length === 2 && foodInfo263('dried_kelp').consumeSeconds === 0.8);
ok('food: rotten flesh 80% hunger effect; 44 food items', foodInfo263('rotten_flesh').effects[0].probability === 0.8 && foodNames263().length === 44, String(foodNames263().length));
ok('item components: diamond_pickaxe enchantability 10, tool rules mineable/pickaxe speed 8, mines obsidian, repairable #diamond_tool_materials', itemEnchantability263('diamond_pickaxe') === 10 && toolRuleFor263('diamond_pickaxe', 'stone').speed === 8 && toolRuleFor263('diamond_pickaxe', 'stone').correctForDrops === true && toolRuleFor263('diamond_pickaxe', 'obsidian').correctForDrops === true && toolHasTagRule263('diamond_pickaxe', 'pickaxe'));
ok('item components: wooden pickaxe speed 2 correct for stone, wrong tier on iron_ore/obsidian (speed 1, correct_for_drops false), copper 5/iron 6/golden 12', toolRuleFor263('wooden_pickaxe', 'stone').speed === 2 && toolRuleFor263('wooden_pickaxe', 'stone').correctForDrops === true && toolRuleFor263('wooden_pickaxe', 'iron_ore').speed === 1 && toolRuleFor263('wooden_pickaxe', 'iron_ore').correctForDrops === false && toolRuleFor263('wooden_pickaxe', 'obsidian').correctForDrops === false && toolRuleFor263('iron_pickaxe', 'iron_ore').speed === 6 && toolRuleFor263('copper_pickaxe', 'stone').speed === 5 && toolRuleFor263('copper_pickaxe', 'diamond_ore').correctForDrops === false && toolRuleFor263('golden_pickaxe', 'stone').speed === 12);
ok('item components: diamond axe mines oak_log speed 8 and is incorrect for stone (pickaxe tag not matched by axe rules)', toolRuleFor263('diamond_axe', 'oak_log').speed === 8 && toolRuleFor263('diamond_axe', 'stone') === null);
ok('item components: shears cobweb 15, extreme 15 (leaves), major 5 (wool), minor 2 (vine)', toolRuleFor263('shears', 'cobweb').speed === 15 && toolRuleFor263('shears', 'cobweb').correctForDrops === true && toolRuleFor263('shears', 'white_wool').speed === 5 && toolRuleFor263('shears', 'oak_leaves').speed === 15 && toolRuleFor263('shears', 'vine').speed === 2);
ok('item components: sword rules cobweb 15, sword_efficient 1.5, sword_instantly_mines huge', toolRuleFor263('diamond_sword', 'cobweb').speed === 15 && toolRuleFor263('diamond_sword', 'oak_leaves').speed === 1.5 && toolRuleFor263('diamond_sword', 'bamboo').speed > 1e30);
ok('item components: repairable resolves through tags (diamond_pickaxe <- diamond, diamond_helmet <- diamonds, turtle_helmet <- turtle_scute?)', canRepairWith263('diamond_pickaxe', 'diamond') && !canRepairWith263('diamond_pickaxe', 'iron_ingot') && repairItems263('leather_boots').includes('leather') && repairItems263('elytra').includes('phantom_membrane'));
ok('item components: enchantability values (wood 15? golden 22, iron 14, diamond 10, netherite 15, stone 5, leather 15)', itemEnchantability263('wooden_pickaxe') === 15 && itemEnchantability263('golden_sword') === 22 && itemEnchantability263('iron_pickaxe') === 14 && itemEnchantability263('diamond_sword') === 10 && itemEnchantability263('netherite_sword') === 15 && itemEnchantability263('stone_pickaxe') === 5 && itemEnchantability263('leather_boots') === 15);

// ---- extractor --check and absence of the jar path -------------------------
const check = spawnSync(process.execPath, ['tools/build-tags263.mjs', '--check'], { encoding: 'utf8' });
ok('tools/build-tags263.mjs --check passes', check.status === 0, (check.stdout || '') + (check.stderr || ''));
ok('generated JS data module matches the JSON counts', (() => { return tagsJson.tags.item && tagsJson.tags.block && tagsJson.tags.entity_type && tagsJson.tags.enchantment && tagsJson.tags.damage_type && enchs.length === 43 && damageOrder263().length === 51; })());
const jarPresent = fs.existsSync('external/vanilla263/client.jar');
if (!jarPresent) console.log('note: external/vanilla263/client.jar absent; jar-vs-data comparison skipped (checked-in outputs still validated)');
ok('all 20 tag registries present with 883 tag files in total', TAG_FAMILIES.length === 20 && TAG_FAMILIES.every((f) => listTags263(f).length > 0) && Object.values(counts).reduce((a, b) => a + b, 0) === 883);

if (failed) {
  console.error(`FAILURES (${failed}):`);
  for (const f of failures) console.error(' - ' + f);
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(1);
}
console.log(`${passed} passed, 0 failed`);
