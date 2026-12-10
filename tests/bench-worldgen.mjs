// Worldgen benchmark: 17x17 exact chunks (the real RD8 stream) + hashes.
// Run: node tests/bench-worldgen.mjs [runs]
import fs from 'node:fs';
import { createGenerator } from '../app/js/local/worldgen.js';

// Node has no relative fetch(); feed the loader the wasm bytes the way the
// bundled worker does so the benchmark runs the same implementation as the page.
globalThis.__MCRS_WASM_BYTES__ = fs.readFileSync('app/mcrs/pkg/mcrs_core.wasm');
const { loadMcrs } = await import('../app/mcrs/loader.js');
try { const api = await loadMcrs(); console.log('mcrs impl:', api && api.impl); }
catch (e) { console.log('mcrs wasm unavailable:', String(e && e.message || e).slice(0, 200)); }

const RUNS = Number(process.argv[2] || 3);
const coords = [];
for (let dx = -8; dx <= 8; dx++) for (let dz = -8; dz <= 8; dz++) coords.push([dx, dz]);

function hashSections(secs) {
  let h = 2166136261 >>> 0;
  for (let s = 0; s < 16; s++) {
    const a = secs[s];
    if (!a) { h ^= 0x9e3779b9; h = Math.imul(h, 16777619) >>> 0; continue; }
    for (let i = 0; i < 4096; i++) { h ^= a[i]; h = Math.imul(h, 16777619) >>> 0; }
  }
  return h;
}

const results = [];
for (let run = 0; run < RUNS; run++) {
  const gen = createGenerator(42, {});
  let hashes = [];
  // exact path (what streamAround uses at RD8: exactR 16 > radius)
  const t0 = performance.now();
  for (const [x, z] of coords) hashes.push(hashSections(gen.genChunk(x, z).sections));
  const exactMs = performance.now() - t0;
  // fast base path
  const gen2 = createGenerator(42, {});
  const t1 = performance.now();
  let baseH = 0;
  for (const [x, z] of coords) baseH = (baseH ^ hashSections(gen2.genChunkBase(x, z).sections)) >>> 0;
  const baseMs = performance.now() - t1;
  let agg = 2166136261 >>> 0;
  for (const h of hashes) { agg ^= h; agg = Math.imul(agg, 16777619) >>> 0; }
  results.push({ run, exactMs: +exactMs.toFixed(0), msPerChunk: +(exactMs / coords.length).toFixed(2), baseMs: +baseMs.toFixed(0), basePerChunk: +(baseMs / coords.length).toFixed(2), exactHash: agg, baseHash: baseH });
}
console.log(JSON.stringify(results, null, 1));
const uniq = new Set(results.map((r) => r.exactHash + ':' + r.baseHash));
console.log('unique output hashes:', uniq.size, '(1 = deterministic)');
console.log('populate origin computations:', globalThis.__popCalc, 'for', coords.length, 'chunks');
