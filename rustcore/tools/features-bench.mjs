// features-bench.mjs — Node decoration cost, JS feature path vs Rust feature
// path, on real terrain (terrain stage: Rust in both runs).
//
//   node rustcore/tools/features-bench.mjs [seed] [chunksX,chunksZ]
//
// 12 chunks around spawn (the 3x3 ring plus three more) through the normal
// genChunk path with a fresh generator each run, so no cache hides work.
// featuresMs is the decoration pass (generator263 profile span "features");
// terrainMs is the terrain prepared before decoration; convertMs is the
// engine block-state conversion.
import fs from 'node:fs';

const ROOT = new URL('../../', import.meta.url).pathname;
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(ROOT + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import(ROOT + 'app/mcrs/loader.js');
const { createGenerator263Adapter } = await import(ROOT + 'app/js/local/gen263.js');
const load = (p) => JSON.parse(fs.readFileSync(ROOT + p, 'utf8'));
const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
await loadMcrs();

const seed = process.argv[2] || '42';
const chunks = [];
for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) chunks.push([cx, cz]);
chunks.push([2, 0], [2, 2], [0, 2]);

function run(featuresPath) {
  const prof = {};
  const gen = createGenerator263Adapter({
    seed, data, blocks263, biomes263, blocks18, biomes18,
    terrainPath: 'auto', featuresPath, structures: false, prof,
  });
  const info = gen._raw().featuresInfo;
  const t0 = performance.now();
  for (const [cx, cz] of chunks) gen.genChunk(cx, cz);
  const wall = performance.now() - t0;
  const st = gen._stats();
  if (st.featureErrors) console.log('featureErrors', st.featureErrors, st.lastError);
  const n = chunks.length;
  // Same split the worker reports in genStats(): the decoration pass is the
  // request time minus all terrain builds (including the lazy 5x5 ring built
  // inside the feature pass) minus the block-state conversion.
  const pass = (wall - (prof.terrain || 0) - (prof.convert || 0)) / n;
  return {
    featuresPath, used: info && info.used, supported: info && info.supported, placed: info && info.placed,
    chunks: n,
    wallMsPerChunk: +(wall / n).toFixed(1),
    passMsPerChunk: +pass.toFixed(1),
    featuresSpanMsPerChunk: +((prof.features || 0) / n).toFixed(1),
    terrainMsPerChunk: +((prof.decorateTerrain || 0) / n).toFixed(1),
    terrainGenMsPerChunk: +((prof.terrain || 0) / n).toFixed(1),
    convertMsPerChunk: +((prof.convert || 0) / n).toFixed(1),
  };
}
const js = run('js');
const rust = run('auto');
console.log('seed', seed, 'chunks', chunks.length);
for (const r of [js, rust]) {
  console.log(`${r.featuresPath.padEnd(4)} wall ${r.wallMsPerChunk} ms/chunk  decoration pass ${r.passMsPerChunk} ms/chunk  ` +
    `terrain gen ${r.terrainGenMsPerChunk} ms/chunk (eager 3x3 ${r.terrainMsPerChunk})  convert ${r.convertMsPerChunk} ms/chunk` +
    (r.featuresPath === 'auto' ? `  (used=${r.used}, ${r.supported}/${r.placed} placed in Rust)` : ''));
}
