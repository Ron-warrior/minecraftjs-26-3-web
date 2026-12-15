// surface-diff.mjs — standalone Rust surface/material rules (surface.rs) vs the
// current JS material pass (app/js/local/vanilla26/material263.js), block for
// block.
//
//   node rustcore/tools/surface-diff.mjs [--json]
//
// Runs both on the same 420 chunks over 5 seeds and many biomes. For each
// chunk the base volume (density -> current JS aquifer, no material pass) is
// built once; the JS MaterialContext263 applies the 26.3 overworld rule tree to
// one copy and Rust surface26_apply applies it to another copy. Every block of
// every chunk is checked (0 blocks may differ). topMaterialAt / top_material
// are also compared on sampled positions. Exits non-zero when any block or
// top-material sample differs.
import {
  ROOT, loadCore, loadGameData, setupCore, biomeForChunk, chunkPlan, PLAN_SEEDS,
} from './carver-aquifer-harness.mjs';

const JSON_OUT = process.argv.includes('--json');
const api = await loadCore();
if (!api || !api.raw || typeof api.raw.surface26_apply !== 'function') {
  console.error('surface-diff: core has no surface26 exports');
  process.exit(1);
}
const game = loadGameData();
const shared = await import(ROOT + 'app/js/modules/shared.js');
const {
  initBlocks263, initBiomes263, defaultState263, isAir263, getBiome263, getBiome263ByName,
} = shared;
initBlocks263(game.blocks263);
initBiomes263(game.biomes263);
const { MaterialContext263 } = await import(ROOT + 'app/js/local/vanilla26/material263.js');
const { Aquifer263 } = await import(ROOT + 'app/js/local/vanilla26/aquifer263.js');
const { BiomeSource263 } = await import(ROOT + 'app/js/local/vanilla26/biomesource263.js');
const { normalizeNoiseSettings } = await import(ROOT + 'app/js/local/vanilla26/noise-settings.js');

const settings = normalizeNoiseSettings(game.data.settings);
const minY = settings.noise.minY | 0;
const height = settings.noise.height | 0;
const seaLevel = settings.seaLevel | 0;
const nblocks = 16 * height * 16;
const sectionCount = height >> 4;
const ncells = (height >> 2) * 16;
const biomeSource = new BiomeSource263(game.data.biomeParameters);
const nrows = biomeSource.names.length;
const rowIds = new Int32Array(nrows);
for (let i = 0; i < nrows; i++) rowIds[i] = getBiome263ByName(biomeSource.names[i])?.id ?? 0;

const rules = new Map(Object.entries(game.data.rules));
const conditions = new Map(Object.entries(game.data.conditions));
const stateFor = (name) => defaultState263(String(name).replace('minecraft:', ''));

// Extra scratch memory for this harness lives at 20 MiB, well clear of the
// d263 tables + terrain setup region that ends below ~12 MiB.
const align16 = (n) => (n + 15) & ~15;
const EXTRA_BASE = 20 * 1024 * 1024;
const D = api.mcrsMemory().buffer;
let eptr = EXTRA_BASE;
const alloc = (n) => { const p = eptr; eptr += align16(n); return p; };
const boundsPtr = alloc(nrows * 12 * 4);
const offPtr = alloc(nrows * 8);
const climatePtr = alloc(ncells * 6 * 4);
const cellsPtr = alloc(ncells * 6 * 4);
const rowsPtr = alloc(ncells * 4);
const biomesPtr = alloc(sectionCount * 64);
const blocksPtr = alloc(nblocks * 2);
const extrasTotal = eptr - EXTRA_BASE;
if (eptr > D.byteLength) {
  throw new Error('surface-diff: scratch memory does not fit (' + eptr + ' > ' + D.byteLength + ')');
}
new Int32Array(D, boundsPtr, nrows * 12).set(biomeSource.bounds);
new Float64Array(D, offPtr, nrows).set(biomeSource.offsets);
const i32 = new Int32Array(D);
const i32Cells = new Int32Array(D, cellsPtr, ncells * 6);
const i32Rows = new Int32Array(D, rowsPtr, ncells);
const f32Climate = new Float32Array(D, climatePtr, ncells * 6);
const u8Biomes = new Uint8Array(D, biomesPtr, sectionCount * 64);
const u16Blocks = new Uint16Array(D, blocksPtr, nblocks);

const plan = chunkPlan();
const bySeed = new Map();
for (const c of plan) {
  if (!bySeed.has(c.seed)) bySeed.set(c.seed, []);
  bySeed.get(c.seed).push(c);
}

let totalChunks = 0, totalDiffs = 0, totalTopDiffs = 0, totalChanged = 0;
let tJs = 0, tRust = 0, tTopJs = 0, tTopRust = 0;
const bad = [];
const biomeCounts = new Map();
const perSeed = [];

for (const seed of PLAN_SEEDS) {
  const s = await setupCore(api, seed, game, minY, height, seaLevel);
  const setupRc = api.raw.surface26_setup(
    s.binPtr, s.binLen, s.rootsPtr, s.nroots, s.seedsPtr, minY, height, seaLevel);
  if (setupRc !== 0) throw new Error('surface26_setup rc ' + setupRc);
  const stone = s.scalars[0], water = s.scalars[1], lava = s.scalars[2];
  if (s.scalars[8] !== 0) throw new Error('unexpected default air state ' + s.scalars[8]);
  const states = { air: 0, water, lava };
  const dens = new Float32Array(D, s.densPtr, nblocks);
  const seedStats = { seed, chunks: 0, blockDiffs: 0, topMaterialDiffs: 0, changedBlocks: 0 };
  const jsCol = new Uint16Array(height);

  for (const { cx, cz } of bySeed.get(seed)) {
    // 1. Density volume via the shared d263 interpreter.
    const drc = api.raw.d263_chunk(s.plan.roots[0], cx, cz, minY, height, s.densPtr, s.plan.gridCount);
    if (drc !== 0) throw new Error('d263_chunk rc ' + drc);

    // 2. Biome grid: six climate roots on 4x4x4 quart cells, quantized and
    //    searched in the core (same math as terrain.rs / generator263.js).
    const grc = api.raw.d263_grid(
      s.rootsPtr + 4, 6,
      4, height >> 2, 4,
      cx * 16, minY, cz * 16,
      4, 4, 4,
      climatePtr);
    if (grc !== 0) throw new Error('d263_grid rc ' + grc);
    for (let i = 0; i < ncells * 6; i++) i32Cells[i] = Math.trunc(f32Climate[i] * 10000);
    const brc = api.raw.d263_biome(boundsPtr, offPtr, nrows, cellsPtr, ncells, rowsPtr);
    if (brc !== 0) throw new Error('d263_biome rc ' + brc);
    const biomes = new Uint8Array(ncells);
    for (let c = 0; c < ncells; c++) {
      const row = i32Rows[c];
      biomes[c] = (row >= 0 && row < nrows) ? rowIds[row] : 0;
    }
    u8Biomes.set(biomes);

    // 3. Pre-material base volume: density + current JS aquifer.
    const aq = new Aquifer263({
      ctx: s.ctx, config: game.data.settings.aquifers, minY, height, seaLevel, states,
      minBlockX: cx * 16, minBlockZ: cz * 16,
    });
    const base = new Uint16Array(nblocks);
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const x = cx * 16 + lx, z = cz * 16 + lz;
        const colBase = lx | (lz << 4);
        for (let iy = 0; iy < height; iy++) {
          const d = dens[colBase | (iy << 8)];
          const fluid = aq.computeSubstance(x, minY + iy, z, d);
          base[colBase | (iy << 8)] = fluid === null ? stone : fluid;
        }
      }
    }

    // 4. JS reference: current MaterialContext263 on a copy of the base.
    const biomeAt = (x, y, z) => {
      const sy = Math.max(0, Math.min(sectionCount - 1, Math.floor((y - minY) / 16)));
      const qx = (x & 15) >> 2, qy = (y - minY - sy * 16) >> 2, qz = (z & 15) >> 2;
      const id = biomes[(sy * 4 + qy) * 16 + (qz * 4 + qx)] ?? 0;
      return 'minecraft:' + (getBiome263(id)?.name || 'plains');
    };
    const mat = new MaterialContext263({
      ctx: s.ctx, rules, conditions, stateFor,
      surfaceLevel: (x, z) => aq.surfaceLevel(x, z),
      biomeAt, minY, height, seaLevel,
    });
    const tops = new Map();
    mat.topMap = tops;
    const jsBlocks = base.slice();
    const jsT0 = performance.now();
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const x = cx * 16 + lx, z = cz * 16 + lz;
        const colBase = lx | (lz << 4);
        for (let iy = 0; iy < height; iy++) jsCol[iy] = base[colBase | (iy << 8)];
        let top = height - 1;
        while (top >= 0 && isAir263(jsCol[top])) top--;
        tops.set(lx + ',' + lz, top);
        mat.applyColumn(x, z, jsCol, {
          air: 0, water,
          isAir: isAir263,
          isFluid: (st) => st === water || st === lava,
        });
        for (let iy = 0; iy < height; iy++) jsBlocks[colBase | (iy << 8)] = jsCol[iy];
      }
    }
    tJs += performance.now() - jsT0;

    // 5. Rust: surface26_apply on a copy of the base in wasm memory.
    u16Blocks.set(base);
    const rustT0 = performance.now();
    const changed = api.raw.surface26_apply(cx, cz, blocksPtr, biomesPtr);
    tRust += performance.now() - rustT0;
    if (changed < 0) throw new Error('surface26_apply rc ' + changed);
    totalChanged += changed;
    const got = u16Blocks;

    let diffs = 0, first = null;
    for (let i = 0; i < nblocks; i++) {
      if (got[i] !== jsBlocks[i]) {
        diffs++;
        if (!first) {
          const lx = i & 15, lz = (i >> 4) & 15, iy = i >> 8;
          first = { lx, y: minY + iy, lz, js: jsBlocks[i], rust: got[i] };
        }
      }
    }
    totalDiffs += diffs;
    seedStats.blockDiffs += diffs;
    seedStats.changedBlocks += changed;

    // 6. topMaterialAt / top_material comparison on deterministic samples.
    const topAtJs = (lx, lz) => {
      const b = lx + lz * 16;
      for (let i = height - 1; i >= 0; i--) {
        if (jsBlocks[b + (i << 8)] !== 0) return minY + i + 1;
      }
      return minY;
    };
    const samples = [];
    for (let k = 0; k < 24; k++) {
      const lx = (k * 7 + 3) & 15, lz = (k * 11 + 5) & 15;
      const y = minY + ((k * 137 + 29) % height);
      samples.push([lx, y, lz, (k % 3) === 0]);
    }
    for (let k = 0; k < 8; k++) {
      const lx = (k * 5 + 1) & 15, lz = (k * 9 + 2) & 15;
      const ys = Math.max(minY, Math.min(minY + height - 1, topAtJs(lx, lz) - 1));
      samples.push([lx, ys, lz, false]);
    }
    let topDiffs = 0;
    for (const [lx, y, lz, underFluid] of samples) {
      const x = cx * 16 + lx, z = cz * 16 + lz;
      const j0 = performance.now();
      const jv = mat.topMaterialAt(x, y, z, underFluid, topAtJs);
      tTopJs += performance.now() - j0;
      const r0 = performance.now();
      const rv = api.raw.surface26_top_material(x, y, z, underFluid ? 1 : 0, cx, cz, blocksPtr, biomesPtr);
      tTopRust += performance.now() - r0;
      const jn = (jv === null || jv === undefined) ? -1 : jv;
      const rn = rv < 0 ? -1 : rv;
      if (jn !== rn) {
        topDiffs++;
        if (!first) first = { topX: x, topY: y, topZ: z, underFluid, js: jn, rust: rn };
      }
    }
    totalTopDiffs += topDiffs;
    seedStats.topMaterialDiffs += topDiffs;

    totalChunks++;
    seedStats.chunks++;
    if (diffs || topDiffs) {
      bad.push(`${seed} ${cx},${cz} blockDiffs=${diffs} topMaterialDiffs=${topDiffs} first=${JSON.stringify(first)}`);
    }
    const biome = biomeForChunk(s, biomeSource, cx, cz);
    biomeCounts.set(biome, (biomeCounts.get(biome) || 0) + 1);
  }
  perSeed.push(seedStats);
}

const ok = bad.length === 0 && totalChunks >= 420;
const out = {
  chunksCompared: totalChunks,
  blockDiffs: totalDiffs,
  topMaterialSamples: totalChunks * 32,
  topMaterialDiffs: totalTopDiffs,
  changedBlocks: totalChanged,
  jsMsPerChunk: +(tJs / totalChunks).toFixed(3),
  rustMsPerChunk: +(tRust / totalChunks).toFixed(3),
  topJsMsPerSample: +(tTopJs / (totalChunks * 32)).toFixed(4),
  topRustMsPerSample: +(tTopRust / (totalChunks * 32)).toFixed(4),
  seeds: PLAN_SEEDS.length,
  biomes: [...biomeCounts.entries()].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, chunks: n })),
  scratchBytes: extrasTotal,
  perSeed,
  ok,
  failures: bad,
};
if (JSON_OUT) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(`surface-diff: ${totalChunks} chunks compared over ${PLAN_SEEDS.length} seeds and ` +
    `${biomeCounts.size} biomes, ${totalDiffs} blocks differ, ` +
    `${totalTopDiffs} top-material differences over ${out.topMaterialSamples} samples ` +
    `(${totalChanged} blocks changed by material rules)`);
  console.log(`surface-diff: material pass ${out.rustMsPerChunk} ms/chunk (Rust) vs ` +
    `${out.jsMsPerChunk} ms/chunk (JS); topMaterial ${out.topRustMsPerSample} vs ${out.topJsMsPerSample} ms/sample`);
  console.log('surface-diff: biomes: ' + [...biomeCounts.entries()]
    .sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, c]) => `${n} ${c}`).join(', '));
  if (bad.length) console.log(bad.slice(0, 20).join('\n'));
  console.log(ok ? 'PASS' : 'FAIL');
}
process.exit(ok ? 0 : 1);
