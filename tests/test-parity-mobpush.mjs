// Server mob separation: EntityLivingBase.collideWithNearbyEntities /
// Entity.applyEntityCollision (1.8.9), the rule in
// docs/pushing-leads-and-shader-settings.md. Before this the authoritative
// server had no separation at all: mobs stacked on one spot and a player could
// stand inside a mob.
// Run: node tests/test-parity-mobpush.mjs
import { LocalServer } from '../app/js/local/server.js';
import {
  Mobs, mobCollisionImpulse, mobBox, mobBoxesTouch,
  MOB_PUSH_MIN, MOB_PUSH_SCALE, MOB_PUSH_EXPAND,
} from '../app/js/local/mobs.js';

let fails = 0, checks = 0;
const assert = (c, m) => { checks++; if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok  ', m); };
const near = (a, b, m, eps = 1e-9) => assert(Math.abs(a - b) <= eps, `${m} (got ${a}, want ${b})`);

// ---- the doc's constants ---------------------------------------------------
assert(MOB_PUSH_MIN === 0.01, 'centre threshold is 0.01 (d2 >= 0.009999999776482582)');
near(MOB_PUSH_SCALE, 0.05, 'impulse scale is 0.05');
near(MOB_PUSH_EXPAND, Math.fround(0.2), 'search box grows 0.2 in x and z');

// ---- impulse maths ---------------------------------------------------------
assert(mobCollisionImpulse(0, 0, 0, 0) === null, 'coincident centres push nothing');
assert(mobCollisionImpulse(0, 0, 0.005, 0) === null, 'centres closer than 0.01 push nothing');
{
  // 0.5 apart on x: d = 0.5, float sqrt -> 0.70710677, 1/d capped at 1.0,
  // so each body gains 0.70710677 * 0.05 = 0.035355339.
  const imp = mobCollisionImpulse(0, 0, 0.5, 0);
  const want = Math.fround(Math.fround(Math.sqrt(0.5)) * 0.05);
  near(imp.bx, want, 'a body 0.5 away is pushed away at 0.0353553', 1e-7);
  near(imp.ax, -want, 'the other body gains the opposite velocity', 1e-7);
  near(imp.az, 0, 'no z impulse when the centres share a z');
  near(imp.ax + imp.bx, 0, 'the pair is symmetric', 1e-7);
}
{
  // 2 blocks apart: 1/d = 0.70710678, so the push is exactly the 0.05 scale.
  const imp = mobCollisionImpulse(0, 0, 2, 0);
  near(imp.bx, MOB_PUSH_SCALE, 'a body 2 away gets the full 0.05 scale', 1e-7);
}
{
  const imp = mobCollisionImpulse(0, 0, 3, 4); // diagonal: max axis is 4
  near(Math.hypot(imp.bx, imp.bz) > 0, true, 'a diagonal pair still pushes');
  near(imp.bx > 0 && imp.bz > 0, true, 'both axes carry the push');
}
{
  const full = mobCollisionImpulse(0, 0, 1, 0);
  const half = mobCollisionImpulse(0, 0, 1, 0, 0.5);
  near(half.bx, full.bx * 0.5, 'entityCollisionReduction halves the impulse');
}

// ---- hit boxes -------------------------------------------------------------
{
  const box = mobBox({ x: 0, y: 64, z: 0, width: 0.6, height: 1.8 });
  near(box[0], -0.3, 'a 0.6-wide mob is 0.3 from its centre');
  near(box[4] - box[1], 1.8, 'the hit box is 1.8 tall');
  const big = mobBox({ x: 0, y: 64, z: 0, width: 1.4, height: 0.9 });
  near(big[3] - big[0], 1.4, 'a spider uses its own width');
}
assert(mobBoxesTouch({ x: 0, y: 64, z: 0 }, { x: 0.5, y: 64, z: 0 }) === true,
  'two 0.6-wide mobs 0.5 apart overlap');
assert(mobBoxesTouch({ x: 0, y: 64, z: 0 }, { x: 1.5, y: 64, z: 0 }) === false,
  'two 0.6-wide mobs 1.5 apart do not overlap');
assert(mobBoxesTouch({ x: 0, y: 64, z: 0 }, { x: 0, y: 67, z: 0 }) === false,
  'a mob standing above another does not push it');

// ---- the server pass -------------------------------------------------------
function mkServer() {
  const s = Object.create(LocalServer.prototype);
  s.seed = '42'; s.seedString = '42';
  s.sent = []; s.send = (p) => s.sent.push(p);
  s.gameMode = 0; s.difficulty = 2;
  s.health = 20; s.pos = { x: 0, y: 64, z: 0 };
  s.sleeping = false; s.riding = undefined; s.tickN = 0; s.dim = 0;
  return s;
}
const mobAt = (type, x, z, extra = {}) => ({
  id: Math.floor(1000 + x * 100 + z * 10), type, x, y: 64, z,
  vx: 0, vy: 0, vz: 0, health: 20, age: 0, ...extra,
});

// two cows 0.3 apart: both move apart, the pair stays symmetric
{
  const s = mkServer();
  const mobs = new Mobs(s);
  const a = mobAt(92, 0, 0); const b = mobAt(92, 0.3, 0);
  mobs.list.set(a.id, a); mobs.list.set(b.id, b);
  s.pos = { x: -10, y: 64, z: -10 }; // player far away
  mobs.separateMobs(s.pos.x, s.pos.z);
  assert(a.vx < 0, 'the left mob is pushed left');
  assert(b.vx > 0, 'the right mob is pushed right');
  near(a.vx + b.vx, 0, 'the mob pair is symmetric');
  near(a.vz, 0, 'no sideways drift');
}
// mobs further than 2 blocks apart are left alone
{
  const s = mkServer();
  const mobs = new Mobs(s);
  const a = mobAt(92, 0, 0); const b = mobAt(92, 3, 0);
  mobs.list.set(a.id, a); mobs.list.set(b.id, b);
  s.pos = { x: -10, y: 64, z: -10 };
  mobs.separateMobs(s.pos.x, s.pos.z);
  assert(a.vx === 0 && b.vx === 0, 'mobs 3 blocks apart are not pushed');
}
// a dead body and a mounted body are skipped
{
  const s = mkServer();
  const mobs = new Mobs(s);
  const dead = mobAt(92, 0, 0, { health: 0 });
  const ridden = mobAt(92, 0.3, 0, { riding: 5 });
  const clip = mobAt(92, 0.6, 0, { noClip: true });
  mobs.list.set(dead.id, dead); mobs.list.set(ridden.id, ridden); mobs.list.set(clip.id, clip);
  s.pos = { x: -10, y: 64, z: -10 };
  mobs.separateMobs(s.pos.x, s.pos.z);
  assert(dead.vx === 0, 'a dead mob is not pushed');
  assert(ridden.vx === 0 && ridden.vz === 0, 'a mounted mob is not pushed');
  assert(clip.vx === 0 && clip.vz === 0, 'a no-clip body is not pushed');
}
// the player pushes a mob that stands in the player's cell
{
  const s = mkServer();
  const mobs = new Mobs(s);
  const cow = mobAt(92, 0.3, 0);
  mobs.list.set(cow.id, cow);
  s.pos = { x: 0, y: 64, z: 0 };
  mobs.separateMobs(s.pos.x, s.pos.z);
  assert(cow.vx > 0, 'a mob beside the player is pushed away from the player');
  assert(cow.vz === 0, 'the push follows the x axis only');
}
// a launched player does not push (visitor / dead / sleeping)
{
  const s = mkServer();
  const mobs = new Mobs(s);
  const cow = mobAt(92, 0.3, 0);
  mobs.list.set(cow.id, cow);
  s.pos = { x: 0, y: 64, z: 0 }; s.health = 0; // dead player
  mobs.separateMobs(s.pos.x, s.pos.z);
  assert(cow.vx === 0, 'a dead player pushes nothing');
  s.health = 20; s.sleeping = true;
  mobs.separateMobs(s.pos.x, s.pos.z);
  assert(cow.vx === 0, 'a sleeping player pushes nothing');
}
// the impulse does not lift a body past the per-type cap the tick already applies
{
  const s = mkServer();
  const mobs = new Mobs(s);
  const cow = mobAt(92, 0.3, 0, { vx: 0.4 });
  mobs.list.set(cow.id, cow);
  s.pos = { x: 0, y: 64, z: 0 };
  mobs.separateMobs(s.pos.x, s.pos.z);
  assert(cow.vx > 0.4 && cow.vx < 0.46, 'the impulse adds at most 0.05 to an existing velocity');
}

console.log(`\n${checks} checks, ${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
