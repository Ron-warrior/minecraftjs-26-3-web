// Is generateChunk independent of call order? Terrain-only comparison.
import fs from 'node:fs';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';

initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const gen = await createOurGenerator(42);
const before = gen.generateChunk(0, 0);
for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
  if (dx === 0 && dz === 0) continue;
  gen.generateChunk(dx, dz);
}
const after = gen.generateChunk(0, 0);
let diff = 0;
const pairs = new Map();
for (let i = 0; i < before.blocks.length; i++) {
  if (before.blocks[i] === after.blocks[i]) continue;
  diff++;
  const k = before.blocks[i] + '->' + after.blocks[i];
  pairs.set(k, (pairs.get(k) || 0) + 1);
}
console.log('cells', before.blocks.length, 'diff', diff);
console.log([...pairs].sort((a, b) => b[1] - a[1]).slice(0, 10));

const fresh = await createOurGenerator(42);
const single = fresh.generateChunk(0, 0);
let d2 = 0;
for (let i = 0; i < single.blocks.length; i++) if (single.blocks[i] !== before.blocks[i]) d2++;
console.log('fresh first vs this-first diff', d2);
