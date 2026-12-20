// vanilla26/damage263.js — real 26.3 damage rules from data/minecraft/damage_type
// and data/minecraft/tags/damage_type.
//
// Pure module (no server state): the integrated server's damage() path, mob
// helpers and tests call it with the engine's existing internal cause strings
// ("mob", "arrow", "explode", ...). Each cause maps to a real 26.3 damage type
// name; the rule flags then read the extracted damage type tags:
//
//   bypasses_armor / bypasses_enchantments / bypasses_effects /
//   bypasses_resistance / bypasses_invulnerability / bypasses_shield /
//   bypasses_cooldown / bypasses_wolf_armor / no_knockback /
//   is_fire / is_projectile / is_explosion / is_freezing / is_lightning /
//   is_fall / is_drowning / is_player_attack / always_most_significant_fall /
//   damages_helmet / witch_resistant_to / wither_immune_to / panic_causes /
//   mace_smash / no_impact / no_anger / no_wolf_retaliation
//
// The damage type JSON supplies exhaustion, message_id, scaling,
// death_message_type and effects (hurt, burning, drowning, freezing, poking,
// thorns) which picks the hurt sound key.
import { tag263, hasTag263, damageType263, damageOrder263, bare263Tag } from './tags263.js';

/** Internal engine cause string -> real 26.3 damage type name. */
export const DAMAGE_CAUSE_TYPES263 = Object.freeze({
  // player / mob attacks
  mob: 'mob_attack',
  player_attack: 'player_attack',
  mob_attack_no_aggro: 'mob_attack_no_aggro',
  // projectiles
  arrow: 'arrow',
  mob_projectile: 'mob_projectile',
  trident: 'trident',
  thrown: 'thrown',
  fireball: 'fireball',
  unattributed_fireball: 'unattributed_fireball',
  wither_skull: 'wither_skull',
  wind_charge: 'wind_charge',
  spit: 'spit',
  fireworks: 'fireworks',
  // explosions
  explode: 'explosion',
  explosion: 'explosion',
  player_explode: 'player_explosion',
  player_explosion: 'player_explosion',
  bad_respawn_point: 'bad_respawn_point',
  // fire and heat
  fire: 'on_fire',
  burn: 'on_fire',
  on_fire: 'on_fire',
  inFire: 'in_fire',
  in_fire: 'in_fire',
  campfire: 'campfire',
  lava: 'lava',
  magma: 'hot_floor',
  hot_floor: 'hot_floor',
  sulfur_cube_hot: 'sulfur_cube_hot',
  // environment
  fall: 'fall',
  ender_pearl: 'ender_pearl',
  stalagmite: 'stalagmite',
  drown: 'drown',
  starve: 'starve',
  cactus: 'cactus',
  sweet_berry_bush: 'sweet_berry_bush',
  sting: 'sting',
  anvil: 'falling_anvil',
  falling_anvil: 'falling_anvil',
  falling_block: 'falling_block',
  falling_stalactite: 'falling_stalactite',
  freeze: 'freeze',
  lightning: 'lightning_bolt',
  lightning_bolt: 'lightning_bolt',
  void: 'out_of_world',
  out_of_world: 'out_of_world',
  border: 'outside_border',
  outside_border: 'outside_border',
  suffocate: 'in_wall',
  in_wall: 'in_wall',
  cramming: 'cramming',
  fly_into_wall: 'fly_into_wall',
  dry_out: 'dry_out',
  generic: 'generic',
  generic_kill: 'generic_kill',
  // magic
  magic: 'magic',
  poison: 'magic',
  indirect_magic: 'indirect_magic',
  dragon_breath: 'dragon_breath',
  sonic_boom: 'sonic_boom',
  thorns: 'thorns',
  spear: 'spear',
  mace_smash: 'mace_smash',
  wither: 'wither',
});

/** Sound key per 26.3 damage type `effects` value. */
export const DAMAGE_SOUND_KEYS263 = Object.freeze(['hurt', 'burning', 'drowning', 'freezing', 'poking', 'thorns']);

/**
 * Resolve an internal cause string or a real 26.3 damage type name to the real
 * 26.3 damage type name. Unknown causes fall back to "generic".
 */
export function damageTypeForCause263(cause) {
  if (typeof cause === 'string') {
    if (Object.prototype.hasOwnProperty.call(DAMAGE_CAUSE_TYPES263, cause)) return DAMAGE_CAUSE_TYPES263[cause];
    const b = bare263Tag(cause);
    if (damageType263(b)) return b;
    if (Object.prototype.hasOwnProperty.call(DAMAGE_CAUSE_TYPES263, b)) return DAMAGE_CAUSE_TYPES263[b];
  }
  return 'generic';
}

const RULES_CACHE = new Map();

/**
 * Full 26.3 rule set for an internal cause or damage type name.
 * Every flag is derived from the type's tags; exhaustion/messageId/scaling/
 * effects come from the damage type registry entry.
 */
export function damageRules263(cause) {
  const type = damageTypeForCause263(cause);
  const hit = RULES_CACHE.get(type);
  if (hit) return hit;
  const d = damageType263(type) || damageType263('generic');
  const has = (tag) => hasTag263('damage_type', tag, type);
  const rules = Object.freeze({
    type,
    exhaustion: d.exhaustion,
    messageId: d.messageId,
    scaling: d.scaling,
    deathMessageType: d.deathMessageType,
    effects: d.effects,
    hurtEffects: d.effects,
    armorApplies: !has('bypasses_armor'),
    enchantmentsApply: !has('bypasses_enchantments'),
    resistanceApplies: !has('bypasses_resistance'),
    effectsApply: !has('bypasses_effects'),
    invulnerabilityApplies: !has('bypasses_invulnerability'),
    shieldBlocks: !has('bypasses_shield'),
    cooldownApplies: !has('bypasses_cooldown'),
    knockback: !has('no_knockback'),
    bypassesWolfArmor: has('bypasses_wolf_armor'),
    fire: has('is_fire'),
    projectile: has('is_projectile'),
    explosion: has('is_explosion'),
    freezing: has('is_freezing'),
    lightning: has('is_lightning'),
    fall: has('is_fall'),
    drowning: has('is_drowning'),
    playerAttack: has('is_player_attack'),
    mostSignificantFall: has('always_most_significant_fall'),
    damagesHelmet: has('damages_helmet'),
    witchResistant: has('witch_resistant_to'),
    witherImmune: has('wither_immune_to'),
    panic: has('panic_causes'),
    maceSmash: has('mace_smash'),
    noImpact: has('no_impact'),
    noAnger: has('no_anger'),
    noWolfRetaliation: has('no_wolf_retaliation'),
  });
  RULES_CACHE.set(type, rules);
  return rules;
}

/** True when the resolved type is in `tag` (damage_type family). */
export function damageHasTag263(typeNameOrCause, tag) {
  return hasTag263('damage_type', tag, damageTypeForCause263(typeNameOrCause));
}

/** Resolved member list of a damage type tag (bypasses_armor, is_fire, ...). */
export function damageTagTypes263(tag) {
  return tag263('damage_type', tag).slice();
}

/** Exhaustion added to the attacker/victim by the 26.3 damage type entry. */
export function damageExhaustion263(cause) {
  return damageRules263(cause).exhaustion;
}

/** 26.3 death-message id ("mob", "arrow", "inFire", ...). */
export function damageMessageId263(cause) {
  return damageRules263(cause).messageId;
}

/** Hurt sound key from the damage type effects field. */
export function damageSoundKey263(cause) {
  const e = damageRules263(cause).effects;
  return DAMAGE_SOUND_KEYS263.includes(e) ? e : 'hurt';
}

/** Real 26.3 damage type names (sorted, 51 entries). */
export function damageTypeNames263() {
  return damageOrder263().slice();
}

export default {
  DAMAGE_CAUSE_TYPES263, DAMAGE_SOUND_KEYS263,
  damageTypeForCause263, damageRules263, damageHasTag263, damageTagTypes263,
  damageExhaustion263, damageMessageId263, damageSoundKey263, damageTypeNames263,
};
