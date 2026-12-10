import fs from 'node:fs';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
globalThis.__ORD_LOG = 1;
const g1 = await createOurGenerator(42); console.log('--- run1'); g1.generateDecoratedChunk(0, 0);
globalThis.__NO_TREE = 1;
const g2 = await createOurGenerator(42); console.log('--- run2'); g2.generateDecoratedChunk(0, 0);
