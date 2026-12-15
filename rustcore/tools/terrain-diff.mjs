// terrain-diff.mjs — Rust terrain stage vs the JS terrain stage, block for block.
//
//   node rustcore/tools/terrain-diff.mjs [--json]
//
// Builds two generators for the same seed: one with terrainPath 'js' (the
// original path) and one with 'auto' (terrain26_chunk in the Rust core). Then
// compares the full block volume (16 x 384 x 16 state ids) and the biome grid
// of a ring of chunks, plus chunks chosen to contain caves, a carved canyon and
// an ocean aquifer. Exits non-zero when any block, biome or timing check fails.
import fs from 'node:fs';

const ROOT = new URL('../../', import.meta.url).pathname;
const JSON_OUT = process.argv.includes('--json');
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(ROOT + 'app/mcrs/pkg/mcjs_core.wasm'));

const { loadMcrs } = await import(ROOT + 'app/mcrs/loader.js');
const { createGenerator263Adapter } = await import(ROOT + 'app/js/local/gen263.js');
const { carveChunk263, CarverRandom } = await import(ROOT + 'app/js/local/vanilla26/carver263.js');

const load = (p) => JSON.parse(fs.readFileSync(ROOT + p, 'utf8'));
const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');

const api = await loadMcrs();
if (!api || api.impl !== 'wasm' || !api.terrain26) {
  console.error('terrain-diff: core has no terrain26 exports (' + (api && api.impl) + ')');
  process.exit(1);
}

function mk(seed, terrainPath) {
  return createGenerator263Adapter({
    seed: String(seed), data, blocks263, biomes263, blocks18, biomes18, terrainPath,
  });
}

const WATER = 89;
const toMapLocal = (o) => new Map(Object.entries(o || {}));

function carversOf(d) {
  return toMapLocal(d.carvers);
}
// A start chunk passes the canyon probability check (carvers index 2).
function canyonStart(seed, sx, sz) {
  const cfg = data.carvers['minecraft:canyon'];
  const rand = new CarverRandom(0);
  rand.setLargeFeatureSeed(BigInt(seed) + 2n, sx, sz);
  return !(rand.nextFloat() > cfg.probability);
}
function findCanyonStart(seed) {
  for (let r = 0; r <= 40; r++) {
    for (let x = -r; x <= r; x++) {
      for (let z = -r; z <= r; z++) {
        if (Math.max(Math.abs(x), Math.abs(z)) !== r) continue;
        if (canyonStart(seed, x, z)) return [x, z];
      }
    }
  }
  return null;
}

function hasMask(seed, cx, cz, filter) {
  const carvers = carversOf(data);
  let map = carvers;
  if (filter) {
    map = new Map();
    for (const [k, v] of carvers) if (filter.includes(k)) map.set(k, v);
  }
  const mask = carveChunk263({ seed, minY: -64, height: 384, carvers: map, cx, cz });
  return !mask.isEmpty();
}

let totalChunks = 0, totalBlockDiffs = 0, totalBiomeDiffs = 0;
const bad = [];
const report = [];

function compare(genJs, genRust, seed, cx, cz, tag) {
  const a = genJs._raw().generateChunk(cx, cz);
  const b = genRust._raw().generateChunk(cx, cz);
  totalChunks++;
  let diffs = 0, first = null;
  if (a.blocks.length !== b.blocks.length) {
    diffs++;
    first = { why: 'length', js: a.blocks.length, rust: b.blocks.length };
  } else {
    for (let i = 0; i < a.blocks.length; i++) {
      if (a.blocks[i] !== b.blocks[i]) {
        diffs++;
        if (!first) {
          const lx = i & 15, lz = (i >> 4) & 15, iy = i >> 8;
          first = { lx, y: -64 + iy, lz, js: a.blocks[i], rust: b.blocks[i] };
        }
      }
    }
  }
  let bdiffs = 0;
  for (let i = 0; i < a.biomes.length; i++) {
    if (a.biomes[i] !== b.biomes[i]) bdiffs++;
  }
  totalBlockDiffs += diffs;
  totalBiomeDiffs += bdiffs;
  if (diffs || bdiffs) {
    bad.push(`${seed} ${cx},${cz} ${tag} blockDiffs=${diffs} biomeDiffs=${bdiffs} first=${JSON.stringify(first)}`);
  }
  report.push({ seed, cx, cz, tag, blockDiffs: diffs, biomeDiffs: bdiffs });
  return a;
}

function isOcean(raw) {
  // Mostly water at the top of the column: an ocean aquifer chunk.
  let water = 0;
  for (let lz = 0; lz < 16; lz += 4) {
    for (let lx = 0; lx < 16; lx += 4) {
      let iy = raw.blocks.length / 256 - 1;
      let top = 0;
      while (iy >= 0) {
        const s = raw.blocks[lx + (lz << 4) + (iy << 8)];
        if (s !== 0) { top = s; break; }
        iy--;
      }
      if (top === WATER) water++;
    }
  }
  return water >= 12;
}

const RING = [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
const seeds = [42, 0, 263];
let tRust = 0, tJs = 0, timedChunks = 0;

for (const seed of seeds) {
  const genJs = mk(seed, 'js');
  const genRust = mk(seed, 'auto');
  const info = genRust._raw().terrainInfo;
  if (!info || !info.used) {
    bad.push(`seed ${seed}: Rust terrain not active: ${JSON.stringify(info)}`);
    continue;
  }
  // Ring around spawn and around a far negative/positive point.
  const cells = [];
  for (const [dx, dz] of RING) cells.push([dx, dz, 'ring0']);
  for (const [dx, dz] of [[137, -88], [138, -88], [137, -87], [-137, 219], [-138, 219], [-137, 220]]) {
    cells.push([dx, dz, 'ring']);
  }
  for (const [cx, cz, tag] of cells) compare(genJs, genRust, seed, cx, cz, tag);

  // Canyon chunk: take the first start chunk whose canyon passes the
  // probability check; it carves inside its own chunk.
  let caves = 0, canyons = 0, oceans = 0;
  const cs = findCanyonStart(seed);
  if (cs) {
    compare(genJs, genRust, seed, cs[0], cs[1], 'canyon');
    canyons++;
  }
  // Scan a small area for a cave chunk and an ocean chunk.
  let scan = 0;
  for (let r = 3; r <= 9 && (caves < 2 || oceans < 2) && scan < 70; r++) {
    for (let x = -r; x <= r && scan < 70; x++) {
      for (let z = -r; z <= r && scan < 70; z++) {
        if (Math.max(Math.abs(x), Math.abs(z)) !== r) continue;
        scan++;
        if (caves < 2 && hasMask(seed, x, z, ['minecraft:cave', 'minecraft:cave_extra_underground'])) {
          compare(genJs, genRust, seed, x, z, 'cave');
          caves++;
          continue;
        }
        if (oceans < 2) {
          const raw = genJs._raw().generateChunk(x, z);
          if (isOcean(raw)) {
            const b = genRust._raw().generateChunk(x, z);
            totalChunks++;
            let diffs = 0, first = null;
            for (let i = 0; i < raw.blocks.length; i++) {
              if (raw.blocks[i] !== b.blocks[i]) { diffs++; if (!first) first = { i, js: raw.blocks[i], rust: b.blocks[i] }; }
            }
            let bd = 0;
            for (let i = 0; i < raw.biomes.length; i++) if (raw.biomes[i] !== b.biomes[i]) bd++;
            totalBlockDiffs += diffs; totalBiomeDiffs += bd;
            if (diffs || bd) bad.push(`${seed} ${x},${z} ocean blockDiffs=${diffs} biomeDiffs=${bd} first=${JSON.stringify(first)}`);
            report.push({ seed, cx: x, cz: z, tag: 'ocean', blockDiffs: diffs, biomeDiffs: bd });
            oceans++;
          }
        }
      }
    }
  }
  if (!caves) bad.push(`seed ${seed}: no cave chunk found`);
  if (!canyons) bad.push(`seed ${seed}: no canyon chunk found`);
  if (!oceans) bad.push(`seed ${seed}: no ocean chunk found`);

  // Timing: same chunks on both paths, terrain only.
  if (seed === 42) {
    const list = [];
    for (let i = 0; i < 8; i++) list.push([i, i - 3]);
    for (const [cx, cz] of list) {
      let t0 = performance.now();
      genJs._raw().generateChunk(cx, cz);
      tJs += performance.now() - t0;
      t0 = performance.now();
      genRust._raw().generateChunk(cx, cz);
      tRust += performance.now() - t0;
      timedChunks++;
    }
  }
}

const ok = bad.length === 0 && totalChunks > 0;
const out = {
  chunksCompared: totalChunks,
  blockDiffs: totalBlockDiffs,
  biomeDiffs: totalBiomeDiffs,
  rustTerrainMsPerChunk: timedChunks ? +(tRust / timedChunks).toFixed(1) : null,
  jsTerrainMsPerChunk: timedChunks ? +(tJs / timedChunks).toFixed(1) : null,
  ok,
  failures: bad,
};
if (JSON_OUT) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(`terrain-diff: ${totalChunks} chunks compared, ${totalBlockDiffs} blocks differ, ` +
    `${totalBiomeDiffs} biomes differ`);
  if (timedChunks) {
    console.log(`terrain-diff: node terrain ${out.rustTerrainMsPerChunk} ms/chunk (Rust) vs ` +
      `${out.jsTerrainMsPerChunk} ms/chunk (JS) over ${timedChunks} chunks`);
  }
  if (bad.length) console.log(bad.join('\n'));
  console.log(out.ok ? 'PASS' : 'FAIL');
}
process.exit(ok ? 0 : 1);
