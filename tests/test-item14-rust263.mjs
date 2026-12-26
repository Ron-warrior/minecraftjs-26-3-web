// Gate: item 14 Rust template/fossil features and the tag-id source check.
//
// Covers:
//   * mc263-features.bin marks all 373 placed entries supported (the 16
//     template/fossil entries now run in the Rust kernel), and the appended
//     template section carries the 28 real .nbt templates + orientation rows;
//   * Rust TemplateFeature (desert well, all sulfur spring template configs)
//     matches the JS 26.3 algorithm block for block for several seeds,
//     including the desert-well rule/append_loot block-entity records and
//     exact LootTableSeed;
//   * Rust FossilFeature (fossil_lower diamonds, fossil_upper coal) matches
//     the JS 26.3 algorithm block for block for several rarity-passing seeds;
//   * APPLY_WATERLOGGING produces the same waterlogged slab states in Rust
//     and JS;
//   * item 12 tag numeric IDs: the 26.3 client jar has no numeric tag-id
//     source, and the existing plain-reason note stays in tools/build-tags263.
//
// Run: node tests/test-item14-rust263.mjs
import fs from 'node:fs';

const root = process.cwd() + '/';
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import(root + 'app/mcrs/loader.js');
await loadMcrs();
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const { initBlocks263, stateWith263, defaultState263, blockForState, valueOfState263 } = await import(root + 'app/js/world/blocks263.js');
const { initBiomes263 } = await import(root + 'app/js/world/biomes263.js');
const T = await import(root + 'app/js/local/vanilla26/template263.js');
const { FeatureWorld263 } = await import(root + 'app/js/local/vanilla26/features263.js');
const { makeGapG3 } = await import(root + 'app/js/local/vanilla26/features-gap-g3-263.js');
const { makeGapG4 } = await import(root + 'app/js/local/vanilla26/features-gap-g4-263.js');
const { WorldgenRandom263 } = await import(root + 'app/js/local/vanilla26/random.js');
const { createWasmFeatures263 } = await import(root + 'app/js/local/vanilla26/features-wasm263.js');

let checks = 0;
let fails = 0;
const check = (cond, msg) => {
  checks++;
  if (!cond) { fails++; console.error('FAIL ' + msg); }
  else console.log('PASS ' + msg);
};
const eq = (a, b, msg) => check(a === b, msg + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')');

const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
initBlocks263(blocks263);
initBiomes263(biomes263);
check(T.tryLoadDefaultPackNode(), 'real 26.3 template pack loads');
const biomeList = Array.isArray(biomes263) ? biomes263 : biomes263.biomes;

// ---- 1. feature table flags and appended template data --------------------
{
  const b = fs.readFileSync(root + 'app/data/mc263-features.bin');
  const magic = b.subarray(0, 4).toString('ascii');
  eq(magic, 'F263', 'feature table magic F263');
  let o = 4;
  const u32 = () => { const v = b.readUInt32LE(o); o += 4; return v; };
  eq(u32(), 1, 'feature table version 1');
  const nS = u32(); o += nS * 4;
  const nStr = u32();
  const strings = [];
  for (let i = 0; i < nStr; i++) { const l = u32(); strings.push(b.subarray(o, o + l).toString('utf8')); o += l; }
  const stateN = u32(); o += stateN * 2;
  const nB = u32(); o += nB * 24;
  const nP = u32(); o += nP * 16;
  const nPV = u32(); o += nPV * 4;
  const s1 = u32(); o += s1;
  const s2 = u32(); o += s2;
  const tagWords = u32(); o += stateN * tagWords * 4;
  const nTagNames = u32(); o += nTagNames * 4;
  const nProv = u32(); o += nProv * 8;
  const nNodes = u32(); const nodesOff = o; o += nNodes * 48;
  const nDoubles = u32(); o += nDoubles * 8;
  const nInts = u32(); o += nInts * 4;
  const placedCount = u32();
  let supported = 0;
  for (let i = 0; i < placedCount; i++) {
    const flags = b.readUInt32LE(o + 12);
    if (flags & 1) supported++;
    o += 16;
  }
  eq(placedCount, 373, 'feature table has 373 placed entries');
  eq(supported, 373, 'all 373 placed entries are marked Rust-supported (including 16 template/fossil)');
  const nNodesFn = (i, k) => b.readInt32LE(nodesOff + i * 48 + k * 4);
  // Count the F_GAP(template/fossil) placed entries directly from the table.
  let tplEntries = 0, fossilEntries = 0;
  let po = nodesOff + nNodes * 48 + 4 + nDoubles * 8 + 4 + nInts * 4 + 4;
  for (let i = 0; i < placedCount; i++) {
    const f = b.readInt32LE(po);
    if (f >= 0 && nNodesFn(f, 0) === 160) {
      const ty = strings[nNodesFn(f, 1)];
      if (ty === 'minecraft:template') tplEntries++;
      else if (ty === 'minecraft:fossil') { fossilEntries++; eq(b.readUInt32LE(po + 12) & 1, 1, 'fossil placed entry ' + i + ' is supported'); }
    }
    po += 16;
  }
  eq(fossilEntries, 2, 'two fossil placed entries are in the table');
  eq(tplEntries, 7, 'seven template placed entries are in the table (3 desert-well + 4 sulfur-spring)');

  // Walk from the placed table to the appended biome temperatures and then
  // the feature-template section.
  const checkAppended = (() => {
    // Re-walk from known header offsets saved before the placed table.
    let q = nodesOff + nNodes * 48 + 4 + nDoubles * 8 + 4 + nInts * 4 + 4;
    q += placedCount * 16;
    const rows = b.readUInt32LE(q); q += 4;
    const words = b.readUInt32LE(q); q += 4;
    const rowIds = b.readUInt32LE(q); q += 4;
    q += rowIds * 4;
    q += rows * words * 4;
    const nt = b.readUInt32LE(q); q += 4 + nt * 8 + nt;
    if (q + 4 > b.length) return null;
    const nT = b.readUInt32LE(q); q += 4;
    let ids = 0;
    for (let i = 0; i < nT; i++) {
      if (q + 12 > b.length) return null;
      ids++;
      const palc = b.readUInt16LE(q + 10); q += 12;
      for (let j = 0; j < palc; j++) { const cnt = b.readUInt32LE(q); q += 4 + cnt * 9; }
    }
    if (q + 4 > b.length) return null;
    const nOrient = b.readUInt32LE(q); q += 4 + nOrient * 26;
    return { nT, ids, nOrient, end: q };
  })();
  check(!!checkAppended, 'feature table has the appended feature-template section');
  if (checkAppended) {
    eq(checkAppended.nT, 28, 'appended section has all 28 real templates');
    eq(checkAppended.nOrient, 20, 'appended section has 20 orientation rows');
    eq(checkAppended.end, b.length, 'appended template section ends exactly at EOF');
  }
}

// ---- 2. Rust TemplateFeature / FossilFeature parity -----------------------
const tables = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-features.bin'));
const featureWasm = createWasmFeatures263({
  seed: 42n, tables, biomeNames: biomeList.map((b) => ({ id: b.id, name: b.name })),
  minY: -64, height: 384, seaLevel: 63,
});
check(featureWasm.ready && !featureWasm.info.error, 'Rust feature bridge initializes (' + JSON.stringify(featureWasm.info) + ')');
eq(featureWasm.info.supported, 373, 'bridge reports 373 Rust-supported placed features');

const STONE = stateWith263('stone');
const BEDROCK = stateWith263('bedrock');
const AIR = defaultState263('air');
const WATER = defaultState263('water');
const desertId = biomeList.find((b) => b.name.replace(/^minecraft:/, '') === 'desert').id;

function makeWorld(opts = {}) {
  const { fillWater = false, biomeId = desertId, fillBlock = STONE } = opts;
  const chunks = new Map();
  for (let cz = -2; cz <= 2; cz++) for (let cx = -2; cx <= 2; cx++) {
    const blocks = new Uint16Array(16 * 384 * 16);
    for (let y = -64; y <= 20; y++) {
      const base = (y + 64) << 8;
      for (let i = 0; i < 256; i++) blocks[base + i] = fillBlock;
    }
    if (fillWater) {
      for (let y = 21; y <= 90; y++) {
        const base = (y + 64) << 8;
        for (let i = 0; i < 256; i++) blocks[base + i] = WATER;
      }
    }
    const biomes = new Uint8Array(24 * 64); biomes.fill(biomeId);
    chunks.set(cx + ',' + cz, { blocks, biomes, _dirty: false });
  }
  chunks._peek = chunks.get.bind(chunks);
  const world = new FeatureWorld263({
    chunks, minY: -64, height: 384, tags: new Map(), providers: new Map(),
    biomeTags: null, biomeZoomSeed: 0n,
  });
  return { world, chips: chunks };
}
function snapshot(chips) {
  const out = new Map();
  for (const [k, c] of chips) if (/^-?\d+,-?\d+$/.test(k)) out.set(k, c.blocks.slice());
  return out;
}
function diffSnap(a0, b0) {
  const a = snapshot(a0), b = snapshot(b0);
  let n = 0, first = null;
  for (const [k, ba] of a) {
    const bb = b.get(k);
    for (let i = 0; i < ba.length; i++) {
      if (ba[i] !== bb[i]) { n++; if (!first) first = [k, i & 15, (i >> 8) - 64, (i >> 4) & 15, ba[i], bb[i]]; }
    }
  }
  return { n, first };
}
const bigNorm = (v) => {
  if (typeof v === 'bigint') return v.toString() + 'n';
  if (Array.isArray(v)) return v.map(bigNorm);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v).sort()) o[k] = bigNorm(v[k]);
    return o;
  }
  return v;
};
const recNorm = (world) => bigNorm(world.takeFeatureBlockEntities(0, 0));
function runRust(placedIdx, seed, origin, worldOpts) {
  const { world, chips } = makeWorld(worldOpts);
  featureWasm.begin(world);
  const ok = featureWasm.run(placedIdx, 0, 0, seed, origin.x, origin.y, origin.z);
  if (!ok) throw new Error('Rust feature run failed for idx ' + placedIdx);
  return { chips, recs: recNorm(world), writes: featureWasm.lastWrites };
}
function runJs(make, cfg, seed, origin, pre, worldOpts) {
  const { world, chips } = makeWorld(worldOpts);
  const rng = new WorldgenRandom263(seed);
  let o = { ...origin };
  if (pre) o = pre(rng, o);
  make(cfg, {}).place({ world, minY: -64, height: 384 }, rng, o);
  return { chips, recs: recNorm(world) };
}

const seeds = [0n, 42n, 263n, 123456789n];
const desertWell = data.features['minecraft:desert_well'];

// Desert well: base well (offset y -2), then both suspicious-sand overlays.
for (const seed of seeds) {
  {
    const rr = runRust(281, seed, { x: 0, y: 80, z: 0 });
    const jj = runJs(makeGapG3, desertWell.features[0].feature, seed, { x: 0, y: 78, z: 0 });
    const d = diffSnap(jj.chips, rr.chips);
    check(d.n === 0, 'TemplateFeature desert_well/well seed ' + seed + ' matches JS (' + d.n + ' diffs) ' + (d.first ? JSON.stringify(d.first) : ''));
  }
  for (const [idx, ci] of [[282, 1], [283, 2]]) {
    const fe = desertWell.features[ci];
    const rr = runRust(idx, seed, { x: 0, y: 80, z: 0 });
    const jj = runJs(makeGapG3, fe.feature, seed, { x: 0, y: 80, z: 0 }, (rng, o) => {
      const off = fe.placement[0].placements[rng.nextInt(fe.placement[0].placements.length)];
      return { x: o.x + (off.x | 0), y: o.y + (off.y | 0), z: o.z + (off.z | 0) };
    });
    const d = diffSnap(jj.chips, rr.chips);
    check(d.n === 0, 'TemplateFeature desert well suspicious sand seed ' + seed + ' idx ' + idx + ' matches JS (' + d.n + ' diffs) ' + (d.first ? JSON.stringify(d.first) : ''));
    check(jj.recs.length === rr.recs.length && JSON.stringify(jj.recs) === JSON.stringify(rr.recs),
      'desert well suspicious sand block-entity record seed ' + seed + ' matches JS (' + JSON.stringify(rr.recs) + ')');
    if (jj.recs.length && rr.recs.length) {
      eq(rr.recs[0].nbt.LootTable, 'minecraft:archaeology/desert_well', 'append_loot keeps the real desert_well loot table');
      eq(rr.recs[0].block, 'suspicious_sand', 'block-entity record block name is suspicious_sand');
    }
  }
}

// All four sulfur-spring template configs (10 real templates).
const sulfurLeaves = [];
const sulfur = data.features['minecraft:sulfur_spring'];
for (const e of sulfur.features) {
  const seq = e.data.feature;
  for (const child of seq.features) if (child.feature && child.feature.type === 'minecraft:template') sulfurLeaves.push({ cfg: child.feature, placement: child.placement });
}
eq(sulfurLeaves.length, 4, 'sulfur_spring has four template feature configs');
const sulfurIdx = [358, 360, 362, 364];
for (let li = 0; li < sulfurLeaves.length; li++) {
  for (const seed of seeds) {
    const off = sulfurLeaves[li].placement[0];
    const rr = runRust(sulfurIdx[li], seed, { x: 0, y: 80, z: 0 });
    const jj = runJs(makeGapG3, sulfurLeaves[li].cfg, seed, { x: 0, y: 80 + (off.y | 0), z: 0 });
    const d = diffSnap(jj.chips, rr.chips);
    check(d.n === 0, 'TemplateFeature sulfur_spring leaf ' + li + ' seed ' + seed + ' matches JS (' + d.n + ' diffs) ' + (d.first ? JSON.stringify(d.first) : ''));
  }
}

// FossilFeature: top-level placed entries 67 (fossil_lower/diamonds) and
// 68 (fossil_upper/coal), using seeds where the real rarity-1/64 modifier passes.
const anchorVal = (a) => {
  if (a == null) return 0;
  if ('above_bottom' in a) return -64 + (a.above_bottom | 0);
  if ('below_top' in a) return -64 + 384 - 1 - (a.below_top | 0);
  if ('relative_to_sea_level' in a) return 63 + (a.relative_to_sea_level | 0);
  return (a.absolute | 0);
};
function findSeedForRarity(start) {
  for (let s = start; s < start + 100000n; s++) {
    if (new WorldgenRandom263(s).nextFloat() < 1 / 64) return s;
  }
  throw new Error('no rarity-passing seed found');
}
for (const [idx, name] of [[67, 'minecraft:fossil_lower'], [68, 'minecraft:fossil_upper']]) {
  const def = data.placed[name];
  const cfg = data.features[def.feature];
  let rawSeed = idx === 67 ? 1n : 77777n;
  for (let k = 0; k < 5; k++) {
    const seed = findSeedForRarity(rawSeed);
    rawSeed = seed + 1n;
    const rr = runRust(idx, seed, { x: 0, y: -64, z: 0 });
    const jj = runJs(makeGapG4, cfg, seed, { x: 0, y: -64, z: 0 }, (rng, o) => {
      if (!(rng.nextFloat() < 1 / 64)) return null;
      const x = o.x + rng.nextInt(16);
      const z = o.z + rng.nextInt(16);
      const hmod = def.placement.find((m) => m.type === 'minecraft:height_range');
      const h = hmod.height;
      const min = anchorVal(h.min_inclusive);
      const max = anchorVal(h.max_inclusive);
      const y = min + rng.nextInt(max - min + 1);
      return { x, y, z };
    });
    const d = diffSnap(jj.chips, rr.chips);
    check(d.n === 0, 'FossilFeature ' + name + ' seed ' + seed + ' matches JS (' + d.n + ' diffs) ' + (d.first ? JSON.stringify(d.first) : ''));
    check(rr.writes > 0, 'FossilFeature ' + name + ' seed ' + seed + ' wrote blocks (' + rr.writes + ')');
  }
}

// protected_blocks (#minecraft:features_cannot_replace): a bedrock world
// makes every fossil target protected, so both paths drop every block.
{
  const def = data.placed['minecraft:fossil_lower'];
  const cfg = data.features[def.feature];
  const seed = 18n;
  const pre = (rng, o) => {
    if (!(rng.nextFloat() < 1 / 64)) return null;
    const x = o.x + rng.nextInt(16);
    const z = o.z + rng.nextInt(16);
    const hmod = def.placement.find((m) => m.type === 'minecraft:height_range');
    const h = hmod.height;
    const min = anchorVal(h.min_inclusive);
    const max = anchorVal(h.max_inclusive);
    const y = min + rng.nextInt(max - min + 1);
    return { x, y, z };
  };
  const wopts = { fillBlock: BEDROCK };
  const rr = runRust(67, seed, { x: 0, y: -64, z: 0 }, wopts);
  const jj = runJs(makeGapG4, cfg, seed, { x: 0, y: -64, z: 0 }, pre, wopts);
  const d = diffSnap(jj.chips, rr.chips);
  check(d.n === 0 && rr.writes === 0, 'protected_blocks keeps world bedrock and drops protected fossil blocks in Rust and JS (diffs ' + d.n + ', writes ' + rr.writes + ')');
}

// APPLY_WATERLOGGING: the desert well placed into water waterlogs its slab
// states identically in Rust and JS.
{
  const rr = runRust(281, 42n, { x: 0, y: 80, z: 0 }, { fillWater: true });
  const jj = runJs(makeGapG3, desertWell.features[0].feature, 42n, { x: 0, y: 78, z: 0 }, null, { fillWater: true });
  const d = diffSnap(jj.chips, rr.chips);
  check(d.n === 0, 'Rust APPLY_WATERLOGGING matches JS for the desert well (' + d.n + ' diffs)');
  let wlRust = 0;
  for (const c of rr.chips.values()) {
    if (!c || !(c.blocks instanceof Uint16Array)) continue;
    for (let i = 0; i < c.blocks.length; i++) {
      const st = c.blocks[i];
      const b = blockForState(st);
      if (b && b.name === 'sandstone_slab' && String(valueOfState263(st, 'waterlogged')) === 'true') wlRust++;
    }
  }
  check(wlRust > 0, 'desert well writes waterlogged sandstone_slab states in water (' + wlRust + ')');
}

// ---- 3. item 12 tag numeric IDs source check ------------------------------
{
  const buildSrc = fs.readFileSync(root + 'tools/build-tags263.mjs', 'utf8')
    .replace(/\n\/\/ ?/g, ' ');
  check(/does not store Mojang's numeric tag registry ids/.test(buildSrc)
    && /client jar does not ship the data generator's registries\.json/.test(buildSrc),
    'build-tags263 keeps the plain-reason numeric-tag-id note');
  const tags = load('app/data/mc263-tags.json');
  check(tags && tags.registry && tags.tags && tags.counts && !('tagIds' in tags) && !('numericIds' in tags),
    'mc263-tags.json stores resource-name tags with resolved members, no fabricated numeric ids');
  // The client jar ships data JSON but no data-generator registries.json /
  // reports directory. Check the zip central directory names directly.
  const jarPath = root + 'external/vanilla263/client.jar';
  if (fs.existsSync(jarPath)) {
    const buf = fs.readFileSync(jarPath);
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    let hasRegistries = false, hasReports = false, hasTags = false;
    if (eocd >= 0) {
      const total = buf.readUInt16LE(eocd + 10);
      let p = buf.readUInt32LE(eocd + 16);
      for (let n = 0; n < total; n++) {
        const nameLen = buf.readUInt16LE(p + 28);
        const extraLen = buf.readUInt16LE(p + 30);
        const commentLen = buf.readUInt16LE(p + 32);
        const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
        if (name.endsWith('registries.json')) hasRegistries = true;
        if (name.startsWith('reports/')) hasReports = true;
        if (name.startsWith('data/minecraft/tags/')) hasTags = true;
        p += 46 + nameLen + extraLen + commentLen;
      }
    }
    check(hasTags && !hasRegistries && !hasReports,
      '26.3 client jar has tag resource JSON but no numeric tag-id report (registries.json/reports)');
  } else {
    console.log('SKIP jar source check: external/vanilla263/client.jar absent');
  }
}

console.log('item 14 rust features: ' + checks + ' checks, ' + fails + ' failed');
if (fails) process.exit(1);
