// 26.3 Rust Beardifier gate (item 11).
// Run: node tests/test-rust-beardifier263.mjs
//
// Checks the Rust d263 op 33 / d263_beardifier_* exports against the JS
// Beardifier and against the vanilla 26.3 formula (Beardifier.java):
//   - kernel table upload (13,824 f32 entries) matches JS/Java Math.pow exactly
//   - sampleValue bit-for-bit for every TerrainAdjustment (none, bury,
//     beard_thin, beard_box, encapsulate) and jigsaw junctions, including
//     groundLevelDelta and empty/cleared state
//   - a real final-density-shaped tree (add(const, beardifier)) through
//     createWasmDensity263 matches the JS DensityContext per block, and
//     fill(cx,cz) / fill(cx,cz,null) clear the Rust state
//   - Rust (staged) and JS generator terrain chunks agree block-for-block
//     around real adapted structures (trial_chambers, village, ancient_city,
//     trail_ruins) and differ from the structures-off base terrain
import fs from 'node:fs';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const f32 = Math.fround;
let checks = 0, fails = 0;
const t0 = Date.now();
const ok = (cond, msg) => {
  checks++;
  if (cond) console.log('PASS ' + msg);
  else { console.error('FAIL ' + msg); fails++; }
};
const bare = (v) => String(v ?? '').toLowerCase().replace(/^minecraft:/, '');

// ---- wasm core -------------------------------------------------------------
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(
  fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import(root + 'app/mcrs/loader.js');
const api = await loadMcrs();
ok(api.impl === 'wasm' && typeof api.d263Chunk === 'function', 'wasm core loaded (d263 pipeline)');
ok(typeof api.d263BeardifierSet === 'function' && typeof api.raw?.d263_beardifier_set === 'function',
  'loader exposes d263BeardifierSet (d263_beardifier_set export)');
ok(typeof api.d263BeardifierRigidBuf === 'function' && api.d263BeardifierRigidBuf() > 0 &&
   typeof api.d263BeardifierJunctionBuf === 'function' && api.d263BeardifierJunctionBuf() > 0,
  'Rust scratch buffers for rigid/junction records are available');
ok(typeof api.d263BeardifierKernelBuf === 'function' && api.d263BeardifierKernelBuf() > 0 &&
   typeof api.d263BeardifierKernelReady === 'function',
  'Rust kernel table buffer + ready export are available');

const B = await import(root + 'app/js/local/vanilla26/beardifier263.js');
const D = await import(root + 'app/js/local/vanilla26/density263.js');
const W = await import(root + 'app/js/local/vanilla26/density-wasm263.js');

// ---- vanilla formula reference (Java float literals: 0.8F / 0.4F) ----------
// Uses the already-verified pure helpers from beardifier263.js; only the
// accumulation factors are written as f32(Math.fround(0.8)) like Java's
// `* 0.8F` / `* 0.4F`, so this is independent of a double-rounded 0.8/0.4.
const ADAPT_CODE = { none: 0, bury: 1, beard_thin: 2, beard_box: 3, encapsulate: 4 };
function box6(r) {
  const b = r.box !== undefined ? r.box : r.boundingBox;
  if (!b) return null;
  if (Array.isArray(b)) return [b[0] | 0, b[1] | 0, b[2] | 0, b[3] | 0, b[4] | 0, b[5] | 0];
  return [b.minX | 0, b.minY | 0, b.minZ | 0, b.maxX | 0, b.maxY | 0, b.maxZ | 0];
}
function refSample(rigids, junctions, x, y, z) {
  x |= 0; y |= 0; z |= 0;
  let noise = 0;
  for (const r of rigids || []) {
    const adapt = ADAPT_CODE[bare(
      r.terrainAdjustment !== undefined ? r.terrainAdjustment
        : (r.terrain_adaptation !== undefined ? r.terrain_adaptation : r.adapt))] | 0;
    if (adapt === 0) continue;
    const b = box6(r);
    if (!b) continue;
    const gd = Number.isFinite(r.groundLevelDelta) ? (r.groundLevelDelta | 0) : 0;
    const dx = Math.max(0, Math.max(b[0] - x, x - b[3]));
    const dz = Math.max(0, Math.max(b[2] - z, z - b[5]));
    const groundY = b[1] + gd;
    const dyToGround = y - groundY;
    if (adapt === 1) {
      noise = f32(noise + B.buryContribution(f32(dx), f32(f32(dyToGround) / 2.0), f32(dz)));
    } else if (adapt === 2 || adapt === 3) {
      const dy = adapt === 2 ? dyToGround : Math.max(0, Math.max(groundY - y, y - b[4]));
      noise = f32(noise + f32(B.beardContribution(dx, dy, dz, dyToGround) * f32(0.8)));
    } else if (adapt === 4) {
      const dy = Math.max(0, Math.max(b[1] - y, y - b[4]));
      noise = f32(noise + f32(B.buryContribution(f32(dx / 2.0), f32(dy / 2.0), f32(dz / 2.0)) * f32(0.8)));
    }
  }
  for (const j of junctions || []) {
    const dx = x - (j.sourceX | 0);
    const dy = y - (j.sourceGroundY | 0);
    const dz = z - (j.sourceZ | 0);
    noise = f32(noise + f32(B.beardContribution(dx, dy, dz, dy) * f32(0.4)));
  }
  return noise;
}

// ---- helper: write one encoded Beardifier into the Rust scratch + set ------
function rustSet(beard) {
  const enc = B.encodeBeardifier263(beard);
  const buf = api.mcrsMemory().buffer;
  const rp = api.d263BeardifierRigidBuf();
  const jp = api.d263BeardifierJunctionBuf();
  if (enc.rigids.length) new Int32Array(buf, rp, enc.rigids.length).set(enc.rigids);
  if (enc.junctions.length) new Int32Array(buf, jp, enc.junctions.length).set(enc.junctions);
  return api.d263BeardifierSet(rp, enc.rigids.length / 8, jp, enc.junctions.length / 3);
}
function rustSample(rigids, junctions, x, y, z) {
  const rc = rustSet({ rigids, junctions });
  if (rc !== 0) throw new Error('d263BeardifierSet rc ' + rc);
  return api.raw.d263_beardifier_sample(x | 0, y | 0, z | 0);
}

// The descriptor covers every adaptation, a groundLevelDelta, a terrain_matching
// piece (ignored by both encoders), and two junctions.
const BEARD = {
  rigids: [
    { box: [4, 64, 4, 10, 72, 10], terrainAdjustment: 'beard_thin', groundLevelDelta: 0 },
    { box: [-12, 60, -12, -6, 66, -6], terrainAdjustment: 'beard_box', groundLevelDelta: 1 },
    { box: [20, 62, 20, 26, 70, 26], terrainAdjustment: 'bury', groundLevelDelta: 0 },
    { box: [-28, 62, 20, -22, 70, 26], terrainAdjustment: 'encapsulate', groundLevelDelta: 0 },
    { box: [0, 64, 24, 4, 68, 28], terrainAdjustment: 'beard_thin', groundLevelDelta: 0 },
    { box: [8, 64, 8, 12, 68, 12], terrainAdjustment: 'beard_thin', groundLevelDelta: 0, projection: 'terrain_matching' },
  ],
  junctions: [
    { sourceX: 8, sourceGroundY: 68, sourceZ: 8 },
    { sourceX: -3, sourceGroundY: 60, sourceZ: 6 },
  ],
};

// terrain_matching pieces are not RIGID, so neither encoder adds them.
const BEARD_ACTIVE = {
  rigids: BEARD.rigids.filter((r) => r.projection !== 'terrain_matching'),
  junctions: BEARD.junctions,
};

// ---- 1. kernel table upload ------------------------------------------------
{
  ok(B.BEARD_KERNEL.length === 24 * 24 * 24, 'JS kernel table has 24^3 entries');
  const w = W.createWasmDensity263({
    ctx: D.loadDensityContext263({
      seed: '42',
      density: new Map([['test/root', {
        type: 'minecraft:add', left: { type: 'minecraft:constant', value: 0.25 },
        right: { type: 'minecraft:beardifier' },
      }]]),
      noise: new Map(),
    }),
    rootId: 'test/root', minY: -64, height: 384, slot: 0,
  });
  w.fill(0, 0, BEARD);
  const kp = api.d263BeardifierKernelBuf();
  const wasmKernel = new Float32Array(api.mcrsMemory().buffer, kp, B.BEARD_KERNEL.length);
  const u32 = new Uint32Array(api.mcrsMemory().buffer, kp, B.BEARD_KERNEL.length);
  const jbits = new Uint32Array(B.BEARD_KERNEL.buffer, B.BEARD_KERNEL.byteOffset, B.BEARD_KERNEL.length);
  let bitDiffs = 0;
  for (let i = 0; i < jbits.length; i++) if (u32[i] !== jbits[i]) bitDiffs++;
  ok(bitDiffs === 0, 'uploaded Rust kernel table matches JS f32 kernel bit-for-bit (' + bitDiffs + ' diffs)');
  let maxV = -1;
  for (let i = 0; i < wasmKernel.length; i++) if (wasmKernel[i] > maxV) maxV = wasmKernel[i];
  const peak = f32(Math.exp(-0.25 / 16.0));
  const i12 = 12 * 24 * 24 + 12 * 24 + 12;
  ok(maxV === peak && wasmKernel[i12] === peak && wasmKernel[i12 - 1] === peak,
    'kernel peak is exp(-0.25/16) at (12,12,12) and (12,11,12)');
}

// ---- 2. Rust sampleValue vs vanilla formula and JS -------------------------
{
  const pts = [];
  for (let y = 52; y <= 82; y += 2) {
    for (let z = -32; z <= 32; z += 4) {
      for (let x = -32; x <= 32; x += 4) pts.push([x, y, z]);
    }
  }
  // per-adaptation isolated descriptors at fixed columns
  const single = [
    ['beard_thin', { box: [4, 64, 4, 10, 72, 10], terrainAdjustment: 'beard_thin', groundLevelDelta: 0 }],
    ['beard_box', { box: [-12, 60, -12, -6, 66, -6], terrainAdjustment: 'beard_box', groundLevelDelta: 1 }],
    ['bury', { box: [20, 62, 20, 26, 70, 26], terrainAdjustment: 'bury', groundLevelDelta: 0 }],
    ['encapsulate', { box: [-28, 62, 20, -22, 70, 26], terrainAdjustment: 'encapsulate', groundLevelDelta: 0 }],
  ];
  for (const [adapt, rigid] of single) {
    let refDiff = 0, jsDiff = 0, nonZero = 0, firstRef = null;
    for (const [x, y, z] of pts) {
      const r = rustSample([rigid], [], x, y, z);
      const ref = refSample([rigid], [], x, y, z);
      const jsv = B.sampleBeardifier([rigid], [], x, y, z);
      if (!Object.is(r, ref)) { refDiff++; if (!firstRef) firstRef = { x, y, z, r, ref }; }
      if (!Object.is(r, jsv)) jsDiff++;
      if (r !== 0) nonZero++;
    }
    ok(refDiff === 0, `Rust ${adapt} matches vanilla formula bit-for-bit over ${pts.length} columns` +
      (firstRef ? ' first ' + JSON.stringify(firstRef) : ''));
    ok(jsDiff === 0, `Rust ${adapt} matches JS sampleBeardifier bit-for-bit (${jsDiff} diffs)`);
    ok(nonZero > 0 && nonZero < pts.length, `${adapt} field is non-zero near the piece and zero far away (${nonZero} non-zero)`);
  }
  // none contributes zero
  {
    let d = 0;
    const none = { box: [4, 64, 4, 10, 72, 10], terrainAdjustment: 'none', groundLevelDelta: 0 };
    for (const [x, y, z] of pts) if (rustSample([none], [], x, y, z) !== 0) d++;
    ok(d === 0, 'terrain adaptation none contributes zero in Rust');
  }
  // junctions only
  {
    let refDiff = 0, jsDiff = 0, nonZero = 0;
    for (const [x, y, z] of pts) {
      const r = rustSample([], BEARD.junctions, x, y, z);
      const ref = refSample([], BEARD.junctions, x, y, z);
      const jsv = B.sampleBeardifier([], BEARD.junctions, x, y, z);
      if (!Object.is(r, ref)) refDiff++;
      if (!Object.is(r, jsv)) jsDiff++;
      if (r !== 0) nonZero++;
    }
    ok(refDiff === 0 && jsDiff === 0 && nonZero > 0,
      `junction contributions match Rust/formula/JS bit-for-bit (${nonZero} non-zero, ${refDiff}/${jsDiff} diffs)`);
  }
  // mixed descriptor (all adaptations + junctions + terrain_matching skipped)
  {
    let refDiff = 0, jsDiff = 0, firstRef = null, nonZero = 0, maxAbs = 0;
    for (const [x, y, z] of pts) {
      const r = rustSample(BEARD.rigids, BEARD.junctions, x, y, z);
      const ref = refSample(BEARD.rigids.filter((q) => q.projection !== 'terrain_matching'), BEARD.junctions, x, y, z);
      const jsv = B.sampleBeardifier(BEARD.rigids, BEARD.junctions, x, y, z);
      if (!Object.is(r, ref)) { refDiff++; if (!firstRef) firstRef = { x, y, z, r, ref }; }
      if (!Object.is(r, jsv)) jsDiff++;
      if (r !== 0) nonZero++;
      if (Math.abs(r) > maxAbs) maxAbs = Math.abs(r);
    }
    ok(refDiff === 0, 'mixed Beardifier matches the vanilla formula bit-for-bit' +
      (firstRef ? ' first ' + JSON.stringify(firstRef) : ''));
    ok(jsDiff === 0, 'mixed Beardifier matches JS sampleBeardifier bit-for-bit (' + jsDiff + ' diffs)');
    ok(nonZero > 0 && maxAbs > 0.1, 'mixed Beardifier has a strong non-zero field (' + maxAbs.toFixed(3) + ')');
  }
  // empty state and set() validation
  {
    ok(api.d263BeardifierSet(0, 0, 0, 0) === 0, 'd263_beardifier_set(0,0,0,0) clears the state');
    let d = 0;
    for (const [x, y, z] of [[8, 68, 8], [5, 60, 5], [-25, 65, 23]]) {
      if (api.raw.d263_beardifier_sample(x, y, z) !== 0) d++;
    }
    ok(d === 0, 'cleared Rust Beardifier returns 0 everywhere');
    ok(api.d263BeardifierSet(api.d263BeardifierRigidBuf(), 999999, 0, 0) < 0,
      'd263_beardifier_set rejects a count over the buffer cap');
    api.d263BeardifierSet(0, 0, 0, 0);
  }
}

// ---- 3. density volume integration (add(const, beardifier)) ----------------
{
  const density = new Map([['test/root', {
    type: 'minecraft:add',
    left: { type: 'minecraft:constant', value: 0.25 },
    right: { type: 'minecraft:beardifier' },
  }]]);
  const ctx = D.loadDensityContext263({ seed: '42', density, noise: new Map() });
  const wd = W.createWasmDensity263({ ctx, rootId: 'test/root', minY: -64, height: 384, slot: 0 });
  const vol = wd.fill(0, 0, BEARD);
  ok(!!vol && wd.info.used === true && !wd.error, 'wasm density fill with Beardifier succeeds');
  const jsRoot = ctx.sampler('test/root');
  // formula reference (not the JS module, which may round 0.8 as a double)
  ctx.beardifier = { sampleValue: (x, y, z) => refSample(BEARD_ACTIVE.rigids, BEARD_ACTIVE.junctions, x, y, z) };
  let refDiffs = 0, firstRef = null, nonConst = 0;
  for (let y = 40; y <= 100; y++) {
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        const idx = x + (z << 4) + ((y + 64) << 8);
        const want = f32(jsRoot.sample(ctx, x, y, z));
        const got = vol[idx];
        if (!Object.is(got, want)) { refDiffs++; if (!firstRef) firstRef = { x, y, z, got, want }; }
        if (got !== 0.25) nonConst++;
      }
    }
  }
  ok(refDiffs === 0, 'wasm density volume (Rust op 33) matches JS formula sampler bit-for-bit' +
    (firstRef ? ' first ' + JSON.stringify(firstRef) : ''));
  ok(nonConst > 1000, 'Beardifier changes the wasm density volume near the pieces (' + nonConst + ' cells)');

  // JS module parity (createBeardifier263)
  ctx.beardifier = B.createBeardifier263(BEARD);
  const v2 = wd.fill(0, 0, BEARD);
  let jsDiffs = 0, firstJs = null;
  for (let y = 40; y <= 100; y++) {
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        const idx = x + (z << 4) + ((y + 64) << 8);
        const want = f32(jsRoot.sample(ctx, x, y, z));
        const got = v2[idx];
        if (!Object.is(got, want)) { jsDiffs++; if (!firstJs) firstJs = { x, y, z, got, want }; }
      }
    }
  }
  ok(jsDiffs === 0, 'Rust density volume matches JS createBeardifier263 bit-for-bit (' + jsDiffs + ' diffs)' +
    (firstJs ? ' first ' + JSON.stringify(firstJs) : ''));

  // fill without a Beardifier clears the Rust state (no stale pieces).
  const vClear = wd.fill(0, 0);
  let stale = 0;
  for (let y = 40; y <= 100; y++) {
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        if (vClear[x + (z << 4) + ((y + 64) << 8)] !== 0.25) stale++;
      }
    }
  }
  ok(stale === 0, 'fill(cx,cz) clears the previous Rust Beardifier (' + stale + ' stale cells)');
  const vNull = wd.fill(0, 0, null);
  let stale2 = 0;
  for (let i = 0; i < 16 * 384 * 16; i++) if (vNull[i] !== 0.25) { stale2 = 1; break; }
  ok(stale2 === 0, 'fill(cx,cz,null) leaves the density at the constant 0.25');

  // setBeardifier() arms the following fill() in chunk (1,1), where the bury
  // and junction pieces are still in range.
  ctx.beardifier = null;
  ok(wd.setBeardifier(BEARD) === true, 'setBeardifier(beard) uploads the descriptor');
  ctx.beardifier = { sampleValue: (x, y, z) => refSample(BEARD_ACTIVE.rigids, BEARD_ACTIVE.junctions, x, y, z) };
  const v11 = wd.fill(1, 1);
  let armDiffs = 0, armNonConst = 0, firstArm = null;
  for (let y = 40; y <= 100; y++) {
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        const idx = x + (z << 4) + ((y + 64) << 8);
        const want = f32(jsRoot.sample(ctx, x + 16, y, z + 16));
        if (!Object.is(v11[idx], want)) { armDiffs++; if (!firstArm) firstArm = { x, y, z, got: v11[idx], want }; }
        if (v11[idx] !== 0.25) armNonConst++;
      }
    }
  }
  ok(armDiffs === 0, 'setBeardifier() + fill(cx,cz) uses the armed Beardifier for chunk (1,1) (' + armDiffs + ' diffs)' +
    (firstArm ? ' first ' + JSON.stringify(firstArm) : ''));
  ok(armNonConst > 0, 'armed Beardifier changes chunk (1,1) density (' + armNonConst + ' cells)');
  // and that fill cleared it again
  const v11b = wd.fill(1, 1);
  let cleared = 0;
  for (let i = 0; i < 16 * 384 * 16; i++) if (v11b[i] !== 0.25) { cleared = 1; break; }
  ok(cleared === 0, 'armed Beardifier is cleared after the fill call');
  ctx.beardifier = null;
}

// ---- 4. real generator terrain: Rust staged vs JS path ---------------------
{
  const { createGenerator263Adapter } = await import(root + 'app/js/local/gen263.js');
  const T = await import(root + 'app/js/local/vanilla26/template263.js');
  T.tryLoadDefaultPackNode();
  const data = load('app/data/gen263.json');
  const blocks263 = load('app/data/mc263-blocks.json');
  const biomes263 = load('app/data/mc263-biomes.json');
  const blocks18 = load('app/data/blocks.json');
  const biomes18 = load('app/data/biomes.json');
  const structure2Tables = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-structures2.bin'));
  const opts = { seed: '42', data, blocks263, biomes263, blocks18, biomes18, structure2Tables };
  const wasm = createGenerator263Adapter(opts);
  // Keep the wasm structures2 bridge active in the JS-density generator so
  // S2-owned structures (ancient_city, trail_ruins) produce the same pieces.
  const js = createGenerator263Adapter({ ...opts, densityPath: 'js', structures2Path: 'auto' });
  const none = createGenerator263Adapter({ ...opts, structures: false });
  const rawW = wasm._raw(), rawJ = js._raw(), rawN = none._raw();
  ok(!!rawW.templatePass && typeof rawW.templatePass.beardifierNear === 'function',
    'real generator has the template-pass Beardifier hook');

  const cases = [
    [19, -15, 'trial_chambers', 'encapsulate'],
    [41, -19, 'village_plains', 'beard_thin'],
    [51, -47, 'ancient_city', 'beard_box'],
    [2, -34, 'trail_ruins', 'bury'],
  ];
  for (const [cx, cz, sid, adapt] of cases) {
    const near = rawW.templatePass.beardifierNear(cx, cz);
    const own = (near && near.rigids ? near.rigids : []).filter((r) => bare(r.structureId) === sid);
    ok(own.length > 0 && own.every((r) => r.terrainAdjustment === adapt),
      `${sid} (${cx},${cz}): ${own.length} ${adapt} rigid pieces feed the Rust Beardifier`);
    const a = rawW.generateChunk(cx, cz);
    const b = rawJ.generateChunk(cx, cz);
    const n = rawN.generateChunk(cx, cz);
    let blockDiffs = 0, biomeDiffs = 0, baseDiffs = 0;
    for (let i = 0; i < a.blocks.length; i++) {
      if (a.blocks[i] !== b.blocks[i]) blockDiffs++;
      if (a.blocks[i] !== n.blocks[i]) baseDiffs++;
    }
    for (let i = 0; i < a.biomes.length; i++) if (a.biomes[i] !== b.biomes[i]) biomeDiffs++;
    ok(blockDiffs === 0, `${sid}: Rust staged terrain == JS terrain around the structure (${blockDiffs} block diffs)`);
    ok(biomeDiffs === 0, `${sid}: Rust staged biomes == JS biomes (${biomeDiffs} diffs)`);
    ok(baseDiffs > 0, `${sid}: Beardifier changes the terrain vs structures-off base (${baseDiffs} blocks)`);
  }
  const bi = rawW.beardifierInfo;
  ok(bi && bi.enabled === true && bi.chunksWithBeard > 0 && bi.rigids > 0 && bi.junctions >= 0 && bi.errors === 0,
    'generator beardifierInfo reports applied pieces and zero errors ' + JSON.stringify(bi));
  const bj = rawJ.beardifierInfo;
  ok(bj && bj.chunksWithBeard > 0 && bj.rigids === bi.rigids,
    'JS and Rust generators collect the same Beardifier pieces (' + bj.rigids + ' vs ' + bi.rigids + ')');
  const wi = rawW.terrainInfo;
  ok(wi && wi.used === true && !wi.error, 'Rust terrain stage (staged/stagedChunk) ran for the parity chunks');
}

// ---- 5. monolithic terrain26_chunk path (terrain()) with Beardifier --------
{
  const shared = await import(root + 'app/js/modules/shared.js');
  const { createWasmTerrain263 } = await import(root + 'app/js/local/vanilla26/terrain-wasm263.js');
  const { normalizeNoiseSettings } = await import(root + 'app/js/local/vanilla26/noise-settings.js');
  const { BiomeSource263 } = await import(root + 'app/js/local/vanilla26/biomesource263.js');
  const data = load('app/data/gen263.json');
  shared.initBlocks263(load('app/data/mc263-blocks.json'));
  if (shared.initBiomes263) shared.initBiomes263(load('app/data/mc263-biomes.json'));
  const settings = normalizeNoiseSettings(load('tests/fixtures/263-data/data/minecraft/worldgen/noise_settings/overworld.json'));
  const toMap = (o) => new Map(Object.entries(o));
  const wt = createWasmTerrain263({
    seed: '42', density: toMap(data.density), noise: toMap(data.noise),
    biomeSource: new BiomeSource263(data.biomeParameters),
    tables: new Uint8Array(Buffer.from(data.terrainTablesB64, 'base64')),
    minY: settings.noise.minY | 0, height: settings.noise.height | 0, seaLevel: settings.seaLevel | 0,
  });
  ok(wt.ready && wt.stagedReady, 'monolithic terrain bridge is ready');
  const cx = 19, cz = -15;
  const beard = {
    rigids: [{ box: [cx * 16 + 2, 40, cz * 16 + 2, cx * 16 + 13, 70, cz * 16 + 13],
      terrainAdjustment: 'beard_thin', groundLevelDelta: 0 }],
    junctions: [],
  };
  const st = wt.stagedChunk(cx, cz, beard);
  const mono = wt.terrain(cx, cz, beard);
  let monoDiffs = 0, monoTouch = 0;
  if (st && mono) {
    for (let i = 0; i < st.blocks.length; i++) if (st.blocks[i] !== mono.blocks[i]) monoDiffs++;
    const none = wt.terrain(cx, cz, null);
    const stNone = wt.stagedChunk(cx, cz, null);
    let clearDiffs = 0;
    for (let i = 0; i < none.blocks.length; i++) {
      if (none.blocks[i] !== mono.blocks[i]) monoTouch++;
      if (none.blocks[i] !== stNone.blocks[i]) clearDiffs++;
    }
    ok(clearDiffs === 0, 'monolithic terrain() clears the Beardifier (matches staged null, ' + clearDiffs + ' diffs)');
  } else {
    ok(false, 'monolithic terrain() returned null ' + JSON.stringify(wt.info));
  }
  ok(monoDiffs === 0, 'monolithic terrain() == staged terrain with the same Beardifier (' + monoDiffs + ' diffs)');
  ok(monoTouch > 0, 'Beardifier changes the monolithic terrain() chunk (' + monoTouch + ' blocks)');
}

const ms = Date.now() - t0;
console.log(`\nrust beardifier 263: ${checks} checks, ${fails ? fails + ' failed' : 'all passed'} in ${(ms / 1000).toFixed(1)}s`);
if (fails) process.exit(1);
