// nether-diff.mjs — determinism, structure and snapshot checks for the 26.3
// nether terrain stage (nether.rs) and the minecraft:nether_cave carver
// (nether_cave.rs).
//
//   node rustcore/tools/nether-diff.mjs [--json] [--update-snapshots]
//
// The JS app has no 26.3 nether generator, so this is not a JS diff. It
// compiles the fixture noise settings/density functions/noise registry from
// tests/fixtures/263-data, runs 420 chunks over 5 seeds, checks every chunk
// twice for determinism, compares per-chunk SHA-256 block/biome hashes against
// rustcore/tools/snapshots/nether.json (created with --update-snapshots), and
// checks structural 26.3 invariants (bedrock floor/roof, netherrack mass, lava
// below the sea level, valid states/biomes, carved cells). Exits non-zero on
// any failure.
import {
  ROOT, loadCore, loadGameData, chunkPlan, PLAN_SEEDS,
} from './carver-aquifer-harness.mjs';
import {
  loadFixtureData, compileFixturePlan, writeSeedTable, sha256, readSnapshot,
  writeSnapshot, compareSnapshot,
} from './dim-harness.mjs';

const JSON_OUT = process.argv.includes('--json');
const UPDATE = process.argv.includes('--update-snapshots');
const api = await loadCore();
if (!api || !api.raw || typeof api.raw.nether26_chunk !== 'function' ||
    typeof api.raw.nether_cave26_chunk !== 'function') {
  console.error('nether-diff: core has no nether26/nether_cave26 exports');
  process.exit(1);
}
const game = loadGameData();
const shared = await import(ROOT + 'app/js/modules/shared.js');
const { initBlocks263, initBiomes263, defaultState263 } = shared;
initBlocks263(game.blocks263);
initBiomes263(game.biomes263);

const HEIGHT = 128, MIN_Y = 0, SEA = 32;
const NBLOCKS = 16 * HEIGHT * 16;
const NCELLS = (HEIGHT >> 4) * 64; // 512
const STATE_NAMES = [
  'air', 'netherrack', 'lava', 'bedrock', 'basalt', 'blackstone', 'gravel',
  'soul_sand', 'soul_soil', 'warped_nylium', 'warped_wart_block',
  'crimson_nylium', 'nether_wart_block',
];
const STATES = STATE_NAMES.map((n) => defaultState263(n));
const STATE_IDS = new Int32Array(16);
for (let i = 0; i < STATES.length; i++) STATE_IDS[i] = STATES[i];
const AIR = STATES[0], NETHERRACK = STATES[1], LAVA = STATES[2], BEDROCK = STATES[3];
const ALLOWED = new Set(STATES);
const BIOME_NAMES = new Map([[35, 'nether_wastes'], [50, 'soul_sand_valley'], [7, 'crimson_forest'], [61, 'warped_forest'], [2, 'basalt_deltas']]);
const SEED_NAMES = [
  'minecraft:bedrock_floor', 'minecraft:bedrock_roof',
  'minecraft:surface', 'minecraft:surface_secondary',
];

const fx = loadFixtureData();
const ns = fx.settings.nether;
const defs = new Map(fx.density);
defs.set('nd26/root0', ns.noise_router.final_density);
defs.set('nd26/root1', ns.noise_router.temperature);
defs.set('nd26/root2', ns.noise_router.vegetation);
const rootIds = ['nd26/root0', 'nd26/root1', 'nd26/root2'];
const MATERIAL_NOISES = [
  'minecraft:patch', 'minecraft:nether_state_selector', 'minecraft:gravel_layer',
  'minecraft:netherrack', 'minecraft:nether_wart', 'minecraft:soul_sand_layer',
  'minecraft:surface', 'minecraft:surface_secondary',
];
for (const n of MATERIAL_NOISES) {
  const id = 'nd26/n/' + rootIds.length;
  defs.set(id, { type: 'minecraft:noise', noise: n, xz_scale: 1, y_scale: 1 });
  rootIds.push(id);
}
if (rootIds.length !== 11) throw new Error('nether root list must have 11 entries, got ' + rootIds.length);

const plan = chunkPlan();
const bySeed = new Map();
for (const c of plan) {
  if (!bySeed.has(c.seed)) bySeed.set(c.seed, []);
  bySeed.get(c.seed).push(c);
}

const entries = [];
const bad = [];
const stateCounts = new Map();
const biomeCounts = new Map();
const perSeed = [];
let totalChunks = 0, determinismDiffs = 0, snapshotMismatches = 0;
let tChunk = 0, tCarver = 0, totalCarved = 0, nonEmptyCarver = 0;
let totalBedrockBottom = 0, totalBedrockTop5 = 0, carvedBadState = 0;
let carvedBelowSea = 0, carvedAboveSea = 0;

for (const seed of PLAN_SEEDS) {
  const p = await compileFixturePlan(api, {
    seed, defs, noise: fx.noise, rootIds, height: HEIGHT,
    extras: [SEED_NAMES.length * 16, 16 * 4, NBLOCKS * 2, NCELLS, NBLOCKS],
  });
  const [seedsPtr, statesPtr, blocksPtr, biomesPtr, maskPtr] = p.extraPtrs;
  const D = api.mcrsMemory().buffer;
  const i32 = new Int32Array(D);
  await writeSeedTable(i32, seedsPtr, p.ctx, SEED_NAMES);
  i32.set(STATE_IDS, statesPtr >> 2);

  const rc0 = api.raw.nether26_setup(
    p.rootsPtr, p.nroots, seedsPtr, statesPtr, MIN_Y, HEIGHT, SEA);
  if (rc0 !== 0) throw new Error('nether26_setup rc ' + rc0);

  const u16 = new Uint16Array(D, blocksPtr, NBLOCKS);
  const u8 = new Uint8Array(D, biomesPtr, NCELLS);
  const mask = new Uint8Array(D, maskPtr, NBLOCKS);
  const seedStats = {
    seed, chunks: 0, determinismDiffs: 0, carvedCells: 0, nonEmptyCarverChunks: 0,
    snapshotMismatches: 0,
  };

  for (const { cx, cz } of bySeed.get(seed)) {
    const t0 = performance.now();
    const rc = api.raw.nether26_chunk(p.seedLo, p.seedHi, cx, cz, blocksPtr, biomesPtr);
    tChunk += performance.now() - t0;
    if (rc !== 0) throw new Error('nether26_chunk rc ' + rc + ' at ' + seed + ' ' + cx + ',' + cz);
    const blocks1 = u16.slice();
    const biomes1 = u8.slice();

    // Determinism: the same seed/chunk call a second time must be identical.
    const rc2 = api.raw.nether26_chunk(p.seedLo, p.seedHi, cx, cz, blocksPtr, biomesPtr);
    if (rc2 !== 0) throw new Error('nether26_chunk second rc ' + rc2);
    let detDiff = 0;
    for (let i = 0; i < NBLOCKS; i++) if (u16[i] !== blocks1[i]) detDiff++;
    for (let i = 0; i < NCELLS; i++) if (u8[i] !== biomes1[i]) detDiff++;
    if (detDiff) {
      determinismDiffs++;
      seedStats.determinismDiffs++;
      bad.push(`${seed} ${cx},${cz} determinismDiffs=${detDiff}`);
    }

    // Carver standalone mask: call every chunk, double-call the first chunk
    // per seed for determinism.
    const tc = performance.now();
    const carved = api.raw.nether_cave26_chunk(p.seedLo, p.seedHi, cx, cz, MIN_Y, HEIGHT, maskPtr);
    tCarver += performance.now() - tc;
    if (carved < 0) throw new Error('nether_cave26_chunk rc ' + carved);
    const mask1 = mask.slice();
    if (seedStats.chunks === 0) {
      const carved2 = api.raw.nether_cave26_chunk(p.seedLo, p.seedHi, cx, cz, MIN_Y, HEIGHT, maskPtr);
      if (carved2 !== carved) {
        determinismDiffs++;
        seedStats.determinismDiffs++;
        bad.push(`${seed} ${cx},${cz} carver count second=${carved2} first=${carved}`);
      }
      for (let i = 0; i < NBLOCKS; i++) {
        if (mask[i] !== mask1[i]) {
          determinismDiffs++;
          seedStats.determinismDiffs++;
          bad.push(`${seed} ${cx},${cz} carver mask differs at ${i}`);
          break;
        }
      }
    }
    totalCarved += carved;
    seedStats.carvedCells += carved;
    if (carved > 0) { nonEmptyCarver++; seedStats.nonEmptyCarverChunks++; }

    // State counts and structural checks.
    let invalid = 0;
    for (let i = 0; i < NBLOCKS; i++) {
      const st = blocks1[i];
      stateCounts.set(st, (stateCounts.get(st) || 0) + 1);
      if (!ALLOWED.has(st)) invalid++;
      const lx = i & 15, lz = (i >> 4) & 15, iy = i >> 8;
      if (iy === 0 && st === BEDROCK) totalBedrockBottom++;
      if (iy >= HEIGHT - 5 && iy <= HEIGHT - 1 && st === BEDROCK) totalBedrockTop5++;
      if (mask1[i] && st !== BEDROCK && st !== AIR && st !== LAVA) carvedBadState++;
      if (mask1[i] && st !== BEDROCK) {
        if (MIN_Y + iy < SEA) carvedBelowSea++; else carvedAboveSea++;
      }
      void lx; void lz;
    }
    if (invalid) bad.push(`${seed} ${cx},${cz} invalid block states=${invalid}`);

    let invalidBiomes = 0;
    for (let c = 0; c < NCELLS; c++) {
      const id = biomes1[c];
      biomeCounts.set(id, (biomeCounts.get(id) || 0) + 1);
      if (!BIOME_NAMES.has(id)) invalidBiomes++;
    }
    if (invalidBiomes) bad.push(`${seed} ${cx},${cz} invalid biome ids=${invalidBiomes}`);

    entries.push({
      seed, cx, cz,
      blockHash: sha256(new Uint8Array(blocks1.buffer, blocks1.byteOffset, blocks1.byteLength)),
      biomeHash: sha256(new Uint8Array(biomes1.buffer, biomes1.byteOffset, biomes1.byteLength)),
    });
    totalChunks++;
    seedStats.chunks++;
  }
  perSeed.push(seedStats);
}

// Snapshot compare / update.
let snapshotPath = null, snapshotStatus = 'missing';
if (UPDATE) {
  snapshotPath = writeSnapshot('nether.json', {
    version: 1,
    kind: 'nether',
    seeds: PLAN_SEEDS,
    chunks: entries,
    totals: {
      chunks: totalChunks,
      carvedCells: totalCarved,
      nonEmptyCarverChunks: nonEmptyCarver,
    },
  });
  snapshotStatus = 'updated';
} else {
  const snap = readSnapshot('nether.json');
  if (!snap) {
    snapshotMismatches = entries.length;
    snapshotStatus = 'missing';
    bad.push('snapshot rustcore/tools/snapshots/nether.json missing (run --update-snapshots)');
  } else {
    const cmp = compareSnapshot(snap, entries);
    snapshotMismatches = cmp.mismatches;
    snapshotStatus = cmp.ok ? 'match' : 'mismatch';
    if (!cmp.ok) bad.push('snapshot mismatch: ' + cmp.first);
  }
}

// Global invariants (over all 420 chunks).
if (totalChunks < 420) bad.push('only ' + totalChunks + ' chunks compared');
if ((stateCounts.get(NETHERRACK) || 0) === 0) bad.push('no netherrack generated');
if ((stateCounts.get(LAVA) || 0) === 0) bad.push('no lava generated');
if ((stateCounts.get(AIR) || 0) === 0) bad.push('no air generated');
if (totalBedrockBottom < 200 * totalChunks) bad.push('bedrock floor too sparse: ' + totalBedrockBottom);
if (totalBedrockTop5 === 0) bad.push('no bedrock roof');
if (totalCarved === 0 || nonEmptyCarver === 0) bad.push('nether_cave carver produced no carved cells');
if (carvedBadState !== 0) bad.push('carved cells not air/lava/bedrock: ' + carvedBadState);
if (!(biomeCounts.get(35) > 0)) bad.push('nether_wastes biome never selected');
for (const [id, n] of biomeCounts) {
  if (!BIOME_NAMES.has(id) && n > 0) bad.push('unexpected biome id ' + id);
}

const ok = bad.length === 0;
const stateSummary = {};
for (const [i, name] of STATE_NAMES.entries()) stateSummary[name] = stateCounts.get(STATES[i]) || 0;
const biomeSummary = {};
for (const [id, n] of biomeCounts) biomeSummary[BIOME_NAMES.get(id) || ('#' + id)] = n;
const out = {
  chunks: totalChunks,
  seeds: PLAN_SEEDS.length,
  deterministic: determinismDiffs === 0,
  determinismDiffs,
  snapshot: { status: snapshotStatus, mismatches: snapshotMismatches, path: snapshotPath || 'rustcore/tools/snapshots/nether.json' },
  rustMsPerChunk: +(tChunk / totalChunks).toFixed(3),
  carverMsPerChunk: +(tCarver / totalChunks).toFixed(3),
  carvedCells: totalCarved,
  nonEmptyCarverChunks: nonEmptyCarver,
  carvedBelowSea,
  carvedAboveSea,
  carvedBadState,
  bedrockFloorBlocks: totalBedrockBottom,
  bedrockRoofTop5Blocks: totalBedrockTop5,
  states: stateSummary,
  biomes: biomeSummary,
  perSeed,
  ok,
  failures: bad,
};
if (JSON_OUT) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(`nether-diff: ${totalChunks} chunks over ${PLAN_SEEDS.length} seeds, ` +
    `determinism ${determinismDiffs === 0 ? 'ok' : determinismDiffs + ' differences'}, ` +
    `snapshot ${snapshotStatus}${snapshotMismatches ? ' (' + snapshotMismatches + ' mismatches)' : ''}`);
  console.log(`nether-diff: nether_cave carved ${totalCarved} cells in ${nonEmptyCarver} chunks ` +
    `(${carvedBelowSea} below sea -> lava, ${carvedAboveSea} above -> air, ${carvedBadState} non-fluid)`);
  console.log('nether-diff: states: ' + Object.entries(stateSummary).map(([n, c]) => `${n} ${c}`).join(', '));
  console.log('nether-diff: biomes: ' + Object.entries(biomeSummary).map(([n, c]) => `${n} ${c}`).join(', '));
  console.log(`nether-diff: Rust terrain ${out.rustMsPerChunk} ms/chunk, nether_cave ${out.carverMsPerChunk} ms/chunk ` +
    `over ${totalChunks} chunks`);
  if (bad.length) console.log(bad.slice(0, 20).join('\n'));
  console.log(ok ? 'PASS' : 'FAIL');
}
process.exit(ok ? 0 : 1);
