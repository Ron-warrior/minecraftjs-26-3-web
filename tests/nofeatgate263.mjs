// Terrain gate against the no-features oracle world (seed 42, features
// disabled, same terrain). Usage: node tests/nofeatgate263.mjs [count]
import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';

initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const bin = fs.readFileSync('tests/fixtures/263-oracle-nofeat.bin');
const chunks = [];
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
  chunks.push({ x, z, secs });
}
chunks.sort((a, b) => (a.x ** 2 + a.z ** 2) - (b.x ** 2 + b.z ** 2));
const limit = Number(process.argv[2] || chunks.length);
const gen = await createOurGenerator(42);
const rows = [];
const totalGroups = new Map();
let sum = 0, cells = 0, bad = 0;
for (const c of chunks.slice(0, limit)) {
  const ours = gen.generateChunk(c.x, c.z);
  let diff = 0;
  const groups = new Map();
  for (let sy = 0; sy < 24; sy++) {
    for (let i = 0; i < 4096; i++) {
      const a = c.secs[sy][i];
      const b = ours.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)];
      cells++;
      if (a === b) continue;
      diff++; bad++;
      const k = (blockForState(a)?.name) + '=>' + (blockForState(b)?.name);
      groups.set(k, (groups.get(k) || 0) + 1);
      totalGroups.set(k, (totalGroups.get(k) || 0) + 1);
    }
  }
  sum += 1 - diff / 98304;
  rows.push({ chunk: c.x + ',' + c.z, diff, top: [...groups].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => k + ':' + v).join(', ') });
}
rows.sort((a, b) => b.diff - a.diff);
console.log('chunks', rows.length, 'cells', cells, 'diff', bad, 'avg exact', (1 - bad / cells).toFixed(5));
for (const r of rows.slice(0, 15)) console.log(r.chunk.padEnd(6), String(r.diff).padStart(5), '|', r.top);
console.log('global top', [...totalGroups].sort((a, b) => b[1] - a[1]).slice(0, 10));
