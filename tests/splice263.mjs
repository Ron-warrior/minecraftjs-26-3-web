// Oracle-terrain splice: decorate our chunk but with the captured no-features
// terrain as the starting world, to separate terrain errors from feature code.
//   node tests/splice263.mjs <cx,cz> ...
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
const chunks = process.argv.slice(2).map((s) => s.split(',').map(Number));

// Terrain provider: our biomes + no-features oracle blocks when captured.
const base = await createOurGenerator(42);
const terrainProvider = (x, z) => {
  const c = base.generateChunk(x, z);
  const o = nofeat.get(x + ',' + z);
  if (!o) return c;
  const blocks = new Uint16Array(16 * 384 * 16);
  for (let sy = 0; sy < 24; sy++) {
    for (let i = 0; i < 4096; i++) {
      const y = sy * 16 + (i >> 8);
      blocks[(i & 0xff) | ((i >> 4 & 0xf) << 4) | (y << 8)] = o[sy][i];
    }
  }
  return { ...c, blocks };
};

for (const [cx, cz] of chunks) {
  const o = orc.get(cx + ',' + cz);
  if (!o) { console.log('no oracle', cx, cz); continue; }
  const gen = await createOurGenerator(42, { spawnChunk: [-2, 0], spawnTie: process.env.SPAWN_TIE || 'hybrid', terrainProvider });
  const ours = gen.generateDecoratedChunk(cx, cz);
  let total = 0;
  const groups = new Map();
  for (let sy = 0; sy < 24; sy++) {
    for (let i = 0; i < 4096; i++) {
      const a = o[sy][i];
      const b = ours.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)];
      if (a === b) continue;
      total++;
      const k = nameOf(a) + '=>' + nameOf(b);
      groups.set(k, (groups.get(k) || 0) + 1);
    }
  }
  console.log('SPLICE', cx, cz, 'diff', total, 'missingNofeat=' + !nofeat.has(cx + ',' + cz));
  for (const [k, v] of [...groups].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log('  ', String(v).padStart(4), k);
}
