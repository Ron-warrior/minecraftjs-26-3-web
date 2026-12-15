// carver-diff.mjs — standalone Rust carver (carver.rs) vs the current JS
// carver (app/js/local/vanilla26/carver263.js), block for block.
//
//   node rustcore/tools/carver-diff.mjs [--json]
//
// Runs both implementations on the same 420 chunks over 5 seeds and many
// biomes. The carver output is a mask over the 16 x height x 16 block volume
// of each chunk: a block is either carved or not. Every block position of
// every compared chunk is checked (0 blocks may differ), and both sides are
// timed on the same chunks. Exits non-zero when any block differs.
import fs from 'node:fs';
import {
  ROOT, loadCore, loadGameData, setupCore, biomeForChunk, chunkPlan, PLAN_SEEDS,
} from './carver-aquifer-harness.mjs';

const JSON_OUT = process.argv.includes('--json');
const api = await loadCore();
if (!api || !api.raw || typeof api.raw.carver26_chunk !== 'function') {
  console.error('carver-diff: core has no carver26 exports');
  process.exit(1);
}
const game = loadGameData();
const { carveChunk263 } = await import(ROOT + 'app/js/local/vanilla26/carver263.js');
const { BiomeSource263 } = await import(ROOT + 'app/js/local/vanilla26/biomesource263.js');
const { normalizeNoiseSettings } = await import(ROOT + 'app/js/local/vanilla26/noise-settings.js');

const settings = normalizeNoiseSettings(game.data.settings);
const minY = settings.noise.minY | 0;
const height = settings.noise.height | 0;
const carvers = new Map(Object.entries(game.data.carvers));
const biomeSource = new BiomeSource263(game.data.biomeParameters);

const plan = chunkPlan();
const bySeed = new Map();
for (const c of plan) {
  if (!bySeed.has(c.seed)) bySeed.set(c.seed, []);
  bySeed.get(c.seed).push(c);
}

let totalChunks = 0, totalDiffs = 0, totalJsCells = 0, totalRustCells = 0;
let nonEmpty = 0, tJs = 0, tRust = 0;
const bad = [];
const biomeCounts = new Map();
const perSeed = [];

for (const seed of PLAN_SEEDS) {
  const s = await setupCore(api, seed, game, minY, height, settings.seaLevel | 0);
  const rc = api.raw.carver26_setup(s.binPtr, s.binLen, s.sinPtr, minY, height);
  if (rc !== 0) throw new Error('carver26_setup rc ' + rc);
  const nblocks = s.nblocks;
  const maskPtr = api.raw.carver26_mask_ptr();
  const maskSize = api.raw.carver26_mask_size();
  if (maskSize !== nblocks) throw new Error('carver mask size ' + maskSize + ' != ' + nblocks);
  const seedStats = { seed, chunks: 0, diffs: 0, carvedCells: 0 };

  for (const { cx, cz } of bySeed.get(seed)) {
    // JS reference: carveChunk263 builds the same CarvingMask the generator uses.
    const t0 = performance.now();
    const jsMask = carveChunk263({ seed, minY, height, carvers, cx, cz });
    tJs += performance.now() - t0;

    // Rust: carver26_chunk fills the chunk mask in core memory.
    const r0 = performance.now();
    const rustCarved = api.raw.carver26_chunk(s.seedLo, s.seedHi, cx, cz);
    tRust += performance.now() - r0;
    if (rustCarved < 0) throw new Error('carver26_chunk rc ' + rustCarved);

    // JS mask -> block-indexed byte array. carveChunk263 keys are
    // x + z*16 + (y - (minY+1))*256, one lower than the block grid index.
    const js = new Uint8Array(nblocks);
    for (const key of jsMask.set) {
      const idx = key + 256;
      if (idx >= 0 && idx < nblocks) js[idx] = 1;
    }
    const rust = new Uint8Array(api.mcrsMemory().buffer, maskPtr, nblocks);

    let diffs = 0, first = null, rustCells = 0;
    for (let i = 0; i < nblocks; i++) {
      const rv = rust[i] ? 1 : 0;
      if (rv) rustCells++;
      if (js[i] !== rv) {
        diffs++;
        if (!first) {
          const lx = i & 15, lz = (i >> 4) & 15, iy = i >> 8;
          first = { lx, y: minY + iy, lz, js: js[i], rust: rv };
        }
      }
    }
    totalChunks++;
    seedStats.chunks++;
    totalDiffs += diffs;
    seedStats.diffs += diffs;
    totalJsCells += jsMask.set.size;
    totalRustCells += rustCells;
    seedStats.carvedCells += rustCells;
    if (jsMask.set.size > 0) nonEmpty++;
    if (diffs) {
      bad.push(`${seed} ${cx},${cz} blockDiffs=${diffs} first=${JSON.stringify(first)}`);
    }

    const biome = biomeForChunk(s, biomeSource, cx, cz);
    biomeCounts.set(biome, (biomeCounts.get(biome) || 0) + 1);
  }
  perSeed.push(seedStats);
}

const ok = bad.length === 0 && totalChunks >= 400 && totalJsCells === totalRustCells;
const out = {
  chunksCompared: totalChunks,
  blockDiffs: totalDiffs,
  jsCarvedCells: totalJsCells,
  rustCarvedCells: totalRustCells,
  chunksWithCarving: nonEmpty,
  rustMsPerChunk: +(tRust / totalChunks).toFixed(3),
  jsMsPerChunk: +(tJs / totalChunks).toFixed(3),
  seeds: PLAN_SEEDS.length,
  biomes: [...biomeCounts.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, chunks: n })),
  perSeed,
  ok,
  failures: bad,
};
if (JSON_OUT) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(`carver-diff: ${totalChunks} chunks compared over ${PLAN_SEEDS.length} seeds and ` +
    `${biomeCounts.size} biomes, ${totalDiffs} blocks differ ` +
    `(${totalRustCells} carved blocks, ${nonEmpty} chunks with caves/canyons)`);
  console.log(`carver-diff: node carve ${out.rustMsPerChunk} ms/chunk (Rust) vs ` +
    `${out.jsMsPerChunk} ms/chunk (JS) over ${totalChunks} chunks`);
  console.log('carver-diff: biomes: ' + [...biomeCounts.entries()]
    .sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, c]) => `${n} ${c}`).join(', '));
  if (bad.length) console.log(bad.slice(0, 20).join('\n'));
  console.log(ok ? 'PASS' : 'FAIL');
}
process.exit(ok ? 0 : 1);
