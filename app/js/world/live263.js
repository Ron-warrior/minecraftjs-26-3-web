// live263.js — lookup helpers for the expanded live 26.3 block/item tables.
//
// The live engine keeps its legacy 1.8 numeric ids in `blocks.json` / `items.json`
// and appends every missing 26.3 block/item after them (blocks from 343, block
// items as blockId + 2100, plain items from 6000). This module hides that layout
// behind 26.3-name and 26.3-state lookups so gameplay, creative tabs, recipes
// and tests never have to hard-code the numeric ids.
//
// Worker-safe: no DOM, no fetch. Call initLive263({ blocks, items }) once when
// the tables are not loaded through world/blocks.js (tests, tools), or rely on
// the module-level `blocks` array from world/blocks.js in the browser.

import { blocks as coreBlocks } from './blocks.js';
import { blockStateFor } from '../lib/blocktable263.js';
import {
  stateWith263, defaultState263, getBlock263ByName, blockForState, stateCount263,
} from './blocks263.js';
import { getItem263ByName } from './items263.js';
import { getItemDefaults263 } from './itemDefaults263.js';

let blockRows = null;
let itemRows = null;
let cacheKey = '';
let byBlock263 = new Map();   // bare 26.3 block name -> live row
let byLegacyName = new Map(); // row.name -> live row
let byItem263 = new Map();    // bare 26.3 item name -> live item row
let byItemName = new Map();   // row.name -> live item row
let stateToCell = new Map();  // native 26.3 state id -> legacy 16-bit cell
let cellToState = new Map();  // legacy 16-bit cell -> native 26.3 state id

export const bare263 = (name) => String(name == null ? '' : name)
  .replace(/^#/, '')
  .replace(/^minecraft:/, '');

/** Point the helpers at explicit tables (optional in the browser). */
export function initLive263(opts = {}) {
  if (Array.isArray(opts.blocks)) blockRows = opts.blocks;
  if (Array.isArray(opts.items)) itemRows = opts.items;
  invalidate();
  return api;
}

export function resetLive263() {
  blockRows = null;
  itemRows = null;
  invalidate();
}

function invalidate() {
  cacheKey = '';
  byBlock263 = new Map();
  byLegacyName = new Map();
  byItem263 = new Map();
  byItemName = new Map();
  stateToCell = new Map();
  cellToState = new Map();
}

function ensure() {
  const b = blockRows || (coreBlocks && coreBlocks.length ? coreBlocks : null);
  const key = (b ? b.length + ':' + (b[343] && b[343].id) + ':' + (b[0] && b[0].name) : 'none') +
    '|' + (itemRows ? itemRows.length + ':' + (itemRows[0] && itemRows[0].id) : 'none') +
    '|' + (stateCount263 ? stateCount263() : 0);
  if (key === cacheKey) return;
  cacheKey = key;
  byBlock263 = new Map();
  byLegacyName = new Map();
  stateToCell = new Map();
  cellToState = new Map();

  if (b) {
    for (const row of b) {
      if (!row || typeof row !== 'object' || row.id === undefined) continue;
      if (row.name) byLegacyName.set(bare263(row.name), row);
      const n263 = bare263(row.name263 || row.name);
      if (n263) {
        // Prefer a row that explicitly carries the 26.3 name; otherwise the
        // legacy row is the canonical stand-in for that 26.3 block.
        if (!byBlock263.has(n263) || row.name263) byBlock263.set(n263, row);
      }
      // Explicit metaStates map (new rows): meta 0 is the default state.
      if (Array.isArray(row.metaStates)) {
        for (let m = 0; m < 16; m++) {
          const st = row.metaStates[m];
          if (!Number.isInteger(st)) continue;
          const cell = ((row.id << 4) | m) & 0xffff;
          if (!cellToState.has(cell)) cellToState.set(cell, st);
          if (!stateToCell.has(st)) stateToCell.set(st, cell);
        }
      }
    }
    // Legacy rows: derive their 26.3 state for meta 0..15 from blocktable263
    // plus the native state schema when the 26.3 registry is initialised.
    if (stateCount263 && stateCount263() > 0) {
      for (const row of b) {
        if (!row || typeof row !== 'object' || row.id === undefined || Array.isArray(row.metaStates)) continue;
        for (let m = 0; m < 16; m++) {
          const cell = ((row.id << 4) | m) & 0xffff;
          if (cellToState.has(cell)) continue;
          try {
            const s = blockStateFor(row.id, m);
            if (!s) continue;
            const name = bare263(s.name);
            if (!getBlock263ByName(name)) continue;
            const st = stateWith263(name, s.properties || {});
            cellToState.set(cell, st);
            if (!stateToCell.has(st)) stateToCell.set(st, cell);
          } catch { /* legacy meta with no 26.3 state (e.g. out-of-range meta) */ }
        }
      }
    }
  }

  byItem263 = new Map();
  byItemName = new Map();
  if (itemRows) {
    for (const row of itemRows) {
      if (!row || typeof row !== 'object' || row.id === undefined) continue;
      const n = bare263(row.name);
      if (n) {
        byItemName.set(n, row);
        if (!byItem263.has(n) || row.itemId263 !== undefined) byItem263.set(n, row);
      }
    }
  }
}

function liveBlockArray() {
  return blockRows || (coreBlocks && coreBlocks.length ? coreBlocks : []);
}

/** Live block row for a 26.3 bare/full block name. */
export function liveRowBy263Name(name) {
  ensure();
  const n = bare263(name);
  return byBlock263.get(n) || null;
}

/** Same as liveRowBy263Name with a legacy-friendly alias. */
export function liveRowByName(name) {
  ensure();
  const n = bare263(name);
  return byBlock263.get(n) || byLegacyName.get(n) || null;
}

/** Live block row by its 26.3 numeric block id (0..1285). */
export function liveRowBy263BlockId(id) {
  ensure();
  for (const row of liveBlockArray()) if (row && row.block263Id === (id | 0)) return row;
  return null;
}

/** Live item row for a 26.3 bare/full item name. */
export function liveItemRowByName(name) {
  ensure();
  const n = bare263(name);
  const row = byItem263.get(n) || byItemName.get(n);
  if (row) return row;
  // Fallback: a 26.3 block item may only exist in the block table (old worlds
  // or a partial table). Use the blockId + 2100 convention.
  const b = byBlock263.get(n);
  if (b) return { id: b.id + 2100, name: n, itemId263: null, legacyBlockId: b.id };
  return null;
}

/**
 * Live item id for a 26.3 item name. Returns a number or null.
 * For metadata-driven legacy items, callers can use liveItemMatchByName().
 */
export function liveItemIdByName(name) {
  const row = liveItemRowByName(name);
  return row ? row.id : null;
}

/** { id, damage, row } for a 26.3 item name (damage 0 for new direct rows). */
export function liveItemMatchByName(name) {
  const row = liveItemRowByName(name);
  if (!row) return null;
  return { id: row.id, damage: row.damage | 0, row };
}

/** 26.3 item registry id for a bare/full 26.3 item name, or null. */
export function liveId263ForItemName(name) {
  const n = bare263(name);
  const row = liveItemRowByName(n);
  if (row && Number.isInteger(row.itemId263)) return row.itemId263;
  try {
    const def = getItem263ByName(n);
    if (def) return def.id;
  } catch { /* items263 not initialised */ }
  return null;
}

/** Live block item id for a 26.3 block name (blockId + 2100, or shared id <256). */
export function liveBlockItemIdByName(name) {
  const row = liveRowBy263Name(name);
  if (!row) return null;
  return row.id < 256 ? row.id : row.id + 2100;
}

/**
 * Native 26.3 global state for a legacy 16-bit cell.
 * Uses new rows' metaStates when present, else the canonical blocktable263
 * mapping + native state schema. Returns null when the state is unknown.
 */
export function block263StateForCell(cell) {
  ensure();
  const c = cell & 0xffff;
  if (cellToState.has(c)) return cellToState.get(c);
  // Fallback through the 26.3 block table even when the registry was not
  // initialised before caching (e.g. first call after initBlocks263).
  const row = liveBlockArray()[c >> 4];
  if (!row) return null;
  if (Array.isArray(row.metaStates)) {
    const st = row.metaStates[c & 15];
    return Number.isInteger(st) ? st : null;
  }
  try {
    const s = blockStateFor(row.id, c & 15);
    if (!s || !getBlock263ByName(bare263(s.name))) return null;
    const st = stateWith263(bare263(s.name), s.properties || {});
    cellToState.set(c, st);
    if (!stateToCell.has(st)) stateToCell.set(st, c);
    return st;
  } catch {
    return null;
  }
}

/** Legacy 16-bit cell that holds a native 26.3 global state, or null. */
export function legacyCellFor263State(state) {
  ensure();
  const st = state | 0;
  if (stateToCell.has(st)) return stateToCell.get(st);
  if (!Number.isInteger(state)) return null;
  // The state may belong to a block whose table was loaded after the cache.
  let info = null;
  try { info = blockForState(st); } catch { info = null; }
  if (info) {
    const row = byBlock263.get(bare263(info.name));
    if (row) {
      if (Array.isArray(row.metaStates)) {
        for (let m = 0; m < 16; m++) {
          if (row.metaStates[m] === st) {
            const cell = ((row.id << 4) | m) & 0xffff;
            stateToCell.set(st, cell);
            cellToState.set(cell, st);
            return cell;
          }
        }
      }
      // Legacy row: look for the matching meta through blocktable263.
      for (let m = 0; m < 16; m++) {
        const cell = ((row.id << 4) | m) & 0xffff;
        if (block263StateForCell(cell) === st) {
          stateToCell.set(st, cell);
          return cell;
        }
      }
      if (row.name263) {
        // New single-state block: default cell is (id << 4) | 0.
        const def = (() => { try { return defaultState263(row.name263); } catch { return null; } })();
        if (def === st) {
          const cell = (row.id << 4) & 0xffff;
          stateToCell.set(st, cell);
          cellToState.set(cell, st);
          return cell;
        }
      }
    }
  }
  return null;
}

// ---- tool / harvest helpers shared by Items and server/tests --------------

const TIER_WORDS = [
  ['wooden', 0], ['golden', 0], ['gold_', 0], ['wood', 0], ['gold', 0],
  ['copper', 1], ['stone', 1],
  ['iron', 2],
  ['diamond', 3],
  ['netherite', 4],
];

/** Kind and tier of a tool item from its live item row / 26.3 defaults. */
export function itemToolInfo(item, def = null) {
  if (!item) return null;
  const row = def || liveItemRowByName(item.name263 || item.name || '');
  const name = bare263((row && row.name) || item.name263 || item.name || '');
  const out = { id: item.id, name, kind: null, tier: -1, speed: undefined, isSword: false, isShears: false };
  if (name === 'shears') { out.kind = 'shears'; out.tier = 0; out.isShears = true; return out; }
  let m = /^(wooden|golden|copper|stone|iron|diamond|netherite)_(pickaxe|axe|shovel|hoe|sword)$/.exec(name);
  if (m) {
    out.kind = m[2];
    out.tier = (TIER_WORDS.find(([w]) => m[1].startsWith(w)) || ['', -1])[1];
    out.isSword = m[2] === 'sword';
  } else if (/(^|_)(pickaxe|axe|shovel|hoe|sword)$/.test(name)) {
    m = /(?:^|_)(pickaxe|axe|shovel|hoe|sword)$/.exec(name);
    out.kind = m[1];
    out.isSword = out.kind === 'sword';
  } else if (name === 'mace') {
    out.isSword = true; // sword-like block interaction (creative cannot break)
  }
  // Real 26.3 tool component from the item defaults table; row.tool is the
  // legacy engine helper field kept for rows that have not been enriched.
  const d263 = getItemDefaults263(bare263((row && (row.name263 || row.name)) || name))?.defaults || null;
  const tool = (row && row.tool) || d263?.tool || (row && row.defaults && row.defaults.tool) || null;
  if (tool && Array.isArray(tool.rules)) {
    for (const rule of tool.rules) {
      if (rule && Number.isFinite(rule.speed)) {
        const b = String(rule.blocks || '');
        if (out.kind && b.includes(out.kind)) { out.speed = rule.speed; break; }
        if (out.kind === 'shears' && /shears_|cobweb/.test(b)) { out.speed = rule.speed; break; }
        if (out.isSword && /sword_|cobweb/.test(b)) { out.speed = rule.speed; break; }
      }
    }
  }
  return out.kind || out.isSword ? out : null;
}

const ORE_SUFFIX = /(_ore|_block)$/;
const NO_HARVEST_TOOLS = new Set(['harvestTools', 'toolNames', 'harvestToolNames']);

/** True when a block carries the 26.3 tool/harvest metadata. */
export function isRichBlockDef(blockDef) {
  return !!(blockDef && (blockDef.name263 !== undefined || blockDef.block263Id !== undefined ||
    blockDef.harvestLevel !== undefined || blockDef.tool !== undefined || blockDef.sound !== undefined ||
    blockDef.shapeBoxes !== undefined));
}

/** True when a block row carries real 26.3 tool/harvest metadata (enriched
 *  legacy rows and rich live rows). Plain 1.8 block defs stay on the legacy
 *  path in Items.strVsBlock / Items.canHarvest. */
export function is263AwareBlockDef(blockDef) {
  return !!(blockDef && (blockDef.name263 !== undefined || blockDef.block263Id !== undefined ||
    typeof blockDef.requiresTool === 'boolean' || Array.isArray(blockDef.harvestToolNames)));
}

/** Real 26.3 bare block name of a live/legacy row (legacy ids map through the
 *  state table, e.g. legacy "web" -> 26.3 "cobweb"). */
export function blockName263ForRow(blockDef) {
  if (!blockDef) return '';
  const explicit = bare263(blockDef.name263 || '');
  if (explicit) return explicit;
  if (Number.isInteger(blockDef.id)) {
    try {
      const s = blockStateFor(blockDef.id, 0);
      if (s && s.name) return bare263(s.name);
    } catch { /* row without a 26.3 state (modded block) */ }
  }
  return bare263(blockDef.name || '');
}

/** Effective harvest tier of an item (0 wood/gold, 1 stone/copper, 2 iron, 3 diamond, 4 netherite). */
export function itemHarvestTier(item, def = null) {
  const info = itemToolInfo(item, def);
  return info && info.kind && info.kind !== 'sword' ? info.tier : -1;
}

/** Does this item tier harvest a block that requires `level`? */
export function tierCanHarvest(item, level, def = null) {
  const lvl = Number(level);
  if (!Number.isFinite(lvl) || lvl <= 0) return true;
  const info = itemToolInfo(item, def);
  if (!info) return false;
  if (info.isShears) return lvl <= 0;
  if (!info.kind || info.kind === 'sword') return false;
  return info.tier >= lvl;
}

// ---- creative classification (for tools/tests; table itself is generated) --

const CREATIVE_FOOD_EXTRA = new Set([
  'apple', 'golden_apple', 'enchanted_golden_apple', 'melon_slice', 'sweet_berries', 'glow_berries',
  'chorus_fruit', 'popped_chorus_fruit', 'carrot', 'golden_carrot', 'potato', 'baked_potato',
  'poisonous_potato', 'beetroot', 'golden_dandelion', 'dried_kelp', 'beef', 'cooked_beef',
  'porkchop', 'cooked_porkchop', 'mutton', 'cooked_mutton', 'chicken', 'cooked_chicken', 'rabbit',
  'cooked_rabbit', 'cod', 'cooked_cod', 'salmon', 'cooked_salmon', 'tropical_fish', 'pufferfish',
  'bread', 'cookie', 'cake', 'pumpkin_pie', 'rotten_flesh', 'spider_eye', 'mushroom_stew',
  'beetroot_soup', 'rabbit_stew', 'suspicious_stew', 'milk_bucket', 'honey_bottle', 'ominous_bottle',
  'glistering_melon_slice',
]);
const CREATIVE_COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray',
  'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
const CREATIVE_COLORED_SUFFIXES = ['wool', 'wool_stairs', 'wool_slab', 'carpet', 'terracotta', 'concrete',
  'concrete_stairs', 'concrete_slab', 'concrete_powder', 'glazed_terracotta', 'stained_glass',
  'stained_glass_pane', 'shulker_box', 'bed', 'cushion', 'candle', 'banner'];
const CREATIVE_COLORED_BASE = new Set(['terracotta', 'glass', 'tinted_glass', 'glass_pane', 'shulker_box', 'candle']);
const CREATIVE_OP = new Set([
  'barrier', 'light', 'command_block', 'chain_command_block', 'repeating_command_block',
  'command_block_minecart', 'jigsaw', 'structure_block', 'structure_void', 'debug_stick',
  'test_block', 'test_instance_block',
]);
const CREATIVE_NATURAL = new Set([
  'grass_block', 'podzol', 'mycelium', 'dirt_path', 'dirt', 'coarse_dirt', 'rooted_dirt',
  'farmland', 'mud', 'clay', 'gravel', 'sand', 'red_sand', 'sandstone', 'red_sandstone',
  'ice', 'packed_ice', 'blue_ice', 'snow_block', 'snow', 'moss_block', 'moss_carpet',
  'pale_moss_block', 'pale_moss_carpet', 'pale_hanging_moss', 'stone', 'deepslate', 'granite',
  'diorite', 'andesite', 'calcite', 'tuff', 'dripstone_block', 'pointed_dripstone', 'prismarine',
  'cinnabar', 'sulfur', 'sulfur_spike', 'potent_sulfur', 'magma_block', 'obsidian', 'crying_obsidian',
  'netherrack', 'crimson_nylium', 'warped_nylium', 'soul_sand', 'soul_soil', 'bone_block',
  'blackstone', 'basalt', 'smooth_basalt', 'end_stone', 'ancient_debris', 'dragon_egg', 'cobweb', 'bedrock',
]);
const CREATIVE_FUNCTIONAL = /(^|_)(torch|lantern|chain|end_rod|sea_lantern|redstone_lamp|glowstone|shroomlight|froglight|glow_lichen|crafting_table|stonecutter|cartography_table|fletching_table|smithing_table|grindstone|loom|furnace|smoker|blast_furnace|campfire|chest|barrel|shulker_box|beacon|conduit|jukebox|note_block|composter|cauldron|anvil|enchanting_table|brewing_stand|respawn_anchor|lodestone|bell|lectern|bookshelf|shelf|flower_pot|decorated_pot|sign|hanging_sign|banner|bed|painting|item_frame|armor_stand|ladder|scaffolding|beehive|bee_nest|target|dried_ghast|spawner|creeper_head|dragon_head|player_head|skeleton_skull|wither_skeleton_skull|zombie_head|piglin_head|piston_head)$/;
const CREATIVE_NATURAL_PART = /(^|_)(ore|leaves|sapling|propagule|flower|tulip|orchid|allium|poppy|dandelion|daisy|cornflower|rose|peony|lilac|sunflower|blossom|fern|bush|shrub|roots|sprouts|vine|vines|mushroom|coral|kelp|seagrass|sea_pickle|lily_pad|cactus|sugar_cane|sweet_berry|glow_berry|azalea|moss|lichen|spore_blossom|pitcher|crop|wart|stem|twisting_vines|weeping_vines|cave_vines|chorus|dead_bush|dry_grass|leaf_litter|wildflowers|leaf_pile|firefly_bush)/;

/** Best creative tab label for a 26.3 item name; matches the vanilla 26.3 tabs. */
export function creativeTabFor263Item(name, row = null) {
  const n = bare263(name);
  const r = row || liveItemRowByName(n);
  const d263 = getItemDefaults263(bare263((r && (r.name263 || r.name)) || n))?.defaults || null;
  const defaults = (r && r.defaults) || d263 || {};
  if (CREATIVE_OP.has(n)) return 'op';
  if (/_spawn_egg$/.test(n)) return 'spawnEggs';
  if (CREATIVE_COLORED_BASE.has(n) || CREATIVE_COLORS.some((c) => CREATIVE_COLORED_SUFFIXES.some((s) => n === c + '_' + s))) return 'coloredBlocks';
  if (defaults.food || (d263 && d263.food) || CREATIVE_FOOD_EXTRA.has(n) || /^(potion|splash_potion|lingering_potion)$/.test(n)) return 'foodAndDrink';
  if (/^(spawner|trial_spawner|creaking_heart)$/.test(n)) return 'spawnEggs';
  if (/^(redstone|redstone_torch|redstone_block|repeater|comparator|target|lever|tripwire_hook|string|lectern|daylight_detector|piston|sticky_piston|slime_block|honey_block|dispenser|dropper|crafter|hopper|chest|trapped_chest|barrel|chiseled_bookshelf|furnace|jukebox|decorated_pot|observer|note_block|composter|cauldron|rail|powered_rail|detector_rail|activator_rail|minecart|hopper_minecart|chest_minecart|furnace_minecart|tnt_minecart|tnt|redstone_lamp|bell|big_dripleaf|armor_stand|redstone_ore|deepslate_redstone_ore)$/.test(n) ||
      /(redstone|repeater|comparator|piston|dispenser|dropper|hopper|observer|lever|tripwire|daylight_detector|target|lightning_rod|sculk_sensor|sculk_shrieker|note_block|tnt|crafter|_bulb$)/.test(n) ||
      /(_button|_pressure_plate|_door|_trapdoor|_fence_gate)$/.test(n) ||
      /^(copper_bulb|exposed_copper_bulb|weathered_copper_bulb|oxidized_copper_bulb|waxed_.*copper_bulb)$/.test(n)) return 'redstone';
  if (/(^|_)(boat|chest_boat|raft|chest_raft|minecart|rail|on_a_stick|saddle|elytra|harness|music_disc_.*|goat_horn)$/.test(n) ||
      /^(powered_rail|detector_rail|activator_rail|rail|firework_rocket|recovery_compass|brush|spyglass|compass|clock|map|filled_map|lead|name_tag|shears|flint_and_steel|fishing_rod)$/.test(n) ||
      /(pickaxe|shovel|axe|hoe|bucket|scissors)$/.test(n)) return 'tools';
  if (/(sword|spear|helmet|chestplate|leggings|boots|bow|crossbow|arrow|shield|totem_of_undying|trident|mace|armor|nautilus_armor)$/.test(n) ||
      /^(wind_charge|end_crystal)$/.test(n)) return 'combat';
  if (CREATIVE_NATURAL.has(n) || CREATIVE_NATURAL_PART.test(n)) return 'natural';
  if (/(ingot|nugget|raw_|_dust$|_gem$|diamond$|emerald$|lapis_lazuli|quartz|amethyst_shard|breeze_rod|blaze_rod|stick|bone|string|leather|feather|flint|clay_ball|paper|book|writable_book|written_book|enchanted_book|slime_ball|magma_cream|ghast_tear|glowstone_dust|gunpowder|sugar|_dye$|_template$|_sherd$|_banner_pattern$|coal$|charcoal$|echo_shard|disc_fragment|resin|tar|sulfur|glass_bottle|nether_wart|blaze_powder|dragon_breath|spider_eye|fermented_spider_eye|rabbit_foot|glistering_melon_slice|ghast_tear|ender_pearl|ender_eye|experience_bottle|fire_charge|nether_star|trial_key|ominous_trial_key|firework_star|phantom_membrane|scute|shell|seed|wheat|beetroot|carrot|potato|kelp|honeycomb|_spawn_egg$)/.test(n)) return 'ingredients';
  if (liveRowBy263Name(n) || defaults.legacyBlockId !== undefined || /(_slab|_stairs|_wall|_fence|_fence_gate|_door|_trapdoor|_planks|_log|_wood|_stem|_hyphae|_mosaic|_bricks|_block)$/.test(n)) {
    if (CREATIVE_FUNCTIONAL.test(n)) return 'functional';
    return 'buildingBlocks';
  }
  if (CREATIVE_FUNCTIONAL.test(n)) return 'functional';
  return 'ingredients';
}

const api = {
  initLive263, resetLive263, bare263,
  liveRowBy263Name, liveRowByName, liveRowBy263BlockId, liveItemRowByName,
  liveItemIdByName, liveItemMatchByName, liveId263ForItemName, liveBlockItemIdByName,
  block263StateForCell, legacyCellFor263State,
  itemToolInfo, isRichBlockDef, itemHarvestTier, tierCanHarvest,
  creativeTabFor263Item,
};
export default api;
