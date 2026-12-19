// Vanilla block state properties from the engine's (id, meta) pair.
//
// 1.8 stores orientation and state in the low 4 bits of the block state. A
// vanilla reader wants named properties instead, so every palette entry we
// write carries them where we know the mapping. Everything we cannot map is
// left out (the palette still has our own engine id beside it, so we read the
// world back exactly).

// 1.8 horizontal facing order for most blocks (EnumFacing.getHorizontal):
// 0 south, 1 west, 2 north, 3 east.
const FACING_4 = ['south', 'west', 'north', 'east'];
// stairs: 0 east, 1 west, 2 south, 3 north (same order blockstates.js uses).
const FACING_4B = ['east', 'west', 'south', 'north'];
// doors: 0 east, 1 south, 2 west, 3 north.
const DOOR_FACING = ['east', 'south', 'west', 'north'];
// EnumFacing.getFront / getIndex order: 0 down, 1 up, 2 north, 3 south,
// 4 west, 5 east.
const FACING_6 = ['down', 'up', 'north', 'south', 'west', 'east'];

const STAIR_IDS = new Set([53, 67, 108, 109, 114, 128, 134, 135, 136, 156, 163, 164, 180, 203]);
const SLAB_IDS = new Set([44, 126, 182, 205]);
const DOUBLE_SLAB_IDS = new Set([43, 125, 181]);
const LOG_IDS = new Set([17, 162]);

const RAIL_SHAPES10 = ['north_south', 'east_west', 'ascending_east', 'ascending_west',
  'ascending_north', 'ascending_south', 'south_east', 'south_west', 'north_west', 'north_east'];
const RAIL_SHAPES6 = ['north_south', 'east_west', 'ascending_east', 'ascending_west',
  'ascending_north', 'ascending_south'];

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

// 1.8 BlockButton.getStateFromMeta: 0 down, 1 east, 2 west, 3 south, 4 north,
// 5+ up; bit 3 is powered.
function buttonProps(meta) {
  const o = meta & 7;
  const wall = ['east', 'west', 'south', 'north'][o - 1];
  if (wall) return { face: 'wall', facing: wall, powered: (meta & 8) ? 'true' : 'false' };
  return {
    face: o === 0 ? 'ceiling' : 'floor',
    facing: 'north',
    powered: (meta & 8) ? 'true' : 'false',
  };
}

// 1.8 lever orientation bits 0-2: 0 down_x, 1 east, 2 west, 3 south, 4 north,
// 5 up_z, 6 up_x, 7 down_z. Bit 3 is powered.
const LEVER_ORIENT = [
  { face: 'ceiling', facing: 'east' },
  { face: 'wall', facing: 'east' },
  { face: 'wall', facing: 'west' },
  { face: 'wall', facing: 'south' },
  { face: 'wall', facing: 'north' },
  { face: 'floor', facing: 'south' },
  { face: 'floor', facing: 'east' },
  { face: 'ceiling', facing: 'south' },
];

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
      north: !!(m & 1), east: !!(m & 2),
      south: !!(m & 4), west: !!(m & 8),
      waterlogged: false,
    };
  }
  if (LOG_IDS.has(id) || /(^|_)(log|wood|hyphae)$/.test(base)) {
    return { axis: logAxis(m) };
  }
  if (base === 'hay_block' || base === 'bone_block' || base === 'purpur_pillar' ||
      base === 'basalt' || base === 'polished_basalt') {
    return { axis: logAxis(m) };
  }
  // 1.8/1.12 beds: facing in bits 0-1, occupied in bit 2 (id 26 only),
  // head in bit 3.
  if (/(^|_)bed$/.test(base)) {
    return {
      facing: FACING_4[m & 3],
      part: (m & 8) ? 'head' : 'foot',
      occupied: base === 'bed' ? ((m & 4) ? 'true' : 'false') : 'false',
    };
  }
  if (/_door$/.test(base)) {
    return {
      facing: DOOR_FACING[m & 3],
      half: (m & 8) ? 'upper' : 'lower',
      hinge: 'left',
      open: (m & 4) ? 'true' : 'false',
      powered: 'false',
    };
  }
  if (base === 'trapdoor' || /_trapdoor$/.test(base)) {
    return {
      facing: ['north', 'south', 'west', 'east'][m & 3],
      half: (m & 8) ? 'top' : 'bottom',
      open: (m & 4) ? 'true' : 'false',
      powered: 'false',
      waterlogged: 'false',
    };
  }
  if (base === 'fence_gate' || /_fence_gate$/.test(base)) {
    return { facing: FACING_4[m & 3], open: (m & 4) ? 'true' : 'false', in_wall: 'false', powered: 'false' };
  }
  if (base === 'button' || /_button$/.test(base)) {
    return buttonProps(m);
  }
  if (base === 'pressure_plate' || /_pressure_plate$/.test(base)) {
    if (base === 'light_weighted_pressure_plate' || base === 'heavy_weighted_pressure_plate') {
      return { power: String(m & 15) };
    }
    return { powered: (m & 1) ? 'true' : 'false' };
  }
  if (/_glazed_terracotta$/.test(base)) {
    return { facing: FACING_6[m & 7] || 'north' };
  }
  if (/_coral_wall_fan$/.test(base)) {
    return { facing: ({ 2: 'north', 3: 'south', 4: 'west', 5: 'east' })[m] || 'north' };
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
    case 'chest':
    case 'trapped_chest':
    case 'ender_chest':
      return { facing: FACING_4B[m & 3], type: 'single', waterlogged: 'false' };
    case 'furnace':
    case 'blast_furnace':
    case 'smoker':
      // 1.8 furnace-style enums store the opposite of the front enum:
      // meta 2 south, 3 north, 4 east, 5 west (same order as stairs).
      return {
        facing: FACING_4B[m & 3],
        lit: raw.startsWith('lit_') ? 'true' : 'false',
      };
    case 'ladder':
      return { facing: (m >= 2 && m <= 5) ? FACING_6[m] : 'north', waterlogged: 'false' };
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
      return { power: String(m & 15) };
    case 'lever':
      return { ...(LEVER_ORIENT[m & 7]), powered: (m & 8) ? 'true' : 'false' };
    case 'piston':
    case 'sticky_piston':
      return { extended: (m & 8) ? 'true' : 'false', facing: FACING_6[m & 7] || 'up' };
    case 'piston_head':
      return { type: (m & 8) ? 'sticky' : 'normal', facing: FACING_6[m & 7] || 'up', short: 'false' };
    case 'piston_extension':
      return { type: (m & 8) ? 'sticky' : 'normal', facing: FACING_6[m & 7] || 'up' };
    case 'dispenser':
    case 'dropper':
      return { facing: FACING_6[m & 7] || 'north', triggered: (m & 8) ? 'true' : 'false' };
    case 'hopper':
      return { enabled: (m & 8) ? 'false' : 'true', facing: FACING_6[m & 7] || 'down' };
    case 'observer':
      return { facing: FACING_6[m & 7] || 'north', powered: (m & 8) ? 'true' : 'false' };
    case 'end_rod':
      return { facing: FACING_6[m & 7] || 'up' };
    case 'rail':
      return { shape: RAIL_SHAPES10[m & 15] || 'north_south' };
    case 'golden_rail':
    case 'detector_rail':
    case 'activator_rail':
      return {
        shape: RAIL_SHAPES6[m & 7] || 'north_south',
        powered: (m & 8) ? 'true' : 'false',
      };
    case 'wheat':
    case 'carrots':
    case 'potatoes':
    case 'pumpkin_stem':
    case 'melon_stem':
      return { age: String(Math.min(m, 7)) };
    case 'beetroots':
    case 'nether_wart':
      return { age: String(Math.min(m, 3)) };
    case 'cocoa':
      // 1.8 BlockCocoa: facing in bits 0-1 (getHorizontal), age in bits 2-3.
      return { age: String(Math.min((m >> 2) & 3, 2)), facing: FACING_4[m & 3] };
    case 'sapling':
      return { stage: String((m >> 3) & 1) };
    case 'cactus':
    case 'reeds':
    case 'sugar_cane':
      return { age: String(m) };
    case 'farmland':
      return { moisture: String(m & 7) };
    case 'snow':
    case 'snow_layer':
      return { layers: String((m & 7) + 1) };
    case 'sea_pickle':
      return { pickles: String(1 + (m & 3)) };
    case 'turtle_egg':
      return { eggs: String(1 + (m & 3)) };
    case 'tall_seagrass':
      return { half: (m & 8) ? 'upper' : 'lower' };
    case 'vine':
      return {
        south: !!(m & 1), west: !!(m & 2),
        north: !!(m & 4), east: !!(m & 8),
        up: false,
      };
    case 'tripwire':
      return {
        attached: !!(m & 4), disarmed: !!(m & 8), powered: !!(m & 1),
        east: false, north: false, south: false, west: false,
      };
    case 'tripwire_hook':
      return { facing: FACING_4[m & 3], attached: !!(m & 4), powered: !!(m & 8) };
    case 'cauldron':
      return { level: String(m & 3) };
    case 'leaves':
    case 'leaves2':
      // 1.8 meta bit 2 (value 4) is the player-placed / no-decay flag.
      return { persistent: (m & 4) ? 'true' : 'false', distance: '7' };
    case 'cake':
      return { bites: String(m & 7) };
    case 'portal':
    case 'nether_portal':
      return { axis: (m & 3) === 2 ? 'z' : 'x' };
    case 'end_portal_frame':
      return { facing: FACING_4[m & 3], eye: (m & 4) ? 'true' : 'false' };
    case 'daylight_detector':
    case 'daylight_detector_inverted':
      return { inverted: raw === 'daylight_detector_inverted' ? 'true' : 'false', power: String(m & 15) };
    case 'redstone_lamp':
      return { lit: raw === 'lit_redstone_lamp' ? 'true' : 'false' };
    case 'noteblock':
    case 'note_block':
      return { instrument: 'harp', note: String(Math.min(m, 24)), powered: 'false' };
    case 'jukebox':
      return { has_record: (m & 1) ? 'true' : 'false' };
    case 'structure_block':
      return { mode: ['save', 'load', 'corner', 'data'][m & 3] || 'save' };
    case 'chorus_flower':
      return { age: String(Math.min(m, 5)) };
    case 'frosted_ice':
      return { age: String(m & 3) };
    case 'water':
    case 'flowing_water':
    case 'lava':
    case 'flowing_lava':
      return { level: String(m & 15) };
    default:
      return {};
  }
}
