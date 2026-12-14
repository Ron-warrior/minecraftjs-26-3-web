// Player movement parity, locked to the measured numbers in our reference
// parity notes (climbing-parity.md, spectator-flight-fixes.md,
// sleeping-camera-fixes-2026-10-28.md). The live game is the 1.8.9-style
// engine, so the 1.8.9 row of each note is the one that applies.
// Run: node tests/test-parity-movement.mjs
import { readFileSync } from 'node:fs';
import { initBlocks, blocksByName } from '../app/js/world/blocks.js';
import { LocalPlayer } from '../app/js/game/physics.js';
import { startSleeping, sleepingCamera, stopSleeping } from '../app/js/game/bed-sleep.js';

initBlocks(
  JSON.parse(readFileSync(new URL('../app/data/blocks.json', import.meta.url), 'utf8')),
  JSON.parse(readFileSync(new URL('../app/data/blockCollisionShapes.json', import.meta.url), 'utf8')),
);

let fails = 0, checks = 0;
const assert = (c, m) => { checks++; if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok  ', m); };
const near = (a, b, eps, m) => assert(Math.abs(a - b) <= eps, `${m} (got ${a}, want ${b})`);
const st = (name, meta = 0) => (blocksByName[name].id << 4) | meta;

// ---- stub world -----------------------------------------------------------
function mkWorld(cells = new Map(), boxes = []) {
  return {
    getState: (x, y, z) => cells.get(x + ',' + y + ',' + z) ?? 0,
    getCollisions: () => boxes,
    isLoaded: () => true,
  };
}
function mkPlayer() {
  const p = new LocalPlayer();
  p.x = 0.5; p.y = 64; p.z = 0.5;
  p.prevX = p.x; p.prevY = p.y; p.prevZ = p.z;
  p._bb = null;
  return p;
}

// ===========================================================================
// 1. Climbable vegetation — 1.8.9 LivingEntity.moveEntityWithHeading:
//    horizontal limit 0.15, descent limit -0.15, crouch holds position,
//    wall-assisted ascent 0.2, fall distance reset, spectator excluded.
// ===========================================================================
{
  const cells = new Map([['0,64,0', st('ladder')], ['1,64,0', st('vine')]]);
  const w = mkWorld(cells);
  const p = mkPlayer();
  assert(p.isOnLadder(mkWorld()) === false, 'climbing: air is not climbable');
  p.x = 0.5; p.z = 0.5;
  assert(p.isOnLadder(w) === true, 'climbing: ladder is climbable');
  p.x = 1.5;
  assert(p.isOnLadder(w) === true, 'climbing: vine is climbable');
  // Plants the note says must NOT climb (kelp, hanging roots, glow lichen, nether roots)
  for (const name of ['kelp', 'tall_grass', 'waterlily', 'deadbush']) {
    if (!blocksByName[name]) continue;
    const w2 = mkWorld(new Map([['0,64,0', st(name)]]));
    p.x = 0.5;
    assert(p.isOnLadder(w2) === false, `climbing: ${name} is not climbable`);
  }
}

// descent limit -0.15F, then the normal 0.08 gravity and 0.98 drag
{
  const p = mkPlayer();
  p.y = 64.2; // on the ladder cell below the feet box centre
  p.motionY = -0.5;
  p._moveWithHeading(mkWorld(new Map([['0,64,0', st('ladder')]])), 0, 0, 0.02);
  near(p.motionY, (-0.15 - 0.08) * 0.98, 1e-6, 'climbing: descent is limited to -0.15 before gravity');
}

// crouch on a ladder stops the descent
{
  const p = mkPlayer();
  p.y = 64.2; p.motionY = -0.5; p.sneaking = true;
  p._moveWithHeading(mkWorld(new Map([['0,64,0', st('ladder')]])), 0, 0, 0.02);
  near(p.motionY, (0 - 0.08) * 0.98, 1e-6, 'climbing: crouching on a ladder holds 0 vertical speed');
}

// wall-assisted ascent 0.2F when the player pushes into the ladder
{
  const p = mkPlayer();
  p.y = 64.2; p.motionX = 0.5; p.motionY = 0;
  // wall stops +x: player half width 0.3, so a face at x+0.3
  const wall = [0.9, 60, -2, 3, 70, 2];
  p._moveWithHeading(mkWorld(new Map([['0,64,0', st('ladder')]]), [wall]), 0, 0, 0.02);
  assert(p.collidedH, 'climbing: the test wall stopped horizontal movement');
  near(p.motionY, (0.2 - 0.08) * 0.98, 1e-6, 'climbing: wall-assisted ascent adds 0.2');
  assert(p.fallDistance === 0, 'climbing: fall distance resets on a ladder');
}

// horizontal speed limit 0.15F, then the ground drag 0.6 * 0.91
{
  const p = mkPlayer();
  p.y = 64.2; p.onGround = true; p.motionX = 0; p.landMovementFactor = 2;
  p._moveWithHeading(mkWorld(new Map([['0,64,0', st('ladder')]])), 1, 0, 0.02);
  near(Math.abs(p.motionX), 0.15 * (0.6 * 0.91), 1e-6, 'climbing: horizontal speed is capped at 0.15');
}

// spectator is never on a ladder (the note: spectator exclusion)
{
  const p = mkPlayer();
  p.spectator = true; p.x = 0.5;
  assert(p.isOnLadder(mkWorld(new Map([['0,64,0', st('ladder')]]))) === false, 'climbing: a spectator is not on a ladder');
}

// ===========================================================================
// 2. Spectator flight — 1.8.9 Player.tick sets noclip and clears onGround
//    before local movement; vertical damping 0.6; sneak slowdown kept.
// ===========================================================================
{
  const p = mkPlayer();
  p.spectator = true; p.allowFlying = true; p.onGround = true; p.noClip = false;
  p.tick(mkWorld(), {});
  assert(p.noClip === true, 'spectator: first tick sets noclip before movement');
  assert(p.onGround === false, 'spectator: first tick clears onGround');
  assert(p.flying === true, 'spectator: spectator is flying');
}
{
  const p = mkPlayer();
  p.spectator = true; p.flying = true; p.allowFlying = true; p.noClip = true;
  p.y = 80; p.motionY = 0.3;
  p.tick(mkWorld(), {});
  near(p.motionY, Math.fround(0.3) * 0.6, 1e-6, 'spectator: vertical damping is 0.6 per tick');
}
{
  const run = (sneak) => {
    const p = mkPlayer();
    p.spectator = true; p.flying = true; p.allowFlying = true; p.noClip = true;
    p.y = 80; p.yaw = 0; p.flySpeed = 0.05;
    p.tick(mkWorld(), { forward: true, sneak });
    return p.motionZ;
  };
  const plain = run(false), crouched = run(true);
  assert(plain > 0, 'spectator: forward input moves the player');
  near(crouched / plain, 0.3, 0.02, 'spectator: crouching keeps the 0.3 horizontal slowdown while flying');
}

// ===========================================================================
// 3. Sleeping — 1.8.9 EntityPlayer.trySleep: bed centre, y + 0.6875,
//    0.2 x 0.2 pose; the camera keeps the bed yaw and no pitch.
// ===========================================================================
for (const [meta, facing, angle] of [[0, 'south', 0], [1, 'west', 90], [2, 'north', 180], [3, 'east', 270]]) {
  const cell = new Map([['3,70,4', st('bed', meta)]]);
  const game = { world: mkWorld(cell), player: mkPlayer(), sleeping: false, bedPos: null, cameraEntity: null, debugCam: false };
  startSleeping(game, { x: 3, y: 70, z: 4 });
  near(game.player.y, 70 + 0.6875, 1e-9, `sleeping: ${facing} bed puts the player at y + 0.6875`);
  near(game.player.width, Math.fround(0.2), 1e-9, `sleeping: ${facing} bed uses the 0.2 width pose`);
  near(game.player.height, Math.fround(0.2), 1e-9, `sleeping: ${facing} bed uses the 0.2 height pose`);
  const cam = sleepingCamera(game, 1);
  assert(cam !== null, `sleeping: ${facing} bed has a sleep camera`);
  near(cam.pitch, 0, 1e-9, `sleeping: ${facing} bed camera pitch is 0`);
  near(cam.yaw, angle + 180, 1e-9, `sleeping: ${facing} bed camera faces the foot of the bed`);
  stopSleeping(game);
  near(game.player.height, Math.fround(1.8), 1e-9, `sleeping: waking on a ${facing} bed restores the 1.8 height`);
}

console.log(`\nmovement parity: ${checks} checks, ${fails} failed`);
if (fails) process.exit(1);
