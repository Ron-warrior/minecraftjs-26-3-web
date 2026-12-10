// Mineshaft feature-seed index sweep: the vanilla structure registry order for
// GenerationStep.underground_structures is not the order the mineshaft port
// assumed. Generate seed-42 chunk (0,0) with each candidate index and report
// exactness plus the diff signature for mineshaft blocks.
// Usage: node tests/structindex263.mjs [0,1,2,3,4]
import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';

const indices = (process.argv[2] || '0,1,2,3,4').split(',').map(Number);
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
const MS = /^(oak_planks|oak_fence|rail|chain|cobweb|cave_air|spawner|oak_log|dark_oak_planks|dark_oak_fence|dark_oak_log)$/;

for (const mi of indices) {
  globalThis.__MC263_MINESHAFT_INDEX = mi;
  const { createOurGenerator } = await import('./ourchunk263.mjs');
  const gen = await createOurGenerator(42);
  const ours = gen.generateDecoratedChunk(0, 0);
  const oracle = index.get('0,0');
  let same = 0, total = 0, msDiff = 0;
  const diffs = new Map();
  for (let sy = 0; sy < 24; sy++) {
    for (let i = 0; i < 4096; i++) {
      const a = oracle[sy][i];
      const b = ours.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)];
      total++;
      if (a === b) { same++; continue; }
      const an = nameOf(a), bn = nameOf(b);
      diffs.set(an + ' -> ' + bn, (diffs.get(an + ' -> ' + bn) || 0) + 1);
      if (MS.test(an) || MS.test(bn)) msDiff++;
    }
  }
  console.log('index', mi, 'exact', (same / total).toFixed(5), 'diffs', total - same, 'mineshaft-ish', msDiff);
  console.log('  ', [...diffs].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => k + ':' + v).join(', '));
}
