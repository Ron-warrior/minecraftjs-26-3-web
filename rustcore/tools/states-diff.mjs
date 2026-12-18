// states-diff.mjs — prove the native 26.3 block-state model round-trips in
// Rust and JS, state for state and chunk for chunk.
//
//   node rustcore/tools/states-diff.mjs [--json]
//
// Checks:
//   1. all 35,723 global states decode -> encode back to the same id;
//   2. the required modern block palette exists and its property states
//      (stairs, slabs, logs, leaves, waterlogged) round-trip;
//   3. one synthetic full-height chunk containing every one of the 35,723
//      states is converted by Rust `convert26_native_chunk` and the JS native
//      copy: every cell must keep its exact raw state id, y stays in
//      -64..319, and the 24-section mask is identical;
//   4. all real Java oracle chunks (seed42, seed0, nofeat) and generated
//      chunks (seed 42) convert identically in Rust and JS, cell for cell and
//      biome for biome, with every raw state preserved.
//
// A missing block that does not exist in the 26.3 registry is reported as a
// registry note rather than silently invented (for example
// mossy_deepslate_bricks is not a 26.3 block; cracked_deepslate_bricks and
// cracked_deepslate_tiles are).
import fs from 'node:fs';

const ROOT = new URL('../../', import.meta.url).pathname;
const JSON_OUT = process.argv.includes('--json');
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(ROOT + 'app/mcrs/pkg/mcjs_core.wasm'));

const load = (p) => JSON.parse(fs.readFileSync(ROOT + p, 'utf8'));
const statesData = load('app/data/mc263-states.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
const genData = load('app/data/gen263.json');

const { decode, encode } = await import(ROOT + 'app/js/protocol/mc-states.js');
const { loadMcrs } = await import(ROOT + 'app/mcrs/loader.js');
const { createGenerator263Adapter } = await import(ROOT + 'app/js/local/gen263.js');

const api = await loadMcrs();
const bad = [];
const fail = (msg) => { bad.push(msg); };
const info = {};

// ---- 1. full state table round-trip --------------------------------------
const totalStates = statesData.states | 0;
info.registryStates = totalStates;
info.registryBlocks = blocks263.blocks.length;
if (totalStates !== 35723) fail(`expected 35,723 states, table says ${totalStates}`);
if (blocks263.blocks.length !== 1286) fail(`expected 1,286 blocks, table says ${blocks263.blocks.length}`);

let stateRoundTripBad = 0;
const stateToBlock = new Map();
for (let id = 0; id < totalStates; id++) {
  const d = decode(statesData, id);
  if (encode(statesData, d.block, d.combo) !== id) stateRoundTripBad++;
  let list = stateToBlock.get(d.block);
  if (!list) stateToBlock.set(d.block, (list = []));
  list.push(id);
}
if (stateRoundTripBad) fail(`${stateRoundTripBad} state ids did not decode/encode to the same id`);
info.stateRoundTrip = { checked: totalStates, failed: stateRoundTripBad };

// Required modern palette and property-bearing states.
const requiredBlocks = [
  'deepslate', 'cobbled_deepslate', 'polished_deepslate',
  'deepslate_bricks', 'deepslate_tiles', 'cracked_deepslate_bricks',
  'cracked_deepslate_tiles', 'chiseled_deepslate', 'infested_deepslate',
  'reinforced_deepslate',
  'deepslate_gold_ore', 'deepslate_iron_ore', 'deepslate_coal_ore',
  'deepslate_lapis_ore', 'deepslate_diamond_ore', 'deepslate_redstone_ore',
  'deepslate_emerald_ore', 'deepslate_copper_ore',
  'copper_ore', 'copper_block', 'amethyst_block', 'budding_amethyst',
  'tuff', 'calcite', 'dripstone_block', 'pointed_dripstone',
  'moss_block', 'moss_carpet', 'azalea', 'flowering_azalea',
  'sculk', 'sculk_vein', 'sculk_catalyst', 'sculk_sensor', 'sculk_shrieker',
  'oak_stairs', 'oak_slab', 'oak_log', 'oak_leaves', 'water',
];
const missingRequired = requiredBlocks.filter((n) => !stateToBlock.has(n));
if (missingRequired.length) fail(`missing required 26.3 blocks: ${missingRequired.join(', ')}`);
// These were explicitly named in the request; report registry truth if absent.
const notedAbsent = ['mossy_deepslate_bricks'].filter((n) => !stateToBlock.has(n));
info.registryNote = notedAbsent.length
  ? `not present in the 26.3 registry: ${notedAbsent.join(', ')} (cracked_deepslate_bricks/cracked_deepslate_tiles are present)`
  : null;

const propChecks = {};
for (const block of ['oak_stairs', 'oak_slab', 'oak_log', 'oak_leaves', 'water']) {
  const ids = stateToBlock.get(block) || [];
  let badCount = 0, combos = new Set(), waterlogged = 0;
  for (const id of ids) {
    const d = decode(statesData, id);
    if (encode(statesData, d.block, d.combo) !== id) badCount++;
    const key = JSON.stringify(d.combo);
    combos.add(key);
    if (d.combo.waterlogged !== undefined) waterlogged++;
  }
  propChecks[block] = { states: ids.length, combos: combos.size, waterlogged, failed: badCount };
  if (!ids.length || badCount) fail(`${block}: ${ids.length} states, ${badCount} round-trip failures`);
  if (block === 'oak_stairs' && combos.size < 2) fail('oak_stairs did not expose property combinations');
  if (block === 'oak_slab' && combos.size < 2) fail('oak_slab did not expose property combinations');
  if (block === 'oak_log' && combos.size < 2) fail('oak_log did not expose axis combinations');
  if (block === 'oak_leaves' && combos.size < 2) fail('oak_leaves did not expose property combinations');
  if (block === 'oak_leaves' && waterlogged === 0) fail('oak_leaves has no waterlogged states');
}
info.propertyStates = propChecks;

// ---- native bare air set (from the block registry) -----------------------
const airStateIds = new Uint8Array(totalStates);
let airCount = 0;
for (const b of blocks263.blocks) {
  if (b.name === 'air' || b.name === 'cave_air' || b.name === 'void_air') {
    for (let s = b.minStateId; s <= b.maxStateId; s++) { airStateIds[s] = 1; airCount++; }
  }
}
info.airStates = airCount;
if (!airCount) fail('no air states found in mc263-blocks.json');

// ---- adapters: Rust native conversion vs JS native copy ------------------
const adapterOpts = (convertPath) => ({
  seed: '42', data: genData, blocks263, biomes263, blocks18, biomes18, convertPath,
});
const RUST = createGenerator263Adapter(adapterOpts('auto'));
const JS = createGenerator263Adapter(adapterOpts('js'));

if (!RUST.nativeConvertInfo || !RUST.nativeConvertInfo.ready) {
  fail('Rust native conversion is not ready: ' + JSON.stringify(RUST.nativeConvertInfo));
}
if (!JS.nativeConvertInfo || !JS.nativeConvertInfo.ready) {
  if (JS.nativeConvertInfo && JS.nativeConvertInfo.error !== 'js path selected') {
    fail('JS reference did not select the JS path: ' + JSON.stringify(JS.nativeConvertInfo));
  }
}

function makeRaw(blocks, biomes) {
  return {
    blocks,
    biomes,
    minY: -64,
    height: 384,
    structures: { starts: {}, References: {} },
  };
}

function makeBiomes(seed = 0) {
  const b = new Uint8Array(24 * 64);
  for (let s = 0; s < 24; s++) for (let i = 0; i < 64; i++) b[s * 64 + i] = (seed + s * 7 + i) % 67;
  return b;
}

// Compare one chunk: Rust vs JS native, plus exact raw state preservation.
function compareChunk(raw, label, counts) {
  const outR = RUST._convertNativeRaw(raw);
  const outJ = JS._convertNativeRaw(raw);
  if (!outR || !outJ) {
    fail(`${label}: native conversion returned null (rust=${!!outR} js=${!!outJ})`);
    return;
  }
  if (!Array.isArray(outR.sections263) || outR.sections263.length !== 24) fail(`${label}: Rust section count ${outR.sections263 && outR.sections263.length} != 24`);
  if (!Array.isArray(outJ.sections263) || outJ.sections263.length !== 24) fail(`${label}: JS section count ${outJ.sections263 && outJ.sections263.length} != 24`);

  let expectedMask = 0;
  for (let i = 0; i < raw.blocks.length; i++) {
    const v = raw.blocks[i];
    if (!airStateIds[v]) expectedMask |= 1 << Math.floor(i / 4096);
  }
  let diffs = 0, exactBad = 0, presentCells = 0;
  let first = null;
  for (let s = 0; s < 24; s++) {
    const a = outR.sections263[s], b = outJ.sections263[s];
    if ((expectedMask & (1 << s)) === 0) {
      if (a || b) fail(`${label}: section ${s} should be null (all air), rust=${!!a} js=${!!b}`);
      continue;
    }
    if (!a || !b) { fail(`${label}: section ${s} missing (rust=${!!a} js=${!!b})`); diffs += 4096; continue; }
    for (let li = 0; li < 4096; li++) {
      const want = raw.blocks[s * 4096 + li];
      if (a[li] !== b[li]) { diffs++; if (!first) first = { section: s, li, rust: a[li], js: b[li] }; }
      if (a[li] !== want) { exactBad++; if (!first) first = { section: s, li, want, rust: a[li] }; }
      presentCells++;
    }
  }
  let biomeDiffs = 0;
  if (outR.biomes.length !== 256 || outJ.biomes.length !== 256) fail(`${label}: biome length is not 256`);
  else for (let i = 0; i < 256; i++) if (outR.biomes[i] !== outJ.biomes[i]) biomeDiffs++;
  if (!outR.biomes263 || !outJ.biomes263 || outR.biomes263.length !== 1536 || outJ.biomes263.length !== 1536) {
    fail(`${label}: native biome grid is not 1536 cells`);
  } else for (let i = 0; i < 1536; i++) if (outR.biomes263[i] !== outJ.biomes263[i]) biomeDiffs++;
  counts.chunks++;
  counts.cellDiffs += diffs;
  counts.exactBad += exactBad;
  counts.biomeDiffs += biomeDiffs;
  counts.cellsCompared += presentCells;
  counts.expectedSectionMask |= expectedMask;
  if (diffs || exactBad || biomeDiffs) {
    fail(`${label}: cellDiffs=${diffs} exactBad=${exactBad} biomeDiffs=${biomeDiffs} first=${JSON.stringify(first)}`);
  }
}

const counts = {
  chunks: 0, cellsCompared: 0, cellDiffs: 0, exactBad: 0, biomeDiffs: 0,
  expectedSectionMask: 0, oracleChunks: 0, generatedChunks: 0, syntheticChunks: 0,
};

// ---- 2. synthetic chunk with every state id in the registry --------------
// Raw layout is 24 sections x 4096 cells (y -64..319, section-major), exactly
// the 16*384*16 generation volume. Filling it sequentially puts every state
// id 0..35722 in the chunk; the remaining cells stay air (state 0).
{
  const blocks = new Uint16Array(16 * 384 * 16);
  for (let i = 0; i < blocks.length; i++) blocks[i] = i < totalStates ? i : 0;
  const raw = makeRaw(blocks, makeBiomes(3));
  const before = counts.chunks;
  compareChunk(raw, 'synthetic all-35723-states chunk', counts);
  counts.syntheticChunks += counts.chunks - before;
}
// A second chunk holding only air variants must yield 24 null sections.
{
  const blocks = new Uint16Array(16 * 384 * 16);
  const caveAir = (stateToBlock.get('cave_air') || [0])[0];
  const voidAir = (stateToBlock.get('void_air') || [0])[0];
  for (let i = 0; i < blocks.length; i++) blocks[i] = (i % 2) ? caveAir : voidAir;
  const raw = makeRaw(blocks, makeBiomes(5));
  compareChunk(raw, 'synthetic all-air chunk', counts);
  counts.syntheticChunks++;
}
// Full-height boundary chunk: one marker block in every section, including
// y=-64 (section 0) and y=319 (section 23), to prove all 24 sections convert.
{
  const blocks = new Uint16Array(16 * 384 * 16);
  const marker = (stateToBlock.get('deepslate') || [33774])[0];
  for (let s = 0; s < 24; s++) {
    blocks[s * 4096] = marker;                 // y = -64 + s*16, lx=0, lz=0
    blocks[s * 4096 + 4095] = marker;          // y = -64 + s*16 + 15, lx=15, lz=15
  }
  const raw = makeRaw(blocks, makeBiomes(9));
  const before = counts.chunks;
  compareChunk(raw, 'synthetic full-height -64..319 chunk', counts);
  counts.syntheticChunks += counts.chunks - before;
}

// ---- 3. real Java oracle captures -----------------------------------------
function readOracle(name) {
  const bin = fs.readFileSync(ROOT + `tests/fixtures/263-oracle-${name}.bin`);
  if (bin.toString('ascii', 0, 8) !== 'MC263OR1') throw new Error('states-diff: bad oracle magic ' + name);
  const count = bin.readUInt32LE(8);
  let o = 12;
  const blocks = new Uint16Array(16 * 384 * 16);
  const biomes = new Uint8Array(24 * 64);
  for (let ci = 0; ci < count; ci++) {
    const x = bin.readInt32LE(o); o += 4;
    const z = bin.readInt32LE(o); o += 4;
    for (let s = 0; s < 24; s++) {
      o += 4; // nonEmpty, fluids
      for (let i = 0; i < 4096; i++, o += 2) blocks[s * 4096 + i] = bin.readUInt16LE(o);
      for (let i = 0; i < 64; i++, o += 1) biomes[s * 64 + i] = bin[o];
    }
    const before = counts.chunks;
    compareChunk(makeRaw(blocks, biomes), `${name} ${ci} @${x},${z}`, counts);
    counts.oracleChunks += counts.chunks - before;
    blocks.fill(0);
    biomes.fill(0);
  }
  if (o !== bin.length) fail(`${name}: buffer length mismatch (${o} != ${bin.length})`);
}
for (const name of ['seed42', 'seed0', 'nofeat']) {
  if (!fs.existsSync(ROOT + `tests/fixtures/263-oracle-${name}.bin`)) {
    fail(`missing oracle capture ${name}`);
    continue;
  }
  readOracle(name);
}

// ---- 4. generated chunks (seed 42) ---------------------------------------
{
  const rawGen = RUST._raw();
  const coords = [[0, 0], [1, 0], [0, 1], [-1, -1]];
  for (const [x, z] of coords) {
    const before = counts.chunks;
    const raw = rawGen.generateChunk(x, z);
    compareChunk(raw, `generated seed42 ${x},${z}`, counts);
    counts.generatedChunks += counts.chunks - before;
  }
}

if (!RUST.nativeConvertInfo || !RUST.nativeConvertInfo.used) {
  fail('Rust native conversion never reported used');
}
if (RUST.nativeConvertInfo && RUST.nativeConvertInfo.error) {
  fail('Rust native conversion error: ' + RUST.nativeConvertInfo.error);
}

const sectionsCovered = [...Array(24).keys()].filter((s) => counts.expectedSectionMask & (1 << s));
counts.sectionsCovered = sectionsCovered;
info.nativeConversion = {
  rustReady: !!(RUST.nativeConvertInfo && RUST.nativeConvertInfo.ready),
  rustUsed: !!(RUST.nativeConvertInfo && RUST.nativeConvertInfo.used),
  jsFallbackReady: !!(JS.nativeConvertInfo && JS.nativeConvertInfo.error === 'js path selected'),
  chunks: counts.chunks,
  syntheticChunks: counts.syntheticChunks,
  oracleChunks: counts.oracleChunks,
  generatedChunks: counts.generatedChunks,
  cellsCompared: counts.cellsCompared,
  cellDiffs: counts.cellDiffs,
  exactStateDiffs: counts.exactBad,
  biomeDiffs: counts.biomeDiffs,
  sectionsCovered,
  sectionMask: '0x' + (counts.expectedSectionMask >>> 0).toString(16),
  yRange: [-64, 319],
};
if (counts.chunks < 296) fail(`only ${counts.chunks} chunks converted (expected the 3 oracle captures at least)`);
if (counts.oracleChunks < 296) fail(`only ${counts.oracleChunks} oracle chunks compared (expected 296)`);
if (counts.generatedChunks < 1) fail('no generated chunks compared');
if (sectionsCovered.length !== 24) fail(`only sections ${sectionsCovered.join(',')} covered, expected 0..23`);

const ok = bad.length === 0;
const out = {
  ok,
  statesChecked: totalStates,
  stateRoundTripFailures: stateRoundTripBad,
  requiredBlocks: requiredBlocks.length,
  missingRequired,
  registryNote: info.registryNote,
  airStates: info.airStates,
  propertyStates: propChecks,
  nativeConversion: info.nativeConversion,
  failures: bad.slice(0, 40),
};
if (JSON_OUT) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(`states-diff: ${totalStates} states decode/encode (${stateRoundTripBad} failures), ` +
    `${requiredBlocks.length} required blocks present${missingRequired.length ? ', missing ' + missingRequired.join(',') : ''}`);
  if (info.registryNote) console.log(`states-diff: registry note — ${info.registryNote}`);
  console.log(`states-diff: property states — ` +
    Object.entries(propChecks).map(([k, v]) => `${k}:${v.states}(${v.combos} combos,${v.waterlogged} waterlogged)`).join(', '));
  console.log(`states-diff: native Rust vs JS on ${counts.chunks} chunks ` +
    `(${counts.syntheticChunks} synthetic + ${counts.oracleChunks} oracle + ${counts.generatedChunks} generated), ` +
    `${counts.cellsCompared} cells compared, ${counts.cellDiffs} Rust/JS diffs, ` +
    `${counts.exactBad} exact-state diffs, ${counts.biomeDiffs} biome diffs, ` +
    `sections ${counts.sectionsCovered.join(',')}`);
  if (bad.length) console.log(bad.slice(0, 20).join('\n'));
  console.log(ok ? 'PASS' : 'FAIL');
}
process.exit(ok ? 0 : 1);
