// Print oracle columns for given x,z pairs: node tests/columns263.mjs 8,3 3,9 ...
import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';

initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const bin = fs.readFileSync('tests/fixtures/263-oracle-seed42.bin');
let o = 12, oracle;
for (let ci = 0; ci < bin.readUInt32LE(8); ci++) {
  const x = bin.readInt32LE(o); o += 4;
  const z = bin.readInt32LE(o); o += 4;
  const secs = [];
  for (let k = 0; k < 24; k++) {
    o += 4;
    const bs = new Uint16Array(4096);
    for (let j = 0; j < 4096; j++, o += 2) bs[j] = bin.readUInt16LE(o);
    o += 64;
    secs.push(bs);
  }
  if (x === 0 && z === 0) oracle = secs;
}
const state = (x, y, z) => oracle[(y + 64) >> 4][x | (z << 4) | (((y + 64) & 15) << 8)];
for (const arg of process.argv.slice(2)) {
  const [x, z] = arg.split(',').map(Number);
  const parts = [];
  for (let y = 38; y < 64; y++) {
    const b = blockForState(state(x, y, z));
    parts.push(y + ':' + (b ? b.name : state(x, y, z)));
  }
  console.log('col ' + x + ',' + z + ' ' + parts.join(' '));
}
