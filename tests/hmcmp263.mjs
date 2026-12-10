if (process.env.DECO_ORDER) globalThis.__MC263_DECO_ORDER = process.env.DECO_ORDER;
import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';

const [cx, cz] = (process.argv[2] || '0,-1').split(',').map(Number);
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const bin = fs.readFileSync('tests/fixtures/263-oracle-seed42.bin');
let o = 12;
const chunkCount = bin.readUInt32LE(8);
let oracle = null;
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
  if (x === cx && z === cz) oracle = secs;
}
if (!oracle) { console.error('chunk not in oracle'); process.exit(1); }
const gen = await createOurGenerator(42);
const ours = gen.generateDecoratedChunk(cx, cz);
const name = (s) => blockForState(s)?.name || String(s);
const os = (x, y, z) => oracle[(y + 64) >> 4][(x & 15) | ((z & 15) << 4) | ((((y + 64) & 15)) << 8)];
const topOracle = (x, z) => { for (let y = 319; y >= -64; y--) if (os(x, y, z) !== 0) return [y, os(x, y, z)]; return [-64, 0]; };
const topOurs = (x, z) => { for (let y = 319; y >= -64; y--) { const s = ours.blocks[(x & 15) | ((z & 15) << 4) | ((y - ours.minY) << 8)]; if (s !== 0) return [y, s]; } return [-64, 0]; };
let diffs = 0;
const listed = [];
const filter = process.env.COLS ? new Set(process.env.COLS.split(' ').map((p) => { const [x, z] = p.split(',').map(Number); return (x & 15) + ',' + (z & 15); })) : null;
for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
  if (filter && !filter.has(x + ',' + z)) continue;
  const a = topOracle(cx * 16 + x, cz * 16 + z), b = topOurs(cx * 16 + x, cz * 16 + z);
  if (a[0] !== b[0] || a[1] !== b[1]) {
    diffs++;
    listed.push(`${cx * 16 + x},${cz * 16 + z} oracle ${a[0]} ${name(a[1])} ours ${b[0]} ${name(b[1])}`);
  }
}
console.log('column diffs', diffs);
console.log(listed.slice(0, 40).join('\n'));
