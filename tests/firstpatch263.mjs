// First-patch alignment: for each of the nine decorated chunk passes around one
// target, find the FIRST ground cell its floor lush feature actually places
// (observed through the real FeaturePlacer path via onPlace) and check whether
// the oracle has that block at that anchor. A pass whose first patch already
// misses cannot be explained by later state - it means the RNG stream or the
// seed path diverged before the first success.
//   node tests/firstpatch263.mjs <cx,cz>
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
  const no = nofeat.get(x + ',' + z);
  if (!no) return c;
  const blocks = new Uint16Array(16 * 384 * 16);
  for (let sy = 0; sy < 24; sy++) for (let i = 0; i < 4096; i++) {
    blocks[(i & 0xff) | (((i >> 4) & 0xf) << 4) | ((sy * 16 + (i >> 8)) << 8)] = no[sy][i];
  }
  return { ...c, blocks };
} : undefined;

// feature id -> ground block it places. Nested vegetation does not place either.
const FLOOR = {
  'minecraft:lush_caves_vegetation': 'moss_block',
  'minecraft:lush_caves_clay': 'clay',
};
const first = new Map(); // feature|decorChunk -> {block,x,y,z,prev}
const gen = await createOurGenerator(42, {
  spawnChunk: [-2, 0], spawnTie: process.env.SPAWN_TIE || 'hybrid', terrainProvider,
  onPlace: (id, x, y, z, state, prev, ch) => {
    const want = FLOOR[id];
    if (!want || nameOf(state) !== want) return;
    const k = id + ' @ ' + ch.join(',');
    if (first.has(k)) return;
    first.set(k, { block: want, x, y, z, prev: nameOf(prev) });
  },
});
gen.generateDecoratedChunk(cx, cz);

const cellInOracle = (x, y, z) => {
  const o = orc.get(Math.floor(x / 16) + ',' + Math.floor(z / 16));
  if (!o || y < -64 || y >= 320) return null;
  return nameOf(o[(y + 64) >> 4][(x & 15) | ((z & 15) << 4) | (((y + 64) & 15) << 8)]);
};
const cellInNoFeat = (x, y, z) => {
  const o = nofeat.get(Math.floor(x / 16) + ',' + Math.floor(z / 16));
  if (!o || y < -64 || y >= 320) return null;
  return nameOf(o[(y + 64) >> 4][(x & 15) | ((z & 15) << 4) | (((y + 64) & 15) << 8)]);
};

// A waterlogged clay pool replaces its anchor cell with water by design; the
// ground clay is then at anchor-1..anchor-4.
const clayOk = (x, y, z) => {
  const at = cellInOracle(x, y, z);
  if (at === 'clay') return { ok: true, at };
  if (at === 'water') {
    for (let d = 1; d <= 4; d++) if (cellInOracle(x, y - d, z) === 'clay') return { ok: true, at: 'water+clay-' + d };
  }
  return { ok: false, at };
};

// The biome feature order is ceiling_vegetation, clay, then vegetation (moss),
// so a moss pass overwrites clay pools. A clay first patch whose oracle cell is
// moss_block is therefore consistent. A moss first patch is only consistent
// where the oracle cell is moss_block. If our prior block at the anchor differs
// from the no-features terrain, an earlier feature changed the surface and the
// scan was legitimately looking at a different world (cascade, not desync).
console.log(`target ${cx},${cz} ${process.env.SPLICE === '1' ? '(oracle terrain)' : '(our terrain)'}`);
let placed = 0, match = 0, none = 0, outside = 0, overwritten = 0, cascade = 0, miss = 0;
for (const [id, want] of Object.entries(FLOOR)) {
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const ch = (cx + dx) + ',' + (cz + dz);
    const f = first.get(id + ' @ ' + ch);
    if (!f) { console.log(`  ${id.padEnd(31)} ${ch.padEnd(5)} no placement`); none++; continue; }
    placed++;
    const { ok, at } = id.endsWith('lush_caves_clay')
      ? clayOk(f.x, f.y, f.z)
      : { ok: cellInOracle(f.x, f.y, f.z) === want, at: cellInOracle(f.x, f.y, f.z) };
    // An anchor in a chunk outside the capture says nothing about alignment.
    const terrain = cellInNoFeat(f.x, f.y, f.z);
    let verdict;
    if (at === null) { outside++; verdict = 'OUTSIDE'; }
    else if (ok) { match++; verdict = 'MATCH  '; }
    else if (id.endsWith('lush_caves_clay') && at === 'moss_block') { overwritten++; verdict = 'OVERWRIT'; }
    // A moss scan that lands where the oracle holds clay or water was looking
    // at a different surface: those blocks are not moss_replaceable, so the
    // vanilla pass skipped a cell we accepted.
    else if (f.prev !== terrain || (id.endsWith('vegetation') && (at === 'clay' || at === 'water'))) { cascade++; verdict = 'CASCADE'; }
    else { miss++; verdict = 'MISS   '; }
    console.log(`  ${id.padEnd(31)} ${ch.padEnd(5)} first ${want} at ${f.x},${f.y},${f.z} (was ${String(f.prev).padEnd(12)}) oracle=${String(at).padEnd(12)} ${verdict} nofeatTerrain=${terrain}`);
  }
}
console.log(`first-patch anchors: ${match}/${placed - outside} captured match, ${overwritten} clay-overwritten-by-moss, ${cascade} prior-state cascade, ${miss} true misses (${outside} outside capture, ${none} passes placed no ground)`);
