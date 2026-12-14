// Placement parity, measured behaviour from docs/dripleaf-placement-parity.md,
// docs/placement-riding-fixes.md and docs/placement-support-1.20.6.md:
//  - a failed placement reports no success, plays no sound, swings no arm,
//    consumes no stack and predicts no block;
//  - a successful ordinary placement plays the placement sound at the
//    destination cell, even for states the server resolves;
//  - attachment support uses the native face-support geometry
//    (Block.canSupportCenter / BlockState.isFaceSturdy), not the opaque flag,
//    so a top slab supports a torch and a bottom slab or stair does not.
// Run: node tests/test-parity-placement.mjs
import { readFileSync } from 'node:fs';
import { initBlocks, blocksByName } from '../app/js/world/blocks.js';
import { Interaction, faceSturdy } from '../app/js/game/interaction.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../app/data/${p}`, import.meta.url), 'utf8'));
initBlocks(read('blocks.json'), read('blockCollisionShapes.json'));

let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok  ', m); };

const st = (name, meta = 0) => (blocksByName[name].id << 4) | meta;
const item = (name, damage = 0) => ({ id: blocksByName[name].id, count: 1, damage });

// ---- the support predicate itself ------------------------------------------
assert(faceSturdy(st('stone'), 1), 'stone up face is sturdy');
assert(faceSturdy(st('stone_slab', 8), 1), 'top slab up face is sturdy (its opaque flag is false)');
assert(!faceSturdy(st('stone_slab', 0), 1), 'bottom slab up face is not sturdy (surface is 0.5, not 1)');
assert(!faceSturdy(st('stone_slab', 0), 2), 'bottom slab north face is not sturdy (lower half only)');
assert(!faceSturdy(st('oak_stairs', 2), 1), 'stair up face is not sturdy (half covered)');
for (const f of [2, 3, 4, 5]) assert(faceSturdy(st('stone'), f), `stone face ${f} is sturdy`);
assert(faceSturdy(st('stone_slab', 0), 0), 'bottom slab down face is sturdy (covers y=0)');
assert(!faceSturdy(0, 1), 'air is not sturdy');
assert(!faceSturdy(st('water'), 1), 'water is not sturdy');
assert(!faceSturdy(st('torch'), 1), 'a torch is not a support');

// ---- a fake game: the placement path only needs a world and a sound sink ---
function mkGame(cells = {}) {
  const map = new Map(Object.entries(cells));
  const game = {
    gameMode: 0,
    world: {
      getState: (x, y, z) => map.get(`${x},${y},${z}`) ?? 0,
      setState: (x, y, z, s) => { map.set(`${x},${y},${z}`, s); },
    },
    entities: { all: () => [] },
    player: { bb: () => [100, 100, 100, 100.6, 101.8, 100.6] },
    sound: { calls: [], playBlockPlace(x, y, z, s) { this.calls.push({ x, y, z, s }); } },
    effects: { get: () => null },
    items: {},
  };
  return { game, map, it: new Interaction(game) };
}
const target = (face = 1) => ({ x: 0, y: 63, z: 0, face, hit: [0.5, 64, 0.5], state: 0 });

// ---- support: torch on each standable surface -------------------------------
const cases = [
  ['stone', 0, 1, true, 'torch on stone'],
  ['stone_slab', 8, 1, true, 'torch on a top slab (vanilla allows this; the opaque flag said no)'],
  ['stone_slab', 0, 1, false, 'torch on a bottom slab is refused'],
  ['oak_stairs', 2, 1, false, 'torch on a stair is refused'],
  ['dirt', 0, 1, true, 'torch on dirt'],
];
for (const [block, meta, face, want, msg] of cases) {
  const { it } = mkGame({ '0,63,0': st(block, meta) });
  assert(it._canPlaceBlockOnSide(target(face), item('torch')) === want, msg);
}

// wall torch: the face behind it must be sturdy
{
  const { it } = mkGame({ '0,63,0': st('stone') });
  // face 3 = south (+z): the block behind is at z-1, i.e. the clicked stone
  assert(it._canPlaceBlockOnSide({ x: 0, y: 63, z: 1, face: 3, hit: [0.5, 0.5, 0.2] }, item('torch')) === true, 'wall torch on a stone side');
}
{
  const { it } = mkGame({ '0,63,0': st('stone_slab', 0) });
  assert(it._canPlaceBlockOnSide({ x: 0, y: 63, z: 1, face: 3, hit: [0.5, 0.5, 0.2] }, item('torch')) === false, 'wall torch on a bottom slab side is refused');
}
// rail and redstone wire use the same top-face rule
{
  const top = mkGame({ '0,63,0': st('stone_slab', 8) });
  assert(top.it._canPlaceBlockOnSide(target(), item('rail')) === true, 'rail on a top slab (native sturdy top face)');
  const bottom = mkGame({ '0,63,0': st('stone_slab', 0) });
  assert(bottom.it._canPlaceBlockOnSide(target(), item('rail')) === false, 'rail on a bottom slab is refused');
}

// ---- placement feedback ----------------------------------------------------
{
  const { it, game, map } = mkGame({ '0,63,0': st('stone') });
  const held = item('torch');
  const before = held.count;
  const ok = it._onItemUse(target(), held);
  assert(ok === true, 'successful placement reports success');
  assert(game.sound.calls.length === 1, 'successful placement plays one placement sound');
  const c = game.sound.calls[0];
  assert(c.x === 0 && c.y === 64 && c.z === 0, `placement sound plays at the destination cell (got ${c.x},${c.y},${c.z})`);
  assert(held.count === before - 1, 'successful placement consumes one item');
  assert((map.get('0,64,0') ?? 0) === 0, 'a torch state is left for the server (no optimistic block)');
}
for (const [block, meta, msg] of [['stone_slab', 0, 'bottom slab'], ['oak_stairs', 2, 'stair']]) {
  const { it, game, map } = mkGame({ '0,63,0': st(block, meta) });
  const held = item('torch');
  const before = held.count;
  const ok = it._onItemUse(target(), held);
  assert(ok === false, `failed placement on a ${msg} reports no success`);
  assert(game.sound.calls.length === 0, `failed placement on a ${msg} plays no sound`);
  assert(held.count === before, `failed placement on a ${msg} consumes no item`);
  assert((map.get('0,64,0') ?? 0) === 0, `failed placement on a ${msg} predicts no block`);
}

console.log(fails ? `${fails} CHECK(S) FAILED` : 'ALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
