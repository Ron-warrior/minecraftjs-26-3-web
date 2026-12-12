// Focused checks for the fluidTick setBlock pass: getBlock chunk cache and
// tick-scoped block_change batching. Run: node tests/test-batch-cache.mjs
import { LocalServer } from '../app/js/local/server.js';

const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exitCode = 1; } else console.log('ok  ', m); };

// ---- getBlock chunk cache -------------------------------------------------
const s = Object.create(LocalServer.prototype);
s.dim = 0;
s.chunkVer = 0;
s._gc = null; s._gcx = 0; s._gcz = 0; s._gcd = 0; s._gcv = -1;
s.chunks = new Map();

const mkSecs = () => { const secs = new Array(24); const a = new Uint16Array(4096); a[(((5 + 64) & 15) << 8) | ((7 & 15) << 4) | (3 & 15)] = 0x123; secs[(5 + 64) >> 4] = a; return secs; };
s.chunks.set('0:0,0', { secs: mkSecs() });

assert(s.getBlock(3, 5, 7) === 0x123, 'getBlock reads a section cell');
assert(s.getBlock(-1, 5, 7) === 0, 'unloaded chunk reads 0 (negative x)');
assert(s.getBlock(-1, 5, 7) === 0, 'negative-cache miss cached and re-read');
assert(s.getBlock(19, 5, 7) === 0, 'second chunk (1,0) still unloaded');

// neighbour chunk appears -> version bump must invalidate the cached miss
s.chunkVer++;
const nsecs = new Array(24); const na = new Uint16Array(4096); na[(((5 + 64) & 15) << 8) | ((7 & 15) << 4) | (3 & 15)] = 0x456; nsecs[(5 + 64) >> 4] = na;
s.chunks.set('0:1,0', { secs: nsecs });
assert(s.getBlock(19, 5, 7) === 0x456, 'chunkVer bump exposes a newly stored chunk');

// replacement without a bump must NOT be visible (proves the version guard is used)
s.getBlock(3, 5, 7); // ensure chunk 0 is the cached one
s.chunks.set('0:0,0', { secs: (() => { const x = new Array(24); const a = new Uint16Array(4096); a[(((5 + 64) & 15) << 8) | ((7 & 15) << 4) | (3 & 15)] = 0x999; x[(5 + 64) >> 4] = a; return x; })() });
assert(s.getBlock(3, 5, 7) === 0x123, 'stale cache survives an unversioned replace (expected; all real paths bump)');
s.chunkVer++;
assert(s.getBlock(3, 5, 7) === 0x999, 'version bump refreshes a replaced chunk');

// dim switch: keys include the dimension, cache must not leak
s.dim = -1;
assert(s.getBlock(3, 5, 7) === 0, 'dim switch misses the overworld chunk');
s.dim = 0;
assert(s.getBlock(3, 5, 7) === 0x999, 'dim switch back re-reads the overworld chunk');

// index math matches rawSet for negative coordinates
const c = { secs: new Array(24) };
s.rawSet(c, -5, 40, -9, 0x321);
assert(s.rawGet(c, -5, 40, -9) === 0x321, 'rawSet/rawGet negative coords');
assert(((-5 & 15) << 0) === ((-5) - Math.floor(-5 / 16) * 16), 'x & 15 == x - floor(x/16)*16 (negative)');

// ---- block_change batching ------------------------------------------------
const out = [];
s.conn = { toClient: (p) => out.push(p) };
s._bcBatch = new Map();
const at = (x) => ({ location: { x, y: 70, z: -3 } });

s.send({ name: 'named_sound_effect', soundName: 'x' });
assert(out.length === 1 && out[0].name === 'named_sound_effect', 'non-block packets pass through immediately');

s.send({ name: 'block_change', ...at(2), state: 9 });
s.send({ name: 'block_change', ...at(18), state: 10 }); // same 2x? x=18 -> chunk 1
s.send({ name: 'block_change', ...at(3), state: 11 });
assert(out.length === 1, 'block_change is queued while batching');

s.flushBlockChanges();
assert(out.length === 3, 'flush emits one multi_block_change per touched chunk');
const mc = out.filter((p) => p.name === 'multi_block_change');
assert(mc.length === 2, 'two chunk groups (chunk 0 and chunk 1)');
const g0 = mc.find((p) => p.chunkX === 0);
const g1 = mc.find((p) => p.chunkX === 1);
assert(g0 && g0.chunkZ === -1 && g1 && g1.chunkZ === -1, 'chunk coords include negative z');
assert(JSON.stringify(g0.records) === JSON.stringify([{ x: 2, y: 70, z: 13, state: 9 }, { x: 3, y: 70, z: 13, state: 11 }]), 'group 0 keeps per-chunk insertion order and local coords');
assert(JSON.stringify(g1.records) === JSON.stringify([{ x: 2, y: 70, z: 13, state: 10 }]), 'group 1 local coords');
assert(s._bcBatch === null, 'batch cleared after flush');

// records reconstruct world coords exactly (client handler math)
for (const p of mc) for (const r of p.records) {
  const wx = p.chunkX * 16 + r.x, wz = p.chunkZ * 16 + r.z;
  assert(wx >= -16 && wx < 32 && wz === -3, `client reconstruction (${wx},${r.y},${wz})`);
}

// block_change outside a tick goes straight out
s.send({ name: 'block_change', ...at(5), state: 1 });
assert(out[out.length - 1].name === 'block_change', 'block_change outside tick is immediate');

// flush with no conn must not throw and must clear
s._bcBatch = new Map();
s.send({ name: 'block_change', ...at(6), state: 2 });
s.conn = null;
s.flushBlockChanges();
assert(s._bcBatch === null, 'flush without conn clears the batch');

console.log(process.exitCode ? 'SOME CHECKS FAILED' : 'ALL CHECKS PASSED');
