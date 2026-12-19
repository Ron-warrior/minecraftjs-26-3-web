// Generate the 26.3 block name + state table used by the region writer.
//
// Source of truth: the vanilla 26.3 blocks report, vendored as
// app/data/mc263-blocks.json (version 26.3, protocol 777). That file is the
// misode/mcmeta 26.3-data blocks report:
//   https://github.com/misode/mcmeta/tree/26.3-data/summary/blocks
// which is generated from Mojang's own client jar data.
//
// For every block the engine has (app/data/blocks.json) this picks the 26.3
// block name and, for each of the 16 meta values, a property set that the
// 26.3 block really declares. Properties the modern block does not have are
// dropped, so a reader never sees an unknown property.
//
// Run: node tools/build-blocktable263.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));

// The engine's own (id, meta) -> property knowledge, already tested against
// the game: this table only re-checks it against the real 26.3 blocks and
// drops anything a 26.3 block does not declare.
import { vanillaProperties } from '../app/js/world/blockprops.js';

const blocks18 = read('app/data/blocks.json');
const blocks263 = read('app/data/mc263-blocks.json');
const SUPPORTED = new Map();
const BLOCK263_BY_ID = new Map();

for (const b of blocks263.blocks) { SUPPORTED.set(b.name, b); BLOCK263_BY_ID.set(b.id, b); }

// Exact property set for one state id of a native 26.3 block. Vanilla state
// ids are the cartesian product of the block's properties in declaration
// order (first property most significant; bool order true,false).
function propsForState263(block, stateId) {
  const out = {};
  const schema = block.states || [];
  let idx = (stateId | 0) - block.minStateId;
  if (idx < 0 || idx >= block.maxStateId - block.minStateId + 1) return out;
  for (let i = 0; i < schema.length; i++) {
    const p = schema[i];
    let stride = 1;
    for (let j = i + 1; j < schema.length; j++) stride *= schema[j].num_values;
    const pos = Math.floor(idx / stride);
    idx %= stride;
    if (p.type === 'bool') out[p.name] = pos === 0 ? 'true' : 'false';
    else out[p.name] = String((p.values || [])[pos] ?? '');
  }
  return out;
}
SUPPORTED.set('air', { name: 'air', states: [] });

// Dye order vanilla uses (0 = white).
const COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink',
  'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];

// 1.8 engine names that differ from the 26.3 name.
const RENAME = {
  grass: 'grass_block', tallgrass: 'short_grass', double_plant: 'tall_grass',
  reeds: 'sugar_cane', log: 'oak_log', log2: 'dark_oak_log', leaves: 'oak_leaves',
  leaves2: 'dark_oak_leaves', planks: 'oak_planks', wool: 'white_wool',
  carpet: 'white_carpet', snow_layer: 'snow', snow: 'snow_block', water: 'water', flowing_water: 'water',
  lava: 'lava', flowing_lava: 'lava', grass_path: 'dirt_path',
  unpowered_repeater: 'repeater', powered_repeater: 'repeater',
  unpowered_comparator: 'comparator', powered_comparator: 'comparator',
  lit_redstone_ore: 'redstone_ore', lit_furnace: 'furnace',
  unlit_redstone_torch: 'redstone_torch', redstone_torch: 'redstone_torch',
  wooden_door: 'oak_door', wooden_pressure_plate: 'oak_pressure_plate',
  wooden_button: 'oak_button', double_stone_slab: 'stone_slab',
  stone_slab: 'stone_slab', double_wooden_slab: 'oak_slab', wooden_slab: 'oak_slab',
  mob_spawner: 'spawner', brick_block: 'bricks', nether_brick: 'nether_bricks',
  stonebrick: 'stone_bricks', skull: 'skeleton_skull', banner: 'white_banner',
  standing_banner: 'white_banner', wall_banner: 'white_banner', fish: 'cod',
  fence: 'oak_fence', nether_brick_fence: 'nether_brick_fence',
  sapling: 'oak_sapling', noteblock: 'note_block', web: 'cobweb', deadbush: 'dead_bush',
  piston_extension: 'moving_piston', yellow_flower: 'dandelion', red_flower: 'poppy',
  standing_sign: 'oak_sign', wall_sign: 'oak_wall_sign', portal: 'nether_portal',
  lit_pumpkin: 'jack_o_lantern', trapdoor: 'oak_trapdoor', monster_egg: 'infested_stone',
  melon_block: 'melon', fence_gate: 'oak_fence_gate', waterlily: 'lily_pad',
  lit_redstone_lamp: 'redstone_lamp', quartz_ore: 'nether_quartz_ore',
  slime: 'slime_block', daylight_detector_inverted: 'daylight_detector',
  ender_portal: 'end_portal', end_gateway: 'end_gateway', beacon: 'beacon',
  double_stone_slab2: 'red_sandstone_slab', double_purpur_slab: 'purpur_slab',
  end_bricks: 'end_stone_bricks', magma: 'magma_block',
  double_prismarine_slab: 'prismarine_slab', lit_blast_furnace: 'blast_furnace',
  undyed_shulker_box: 'shulker_box',
  lit_smoker: 'smoker',
  stone_stairs: 'cobblestone_stairs', stone_slab2: 'red_sandstone_slab',
  hardened_clay: 'terracotta', stained_hardened_clay: 'white_terracotta',
  stained_glass: 'white_stained_glass', stained_glass_pane: 'white_stained_glass_pane',
  concrete: 'white_concrete', concrete_powder: 'white_concrete_powder',
  shulker_box: 'white_shulker_box', bed: 'red_bed', rail: 'rail',
  golden_rail: 'powered_rail', detector_rail: 'detector_rail', activator_rail: 'activator_rail',
};

// Names whose colour lives in the meta: base name -> 26.3 name pattern.
const COLORED = {
  wool: (c) => c + '_wool',
  carpet: (c) => c + '_carpet',
  stained_glass: (c) => c + '_stained_glass',
  stained_glass_pane: (c) => c + '_stained_glass_pane',
  stained_hardened_clay: (c) => c + '_terracotta',
  concrete: (c) => c + '_concrete',
  concrete_powder: (c) => c + '_concrete_powder',
};

// 1.8 metadata variants where the wood/stone/flower type lives in the low
// bits. Without these, every meta cell maps to the base block (oak planks,
// dark oak leaves, ...) and legacy saves and names show the wrong 26.3 block.
const WOODS4 = ['oak', 'spruce', 'birch', 'jungle'];
const WOODS6 = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak'];
const SLABS7 = ['stone_slab', 'sandstone_slab', 'petrified_oak_slab', 'cobblestone_slab',
  'brick_slab', 'stone_brick_slab', 'nether_brick_slab', 'quartz_slab'];
const FLOWERS = ['poppy', 'blue_orchid', 'allium', 'azure_bluet', 'red_tulip',
  'orange_tulip', 'white_tulip', 'pink_tulip', 'oxeye_daisy'];
const INFESTED = ['infested_stone', 'infested_cobblestone', 'infested_stone_bricks',
  'infested_mossy_stone_bricks', 'infested_cracked_stone_bricks', 'infested_chiseled_stone_bricks'];
const LARGE_FLOWERS = ['sunflower', 'lilac', 'tall_grass', 'large_fern', 'rose_bush', 'peony'];
const POTTED = ['flower_pot', 'potted_poppy', 'potted_dandelion', 'potted_oak_sapling',
  'potted_spruce_sapling', 'potted_birch_sapling', 'potted_jungle_sapling',
  'potted_red_mushroom', 'potted_brown_mushroom', 'potted_cactus', 'potted_dead_bush',
  'potted_fern', 'potted_acacia_sapling', 'potted_dark_oak_sapling'];
const SKULLS = ['skeleton_skull', 'wither_skeleton_skull', 'zombie_head', 'player_head', 'creeper_head'];
const ANVILS = ['anvil', 'chipped_anvil', 'damaged_anvil'];

function variantName(engineName, meta) {
  const m = meta & 15;
  switch (engineName) {
    case 'stone': return ['stone', 'granite', 'polished_granite', 'diorite', 'polished_diorite', 'andesite', 'polished_andesite'][m] || 'stone';
    case 'dirt': return ['dirt', 'coarse_dirt', 'podzol'][m] || 'dirt';
    case 'planks': return (WOODS6[m] || 'oak') + '_planks';
    case 'sapling': return WOODS6[(m & 7) < 6 ? (m & 7) : 0] + '_sapling';
    case 'sponge': return (m & 1) ? 'wet_sponge' : 'sponge';
    case 'sand': return (m & 1) ? 'red_sand' : 'sand';
    case 'log': return (m & 12) === 12 ? WOODS4[m & 3] + '_wood' : WOODS4[m & 3] + '_log';
    case 'leaves': return WOODS4[m & 3] + '_leaves';
    case 'sandstone': return ['sandstone', 'chiseled_sandstone', 'smooth_sandstone'][m % 3] || 'sandstone';
    case 'tallgrass': return ['dead_bush', 'short_grass', 'fern'][m <= 2 ? m : 1];
    case 'red_flower': return FLOWERS[m] || 'poppy';
    case 'double_stone_slab': {
      if (m < 8) return SLABS7[m];
      if (m === 8) return 'smooth_stone_slab';
      if (m === 9) return 'smooth_sandstone_slab';
      if (m === 15) return 'smooth_quartz_slab';
      return SLABS7[m & 7];
    }
    case 'stone_slab': return SLABS7[m & 7];
    case 'monster_egg': return INFESTED[m] || 'infested_stone';
    case 'stonebrick': return ['stone_bricks', 'mossy_stone_bricks', 'cracked_stone_bricks', 'chiseled_stone_bricks'][m & 3] || 'stone_bricks';
    case 'double_wooden_slab': return WOODS6[(m & 7) < 6 ? (m & 7) : 0] + '_slab';
    case 'wooden_slab': return WOODS6[(m & 7) < 6 ? (m & 7) : 0] + '_slab';
    case 'cobblestone_wall': return (m & 1) ? 'mossy_cobblestone_wall' : 'cobblestone_wall';
    case 'flower_pot': return POTTED[m] || 'flower_pot';
    case 'skull': return SKULLS[m] || 'skeleton_skull';
    case 'anvil': return ANVILS[(m & 3) < 3 ? (m & 3) : 0];
    case 'quartz_block': return ['quartz_block', 'chiseled_quartz_block', 'quartz_pillar', 'quartz_pillar', 'quartz_pillar'][m] || 'quartz_block';
    case 'red_sandstone': return ['red_sandstone', 'chiseled_red_sandstone', 'smooth_red_sandstone'][m % 3] || 'red_sandstone';
    case 'double_stone_slab2': return (m & 8) ? 'smooth_red_sandstone_slab' : 'red_sandstone_slab';
    case 'stone_slab2': return 'red_sandstone_slab';
    case 'leaves2': return (m & 1) ? 'dark_oak_leaves' : 'acacia_leaves';
    case 'log2': {
      const wood = (m & 1) ? 'dark_oak' : 'acacia';
      return (m & 12) === 12 ? wood + '_wood' : wood + '_log';
    }
    case 'prismarine': return ['prismarine', 'prismarine_bricks', 'dark_prismarine'][m] || 'prismarine';
    case 'double_plant': return LARGE_FLOWERS[m & 7] || 'tall_grass';
    default: return null;
  }
}

const FACE_H = ['east', 'west', 'south', 'north']; // 1.8 stairs/door facing 0-3
const DIR_8 = ['north', 'east', 'south', 'west'];

function fenceProps(meta) {
  return { north: !!(meta & 1), east: !!(meta & 2), south: !!(meta & 4), west: !!(meta & 8), waterlogged: false };
}

function stairsProps(meta) {
  return {
    facing: FACE_H[meta & 3] || 'north',
    half: (meta & 4) ? 'top' : 'bottom',
    shape: 'straight',
    waterlogged: false,
  };
}

function slabProps(meta) {
  return { type: (meta & 8) ? 'top' : 'bottom', waterlogged: false };
}

// Every property set a state can want, by block family. Values are the ones
// the engine's meta bits mean.
function propsFor(engineName, modernName, meta) {
  const n = engineName;
  const m = meta & 15;
  if (/_fence$/.test(modernName) || modernName === 'oak_fence' || modernName === 'nether_brick_fence') return fenceProps(m);
  if (/_stairs$/.test(modernName)) return stairsProps(m);
  if (/^(double_stone_slab|double_wooden_slab|double_stone_slab2|double_prismarine_slab|double_purpur_slab)$/.test(n)) {
    return { type: 'double', waterlogged: false };
  }
  if (/_slab$/.test(modernName)) return slabProps(m);
  if (n === 'shulker_box') return {}; // the colour is in the name
  if (n === 'leaves' || n === 'leaves2') return { distance: '7', persistent: (m & 4) ? 'true' : 'false' };
  if (n === 'double_plant') return { half: (m & 8) ? 'upper' : 'lower' };
  if (n === 'anvil') return { facing: ['south', 'west', 'north', 'east'][(m >> 2) & 3] };
  if (n === 'quartz_block') return (m === 2 || m === 3 || m === 4) ? { axis: m === 2 ? 'y' : m === 3 ? 'z' : 'x' } : {};
  if (/_bed$/.test(modernName)) return { facing: FACE_H[m & 3] || 'north', occupied: false, part: (m & 8) ? 'head' : 'foot' };
  if (/_door$/.test(modernName)) {
    const upper = (m & 8) !== 0;
    return {
      facing: FACE_H[m & 3] || 'north',
      half: upper ? 'upper' : 'lower',
      hinge: (m & 1) ? 'right' : 'left',
      open: !upper && (m & 4) !== 0,
      powered: false,
    };
  }
  if (/_trapdoor$/.test(modernName)) {
    return { facing: FACE_H[m & 3] || 'north', half: (m & 8) ? 'top' : 'bottom', open: (m & 4) !== 0, powered: false, waterlogged: false };
  }
  if (/_button$/.test(modernName)) return { face: 'wall', facing: 'north', powered: (m & 8) !== 0 };
  if (n === 'lever') return { face: 'wall', facing: 'north', powered: (m & 8) !== 0 };
  if (/(^|_)piston(_head)?$/.test(modernName)) return { facing: FACE_H[Math.min(3, m & 3)] || 'north', extended: false };
  if (n === 'redstone_torch' || n === 'unlit_redstone_torch') return { lit: n === 'redstone_torch' };
  if (n === 'repeater' || n === 'powered_repeater') return { delay: (m & 3) + 1, facing: DIR_8[m & 3] || 'north', locked: false, powered: n === 'powered_repeater' };
  if (n === 'comparator' || n === 'powered_comparator') return { facing: DIR_8[m & 3] || 'north', mode: 'compare', powered: n === 'powered_comparator' };
  if (n === 'rail' || n === 'golden_rail' || n === 'detector_rail' || n === 'activator_rail') {
    const shape = ['north_south', 'east_west', 'ascending_east', 'ascending_west', 'ascending_north', 'ascending_south'][m] || 'north_south';
    return n === 'rail' ? { shape } : { powered: m >= 2 && m <= 5, shape };
  }
  if (n === 'ladder') return { facing: ['north', 'south', 'west', 'east'][m & 3] || 'north', waterlogged: false };
  if (n === 'log' || n === 'log2' || n === 'wood' || n === 'wood2') {
    const axis = (m & 12) === 4 ? 'x' : (m & 12) === 8 ? 'z' : 'y';
    return modernName === 'oak_log' || /_(log|wood)$/.test(modernName) ? { axis } : {};
  }
  if (modernName === 'water' || modernName === 'lava') return { level: '0' };
  if (n === 'chest' || n === 'trapped_chest' || n === 'furnace' || n === 'lit_furnace') return { facing: FACE_H[m & 3] || 'north' };
  return {};
}

function modernNames(engineName, meta) {
  if (engineName === 'shulker_box') return ['minecraft:' + COLORS[meta & 15] + '_shulker_box'];
  if (COLORED[engineName]) return ['minecraft:' + COLORED[engineName](COLORS[meta & 15])];
  const variant = variantName(engineName, meta);
  if (variant) return ['minecraft:' + variant];
  const base = RENAME[engineName] || engineName;
  return ['minecraft:' + base];
}

const overrides = new Map(); // engine id -> Map(meta -> "name|k=v,...")
const missing = [];
let covered = 0;

// Keep only properties the 26.3 block declares, and coerce the value to the
// type that block declares (bool, int, or one of its enum values). Missing
// properties take the block's default-state value. Invalid int/enum values
// fall back to the default when it is valid, else the nearest/first value.
const propString = (props, declared, defaults = {}) => {
  const out = [];
  const keys = declared ? [...declared.keys()].sort() : Object.keys(props).sort();
  for (const k of keys) {
    const d = declared && declared.get(k);
    if (declared && !d) continue;
    let v = props[k];
    if (v === undefined) v = defaults[k];
    if (v === undefined) continue;
    if (d && d.type === 'bool') {
      v = v === true || v === 'true' || v === 1 || v === '1' ? 'true' : 'false';
    } else if (d && d.type === 'int') {
      let n = Number(v);
      const def = Number(defaults[k]);
      if (!Number.isFinite(n)) n = Number.isFinite(def) ? def : Number((d.values || [])[0] || 0);
      n = Math.round(n);
      const vals = (d.values || []).map(Number).filter(Number.isFinite);
      if (vals.length && !vals.includes(n)) {
        if (Number.isFinite(def) && vals.includes(def)) n = def;
        else n = vals.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a), vals[0]);
      }
      v = String(n);
    } else if (d && d.type === 'enum') {
      const vals = d.values || [];
      let s = String(v);
      if (!vals.includes(s)) {
        const def = defaults[k] !== undefined ? String(defaults[k]) : undefined;
        s = def !== undefined && vals.includes(def) ? def : (vals[0] ?? s);
      }
      v = s;
    } else {
      v = v === true ? 'true' : v === false ? 'false' : String(v);
    }
    out.push(k + '=' + v);
  }
  return out.join(',');
};

for (let index = 0; index < blocks18.length; index++) {
  const b = blocks18[index];
  if (!b || !b.name) continue;
  // appended 26.3 blocks carry their own id (copper 340/341, undyed box 342)
  const id = b.id !== undefined ? b.id : index;
  const perMeta = new Map();
  const usedNames = new Set();
  // Full 26.3 rows carry their exact meta -> global state mapping.
  if (b.name263) {
    const block = BLOCK263_BY_ID.get(b.block263Id) || SUPPORTED.get(b.name263);
    if (block) {
      const declared = new Map((block.states || []).map((p) => [p.name, p]));
      for (let meta = 0; meta < 16; meta++) {
        const st = Array.isArray(b.metaStates) ? b.metaStates[meta] : block.defaultState;
        const props = propsForState263(block, st);
        perMeta.set(meta, 'minecraft:' + block.name + '|' + propString(props, declared, props));
        usedNames.add(block.name);
      }
    }
  }
  for (let meta = 0; meta < 16; meta++) {
    if (perMeta.get(meta)) continue;
    let entry = null;
    for (const name of modernNames(b.name, meta)) {
      const short = name.replace('minecraft:', '');
      const block = SUPPORTED.get(short);
      if (!block) continue;
      const declared = new Map((block.states || []).map((p) => [p.name, p]));
      const defaults = propsForState263(block, block.defaultState);
      const props = { ...defaults, ...vanillaProperties(id, meta, b.name) };
      entry = name + '|' + propString(props, declared, defaults);
      usedNames.add(short);
      break;
    }
    perMeta.set(meta, entry);
  }
  if (!perMeta.get(0) && usedNames.size === 0) { missing.push(id + ':' + b.name); continue; }
  covered++;
  // Compact form: meta 0 is the default line, other metas are overrides.
  const base = perMeta.get(0) || perMeta.values().next().value;
  const diffs = [];
  for (let meta = 1; meta < 16; meta++) {
    const e = perMeta.get(meta);
    if (e && e !== base) diffs.push(meta + ':' + e);
  }
  overrides.set(id, base + (diffs.length ? ' #' + diffs.join(';') : ''));
}

const lines = [];
for (const [id, v] of overrides) lines.push('  ' + id + ": '" + v.replace(/'/g, "\\'") + "',");

const out = `// Generated by tools/build-blocktable263.mjs. Do not edit by hand.
//
// Engine block id -> 26.3 block name and Properties, from the vanilla 26.3
// blocks report (misode/mcmeta 26.3-data, version 26.3, protocol 777).
// Format: "<name>|<k=v,...>" for meta 0, then " #<meta>:<name>|<props>" for
// each meta value whose state differs. A missing id means "use the writer's
// old name guess".
export const BLOCK_TABLE_SOURCE = 'misode/mcmeta 26.3-data blocks report (Mojang client jar)';
export const BLOCK_TABLE_VERSION = '26.3';

const DATA = {
${lines.join('\n')}
};

const parsed = new Map();

function entriesFor(id) {
  let e = parsed.get(id);
  if (e) return e;
  const raw = DATA[id];
  if (raw === undefined) { parsed.set(id, null); return null; }
  const [base, extra] = raw.split(' #');
  const list = new Array(16).fill(base);
  for (const part of (extra ? extra.split(';') : [])) {
    if (!part) continue;
    const i = part.indexOf(':');
    list[Number(part.slice(0, i)) & 15] = part.slice(i + 1);
  }
  const split = (s) => {
    const bar = s.indexOf('|');
    const name = s.slice(0, bar);
    const props = {};
    for (const kv of (s.slice(bar + 1) || '').split(',')) {
      if (!kv) continue;
      const eq = kv.indexOf('=');
      const k = kv.slice(0, eq), v = kv.slice(eq + 1);
      props[k] = v; // vanilla Properties values are NBT strings
    }
    return { name, properties: props };
  };
  e = list.map(split);
  parsed.set(id, e);
  return e;
}

// The 26.3 {Name, Properties} for one engine state, or null when this table
// does not cover it.
export function blockStateFor(id, meta) {
  const e = entriesFor(id | 0);
  return e ? e[meta & 15] : null;
}

export function blockTableSize() {
  return Object.keys(DATA).length;
}
`;

fs.writeFileSync(path.join(root, 'app/js/lib/blocktable263.js'), out);
console.log('wrote app/js/lib/blocktable263.js');
console.log('covered blocks:', covered, 'missing:', missing.length);
if (missing.length) console.log('missing ids:', missing.slice(0, 20).join(' '));
console.log('table bytes:', out.length);
