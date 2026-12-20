// Real 26.3 tags in mob loot conditions (loot263.js):
//   * etype_tag reads entity_type tags (skeletons, undead, arthropod, ...)
//     across legacy mob type ids and bare 26.3 entity names
//   * damage_tag reads damage_type tags from a cause string or a ctx[15] bit mask
//   * mainhand_smelts ctx[4]
//   * creeper music disc and turtle bowl drop rolls through rollMobLoot
// Run: node tests/test-loot-tags263.mjs
import { rollMobLoot, lootConditionMatches263, lootTableForMob } from '../app/js/local/vanilla26/loot263.js';
import { entityHasTag263 } from '../app/js/local/vanilla26/entity-tags263.js';
import { damageHasTag263 } from '../app/js/local/vanilla26/damage263.js';

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}
const ctx17 = (over = {}) => {
  const c = new Array(17).fill(0);
  for (const [k, v] of Object.entries(over)) c[k | 0] = v;
  return c;
};
const cond = (c, ctx) => lootConditionMatches263(c, ctx);

// ---- etype_tag via real tags ------------------------------------------------
{
  const tag = (who, tg, ctx) => cond({ type: 'etype_tag', who, tag: tg }, ctx);
  ok('skeleton (51) is in skeletons', tag('attacker', 'skeletons', ctx17({ 10: 51 })));
  ok('stray (111) is in skeletons', tag('attacker', 'skeletons', ctx17({ 10: 111 })));
  ok('bogged (125) is in skeletons', tag('attacker', 'skeletons', ctx17({ 10: 125 })));
  ok('parched (143) is in skeletons', tag('attacker', 'skeletons', ctx17({ 10: 143 })));
  ok('wither skeleton (156) is in skeletons', tag('attacker', 'skeletons', ctx17({ 10: 156 })));
  ok('skeleton horse (148) is in skeletons', tag('attacker', 'skeletons', ctx17({ 10: 148 })));
  ok('flagged wither skeleton type 51|1 is in skeletons', tag('attacker', 'skeletons', ctx17({ 10: 51, 16: 1 })));
  ok('zombie (54) is not in skeletons', !tag('attacker', 'skeletons', ctx17({ 10: 54 })));
  ok('cow (92) is not in skeletons', !tag('attacker', 'skeletons', ctx17({ 10: 92 })));
  ok('player/none (0) is not in skeletons', !tag('attacker', 'skeletons', ctx17({ 10: 0 })));
  ok('undefined attacker is not in skeletons', !tag('attacker', 'skeletons', ctx17()));
  ok('negative attacker id is safe', !tag('attacker', 'skeletons', ctx17({ 10: -3 })));
  ok('unknown mob id 49 is safe', !tag('attacker', 'skeletons', ctx17({ 10: 49 })));

  // Direct 26.3 entity names (bare and namespaced).
  ok('string "skeleton" is in skeletons', tag('attacker', 'skeletons', ctx17({ 10: 'skeleton' })));
  ok('string "stray" is in skeletons', tag('attacker', 'skeletons', ctx17({ 10: 'stray' })));
  ok('string "minecraft:bogged" is in skeletons', tag('attacker', 'skeletons', ctx17({ 10: 'minecraft:bogged' })));
  ok('string "zombie" is not in skeletons', !tag('attacker', 'skeletons', ctx17({ 10: 'zombie' })));
  ok('empty string attacker fails', !tag('attacker', 'skeletons', ctx17({ 10: '' })));

  // Generic tags, not a hardcoded list.
  ok('zombie (54) is undead', tag('attacker', 'undead', ctx17({ 10: 54 })));
  ok('drowned (103) is undead', tag('attacker', 'undead', ctx17({ 10: 103 })));
  ok('camel_husk (128) is undead', tag('attacker', 'undead', ctx17({ 10: 128 })));
  ok('cow (92) is not undead', !tag('attacker', 'undead', ctx17({ 10: 92 })));
  ok('spider (52) is arthropod', tag('attacker', 'arthropod', ctx17({ 10: 52 })));
  ok('endermite (67) is arthropod', tag('attacker', 'arthropod', ctx17({ 10: 67 })));
  ok('bee (124) is arthropod', tag('attacker', 'arthropod', ctx17({ 10: 124 })));
  ok('zombie (54) is not arthropod', !tag('attacker', 'arthropod', ctx17({ 10: 54 })));
  ok('vindicator (113) is a raider', tag('attacker', 'raiders', ctx17({ 10: 113 })));
  ok('evoker (114) is a raider', tag('attacker', 'raiders', ctx17({ 10: 114 })));
  ok('witch (66) is a raider', tag('attacker', 'raiders', ctx17({ 10: 66 })));
  ok('turtle (102) is aquatic', tag('attacker', 'aquatic', ctx17({ 10: 102 })));
  ok('guardian (68) is aquatic', tag('attacker', 'aquatic', ctx17({ 10: 68 })));
  ok('flagged elder guardian type 68|2 is aquatic', tag('attacker', 'aquatic', ctx17({ 10: 68, 16: 2 })));
  ok('copper golem (130) has fall_damage_immune', tag('attacker', 'fall_damage_immune', ctx17({ 10: 130 })));
  ok('zombie (54) is not fall_damage_immune', !tag('attacker', 'fall_damage_immune', ctx17({ 10: 54 })));
  ok('strider (150) is freeze_hurts_extra_types', tag('attacker', 'freeze_hurts_extra_types', ctx17({ 10: 150 })));
  ok('zombie (54) is not freeze_hurts_extra_types', !tag('attacker', 'freeze_hurts_extra_types', ctx17({ 10: 54 })));
  ok('stray (111) is freeze_immune_entity_types', tag('attacker', 'freeze_immune_entity_types', ctx17({ 10: 111 })));
  ok('zoglin (157) is undead', tag('attacker', 'undead', ctx17({ 10: 157 })));
  ok('phantom (104) is undead', tag('attacker', 'undead', ctx17({ 10: 104 })));
  // A tag name the brief listed that 26.3 does not ship does not match.
  ok('missing tag "bee" does not match bee', !tag('attacker', 'bee', ctx17({ 10: 124 })));
  ok('missing tag "warden_enemy" does not match warden', !tag('attacker', 'warden_enemy', ctx17({ 10: 155 })));

  // Who slots.
  ok('direct_attacker reads ctx[11]', tag('direct_attacker', 'undead', ctx17({ 11: 54 })));
  ok('direct_attacker ignores ctx[10]', !tag('direct_attacker', 'undead', ctx17({ 10: 54 })));
  ok('source_entity reads ctx[12]', tag('source_entity', 'undead', ctx17({ 12: 54 })));
  ok('direct_entity reads ctx[13]', tag('direct_entity', 'undead', ctx17({ 13: 54 })));
  ok('direct_entity accepts name string', tag('direct_entity', 'skeletons', ctx17({ 13: 'skeleton_horse' })));
  ok('who this reads ctx[0]', tag('this', 'fall_damage_immune', ctx17({ 0: 130 })));
  ok('who this rejects non-immune', !tag('this', 'fall_damage_immune', ctx17({ 0: 50 })));
  ok('unknown who falls back to ctx[0]', tag('bogus', 'skeletons', ctx17({ 0: 51 })));
}

// ---- damage_tag: strings and bits ------------------------------------------
{
  const dt = (tg, expected, ctx) => cond({ type: 'damage_tag', tag: tg, expected }, ctx);
  // Real tag sanity.
  ok('arrow is is_projectile', damageHasTag263('arrow', 'is_projectile'));
  ok('lightning_bolt is is_lightning', damageHasTag263('lightning_bolt', 'is_lightning'));
  ok('in_fire is is_fire', damageHasTag263('in_fire', 'is_fire'));
  ok('on_fire is is_fire', damageHasTag263('on_fire', 'is_fire'));
  ok('freeze is is_freezing', damageHasTag263('freeze', 'is_freezing'));
  ok('fall is is_fall', damageHasTag263('fall', 'is_fall'));
  ok('drown is is_drowning', damageHasTag263('drown', 'is_drowning'));
  ok('cactus is not is_projectile', !damageHasTag263('cactus', 'is_projectile'));

  // Bits: 1 projectile, 2 lightning, 4 explosion, 8 fire, 16 freezing, 32 fall, 64 drowning.
  ok('bit 1 = is_projectile true', dt('is_projectile', true, ctx17({ 15: 1 })));
  ok('bit 0 = is_projectile false', dt('is_projectile', true, ctx17({ 15: 0 })) === false);
  ok('bit 1 is not is_lightning', !dt('is_lightning', true, ctx17({ 15: 1 })));
  ok('bit 2 = is_lightning true', dt('is_lightning', true, ctx17({ 15: 2 })));
  ok('bit 3 has projectile + lightning', dt('is_projectile', true, ctx17({ 15: 3 })) && dt('is_lightning', true, ctx17({ 15: 3 })));
  ok('bit 4 = is_explosion', dt('is_explosion', true, ctx17({ 15: 4 })));
  ok('bit 8 = is_fire', dt('is_fire', true, ctx17({ 15: 8 })));
  ok('bit 16 = is_freezing', dt('is_freezing', true, ctx17({ 15: 16 })));
  ok('bit 32 = is_fall', dt('is_fall', true, ctx17({ 15: 32 })));
  ok('bit 64 = is_drowning', dt('is_drowning', true, ctx17({ 15: 64 })));
  ok('expected false matches unset bit', dt('is_projectile', false, ctx17({ 15: 0 })));
  ok('expected false fails on set bit', !dt('is_projectile', false, ctx17({ 15: 1 })));
  ok('unknown tag with bits is false', !dt('is_magic', true, ctx17({ 15: 127 })));
  ok('negative ctx[15] is safe', !dt('is_projectile', false, ctx17({ 15: -1 })) && dt('is_projectile', true, ctx17({ 15: -1 })));
  ok('undefined ctx[15] is safe', !dt('is_projectile', true, ctx17()) && dt('is_projectile', false, ctx17()));

  // Strings (cause or 26.3 damage type name).
  ok('string "arrow" is projectile', dt('is_projectile', true, ctx17({ 15: 'arrow' })));
  ok('string "trident" is projectile?', dt('is_projectile', true, ctx17({ 15: 'trident' })) === damageHasTag263('trident', 'is_projectile'));
  ok('string "lightning_bolt" is lightning', dt('is_lightning', true, ctx17({ 15: 'lightning_bolt' })));
  ok('string "arrow" is not lightning', !dt('is_lightning', true, ctx17({ 15: 'arrow' })));
  ok('cause "lightning" resolves to lightning_bolt', dt('is_lightning', true, ctx17({ 15: 'lightning' })));
  ok('string "in_fire" is fire', dt('is_fire', true, ctx17({ 15: 'in_fire' })));
  ok('string "lava" is fire', dt('is_fire', true, ctx17({ 15: 'lava' })));
  ok('string "explode" is explosion', dt('is_explosion', true, ctx17({ 15: 'explode' })));
  ok('string "freeze" is freezing', dt('is_freezing', true, ctx17({ 15: 'freeze' })));
  ok('string "fall" is fall', dt('is_fall', true, ctx17({ 15: 'fall' })));
  ok('string "drown" is drowning', dt('is_drowning', true, ctx17({ 15: 'drown' })));
  ok('string "arrow" is not is_fire', !dt('is_fire', true, ctx17({ 15: 'arrow' })));
  ok('unknown string cause is safe', !dt('is_projectile', true, ctx17({ 15: 'not_a_cause' })));
}

// ---- mainhand_smelts -------------------------------------------------------
{
  const sm = (v) => cond({ type: 'mainhand_smelts' }, ctx17({ 4: v }));
  ok('mainhand_smelts 1', sm(1));
  ok('mainhand_smelts true', sm(true));
  ok('mainhand_smelts 0', !sm(0));
  ok('mainhand_smelts undefined', !cond({ type: 'mainhand_smelts' }, ctx17()));
}

// ---- real tables through rollMobLoot ---------------------------------------
{
  const folds = (r) => r.drops.map((d) => [d.id, d.count, d.damage, d.potion]);
  const hasDisc = (r) => r.drops.some((d) => d.id >= 2256 && d.id <= 2267);
  const rollDisc = (attacker, seeds = 200) => {
    let found = false;
    for (let s = 1n; s <= BigInt(seeds) && !found; s++) {
      const r = rollMobLoot(ctx17({ 0: 50, 1: 1, 8: 1, 10: attacker }), s);
      if (hasDisc(r)) found = true;
    }
    return found;
  };
  ok('creeper table is type 50', lootTableForMob(50, 0) >= 0);
  ok('creeper killed by skeleton (51) drops a music disc', rollDisc(51));
  ok('creeper killed by stray (111) drops a music disc', rollDisc(111));
  ok('creeper killed by bogged (125) drops a music disc', rollDisc(125));
  ok('creeper killed by parched (143) drops a music disc', rollDisc(143));
  ok('creeper killed by wither skeleton (156) drops a music disc', rollDisc(156));
  ok('creeper killed by skeleton horse (148) drops a music disc', rollDisc(148));
  ok('creeper killed by flagged wither skeleton (51|1) drops a music disc', rollDisc(51 | 0) && (() => {
    let found = false;
    for (let s = 1n; s <= 200n && !found; s++) {
      if (hasDisc(rollMobLoot(ctx17({ 0: 50, 1: 1, 8: 1, 10: 51, 16: 1 }), s))) found = true;
    }
    return found;
  })());
  ok('creeper killed by "skeleton" name drops a music disc', rollDisc('skeleton'));
  ok('creeper killed by zombie (54) drops no music disc', !rollDisc(54, 80));
  ok('creeper killed by cow (92) drops no music disc', !rollDisc(92, 80));
  ok('creeper killed by player (0) drops no music disc', !rollDisc(0, 80));
  ok('creeper killed by unknown id 49 drops no music disc', !rollDisc(49, 80));
  // Gunpowder still drops in all cases (the table itself still rolls).
  let powder = false;
  for (let s = 1n; s <= 40n && !powder; s++) {
    if (rollMobLoot(ctx17({ 0: 50, 1: 1, 8: 1, 10: 54 }), s).drops.some((d) => d.id === 289)) powder = true;
  }
  ok('creeper killed by zombie still drops gunpowder', powder);

  // Turtle: bowl only when the killing blow is lightning.
  const rollBowl = (dmg, seeds = 80) => {
    let found = false;
    for (let s = 1n; s <= BigInt(seeds) && !found; s++) {
      const r = rollMobLoot(ctx17({ 0: 102, 1: 1, 8: 1, 15: dmg }), s);
      if (r.drops.some((d) => d.id === 281)) found = true;
    }
    return found;
  };
  ok('turtle table is type 102', lootTableForMob(102, 0) >= 0);
  ok('turtle killed by lightning (bit 2) drops a bowl', rollBowl(2));
  ok('turtle killed by lightning_bolt string drops a bowl', rollBowl('lightning_bolt'));
  ok('turtle killed by cause "lightning" drops a bowl', rollBowl('lightning'));
  ok('turtle killed by projectile (bit 1) drops no bowl', !rollBowl(1, 60));
  ok('turtle killed by arrow string drops no bowl', !rollBowl('arrow', 60));
  ok('turtle with no damage flag drops no bowl', !rollBowl(0, 60));

  // Roll output and RNG stay deterministic for a fixed seed.
  const c = ctx17({ 0: 50, 1: 1, 8: 1, 10: 51 });
  const a = rollMobLoot(c.slice(), 12345n);
  const b = rollMobLoot(c.slice(), 12345n);
  ok('rollMobLoot deterministic for same ctx/seed', JSON.stringify(folds(a)) === JSON.stringify(folds(b)) && a.rngState === b.rngState);
}

console.log(`loot-tags263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures) console.error('FAIL ' + f);
  process.exit(1);
}
