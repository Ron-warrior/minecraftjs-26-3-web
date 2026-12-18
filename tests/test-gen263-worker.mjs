// 26.3 default generator gates:
//   1. same seed -> byte-identical chunks (terrain and decorated), twice, in
//      two independent adapter instances (two worker-equivalent states);
//   2. the separate decoration worker (modules/gen263-worker.js entry) emits
//      the same bytes as the main-thread adapter, so a decorated chunk can
//      replace a provisional one without the world moving;
//   3. an old save keeps the 1.8 generator; only a new world gets 26.3.
// Run: node tests/test-gen263-worker.mjs
import fs from 'node:fs';
import assert from 'node:assert';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');

const { createGenerator263Adapter } = await import('../app/js/local/gen263.js');
const { generatorForSave } = await import('../app/js/local/generator-choice.js');

const opts = (seed) => ({ seed, data, blocks263, biomes263, blocks18, biomes18 });

function bytes(chunk) {
  // Concatenate the section arrays + biomes so a byte compare covers all cells.
  const parts = [];
  for (const s of (chunk.sections263 || chunk.sections || [])) parts.push(Buffer.from(s ? s.buffer : new Uint16Array(4096).buffer));
  if (chunk.biomes263) parts.push(Buffer.from(chunk.biomes263.buffer));
  parts.push(Buffer.from(chunk.biomes.buffer));
  return Buffer.concat(parts);
}

const ms = (fn) => { const t = Date.now(); const v = fn(); return [v, Date.now() - t]; };

// 1. same seed -> same chunk, two instances
const t0 = Date.now();
const a = createGenerator263Adapter(opts('42'));
const aBuild = Date.now() - t0;
const [terrainA, terrainMs] = ms(() => a.genChunkBase(0, 0));
const [decorA, decorMs] = ms(() => a.genChunk(0, 0));
const b = createGenerator263Adapter(opts('42'));
const terrainB = b.genChunkBase(0, 0);
const decorB = b.genChunk(0, 0);
assert.deepStrictEqual(bytes(terrainA), bytes(terrainB), 'terrain chunk differs for the same seed');
assert.deepStrictEqual(bytes(decorA), bytes(decorB), 'decorated chunk differs for the same seed');
console.log(`ok same seed -> identical chunk (build ${aBuild}ms, terrain ${terrainMs}ms, decorated ${decorMs}ms)`);

// Streamed terrain is reused by decoration: warming 5x5 with genChunkBase and
// then decorating must give the same bytes (and must be fast, because the
// terrain is not generated twice).
const warm = createGenerator263Adapter(opts('42'));
for (let wz = -2; wz <= 2; wz++) for (let wx = -2; wx <= 2; wx++) warm.genChunkBase(wx, wz);
const [decorWarm, decorWarmMs] = ms(() => warm.genChunk(0, 0));
assert.deepStrictEqual(bytes(decorWarm), bytes(a.genChunk(0, 0)), 'warm-terrain decorated chunk differs');
assert.ok(decorWarmMs < 2500, `decorated chunk after streaming terrain took ${decorWarmMs}ms`);
console.log(`ok decorated chunk on streamed terrain: ${decorWarmMs}ms, same bytes`);

// seed sensitivity: a different seed must not produce the same terrain
const c = createGenerator263Adapter(opts('43'));
assert.notDeepStrictEqual(bytes(terrainA), bytes(c.genChunkBase(0, 0)), 'seed 43 produced the same chunk as 42');
console.log('ok different seed -> different chunk');

// decorated chunk must add something terrain-only does not have (ores/trees/structures)
assert.notDeepStrictEqual(bytes(decorA), bytes(terrainA), 'decoration changed nothing');
console.log('ok decorated chunk differs from terrain-only chunk');

// 2. the separate worker entry produces the same decorated bytes
let ready = null;
const chunks = [];
globalThis.self = {
  postMessage: (m) => { if (m.type === 'ready') ready = m; else if (m.type === 'chunk') chunks.push(m); },
};
await import('../app/js/local/gen263-worker.js');
// init is async now: it awaits the numeric core before it answers. Requests
// that arrive in that window are queued by the worker, not dropped.
self.onmessage({ data: { type: 'init', seed: '42', data, blocks263, biomes263, blocks18, biomes18 } });
const r0 = Date.now();
while (!ready && Date.now() - r0 < 30000) await new Promise((r) => setTimeout(r, 20));
assert.ok(ready && !ready.error, 'worker init failed: ' + (ready && ready.error));
console.log('ok worker init');
const w0 = Date.now();
self.onmessage({ data: { type: 'gen', cx: 0, cz: 0, dim: 0, token: 1, fast: false } });
while (!chunks.length && Date.now() - w0 < 30000) await new Promise((r) => setTimeout(r, 20));
assert.ok(chunks.length === 1 && !chunks[0].error, 'worker chunk failed: ' + (chunks[0] && chunks[0].error));
const wchunk = chunks[0];
assert.deepStrictEqual(bytes(wchunk), bytes(decorA), 'worker chunk differs from main-thread chunk');
assert.ok(Array.isArray(wchunk.sections263) && wchunk.sections263.length === 24, 'worker posts 24 native sections');
const hashNat = (secs) => { let h = 2166136261; for (const sec of secs) { if (!sec) { h = Math.imul(h ^ 0xffff, 16777619); continue; } const u8 = new Uint8Array(sec.buffer, sec.byteOffset, sec.byteLength); for (let i = 0; i < u8.length; i++) h = Math.imul(h ^ u8[i], 16777619); } return h >>> 0; };
assert.strictEqual(hashNat(wchunk.sections263), hashNat(decorA.sections263), 'worker native sections differ from main-thread sections');
console.log('ok worker native 26.3 sections identical to main thread');
console.log(`ok worker decorated chunk identical to main thread (${wchunk.ms}ms in worker)`);

// 3. save routing
assert.strictEqual(generatorForSave(null), '263', 'a new world must default to 26.3');
assert.strictEqual(generatorForSave({ generator: '263', seed: '42' }), '263', 'a 26.3 save must keep 26.3');
assert.strictEqual(generatorForSave({ seed: '42', gameMode: 'survival' }), 'legacy', 'an old save without the field must keep 1.8');
assert.strictEqual(generatorForSave({ generator: 'legacy', seed: '42' }), 'legacy', 'a 1.8 save must keep 1.8');
console.log('ok old saves keep 1.8, new worlds get 26.3');
console.log('done');
