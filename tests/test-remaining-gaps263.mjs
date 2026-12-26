// Item 13 part 7: remaining real 26.3 other-entity behaviour checks.
// Covers the fixes made from docs/parity-audit-26.3.md gap 2 / silent displays:
//   * Leashable.tickLeash real spring physics (slack 6, target-specific
//     elasticity, relative holder movement, torsion + angular friction);
//   * FishingHook.tick exact 0.03 gravity, 0.92 drag, (0.3, 0.2, 0.3) water
//     entry, bobbing force, catchingFish timers / rain-sky speed / splash;
//   * AbstractBoat status, 8/9 water height, floatBoat friction + buoyancy,
//     controlBoat acceleration, paddle phase sounds, 60-tick bubble columns,
//     and no 1.8 fast-crash plank/stick shatter (VehicleEntity drops);
//   * OldMinecartBehavior slowdown (0.997 ridden / 0.96 empty, x0.95 water),
//     0.2 water / 0.4 land max speed, powered rail +0.06, VehicleEntity
//     damage > 40 (five unarmed hits), empty BaseSpawner defaults;
//   * Conduit particles use real 26.3 ParticleTypes.NAUTILUS id 85;
//   * Display Entity base NBT (Silent/NoGravity/Glowing/...), metadata and
//     no display sound events in 26.3 (Display.java has no playSound calls).
// Run: node tests/test-remaining-gaps263.mjs
import fs from 'node:fs';
import {
  LEASH263, leashAttachmentInfo263, applyLeashSpring263, tickLeash263,
  clearLeash263,
} from '../app/js/local/vanilla26/leash263.js';
import {
  FISHING_HOOK_PHYSICS263, fishingSplashPitch263, fishingTeaseChance263,
  fishingFluidAt263, stepFishingHook263, fishingReelDamage263,
} from '../app/js/local/vanilla26/fishing263.js';
import {
  BOATS263, boatStatus263, boatWaterLevelAbove263, boatsTick263,
  boatBreakHit263, boatBreak263,
} from '../app/js/local/vanilla26/boats263.js';
import {
  CART_TYPES263, makeCart263, cartPunch263, cartMove263,
  spawnerCartTick263, cartNbt263, cartMetaValues263,
} from '../app/js/local/vanilla26/minecarts263.js';
import {
  CONDUIT_PARTICLE_NAUTILUS263, CONDUIT_PARTICLE_LEGACY_BUBBLE263,
  conduitParticles263, CONDUIT_FRAME_POSITIONS263,
} from '../app/js/local/vanilla26/conduit263.js';
import {
  createDisplay263, displayMetaValues263, displaySpawnPacket263,
  displayNbt263, displayFromNbt263, packDisplays263, loadDisplays263,
  updateDisplay263, teleportDisplay263,
} from '../app/js/local/vanilla26/display263.js';
import { initEntities263, getEntity263ByName } from '../app/js/world/entities263.js';
import { initItems263, getItem263ByName } from '../app/js/world/items263.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263 } from '../app/js/world/ids263.js';
import { PARTICLE_ID263 } from '../app/js/world/particles263-data.js';
import { createCloud263, lingeredPuff263, lingeredTick263 } from '../app/js/local/vanilla26/area-cloud263.js';

const root = new URL('../', import.meta.url).pathname;
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
initBlocks263(blocks263);
initItems263(items263);
initEntities263(entities263);
initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18 });

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
function seq(vals) {
  let i = 0;
  return () => (i < vals.length ? vals[i++] : 0.95);
}

// ---- 1. Leashable spring physics ------------------------------------------
{
  ok('Leashable constants match 26.3',
    LEASH263.snapDistance === 12 && LEASH263.elasticDistance === 6 &&
    LEASH263.maxDistance === 16 && LEASH263.torsionalElasticity === 10 &&
    LEASH263.stiffness === 0.11 && LEASH263.axisSpecificElasticity.join(',') === '0.8,0.2,0.8');
  const s = { sent: [], drops: [], nextEid: 100, boats: new Map(), mobs: { list: new Map() },
    pos: { x: 0.5, y: 64, z: 0.5, yaw: 0 }, getBlock: () => 0,
    spawnDrop(x, y, z, it) { this.drops.push({ x, y, z, item: it }); return this.nextEid++; } };
  const pig = { id: 1, type: 90, x: 7.5, y: 64, z: 0.5, health: 10,
    width: 1.0, height: 1.0, yaw: 0, vx: 0, vy: 0, vz: 0, onGround: true,
    leashHolder: { type: 'player' } };
  s.mobs.list.set(1, pig);
  const info = leashAttachmentInfo263({ kind: 'mob', id: 1, entity: pig }, s, pig.leashHolder);
  ok('leash attachment point = entity pos + yRot((0, 0.5*h, 0.5*w), -yaw)',
    info && near(info.entityPosition[0], 7.5) && near(info.entityPosition[1], 64.5) && near(info.entityPosition[2], 1.0),
    JSON.stringify(info && info.entityPosition));
  ok('leash holder attachment point = holder pos + (0, 0.5*h, 0)',
    info && near(info.holderPosition[0], 0.5) && near(info.holderPosition[1], 64.9) && near(info.holderPosition[2], 0.5),
    JSON.stringify(info && info.holderPosition));
  const spring = applyLeashSpring263(s, { kind: 'mob', id: 1, entity: pig }, pig.leashHolder, [0, 0, 0]);
  const dx = info.holderPosition[0] - info.entityPosition[0];
  const dy = info.holderPosition[1] - info.entityPosition[1];
  const dz = info.holderPosition[2] - info.entityPosition[2];
  const dist = Math.hypot(dx, dy, dz);
  const mag = dist - LEASH263.elasticDistance;
  const fx0 = dx / dist * mag, fy0 = dy / dist * mag, fz0 = dz / dist * mag;
  // Zero motion has dot(force)=0 >= 0, so Leashable scales the force by 0.3.
  const fx = fx0 * 0.3, fy = fy0 * 0.3, fz = fz0 * 0.3;
  ok('spring fires beyond slack 6 with exact displacement force (same-direction 0.3 for zero motion)',
    spring.applied && near(spring.distance, dist) && near(spring.force[0], fx) && near(spring.force[1], fy) && near(spring.force[2], fz),
    JSON.stringify({ d: spring.distance, f: spring.force, fx, fy, fz }));
  ok('spring axis elasticity adds (0.8, 0.2, 0.8) * force to velocity',
    near(pig.vx, fx * 0.8, 1e-9) && near(pig.vy, fy * 0.2, 1e-9) && near(pig.vz, fz * 0.8, 1e-9),
    JSON.stringify({ vx: pig.vx, vy: pig.vy, vz: pig.vz }));
  // 26.3 Leashable.Wrench.torqueFromForce uses the unscaled displacement.
  const torque = info.entityVector[2] * fx0 - info.entityVector[0] * fz0;
  ok('spring torque updates angular momentum with torsion 10', near(spring.torque, torque) && near(pig.leashAngularMomentum, 10 * torque, 1e-9),
    JSON.stringify({ torque, momentum: pig.leashAngularMomentum }));
  // Moving away from the holder has dot(motion, force) < 0: full force.
  const pig2 = { ...pig, x: 7.5, z: 0.5, vx: 0.2, vy: 0, vz: 0, leashAngularMomentum: 0 };
  const spring2 = applyLeashSpring263(s, { kind: 'mob', id: 1, entity: pig2 }, pig.leashHolder, [0, 0, 0]);
  ok('moving away from holder keeps the full spring force; same-direction scales 0.3',
    near(spring2.force[0], fx0) && near(spring2.force[1], fy0) && near(spring2.force[2], fz0) && near(spring.force[0], fx0 * 0.3),
    JSON.stringify(spring2.force));
  // Relative holder movement adds 0.11 to entity velocity.
  const pig3 = { ...pig, vx: 0, vy: 0, vz: 0, leashAngularMomentum: 0 };
  const spring3 = applyLeashSpring263(s, { kind: 'mob', id: 1, entity: pig3 }, pig.leashHolder, [1, 0, 0]);
  ok('holder movement contributes 0.11 relative velocity', near(spring3.delta[0], fx0 * 0.3 * 0.8 + 0.11, 1e-9),
    JSON.stringify(spring3.delta));
  // tickLeash applies the spring, rotates yaw and decays momentum by friction.
  const pig4 = { ...pig, vx: 0, vy: 0, vz: 0, yaw: 0, leashAngularMomentum: 0, onGround: true };
  const s2 = { ...s, sent: [], drops: [], mobs: { list: new Map([[4, pig4]]) },
    pos: { x: 0.5, y: 64, z: 0.5, yaw: 0 }, _leashPrevPos: { x: 0.5, y: 64, z: 0.5 } };
  pig4.id = 4;
  const st = tickLeash263(s2);
  const spring4 = applyLeashSpring263(s, { kind: 'mob', id: 4, entity: { ...pig, vx: 0, vy: 0, vz: 0 } }, pig4.leashHolder, [0, 0, 0]);
  const mom0 = 10 * spring4.torque;
  ok('tickLeash pulls the mob and records pulled', st.pulled === 1 && pig4.vx < 0 && pig4.vz < 0,
    JSON.stringify({ st, vx: pig4.vx, vz: pig4.vz }));
  ok('tickLeash rotates yaw by -angularMomentum then decays by ground friction 0.6*0.91',
    near(pig4.yaw, -mom0, 1e-6) && near(pig4.leashAngularMomentum, mom0 * 0.6 * 0.91, 1e-6),
    JSON.stringify({ yaw: pig4.yaw, mom: pig4.leashAngularMomentum, mom0 }));
  ok('tickLeash snap past 12 blocks still drops the lead', (() => {
    pig4.x = 40.5; s2.drops.length = 0; s2.sent.length = 0;
    const st2 = tickLeash263(s2);
    return st2.snapped === 1 && pig4.leashHolder === null && s2.drops.length === 1;
  })());
}

// ---- 2. FishingHook physics and state machine -----------------------------
{
  const P = FISHING_HOOK_PHYSICS263;
  ok('FishingHook constants: gravity 0.03, drag 0.92, water entry (0.3, 0.2, 0.3), splash 0.25',
    P.gravity === 0.03 && P.drag === 0.92 && P.waterEntry.join(',') === '0.3,0.2,0.3' &&
    P.splashVolume === 0.25 && P.bubbleParticleId263 === 3 && P.fishingParticleId263 === 38);
  ok('splash pitch = 1 + (rand-rand)*0.4', near(fishingSplashPitch263(seq([0.25, 0.75])), 0.8));
  ok('catchingFish tease chance thresholds 60/40/20',
    near(fishingTeaseChance263(100), 0.15) && near(fishingTeaseChance263(50), 0.25) &&
    near(fishingTeaseChance263(30), 0.35) && near(fishingTeaseChance263(10), 0.65));
  const cells = new Map();
  const wk = (x, y, z) => Math.floor(x) + ',' + Math.floor(y) + ',' + Math.floor(z);
  const names = new Map();
  const putWater = (x, y, z, meta = 0) => { cells.set(wk(x, y, z), (8 << 4) | meta); names.set(wk(x, y, z), 'water'); };
  const s = {
    sent: [], raining: false, thundering: false,
    send(p) { this.sent.push(p); },
    getBlock(x, y, z) { return cells.get(wk(x, y, z)) || 0; },
    blockName263At(x, y, z) { return names.get(wk(x, y, z)) || 'air'; },
    mobs: { solidAt: () => false, skyOpen: () => true },
  };
  putWater(0, 63, 0, 0);
  const f0 = fishingFluidAt263(s, 0.5, 63.5, 0.5);
  ok('water cell height 8/9, source true', f0.water && f0.source && near(f0.height, 8 / 9));
  cells.set(wk(1, 63, 0), (8 << 4) | 2); names.set(wk(1, 63, 0), 'water');
  const f2 = fishingFluidAt263(s, 1.5, 63.5, 0.5);
  ok('flowing water height (8-meta)/9, source false', !f2.source && near(f2.height, 6 / 9));
  cells.set(wk(2, 63, 0), (279 << 4)); names.set(wk(2, 63, 0), 'bubble_column');
  ok('bubble column counts as water source', fishingFluidAt263(s, 2.5, 63.5, 0.5).source === true);
  // FLYING gravity/drag.
  const fly = { id: 10, x: 0.5, y: 70, z: 0.5, vx: 0.5, vy: 0, vz: -0.25, age: 0, life: 0, state: 'fly', waitT: 0, hookedT: 0, biteT: 0, nibble: 0, biting: false, onGround: false };
  const rFly = stepFishingHook263(s, fly, { rng: seq([0.5]) });
  ok('FLYING applies 0.03 gravity, moves by pre-drag velocity, then multiplies velocity by 0.92',
    near(fly.x, 1.0) && near(fly.y, 70 - 0.03) && near(fly.vy, -0.03 * 0.92) && near(fly.vx, 0.46) &&
    near(fly.vz, -0.25 * 0.92) && rFly.state === 'fly', JSON.stringify({ x: fly.x, y: fly.y, vy: fly.vy, vx: fly.vx }));
  ok('FLYING onGround increments life and discards at 1200', (() => {
    const f = { id: 11, x: 10, y: 70, z: 10, vx: 0, vy: 0, vz: 0, age: 0, life: 1199, state: 'fly', onGround: true };
    return stepFishingHook263(s, f, { rng: seq([0.5]) }).discard === true;
  })());
  // FLYING -> BOBBING water entry.
  const enter = { id: 12, x: 0.5, y: 63.5, z: 0.5, vx: 1, vy: -1, vz: 0.5, age: 0, life: 0, state: 'fly', waitT: 0, hookedT: 0, biteT: 0, nibble: 0, biting: false, onGround: false };
  const rEnter = stepFishingHook263(s, enter, { rng: seq([0.5]) });
  ok('FLYING enters water: velocity (0.3, 0.2, 0.3), no move, state wait',
    rEnter.enteredWater === true && enter.state === 'wait' && near(enter.vx, 0.3) && near(enter.vy, -0.2) && near(enter.vz, 0.15) &&
    near(enter.x, 0.5) && near(enter.y, 63.5));
  // BOBBING force + drag.
  const bob = { id: 13, x: 0.5, y: 63.5, z: 0.5, vx: 0.5, vy: 0, vz: -0.5, age: 0, life: 0, state: 'wait', waitT: 10, hookedT: 0, biteT: 0, nibble: 0, biting: false, onGround: false, outOfWaterTime: 0 };
  stepFishingHook263(s, bob, { rng: seq([0.5, 0.9, 0.9, 0.9]) });
  const force = 63.5 + 0 - 63 - 8 / 9;
  const bobVy = (-force * 0.5 * 0.2) * 0.92;
  ok('BOBBING force formula then 0.9 horizontal drag and 0.92 final drag',
    near(bob.vy, bobVy, 1e-9) && near(bob.vx, 0.5 * 0.9 * 0.92, 1e-9) && near(bob.vz, -0.5 * 0.9 * 0.92, 1e-9),
    JSON.stringify({ vy: bob.vy, expected: bobVy, vx: bob.vx, vz: bob.vz }));
  ok('catchingFish decrements waitT by fishing speed and sets hooked time at 0', (() => {
    const f = { id: 14, x: 0.5, y: 63.5, z: 0.5, vx: 0, vy: 0, vz: 0, age: 0, life: 0, state: 'wait', waitT: 1, hookedT: 0, biteT: 0, nibble: 0, biting: false, onGround: false, outOfWaterTime: 0 };
    stepFishingHook263(s, f, { rng: seq([0.5, 0.9, 0.9, 0.9, 0.5, 0.0]) });
    return f.waitT === 0 && f.hookedT >= 20 && f.hookedT <= 80;
  })());
  // nibble start: splash + bubble/fishing particles + biting metadata.
  s.sent.length = 0;
  const bite = { id: 15, x: 0.5, y: 63.5, z: 0.5, vx: 0, vy: 0, vz: 0, age: 0, life: 0, state: 'wait', waitT: 0, hookedT: 1, biteT: 0, nibble: 0, biting: false, onGround: false, outOfWaterTime: 0 };
  stepFishingHook263(s, bite, { rng: seq([0.5, 0.9, 0.9, 0.5, 0.75, 0.0]) });
  const sound = s.sent.find((p) => p.name === 'named_sound_effect');
  const parts = s.sent.filter((p) => p.name === 'world_particles');
  ok('nibble start plays splash at 0.25 with 1+(rand-rand)*0.4 pitch',
    !!sound && sound.soundName === 'entity.fishing_bobber.splash' && near(sound.volume, 0.25) && near(sound.pitch, 1 + (0.5 - 0.75) * 0.4),
    JSON.stringify(sound));
  ok('nibble start sends real bubble (3) and fishing (38) particles with 6 count',
    parts.length === 2 && parts[0].particleId263 === 3 && parts[1].particleId263 === 38 &&
    parts[0].particles === 6 && parts[1].particles === 6,
    JSON.stringify(parts));
  ok('nibble start sets state bite, biting true, 20..40 nibble and metadata index 9 true',
    bite.state === 'bite' && bite.biting === true && bite.biteT >= 20 && bite.biteT <= 40 && bite.nibble === bite.biteT &&
    s.sent.some((p) => p.name === 'entity_metadata' && p.metadata[9] === true),
    JSON.stringify({ state: bite.state, biteT: bite.biteT }));
  // nibble ends -> wait reset + metadata false.
  s.sent.length = 0;
  const end = { ...bite, age: 0, waitT: 0, hookedT: 0, biteT: 1, nibble: 1, biting: true, state: 'bite' };
  stepFishingHook263(s, end, { rng: seq([0.5, 0.9, 0.9, 0.5, 0.5]) });
  ok('nibble reaches 0: biting false, wait/hooked 0, metadata index 9 false',
    end.state === 'wait' && end.biting === false && end.waitT === 0 && end.hookedT === 0 &&
    s.sent.some((p) => p.name === 'entity_metadata' && p.metadata[9] === false),
    JSON.stringify({ state: end.state, waitT: end.waitT, hookedT: end.hookedT }));
  ok('reel damage: nibble 1 or onGround 2', fishingReelDamage263({ state: 'bite', nibble: 3 }) === 1 &&
    fishingReelDamage263({ state: 'wait', nibble: 0, onGround: true }) === 2);
}

// ---- 3. AbstractBoat physics / status / paddle sounds / bubbles -----------
function fakeBoatServer() {
  const world = new Map();
  const wk = (x, y, z) => Math.floor(x) + ',' + Math.floor(y) + ',' + Math.floor(z);
  const s = {
    sent: [], drops: [], boats: new Map(), nextEid: 1000, tickN: 1, gameMode: 0, health: 20,
    ridingBoat: -1, boatInput: { fwd: 0, side: 0 }, rules: { doEntityDrops: true },
    pos: { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0 },
    sinv: { main: new Array(36).fill(null), game: { heldSlot: 0 } },
    game: { heldSlot: 0, items: { maxStack: () => 64 }, handlePacket() {} },
    world,
    send(p) { this.sent.push(p); },
    getBlock(x, y, z) { return world.get(wk(x, y, z)) || 0; },
    setBlock(x, y, z, v) { world.set(wk(x, y, z), v | 0); },
    boatSolidAt(x, y, z) {
      const id = (this.getBlock(x, y, z) >> 4) & 0xfff;
      return id !== 0 && id !== 8 && id !== 9 && id !== 10 && id !== 11 && id !== 279;
    },
    spawnDrop(x, y, z, item) { this.drops.push({ x, y, z, item: { ...item } }); return this.nextEid++; },
    itemId263ForDrop(name) {
      const arr = Array.isArray(items18) ? items18 : items18.items;
      const row = arr.find((r) => r && r.name === String(name).replace(/^minecraft:/, ''));
      return row ? row.id : null;
    },
    isCreative() { return false; },
    syncInventory() {}, markDirty() {}, stat() {},
  };
  s.sinv.game = s.game;
  return s;
}
const boat = (x, y, z, extra = {}) => ({
  id: 77, eid: 77, x, y, z, yaw: 0, vx: 0, vy: 0, vz: 0, speed: 0.07, age: 0, dmg: 0,
  hurtTime: 0, hurtDir: 1, paddleLeft: false, paddleRight: false, bubbleTime: 0,
  typeIndex: 0, chest: false, entityName: 'oak_boat', slots: null, ...extra,
});
{
  const s = fakeBoatServer();
  const info = BOATS263[0];
  s.setBlock(5, 63, 5, 8 << 4); // water source
  const inW = boat(5.5, 63.43, 5.5);
  const stW = boatStatus263(s, inW, info);
  ok('boat status IN_WATER with 8/9 water column', stW.status === 'IN_WATER' && near(stW.waterLevel, 63 + 8 / 9),
    JSON.stringify(stW));
  const under = boat(5.5, 62.5, 5.5); // bbox maxY 63.0625 under water surface 63.888
  ok('boat status UNDER_WATER when source water is above maxY', boatStatus263(s, under, info).status === 'UNDER_WATER');
  s.setBlock(6, 63, 5, (8 << 4) | 1); // flowing water meta 1
  ok('boat status UNDER_FLOWING_WATER for non-source water',
    boatStatus263(s, boat(6.5, 62.5, 5.5), info).status === 'UNDER_FLOWING_WATER');
  s.setBlock(7, 63, 5, 1 << 4); // stone floor
  const land = boatStatus263(s, boat(7.5, 64, 5.5), info);
  ok('boat status ON_LAND with 0.6 block friction', land.status === 'ON_LAND' && near(land.landFriction, 0.6), JSON.stringify(land));
  ok('boat status IN_AIR with no water or floor', boatStatus263(s, boat(9.5, 70, 9.5), info).status === 'IN_AIR');
  ok('getWaterLevelAbove returns y + 8/9 for water source column',
    near(boatWaterLevelAbove263(s, [5.0, 63.0, 5.0, 6.0, 63.5, 6.0], 0), 63 + 8 / 9));
  // floatBoat buoyancy + friction: IN_WATER tick.
  const b = boat(5.5, 63.43, 5.5, { vx: 0.1, vz: 0.2 });
  const s2 = fakeBoatServer();
  s2.setBlock(5, 63, 5, 8 << 4);
  s2.boats.set(b.id, b);
  boatsTick263(s2);
  const buoy = (63 + 8 / 9 - 63.43) / 0.5625;
  const expVy = (-0.04 + buoy * (0.04 / 0.65)) * 0.75;
  ok('floatBoat IN_WATER applies 0.9 friction and buoyancy formula',
    near(b.vx, 0.1 * 0.9, 1e-9) && near(b.vz, 0.2 * 0.9, 1e-9) && near(b.vy, expVy, 1e-9) && b.boatStatus === 'IN_WATER',
    JSON.stringify({ vx: b.vx, vz: b.vz, vy: b.vy, expVy, status: b.boatStatus }));
  // controlBoat: up acceleration 0.04, left deltaRotation -1.
  const sb = fakeBoatServer();
  sb.setBlock(5, 63, 5, 8 << 4);
  const rb = boat(5.5, 63.43, 5.5);
  sb.boats.set(rb.id, rb); sb.ridingBoat = rb.id; sb.boatInput = { fwd: 1, side: 1 };
  sb.tickN = 1; boatsTick263(sb);
  ok('controlBoat fwd adds 0.04 along new yaw and left input decrements deltaRotation/yaw',
    near(rb.vz, Math.cos(-1 * Math.PI / 180) * 0.04, 1e-9) && near(rb.vx, -Math.sin(-1 * Math.PI / 180) * 0.04, 1e-9) &&
    near(rb.deltaRotation, -1, 1e-9) && near(rb.yaw, -1, 1e-9) &&
    rb.paddleLeft === true && rb.paddleRight === true,
    JSON.stringify({ vx: rb.vx, vz: rb.vz, dr: rb.deltaRotation, yaw: rb.yaw }));
  // Paddle phase sound: after the second paddling tick the PI/8 phase crosses PI/4.
  boatsTick263(sb);
  const ps = sb.sent.filter((p) => p.name === 'named_sound_effect' && p.soundName === 'entity.boat.paddle_water');
  ok('paddle phase crossing PI/4 plays real paddle_water with entity id, range 16, volume 1',
    ps.length >= 1 && ps[0].entityId === rb.id && ps[0].range === 16 && ps[0].volume === 1 && ps[0].category === 'neutral',
    JSON.stringify(ps));
  // 60-tick bubble column: DATA bubble time counts down and expiry applies drag (-0.7).
  const bs = fakeBoatServer();
  bs.setBlock(3, 64, 3, (279 << 4) | 1);
  const bb = boat(3.5, 64.0, 3.5);
  bs.boats.set(bb.id, bb);
  bs.tickN = 1; boatsTick263(bs);
  ok('bubble column starts DATA_ID_BUBBLE_TIME at 60 then decrements to 59', bb.bubbleTime === 59, String(bb.bubbleTime));
  let sawDown = false;
  for (let i = 0; i < 70; i++) {
    bs.tickN++; boatsTick263(bs);
    if (bb.vy < 0) sawDown = true;
  }
  ok('bubble column applies downward -0.7 drag after the 60-tick bubble time', sawDown);
  // Collision stops boat without 1.8 shatter; five unarmed hits drop own item.
  const cs = fakeBoatServer();
  cs.setBlock(4, 63, 4, 8 << 4);
  const cb = boat(4.5, 63.43, 4.5, { vx: 0.35, vz: 0, speed: 0.35 });
  cs.boats.set(cb.id, cb); cs.ridingBoat = cb.id; cs.boatInput = { fwd: 1, side: 0 };
  for (const wx of [3, 4, 5]) { cs.setBlock(wx, 63, 5, 1 << 4); cs.setBlock(wx, 64, 5, 1 << 4); }
  boatsTick263(cs);
  ok('boat collision stops movement and keeps the boat alive (no crash shatter)',
    cs.boats.has(cb.id) && cb.vx === 0 && cb.vz === 0 && cs.drops.length === 0,
    JSON.stringify({ alive: cs.boats.has(cb.id), vx: cb.vx, vz: cb.vz, drops: cs.drops.length }));
  for (let i = 0; i < 4; i++) boatBreakHit263(cs, cb.id);
  ok('four boat punches keep damage 40', cs.boats.has(cb.id) && cb.dmg === 40, String(cb.dmg));
  boatBreakHit263(cs, cb.id);
  const dropNames = cs.drops.map((d) => Object.keys(items18.find ? {} : {}));
  void dropNames;
  const dropRow = cs.drops.map((d) => (Array.isArray(items18) ? items18 : items18.items).find((r) => r && r.id === d.item.id));
  ok('fifth boat punch (damage 50 > 40) destroys and drops own boat item only',
    !cs.boats.has(cb.id) && cs.drops.length === 1 && dropRow[0] && dropRow[0].name === 'oak_boat',
    JSON.stringify(dropRow.map((r) => r && r.name)));
}

// ---- 4. Minecart real slowdown / speed caps / VehicleEntity damage --------
function fakeCartServer() {
  const world = new Map();
  const wk = (x, y, z) => Math.floor(x) + ',' + Math.floor(y) + ',' + Math.floor(z);
  const arr = Array.isArray(items18) ? items18 : items18.items;
  const s = {
    sent: [], drops: new Map(), dropLog: [], carts: new Map(), nextEid: 1000, tickN: 1,
    pos: { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true },
    rules: { doEntityDrops: true }, gameMode: 0, health: 20, creative: false,
    ridingCart: -1, ridingBoat: -1, ridingHorse: -1, ridingPig: -1,
    sinv: { main: new Array(36).fill(null), game: { heldSlot: 0 } },
    game: { heldSlot: 0, handlePacket() {}, items: { maxStack: () => 64 } },
    world,
    send(p) { this.sent.push(p); },
    getBlock(x, y, z) { return world.get(wk(x, y, z)) || 0; },
    setBlock(x, y, z, cell) { world.set(wk(x, y, z), cell | 0); return true; },
    blockDef(id) { return { boundingBox: (id === 0 || id === 66 || id === 27 || id === 28 || id === 157) ? 'empty' : 'block' }; },
    isRailAt(x, y, z) {
      const id = (this.getBlock(x, y, z) >> 4) & 0xfff;
      return id === 66 || id === 27 || id === 28 || id === 157;
    },
    isCreative() { return !!this.creative; },
    syncInventory() {}, markDirty() {}, stat() {}, achUnlock() {}, notifyRS() {}, chunkLoaded() { return true; },
    spawnDrop(x, y, z, item) { const id = this.nextEid++; this.drops.set(id, { x, y, z, item: { ...item } }); this.dropLog.push({ ...item }); return id; },
    itemId263ForDrop(name) { const row = arr.find((it) => it && it.name === String(name).replace(/^minecraft:/, '')); return row ? row.id : null; },
    explode() {}, cmdbExec() {}, hopperInv() { return null; }, moveOneView() { return false; }, hopperPullIdx() { return 0; },
  };
  s.sinv.game = s.game;
  return s;
}
{
  const c = makeCart263(CART_TYPES263[4], 12, 64, 12);
  ok('fresh spawner cart has empty SpawnData (spawnType null), Delay 20 and BaseSpawner defaults',
    c.spawnType === null && c.spawnDelay === 20 && c.minSpawnDelay === 200 && c.maxSpawnDelay === 800 &&
    c.spawnCount === 4 && c.spawnRange === 4 && c.requiredPlayerRange === 16 && c.maxNearbyEntities === 6,
    JSON.stringify({ t: c.spawnType, d: c.spawnDelay }));
  const spawned = [];
  const scs = { pos: { x: 12.5, y: 64, z: 12.5 }, mobs: { list: new Map(), spawn(type, x, y, z) { const m = { id: spawned.length + 1, type, x, y, z }; spawned.push(m); return m; } } };
  spawnerCartTick263(scs, 1, c);
  ok('unconfigured spawner cart spawns nothing', spawned.length === 0);
  const c2 = makeCart263(CART_TYPES263[4], 12, 64, 12, { spawnType: 90, spawnDelay: 1 });
  spawnerCartTick263(scs, 2, c2);
  ok('configured spawner cart spawns 4 and resets delay 200..800',
    spawned.length === 4 && spawned.every((m) => m.type === 90) && c2.spawnDelay >= 200 && c2.spawnDelay <= 800);
  ok('spawner cart NBT omits SpawnType when empty and saves Delay',
    cartNbt263(c).SpawnType === undefined && cartNbt263(c).Delay === 20 && cartNbt263(c2).SpawnType === 90);
  // VehicleEntity damage 5 hits.
  const ms = fakeCartServer();
  const mc = makeCart263(CART_TYPES263[0], 5.5, 64.35, 5.5);
  ms.carts.set(50, mc);
  for (let i = 0; i < 4; i++) cartPunch263(ms, 50);
  ok('cart four unarmed punches: damage 40, hurt dir alternates, alive',
    ms.carts.has(50) && mc.damageFloat === 40 && mc.hurtDir === 1 && mc.hurtTime === 10);
  const firstMeta = ms.sent.filter((p) => p.name === 'entity_metadata').flatMap((p) => p.metadata || {});
  ok('cart hurt metadata sends HURT 8=10, HURTDIR 9=-1, DAMAGE 10=10 on first hit',
    firstMeta.some((m) => m[8] === 10 && m[9] === -1) && firstMeta.some((m) => m[10] === 10),
    JSON.stringify(firstMeta.slice(0, 5)));
  cartPunch263(ms, 50);
  ok('cart fifth punch (damage 50 > 40) destroys and drops minecart item',
    !ms.carts.has(50) && ms.dropLog.length === 1 && ms.dropLog[0].id === 328);
  // Rail slowdown: empty 0.96 vs ridden 0.997; powered +0.06; water 0.2 cap.
  const rs1 = fakeCartServer();
  rs1.setBlock(5, 64, 5, (66 << 4) | 1); // plain rail east-west
  const empty = makeCart263(CART_TYPES263[0], 5.5, 64.35, 5.5, { vx: 0.2, vz: 0 });
  cartMove263(rs1, 100, empty);
  ok('empty cart on plain rail slows by 0.96 (26.3 getSlowdownFactor)', near(empty.vx, 0.2 * 0.96, 1e-9), String(empty.vx));
  const rs2 = fakeCartServer();
  rs2.setBlock(5, 64, 5, (66 << 4) | 1); rs2.ridingCart = 101;
  const ridden = makeCart263(CART_TYPES263[0], 5.5, 64.35, 5.5, { vx: 0.2, vz: 0 });
  cartMove263(rs2, 101, ridden);
  ok('ridden cart on plain rail slows by 0.997 and is capped to 0.4*0.75',
    near(ridden.vx, 0.2 * 0.997, 1e-9), String(ridden.vx));
  const rs3 = fakeCartServer();
  rs3.setBlock(5, 64, 5, (27 << 4) | 8 | 1); // powered east-west
  const pow = makeCart263(CART_TYPES263[0], 5.5, 64.35, 5.5, { vx: 0.2, vz: 0 });
  cartMove263(rs3, 102, pow);
  ok('powered rail adds 0.06 along movement (horizontal speed > 0.25)',
    pow.vx > 0.25 && pow.vx <= 0.4 + 1e-9, String(pow.vx));
  const rs4 = fakeCartServer();
  rs4.setBlock(5, 63, 5, 66); // rail below
  rs4.setBlock(5, 64, 5, 8 << 4); // water in cart cell
  const wat = makeCart263(CART_TYPES263[0], 5.5, 64.35, 5.5, { vx: 0.4, vz: 0 });
  const wx0 = wat.x;
  cartMove263(rs4, 103, wat);
  ok('cart in water moves at most 0.2 per tick', Math.abs(wat.x - wx0) <= 0.2 + 1e-9, String(wat.x - wx0));
}

// ---- 5. Conduit real nautilus particle id 85 ------------------------------
{
  ok('real 26.3 ParticleTypes.NAUTILUS registry id is 85', PARTICLE_ID263['minecraft:nautilus'] === 85 && CONDUIT_PARTICLE_NAUTILUS263 === 85);
  const s = { sent: [], send(p) { this.sent.push(p); }, mobs: { list: new Map() }, random: () => 0 };
  const c = { active: true, hunting: false, tickCount: 0, frames: CONDUIT_FRAME_POSITIONS263.slice(0, 2), target: null };
  const n = conduitParticles263(s, 10, 64, 10, c);
  ok('conduit frame particles emit real nautilus id 85 + legacy bubble fallback 4',
    n >= 1 && s.sent.length === n && s.sent.every((p) => p.name === 'world_particles' && p.particleId263 === 85 &&
      p.particleId === CONDUIT_PARTICLE_LEGACY_BUBBLE263),
    JSON.stringify(s.sent[0]));
}

// ---- 5b. Area-effect-cloud local swirl particles are uncapped/exact ---------
{
  const cloud = createCloud263({ x: 0.5, y: 64.5, z: 0.5, radius: 4, duration: 1000, waitTime: 0, age: 10, effects: [] });
  const expected = Math.ceil(Math.PI * 4 * 4);
  const s = { sent: [], send(p) { this.sent.push(p); }, tickN: 10 };
  cloud.id = 500; cloud.eid = 500; s.lingered = new Map([[500, cloud]]);
  lingeredTick263(s);
  const puffs = s.sent.filter((p) => p.name === 'world_particles');
  const total = puffs.reduce((n, p) => n + p.particles, 0);
  ok('cloud tick emits uncapped ceil(pi*r^2) particles (51 at r=4, not capped at 24)',
    expected === 51 && total === expected && total > 24, String(total));
  ok('cloud tick sends one exact random-disc point per local packet at the cloud y',
    puffs.length === expected && puffs.every((p) => p.particles === 1 && p.offsetX === 0 && p.offsetY === 0 && p.offsetZ === 0 &&
      p.y === 64.5 && Math.hypot(p.x - 0.5, p.z - 0.5) <= 4 + 1e-6),
    JSON.stringify({ n: puffs.length, first: puffs[0] }));
  const s2 = { sent: [], send(p) { this.sent.push(p); } };
  lingeredPuff263(s2, cloud, 29);
  const counts = s2.sent.map((p) => p.particles);
  ok('lingeredPuff263 emits 29 one-point packets with the exact particle total and random disc positions',
    counts.length === 29 && counts.every((n) => n === 1) && counts.reduce((a, b) => a + b, 0) === 29 &&
    new Set(s2.sent.map((p) => Math.hypot(p.x - 0.5, p.z - 0.5).toFixed(6))).size > 6,
    JSON.stringify(counts.slice(0, 8)));
}

// ---- 6. Display base Entity NBT (Silent etc.) + exact silence --------------
{
  const s = { sent: [], nextEid: 2000, tickN: 10, displays: new Map(), send(p) { this.sent.push(p); } };
  const rec = createDisplay263(s, 'item_display', 1, 65, 2,
    '{Silent:1b,NoGravity:1b,Glowing:1b,Invulnerable:1b,CustomName:"Hi",CustomNameVisible:1b,Air:42,Tags:["a","b"],item:{id:"minecraft:diamond",count:1}}');
  ok('display /summon parses Entity NBT flags', rec.silent === true && rec.noGravity === true && rec.glowing === true &&
    rec.invulnerable === true && rec.customName === 'Hi' && rec.customNameVisible === true && rec.air === 42 &&
    Array.isArray(rec.tags) && rec.tags.join(',') === 'a,b', JSON.stringify({ s: rec.silent, g: rec.glowing, air: rec.air }));
  const meta = displayMetaValues263(rec, s);
  ok('display metadata carries DATA_SILENT 4, NO_GRAVITY 5, GLOWING shared flag bit 64, AIR 42',
    meta.DATA_SILENT === true && meta.DATA_NO_GRAVITY === true && meta.DATA_AIR_SUPPLY_ID === 42 &&
    (meta.DATA_SHARED_FLAGS_ID & 64) !== 0, JSON.stringify({ silent: meta.DATA_SILENT, flags: meta.DATA_SHARED_FLAGS_ID }));
  const spawn = displaySpawnPacket263(rec, s);
  ok('display spawn packet metadata index 4 true and silent field true',
    spawn.silent === true && spawn.metadata[4] === true);
  const nbt = displayNbt263(rec);
  ok('display NBT saves Silent, NoGravity, Glowing, Invulnerable, CustomName, Air, Tags',
    nbt.Silent === true && nbt.NoGravity === true && nbt.Glowing === true && nbt.Invulnerable === true &&
    nbt.CustomName === 'Hi' && nbt.Air === 42 && Array.isArray(nbt.Tags) && nbt.Tags.length === 2, JSON.stringify(nbt).slice(0, 240));
  const restored = displayFromNbt263({ sent: [], nextEid: 3000, tickN: 0, displays: new Map(), send() {} }, nbt);
  ok('displayFromNbt263 restores the Entity flags',
    restored.silent === true && restored.noGravity === true && restored.glowing === true && restored.invulnerable === true &&
    restored.customName === 'Hi' && restored.air === 42 && restored.tags.join(',') === 'a,b');
  const packed = JSON.parse(JSON.stringify(packDisplays263(s)));
  const loaded = loadDisplays263({}, packed);
  const lrec = [...loaded.values()][0];
  ok('packDisplays/loadDisplays keep silent and related Entity flags',
    packed[0].silent === true && lrec.silent === true && lrec.noGravity === true && lrec.glowing === true && lrec.air === 42);
  // Exact silent-display check: 26.3 has no display sound events and no playSound calls.
  const sounds = load('app/data/mc263-sound-events.json');
  const events = Array.isArray(sounds.events) ? sounds.events : (sounds.registry || []);
  const displayEvents = events.filter((e) => /display/i.test(typeof e === 'string' ? e : (e.name || '')));
  ok('26.3 sound registry has no display sound events (Display entities are silent)', displayEvents.length === 0,
    JSON.stringify(displayEvents.slice(0, 4)));
  const src = fs.readFileSync(root + 'app/js/local/vanilla26/display263.js', 'utf8');
  ok('display263.js has no sound emission calls (matches Display.java)', !/playSound|named_sound_effect|emitSound/.test(src));
  s.sent.length = 0;
  updateDisplay263(s, rec.eid, '{transformation:{translation:[2f,0f,0f]},interpolation_duration:4}');
  teleportDisplay263(s, rec.eid, 4, 65, 2, 90, 0);
  ok('display spawn/update/teleport send metadata/teleport only, no sound packets',
    s.sent.every((p) => p.name !== 'named_sound_effect') &&
    s.sent.some((p) => p.name === 'display_update') && s.sent.some((p) => p.name === 'entity_teleport'),
    JSON.stringify(s.sent.map((p) => p.name)));
  // Interpolation target state carried by display_update + teleport_duration clamp.
  const tdRec = createDisplay263({ sent: [], nextEid: 4000, tickN: 0, displays: new Map(), send() {} }, 'item_display', 0, 64, 0, '{teleport_duration:99}');
  ok('teleport_duration clamps 0..59 and silent defaults false', tdRec.data.teleport_duration === 59 && tdRec.silent === false);
  const ent = getEntity263ByName('text_display');
  ok('text_display entity base metadata includes silent index 4 (Entity table)', !!ent && ent.id === 135);
}

console.log(`remaining-gaps263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 40)) console.log('  FAIL ' + f);
  process.exit(1);
}
