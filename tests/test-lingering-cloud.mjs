// Lingering potions: a real area-effect cloud (radius 3, quarter of the drink
// duration, at least 5 s) that re-applies its effects once a second, and the
// spectral enchant / spectral arrow item on the arrow path.
// Run: node tests/test-lingering-cloud.mjs
import { LocalServer } from '../app/js/local/server.js';
import { Mobs } from '../app/js/local/mobs.js';
import { getPotionEffects, liquidColor } from '../app/js/game/potionhelper.js';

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
  assert(cloud.duration === 225, 'cloud lasts a quarter of the 900-tick potion (225 ticks)');
  assert(cloud.color === liquidColor(getPotionEffects(POISON)), 'cloud keeps the potion colour');
  const puffs = s.sent.filter((p) => p.name === 'world_particles' && p.particleId === 15);
  assert(puffs.length > 0, 'the cloud sends coloured potion particles (mobSpell)');
  const c = cloud.color;
  assert(puffs[0].offsetX === ((c >> 16) & 255) / 255 && puffs[0].offsetY === ((c >> 8) & 255) / 255,
    'the particle colour is the potion colour');
}

// ---- 3. the cloud affects a mob inside and re-applies while it stays -------
{
  const s = mkServer();
  const mobs = withMobs(s);
  mobs.spawn(54, 0.5, 64, 0.5); // zombie at the cloud centre
  const m = [...mobs.list.values()][0];
  const cloud = s.spawnLingeringCloud(0.5, 64.5, 0.5, s.potionPayload(item(441, 1, POISON)));
  assert(s.lingered.size === 1, 'cloud registered');
  tick(s, 20);
  assert(m.effects.has(19), 'the mob inside the cloud gets poison');
  const first = m.effects.get(19).duration;
  tick(s, 20);
  assert(m.effects.get(19) && m.effects.get(19).duration >= first, 'the effect is re-applied while the mob stays inside');
  // the thrower standing in the cloud is affected too
  s.pos.x = 0.5; s.pos.y = 64; s.pos.z = 0.5;
  tick(s, 20);
  assert(s.effects.has(19), 'a player standing in the cloud gets the effect');
}

// ---- 4. expiry: the cloud fades and applies nothing after -------------------
{
  const s = mkServer();
  const mobs = withMobs(s);
  mobs.spawn(54, 0.5, 64, 0.5);
  const m = [...mobs.list.values()][0];
  m.effects.clear();
  const cloud = s.spawnLingeringCloud(0.5, 64.5, 0.5, s.potionPayload(item(441, 1, POISON)));
  tick(s, 20);
  const dur = m.effects.get(19).duration;
  tick(s, cloud.duration + 5);
  assert(!s.lingered.size, 'the cloud is gone when its time is up');
  const after = m.effects.get(19);
  assert(!after || after.duration <= dur, 'the effect is not refreshed after the cloud expires');
}

// ---- 5. instant damage cloud hurts a mob ----------------------------------
{
  const s = mkServer();
  const mobs = withMobs(s);
  mobs.spawn(54, 0.5, 64, 0.5);
  const m = [...mobs.list.values()][0];
  const hp = m.health;
  s.spawnLingeringCloud(0.5, 64.5, 0.5, s.potionPayload(item(441, 1, HARMING)));
  tick(s, 20);
  assert(m.health < hp, 'a cloud of harming damages the mob inside');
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
