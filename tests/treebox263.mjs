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
const oracle = index.get('0,-1');
const getO = (x, y, z) => { const cx = Math.floor(x / 16), cz = Math.floor(z / 16); const o = index.get(cx + ',' + cz); if (!o) return 'none'; return nameOf(o[(y + 64) >> 4][(x & 15) + ((z & 15) << 4) + (((y + 64) & 15) << 8)]); };
const getU = (x, y, z) => nameOf(ours.blocks[(x & 15) + ((z & 15) << 4) + ((y + 64) << 8)]);
const diffs = new Map();
let count = 0;
for (let x = 0; x <= 12; x++) for (let y = 60; y <= 80; y++) for (let z = -22; z <= -8; z++) {
  const a = getO(x, y, z), b = getU(x, y, z);
  count++;
  if (a !== b) { const k = a + ' -> ' + b; diffs.set(k, (diffs.get(k) || 0) + 1); }
}
console.log('box diffs', [...diffs].sort((a, b) => b[1] - a[1]).slice(0, 12), 'total', [...diffs.values()].reduce((a, b) => a + b, 0), '/', count);
