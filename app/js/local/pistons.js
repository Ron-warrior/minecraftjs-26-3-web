// Local-SP piston push rules: vanilla BlockPistonBase port (structure helper
// + mobility), operating on raw states via a {getState(x,y,z)} adapter so the
// integrated server and the client's predictor share semantics. Rendering and
// animation stay client-side (game/pistons.js); the server sends block_action
// (byte1 0=extend/1=retract, byte2 facing) plus the final block changes.
export const FACING = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
const OPPOSITE = [1, 0, 3, 2, 5, 4];

// IBlockState.getMobilityFlag equivalents (names resolved by caller-supplied nameOf)
const DESTROY = new Set([
  'water', 'flowing_water', 'lava', 'flowing_lava', 'leaves', 'leaves2', 'sapling', 'tallgrass', 'deadbush', 'yellow_flower',
  'red_flower', 'brown_mushroom', 'red_mushroom', 'wheat', 'reeds', 'pumpkin_stem', 'melon_stem', 'waterlily', 'nether_wart',
  'cocoa', 'carrots', 'potatoes', 'beetroots', 'vine', 'double_plant', 'chorus_plant', 'chorus_flower', 'torch', 'redstone_wire',
  'lever', 'unlit_redstone_torch', 'redstone_torch', 'stone_button', 'wooden_button', 'unpowered_repeater', 'powered_repeater',
  'unpowered_comparator', 'powered_comparator', 'tripwire_hook', 'tripwire', 'golden_rail', 'detector_rail', 'rail',
  'activator_rail', 'flower_pot', 'skull', 'ladder', 'end_rod', 'stone_pressure_plate', 'wooden_pressure_plate',
  'light_weighted_pressure_plate', 'heavy_weighted_pressure_plate', 'wooden_door', 'iron_door', 'spruce_door', 'birch_door',
  'jungle_door', 'acacia_door', 'dark_oak_door', 'bed', 'white_bed', 'orange_bed', 'magenta_bed', 'light_blue_bed', 'yellow_bed', 'lime_bed', 'pink_bed', 'gray_bed', 'light_gray_bed', 'cyan_bed', 'purple_bed', 'blue_bed', 'brown_bed', 'green_bed', 'red_bed', 'black_bed', 'snow_layer', 'cactus', 'pumpkin', 'lit_pumpkin', 'melon_block',
  'dragon_egg', 'cake', 'web', 'fire', 'structure_void',
]);
const BLOCK = new Set(['obsidian', 'barrier', 'portal', 'piston_head', 'piston_extension', 'end_portal', 'end_gateway']);
const TILE = new Set([
  'chest', 'trapped_chest', 'furnace', 'lit_furnace', 'blast_furnace', 'smoker', 'dispenser', 'dropper', 'hopper', 'beacon', 'brewing_stand',
  'enchanting_table', 'ender_chest', 'standing_sign', 'wall_sign', 'mob_spawner', 'noteblock', 'jukebox', 'standing_banner',
  'wall_banner', 'skull', 'flower_pot', 'unpowered_comparator', 'powered_comparator', 'daylight_detector',
  'daylight_detector_inverted', 'command_block', 'repeating_command_block', 'chain_command_block', 'structure_block',
  'end_gateway', 'end_portal', 'bed', 'white_bed', 'orange_bed', 'magenta_bed', 'light_blue_bed', 'yellow_bed', 'lime_bed', 'pink_bed', 'gray_bed', 'light_gray_bed', 'cyan_bed', 'purple_bed', 'blue_bed', 'brown_bed', 'green_bed', 'red_bed', 'black_bed', 'piston_extension',
]);

const key = (x, y, z) => x + ',' + y + ',' + z;
const off = (p, f, n = 1) => [p[0] + FACING[f][0] * n, p[1] + FACING[f][1] * n, p[2] + FACING[f][2] * n];
const idOf = (s) => s >> 4;

export function mobilityOf(n) {
  if (n.endsWith('_shulker_box') || DESTROY.has(n)) return 'destroy';
  if (BLOCK.has(n)) return 'block';
  return 'normal';
}
export function isPistonName(n) { return n === 'piston' || n === 'sticky_piston'; }
// Per-block-name flags for the Rust piston planner:
// bits 0..1 mobility (0 normal, 1 destroy, 2 block), bit 2 tile entity,
// bit 3 piston, bit 4 slime, bit 5 obsidian.
export function pistonFlagsOf(n) {
  const m = mobilityOf(n);
  let f = m === 'destroy' ? 1 : m === 'block' ? 2 : 0;
  if (TILE.has(n) || (typeof n === 'string' && n.endsWith('_shulker_box'))) f |= 4;
  if (isPistonName(n)) f |= 8;
  if (n === 'slime') f |= 16;
  if (n === 'obsidian') f |= 32;
  return f;
}

// world: {getState(x,y,z)->int, hardness(id)->number (>=0 pushable, <0 not)}
export function canPush(world, nameOf, st, p, facing, destroyBlocks, f2) {
  const n = nameOf(st);
  if (n === 'obsidian') return false;
  if (Math.abs(p[0]) >= 29999984 || Math.abs(p[2]) >= 29999984) return false;
  if (p[1] < 0 || (facing === 0 && p[1] === 0)) return false;
  if (p[1] > 255 || (facing === 1 && p[1] === 255)) return false;
  if (!isPistonName(n)) {
    if (world.hardness(idOf(st)) < 0) return false;
    switch (mobilityOf(n)) {
      case 'block': return false;
      case 'destroy': return destroyBlocks;
      default: break;
    }
  } else if (st & 8) return false; // extended piston base
  if (TILE.has(n) || n.endsWith('_shulker_box')) return false;
  return true;
}

export class PistonStructure {
  constructor(world, nameOf, pos, facing, extending) {
    this.world = world; this.nameOf = nameOf; this.pistonPos = pos; this.facing = facing;
    this.moveDirection = extending ? facing : OPPOSITE[facing];
    this.blockToMove = off(pos, facing, extending ? 1 : 2);
    this.toMove = []; this.toDestroy = [];
  }
  st(p) { return this.world.getState(p[0], p[1], p[2]); }
  has(p) { return this.toMove.some((q) => q[0] === p[0] && q[1] === p[1] && q[2] === p[2]); }
  indexOf(p) { return this.toMove.findIndex((q) => q[0] === p[0] && q[1] === p[1] && q[2] === p[2]); }
  isPistonPos(p) { return p[0] === this.pistonPos[0] && p[1] === this.pistonPos[1] && p[2] === this.pistonPos[2]; }
  canMove() {
    this.toMove = []; this.toDestroy = [];
    const st = this.st(this.blockToMove);
    if (!canPush(this.world, this.nameOf, st, this.blockToMove, this.moveDirection, false, this.facing)) {
      if (mobilityOf(this.nameOf(st)) === 'destroy') { this.toDestroy.push(this.blockToMove); return true; }
      return false;
    }
    if (!this.addBlockLine(this.blockToMove, this.moveDirection)) return false;
    for (let i = 0; i < this.toMove.length; i++) {
      if (this.nameOf(this.st(this.toMove[i])) === 'slime' && !this.addBranchingBlocks(this.toMove[i])) return false;
    }
    return true;
  }
  addBlockLine(origin, dir) {
    let st = this.st(origin);
    if (idOf(st) === 0) return true;
    if (!canPush(this.world, this.nameOf, st, origin, this.moveDirection, false, dir)) return true;
    if (this.isPistonPos(origin) || this.has(origin)) return true;
    let i = 1;
    if (i + this.toMove.length > 12) return false;
    const back = OPPOSITE[this.moveDirection];
    while (this.nameOf(st) === 'slime') {
      const p = off(origin, back, i);
      st = this.st(p);
      if (idOf(st) === 0 || !canPush(this.world, this.nameOf, st, p, this.moveDirection, false, back) || this.isPistonPos(p)) break;
      i++;
      if (i + this.toMove.length > 12) return false;
    }
    let i1 = 0;
    for (let j = i - 1; j >= 0; j--) { this.toMove.push(off(origin, back, j)); i1++; }
    for (let j1 = 1; ; j1++) {
      const p1 = off(origin, this.moveDirection, j1);
      const k = this.indexOf(p1);
      if (k > -1) {
        const m = this.toMove;
        this.toMove = [...m.slice(0, k), ...m.slice(m.length - i1), ...m.slice(k, m.length - i1)];
        for (let l = 0; l <= k + i1; l++) {
          const p2 = this.toMove[l];
          if (this.nameOf(this.st(p2)) === 'slime' && !this.addBranchingBlocks(p2)) return false;
        }
        return true;
      }
      st = this.st(p1);
      if (idOf(st) === 0) return true;
      if (!canPush(this.world, this.nameOf, st, p1, this.moveDirection, true, this.moveDirection) || this.isPistonPos(p1)) return false;
      if (mobilityOf(this.nameOf(st)) === 'destroy') { this.toDestroy.push(p1); return true; }
      if (this.toMove.length >= 12) return false;
      if (this.nameOf(st) === 'slime' && !this.addBranchingBlocks(p1)) return false;
      this.toMove.push(p1);
      i1++;
    }
  }
  addBranchingBlocks(p) {
    const AXIS = [1, 1, 2, 2, 0, 0];
    for (let f = 0; f < 6; f++) if (AXIS[f] !== AXIS[this.moveDirection] && !this.addBlockLine(off(p, f), f)) return false;
    return true;
  }
}
