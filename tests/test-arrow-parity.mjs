// Bow and arrow parity: vanilla charge curve, the 1..6 damage table, Power,
// Punch, Flame, Infinity, crits, one flight path for bows/skeletons/
// dispensers, tipped + spectral arrows, and the generic effects map.
// Numbers: Java 1.8.9 and 1.21 agree (see app/js/local/vanilla/arrow.js).
// Run: node tests/test-arrow-parity.mjs
import { LocalServer } from '../app/js/local/server.js';
import { Mobs } from '../app/js/local/mobs.js';
import * as A from '../app/js/local/vanilla/arrow.js';
import { newEffects, addEffect, tickEffects, packEffects, unpackEffects } from '../app/js/local/vanilla/effects.js';
import { getPotionEffects } from '../app/js/game/potionhelper.js';

let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok  ', m); };
const near = (a, b, eps, m) => assert(Math.abs(a - b) <= eps, `${m} (got ${a}, want ${b})`);
const item = (id, count = 1, damage = 0) => ({ id, count, damage, nbt: null });
const bow = (ench) => ({ id: 261, count: 1, damage: 0, nbt: ench ? { ench } : null });

function mkServer() {
  const s = Object.create(LocalServer.prototype);
  s.game = { username: 'Test', heldSlot: 0, gameMode: 0, player: { invulnerable: false } };
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.gameMode = 0; s.difficulty = 2;
  s.health = 20; s.food = 20; s.sat = 5; s.exhaustion = 0;
  s.effects = newEffects();
  s.hurtCd = 0; s.blockT = 0; s.burnT = 0;
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.stackSize = new Map(); s.maxDura = new Map([[261, 384]]);
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true };
  s.tickN = 100; s.bowDrawStart = 0; s.bowDrawSlot = 0;
  s.shots = new Map(); s.arrows = []; s.nextEid = 1000;
  s.dims = 1; s.dim = 0; s.hardcore = false;
  s.xpLevel = 0; s.xpBar = 0; s.xpTotal = 0;
  s.rules = { keepInventory: false, showDeathMessages: true };
  s.wb = { damage: 0, buffer: 5 };
  s.drops = new Map();
  s.disp = new Map();
  s.mobs = null;
  s.stats = {}; s.achs = new Set(); s.score = null;
  s.anvilEnchPairs = (it) => (it && it.nbt && it.nbt.ench ? it.nbt.ench.map((e) => [e.id, e.lvl]) : []);
  s.syncInventory = () => {}; s.markDirty = () => {};
  s.stat = () => {}; s.achUnlock = () => {}; s.onAcquire = () => {};
  s.spawnDrop = () => {};
  s.syncHopperWindows = () => {}; s.notifyRS = () => {};
  s.getBlock = () => 0;
  s.blockDef = () => ({});
  s.isOpaqueCube = () => false;
  s.solidAt = () => false;
  return s;
}
function withMobs(s) {
  s.seed = '42'; s.seedString = '42';
  const mobs = new Mobs(s);
  s.mobs = mobs;
  s.mobs.solidAt = () => false;
  s.setBlock = () => {};
  s.onAcquire = () => {};
  return mobs;
}
function shootAt(s, ticks, arrows) {
  // hold the bow for `ticks` then release
  s.tickN = 1000;
  s.bowDrawStart = 1000 - ticks;
  s.bowDrawSlot = 0;
  s.shootBow();
  return arrows ? [...s.shots.values()] : null;
}

// ---- 1. charge curve --------------------------------------------------------
assert(A.bowCharge(0) === 0, 'charge at 0 ticks is 0');
near(A.bowCharge(2), 0.07, 1e-9, 'charge at 2 ticks is 0.07 (aborts)');
assert(A.chargeCanFire(A.bowCharge(2)) === false, 'under 0.1 charge does not fire');
near(A.bowCharge(3), 0.1075, 1e-9, 'charge at 3 ticks is 0.1075 (fires)');
near(A.bowCharge(10), 0.4167, 1e-4, 'charge at 10 ticks is 0.4167');
near(A.bowCharge(12), 0.52, 1e-4, 'charge at 12 ticks is 0.52 (past half draw)');
near(A.bowCharge(20), 1.0, 1e-9, 'full draw at 20 ticks = 1.0 s');
near(A.bowCharge(40), 1.0, 1e-9, 'charge clamps at 1.0 after 1 s');
assert(A.MAX_USE_TICKS === 72000, 'bow max use duration is 72000 ticks');

// ---- 2. base damage by charge (no Power) -----------------------------------
near(A.bowArrowSpeed(0.1), 0.3, 1e-9, 'launch speed = charge * 3.0');
near(A.bowArrowSpeed(1), 3.0, 1e-9, 'full-draw speed 3.0 blocks/tick');
assert(A.arrowDamage(A.bowArrowSpeed(0.1)) === 1, 'charge 0.1 -> 1 damage');
assert(A.arrowDamage(A.bowArrowSpeed(0.5)) === 3, 'charge 0.5 -> 3 damage');
assert(A.arrowDamage(A.bowArrowSpeed(0.9)) === 6, 'charge 0.9 -> 6 damage (vanilla, not 5)');
assert(A.arrowDamage(A.bowArrowSpeed(1)) === 6, 'charge 1.0 -> 6 damage');

// ---- 3. Power: +0.5 per level, +0.5 flat when present ----------------------
assert(A.powerBaseDamage(0) === 2.0, 'no Power: base damage 2.0');
assert(A.powerBaseDamage(1) === 3.0, 'Power I: +50% (3.0)');
assert(A.powerBaseDamage(5) === 5.0, 'Power V: base damage 5.0');
const powerTable = [6, 9, 11, 12, 14, 15];
for (let lv = 0; lv <= 5; lv++) {
  assert(A.arrowDamage(A.bowArrowSpeed(1), A.powerBaseDamage(lv)) === powerTable[lv],
    `full draw Power ${lv === 0 ? 'none' : lv} -> ${powerTable[lv]} damage`);
}

// ---- 4. crits: full draw only, rand(0..dmg/2+1), never a flat 1.5x --------
assert(A.isCritical(0.99) === false, '0.99 charge does not crit');
assert(A.isCritical(1) === true, 'charge 1.0 crits');
assert(A.critBonus(6, (n) => 0) === 0, 'crit bonus can roll 0 (6 total, not 9)');
assert(A.critBonus(6, (n) => n - 1) === 4, 'crit bonus tops out at floor(dmg/2)+1');
assert(6 * 1.5 === 9 && A.arrowDamage(3) + A.critBonus(6, (n) => 0) === 6,
  'crit is not a 1.5x multiplier (6 stays 6 on a zero roll)');

// ---- 5. Punch / Flame -------------------------------------------------------
const p1 = A.punchPush(1, 1, 0);
near(p1.x, 0.6, 1e-9, 'Punch I horizontal push 0.6 blocks/tick');
near(p1.y, 0.1, 1e-9, 'Punch adds a constant 0.1 upward');
near(A.punchPush(3, 0, 2).z, 1.8, 1e-9, 'Punch III pushes 1.8 along the arrow');
assert(A.punchPush(0, 1, 0).x === 0, 'no Punch: no push at all');
assert(A.FLAME_TICKS === 100, 'Flame burns for 5 s = 100 ticks');
assert(A.flameIgnores(58) === true && A.flameIgnores(51) === false, 'Flame skips endermen only');

// ---- 6. flight: 0.99 drag, 0.05 gravity ------------------------------------
{
  const a = { x: 0, y: 64, z: 0, vx: 3, vy: 0, vz: 0 };
  A.arrowStep(a, false);
  near(a.x, 3, 1e-9, 'arrow moves by its velocity before drag');
  near(a.vx, 2.97, 1e-9, 'horizontal drag 0.99 per tick');
  near(a.vy, -0.05, 1e-9, 'gravity applied after drag');
  for (let i = 0; i < 800; i++) A.arrowStep(a, false);
  near(a.vy, -5, 0.01, 'terminal fall speed 5 blocks/tick');
  const w = { x: 0, y: 0, z: 0, vx: 3, vy: 0, vz: 0 };
  A.arrowStep(w, true);
  near(w.vx, 1.8, 1e-9, 'water drag 0.6 per tick');
}

// ---- 7. tracer and mob arrow numbers --------------------------------------
assert(A.DISPENSER_SPEED === 1.1 && A.DISPENSER_INACCURACY === 6, 'dispenser: speed 1.1, inaccuracy 6');
assert(A.skeletonUncertainty(1) === 10 && A.skeletonUncertainty(2) === 6 && A.skeletonUncertainty(3) === 2,
  'skeleton uncertainty 10/6/2 by difficulty');
{
  const d = A.skeletonArrowDamage(2, () => 0.5);
  near(d, 2.22, 0.001, 'skeleton arrow base damage 2 + difficulty term');
  const lo = A.skeletonArrowDamage(0, () => 0), hi = A.skeletonArrowDamage(0, () => 1);
  assert(lo >= 1.71 && hi <= 2.29, 'skeleton damage stays in the vanilla 2.0 +/- 0.29 band');
}

// ---- 8. tipped / spectral payloads ----------------------------------------
assert(A.tippedDuration(900) === 112, 'tipped arrow: potion duration / 8');
assert(A.SPECTRAL_GLOWING_TICKS === 200, 'spectral arrow: Glowing 10 s');

// ---- 9. player bow through the real server path ---------------------------
{
  const s = mkServer();
  s.sinv.main[0] = bow(null);
  s.sinv.main[1] = item(262, 64);
  const arrows = shootAt(s, 20, true);
  assert(arrows.length === 1, 'full draw fires one arrow');
  assert(arrows[0].crit === true, 'full draw sets crit');
  near(Math.hypot(arrows[0].vx, arrows[0].vy, arrows[0].vz), 3.0, 0.2, 'full draw launches at 3.0 b/t');
  assert(s.sinv.main[1].count === 63, 'one arrow consumed');
}
{
  const s = mkServer();
  s.sinv.main[0] = bow(null);
  s.sinv.main[1] = item(262, 64);
  const arrows = shootAt(s, 12, true);
  assert(arrows[0].crit === false, 'a 12-tick shot does not crit');
  near(Math.hypot(arrows[0].vx, arrows[0].vz), 1.56, 0.15, '12-tick shot launches at ~1.56 b/t (charge 0.52)');
}
{
  const s = mkServer();
  s.sinv.main[0] = bow(null);
  s.sinv.main[1] = item(262, 64);
  shootAt(s, 2, false);
  assert(s.shots.size === 0, '2-tick release fires nothing');
  assert(s.sinv.main[1].count === 64, '2-tick release consumes no arrow');
}
{
  const s = mkServer();
  s.sinv.main[0] = bow(null);
  s.sinv.main[1] = item(262, 1);
  shootAt(s, 20, false);
  assert(s.sinv.main[1] === null, 'last arrow is consumed without Infinity');
}
{
  const s = mkServer();
  s.sinv.main[0] = bow([{ id: 48, lvl: 5 }, { id: 49, lvl: 3 }, { id: 50, lvl: 1 }]);
  s.sinv.main[1] = item(262, 10);
  const a = shootAt(s, 20, true)[0];
  assert(a.baseDamage === 5.0, 'Power V sets base damage 5.0');
  assert(a.punch === 3, 'Punch III rides the arrow');
  assert(a.flame === 1, 'Flame I rides the arrow');
}
{
  // Infinity keeps the last plain arrow, but needs one in the inventory
  const s = mkServer();
  s.sinv.main[0] = bow([{ id: 51, lvl: 1 }]);
  s.sinv.main[1] = item(262, 1);
  shootAt(s, 20, false);
  assert(s.sinv.main[1] && s.sinv.main[1].count === 1, 'Infinity keeps the last plain arrow');
  shootAt(s, 20, false);
  assert(s.sinv.main[1].count === 1, 'Infinity keeps firing without consuming');
  s.sinv.main[1] = null;
  const before = s.shots.size;
  shootAt(s, 20, false);
  assert(s.shots.size === before, 'Infinity with no arrow in the inventory fires nothing');
}
{
  // tipped arrows are consumed even with Infinity (vanilla since 1.9)
  const s = mkServer();
  s.sinv.main[0] = bow([{ id: 51, lvl: 1 }]);
  s.sinv.main[1] = item(440, 2, 16388); // poison potion damage
  const a = shootAt(s, 20, true)[0];
  assert(s.sinv.main[1].count === 1, 'Infinity consumes tipped arrows');
  assert(a.item.id === 440 && a.potion === 16388, 'tipped arrow keeps its potion payload');
}

// ---- 10. skeleton and dispenser use the same path -------------------------
{
  const s = mkServer();
  const mobs = withMobs(s);
  const sk = mobs.spawn(51, 0.5, 64, 10.5);
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true };
  mobs.shoot(sk);
  const a = [...s.shots.values()][0];
  assert(!!a, 'skeleton fires an arrow');
  assert(a.fromPlayer === false && a.owner === sk.id, 'skeleton arrow knows its shooter');
  near(Math.hypot(a.vx, a.vy, a.vz), 1.6, 0.2, 'skeleton arrow speed 1.6 b/t (spread included)');
  assert(a.crit === false, 'skeleton arrows never crit');
  assert(a.baseDamage >= 1.9 && a.baseDamage <= 2.6, 'skeleton base damage uses the mob damage roll');
}
{
  const s = mkServer();
  withMobs(s);
  s.disp.set('1,64,1', { slots: [item(262, 5)] });
  s.dispense(1, 64, 1, 23, 5); // dispenser facing east
  const a = [...s.shots.values()][0];
  assert(!!a, 'dispenser fires a real arrow (not a dropped item)');
  near(Math.hypot(a.vx, a.vy, a.vz), 1.1, 0.15, 'dispenser arrow speed 1.1 b/t (spread included)');
  assert(s.disp.get('1,64,1').slots[0].count === 4, 'dispenser consumed one arrow');
}

// ---- 11. hit a mob: damage, Punch, Flame, spectral, tipped ----------------
{
  const s = mkServer();
  const mobs = withMobs(s);
  const m = mobs.spawn(54, 0.5, 64, 3.5); // zombie, 20 HP
  s.fireArrow({ x: 0.5, y: 64.5, z: 0.5, dx: 0, dy: 0, dz: 1, speed: 3, inaccuracy: 0, punch: 2, flame: 1, fromPlayer: true });
  for (let i = 0; i < 4 && s.shots.size; i++) s.shotsTick();
  assert(s.shots.size === 0, 'arrow is removed on the hit');
  assert(m.health < 20, 'arrow damaged the mob');
  assert(m.burnT === 100, 'Flame sets 5 s of fire on the mob');
  assert(m.vz > 0.9, 'Punch II pushed the mob along the arrow (+z)');
  assert(Math.abs(m.vx) < 0.3, 'Punch pushes only along the arrow, not sideways');
  assert(m.vy >= 0.1, 'Punch lifts the mob 0.1');
}
{
  const s = mkServer();
  const mobs = withMobs(s);
  const m = mobs.spawn(58, 0.5, 64, 3.5); // enderman
  s.fireArrow({ x: 0.5, y: 64.5, z: 0.5, dx: 0, dy: 0, dz: 1, speed: 3, inaccuracy: 0, flame: 1, fromPlayer: true });
  for (let i = 0; i < 4 && s.shots.size; i++) s.shotsTick();
  assert(!m.burnT, 'Flame never burns an enderman');
}
{
  const s = mkServer();
  const mobs = withMobs(s);
  const m = mobs.spawn(54, 0.5, 64, 3.5);
  s.fireArrow({ x: 0.5, y: 64.5, z: 0.5, dx: 0, dy: 0, dz: 1, speed: 3, inaccuracy: 0, spectral: true, fromPlayer: true });
  for (let i = 0; i < 4 && s.shots.size; i++) s.shotsTick();
  assert(m.effects.get(24) && m.effects.get(24).duration === 200, 'spectral arrow gives Glowing 10 s');
}
{
  // tipped arrow: find the potion damage value that carries poison
  let dmgVal = -1, potionDur = 0;
  for (let d = 0; d < 16384 && dmgVal < 0; d++) {
    const list = getPotionEffects(d);
    const p = list.find((e) => e.id === 19);
    if (p) { dmgVal = d; potionDur = p.duration; }
  }
  assert(dmgVal >= 0, 'the potion table has a poison potion');
  const s = mkServer();
  const mobs = withMobs(s);
  const m = mobs.spawn(54, 0.5, 64, 3.5);
  s.fireArrow({ x: 0.5, y: 64.5, z: 0.5, dx: 0, dy: 0, dz: 1, speed: 3, inaccuracy: 0, potion: dmgVal, fromPlayer: true });
  for (let i = 0; i < 4 && s.shots.size; i++) s.shotsTick();
  assert(m.effects.has(19), 'tipped arrow applies its potion effect to the mob');
  assert(m.effects.get(19).duration === A.tippedDuration(potionDur), 'tipped duration is potion/8');
}

// ---- 12. mob arrows hit the player ----------------------------------------
{
  const s = mkServer();
  withMobs(s);
  s.damage = (n, cause, atk) => { s.lastHit = { n, cause, atk }; s.health -= n; };
  s.pos = { x: 0.5, y: 64, z: 3.5, yaw: 0, pitch: 0, onGround: true };
  s.fireArrow({ x: 0.5, y: 64.5, z: 0.5, dx: 0, dy: 0, dz: 1, speed: 1.6, inaccuracy: 0, baseDamage: 2, fromPlayer: false, owner: 77 });
  for (let i = 0; i < 4 && s.shots.size; i++) s.shotsTick();
  assert(s.lastHit && s.lastHit.cause === 'arrow', 'skeleton arrow hits the player');
  assert(s.lastHit.n >= 3 && s.lastHit.n <= 4, 'arrow damage comes from speed x baseDamage, not a flat 2');
  assert(s.lastHit.atk === 77, 'arrow keeps the shooter for aggro/thorns');
}

// ---- 13. stuck arrows: pickup, revert, despawn -----------------------------
{
  const s = mkServer();
  const a = s.fireArrow({ x: 0.5, y: 64.5, z: 1.0, dx: 0, dy: 0, dz: 1, speed: 0, inaccuracy: 0, item: item(440, 1, 5), fromPlayer: true });
  a.stuck = true;
  s.shotsTick();
  assert(s.sinv.main.some((it) => it && it.id === 440), 'a stuck tipped arrow is picked up as a tipped arrow');
}
{
  const s = mkServer();
  s.pos = { x: 50, y: 64, z: 50, yaw: 0, pitch: 0, onGround: true };
  const a = s.fireArrow({ x: 0.5, y: 64.5, z: 0.5, dx: 0, dy: 0, dz: 1, speed: 0, inaccuracy: 0, item: item(440, 1, 5), fromPlayer: true });
  a.stuck = true; a.stuckAge = 600;
  s.shotsTick();
  assert(a.item.id === 262, 'a tipped arrow in the ground reverts to a plain arrow after 600 ticks');
}
{
  const s = mkServer();
  s.pos = { x: 50, y: 64, z: 50, yaw: 0, pitch: 0, onGround: true };
  const a = s.fireArrow({ x: 0.5, y: 64.5, z: 0.5, dx: 0, dy: 0, dz: 1, speed: 0, inaccuracy: 0, fromPlayer: true });
  a.stuck = true; a.stuckAge = 1200;
  s.shotsTick();
  assert(s.shots.size === 0, 'stuck arrows despawn after 1200 ticks');
}

// ---- 14. generic effects map ----------------------------------------------
{
  const map = newEffects();
  addEffect(map, 1, 200, 0);
  addEffect(map, 1, 100, 0);
  assert(map.get(1).duration === 200, 'same amplifier keeps the longer duration');
  addEffect(map, 1, 50, 2);
  assert(map.get(1).amplifier === 2 && map.get(1).duration === 50, 'stronger amplifier replaces');
  addEffect(map, 1, 999, 0);
  assert(map.get(1).amplifier === 2, 'weaker amplifier is ignored');
  addEffect(map, 19, 3, 0);
  const expired = [];
  for (let i = 0; i < 3; i++) expired.push(...tickEffects(map));
  assert(expired.includes(19) && !map.has(19), 'effects expire when the duration runs out');
  const packed = packEffects(map);
  const back = unpackEffects(packed);
  assert(back.get(1).duration === map.get(1).duration && back.get(1).amplifier === 2, 'effects survive a save round trip');
  const legacy = unpackEffects({ 8: { t: 100, amp: 3 } });
  assert(legacy.get(8).duration === 100 && legacy.get(8).amplifier === 3, 'old {t, amp} saves still load');
}
{
  // mobs hold any effect and tick poison/wither/slowness
  const s = mkServer();
  const mobs = withMobs(s);
  const m = mobs.spawn(54, 0.5, 64, 0.5);
  mobs.addEffect(m, 19, 100, 0); // poison 5 s
  for (let i = 0; i < 100; i++) mobs.tickMobEffects(m);
  assert(m.health === 16, 'poison ticks 1 damage every 25 ticks on a mob');
  assert(!m.effects.has(19), 'mob effect expires');
  mobs.addEffect(m, 2, 200, 3); // Slowness IV
  near(mobs.effectSpeedMul(m), 0.4, 1e-9, 'Slowness IV is -60% speed (vanilla 0.15/level)');
  mobs.addEffect(m, 1, 200, 1); // Speed II
  near(mobs.effectSpeedMul(m), 0.4 * 1.4, 1e-9, 'Speed II is +40% (vanilla 0.2/level)');
}
{
  // player effects are the same kind of map and tick on the player
  const s = mkServer();
  s.addFx(10, 100, 1);
  assert(s.effects.get(10).duration === 100 && s.effects.get(10).amplifier === 1, 'player holds Regeneration II');
  s.health = 10; s.tickN = 20;
  s.fxTick();
  assert(s.health === 11, 'Regeneration II heals on the vanilla tick period');
}

if (fails) { console.error(`\n${fails} arrow parity check(s) failed`); process.exit(1); }
console.log('\narrow parity: all checks passed');
