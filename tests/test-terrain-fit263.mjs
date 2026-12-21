// 26.3 terrain adaptation gate, item 11: real Beardifier (replaces the item 10
// post-paint terrain-fit approximation).
// Run: node tests/test-terrain-fit263.mjs
//
// 1. Pure Beardifier formulas: kernel, beardContribution, buryContribution,
//    sampleBeardifier at fixed columns against the vanilla formulas, including
//    the real bury and encapsulate density fields (no shell, no foundation
//    fill, no post-pass).
// 2. Real generator integration: adapted structures expose their assembled
//    pieces through templatePass.beardifierNear(), terrain without/with the
//    structure pass differs only around those pieces, and JS + WASM terrain
//    paths agree.
import fs from 'node:fs';

const root = process.cwd() + '/';
const { blockForState, defaultState263, initBlocks263, isAir263 } = await import(root + 'app/js/modules/shared.js');
const TF = await import(root + 'app/js/local/vanilla26/terrain-fit263.js');

const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks263 = load('app/data/mc263-blocks.json');
initBlocks263(blocks263);

const bare = (v) => String(v ?? '').replace(/^minecraft:/, '').toLowerCase();
let checks = 0, fails = 0;
const t0 = Date.now();
const ok = (c, m) => {
  checks++;
  if (c) console.log('PASS ' + m);
  else { console.error('FAIL ' + m); fails++; }
};
const near = (a, b, tol = 1e-5) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

// ---- vanilla reference formulas (Beardifier.java) --------------------------
// BEARD_KERNEL entry: (float) exp(-(dx^2 + (dy+0.5)^2 + dz^2) / 16)
function refKernel(dx, dy, dz) {
  const d = dy + 0.5;
  return Math.fround(Math.exp(-(dx * dx + d * d + dz * dz) / 16));
}
// Mth.fastInvSqrt(double): the vanilla magic-constant approximation.
function refFastInvSqrt(x) {
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, x);
  let l = dv.getBigInt64(0);
  l = 6910469410427058090n - (l >> 1n);
  dv.setBigInt64(0, l);
  let d = dv.getFloat64(0);
  d *= 1.5 - (0.5 * x) * d * d;
  return Math.fround(d);
}
// getBeardContribution(dx, dy, dz, yToGround)
function refBeardContribution(dx, dy, dz, yToGround) {
  const xi = dx + 12, yi = dy + 12, zi = dz + 12;
  if (xi < 0 || xi > 23 || yi < 0 || yi > 23 || zi < 0 || zi > 23) return 0;
  const dyo = Math.fround(yToGround + 0.5);
  const distSqr = Math.fround(Math.fround(dx * dx) + Math.fround(dyo * dyo) + Math.fround(dz * dz));
  const val = Math.fround(Math.fround(-dyo * refFastInvSqrt(Math.fround(distSqr / 2))) / 2);
  return Math.fround(val * refKernel(dx, dy, dz));
}
function refBury(dx, dy, dz) {
  const d2 = dx * dx + dy * dy + dz * dz;
  if (d2 >= 36) return 0;
  return Math.fround(1 - Math.fround(Math.sqrt(d2)) / 6);
}
// Exact Beardifier.sampleValueUnchecked over rigids/junctions.
function refSample(rigids, junctions, x, y, z) {
  let noise = 0;
  for (const r of rigids) {
    const b = Array.isArray(r.box) ? r.box : r.boundingBox;
    if (!b) continue;
    const adapt = bare(r.terrainAdjustment ?? r.terrain_adaptation ?? r.adaptation ?? 'none');
    if (adapt === 'none') continue;
    const dx = Math.max(0, Math.max(b[0] - x, x - b[3]));
    const dz = Math.max(0, Math.max(b[2] - z, z - b[5]));
    const gd = Number.isFinite(r.groundLevelDelta) ? (r.groundLevelDelta | 0) : 0;
    const groundY = b[1] + gd;
    const dyToGround = y - groundY;
    let dy;
    if (adapt === 'bury' || adapt === 'beard_thin') dy = dyToGround;
    else if (adapt === 'beard_box') dy = Math.max(0, Math.max(groundY - y, y - b[4]));
    else dy = Math.max(0, Math.max(b[1] - y, y - b[4]));
    if (adapt === 'bury') noise += refBury(dx, dy / 2, dz);
    else if (adapt === 'beard_thin' || adapt === 'beard_box') noise += refBeardContribution(dx, dy, dz, dyToGround) * 0.8;
    else if (adapt === 'encapsulate') noise += refBury(dx / 2, dy / 2, dz / 2) * 0.8;
  }
  for (const j of junctions) {
    const dx = x - (j.sourceX | 0);
    const dy = y - (j.sourceGroundY | 0);
    const dz = z - (j.sourceZ | 0);
    noise += refBeardContribution(dx, dy, dz, dy) * 0.4;
  }
  return Math.fround(noise);
}

// ---- 1. constants, kernel and helpers -------------------------------------
{
  ok(TF.BEARD_KERNEL_RADIUS === 12 && TF.BEARD_KERNEL_SIZE === 24, 'beard kernel constants match Beardifier (12 radius, 24 size)');
  ok(TF.MAX_BURY_DISTANCE === 6, 'bury distance constant is 6');
  ok(near(TF.beardKernel(0, 0, 0), refKernel(0, 0, 0), 1e-6), 'beardKernel(0,0,0) matches vanilla exp(-0.25/16)');
  ok(near(TF.beardKernel(2, 3, 4), refKernel(2, 3, 4), 1e-6), 'beardKernel(2,3,4) uses dx^2 + (dy+0.5)^2 + dz^2 over 16');
  ok(Number.isFinite(TF.beardKernel(0, 0, 0)) && TF.beardKernel(0, 0, 0) > 0, 'beardKernel returns a finite positive value at the origin');
  ok(TF.isInKernelRange(0) && TF.isInKernelRange(23) && !TF.isInKernelRange(-1) && !TF.isInKernelRange(24), 'kernel range is [0,24)');
  ok(TF.beardContribution(0, 0, 0, 10) < 0, 'beardContribution is negative above the ground plane (erodes terrain)');
  ok(TF.beardContribution(0, 0, 0, -10) > 0, 'beardContribution is positive below the ground plane (fills terrain)');
  ok(TF.beardContribution(20, 0, 0, 0) === 0, 'beardContribution is 0 outside the 24^3 kernel');
  let maxDiff = 0;
  for (const dx of [-12, -3, 0, 2, 11, 12]) {
    for (const dz of [-12, -1, 0, 4, 12]) {
      for (const ytg of [-9, -1, 0, 3, 7, 15]) {
        const got = TF.beardContribution(dx, ytg, dz, ytg);
        const want = refBeardContribution(dx, ytg, dz, ytg);
        maxDiff = Math.max(maxDiff, Math.abs(got - want));
      }
    }
  }
  ok(maxDiff < 1e-5, 'beardContribution matches vanilla getBeardContribution at fixed offsets (max diff ' + maxDiff.toExponential(2) + ')');
  ok(near(TF.buryContribution(0, 0, 0), 1), 'buryContribution at the piece is 1');
  ok(near(TF.buryContribution(3, 0, 0), 0.5), 'buryContribution at distance 3 is 0.5');
  ok(TF.buryContribution(6, 0, 0) === 0 && TF.buryContribution(7, 0, 0) === 0, 'buryContribution ends at distance 6');
  ok(TF.normalizeAdaptation263('minecraft:beard_thin') === 'beard_thin' && TF.normalizeAdaptation263('beard_box') === 'beard_box', 'normalizeAdaptation263 strips namespace');
  ok(TF.normalizeAdaptation263('encapsulate') === 'encapsulate' && TF.normalizeAdaptation263('bury') === 'bury' && TF.normalizeAdaptation263(null) === 'none' && TF.normalizeAdaptation263('bogus') === 'none', 'normalizeAdaptation263 handles all enum values and junk');
  ok(TF.terrainAdaptationForPiece({ terrainAdaptation: 'bury' }, { terrain_adaptation: 'beard_thin' }) === 'bury', 'piece terrainAdaptation wins over def');
  ok(TF.terrainAdaptationForPiece({}, { terrain_adaptation: 'minecraft:beard_box' }) === 'beard_box', 'terrainAdaptationForPiece falls back to structure def');
  const b1 = TF.pieceBox263({ boundingBox: [10, 20, 30, 5, 1, 2] });
  ok(b1.join(',') === '5,1,2,10,20,30', 'pieceBox263 sorts array box values');
  const b2 = TF.pieceBox263({ boundingBox: { minX: 1, minY: 2, minZ: 3, maxX: 4, maxY: 5, maxZ: 6 } });
  ok(b2 && b2.join(',') === '1,2,3,4,5,6', 'pieceBox263 normalizes object boxes to arrays');
  ok(TF.packCell263(1, 2, 3) === '1,2,3' && TF.normalizeCellSet263(['1,2,3']).has('1,2,3'), 'packCell263 and normalizeCellSet263 agree on keys');
  ok(TF.normalizeCellSet263([{ x: 4, y: 5, z: 6 }]).has('4,5,6'), 'normalizeCellSet263 accepts {x,y,z} records');
  ok(TF.normalizeCellSet263(null) === null && TF.normalizeCellSet263(new Set()) === null, 'empty cell sets normalize to null');
}

// ---- 2. beard_thin / beard_box / bury / encapsulate density fields --------
{
  const B = [0, 64, 0, 4, 68, 4];
  const RIG = (adapt, extra = {}) => [{ box: B, terrainAdjustment: adapt, groundLevelDelta: 0, ...extra }];
  const sample = (adapt, x, y, z, extra) => TF.sampleBeardifier(RIG(adapt, extra), [], x, y, z);

  // Fixed-column vanilla formula checks for the two kernel adaptations.
  const fixed = [
    ['beard_thin', 2, 62, 2], ['beard_thin', 2, 70, 2], ['beard_thin', 6, 66, 2], ['beard_thin', 2, 66, 9],
    ['beard_box', 2, 62, 2], ['beard_box', 2, 70, 2], ['beard_box', 2, 72, 2], ['beard_box', 2, 78, 2],
    ['beard_box', 2, 64, 10], ['beard_box', 9, 60, 0],
  ];
  let worst = 0;
  for (const [adapt, x, y, z] of fixed) {
    const got = sample(adapt, x, y, z);
    const want = refSample(RIG(adapt), [], x, y, z);
    worst = Math.max(worst, Math.abs(got - want));
    ok(near(got, want, 1e-5), `${adapt} sample at (${x},${y},${z}) matches vanilla formula (${got.toFixed(6)} vs ${want.toFixed(6)})`);
  }
  ok(Math.abs(worst) < 1e-5, 'beard_thin/beard_box fixed columns match vanilla (max diff ' + worst.toExponential(2) + ')');
  ok(sample('beard_thin', 2, 62, 2) > 0 && sample('beard_thin', 2, 70, 2) < 0, 'beard_thin fills below ground and erodes above ground');
  ok(sample('beard_box', 2, 62, 2) > 0 && sample('beard_box', 2, 80, 2) === 0, 'beard_box is positive below the piece and zero beyond its 12-block box kernel');

  // bury: getBuryContribution(dx, dy/2, dz), positive field around the piece.
  const bury = [
    [2, 62, 2, 1 - 1 / 6], [2, 70, 2, 0.5], [2, 76, 2, 0],
    [9, 64, 2, 1 - 5 / 6], [10, 64, 2, 0],
    [2, 58, 2, 1 - 3 / 6],
  ];
  for (const [x, y, z, want] of bury) {
    const got = sample('bury', x, y, z);
    ok(near(got, want, 1e-5), `bury sample at (${x},${y},${z}) = ${got.toFixed(6)} (want ${want.toFixed(6)})`);
  }
  ok(near(sample('bury', 2, 70, 2), refSample(RIG('bury'), [], 2, 70, 2), 1e-5), 'bury matches the vanilla formula reference');
  ok(near(TF.sampleBeardifier([{ box: [0, 70, 0, 4, 74, 4], terrainAdjustment: 'bury', groundLevelDelta: -6 }], [], 2, 62, 2), 1 - 1 / 6, 1e-5),
    'bury uses groundLevelDelta (groundY = box.minY + delta)');
  ok(sample('bury', 2, 62, 2) > 0 && sample('bury', 2, 70, 2) > 0, 'bury density is positive below and above the piece (no sign flip)');

  // encapsulate: getBuryContribution(dx/2, dy/2, dz/2) * 0.8.
  const enc = [
    [2, 62, 2, (1 - 1 / 6) * 0.8], [2, 70, 2, (1 - 1 / 6) * 0.8], [2, 74, 2, (1 - 3 / 6) * 0.8],
    [8, 66, 2, (1 - 2 / 6) * 0.8], [10, 66, 2, 0.5 * 0.8], [16, 66, 2, 0],
  ];
  for (const [x, y, z, want] of enc) {
    const got = sample('encapsulate', x, y, z);
    ok(near(got, want, 1e-5), `encapsulate sample at (${x},${y},${z}) = ${got.toFixed(6)} (want ${want.toFixed(6)})`);
  }
  ok(near(sample('encapsulate', 2, 70, 2), refSample(RIG('encapsulate'), [], 2, 70, 2), 1e-5), 'encapsulate matches the vanilla formula reference');
  ok(sample('encapsulate', 2, 70, 2) === Math.fround(sample('encapsulate', 2, 62, 2)), 'encapsulate is symmetric around the piece box');
  ok(sample('encapsulate', 2, 70, 2) > 0 && sample('encapsulate', 16, 66, 2) === 0, 'encapsulate is a positive field with a 12-block block-space radius');

  // none and junctions.
  ok(sample('none', 2, 62, 2) === 0, 'adaptation none contributes no density');
  const j = [{ sourceX: 2, sourceGroundY: 64, sourceZ: 2 }];
  const jgot = TF.sampleBeardifier([], j, 2, 70, 2);
  const jwant = refSample([], j, 2, 70, 2);
  ok(jwant !== 0 && near(jgot, jwant, 1e-5), 'junctions contribute getBeardContribution(dx,dy,dz,dy) * 0.4 (' + jgot.toFixed(6) + ')');
  const mixed = TF.sampleBeardifier(RIG('beard_thin'), j, 3, 61, 3);
  ok(near(mixed, refSample(RIG('beard_thin'), j, 3, 61, 3), 1e-4), 'rigid pieces and junctions add together');
  ok(TF.sampleBeardifier([], [], 0, 0, 0) === 0, 'empty Beardifier samples 0');
  ok(TF.sampleBeardifier([{ box: B, terrainAdjustment: 'beard_thin' }], [], 100, 100, 100) === 0, 'Beardifier is 0 far from pieces');
}

// ---- 3. no post-paint adaptation remains ----------------------------------
{
  const src = fs.readFileSync(root + 'app/js/local/vanilla26/templates-pass263.js', 'utf8');
  ok(!src.includes('applyTerrainFit263') && !src.includes('applyAdaptationFallback'), 'templates-pass263.js has no post-paint terrain adaptation call');
  ok(TF.applyTerrainFit263 === undefined, 'terrain-fit263.js no longer exports applyTerrainFit263 (no synthetic world write pass)');
  ok(typeof TF.sampleBeardifier === 'function' && typeof TF.buryContribution === 'function', 'terrain-fit263.js re-exports the real Beardifier helpers');
  // A real bury/encapsulate contribution is a density value only: it never
  // touches a world object (there is no world argument any more).
  ok(TF.buryContribution(0, 0, 0) === 1 && TF.buryContribution(6, 0, 0) === 0, 'bury/encapsulate are pure density helpers');
}

// ---- 4. real generator integration -----------------------------------------
{
  globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
  const { loadMcrs } = await import(root + 'app/mcrs/loader.js');
  await loadMcrs();
  const { createGenerator263Adapter } = await import(root + 'app/js/local/gen263.js');
  const T = await import(root + 'app/js/local/vanilla26/template263.js');
  T.tryLoadDefaultPackNode();
  const data = load('app/data/gen263.json');
  const biomes263 = load('app/data/mc263-biomes.json');
  const blocks18 = load('app/data/blocks.json');
  const biomes18 = load('app/data/biomes.json');
  const structure2Tables = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-structures2.bin'));
  const opts = { seed: '42', data, blocks263, biomes263, blocks18, biomes18, structure2Tables };
  const adapter = createGenerator263Adapter(opts);
  const raw = adapter._raw();
  const tp = raw.templatePass;
  ok(!!tp && typeof tp.beardifierNear === 'function', 'generator template pass exposes beardifierNear(cx, cz, ctxIndex)');

  const noStruct = createGenerator263Adapter({ ...opts, structures: false })._raw();
  ok(!noStruct.templatePass, 'structures:false generator has no template pass (base terrain has zero Beardifier)');

  const rawIdx = (ch, x, y, z) => (x & 15) + ((z & 15) << 4) + ((y - ch.minY) << 8);
  const rawName = (ch, x, y, z) => bare(blockForState(ch.blocks[rawIdx(ch, x, y, z)] | 0)?.name || 'air');
  const isClose12 = (b, cx, cz) => b && b[3] >= cx * 16 - 12 && b[0] <= cx * 16 + 27 && b[5] >= cz * 16 - 12 && b[2] <= cz * 16 + 27;
  const boxesOf = (entry) => {
    const out = [];
    for (const p of entry.pieces || []) {
      if (!p || !p.boundingBox) continue;
      if (bare(p.projection || 'rigid') === 'terrain_matching') continue;
      let b = p.boundingBox;
      if (!Array.isArray(b)) b = [b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ];
      out.push(b.map((v) => v | 0));
    }
    return out;
  };

  // One adapted structure per adaptation kind.
  const cases = [
    ['s26', 'minecraft:trial_chambers', 19, -15, 'encapsulate'],
    ['s26', 'minecraft:village_plains', 41, -19, 'beard_thin'],
    ['s2', 'minecraft:ancient_city', 51, -47, 'beard_box'],
    ['s2', 'minecraft:trail_ruins', 2, -34, 'bury'],
  ];
  for (const [kind, sid, cx, cz, adapt] of cases) {
    const ch = adapter.genChunkNative(cx, cz);
    const entry = tp.debugEntry(kind, sid, cx, cz);
    ok(!!entry && entry.adaptation === adapt, `${bare(sid)} entry exists with ${adapt} adaptation`);
    const n = tp.beardifierNear(cx, cz);
    ok(!!n && Array.isArray(n.rigids) && Array.isArray(n.junctions), `${bare(sid)}: beardifierNear returns rigids + junctions`);
    const own = n.rigids.filter((r) => bare(r.structureId) === bare(sid));
    ok(own.length > 0, `${bare(sid)}: ${adapt} pieces are exported to the Beardifier (${own.length} rigid pieces)`);
    ok(own.every((r) => r.terrainAdjustment === adapt && Array.isArray(r.box) && r.box.length === 6 && Number.isFinite(r.groundLevelDelta)), `${bare(sid)}: every rigid piece carries box, terrainAdjustment and groundLevelDelta`);
    const closeBoxes = boxesOf(entry).filter((b) => isClose12(b, cx, cz));
    ok(own.length === closeBoxes.length, `${bare(sid)}: rigid count matches pieces close to the chunk by 12 blocks (${own.length}/${closeBoxes.length})`);
    ok(closeBoxes.every((b) => own.some((r) => r.box.join(',') === b.join(','))), `${bare(sid)}: every close rigid piece box is present`);
    // Density at a fixed column under the first piece matches the vanilla formula.
    const b = own[0].box;
    const px = Math.max(cx * 16, Math.min(cx * 16 + 15, (b[0] + b[3]) >> 1));
    const pz = Math.max(cz * 16, Math.min(cz * 16 + 15, (b[2] + b[5]) >> 1));
    const py = b[1] - 2;
    const got = TF.sampleBeardifier(n.rigids, n.junctions, px, py, pz);
    const want = refSample(n.rigids, n.junctions, px, py, pz);
    ok(near(got, want, 1e-4), `${bare(sid)}: chunk Beardifier density at (${px},${py},${pz}) matches vanilla formula (${got.toFixed(5)} vs ${want.toFixed(5)})`);
    ok(Math.abs(got) > 0, `${bare(sid)}: Beardifier field is non-zero near the piece`);

    // Terrain "before" (structures off => no Beardifier) vs "after" (Beardifier
    // in the density stage). Compare the raw terrain chunks, not decoration.
    const chWith = raw.generateChunk(cx, cz);
    const chWithout = noStruct.generateChunk(cx, cz);
    let diffs = 0, outside = 0, changedToAir = 0;
    const inflate = 24;
    const insideAny = (x, y, z) => n.rigids.some((r) => {
      const q = r.box;
      return x >= q[0] - inflate && x <= q[3] + inflate && y >= q[1] - inflate && y <= q[4] + inflate && z >= q[2] - inflate && z <= q[5] + inflate;
    });
    // Only check the chunk slice the engine exposes (y 0..255 is enough; the
    // full chunk is 384 tall and cheap to scan once).
    for (let i = 0; i < chWith.blocks.length; i++) {
      if (chWith.blocks[i] === chWithout.blocks[i]) continue;
      diffs++;
      const lx = i & 15, lz = (i >> 4) & 15, ly = (i >> 8) + chWith.minY;
      const wx = cx * 16 + lx, wz = cz * 16 + lz;
      if (!insideAny(wx, ly, wz)) outside++;
      const a = rawName(chWith, wx, ly, wz), b0 = rawName(chWithout, wx, ly, wz);
      if (a === 'air' && b0 !== 'air') changedToAir++;
    }
    ok(diffs > 0, `${bare(sid)}: terrain with Beardifier differs from base terrain around the structure (${diffs} blocks)`);
    ok(outside === 0, `${bare(sid)}: every terrain difference lies within piece box + 24 (affected box; ${outside} outside)`);
    if (adapt === 'bury' || adapt === 'encapsulate') {
      ok(changedToAir === 0, `${bare(sid)}: ${adapt} only adds density (no terrain cell turns into air; ${changedToAir})`);
    }
    // Template cells painted after terrain are still painted (entry untouched).
    ok(!!ch && Array.isArray(ch.sections263) && ch.sections263.length === 24 && entry.pieces.length > 0, `${bare(sid)}: decorated chunk generated with painted pieces`);
  }

  // JS and WASM density paths agree with the same Beardifier inputs.
  {
    const jsAdapter = createGenerator263Adapter({ ...opts, densityPath: 'js' });
    const cx = 19, cz = -15;
    const a = raw.generateChunk(cx, cz);
    const b = jsAdapter._raw().generateChunk(cx, cz);
    let diff = 0;
    for (let i = 0; i < a.blocks.length; i++) if (a.blocks[i] !== b.blocks[i]) diff++;
    ok(diff === 0, 'WASM and JS terrain paths agree on a Beardifier-adapted chunk (' + diff + ' block diffs)');
    const nearW = raw.templatePass.beardifierNear(cx, cz);
    const nearJ = jsAdapter._raw().templatePass.beardifierNear(cx, cz);
    ok(nearW.rigids.length > 0 && nearW.rigids.length === nearJ.rigids.length, 'WASM and JS generators export the same Beardifier pieces');
  }

  // Determinism with a fresh adapter.
  {
    const fresh = createGenerator263Adapter(opts);
    const a = adapter.genChunkNative(19, -15);
    const b = fresh.genChunkNative(19, -15);
    let diff = 0;
    for (let s = 0; s < 24; s++) {
      const x = a.sections263[s], y = b.sections263[s];
      if (!x && !y) continue;
      if (!x || !y) { diff++; continue; }
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) diff++;
    }
    ok(diff === 0, 'Beardifier-adapted terrain is deterministic across fresh adapters (' + diff + ' block diffs)');
  }
}

console.log('\nterrain fit 263: ' + checks + ' checks, ' + (fails ? fails + ' failed' : 'all passed') + ' in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
process.exit(fails ? 1 : 0);
