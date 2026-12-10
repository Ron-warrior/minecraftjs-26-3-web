import fs from 'node:fs';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
globalThis.__ORE_LOG2 = 1;
const a = await createOurGenerator(42); console.log('--- run1'); a.generateDecoratedChunk(0, 0);
globalThis.__NO_TREE = 1;
const b = await createOurGenerator(42); console.log('--- run2'); b.generateDecoratedChunk(0, 0);
