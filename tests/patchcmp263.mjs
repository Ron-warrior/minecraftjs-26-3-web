// Compare clay/moss patch ANCHORS (top cell per column) between the oracle and
// our decorated chunk. Distinguishes shifted patches from absent/extra ones.
//   SPLICE=1 node tests/patchcmp263.mjs <cx,cz>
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
const base = await createOurGenerator(42);
const terrainProvider = process.env.SPLICE === '1' ? (x, z) => {
  const c = base.generateChunk(x, z);
  const o = nofeat.get(x + ',' + z);
  if (!o) return c;
  const blocks = new Uint16Array(16 * 384 * 16);
  for (let sy = 0; sy < 24; sy++) for (let i = 0; i < 4096; i++) {
    blocks[(i & 0xff) | (((i >> 4) & 0xf) << 4) | ((sy * 16 + (i >> 8)) << 8)] = o[sy][i];
  }
  return { ...c, blocks };
} : undefined;
const gen = await createOurGenerator(42, { spawnChunk: [-2, 0], spawnTie: process.env.SPAWN_TIE || 'hybrid', terrainProvider });
const ours = gen.generateDecoratedChunk(cx, cz);
const o = orc.get(cx + ',' + cz);

function anchors(stateAt, name) {
  const m = new Map();
  let cells = 0;
  for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
    let top = null;
    for (let y = 319; y >= -64; y--) {
      const n = nameOf(stateAt(lx, y, lz));
      if (n === name) { cells++; if (top == null) top = y; }
    }
    if (top != null) m.set(lx + ',' + lz, top);
  }
  return { m, cells };
}
const atO = (lx, y, lz) => o[(y + 64) >> 4][lx | (lz << 4) | (((y + 64) & 15) << 8)];
const atU = (lx, y, lz) => ours.blocks[lx | (lz << 4) | ((y + 64) << 8)];
for (const name of ['clay', 'moss_block']) {
  const A = anchors(atO, name), B = anchors(atU, name);
  const deltas = new Map();
  let both = 0, sameY = 0, onlyO = 0, onlyU = 0, oCellsOnly = 0, uCellsOnly = 0;
  const extra = [], missing = [];
  for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
    const k = lx + ',' + lz;
    const a = A.m.get(k), b = B.m.get(k);
    if (a != null && b != null) { both++; if (a === b) sameY++; else deltas.set(b - a, (deltas.get(b - a) || 0) + 1); }
    else if (a != null) { onlyO++; oCellsOnly++; if (missing.length < 12) missing.push(k + '@' + a); }
    else if (b != null) { onlyU++; uCellsOnly++; if (extra.length < 12) extra.push(k + '@' + b); }
  }
  console.log(`\n${name}: oracle columns ${A.m.size} (${A.cells} cells), ours ${B.m.size} (${B.cells} cells)`);
  console.log(`  both ${both} (same y ${sameY}, shifted ${both - sameY}), oracle-only ${onlyO}, ours-only ${onlyU}`);
  console.log('  shift histogram (ours-oracle):', [...deltas].sort((x, y) => y[1] - x[1]).slice(0, 12));
  console.log('  oracle-only cols:', missing.join(' '));
  console.log('  ours-only cols:', extra.join(' '));
}
