// sound-loops263.js — real 26.3 looping-sound and ambient-sound rules.
//
// Pure, browser-safe helpers ported from the Minecraft 26.3 client source:
//   AbstractTickableSoundInstance / UnderLiquidAmbientSoundInstance /
//   UnderwaterAmbientSoundHandler / BiomeAmbientSoundsHandler /
//   BubbleColumnAmbientSoundHandler / BeeSoundInstance /
//   GuardianAttackSoundInstance / ElytraOnPlayerSoundInstance /
//   MinecartSoundInstance / RidingMinecartSoundInstance /
//   RidingEntitySoundInstance / SnifferSoundInstance;
//   BaseFireBlock, NetherPortalBlock, CampfireBlock, FurnaceBlock,
//   SmokerBlock, BlastFurnaceBlock, AbstractCandleBlock, WaterFluid,
//   LavaFluid, BubbleColumnBlock animateTick;
//   CrossbowItem.onUseTick / getChargeDuration / getChargingSounds.
// SoundManager.tick() and LocalServer use these helpers; tests can drive
// them directly with seeded random functions.

export const LOOP_EVENTS263 = Object.freeze({
  underwater: 'ambient.underwater.loop',
  underwaterEnter: 'ambient.underwater.enter',
  underwaterExit: 'ambient.underwater.exit',
  underwaterAdditions: 'ambient.underwater.loop.additions',
  underwaterRare: 'ambient.underwater.loop.additions.rare',
  underwaterUltraRare: 'ambient.underwater.loop.additions.ultra_rare',
  bat: 'entity.bat.loop',
  bee: 'entity.bee.loop',
  beeAggressive: 'entity.bee.loop_aggressive',
  guardianAttack: 'entity.guardian.attack',
  elytra: 'item.elytra.flying',
  minecart: 'entity.minecart.riding',
  minecartInside: 'entity.minecart.inside',
  minecartInsideUnderwater: 'entity.minecart.inside.underwater',
  happyGhastRiding: 'entity.happy_ghast.riding',
  nautilusRiding: 'entity.nautilus.riding',
  snifferDigging: 'entity.sniffer.digging',
});

// Real 26.3 SoundSource for the client-local loop voices.
export const LOOP_CATEGORY263 = Object.freeze({
  underwater: 'ambient',
  biome: 'ambient',
  bee: 'neutral',
  guardianAttack: 'hostile',
  elytra: 'player',
  minecart: 'neutral',
  riding: 'neutral',
});

// 26.3 container / block-use events. Open/close entries exist only where
// vanilla 26.3 really plays a sound (ChestBlockEntity, BarrelBlockEntity,
// ShulkerBoxBlockEntity, EnderChestBlockEntity; trapdoors/doors handled by
// sound263.js). Crafting/furnace/hopper/dispenser/anvil/enchanting/beacon/
// brewing/campfire windows open silently in vanilla 26.3.
export const CONTAINER_EVENTS263 = Object.freeze({
  chest: Object.freeze({ open: 'block.chest.open', close: 'block.chest.close' }),
  trapped_chest: Object.freeze({ open: 'block.chest.open', close: 'block.chest.close' }),
  ender_chest: Object.freeze({ open: 'block.ender_chest.open', close: 'block.ender_chest.close' }),
  barrel: Object.freeze({ open: 'block.barrel.open', close: 'block.barrel.close' }),
  shulker_box: Object.freeze({ open: 'block.shulker_box.open', close: 'block.shulker_box.close' }),
  copper_chest: Object.freeze({ open: 'block.copper_chest.open', close: 'block.copper_chest.close' }),
  copper_chest_weathered: Object.freeze({ open: 'block.copper_chest_weathered.open', close: 'block.copper_chest_weathered.close' }),
  copper_chest_oxidized: Object.freeze({ open: 'block.copper_chest_oxidized.open', close: 'block.copper_chest_oxidized.close' }),
  enchanting_table: Object.freeze({ use: 'block.enchantment_table.use' }),
  anvil: Object.freeze({ use: 'block.anvil.use' }),
  grindstone: Object.freeze({ use: 'block.grindstone.use' }),
  smithing_table: Object.freeze({ use: 'block.smithing_table.use' }),
  brewing_stand: Object.freeze({ use: 'block.brewing_stand.brew' }),
  beacon: Object.freeze({
    activate: 'block.beacon.activate', ambient: 'block.beacon.ambient',
    deactivate: 'block.beacon.deactivate', powerSelect: 'block.beacon.power_select',
  }),
  stonecutter: Object.freeze({ select: 'ui.stonecutter.select_recipe', take: 'ui.stonecutter.take_result' }),
  loom: Object.freeze({ take: 'ui.loom.take_result' }),
  cartography_table: Object.freeze({ take: 'ui.cartography_table.take_result' }),
  furnace: Object.freeze({ ambient: 'block.furnace.fire_crackle' }),
  smoker: Object.freeze({ ambient: 'block.smoker.smoke' }),
  blast_furnace: Object.freeze({ ambient: 'block.blastfurnace.fire_crackle' }),
});

// Normalise a bare/namespaced container block name to its 26.3 sound key.
export function containerSoundKey263(blockOrType) {
  let n = String(blockOrType || '').replace(/^minecraft:/, '').toLowerCase();
  if (n === 'white_shulker_box' || /_shulker_box$/.test(n)) return 'shulker_box';
  if (/^(exposed_)?copper_chest$/.test(n)) return 'copper_chest';
  if (n === 'weathered_copper_chest') return 'copper_chest_weathered';
  if (n === 'oxidized_copper_chest') return 'copper_chest_oxidized';
  if (n === 'trapped_chest') return 'trapped_chest';
  if (n === 'stonecutter') return 'stonecutter';
  if (n === 'smithing_table') return 'smithing_table';
  if (n === 'crafting_table' || n === 'furnace' || n === 'hopper' || n === 'dispenser' || n === 'dropper' || n === 'brewing_stand' || n === 'beacon' || n === 'anvil' || n === 'enchanting_table' || n === 'campfire' || n === 'villager' || n === 'EntityHorse') return null; // vanilla opens silently
  return Object.hasOwn(CONTAINER_EVENTS263, n) ? n : null;
}

export function containerOpenCloseEvent263(blockOrType, opening = true) {
  const k = containerSoundKey263(blockOrType);
  const e = k ? CONTAINER_EVENTS263[k] : null;
  return e ? (opening ? (e.open || null) : (e.close || null)) : null;
}

// ---- biome ambient data (26.3 effects block) ------------------------------

// `biome.effects` from app/data/mc263-biomes.json:
//   { ambient_sound: 'minecraft:ambient.nether_wastes.loop',
//     additions_sound: { sound, tick_chance },
//     mood_sound: { sound, tick_delay, offset, block_search_extent } }
// Missing loops/additions/mood are legal (overworld biomes have no loop).
export function biomeAmbient263(biome) {
  const fx = biome && biome.effects;
  if (!fx) return null;
  const bare = (v) => (typeof v === 'string' ? v.replace(/^minecraft:/, '') : null);
  const loop = bare(fx.ambient_sound);
  const add = fx.additions_sound && typeof fx.additions_sound === 'object' ? fx.additions_sound : null;
  const mood = fx.mood_sound && typeof fx.mood_sound === 'object' ? fx.mood_sound : null;
  const out = {
    loop: loop || null,
    additions: add && bare(add.sound) ? { event: bare(add.sound), tickChance: Number(add.tick_chance) || 0 } : null,
    mood: mood && bare(mood.sound) ? {
      event: bare(mood.sound),
      tickDelay: Number(mood.tick_delay) || 6000,
      offset: Number(mood.offset) || 0,
      blockSearchExtent: Number(mood.block_search_extent) || 8,
    } : null,
  };
  return (out.loop || out.additions || out.mood) ? out : null;
}

// ---- underwater ambient ---------------------------------------------------

// UnderLiquidAmbientSoundInstance: loop with fade (0..40), +1 under water,
// -2 out of water, stop when the fade goes below 0; relative/ambient.
export function underwaterFadeStep263(fade, isUnderWater, removed = false) {
  let f = Number.isFinite(fade) ? fade | 0 : 0;
  if (removed || f < 0) return { fade: f, volume: 0, stop: true };
  f += isUnderWater ? 1 : -2;
  if (f > 40) f = 40;
  const vol = Math.max(0, Math.min(f / 40, 1));
  return { fade: f, volume: vol, stop: false };
}

// UnderwaterAmbientSoundHandler.tick: one random float per tick while under
// water; 0.01 % ultra rare, 0.1 % rare, 1 % normal additions.
export function underwaterAdditionEvent263(rand) {
  const r = rand();
  if (r < 1.0e-4) return LOOP_EVENTS263.underwaterUltraRare;
  if (r < 1.0e-3) return LOOP_EVENTS263.underwaterRare;
  if (r < 0.01) return LOOP_EVENTS263.underwaterAdditions;
  return null;
}

// ---- biome loop fade ------------------------------------------------------

// BiomeAmbientSoundsHandler.LoopSoundInstance: 40-tick cross-fade.
export function biomeLoopStep263(fade, dir) {
  let f = Number.isFinite(fade) ? fade | 0 : 0;
  if (f < 0) return { fade: f, volume: 0, stop: true };
  f += dir | 0;
  if (f > 40) f = 40;
  return { fade: f, volume: Math.max(0, Math.min(f / 40, 1)), stop: f < 0 };
}

// ---- entity loops ---------------------------------------------------------

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (delta, a, b) => a + delta * (b - a);
const f32 = Math.fround;

// BeeSoundInstance: pitch = lerp(clamp(speed, minPitch, maxPitch),
// minPitch, maxPitch); volume = lerp(clamp(speed, 0, 0.5), 0, 1.2);
// baby pitch range 1.1..1.5, adult 0.7..1.1. Speed < 0.01 is silent.
export function beeLoopParams263(speed, baby = false) {
  const s = f32(Number.isFinite(speed) ? speed : 0);
  const minPitch = baby ? 1.1 : 0.7;
  const maxPitch = baby ? 1.5 : 1.1;
  if (s >= 0.01) {
    return {
      pitch: f32(lerp(clamp(s, minPitch, maxPitch), minPitch, maxPitch)),
      volume: f32(lerp(clamp(s, 0, 0.5), 0, 1.2)),
      audible: true,
    };
  }
  return { pitch: 0, volume: 0, audible: false };
}

// GuardianAttackSoundInstance: attack time counts 0..80 while a target is
// set (decrements/reset otherwise); scale = attackTime / 80;
// volume = scale^2, pitch = 0.7 + 0.5 * scale, attenuation NONE, hostile.
export const GUARDIAN_ATTACK_DURATION263 = 80;
export function guardianAttackParams263(attackTime, hasTarget, removed = false, duration = GUARDIAN_ATTACK_DURATION263) {
  const dur = Math.max(1, duration | 0);
  const t = clamp(Number.isFinite(attackTime) ? attackTime | 0 : 0, 0, dur);
  if (removed || !hasTarget) return { volume: 0, pitch: 0.7, scale: t / dur, stop: true };
  const scale = t / dur;
  return { volume: f32(scale * scale), pitch: f32(0.7 + 0.5 * scale), scale, stop: false };
}

// ElytraOnPlayerSoundInstance: count time first; alive while time <= 20 or
// fall flying. Volume = clamp(speedSq / 4, 0, 1), silent for the first 20
// ticks, ramps linearly over ticks 20..40. Pitch 1 + max(0, volume - 0.8).
export function elytraLoopParams263(time, speedSq, fallFlying, removed = false) {
  const t = (Number.isFinite(time) ? time | 0 : 0) + 1;
  if (removed || !(t <= 20 || fallFlying)) return { time: t, volume: 0, pitch: 1, stop: true };
  const sq = f32(Number.isFinite(speedSq) ? speedSq : 0);
  let vol = sq >= 1.0e-7 ? clamp(sq / 4, 0, 1) : 0;
  if (t < 20) vol = 0;
  else if (t < 40) vol = vol * ((t - 20) / 20);
  const pitch = vol > 0.8 ? 1 + (vol - 0.8) : 1;
  return { time: t, volume: f32(vol), pitch: f32(pitch), stop: false };
}

// MinecartSoundInstance: pitch ramps +0.0025/tick to 1; volume lerps
// clamp(speed, 0, 0.5) to 0..0.7; silent below 0.01 speed or off-rail.
export function minecartRollParams263(speed, offRail = false, prevPitch = 0) {
  const s = Number.isFinite(speed) ? speed : 0;
  if (s >= 0.01 && !offRail) {
    return {
      pitch: clamp(f32((Number.isFinite(prevPitch) ? prevPitch : 0) + 0.0025), 0, 1),
      volume: f32(lerp(clamp(s, 0, 0.5), 0, 0.7)),
    };
  }
  return { pitch: 0, volume: 0 };
}

// RidingEntitySoundInstance / RidingMinecartSoundInstance.
export function ridingLoopVolume263(speed, underwaterSound, isUnderWater, min = 0, max = 0.75, amp = 1) {
  if (!!underwaterSound !== !!isUnderWater) return min;
  const s = Number.isFinite(speed) ? speed : 0;
  if (s >= 0.01) return amp * lerp(clamp(s, 0, 1), min, max);
  return min;
}

// ---- block/ambient one-shot sounds (animateTick) --------------------------

// Block names that can make a local sound in ClientLevel.doAnimateTick.
export const AMBIENT_BLOCK_NAMES263 = Object.freeze(new Set([
  'fire', 'soul_fire', 'nether_portal', 'campfire', 'soul_campfire',
  'furnace', 'smoker', 'blast_furnace', 'bubble_column', 'water', 'lava',
  'candle', 'white_candle', 'orange_candle', 'magenta_candle', 'light_blue_candle',
  'yellow_candle', 'lime_candle', 'pink_candle', 'gray_candle', 'light_gray_candle',
  'cyan_candle', 'purple_candle', 'blue_candle', 'brown_candle', 'green_candle',
  'red_candle', 'black_candle', 'candle_cake', 'white_candle_cake', 'orange_candle_cake',
  'magenta_candle_cake', 'light_blue_candle_cake', 'yellow_candle_cake', 'lime_candle_cake',
  'pink_candle_cake', 'gray_candle_cake', 'light_gray_candle_cake', 'cyan_candle_cake',
  'purple_candle_cake', 'blue_candle_cake', 'brown_candle_cake', 'green_candle_cake',
  'red_candle_cake', 'black_candle_cake',
]));

export function ambientBlockSounds263(name, props = {}, rng = Math.random, opts = {}) {
  const n = String(name || '').replace(/^minecraft:/, '').toLowerCase();
  const p = props || {};
  const rand = typeof rng === 'function' ? rng : Math.random;
  const out = [];
  const lit = (v) => v !== 'false' && v !== false;
  const push = (event, category, volume, pitch) => out.push({ event, category, volume, pitch });
  if (n === 'fire' || n === 'soul_fire') {
    // BaseFireBlock.animateTick
    if (Math.floor(rand() * 24) === 0) {
      push('block.fire.ambient', 'block', 1.0 + rand(), rand() * 0.7 + 0.3);
    }
  } else if (n === 'nether_portal' || n === 'portal') {
    // NetherPortalBlock.animateTick
    if (Math.floor(rand() * 100) === 0) {
      push('block.portal.ambient', 'block', 0.5, rand() * 0.4 + 0.8);
    }
  } else if (n === 'campfire' || n === 'soul_campfire') {
    // CampfireBlock.animateTick
    if (lit(p.lit) && Math.floor(rand() * 10) === 0) {
      push('block.campfire.crackle', 'block', 0.5 + rand(), rand() * 0.7 + 0.6);
    }
  } else if (n === 'furnace') {
    if (lit(p.lit) && rand() < 0.1) push('block.furnace.fire_crackle', 'block', 1, 1);
  } else if (n === 'smoker') {
    if (lit(p.lit) && rand() < 0.1) push('block.smoker.smoke', 'block', 1, 1);
  } else if (n === 'blast_furnace') {
    if (lit(p.lit) && rand() < 0.1) push('block.blastfurnace.fire_crackle', 'block', 1, 1);
  } else if (n === 'bubble_column') {
    // BubbleColumnBlock.animateTick: 1/200 local ambient.
    if (Math.floor(rand() * 200) === 0) {
      const down = p.drag === 'true' || p.drag === true || p.drag_down === 'true' || p.down === true;
      push(down ? 'block.bubble_column.whirlpool_ambient' : 'block.bubble_column.upwards_ambient',
        'block', 0.2 + rand() * 0.2, 0.9 + rand() * 0.15);
    }
  } else if (n === 'water' || n === 'flowing_water') {
    // WaterFluid.animateTick: only flowing, non-falling fluid: 1/64.
    const lvl = Number(p.level);
    const source = Number.isFinite(lvl) ? lvl === 0 : p.source === true;
    const falling = Number.isFinite(lvl) ? lvl >= 8 : p.falling === true;
    if (!source && !falling && Math.floor(rand() * 64) === 0) {
      push('block.water.ambient', 'ambient', rand() * 0.25 + 0.75, rand() + 0.5);
    }
  } else if (n === 'lava' || n === 'flowing_lava') {
    // LavaFluid.animateTick: only when the block above is air/non-solid.
    if (opts.airAbove !== false) {
      if (Math.floor(rand() * 100) === 0) {
        push('block.lava.pop', 'ambient', 0.2 + rand() * 0.2, 0.9 + rand() * 0.15);
      }
      if (Math.floor(rand() * 200) === 0) {
        push('block.lava.ambient', 'ambient', 0.2 + rand() * 0.2, 0.9 + rand() * 0.15);
      }
    }
  } else if (/(^|_)candle(_cake)?$/.test(n)) {
    // AbstractCandleBlock.addParticlesAndSound: chance < 0.17 of 0.3 smoke pass.
    if (lit(p.lit) && rand() < 0.17) {
      push('block.candle.ambient', 'block', 1.0 + rand(), rand() * 0.7 + 0.3);
    }
  }
  return out;
}

// ---- crossbow (CrossbowItem.java 26.3) ------------------------------------

export const CROSSBOW_DEFAULT_SOUNDS263 = Object.freeze({
  start: 'item.crossbow.loading_start',
  mid: 'item.crossbow.loading_middle',
  end: 'item.crossbow.loading_end',
});
export const CROSSBOW_QUICK_CHARGE_SOUNDS263 = Object.freeze({
  1: Object.freeze({ start: 'item.crossbow.quick_charge_1', mid: null, end: 'item.crossbow.loading_end' }),
  2: Object.freeze({ start: 'item.crossbow.quick_charge_2', mid: null, end: 'item.crossbow.loading_end' }),
  3: Object.freeze({ start: 'item.crossbow.quick_charge_3', mid: null, end: 'item.crossbow.loading_end' }),
});
export const CROSSBOW_START_SOUND_PERCENT263 = 0.2;
export const CROSSBOW_MID_SOUND_PERCENT263 = 0.5;

// CrossbowItem.getChargeDuration: floor(modifyCrossbowChargingTime(1.25F) * 20).
// Quick Charge I/II/III: 1.0/0.75/0.5 s -> 20/15/10 ticks; default 25 ticks.
export function crossbowChargeDuration263(quickChargeLevel = 0) {
  const lv = clamp(Number(quickChargeLevel) | 0, 0, 3);
  return Math.floor(f32(f32(1.25) - f32(0.25) * lv) * 20);
}

export function crossbowChargingSounds263(quickChargeLevel = 0) {
  const lv = clamp(Number(quickChargeLevel) | 0, 0, 3);
  return lv > 0 ? CROSSBOW_QUICK_CHARGE_SOUNDS263[lv] : CROSSBOW_DEFAULT_SOUNDS263;
}

// One CrossbowItem.onUseTick. `state` carries startPlayed/midPlayed/endPlayed
// and charged. Returns the sound events to emit this tick (with vanilla
// volume/pitch/source); the exact ticks are server-side.
export function crossbowChargeTick263(state, ticksHeld, quickChargeLevel = 0, rng = Math.random) {
  const st = state || (state = { startPlayed: false, midPlayed: false, endPlayed: false, charged: false });
  const duration = crossbowChargeDuration263(quickChargeLevel);
  const held = Math.max(0, Number(ticksHeld) || 0);
  const percent = duration > 0 ? f32(f32(held) / f32(duration)) : 0;
  const sounds = crossbowChargingSounds263(quickChargeLevel);
  const events = [];
  if (percent < CROSSBOW_START_SOUND_PERCENT263) {
    st.startPlayed = false;
    st.midPlayed = false;
  }
  if (percent >= CROSSBOW_START_SOUND_PERCENT263 && !st.startPlayed) {
    st.startPlayed = true;
    events.push({ event: sounds.start, volume: 0.5, pitch: 1.0, source: 'players' });
  }
  if (percent >= CROSSBOW_MID_SOUND_PERCENT263 && !st.midPlayed) {
    st.midPlayed = true;
    if (sounds.mid) events.push({ event: sounds.mid, volume: 0.5, pitch: 1.0, source: 'players' });
  }
  if (percent >= 1.0 && !st.charged) {
    st.charged = true;
    if (!st.endPlayed) {
      st.endPlayed = true;
      const rand = typeof rng === 'function' ? rng() : Math.random();
      events.push({ event: sounds.end, volume: 1.0, pitch: 1.0 / (rand * 0.5 + 1.0) + 0.2, source: 'players' });
    }
  }
  return { duration, percent, charged: !!st.charged, events, state: st };
}

// CrossbowItem.getShotPitch: first projectile pitch 1.0; later ones use the
// high/low random pitch rule.
export function crossbowShotPitch263(index = 0, rng = Math.random) {
  if ((index | 0) === 0) return 1.0;
  const high = ((index | 0) & 1) === 1;
  const rangeDecider = high ? 0.63 : 0.43;
  return 1.0 / ((typeof rng === 'function' ? rng() : Math.random()) * 0.5 + 1.8) + rangeDecider;
}
