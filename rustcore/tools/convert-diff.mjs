// convert-diff.mjs — Rust block-state conversion (convert26_chunk) vs the JS
// conversion in app/js/local/gen263.js, chunk for chunk.
//
//   node rustcore/tools/convert-diff.mjs [--json]
//
// The tool reads the real Java-server chunks from all three oracle captures
// (tests/fixtures/263-oracle-seed42.bin, seed0.bin and nofeat.bin: 296 full
// chunks) and builds additional raw chunks with the real generator on seeds
// 42, 0 and 263 (spawn 5x5 and far 4x4 per seed), so more than 400 full chunks
// are compared. Every chunk is converted twice: once with the Rust path
// (convertPath 'auto') and once with the JS reference (convertPath 'js').
// Every one of the 24 sections (4096 cells each) and the 256 biome columns are
// compared cell by cell, and the timing covers only the conversion call.
//
// Coverage: every block-state id present in the oracle captures is converted
// and compared (the tool reports how many distinct ids that is).
import fs from 'node:fs';

const ROOT = new URL('../../', import.meta.url).pathname;
const JSON_OUT = process.argv.includes('--json');
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(ROOT + 'app/mcrs/pkg/mcjs_core.wasm'));

const { loadMcrs } = await import(ROOT + 'app/mcrs/loader.js');
const { createGenerator263Adapter } = await import(ROOT + 'app/js/local/gen263.js');

const load = (p) => JSON.parse(fs.readFileSync(ROOT + p, 'utf8'));
const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');

const api = await loadMcrs();
if (!api || api.impl !== 'wasm' || !api.convert26) {
  console.error('convert-diff: core has no convert26 exports (' + (api && api.impl) + ')');
  process.exit(1);
}

function mk(seed, convertPath) {
  return createGenerator263Adapter({
    seed: String(seed), data, blocks263, biomes263, blocks18, biomes18,
    convertPath,
  });
}

const RUST = mk(42, 'auto');
const JS = mk(42, 'js');
if (!RUST.convertInfo || RUST.convertInfo.error) {
  console.error('convert-diff: Rust conversion not ready: ' + JSON.stringify(RUST.convertInfo));
  process.exit(1);
}
if (JS.convertInfo && JS.convertInfo.error !== 'js path selected') {
  console.error('convert-diff: JS reference did not select the JS path: ' + JSON.stringify(JS.convertInfo));
  process.exit(1);
}

let totalChunks = 0, totalBlockDiffs = 0, totalBiomeDiffs = 0;
let totalRustMs = 0, totalJsMs = 0;
let oracleChunks = 0, generatedChunks = 0;
const bad = [];
const captureStates = new Uint8Array(1 << 16);
const seenStates = new Uint8Array(1 << 16);

function compareChunk(raw, label, isCapture) {
  // Count every state id that appears in the compared input.
  for (let i = 0; i < raw.blocks.length; i++) {
    const v = raw.blocks[i];
    if (isCapture) captureStates[v] = 1;
    seenStates[v] = 1;
  }
  const t0 = performance.now();
  const outR = RUST._convertRaw(raw);
  totalRustMs += performance.now() - t0;
  const t1 = performance.now();
  const outJ = JS._convertRaw(raw);
  totalJsMs += performance.now() - t1;
  if (!outR || !outJ) {
    bad.push(`${label}: conversion returned null (rust=${!!outR} js=${!!outJ})`);
    return;
  }
  let blockDiffs = 0;
  let first = null;
  if (outR.sections.length !== outJ.sections.length) {
    bad.push(`${label}: section count ${outR.sections.length} != ${outJ.sections.length}`);
  } else {
    for (let s = 0; s < outR.sections.length; s++) {
      const a = outR.sections[s], b = outJ.sections[s];
      if (!a !== !b) {
        blockDiffs += 4096;
        if (!first) first = { section: s, rust: a ? 'array' : null, js: b ? 'array' : null };
        continue;
      }
      if (!a) continue;
      for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) {
          blockDiffs++;
          if (!first) first = { section: s, index: i, rust: a[i], js: b[i] };
        }
      }
    }
  }
  let biomeDiffs = 0;
  if (outR.biomes.length !== outJ.biomes.length) {
    biomeDiffs = 256;
  } else {
    for (let i = 0; i < outR.biomes.length; i++) {
      if (outR.biomes[i] !== outJ.biomes[i]) biomeDiffs++;
    }
  }
  totalChunks++;
  totalBlockDiffs += blockDiffs;
  totalBiomeDiffs += biomeDiffs;
  if (isCapture) oracleChunks++; else generatedChunks++;
  if (blockDiffs || biomeDiffs) {
    bad.push(`${label}: blockDiffs=${blockDiffs} biomeDiffs=${biomeDiffs} first=${JSON.stringify(first)}`);
  }
}

// ---- 1. real oracle captures: full Java chunks ---------------------------
function readOracle(name) {
  const bin = fs.readFileSync(ROOT + `tests/fixtures/263-oracle-${name}.bin`);
  if (bin.toString('ascii', 0, 8) !== 'MC263OR1') throw new Error('convert-diff: bad oracle magic ' + name);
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
    compareChunk({
      blocks, biomes, minY: -64, height: 384,
      structures: { starts: {}, References: {} },
    }, `${name} ${ci} @${x},${z}`, true);
    // compareChunk only reads the input; reuse the buffers (it does no copy).
    blocks.fill(0);
    biomes.fill(0);
  }
  if (o !== bin.length) throw new Error(`convert-diff: ${name} buffer mismatch (${o} != ${bin.length})`);
}
for (const name of ['seed42', 'seed0', 'nofeat']) readOracle(name);

// ---- 2. generated raw chunks (real generator output) ---------------------
for (const seed of [42, 0, 263]) {
  const adapter = seed === 42 ? RUST : mk(seed, 'auto');
  const rawGen = adapter._raw();
  const windows = [
    ['spawn', -2, -2, 2, 2],
    ['far', 137, -88, 140, -85],
  ];
  for (const [tag, x0, z0, x1, z1] of windows) {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const raw = rawGen.generateChunk(x, z);
        compareChunk(raw, `seed${seed} ${tag} ${x},${z}`, false);
      }
    }
  }
  if (adapter.convertInfo && adapter.convertInfo.error) {
    bad.push(`seed ${seed}: convert error ${adapter.convertInfo.error}`);
  }
}

let captureStateCount = 0, seenStateCount = 0;
for (let i = 0; i < captureStates.length; i++) if (captureStates[i]) captureStateCount++;
for (let i = 0; i < seenStates.length; i++) if (seenStates[i]) seenStateCount++;
if (!RUST.convertInfo.used) bad.push('Rust conversion never reported used');
if (RUST.convertInfo.error) bad.push('Rust conversion reported error: ' + RUST.convertInfo.error);
if (JS.convertInfo.used) bad.push('JS reference reported Rust used');
if (totalChunks < 400) bad.push(`only ${totalChunks} chunks compared (need at least 400)`);
if (captureStateCount === 0) bad.push('no block-state ids found in the captures');

const ok = bad.length === 0;
const out = {
  chunksCompared: totalChunks,
  oracleChunks,
  generatedChunks,
  blockDiffs: totalBlockDiffs,
  biomeDiffs: totalBiomeDiffs,
  captureStateIds: captureStateCount,
  comparedStateIds: seenStateCount,
  rustMsPerChunk: totalChunks ? +(totalRustMs / totalChunks).toFixed(3) : null,
  jsMsPerChunk: totalChunks ? +(totalJsMs / totalChunks).toFixed(3) : null,
  wasm: { convert: !!RUST.convertInfo.used, error: RUST.convertInfo.error || null },
  ok,
  failures: bad.slice(0, 40),
};
if (JSON_OUT) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(`convert-diff: ${totalChunks} chunks compared, ${totalBlockDiffs} blocks differ, ` +
    `${totalBiomeDiffs} biomes differ (${oracleChunks} oracle + ${generatedChunks} generated)`);
  console.log(`convert-diff: node convert ${out.rustMsPerChunk} ms/chunk (Rust) vs ` +
    `${out.jsMsPerChunk} ms/chunk (JS) over ${totalChunks} chunks`);
  console.log(`convert-diff: covered ${captureStateCount} block-state ids from the captures ` +
    `(${seenStateCount} distinct ids in all compared chunks)`);
  if (bad.length) console.log(bad.slice(0, 20).join('\n'));
  console.log(ok ? 'PASS' : 'FAIL');
}
process.exit(ok ? 0 : 1);
