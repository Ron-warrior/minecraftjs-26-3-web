// features2-diff.mjs — the 64 formerly skipped placed features, Rust vs the
// jar-derived vanilla expected result.
//
//   node rustcore/tools/features2-diff.mjs [--json] [--quick]
//
// The expected result is built from the 26.3 jar JSON (feature, placed
// feature and block-tag definitions in app/data/gen263.json and
// tests/fixtures/263-data) through the JavaScript decoration stage, which is
// the reference implementation checked against the real Java 26.3 server
// capture by tests/test-features263.mjs. The Rust path (features26_chunk)
// must give the same block states and biomes, block for block, over:
//   * the spawn ring and far region on seeds 42, 0 and 263, and
//   * a 3x3 chunk region in every biome that carries one of the new gap
//     features: warm ocean coral, frozen ocean icebergs and blue ice, ice
//     spikes, dripstone caves, lush caves, sulfur caves, bamboo jungle,
//     desert wells/fossils, swamp fossils, old-growth spruce forest rocks
//     and snowy freeze_top_layer.
// As an independent check of the expected vanilla result, it also compares
// the Rust decorated chunk (0,0) for seed 42 with the real Java 26.3 oracle
// capture tests/fixtures/263-oracle-seed42.bin and requires the same exact
// match gate as tests/test-features263.mjs (>= 0.996 block states and mask).
import fs from 'node:fs';

const ROOT = new URL('../../', import.meta.url).pathname;
const JSON_OUT = process.argv.includes('--json');
const QUICK = process.argv.includes('--quick');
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
if (!api || api.impl !== 'wasm' || !api.features26) {
  console.error('features2-diff: core has no features26 exports (' + (api && api.impl) + ')');
  process.exit(1);
}

function mk(seed, featuresPath) {
  return createGenerator263Adapter({
    seed: String(seed), data, blocks263, biomes263, blocks18, biomes18,
    terrainPath: 'js', featuresPath, structures: false,
  });
}

// Terrain is identical on both paths (terrain-diff proves it), so both paths
// here use JS terrain to isolate the decoration stage. The JS reference
// generator produces the shared terrain templates once per seed; each
// decorated region gets fresh clones from those templates.
const templates = new Map();
function installTemplateTerrain(raw, source) {
  raw.generateChunk = (cx, cz) => {
    const key = cx + ',' + cz;
    let t = templates.get(key);
    if (!t) {
      const c = source(cx, cz);
      t = { blocks: c.blocks.slice(), biomes: c.biomes.slice() };
      templates.set(key, t);
    }
    return {
      blocks: t.blocks.slice(), biomes: t.biomes.slice(),
      minY: raw.minY, height: raw.height, structures: { starts: {}, References: {} },
    };
  };
}

function findChunk(raw, want, opts = {}) {
  const radius = opts.radius ?? 512;
  const gys = opts.gy || [16];
  const step = opts.step || 8;
  const test = (x, z) => {
    for (const gy of gys) {
      const b = raw.biomeAtQuart(x * 4 + 2, gy, z * 4 + 2) || '';
      if (want.test(b)) return true;
    }
    return false;
  };
  for (let r = 0; r <= radius; r += step) {
    for (let x = -r; x <= r; x += step) {
      for (let z = -r; z <= r; z += step) {
        if (Math.max(Math.abs(x), Math.abs(z)) !== r) continue;
        if (!test(x, z)) continue;
        for (let dz = -step; dz <= step; dz++) {
          for (let dx = -step; dx <= step; dx++) {
            const px = x + dx, pz = z + dz;
            if (Math.abs(px) > radius || Math.abs(pz) > radius) continue;
            if (test(px, pz)) return [px, pz];
          }
        }
      }
    }
  }
  return null;
}

let totalChunks = 0, totalBlockDiffs = 0, totalBiomeDiffs = 0;
const bad = [];
const report = [];

function compareRegion(expected, genRust, seed, x0, z0, x1, z1, tag) {
  const b = genRust._raw().generateRegionDecorated(x0, z0, x1, z1, { order: 'x', spawnChunk: [x0, z0] });
  const a = expected;
  let diffs = 0, bdiffs = 0, chunks = 0;
  let first = null;
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      const ca = a.get(x, z), cb = b.get(x, z);
      if (!ca || !cb) { bad.push(`${seed} ${x},${z} ${tag}: missing chunk`); continue; }
      chunks++;
      for (let i = 0; i < ca.blocks.length; i++) {
        if (ca.blocks[i] !== cb.blocks[i]) {
          diffs++;
          if (!first) {
            const lx = i & 15, lz = (i >> 4) & 15, iy = i >> 8;
            first = { cx: x, cz: z, lx, y: -64 + iy, lz, expected: ca.blocks[i], rust: cb.blocks[i] };
          }
        }
      }
      for (let i = 0; i < ca.biomes.length; i++) if (ca.biomes[i] !== cb.biomes[i]) bdiffs++;
    }
  }
  totalChunks += chunks;
  totalBlockDiffs += diffs;
  totalBiomeDiffs += bdiffs;
  if (diffs || bdiffs) {
    bad.push(`${seed} ${tag} region ${x0},${z0}..${x1},${z1}: blockDiffs=${diffs} biomeDiffs=${bdiffs} first=${JSON.stringify(first)}`);
  }
  report.push({ seed, tag, x0, z0, x1, z1, chunks, blockDiffs: diffs, biomeDiffs: bdiffs });
}

// Biomes that carry new gap features. Cave biomes need lower quart Y samples.
const targetBiomes = [
  ['warm_ocean', /^minecraft:warm_ocean$/, { gy: [12, 16], radius: 512 }],
  ['frozen_ocean', /^minecraft:(deep_)?frozen_ocean$/, { gy: [12, 16], radius: 512 }],
  ['ice_spikes', /^minecraft:ice_spikes$/, { gy: [16], radius: 512 }],
  ['dripstone_caves', /^minecraft:dripstone_caves$/, { gy: [-10, -6, -2, 2, 6], radius: 768 }],
  ['lush_caves', /^minecraft:lush_caves$/, { gy: [-10, -6, -2, 2, 6], radius: 768 }],
  ['sulfur_caves', /^minecraft:sulfur_caves$/, { gy: [-14, -10, -6, -2, 2, 6], radius: 768 }],
  ['bamboo_jungle', /^minecraft:bamboo_jungle$/, { gy: [16], radius: 512 }],
  ['desert', /^minecraft:desert$/, { gy: [16], radius: 512 }],
  ['swamp', /^minecraft:(mangrove_)?swamp$/, { gy: [16], radius: 512 }],
  ['old_growth_spruce_taiga', /^minecraft:old_growth_(spruce|pine)_taiga$/, { gy: [16], radius: 512 }],
  ['snowy_plains', /^minecraft:snowy_plains$/, { gy: [16], radius: 512 }],
];

const seeds = QUICK ? [42] : [42, 0, 263];
for (const seed of seeds) {
  templates.clear();
  const genJs = mk(seed, 'js');
  const rawJs = genJs._raw();
  const jsTerrainSource = rawJs.generateChunk.bind(rawJs);
  installTemplateTerrain(rawJs, jsTerrainSource);

  // Build all expected vanilla reference regions first. The Rust feature
  // bridge is created after this JS pass so parameter/generator state cannot
  // cross between the two paths.
  const regions = [];
  const addRegion = (x0, z0, x1, z1, tag) => {
    const expected = rawJs.generateRegionDecorated(x0, z0, x1, z1, { order: 'x', spawnChunk: [x0, z0] });
    regions.push({ x0, z0, x1, z1, tag, expected });
  };
  addRegion(-2, -2, 2, 2, 'spawn');
  addRegion(137, -88, 139, -86, 'far');
  for (const [tag, want, opts] of targetBiomes) {
    const hit = findChunk(rawJs, want, opts);
    if (!hit) {
      bad.push(`seed ${seed}: no ${tag} chunk found`);
      continue;
    }
    addRegion(hit[0] - 1, hit[1] - 1, hit[0] + 1, hit[1] + 1, tag);
  }

  for (const r of regions) {
    // A fresh Rust generator per region keeps wasm feature-bridge state from
    // carrying over between regions.
    const genRust = mk(seed, 'auto');
    const info = genRust._raw().featuresInfo;
    if (!info || !info.used) {
      bad.push(`seed ${seed}: Rust features not active: ${JSON.stringify(info)}`);
      continue;
    }
    installTemplateTerrain(genRust._raw(), jsTerrainSource);
    compareRegion(r.expected, genRust, seed, r.x0, r.z0, r.x1, r.z1, r.tag);
  }
}

// Independent vanilla check: real Java 26.3 capture, seed 42 chunk (0,0).
// Runs the full decorated Rust generator path (terrain, structures, features)
// and compares every block state with the Java server chunk. The threshold is
// the same as tests/test-features263.mjs.
let oracle = null;
{
  const gen = createGenerator263Adapter({
    seed: '42', data, blocks263, biomes263, blocks18, biomes18,
    terrainPath: 'auto', featuresPath: 'auto', structures: true,
  });
  const out = gen._raw().generateDecoratedChunk(0, 0);
  const bin = fs.readFileSync(ROOT + 'tests/fixtures/263-oracle-seed42.bin');
  const blocksJson = load('app/data/mc263-blocks.json');
  const air = new Set();
  for (const b of blocksJson.blocks) {
    if (b.name === 'air' || b.name === 'cave_air' || b.name === 'void_air') {
      for (let s = b.minStateId; s <= b.maxStateId; s++) air.add(s);
    }
  }
  let o = 12, oracleSecs = null;
  for (let ci = 0; ci < bin.readUInt32LE(8); ci++) {
    const x = bin.readInt32LE(o); o += 4;
    const z = bin.readInt32LE(o); o += 4;
    const secs = [];
    for (let k = 0; k < 24; k++) {
      o += 4;
      const blocks = new Uint16Array(4096);
      for (let j = 0; j < 4096; j++, o += 2) blocks[j] = bin.readUInt16LE(o);
      o += 64; // biome ids
      secs.push(blocks);
    }
    if (x === 0 && z === 0) oracleSecs = secs;
  }
  if (!oracleSecs) {
    bad.push('oracle seed42 chunk 0,0 missing');
  } else {
    let same = 0, mask = 0, total = 0;
    for (let sy = 0; sy < 24; sy++) {
      for (let i = 0; i < 4096; i++) {
        const a = oracleSecs[sy][i];
        const b = out.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)];
        if (a === b) same++;
        if ((!air.has(a)) === (!air.has(b))) mask++;
        total++;
      }
    }
    const exact = same / total, maskPct = mask / total;
    oracle = { chunk: '0,0', seed: 42, total, exact: +exact.toFixed(5), mask: +maskPct.toFixed(5) };
    if (exact < 0.9960) bad.push(`oracle seed42 chunk 0,0 exact ${exact.toFixed(5)} < 0.9960`);
    if (maskPct < 0.9960) bad.push(`oracle seed42 chunk 0,0 mask ${maskPct.toFixed(5)} < 0.9960`);
  }
}

const ok = bad.length === 0 && totalChunks > 0;
const out = {
  chunksCompared: totalChunks,
  blockDiffs: totalBlockDiffs,
  biomeDiffs: totalBiomeDiffs,
  regions: report,
  javaOracle: oracle,
  ok,
  failures: bad,
};
if (JSON_OUT) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(`features2-diff: ${totalChunks} chunks compared against the jar-derived vanilla result, ` +
    `${totalBlockDiffs} blocks differ, ${totalBiomeDiffs} biomes differ`);
  if (oracle) {
    console.log(`features2-diff: java oracle seed ${oracle.seed} chunk (${oracle.chunk}): ` +
      `exact=${oracle.exact} mask=${oracle.mask}`);
  }
  if (bad.length) console.log(bad.slice(0, 20).join('\n'));
  console.log(ok ? 'PASS' : 'FAIL');
}
process.exit(ok ? 0 : 1);
