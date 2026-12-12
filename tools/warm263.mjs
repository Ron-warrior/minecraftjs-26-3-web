import { createGenerator263Adapter } from '../app/js/local/gen263.js';
import fs from 'node:fs';
const load = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const a = createGenerator263Adapter({ seed: '42', data: load('app/data/gen263.json'), blocks263: load('app/data/mc263-blocks.json'), biomes263: load('app/data/mc263-biomes.json'), blocks18: load('app/data/blocks.json'), biomes18: load('app/data/biomes.json') });
// what streaming does first: terrain for the area around the player
let t = Date.now();
for (let x = -2; x <= 10; x++) for (let z = -2; z <= 2; z++) a.genChunkBase(x, z);
console.log('terrain warm', Date.now() - t, 'ms for', 13 * 5, 'chunks');
const times = [];
for (let x = 0; x < 8; x++) { t = Date.now(); a.genChunk(x, 0); times.push(Date.now() - t); }
console.log('decorated with warm terrain:', times.join(' '), 'ms; avg', Math.round(times.reduce((s, v) => s + v) / times.length));
