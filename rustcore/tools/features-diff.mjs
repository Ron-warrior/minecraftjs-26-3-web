// features-diff.mjs — Rust decoration stage vs the JS decoration stage, block
// for block.
//
//   node rustcore/tools/features-diff.mjs [--json] [--quick]
//
// Builds two generators for the same seed with structures off (structures are
// the same JS code on both paths): one with featuresPath 'js' (the original
// path) and one with 'auto' (features26_chunk in the Rust core for every
// placed feature the table marks as supported; trees and the rest stay JS).
// Compares the block volume and the biome grid of a ring of chunks around
// spawn, a far 3x3 region, and 3x3 regions chosen for plains/forest, desert,
// mountaintop, taiga/spruce, jungle, swamp, savanna/acacia, badlands, snowy,
// swamp/ocean edge and a tree ring (a forest 3x3 whose outer chunks spill trees
// into the compared neighbours). Exits non-zero when any block differs.
//
// Terrain is identical on both paths (terrain-diff proves it), so both
// generators here read the same terrain chunks from one shared template cache
// (generated once per seed by the Rust terrain bridge): a difference can only
// come from the decoration stage, and the run stays short enough for npm test.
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
  console.error('features-diff: core has no features26 exports (' + (api && api.impl) + ')');
  process.exit(1);
}

// Only one terrain bridge may be live at a time (the core keeps one set of
// table pointers), so the JS reference generator runs the JS terrain stage
// (it never calls its wasm terrain bridge; its terrain comes from the shared
// template cache). The Rust generator owns the live terrain bridge.
function mk(seed, featuresPath, terrainPath = 'auto') {
  return createGenerator263Adapter({
    seed: String(seed), data, blocks263, biomes263, blocks18, biomes18,
    terrainPath, featuresPath, structures: false,
  });
}

const floorDiv = (a, b) => Math.floor(a / b);

// Per-seed terrain template cache: "cx,cz" -> {blocks, biomes}. Filled from
// the Rust terrain bridge (genRust.generateChunk) and cloned per consumer.
let templateSource = null; // original generateChunk of the current genRust
const templates = new Map();
function terrainTemplate(cx, cz) {
  const key = cx + ',' + cz;
  let t = templates.get(key);
  if (!t) {
    const c = templateSource(cx, cz);
    t = { blocks: c.blocks.slice(), biomes: c.biomes.slice() };
    templates.set(key, t);
  }
  return t;
}
function installTemplateTerrain(raw) {
  raw.generateChunk = (cx, cz) => {
    const t = terrainTemplate(cx, cz);
    return {
      blocks: t.blocks.slice(), biomes: t.biomes.slice(),
      minY: raw.minY, height: raw.height, structures: { starts: {}, References: {} },
    };
  };
}

function columnTop(cx, cz, lx = 8, lz = 8) {
  const t = terrainTemplate(cx, cz);
  for (let iy = 383; iy >= 0; iy--) if (t.blocks[lx + (lz << 4) + (iy << 8)]) return -64 + iy;
  return -64;
}

// Finds a chunk matching a biome name pattern by sampling the climate biome
// grid (cheap) on a coarse lattice, then refining around the hit and checking
// the terrain column height when `opts.minTop`/`opts.maxTop` is set.
function findChunk(raw, want, opts = {}) {
  const minTop = opts.minTop ?? -64, maxTop = opts.maxTop ?? 999;
  const radius = opts.radius ?? 512;
  const gys = opts.gy || [16];
  const test = (x, z) => {
    let hit = false;
    for (const gy of gys) {
      const b = raw.biomeAtQuart(x * 4 + 2, gy, z * 4 + 2) || '';
      if (want.test(b)) { hit = true; break; }
    }
    if (!hit) return false;
    if (minTop > -64 || maxTop < 999) {
      const top = columnTop(x, z);
      if (top < minTop || top > maxTop) return false;
    }
    return true;
  };
  const step = 8;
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

function compareRegion(genJs, genRust, seed, x0, z0, x1, z1, tag) {
  const a = genJs._raw().generateRegionDecorated(x0, z0, x1, z1, { order: 'x', spawnChunk: [x0, z0] });
  const b = genRust._raw().generateRegionDecorated(x0, z0, x1, z1, { order: 'x', spawnChunk: [x0, z0] });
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
            first = { cx: x, cz: z, lx, y: -64 + iy, lz, js: ca.blocks[i], rust: cb.blocks[i] };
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
  report.push({ seed, tag, chunks, blockDiffs: diffs, biomeDiffs: bdiffs });
  return chunks;
}

const seeds = QUICK ? [42] : [42, 0, 263];
let tRust = 0, tJs = 0, timedChunks = 0;

for (const seed of seeds) {
  templates.clear();
  const genJs = mk(seed, 'js', 'js');
  const genRust = mk(seed, 'auto');
  const info = genRust._raw().featuresInfo;
  if (!info || !info.used) {
    bad.push(`seed ${seed}: Rust features not active: ${JSON.stringify(info)}`);
    continue;
  }
  templateSource = genRust._raw().generateChunk.bind(genRust._raw());
  installTemplateTerrain(genJs._raw());
  installTemplateTerrain(genRust._raw());

  // Spawn ring 5x5 and a far 3x3 region.
  compareRegion(genJs, genRust, seed, -2, -2, 2, 2, 'spawn');
  compareRegion(genJs, genRust, seed, 137, -88, 139, -86, 'far');

  // A plains/forest area, a desert and a mountaintop.
  const rawJs = genJs._raw();
  const plains = findChunk(rawJs, /plains|forest|meadow|taiga/, { radius: 12, gy: [16], maxTop: 110 });
  if (plains) compareRegion(genJs, genRust, seed, plains[0] - 1, plains[1] - 1, plains[0] + 1, plains[1] + 1, 'plains/forest');
  else bad.push(`seed ${seed}: no plains/forest chunk found`);
  const desert = findChunk(rawJs, /desert/, { gy: [16] });
  if (desert) compareRegion(genJs, genRust, seed, desert[0] - 1, desert[1] - 1, desert[0] + 1, desert[1] + 1, 'desert');
  else bad.push(`seed ${seed}: no desert chunk found`);
  const mountain = findChunk(rawJs, /peaks|snowy_slopes/, { gy: [16, 24], minTop: 140 });
  if (mountain) compareRegion(genJs, genRust, seed, mountain[0] - 1, mountain[1] - 1, mountain[0] + 1, mountain[1] + 1, 'mountaintop');
  else bad.push(`seed ${seed}: no mountaintop chunk found`);

  const extraBiomes = [
    ['taiga/spruce', /taiga|old_growth_pine|old_growth_spruce/, { gy: [16], maxTop: 130 }],
    ['jungle', /jungle/, { gy: [16], maxTop: 130 }],
    ['swamp', /^minecraft:swamp$/, { gy: [16], maxTop: 110 }],
    ['savanna/acacia', /savanna/, { gy: [16], maxTop: 130 }],
    ['badlands', /badlands/, { gy: [16] }],
    ['snowy', /snowy_plains|snowy_beach|snowy_taiga|ice_spikes/, { gy: [16], maxTop: 140 }],
  ];
  for (const [tag, want, opts] of extraBiomes) {
    const hit = findChunk(rawJs, want, opts);
    if (hit) compareRegion(genJs, genRust, seed, hit[0] - 1, hit[1] - 1, hit[0] + 1, hit[1] + 1, tag);
    else bad.push(`seed ${seed}: no ${tag} chunk found`);
  }

  // Swamp/ocean edge: a swamp chunk with an ocean chunk within two chunks.
  const swampOcean = (() => {
    const isSwamp = (b) => /^minecraft:swamp$/.test(b || '');
    const isOcean = (b) => /ocean/.test(b || '');
    for (let r = 8; r <= 384; r += 8) {
      for (let x = -r; x <= r; x += 8) {
        for (let z = -r; z <= r; z += 8) {
          if (Math.max(Math.abs(x), Math.abs(z)) !== r) continue;
          const b0 = rawJs.biomeAtQuart(x * 4 + 2, 16, z * 4 + 2);
          if (!isSwamp(b0)) continue;
          for (let dz = -2; dz <= 2; dz++) {
            for (let dx = -2; dx <= 2; dx++) {
              const b1 = rawJs.biomeAtQuart((x + dx) * 4 + 2, 16, (z + dz) * 4 + 2);
              if (isOcean(b1)) return [x, z];
            }
          }
        }
      }
    }
    return null;
  })();
  if (swampOcean) compareRegion(genJs, genRust, seed, swampOcean[0] - 1, swampOcean[1] - 1, swampOcean[0] + 1, swampOcean[1] + 1, 'swamp/ocean-edge');
  else bad.push(`seed ${seed}: no swamp/ocean-edge chunk found`);

  // Tree ring: a 3x3 forest/taiga/jungle region decorated with its outer
  // deco ring, so trees rooted in the margin write across chunk borders into
  // the compared chunks (and trees inside spill back out).
  const treeRing = findChunk(rawJs, /forest|taiga|jungle/, { gy: [16], maxTop: 130 });
  if (treeRing) compareRegion(genJs, genRust, seed, treeRing[0] - 1, treeRing[1] - 1, treeRing[0] + 1, treeRing[1] + 1, 'tree-ring');
  else bad.push(`seed ${seed}: no tree-ring chunk found`);

  // Timing: one 4x4 region on both paths. Warm the terrain template cache
  // first (region 40..43 needs terrain 38..45): the number is decoration only,
  // the terrain stage is not part of this comparison.
  if (seed === 42) {
    for (let x = 38; x <= 45; x++) for (let z = 38; z <= 45; z++) terrainTemplate(x, z);
    const REPS = 3;
    for (let rep = 0; rep < REPS; rep++) {
      for (const path of ['js', 'auto']) {
        const g = mk(seed, path, 'auto');
        installTemplateTerrain(g._raw());
        const t0 = performance.now();
        g._raw().generateRegionDecorated(40, 40, 43, 43, { order: 'x' });
        const dt = performance.now() - t0;
        if (path === 'js') { tJs += dt / REPS; timedChunks = 16; } else { tRust += dt / REPS; }
      }
    }
  }
}

const ok = bad.length === 0 && totalChunks > 0;
const out = {
  chunksCompared: totalChunks,
  blockDiffs: totalBlockDiffs,
  biomeDiffs: totalBiomeDiffs,
  regions: report,
  rustMsPerChunk: timedChunks ? +(tRust / timedChunks).toFixed(1) : null,
  jsMsPerChunk: timedChunks ? +(tJs / timedChunks).toFixed(1) : null,
  ok,
  failures: bad,
};
if (JSON_OUT) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(`features-diff: ${totalChunks} chunks compared, ${totalBlockDiffs} blocks differ, ` +
    `${totalBiomeDiffs} biomes differ`);
  if (timedChunks) {
    console.log(`features-diff: node decoration ${out.rustMsPerChunk} ms/chunk (Rust) vs ` +
      `${out.jsMsPerChunk} ms/chunk (JS) over ${timedChunks} chunks`);
  }
  if (bad.length) console.log(bad.slice(0, 20).join('\n'));
  console.log(out.ok ? 'PASS' : 'FAIL');
}
process.exit(ok ? 0 : 1);
