// Dump oracle seed-42 chunk (0,0) blocks matching a name filter, with states.
import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';

initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const bin = fs.readFileSync('tests/fixtures/263-oracle-seed42.bin');
const filter = process.argv[2] || 'oak_fence';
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
const rows = [];
for (let y = -64; y < 320; y++) {
  for (let z = 0; z < 16; z++) {
    for (let x = 0; x < 16; x++) {
      const st = oracle[(y + 64) >> 4][x | (z << 4) | (((y + 64) & 15) << 8)];
      const b = blockForState(st);
      if (b && b.name.includes(filter)) rows.push([x, y, z, b.name, st]);
    }
  }
}
rows.sort((a, b) => a[1] - b[1] || a[2] - b[2] || a[0] - b[0]);
for (const r of rows) console.log(r.join(' '));
console.log('count', rows.length);
