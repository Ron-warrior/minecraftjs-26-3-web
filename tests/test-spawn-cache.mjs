// Spawn-area chunk cache unit checks: storage round-trip, signature guard,
// missing-chunk restore, corrupt/low-memory/error no-ops, bounds, and the
// worker-path capture used during title warmup. Uses a fake KV and fake
// generator output; no worldgen code or save format changes.
// Run: node tests/test-spawn-cache.mjs
import assert from 'node:assert';
import {
  SpawnCache, spawnCacheSignature, spawnCacheKey, serializeSpawnChunk,
  SPAWN_CACHE_PREFIX, DEFAULT_WARM_META, pickWarmEntry, CACHE_VERSION,
} from '../app/js/local/spawn-cache.js';

let checks = 0, fails = 0;
const ok = (name, cond) => {
  checks++;
  if (!cond) { fails++; console.error('FAIL ' + name); } else console.log('ok   ' + name);
};

class FakeKv {
  constructor() { this.map = new Map(); this.failGet = false; this.failSet = false; }
  async get(k) { if (this.failGet) throw new Error('get failed'); return this.map.get(k); }
  async set(k, v) { if (this.failSet) throw new Error('set failed'); this.map.set(k, v); }
  async delete(k) { this.map.delete(k); }
  async keys() { return [...this.map.keys()]; }
}

function makeChunk(seed = 1, fast = false) {
  const sections = new Array(24).fill(null);
  const sections263 = new Array(24).fill(null);
  for (let s = 0; s < 4; s++) {
    const a = new Uint16Array(4096), b = new Uint16Array(4096);
    for (let i = 0; i < 4096; i++) {
      a[i] = ((i * 7 + seed + s) & 0x7fff) + 1;
      b[i] = (i * 11 + seed + s) % 35723;
    }
    sections[s] = a;
    sections263[s] = b;
  }
  const biomes = new Uint8Array(256);
  for (let i = 0; i < 256; i++) biomes[i] = (i + seed) & 255;
  return {
    sections, sections263, biomes,
    structures: { starts: { 1: { type: 'minecraft:village', id: 'x' } }, References: {} },
    chestLoot: [[3, 64, 5, [{ id: 264, count: 1 }]]],
    spawns: [{ t: 'witch', x: 1, y: 65, z: 2 }],
    tileLoot: [[4, 63, 6, [{ id: 1, count: 2 }]]],
    spawners: [{ x: 5, y: 60, z: 7, type: 'zombie' }],
    fast,
  };
}

function bytesEqual(a, b) {
  if (!a && !b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const kv = new FakeKv();
const fastOpts = { lowMemoryCheck: () => false, now: () => 1234 };
const sig = spawnCacheSignature({ seed: '42', generator: '263', worldType: 'default', generateStructures: true });
const center = { cx: 0, cz: 0 };

ok('signature includes seed/generator/options', spawnCacheSignature({ seed: '42', generateStructures: true }) === spawnCacheSignature({ seed: 42, generator: '263' }));
ok('signature changes with seed', spawnCacheSignature({ seed: '42' }) !== spawnCacheSignature({ seed: '43' }));
ok('signature changes with structures', spawnCacheSignature({ seed: '42', generateStructures: true }) !== spawnCacheSignature({ seed: '42', generateStructures: false }));
ok('key uses the cache prefix', spawnCacheKey(sig).startsWith(SPAWN_CACHE_PREFIX));

// ---- store / load round-trip ------------------------------------------------
const cache = new SpawnCache({ kv, radius: 1, ...fastOpts });
const g0 = makeChunk(1, false), g1 = makeChunk(2, true);
const stored = await cache.store(sig, center, [
  { cx: 0, cz: 0, g: g0 }, { cx: 1, cz: 0, g: g1 },
]);
ok('store accepts chunks in the ring', stored.ok && stored.stored === 2);
ok('record lives under the spawn cache prefix', [...kv.map.keys()].every((k) => k.startsWith(SPAWN_CACHE_PREFIX)));
ok('world key not written', !kv.map.has('__index') && !kv.map.has('w1') && kv.map.size === 1);

const loaded = await cache.load(sig);
ok('load validates and returns chunks', loaded.ok && loaded.chunks.length === 2);
const c0 = loaded.chunks.find((c) => c.cx === 0 && c.cz === 0);
const c1 = loaded.chunks.find((c) => c.cx === 1 && c.cz === 0);
ok('legacy sections byte-identical', bytesEqual(c0.g.sections[0], g0.sections[0]) && bytesEqual(c0.g.sections[3], g0.sections[3]));
ok('native sections byte-identical', bytesEqual(c0.g.sections263[0], g0.sections263[0]) && bytesEqual(c0.g.sections263[3], g0.sections263[3]));
ok('biomes byte-identical', bytesEqual(c0.g.biomes, g0.biomes));
ok('structures/loot/spawns survive', JSON.stringify(c0.g.structures) === JSON.stringify(g0.structures)
  && JSON.stringify(c0.g.chestLoot) === JSON.stringify(g0.chestLoot)
  && JSON.stringify(c0.g.spawns) === JSON.stringify(g0.spawns)
  && JSON.stringify(c0.g.tileLoot) === JSON.stringify(g0.tileLoot)
  && JSON.stringify(c0.g.spawners) === JSON.stringify(g0.spawners));
ok('fast flag survives', c1.g.fast === true && c0.g.fast === false);

// Mutating the source generator result after store must not change the cache.
g0.sections[0][10] = 65000;
const loaded2 = await cache.load(sig);
ok('stored record is cloned, not aliased to live chunks', loaded2.chunks.find((c) => c.cx === 0 && c.cz === 0).g.sections[0][10] !== 65000);

// ---- missing-only restore: saved chunks always win --------------------------
const restoreSig = spawnCacheSignature({ seed: '77' });
await cache.store(restoreSig, center, [
  { cx: 0, cz: 0, g: makeChunk(3) },
  { cx: 1, cz: 0, g: makeChunk(4) },
]);
const calls = [];
const chunksMap = new Map([['0:0,0', { saved: true }]]);
const fakeServer = {
  chunks: chunksMap,
  chunkMapFor(dim) { return dim === 0 ? chunksMap : new Map(); },
  storeChunk(cx, cz, dim, g) { calls.push({ cx, cz, dim, g }); chunksMap.set(dim + ':' + cx + ',' + cz, { stored: true }); },
};
const restore = await cache.loadIntoServer(restoreSig, fakeServer);
ok('restore fills only missing chunks', restore.ok && restore.restored === 1 && restore.skipped === 1);
ok('saved chunk is not overwritten', calls.length === 1 && calls[0].cx === 1 && chunksMap.get('0:0,0').saved === true);
ok('restored chunk carries native + legacy sections', !!calls[0].g.sections263 && !!calls[0].g.sections[0]);

// ---- per-chunk structures2 contribution survives the cache ----------------
const s2Kv = new FakeKv();
const s2Cache = new SpawnCache({ kv: s2Kv, radius: 1, ...fastOpts });
const s2Sig = spawnCacheSignature({ seed: '82' });
const s2Chunk = makeChunk(70);
s2Chunk.s2Chunk = { chunks: 1, placed: 1, blocks: 29, starts: 1 };
await s2Cache.store(s2Sig, { cx: 0, cz: 0 }, [{ cx: 0, cz: 0, g: s2Chunk }], { radius: 1 });
const s2Server = {
  chunks: new Map(), stats: new Map(),
  chunkMapFor(dim) { return dim === 0 ? this.chunks : new Map(); },
  applyS2ChunkStats(dim, cx, cz, c) { this.stats.set(dim + ':' + cx + ',' + cz, c); },
  storeChunk(cx, cz, dim, g) { this.chunks.set(dim + ':' + cx + ',' + cz, { g }); },
};
const s2Restore = await s2Cache.loadIntoServer(s2Sig, s2Server, { center: { cx: 0, cz: 0 }, strictCenter: true });
const s2Applied = s2Server.stats.get('0:0,0');
ok('cache restore reapplies the per-chunk structures2 stats', s2Restore.ok && s2Applied && s2Applied.blocks === 29 && s2Applied.starts === 1 && s2Server.chunks.get('0:0,0').g.fast === false);
const oldRecKv = new FakeKv();
const oldRecCache = new SpawnCache({ kv: oldRecKv, radius: 1, ...fastOpts });
await oldRecCache.store(s2Sig, { cx: 0, cz: 0 }, [{ cx: 0, cz: 0, g: makeChunk(71) }], { radius: 1 });
const oldServer = {
  chunks: new Map(), stats: new Map(),
  chunkMapFor(dim) { return dim === 0 ? this.chunks : new Map(); },
  applyS2ChunkStats() {},
  storeChunk(cx, cz, dim, g) { this.chunks.set(dim + ':' + cx + ',' + cz, { g }); },
};
const oldRestore = await oldRecCache.loadIntoServer(s2Sig, oldServer, { center: { cx: 0, cz: 0 }, strictCenter: true });
ok('old cache record without stats marks exact chunks for one-time upgrade', oldRestore.ok && oldServer.chunks.get('0:0,0').g.fast === true);

// ---- shifted centre: provisional findSpawn() vs resolved saved spawn ---------
const shiftSig = spawnCacheSignature({ seed: '80' });
const shiftChunks = [];
for (let cz = -1; cz <= 1; cz++) for (let cx = -1; cx <= 1; cx++) {
  shiftChunks.push({ cx, cz, g: makeChunk(30 + cx + cz) });
}
await cache.store(shiftSig, { cx: 0, cz: 0 }, shiftChunks, { radius: 1 });
const shifted = await cache.load(shiftSig, { center: { cx: -1, cz: 0 }, strictCenter: true });
ok('resolved spawn centre inside cached ring gets a hit', shifted.ok && shifted.chunks.length === 9 && shifted.center.cx === 0);
const far = await cache.load(shiftSig, { center: { cx: 5, cz: 5 }, strictCenter: true });
ok('centre outside the cached chunks is still rejected', far.ok === false && far.reason === 'center-mismatch');
const shiftedServer = {
  chunks: new Map(),
  chunkMapFor(dim) { return dim === 0 ? this.chunks : new Map(); },
  storeChunk(cx, cz, dim, g) { this.chunks.set(dim + ':' + cx + ',' + cz, { g }); },
};
const shiftedRestore = await cache.loadIntoServer(shiftSig, shiftedServer, { center: { cx: -1, cz: 0 }, strictCenter: true });
ok('shifted cache restores its chunks into the resumed server', shiftedRestore.ok && shiftedRestore.restored === 9);

// When the requested centre is already inside a full record for the same
// world (the provisional findSpawn() vs resolved spawn shift), prewarm reuses
// it without generating anything. The outer ring outside the old record is
// produced by the normal live stream.
const shiftKv = new FakeKv();
const shiftCache = new SpawnCache({ kv: shiftKv, radius: 1, ...fastOpts });
const shiftPrewarmSig = spawnCacheSignature({ seed: '81' });
const oldRing = [];
for (let cz = -1; cz <= 1; cz++) for (let cx = -1; cx <= 1; cx++) oldRing.push({ cx, cz, g: makeChunk(40 + cx + cz) });
await shiftCache.store(shiftPrewarmSig, { cx: 0, cz: 0 }, oldRing, { radius: 1 });
let shiftStreams = 0;
const shiftServer = {
  meta: { seed: '81', generator: '263' }, spawn: { x: 24, y: 70, z: 8 },
  genWorkers: [{}], chunks: new Map(),
  storeChunk(cx, cz, dim, g) { this.chunks.set(dim + ':' + cx + ',' + cz, { g }); },
  async streamAround() { shiftStreams++; },
};
const shiftHit = await shiftCache.prewarm(shiftServer, { signature: shiftPrewarmSig, center: { cx: -1, cz: 0 }, radius: 1 });
ok('shifted prewarm of a covered centre is a cache hit with no work', shiftHit.ok && shiftHit.cached === true && shiftStreams === 0);

// A moved centre outside the old record still merges the overlapping chunks
// and fills the missing ring around the new centre.
const mergeKv = new FakeKv();
const mergeCache = new SpawnCache({ kv: mergeKv, radius: 1, ...fastOpts });
const mergeSig = spawnCacheSignature({ seed: '83' });
const oldRing2 = [];
for (let cz = -1; cz <= 1; cz++) for (let cx = -1; cx <= 1; cx++) oldRing2.push({ cx, cz, g: makeChunk(45 + cx + cz) });
await mergeCache.store(mergeSig, { cx: 0, cz: 0 }, oldRing2, { radius: 1 });
const mergeServer = {
  meta: { seed: '83', generator: '263' }, spawn: { x: 40, y: 70, z: 8 },
  genWorkers: [{}], chunks: new Map(),
  storeChunk(cx, cz, dim, g) { this.chunks.set(dim + ':' + cx + ',' + cz, { g }); },
  async streamAround(cx, cz, radius) {
    // Target ring around (2,0) is x=1..3; the old x=1 column overlaps.
    for (let dx = 2; dx <= 3; dx++) for (let dz = -1; dz <= 1; dz++) this.storeChunk(dx, dz, 0, makeChunk(60 + dx + dz));
  },
};
const merged = await mergeCache.prewarm(mergeServer, { signature: mergeSig, center: { cx: 2, cz: 0 }, radius: 1 });
const mergedLoad = await mergeCache.load(mergeSig, { center: { cx: 2, cz: 0 }, strictCenter: true });
ok('moved-centre prewarm keeps the overlap and fills the missing columns', merged.ok && merged.stored === 9 && mergedLoad.ok && mergedLoad.chunks.length === 9);
ok('merged cache now covers the requested centre', mergedLoad.ok && mergedLoad.chunks.some((c) => c.cx === 2 && c.cz === 0));

// ---- validation / corrupt / errors / low memory ----------------------------
ok('other seed does not hit the record', (await cache.load(spawnCacheSignature({ seed: '78' }))).ok === false);
const key = spawnCacheKey(sig);
const savedRecord = kv.map.get(key);
kv.map.set(key, { ...savedRecord, signature: spawnCacheSignature({ seed: '99' }) });
ok('signature mismatch rejected', (await cache.load(sig)).ok === false);
kv.map.set(key, { ...savedRecord, version: CACHE_VERSION + 1 });
ok('old version rejected', (await cache.load(sig)).ok === false);
kv.map.set(key, { ...savedRecord, chunks: [{ cx: 0, cz: 0, sections: 'bad' }, null] });
const corrupt = await cache.load(sig);
ok('corrupt chunks rejected without throwing', corrupt.ok === false);
kv.map.set(key, savedRecord);

const lowMem = new SpawnCache({ kv, radius: 1, lowMemoryCheck: () => true });
ok('low memory is a no-op', (await lowMem.load(sig)).ok === false && (await lowMem.store(sig, center, [{ cx: 0, cz: 0, g: g0 }])).ok === false);
const noKv = new SpawnCache({ kv: null, lowMemoryCheck: () => false });
ok('missing storage is a no-op', (await noKv.load(sig)).ok === false && (await noKv.store(sig, center, [{ cx: 0, cz: 0, g: g0 }])).ok === false);
const errKv = new FakeKv(); errKv.failGet = true; errKv.failSet = true;
const errCache = new SpawnCache({ kv: errKv, radius: 1, ...fastOpts });
ok('KV read error is a no-op', (await errCache.load(sig)).ok === false);
ok('KV write error is a no-op', (await errCache.store(sig, center, [{ cx: 0, cz: 0, g: g0 }])).ok === false);

// ---- bounds -----------------------------------------------------------------
const small = new SpawnCache({ kv: new FakeKv(), radius: 1, maxChunks: 1, maxBytes: 256 * 1024, ...fastOpts });
const capped = await small.store(sig, center, [{ cx: 1, cz: 0, g: makeChunk(5) }, { cx: 0, cz: 0, g: makeChunk(6) }]);
ok('maxChunks keeps the nearest chunk first', capped.ok && capped.stored === 1);
const tiny = new SpawnCache({ kv: new FakeKv(), radius: 0, maxChunks: 1, maxBytes: 64 * 1024, ...fastOpts });
// Force the estimate over the floor by using many populated sections.
const big = makeChunk(7);
for (let s = 4; s < 24; s++) { big.sections[s] = new Uint16Array(4096).fill(1); big.sections263[s] = new Uint16Array(4096).fill(1); }
const tooBig = await tiny.store(sig, center, [{ cx: 0, cz: 0, g: big }]);
ok('maxBytes refuses an oversized single chunk', tooBig.ok === false && tooBig.reason === 'too-large');
const partial = new SpawnCache({ kv: new FakeKv(), radius: 1, maxChunks: 4, maxBytes: 256 * 1024, ...fastOpts });
const part = await partial.store(sig, center, [{ cx: 0, cz: 0, g: makeChunk(8) }, { cx: 1, cz: 0, g: makeChunk(9) }]);
ok('bounded store keeps what fits', part.ok && part.stored >= 1 && part.bytes <= partial.maxBytes);

// ---- pruning keeps only the newest cache entries ----------------------------
const pkv = new FakeKv();
const p1 = new SpawnCache({ kv: pkv, radius: 0, maxEntries: 2, lowMemoryCheck: () => false, now: () => 100 });
const p2 = new SpawnCache({ kv: pkv, radius: 0, maxEntries: 2, lowMemoryCheck: () => false, now: () => 200 });
await p1.store(spawnCacheSignature({ seed: '1' }), center, [{ cx: 0, cz: 0, g: makeChunk(1) }]);
await new Promise((r) => setTimeout(r, 2));
await p2.store(spawnCacheSignature({ seed: '2' }), center, [{ cx: 0, cz: 0, g: makeChunk(2) }]);
await p2.store(spawnCacheSignature({ seed: '3' }), center, [{ cx: 0, cz: 0, g: makeChunk(3) }]);
ok('prune keeps maxEntries cache keys', [...pkv.map.keys()].length === 2);
ok('prune keeps the newest entry', pkv.map.has(spawnCacheKey(spawnCacheSignature({ seed: '3' }))));

// ---- title warmup capture through streamAround ------------------------------
const wkv = new FakeKv();
const wcache = new SpawnCache({ kv: wkv, radius: 1, ...fastOpts });
const wsig = spawnCacheSignature({ seed: '123', generator: '263' });
const wcalls = [];
const wserver = {
  meta: { seed: '123', generator: '263', worldType: 'default', generateStructures: true },
  spawn: { x: 8.5, y: 70, z: -8.5 },
  genWorkers: [{}],
  chunks: new Map(),
  storeChunk(cx, cz, dim, g) { wcalls.push([cx, cz]); this.chunks.set(dim + ':' + cx + ',' + cz, { g }); },
  async streamAround(cx, cz, radius, fast) {
    for (let dx = -radius; dx <= radius; dx++) for (let dz = -radius; dz <= radius; dz++) {
      const g = makeChunk(cx + dx + 20, (dx || dz) && radius > 1);
      this.storeChunk(cx + dx, cz + dz, 0, g);
    }
    // One chunk outside the ring must not be captured.
    this.storeChunk(cx + radius + 1, cz, 0, makeChunk(99));
  },
};
const pre = await wcache.prewarm(wserver, { signature: wsig, center: { cx: 0, cz: 0 }, radius: 1, fast: true });
ok('prewarm captures the ring through server.storeChunk', pre.ok && pre.generated === 9 && pre.stored === 9);
ok('prewarm restores the server storeChunk method', wserver.storeChunk !== undefined && !wserver.storeChunk.name.startsWith('wrappedStore'));
const wloaded = await wcache.load(wsig);
ok('prewarm record loads for the same signature', wloaded.ok && wloaded.chunks.length === 9);
ok('prewarm excludes chunks outside the radius', !wloaded.chunks.some((c) => c.cx === 2 && c.cz === 0));
ok('prewarm skips duplicate work when complete', (await wcache.prewarm(wserver, { signature: wsig, center: { cx: 0, cz: 0 }, radius: 1 })).cached === true);

const noWorkers = { ...wserver, genWorkers: [] };
ok('prewarm degrades when no worker pool exists', (await wcache.prewarm(noWorkers, { signature: spawnCacheSignature({ seed: '555' }), center, radius: 1 })).reason === 'no-workers');

// ---- warm entry pick + serialize helper ------------------------------------
const picked = pickWarmEntry([{ key: 'a', seed: '5', updated: 10 }, { key: 'b', seed: '9', updated: 20 }]);
ok('pickWarmEntry picks the newest world', picked.entry.key === 'b' && picked.meta.seed === '9' && picked.isDefault === false);
const def = pickWarmEntry([]);
ok('pickWarmEntry falls back to the fixed default seed', def.entry === null && def.isDefault === true && def.meta.seed === DEFAULT_WARM_META.seed);
const ser = serializeSpawnChunk(2, -3, g0);
ok('serializeSpawnChunk preserves coordinates and typed arrays', ser.cx === 2 && ser.cz === -3 && ser.sections[0] instanceof Uint16Array);

console.log(fails ? `\n${checks} checks, ${fails} failed` : `\n${checks} checks, 0 failed`);
process.exit(fails ? 1 : 0);
