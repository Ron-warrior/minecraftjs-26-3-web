// Print an XZ slice at a given y: node tests/slice263.mjs <y> [x0,x1,z0,z1] [ours]
// Without "ours" reads the oracle capture; with it generates the native chunk.
import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';

initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
let state;
if (process.argv[4] !== 'ours') {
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
  state = (x, y, z) => oracle[(y + 64) >> 4][x | (z << 4) | (((y + 64) & 15) << 8)];
}
const ch = { water: '~', air: '.', dirt: 'D', gravel: 'g', stone: 'S', seagrass: 's', tall_seagrass: 't', sand: 'n' };
const y = Number(process.argv[2] || 55);
if (process.argv[4] === 'ours') {
  const { buildOurChunk } = await import('./ourchunk263.mjs');
  const out = await buildOurChunk();
  state = (x, yy, z) => out.blocks[x | (z << 4) | ((yy + 64) << 8)];
}
const [x0, x1, z0, z1] = (process.argv[3] || '0 15 0 15').split(',').map(Number);
for (let z = z0; z <= z1; z++) {
  let line = String(z).padStart(2) + ' ';
  for (let x = x0; x <= x1; x++) {
    const b = blockForState(state(x, y, z));
    const n = b ? b.name : '?';
    line += ch[n] || (n.includes('seagrass') ? 't' : n === 'dirt' ? 'D' : 'X');
  }
  console.log(line);
}
