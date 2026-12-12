import { createGenerator263Adapter } from '../app/js/local/gen263.js';
import fs from 'node:fs';
const load = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const a = createGenerator263Adapter({ seed: '42', data: load('app/data/gen263.json'), blocks263: load('app/data/mc263-blocks.json'), biomes263: load('app/data/mc263-biomes.json'), blocks18: load('app/data/blocks.json'), biomes18: load('app/data/biomes.json') });
let t = Date.now(); a.genChunkBase(0, 0); console.log('terrain 0,0', Date.now() - t);
for (const c of [[3,-2],[3,-1],[3,0],[3,1],[3,2]]) { t = Date.now(); a.genChunkBase(c[0], c[1]); console.log('terrain', c.join(','), Date.now() - t); }
