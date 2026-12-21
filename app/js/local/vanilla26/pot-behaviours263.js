// pot-behaviours263.js — pure 26.3 decorated pot / brushable block behaviour
// helpers shared by the local server and tests.
//
// Sources (decompiled 26.3 client):
//   * DecoratedPotBlock / DecoratedPotBlockEntity (item insert/fail wobble,
//     game event 1, `sherds`, `item`, comparator = container signal).
//   * BrushItem / BrushableBlockEntity / BrushableBlock (10 brushes to break,
//     10-tick cooldown, 40-tick reset window, 2-tick dusted updates, 200-tick
//     use, sound at elapsed % 10 == 5, dusted states 0/1/2/3).
//   * Blocks.SUSPICIOUS_SAND/GRAVEL: turns into sand/gravel, brush and
//     completed sound = item.brush.brushing.sand / .gravel.

const bare = (s) => String(s == null ? '' : s).replace(/^minecraft:/, '');

export const POT_GAME_EVENT_WOBBLES263 = 1;
export const POT_WOBBLE_EVENT_POSITIVE263 = 0;
export const POT_WOBBLE_EVENT_NEGATIVE263 = 1;

export const BRUSH_COOLDOWN_TICKS263 = 10;
export const BRUSH_RESET_TICKS263 = 40;
export const BRUSH_RETRACTION_TICKS263 = 4;
export const BRUSH_REQUIRED263 = 10;
export const BRUSH_TICK_DELAY263 = 2;
export const BRUSH_USE_DURATION263 = 200;
export const BRUSH_ANIMATION_DURATION263 = 10;
export const BRUSH_HIT_OFFSET263 = 5;
export const BRUSH_PARTICLES263 = Object.freeze([7, 12]);
export const POT_DUST_EVENT263 = 3008;

// Face order matches the server's FACE table / 1.8 block_place face index:
// 0 down, 1 up, 2 north, 3 south, 4 west, 5 east.
export const FACE263 = Object.freeze([
  Object.freeze([0, -1, 0]), Object.freeze([0, 1, 0]), Object.freeze([0, 0, -1]),
  Object.freeze([0, 0, 1]), Object.freeze([-1, 0, 0]), Object.freeze([1, 0, 0]),
]);

export function brushCompletionState263(brushCount) {
  const n = Math.max(0, Number(brushCount) | 0);
  if (n === 0) return 0;
  if (n < 3) return 1;
  if (n < 6) return 2;
  return 3;
}

// BrushItem.onUseTick: timeElapsed = duration - ticksRemaining + 1;
// brushes when timeElapsed % 10 == 5 (10 uses per 20-tick cycle, 200 total).
export function brushHitDue263(elapsed) {
  return (((Number(elapsed) | 0) % BRUSH_ANIMATION_DURATION263) + BRUSH_ANIMATION_DURATION263) % BRUSH_ANIMATION_DURATION263 === BRUSH_HIT_OFFSET263;
}

export function isBrushableBlock263(blockName) {
  const n = bare(blockName);
  return n === 'suspicious_sand' || n === 'suspicious_gravel';
}

export function brushTurnsInto263(blockName) {
  const n = bare(blockName);
  if (n === 'suspicious_sand') return 'sand';
  if (n === 'suspicious_gravel') return 'gravel';
  return null;
}

export function brushSoundEvent263(blockName) {
  const n = bare(blockName);
  if (n === 'suspicious_sand') return 'item.brush.brushing.sand';
  if (n === 'suspicious_gravel') return 'item.brush.brushing.gravel';
  return 'item.brush.brushing.generic';
}

// Blocks.SUSPICIOUS_SAND/GRAVEL pass SoundEvents.BRUSH_SAND/GRAVEL for both
// the brush sound and the completed sound in 26.3.
export function brushCompletedSoundEvent263(blockName) {
  return brushSoundEvent263(blockName);
}

export function brushDirectionName263(face) {
  const i = Number(face) | 0;
  return ['down', 'up', 'north', 'south', 'west', 'east'][i] || 'up';
}

export function brushDirectionIndex263(dir) {
  if (typeof dir === 'number') return dir >= 0 && dir <= 5 ? dir : 1;
  const n = bare(dir).toLowerCase();
  const i = ['down', 'up', 'north', 'south', 'west', 'east'].indexOf(n);
  return i >= 0 ? i : 1;
}

// BrushableBlockEntity.dropContent position (entity item width 0.25,
// height 0.25; drop cell = pos.relative(hitDirection, 1); x/z + 0.5,
// y + 0.5 + height/2). Returns the drop entity spawn point.
export function brushDropPosition263(x, y, z, hitDirection) {
  const dir = FACE263[brushDirectionIndex263(hitDirection)] || FACE263[1];
  return {
    x: (x + dir[0]) + 0.5,
    y: (y + dir[1]) + 0.5 + 0.125,
    z: (z + dir[2]) + 0.5,
  };
}

// ItemStack.split(level.getRandom().nextInt(21) + 10) count for brush loot.
export function brushDropCount263(count, randInt = (n) => Math.floor(Math.random() * n)) {
  const n = Math.max(0, Number(count) | 0);
  if (!n) return 0;
  const take = 10 + (randInt(21) | 0);
  return Math.min(n, take);
}

// BrushableBlockEntity loadAdditional / tryLoadLootTable shape. Accepts a
// plain or typed NBT compound; returns the fields the server keeps per block.
export function brushableFromNbt263(nbt) {
  let n = nbt;
  for (let i = 0; i < 8 && n && typeof n === 'object'; i++) {
    if (typeof n.t === 'number' && n.v !== undefined) { n = n.v; continue; }
    break;
  }
  const src = n && typeof n === 'object' ? n : {};
  const out = {
    lootTable: null, lootSeed: null, item: null,
    hitDirection: null, brushCount: 0, brushCountResetsAtTick: 0, coolDownEndsAtTick: 0,
    nextResetCheckAt: 0,
  };
  const lt = src.LootTable !== undefined ? src.LootTable : src.lootTable;
  if (lt) out.lootTable = String(bare(lt));
  const ls = src.LootTableSeed !== undefined ? src.LootTableSeed : src.lootTableSeed;
  if (ls !== undefined && ls !== null) {
    if (typeof ls === 'bigint') {
      out.lootSeed = { seedLo: Number(ls & 0xffffffffn) | 0, seedHi: Number(ls >> 32n) | 0 };
    } else if (typeof ls === 'object') {
      if (Number.isFinite(ls.lo) || Number.isFinite(ls.hi)) out.lootSeed = { seedLo: ls.lo | 0, seedHi: ls.hi | 0 };
      else if (ls.value !== undefined) out.lootSeed = { seed: Number(ls.value) };
    } else if (Number.isFinite(Number(ls))) out.lootSeed = { seed: Number(ls) };
  }
  const hd = src.hit_direction !== undefined ? src.hit_direction : src.hitDirection;
  if (hd !== undefined && hd !== null) out.hitDirection = brushDirectionIndex263(typeof hd === 'string' ? hd : (typeof hd === 'object' && hd.value !== undefined ? hd.value : hd));
  if (src.item && typeof src.item === 'object') out.item = src.item;
  return out;
}

export function brushCompletionName263(blockName) {
  return brushTurnsInto263(blockName);
}

const api = {
  POT_GAME_EVENT_WOBBLES263, POT_WOBBLE_EVENT_POSITIVE263, POT_WOBBLE_EVENT_NEGATIVE263,
  BRUSH_COOLDOWN_TICKS263, BRUSH_RESET_TICKS263, BRUSH_RETRACTION_TICKS263, BRUSH_REQUIRED263,
  BRUSH_TICK_DELAY263, BRUSH_USE_DURATION263, BRUSH_ANIMATION_DURATION263, BRUSH_HIT_OFFSET263,
  BRUSH_PARTICLES263, POT_DUST_EVENT263, FACE263,
  brushCompletionState263, brushHitDue263, isBrushableBlock263, brushTurnsInto263,
  brushSoundEvent263, brushCompletedSoundEvent263, brushDirectionName263, brushDirectionIndex263,
  brushDropPosition263, brushDropCount263, brushableFromNbt263, brushCompletionName263,
};
export default api;
