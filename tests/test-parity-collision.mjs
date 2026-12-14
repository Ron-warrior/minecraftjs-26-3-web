// Turtle egg collision parity (docs/egg-lighting-labels-2026-10-25.md,
// docs/vanilla-gaps-26.3.md).
//
// The 1.8 block table marks turtle_egg boundingBox 'empty', so the world's
// collisionBoxes() skipped it and the player fell through. The egg's real
// box is 7/16 tall: one egg 7/16 wide, two or more eggs 15/16 wide. The
// player now stands on it at y = blockY + 0.4375.
// Run: node tests/test-parity-collision.mjs
import fs from 'node:fs';
import { World } from '../app/js/world/world.js';
import { LocalPlayer } from '../app/js/game/physics.js';
import { initBlocks, blocksByName } from '../app/js/world/blocks.js';

const root = new URL('../', import.meta.url).pathname;
initBlocks(
  JSON.parse(fs.readFileSync(root + 'app/data/blocks.json', 'utf8')),
  JSON.parse(fs.readFileSync(root + 'app/data/blockCollisionShapes.json', 'utf8')),
);

let fails = 0, checks = 0;
const assert = (c, m) => { checks++; if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok  ', m); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const EGG = blocksByName.turtle_egg.id;
const STONE = blocksByName.stone.id;
const st = (id, meta = 0) => (id << 4) | meta;

// A real World with the chunk store replaced by a small cell map, so
// collisionBoxes / getCollisions / moveEntity all run their own code.
function mkWorld(cells) {
  const w = Object.create(World.prototype);
  const map = new Map(Object.entries(cells));
  w.getState = (x, y, z) => map.get(x + ',' + y + ',' + z) ?? 0;
  w.isLoaded = () => true;
  w.worldBorder = null;
  w.movingCollider = null;
  w.entityCollider = null;
  return { w, map };
}

// ---- world collision boxes (real numbers) ----------------------------------
{
  const { w } = mkWorld({ '5,63,5': st(EGG, 0) });
  const out = [];
  w.collisionBoxes(5, 63, 5, out);
  assert(same(out, [[5.1875, 63, 5.1875, 5.75, 63.4375, 5.75]]),
    'one egg world collision box is [0.1875,0,0.1875,0.75,0.4375,0.75] (got ' + JSON.stringify(out) + ')');
  const hit = w.getCollisions([5, 63, 5, 6, 64, 6]);
  assert(same(hit, [[5.1875, 63, 5.1875, 5.75, 63.4375, 5.75]]),
    'getCollisions returns the egg box (got ' + JSON.stringify(hit) + ')');
}
for (const meta of [1, 2, 3]) {
  const { w } = mkWorld({ '5,63,5': st(EGG, meta) });
  const out = [];
  w.collisionBoxes(5, 63, 5, out);
  assert(same(out, [[5.0625, 63, 5.0625, 5.9375, 63.4375, 5.9375]]),
    `several eggs (meta ${meta}) world collision box is [0.0625,0,0.0625,0.9375,0.4375,0.9375] (got ${JSON.stringify(out)})`);
}
{
  const { w } = mkWorld({ '5,63,5': st(STONE) });
  const out = [];
  w.collisionBoxes(5, 63, 5, out);
  assert(same(out, [[5, 63, 5, 6, 64, 6]]), 'a stone cube is still a full collision box');
}
{
  const { w } = mkWorld({ '5,63,5': 0 });
  const out = [];
  w.collisionBoxes(5, 63, 5, out);
  assert(out.length === 0, 'air has no collision box');
}

// ---- the player stands on the egg at blockY + 0.4375 ------------------------
{
  const { w } = mkWorld({ '0,62,0': st(STONE), '0,63,0': st(EGG, 0) });
  const p = new LocalPlayer();
  p.setPosition(0.5, 65, 0.5);
  p.moveEntity(w, 0, -2, 0); // fall two blocks
  assert(p.y === 63.4375, 'the player lands on one egg at y = 63.4375 (got ' + p.y + ')');
  assert(p.onGround === true, 'the player is on the ground');
  assert(p.y > 63, 'the player does not fall through to the stone at y = 63');
}
{
  const { w } = mkWorld({ '0,62,0': st(STONE), '0,63,0': st(EGG, 1) });
  const p = new LocalPlayer();
  p.setPosition(0.5, 65, 0.5);
  p.moveEntity(w, 0, -2, 0);
  assert(p.y === 63.4375, 'the player lands on a two-egg stack at y = 63.4375 (got ' + p.y + ')');
}

console.log(fails ? `${fails} CHECK(S) FAILED` : `ALL CHECKS PASSED (${checks})`);
process.exit(fails ? 1 : 0);
