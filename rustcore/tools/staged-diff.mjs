// staged-diff.mjs — compare the standalone Rust staged overworld pipeline
// (density -> biomes -> aquifer26_* -> surface26_* -> carver26_*) with the
// existing monolithic terrain26_chunk path on the real 420-chunk plan.
import {
  ROOT, loadCore, loadGameData, PLAN_SEEDS, chunkPlan,
} from './carver-aquifer-harness.mjs';

const JSON_OUT = process.argv.includes('--json');
const api = await loadCore();
const game = loadGameData();
const { createWasmTerrain263 } = await import(ROOT + 'app/js/local/vanilla26/terrain-wasm263.js');
const { BiomeSource263 } = await import(ROOT + 'app/js/local/vanilla26/biomesource263.js');
const { normalizeNoiseSettings } = await import(ROOT + 'app/js/local/vanilla26/noise-settings.js');
const shared = await import(ROOT + 'app/js/modules/shared.js');
shared.initBlocks263(game.blocks263);
shared.initBiomes263(game.biomes263);

const settings = normalizeNoiseSettings(game.data.settings);
const minY = settings.noise.minY | 0;
const height = settings.noise.height | 0;
const seaLevel = settings.seaLevel | 0;
const tables = new Uint8Array(Buffer.from(game.data.terrainTablesB64, 'base64'));
const density = new Map(Object.entries(game.data.density));
const noise = new Map(Object.entries(game.data.noise));
const biomeSource = new BiomeSource263(game.data.biomeParameters);
const plan = chunkPlan();
const bySeed = new Map();
for (const c of plan) {
  if (!bySeed.has(c.seed)) bySeed.set(c.seed, []);
  bySeed.get(c.seed).push(c);
}

let chunks = 0, blockDiffs = 0, biomeDiffs = 0, bad = [];
let tMonolithic = 0, tStaged = 0;
const stageMs = { density: 0, biome: 0, aquifer: 0, surface: 0, carver: 0 };
const perSeed = [];

for (const seed of PLAN_SEEDS) {
  const bridge = createWasmTerrain263({
    seed, density, noise, biomeSource, tables, minY, height, seaLevel,
  });
  if (!bridge.ready) throw new Error('terrain bridge not ready: ' + bridge.info.error);
  if (!bridge.stagedReady) throw new Error('staged bridge not ready: ' + (bridge.stagedInfo && bridge.stagedInfo.error));
  const sStats = { seed, chunks: 0, blockDiffs: 0, biomeDiffs: 0 };
  for (const { cx, cz } of bySeed.get(seed)) {
    const m0 = performance.now();
    const mono = bridge.terrain(cx, cz);
    tMonolithic += performance.now() - m0;
    if (!mono) throw new Error('terrain() failed at ' + seed + ' ' + cx + ',' + cz + ': ' + bridge.info.error);
    const s0 = performance.now();
    const st = bridge.stagedChunk(cx, cz);
    tStaged += performance.now() - s0;
    if (!st) throw new Error('stagedChunk() failed at ' + seed + ' ' + cx + ',' + cz + ': ' + bridge.info.error);
    const n = mono.blocks.length;
    let bd = 0, first = null;
    for (let i = 0; i < n; i++) {
      if (mono.blocks[i] !== st.blocks[i]) {
        bd++;
        if (!first) first = { i, lx: i & 15, lz: (i >> 4) & 15, y: minY + (i >> 8), mono: mono.blocks[i], staged: st.blocks[i] };
      }
    }
    let dd = 0, firstB = null;
    for (let i = 0; i < mono.biomes.length; i++) {
      if (mono.biomes[i] !== st.biomes[i]) { dd++; if (!firstB) firstB = { i, mono: mono.biomes[i], staged: st.biomes[i] }; }
    }
    chunks++; sStats.chunks++;
    blockDiffs += bd; sStats.blockDiffs += bd;
    biomeDiffs += dd; sStats.biomeDiffs += dd;
    for (const k of Object.keys(stageMs)) stageMs[k] += st.timings[k] || 0;
    if (bd || dd) bad.push(`${seed} ${cx},${cz} blockDiffs=${bd} biomeDiffs=${dd} first=${JSON.stringify(first)} firstBiome=${JSON.stringify(firstB)}`);
  }
  perSeed.push(sStats);
}

const ok = bad.length === 0 && chunks >= 400;
const out = {
  chunksCompared: chunks,
  blockDiffs, biomeDiffs,
  monolithicMsPerChunk: +(tMonolithic / chunks).toFixed(3),
  stagedMsPerChunk: +(tStaged / chunks).toFixed(3),
  stageMsPerChunk: Object.fromEntries(Object.entries(stageMs).map(([k, v]) => [k, +(v / chunks).toFixed(3)])),
  seeds: PLAN_SEEDS.length,
  perSeed,
  ok, failures: bad,
};
if (JSON_OUT) console.log(JSON.stringify(out, null, 2));
else {
  console.log(`staged-diff: ${chunks} chunks compared over ${PLAN_SEEDS.length} seeds, ${blockDiffs} blocks differ, ${biomeDiffs} biomes differ`);
  console.log(`staged-diff: staged ${out.stagedMsPerChunk} ms/chunk (density ${out.stageMsPerChunk.density}, biome ${out.stageMsPerChunk.biome}, aquifer ${out.stageMsPerChunk.aquifer}, surface ${out.stageMsPerChunk.surface}, carver ${out.stageMsPerChunk.carver}) vs monolithic ${out.monolithicMsPerChunk} ms/chunk`);
  if (bad.length) console.log(bad.slice(0, 20).join('\n'));
  console.log(ok ? 'PASS' : 'FAIL');
}
process.exit(ok ? 0 : 1);
