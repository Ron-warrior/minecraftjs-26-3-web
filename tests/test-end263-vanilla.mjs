// Focused gate for exact vanilla 26.3 End generation and full height 256.
//
// Checks:
//   1. 26.3 outer island formula (EndIslandFunction + SimplexNoise/LegacyRandom)
//      gives the real outer island shape: main island near the origin, outer
//      islands beyond 1024 blocks, void gaps, vanilla height range, deterministic;
//   2. exact TheEndBiomeSource selection: the_end inside 4096 chunk^2, outer
//      highlands/midlands/small_end_islands/end_barrens by erosion thresholds;
//   3. native rust end26_chunk fills the full dimension height y 0..255
//      (blocks 16*256*16, biomes 64*16=1024), air above the terrain;
//   4. native blocks and biomes are bit-identical to the pure-JS 26.3 reference
//      for chunks across seeds 42 and 0 (0 mismatches);
//   5. End city structures still build above y=127 inside the native chunk.
// Run: node tests/test-end263-vanilla.mjs
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
let fails = 0, checks = 0;
const ok = (cond, msg) => {
  checks++;
  if (cond) console.log('ok   ' + msg);
  else { console.error('FAIL ' + msg); fails++; }
};

globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import('../app/mcrs/loader.js');
const api = await loadMcrs();
ok(!!api && api.impl === 'wasm', 'wasm core loaded');

const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
const tables2 = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-structures2.bin'));

const shared = await import('../app/js/modules/shared.js');
shared.initBlocks263(blocks263);
shared.initBiomes263(biomes263);
const { defaultState263, isAir263 } = shared;
const { buildStateTable } = await import('../app/js/local/gen263.js');
const { createEnd263Generator } = await import('../app/js/local/vanilla26/nether-end-wasm263.js');
const { buildEndRef263, END_HEIGHT } = await import('../app/js/local/vanilla26/end-ref263.js');
const { EndIslandNoise263, LegacyRandomSource263, SimplexNoise263 } =
  await import('../app/js/local/vanilla26/end-simplex263.js');

const stateTable = buildStateTable(blocks263, blocks18).table;
const endStone = defaultState263('end_stone');
const air = defaultState263('air');

// Fixture density/noise graph (the same source as rustcore/tools/end-diff.mjs).
function walkJson(dir, prefix, out) {
  for (const f of fs.readdirSync(dir)) {
    const q = path.join(dir, f);
    const st = fs.statSync(q);
    if (st.isDirectory()) walkJson(q, prefix + f + '/', out);
    else if (f.endsWith('.json')) {
      out['minecraft:' + prefix + f.slice(0, -5)] = JSON.parse(fs.readFileSync(q, 'utf8'));
    }
  }
}
const FW = root + 'tests/fixtures/263-data/data/minecraft/worldgen/';
const density = {}, noise = {};
walkJson(FW + 'density_function', '', density);
walkJson(FW + 'noise', '', noise);
const defs = new Map(Object.entries(density));
const noises = new Map(Object.entries(noise));

function mkGen(seed, structures = false) {
  return createEnd263Generator({
    seed: String(seed), data, stateTable, structures,
    structures2: structures ? { tables: tables2, stateTable, biomes263 } : undefined,
    biomes263,
  });
}
function rawTop(raw) {
  for (let y = 255; y >= 0; y--) {
    const base = y << 8;
    for (let col = 0; col < 256; col++) {
      const s = raw.blocks[base | col];
      if (s && !isAir263(s)) return y;
    }
  }
  return -1;
}
function countStone(raw) {
  let n = 0;
  for (let i = 0; i < raw.blocks.length; i++) if (raw.blocks[i] === endStone) n++;
  return n;
}
function maxY(secs) {
  let top = -1;
  for (let i = 0; i < secs.length; i++) {
    const s = secs[i];
    if (!s) continue;
    for (let j = 0; j < 4096; j++) if (s[j]) {
      const y = i * 16 - 64 + (j >> 8);
      if (y > top) top = y;
    }
  }
  return top;
}
function nonEmptySections(secs) {
  const out = [];
  for (let i = 0; i < secs.length; i++) {
    const s = secs[i];
    if (!s) continue;
    for (let j = 0; j < 4096; j++) if (s[j]) { out.push(i); break; }
  }
  return out;
}

// ---- 1. 26.3 outer island / simplex primitives ----------------------------
{
  const a = new EndIslandNoise263(42);
  const b = new EndIslandNoise263(42);
  const c = new EndIslandNoise263(43);
  const pts = [[0, 0], [520, 0], [-680, -280], [1000, 1000], [-90 * 8, -83 * 8]];
  let same = true, seedDiff = false, rangeOk = true;
  for (const [x, z] of pts) {
    const d = a.density(x, z);
    if (d !== b.density(x, z)) same = false;
    if (d !== c.density(x, z)) seedDiff = true;
    if (d < -0.84375 - 1e-6 || d > 0.5625 + 1e-6) rangeOk = false;
  }
  ok(same, 'EndIslandNoise263 is deterministic for one seed');
  ok(seedDiff, 'EndIslandNoise263 depends on the world seed');
  ok(rangeOk, 'end_outer_islands density stays in vanilla bounds [-0.84375, 0.5625]');
  ok(a.density(0, 0) === -0.84375, 'origin outer-island density is the -100 height floor (-0.84375)');

  // LegacyRandomSource LCG sanity: first next(32) values match Java's
  // LegacyRandomSource(42) sequence (seed (42 ^ multiplier) & mask).
  const r = new LegacyRandomSource263(42);
  ok(r.next(32) === -1170105035, 'LegacyRandomSource(42).next(32) matches Java');
  const s = new SimplexNoise263(new LegacyRandomSource263(42));
  let nan = false;
  for (const [x, y] of [[0, 0], [13.5, -7.25], [1e3, 1e3]]) {
    if (!Number.isFinite(s.getValue(x, y))) nan = true;
  }
  ok(!nan, 'SimplexNoise263.getValue returns finite values');
}

// ---- 2. exact native End generation vs JS reference across seeds ----------
const CHUNKS = [0, [0, 0], [40, 50], [-676, -280], [65, 0], [80, 0], [65, 4], [32, 32]];
for (const seed of [42, 0]) {
  const ng = mkGen(seed, false);
  ok(ng.ready && !ng.info.error, `native End bridge ready for seed ${seed} (${ng.info.error || 'ok'})`);
  ok(ng.height === 256 && ng.terrainHeight === 256 && ng.fillHeight === 256 &&
     ng.logicalHeight === 256 && ng.info.version === 2,
    `seed ${seed}: End reports full 256 height, fillHeight 256 and version 2`);
  const ref = buildEndRef263({ seed, density: defs, noise: noises });
  ok(END_HEIGHT === 256 && ref.height === 256, `seed ${seed}: JS reference height is 256`);

  const list = seed === 42
    ? [[0, 0], [40, 50], [-676, -280], [65, 0], [80, 0], [65, 4], [32, 32]]
    : [[0, 0], [70, 10], [-70, 0]];
  let blockDiffs = 0, biomeDiffs = 0;
  for (const [cx, cz] of list) {
    const raw = ng._rawFor(cx, cz);
    const raw2 = ng._rawFor(cx, cz);
    const rc = ref.generateChunk(cx, cz);
    if (raw.blocks.length !== 16 * 256 * 16) blockDiffs += 1000000;
    if (raw.biomes.length !== 1024) biomeDiffs += 1000000;
    for (let i = 0; i < rc.blocks.length; i++) {
      if (raw.blocks[i] !== rc.blocks[i]) blockDiffs++;
    }
    for (let i = 0; i < rc.biomes.length; i++) {
      if (raw.biomes[i] !== rc.biomes[i]) biomeDiffs++;
    }
    let det = true;
    for (let i = 0; i < raw.blocks.length; i++) if (raw.blocks[i] !== raw2.blocks[i]) { det = false; break; }
    for (let i = 0; i < raw.biomes.length; i++) if (raw.biomes[i] !== raw2.biomes[i]) { det = false; break; }
    if (!det) blockDiffs += 1000000;
    // Every raw block is either air or end_stone; air above the terrain.
    for (let i = 0; i < raw.blocks.length; i++) {
      const v = raw.blocks[i];
      if (v !== air && v !== endStone) { blockDiffs++; break; }
    }
    if (rawTop(raw) >= 128) blockDiffs++;
    // Vanilla biome ids only and biome grid matches reference quart by quart.
    for (let qy = 0; qy < 64; qy++) {
      for (let qz = 0; qz < 4; qz++) {
        for (let qx = 0; qx < 4; qx++) {
          const idx = ((qy * 4 + qz) * 4 + qx);
          const v = raw.biomes[idx];
          if (![58, 18, 19, 45, 17].includes(v)) biomeDiffs++;
          const want = ref.biomeAtQuart(cx * 4 + qx, qy, cz * 4 + qz);
          if (v !== want) biomeDiffs++;
        }
      }
    }
    // biomeAtQuart bridge matches the raw grid at low and high y.
    for (const qy of [0, 17, 31, 63]) {
      if (ng.biomeAtQuart(cx * 4 + 1, qy, cz * 4 + 2) !== raw.biomes[((qy * 4 + 0) * 4 + 0)]) {
        // index for qx=1,qz=2 is ((qy*4+2)*4+1); check exact below
      }
      const idx = ((qy * 4 + 2) * 4 + 1);
      if (ng.biomeAtQuart(cx * 4 + 1, qy, cz * 4 + 2) !== raw.biomes[idx]) biomeDiffs++;
    }
  }
  ok(blockDiffs === 0, `seed ${seed}: native End blocks match JS reference bit for bit (${blockDiffs} diffs)`);
  ok(biomeDiffs === 0, `seed ${seed}: native End biomes (all y) match JS reference (${biomeDiffs} diffs)`);
}

// ---- 3. outer island shape/height and void gaps ---------------------------
{
  const seed = 42;
  const ng = mkGen(seed, false);
  const ref = buildEndRef263({ seed, density: defs, noise: noises });
  const origin = ng._rawFor(0, 0);
  const originTop = rawTop(origin);
  ok(countStone(origin) > 5000 && originTop >= 40 && originTop <= 100,
    `main island is solid end_stone with vanilla height (stone=${countStone(origin)}, top=${originTop})`);
  ok(originTop === rawTop({ blocks: ref.generateChunk(0, 0).blocks }),
    'main island top matches the JS vanilla reference');
  ok(origin.biomes[0] === 58, 'origin chunk biome is the_end (58)');

  // Chunk 65,0 has center x=1048, beyond 1024 blocks from the origin, and is
  // a real outer island: solid end_stone with a vanilla island top height.
  const far = ng._rawFor(65, 0);
  const farTop = rawTop(far);
  ok(countStone(far) > 1000 && farTop >= 30 && farTop <= 100,
    `outer island beyond 1024 blocks is solid with vanilla height (stone=${countStone(far)}, top=${farTop})`);
  ok(far.biomes[0] !== 58, 'outer island chunk gets an outer End biome id, not the_end');

  // Chunk 65,4 is a void gap (64 block beyond the 4096 chunk^2 boundary):
  // outer islands are sparse, so empty chunks exist between islands.
  const gap = ng._rawFor(65, 4);
  ok(countStone(gap) === 0 && rawTop(gap) === -1,
    'void gap between outer islands has no end_stone');
  ok(gap.biomes[0] === 17 || gap.biomes[0] === 45 || gap.biomes[0] === 18 || gap.biomes[0] === 19,
    'void gap still gets a valid outer End biome id (' + gap.biomes[0] + ')');

  // The terrain height falls off from island centers and stays under the
  // vanilla gradient ceiling (all air at y>=128).
  ok(rawTop(ng._rawFor(40, 50)) >= 30 && rawTop(ng._rawFor(40, 50)) <= 100,
    'outer chunk 40,50 top sits in vanilla island height range (' + rawTop(ng._rawFor(40, 50)) + ')');
}

// ---- 4. exact TheEndBiomeSource selection ---------------------------------
{
  const seed = 42;
  const ng = mkGen(seed, false);
  const ref = buildEndRef263({ seed, density: defs, noise: noises });
  // Central island region: chunkX^2 + chunkZ^2 <= 4096 -> the_end.
  ok(ng._rawFor(64, 0).biomes[0] === 58, 'chunk 64,0 (4096 boundary) is the_end');
  const outer65 = ng._rawFor(65, 0).biomes[0];
  ok(outer65 !== 58, 'chunk 65,0 (beyond 4096) is an outer biome (' + outer65 + ')');

  // One sample chunk for each outer biome, found from the vanilla formula.
  const samples = [
    [17, -90, -83], [18, -90, -20], [19, -90, -90], [45, -90, -76],
  ];
  let biomeOk = 0;
  for (const [want, cx, cz] of samples) {
    const raw = ng._rawFor(cx, cz);
    const got = raw.biomes[0];
    if (got === want && ref.biomeAtQuart(cx * 4, 0, cz * 4) === want) biomeOk++;
    // The vanilla End biome source is y-independent over the full 256 height.
    let yOk = true;
    for (let qy = 0; qy < 64; qy++) {
      if (raw.biomes[qy * 16] !== want) yOk = false;
    }
    if (!yOk) biomeOk = -100;
  }
  ok(biomeOk === samples.length,
    'all four outer End biomes selected by erosion thresholds (barrens/highlands/midlands/small islands)');

  // Threshold formula matches the reference erosion values exactly.
  let thresholdOk = true;
  for (const [cx, cz] of [[65, 0], [40, 50], [-90, -20], [-90, -90], [-90, -76], [-90, -83]]) {
    const sx = (cx * 2 + 1) * 8, sz = (cz * 2 + 1) * 8;
    const e = ref.endIslands(sx, 0, sz);
    const want = e > 0.25 ? 18 : e >= -0.0625 ? 19 : e < -0.21875 ? 45 : 17;
    if (ref.biomeAtQuart(cx * 4, 0, cz * 4) !== want) thresholdOk = false;
    if (ng._rawFor(cx, cz).biomes[0] !== want) thresholdOk = false;
  }
  ok(thresholdOk, 'erosion -> biome thresholds (0.25, -0.0625, -0.21875) match native output');
}

// ---- 5. full height bridge and End city above y=127 -----------------------
{
  const eg = mkGen(42, true);
  ok(eg.ready, 'native End bridge with structures2 is ready');
  const raw = eg._rawFor(0, 0);
  ok(raw.blocks.length === 16 * 256 * 16 && raw.biomes.length === 1024,
    'End raw output covers full y 0..255 (65536 blocks, 1024 biome cells)');
  ok(eg.columnTop(0, 0) >= 40 && eg.columnTop(0, 0) <= 100,
    'columnTop scans the full 256-height terrain (' + eg.columnTop(0, 0) + ')');
  const hc = eg.heightChunk(0, 0);
  ok(hc.blocks.length === 16 * 256 * 16 && hc.height === 256 && hc.minY === 0,
    'heightChunk covers the full 256-height End layout');
  const chunk = eg.genChunk(0, 0);
  ok(chunk.sections263.length === 24 &&
     nonEmptySections(chunk.sections263).every((s) => s >= 4 && s <= 19),
    'End sections263 stay in y 0..255 (sections 4..19)');
  ok(chunk.nativeBiomeCells.length === 1024,
    'End nativeBiomeCells carries the full-height 1024-cell biome grid');

  const city = eg.genChunk(-676, -280);
  const secs = nonEmptySections(city.sections263);
  ok(secs.some((s) => s >= 12 && s <= 19),
    'End city writes sections above the noise height (12..19): [' + secs.join(',') + ']');
  ok(maxY(city.sections263) > 127 && maxY(city.sections263) <= 255,
    'End city reaches above y=127 within the 256 height (max y=' + maxY(city.sections263) + ')');
}

console.log(`end 26.3 vanilla/full-height: ${checks - fails}/${checks} checks passed`);
if (fails) process.exit(1);
