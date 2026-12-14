// Swim pose near the surface (1.13): the pose starts once the eye is under the
// water surface, and the water movement numbers do not change.
//
// His rule (water-chat-world-fixes): 1.13 sets a swim pose after eye immersion.
// Run: node tests/test-swim-pose.mjs
import fs from 'node:fs';
import { initBlocks, blocksByName } from '../app/js/world/blocks.js';
import { LocalPlayer } from '../app/js/game/physics.js';
import { swimState, waterSurfaceY, SWIM_POSE } from '../app/js/game/swim-pose.js';

const root = new URL('../', import.meta.url).pathname;
initBlocks(
  JSON.parse(fs.readFileSync(root + 'app/data/blocks.json', 'utf8')),
  JSON.parse(fs.readFileSync(root + 'app/data/blockCollisionShapes.json', 'utf8')),
);

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

const WATER = blocksByName.water.id;
const stone = blocksByName.stone.id;
const st = (id, lvl = 0) => (id << 4) | lvl;

function worldWith(cells = []) {
  const map = new Map(cells.map(([x, y, z, s]) => [x + ',' + y + ',' + z, s]));
  return {
    // getState is all the pose rule needs; the movement tick also asks for
    // collisions (none in an empty world).
    getState: (x, y, z) => map.get(x + ',' + y + ',' + z) ?? 0,
    getCollisions: () => [],
    isLoaded: () => true,
    getSkyLight: () => 15,
    getBlockLight: () => 15,
    set: (x, y, z, s) => map.set(x + ',' + y + ',' + z, s),
  };
}

// ---- 1. the surface height -------------------------------------------------
const src = waterSurfaceY(st(WATER), 63);
console.log('  water source at y=63 -> surface ' + src);
check('a water source top is 63.888889', Math.abs(src - 63.88888931274414) < 1e-9, String(src));
check('a stone cell has no surface', waterSurfaceY(st(stone), 63) === null);
check('air has no surface', waterSurfaceY(0, 63) === null);
const flow = waterSurfaceY(st(WATER, 4), 63);
console.log('  water level 4 at y=63 -> surface ' + flow);
check('a flowing cell is lower than the source', flow < src, String(flow));

// ---- 2. the state follows the eye -----------------------------------------
const w = worldWith([[0, 63, 0, st(WATER)]]);
const cases = [
  ['eye 0.5 under the surface (63.5)', 63.5, true],
  ['eye 0.1 under the surface (63.7)', 63.7, true],
  ['eye above the surface (63.95)', 63.95, false],
  ['eye 0.02 above the surface (63.9)', 63.9, false],
  ['eye in the air cell above (64.2)', 64.2, false],
];
for (const [name, eyeY, want] of cases) {
  const s = swimState(w, 0.5, eyeY, 0.5);
  console.log('  ' + name.padEnd(38) + ' pose ' + (s.swimming ? 'SWIMMING' : 'STANDING') + '  surface ' + s.surfaceY);
  check('pose follows the eye: ' + name, s.swimming === want, String(s.swimming));
}

// The strict comparison: exactly on the surface is not immersed.
{
  const s = swimState(w, 0.5, src, 0.5);
  check('eye exactly on the surface is not swimming', s.swimming === false);
}
// A flowing cell: an eye that is immersed in a source would be dry here.
{
  const wf = worldWith([[0, 63, 0, st(WATER, 4)]]);
  const s = swimState(wf, 0.5, 63.5, 0.5);
  console.log('  flowing cell eye 63.5             pose ' + (s.swimming ? 'SWIMMING' : 'STANDING') + '  surface ' + s.surfaceY);
  check('a flowing cell does not reach an eye at 63.5', s.swimming === false, String(s.surfaceY));
}
// Out of water: no pose.
{
  const dry = worldWith([]);
  check('dry land has no pose', swimState(dry, 0.5, 64, 0.5).swimming === false);
}

// ---- 3. the local player sets the state ------------------------------------
{
  const pl = new LocalPlayer();
  pl.setPosition(0.5, 63, 0.5);
  const wet = worldWith([[0, 63, 0, st(WATER)], [0, 64, 0, st(WATER)]]);
  pl.updateSwimming(wet);
  console.log('  LocalPlayer eye ' + pl.swimEyeY + ' surface ' + pl.swimSurfaceY + ' -> swimming ' + pl.swimming);
  check('LocalPlayer swims with the eye at 64.62', pl.swimming === true, String(pl.swimEyeY));
  check('and the eye number is y + 1.62', Math.abs(pl.swimEyeY - 64.62) < 1e-6, String(pl.swimEyeY));

  const out = worldWith([]);
  pl.updateSwimming(out);
  check('LocalPlayer stops swimming out of the water', pl.swimming === false);
  check('the surface number is null on dry land', pl.swimSurfaceY === null);
  // a sneaking eye is 1.54 high: 63 + 1.54 = 64.54, still in the water cell
  pl.sneaking = true;
  pl.updateSwimming(wet);
  check('a sneaking eye keeps the pose', pl.swimming === true);
  check('the sneaking eye is y + 1.54', Math.abs(pl.swimEyeY - 64.54) < 1e-6, String(pl.swimEyeY));
  pl.sneaking = false;
  pl.flying = true;
  pl.updateSwimming(wet);
  check('flying has no swim pose', pl.swimming === false);
  pl.flying = false;
  pl.ridingEntity = {};
  pl.updateSwimming(wet);
  check('riding has no swim pose', pl.swimming === false);
  pl.ridingEntity = null;
}

// ---- 4. the water movement numbers do not change --------------------------
{
  function waterTick(swim) {
    const pl = new LocalPlayer();
    pl.setPosition(0.5, 63.5, 0.5);
    pl.inWater = true;
    pl.swimming = swim;
    const w2 = worldWith([]);
    pl.motionX = 0; pl.motionY = 0; pl.motionZ = 0;
    pl._moveWithHeading(w2, 0, 1, pl.jumpMovementFactor);
    return [pl.motionX, pl.motionY, pl.motionZ];
  }
  const without = waterTick(false), withPose = waterTick(true);
  console.log('  one water tick, forward=1: no pose ' + JSON.stringify(without) + '  pose ' + JSON.stringify(withPose));
  check('the swim pose keeps the water motion', JSON.stringify(without) === JSON.stringify(withPose), JSON.stringify(withPose));
  check('the water drag is still 0.8 (forward 0.02 -> 0.016)', Math.abs(without[2] - 0.016) < 1e-6, String(without[2]));
  check('the water sink is still -0.02 (no vertical motion * 0.8 - 0.02)', Math.abs(without[1] + 0.02) < 1e-6, String(without[1]));
  check('no sideways drift', Math.abs(without[0]) < 1e-6, String(without[0]));
}

// ---- 5. the pose numbers are real model numbers ---------------------------
{
  check('the model lies flat (a quarter turn)', Math.abs(SWIM_POSE.modelPitch + Math.PI / 2) < 1e-12, String(SWIM_POSE.modelPitch));
  check('the flat body sits 0.40625 above the feet', SWIM_POSE.modelY === 0.40625, String(SWIM_POSE.modelY));
  check('the arms point back along the body', Math.abs(SWIM_POSE.armPitch - Math.PI) < 1e-12, String(SWIM_POSE.armPitch));
}

console.log(`swim-pose: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
