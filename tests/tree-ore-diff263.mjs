// Does tree placement change ore output in chunk (0,0)? Compare two same-seed
// generator runs with trees on/off and print the differing cells.
import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';

initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const nameOf = (s) => blockForState(s)?.name || String(s);

const withTrees = await createOurGenerator(42);
const a = withTrees.generateDecoratedChunk(0, 0);
globalThis.__NO_TREE = 1;
const noTrees = await createOurGenerator(42);
const b = noTrees.generateDecoratedChunk(0, 0);
let n = 0;
const kinds = new Map();
for (let i = 0; i < a.blocks.length; i++) {
  if (a.blocks[i] === b.blocks[i]) continue;
  const x = i & 15, z = (i >> 4) & 15, y = (i >> 8) - 64;
  const k = nameOf(b.blocks[i]) + ' -> ' + nameOf(a.blocks[i]);
  kinds.set(k, (kinds.get(k) || 0) + 1);
  if (n < 8) console.log('DIFF', x, y, z, k);
  n++;
}
console.log('total', n, [...kinds].sort((p, q) => q[1] - p[1]).slice(0, 8));
