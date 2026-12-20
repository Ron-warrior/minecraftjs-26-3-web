// 26.3 damage type tags: rules, effect keys and rule flags for the server
// damage() path. Reads the real extracted damage type registry and tags.
//
// Run: node tests/test-damage-tags263.mjs
import {
  DAMAGE_CAUSE_TYPES263, DAMAGE_SOUND_KEYS263,
  damageTypeForCause263, damageRules263, damageHasTag263, damageTagTypes263,
  damageExhaustion263, damageMessageId263, damageSoundKey263, damageTypeNames263,
} from '../app/js/local/vanilla26/damage263.js';
import { damageType263, tag263, hasTag263, damageOrder263, tagsOf263, listTags263 } from '../app/js/local/vanilla26/tags263.js';

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- registry and cause map ------------------------------------------------
const TYPES = damageOrder263();
ok('51 real 26.3 damage types', TYPES.length === 51 && damageTypeNames263().length === 51, String(TYPES.length));
ok('every mapped internal cause resolves to a real 26.3 damage type', Object.keys(DAMAGE_CAUSE_TYPES263).every((c) => TYPES.includes(damageTypeForCause263(c))));
ok('every value in DAMAGE_CAUSE_TYPES263 is a real damage type', Object.values(DAMAGE_CAUSE_TYPES263).every((t) => TYPES.includes(t)));
const unmapped = Object.values(DAMAGE_CAUSE_TYPES263).filter((t) => !damageType263(t));
ok('no cause maps to a missing type', unmapped.length === 0, unmapped.join(','));
ok('all 51 real damage type names resolve through damageTypeForCause263 (bare + namespaced)', TYPES.every((t) => damageTypeForCause263(t) === t && damageTypeForCause263('minecraft:' + t) === t));
ok('unknown cause falls back to generic', damageTypeForCause263('not_a_real_cause') === 'generic' && damageTypeForCause263(undefined) === 'generic');
ok('all 51 types have a rules row with the type name', TYPES.every((t) => damageRules263(t).type === t && typeof damageRules263(t).armorApplies === 'boolean'));
ok('rules rows are cached and identical for the same type', damageRules263('mob_attack') === damageRules263('mob') && damageRules263('inFire') === damageRules263('in_fire'));

// ---- key internal cause mappings ------------------------------------------
for (const [cause, type] of [
  ['mob', 'mob_attack'], ['arrow', 'arrow'], ['explode', 'explosion'], ['player_explode', 'player_explosion'],
  ['fire', 'on_fire'], ['inFire', 'in_fire'], ['lava', 'lava'], ['magma', 'hot_floor'], ['fall', 'fall'],
  ['drown', 'drown'], ['starve', 'starve'], ['cactus', 'cactus'], ['magic', 'magic'], ['indirect_magic', 'indirect_magic'],
  ['anvil', 'falling_anvil'], ['freeze', 'freeze'], ['lightning', 'lightning_bolt'], ['void', 'out_of_world'],
  ['border', 'outside_border'], ['suffocate', 'in_wall'], ['poison', 'magic'], ['wither', 'wither'],
  ['dragon_breath', 'dragon_breath'], ['sonic_boom', 'sonic_boom'], ['thorns', 'thorns'], ['spear', 'spear'],
  ['mace_smash', 'mace_smash'], ['spit', 'spit'], ['sting', 'sting'], ['sweet_berry_bush', 'sweet_berry_bush'],
  ['mob_projectile', 'mob_projectile'], ['trident', 'trident'], ['thrown', 'thrown'], ['wind_charge', 'wind_charge'],
]) ok(`cause ${cause} -> ${type}`, damageTypeForCause263(cause) === type, damageTypeForCause263(cause));

// ---- mob_attack: the default melee hit ------------------------------------
{
  const r = damageRules263('mob');
  ok('mob_attack: armor + shield + resistance + effects + cooldown apply', r.armorApplies && r.shieldBlocks && r.resistanceApplies && r.effectsApply && r.cooldownApplies);
  ok('mob_attack: knockback true, not projectile/fire/explosion/fall', r.knockback && !r.projectile && !r.fire && !r.explosion && !r.fall);
  ok('mob_attack: exhaustion 0.1, messageId mob, sound key hurt', r.exhaustion === 0.1 && r.messageId === 'mob' && damageSoundKey263('mob') === 'hurt');
  ok('mob_attack: not player attack, not witch resistant, panic true (mob_attack is a panic cause)', !r.playerAttack && !r.witchResistant && r.panic === true);
}

// ---- arrow -----------------------------------------------------------------
{
  const r = damageRules263('arrow');
  ok('arrow: projectile true (is_projectile), armor applies', r.projectile && r.armorApplies);
  ok('arrow: shield blocks, enchantments apply, knockback true', r.shieldBlocks && r.enchantmentsApply && r.knockback);
  ok('arrow: exhaustion 0.1, not fire/explosion', r.exhaustion === 0.1 && !r.fire && !r.explosion);
  ok('arrow is in panic_causes', r.panic === true);
}

// ---- explosions ------------------------------------------------------------
{
  const r = damageRules263('explode');
  ok('explosion: explosion true + scaling always + messageId explosion', r.explosion && r.scaling === 'always' && r.messageId === 'explosion');
  ok('explosion: armor applies, knockback false (no_knockback), shield blocks', r.armorApplies && r.knockback === false && r.shieldBlocks === true);
  const pe = damageRules263('player_explode');
  ok('player_explosion: scaling always, explosion true, messageId explosion.player', pe.scaling === 'always' && pe.explosion && pe.messageId === 'explosion.player');
  ok('explosion is not fire; fireworks is neither explosion-panic? fireworks panic true', !r.fire && damageRules263('fireworks').panic === true);
}

// ---- fire and heat ---------------------------------------------------------
{
  const r = damageRules263('inFire');
  ok('in_fire: fire true, effects burning, exhaustion 0.1', r.fire && r.effects === 'burning' && r.exhaustion === 0.1);
  ok('in_fire: armor applies (in_fire is not in bypasses_armor), shield false, knockback false', r.armorApplies && !r.shieldBlocks && !r.knockback);
  ok('in_fire: sound key burning, messageId inFire', damageSoundKey263('inFire') === 'burning' && r.messageId === 'inFire');
  const of = damageRules263('fire');
  ok('on_fire: fire true, armor false, exhaustion 0', of.fire && !of.armorApplies && of.exhaustion === 0 && of.type === 'on_fire');
  ok('on_fire: messageId onFire', of.messageId === 'onFire');
  const lava = damageRules263('lava');
  ok('lava: fire true, armor applies, shield false, knockback false, exhaustion 0.1', lava.fire && lava.armorApplies && !lava.shieldBlocks && !lava.knockback && lava.exhaustion === 0.1);
  const magma = damageRules263('magma');
  ok('magma -> hot_floor: fire true, messageId hotFloor, exhaustion 0.1', magma.type === 'hot_floor' && magma.fire && magma.messageId === 'hotFloor' && magma.exhaustion === 0.1);
  ok('campfire: fire true, exhaustion 0.1', damageRules263('campfire').fire && damageRules263('campfire').exhaustion === 0.1);
  ok('sulfur_cube_hot: 26.3 heat type, fire true, no_wolf_retaliation', damageRules263('sulfur_cube_hot').fire && damageRules263('sulfur_cube_hot').noWolfRetaliation === true);
  ok('fireball: fire true + projectile true (is_fire + is_projectile)', damageRules263('fireball').fire && damageRules263('fireball').projectile);
}

// ---- freezing, drowning, starving, void ------------------------------------
{
  const fr = damageRules263('freeze');
  ok('freeze: effects freezing, freezing true, armor false, knockback false', fr.effects === 'freezing' && fr.freezing && !fr.armorApplies && !fr.knockback);
  ok('freeze: sound key freezing, exhaustion 0, messageId freeze', damageSoundKey263('freeze') === 'freezing' && fr.exhaustion === 0 && fr.messageId === 'freeze');
  const dr = damageRules263('drown');
  ok('drown: drowning true, witherImmune true, armor false', dr.drowning && dr.witherImmune && !dr.armorApplies);
  ok('drown: sound key drowning, effects drowning, noImpact true', damageSoundKey263('drown') === 'drowning' && dr.effects === 'drowning' && dr.noImpact === true);
  ok('drown: panic false (not in panic_causes), exhaustion 0', dr.panic === false && dr.exhaustion === 0);
  const st = damageRules263('starve');
  ok('starve: effectsApply false (bypasses_effects), armor false', st.effectsApply === false && st.armorApplies === false);
  ok('starve: resistance applies, shield false, exhaustion 0', st.resistanceApplies === true && st.shieldBlocks === false && st.exhaustion === 0);
  const vd = damageRules263('void');
  ok('out_of_world: invulnerability false, resistance false, armor false', vd.type === 'out_of_world' && !vd.invulnerabilityApplies && !vd.resistanceApplies && !vd.armorApplies);
  ok('out_of_world: mostSignificantFall true, exhaustion 0, messageId outOfWorld', vd.mostSignificantFall && vd.exhaustion === 0 && vd.messageId === 'outOfWorld');
  const br = damageRules263('border');
  ok('outside_border: armor false, messageId outsideBorder', br.type === 'outside_border' && !br.armorApplies && br.messageId === 'outsideBorder');
  const sf = damageRules263('suffocate');
  ok('suffocate -> in_wall: armor false, exhaustion 0', sf.type === 'in_wall' && !sf.armorApplies && sf.exhaustion === 0);
}

// ---- fall and contact damage -----------------------------------------------
{
  const f = damageRules263('fall');
  ok('fall: armor false; shield false because bypasses_armor is inside bypasses_shield', !f.armorApplies && !f.shieldBlocks && hasTag263('damage_type', 'bypasses_shield', 'fall'));
  ok('fall: knockback false, exhaustion 0, fall true, messageId fall', !f.knockback && f.exhaustion === 0 && f.fall && f.messageId === 'fall');
  ok('fall: mostSignificantFall false (only out_of_world has that tag)', f.mostSignificantFall === false);
  ok('ender_pearl: fall true, armor false, fall_variants message', damageRules263('ender_pearl').fall && !damageRules263('ender_pearl').armorApplies && damageRules263('ender_pearl').deathMessageType === 'fall_variants');
  const c = damageRules263('cactus');
  ok('cactus: armor applies (not bypasses_armor), shield blocks false, panic true, exhaustion 0.1', c.armorApplies && c.shieldBlocks === false && c.panic && c.exhaustion === 0.1);
  const sb = damageRules263('sweet_berry_bush');
  ok('sweet_berry_bush: in bypasses_shield, effects poking, sound key poking', sb.shieldBlocks === false && sb.effects === 'poking' && damageSoundKey263('sweet_berry_bush') === 'poking');
  ok('sweet_berry_bush: armor applies, exhaustion 0.1', sb.armorApplies && sb.exhaustion === 0.1);
  ok('sting: 26.3 type, panic true, exhaustion 0.1', damageRules263('sting').panic && damageRules263('sting').exhaustion === 0.1 && damageRules263('sting').messageId === 'sting');
  ok('spit: 26.3 type, 0.1 exhaustion, messageId mob', damageTypeForCause263('spit') === 'spit' && damageRules263('spit').exhaustion === 0.1 && damageRules263('spit').messageId === 'mob');
  ok('falling_anvil: damagesHelmet true, shield blocks false', damageRules263('anvil').damagesHelmet && damageRules263('anvil').shieldBlocks === false);
  ok('cramming/fly_into_wall: armor false, exhaustion 0', !damageRules263('cramming').armorApplies && !damageRules263('fly_into_wall').armorApplies && damageRules263('cramming').exhaustion === 0 && damageRules263('fly_into_wall').exhaustion === 0);
  ok('dry_out: 0.1 exhaustion, shield blocks false, in bypasses_wolf_armor', damageRules263('dry_out').exhaustion === 0.1 && damageRules263('dry_out').shieldBlocks === false && damageRules263('dry_out').bypassesWolfArmor === true);
  ok('stalagmite: fall tag true, exhaustion 0', damageRules263('stalagmite').fall && damageRules263('stalagmite').exhaustion === 0);
}

// ---- magic and thorns ------------------------------------------------------
{
  const m = damageRules263('magic');
  ok('magic: witchResistant true, armor false, exhaustion 0', m.witchResistant && !m.armorApplies && m.exhaustion === 0);
  ok('indirect_magic: witchResistant true, armor false', damageRules263('indirect_magic').witchResistant && !damageRules263('indirect_magic').armorApplies);
  const t = damageRules263('thorns');
  ok('thorns: witchResistant true, effects thorns, exhaustion 0.1', t.witchResistant && t.effects === 'thorns' && t.exhaustion === 0.1);
  ok('thorns: sound key thorns, armor applies (not in bypasses_armor)', damageSoundKey263('thorns') === 'thorns' && t.armorApplies === true);
  const sb = damageRules263('sonic_boom');
  ok('sonic_boom: enchantmentsApply false (bypasses_enchantments), scaling always', sb.enchantmentsApply === false && sb.scaling === 'always');
  ok('sonic_boom: armor false, witchResistant true, resistance applies, exhaustion 0', !sb.armorApplies && sb.witchResistant && sb.resistanceApplies && sb.exhaustion === 0);
  ok('sonic_boom: messageId sonic_boom, effects hurt', sb.messageId === 'sonic_boom' && sb.effects === 'hurt');
  ok('wither: armor false, not witch resistant, exhaustion 0, messageId wither', !damageRules263('wither').armorApplies && !damageRules263('wither').witchResistant && damageRules263('wither').exhaustion === 0 && damageRules263('wither').messageId === 'wither');
  ok('dragon_breath: armor false, panic true, exhaustion 0', !damageRules263('dragon_breath').armorApplies && damageRules263('dragon_breath').panic && damageRules263('dragon_breath').exhaustion === 0);
  ok('64-bit? no: poison maps to magic with exhaustion 0', damageRules263('poison').type === 'magic' && damageRules263('poison').exhaustion === 0);
}

// ---- lightning, player attacks, new 26.3 types ------------------------------
{
  const l = damageRules263('lightning');
  ok('lightning_bolt: lightning true, armor applies, knockback false, panic true', l.lightning && l.armorApplies && !l.knockback && l.panic);
  ok('lightning_bolt: messageId lightningBolt, exhaustion 0.1', l.messageId === 'lightningBolt' && l.exhaustion === 0.1);
  const ms = damageRules263('mace_smash');
  ok('mace_smash: playerAttack true (is_player_attack), maceSmash true, messageId mace_smash', ms.playerAttack && ms.maceSmash && ms.messageId === 'mace_smash');
  ok('mace_smash: armor applies, exhaustion 0.1, scaling when_caused_by_living_non_player', ms.armorApplies && ms.exhaustion === 0.1 && ms.scaling === 'when_caused_by_living_non_player');
  const sp = damageRules263('spear');
  ok('spear: playerAttack true, exhaustion 0.1, armor applies, messageId spear', sp.playerAttack && sp.exhaustion === 0.1 && sp.armorApplies && sp.messageId === 'spear');
  const pa = damageRules263('player_attack');
  ok('player_attack: playerAttack true, exhaustion 0.1, messageId player', pa.playerAttack && pa.exhaustion === 0.1 && pa.messageId === 'player');
  ok('wind_charge: projectile true, 0.1 exhaustion, panic true', damageRules263('wind_charge').projectile && damageRules263('wind_charge').exhaustion === 0.1 && damageRules263('wind_charge').panic);
  ok('trident: projectile true, 0.1 exhaustion', damageRules263('trident').projectile && damageRules263('trident').exhaustion === 0.1);
  ok('wither_skull: projectile true, armor applies, 0.1 exhaustion', damageRules263('wither_skull').projectile && damageRules263('wither_skull').armorApplies && damageRules263('wither_skull').exhaustion === 0.1);
  ok('thrown: projectile true, 0.1 exhaustion', damageRules263('thrown').projectile && damageRules263('thrown').exhaustion === 0.1);
  ok('mob_projectile: projectile true, 0.1 exhaustion, messageId mob', damageRules263('mob_projectile').projectile && damageRules263('mob_projectile').exhaustion === 0.1 && damageRules263('mob_projectile').messageId === 'mob');
  ok('bad_respawn_point: scaling always, explosion true, intentional_game_design death message', damageRules263('bad_respawn_point').scaling === 'always' && damageRules263('bad_respawn_point').explosion && damageRules263('bad_respawn_point').deathMessageType === 'intentional_game_design');
  ok('unattributed_fireball: fire + projectile, messageId onFire, armor false? (not in bypasses_armor)', damageRules263('unattributed_fireball').fire && damageRules263('unattributed_fireball').projectile && damageRules263('unattributed_fireball').messageId === 'onFire' && damageRules263('unattributed_fireball').armorApplies);
  ok('generic_kill: invulnerability false, resistance false, armor false', !damageRules263('generic_kill').invulnerabilityApplies && !damageRules263('generic_kill').resistanceApplies && !damageRules263('generic_kill').armorApplies);
  ok('mob_attack_no_aggro: noAnger true, 0.1 exhaustion, knockback true', damageRules263('mob_attack_no_aggro').noAnger && damageRules263('mob_attack_no_aggro').exhaustion === 0.1 && damageRules263('mob_attack_no_aggro').knockback);
  ok('campfire: in burn_from_stepping? (tag data kept in tags263)', tag263('damage_type', 'burn_from_stepping').includes('campfire'));
}

// ---- helper functions ------------------------------------------------------
{
  ok('damageTagTypes263(is_fire) = 8 types', damageTagTypes263('is_fire').length === 8, String(damageTagTypes263('is_fire').length));
  ok('damageTagTypes263(is_fire) includes in_fire, campfire, on_fire, lava, hot_floor, sulfur_cube_hot, unattributed_fireball, fireball', eq([...damageTagTypes263('is_fire')].sort(), ['campfire', 'fireball', 'hot_floor', 'in_fire', 'lava', 'on_fire', 'sulfur_cube_hot', 'unattributed_fireball']));
  ok('damageTagTypes263 returns a copy (mutating it does not corrupt the tag)', (() => { const a = damageTagTypes263('is_fire'); a.length = 0; return damageTagTypes263('is_fire').length === 8; })());
  ok('damageTagTypes263(no_knockback) = 30 types', damageTagTypes263('no_knockback').length === 30);
  ok('damageTagTypes263(bypasses_armor) = 19 types', damageTagTypes263('bypasses_armor').length === 19);
  ok('damageTagTypes263(bypasses_shield) = 30 types', damageTagTypes263('bypasses_shield').length === 30);
  ok('damageTagTypes263(panic_causes) = 29 types incl. arrow, mob_attack, cactus, freeze', damageTagTypes263('panic_causes').length === 29 && ['arrow', 'mob_attack', 'cactus', 'freeze', 'in_fire', 'mob_projectile', 'sonic_boom'].every((t) => damageTagTypes263('panic_causes').includes(t)));
  ok('damageTagTypes263(panic_causes) includes player_attack, spear, mace_smash; excludes fall, drown, mob_attack_no_aggro', ['player_attack', 'spear', 'mace_smash'].every((t) => damageTagTypes263('panic_causes').includes(t)) && !damageTagTypes263('panic_causes').includes('fall') && !damageTagTypes263('panic_causes').includes('drown') && !damageTagTypes263('panic_causes').includes('mob_attack_no_aggro'));
  ok('damageHasTag263 accepts internal causes (magma -> hot_floor is fire; void bypasses armor)', damageHasTag263('magma', 'is_fire') && damageHasTag263('void', 'bypasses_armor') && !damageHasTag263('mob', 'bypasses_armor'));
  ok('damageHasTag263(bypasses_cooldown) is false for every real type (empty 26.3 tag)', TYPES.every((t) => damageHasTag263(t, 'bypasses_cooldown') === false));
  ok('damageExhaustion263: arrow 0.1, fall 0, on_fire 0, in_fire 0.1, drown 0, starve 0, anvil 0.1', damageExhaustion263('arrow') === 0.1 && damageExhaustion263('fall') === 0 && damageExhaustion263('fire') === 0 && damageExhaustion263('inFire') === 0.1 && damageExhaustion263('drown') === 0 && damageExhaustion263('starve') === 0 && damageExhaustion263('anvil') === 0.1);
  ok('damageMessageId263: mob -> mob, arrow -> arrow, inFire -> inFire, lightning -> lightningBolt, border -> outsideBorder', damageMessageId263('mob') === 'mob' && damageMessageId263('arrow') === 'arrow' && damageMessageId263('inFire') === 'inFire' && damageMessageId263('lightning') === 'lightningBolt' && damageMessageId263('border') === 'outsideBorder');
  ok('damageSoundKey263 covers all 6 effects keys', new Set(TYPES.map((t) => damageSoundKey263(t))).size === 6 && DAMAGE_SOUND_KEYS263.every((k) => new Set(TYPES.map((t) => damageSoundKey263(t))).has(k)));
  ok('damageSoundKey263: mob hurt, inFire burning, drown drowning, freeze freezing, sweet_berry_bush poking, thorns thorns', damageSoundKey263('mob') === 'hurt' && damageSoundKey263('inFire') === 'burning' && damageSoundKey263('drown') === 'drowning' && damageSoundKey263('freeze') === 'freezing' && damageSoundKey263('sweet_berry_bush') === 'poking' && damageSoundKey263('thorns') === 'thorns');
}

// ---- reverse consistency: flag === tag lookup for sample types -------------
const FLAG_TAGS = {
  armorApplies: ['bypasses_armor', false], enchantmentsApply: ['bypasses_enchantments', false],
  resistanceApplies: ['bypasses_resistance', false], effectsApply: ['bypasses_effects', false],
  invulnerabilityApplies: ['bypasses_invulnerability', false], shieldBlocks: ['bypasses_shield', false],
  cooldownApplies: ['bypasses_cooldown', false], knockback: ['no_knockback', false],
  bypassesWolfArmor: ['bypasses_wolf_armor', true], fire: ['is_fire', true], projectile: ['is_projectile', true],
  explosion: ['is_explosion', true], freezing: ['is_freezing', true], lightning: ['is_lightning', true],
  fall: ['is_fall', true], drowning: ['is_drowning', true], playerAttack: ['is_player_attack', true],
  mostSignificantFall: ['always_most_significant_fall', true], damagesHelmet: ['damages_helmet', true],
  witchResistant: ['witch_resistant_to', true], witherImmune: ['wither_immune_to', true], panic: ['panic_causes', true],
  maceSmash: ['mace_smash', true], noImpact: ['no_impact', true], noAnger: ['no_anger', true],
  noWolfRetaliation: ['no_wolf_retaliation', true],
};
const SAMPLE = ['mob_attack', 'arrow', 'explosion', 'in_fire', 'on_fire', 'freeze', 'drown', 'starve', 'fall', 'cactus', 'sonic_boom', 'out_of_world', 'mace_smash', 'sweet_berry_bush', 'thorns', 'lava'];
{
  let bad = [];
  for (const t of SAMPLE) {
    const r = damageRules263(t);
    for (const [flag, [tag, positive]] of Object.entries(FLAG_TAGS)) {
      const want = positive ? hasTag263('damage_type', tag, t) : !hasTag263('damage_type', tag, t);
      if (r[flag] !== want) bad.push(`${t}.${flag}`);
    }
  }
  ok(`all 26 rule flags equal the damage type tag lookup for ${SAMPLE.length} sample types`, bad.length === 0, bad.slice(0, 8).join(','));
  ok('all 51 types: every flag equals the tag lookup (exhaustive reverse check)', (() => {
    for (const t of TYPES) {
      const r = damageRules263(t);
      for (const [flag, [tag, positive]] of Object.entries(FLAG_TAGS)) {
        const want = positive ? hasTag263('damage_type', tag, t) : !hasTag263('damage_type', tag, t);
        if (r[flag] !== want) return false;
      }
    }
    return true;
  })());
  ok('every type rule row carries exhaustion/messageId/scaling/effects from the registry entry', TYPES.every((t) => {
    const d = damageType263(t), r = damageRules263(t);
    return r.exhaustion === d.exhaustion && r.messageId === d.messageId && r.scaling === d.scaling && r.effects === d.effects && r.deathMessageType === d.deathMessageType;
  }));
  ok('damage_tag registry: 36 tags, 35 non-empty (bypasses_cooldown is empty), every type is in at least one tag', listTags263('damage_type').length === 36 && listTags263('damage_type').filter((t) => tag263('damage_type', t).length > 0).length === 35 && TYPES.every((t) => tagsOf263('damage_type', t).length >= 1));
}

if (failed) {
  console.error(`FAILURES (${failed}):`);
  for (const f of failures) console.error(' - ' + f);
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(1);
}
console.log(`${passed} passed, 0 failed`);
