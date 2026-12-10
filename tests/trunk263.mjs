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
const [cx, cz] = (process.argv[2] || '0,-1').split(',').map(Number);
const gen = await createOurGenerator(42);
const ours = gen.generateDecoratedChunk(cx, cz);
const oName = (x, y, z) => { const ch = index.get(Math.floor(x / 16) + ',' + Math.floor(z / 16)); return ch ? nameOf(ch[(y + 64) >> 4][(x & 15) + ((z & 15) << 4) + (((y + 64) & 15) << 8)]) : 'none'; };
const uName = (x, y, z) => nameOf(ours.blocks[(x & 15) + ((z & 15) << 4) + ((y + 64) << 8)]);
const trunks = (get) => {
  const out = [];
  for (let y = 58; y <= 78; y++) for (let z = cz * 16; z < cz * 16 + 16; z++) for (let x = cx * 16; x < cx * 16 + 16; x++) {
    if (get(x, y, z) !== 'dark_oak_log' || get(x + 1, y, z) !== 'dark_oak_log' || get(x, y, z + 1) !== 'dark_oak_log' || get(x + 1, y, z + 1) !== 'dark_oak_log') continue;
    if (get(x, y - 1, z) === 'dark_oak_log') continue;
    out.push(`${x},${y},${z}`);
  }
  return out.sort();
};
console.log('vanilla', trunks(oName).join(' '));
console.log('ours   ', trunks(uName).join(' '));
