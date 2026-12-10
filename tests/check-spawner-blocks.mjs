// Count mob spawner blocks (52) actually present in generated sections over
// 33x33 chunks, and compare with rec.spawners (tile records) per chunk.
import fs from 'node:fs';
import { createGenerator } from '../app/js/local/worldgen.js';
globalThis.__MCRS_WASM_BYTES__ = fs.readFileSync('app/mcrs/pkg/mcrs_core.wasm');
const { loadMcrs } = await import('../app/mcrs/loader.js');
await loadMcrs();
const gen = createGenerator(42, {});
let blocks = 0, recs = 0, chunksWith = 0;
const ex = [];
for (let dx = -16; dx <= 16; dx++) for (let dz = -16; dz <= 16; dz++) {
  const ch = gen.genChunk(dx, dz);
  let n = 0;
  for (const s of ch.sections) if (s) for (let i = 0; i < s.length; i++) if ((s[i] >> 4) === 52) n++;
  if (n) { chunksWith++; blocks += n; recs += (ch.spawners || []).length; if (ex.length < 5) ex.push({ dx, dz, blocks: n, recs: (ch.spawners || []).length }); }
}
console.log(JSON.stringify({ blocks, recs, chunksWith, ex }));
