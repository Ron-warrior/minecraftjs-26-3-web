import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
const bin = fs.readFileSync('tests/fixtures/263-oracle-seed42.bin');
const index = new Map(); let o = 12;
for (let ci = 0; ci < bin.readUInt32LE(8); ci++) {
  const x = bin.readInt32LE(o); o += 4; const z = bin.readInt32LE(o); o += 4;
  const secs = [];
  for (let k = 0; k < 24; k++) { o += 4; const bs = new Uint16Array(4096); for (let j = 0; j < 4096; j++, o += 2) bs[j] = bin.readUInt16LE(o); o += 64; secs.push(bs); }
  index.set(x + ',' + z, secs);
}
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const nameOf = (s) => blockForState(s)?.name || String(s);
const [cx, cz] = (process.argv[2] || '0,-1').split(',').map(Number);
const oracle = index.get(cx + ',' + cz);
const cells = [];
for (let sy = 0; sy < 24; sy++) for (let i = 0; i < 4096; i++) if (nameOf(oracle[sy][i]) === 'dark_oak_log') cells.push([(i & 15) + cx * 16, sy * 16 + (i >> 8) - 64, ((i >> 4) & 15) + cz * 16]);
// cluster by xz columns of logs (2x2 trunks), group per tree using y and adjacency
const byCol = new Map();
for (const [x, y, z] of cells) { const k = x + ',' + z; if (!byCol.has(k)) byCol.set(k, []); byCol.get(k).push(y); }
console.log('log cells', cells.length, 'columns', byCol.size);
const minY = new Map();
for (const [k, ys] of byCol) minY.set(k, Math.min(...ys));
// print lowest logs sorted by y
console.log([...minY].map(([k, y]) => k + '@' + y).sort((a, b) => parseInt(a.split('@')[1]) - parseInt(b.split('@')[1])).slice(0, 40).join('  '));
