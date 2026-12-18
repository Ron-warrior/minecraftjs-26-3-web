// Vanilla block state properties from the engine's (id, meta) pair.
//
// 1.8 stores orientation and state in the low 4 bits of the block state. A
// vanilla reader wants named properties instead, so every palette entry we
// write carries them where we know the mapping. Everything we cannot map is
// left out (the palette still has our own engine id beside it, so we read the
// world back exactly).

// 1.8 horizontal facing order for most blocks: 0 south, 1 west, 2 north, 3 east
const FACING_4 = ['south', 'west', 'north', 'east'];
// stairs/trapdoor/chest style: 0 east, 1 west, 2 south, 3 north
const FACING_4B = ['east', 'west', 'south', 'north'];
// doors: 0 east, 1 south, 2 west, 3 north
const DOOR_FACING = ['east', 'south', 'west', 'north'];

const STAIR_IDS = new Set([53, 67, 108, 109, 114, 128, 134, 135, 136, 156, 163, 164, 180, 203]);
const SLAB_IDS = new Set([44, 126, 182, 205]);
const DOUBLE_SLAB_IDS = new Set([43, 125, 181]);
const LOG_IDS = new Set([17, 162]);
const TORCH_IDS = new Set([50, 75, 76]);
const CROP_IDS = new Set([59, 60, 103, 104, 105, 115, 127, 141, 142, 244]);

function axisOf(meta) {
  switch (meta & 12) {
    case 4: return 'x';
    case 8: return 'z';
    default: return 'y';
  }
}

// A log's `meta & 12` selects the axis; 12 is "all bark" in modern versions.
function logAxis(meta) {
  const a = axisOf(meta);
  return a;
}

// Return a plain object of vanilla properties, or {} for an unmapped block.
export function vanillaProperties(id, meta, name) {
  const raw = String(name || '').replace(/^minecraft:/, '');
  const base = raw.replace(/^lit_/, '').replace(/^(unpowered_|powered_)/, '');
  const m = meta & 15;
  if (STAIR_IDS.has(id) || /_stairs$/.test(base)) {
    return {
      facing: FACING_4B[m & 3],
      half: (m & 4) ? 'top' : 'bottom',
      shape: 'straight',
      waterlogged: 'false',
    };
  }
  if (DOUBLE_SLAB_IDS.has(id) || /^double_.*_slab$/.test(base)) {
    return { type: 'double', waterlogged: 'false' };
  }
  if (SLAB_IDS.has(id) || /_slab$/.test(base)) {
    return { type: (m & 8) ? 'top' : 'bottom', waterlogged: 'false' };
  }
  if (base === 'double_plant') {
    return { half: (m & 8) ? 'upper' : 'lower' };
  }
  if (base === 'anvil') {
    return { facing: ['south', 'west', 'north', 'east'][(m >> 2) & 3], damage: String((m & 3) < 3 ? (m & 3) : 0) };
  }
  if (base === 'quartz_block' && m >= 2 && m <= 4) {
    return { axis: m === 2 ? 'y' : m === 3 ? 'z' : 'x' };
  }
  // 1.8 stores fence connections in the meta bits: 1 north, 2 east, 4 south,
  // 8 west.
  if (/(^|_)fence$/.test(base)) {
    return {
      north: (m & 1) ? 'true' : 'false', east: (m & 2) ? 'true' : 'false',
      south: (m & 4) ? 'true' : 'false', west: (m & 8) ? 'true' : 'false',
      waterlogged: 'false',
    };
  }
  if (LOG_IDS.has(id) || /(^|_)(log|wood|stem|hyphae)$/.test(base)) {
    return { axis: logAxis(m) };
  }
  switch (base) {
    case 'repeater':
      return {
        delay: String(((m >> 2) & 3) + 1),
        facing: FACING_4[m & 3],
        locked: 'false',
        powered: raw === 'powered_repeater' ? 'true' : 'false',
      };
    case 'comparator':
      return {
        facing: FACING_4[m & 3],
        mode: (m & 4) ? 'subtract' : 'compare',
        powered: raw === 'powered_comparator' ? 'true' : 'false',
      };
    case 'oak_door':
    case 'iron_door':
    case 'spruce_door':
    case 'birch_door':
    case 'jungle_door':
    case 'acacia_door':
    case 'dark_oak_door':
    case 'wooden_door': {
      return {
        facing: DOOR_FACING[m & 3],
        half: (m & 8) ? 'upper' : 'lower',
        hinge: 'left',
        open: (m & 4) ? 'true' : 'false',
        powered: 'false',
      };
    }
    case 'chest':
    case 'trapped_chest':
    case 'ender_chest':
      return { facing: FACING_4B[m & 3], type: 'single', waterlogged: 'false' };
    case 'furnace':
      return { facing: FACING_4B[m & 3], lit: raw === 'lit_furnace' ? 'true' : 'false' };
    case 'trapdoor':
    case 'iron_trapdoor':
    case 'spruce_trapdoor':
    case 'birch_trapdoor':
    case 'jungle_trapdoor':
    case 'acacia_trapdoor':
    case 'dark_oak_trapdoor':
      return {
        facing: FACING_4[m & 3],
        half: (m & 8) ? 'top' : 'bottom',
        open: (m & 4) ? 'true' : 'false',
        powered: 'false',
        waterlogged: 'false',
      };
    case 'torch':
      return {};
    case 'wall_torch':
      return { facing: FACING_4B[m & 7 & 3] };
    case 'redstone_torch':
    case 'unlit_redstone_torch':
      return { lit: raw === 'redstone_torch' ? 'true' : 'false' };
    case 'redstone_wall_torch':
      return { facing: FACING_4B[m & 3], lit: 'true' };
    case 'redstone_wire':
      return { north: (m & 1) ? 'side' : 'none', east: (m & 2) ? 'side' : 'none', south: (m & 4) ? 'side' : 'none', west: (m & 8) ? 'side' : 'none' };
    case 'lever':
      return { face: ['floor', 'wall', 'ceiling'][(m >> 4) & 3] || 'wall', facing: FACING_4B[m & 3], powered: (m & 8) ? 'true' : 'false' };
    case 'stone_button':
    case 'wooden_button':
      return { face: 'wall', facing: FACING_4B[m & 3], powered: 'false' };
    case 'stone_pressure_plate':
    case 'wooden_pressure_plate':
    case 'light_weighted_pressure_plate':
    case 'heavy_weighted_pressure_plate':
      return { powered: (m & 8) ? 'true' : 'false' };
    case 'ladder':
      return { facing: FACING_4B[m & 3], waterlogged: 'false' };
    case 'fence_gate':
    case 'spruce_fence_gate':
    case 'birch_fence_gate':
    case 'jungle_fence_gate':
    case 'acacia_fence_gate':
    case 'dark_oak_fence_gate':
      return { facing: FACING_4[m & 3], open: (m & 4) ? 'true' : 'false', in_wall: 'false', powered: 'false' };
    case 'piston':
    case 'sticky_piston':
      return { extended: 'false', facing: FACING_4B[m & 7 & 3] };
    case 'piston_head':
      return { type: 'normal', facing: FACING_4B[m & 3] };
    case 'rail':
    case 'golden_rail':
    case 'detector_rail':
    case 'activator_rail':
      return { shape: ['north_south', 'east_west', 'ascending_east', 'ascending_west', 'ascending_north', 'ascending_south', 'south_east', 'south_west', 'north_west', 'north_east'][m & 15] || 'north_south' };
    case 'wheat':
    case 'carrots':
    case 'potatoes':
    case 'beetroots':
    case 'nether_wart':
    case 'cocoa':
    case 'cactus':
    case 'reeds':
    case 'sugar_cane':
    case 'pumpkin_stem':
    case 'melon_stem':
      return { age: String(m <= 3 ? m : 3) };
    case 'snow':
      return { layers: String(Math.max(1, m & 7)) };
    case 'cauldron':
      return { level: String(m & 3) };
    case 'hopper':
      return { enabled: 'true', facing: 'down' };
    case 'leaves':
    case 'leaves2':
      // 1.8 meta bit 2 (value 4) is the player-placed / no-decay flag.
      return { persistent: (m & 4) ? 'true' : 'false', distance: '7' };
    case 'bed':
      return { facing: FACING_4[m & 3], part: (m & 8) ? 'head' : 'foot', occupied: 'false' };
    case 'cake':
      return { bites: String(m & 7) };
    case 'nether_portal':
      return { axis: (m & 2) ? 'z' : 'x' };
    default:
      if (CROP_IDS.has(id)) return { age: String(m <= 7 ? m : 7) };
      return {};
  }
}
