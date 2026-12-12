import { createGenerator263Adapter } from '../app/js/local/gen263.js';
import fs from 'node:fs';
const load = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const a = createGenerator263Adapter({ seed: '42', data: load('app/data/gen263.json'), blocks263: load('app/data/mc263-blocks.json'), biomes263: load('app/data/mc263-biomes.json'), blocks18: load('app/data/blocks.json'), biomes18: load('app/data/biomes.json') });
a.genChunkBase(0,0);
let t=Date.now(); a.genChunk(0,0); console.log('decorated 0,0', Date.now()-t);
t=Date.now(); a.genChunk(1,0); console.log('decorated 1,0', Date.now()-t);
