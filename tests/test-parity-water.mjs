// Water and bubble-column movement parity, locked to the measured numbers in
// our reference parity notes (water-chat-world-fixes-2026-10-25.md and
// input-and-shader-compatibility.md). Our engine keeps the 1.8.9 water numbers
// and the 1.13 bubble-column rule the notes state.
// Run: node tests/test-parity-water.mjs
import { readFileSync } from 'node:fs';
import { initBlocks, blocksByName } from '../app/js/world/blocks.js';
import { LocalPlayer, bubbleMotionY } from '../app/js/game/physics.js';

initBlocks(
  JSON.parse(readFileSync(new URL('../app/data/blocks.json', import.meta.url), 'utf8')),
  JSON.parse(readFileSync(new URL('../app/data/blockCollisionShapes.json', import.meta.url), 'utf8')),
);

let fails = 0, checks = 0;
const assert = (c, m) => { checks++; if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok  ', m); };
const near = (a, b, eps, m) => assert(Math.abs(a - b) <= eps, `${m} (got ${a}, want ${b})`);
const st = (name, meta = 0) => (blocksByName[name].id << 4) | meta;
const BC = blocksByName.bubble_column ? blocksByName.bubble_column.id : 279;

// ---- stub world -----------------------------------------------------------
// cells: explicit states. fill: a default state for every other cell (water).
function mkWorld(cells = new Map(), { fill = 0, boxes = null } = {}) {
  return {
    getState: (x, y, z) => cells.get(x + ',' + y + ',' + z) ?? fill,
    getCollisions: boxes || (() => []),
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
const waterWorld = (extra = new Map(), opts = {}) => mkWorld(extra, { fill: st('water'), ...opts });

// ===========================================================================
// 1. Water movement — 1.8.9 LivingEntity.moveEntityWithHeading:
//    horizontal drag 0.8, vertical drag 0.8, water gravity 0.02, jump assist
//    0.04, upward steering 0.3 out of the water, Depth Strider III table.
// ===========================================================================
{
  const p = mkPlayer();
  p.inWater = true;
  const w = waterWorld();
  p.motionX = 1; p.motionY = 0;
  p._moveWithHeading(w, 0, 0, 0.02);
  near(p.motionX, Math.fround(0.8), 1e-9, 'water: horizontal drag is 0.8');
  near(p.motionY, -0.02, 1e-9, 'water: gravity is 0.02 per tick');
}

{
  const p = mkPlayer();
  p.inWater = true;
  p.fallDistance = 6;
  p.handleWaterMovement(waterWorld());
  assert(p.inWater === true, 'water: the body box reaches the water');
  near(p.fallDistance, 0, 1e-9, 'water: entering water resets fall distance');
}

// Depth Strider III on the ground uses the 0.54600006 / landMovementFactor table.
{
  const p = mkPlayer();
  p.inWater = true; p.onGround = true; p.depthStrider = 3; p.motionX = 1;
  p._moveWithHeading(waterWorld(), 0, 0, 0.02);
  near(p.motionX, 0.54600006, 1e-6, 'water: Depth Strider III drags 0.54600006 on the ground');
}
// The same enchantment is halved while not on the ground.
{
  const p = mkPlayer();
  p.inWater = true; p.onGround = false; p.depthStrider = 3; p.motionX = 1;
  p._moveWithHeading(waterWorld(), 0, 0, 0.02);
  near(p.motionX, 0.67300003, 1e-6, 'water: Depth Strider III is halved in the air');
}
// Dolphin's Grace swims like Depth Strider III.
{
  const p = mkPlayer();
  p.inWater = true; p.onGround = true; p.dolphinsGrace = true; p.motionX = 1;
  p._moveWithHeading(waterWorld(), 0, 0, 0.02);
  near(p.motionX, 0.54600006, 1e-6, "water: Dolphin's Grace uses the Depth Strider III drag");
}

// Jump assist in water: 0.04F before travel, so 0.04 * 0.8 = 0.032 more than a plain tick.
{
  const run = (jump) => {
    const p = mkPlayer();
    p.tick(waterWorld(), { jump });
    return p.motionY;
  };
  const plain = run(false), jumped = run(true);
  near(plain, -0.02, 1e-9, 'water: a plain tick falls by 0.02');
  near(jumped, 0.012, 1e-9, 'water: jump adds 0.04 before the 0.8 vertical drag');
  near(jumped - plain, 0.04 * 0.8, 1e-9, 'water: the jump assist is 0.04');
}

// Upward steering 0.3 when the player pushes into a wall under water.
{
  const p = mkPlayer();
  p.inWater = true; p.motionX = 0.5; p.motionY = 0;
  // the wall only answers once the swept box would pass x = 0.9, so the offset
  // position check after the stop still sees a free cell
  const boxes = (bb) => (bb[3] > 0.9 ? [[0.9, 60, -2, 3, 70, 2]] : []);
  p._moveWithHeading(waterWorld(new Map(), { boxes }), 0, 0, 0.02);
  assert(p.collidedH === true, 'water: the wall stopped the swim');
  near(p.motionY, Math.fround(0.3), 1e-9, 'water: wall steering lifts the player to 0.3');
}

// ===========================================================================
// 2. Bubble column — BlockBubbleColumn.entityInside (1.13):
//    down 0.03 with a -0.3 limit, up 0.06 with a 0.7 limit; with air directly
//    above the column the limits become -0.9 / 1.8 and the lift is 0.1.
// ===========================================================================
const bubbleWorld = (drag, airAbove, extra) => {
  const cells = new Map([['0,64,0', (BC << 4) | (drag ? 1 : 0)]]);
  if (!airAbove) cells.set('0,65,0', st('stone'));
  if (extra) for (const [k, v] of extra) cells.set(k, v);
  return mkWorld(cells);
};
const swim = (p, world) => { p.inWater = true; p._moveWithHeading(world, 0, 0, 0.02); return p.motionY; };

{
  const p = mkPlayer();
  assert(p.bubbleDrag(bubbleWorld(true, false)) === 1, 'bubbles: a drag column returns 1');
  assert(p.bubbleDrag(bubbleWorld(false, false)) === -1, 'bubbles: a lift column returns -1');
  assert(p.bubbleDrag(mkWorld()) === 0, 'bubbles: no column returns 0');
  assert(p.bubbleAirAbove(bubbleWorld(true, true)) === true, 'bubbles: air above is detected');
  assert(p.bubbleAirAbove(bubbleWorld(true, false)) === false, 'bubbles: a block above is detected');
}

// the numbers themselves: 0.03 / -0.3, 0.06 / 0.7, and the air-above widening
{
  near(bubbleMotionY(0, true, false), -0.03, 1e-9, 'bubbles: drag subtracts 0.03');
  near(bubbleMotionY(-5, true, false), -0.3, 1e-9, 'bubbles: drag stops at -0.3 with a block above');
  near(bubbleMotionY(0, false, false), 0.06, 1e-9, 'bubbles: lift adds 0.06 with a block above');
  near(bubbleMotionY(5, false, false), 0.7, 1e-9, 'bubbles: lift stops at 0.7 with a block above');
  near(bubbleMotionY(-5, true, true), -0.9, 1e-9, 'bubbles: drag reaches -0.9 with air above');
  near(bubbleMotionY(0, false, true), 0.1, 1e-9, 'bubbles: lift adds 0.1 with air above');
  near(bubbleMotionY(5, false, true), 1.8, 1e-9, 'bubbles: lift reaches 1.8 with air above');
}

// the column is really applied during a swim tick
{
  const r = mkPlayer(); r.motionY = 0;
  near(swim(r, bubbleWorld(false, false)), 0.04, 1e-9, 'bubbles: a lift column adds 0.06 after the 0.02 gravity');
  const s = mkPlayer(); s.motionY = 0;
  near(swim(s, bubbleWorld(true, false)), -0.05, 1e-9, 'bubbles: a drag column adds 0.03 after the 0.02 gravity');
  near(s.fallDistance, 0, 1e-9, 'bubbles: the ride resets fall distance');
  const t = mkPlayer(); t.motionY = 0;
  near(swim(t, bubbleWorld(false, true)), 0.08, 1e-9, 'bubbles: air above uses the 0.1 lift in the tick');
}

console.log(`\nwater parity: ${checks} checks, ${fails} failed`);
if (fails) process.exit(1);
