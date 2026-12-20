// test-worldgen-parity.mjs — WASM density path vs JS density path, byte for byte.
//
// The 26.3 terrain stage can run on the mcrs WASM core (flat op array, corner
// grid interpolation) or on the original JS samplers. Both must produce the
// exact same chunk: same block states in every section, same biomes, same
// density floats. This test walks 200 chunks over three seeds (positive and
// negative coordinates), compares the section arrays and biome arrays
// directly, checks the raw density volume bit for bit on a sample, and checks
// a few fully decorated chunks.
//
// It also proves the fallback: a generator built with densityPath 'js' still
// generates, and the wasm generator reports that the WASM path ran.
import fs from 'node:fs';
import path from 'node:path';
import { loadMcrs } from '../app/mcrs/loader.js';
import { createGenerator263Adapter, buildStateTable, buildBiomeMap } from '../app/js/local/gen263.js';

const ROOT = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(ROOT + p, 'utf8'));
const tables = {
  data: load('app/data/gen263.json'),
  blocks263: load('app/data/mc263-blocks.json'),
  biomes263: load('app/data/mc263-biomes.json'),
  blocks18: load('app/data/blocks.json'),
  biomes18: load('app/data/biomes.json'),
};

let pass = 0, fail = 0;
const bad = [];
const chk = (name, ok, extra) => {
  if (ok) pass++;
  else { fail++; bad.push(name + (extra ? ' :: ' + extra : '')); }
};

// Load the shipped core exactly the way the page does (bytes -> instantiate).
const wasmBytes = new Uint8Array(fs.readFileSync(ROOT + (fs.existsSync('app/mcrs/pkg/mcjs_core.wasm') ? 'app/mcrs/pkg/mcjs_core.wasm' : 'app/mcrs/pkg/mcrs_core.wasm')));
globalThis.__MCRS_WASM_BYTES__ = wasmBytes;
const api = await loadMcrs();
chk('wasm-core-loaded', api.impl === 'wasm' && typeof api.d263Chunk === 'function', api.impl);
if (api.impl !== 'wasm') {
  console.log(`worldgen-parity: ${pass} passed, ${fail} failed`);
  console.log(bad.join('\n'));
  process.exit(1);
}

// 200 chunks over three seeds: a spiral with an offset, so both signs of x/z
// and chunk borders are covered. 67 + 67 + 66.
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

const seeds = [42, 0, 263];
const perSeed = [67, 67, 66];
let totalChunks = 0;
let tWasm = 0, tJs = 0;
const featureSteps = new Set();
const featureStepsWrote = new Set();
const golden = JSON.parse(fs.readFileSync(ROOT + 'tests/fixtures/263-deco-parity.json', 'utf8'));

// FNV-1a over the 24 section arrays and the biome array, same as the golden
// fixture generator (tools/gen-deco-parity263.mjs). Native state/biome ids are
// mapped back through the same legacy tables so the fixture stays valid.
const { table: legacyCellTable } = buildStateTable(tables.blocks263, tables.blocks18);
const biomeLegacy = buildBiomeMap(tables.biomes18, tables.biomes263);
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

for (let si = 0; si < seeds.length; si++) {
  const seed = String(seeds[si]);
  const featureProf = { byKey: new Map() };
  const wasmGen = createGenerator263Adapter({ seed, ...tables, densityPath: 'wasm', featureProf });
  const jsGen = createGenerator263Adapter({ seed, ...tables, densityPath: 'js' });
  const info = wasmGen._raw().densityInfo;
  chk(`seed-${seed}-wasm-plan`, !!info && info.ops > 0 && !info.error, JSON.stringify(info));

  const list = chunksFor(si, perSeed[si]);
  let sectionDiffs = 0, biomeDiffs = 0, firstDiff = null;
  let climateJs = false, biomeJs = false;
  for (const [cx, cz] of list) {
    let a, b;
    let t0 = Date.now();
    a = wasmGen.genChunkBase(cx, cz);
    tWasm += Date.now() - t0;
    t0 = Date.now();
    b = jsGen.genChunkBase(cx, cz);
    tJs += Date.now() - t0;
    totalChunks++;
    const raw = wasmGen._raw();
    if (!raw.densityInfo.used) break;
    if (!raw.climateInfo.used) climateJs = true;
    if (!raw.biomeInfo.used) biomeJs = true;
    const aSecs = a.sections263, bSecs = b.sections263;
    if ((!aSecs || !bSecs) && !wasmGen._raw().densityInfo.used) break;
    for (let s = 0; s < 24; s++) {
      const A = aSecs && aSecs[s], B = bSecs && bSecs[s];
      if (!A && !B) continue;
      if (!!A !== !!B || A.length !== B.length) { sectionDiffs++; if (!firstDiff) firstDiff = { cx, cz, s, why: 'shape' }; continue; }
      for (let i = 0; i < A.length; i++) {
        if (A[i] !== B[i]) { sectionDiffs++; if (!firstDiff) firstDiff = { cx, cz, s, i, wasm: A[i], js: B[i] }; break; }
      }
    }
    if (a.biomes.length !== b.biomes.length) { biomeDiffs++; firstDiff = firstDiff || { cx, cz, why: 'biome-shape' }; }
    const nb = Math.min(a.biomes.length, b.biomes.length);
    for (let i = 0; i < nb; i++) {
      if (a.biomes[i] !== b.biomes[i]) { biomeDiffs++; if (!firstDiff) firstDiff = { cx, cz, biome: i, wasm: a.biomes[i], js: b.biomes[i] }; break; }
    }
  }
  chk(`seed-${seed}-climate-roots-on-wasm`, !climateJs);
  chk(`seed-${seed}-biome-search-on-wasm`, !biomeJs);
  chk(`seed-${seed}-terrain-parity-${list.length}`, sectionDiffs === 0, `sectionDiffs=${sectionDiffs} ${JSON.stringify(firstDiff)}`);
  chk(`seed-${seed}-biome-parity-${list.length}`, biomeDiffs === 0, `biomeDiffs=${biomeDiffs}`);

  // Raw density volume, bit for bit, on two chunks near the negative border.
  const root = jsGen._raw().ctx.sampler('minecraft:overworld/final_density');
  const g = jsGen._raw();
  let densityDiffs = 0, densityPoints = 0;
  for (const [cx, cz] of [[-3, 5], [1, -2]]) {
    g.ctx.chunkX = cx; g.ctx.chunkZ = cz; g.ctx.minY = g.minY; g.ctx.height = g.height;
    g.ctx.epoch = (g.ctx.epoch | 0) + 1;
    const vol = wasmGen._raw()._densityVolume(cx, cz);
    chk(`seed-${seed}-density-fill-${cx},${cz}`, vol && wasmGen._raw().densityInfo.used);
    if (!vol) continue;
    for (let i = 0; i < g.height; i++) {
      for (let lz = 0; lz < 16; lz++) {
        for (let lx = 0; lx < 16; lx++) {
          const w = vol[(i << 8) | (lz << 4) | lx];
          const j = root.sample(g.ctx, cx * 16 + lx, g.minY + i, cz * 16 + lz);
          densityPoints++;
          if (!Object.is(w, j)) densityDiffs++;
        }
      }
    }
  }
  chk(`seed-${seed}-density-bit-equal`, densityDiffs === 0, `diffs=${densityDiffs}/${densityPoints}`);

  // Fully decorated chunks: every feature step, every chunk of the seed,
  // every section cell and every biome cell compared. The feature profiler
  // records which generation steps actually ran and wrote blocks.
  let decoDiffs = 0, decoFirst = null, decoBiomeDiffs = 0, decoBiomeFirst = null;
  const tDeco0 = Date.now();
  // The JS-path comparison runs on a short prefix (it doubles the whole
  // feature pass); the golden hash below covers every chunk of the seed.
  const jsCompare = list.slice(0, 3);
  for (const [cx, cz] of list) {
    const a = wasmGen.genChunk(cx, cz);
    const goldenHit = golden.seeds[si].chunks.find((g) => g.cx === cx && g.cz === cz);
    if (!goldenHit) { decoDiffs++; decoFirst = decoFirst || { cx, cz, why: 'golden-missing' }; continue; }
    const h = decoHash(a);
    if (h !== goldenHit.h) { decoDiffs++; if (!decoFirst) decoFirst = { cx, cz, wasm: h, golden: goldenHit.h }; }
    if (!jsCompare.some(([x, z]) => x === cx && z === cz)) continue;
    const b = jsGen.genChunk(cx, cz);
    for (let s = 0; s < 24; s++) {
      const A = a.sections263[s], B = b.sections263[s];
      if (!A && !B) continue;
      if (!!A !== !!B) { decoDiffs++; decoFirst = decoFirst || { cx, cz, s, why: 'section-shape' }; continue; }
      for (let i = 0; i < A.length; i++) {
        if (A[i] !== B[i]) {
          decoDiffs++;
          if (!decoFirst) decoFirst = { cx, cz, s, i, wasm: A[i], js: B[i] };
          break;
        }
      }
    }
    for (let i = 0; i < 256; i++) {
      if (a.biomes[i] !== b.biomes[i]) {
        decoBiomeDiffs++;
        if (!decoBiomeFirst) decoBiomeFirst = { cx, cz, i, wasm: a.biomes[i], js: b.biomes[i] };
        break;
      }
    }
  }
  const decoMs = Date.now() - tDeco0;
  chk(`seed-${seed}-decorated-parity-${list.length}`, decoDiffs === 0, `diffs=${decoDiffs} ${JSON.stringify(decoFirst)}`);
  chk(`seed-${seed}-decorated-biomes-${jsCompare.length}`, decoBiomeDiffs === 0, `diffs=${decoBiomeDiffs} ${JSON.stringify(decoBiomeFirst)}`);
  console.log(`  seed ${seed}: ${list.length} decorated chunks in ${(decoMs / list.length).toFixed(0)} ms/chunk`);
  for (const r of featureProf.byKey.values()) {
    featureSteps.add(r.step);
    if (r.writes > 0) featureStepsWrote.add(r.step);
  }
}

chk('chunks-compared', totalChunks === 200, String(totalChunks));
// Every generation step that has features in these biomes must have run, and
// the big ones must have written blocks. 11 = GenerationStep count in 26.3.
chk('feature-steps-covered', featureSteps.size >= 7, [...featureSteps].sort((a, b) => a - b).join(','));
chk('feature-steps-wrote', [1, 2, 3, 6, 9].every((s) => featureStepsWrote.has(s)),
  [...featureStepsWrote].sort((a, b) => a - b).join(','));
chk('feature-steps-bounded', [...featureSteps].every((s) => s >= 0 && s < 11));
console.log(`worldgen-parity: ${pass} passed, ${fail} failed`);
console.log(`  ${totalChunks} chunks x (terrain + structure pass) over seeds ${seeds.join(', ')}`);
console.log(`  wasm ${(tWasm / totalChunks).toFixed(1)} ms/chunk, js ${(tJs / totalChunks).toFixed(1)} ms/chunk`);
if (fail) {
  console.log(bad.join('\n'));
  process.exit(1);
}
