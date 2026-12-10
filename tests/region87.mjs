// Score every captured seed-42 chunk from one shared decorated region (the
// spawn-ring ticket model) instead of 87 independent 3x3 decorations.
//   SPAWN_TIE=hybrid node tests/region87.mjs [order] [out.json]
import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';

const order = process.argv[2] || 'bfs';
const outFile = process.argv[3] || 'tests/fixtures/87-region.json';
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const nameOf = (s) => blockForState(s)?.name || String(s);

const bin = fs.readFileSync('tests/fixtures/263-oracle-seed42.bin');
const index = new Map();
let o = 12;
let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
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
  index.set(x + ',' + z, secs);
  x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z);
}
console.log('capture bbox', x0, z0, x1, z1, 'chunks', index.size);
const SX = -2, SZ = 0;
const gen = await createOurGenerator(42, { spawnChunk: [SX, SZ], spawnTie: process.env.SPAWN_TIE || 'hybrid' });
const t0 = Date.now();
const region = gen.generateRegionDecorated(x0, z0, x1, z1, { order, spawnChunk: [SX, SZ] });
const genMs = Date.now() - t0;
console.log('region generated in', genMs, 'ms');
const rows = [];
const totals = new Map();
let same = 0, mask = 0, total = 0;
for (const [key, oracle] of index) {
  const [cx, cz] = key.split(',').map(Number);
  const ours = region.get(cx, cz);
  if (!ours) { console.log('missing region chunk', key); continue; }
  let cs = 0, cm = 0;
  for (let sy = 0; sy < 24; sy++) {
    for (let i = 0; i < 4096; i++) {
      const a = oracle[sy][i];
      const b = ours.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)];
      total++;
      if (a === b) { cs++; same++; }
      else { const k = nameOf(a) + ' -> ' + nameOf(b); totals.set(k, (totals.get(k) || 0) + 1); }
      if ((a === 0) === (b === 0)) { cm++; mask++; }
    }
  }
  rows.push({ chunk: key, ring: Math.max(Math.abs(cx - SX), Math.abs(cz - SZ)), exact: +(cs / 98304).toFixed(5), mask: +(cm / 98304).toFixed(5), diffs: 98304 - cs });
}
rows.sort((a, b) => a.exact - b.exact);
const payload = { order, genMs, rows, total, same, mask, totals: [...totals].sort((a, b) => b[1] - a[1]) };
fs.writeFileSync(outFile, JSON.stringify(payload));
console.log(JSON.stringify({
  order, chunks: rows.length, avgExact: +(same / total).toFixed(5), avgMask: +(mask / total).toFixed(5),
  diffCells: total - same, worst: rows.slice(0, 10), best: rows.slice(-3),
}));
console.log('top groups', [...totals].sort((a, b) => b[1] - a[1]).slice(0, 15));
