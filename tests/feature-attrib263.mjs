import fs from 'node:fs';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const TARGET = new Set(['12,-63,3', '13,-63,3', '2,-63,5', '0,-63,7']);
function run(label) {
  const log = [];
  return createOurGenerator(42, { onPlace: (id, x, y, z, state, prev, chunk) => {
    if (TARGET.has(x + ',' + y + ',' + z)) log.push(label + ' ' + id + ' chunk=' + chunk + ' ' + x + ',' + y + ',' + z);
  } }).then((gen) => { gen.generateDecoratedChunk(0, 0); return log; });
}
const a = await run('TREES');
globalThis.__NO_TREE = 1;
const b = await run('NOTREE');
console.log(a.join('\n')); console.log(b.join('\n'));
