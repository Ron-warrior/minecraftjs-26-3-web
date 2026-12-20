// Entity sound mapping coverage for item 5.
// Checks the real 26.3 entity sound table against sounds.json and the shipped
// ogg samples, all 90 live legacy mob mappings, variants and other entities.
import { readFileSync, existsSync } from 'node:fs';
import {
  ENTITY_SOUNDS263, LEGACY_MOB_SOUND_ENTITY263, ENTITY_SOUND_ACTIONS263,
  entitySound263, entitySoundEvents263, entityHasSound263,
} from '../app/js/audio/entity-sounds263.js';
import { LEGACY_MOB_ENTITY263 } from '../app/js/local/vanilla26/entities-live263.js';

const root = new URL('../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
const defs = JSON.parse(read('app/assets/minecraft/sounds.json'));
const defKeys = new Set(Object.keys(defs));
const hasSample = (file) => existsSync(new URL('app/assets/minecraft/sounds/' + file + '.ogg', root));

let checks = 0, failed = 0;
const ok = (name, cond, got) => {
  checks++;
  if (cond) return;
  failed++;
  console.log('FAIL ' + name + (got === undefined ? '' : '  (got ' + JSON.stringify(got) + ')'));
};
const eq = (name, a, b) => ok(name + ' = ' + JSON.stringify(b), a === b, a);

function samplesFor(event, seen = new Set()) {
  if (seen.has(event)) return [];
  seen.add(event);
  const def = defs[event];
  if (!def) return null;
  const out = [];
  for (const raw of def.sounds || []) {
    const s = typeof raw === 'string' ? { name: raw } : raw;
    if (s.type === 'event') out.push(...(samplesFor(s.name, seen) || []));
    else out.push(s.name);
  }
  return out;
}

function checkEvent(label, event) {
  ok(label + ' is a string', typeof event === 'string' && event.length > 0, event);
  if (typeof event !== 'string') return;
  ok(label + ' is in 26.3 sounds.json (' + event + ')', defKeys.has(event), event);
  const files = samplesFor(event);
  ok(label + ' has at least one sample (' + event + ')', !!files && files.length > 0, files);
  for (const f of files || []) {
    ok(label + ' sample exists: ' + f + '.ogg', hasSample(f), f);
  }
}

// ---- 1. Legacy mob mapping parity and full coverage ----
eq('legacy map count', Object.keys(LEGACY_MOB_SOUND_ENTITY263).length, 90);
const liveTypes = Object.keys(LEGACY_MOB_ENTITY263).map(Number);
eq('live mob type count', liveTypes.length, 90);
for (const t of liveTypes) {
  eq('legacy mob ' + t + ' name', LEGACY_MOB_SOUND_ENTITY263[t], LEGACY_MOB_ENTITY263[t]);
  ok('legacy mob ' + t + ' resolves to an entity entry', !!ENTITY_SOUNDS263[LEGACY_MOB_ENTITY263[t]], LEGACY_MOB_ENTITY263[t]);
}
const mobNames = [...new Set(Object.values(LEGACY_MOB_ENTITY263))];
eq('distinct live mob names', mobNames.length, 90);

// ---- 2. Every entity entry and variant value is a real 26.3 event ----
let eventRefs = 0;
const allEntityEvents = new Set();
function checkEntry(name, entry, where) {
  ok(where + ' is frozen', Object.isFrozen(entry));
  for (const [action, value] of Object.entries(entry)) {
    if (action === 'variants') {
      ok(where + '.variants is a plain object', !!value && typeof value === 'object' && !Array.isArray(value));
      for (const [vn, ve] of Object.entries(value || {})) {
        ok(where + '.variants.' + vn + ' is frozen', Object.isFrozen(ve));
        for (const [va, vv] of Object.entries(ve)) {
          eventRefs++;
          allEntityEvents.add(vv);
          checkEvent(where + '.variants.' + vn + '.' + va, vv);
        }
      }
      continue;
    }
    eventRefs++;
    allEntityEvents.add(value);
    checkEvent(where + '.' + action, value);
  }
}
for (const [name, entry] of Object.entries(ENTITY_SOUNDS263)) checkEntry(name, entry, 'ENTITY_SOUNDS263.' + name);
ok('entity sound table is frozen', Object.isFrozen(ENTITY_SOUNDS263));
ok('edge table has real events (' + allEntityEvents.size + ' distinct)', allEntityEvents.size > 400, allEntityEvents.size);
ok('edge table has refs (' + eventRefs + ')', eventRefs > 500, eventRefs);
eq('ENTITY_SOUND_ACTIONS263 includes ambient/hurt/death/step/attack', ['ambient', 'hurt', 'death', 'step', 'attack'].every((a) => ENTITY_SOUND_ACTIONS263.includes(a)), true);

// ---- 3. Every live mob has the core real sounds ----
let ambientMobs = 0, hurtMobs = 0, deathMobs = 0, stepMobs = 0, attackMobs = 0, idleMobs = 0, eatMobs = 0;
for (const name of mobNames) {
  const m = ENTITY_SOUNDS263[name];
  ok('mob ' + name + ' exists', !!m);
  if (m.ambient) ambientMobs++;
  if (m.hurt) hurtMobs++;
  if (m.death) deathMobs++;
  if (m.step) stepMobs++;
  if (m.attack) attackMobs++;
  if (m.idle) idleMobs++;
  if (m.eat) eatMobs++;
  ok('mob ' + name + ' has a real death sound', typeof m.death === 'string' && defKeys.has(m.death), m.death);
  for (const a of ['ambient', 'hurt', 'death', 'step', 'attack', 'idle', 'eat']) {
    if (m[a] !== undefined) {
      ok('mob ' + name + ' ' + a + ' resolves via entitySound263', entitySound263(name, a) === m[a], entitySound263(name, a));
    }
  }
  ok('mob ' + name + ' has at least one event', entitySoundEvents263(name).length > 0, entitySoundEvents263(name));
}
ok('ambient coverage (' + ambientMobs + '/90; silent vanilla ambient events are omitted)', ambientMobs === 83, ambientMobs);
ok('hurt coverage (' + hurtMobs + '/90) — creaking has no hurt event in 26.3', hurtMobs === 89, hurtMobs);
eq('death coverage', deathMobs, 90);
ok('step coverage (' + stepMobs + ')', stepMobs >= 40, stepMobs);
ok('attack coverage (' + attackMobs + ')', attackMobs >= 44, attackMobs);
eq('idle coverage follows ambient where no separate idle exists', idleMobs, ambientMobs);
ok('eat coverage (' + eatMobs + ')', eatMobs >= 20, eatMobs);

// ---- 4. Inheritance and special mappings ----
eq('cave_spider ambient inherits spider', entitySound263('cave_spider', 'ambient'), 'entity.spider.ambient');
eq('cave_spider hurt inherits spider', entitySound263('cave_spider', 'hurt'), 'entity.spider.hurt');
eq('mooshroom ambient inherits cow', entitySound263('mooshroom', 'ambient'), 'entity.cow.ambient');
eq('mooshroom hurt inherits cow', entitySound263('mooshroom', 'hurt'), 'entity.cow.hurt');
eq('mooshroom death inherits cow', entitySound263('mooshroom', 'death'), 'entity.cow.death');
eq('mooshroom keeps its eat event', entitySound263('mooshroom', 'eat'), 'entity.mooshroom.eat');
eq('mooshroom keeps its suspicious milk event', entitySound263('mooshroom', 'suspicious_milk'), 'entity.mooshroom.suspicious_milk');
eq('giant hurt uses hostile default', entitySound263('giant', 'hurt'), 'entity.hostile.hurt');
eq('giant death uses hostile default', entitySound263('giant', 'death'), 'entity.hostile.death');
eq('giant has no ambient sound in 26.3', entitySound263('giant', 'ambient'), null);
eq('trader_llama inherits llama ambient', entitySound263('trader_llama', 'ambient'), 'entity.llama.ambient');
eq('trader_llama inherits llama attack/spit', entitySound263('trader_llama', 'attack'), 'entity.llama.spit');
eq('pufferfish uses puffer_fish hurt', entitySound263('pufferfish', 'hurt'), 'entity.puffer_fish.hurt');
eq('pufferfish uses puffer_fish sting', entitySound263('pufferfish', 'attack'), 'entity.puffer_fish.sting');
eq('puffer_fish alias resolves', entitySound263('puffer_fish', 'death'), 'entity.puffer_fish.death');
eq('snowman alias resolves to snow_golem', entitySound263('snowman', 'shoot'), 'entity.snow_golem.shoot');
eq('zombie_pigman alias resolves', entitySound263('zombie_pigman', 'ambient'), 'entity.zombified_piglin.ambient');
eq('piglin crossbow attack', entitySound263('pillager', 'attack'), 'item.crossbow.shoot');
eq('evoker attack is cast_spell', entitySound263('evoker', 'attack'), 'entity.evoker.cast_spell');
eq('witch attack is throw', entitySound263('witch', 'attack'), 'entity.witch.throw');
eq('warden attack is attack_impact', entitySound263('warden', 'attack'), 'entity.warden.attack_impact');
eq('elder guardian attack falls back to guardian attack', entitySound263('elder_guardian', 'attack'), 'entity.guardian.attack');
eq('skeleton attack is shoot', entitySound263('skeleton', 'attack'), 'entity.skeleton.shoot');
eq('parched attack reuses skeleton shoot event', entitySound263('parched', 'attack'), 'entity.skeleton.shoot');

// ---- 5. Variants ----
eq('wolf baby hurt', entitySound263('wolf', 'hurt', { baby: true }), 'entity.baby_wolf.hurt');
eq('wolf variant=angry ambient', entitySound263('wolf', 'ambient', { variant: 'angry' }), 'entity.wolf_angry.ambient');
eq('wolf angry option', entitySound263('wolf', 'death', { angry: true }), 'entity.wolf_angry.death');
eq('wolf baby falls back to base step? baby has step', entitySound263('wolf', 'step', { baby: true }), 'entity.baby_wolf.step');
eq('wolf big falls back to base step', entitySound263('wolf', 'step', { variant: 'big' }), 'entity.wolf.step');
eq('cat baby ambient', entitySound263('cat', 'ambient', { baby: true }), 'entity.baby_cat.ambient');
eq('cat royal ambient', entitySound263('cat', 'ambient', { variant: 'royal' }), 'entity.cat_royal.ambient');
eq('pig baby hurt', entitySound263('pig', 'hurt', { baby: true }), 'entity.baby_pig.hurt');
eq('pig big eat falls back? big has eat', entitySound263('pig', 'eat', { variant: 'big' }), 'entity.pig_big.eat');
eq('pig mini falls back to base step', entitySound263('pig', 'step', { mini: true }), 'entity.pig.step');
eq('chicken baby hurt', entitySound263('chicken', 'hurt', { baby: true }), 'entity.baby_chicken.hurt');
eq('chicken picky ambient', entitySound263('chicken', 'ambient', { picky: true }), 'entity.chicken_picky.ambient');
eq('cow moody ambient', entitySound263('cow', 'ambient', { moody: true }), 'entity.cow_moody.ambient');
eq('horse baby ambient', entitySound263('horse', 'ambient', { baby: true }), 'entity.baby_horse.ambient');
eq('nautilus baby ambient', entitySound263('nautilus', 'ambient', { baby: true }), 'entity.baby_nautilus.ambient');
eq('goat screaming ambient', entitySound263('goat', 'ambient', { screaming: true }), 'entity.goat.screaming.ambient');
eq('goat screaming falls back to base step', entitySound263('goat', 'step', { screaming: true }), 'entity.goat.step');
eq('slime small hurt', entitySound263('slime', 'hurt', { small: true }), 'entity.slime.hurt_small');
eq('slime small death', entitySound263('slime', 'death', { small: true }), 'entity.slime.death_small');
eq('magma cube small hurt', entitySound263('magma_cube', 'hurt', { small: true }), 'entity.magma_cube.hurt_small');
eq('turtle baby hurt', entitySound263('turtle', 'hurt', { baby: true }), 'entity.turtle.hurt_baby');
eq('polar bear baby ambient', entitySound263('polar_bear', 'ambient', { baby: true }), 'entity.polar_bear.ambient_baby');
eq('happy ghast baby ambient uses ghastling', entitySound263('happy_ghast', 'ambient', { baby: true }), 'entity.ghastling.ambient');
eq('sulfur cube small hurt', entitySound263('sulfur_cube', 'hurt', { small: true }), 'entity.small_sulfur_cube.hurt');
eq('copper golem oxidized hurt', entitySound263('copper_golem', 'hurt', { oxidized: true }), 'entity.copper_golem_oxidized.hurt');
eq('copper golem weathered hurt', entitySound263('copper_golem', 'hurt', { weathered: true }), 'entity.copper_golem_weathered.hurt');
eq('copper golem weathered spawn falls back to base', entitySound263('copper_golem', 'spawn', { weathered: true }), 'entity.copper_golem.spawn');

// ---- 6. Action options ----
eq('allay ambient with item', entitySound263('allay', 'ambient', { hasItem: true }), 'entity.allay.ambient_with_item');
eq('allay ambient without item', entitySound263('allay', 'ambient', { hasItem: false }), 'entity.allay.ambient_without_item');
eq('axolotl idle in water', entitySound263('axolotl', 'idle', { inWater: true }), 'entity.axolotl.idle_water');
eq('breeze idle on ground', entitySound263('breeze', 'idle', { onGround: true }), 'entity.breeze.idle_ground');
eq('breeze idle in air', entitySound263('breeze', 'idle', { airborne: true }), 'entity.breeze.idle_air');
eq('parrot imitate option', entitySound263('parrot', 'imitate', { imitate: 'creeper' }), 'entity.parrot.imitate.creeper');
eq('parrot imitate exact suffix', entitySound263('parrot', 'imitate.warden'), 'entity.parrot.imitate.warden');
eq('parrot imitate unknown returns null', entitySound263('parrot', 'imitate', { imitate: 'not_a_mob' }), null);
eq('villager work profession', entitySound263('villager', 'work', { profession: 'farmer' }), 'entity.villager.work_farmer');
eq('villager work suffix', entitySound263('villager', 'work_librarian'), 'entity.villager.work_librarian');
eq('villager work unknown returns null', entitySound263('villager', 'work', { profession: 'none' }), null);
eq('action alias die -> death', entitySound263('zombie', 'die'), 'entity.zombie.death');
eq('action alias footstep -> step', entitySound263('zombie', 'footstep'), 'entity.zombie.step');
eq('action alias hit -> hurt', entitySound263('zombie', 'hit'), 'entity.zombie.hurt');
eq('special action option', entitySound263('creeper', 'special', { special: 'primed' }), 'entity.creeper.primed');
eq('special: action prefix', entitySound263('creeper', 'special:primed'), 'entity.creeper.primed');
eq('underscore suffix event', entitySound263('zombie', 'attack_wooden_door'), 'entity.zombie.attack_wooden_door');
eq('minecraft namespace accepted', entitySound263('minecraft:zombie', 'hurt'), 'entity.zombie.hurt');
eq('legacy numeric mob type accepted', entitySound263(54, 'ambient'), 'entity.zombie.ambient');
eq('legacy numeric 159 -> zombie_villager', entitySound263(159, 'converted'), 'entity.zombie_villager.converted');
eq('unknown entity returns null', entitySound263('not_an_entity', 'hurt'), null);
eq('null name returns null', entitySound263(null, 'hurt'), null);
eq('missing action returns null', entitySound263('zombie', 'not_an_action'), null);
eq('null action returns null', entitySound263('zombie', null), null);
eq('entityHasSound263 true', entityHasSound263('zombie'), true);
eq('entityHasSound263 false', entityHasSound263('nope'), false);

// ---- 7. Other entities in game ----
const otherExpected = {
  item: ['pickup', 'entity.item.pickup'], arrow: ['shoot', 'entity.arrow.shoot'],
  spectral_arrow: ['hit', 'entity.arrow.hit'], snowball: ['throw', 'entity.snowball.throw'],
  egg: ['throw', 'entity.egg.throw'], ender_pearl: ['throw', 'entity.ender_pearl.throw'],
  splash_potion: ['break', 'entity.splash_potion.break'], lingering_potion: ['throw', 'entity.lingering_potion.throw'],
  firework_rocket: ['launch', 'entity.firework_rocket.launch'], tnt: ['primed', 'entity.tnt.primed'],
  armor_stand: ['break', 'entity.armor_stand.break'], item_frame: ['rotate_item', 'entity.item_frame.rotate_item'],
  glow_item_frame: ['place', 'entity.glow_item_frame.place'], painting: ['break', 'entity.painting.break'],
  fishing_bobber: ['splash', 'entity.fishing_bobber.splash'], leash_knot: ['attach', 'item.lead.tied'],
  area_effect_cloud: ['break', 'entity.splash_potion.break'], boat: ['paddle_water', 'entity.boat.paddle_water'],
  chest_boat: ['paddle_land', 'entity.boat.paddle_land'], minecart: ['inside', 'entity.minecart.inside'],
  chest_minecart: ['riding', 'entity.minecart.riding'], experience_orb: ['pickup', 'entity.experience_orb.pickup'],
  lightning_bolt: ['thunder', 'entity.lightning_bolt.thunder'], player: ['hurt', 'entity.player.hurt'],
  generic: ['hurt', 'entity.generic.hurt'], hostile: ['hurt', 'entity.hostile.hurt'],
  wind_charge: ['wind_burst', 'entity.wind_charge.wind_burst'], breeze_wind_charge: ['throw', 'entity.wind_charge.throw'],
  trident: ['throw', 'item.trident.throw'], dragon_fireball: ['explode', 'entity.dragon_fireball.explode'],
  evoker_fangs: ['attack', 'entity.evoker_fangs.attack'], experience_bottle: ['throw', 'entity.experience_bottle.throw'],
  eye_of_ender: ['launch', 'entity.ender_eye.launch'], shulker_bullet: ['hit', 'entity.shulker_bullet.hit'],
  wither_skull: ['shoot', 'entity.wither.shoot'], llama_spit: ['shoot', 'entity.llama.spit'],
};
for (const [name, [action, event]] of Object.entries(otherExpected)) {
  ok('other entity ' + name + ' exists', entityHasSound263(name), name);
  eq('other entity ' + name + ' ' + action, entitySound263(name, action), event);
}
// Boats, rafts, minecarts and aliases share their base 26.3 events.
for (const name of ['oak_boat', 'spruce_boat', 'bamboo_raft', 'mangrove_chest_boat', 'bamboo_chest_raft', 'chest_raft']) {
  eq(name + ' resolves boat paddle_water', entitySound263(name, 'paddle_water'), 'entity.boat.paddle_water');
  eq(name + ' resolves boat paddle alias', entitySound263(name, 'paddle'), 'entity.boat.paddle_water');
  eq(name + ' resolves boat paddle_land', entitySound263(name, 'paddle_land'), 'entity.boat.paddle_land');
}
for (const name of ['furnace_minecart', 'hopper_minecart', 'spawner_minecart', 'command_block_minecart', 'tnt_minecart']) {
  eq(name + ' resolves minecart inside', entitySound263(name, 'inside'), 'entity.minecart.inside');
  eq(name + ' resolves minecart riding', entitySound263(name, 'riding'), 'entity.minecart.riding');
}
// Entities with no own 26.3 sound event are explicit empty entries.
for (const name of ['falling_block', 'item_display', 'block_display', 'text_display', 'marker', 'interaction', 'mannequin', 'ominous_item_spawner', 'end_crystal']) {
  ok('no-event entity ' + name + ' exists', entityHasSound263(name), name);
  eq('no-event entity ' + name + ' has zero events', entitySoundEvents263(name).length, 0);
  eq('no-event entity ' + name + ' returns null', entitySound263(name, 'ambient'), null);
}
// TNT explosion uses the real generic explode event; lingering break is splashed.
eq('tnt explode event', entitySound263('tnt', 'explode'), 'entity.generic.explode');
eq('lingering potion break event', entitySound263('lingering_potion', 'break'), 'entity.splash_potion.break');
eq('item frame rotate', entitySound263('item_frame', 'rotate_item'), 'entity.item_frame.rotate_item');
eq('glow frame add item', entitySound263('glow_item_frame', 'add_item'), 'entity.glow_item_frame.add_item');
eq('leash knot detach', entitySound263('leash_knot', 'detach'), 'item.lead.untied');

console.log(`${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
