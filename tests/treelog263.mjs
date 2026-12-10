import fs from 'node:fs';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
globalThis.__TREE_LOG = 1;
const g = await createOurGenerator(42);
g.generateDecoratedChunk(0, -1);
