import { createGenerator263Adapter } from '../app/js/local/gen263.js';
import fs from 'node:fs';
const load = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const a = createGenerator263Adapter({ seed: '42', data: load('app/data/gen263.json'), blocks263: load('app/data/mc263-blocks.json'), biomes263: load('app/data/mc263-biomes.json'), blocks18: load('app/data/blocks.json'), biomes18: load('app/data/biomes.json') });
for (let x = -2; x <= 8; x++) for (let z = -2; z <= 2; z++) a.genChunkBase(x, z);
const t = Date.now(); a.genChunk(3, 0); console.log('decorated 3,0 warm', Date.now() - t);
