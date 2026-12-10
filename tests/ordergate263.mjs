// Decoration-order gate. Vanilla generates spawn chunks by ticket level, which
// grows with distance from spawn, so chunk FEATURES stages run ring by ring;
// within a ring the order is the ticket-propagation BFS. All nine chunks of
// the target's 3x3 are decorated (later neighbours still spill into it); the
// order decides what the target's own pass sees. Usage:
//   node tests/ordergate263.mjs <spec> [targets]
// spec: [chess:|man:](x|z|angle|bfs:NSWE|bfs:NESW|fastutil|bfs8)
import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';

const spec = process.argv[2] || 'chess:x';
const targets = (process.argv[3] || '0,0;0,1;0,-1;1,0;1,-1;0,-2;0,2;-1,0')
  .split(';').map((s) => s.split(',').map(Number));
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));

const bin = fs.readFileSync('tests/fixtures/263-oracle-seed42.bin');
const index = new Map();
let o = 12;
for (let ci = 0; ci < bin.readUInt32LE(8); ci++) {
  const x = bin.readInt32LE(o); o += 4;
  const z = bin.readInt32LE(o); o += 4;
  const secs = [];
  for (let k = 0; k < 24; k++) {
    o += 4;
    const bs = new Uint16Array(4096);
    for (let j = 0; j < 4096; j++, o += 2) bs[j] = bin.readUInt16LE(o);
    o += 64;
    secs.push(bs);
  }
  index.set(x + ',' + z, secs);
}
const nameOf = (s) => blockForState(s)?.name || String(s);

// The oracle capture is the player's view-distance-4 disc: rings 1/8/16/24/32
// around chunk (-2,0) plus six ring-5 chunks. That is the spawn chunk, so
// ticket rings are measured from there.
const SX = Number(process.env.RING_CX ?? -2);
const SZ = Number(process.env.RING_CZ ?? 0);

// Ticket-propagation BFS from the spawn chunk.
function bfsIndex(dirOrder) {
  const dirs = { N: [0, -1], S: [0, 1], W: [-1, 0], E: [1, 0] };
  const map = new Map();
  const queue = [[SX, SZ]];
  map.set(SX + ',' + SZ, 0);
  let next = 1;
  for (let qi = 0; qi < queue.length; qi++) {
    const [x, z] = queue[qi];
    for (const d of dirOrder) {
      const [dx, dz] = dirs[d];
      const nx = x + dx, nz = z + dz;
      if (Math.max(Math.abs(nx - SX), Math.abs(nz - SZ)) > 8) continue; // bounded search
      const k = nx + ',' + nz;
      if (map.has(k)) continue;
      map.set(k, next++);
      queue.push([nx, nz]);
    }
  }
  return (x, z) => map.get(x + ',' + z) ?? 1e9;
}

// The real 26.3 order: 3x3 ticket BFS from the spawn chunk (see
// ChunkTracker.checkNeighborsAfterUpdate).
function bfsIndex8() {
  const map = new Map();
  let ring = [[SX, SZ]];
  map.set(SX + ',' + SZ, 0);
  let next = 1;
  for (let r = 1; r <= 48 && ring.length; r++) {
    const nextRing = [];
    for (const [x, z] of ring) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          if (dx === 0 && dz === 0) continue;
          const nx = x + dx, nz = z + dz;
          const k = nx + ',' + nz;
          if (map.has(k)) continue;
          map.set(k, next++);
          nextRing.push([nx, nz]);
        }
      }
    }
    ring = nextRing;
  }
  return (x, z) => map.get(x + ',' + z) ?? 1e9;
}

// Exact ticket order. PlayerTicketTracker.updateViewDistance iterates its
// Long2ByteOpenHashMap (fastutil 8.5.18) and queues PLAYER_LOADING tickets by
// level, so within a ring the order is the hash table's iteration order:
// null key first, then descending slot. The map holds the 65x65 chunks around
// the player (maxDistance 32) inserted in 3x3-BFS order with fastutil's
// resize/rehash semantics. Reproduced here slot for slot.
function fastutilTie() {
  const M64 = (1n << 64n) - 1n;
  const MUL = BigInt.asUintN(64, -7046029254386353131n);
  const mix = (k) => {
    let h = (k * MUL) & M64;
    h ^= h >> 32n;
    h ^= h >> 16n;
    return Number(BigInt.asUintN(32, h));
  };
  let n = 16, mask = n - 1;
  let maxFill = Math.min(Math.ceil(n * 0.75), n - 1);
  let key = new Array(n + 1).fill(0n);
  let size = 0;
  const arraySize = (expected) => {
    let s = Math.ceil(expected / 0.75);
    let p = 2;
    while (p < s) p <<= 1;
    return p;
  };
  const rehash = (newN) => {
    const newKey = new Array(newN + 1).fill(0n);
    const newMask = newN - 1;
    for (let i = n - 1; i >= 0; i--) {
      const k = key[i];
      if (k === 0n) continue;
      let pos = mix(k) & newMask;
      while (newKey[pos] !== 0n) pos = (pos + 1) & newMask;
      newKey[pos] = k;
    }
    n = newN; mask = newMask; key = newKey;
    maxFill = Math.min(Math.ceil(n * 0.75), n - 1);
  };
  const put = (k) => {
    if (k === 0n) {
      if (size++ >= maxFill) rehash(arraySize(size + 1));
      return;
    }
    let pos = mix(k) & mask;
    while (key[pos] !== 0n) {
      if (key[pos] === k) return;
      pos = (pos + 1) & mask;
    }
    key[pos] = k;
    if (size++ >= maxFill) rehash(arraySize(size + 1));
  };
  // Insert in ChunkTracker order: 3x3 BFS from the player chunk, levels 0..32.
  const packed = (x, z) =>
    BigInt.asUintN(64, BigInt.asUintN(32, BigInt(x)) | (BigInt.asUintN(32, BigInt(z)) << 32n));
  const seen = new Set([SX + ',' + SZ]);
  let frontier = [[SX, SZ]];
  for (let r = 0; r <= 32 && frontier.length; r++) {
    const next = [];
    for (const [x, z] of frontier) {
      put(packed(x, z));
      if (r === 32) continue;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          if (dx === 0 && dz === 0) continue;
          const nx = x + dx, nz = z + dz;
          const k = nx + ',' + nz;
          if (seen.has(k)) continue;
          if (Math.max(Math.abs(nx - SX), Math.abs(nz - SZ)) > 32) continue;
          seen.add(k);
          next.push([nx, nz]);
        }
      }
    }
    frontier = next;
  }
  // Iteration: null key (packed 0) first, then slots n-1 .. 0.
  const order = new Map();
  let idx = 0;
  const zero = packed(0, 0);
  if (zero === 0n) order.set('0,0', idx++);
  for (let i = n - 1; i >= 0; i--) {
    const k = key[i];
    if (k === 0n) continue;
    const x = Number(BigInt.asIntN(32, k & 0xFFFFFFFFn));
    const z = Number(BigInt.asIntN(32, k >> 32n));
    order.set(x + ',' + z, idx++);
  }
  return (x, z) => order.get(x + ',' + z) ?? 1e9;
}

let ring, tie, spec2 = spec;
if (spec2.startsWith('man:')) { ring = (x, z) => Math.abs(x - SX) + Math.abs(z - SZ); spec2 = spec2.slice(4); }
else if (spec2.startsWith('chess:')) { ring = (x, z) => Math.max(Math.abs(x - SX), Math.abs(z - SZ)); spec2 = spec2.slice(6); }
if (!ring) ring = (x, z) => Math.max(Math.abs(x - SX), Math.abs(z - SZ));
if (spec2 === 'fastutil') tie = fastutilTie();
else if (spec2 === 'bfs8') tie = bfsIndex8();
else if (spec2 === 'angle') tie = (x, z) => {
  const dx = x - SX, dz = z - SZ;
  if (!dx && !dz) return 0;
  let a = Math.atan2(dx, -dz);
  if (a < 0) a += 2 * Math.PI;
  return Math.floor((a / (2 * Math.PI)) * 1e6);
};
else if (spec2.startsWith('bfs:')) tie = bfsIndex(spec2.slice(4));
else if (spec2 === 'x') tie = (x, z) => x * 1000 + z;
else if (spec2 === 'z') tie = (x, z) => z * 1000 + x;
else throw new Error('spec ' + spec);

const gen = await createOurGenerator(42);
const rows = [];
let sum = 0;
for (const [cx, cz] of targets) {
  const oracle = index.get(cx + ',' + cz);
  if (!oracle) { console.log('no oracle chunk', cx, cz); continue; }
  // Global order of the nine chunks, passed to generateDecoratedChunk as
  // offsets from the target (its __MC263_DECO_SEQ path).
  const seq = [];
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) seq.push([cx + dx, cz + dz]);
  seq.sort((a, b) => ring(a[0], a[1]) - ring(b[0], b[1]) || tie(a[0], a[1]) - tie(b[0], b[1]));
  globalThis.__MC263_DECO_SEQ = seq.map(([x, z]) => [x - cx, z - cz]);
  const ours = gen.generateDecoratedChunk(cx, cz);
  let same = 0, mask = 0, total = 0;
  const diffs = new Map();
  for (let sy = 0; sy < 24; sy++) {
    for (let i = 0; i < 4096; i++) {
      const a = oracle[sy][i];
      const b = ours.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)];
      total++;
      if (a === b) { same++; continue; }
      const k = nameOf(a) + ' -> ' + nameOf(b);
      diffs.set(k, (diffs.get(k) || 0) + 1);
      if ((a === 0) === (b === 0)) mask++;
    }
  }
  sum += same / total;
  rows.push({ chunk: cx + ',' + cz, exact: +(same / total).toFixed(5), diffs: total - same,
    top: [...diffs].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => k + ':' + v).join(', ') });
}
console.log('spec', spec, 'chunks', rows.length);
for (const r of rows) console.log(r.chunk.padEnd(6), r.exact, 'diffs', String(r.diffs).padStart(5), '|', r.top);
console.log('avg exact', (sum / rows.length).toFixed(5));
