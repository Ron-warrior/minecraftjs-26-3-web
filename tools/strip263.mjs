import { createGenerator263Adapter } from '../app/js/local/gen263.js';
import fs from 'node:fs';
const load = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const mk = () => createGenerator263Adapter({ seed: '42', data: load('app/data/gen263.json'), blocks263: load('app/data/mc263-blocks.json'), biomes263: load('app/data/mc263-biomes.json'), blocks18: load('app/data/blocks.json'), biomes18: load('app/data/biomes.json') });
const a = mk();
const t0 = Date.now();
for (let x = 0; x < 8; x++) { const t = Date.now(); a.genChunk(x, 0); console.log('decorated', x + ',0', Date.now() - t); }
console.log('8 decorated chunks total', Date.now() - t0, 'avg', Math.round((Date.now() - t0) / 8));
