// effects263-data.js — real 26.3 mob effect registry entries and the engine's
// 1.8 potion-id -> 26.3 mob effect mapping.
//
// Source: 26.3 client.jar net/minecraft/world/effect/MobEffects.class (40
// entries in registry order with their colour). The game engine keeps status
// effects keyed by 1.8 potion ids (1..30) plus the four 26.3 trial-chamber
// effects at 31..34 (infested, oozing, weaving, wind_charged); the metadata
// layer translates those ids to real 26.3 holder ids and colours.

export const MOB_EFFECTS263 = Object.freeze([
  { id: 0, name: 'minecraft:speed', color: 3402751 },
  { id: 1, name: 'minecraft:slowness', color: 9154528 },
  { id: 2, name: 'minecraft:haste', color: 14270531 },
  { id: 3, name: 'minecraft:mining_fatigue', color: 4866583 },
  { id: 4, name: 'minecraft:strength', color: 16762624 },
  { id: 5, name: 'minecraft:instant_health', color: 16262179 },
  { id: 6, name: 'minecraft:instant_damage', color: 11101546 },
  { id: 7, name: 'minecraft:jump_boost', color: 16646020 },
  { id: 8, name: 'minecraft:nausea', color: 5578058 },
  { id: 9, name: 'minecraft:regeneration', color: 13458603 },
  { id: 10, name: 'minecraft:resistance', color: 9520880 },
  { id: 11, name: 'minecraft:fire_resistance', color: 16750848 },
  { id: 12, name: 'minecraft:water_breathing', color: 10017472 },
  { id: 13, name: 'minecraft:invisibility', color: 16185078 },
  { id: 14, name: 'minecraft:blindness', color: 2039587 },
  { id: 15, name: 'minecraft:night_vision', color: 12779366 },
  { id: 16, name: 'minecraft:hunger', color: 5797459 },
  { id: 17, name: 'minecraft:weakness', color: 4738376 },
  { id: 18, name: 'minecraft:poison', color: 8889187 },
  { id: 19, name: 'minecraft:wither', color: 7561558 },
  { id: 20, name: 'minecraft:health_boost', color: 16284963 },
  { id: 21, name: 'minecraft:absorption', color: 2445989 },
  { id: 22, name: 'minecraft:saturation', color: 16262179 },
  { id: 23, name: 'minecraft:glowing', color: 9740385 },
  { id: 24, name: 'minecraft:levitation', color: 13565951 },
  { id: 25, name: 'minecraft:luck', color: 5882118 },
  { id: 26, name: 'minecraft:unluck', color: 12624973 },
  { id: 27, name: 'minecraft:slow_falling', color: 15978425 },
  { id: 28, name: 'minecraft:conduit_power', color: 1950417 },
  { id: 29, name: 'minecraft:dolphins_grace', color: 8954814 },
  { id: 30, name: 'minecraft:bad_omen', color: 745784 },
  { id: 31, name: 'minecraft:hero_of_the_village', color: 4521796 },
  { id: 32, name: 'minecraft:darkness', color: 2696993 },
  { id: 33, name: 'minecraft:trial_omen', color: 1484454 },
  { id: 34, name: 'minecraft:raid_omen', color: 14565464 },
  { id: 35, name: 'minecraft:wind_charged', color: 12438015 },
  { id: 36, name: 'minecraft:weaving', color: 7891290 },
  { id: 37, name: 'minecraft:oozing', color: 10092451 },
  { id: 38, name: 'minecraft:infested', color: 9214860 },
  { id: 39, name: 'minecraft:breath_of_the_nautilus', color: 65518 },
]);

export const MOB_EFFECT_BY_ID263 = Object.freeze(Object.fromEntries(MOB_EFFECTS263.map((e) => [e.id, e])));
export const MOB_EFFECT_BY_NAME263 = Object.freeze(Object.fromEntries(MOB_EFFECTS263.map((e) => [e.name.slice(10), e])));

// Engine status-effect id -> 26.3 mob effect entry.
// 26.3 registry ids 0..29 line up with the 1.8 potion ids 1..30; the engine
// stores the four new trial-chamber effects at 31..34.
export const ENGINE_EFFECT_TO_263 = Object.freeze({
  1: MOB_EFFECT_BY_ID263[0], 2: MOB_EFFECT_BY_ID263[1], 3: MOB_EFFECT_BY_ID263[2],
  4: MOB_EFFECT_BY_ID263[3], 5: MOB_EFFECT_BY_ID263[4], 6: MOB_EFFECT_BY_ID263[5],
  7: MOB_EFFECT_BY_ID263[6], 8: MOB_EFFECT_BY_ID263[7], 9: MOB_EFFECT_BY_ID263[8],
  10: MOB_EFFECT_BY_ID263[9], 11: MOB_EFFECT_BY_ID263[10], 12: MOB_EFFECT_BY_ID263[11],
  13: MOB_EFFECT_BY_ID263[12], 14: MOB_EFFECT_BY_ID263[13], 15: MOB_EFFECT_BY_ID263[14],
  16: MOB_EFFECT_BY_ID263[15], 17: MOB_EFFECT_BY_ID263[16], 18: MOB_EFFECT_BY_ID263[17],
  19: MOB_EFFECT_BY_ID263[18], 20: MOB_EFFECT_BY_ID263[19], 21: MOB_EFFECT_BY_ID263[20],
  22: MOB_EFFECT_BY_ID263[21], 23: MOB_EFFECT_BY_ID263[22], 24: MOB_EFFECT_BY_ID263[23],
  25: MOB_EFFECT_BY_ID263[24], 26: MOB_EFFECT_BY_ID263[25], 27: MOB_EFFECT_BY_ID263[26],
  28: MOB_EFFECT_BY_ID263[27], 29: MOB_EFFECT_BY_ID263[28], 30: MOB_EFFECT_BY_ID263[29],
  31: MOB_EFFECT_BY_ID263[38], // infested
  32: MOB_EFFECT_BY_ID263[37], // oozing
  33: MOB_EFFECT_BY_ID263[36], // weaving
  34: MOB_EFFECT_BY_ID263[35], // wind_charged
});

export function effectEntry263(idOrName) {
  if (typeof idOrName === 'number') {
    return ENGINE_EFFECT_TO_263[idOrName | 0] || MOB_EFFECT_BY_ID263[idOrName | 0] || null;
  }
  if (typeof idOrName === 'string') {
    let s = idOrName.trim().toLowerCase();
    if (s.startsWith('minecraft:')) s = s.slice(10);
    return MOB_EFFECT_BY_NAME263[s] || null;
  }
  return null;
}

export function effectColor263(idOrName) {
  const e = effectEntry263(idOrName);
  return e ? e.color : 0;
}

/** MobEffectInstance.getParticleOptions(): entity_effect colour particle. */
export function effectParticle263(idOrName) {
  const e = effectEntry263(idOrName);
  if (!e) return null;
  return { id: 28, name: 'minecraft:entity_effect', color: e.color >>> 0 };
}

/**
 * LivingEntity DATA_EFFECT_PARTICLES list for an engine effect map
 * (Map<id,{duration,amplifier,particles?,ambient?}> or plain object).
 * Visible effects each contribute a real 26.3 entity_effect particle option.
 */
export function effectParticlesFor263(effects) {
  const out = [];
  if (!effects) return out;
  const entries = typeof effects.entries === 'function' ? [...effects.entries()] : Object.entries(effects);
  for (const [id, e] of entries) {
    if (!e) continue;
    if (e.particles === false || e.visible === false || e.showParticles === false) continue;
    const p = effectParticle263(Number(id));
    if (p) out.push(p);
  }
  return out;
}

export function effectAmbienceFor263(effects) {
  if (!effects) return false;
  const entries = typeof effects.values === 'function' ? [...effects.values()] : Object.values(effects);
  return entries.some((e) => !!(e && e.ambient));
}
