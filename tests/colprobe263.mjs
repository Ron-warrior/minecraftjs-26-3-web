import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const g = await createOurGenerator(42);
const c = g.generateDecoratedChunk(0, 0);
for (let y = 75; y >= 55; y--) {
  const s = c.blocks[5 + (3 << 4) + ((y + 64) << 8)];
  process.stdout.write(y + ':' + (blockForState(s)?.name || s) + ' ');
}
console.log();
