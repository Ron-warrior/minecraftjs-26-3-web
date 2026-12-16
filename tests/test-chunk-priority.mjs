// Focused checks for the local server's nearest-first chunk ordering helper.
// Run: node tests/test-chunk-priority.mjs
import {
  CHUNK_SIZE, chunkKey, chunkCenter, chunkDistanceSq, compareChunkDistance,
  orderedChunks, spawnPregenOrder, ChunkPriorityQueue,
} from '../app/js/local/chunk-priority.js';

let fails = 0;
const ok = (c, m) => { if (c) console.log('ok  ', m); else { fails++; console.error('FAIL:', m); } };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

ok(CHUNK_SIZE === 16, 'chunk size is 16');
ok(eq(chunkKey(-2, 3), '-2,3'), 'chunkKey uses numeric chunk coordinates');
ok(eq(chunkCenter(0, 0), [8, 8]) && eq(chunkCenter(-1, 2), [-8, 40]), 'chunk centres match world coordinates');
ok(chunkDistanceSq(0, 0, 8, 8) === 0, 'distance is zero at the chunk centre');
ok(chunkDistanceSq(1, 0, 8, 8) === 256, 'distance to the next chunk centre is one chunk');

// ---- nearest-first ordering ------------------------------------------------
{
  const list = orderedChunks(0, 0, 2);
  ok(list.length === 25, 'radius 2 square has 25 chunks');
  ok(eq([list[0].cx, list[0].cz], [0, 0]), 'origin chunk comes first');
  ok(list.every((d) => d.ring <= 2), 'all descriptors stay inside the radius');
  let sorted = true;
  for (let i = 1; i < list.length; i++) {
    if (compareChunkDistance(list[i - 1], list[i]) > 0) { sorted = false; break; }
  }
  ok(sorted, 'descriptors are in deterministic nearest-first order');
  const firstRing = list.filter((d) => d.ring === 1).map((d) => [d.dx, d.dz]);
  ok(firstRing.length === 8, 'radius 1 shell has 8 chunks');
  ok(eq(firstRing, [[-1, 0], [0, -1], [0, 1], [1, 0], [-1, -1], [-1, 1], [1, -1], [1, 1]]),
    'ring chunks are nearest-first with a deterministic x/z tie-break');
  ok(!list.some((d) => 'exact' in d), 'exact tag is omitted when no exactRadius is given');
}

// ---- player position affects distance, still deterministic -----------------
{
  const px = 15.9, pz = 8;
  const list = orderedChunks(0, 0, 1, { playerX: px, playerZ: pz });
  ok(eq([list[0].cx, list[0].cz], [0, 0]), 'player chunk stays first near the edge');
  ok(list[2].dist2 <= list[3].dist2, 'nearest side of the player is ordered before the far side');
  const a = orderedChunks(0, 0, 2, { playerX: px, playerZ: pz });
  const b = orderedChunks(0, 0, 2, { playerX: px, playerZ: pz });
  ok(eq(a.map((d) => [d.cx, d.cz]), b.map((d) => [d.cx, d.cz])), 'same input gives the same order');
  const east = orderedChunks(0, 0, 1, { playerX: px, playerZ: pz });
  const negX = east.filter((d) => d.dx === -1).reduce((s, d) => s + d.dist2, 0);
  const posX = east.filter((d) => d.dx === 1).reduce((s, d) => s + d.dist2, 0);
  ok(posX < negX, 'fractional player offset changes side priority deterministically');
}

// ---- negative coordinates and ring bounds ----------------------------------
{
  const list = orderedChunks(-3, 2, 1, { minRing: 1 });
  ok(list.length === 8, 'minRing 1 returns only the outer shell');
  ok(list.every((d) => d.ring === 1), 'minRing skips inner rings');
  ok(list.some((d) => d.cx === -4 && d.cz === 1), 'negative chunk coordinates are preserved');
  const exact = orderedChunks(0, 0, 2, { exactRadius: 1 });
  ok(exact.filter((d) => d.exact).length === 9, 'exactRadius tags the 3x3 inner square as exact');
  ok(exact.filter((d) => !d.exact).length === 16, 'chunks outside exactRadius are not exact');
  ok(eq(orderedChunks(0, 0, 0).map((d) => [d.cx, d.cz]), [[0, 0]]), 'radius 0 returns only the centre');
  ok(eq(orderedChunks(0, 0, -2), []), 'negative radius is empty');
}

// ---- caps and filters ------------------------------------------------------
{
  const cap = orderedChunks(0, 0, 3, { maxChunks: 9 });
  ok(cap.length === 9, 'maxChunks caps the list');
  ok(eq(cap.map((d) => [d.cx, d.cz]), orderedChunks(0, 0, 3).slice(0, 9).map((d) => [d.cx, d.cz])),
    'maxChunks keeps the nearest prefix');
  const filtered = orderedChunks(0, 0, 2, { filter: (d) => (d.cx + d.cz) % 2 === 0, maxChunks: 4 });
  ok(filtered.length === 4 && filtered.every((d) => (d.cx + d.cz) % 2 === 0), 'filter is applied before capping');
  ok(eq(orderedChunks(0, 0, 2, { maxChunks: 0 }), []), 'maxChunks 0 returns nothing');
}

// ---- bounded spawn pre-generation ------------------------------------------
{
  const def = spawnPregenOrder(10, -4);
  ok(def.length === 25, 'default spawn plan is the bounded 5x5 area');
  ok(eq([def[0].cx, def[0].cz], [10, -4]), 'spawn plan starts with the spawn chunk');
  ok(def.every((d) => d.ring <= 2), 'default spawn plan stays inside radius 2');
  ok(def.reduce((m, d) => Math.max(m, d.ring), 0) === 2, 'default spawn plan covers the full 5x5');

  const capped = spawnPregenOrder(0, 0, { radius: 3, maxChunks: 16 });
  ok(capped.length === 16, 'spawn plan respects maxChunks');
  ok(eq(capped.map((d) => [d.cx, d.cz]), orderedChunks(0, 0, 3, { maxChunks: 16 }).map((d) => [d.cx, d.cz])),
    'capped spawn plan is the nearest-first prefix');

  const clamped = spawnPregenOrder(0, 0, { radius: 99, maxRadius: 2 });
  ok(clamped.length === 25 && clamped.every((d) => d.ring <= 2), 'spawn plan radius is clamped to maxRadius');

  const tiny = spawnPregenOrder(5, 5, { radius: 4, maxChunks: 1 });
  ok(tiny.length === 1 && tiny[0].cx === 5 && tiny[0].cz === 5, 'maxChunks 1 keeps the spawn chunk');

  const tagged = spawnPregenOrder(0, 0, { radius: 2, exactRadius: 1 });
  ok(tagged.every((d) => d.exact === (d.ring <= 1)), 'spawn plan can tag exact vs fast chunks');

  const neg = spawnPregenOrder(-2, -3, { radius: 1 });
  ok(neg[0].cx === -2 && neg[0].cz === -3 && neg.length === 9, 'spawn plan handles negative origin');
  ok(eq(spawnPregenOrder(0, 0, { maxChunks: -3 }), []), 'negative maxChunks returns nothing');
}

// ---- priority queue matches the pure ordering ------------------------------
{
  const q = new ChunkPriorityQueue(20, 4);
  const ref = orderedChunks(1, 0, 2, { playerX: 20, playerZ: 4 });
  for (const d of ref) q.push(d.cx, d.cz, { tag: chunkKey(d.cx, d.cz) }, 1, 0);
  ok(q.size === 25 && q.peek().cx === ref[0].cx && q.peek().cz === ref[0].cz, 'queue starts with the nearest chunk');
  const popped = [];
  while (!q.isEmpty) {
    const it = q.pop();
    popped.push({ cx: it.cx, cz: it.cz, dist2: it.dist2, ring: it.ring, dx: it.dx, dz: it.dz });
  }
  const want = ref.map(({ cx, cz, dist2, ring, dx, dz }) => ({ cx, cz, dist2, ring, dx, dz }));
  ok(eq(popped, want), 'heap pop order matches orderedChunks exactly');
  ok(q.pop() === null, 'empty queue pops null');

  // Rebase after moving the player keeps every item and matches a fresh ordering.
  const q2 = new ChunkPriorityQueue(8, 8);
  for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) q2.push(x, z, null, 0, 0);
  q2.rebase(23.5, 8, 0, 0);
  const out2 = [];
  while (!q2.isEmpty) { const it = q2.pop(); out2.push([it.cx, it.cz, it.dx, it.dz, it.ring, it.dist2]); }
  const want2 = orderedChunks(0, 0, 1, { playerX: 23.5, playerZ: 8 }).map((d) => [d.cx, d.cz, d.dx, d.dz, d.ring, d.dist2]);
  ok(out2.length === 9, 'rebase keeps every queued item');
  ok(eq(out2, want2), 'rebase after player movement matches a fresh ordering');
}

console.log(fails ? `\n${fails} FAIL` : '\nchunk-priority checks passed');
process.exit(fails ? 1 : 0);
