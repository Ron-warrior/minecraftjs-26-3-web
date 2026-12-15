// structures-diff.mjs — Rust structure stage (structures26_chunk) vs the JS
// structure pass (app/js/local/vanilla26/structures263.js), chunk for chunk.
//
//   node rustcore/tools/structures-diff.mjs [--json] [--quick]
//
// Two generators run with the same seed. Both use the same shared terrain
// templates (generated once per seed by the Rust terrain bridge) and the Rust
// feature stage, so a difference can only come from the structure pass. The
// Rust generator uses structuresPath 'auto'; the reference generator uses
// 'js' (the ?structures=js path). Each compared chunk gets a fresh world with
// that terrain and runs only placeStructureStep + finishShapes, then the
// 16x16x384 block volume and every structure start of the chunk are compared.
// Starts include the id, chunk, bounding boxes, gen depth, orientation,
// rotation and mirror of every piece (serializeStart output).
//
// Windows per seed 42, 0 and 263: spawn 5x5, far 3x3, ocean, desert, taiga,
// jungle, swamp/ocean edge and mountains (chosen from the climate biome grid),
// plus windows around known placement starts so villages, outposts, ocean
// monuments, ocean ruins, shipwrecks, mineshafts, ruined portals, temples,
// swamp huts, igloos and buried treasure are all covered.
import fs from 'node:fs';

const ROOT = new URL('../../', import.meta.url).pathname;
const JSON_OUT = process.argv.includes('--json');
const QUICK = process.argv.includes('--quick');
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(ROOT + 'app/mcrs/pkg/mcjs_core.wasm'));

const { loadMcrs } = await import(ROOT + 'app/mcrs/loader.js');
const { createGenerator263Adapter } = await import(ROOT + 'app/js/local/gen263.js');
const { FeatureWorld263, obfuscateSeed263 } = await import(ROOT + 'app/js/local/vanilla26/features263.js');
const { WorldgenRandom263 } = await import(ROOT + 'app/js/local/vanilla26/random.js');

const load = (p) => JSON.parse(fs.readFileSync(ROOT + p, 'utf8'));
const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
const biomeTags = new Map(Object.entries(data.biomeTags).map(([k, v]) => [k, new Set(v)]));

const api = await loadMcrs();
if (!api || api.impl !== 'wasm' || !api.structures26) {
  console.error('structures-diff: core has no structures26 exports (' + (api && api.impl) + ')');
  process.exit(1);
}

function mk(seed, structuresPath, terrainPath = 'auto', featuresPath = 'auto') {
  return createGenerator263Adapter({
    seed: String(seed), data, blocks263, biomes263, blocks18, biomes18,
    terrainPath, featuresPath, structuresPath,
  });
}

const decoSeedFor = (seedStr, cx, cz) => {
  const rng = new WorldgenRandom263(0);
  const sb = BigInt(seedStr);
  rng.setSeed(sb);
  const xs = rng.nextLong() | 1n;
  const zs = rng.nextLong() | 1n;
  return BigInt.asIntN(64, ((BigInt(cx * 16) * xs + BigInt(cz * 16) * zs) ^ sb));
};

// Windows known to hold representative starts (chunk x,z at the window centre
// or a corner; each region is a 3x3 chunk window). Seeds 42, 0 and 263.
const KNOWN = {
  '42': [
    ['mineshaft', 4, 0], ['village_plains', 41, -19], ['village_taiga', 53, -55],
    ['village_savanna', 92, 154], ['outpost', 86, -46], ['ocean_monument', 49, -11],
    ['ocean_ruin_cold', 3, 10], ['ocean_ruin_warm', -32, -79], ['shipwreck', 12, 28],
    ['shipwreck_beached', 40, 55], ['swamp_hut', -17, 22], ['buried_treasure', -39, -14],
    ['ruined_portal', 19, -24], ['ruined_portal_swamp', -19, 11],
    ['ruined_portal_mountain', -79, -71], ['ruined_portal_jungle', 84, 81],
    ['ruined_portal_desert', -99, -117], ['desert_pyramid', -86, -110],
    ['village_desert', -100, -112], ['jungle_pyramid', -152, -109],
  ],
  '0': [
    ['village_snowy', 210, -45], ['mineshaft_seed0', 36, -104],
    ['mineshaft_seed0b', 98, 192],
  ],
  '263': [
    ['igloo', -41, -25], ['mineshaft_seed263', -23, -49],
  ],
};

function findChunk(raw, want, opts = {}) {
  const radius = opts.radius ?? 512;
  const gys = opts.gy || [16];
  const test = (x, z) => {
    for (const gy of gys) {
      const b = raw.biomeAtQuart(x * 4 + 2, gy, z * 4 + 2) || '';
      if (want.test(b)) return true;
    }
    return false;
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

const swampOcean = (raw) => {
  const isSwamp = (b) => /^minecraft:swamp$/.test(b || '');
  const isOcean = (b) => /ocean/.test(b || '');
  for (let r = 8; r <= 384; r += 8) {
    for (let x = -r; x <= r; x += 8) {
      for (let z = -r; z <= r; z += 8) {
        if (Math.max(Math.abs(x), Math.abs(z)) !== r) continue;
        if (!isSwamp(raw.biomeAtQuart(x * 4 + 2, 16, z * 4 + 2))) continue;
        for (let dz = -2; dz <= 2; dz++) {
          for (let dx = -2; dx <= 2; dx++) {
            if (isOcean(raw.biomeAtQuart((x + dx) * 4 + 2, 16, (z + dz) * 4 + 2))) return [x, z];
          }
        }
      }
    }
  }
  return null;
};

let totalChunks = 0, totalBlockDiffs = 0, totalStartDiffs = 0;
let totalStartsRust = 0, totalStartsJs = 0;
let totalRustMs = 0, totalJsMs = 0;
const bad = [];
const report = [];
const covered = new Map();

function compareChunk(rawR, rawJ, cx, cz, region, decoCache) {
  const key = cx + ',' + cz;
  const mkWorld = () => {
    const chunks = new Map();
    // Like the real decoration world: the 3x3 terrain neighbourhood around
    // the target chunk exists up front, and reads within the 2-chunk feature
    // ring generate that chunk's terrain lazily; beyond it is absent.
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = cx + dx, z = cz + dz;
        const t = rawR.__getTemplate(x, z);
        chunks.set(x + ',' + z, { blocks: t.blocks.slice(), biomes: t.biomes.slice(), minY: t.minY, height: t.height, cx: x, cz: z });
      }
    }
    const baseGet = chunks.get.bind(chunks);
    chunks._peek = baseGet;
    chunks.get = (k) => {
      let c = baseGet(k);
      if (c) return c;
      const i = k.indexOf(',');
      const kx = +k.slice(0, i), kz = +k.slice(i + 1);
      if (!Number.isFinite(kx) || !Number.isFinite(kz)) return undefined;
      if (Math.max(Math.abs(kx - cx), Math.abs(kz - cz)) > 2) return undefined;
      const nt = rawR.__getTemplate(kx, kz);
      c = { blocks: nt.blocks.slice(), biomes: nt.biomes.slice(), minY: nt.minY, height: nt.height, cx: kx, cz: kz };
      chunks.set(k, c);
      return c;
    };
    const w = new FeatureWorld263({
      chunks, minY: rawR.minY, height: rawR.height, tags: null, providers: new Map(),
      biomeTags, biomeZoomSeed: rawR.__zoomSeed,
    });
    w._lcx = undefined;
    return w;
  };
  const wr = mkWorld(), wj = mkWorld();
  let deco = decoCache.get(key);
  if (deco === undefined) { deco = decoSeedFor(rawR.seed, cx, cz); decoCache.set(key, deco); }

  const t0 = performance.now();
  rawR.structureCtx.placeStructureStep(wr, cx, cz, deco, new WorldgenRandom263(0));
  rawR.structureCtx.finishShapes(wr);
  totalRustMs += performance.now() - t0;

  const t1 = performance.now();
  rawJ.jsStructureCtx.placeStructureStep(wj, cx, cz, deco, new WorldgenRandom263(0));
  rawJ.jsStructureCtx.finishShapes(wj);
  totalJsMs += performance.now() - t1;

  const cR = wr.chunks.get(key), cJ = wj.chunks.get(key);
  let diffs = 0;
  let first = null;
  for (let i = 0; i < cR.blocks.length; i++) {
    if (cR.blocks[i] !== cJ.blocks[i]) {
      diffs++;
      if (!first) {
        const lx = i & 15, lz = (i >> 4) & 15;
        first = { cx, cz, lx, y: -64 + (i >> 8), lz, rust: cR.blocks[i], js: cJ.blocks[i] };
      }
    }
  }
  let startDiffs = 0;
  const ids = rawR.structureCtx.structureIds();
  for (const sid of ids) {
    const a = rawR.structureCtx.startForChunk(sid, cx, cz);
    const b = rawJ.jsStructureCtx.startForChunk(sid, cx, cz);
    if (a) totalStartsRust++;
    if (b) totalStartsJs++;
    const ja = a ? JSON.stringify(rawR.structureCtx.serializeStart(a)) : null;
    const jb = b ? JSON.stringify(rawJ.jsStructureCtx.serializeStart(b)) : null;
    if (a) {
      const s = rawR.structureCtx.serializeStart(a);
      covered.set(s.id, (covered.get(s.id) || 0) + 1);
    }
    if (ja !== jb) {
      startDiffs++;
      if (bad.length < 40) bad.push(`${rawR.seed} ${cx},${cz} ${region} start ${sid}: rust=${ja} js=${jb}`);
    }
  }
  totalChunks++;
  totalBlockDiffs += diffs;
  totalStartDiffs += startDiffs;
  if (diffs) bad.unshift(`${rawR.seed} ${cx},${cz} ${region}: blockDiffs=${diffs} first=${JSON.stringify(first)}`);
  return { blockDiffs: diffs, startDiffs };
}

const seeds = QUICK ? [42] : [42, 0, 263];
for (const seed of seeds) {
  const seedStr = String(seed);
  const rawR = mk(seed, 'auto', 'auto', 'auto')._raw();
  const rawJ = mk(seed, 'js', 'js', 'js')._raw();
  if (!rawR.structureCtx || rawR.structureCtx === rawR.jsStructureCtx) {
    bad.push(`seed ${seed}: Rust structures not active`);
    continue;
  }
  if (rawJ.structureCtx !== rawJ.jsStructureCtx) {
    bad.push(`seed ${seed}: JS reference generator did not select the JS structure path`);
  }
  rawR.__zoomSeed = obfuscateSeed263(BigInt(seedStr));
  rawR.__templates = new Map();
  const templates = rawR.__templates;
  const originGenerate = rawR.generateChunk.bind(rawR);
  const getTemplate = (cx, cz) => {
    const k = cx + ',' + cz;
    let t = templates.get(k);
    if (!t) {
      const c = originGenerate(cx, cz);
      t = { blocks: c.blocks.slice(), biomes: c.biomes.slice(), minY: c.minY, height: c.height };
      templates.set(k, t);
    }
    return t;
  };
  rawR.__getTemplate = getTemplate;
  const regions = [];
  const addRegion = (tag, x0, z0, x1, z1) => regions.push({ tag, x0, z0, x1, z1 });
  addRegion('spawn', -2, -2, 2, 2);
  addRegion('far', 137, -88, 139, -86);
  const biomeTargets = [
    ['ocean', /ocean/, { radius: 384 }],
    ['desert', /desert/, { radius: 512 }],
    ['taiga', /taiga|old_growth_pine|old_growth_spruce/, { radius: 512 }],
    ['jungle', /jungle/, { radius: 512 }],
    ['mountains', /peaks|snowy_slopes/, { radius: 512, gy: [16, 24] }],
  ];
  for (const [tag, want, opts] of biomeTargets) {
    const hit = findChunk(rawJ, want, opts);
    if (hit) addRegion(tag, hit[0] - 1, hit[1] - 1, hit[0] + 1, hit[1] + 1);
    else bad.push(`seed ${seed}: no ${tag} chunk found`);
  }
  const sw = swampOcean(rawJ);
  if (sw) addRegion('swamp/ocean-edge', sw[0] - 1, sw[1] - 1, sw[0] + 1, sw[1] + 1);
  else bad.push(`seed ${seed}: no swamp/ocean-edge chunk found`);
  for (const [tag, x, z] of (KNOWN[seedStr] || [])) {
    addRegion(tag, x - 1, z - 1, x + 1, z + 1);
  }
  // De-duplicate identical windows, keeping the first tag.
  const seen = new Set();
  for (const r of regions) {
    const k = `${r.x0},${r.z0},${r.x1},${r.z1}`;
    if (seen.has(k)) continue;
    seen.add(k);
    let starts0 = totalStartsRust;
    let bd = 0, sd = 0, chunks = 0;
    const decoCache = new Map();
    for (let z = r.z0; z <= r.z1; z++) {
      for (let x = r.x0; x <= r.x1; x++) {
        getTemplate(x, z);
        const d = compareChunk(rawR, rawJ, x, z, r.tag, decoCache);
        chunks++;
        bd += d.blockDiffs;
        sd += d.startDiffs;
      }
    }
    report.push({ seed, tag: r.tag, x0: r.x0, z0: r.z0, x1: r.x1, z1: r.z1, chunks, blockDiffs: bd, startDiffs: sd, starts: totalStartsRust - starts0 });
    if (bd || sd) bad.push(`seed ${seed} ${r.tag} ${r.x0},${r.z0}..${r.x1},${r.z1}: blockDiffs=${bd} startDiffs=${sd}`);
  }
  const info = rawR.structuresInfo;
  if (!info || !info.used || info.error) bad.push(`seed ${seed}: Rust structures not active after run: ${JSON.stringify(info)}`);
}

const ok = bad.length === 0 && totalChunks > 0;
const out = {
  chunksCompared: totalChunks,
  blockDiffs: totalBlockDiffs,
  startDiffs: totalStartDiffs,
  startsRust: totalStartsRust,
  startsJs: totalStartsJs,
  coveredStructures: Object.fromEntries([...covered.entries()].sort()),
  rustMsPerChunk: totalChunks ? +(totalRustMs / totalChunks).toFixed(2) : null,
  jsMsPerChunk: totalChunks ? +(totalJsMs / totalChunks).toFixed(2) : null,
  regions: report,
  ok,
  failures: bad.slice(0, 40),
};
if (JSON_OUT) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(`structures-diff: ${totalChunks} chunks compared, ${totalBlockDiffs} blocks differ, ` +
    `${totalStartDiffs} starts differ (${totalStartsRust} Rust starts / ${totalStartsJs} JS starts)`);
  console.log(`structures-diff: node structures ${out.rustMsPerChunk} ms/chunk (Rust) vs ` +
    `${out.jsMsPerChunk} ms/chunk (JS) over ${totalChunks} chunks`);
  console.log('structures-diff: covered ' + Object.entries(out.coveredStructures).map(([k, v]) => `${k} x${v}`).join(', '));
  if (bad.length) console.log(bad.slice(0, 20).join('\n'));
  console.log(out.ok ? 'PASS' : 'FAIL');
}
process.exit(ok ? 0 : 1);
