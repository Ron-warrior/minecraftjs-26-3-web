// Score the decorated generator on a slice of every captured seed-42 chunk.
//   node tests/allgate263.mjs <start> <end> <out.json>
// Chunks are ordered by Chebyshev ring around the spawn chunk (-2,0), then x,z.
import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';

const start = Number(process.argv[2] || 0);
const end = Number(process.argv[3] || 1e9);
const outFile = process.argv[4] || 'tests/fixtures/87-result.json';
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));

const bin = fs.readFileSync('tests/fixtures/263-oracle-seed42.bin');
const index = new Map();
let o = 12;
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
}
const nameOf = (s) => blockForState(s)?.name || String(s);
const SX = -2, SZ = 0;
const ring = (x, z) => Math.max(Math.abs(x - SX), Math.abs(z - SZ));
const list = [...index.keys()].map((k) => k.split(',').map(Number))
  .sort((a, b) => ring(a[0], a[1]) - ring(b[0], b[1]) || a[0] - b[0] || a[1] - b[1]);
const slice = list.slice(start, end);

const gen = await createOurGenerator(42, { spawnChunk: [SX, SZ], spawnTie: process.env.SPAWN_TIE || 'hybrid' });
const rows = [];
const totals = new Map();
let same = 0, mask = 0, total = 0;
for (const [cx, cz] of slice) {
  const oracle = index.get(cx + ',' + cz);
  const ours = gen.generateDecoratedChunk(cx, cz);
  let cs = 0, cm = 0;
  for (let sy = 0; sy < 24; sy++) {
    for (let i = 0; i < 4096; i++) {
      const a = oracle[sy][i];
      const b = ours.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)];
      total++;
      if (a === b) { cs++; same++; }
      else {
        const k = nameOf(a) + ' -> ' + nameOf(b);
        totals.set(k, (totals.get(k) || 0) + 1);
      }
      if ((a === 0) === (b === 0)) { cm++; mask++; }
    }
  }
  rows.push({ chunk: cx + ',' + cz, ring: ring(cx, cz), exact: +(cs / 98304).toFixed(5), mask: +(cm / 98304).toFixed(5), diffs: 98304 - cs });
  console.error('done', cx + ',' + cz, rows.length + '/' + slice.length);
}
const payload = { start, end, rows, total, same, mask, totals: [...totals].sort((a, b) => b[1] - a[1]) };
fs.writeFileSync(outFile, JSON.stringify(payload));
console.log(JSON.stringify({
  start, end, chunks: rows.length,
  avgExact: +(rows.reduce((s, r) => s + r.exact, 0) / rows.length).toFixed(5),
  avgMask: +(rows.reduce((s, r) => s + r.mask, 0) / rows.length).toFixed(5),
  diffCells: rows.reduce((s, r) => s + r.diffs, 0),
  worst: [...rows].sort((a, b) => a.exact - b.exact).slice(0, 6),
}));
