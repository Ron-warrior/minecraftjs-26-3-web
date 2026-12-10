import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const bin = fs.readFileSync('tests/fixtures/263-oracle-seed42.bin');
const index = new Map(); let o = 12;
for (let ci = 0; ci < bin.readUInt32LE(8); ci++) {
  const x = bin.readInt32LE(o); o += 4; const z = bin.readInt32LE(o); o += 4;
  const secs = [];
  for (let k = 0; k < 24; k++) { o += 4; const bs = new Uint16Array(4096); for (let j = 0; j < 4096; j++, o += 2) bs[j] = bin.readUInt16LE(o); o += 64; secs.push(bs); }
  index.set(x + ',' + z, secs);
}
const nameOf = (s) => blockForState(s)?.name || String(s);
const gen = await createOurGenerator(42);
for (const key of ['0,1', '0,-1']) {
  const [cx, cz] = key.split(',').map(Number);
  const oracle = index.get(key); const ours = gen.generateDecoratedChunk(cx, cz);
  const count = (get) => { const m = new Map(); for (let sy = 0; sy < 24; sy++) for (let i = 0; i < 4096; i++) { const n = nameOf(get(sy, i)); if (n.includes('log') || n.includes('leaves') || n.includes('litter')) m.set(n, (m.get(n) || 0) + 1); } return m; };
  const a = count((sy, i) => oracle[sy][i]);
  const b = count((sy, i) => ours.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)]);
  console.log('==', key);
  for (const n of new Set([...a.keys(), ...b.keys()])) console.log(n, 'oracle', a.get(n) || 0, 'ours', b.get(n) || 0);
}
