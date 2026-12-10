// Biome gate: compare the native 4x4x4 biome grid against every oracle chunk.
// Usage: node tests/biomegate263.mjs [seed42|seed0]
import fs from 'node:fs';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';

const name = process.argv[2] || 'seed42';
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const bin = fs.readFileSync(`tests/fixtures/263-oracle-${name}.bin`);
const chunks = [];
let o = 12;
for (let ci = 0; ci < bin.readUInt32LE(8); ci++) {
  const x = bin.readInt32LE(o); o += 4;
  const z = bin.readInt32LE(o); o += 4;
  const biomes = [];
  for (let k = 0; k < 24; k++) {
    o += 4 + 8192;
    const b = new Uint8Array(64);
    for (let j = 0; j < 64; j++) b[j] = bin[o + j];
    o += 64;
    biomes.push(b);
  }
  chunks.push({ x, z, biomes });
}
const gen = await createOurGenerator(name === 'seed0' ? 0 : 42);
let cells = 0, bad = 0;
const perChunk = [];
for (const c of chunks) {
  const ours = gen.generateChunk(c.x, c.z);
  let diff = 0;
  for (let k = 0; k < 24; k++) {
    for (let j = 0; j < 64; j++) {
      cells++;
      if (c.biomes[k][j] !== ours.biomes[k * 64 + j]) diff++;
    }
    if (diff > 400) break;
  }
  bad += diff;
  if (diff) perChunk.push({ chunk: c.x + ',' + c.z, diff });
}
perChunk.sort((a, b) => b.diff - a.diff);
console.log('chunks', chunks.length, 'biome cells', cells, 'diff', bad);
console.log(perChunk.slice(0, 20));
