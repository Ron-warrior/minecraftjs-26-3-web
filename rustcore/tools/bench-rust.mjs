// bench-rust.mjs — timings for the Rust worldgen core (ms per chunk).
//
//   node rustcore/tools/bench-rust.mjs [--runs=25] [--seed=42] [--json]
//
// Measures the hot wasm calls of the 26.3 worldgen path on real data and on
// real chunks (a 3x3 area around spawn), with a warmup pass that is not
// counted. Stages:
//   d263_chunk        density volume via the density bridge (createWasmDensity263.fill)
//   d263_grid         six climate roots on the 4 x H/4 x 4 quart cells (bridge.climate)
//   d263_biome        biome parameter search (createWasmBiome263.run) on the real
//                     quantized climate cells of each of the 9 chunks
//   terrain26_chunk   pure wasm export terrain26_chunk (density + climate + biome
//                     + aquifer + material rules + carvers)
//   terrain26_bridge  the same through createWasmTerrain263.terrain (adds the
//                     output Uint16Array/Uint8Array copy the app makes)
//   generateChunk     full decorated chunk from a fresh generator each run
//                     (terrain ring, features, structures, convert), plus the
//                     prof stage split reported by the generator.
//
// Everything is single-threaded Node/V8 on this machine, so compare before/after
// numbers from the same machine. The full decorated pass includes the lazy
// table setup of a fresh generator on its first chunk, as in the app.
import fs from 'node:fs';

const ROOT = new URL('../../', import.meta.url).pathname;

// ---- args ------------------------------------------------------------------
let RUNS = 25;
let SEED = '42';
let JSON_OUT = false;
let WASM_PATH = ROOT + 'app/mcrs/pkg/mcjs_core.wasm';
for (const a of process.argv.slice(2)) {
  if (a === '--json') JSON_OUT = true;
  else if (a.startsWith('--runs=')) RUNS = Math.max(1, parseInt(a.slice(7), 10) || 25);
  else if (a === '--runs') { /* handled below */ }
  else if (a.startsWith('--seed=')) SEED = a.slice(7);
  else if (a.startsWith('--wasm=')) WASM_PATH = a.slice(7);
}
{
  const i = process.argv.indexOf('--runs');
  if (i >= 0 && process.argv[i + 1]) RUNS = Math.max(1, parseInt(process.argv[i + 1], 10) || RUNS);
  const s = process.argv.indexOf('--seed');
  if (s >= 0 && process.argv[s + 1]) SEED = process.argv[s + 1];
}

// ---- load the core and the real generators --------------------------------
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(WASM_PATH));
const { loadMcrs, mcrsSync } = await import(ROOT + 'app/mcrs/loader.js');
const { loadDensityContext263 } = await import(ROOT + 'app/js/local/vanilla26/density263.js');
const { BiomeSource263 } = await import(ROOT + 'app/js/local/vanilla26/biomesource263.js');
const { createWasmDensity263, createWasmBiome263 } = await import(ROOT + 'app/js/local/vanilla26/density-wasm263.js');
const { createWasmTerrain263 } = await import(ROOT + 'app/js/local/vanilla26/terrain-wasm263.js');
const { createGenerator263Adapter } = await import(ROOT + 'app/js/local/gen263.js');

const api = await loadMcrs();
if (!api || api.impl !== 'wasm') throw new Error('core did not load: ' + (api && api.impl));
const sync = mcrsSync();

const load = (p) => JSON.parse(fs.readFileSync(ROOT + p, 'utf8'));
const toMap = (o) => {
  const m = new Map();
  for (const [k, v] of Object.entries(o || {})) m.set(k, v);
  return m;
};
const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
const minY = data.settings.noise.min_y | 0;
const height = data.settings.noise.height | 0;
const seaLevel = data.settings.sea_level | 0;
const terrainBin = (() => {
  const bin = atob(data.terrainTablesB64);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
})();

const CHUNKS = [];
for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) CHUNKS.push([cx, cz]);

// ---- stats helpers ---------------------------------------------------------
const now = () => performance.now();
function stats(samples) {
  const n = samples.length;
  if (!n) return { n: 0, mean: 0, median: 0 };
  const sorted = samples.slice().sort((a, b) => a - b);
  const mean = samples.reduce((a, b) => a + b, 0) / n;
  const mid = n >> 1;
  const median = (n & 1) ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return { n, mean, median };
}
const round = (v) => Math.round(v * 1000) / 1000;

// ---- 1. d263 density volume + climate grid ---------------------------------
const ctx = loadDensityContext263({
  seed: SEED, density: toMap(data.density), noise: toMap(data.noise),
});
const densityBridge = createWasmDensity263({
  ctx, rootId: 'minecraft:overworld/final_density', minY, height, slot: 0,
});
const climateBridge = createWasmDensity263({
  ctx, minY, height, slot: 1, volume: false,
  rootId: [
    'minecraft:overworld/temperature', 'minecraft:overworld/vegetation',
    'minecraft:overworld/continents', 'minecraft:overworld/erosion',
    'minecraft:overworld/depth', 'minecraft:overworld/ridges',
  ],
});
// The density/climate bridges build their tables lazily on the first call.
function measure(fn) {
  // warmup: one pass over the chunks, not counted (also builds lazy tables)
  for (const [cx, cz] of CHUNKS) fn(cx, cz);
  const samples = [];
  for (let r = 0; r < RUNS; r++) {
    for (const [cx, cz] of CHUNKS) {
      const t0 = now();
      fn(cx, cz);
      samples.push(now() - t0);
    }
  }
  return stats(samples);
}

const sDensity = measure((cx, cz) => {
  const v = densityBridge.fill(cx, cz);
  if (!v) throw new Error('d263_chunk failed: ' + densityBridge.error);
});
const sClimate = measure((cx, cz) => {
  const v = climateBridge.climate(cx, cz);
  if (!v) throw new Error('d263_grid failed: ' + climateBridge.error);
});

// ---- 2. d263 biome search on the real climate cells ------------------------
const biomeSource = new BiomeSource263(data.biomeParameters);
const wasmBiome = createWasmBiome263({ biomeSource });
const nCells = (height >> 2) * 16;
const cellsView = wasmBiome.cellView(nCells);
if (!cellsView) throw new Error('biome bridge not ready: ' + wasmBiome.error);
// Precompute the quantized cells of each chunk once (the JS loop outside the
// wasm call in the app; not part of this timing).
const chunkCells = new Map();
for (const [cx, cz] of CHUNKS) {
  const vol = climateBridge.climate(cx, cz);
  if (!vol) throw new Error('climate bridge returned no volume');
  for (let c = 0, s = 0; c < nCells; c++, s += 6) {
    cellsView[s] = Math.trunc(vol[s] * 10000);
    cellsView[s + 1] = Math.trunc(vol[s + 1] * 10000);
    cellsView[s + 2] = Math.trunc(vol[s + 2] * 10000);
    cellsView[s + 3] = Math.trunc(vol[s + 3] * 10000);
    cellsView[s + 4] = Math.trunc(vol[s + 4] * 10000);
    cellsView[s + 5] = Math.trunc(vol[s + 5] * 10000);
  }
  chunkCells.set(cx + ',' + cz, cellsView.slice());
}
function biomeRun(cx, cz) {
  const saved = chunkCells.get(cx + ',' + cz);
  cellsView.set(saved);
  const rows = wasmBiome.run(nCells);
  if (!rows) throw new Error('d263_biome failed: ' + wasmBiome.error);
}
const sBiome = measure(biomeRun);

// ---- 3. terrain26_chunk (pure wasm export + bridge) ------------------------
const terrainBridge = createWasmTerrain263({
  seed: SEED, density: toMap(data.density), noise: toMap(data.noise),
  biomeSource, tables: terrainBin, minY, height, seaLevel,
});
if (!terrainBridge.ready) throw new Error('terrain bridge not ready: ' + terrainBridge.info.error);
// One bridge call installs the terrain d263 table pointers for the direct export.
{
  const r = terrainBridge.terrain(0, 0);
  if (!r) throw new Error('terrain26_chunk failed on bridge warmup');
}
const seedBig = BigInt(SEED);
const seedU64 = BigInt.asUintN(64, seedBig);
const seedLo = Number(seedU64 & 0xffffffffn) | 0;
const seedHi = Number((seedU64 >> 32n) & 0xffffffffn) | 0;
const sTerrainRaw = measure((cx, cz) => {
  const rc = sync.terrain26.chunk(seedLo, seedHi, cx, cz);
  if (rc !== 0) throw new Error('terrain26_chunk rc ' + rc);
});
const sTerrainBridge = measure((cx, cz) => {
  const r = terrainBridge.terrain(cx, cz);
  if (!r) throw new Error('terrain bridge failed: ' + terrainBridge.info.error);
});

// ---- 4. full decorated chunk (fresh generator each run) --------------------
const stageProfKeys = [
  'terrain', 'features', 'structures', 'convert', 'decorate', 'decorateTerrain',
];
const fullSamples = [];
const profTotals = Object.fromEntries(stageProfKeys.map((k) => [k, 0]));
let profChunks = 0;
let featureErrors = 0;
for (let r = -1; r < RUNS; r++) { // r = -1 is the warmup
  const prof = {};
  const adapter = createGenerator263Adapter({
    seed: SEED, data, blocks263, biomes263, blocks18, biomes18,
    terrainPath: 'auto', featuresPath: 'auto', structures: true, prof,
  });
  const t0 = now();
  for (const [cx, cz] of CHUNKS) {
    const a = now();
    adapter.genChunk(cx, cz);
    const dt = now() - a;
    if (r >= 0) fullSamples.push(dt);
  }
  void t0;
  const st = adapter._stats();
  if (r >= 0) {
    featureErrors += st.featureErrors || 0;
    profChunks += CHUNKS.length;
    for (const k of stageProfKeys) profTotals[k] += prof[k] || 0;
  }
}
const sFull = stats(fullSamples);
const profPerChunk = {};
for (const k of stageProfKeys) profPerChunk[k] = round(profTotals[k] / Math.max(1, profChunks));

// ---- report ----------------------------------------------------------------
const rows = [
  ['d263_chunk (density volume)', sDensity],
  ['d263_grid (6 climate roots)', sClimate],
  [`d263_biome (${biomeSource.names.length} rows/cell search)`, sBiome],
  ['terrain26_chunk (wasm export)', sTerrainRaw],
  ['terrain26_chunk (bridge + copy)', sTerrainBridge],
  ['generateChunk (decorated, fresh gen)', sFull],
];
const result = {
  seed: SEED,
  runs: RUNS,
  chunks: CHUNKS.length,
  minY, height,
  stages: {},
  generateProfMsPerChunk: profPerChunk,
  featureErrors,
};
for (const [name, st] of rows) {
  result.stages[name] = {
    samples: st.n,
    meanMsPerChunk: round(st.mean),
    medianMsPerChunk: round(st.median),
  };
}
if (JSON_OUT) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`bench-rust: seed ${SEED}, ${RUNS} runs x ${CHUNKS.length} chunks (warmup not counted), ` +
    `height ${height}, minY ${minY}`);
  console.log('stage'.padEnd(40) + 'samples'.padStart(8) + 'mean ms/ch'.padStart(12) + 'median ms/ch'.padStart(14));
  for (const [name, st] of rows) {
    console.log(name.padEnd(40) + String(st.n).padStart(8) +
      st.mean.toFixed(2).padStart(12) + st.median.toFixed(2).padStart(14));
  }
  console.log('generateChunk prof split (ms/chunk, same runs): ' +
    stageProfKeys.map((k) => `${k} ${profPerChunk[k].toFixed(1)}`).join('  '));
  if (featureErrors) console.log('featureErrors: ' + featureErrors);
  console.log('note: one V8 thread; compare numbers on the same machine.');
}
