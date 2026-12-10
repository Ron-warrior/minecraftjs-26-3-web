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
const ours = gen.generateDecoratedChunk(0, -1);
const getO = (x, y, z) => { const ch = index.get(Math.floor(x / 16) + ',' + Math.floor(z / 16)); return ch ? nameOf(ch[(y + 64) >> 4][(x & 15) + ((z & 15) << 4) + (((y + 64) & 15) << 8)]) : 'none'; };
const getU = (x, y, z) => nameOf(ours.blocks[(x & 15) + ((z & 15) << 4) + ((y + 64) << 8)]);
const diffs = new Map();
let leafO = 0, leafU = 0;
for (let x = 1; x <= 7; x++) for (let y = 60; y <= 68; y++) for (let z = -18; z <= -12; z++) {
  const a = getO(x, y, z), b = getU(x, y, z);
  if (a === 'leaf_litter') leafO++;
  if (b === 'leaf_litter') leafU++;
  if (a !== b) { const k = a + ' -> ' + b; diffs.set(k, (diffs.get(k) || 0) + 1); if (a === 'grass_block' || a === 'dirt') console.log('G', x, y, z, a, '->', b); }
}
console.log('leaf_litter vanilla', leafO, 'ours', leafU);
console.log([...diffs].sort((a, b) => b[1] - a[1]).slice(0, 8), 'total', [...diffs.values()].reduce((a, b) => a + b, 0));
