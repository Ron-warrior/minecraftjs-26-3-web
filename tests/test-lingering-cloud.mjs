// Lingering potions: a real 26.3 area-effect cloud (radius 3, duration 600,
// waitTime 10, reapplicationDelay 20, radiusOnUse -0.5, effect duration scale
// 0.25) and the spectral enchant / spectral arrow item on the arrow path.
// The cloud helpers are bound to the fake server here; server.js wires the
// same module functions in item 3.
// Run: node tests/test-lingering-cloud.mjs
import { LocalServer } from '../app/js/local/server.js';
import { Mobs } from '../app/js/local/mobs.js';
import { getPotionEffects, liquidColor } from '../app/js/game/potionhelper.js';
import { spawnLingeringCloud263, lingeredTick263, lingeredPuff263 } from '../app/js/local/vanilla26/area-cloud263.js';

let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok  ', m); };
const item = (id, count = 1, damage = 0, nbt = null) => ({ id, count, damage, nbt });

// 1.8 potion damage values: 4 = poison (900 ticks), 12 = harming (instant)
const POISON = 4, HARMING = 12;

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
  s.stackSize = new Map(); s.maxDura = new Map([[261, 384]]);
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true };
  s.tickN = 100; s.bowDrawStart = 0; s.bowDrawSlot = 0;
  s.shots = new Map(); s.arrows = []; s.nextEid = 1000;
  s.potions = new Map(); s.lingered = new Map();
  s.dims = 1; s.dim = 0; s.hardcore = false;
  // item 3 cloud module functions (server.js delegates to the same functions)
  s.spawnLingeringCloud = (x, y, z, payload) => spawnLingeringCloud263(s, x, y, z, payload);
  s.lingeredPuff = (cl, n) => lingeredPuff263(s, cl, n);
  s.lingeredTick = () => lingeredTick263(s);
  s.rules = { keepInventory: false, showDeathMessages: true };
  s.wb = { damage: 0, buffer: 5 };
  s.drops = new Map(); s.disp = new Map();
  s.mobs = null;
  s.stats = {}; s.achs = new Set(); s.score = null;
  s.anvilEnchPairs = (it) => (it && it.nbt && it.nbt.ench ? it.nbt.ench.map((e) => [e.id, e.lvl]) : []);
  s.syncInventory = () => {}; s.markDirty = () => {};
  s.stat = () => {}; s.achUnlock = () => {}; s.onAcquire = () => {};
  s.spawnDrop = () => {};
  s.syncHopperWindows = () => {}; s.notifyRS = () => {};
  s.getBlock = () => 0;
  s.setBlock = () => {};
  s.blockDef = () => ({});
  s.isOpaqueCube = () => false;
  s.solidAt = () => false;
  s.addEffect = (id, dur, amp = 0) => {
    if (!s.effects) s.effects = new Map();
    s.effects.set(id, { duration: dur, amplifier: amp });
  };
  return s;
}
function withMobs(s) {
  s.seed = '42'; s.seedString = '42';
  const mobs = new Mobs(s);
  s.mobs = mobs;
  s.mobs.solidAt = () => false;
  return mobs;
}
function tick(s, n) { for (let i = 0; i < n; i++) { s.tickN++; s.lingeredTick(); } }

// ---- 1. payload reader ------------------------------------------------------
{
  const s = mkServer();
  const p = s.potionPayload(item(441, 1, POISON));
  assert(p.effects.length === 1 && p.effects[0].id === 19, 'poison payload has effect 19');
  assert(p.effects[0].duration === 900, 'poison payload keeps the 900-tick drink duration');
  assert(p.color === liquidColor(getPotionEffects(POISON)), 'payload colour is the potion liquid colour');
  const custom = s.potionPayload(item(441, 1, 0, { CustomPotionEffects: [{ Id: 7, Amplifier: 1, Duration: 300 }] }));
  assert(custom.effects[0].id === 7 && custom.effects[0].amplifier === 1, 'custom effects win over the damage value');
}

// ---- 2. throw leaves a lingering potion, not a splash ----------------------
{
  const s = mkServer();
  s.sinv.main[0] = item(441, 2, POISON);
  s.useHeldItem();
  const thrown = [...s.potions.values()][0];
  assert(!!thrown, 'the lingering potion is thrown');
  assert(thrown.lingering && thrown.lingering.effects[0].id === 19, 'the thrown potion carries the payload');
  assert(s.sinv.main[0] && s.sinv.main[0].count === 1, 'survival consumes one lingering potion');

  // impact: the cloud is created, not a splash
  s.mobs = { solidAt: () => true };
  s.potionsTick();
  assert(!s.potions.size, 'the thrown potion is gone on impact');
  const cloud = [...s.lingered.values()][0];
  assert(!!cloud, 'impact leaves an area-effect cloud');
  assert(cloud.r === 3, 'cloud radius is 3 blocks');
  assert(cloud.duration === 600, 'cloud lasts the 26.3 lingering duration of 600 ticks');
  assert(cloud.waitTime === 10, 'cloud wait time is 10 ticks');
  assert(cloud.reapplicationDelay === 20, 'cloud reapplication delay is 20 ticks');
  assert(cloud.radiusOnUse === -0.5, 'cloud radius shrinks by 0.5 on use');
  assert(Math.abs(cloud.radiusPerTick - (-3 / 600)) < 1e-12, 'cloud radius shrinks by -radius / duration per tick');
  assert(cloud.potionDurationScale === 0.25, 'lingering cloud applies effects at quarter duration');
  assert(cloud.color === liquidColor(getPotionEffects(POISON)), 'cloud keeps the potion colour');
  const spawn = s.sent.find((p) => p.name === 'spawn_entity_cloud');
  assert(!!spawn && spawn.entityId === cloud.id && spawn.radius === 3, 'cloud sends a spawn_entity_cloud packet');
  assert(spawn && spawn.name263 === 'minecraft:area_effect_cloud' && spawn.entity263 && spawn.entity263.id === 3 &&
    spawn.entity263.width === 6 && spawn.entity263.height === 0.5, 'cloud packet carries the real 26.3 area_effect_cloud entity data');
  assert(s.sent.some((p) => p.name === 'named_sound_effect' && p.soundName === 'entity.splash_potion.break'), 'cloud plays the 26.3 break sound event');
  const puffs = s.sent.filter((p) => p.name === 'world_particles' && p.particleId === 28);
  assert(puffs.length > 0, 'the cloud sends coloured potion particles (mobSpell)');
  const c = cloud.color;
  assert(puffs.every((p) => p.particle263 && (p.particle263.color === (c >>> 0) || p.particle263.color === 0xffffffff)) &&
    puffs.some((p) => p.particle263.color === (c >>> 0)),
    'the particle colour is the potion colour (waiting clouds mix the default -1 colour)');
  assert(puffs.every((p) => p.particles === 1 && p.offsetX === 0 && p.offsetY === 0 && p.offsetZ === 0),
    'each cloud particle is one exact local point packet (no 6-point ring packets)');
}

// ---- 3. the cloud affects a mob inside and re-applies while it stays -------
{
  const s = mkServer();
  s.pos.x = 50; s.pos.z = 50; // keep the player out of the cloud for the mob-only checks
  const mobs = withMobs(s);
  mobs.spawn(90, 0.5, 64, 0.5); // pig (not undead) at the cloud centre
  const m = [...mobs.list.values()][0];
  const cloud = s.spawnLingeringCloud(0.5, 64.5, 0.5, s.potionPayload(item(441, 1, POISON)));
  assert(s.lingered.size === 1, 'cloud registered');
  tick(s, 9);
  assert(!m.effects.has(19), 'no effect during the cloud wait time');
  assert(cloud.r === 3, 'radius does not shrink during the wait time');
  tick(s, 1);
  assert(m.effects.has(19), 'the mob inside the cloud gets poison after the wait time');
  assert(m.effects.get(19).duration === 225, 'poison lasts a quarter of the 900-tick drink duration (225 ticks)');
  assert(cloud.r < 2.6 && cloud.r > 2.4, 'radius shrinks by radiusPerTick and radiusOnUse on the first use');
  const first = m.effects.get(19).duration;
  tick(s, 19);
  assert(s.sent.some((p) => p.name === 'entity_metadata' && p.entityId === cloud.id && p.metadata && p.metadata[8] !== undefined),
    'cloud radius changes are synced to the client');
  tick(s, 1);
  assert(m.effects.get(19) && m.effects.get(19).duration >= first, 'the effect is re-applied while the mob stays inside');
  // the thrower standing in the cloud is affected too
  s.pos.x = 0.5; s.pos.y = 64; s.pos.z = 0.5;
  tick(s, 20);
  assert(s.effects.has(19), 'a player standing in the cloud gets the effect');
  // undead mobs are immune to poison in 26.3
  const s2 = mkServer();
  s2.pos.x = 50; s2.pos.z = 50;
  const mobs2 = withMobs(s2);
  mobs2.spawn(54, 0.5, 64, 0.5); // zombie
  const zm = [...mobs2.list.values()][0];
  s2.spawnLingeringCloud(0.5, 64.5, 0.5, s2.potionPayload(item(441, 1, POISON)));
  tick(s2, 20);
  assert(!zm.effects.has(19), 'an undead zombie does not get poison from the cloud');
}

// ---- 4. expiry: the cloud fades and applies nothing after -------------------
{
  const s = mkServer();
  s.pos.x = 50; s.pos.z = 50;
  const mobs = withMobs(s);
  mobs.spawn(90, 0.5, 64, 0.5);
  const m = [...mobs.list.values()][0];
  m.effects.clear();
  const cloud = s.spawnLingeringCloud(0.5, 64.5, 0.5, s.potionPayload(item(441, 1, POISON)));
  tick(s, 10);
  const dur = m.effects.get(19).duration;
  tick(s, cloud.duration + 5);
  assert(!s.lingered.size, 'the cloud is gone when its time is up');
  assert(s.sent.some((p) => p.name === 'entity_destroy' && p.entityIds && p.entityIds.includes(cloud.id)), 'the expired cloud is destroyed on the client');
  const after = m.effects.get(19);
  assert(!after || after.duration <= dur, 'the effect is not refreshed after the cloud expires');
}

// ---- 5. instant damage cloud hurts a mob ----------------------------------
{
  const s = mkServer();
  s.pos.x = 50; s.pos.z = 50;
  const mobs = withMobs(s);
  mobs.spawn(90, 0.5, 64, 0.5);
  const m = [...mobs.list.values()][0];
  const hp = m.health;
  s.spawnLingeringCloud(0.5, 64.5, 0.5, s.potionPayload(item(441, 1, HARMING)));
  tick(s, 10);
  assert(m.health < hp, 'a cloud of harming damages a living mob inside at half potency');
  // 26.3: instant damage heals undead instead of hurting them
  const s2 = mkServer();
  s2.pos.x = 50; s2.pos.z = 50;
  const mobs2 = withMobs(s2);
  mobs2.spawn(54, 0.5, 64, 0.5);
  const zm = [...mobs2.list.values()][0];
  zm.health = 10;
  s2.spawnLingeringCloud(0.5, 64.5, 0.5, s2.potionPayload(item(441, 1, HARMING)));
  tick(s2, 10);
  assert(zm.health === 13, 'harming heals an undead zombie by half potency (3)');
}

// ---- 6. stacking: payload equality ---------------------------------------
{
  const s = mkServer();
  const a = item(441, 1, POISON), b = item(441, 1, POISON), c = item(441, 1, 8);
  assert(s.sameStackData(a, b), 'two identical lingering potions merge');
  assert(!s.sameStackData(a, c), 'lingering potions with different effects do not merge');
  const custom = item(441, 1, 0, { CustomPotionEffects: [{ Id: 19, Amplifier: 0, Duration: 100 }] });
  const custom2 = item(441, 1, 0, { CustomPotionEffects: [{ Id: 19, Amplifier: 0, Duration: 200 }] });
  assert(!s.sameStackData(custom, custom2), 'lingering potions with different durations do not merge');
  s.sinv.main[1] = item(441, 1, POISON);
  s.addToPlayer(item(441, 2, POISON));
  assert(s.sinv.main[1].count === 3, 'addToPlayer merges only matching payloads');
}

// ---- 7. spectral arrows ---------------------------------------------------
{
  const s = mkServer();
  const shoot = (bowNbt, ammo) => {
    s.sent.length = 0;
    s.shots.clear();
    s.sinv.main[0] = { id: 261, count: 1, damage: 0, nbt: bowNbt };
    s.sinv.main[1] = ammo;
    s.bowDrawStart = s.tickN - 20; s.bowDrawSlot = 0;
    s.shootBow();
    return [...s.shots.values()][0];
  };
  const plain = shoot(null, item(262, 5));
  assert(plain && plain.spectral === false, 'a normal bow with a plain arrow is not spectral');
  const ench = shoot({ ench: [{ id: 200, lvl: 1 }] }, item(262, 5));
  assert(ench && ench.spectral === true, 'a bow with the spectral enchant fires a spectral arrow');
  const itemArrow = shoot(null, item(439, 5));
  assert(itemArrow && itemArrow.spectral === true, 'a spectral arrow item fired from a bow is spectral');

  // dispenser with spectral arrows
  const d = mkServer();
  d.disp.set('1,64,1', { slots: [item(439, 3)] });
  d.dispense(1, 64, 1, 23, 1); // 23 = dispenser, facing up
  const shot = [...d.shots.values()][0];
  assert(shot && shot.spectral === true, 'a dispenser loaded with spectral arrows fires a spectral arrow');
}
