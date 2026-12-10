// For seed 42 over a 17x17 region: does every merged spawner record sit on a
// mob spawner block (id 52) in the final sections? Vanilla adds the tile
// entity with the block; if populate later replaced the block, the record is
// stale and the client would render a spawner that is not there.
import fs from 'node:fs';
import { createGenerator } from '../app/js/local/worldgen.js';

globalThis.__MCRS_WASM_BYTES__ = fs.readFileSync('app/mcrs/pkg/mcrs_core.wasm');
const { loadMcrs } = await import('../app/mcrs/loader.js');
await loadMcrs();

const gen = createGenerator(42, {});
let total = 0, bad = 0;
const examples = [];
for (let dx = -16; dx <= 16; dx++) for (let dz = -16; dz <= 16; dz++) {
  const ch = gen.genChunk(dx, dz);
  for (const sp of ch.spawners || []) {
    total++;
    const [x, y, z] = sp;
    const s = ch.sections[y >> 4];
    const id = s ? (s[((y & 15) << 8) | ((z & 15) << 4) | (x & 15)] >> 4) : 0;
    if (id !== 52) {
      bad++;
      if (examples.length < 10) examples.push({ cx: dx, cz: dz, x, y, z, id });
    }
  }
}
console.log(JSON.stringify({ total, bad, examples }));
