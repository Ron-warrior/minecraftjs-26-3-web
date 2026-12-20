// Server wiring for the 39 added 26.3 mobs:
//   * Bogged poison arrows (fireArrow poison flag -> Poison on hit, player+mob)
//   * AI state persistence: saved mobs keep the added-mob AI fields across
//     the server pack/restore round trip (listMobsForPack -> restore + apply).
// Run: node tests/test-server-mob263.mjs
import { LocalServer, packMobAI263, applyMobAI263, MOB_AI_PERSIST_KEYS263 } from '../app/js/local/server.js';
import { Mobs } from '../app/js/local/mobs.js';
import { newEffects } from '../app/js/local/vanilla/effects.js';

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
}

function mkServer() {
  const s = Object.create(LocalServer.prototype);
  s.game = { username: 'Test', heldSlot: 0, gameMode: 0, player: { invulnerable: false } };
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.playSoundEvent263 = () => {};
  s.gameMode = 0; s.difficulty = 2;
  s.health = 20; s.food = 20; s.sat = 5; s.exhaustion = 0;
  s.effects = newEffects();
  s.hurtCd = 0; s.blockT = 0; s.burnT = 0;
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.stackSize = new Map(); s.maxDura = new Map([[261, 384]]);
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true };
  s.tickN = 100; s.time = 18000;
  s.shots = new Map(); s.arrows = []; s.nextEid = 1000;
  s.dims = 1; s.dim = 0; s.hardcore = false;
  s.xpLevel = 0; s.xpBar = 0; s.xpTotal = 0;
  s.rules = { keepInventory: false, showDeathMessages: true, doMobSpawning: false, doMobLoot: true, doMobGriefing: true, mobGriefing: true, doEntityDrops: true };
  s.wb = { damage: 0, buffer: 5 };
  s.drops = new Map(); s.disp = new Map();
  s.mobs = null; s.chunks = new Map(); s.chunks.has = () => true; s.chunks.get = () => null; s.chunkAt = () => null;
  s.key = (cx, cz) => s.dim + ':' + cx + ',' + cz;
  s.stats = {}; s.achs = new Set(); s.score = null; s.time = 18000;
  s.syncInventory = () => {}; s.markDirty = () => {};
  s.stat = () => {}; s.achUnlock = () => {}; s.onAcquire = () => {};
  s.spawnDrop = () => 0; s.syncHopperWindows = () => {}; s.notifyRS = () => {};
  s.getBlock = () => 0; s.setBlock = () => {};
  s.blockDef = () => ({});
  s.isOpaqueCube = () => false;
  s.solidAt = () => false;
  s.seed = '42'; s.seedString = '42';
  s.mobs = new Mobs(s);
  s.mobs.solidAt = () => false;
  return s;
}

// ---- 1. fireArrow carries the bogged poison flag ----------------------------
{
  const s = mkServer();
  const a = s.fireArrow({ x: 0.5, y: 64.5, z: 0.5, dx: 0, dy: 0, dz: 1, speed: 1.6, inaccuracy: 0, baseDamage: 2, fromPlayer: false, owner: 77, poison: 200 });
  ok('fireArrow keeps poison ticks', a.poison === 200, String(a.poison));
  const plain = s.fireArrow({ x: 0.5, y: 64.5, z: 0.5, dx: 0, dy: 0, dz: 1, speed: 1.6, inaccuracy: 0, baseDamage: 2, fromPlayer: false, owner: 77 });
  ok('plain arrow poison defaults 0', plain.poison === 0, String(plain.poison));
  // stuck arrow persistence keeps the poison flag
  const packed = s.packArrow(a.id, a);
  ok('packArrow keeps poison', packed.poison === 200, String(packed.poison));
  const s2 = mkServer();
  s2.restoreArrow(packed);
  ok('restoreArrow keeps poison', s2.shots.get(a.id)?.poison === 200, JSON.stringify(s2.shots.get(a.id)));
}

// ---- 2. poison arrow hits the player: Poison I 200 ticks -------------------
{
  const s = mkServer();
  s.damage = (n, cause, atk) => { s.lastHit = { n, cause, atk }; s.health -= n; };
  s.pos = { x: 0.5, y: 64, z: 3.5, yaw: 0, pitch: 0, onGround: true };
  s.fireArrow({ x: 0.5, y: 64.5, z: 0.5, dx: 0, dy: 0, dz: 1, speed: 1.6, inaccuracy: 0, baseDamage: 2, fromPlayer: false, owner: 125, poison: 200 });
  for (let i = 0; i < 8 && s.shots.size; i++) s.shotsTick();
  ok('bogged arrow hit the player', s.shots.size === 0 && !!s.lastHit && s.lastHit.cause === 'arrow', JSON.stringify(s.lastHit));
  const e = s.effects.get(19);
  ok('bogged arrow applies Poison (effect 19, 200 ticks, amp 0)', !!e && e.duration === 200 && (e.amplifier || 0) === 0, JSON.stringify(e));
  ok('bogged poison arrow does not add Slowness', !s.effects.has(2), JSON.stringify([...s.effects.keys()]));
  ok('bogged arrow still deals damage', s.health < 20, String(s.health));
}
// stray slowness still works on its own
{
  const s = mkServer();
  s.damage = (n) => { s.health -= n; };
  s.pos = { x: 0.5, y: 64, z: 3.5, yaw: 0, pitch: 0, onGround: true };
  s.fireArrow({ x: 0.5, y: 64.5, z: 0.5, dx: 0, dy: 0, dz: 1, speed: 1.6, inaccuracy: 0, baseDamage: 2, fromPlayer: false, owner: 111, slow: true });
  for (let i = 0; i < 8 && s.shots.size; i++) s.shotsTick();
  const sl = s.effects.get(2);
  ok('stray arrow still applies Slowness I 600 ticks', !!sl && sl.duration === 600, JSON.stringify(sl));
  ok('stray arrow adds no poison', !s.effects.has(19));
}
// poison arrow hits a mob too (EntityArrow effect applies to any living target)
{
  const s = mkServer();
  const m = s.mobs.spawn(54, 0.5, 64, 3.5);
  s.fireArrow({ x: 0.5, y: 64.5, z: 0.5, dx: 0, dy: 0, dz: 1, speed: 3, inaccuracy: 0, poison: 200, fromPlayer: true });
  for (let i = 0; i < 6 && s.shots.size; i++) s.shotsTick();
  const e = m.effects.get(19);
  ok('poison arrow applies Poison to a hit mob', !!e && e.duration === 200 && (e.amplifier || 0) === 0, JSON.stringify(e));
}

// ---- 3. added-mob AI state save/load round trip -----------------------------
{
  const s = mkServer();
  const mobs = s.mobs;
  const states = [
    [122, { rolled: true, rollCd: 35, scuteCd: 120, aiT: 12, aiState: 'rolled' }],
    [137, { horns: false, hornBreak: 1, ramCd: 40, aiState: 'ram', headbutts: 2 }],
    [149, { aiState: 'digging', aiT: 55, digCd: 20, lastSeed: 6259, lastSeedBiome: 'jungle', digs: 3 }],
    [155, { aiState: 2, aiT: 30, aiCd: 45, aiAnger: 3 }],
    [126, { aiCd: 60, leapCd: 80 }],
    [121, { aiState: 'carry', aiT: 10, carriedItem: { id: 4, count: 1 }, wp: { x: 1, y: 2, z: 3 }, wpT: 9 }],
  ];
  const live = [];
  for (const [type, st] of states) {
    const m = mobs.spawn(type, 8.5, 64, 8.5);
    Object.assign(m, st);
    live.push({ m, type, st });
  }
  const fake = { dim: 0, mobs, savedMobs: new Map() };
  const packed = LocalServer.prototype.listMobsForPack.call(fake, fake);
  ok('listMobsForPack packs every live added mob', packed.length === states.length, String(packed.length));
  ok('every packed added mob has ai263 state', packed.every((o) => o && o.ai263 && typeof o.ai263 === 'object'));
  const json = JSON.parse(JSON.stringify(packed));
  // restore into a fresh server/mobs instance (same chunk stream path)
  const s2 = mkServer();
  let restoredOk = true, restoredDetail = [];
  for (let i = 0; i < json.length; i++) {
    const o = json[i];
    const m2 = s2.mobs.restoreMob(o);
    applyMobAI263(m2, o);
    const src = live[i].st;
    for (const [k, v] of Object.entries(src)) {
      const got = m2[k];
      const same = v && typeof v === 'object'
        ? JSON.stringify(got) === JSON.stringify(v)
        : got === v;
      if (!same) { restoredOk = false; restoredDetail.push(`${live[i].type}.${k}: got ${JSON.stringify(got)} want ${JSON.stringify(v)}`); }
    }
    if (m2.type !== live[i].type) { restoredOk = false; restoredDetail.push(`type ${m2.type} != ${live[i].type}`); }
  }
  ok('added-mob AI state survives save/load round trip', restoredOk, restoredDetail.join(' | '));
  // defaults still ran on restore (spawn() default fields exist on restored mobs)
  const s3 = mkServer();
  const arm = s3.mobs.restoreMob(json[0]);
  applyMobAI263(arm, json[0]);
  ok('restoreMob still runs spawn defaults', typeof arm.rolled === 'boolean' && arm.type === 122 && arm.maxHp > 0, JSON.stringify({ rolled: arm.rolled, type: arm.type, maxHp: arm.maxHp }));
  // old saves without ai263 restore cleanly
  const oldPacked = { ...json[0] };
  delete oldPacked.ai263;
  const s4 = mkServer();
  let oldOk = true;
  try {
    const m4 = s4.mobs.restoreMob(oldPacked);
    applyMobAI263(m4, oldPacked);
    oldOk = m4 && m4.type === 122;
  } catch { oldOk = false; }
  ok('old saves without ai263 still restore (defaults apply)', oldOk);
  // legacy mobs are not given added-mob AI state
  const zombie = mobs.spawn(54, 3.5, 64, 3.5);
  const pz = packMobAI263(zombie, mobs.packMob(zombie));
  ok('legacy mob pack keeps no added-mob ai263 blob', !('ai263' in pz));
  ok('persist key list includes core AI fields', ['aiState', 'aiT', 'aiCd', 'aiCd2', 'aiVar', 'aiX', 'aiZ', 'aiAnger'].every((k) => MOB_AI_PERSIST_KEYS263.includes(k)));
}

console.log(`server-mob263: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
