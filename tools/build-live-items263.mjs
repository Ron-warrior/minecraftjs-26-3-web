// build-live-items263.mjs — append the full vanilla 26.3 item set and creative
// tab entries to the live engine tables.
//
// Existing 1.8 item ids and rows are never changed. Missing 26.3 item names are
// appended in 26.3 item-id order:
//   * block items use the block's legacy live id + 2100 (the engine's existing
//     post-1.8 block-item convention), with a free-id fallback if that slot is
//     already taken (two legacy blocks collide with old item ids);
//   * plain items use free ids starting at 6000.
// Creative tabs keep every existing entry and gain the new items in the tab
// that matches the item's tags/components/use, plus the search tab.
//
// Run from the repo root: node tools/build-live-items263.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const WORKSPACE = path.dirname(ROOT);
const JAR = path.join(WORKSPACE, 'external', 'vanilla263', 'jar');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const readJar = (p) => JSON.parse(fs.readFileSync(path.join(JAR, p), 'utf8'));
const write = (p, v) => fs.writeFileSync(path.join(ROOT, p), JSON.stringify(v));

const blocks263 = read('app/data/mc263-blocks.json').blocks;
const items263 = read('app/data/mc263-items.json').items;
const defaults263 = read('app/data/mc263-item-defaults.json').items;
const defaultsByName = new Map(defaults263.map((x) => [x.name, x.defaults || {}]));
const lang = readJar('assets/minecraft/lang/en_us.json');

// ---- base live tables ------------------------------------------------------
const liveBlocks = read('app/data/blocks.json');
const liveItems = read('app/data/items.json');
const creative = read('app/data/creative.json');

// The block builder keeps the original ids 0..342 and appends missing 26.3
// block names from 343 upward. Work out the same map from the base rows, so
// this script also works before the block builder has written its file.
const baseBlockNames = new Set(liveBlocks.filter((b) => b.id <= 342 && !(b.name === 'stone_stairs' && !b.name263)).map((b) => b.name));
const block263Names = new Set(blocks263.map((b) => b.name));
const missingBlocks = blocks263.filter((b) => !baseBlockNames.has(b.name));
const blockIdByName = new Map(liveBlocks.map((b) => [b.name, b.id]));
let nextBlockId = 343;
for (const b of missingBlocks) {
  if (!blockIdByName.has(b.name)) blockIdByName.set(b.name, nextBlockId++);
}

// Existing item ids are frozen. Only missing 26.3 names get new rows.
const existingItems = liveItems.slice();
// Keep re-runs idempotent for the equippable-without-armor rows this script
// writes (llama carpets, carved pumpkin, shield).
for (const row of existingItems) {
  if (row.armor && !(row.armor.defense > 0) && !(row.armor.toughness > 0)) delete row.armor;
}
const existingNames = new Set(existingItems.map((x) => x.name));
const usedIds = new Set(existingItems.map((x) => x.id));
const stoneStairsBlockId = blockIdByName.get('stone_stairs');
const hasDirectStoneStairs = existingItems.some((x) => x.name === 'stone_stairs' && x.itemId263 === 794 && x.legacyBlockId === stoneStairsBlockId);
const missingItems = items263.filter((it) => !existingNames.has(it.name) ||
  (it.name === 'stone_stairs' && !hasDirectStoneStairs));

// Block items first, to reserve their ids, then non-block items in item-id
// order. 2443..3460 is the new-block range; 6000.. is the plain item range.
let nextPlainId = 6000;
let nextFallbackId = 3461;
const newItems = [];
const id263ToLive = new Map();
const nameToLive = new Map(existingItems.map((x) => [x.name, { id: x.id, damage: 0 }]));

function freeId(preferred) {
  if (preferred > 0 && preferred < 32768 && !usedIds.has(preferred)) return preferred;
  while (usedIds.has(nextFallbackId)) nextFallbackId++;
  return nextFallbackId++;
}

function displayNameOf(name, isBlock) {
  if (isBlock) {
    const b = lang['block.minecraft.' + name];
    if (b) return b;
  }
  const i = lang['item.minecraft.' + name];
  if (i) return i;
  const b = lang['block.minecraft.' + name];
  if (b) return b;
  const src = items263.find((x) => x.name === name);
  return src ? src.displayName : name.replace(/_/g, ' ');
}

function armorInfo(defaults) {
  const eq = defaults.equippable;
  if (!eq) return null;
  const mods = defaults.attribute_modifiers?.modifiers || [];
  const defOf = (type) => mods.filter((m) => m.type === 'minecraft:' + type).reduce((a, m) => a + (m.amount || 0), 0);
  const defense = defOf('armor');
  const toughness = defOf('armor_toughness');
  // Llama carpets, pumpkins and shields are equippable but provide no armor.
  if (defense <= 0 && toughness <= 0) return null;
  return {
    slot: eq.slot || null,
    assetId: eq.asset_id || null,
    allowedEntities: eq.allowed_entities || null,
    equipSound: eq.equip_sound || null,
    defense,
    toughness,
  };
}

for (const src of missingItems) {
  const isBlock = block263Names.has(src.name);
  const defaults = defaultsByName.get(src.name) || {};
  let id;
  if (isBlock) {
    const blockId = blockIdByName.get(src.name);
    if (blockId === undefined) throw new Error('missing live block id for block item ' + src.name);
    id = freeId(blockId + 2100);
  } else {
    while (usedIds.has(nextPlainId)) nextPlainId++;
    // Block items were allocated first above, so this is deterministic by item
    // id order for the non-block items.
    id = nextPlainId++;
    usedIds.add(id);
  }
  if (isBlock) usedIds.add(id);
  const stackSize = src.stackSize || defaults.max_stack_size || 64;
  const maxDamage = defaults.max_damage || 0;
  const row = {
    id,
    displayName: displayNameOf(src.name, isBlock),
    name: src.name,
    stackSize,
    itemId263: src.id,
    defaults: {
      max_stack_size: stackSize,
      ...(maxDamage ? { max_damage: maxDamage } : {}),
      ...(defaults.food ? { food: defaults.food } : {}),
      ...(defaults.tool ? { tool: defaults.tool } : {}),
      ...(defaults.equippable ? { equippable: defaults.equippable } : {}),
      ...(defaults.consumable ? { consumable: defaults.consumable } : {}),
      ...(defaults.use_effects ? { use_effects: defaults.use_effects } : {}),
      ...(defaults.weapon ? { weapon: defaults.weapon } : {}),
      ...(defaults.attribute_modifiers ? { attribute_modifiers: defaults.attribute_modifiers } : {}),
      ...(defaults.repairable ? { repairable: defaults.repairable } : {}),
      ...(defaults.enchantable ? { enchantable: defaults.enchantable } : {}),
      ...(defaults.rarity ? { rarity: defaults.rarity } : {}),
    },
  };
  if (isBlock) row.legacyBlockId = blockIdByName.get(src.name);
  if (maxDamage) row.maxDurability = maxDamage;
  if (defaults.food) row.food = defaults.food;
  if (defaults.tool) row.tool = defaults.tool;
  if (defaults.equippable) row.equippable = defaults.equippable;
  if (defaults.weapon) row.weapon = defaults.weapon;
  const armor = armorInfo(defaults);
  if (armor) row.armor = armor;
  if (defaults.attribute_modifiers?.modifiers?.length) row.attributeModifiers = defaults.attribute_modifiers.modifiers;
  newItems.push(row);
  id263ToLive.set(src.id, id);
  nameToLive.set(src.name, { id, damage: 0 });
}

const allItems = existingItems.concat(newItems);

// ---- creative tabs ---------------------------------------------------------
// Resolve item tags so tab placement follows vanilla tags first, names second.
const tagCache = new Map();
function itemTag(tag) {
  const key = tag.replace(/^#?minecraft:/, '').replace(/^#/, '');
  if (tagCache.has(key)) return tagCache.get(key);
  tagCache.set(key, new Set());
  const file = path.join(JAR, 'data', 'minecraft', 'tags', 'item', key + '.json');
  const out = new Set();
  if (fs.existsSync(file)) {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const raw of j.values || []) {
      const v = typeof raw === 'string' ? raw : raw.id;
      if (!v) continue;
      if (v.startsWith('#')) {
        for (const n of itemTag(v)) out.add(n.replace(/^minecraft:/, ''));
      } else out.add(v.replace(/^minecraft:/, ''));
    }
  }
  tagCache.set(key, out);
  return out;
}
const hasTag = (name, tag) => itemTag('#' + tag).has(name);

const COLOR_NAMES = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
const WOOD_NAMES = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'pale_oak', 'poplar', 'bamboo', 'crimson', 'warped'];
const isColor = (n, suffix) => COLOR_NAMES.some((c) => n === c + suffix);
const isWood = (n, suffix) => WOOD_NAMES.some((w) => n === w + suffix);

const MISC_BLOCKS = new Set([
  'barrier', 'light', 'structure_block', 'structure_void', 'jigsaw',
  'command_block', 'chain_command_block', 'repeating_command_block',
  'mob_spawner', 'spawner', 'trial_spawner', 'vault', 'end_gateway',
  'end_portal', 'nether_portal', 'dragon_egg', 'bedrock', 'budding_amethyst',
  'reinforced_deepslate', 'heavy_core', 'petrified_oak_slab',
]);

function isPlantDecor(n) {
  return hasTag(n, 'saplings') || hasTag(n, 'flowers') || hasTag(n, 'small_flowers') ||
    hasTag(n, 'leaves') ||
    /(^|_)(sapling|leaves|flower|tulip|orchid|allium|poppy|dandelion|daisy|cornflower|rose|peony|lilac|sunflower|blossom|fern|grass|bush|shrub|roots|sprouts|vine|mushroom|coral|kelp|seagrass|sea_pickle|lily_pad|cactus|bamboo|sugar_cane|sweet_berry|glow_berry|dew_drop|azalea|moss|lichen|hanging_roots|spore_blossom|pitcher|crop|wart|stem|twisting_vines|weeping_vines|cave_vines|chorus|bamboo_sapling|dead_bush|short_dry_grass|tall_dry_grass|pale_hanging_moss|resin_clump|leaf_litter|wildflowers|leaf_pile|bush)/.test(n);
}

function isFunctionalDecor(n) {
  if (/(^|_)(chest|barrel|crafting_table|furnace|smoker|cartography_table|fletching_table|smithing_table|grindstone|loom|composter|cauldron|enchanting_table|anvil|note_block|jukebox|bell|campfire|lantern|torch|chain|candle|carpet|banner|bed|shulker_box|head|skull|flower_pot|bookshelf|chiseled_bookshelf|shelf|decorated_pot|end_rod|painting|item_frame|glow_item_frame|armor_stand|ladder|scaffolding|sign|hanging_sign|golem_statue|pane|bars|glass_pane|tinted_glass|ice)$/.test(n)) return true;
  if (/(^|_)(chest|barrel|crafting_table|furnace|smoker)_/.test(n)) return true;
  return false;
}

function tabFor(name, src, row) {
  const defs = defaultsByName.get(name) || row.defaults || {};
  const isBlock = block263Names.has(name);
  const food = !!defs.food || ['cake', 'cookie', 'pumpkin_pie', 'mushroom_stew', 'rabbit_stew', 'beetroot_soup', 'suspicious_stew', 'honey_bottle', 'milk_bucket', 'chorus_fruit', 'popped_chorus_fruit', 'dried_kelp', 'rotten_flesh', 'spider_eye', 'glistering_melon_slice'].includes(name);
  if (food) return 'food';
  if (/(^|_)(boat|chest_boat|raft|chest_raft|minecart|rail|on_a_stick|saddle|elytra|harness)$/.test(name) || /(^|_)(boat|minecart|rail|saddle|harness)$/.test(name)) return 'transportation';
  if (name === 'rail' || name === 'powered_rail' || name === 'detector_rail' || name === 'activator_rail') return 'transportation';
  if (hasTag(name, 'boats') || hasTag(name, 'chest_boats') || hasTag(name, 'rails')) return 'transportation';
  if (/(redstone|repeater|comparator|piston|dispenser|dropper|hopper|observer|lever|tripwire|daylight_detector|target|lightning_rod|sculk_sensor|note_block|tnt|crafter|_bulb$)/.test(name) ||
      /(_button|_pressure_plate|_door|_trapdoor|_fence_gate)$/.test(name)) return 'redstone';
  if (hasTag(name, 'buttons') || hasTag(name, 'wooden_doors') || hasTag(name, 'wooden_trapdoors')) return 'redstone';
  if (/^(potion|splash_potion|lingering_potion|glass_bottle|brewing_stand|nether_wart|blaze_powder|glowstone_dust|redstone|gunpowder|dragon_breath|ghast_tear|magma_cream|spider_eye|fermented_spider_eye|rabbit_foot|glistering_melon_slice)$/.test(name) ||
      hasTag(name, 'brewing_potion_inputs') || hasTag(name, 'arrows') && false) return 'brewing';
  if (/^(dragon_breath|ghast_tear|blaze_powder|glowstone_dust|gunpowder|magma_cream|spider_eye|fermented_spider_eye|rabbit_foot|glistering_melon_slice|nether_wart)$/.test(name)) return 'brewing';
  const armor = /(_helmet|_chestplate|_leggings|_boots|horse_armor|wolf_armor)$/.test(name);
  const weapon = /(_sword|_axe|bow|crossbow|arrow|trident|mace|shield|totem_of_undying)$/.test(name);
  if (weapon || armor || hasTag(name, 'swords') || hasTag(name, 'axes') || hasTag(name, 'head_armor') ||
      hasTag(name, 'chest_armor') || hasTag(name, 'leg_armor') || hasTag(name, 'foot_armor') || hasTag(name, 'arrows')) return 'combat';
  const tool = /(_pickaxe|_shovel|_hoe|shears|flint_and_steel|fishing_rod|brush|spyglass|compass|clock|map|name_tag|lead|bundle)$/.test(name);
  if (tool || hasTag(name, 'pickaxes') || hasTag(name, 'shovels') || hasTag(name, 'hoes')) return 'tools';
  if (hasTag(name, 'signs') || hasTag(name, 'hanging_signs') || isPlantDecor(name) || isFunctionalDecor(name) ||
      /(^|_)(banner|candle|carpet|bed|shulker_box|flower_pot|torch|lantern|sign|hanging_sign|shelf|statue|pot)$/.test(name)) return 'decorations';
  if (isBlock) {
    if (MISC_BLOCKS.has(name)) return 'misc';
    return 'buildingBlocks';
  }
  if (/_(spawn_egg)$/.test(name) || name === 'egg' || /_(bucket)$/.test(name) || /^(bucket|snowball|egg)$/.test(name)) return 'misc';
  if (/(ingot|nugget|raw_|_scrap|_shard|_crystal|_dust|_gem|_ball|coal|charcoal|diamond|emerald|quartz|amethyst|lapis|redstone|glowstone|brick|clay|paper|book|bone|leather|feather|string|flint|stick|bowl|slime|blaze_rod|nether_star|phantom_membrane|scute|shell|seed|pod|wheat|beetroot|carrot|potato|kelp|sugar|honeycomb|resin|tar|sulfur|_dye$|_template$|_sherd$|_smithing_template$|_banner_pattern$)/.test(name)) return 'materials';
  return 'misc';
}

// Add missing 26.3 items to the right category tab and to search. Existing
// entries stay byte-for-byte in their tabs.
const existingTabIds = new Map();
for (const tab of creative.tabs) {
  const seen = new Set();
  for (const e of tab.items || []) seen.add((e[0] | 0) + ':' + ((e[1] | 0)));
  existingTabIds.set(tab.label, seen);
}
function addToTab(label, row) {
  const tab = creative.tabs.find((t) => t.label === label);
  if (!tab) return false;
  const key = row.id + ':0';
  if (existingTabIds.get(label).has(key)) return false;
  tab.items.push([row.id, 0, null]);
  existingTabIds.get(label).add(key);
  return true;
}
const creativeAdded = [];
// Add every direct 26.3 item row (new block items, plain items and the
// stone_stairs row) to its tab and to search. This is idempotent and also
// rebuilds the tabs from the base creative file if a tab lost entries.
for (const row of allItems) {
  if (row.name === 'air' || (row.itemId263 === undefined && row.id < 6000)) continue;
  const src = items263.find((x) => x.name === row.name);
  const label = tabFor(row.name, src, row);
  addToTab(label, row);
  addToTab('search', row);
  creativeAdded.push([row.name, label]);
}

// ---- write + verify --------------------------------------------------------
write('app/data/items.json', allItems);
write('app/data/creative.json', creative);

const errors = [];
if (new Set(allItems.map((x) => x.id)).size !== allItems.length) errors.push('duplicate item ids');
const allNames = new Set(allItems.map((x) => x.name));
for (const it of items263) if (!allNames.has(it.name)) errors.push('missing 26.3 item name ' + it.name);
const byId = new Map(allItems.map((x) => [x.id, x]));
for (const tab of creative.tabs) {
  for (const [id] of tab.items || []) {
    if (!byId.has(id | 0)) errors.push(`creative ${tab.label} references unknown item id ${id}`);
  }
}
for (const row of newItems) {
  if (!row.displayName || row.displayName === row.name && !row.name.includes(' ')) errors.push('bad displayName ' + row.name);
  if (![1, 16, 64].includes(row.stackSize)) errors.push('bad stackSize ' + row.name + ':' + row.stackSize);
}
if (errors.length) {
  console.error(errors.slice(0, 30).join('\n'));
  process.exit(1);
}
const tabCounts = Object.fromEntries(creative.tabs.map((t) => [t.label, t.items.length]));
const byLabel = {};
for (const [, l] of creativeAdded) byLabel[l] = (byLabel[l] || 0) + 1;
console.log(JSON.stringify({
  existingItems: existingItems.length,
  newItems: newItems.length,
  totalItems: allItems.length,
  blockItemsAdded: newItems.filter((x) => x.legacyBlockId !== undefined).length,
  plainItemsAdded: newItems.filter((x) => x.legacyBlockId === undefined).length,
  missingBlockIdRange: (() => { const ids = liveBlocks.filter((b) => b.id >= 343).map((b) => b.id); return ids.length ? [Math.min(...ids), Math.max(...ids)] : null; })(),
  newItemIdRange: [Math.min(...newItems.map((x) => x.id)), Math.max(...newItems.map((x) => x.id))],
  creativeAdded: creativeAdded.length,
  byLabel,
  tabCounts,
  checks: 'ok',
}, null, 1));
