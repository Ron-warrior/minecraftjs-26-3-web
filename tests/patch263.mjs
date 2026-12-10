// Lush-cave clay/moss patch diagnostic.
//   node tests/patch263.mjs patch <cx,cz> ...    decorated diff + patch attribution
//   node tests/patch263.mjs nofeat <cx,cz> ...   terrain-only diff groups
// Compares our native generator against the seed-42 oracle captures.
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
const stateAtO = (secs, lx, y, lz) => secs[(y + 64) >> 4][lx | (lz << 4) | (((y + 64) & 15) << 8)];
const stateAtB = (blocks, lx, y, lz) => blocks[lx | (lz << 4) | ((y + 64) << 8)];

const mode = process.argv[2] || 'patch';
const chunks = process.argv.slice(3).map((s) => s.split(',').map(Number));

function topGroups(map, n = 14) {
  return [...map].sort((a, b) => b[1] - a[1]).slice(0, n);
}

if (mode === 'nofeat') {
  const gen = await createOurGenerator(42);
  for (const [cx, cz] of chunks) {
    const o = nofeat.get(cx + ',' + cz);
    if (!o) { console.log('no nofeat oracle', cx, cz); continue; }
    const ours = gen.generateChunk(cx, cz);
    const groups = new Map();
    let total = 0;
    for (let y = -64; y < 320; y++) for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
      const a = stateAtO(o, lx, y, lz), b = stateAtB(ours.blocks, lx, y, lz);
      if (a === b) continue;
      total++;
      const k = nameOf(a) + '=>' + nameOf(b);
      groups.set(k, (groups.get(k) || 0) + 1);
    }
    console.log('NOFEAT', cx, cz, 'diff', total);
    for (const [k, v] of topGroups(groups)) console.log('  ', String(v).padStart(4), k);
  }
  process.exit(0);
}

// ---- patch mode ----
const nofeatBins = mode === 'patch' ? readOracle('tests/fixtures/263-oracle-nofeat.bin') : null;
const baseGen = process.env.SPLICE === '1'
  ? await createOurGenerator(42, { spawnChunk: [-2, 0], spawnTie: process.env.SPAWN_TIE || 'hybrid' })
  : null;
const terrainProvider = baseGen ? (x, z) => {
  const c = baseGen.generateChunk(x, z);
  const no = nofeatBins.get(x + ',' + z);
  if (!no) return c;
  const blocks = new Uint16Array(16 * 384 * 16);
  for (let sy = 0; sy < 24; sy++) for (let i = 0; i < 4096; i++) {
    blocks[(i & 0xff) | (((i >> 4) & 0xf) << 4) | ((sy * 16 + (i >> 8)) << 8)] = no[sy][i];
  }
  return { ...c, blocks };
} : undefined;

function components(blocks, secs, name) {
  // 6-connected components of one block name inside a chunk.
  const cells = new Map();
  const key = (x, y, z) => x + ',' + y + ',' + z;
  for (let y = -64; y < 320; y++) for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
    if (nameOf(secs ? stateAtO(secs, lx, y, lz) : stateAtB(blocks, lx, y, lz)) === name) cells.set(key(lx, y, lz), [lx, y, lz]);
  }
  const seen = new Set();
  const out = [];
  for (const [k, p] of cells) {
    if (seen.has(k)) continue;
    const comp = [], queue = [p];
    seen.add(k);
    while (queue.length) {
      const [x, y, z] = queue.pop();
      comp.push([x, y, z]);
      for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
        const nk = (x+dx) + ',' + (y+dy) + ',' + (z+dz);
        if (!cells.has(nk) || seen.has(nk)) continue;
        seen.add(nk); queue.push(cells.get(nk));
      }
    }
    out.push(comp);
  }
  out.sort((a, b) => b.length - a.length);
  return out;
}
function bbox(comp) {
  let x0 = 99, x1 = -99, y0 = 999, y1 = -999, z0 = 99, z1 = -99, sy = 0;
  for (const [x, y, z] of comp) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); z0 = Math.min(z0, z); z1 = Math.max(z1, z); sy += y; }
  return `x${x0}-${x1} y${y0}-${y1} z${z0}-${z1} ymid=${(sy / comp.length).toFixed(1)}`;
}

for (const [cx, cz] of chunks) {
  const o = orc.get(cx + ',' + cz);
  if (!o) { console.log('no oracle', cx, cz); continue; }
  const places = new Map();
  let ourChunk = null;
  const gen = await createOurGenerator(42, {
    spawnChunk: [-2, 0], spawnTie: process.env.SPAWN_TIE || 'hybrid', terrainProvider,
    onPlace: (id, x, y, z, state, prev, ch) => {
      const lx = x - cx * 16, lz = z - cz * 16;
      if (lx < 0 || lx > 15 || lz < 0 || lz > 15) return;
      const n = nameOf(state);
      if (n !== 'clay' && n !== 'moss_block' && n !== 'moss_carpet') return;
      const k = id + ' @ ' + ch.join(',');
      let g = places.get(k);
      if (!g) places.set(k, (g = { n, id, ch, cells: [] }));
      g.cells.push([lx, y, lz]);
    },
  });
  ourChunk = gen.generateDecoratedChunk(cx, cz);

  const groups = new Map();
  let total = 0;
  for (let y = -64; y < 320; y++) for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
    const a = stateAtO(o, lx, y, lz), b = stateAtB(ourChunk.blocks, lx, y, lz);
    if (a === b) continue;
    total++;
    const k = nameOf(a) + '=>' + nameOf(b);
    groups.set(k, (groups.get(k) || 0) + 1);
  }
  console.log(`\n=== DECORATED ${cx},${cz} diff ${total}`);
  for (const [k, v] of topGroups(groups, 8)) console.log('  ', String(v).padStart(4), k);

  console.log('--- clay/moss components (oracle | ours)');
  for (const name of ['clay', 'moss_block']) {
    const oc = components(null, o, name);
    const uc = components(ourChunk.blocks, null, name);
    console.log(name, 'oracle', oc.length, 'ours', uc.length);
    for (let i = 0; i < Math.max(oc.length, uc.length); i++) {
      const a = oc[i], b = uc[i];
      console.log('  #' + i, a ? `O ${a.length} ${bbox(a)}` : 'O -', '|', b ? `U ${b.length} ${bbox(b)}` : 'U -');
    }
  }

  console.log('--- our clay/moss placements into this chunk, by feature instance');
  for (const [k, g] of [...places].sort((a, b) => b[1].cells.length - a[1].cells.length)) {
    const comp = g.cells;
    const ys = comp.map((p) => p[1]);
    const hit = comp.filter(([lx, y, lz]) => nameOf(stateAtO(o, lx, y, lz)) === g.n).length;
    const wrong = new Map();
    for (const [lx, y, lz] of comp) {
      const an = nameOf(stateAtO(o, lx, y, lz));
      if (an !== g.n) wrong.set(an, (wrong.get(an) || 0) + 1);
    }
    const x0 = Math.min(...comp.map((p) => p[0])), x1 = Math.max(...comp.map((p) => p[0]));
    const z0 = Math.min(...comp.map((p) => p[2])), z1 = Math.max(...comp.map((p) => p[2]));
    console.log(`  ${String(comp.length).padStart(4)} x ${g.n.padEnd(11)} ${k.padEnd(46)} x${x0}-${x1} y${Math.min(...ys)}-${Math.max(...ys)} z${z0}-${z1}  oracleSame=${hit}  oracleOther=${JSON.stringify(topGroups(wrong, 4))}`);
  }
}
