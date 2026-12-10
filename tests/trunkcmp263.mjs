if (process.env.DECO_ORDER) globalThis.__MC263_DECO_ORDER = process.env.DECO_ORDER;
if (process.env.DECO_SEQ) globalThis.__MC263_DECO_SEQ = process.env.DECO_SEQ.split(';').map((p) => p.split(',').map(Number));
import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';

const [cx, cz] = (process.argv[2] || '0,-1').split(',').map(Number);
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const bin = fs.readFileSync('tests/fixtures/263-oracle-seed42.bin');
let o = 12;
let oracle = null;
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
  if (x === cx && z === cz) oracle = secs;
}
const gen = await createOurGenerator(42);
const ours = gen.generateDecoratedChunk(cx, cz);
const name = (s) => blockForState(s)?.name || '';
const os = (x, y, z) => oracle[(y + 64) >> 4][(x & 15) | ((z & 15) << 4) | (((y + 64) & 15) << 8)];
const ns = (x, y, z) => ours.blocks[(x & 15) | ((z & 15) << 4) | ((y - ours.minY) << 8)];
function bases(get) {
  const out = [];
  for (let z = cz * 16; z < cz * 16 + 16; z++) for (let x = cx * 16; x < cx * 16 + 16; x++) {
    for (let y = 60; y < 90; y++) {
      if (name(get(x, y, z)) !== 'dark_oak_log') continue;
      if (name(get(x, y - 1, z)) === 'dark_oak_log') continue;
      out.push(`${x},${y},${z}`);
    }
  }
  return out.sort();
}
const a = bases(os), b = bases(ns);
const sa = new Set(a), sb = new Set(b);
const matched = a.filter((v) => sb.has(v)).length;
const extra = b.filter((v) => !sa.has(v)).length;
console.log('oracle bases', a.length, a.join(' '));
console.log('ours bases  ', b.length, b.join(' '));
console.log('matched', matched, 'missing', a.length - matched, 'extra', extra);
console.log('extra list', b.filter((v) => !sa.has(v)).join(' '));
console.log('missing list', a.filter((v) => !sb.has(v)).join(' '));
