// ids263.js — canonical legacy (1.8 engine) -> native 26.3 ID mapping.
//
// The live game keeps the 1.8-shaped cell representation for saves and wire
// compatibility (`cell = blockId << 4 | meta`, item id + damage, legacy mob
// type id). This module is the single mapping layer from those legacy ids to
// real 26.3 registry data:
//   * blocks  — 26.3 block name, real global state id and block def
//               (state ids come from blocktable263 + blocks263 stateWith263);
//   * items   — canonical 26.3 item name / registry id / component defaults,
//               including metadata variants (wool colours, planks, stone
//               types, flowers, dyes, spawn eggs, discs, ...);
//   * entities — 26.3 entity type name and registry id.
//
// Every mapping output is checked against the 26.3 registries. Names that do
// not exist in the 26.3 registry (for example `mossy_deepslate_bricks`, which
// is absent from app/data/mc263-blocks.json) are never produced.
//
// Call initIds263() once. In Node pass the JSON tables explicitly:
//   initIds263({ blocks263, items263, entities263, blocks18, items18,
//                convertTables })
// In the browser omit the data after the registries were initialized with
// initBlocks263/initItems263/initEntities263.

import { blockStateFor } from '../lib/blocktable263.js';
import {
  initBlocks263, getBlock263ByName, blockForState,
  stateWith263, defaultState263,
} from './blocks263.js';
import { initItems263, getItem263ByName } from './items263.js';
import { initEntities263, getEntity263ByName } from './entities263.js';
import { getItemDefaults263 } from './itemDefaults263.js';

// 1.8 dye/colour order (meta 0..15).
const COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink',
  'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
const WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak'];

// Names that changed between 1.8 and 26.3 (bare 26.3 names on the right).
const RENAME = {
  grass: 'grass_block',
  planks: 'oak_planks',
  sapling: 'oak_sapling',
  log: 'oak_log',
  leaves: 'oak_leaves',
  noteblock: 'note_block',
  golden_rail: 'powered_rail',
  web: 'cobweb',
  tallgrass: 'short_grass',
  deadbush: 'dead_bush',
  yellow_flower: 'dandelion',
  brick_block: 'bricks',
  stone_stairs: 'cobblestone_stairs',
  mob_spawner: 'spawner',
  wooden_pressure_plate: 'oak_pressure_plate',
  snow_layer: 'snow',
  fence: 'oak_fence',
  lit_pumpkin: 'jack_o_lantern',
  trapdoor: 'oak_trapdoor',
  stonebrick: 'stone_bricks',
  melon_block: 'melon',
  fence_gate: 'oak_fence_gate',
  waterlily: 'lily_pad',
  wooden_slab: 'oak_slab',
  wooden_button: 'oak_button',
  quartz_ore: 'nether_quartz_ore',
  slime: 'slime_block',
  hardened_clay: 'terracotta',
  sign: 'oak_sign',
  wooden_door: 'oak_door',
  boat: 'oak_boat',
  reeds: 'sugar_cane',
  speckled_melon: 'glistering_melon_slice',
  fireworks: 'firework_rocket',
  firework_charge: 'firework_star',
  netherbrick: 'nether_brick',
  double_purpur_slab: 'purpur_slab',
  end_bricks: 'end_stone_bricks',
  grass_path: 'dirt_path',
  // Technical 1.8 items with no 26.3 item form map to their closest real item.
  end_gateway: 'end_stone_bricks',
  frosted_ice: 'ice',
  beetroots: 'beetroot',
  magma: 'magma_block',
  kelp_plant: 'kelp',
  tall_seagrass: 'seagrass',
  double_prismarine_slab: 'prismarine_slab',
  scute: 'turtle_scute',
  // 1.8 records -> 26.3 music discs.
  record_13: 'music_disc_13',
  record_cat: 'music_disc_cat',
  record_blocks: 'music_disc_blocks',
  record_chirp: 'music_disc_chirp',
  record_far: 'music_disc_far',
  record_mall: 'music_disc_mall',
  record_mellohi: 'music_disc_mellohi',
  record_stal: 'music_disc_stal',
  record_strad: 'music_disc_strad',
  record_ward: 'music_disc_ward',
  record_11: 'music_disc_11',
  record_wait: 'music_disc_wait',
};

// Per-id metadata variant mappings (item id -> (meta) => bare 26.3 name).
const VARIANT_NAMES = {
  1: (m) => ['stone', 'granite', 'polished_granite', 'diorite', 'polished_diorite', 'andesite', 'polished_andesite'][m & 7] || 'stone',
  3: (m) => ['dirt', 'coarse_dirt', 'podzol'][m & 3] || 'dirt',
  5: (m) => (WOODS[m % 6] || 'oak') + '_planks',
  6: (m) => (WOODS[m % 6] || 'oak') + '_sapling',
  12: (m) => ((m & 1) ? 'red_sand' : 'sand'),
  17: (m) => (WOODS[m % 6] || 'oak') + '_log',
  18: (m) => (WOODS[m & 3] || 'oak') + '_leaves',
  19: (m) => ((m & 1) ? 'wet_sponge' : 'sponge'),
  24: (m) => ['sandstone', 'chiseled_sandstone', 'smooth_sandstone'][m % 3] || 'sandstone',
  26: (m) => COLORS[m & 15] + '_bed',
  31: (m) => ['dead_bush', 'short_grass', 'fern'][m & 3] || 'short_grass',
  35: (m) => COLORS[m & 15] + '_wool',
  38: (m) => ['poppy', 'blue_orchid', 'allium', 'azure_bluet', 'red_tulip', 'orange_tulip', 'white_tulip', 'pink_tulip', 'oxeye_daisy'][m & 15] || 'poppy',
  43: (m) => (['stone_slab', 'sandstone_slab', 'oak_slab', 'cobblestone_slab', 'brick_slab', 'stone_brick_slab', 'nether_brick_slab', 'quartz_slab'][m & 7]) || 'stone_slab',
  44: (m) => (['stone_slab', 'sandstone_slab', 'oak_slab', 'cobblestone_slab', 'brick_slab', 'stone_brick_slab', 'nether_brick_slab', 'quartz_slab'][m & 7]) || 'stone_slab',
  95: (m) => COLORS[m & 15] + '_stained_glass',
  97: (m) => ['infested_stone', 'infested_cobblestone', 'infested_stone_bricks', 'infested_mossy_stone_bricks', 'infested_cracked_stone_bricks', 'infested_chiseled_stone_bricks'][m & 7] || 'infested_stone',
  98: (m) => ['stone_bricks', 'mossy_stone_bricks', 'cracked_stone_bricks', 'chiseled_stone_bricks'][m & 3] || 'stone_bricks',
  125: (m) => (WOODS[m % 6] || 'oak') + '_planks',
  126: (m) => (WOODS[m % 6] || 'oak') + '_slab',
  139: (m) => ((m & 1) ? 'mossy_cobblestone_wall' : 'cobblestone_wall'),
  145: (m) => ['anvil', 'chipped_anvil', 'damaged_anvil'][m % 3] || 'anvil',
  155: (m) => ['quartz_block', 'chiseled_quartz_block', 'quartz_pillar', 'quartz_pillar', 'quartz_pillar'][m & 7] || 'quartz_block',
  159: (m) => COLORS[m & 15] + '_terracotta',
  160: (m) => COLORS[m & 15] + '_stained_glass_pane',
  161: (m) => ((m & 1) ? 'dark_oak' : 'acacia') + '_leaves',
  162: (m) => ((m & 1) ? 'dark_oak' : 'acacia') + '_log',
  168: (m) => ['prismarine', 'prismarine_bricks', 'dark_prismarine'][m % 3] || 'prismarine',
  171: (m) => COLORS[m & 15] + '_carpet',
  175: (m) => ['sunflower', 'lilac', 'tall_grass', 'large_fern', 'rose_bush', 'peony'][m % 6] || 'sunflower',
  179: (m) => ['red_sandstone', 'chiseled_red_sandstone', 'smooth_red_sandstone'][m % 3] || 'red_sandstone',
  181: (m) => 'red_sandstone_slab',
  182: (m) => 'red_sandstone_slab',
  198: (m) => COLORS[m & 15] + '_concrete',
  199: (m) => COLORS[m & 15] + '_concrete_powder',
  251: (m) => COLORS[m & 15] + '_concrete',
  252: (m) => COLORS[m & 15] + '_concrete_powder',
  263: (m) => ((m & 1) ? 'charcoal' : 'coal'),
  322: (m) => ((m & 1) ? 'enchanted_golden_apple' : 'golden_apple'),
  349: (m) => ['cod', 'salmon', 'tropical_fish', 'pufferfish'][m & 3] || 'cod',
  350: (m) => ((m & 1) ? 'cooked_salmon' : 'cooked_cod'),
  351: (m) => ['ink_sac', 'red_dye', 'green_dye', 'cocoa_beans', 'lapis_lazuli', 'purple_dye', 'cyan_dye', 'light_gray_dye', 'gray_dye', 'pink_dye', 'lime_dye', 'yellow_dye', 'light_blue_dye', 'magenta_dye', 'orange_dye', 'bone_meal'][m & 15] || 'ink_sac',
  355: (m) => COLORS[m & 15] + '_bed',
  383: (m) => spawnEggName263(m),
  397: (m) => ['skeleton_skull', 'wither_skeleton_skull', 'zombie_head', 'player_head', 'creeper_head', 'dragon_head', 'piglin_head'][m % 7] || 'skeleton_skull',
  425: (m) => {
    // 1.8 item banner meta 0 = black .. 15 = white.
    const order = ['black', 'red', 'green', 'brown', 'blue', 'purple', 'cyan', 'light_gray',
      'gray', 'pink', 'lime', 'yellow', 'light_blue', 'magenta', 'orange', 'white'];
    return (order[m & 15] || 'white') + '_banner';
  },
  2256: () => 'music_disc_13', 2257: () => 'music_disc_cat', 2258: () => 'music_disc_blocks',
  2259: () => 'music_disc_chirp', 2260: () => 'music_disc_far', 2261: () => 'music_disc_mall',
  2262: () => 'music_disc_mellohi', 2263: () => 'music_disc_stal', 2264: () => 'music_disc_strad',
  2265: () => 'music_disc_ward', 2266: () => 'music_disc_11', 2267: () => 'music_disc_wait',
};

// 1.8 spawn egg metadata uses the mob entity type id (50..159).
const SPAWN_EGG_BY_TYPE = {
  50: 'creeper', 51: 'skeleton', 52: 'spider', 54: 'zombie', 55: 'slime', 56: 'ghast',
  57: 'zombified_piglin', 58: 'enderman', 59: 'cave_spider', 60: 'silverfish', 61: 'blaze',
  62: 'magma_cube', 65: 'bat', 66: 'witch', 67: 'endermite', 68: 'guardian',
  90: 'pig', 91: 'sheep', 92: 'cow', 93: 'chicken', 94: 'squid', 95: 'wolf',
  96: 'mooshroom', 97: 'snow_golem', 98: 'ocelot', 99: 'iron_golem', 100: 'horse',
  101: 'rabbit', 102: 'turtle', 103: 'drowned', 104: 'phantom', 105: 'cod',
  106: 'salmon', 107: 'pufferfish', 108: 'tropical_fish', 109: 'dolphin', 110: 'husk',
  111: 'stray', 112: 'polar_bear', 113: 'vindicator', 114: 'evoker', 115: 'vex',
  116: 'llama', 117: 'parrot', 120: 'villager',
  121: 'allay', 122: 'armadillo', 123: 'axolotl', 124: 'bee', 125: 'bogged',
  126: 'breeze', 127: 'camel', 128: 'camel_husk', 129: 'cat', 130: 'copper_golem',
  131: 'creaking', 132: 'elder_guardian', 133: 'fox', 134: 'frog',
  135: 'happy_ghast', 136: 'glow_squid', 137: 'goat', 138: 'hoglin',
  139: 'illusioner', 140: 'mule', 141: 'nautilus', 142: 'panda', 143: 'parched',
  144: 'piglin', 145: 'piglin_brute', 146: 'pillager', 147: 'ravager',
  148: 'skeleton_horse', 149: 'sniffer', 150: 'strider', 151: 'sulfur_cube',
  152: 'tadpole', 153: 'trader_llama', 154: 'wandering_trader', 155: 'warden',
  156: 'wither_skeleton', 157: 'zoglin', 158: 'zombie_nautilus', 159: 'zombie_villager',
};
function spawnEggName263(meta) {
  const mob = SPAWN_EGG_BY_TYPE[meta];
  if (mob) {
    // Small registry alias: a few eggs use a different 26.3 mob name.
    const eggs = { snow_golem: 'snow_golem', mooshroom: 'mooshroom', zombified_piglin: 'zombified_piglin' };
    const name = (eggs[mob] || mob) + '_spawn_egg';
    if (getItem263ByName(name)) return name;
  }
  return 'pig_spawn_egg';
}

// Legacy mob type id -> 26.3 entity type name (bare). Kept in sync with
// LocalServer.entityName and the live mob roster.
const ENTITY_BY_TYPE = {
  50: 'creeper', 51: 'skeleton', 52: 'spider', 53: 'giant', 54: 'zombie', 55: 'slime',
  56: 'ghast', 57: 'zombified_piglin', 58: 'enderman', 59: 'cave_spider', 60: 'silverfish',
  61: 'blaze', 62: 'magma_cube', 63: 'ender_dragon', 64: 'wither', 65: 'bat', 66: 'witch',
  67: 'endermite', 68: 'guardian', 69: 'shulker', 90: 'pig', 91: 'sheep', 92: 'cow',
  93: 'chicken', 94: 'squid', 95: 'wolf', 96: 'mooshroom', 97: 'snow_golem', 98: 'ocelot',
  99: 'iron_golem', 100: 'horse', 101: 'rabbit', 102: 'turtle', 103: 'drowned',
  104: 'phantom', 105: 'cod', 106: 'salmon', 107: 'pufferfish', 108: 'tropical_fish',
  109: 'dolphin', 110: 'husk', 111: 'stray', 112: 'polar_bear', 113: 'vindicator',
  114: 'evoker', 115: 'vex', 116: 'llama', 117: 'parrot', 118: 'zombie_horse',
  119: 'donkey', 120: 'villager',
  121: 'allay', 122: 'armadillo', 123: 'axolotl', 124: 'bee', 125: 'bogged',
  126: 'breeze', 127: 'camel', 128: 'camel_husk', 129: 'cat', 130: 'copper_golem',
  131: 'creaking', 132: 'elder_guardian', 133: 'fox', 134: 'frog',
  135: 'happy_ghast', 136: 'glow_squid', 137: 'goat', 138: 'hoglin',
  139: 'illusioner', 140: 'mule', 141: 'nautilus', 142: 'panda', 143: 'parched',
  144: 'piglin', 145: 'piglin_brute', 146: 'pillager', 147: 'ravager',
  148: 'skeleton_horse', 149: 'sniffer', 150: 'strider', 151: 'sulfur_cube',
  152: 'tadpole', 153: 'trader_llama', 154: 'wandering_trader', 155: 'warden',
  156: 'wither_skeleton', 157: 'zoglin', 158: 'zombie_nautilus', 159: 'zombie_villager',
};

// 26.3 blocks that are not in the captured registry must never be emitted.
export const ABSENT_BLOCKS_263 = ['mossy_deepslate_bricks'];

let ready = false;
let blockNames263 = null; // Set of bare 26.3 block names when data is given
let itemNameSet263 = new Set();
let blocks18ById = new Map();
let blocks18Names = new Map();
let itemNameByIdDamage = new Map();
let reverseStateCell = null;
let convertCells = null; // Uint16Array state -> legacy cell from C263 table
let missingItemLog = [];
const stateCache = new Map();

function bare(name) {
  return String(name || '').replace(/^minecraft:/, '');
}
function full(name) {
  return 'minecraft:' + bare(name);
}

function parseConvertCells(bytes) {
  if (!bytes || !bytes.length) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== 'C263') throw new Error('convert tables: bad header');
  const version = dv.getUint32(4, true);
  if (version !== 1 && version !== 2) throw new Error('convert tables: version ' + version);
  const nStates = dv.getUint32(8, true);
  if (12 + nStates * 2 > bytes.length) throw new Error('convert tables: truncated state table');
  const out = new Uint16Array(nStates);
  for (let i = 0; i < nStates; i++) out[i] = dv.getUint16(12 + i * 2, true);
  return out;
}

function hasBlock263(name) {
  const b = bare(name);
  if (blockNames263) return blockNames263.has(b);
  return !!getBlock263ByName(b);
}

function safeStateWith263(name, props) {
  const b = bare(name);
  try {
    return stateWith263(b, props || {});
  } catch (e1) {
    // Drop properties the block does not declare, then retry; fall back to the
    // block's default state for malformed/legacy-only property combos.
    const def = getBlock263ByName(b);
    if (def && def.states && def.states.length) {
      const allowed = new Set(def.states.map((p) => p.name));
      const filtered = {};
      for (const [k, v] of Object.entries(props || {})) if (allowed.has(k)) filtered[k] = v;
      try { return stateWith263(b, filtered); } catch (e2) { /* fall through */ }
    }
    return defaultState263(b);
  }
}

export function initIds263(opts = {}) {
  const blocks263 = opts.blocks263;
  const items263Data = opts.items263 || opts.items263Data;
  const entities263Data = opts.entities263;
  const blocks18 = opts.blocks18;
  const items18 = opts.items18 || opts.items18Data;

  if (blocks263) initBlocks263(blocks263);
  if (items263Data) initItems263(items263Data);
  if (entities263Data) initEntities263(entities263Data);

  blockNames263 = blocks263
    ? new Set((Array.isArray(blocks263) ? blocks263 : blocks263.blocks).map((b) => bare(b.name)))
    : null;

  if (blocks18) {
    const arr = Array.isArray(blocks18) ? blocks18 : blocks18.blocks;
    blocks18ById = new Map();
    blocks18Names = new Map();
    for (const b of arr) {
      blocks18ById.set(b.id, b);
      if (!blocks18Names.has(b.name)) blocks18Names.set(b.name, b.id);
    }
  }

  if (items18) {
    const arr = Array.isArray(items18) ? items18 : items18.items;
    blocks18ById = blocks18ById.size ? blocks18ById : blocks18ById;
    itemNameSet263 = new Set();
    if (items263Data) {
      const ia = Array.isArray(items263Data) ? items263Data : items263Data.items;
      for (const it of ia) itemNameSet263.add(it.name);
    } else {
      // items263 module is initialized: its exported live array is the table.
      // build the set lazily from getItem263ByName? Fall back to a small probe
      // set when no data was passed (callers pass data or init first).
      itemNameSet263 = null;
    }
    itemNameByIdDamage = new Map();
    for (const it of arr) itemNameByIdDamage.set(it.id, it);
  }
  if (!itemNameSet263) {
    itemNameSet263 = new Set();
    if (items263Data) {
      const ia = Array.isArray(items263Data) ? items263Data : items263Data.items;
      for (const it of ia) itemNameSet263.add(it.name);
    }
  }

  convertCells = opts.convertTables || opts.convertTable ? parseConvertCells(opts.convertTables || opts.convertTable) : null;
  reverseStateCell = null;
  stateCache.clear();
  missingItemLog = [];

  // The registries must be usable now.
  if (!getBlock263ByName('air')) throw new Error('ids263: 26.3 block registry is not initialized');
  if (!getBlock263ByName('stone')) throw new Error('ids263: 26.3 block registry is missing stone');
  ready = true;
  return api;
}

export function isIds263Ready() { return ready; }

// ---- blocks ---------------------------------------------------------------

export function blockName263(id, meta = 0) {
  const bid = id | 0;
  const m = meta & 15;
  // Legacy water-filled cauldron metadata is 1..3; 26.3 names those states
  // water_cauldron (level=1..3), while meta 0 is the empty cauldron.
  if (bid === 118 && m >= 1 && m <= 3 && hasBlock263('water_cauldron')) return 'water_cauldron';
  const s = blockStateFor(bid, m);
  if (s) {
    const name = bare(s.name);
    if (hasBlock263(name) || !blockNames263) return name;
  }
  // Outside the blocktable (e.g. an unknown legacy id): use the legacy name
  // through the rename map if possible.
  const b = blocks18ById.get(bid);
  if (b) {
    const name = RENAME[b.name] || b.name;
    if (hasBlock263(name) || !blockNames263) return name;
  }
  return null;
}

export function blockState263FromCell(cell) {
  const c = cell & 0xffff;
  const hit = stateCache.get(c);
  if (hit !== undefined) return hit;
  const id = c >> 4, meta = c & 15;
  if (id === 118 && meta >= 1 && meta <= 3) {
    let st = 0;
    try { st = safeStateWith263('water_cauldron', { level: String(meta) }); } catch { st = 0; }
    stateCache.set(c, st);
    return st;
  }
  const name = blockName263(id, meta);
  if (!name) { stateCache.set(c, 0); return 0; }
  let state = 0;
  try {
    const s = blockStateFor(id, meta);
    if (s && bare(s.name) === name) state = safeStateWith263(name, s.properties);
    else state = defaultState263(name);
  } catch {
    try { state = defaultState263(name); } catch { state = 0; }
  }
  stateCache.set(c, state);
  return state;
}

function buildReverse() {
  if (reverseStateCell) return reverseStateCell;
  reverseStateCell = new Map();
  if (blocks18ById.size) {
    for (let id = 0; id < 4096; id++) {
      const b = blocks18ById.get(id);
      if (!b) continue;
      for (let m = 0; m < 16; m++) {
        const cell = ((id << 4) | m) & 0xffff;
        const st = blockState263FromCell(cell);
        if (!st && id !== 0) continue;
        if (!reverseStateCell.has(st)) reverseStateCell.set(st, cell);
      }
    }
  }
  return reverseStateCell;
}

export function cellFromState263(state) {
  const st = state | 0;
  const rev = buildReverse();
  if (rev.has(st)) return rev.get(st);
  if (convertCells && st >= 0 && st < convertCells.length) return convertCells[st] & 0xffff;
  // 26.3-only state: map by block name to the legacy block with that name (or
  // its renamed base), keeping meta 0. Unknown blocks become legacy stone.
  const b = blockForState(st);
  if (!b) return 0;
  if (b.name === 'air' || b.name === 'cave_air' || b.name === 'void_air') return 0;
  if (blocks18Names.has(b.name)) return ((blocks18Names.get(b.name) << 4) & 0xffff);
  // Reverse rename (e.g. oak_log -> log, oak_planks -> planks, white_wool -> wool)
  for (const [oldName, newName] of Object.entries(RENAME)) {
    if (newName === b.name && blocks18Names.has(oldName)) return ((blocks18Names.get(oldName) << 4) & 0xffff);
  }
  if (/^music_disc_/.test(b.name)) {
    const rec = b.name.replace(/^music_disc_/, 'record_');
    if (blocks18Names.has(rec)) return ((blocks18Names.get(rec) << 4) & 0xffff);
  }
  // Known 26.3-only block names map to their closest legacy stand-in.
  if (/deepslate|tuff|calcite|dripstone|amethyst/.test(b.name)) {
    if (blocks18Names.has('stone')) return ((blocks18Names.get('stone') << 4) & 0xffff);
  }
  if (blocks18Names.has('stone')) return ((blocks18Names.get('stone') << 4) & 0xffff);
  return 0;
}

export function block263InfoFromCell(cell) {
  const state = blockState263FromCell(cell);
  const block = blockForState(state);
  return { name: block ? block.name : blockName263((cell >> 4) & 0xfff, cell & 15), state, block: block || null };
}

// ---- items ----------------------------------------------------------------

function hasItem263(name) {
  const b = bare(name);
  if (getItem263ByName(b)) return true;
  if (itemNameSet263 && itemNameSet263.size) return itemNameSet263.has(b);
  return false;
}

export function itemName263(id, damage = 0) {
  const iid = id | 0;
  const dmg = damage | 0;
  // Spawn eggs use the mob entity type id (0..159) in the damage value; other
  // metadata variants use the low 4 bits.
  const meta = iid === 383 ? dmg : (dmg & 15);
  let name = null;
  if (VARIANT_NAMES[iid]) {
    name = VARIANT_NAMES[iid](meta);
    if (name && hasItem263(name)) return full(name);
  }
  const it = itemNameByIdDamage.get(iid);
  if (it) {
    // Direct appended rows already carry their canonical 26.3 name; legacy
    // rows carry their mapped name in `name263` (tools/enrich-legacy-items263.mjs),
    // with RENAME kept as a fallback for callers without the enriched table
    // (old stone_stairs item 67 is cobblestone_stairs in 26.3, while the
    // direct row is stone_stairs).
    const mapped = it.itemId263 !== undefined ? it.name
      : (it.name263 ? bare(it.name263) : (RENAME[it.name] || it.name));
    if (hasItem263(mapped)) return full(mapped);
    // Block-item fallback: the legacy item id matches a legacy block id with
    // the same name (e.g. post-1.8 blocks whose 26.3 item name differs).
    const blk = blocks18ById.get(iid);
    if (blk && blk.name === it.name) {
      const s = blockStateFor(iid, meta);
      if (s) {
        const bn = bare(s.name);
        if (hasItem263(bn)) return full(bn);
      }
    }
  }
  // Last real-name attempts: direct rename of the numeric id's legacy name.
  if (it) name = RENAME[it.name] || it.name;
  else if (blocks18ById.get(iid)) name = RENAME[blocks18ById.get(iid).name] || blocks18ById.get(iid).name;
  if (name && hasItem263(name)) return full(name);
  // Never emit an absent 26.3 name: fall back to a real registry item and log
  // it so validateRegistry263() reports the gap.
  missingItemLog.push(iid + (dmg ? ':' + dmg : ''));
  return 'minecraft:stone';
}

export function item263Data(id, damage = 0) {
  const name = itemName263(id, damage);
  const star = bare(name);
  const def = getItem263ByName(star);
  const defaults = getItemDefaults263(star)?.defaults || null;
  const stackSize = def ? def.stackSize : (defaults?.max_stack_size ?? 64);
  return {
    id263: def ? def.id : null,
    name: star,
    fullName: name,
    stackSize,
    defaults,
  };
}

export function itemId263(name) {
  const def = getItem263ByName(bare(name));
  return def ? def.id : null;
}

// ---- entities -------------------------------------------------------------

export function entityName263(legacyType) {
  const name = ENTITY_BY_TYPE[legacyType | 0];
  if (!name) return null;
  return getEntity263ByName(name) ? 'minecraft:' + name : null;
}

export function entityId263(legacyType) {
  const name = ENTITY_BY_TYPE[legacyType | 0];
  if (!name) return null;
  const e = getEntity263ByName(name);
  return e ? e.id : null;
}

export function entityLegacyFrom263(name) {
  const b = bare(name);
  for (const [type, n] of Object.entries(ENTITY_BY_TYPE)) if (n === b) return Number(type);
  return null;
}

// ---- registry validation --------------------------------------------------

export function isKnownBlock263(name) {
  return hasBlock263(name);
}

export function isKnownItem263(name) {
  return hasItem263(name);
}

export function validateRegistry263() {
  const errors = [];
  if (!ready) return { ok: false, errors: ['ids263 not initialized'] };

  // 26.3 block registry must not contain the known-absent block.
  for (const absent of ABSENT_BLOCKS_263) {
    if (hasBlock263(absent)) errors.push('26.3 registry unexpectedly contains ' + absent);
  }

  // Every legacy block cell must map to a real 26.3 block, real state id,
  // and never to an absent name.
  const maxId = blocks18ById.size ? Math.max(...blocks18ById.keys()) : 342;
  for (let id = 0; id <= maxId; id++) {
    if (!blocks18ById.size || !blocks18ById.has(id)) continue;
    for (let m = 0; m < 16; m++) {
      const cell = ((id << 4) | m) & 0xffff;
      const name = blockName263(id, m);
      if (!name || !hasBlock263(name)) { errors.push(`block ${id}:${m} -> unknown 26.3 block ${name}`); continue; }
      if (ABSENT_BLOCKS_263.includes(name)) errors.push(`block ${id}:${m} emits absent 26.3 block ${name}`);
      const st = blockState263FromCell(cell);
      const b = blockForState(st);
      if (!b) { errors.push(`block ${id}:${m} -> invalid state ${st}`); continue; }
      if (b.name !== name) errors.push(`block ${id}:${m} state ${st} is ${b.name}, expected ${name}`);
      if (!Number.isInteger(st) || st < 0 || st > 35722) errors.push(`block ${id}:${m} state out of range ${st}`);
    }
  }

  // Every legacy item (and its declared metadata variants) must map to a real
  // 26.3 item in the registry.
  for (const [id, it] of itemNameByIdDamage) {
    const metas = new Set([0]);
    if (Array.isArray(it.variations)) for (const v of it.variations) metas.add(v.metadata | 0);
    else if (VARIANT_NAMES[id]) for (let m = 0; m < 16; m++) metas.add(m);
    for (const m of metas) {
      const n = itemName263(id, m);
      if (!n || !n.startsWith('minecraft:')) { errors.push(`item ${id}:${m} -> bad name ${n}`); continue; }
      const b = bare(n);
      if (ABSENT_BLOCKS_263.includes(b)) errors.push(`item ${id}:${m} emits absent 26.3 name ${b}`);
      if (!getItem263ByName(b)) errors.push(`item ${id}:${m} -> unknown 26.3 item ${b}`);
    }
  }
  if (missingItemLog.length) errors.push('fallback items hit: ' + [...new Set(missingItemLog)].slice(0, 20).join(', '));

  // Entity map must point at real 26.3 entity types, and round-trip.
  for (const [type, name] of Object.entries(ENTITY_BY_TYPE)) {
    if (!getEntity263ByName(name)) { errors.push(`entity ${type} -> unknown 26.3 entity ${name}`); continue; }
    if (entityLegacyFrom263(name) !== Number(type)) errors.push(`entity ${type} reverse mismatch`);
    if (entityName263(Number(type)) !== 'minecraft:' + name) errors.push(`entity ${type} name mismatch`);
  }

  return { ok: errors.length === 0, errors };
}

const api = {
  initIds263, isIds263Ready,
  blockName263, blockState263FromCell, cellFromState263, block263InfoFromCell,
  itemName263, item263Data, itemId263,
  entityName263, entityId263, entityLegacyFrom263,
  isKnownBlock263, isKnownItem263, validateRegistry263,
  ABSENT_BLOCKS_263,
};
export default api;
