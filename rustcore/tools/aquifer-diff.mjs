// aquifer-diff.mjs — standalone Rust aquifer (aquifer.rs) vs the current JS
// aquifer (app/js/local/vanilla26/aquifer263.js), block for block.
//
//   node rustcore/tools/aquifer-diff.mjs [--json]
//
// Runs both on the same 420 chunks over 5 seeds and many biomes. Each block of
// each chunk gets its aquifer assignment with density = 0 (so every block asks
// the aquifer for its fluid: air, water, lava, or solid when pressure refuses
// fluid), exactly like the noise aquifer pass when density <= 0. Every block
// position of every compared chunk is checked; 0 blocks may differ. Both sides
// are timed on the same chunks. Exits non-zero when any block differs.
import {
  ROOT, loadCore, loadGameData, setupCore, biomeForChunk, chunkPlan, PLAN_SEEDS,
} from './carver-aquifer-harness.mjs';

const JSON_OUT = process.argv.includes('--json');
const api = await loadCore();
if (!api || !api.raw || typeof api.raw.aquifer26_fill !== 'function') {
  console.error('aquifer-diff: core has no aquifer26 exports');
  process.exit(1);
}
const game = loadGameData();
const { Aquifer263 } = await import(ROOT + 'app/js/local/vanilla26/aquifer263.js');
const { BiomeSource263 } = await import(ROOT + 'app/js/local/vanilla26/biomesource263.js');
const { normalizeNoiseSettings } = await import(ROOT + 'app/js/local/vanilla26/noise-settings.js');

const settings = normalizeNoiseSettings(game.data.settings);
const minY = settings.noise.minY | 0;
const height = settings.noise.height | 0;
const seaLevel = settings.seaLevel | 0;
const biomeSource = new BiomeSource263(game.data.biomeParameters);

const plan = chunkPlan();
const bySeed = new Map();
for (const c of plan) {
  if (!bySeed.has(c.seed)) bySeed.set(c.seed, []);
  bySeed.get(c.seed).push(c);
}

let totalChunks = 0, totalDiffs = 0, tJs = 0, tRust = 0;
let waterCells = 0, lavaCells = 0, airCells = 0, solidCells = 0;
const bad = [];
const biomeCounts = new Map();
const perSeed = [];

for (const seed of PLAN_SEEDS) {
  const s = await setupCore(api, seed, game, minY, height, seaLevel);
  const rc = api.raw.aquifer26_setup(
    s.binPtr, s.binLen, s.rootsPtr, s.nroots, s.seedsPtr, minY, height, seaLevel);
  if (rc !== 0) throw new Error('aquifer26_setup rc ' + rc);
  const states = { air: 0, water: s.scalars[1], lava: s.scalars[2] };
  if (s.scalars[8] !== 0) throw new Error('unexpected default air state ' + s.scalars[8]);

  const D = api.mcrsMemory().buffer;
  const nblocks = s.nblocks;
  new Float32Array(D, s.densPtr, nblocks).fill(0);
  const seedStats = { seed, chunks: 0, diffs: 0 };

  for (const { cx, cz } of bySeed.get(seed)) {
    // JS reference: the real Aquifer263 for this chunk, every block assigned.
    const t0 = performance.now();
    const aq = new Aquifer263({
      ctx: s.ctx, config: game.data.settings.aquifers, minY, height, seaLevel, states,
      minBlockX: cx * 16, minBlockZ: cz * 16,
    });
    const ref = new Int32Array(nblocks);
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const x = cx * 16 + lx, z = cz * 16 + lz;
        const base = lx | (lz << 4);
        for (let iy = 0; iy < height; iy++) {
          const sub = aq.computeSubstance(x, minY + iy, z, 0);
          ref[base | (iy << 8)] = sub == null ? -1 : sub;
        }
      }
    }
    tJs += performance.now() - t0;

    // Rust: one call fills the chunk's i32 fluid assignment.
    const r0 = performance.now();
    const rrc = api.raw.aquifer26_fill(cx, cz, s.densPtr, s.outPtr);
    tRust += performance.now() - r0;
    if (rrc !== 0) throw new Error('aquifer26_fill rc ' + rrc);
    const got = new Int32Array(api.mcrsMemory().buffer, s.outPtr, nblocks);

    let diffs = 0, first = null;
    for (let i = 0; i < nblocks; i++) {
      const v = got[i];
      if (v === states.water) waterCells++;
      else if (v === states.lava) lavaCells++;
      else if (v === states.air) airCells++;
      else if (v === -1) solidCells++;
      if (v !== ref[i]) {
        diffs++;
        if (!first) {
          const lx = i & 15, lz = (i >> 4) & 15, iy = i >> 8;
          first = { lx, y: minY + iy, lz, js: ref[i], rust: v };
        }
      }
    }
    totalChunks++;
    seedStats.chunks++;
    totalDiffs += diffs;
    seedStats.diffs += diffs;
    if (diffs) {
      bad.push(`${seed} ${cx},${cz} blockDiffs=${diffs} first=${JSON.stringify(first)}`);
    }
    const biome = biomeForChunk(s, biomeSource, cx, cz);
    biomeCounts.set(biome, (biomeCounts.get(biome) || 0) + 1);
  }
  perSeed.push(seedStats);
}

const ok = bad.length === 0 && totalChunks >= 400;
const out = {
  chunksCompared: totalChunks,
  blockDiffs: totalDiffs,
  waterBlocks: waterCells,
  lavaBlocks: lavaCells,
  airBlocks: airCells,
  solidBlocks: solidCells,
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
  console.log(`aquifer-diff: ${totalChunks} chunks compared over ${PLAN_SEEDS.length} seeds and ` +
    `${biomeCounts.size} biomes, ${totalDiffs} blocks differ ` +
    `(${waterCells} water, ${lavaCells} lava, ${airCells} air, ${solidCells} solid)`);
  console.log(`aquifer-diff: node aquifer ${out.rustMsPerChunk} ms/chunk (Rust) vs ` +
    `${out.jsMsPerChunk} ms/chunk (JS) over ${totalChunks} chunks`);
  console.log('aquifer-diff: biomes: ' + [...biomeCounts.entries()]
    .sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, c]) => `${n} ${c}`).join(', '));
  if (bad.length) console.log(bad.slice(0, 20).join('\n'));
  console.log(ok ? 'PASS' : 'FAIL');
}
process.exit(ok ? 0 : 1);
