// 26.3 brewing: the new trial-chamber potion effects (infested 31, oozing 32,
// weaving 33, wind_charged 34) and slow falling / turtle master are real.
// Tests cover the potion effect table, potion payloads and clouds, and the
// actual hurt/death trigger helpers wired into the server and Mobs.
// Run: node tests/test-brewing-effects263.mjs
import { LocalServer } from '../app/js/local/server.js';
import { Mobs } from '../app/js/local/mobs.js';
import { getPotionEffects, potionDamageFor } from '../app/js/game/potionhelper.js';
import {
  EFFECT_INFESTED, EFFECT_OOZING, EFFECT_WEAVING, EFFECT_WIND_CHARGED,
  SILVERFISH_TYPE, SLIME_TYPE, COBWEB_BLOCK_STATE,
  applyInfestedOnHurt, applyOozingOnDeath, applyWeavingOnDeath,
  applyWindChargedOnDeath, applyDeathEffects,
} from '../app/js/local/vanilla/potion-effects263.js';

let checks = 0, fails = 0;
const ok = (name, cond, detail = '') => {
  checks++;
  if (cond) console.log('ok   ' + name);
  else { fails++; console.log('FAIL ' + name + (detail ? ': ' + detail : '')); }
};
const item = (id, count = 1, damage = 0, nbt = null) => ({ id, count, damage, nbt });

// ---------------------------------------------------------------- 1. effects table
{
  const eff = (name) => getPotionEffects(potionDamageFor(name));
  const ids = (name) => eff(name).map((e) => e.id);
  ok('infested potion has effect 31', ids('infested').includes(EFFECT_INFESTED), JSON.stringify(ids('infested')));
  ok('oozing potion has effect 32', ids('oozing').includes(EFFECT_OOZING), JSON.stringify(ids('oozing')));
  ok('weaving potion has effect 33', ids('weaving').includes(EFFECT_WEAVING), JSON.stringify(ids('weaving')));
  ok('wind_charged potion has effect 34', ids('wind_charged').includes(EFFECT_WIND_CHARGED), JSON.stringify(ids('wind_charged')));
  ok('infested lasts 3:00 (3600 ticks)', eff('infested')[0]?.duration === 3600, String(eff('infested')[0]?.duration));
  ok('oozing lasts 3:00 (3600 ticks)', eff('oozing')[0]?.duration === 3600, String(eff('oozing')[0]?.duration));
  ok('weaving lasts 3:00 (3600 ticks)', eff('weaving')[0]?.duration === 3600, String(eff('weaving')[0]?.duration));
  ok('wind_charged lasts 3:00 (3600 ticks)', eff('wind_charged')[0]?.duration === 3600, String(eff('wind_charged')[0]?.duration));
  ok('slow_falling potion has effect 28 for 1:30 (1800)', eff('slow_falling').length === 1 && eff('slow_falling')[0].id === 28 && eff('slow_falling')[0].duration === 1800, JSON.stringify(eff('slow_falling')));
  ok('long_slow_falling lasts 4:00 (4800)', eff('long_slow_falling')[0]?.duration === 4800, JSON.stringify(eff('long_slow_falling')));
  const tm = eff('turtle_master');
  ok('turtle_master has slowness IV and resistance III for 0:20',
    tm.length === 2 && tm.some((e) => e.id === 2 && e.amplifier === 3 && e.duration === 400) &&
    tm.some((e) => e.id === 11 && e.amplifier === 2 && e.duration === 400), JSON.stringify(tm));
  const tmLong = eff('long_turtle_master');
  ok('long_turtle_master lasts 0:40 (800)', tmLong.length === 2 && tmLong.every((e) => e.duration === 800), JSON.stringify(tmLong));
  const tmStrong = eff('strong_turtle_master');
  ok('strong_turtle_master has slowness VI and resistance IV',
    tmStrong.some((e) => e.id === 2 && e.amplifier === 5) && tmStrong.some((e) => e.id === 11 && e.amplifier === 3), JSON.stringify(tmStrong));
  const splash = getPotionEffects(potionDamageFor('infested', { splash: true }));
  ok('splash infested keeps effect 31 with vanilla 0.75 duration scaling', splash[0]?.id === EFFECT_INFESTED && splash[0]?.duration === Math.round(3600 * 0.75 + 0.5), JSON.stringify(splash));
}

// ---------------------------------------------------------------- 2. server payload paths
function mkServer() {
  const s = Object.create(LocalServer.prototype);
  s.game = { username: 'Test', heldSlot: 0, gameMode: 0, player: { invulnerable: false } };
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.gameMode = 0; s.difficulty = 2;
  s.health = 20; s.food = 20; s.sat = 5; s.exhaustion = 0;
  s.effects = new Map();
  s.hurtCd = 0; s.blockT = 0; s.burnT = 0;
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.stackSize = new Map(); s.maxDura = new Map();
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true };
  s.tickN = 100; s.bowDrawStart = 0; s.bowDrawSlot = 0;
  s.shots = new Map(); s.arrows = []; s.nextEid = 1000;
  s.potions = new Map(); s.lingered = new Map();
  s.dims = 1; s.dim = 0; s.hardcore = false;
  s.rules = { keepInventory: false, showDeathMessages: true };
  s.wb = { damage: 0, buffer: 5 };
  s.drops = new Map(); s.disp = new Map();
  s.mobs = null;
  s.stats = {}; s.achs = new Set(); s.score = null;
  s.syncInventory = () => {}; s.markDirty = () => {};
  s.stat = () => {}; s.achUnlock = () => {}; s.onAcquire = () => {};
  s.spawnDrop = () => {};
  s.syncHopperWindows = () => {}; s.notifyRS = () => {};
  s.getBlock = () => 0;
  s.setBlock = () => {};
  s.blockDef = () => ({});
  s.isOpaqueCube = () => false;
  s.solidAt = () => false;
  s.addFx = (id, dur, amp = 0) => {
    if (!s.effects) s.effects = new Map();
    s.effects.set(id, { duration: dur, amplifier: amp });
    s.send({ name: 'entity_effect', entityId: 1, effectId: id, amplifier: amp, duration: dur, hideParticles: false });
  };
  s.addEffect = s.addFx;
  return s;
}
function withMobs(s) {
  s.seed = '42'; s.seedString = '42';
  const mobs = new Mobs(s);
  s.mobs = mobs;
  s.mobs.solidAt = () => false;
  return mobs;
}

{
  const s = mkServer();
  const p = s.potionPayload(item(373, 1, potionDamageFor('infested')));
  ok('potionPayload reads infested as effect 31', p.effects.length === 1 && p.effects[0].id === EFFECT_INFESTED, JSON.stringify(p.effects));
  ok('potionPayload keeps the 3600-tick duration', p.effects[0].duration === 3600);
  const wp = s.potionPayload(item(373, 1, potionDamageFor('oozing')));
  ok('potionPayload reads oozing as effect 32', wp.effects[0]?.id === EFFECT_OOZING);
  const wv = s.potionPayload(item(373, 1, potionDamageFor('weaving')));
  ok('potionPayload reads weaving as effect 33', wv.effects[0]?.id === EFFECT_WEAVING);
  const wc = s.potionPayload(item(373, 1, potionDamageFor('wind_charged')));
  ok('potionPayload reads wind_charged as effect 34', wc.effects[0]?.id === EFFECT_WIND_CHARGED);
  ok('custom effects still win over the damage value', s.potionPayload(item(373, 1, 0, { CustomPotionEffects: [{ Id: 7, Amplifier: 1, Duration: 300 }] })).effects[0].id === 7);
}

{
  // drink a newly brewed potion: the effect lands on the player
  const s = mkServer();
  ok('drinking an infested potion is accepted', s.drink(item(373, 1, potionDamageFor('infested'))) === true);
  ok('drinking applies infested (31) to the player', s.effects.get(EFFECT_INFESTED)?.duration === 3600, JSON.stringify([...s.effects]));
  const s2 = mkServer();
  s2.drink(item(373, 1, potionDamageFor('oozing')));
  ok('drinking applies oozing (32) to the player', s2.effects.has(EFFECT_OOZING));
  const s3 = mkServer();
  s3.drink(item(373, 1, potionDamageFor('weaving')));
  ok('drinking applies weaving (33) to the player', s3.effects.has(EFFECT_WEAVING));
  const s4 = mkServer();
  s4.drink(item(373, 1, potionDamageFor('wind_charged')));
  ok('drinking applies wind_charged (34) to the player', s4.effects.has(EFFECT_WIND_CHARGED));
}

{
  // splash potion of wind_charged hits the player standing in it
  const s = mkServer();
  s.splashApply(0.5, 64.5, 0.5, potionDamageFor('wind_charged', { splash: true }));
  ok('splash potion applies wind_charged (34) to the player', s.effects.has(EFFECT_WIND_CHARGED), JSON.stringify([...s.effects]));
}

{
  // lingering cloud of oozing applies the effect to mobs and the player
  const s = mkServer();
  const mobs = withMobs(s);
  mobs.spawn(54, 0.5, 64, 0.5);
  const m = [...mobs.list.values()][0];
  m.effects.clear();
  s.spawnLingeringCloud(0.5, 64.5, 0.5, s.potionPayload(item(441, 1, potionDamageFor('oozing'))));
  for (let i = 0; i < 20; i++) { s.tickN++; s.lingeredTick(); }
  ok('a lingering oozing cloud gives oozing (32) to a mob inside', m.effects.has(EFFECT_OOZING));
  ok('a lingering oozing cloud gives oozing (32) to the player inside', s.effects.has(EFFECT_OOZING));
}

// ---------------------------------------------------------------- 3. trigger helpers
{
  // infested: chance 10% per level, 1-2 silverfish
  const spawned = [];
  const fake = {
    mobs: {
      list: new Map(),
      spawn(type, x, y, z) { const m = { id: 100 + spawned.length, type, x, y, z, health: 8, vx: 0, vy: 0, vz: 0 }; spawned.push(m); return m; },
    },
    getBlock: () => 0,
  };
  const entity = { x: 0.5, y: 64, z: 0.5 };
  let seq = [0, 0.2]; // pass chance, then "2 silverfish"
  const n2 = applyInfestedOnHurt(fake, entity, { amplifier: 0 }, () => seq.shift());
  ok('infested passes its 10% roll and spawns 1-2 silverfish', n2 === 2 && spawned.length === 2 && spawned.every((m) => m.type === SILVERFISH_TYPE), 'n=' + n2 + ' spawned=' + spawned.length);
  spawned.length = 0;
  const n0 = applyInfestedOnHurt(fake, entity, { amplifier: 0 }, () => 0.99);
  ok('infested fails its chance roll and spawns nothing', n0 === 0 && spawned.length === 0);
  seq = [0.15, 0.8];
  const n1 = applyInfestedOnHurt(fake, entity, { amplifier: 1 }, () => seq.shift());
  ok('infested II has a 20% chance (0.15 passes) and can spawn one', n1 === 1 && spawned.length === 1);
  spawned.length = 0;
  const nHigh = applyInfestedOnHurt(fake, entity, { amplifier: 0 }, () => 0.15);
  ok('a 0.15 roll fails at level I (10%)', nHigh === 0);
  ok('infested helper tolerates a missing mobs table', applyInfestedOnHurt({}, entity, { amplifier: 0 }, () => 0) === 0);
}

{
  // oozing: exactly two slimes on death
  const spawned = [];
  const fake = {
    mobs: {
      list: new Map(),
      spawn(type, x, y, z) { const m = { id: 50 + spawned.length, type, x, y, z, health: 4, vx: 0, vy: 0, vz: 0 }; spawned.push(m); return m; },
    },
    getBlock: () => 0,
  };
  const n = applyOozingOnDeath(fake, { x: 2.5, y: 64, z: 3.5 }, { amplifier: 0 });
  ok('oozing spawns two slimes on death', n === 2 && spawned.length === 2 && spawned.every((m) => m.type === SLIME_TYPE), 'n=' + n);
  ok('the two slimes spawn near the death spot', spawned.every((m) => Math.abs(m.x - 2.5) <= 0.5 && Math.abs(m.z - 3.5) <= 0.5 && m.y === 64));
}

{
  // weaving: places cobweb only in air cells around the death spot
  const world = new Map();
  const placed = [];
  const solid = '1,64,0';
  world.set(solid, 1 << 4); // stone at +x neighbour
  const fake = {
    getBlock: (x, y, z) => (world.has(`${x},${y},${z}`) ? world.get(`${x},${y},${z}`) : 0),
    setBlock: (x, y, z, state) => { placed.push({ x, y, z, state }); world.set(`${x},${y},${z}`, state); return true; },
  };
  const n = applyWeavingOnDeath(fake, { x: 0.5, y: 64, z: 0.5 }, { amplifier: 0 });
  ok('weaving places cobwebs around the death position', n > 0 && placed.length === n, 'n=' + n);
  ok('weaving uses the cobweb block state', placed.every((p) => p.state === COBWEB_BLOCK_STATE));
  ok('weaving never replaces an existing solid block', !placed.some((p) => p.x === 1 && p.y === 64 && p.z === 0));
  ok('weaving only fills air cells', placed.every((p) => world.get(`${p.x},${p.y},${p.z}`) === COBWEB_BLOCK_STATE));
  ok('weaving places cobwebs on the cardinal neighbours', [[-1, 0, 0], [0, 0, 1], [0, 0, -1]].every(([dx, dy, dz]) => placed.some((p) => p.x === dx && p.y === 64 + dy && p.z === dz)));
}

{
  // wind_charged: pushes and lightly hurts entities within 4 blocks, not far ones
  const near = { id: 1, x: 2.5, y: 64, z: 0.5, health: 10, vx: 0, vy: 0, vz: 0 };
  const far = { id: 2, x: 20.5, y: 64, z: 0.5, health: 10, vx: 0, vy: 0, vz: 0 };
  const hurtCalls = [];
  const sent = [];
  const fake = {
    health: 20,
    pos: { x: 0.5, y: 64, z: 0.5 },
    send: (p) => sent.push(p),
    mobs: {
      list: new Map([[1, near], [2, far]]),
      hurt(id, dmg) { hurtCalls.push([id, dmg]); const m = this.list.get(id); if (m) m.health -= dmg; },
    },
  };
  const n = applyWindChargedOnDeath(fake, { id: 999, x: 0.5, y: 64, z: 0.5 }, { amplifier: 0 });
  ok('wind_charged affects nearby mobs and the nearby player', n >= 2, 'n=' + n);
  ok('wind_charged pushes the nearby mob away and up', near.vx > 0 && near.vy > 0, JSON.stringify(near));
  ok('wind_charged does not touch the far mob', far.vx === 0 && far.vy === 0);
  ok('wind_charged hurts a nearby mob', hurtCalls.some(([id]) => id === 1) && !hurtCalls.some(([id]) => id === 2));
  ok('wind_charged pushes the client player with an entity_velocity packet', sent.some((p) => p.name === 'entity_velocity' && p.entityId === 1));
}

{
  // applyDeathEffects dispatches all three death effects that are present
  const calls = [];
  const fake = {
    mobs: {
      list: new Map(),
      spawn(type, x, y, z) { calls.push(['spawn', type]); return { id: 1, x, y, z, health: 4, vx: 0, vy: 0, vz: 0 }; },
      hurt() {},
    },
    pos: { x: 0.5, y: 64, z: 0.5 },
    health: 20,
    send() {},
    getBlock: () => 0,
    setBlock: (x, y, z, state) => { calls.push(['setBlock', state]); return true; },
  };
  const effects = new Map([[EFFECT_OOZING, { duration: 100, amplifier: 0 }], [EFFECT_WEAVING, { duration: 100, amplifier: 0 }], [EFFECT_WIND_CHARGED, { duration: 100, amplifier: 0 }]]);
  const res = applyDeathEffects(fake, { x: 0.5, y: 64, z: 0.5 }, effects);
  ok('applyDeathEffects reports two slimes, cobwebs and wind', res.slimes === 2 && res.webs > 0 && res.wind >= 1, JSON.stringify(res));
  ok('applyDeathEffects actually spawned slimes and placed webs', calls.filter((c) => c[0] === 'spawn').length === 2 && calls.some((c) => c[0] === 'setBlock' && c[1] === COBWEB_BLOCK_STATE));
  const empty = applyDeathEffects(fake, { x: 0.5, y: 64, z: 0.5 }, new Map());
  ok('applyDeathEffects ignores a holder with no death effects', empty.slimes === 0 && empty.webs === 0 && empty.wind === 0);
  const onlyInfested = applyDeathEffects(fake, { x: 0.5, y: 64, z: 0.5 }, new Map([[EFFECT_INFESTED, { duration: 100, amplifier: 0 }]]));
  ok('infested alone does not run death effects', onlyInfested.slimes === 0 && onlyInfested.webs === 0 && onlyInfested.wind === 0);
}

// ---------------------------------------------------------------- 4. real Mobs integration
{
  // hurt a real mob that holds infested: silverfish spawn into the mobs list
  const s = mkServer();
  const mobs = withMobs(s);
  mobs.spawn(54, 0.5, 64, 0.5); // zombie
  const m = [...mobs.list.values()][0];
  m.effects.set(EFFECT_INFESTED, { duration: 3600, amplifier: 0 });
  const before = mobs.list.size;
  const realRandom = Math.random;
  Math.random = () => 0;
  try {
    mobs.hurt(m.id, 1, 1.5, 0.5);
  } finally {
    Math.random = realRandom;
  }
  const silverfish = [...mobs.list.values()].filter((x) => x.type === SILVERFISH_TYPE);
  ok('a real mob hurt with infested spawns silverfish into the mob list', mobs.list.size > before && silverfish.length >= 1, 'before=' + before + ' now=' + mobs.list.size);
}

{
  // real mob death with oozing spawns two slimes
  const s = mkServer();
  const mobs = withMobs(s);
  mobs.spawn(54, 0.5, 64, 0.5);
  const m = [...mobs.list.values()][0];
  m.effects.set(EFFECT_OOZING, { duration: 3600, amplifier: 0 });
  const beforeSlimes = [...mobs.list.values()].filter((x) => x.type === SLIME_TYPE).length;
  mobs.kill(m.id);
  const afterSlimes = [...mobs.list.values()].filter((x) => x.type === SLIME_TYPE).length;
  ok('a real mob killed with oozing spawns two slimes', afterSlimes - beforeSlimes === 2, 'delta=' + (afterSlimes - beforeSlimes));
}

{
  // real mob death with weaving writes cobwebs through the server setBlock
  const s = mkServer();
  const writes = [];
  s.getBlock = () => 0;
  s.setBlock = (x, y, z, state) => { writes.push({ x, y, z, state }); return true; };
  const mobs = withMobs(s);
  mobs.spawn(54, 0.5, 64, 0.5);
  const m = [...mobs.list.values()][0];
  m.effects.set(EFFECT_WEAVING, { duration: 3600, amplifier: 0 });
  mobs.kill(m.id);
  ok('a real mob killed with weaving places cobweb blocks', writes.length > 0 && writes.every((w) => w.state === COBWEB_BLOCK_STATE), 'writes=' + writes.length);
}

{
  // real mob death with wind_charged pushes a neighbouring mob
  const s = mkServer();
  const mobs = withMobs(s);
  mobs.spawn(54, 0.5, 64, 0.5);
  mobs.spawn(54, 3.5, 64, 0.5);
  const list = [...mobs.list.values()];
  const dying = list[0], neighbour = list[1];
  dying.effects.set(EFFECT_WIND_CHARGED, { duration: 3600, amplifier: 0 });
  neighbour.health = 100;
  const vx0 = neighbour.vx || 0;
  mobs.kill(dying.id);
  ok('a real mob killed with wind_charged pushes a nearby mob', (neighbour.vx || 0) !== vx0 && (neighbour.vx || 0) > 0, 'vx0=' + vx0 + ' vx=' + neighbour.vx);
}

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
