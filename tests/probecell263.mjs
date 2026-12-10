import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const g = await createOurGenerator(42);
const c = g.generateDecoratedChunk(0, -1);
const name = (x, y, z) => blockForState(c.blocks[(x & 15) + ((z & 15) << 4) + ((y + 64) << 8)])?.name;
for (const [x, z] of [[4,-11],[4,-15],[3,-10],[13,-9],[14,-11],[4,-5],[6,-15]]) {
  const out = [];
  for (let y = 70; y >= 60; y--) out.push(y + ':' + name(x, y, z));
  console.log(x + ',' + z, out.join(' '));
}
