if (process.env.DECO_ORDER) globalThis.__MC263_DECO_ORDER = process.env.DECO_ORDER;
// Multi-chunk gate: compare several seed-42 oracle chunks against the native
// decorated generator. Usage: node tests/test-multichunk263.mjs [count]
import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';

const LIMIT = Number(process.argv[2] || 6);
if (process.env.MC263_TRACE) globalThis.__MC263_TRACE = process.env.MC263_TRACE;
if (process.env.TREE_DEBUG) globalThis.__TREE_DEBUG = 1;
if (process.env.NO_TREE) globalThis.__NO_TREE = 1;
if (process.env.TREE_DEBUG2) globalThis.__TREE_DEBUG2 = 1;
if (process.env.TREE_DEBUG) globalThis.__TREE_DEBUG = 1;
if (process.env.NO_TREE) globalThis.__NO_TREE = 1;
if (process.env.TREE_DEBUG2) globalThis.__TREE_DEBUG2 = 1;
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));

const bin = fs.readFileSync('tests/fixtures/263-oracle-seed42.bin');
const index = new Map();
let o = 12;
const chunkCount = bin.readUInt32LE(8);
for (let ci = 0; ci < chunkCount; ci++) {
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
// Prefer chunks near spawn, sorted by distance.
const order = [...index.keys()].map((k) => k.split(',').map(Number))
  .sort((a, b) => (a[0] * a[0] + a[1] * a[1]) - (b[0] * b[0] + b[1] * b[1]))
  .slice(0, LIMIT);

const nameOf = (s) => blockForState(s)?.name || String(s);
const spawn = process.env.SPAWN === 'none' ? null : (process.env.SPAWN || '-2,0').split(',').map(Number);
const gen = await createOurGenerator(42, spawn ? { spawnChunk: spawn, spawnTie: process.env.SPAWN_TIE || 'hybrid' } : {});
const rows = [];
const globalDiffs = new Map();
for (const [cx, cz] of order) {
  const oracle = index.get(cx + ',' + cz);
  const ours = gen.generateDecoratedChunk(cx, cz);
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
        globalDiffs.set(k, (globalDiffs.get(k) || 0) + 1);
      }
      if ((a === 0) === (b === 0)) mask++;
      total++;
    }
  }
  if (process.env.DUMP) {
    const [dx, dz] = (process.env.DUMP_CHUNK || '0,0').split(',').map(Number);
    if (dx === cx && dz === cz) {
      for (let sy = 0; sy < 24; sy++) for (let i = 0; i < 4096; i++) {
        const a = oracle[sy][i];
        const b = ours.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)];
        if (a === b) continue;
        const an = nameOf(a), bn = nameOf(b);
        if (an !== process.env.DUMP && bn !== process.env.DUMP) continue;
        const x = i & 15, z = (i >> 4) & 15, y = sy * 16 + (i >> 8) - 64;
        console.log('DIFF', cx * 16 + x, y, cz * 16 + z, an, '->', bn);
      }
    }
  }
  rows.push({
    chunk: cx + ',' + cz,
    exact: +(same / total).toFixed(4),
    mask: +(mask / total).toFixed(4),
    top: [...diffs].sort((a, b) => b[1] - a[1]).slice(0, 4),
  });
}
console.log(JSON.stringify(rows, null, 1));
const totalDiffs = [...globalDiffs.values()].reduce((a, b) => a + b, 0);
console.log('total diff cells', totalDiffs);
console.log([...globalDiffs].sort((a, b) => b[1] - a[1]).slice(0, 25));
