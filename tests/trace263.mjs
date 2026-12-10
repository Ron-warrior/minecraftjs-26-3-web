import fs from 'node:fs';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const [cx, cz] = (process.argv[2] || '0,-1').split(',').map(Number);
globalThis.__MC263_TRACE_DUP=1;
globalThis.__MC263_TRACE = /sugar/i;
const gen = await createOurGenerator(42);
gen.generateDecoratedChunk(cx, cz);
