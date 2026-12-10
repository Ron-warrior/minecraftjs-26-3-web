import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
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
const getO = (x, y, z) => { const ch = index.get(Math.floor(x / 16) + ',' + Math.floor(z / 16)); return ch ? nameOf(ch[(y + 64) >> 4][(x & 15) + ((z & 15) << 4) + (((y + 64) & 15) << 8)]) : 'none'; };
const [x0, x1, y0, y1, z0, z1] = process.argv.slice(2).map(Number);
const out = [];
for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) if (getO(x, y, z) === 'dark_oak_log') out.push(`${x},${y},${z}`);
console.log(out.length); console.log(out.join(' '));
