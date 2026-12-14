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
import { createGenerator263Adapter } from '../app/js/local/gen263.js';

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
const wasmBytes = new Uint8Array(fs.readFileSync(ROOT + 'app/mcrs/pkg/mcrs_core.wasm'));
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

for (let si = 0; si < seeds.length; si++) {
  const seed = String(seeds[si]);
  const wasmGen = createGenerator263Adapter({ seed, ...tables, densityPath: 'wasm' });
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
    for (let s = 0; s < 24; s++) {
      const A = a.sections[s], B = b.sections[s];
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

  // Fully decorated chunks: features and structures on top of the same terrain.
  let decoDiffs = 0, decoFirst = null;
  for (const [cx, cz] of list.slice(0, 2)) {
    const a = wasmGen.genChunk(cx, cz);
    const b = jsGen.genChunk(cx, cz);
    for (let s = 0; s < 24; s++) {
      const A = a.sections[s], B = b.sections[s];
      if (!A && !B) continue;
      for (let i = 0; i < 4096; i++) {
        const av = A ? A[i] : 0, bv = B ? B[i] : 0;
        if (av !== bv) { decoDiffs++; if (!decoFirst) decoFirst = { cx, cz, s, i, wasm: av, js: bv }; break; }
      }
    }
  }
  chk(`seed-${seed}-decorated-parity-2`, decoDiffs === 0, `diffs=${decoDiffs} ${JSON.stringify(decoFirst)}`);
}

chk('chunks-compared', totalChunks === 200, String(totalChunks));
console.log(`worldgen-parity: ${pass} passed, ${fail} failed`);
console.log(`  ${totalChunks} chunks x (terrain + structure pass) over seeds ${seeds.join(', ')}`);
console.log(`  wasm ${(tWasm / totalChunks).toFixed(1)} ms/chunk, js ${(tJs / totalChunks).toFixed(1)} ms/chunk`);
if (fail) {
  console.log(bad.join('\n'));
  process.exit(1);
}
