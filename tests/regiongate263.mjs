// Region gate: populate a shared world in one order and compare the seed-42
// oracle chunks. Usage: node tests/regiongate263.mjs [order] [x0,z0,x1,z1]
import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';

const order = process.argv[2] || 'x';
const [x0, z0, x1, z1] = (process.argv[3] || '-2,-2,1,1').split(',').map(Number);
const trackDeco = process.env.TRACK_DECO === '1';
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
const spawn = (process.env.SPAWN || '-2,0').split(',').map(Number);
const gen = await createOurGenerator(42, { spawnChunk: spawn, spawnTie: process.env.SPAWN_TIE || 'hybrid' });
const t0 = Date.now();
const region = gen.generateRegionDecorated(x0, z0, x1, z1, { order, spawnChunk: spawn });
const genMs = Date.now() - t0;
const rows = [];
const totals = new Map();
for (let cz = z0; cz <= z1; cz++) {
  for (let cx = x0; cx <= x1; cx++) {
    const oracle = index.get(cx + ',' + cz);
    if (!oracle) continue;
    const ours = region.get(cx, cz);
    let same = 0, mask = 0, total = 0;
    const diffs = new Map();
    for (let sy = 0; sy < 24; sy++) {
      for (let i = 0; i < 4096; i++) {
        const a = oracle[sy][i];
        const b = ours.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)];
        if (a === b) same++;
        else {
          const k = nameOf(a) + ' -> ' + nameOf(b);
          diffs.set(k, (diffs.get(k) || 0) + 1);
          totals.set(k, (totals.get(k) || 0) + 1);
        }
        if ((a === 0) === (b === 0)) mask++;
        total++;
      }
    }
    rows.push({ chunk: cx + ',' + cz, exact: +(same / total).toFixed(4), mask: +(mask / total).toFixed(4) });
  }
}
rows.sort((a, b) => (a.chunk.split(',').map(Number)[0] ** 2 + a.chunk.split(',').map(Number)[1] ** 2) - (b.chunk.split(',').map(Number)[0] ** 2 + b.chunk.split(',').map(Number)[1] ** 2));
console.log('order', order, 'chunks', rows.length, 'gen', genMs, 'ms');
console.log(rows.map((r) => `${r.chunk} ${r.exact}/${r.mask}`).join('\n'));
console.log('avg exact', (rows.reduce((s, r) => s + r.exact, 0) / rows.length).toFixed(5));
console.log('avg mask ', (rows.reduce((s, r) => s + r.mask, 0) / rows.length).toFixed(5));
console.log('total diff cells', [...totals.values()].reduce((a, b) => a + b, 0));
console.log([...totals].sort((a, b) => b[1] - a[1]).slice(0, 12));
