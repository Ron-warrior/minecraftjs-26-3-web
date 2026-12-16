// build-structures2-tables.mjs — compile the palette and biome tags the new
// structures in rustcore/src/structures2.rs need into one binary file
// (app/data/mc263-structures2.bin).
//
//   node tools/build-structures2-tables.mjs
//
// Input: app/data/mc263-blocks.json, app/data/mc263-biomes.json and the biome
// tags in app/data/gen263.json. Output: one little-endian file.
//
//   magic "S2ST" | u32 version (1)
//   u32 nScalars | i32 states[]
//   u32 nStairs  | i32 states[4] each (facing N,E,S,W)
//   u32 nFences  | i32 states[16] each (mask bit0 N, bit1 E, bit2 S, bit3 W)
//   u32 nDoors   | i32 states[8] each (facing N,E,S,W x half lower,upper)
//   u32 nFrames  | i32 states[8] each (facing N,E,S,W x eye false,true)
//   u32 nTorches | i32 states[4] each (facing N,E,S,W)
//   u32 nStrings | (u32 len, bytes)*
//   u32 nTags    | (i32 nameStr, i32 count, i32 biomeIds[count])*
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('../', import.meta.url).pathname);
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const blocks263 = read('app/data/mc263-blocks.json');
const biomes263 = read('app/data/mc263-biomes.json');
const gen = read('app/data/gen263.json');
const shared = await import('../app/js/modules/shared.js');
const { initBlocks263, defaultState263, stateWith263 } = shared;
initBlocks263(blocks263);

const known = new Set(blocks263.blocks.map((b) => b.name));
const stateOf = (name, props) => {
  if (!known.has(name)) throw new Error('structures2 table: block missing from 26.3 registry: ' + name);
  const s = props ? stateWith263(name, props) : defaultState263(name);
  if (typeof s !== 'number' || !Number.isFinite(s)) throw new Error('structures2 table: bad state for ' + name);
  return s | 0;
};

// ---- scalar slots (order must match rustcore/src/structures2.rs) ---------
const SCALARS = [
  ['stone_bricks'], ['mossy_stone_bricks'], ['cracked_stone_bricks'], ['infested_stone_bricks'],
  ['chiseled_stone_bricks'],
  ['cave_air'], ['stone'], ['cobblestone'], ['mossy_cobblestone'], ['smooth_stone'],
  ['stone_brick_slab'], ['smooth_stone_slab'], ['smooth_stone_slab', { type: 'double' }],
  ['oak_planks'], ['oak_log'], ['bookshelf'], ['glass'], ['torch'],
  ['chest'], ['spawner'], ['lava'], ['water'], ['end_portal'], ['obsidian'], ['crying_obsidian'],
  ['oak_slab'], ['oak_trapdoor'], ['campfire'], ['soul_lantern'],
  ['dark_oak_planks'], ['dark_oak_log'], ['dark_oak_leaves'], ['birch_planks'], ['dark_oak_slab'],
  ['dark_oak_pressure_plate'], ['dark_oak_trapdoor'], ['cobweb'],
  ['white_wool'], ['red_wool'], ['yellow_wool'], ['black_wool'],
  ['red_carpet'], ['white_carpet'], ['yellow_carpet'], ['black_carpet'],
  ['allium'], ['rose_bush'],
  ['deepslate'], ['deepslate_bricks'], ['cracked_deepslate_bricks'], ['deepslate_tiles'],
  ['cracked_deepslate_tiles'], ['cobbled_deepslate'], ['reinforced_deepslate'], ['chiseled_deepslate'],
  ['sculk'], ['sculk_vein'], ['sculk_sensor'], ['sculk_catalyst'], ['sculk_shrieker'],
  ['gray_wool'], ['cyan_wool'], ['light_blue_wool'], ['blue_wool'],
  ['white_candle', { lit: 'true' }], ['black_candle', { lit: 'true' }],
  ['dirt'], ['coarse_dirt'], ['gravel'], ['mud'], ['mud_bricks'], ['packed_mud'], ['terracotta'],
  ['white_terracotta'], ['sand'], ['rooted_dirt'], ['suspicious_gravel'], ['suspicious_sand'],
  ['nether_bricks'], ['netherrack'], ['soul_sand'], ['soul_soil'], ['nether_wart'],
  ['nether_wart_block'], ['magma_block'], ['bone_block'], ['quartz_block'], ['coal_ore'],
  ['nether_quartz_ore'], ['nether_gold_ore'], ['wither_skeleton_skull'],
  ['blackstone'], ['polished_blackstone'], ['polished_blackstone_bricks'],
  ['chiseled_polished_blackstone'], ['cracked_polished_blackstone_bricks'], ['gilded_blackstone'],
  ['gold_block'], ['basalt'], ['polished_basalt'], ['smooth_basalt'],
  ['blackstone_slab'], ['polished_blackstone_brick_slab'], ['polished_blackstone_pressure_plate'],
  ['iron_chain'], ['shroomlight'],
  ['purpur_block'], ['purpur_pillar'], ['purpur_slab'], ['end_stone_bricks'], ['end_stone'],
  ['end_rod'], ['chorus_plant'], ['chorus_flower'], ['magenta_stained_glass'],
  ['white_stained_glass'], ['magenta_glazed_terracotta'], ['lodestone'], ['brewing_stand'],
  ['iron_block'], ['crimson_planks'],
];
const scalars = SCALARS.map(([name, props]) => stateOf(name, props));

// ---- oriented families ---------------------------------------------------
const STAIRS = [
  'stone_brick_stairs', 'cobblestone_stairs', 'mossy_stone_brick_stairs', 'deepslate_tile_stairs',
  'deepslate_brick_stairs', 'cobbled_deepslate_stairs', 'blackstone_stairs',
  'polished_blackstone_brick_stairs', 'polished_blackstone_stairs', 'nether_brick_stairs',
  'purpur_stairs', 'end_stone_brick_stairs', 'oak_stairs', 'dark_oak_stairs', 'birch_stairs',
];
const FACING = ['north', 'east', 'south', 'west'];
const stairs = STAIRS.map((name) => FACING.map((facing) => stateOf(name, { facing })));
const FENCES = ['oak_fence', 'birch_fence', 'dark_oak_fence', 'nether_brick_fence', 'iron_bars', 'glass_pane'];
const fences = FENCES.map((name) => {
  const out = [];
  for (let m = 0; m < 16; m++) {
    out.push(stateOf(name, {
      north: !!(m & 1), east: !!(m & 2), south: !!(m & 4), west: !!(m & 8),
    }));
  }
  return out;
});
const DOORS = ['oak_door', 'dark_oak_door', 'iron_door'];
const doors = DOORS.map((name) => {
  const out = [];
  for (const half of ['lower', 'upper']) {
    for (const facing of FACING) out.push(stateOf(name, { half, facing, hinge: 'left', open: false }));
  }
  return out;
});
const FRAMES = ['end_portal_frame'];
const frames = FRAMES.map((name) => {
  const out = [];
  for (const eye of [false, true]) for (const facing of FACING) out.push(stateOf(name, { eye, facing }));
  return out;
});
const TORCHES = ['wall_torch'];
const torches = TORCHES.map((name) => FACING.map((facing) => stateOf(name, { facing })));

// ---- strings -------------------------------------------------------------
const strings = [];
const strIdx = new Map();
const S = (s) => {
  const key = String(s);
  let i = strIdx.get(key);
  if (i === undefined) { i = strings.length; strings.push(key); strIdx.set(key, i); }
  return i;
};
for (const s of [
  'minecraft:stronghold', 'minecraft:ancient_city', 'minecraft:mansion', 'minecraft:trail_ruins',
  'minecraft:fortress', 'minecraft:bastion_remnant', 'minecraft:nether_fossil', 'minecraft:end_city',
  // stronghold pieces
  'start', 'straight', 'prison_hall', 'left_turn', 'right_turn', 'room_crossing',
  'straight_stairs_down', 'stairs_down', 'five_crossing', 'chest_corridor', 'library',
  'portal_room', 'filler',
  // ancient city pieces
  'city_center', 'road', 'wall', 'wall_ruin', 'tower', 'ice_box', 'camp', 'chamber', 'gate',
  // trail ruins pieces
  'trail_room', 'debris',
  // fortress pieces
  'bridge_crossing', 'bridge_straight', 'bridge_end', 'corridor_stairs', 'corridor_balcony',
  'castle_entrance', 'stalk_room', 'small_corridor', 'small_corridor_crossing',
  'small_corridor_left', 'small_corridor_right', 'monster_throne', 'stairs_room',
  // bastion pieces
  'base', 'bridge', 'rampart', 'housing', 'stable', 'treasure',
  // nether fossil
  'fossil',
  // end city pieces
  'base_floor', 'base_roof', 'second_floor_1', 'second_floor_2', 'second_roof', 'third_floor_1',
  'third_floor_2', 'third_roof', 'tower_base', 'tower_piece', 'tower_top', 'bridge_piece',
  'bridge_steep_stairs', 'bridge_gentle_stairs', 'fat_tower_base', 'fat_tower_middle',
  'fat_tower_top', 'ship',
  // mansion pieces
  'mansion_entrance', 'mansion_room', 'corridor_floor', 'wall_flat', 'wall_window', 'roof',
]) S(s);

// ---- biome tags ----------------------------------------------------------
const biomeIds = new Map();
for (const b of biomes263.biomes) biomeIds.set(b.name, b.id);
const TAGS = [
  'minecraft:has_structure/stronghold',
  'minecraft:has_structure/ancient_city',
  'minecraft:has_structure/woodland_mansion',
  'minecraft:has_structure/trail_ruins',
  'minecraft:has_structure/nether_fortress',
  'minecraft:has_structure/bastion_remnant',
  'minecraft:has_structure/nether_fossil',
  'minecraft:has_structure/end_city',
  'minecraft:stronghold_biased_to',
];
const tags = TAGS.map((name) => {
  const members = gen.biomeTags[name];
  if (!Array.isArray(members)) throw new Error('structures2 table: biome tag missing: ' + name);
  const ids = members.map((m) => {
    const id = biomeIds.get(String(m).replace(/^minecraft:/, ''));
    if (id === undefined) throw new Error('structures2 table: biome not in registry: ' + m);
    return id | 0;
  });
  return { nameStr: S(name), ids };
});

// ---- encode --------------------------------------------------------------
const chunks = [];
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); chunks.push(b); };
const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(v | 0); chunks.push(b); };
chunks.push(Buffer.from('S2ST', 'ascii'));
u32(1);
u32(scalars.length); scalars.forEach(i32);
u32(stairs.length); stairs.forEach((r) => r.forEach(i32));
u32(fences.length); fences.forEach((r) => r.forEach(i32));
u32(doors.length); doors.forEach((r) => r.forEach(i32));
u32(frames.length); frames.forEach((r) => r.forEach(i32));
u32(torches.length); torches.forEach((r) => r.forEach(i32));
u32(strings.length);
for (const s of strings) {
  const b = Buffer.from(s, 'utf8');
  u32(b.length);
  chunks.push(b);
}
u32(tags.length);
for (const t of tags) {
  i32(t.nameStr);
  i32(t.ids.length);
  t.ids.forEach(i32);
}
const out = Buffer.concat(chunks);
const dest = path.join(ROOT, 'app/data/mc263-structures2.bin');
fs.writeFileSync(dest, out);
console.log('wrote app/data/mc263-structures2.bin (' + out.length + ' bytes, ' +
  scalars.length + ' scalars, ' + stairs.length + ' stairs, ' + fences.length + ' fences, ' +
  doors.length + ' doors, ' + strings.length + ' strings, ' + tags.length + ' tags, ' +
  tags.map((t) => TAGS[tags.indexOf(t)] + '=' + t.ids.length).join(' ').slice(0, 400) + ')');
