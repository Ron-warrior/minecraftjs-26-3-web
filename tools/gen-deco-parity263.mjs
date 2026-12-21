#!/usr/bin/env node
// Regenerate tests/fixtures/263-deco-parity.json (golden decorated-chunk hashes).
//
// The hash definition and chunk list mirror tests/test-worldgen-parity.mjs:
// FNV-1a over the 24 section arrays (native 263 state ids mapped back through
// the legacy state table) and the biome array (mapped back through the legacy
// biome table), using one adapter per seed over the fixture's chunk order.
//
// Usage:
//   node tools/gen-deco-parity263.mjs          rewrite the fixture
//   node tools/gen-deco-parity263.mjs --check  exit 1 when the fixture is stale
import fs from 'node:fs';

const ROOT = process.cwd() + '/';
const FIXTURE = 'tests/fixtures/263-deco-parity.json';
const CHECK = process.argv.includes('--check');
const NOTE = 'Golden decorated-chunk hashes regenerated 2026-12-21 after item 13 real 26.3 TemplateFeature/FossilFeature placement (wasm density path).';

const load = (p) => JSON.parse(fs.readFileSync(ROOT + p, 'utf8'));
const tables = {
  data: load('app/data/gen263.json'),
  blocks263: load('app/data/mc263-blocks.json'),
  biomes263: load('app/data/mc263-biomes.json'),
  blocks18: load('app/data/blocks.json'),
  biomes18: load('app/data/biomes.json'),
};
const wasmFile = fs.existsSync(ROOT + 'app/mcrs/pkg/mcjs_core.wasm')
  ? 'app/mcrs/pkg/mcjs_core.wasm' : 'app/mcrs/pkg/mcrs_core.wasm';
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(ROOT + wasmFile));

const { createGenerator263Adapter, buildStateTable, buildBiomeMap } = await import(pathToUrl(ROOT + 'app/js/local/gen263.js'));
const { table: legacyCellTable } = buildStateTable(tables.blocks263, tables.blocks18);
const biomeLegacy = buildBiomeMap(tables.biomes18, tables.biomes263);

function pathToUrl(p) {
  return new URL('file://' + p).href;
}

function decoHash(ch) {
  let h = 0x811c9dc5;
  const mix = (v) => { h = Math.imul(h ^ (v & 0xffff), 16777619) >>> 0; };
  const native = Array.isArray(ch.sections263);
  const secs = native ? ch.sections263 : ch.sections;
  for (let s = 0; s < 24; s++) {
    const sec = secs && secs[s];
    if (!sec) { h = Math.imul(h ^ 0xffff, 16777619) >>> 0; continue; }
    for (let i = 0; i < sec.length; i++) mix(native ? legacyCellTable[sec[i]] : sec[i]);
  }
  for (let i = 0; i < ch.biomes.length; i++) mix(native ? biomeLegacy(ch.biomes[i]) : ch.biomes[i]);
  return h >>> 0;
}

// Same spiral and seeds as tests/test-worldgen-parity.mjs.
function chunksFor(seedIndex, count) {
  const out = [];
  let r = 0;
  const offsets = [[-137, 219], [311, -88], [0, 0]];
  const [ox, oz] = offsets[seedIndex];
  while (out.length < count) {
    for (let x = -r; x <= r && out.length < count; x++) {
      for (let z = -r; z <= r && out.length < count; z++) {
        if (r > 0 && Math.max(Math.abs(x), Math.abs(z)) !== r) continue;
        out.push([x + ox, z + oz]);
      }
    }
    r++;
  }
  return out;
}

const fixture = load(FIXTURE);
const seeds = [42, 0, 263];
const perSeed = [67, 67, 66];
if (!Array.isArray(fixture.seeds) || fixture.seeds.length !== seeds.length) {
  console.error('bad fixture: seeds[] does not have 3 entries');
  process.exit(2);
}

let stale = 0;
for (let si = 0; si < seeds.length; si++) {
  const expected = chunksFor(si, perSeed[si]);
  const entry = fixture.seeds[si];
  if (entry.seed !== seeds[si]) {
    console.error(`bad fixture: seeds[${si}] is ${entry.seed}, expected ${seeds[si]}`);
    process.exit(2);
  }
  if (!Array.isArray(entry.chunks) || entry.chunks.length !== expected.length) {
    console.error(`bad fixture: seed ${seeds[si]} has ${entry.chunks?.length} chunks, expected ${expected.length}`);
    process.exit(2);
  }
  for (let i = 0; i < expected.length; i++) {
    const c = entry.chunks[i];
    if (!c || c.cx !== expected[i][0] || c.cz !== expected[i][1]) {
      console.error(`bad fixture order: seed ${seeds[si]} chunk ${i} is ${c?.cx},${c?.cz}, expected ${expected[i].join(',')}`);
      process.exit(2);
    }
  }

  const gen = createGenerator263Adapter({ seed: String(seeds[si]), ...tables, densityPath: 'wasm' });
  const changed = [];
  for (const c of entry.chunks) {
    const h = decoHash(gen.genChunk(c.cx, c.cz));
    if (h !== c.h) changed.push({ cx: c.cx, cz: c.cz, old: c.h, h });
  }
  stale += changed.length;
  console.log(`seed ${seeds[si]}: ${entry.chunks.length} chunks, ${changed.length} changed`);
  for (const c of changed) console.log(`  (${c.cx}, ${c.cz}) ${c.old} -> ${c.h}`);
  if (!CHECK) for (const c of changed) {
    const hit = entry.chunks.find((x) => x.cx === c.cx && x.cz === c.cz);
    hit.h = c.h;
  }
}

if (CHECK) {
  console.log(stale === 0 ? `up to date (${FIXTURE})` : `stale: ${stale} chunk hashes differ (${FIXTURE})`);
  process.exit(stale === 0 ? 0 : 1);
}
fixture.version = 1;
fixture.note = NOTE;
fs.writeFileSync(ROOT + FIXTURE, JSON.stringify(fixture) + '\n');
console.log(`wrote ${FIXTURE}: ${stale} hash(es) updated`);
