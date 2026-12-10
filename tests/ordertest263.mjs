// How much of one chunk's residual depends on WHERE it sits in the 3x3
// decoration order? Decorates the target at each of the nine positions (the
// other eight keep a fixed row order) and reports total + clay/moss diffs.
//   SPLICE=1 node tests/ordertest263.mjs <cx,cz>
import fs from 'node:fs';
import { initBlocks263, blockForState } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';

initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const nameOf = (s) => blockForState(s)?.name || String(s);
function readOracle(file) {
  const bin = fs.readFileSync(file);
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
  return index;
}
const orc = readOracle('tests/fixtures/263-oracle-seed42.bin');
const nofeat = readOracle('tests/fixtures/263-oracle-nofeat.bin');
const [cx, cz] = (process.argv[2] || '0,2').split(',').map(Number);
const o = orc.get(cx + ',' + cz);
const base = await createOurGenerator(42);
const terrainProvider = process.env.SPLICE === '1' ? (x, z) => {
  const c = base.generateChunk(x, z);
  const no = nofeat.get(x + ',' + z);
  if (!no) return c;
  const blocks = new Uint16Array(16 * 384 * 16);
  for (let sy = 0; sy < 24; sy++) for (let i = 0; i < 4096; i++) {
    blocks[(i & 0xff) | (((i >> 4) & 0xf) << 4) | ((sy * 16 + (i >> 8)) << 8)] = no[sy][i];
  }
  return { ...c, blocks };
} : undefined;

const others = [];
for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
  if (!dx && !dz) continue;
  others.push([dx, dz]);
}
for (let pos = 0; pos <= 8; pos++) {
  const seq = [];
  let oi = 0;
  for (let i = 0; i < 9; i++) seq.push(i === pos ? [0, 0] : others[oi++]);
  globalThis.__MC263_DECO_SEQ = seq;
  const gen = await createOurGenerator(42, { spawnChunk: [-2, 0], spawnTie: process.env.SPAWN_TIE || 'hybrid', terrainProvider });
  const ours = gen.generateDecoratedChunk(cx, cz);
  let total = 0;
  const groups = new Map();
  for (let sy = 0; sy < 24; sy++) for (let i = 0; i < 4096; i++) {
    const a = o[sy][i];
    const b = ours.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)];
    if (a === b) continue;
    total++;
    const k = nameOf(a) + '=>' + nameOf(b);
    groups.set(k, (groups.get(k) || 0) + 1);
  }
  let clay = 0, moss = 0;
  for (const [k, v] of groups) {
    if (k.includes('clay')) clay += v;
    if (k.includes('moss')) moss += v;
  }
  console.log('target position', pos, 'order', seq.map((p) => p.join(',')).join(' '), '| total', total, 'clay', clay, 'moss', moss);
}
