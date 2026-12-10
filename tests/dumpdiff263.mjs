// Dump the exact state differences for one chunk. Usage:
//   node tests/dumpdiff263.mjs <spec> <cx,cz> [maxPerGroup]
// spec is the ordergate spec (row for the legacy row-major order).
import fs from 'node:fs';
import { initBlocks263, blockForState, valueOfState263 } from '../app/js/world/blocks263.js';
import { createOurGenerator } from './ourchunk263.mjs';

const spec = process.argv[2] || 'chess:bfs:NSWE';
const [cx, cz] = (process.argv[3] || '0,2').split(',').map(Number);
const maxPerGroup = Number(process.argv[4] || 4);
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
if (!oracle) throw new Error('no such oracle chunk');

const SX = Number(process.env.RING_CX ?? -2), SZ = Number(process.env.RING_CZ ?? 0);
const dirs = { N: [0, -1], S: [0, 1], W: [-1, 0], E: [1, 0] };
function bfsIndex(dirOrder) {
  const map = new Map(); const queue = [[SX, SZ]]; map.set(SX + ',' + SZ, 0); let next = 1;
  for (let qi = 0; qi < queue.length; qi++) {
    const [x, z] = queue[qi];
    for (const d of dirOrder) {
      const [dx, dz] = dirs[d]; const nx = x + dx, nz = z + dz;
      if (Math.max(Math.abs(nx - SX), Math.abs(nz - SZ)) > 8) continue;
      const k = nx + ',' + nz; if (map.has(k)) continue;
      map.set(k, next++); queue.push([nx, nz]);
    }
  }
  return (x, z) => map.get(x + ',' + z) ?? 1e9;
}
let ring = (x, z) => Math.max(Math.abs(x - SX), Math.abs(z - SZ));
let spec2 = spec, tie;
if (spec2.startsWith('man:')) { ring = (x, z) => Math.abs(x - SX) + Math.abs(z - SZ); spec2 = spec2.slice(4); }
else if (spec2.startsWith('chess:')) spec2 = spec2.slice(6);
if (spec2.startsWith('bfs:')) tie = bfsIndex(spec2.slice(4));
else if (spec2 === 'x') tie = (x, z) => x * 1000 + z;
else if (spec2 === 'z') tie = (x, z) => z * 1000 + x;
else tie = (x, z) => 0;

const seq = [];
for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) seq.push([cx + dx, cz + dz]);
seq.sort((a, b) => ring(a[0], a[1]) - ring(b[0], b[1]) || tie(a[0], a[1]) - tie(b[0], b[1]));
globalThis.__MC263_DECO_SEQ = seq.map(([x, z]) => [x - cx, z - cz]);

const gen = await createOurGenerator(42);
const ours = gen.generateDecoratedChunk(cx, cz);
const stateStr = (s) => {
  const b = blockForState(s);
  if (!b) return String(s);
  const schema = b.states || [];
  const extra = schema.length
    ? ' ' + schema.map((p) => p.name + '=' + valueOfState263(s, p.name)).join(',')
    : '';
  return b.name + extra;
};
const groups = new Map();
let total = 0;
for (let sy = 0; sy < 24; sy++) {
  for (let i = 0; i < 4096; i++) {
    const a = oracle[sy][i];
    const b = ours.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)];
    if (a === b) continue;
    total++;
    const x = cx * 16 + (i & 15), z = cz * 16 + ((i >> 4) & 15), y = sy * 16 + (i >> 8) - 64;
    const k = stateStr(a) + '  =>  ' + stateStr(b);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push([x, y, z]);
  }
}
console.log('chunk', cx, cz, 'spec', spec, 'diff cells', total, 'groups', groups.size);
for (const [k, list] of [...groups].sort((a, b) => b[1].length - a[1].length).slice(0, 24)) {
  console.log('\n' + list.length + 'x  ' + k);
  console.log('   ' + list.slice(0, maxPerGroup).map((p) => p.join(',')).join('  '));
}
