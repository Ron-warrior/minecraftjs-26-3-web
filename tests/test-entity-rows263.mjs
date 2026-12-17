// Focused tests for app/js/local/vanilla26/entity-rows263.js: JS entity <->
// Rust row conversion and event descriptors. Run: node tests/test-entity-rows263.mjs
import {
  SUPPORTED_MOB_TYPES, mobEligible, mobToRow, rowToMob,
  itemToRow, rowToItem, projectileToRow, projectileApplyRow, eventToLive, isNightTime,
} from '../app/js/local/vanilla26/entity-rows263.js';
import { MOB, ITEM, PROJ } from '../app/js/local/vanilla26/entity-wasm263.js';

let passed = 0, failed = 0;
const fails = [];
function check(name, cond, detail = '') {
  if (cond) passed++;
  else { failed++; fails.push(name + (detail ? ': ' + detail : '')); }
}
const near = (a, b) => Math.abs(a - b) < 1e-12;

// ---- supported set / eligibility ----
check('supported set size 51', SUPPORTED_MOB_TYPES.size === 51);
for (let t = 50; t <= 69; t++) check('supported type ' + t, SUPPORTED_MOB_TYPES.has(t));
for (let t = 90; t <= 120; t++) check('supported type ' + t, SUPPORTED_MOB_TYPES.has(t));
check('ghast type 56 supported', SUPPORTED_MOB_TYPES.has(56));
const baseMob = () => ({
  id: 7, type: 50, x: 10.5, y: 41, z: -2.25, yaw: 30, vx: 0.1, vy: 0, vz: -0.2, health: 20,
  age: 12, onGround: true, atkCd: 3, wanderT: 40, wx: 1.5, wz: -3.5, panic: 0, anger: 0,
  love: 0, cool: 0, baby: 0, rabbitType: 0, burnT: 5, drownT: 6, leapCd: 7, persisted: true,
});
check('eligible basic creeper', mobEligible(baseMob()));
check('eligible ghast type 56', mobEligible({ ...baseMob(), type: 56 }));
check('ineligible NaN position', !mobEligible({ ...baseMob(), x: NaN }));
check('ineligible missing health', !mobEligible({ ...baseMob(), health: undefined }));
check('eligible rider extras', mobEligible({ ...baseMob(), rider: 9 }));
check('eligible riderOf extras', mobEligible({ ...baseMob(), riderOf: 9 }));
check('eligible riding extras', mobEligible({ ...baseMob(), riding: 3 }));
check('riding -1 ok', mobEligible({ ...baseMob(), riding: -1 }));
check('eligible noClip extras', mobEligible({ ...baseMob(), noClip: true }));
check('eligible jockey extras', mobEligible({ ...baseMob(), jockey: true }));
check('null mob ineligible', !mobEligible(null));

// ---- mob row round trip ----
{
  const m = baseMob();
  const row = mobToRow(m);
  check('mob row length 32', row.length === 32);
  check('mob row id', row[MOB.ID] === 7 && row[MOB.TYPE] === 50);
  check('mob row pos', row[MOB.X] === 10.5 && row[MOB.Y] === 41 && row[MOB.Z] === -2.25);
  check('mob row onGround', row[MOB.ONGROUND] === 1);
  check('mob sentinel fuse -1', row[MOB.FUSE] === -1);
  check('mob sentinel size -1', row[MOB.SIZE] === -1);
  check('mob sentinel eggT -1', row[MOB.EGGT] === -1);
  check('mob bools', row[MOB.WITHER] === 0 && row[MOB.TAME] === 0 && row[MOB.PERSISTED] === 1);
  const m2 = { id: 7, type: 93, x: 0, y: 0, z: 0, fuse: 30, size: 2, eggT: 55, onGround: false };
  const row2 = mobToRow(m2);
  check('mob numeric sentinels kept', row2[MOB.FUSE] === 30 && row2[MOB.SIZE] === 2 && row2[MOB.EGGT] === 55);
  const rebuilt = {};
  rowToMob(row, rebuilt);
  check('rowToMob pos', rebuilt.x === 10.5 && rebuilt.y === 41 && rebuilt.z === -2.25);
  check('rowToMob yaw/vel', rebuilt.yaw === 30 && rebuilt.vx === 0.1 && rebuilt.vz === -0.2);
  check('rowToMob health/age', rebuilt.health === 20 && rebuilt.age === 12);
  check('rowToMob flags', rebuilt.onGround === true && rebuilt.persisted === true && rebuilt.wither === false && rebuilt.tame === false);
  check('rowToMob wander', rebuilt.wanderT === 40 && rebuilt.wx === 1.5 && rebuilt.wz === -3.5);
  check('rowToMob burn/drown/leap', rebuilt.burnT === 5 && rebuilt.drownT === 6 && rebuilt.leapCd === 7);
  check('rowToMob keeps undefined sentinels', rebuilt.fuse === undefined && rebuilt.size === undefined && rebuilt.eggT === undefined);
  rowToMob(row2, rebuilt);
  check('rowToMob numeric fuse/size/eggT', rebuilt.fuse === 30 && rebuilt.size === 2 && rebuilt.eggT === 55);
  // Sentinels not overwriting an originally undefined field when row is -1
  const m3 = { id: 1, type: 54, x: 0, y: 0, z: 0 };
  rowToMob(mobToRow(m3), m3);
  check('mob m3 sentinels undefined', m3.fuse === undefined && m3.size === undefined && m3.eggT === undefined);
}

// ---- item row round trip ----
{
  const d = { x: 1.5, y: 40, z: 2.5, vx: 0.01, vy: -0.04, vz: 0.02, age: 5, item: { id: 264, count: 3, damage: 1, nbt: null } };
  const row = itemToRow(12, d);
  check('item row length 12', row.length === 12);
  check('item row layout', row[ITEM.ID] === 12 && row[ITEM.ITEMID] === 264 && row[ITEM.COUNT] === 3 && row[ITEM.DAMAGE] === 1 && row[ITEM.DEAD] === 0);
  const moved = { ...d, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0 };
  rowToItem(row, moved);
  check('item rowToItem pos', moved.x === 1.5 && moved.y === 40 && moved.z === 2.5);
  check('item rowToItem motion', near(moved.vx, 0.01) && near(moved.vy, -0.04) && near(moved.vz, 0.02) && moved.age === 5);
  const row0 = itemToRow(9, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, item: { id: 1, count: 0 } });
  check('item row count default 1', row0[ITEM.COUNT] === 1);
}

// ---- projectile rows: 6 kinds ----
{
  const arrow = { x: 1, y: 2, z: 3, vx: 0.5, vy: -0.1, vz: 0.2, age: 4, baseDamage: 6, stuck: false, stuckAge: 0, creative: false, slow: true, item: { id: 262 } };
  const r0 = projectileToRow(20, 0, arrow);
  check('arrow row length 16', r0.length === 16);
  check('arrow row fields', r0[PROJ.KIND] === 0 && r0[PROJ.X] === 1 && r0[PROJ.VY] === -0.1 && r0[PROJ.AGE] === 4);
  check('arrow row combat', r0[PROJ.BASEDMG] === 6 && r0[PROJ.FROMPLAYER] === 1 && r0[PROJ.CREATIVE] === 0 && r0[PROJ.SLOW] === 1 && r0[PROJ.OWNER] === 0);
  check('arrow row stuck', r0[PROJ.STUCK] === 0 && r0[PROJ.STUCKAGE] === 0);
  // arrows stuck and non-player owner
  const r0b = projectileToRow(21, 0, { ...arrow, stuck: true, stuckAge: 55, fromPlayer: false, owner: 99 });
  check('arrow stuck/owner', r0b[PROJ.STUCK] === 1 && r0b[PROJ.STUCKAGE] === 55 && r0b[PROJ.FROMPLAYER] === 0 && r0b[PROJ.OWNER] === 99);
  const moved = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0 };
  check('arrow apply not dead', projectileApplyRow(r0b, 0, moved) === false);
  check('arrow apply fields', moved.x === 1 && moved.y === 2 && moved.z === 3 && moved.vx === 0.5 && moved.vy === -0.1 && moved.vz === 0.2 && moved.age === 4);
  check('arrow apply stuck', moved.stuck === true && moved.stuckAge === 55);
  const deadRow = r0.slice(); deadRow[PROJ.STUCK] = 2;
  check('arrow apply dead sentinel 2', projectileApplyRow(deadRow, 0, { x: 0, y: 0, z: 0 }) === true);

  for (const [kind, name] of [[1, 'snow'], [2, 'egg'], [3, 'pearl'], [4, 'potion']]) {
    const a = { x: 0.25, y: 41, z: 0.75, vx: 0.3, vy: -0.2, vz: 0.1, age: 9 };
    const r = projectileToRow(30 + kind, kind, a);
    check(name + ' row kind', r[PROJ.KIND] === kind && r[PROJ.X] === 0.25 && r[PROJ.Z] === 0.75);
    check(name + ' row zeros', r[PROJ.STUCK] === 0 && r[PROJ.STUCKAGE] === 0 && r[PROJ.BASEDMG] === 0 && r[PROJ.OWNER] === 0 && r[PROJ.LIFE] === 0);
    const out = {};
    projectileApplyRow(r, kind, out);
    check(name + ' apply', out.x === 0.25 && out.y === 41 && out.z === 0.75 && near(out.vx, 0.3) && near(out.vy, -0.2) && near(out.vz, 0.1) && out.age === 9);
  }
  const rocket = { x: 5, y: 50, z: 6, vx: 0.01, vy: 0.05, vz: 0.02, age: 3, life: 37, item: { id: 402 } };
  const r5 = projectileToRow(40, 5, rocket);
  check('rocket row', r5[PROJ.KIND] === 5 && r5[PROJ.LIFE] === 37 && r5[PROJ.X] === 5);
  const r5def = projectileToRow(41, 5, { x: 0, y: 0, z: 0 });
  check('rocket default life 20', r5def[PROJ.LIFE] === 20);
  const outR = {};
  projectileApplyRow(r5, 5, outR);
  check('rocket apply', outR.life === 37 && outR.x === 5 && outR.y === 50 && outR.age === 3);
}

// ---- event descriptors ----
{
  const e1 = eventToLive([1, 4, 50]);
  check('event 1 damagePlayer', e1.kind === 'damagePlayer' && e1.amount === 4 && e1.attackerId === 50);
  const e2 = eventToLive([2, 7, 200, 1]);
  check('event 2 addFx', e2.kind === 'addFx' && e2.effectId === 7 && e2.duration === 200 && e2.amplifier === 1);
  const e3 = eventToLive([3, 263, 2, 1.5, 40, -3]);
  check('event 3 spawnDrop', e3.kind === 'spawnDrop' && e3.itemId === 263 && e3.count === 2 && e3.x === 1.5 && e3.y === 40 && e3.z === -3);
  const e4 = eventToLive([4, 1, 2, 3, 0.1, 0.2, 0.3, 1.6, 10, 2, 5, 1]);
  check('event 4 fireArrow', e4.kind === 'fireArrow' && e4.dx === 0.1 && e4.dy === 0.2 && e4.dz === 0.3 && e4.speed === 1.6 && e4.inaccuracy === 10 && e4.baseDamage === 2 && e4.owner === 5 && e4.slow === true);
  const e5 = eventToLive([5, 4, 41, 4, 3, 9]);
  check('event 5 explode', e5.kind === 'explode' && e5.x === 4 && e5.y === 41 && e5.z === 4 && e5.radius === 3 && e5.sourceId === 9);
  const e6 = eventToLive([6, 262]);
  check('event 6 arrowPickup', e6.kind === 'arrowPickup' && e6.itemId === 262);
  const e7 = eventToLive([7, 1, 2, 3, 4]);
  check('event 7 snowHit', e7.kind === 'snowHit' && e7.kindCode === 1 && e7.x === 2 && e7.y === 3 && e7.z === 4);
  const e8 = eventToLive([8, 5, 6, 7]);
  check('event 8 pearlHit', e8.kind === 'pearlHit' && e8.x === 5 && e8.y === 6 && e8.z === 7);
  const e9 = eventToLive([9, 8, 9, 10]);
  check('event 9 potionHit', e9.kind === 'potionHit' && e9.x === 8 && e9.y === 9 && e9.z === 10);
  const e10 = eventToLive([10, 331, 0]);
  check('event 10 itemPickup', e10.kind === 'itemPickup' && e10.itemId === 331 && e10.damage === 0);
  const e99 = eventToLive([99, 1, 2]);
  check('unknown event', e99.kind === 'unknown' && e99.raw[0] === 99);
  check('non-array unknown', eventToLive(null).kind === 'unknown');
}

// ---- isNightTime ----
{
  check('night 13001', isNightTime(13001));
  check('night 20000', isNightTime(20000));
  check('night 22999', isNightTime(22999));
  check('not night 13000', !isNightTime(13000));
  check('not night 23000', !isNightTime(23000));
  check('not night 6000', !isNightTime(6000));
  check('night negative normalization', isNightTime(-4000)); // -4000 mod 24000 = 20000
  check('night time advances', isNightTime(24000 + 14000));
}

console.log(`entity-rows263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of fails.slice(0, 25)) console.log('  FAIL ' + f);
  process.exit(1);
}
