// end-diff.mjs — determinism, structure and snapshot checks for the 26.3 end
// terrain stage (end.rs).
//
//   node rustcore/tools/end-diff.mjs [--json] [--update-snapshots]
//
// The JS app has no 26.3 end generator and 26.3 end biomes list no carvers
// (`"carvers": []`), so this is not a JS diff and has no carver stage. It
// compiles the fixture `minecraft:end/base_3d_noise` old_blended_noise density
// from tests/fixtures/263-data, runs 420 chunks over 5 seeds, checks every
// chunk twice for determinism, compares per-chunk SHA-256 block/biome hashes
// against rustcore/tools/snapshots/end.json (created with --update-snapshots),
// and checks structure: main island near the origin, outer islands in far
// chunks, air at high y, end_stone/air only, end biome ids. Exits non-zero on
// any failure.
import {
  ROOT, loadCore, loadGameData, chunkPlan, PLAN_SEEDS,
} from './carver-aquifer-harness.mjs';
import {
  loadFixtureData, compileFixturePlan, sha256, readSnapshot, writeSnapshot,
  compareSnapshot,
} from './dim-harness.mjs';

const JSON_OUT = process.argv.includes('--json');
const UPDATE = process.argv.includes('--update-snapshots');
const api = await loadCore();
if (!api || !api.raw || typeof api.raw.end26_chunk !== 'function') {
  console.error('end-diff: core has no end26 exports');
  process.exit(1);
}
const game = loadGameData();
const shared = await import(ROOT + 'app/js/modules/shared.js');
const { initBlocks263, initBiomes263, defaultState263 } = shared;
initBlocks263(game.blocks263);
initBiomes263(game.biomes263);

const HEIGHT = 128, MIN_Y = 0;
const NBLOCKS = 16 * HEIGHT * 16;
const NCELLS = (HEIGHT >> 4) * 64; // 512
const AIR = defaultState263('air');
const END_STONE = defaultState263('end_stone');
const MAIN_BIOME = 58; // the_end
const OUTER_BIOMES = new Set([18, 19, 45, 17]); // end_highlands, end_midlands, small_end_islands, end_barrens
const BIOME_NAMES = new Map([
  [58, 'the_end'], [18, 'end_highlands'], [19, 'end_midlands'],
  [45, 'small_end_islands'], [17, 'end_barrens'],
]);

const fx = loadFixtureData();
const defs = fx.density;
const rootIds = ['minecraft:end/base_3d_noise'];

const plan = chunkPlan();
const bySeed = new Map();
for (const c of plan) {
  if (!bySeed.has(c.seed)) bySeed.set(c.seed, []);
  bySeed.get(c.seed).push(c);
}

const entries = [];
const bad = [];
const biomeCounts = new Map();
const perSeed = [];
let totalChunks = 0, determinismDiffs = 0, snapshotMismatches = 0;
let tChunk = 0, totalEndStone = 0, totalAir = 0;
let mainOriginEndStone = 0, mainOriginChunks = 0;
let farChunks = 0, farChunksWithEndStone = 0, farEndStoneCells = 0;
let highYTotal = 0, highYNonAir = 0;
let mainBiomeGood = 0, farOuterBiomeCells = 0;

for (const seed of PLAN_SEEDS) {
  const p = await compileFixturePlan(api, {
    seed, defs, noise: fx.noise, rootIds, height: HEIGHT,
    extras: [NBLOCKS * 2, NCELLS],
  });
  const [blocksPtr, biomesPtr] = p.extraPtrs;
  const D = api.mcrsMemory().buffer;
  const rc0 = api.raw.end26_setup(p.seedLo, p.seedHi, p.plan.roots[0], END_STONE, AIR);
  if (rc0 !== 0) throw new Error('end26_setup rc ' + rc0);

  const u16 = new Uint16Array(D, blocksPtr, NBLOCKS);
  const u8 = new Uint8Array(D, biomesPtr, NCELLS);
  const seedStats = {
    seed, chunks: 0, determinismDiffs: 0, endStone: 0, air: 0,
    mainOriginEndStone: 0, farChunksWithEndStone: 0, snapshotMismatches: 0,
  };

  for (const { cx, cz } of bySeed.get(seed)) {
    const t0 = performance.now();
    const rc = api.raw.end26_chunk(cx, cz, blocksPtr, biomesPtr);
    tChunk += performance.now() - t0;
    if (rc !== 0) throw new Error('end26_chunk rc ' + rc + ' at ' + seed + ' ' + cx + ',' + cz);
    const blocks1 = u16.slice();
    const biomes1 = u8.slice();

    // Determinism: the same seed/chunk call a second time must be identical.
    const rc2 = api.raw.end26_chunk(cx, cz, blocksPtr, biomesPtr);
    if (rc2 !== 0) throw new Error('end26_chunk second rc ' + rc2);
    let detDiff = 0;
    for (let i = 0; i < NBLOCKS; i++) if (u16[i] !== blocks1[i]) detDiff++;
    for (let i = 0; i < NCELLS; i++) if (u8[i] !== biomes1[i]) detDiff++;
    if (detDiff) {
      determinismDiffs++;
      seedStats.determinismDiffs++;
      bad.push(`${seed} ${cx},${cz} determinismDiffs=${detDiff}`);
    }

    let invalid = 0, endStone = 0, air = 0, highNonAir = 0, highCount = 0;
    for (let i = 0; i < NBLOCKS; i++) {
      const st = blocks1[i];
      if (st === END_STONE) endStone++;
      else if (st === AIR) air++;
      else invalid++;
      const iy = i >> 8;
      if (iy >= 112) {
        highCount++;
        if (st !== AIR) highNonAir++;
      }
    }
    totalEndStone += endStone;
    totalAir += air;
    totalChunks++;
    seedStats.chunks++;
    seedStats.endStone += endStone;
    seedStats.air += air;
    highYTotal += highCount;
    highYNonAir += highNonAir;
    if (invalid) bad.push(`${seed} ${cx},${cz} invalid block states=${invalid}`);

    const isOrigin = cx === 0 && cz === 0;
    if (isOrigin) {
      mainOriginChunks++;
      mainOriginEndStone += endStone;
      seedStats.mainOriginEndStone = endStone;
      if (endStone === 0) bad.push(`${seed} origin chunk (0,0) has no end_stone`);
    }
    const centerX = cx * 16 + 8, centerZ = cz * 16 + 8;
    const far = Math.hypot(centerX, centerZ) > 1000;
    if (far) {
      farChunks++;
      farEndStoneCells += endStone;
      if (endStone > 0) { farChunksWithEndStone++; seedStats.farChunksWithEndStone++; }
    }

    let invalidBiomes = 0, mainCells = 0, outerCells = 0;
    for (let c = 0; c < NCELLS; c++) {
      const id = biomes1[c];
      biomeCounts.set(id, (biomeCounts.get(id) || 0) + 1);
      if (!BIOME_NAMES.has(id)) invalidBiomes++;
      if (id === MAIN_BIOME) mainCells++;
      if (OUTER_BIOMES.has(id)) outerCells++;
    }
    if (invalidBiomes) bad.push(`${seed} ${cx},${cz} invalid biome ids=${invalidBiomes}`);
    if (isOrigin) {
      if (mainCells === 0) bad.push(`${seed} origin chunk has no the_end biome`);
      else mainBiomeGood++;
    }
    if (far) farOuterBiomeCells += outerCells;

    entries.push({
      seed, cx, cz,
      blockHash: sha256(new Uint8Array(blocks1.buffer, blocks1.byteOffset, blocks1.byteLength)),
      biomeHash: sha256(new Uint8Array(biomes1.buffer, biomes1.byteOffset, biomes1.byteLength)),
    });
  }
  perSeed.push(seedStats);
}

// Snapshot compare / update.
let snapshotPath = null, snapshotStatus = 'missing';
if (UPDATE) {
  snapshotPath = writeSnapshot('end.json', {
    version: 1,
    kind: 'end',
    seeds: PLAN_SEEDS,
    chunks: entries,
    totals: {
      chunks: totalChunks,
      endStone: totalEndStone,
      air: totalAir,
      farChunksWithEndStone,
    },
  });
  snapshotStatus = 'updated';
} else {
  const snap = readSnapshot('end.json');
  if (!snap) {
    snapshotMismatches = entries.length;
    snapshotStatus = 'missing';
    bad.push('snapshot rustcore/tools/snapshots/end.json missing (run --update-snapshots)');
  } else {
    const cmp = compareSnapshot(snap, entries);
    snapshotMismatches = cmp.mismatches;
    snapshotStatus = cmp.ok ? 'match' : 'mismatch';
    if (!cmp.ok) bad.push('snapshot mismatch: ' + cmp.first);
  }
}

// Global structural invariants (over all 420 chunks).
if (totalChunks < 420) bad.push('only ' + totalChunks + ' chunks compared');
if (totalEndStone === 0) bad.push('no end_stone generated');
if (mainOriginChunks === 0 || mainOriginEndStone === 0) bad.push('no main island end_stone near origin');
if (farChunks === 0) bad.push('chunk plan has no far chunks');
if (farChunksWithEndStone === 0) bad.push('no outer island end_stone in far chunks (distance > 1000)');
if (highYTotal > 0 && highYNonAir / highYTotal > 0.1) {
  bad.push('air does not dominate y>=112: ' + highYNonAir + '/' + highYTotal + ' non-air');
}
if (mainBiomeGood === 0) bad.push('the_end biome not selected in origin chunks');
if (farOuterBiomeCells === 0) bad.push('no outer end biome in far chunks');

const ok = bad.length === 0;
const biomeSummary = {};
for (const [id, n] of biomeCounts) biomeSummary[BIOME_NAMES.get(id) || ('#' + id)] = n;
const out = {
  chunks: totalChunks,
  seeds: PLAN_SEEDS.length,
  deterministic: determinismDiffs === 0,
  determinismDiffs,
  snapshot: { status: snapshotStatus, mismatches: snapshotMismatches, path: snapshotPath || 'rustcore/tools/snapshots/end.json' },
  rustMsPerChunk: +(tChunk / totalChunks).toFixed(3),
  endStoneBlocks: totalEndStone,
  airBlocks: totalAir,
  mainOriginEndStone,
  mainOriginChunks,
  farChunks,
  farChunksWithEndStone,
  farEndStoneCells,
  highYNonAir,
  highYTotal,
  biomes: biomeSummary,
  carvers: 'none (26.3 end biomes list carvers: [])',
  perSeed,
  ok,
  failures: bad,
};
if (JSON_OUT) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(`end-diff: ${totalChunks} chunks over ${PLAN_SEEDS.length} seeds, ` +
    `determinism ${determinismDiffs === 0 ? 'ok' : determinismDiffs + ' differences'}, ` +
    `snapshot ${snapshotStatus}${snapshotMismatches ? ' (' + snapshotMismatches + ' mismatches)' : ''}`);
  console.log(`end-diff: ${totalEndStone} end_stone, ${totalAir} air; origin chunks ` +
    `${mainOriginEndStone} end_stone / ${mainOriginChunks} chunks; far chunks with end_stone ` +
    `${farChunksWithEndStone}/${farChunks} (${farEndStoneCells} blocks); y>=112 non-air ` +
    `${highYNonAir}/${highYTotal}`);
  console.log('end-diff: biomes: ' + Object.entries(biomeSummary).map(([n, c]) => `${n} ${c}`).join(', '));
  console.log(`end-diff: Rust terrain ${out.rustMsPerChunk} ms/chunk over ${totalChunks} chunks; ` +
    `carvers: ${out.carvers}`);
  if (bad.length) console.log(bad.slice(0, 20).join('\n'));
  console.log(ok ? 'PASS' : 'FAIL');
}
process.exit(ok ? 0 : 1);
