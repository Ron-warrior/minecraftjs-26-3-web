// Determinism check: same generator twice, and two fresh generators, chunk (0,0).
import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';

initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const nameOf = (s) => blockForState(s)?.name || String(s);
function cmp(a, b, label) {
  let n = 0; const kinds = new Map();
  for (let i = 0; i < a.blocks.length; i++) {
    if (a.blocks[i] === b.blocks[i]) continue;
    const x = i & 15, z = (i >> 4) & 15, y = (i >> 8) - 64;
    const k = nameOf(b.blocks[i]) + ' -> ' + nameOf(a.blocks[i]);
    kinds.set(k, (kinds.get(k) || 0) + 1);
    if (n < 3) console.log(label, 'DIFF', x, y, z, k);
    n++;
  }
  console.log(label, 'total', n);
}
const g1 = await createOurGenerator(42);
const a = g1.generateDecoratedChunk(0, 0);
const b = g1.generateDecoratedChunk(0, 0);
cmp(a, b, 'same-instance');
const g2 = await createOurGenerator(42);
const c = g2.generateDecoratedChunk(0, 0);
cmp(a, c, 'fresh-instance');
