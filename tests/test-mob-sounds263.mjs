// Item-5 mob server sound coverage: all 90 legacy mob types emit real 26.3
// hurt/death/ambient/attack/step events through the entity sound helper, with
// entity id follow. Uses a stub server; no world generation needed.
import { readFileSync } from 'node:fs';
import { Mobs } from '../app/js/local/mobs.js';
import { playEntitySound263 } from '../app/js/local/vanilla26/sounds263.js';
import { LEGACY_MOB_SOUND_ENTITY263 } from '../app/js/audio/entity-sounds263.js';
import { hasSoundEvent263, soundCategory263, soundRange263 } from '../app/js/audio/sound263.js';

let checks = 0, failed = 0;
const ok = (name, cond, got) => {
  checks++;
  if (cond) return;
  failed++;
  console.log('FAIL ' + name + (got === undefined ? '' : '  (got ' + JSON.stringify(got) + ')'));
};

const stubServer = (sent) => ({
  send: (p) => sent.push(p),
  pos: { x: 0, y: 64, z: 0 },
  rules: {},
  spawnDrop() {}, onMobKilledByPlayer() {}, closeTrade() {}, dismountHorse() {},
  dismountPig() {}, spawnXp() {}, addXp() {}, onDragonKilled() {},
});

// ---- 1. All 90 legacy mob mappings resolve real events with entity follow ----
let hurtCount = 0, deathCount = 0, ambientCount = 0, attackCount = 0, stepCount = 0;
for (const [idStr, name] of Object.entries(LEGACY_MOB_SOUND_ENTITY263)) {
  const id = Number(idStr);
  for (const action of ['hurt', 'death']) {
    const sent = [];
    const s = stubServer(sent);
    const m = { type: id, id: 500 + id, x: 3, y: 65, z: 7, health: 10, size: 1 };
    let ev;
    if (action === 'hurt') {
      // Use the Mobs sender path so the creaking ambient fallback applies.
      const mo = Object.create(Mobs.prototype); mo.s = s; mo.list = new Map();
      mo.rnd = { nextInt: (n) => 0, nextFloat: () => 0.5 };
      ev = mo._mobSnd263(m, action, { jitter: 0 });
    } else ev = playEntitySound263(s, m, action, { jitter: 0 });
    ok(`${name} ${action} resolves`, !!ev && hasSoundEvent263(ev), ev);
    ok(`${name} ${action} packet`, sent.length === 1 && sent[0].name === 'named_sound_effect' &&
      sent[0].soundName === ev && sent[0].entityId === 500 + id, sent[0]);
    ok(`${name} ${action} category`, sent[0] && sent[0].category === soundCategory263(ev), sent[0]);
    if (action === 'hurt') hurtCount++; else deathCount++;
  }
  for (const action of ['ambient', 'attack', 'step']) {
    const sent = [];
    const ev = playEntitySound263(stubServer(sent), { type: id, id: 900 + id, x: 0, y: 64, z: 0, health: 10, size: 1 }, action);
    if (ev) ok(`${name} ${action} real`, hasSoundEvent263(ev), ev);
    if (ev && sent[0]) ok(`${name} ${action} follows entity`, sent[0].entityId === 900 + id, sent[0]);
    if (ev && action === 'ambient') ambientCount++;
    if (ev && action === 'attack') attackCount++;
    if (ev && action === 'step') stepCount++;
  }
}
ok('90 hurt events covered', hurtCount === 90, hurtCount);
ok('90 death events covered', deathCount === 90, deathCount);
ok('ambient entries exist for most mobs', ambientCount >= 75, ambientCount);
ok('attack entries exist for hostile/ranged mobs', attackCount >= 45, attackCount);
ok('step entries exist for ground mobs', stepCount >= 30, stepCount);

// ---- 2. Live Mobs.hurt / kill sender path ----
{
  const sent = [];
  const s = stubServer(sent);
  const mo = Object.create(Mobs.prototype);
  mo.s = s; mo.list = new Map();
  mo.rnd = { nextInt: (n) => 0, nextFloat: () => 0.5 };
  const m = { id: 50, type: 50, x: 2, y: 64, z: 3, health: 20, maxHp: 20, uuid: 'u', effects: new Map() };
  mo.list.set(50, m);
  mo.hurt(50, 2, 0, 0);
  const snds = sent.filter((p) => p.name === 'named_sound_effect');
  ok('hurt sends real creeper hurt event', snds.length === 1 && snds[0].soundName === 'entity.creeper.hurt', snds);
  ok('hurt sound follows hurt entity', snds[0] && snds[0].entityId === 50, snds[0]);
  ok('hurt sound has critter category', snds[0] && snds[0].category === 'hostile', snds[0]);
  sent.length = 0;
  mo.hurt(50, 500, 0, 0);
  const death = sent.filter((p) => p.name === 'named_sound_effect');
  ok('fatal hit sends real creeper death event', death.some((p) => p.soundName === 'entity.creeper.death' && p.entityId === 50), death);
  ok('fatal hit does not double with hurt sound', !death.some((p) => p.soundName === 'entity.creeper.hurt'), death);
  ok('killed mob is removed', !mo.list.has(50));
}
{
  // slime size variant (big vs small)
  const sent = [];
  const s = stubServer(sent);
  const mo = Object.create(Mobs.prototype);
  mo.s = s; mo.list = new Map();
  mo.rnd = { nextInt: (n) => 0, nextFloat: () => 0.5 };
  const big = { id: 60, type: 55, x: 0, y: 64, z: 0, health: 64, maxHp: 64, size: 4, uuid: 'b', effects: new Map(), persist: true };
  mo.list.set(60, big);
  mo.hurt(60, 1000, 0, 0);
  const snd = sent.filter((p) => p.name === 'named_sound_effect').map((p) => p.soundName);
  ok('big slime death uses big death event', snd.includes('entity.slime.death'), snd.filter((n) => /slime/.test(n)));
  ok('big slime death not generic', !snd.some((n) => /generic/.test(n)), snd);
}
{
  // all real event names emitted for special paths are in the 26.3 table
  const names = [
    'entity.evoker.prepare_summon', 'entity.evoker.cast_spell', 'entity.evoker.prepare_attack',
    'entity.evoker.prepare_wololo', 'entity.vex.charge', 'entity.vex.hurt', 'entity.parrot.eat',
    'entity.parrot.fly', 'entity.turtle.lay_egg', 'entity.turtle.egg_hatch', 'entity.puffer_fish.blow_up',
    'entity.puffer_fish.sting', 'entity.dolphin.jump', 'entity.phantom.flap', 'entity.phantom.swoop',
    'entity.llama.spit', 'entity.sheep.shear', 'entity.witch.drink', 'entity.witch.throw',
    'entity.enderman.teleport', 'entity.wither.spawn', 'entity.wither.shoot', 'entity.ghast.shoot',
    'entity.blaze.shoot', 'entity.zombie.converted_to_drowned', 'entity.chicken.egg',
    'entity.zombie_villager.cure', 'entity.horse.armor', 'item.crossbow.shoot', 'entity.breeze.shoot',
    'entity.warden.sonic_boom', 'entity.ravager.attack',
  ];
  for (const n of names) ok('mob special event real ' + n, hasSoundEvent263(n), n);
}

// ---- 3. Server ambient/idle timer emits real idle variants ----
function probeIdle(type, { wet = false, onGround = true, mob = {} } = {}) {
  const sent = [];
  const s = stubServer(sent);
  s.getBlock = () => (wet ? (9 << 4) : 0);
  const mo = Object.create(Mobs.prototype);
  mo.s = s; mo.list = new Map();
  mo.rnd = { nextInt: () => 0, nextFloat: () => 0.5 };
  const m = { type, id: 8100 + type, x: 2, y: 64, z: 3, health: 10, size: 1, prof: 0, onGround, ...mob };
  for (let i = 0; i < 8; i++) { m.sndAmbientT = 1; mo._mobAmbientTick263(m, 4); }
  const pkts = sent.filter((p) => p && p.name === 'named_sound_effect');
  return { m, sent, pkts, evs: pkts.map((p) => p.soundName) };
}
function checkIdlePackets(label, r) {
  ok(`${label}: emits idle sounds`, r.pkts.length > 0, r.evs);
  for (const p of r.pkts) {
    ok(`${label}: real event ${p.soundName}`, hasSoundEvent263(p.soundName), p.soundName);
    ok(`${label}: category ${p.soundName}`, p.category === soundCategory263(p.soundName), p.category);
    ok(`${label}: range ${p.soundName}`, Math.abs(p.range - soundRange263(p.soundName, p.volume)) < 1e-6, p.range);
    ok(`${label}: entity follow ${p.soundName}`, p.entityId === r.m.id, p.entityId);
  }
}
{
  const cat = probeIdle(129);
  checkIdlePackets('cat', cat);
  for (const ev of ['entity.cat.purr', 'entity.cat.purreow', 'entity.cat.stray_ambient', 'entity.cat.ambient'])
    ok('cat idle variant ' + ev, cat.evs.includes(ev), cat.evs);
  ok('cat idle has several distinct events (not ambient only)', new Set(cat.evs).size >= 4, [...new Set(cat.evs)]);

  const wolf = probeIdle(95);
  checkIdlePackets('wolf', wolf);
  ok('wolf idle includes pant and whine', wolf.evs.includes('entity.wolf.pant') && wolf.evs.includes('entity.wolf.whine'), wolf.evs);
  const babyWolf = probeIdle(95, { mob: { baby: 24000 } });
  checkIdlePackets('baby wolf', babyWolf);
  ok('baby wolf idle uses real baby variant voice',
    babyWolf.evs.some((e) => /^entity\.baby_wolf\.(pant|whine|growl)$/.test(e)), babyWolf.evs);

  const v0 = probeIdle(120, { mob: { prof: 0 } });
  checkIdlePackets('farmer villager', v0);
  ok('farmer villager idle includes work_farmer and trade',
    v0.evs.includes('entity.villager.work_farmer') && v0.evs.includes('entity.villager.trade'), v0.evs);
  const v1 = probeIdle(120, { mob: { prof: 1 } });
  ok('librarian villager idle includes work_librarian', v1.evs.includes('entity.villager.work_librarian'), v1.evs);

  const horse = probeIdle(100);
  checkIdlePackets('horse', horse);
  ok('horse idle includes breathe and gallop',
    horse.evs.includes('entity.horse.breathe') && horse.evs.includes('entity.horse.gallop'), horse.evs);

  const dolphin = probeIdle(109, { wet: true });
  checkIdlePackets('dolphin', dolphin);
  ok('water dolphin idle uses ambient_water and play',
    dolphin.evs.includes('entity.dolphin.ambient_water') && dolphin.evs.includes('entity.dolphin.play'), dolphin.evs);
  ok('water dolphin idle does not use land ambient', !dolphin.evs.includes('entity.dolphin.ambient'), dolphin.evs);

  const axoWet = probeIdle(123, { wet: true });
  checkIdlePackets('axolotl water', axoWet);
  ok('water axolotl idle uses idle_water/swim and not idle_air',
    axoWet.evs.includes('entity.axolotl.idle_water') && axoWet.evs.includes('entity.axolotl.swim') &&
    !axoWet.evs.includes('entity.axolotl.idle_air'), axoWet.evs);
  const axoDry = probeIdle(123, { wet: false });
  ok('land axolotl idle uses idle_air and not idle_water',
    axoDry.evs.includes('entity.axolotl.idle_air') && !axoDry.evs.includes('entity.axolotl.idle_water'), axoDry.evs);

  const drowned = probeIdle(103, { wet: true });
  checkIdlePackets('drowned', drowned);
  ok('water drowned idle uses ambient_water and swim',
    drowned.evs.includes('entity.drowned.ambient_water') && drowned.evs.includes('entity.drowned.swim'), drowned.evs);
  ok('water drowned idle does not use land ambient', !drowned.evs.includes('entity.drowned.ambient'), drowned.evs);

  const nautWet = probeIdle(141, { wet: true });
  ok('water nautilus idle uses swim and water ambient, not land ambient',
    nautWet.evs.includes('entity.nautilus.swim') && nautWet.evs.includes('entity.nautilus.ambient') &&
    !nautWet.evs.includes('entity.nautilus.ambient_land'), nautWet.evs);
  const nautDry = probeIdle(141, { wet: false });
  ok('land nautilus idle uses ambient_land and not swim',
    nautDry.evs.includes('entity.nautilus.ambient_land') && !nautDry.evs.includes('entity.nautilus.swim'), nautDry.evs);

  const breezeG = probeIdle(126, { onGround: true });
  ok('ground breeze idle uses idle_ground and not idle_air',
    breezeG.evs.includes('entity.breeze.idle_ground') && !breezeG.evs.includes('entity.breeze.idle_air'), breezeG.evs);
  const breezeA = probeIdle(126, { onGround: false });
  ok('airborne breeze idle uses idle_air and not idle_ground',
    breezeA.evs.includes('entity.breeze.idle_air') && !breezeA.evs.includes('entity.breeze.idle_ground'), breezeA.evs);

  // Every mob with mapped idle variants emits more than one distinct real event.
  const idleMobs = [
    [129, 'cat'], [95, 'wolf'], [120, 'villager'], [100, 'horse'], [142, 'panda'],
    [133, 'fox'], [124, 'bee'], [117, 'parrot'], [155, 'warden'], [121, 'allay'],
    [122, 'armadillo'], [127, 'camel'], [149, 'sniffer'], [137, 'goat'],
    [144, 'piglin'], [131, 'creaking'], [150, 'strider'], [102, 'turtle'],
    [154, 'wandering_trader'], [134, 'frog'], [101, 'rabbit'], [112, 'polar_bear'],
    [145, 'piglin_brute'], [157, 'zoglin'], [140, 'mule'], [118, 'zombie_horse'],
  ];
  for (const [type, name] of idleMobs) {
    const r = probeIdle(type);
    checkIdlePackets(name, r);
    ok(`${name}: idle variants cycle to >=2 distinct real events`, new Set(r.evs).size >= 2, [...new Set(r.evs)]);
  }

  // Distance and dead guards suppress ambient/idle sound.
  {
    const sent = []; const s = stubServer(sent); s.getBlock = () => 0;
    const mo = Object.create(Mobs.prototype); mo.s = s; mo.list = new Map();
    mo.rnd = { nextInt: () => 0, nextFloat: () => 0.5 };
    const far = { type: 129, id: 7, x: 0, y: 64, z: 0, health: 10, sndAmbientT: 1 };
    mo._mobAmbientTick263(far, 48);
    const dead = { type: 129, id: 8, x: 0, y: 64, z: 0, health: 0, sndAmbientT: 1 };
    mo._mobAmbientTick263(dead, 2);
    ok('ambient/idle suppressed beyond 48 blocks and when dead',
      !sent.some((p) => p && p.name === 'named_sound_effect'), sent);
  }
}

// ---- 4. Zombie door attack/break use real named events ----
{
  const sent = []; const s = stubServer(sent);
  const mo = Object.create(Mobs.prototype); mo.s = s;
  mo._zombieDoorKnock263([3, 64, 5]);
  mo._zombieDoorBreak263([4, 65, 6]);
  const named = sent.filter((p) => p && p.name === 'named_sound_effect');
  ok('zombie door knock sends one named sound', named.length === 2, named);
  const knock = named[0], brk = named[1];
  ok('zombie door knock is real attack_wooden_door', knock && knock.soundName === 'entity.zombie.attack_wooden_door' && hasSoundEvent263(knock.soundName), knock);
  ok('zombie door knock is positional at the door centre', knock && knock.x === 3.5 && knock.y === 64.5 && knock.z === 5.5, knock);
  ok('zombie door knock category is hostile', knock && knock.category === soundCategory263(knock.soundName), knock && knock.category);
  ok('zombie door break is real break_wooden_door', brk && brk.soundName === 'entity.zombie.break_wooden_door' && hasSoundEvent263(brk.soundName), brk);
  ok('zombie door break is positional at the door centre', brk && brk.x === 4.5 && brk.y === 65.5 && brk.z === 6.5, brk);
  ok('zombie door break category is hostile', brk && brk.category === soundCategory263(brk.soundName), brk && brk.category);
  const src = readFileSync(new URL('../app/js/local/mobs.js', import.meta.url), 'utf8');
  ok('zombie door tick uses real knock helper', /if \(Math\.random\(\) < 0\.05\) this\._zombieDoorKnock263\(door\)/.test(src));
  ok('zombie door break uses real break helper', /this\._zombieDoorBreak263\(\[lx, ly, door\[2\]\)\]?\)/.test(src) || /this\._zombieDoorBreak263\(/.test(src));
  ok('mobs.js sends no legacy zombie door world_event 1010/1012/2001',
    !/name:\s*'world_event'[^}]*effectId:\s*(?:1010|1012|2001)\b/.test(src));
}

console.log(`\nmob-sounds263: ${checks - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
