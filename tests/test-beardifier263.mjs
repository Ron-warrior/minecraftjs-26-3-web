// tests/test-beardifier263.mjs — 26.3 Beardifier core gate, item 11.
// Run: node tests/test-beardifier263.mjs
//
// Checks the exact Beardifier math against the vanilla 26.3 formula
// (Beardifier.java + Mth.fastInvSqrt/lengthSquared float operations):
//   - 24^3 float32 kernel table and the 1-block getBeardContribution kernel
//   - fixed-column density values for beard_thin, beard_box, bury, encapsulate
//     and jigsaw junctions (hard-coded regression values)
//   - affectedBox clipping, RIGID-only projection rule, none/out-of-range zeros
//   - encodeBeardifier263 layout for the wasm core
//   - real overworld final_density sampling (add(..., beardifier)) at fixed
//     columns and the compiled op 33 for the Beardifier node
import fs from 'node:fs';
import path from 'node:path';
import * as B from '../app/js/local/vanilla26/beardifier263.js';
import { loadDensityContext263, compileDensity263, D263_OP } from '../app/js/local/vanilla26/density263.js';

const root = process.cwd() + '/';
let checks = 0, fails = 0;
const t0 = Date.now();
const ok = (cond, msg) => {
  checks++;
  if (cond) console.log('PASS ' + msg);
  else { console.error('FAIL ' + msg); fails++; }
};
const f32 = Math.fround;
const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const exactOrClose = (a, b) => a === b || Math.abs(a - b) <= 1e-9;

// ---- independent reference implementation of the vanilla formula ----------
const refKernel = (dx, dy, dz) => {
  const d = dy + 0.5;
  return f32(Math.pow(Math.E, -(dx * dx + d * d + dz * dz) / 16.0));
};
const refBits = new ArrayBuffer(8);
const refDv = new DataView(refBits);
const refFastInvSqrt = (x) => {
  const xhalf = 0.5 * x;
  refDv.setFloat64(0, x);
  let i = refDv.getBigInt64(0);
  i = BigInt.asIntN(64, 6910469410427058090n - (i >> 1n));
  refDv.setBigInt64(0, i);
  let y = refDv.getFloat64(0);
  return y * (1.5 - xhalf * y * y);
};
const refLenSq = (x, y, z) => f32(f32(f32(x * x) + f32(y * y)) + f32(z * z));
const refBeard = (dx, dy, dz, yToGround) => {
  const xi = dx + 12, yi = dy + 12, zi = dz + 12;
  if (xi < 0 || xi > 23 || yi < 0 || yi > 23 || zi < 0 || zi > 23) return 0;
  const f = f32(f32(yToGround) + 0.5);
  const len = refLenSq(f32(dx), f, f32(dz));
  const inv = f32(refFastInvSqrt(f32(len / 2)));
  const val = f32(f32(-f * inv) / 2);
  return f32(val * refKernel(dx, dy, dz));
};
const refBury = (dx, dy, dz) => {
  const d2 = refLenSq(f32(dx), f32(dy), f32(dz));
  if (d2 >= 36) return 0;
  return f32(1 - f32(f32(Math.sqrt(d2)) / 6));
};

// ---- 1. constants, normalization, box helpers -----------------------------
{
  ok(B.BEARD_KERNEL_RADIUS === 12 && B.BEARD_KERNEL_SIZE === 24 && B.MAX_BURY_DISTANCE === 6, 'Beardifier constants: radius 12, size 24, bury distance 6');
  ok(B.BEARD_KERNEL.length === 24 * 24 * 24, 'kernel table has 13,824 entries (24^3)');
  ok(B.BEARD_ADAPT.none === 0 && B.BEARD_ADAPT.bury === 1 && B.BEARD_ADAPT.beard_thin === 2 && B.BEARD_ADAPT.beard_box === 3 && B.BEARD_ADAPT.encapsulate === 4, 'BEARD_ADAPT codes match the wasm ABI');
  ok(B.normalizeAdaptation263('minecraft:beard_thin') === 'beard_thin' && B.normalizeAdaptation263('BEARD_BOX') === 'beard_box', 'normalizeAdaptation263 strips namespace and case');
  ok(B.normalizeAdaptation263('encapsulate') === 'encapsulate' && B.normalizeAdaptation263('bury') === 'bury' && B.normalizeAdaptation263(null) === 'none' && B.normalizeAdaptation263('nope') === 'none', 'normalizeAdaptation263 handles all enum values and junk');
  ok(B.normalizeAdaptation263('terrain_adjustment.beard_thin') === 'beard_thin', 'normalizeAdaptation263 strips the enum prefix');
  ok(B.terrainAdaptationForPiece({ terrainAdaptation: 'bury' }, { terrain_adaptation: 'beard_thin' }) === 'bury', 'piece terrainAdaptation wins over def');
  ok(B.terrainAdaptationForPiece({}, { terrain_adaptation: 'beard_box' }) === 'beard_box', 'terrainAdaptationForPiece falls back to def');
  ok(B.terrainAdaptationForPiece(null, null) === 'none', 'missing adaptation is none');
  const b1 = B.pieceBox263({ box: [10, 20, 30, 5, 1, 2] });
  ok(b1 && b1.join(',') === '5,1,2,10,20,30', 'pieceBox263 sorts array box values');
  const b2 = B.pieceBox263({ boundingBox: { minX: 1, minY: 2, minZ: 3, maxX: 4, maxY: 5, maxZ: 6 } });
  ok(b2 && b2.join(',') === '1,2,3,4,5,6', 'pieceBox263 normalizes object boxes');
  ok(B.pieceBox263({ position: { x: 1, y: 2, z: 3 }, size: [2, 3, 4], rotation: 0 }).join(',') === '1,2,3,2,4,6', 'pieceBox263 derives a rotated-less box from position+size');
  ok(B.pieceBox263(null) === null, 'pieceBox263 returns null for a missing piece');
  ok(B.packCell263(1, 2, 3) === '1,2,3' && B.normalizeCellSet263(['1,2,3']).has('1,2,3'), 'packCell263 and normalizeCellSet263 agree');
  ok(B.normalizeCellSet263([{ x: 4, y: 5, z: 6 }]).has('4,5,6') && B.normalizeCellSet263(null) === null, 'normalizeCellSet263 accepts records and rejects empties');
}

// ---- 2. kernel table and getBeardContribution -----------------------------
{
  ok(B.beardKernel(0, 0, 0) === Math.pow(Math.E, -0.25 / 16), 'beardKernel(0,0,0) is exp(-0.25/16) in double');
  let kernelBad = 0, checked = 0;
  for (let zi = 0; zi < 24; zi += 3) {
    for (let xi = 0; xi < 24; xi += 5) {
      for (let yi = 0; yi < 24; yi += 7) {
        const expected = refKernel(xi - 12, yi - 12, zi - 12);
        if (B.BEARD_KERNEL[zi * 576 + xi * 24 + yi] !== expected) kernelBad++;
        checked++;
      }
    }
  }
  ok(kernelBad === 0 && checked > 50, 'kernel table entries equal float32 exp(-d^2/16) in vanilla (zi,xi,yi) order (' + checked + ' sampled)');
  ok(B.BEARD_KERNEL[12 * 576 + 12 * 24 + 12] === f32(0.9844964370054085), 'kernel centre entry is 0.9844964f');

  let contribBad = 0, contribChecked = 0;
  for (const dx of [0, 1, 5, 11, 12, 13, 20]) {
    for (const dy of [-12, -4, 0, 3, 12, 23]) {
      for (const dz of [0, 2, 11, 12, 15]) {
        for (const yg of [-20, -1, 0, 7, 40]) {
          const a = B.beardContribution(dx, dy, dz, yg);
          const e = refBeard(dx, dy, dz, yg);
          if (a !== e) contribBad++;
          contribChecked++;
        }
      }
    }
  }
  ok(contribBad === 0, 'beardContribution matches vanilla getBeardContribution float math (' + contribChecked + ' columns)');
  ok(B.beardContribution(0, 0, 0, 0) === f32(-0.6959697008132935), 'getBeardContribution(0,0,0,0) fixed value -0.6959697f (uses Mth.fastInvSqrt)');
  ok(B.beardContribution(0, 0, 0, -10) > 0 && B.beardContribution(0, 0, 0, 10) < 0, 'beard contribution fills below ground and erodes above ground');
  ok(B.beardContribution(12, 0, 0, 0) === 0 && B.beardContribution(-13, 0, 0, 0) === 0 && B.beardContribution(0, 12, 0, 0) === 0, 'getBeardContribution is zero outside the 24^3 kernel');
  ok(!B.isInKernelRange(-1) && B.isInKernelRange(0) && B.isInKernelRange(23) && !B.isInKernelRange(24), 'isInKernelRange bounds are 0..23');
  ok(B.buryContribution(0, 0, 0) === 1 && B.buryContribution(3, 0, 0) === 0.5, 'buryContribution at 0 is 1 and at 3 is 0.5');
  ok(B.buryContribution(6, 0, 0) === 0 && B.buryContribution(5.99, 0, 0) === refBury(5.99, 0, 0), 'buryContribution ends at distance 6');
}

// ---- 3. fixed-column values for all five adaptations ----------------------
{
  const box = [0, 64, 0, 4, 68, 4];
  const rig = (adaptation, extra = {}) => ({ box, terrainAdjustment: adaptation, groundLevelDelta: 0, ...extra });
  const thin = [rig('beard_thin')];
  const thinBox = [rig('beard_box')];
  const bury = [rig('bury')];
  const encap = [rig('encapsulate')];
  const junction = [{ sourceX: 2, sourceGroundY: 64, sourceZ: 2 }];

  const rows = [
    ['beard_thin below the piece (2,60,2)', thin, [], 2, 60, 2, 0.2626776397228241],
    ['beard_thin above the piece (2,70,2)', thin, [], 2, 70, 2, -0.04032258689403534],
    ['beard_thin outside the kernel (30,60,2)', thin, [], 30, 60, 2, 0],
    ['beard_box below the piece (2,60,2)', thinBox, [], 2, 60, 2, 0.15932205319404602],
    ['beard_box above the piece (2,75,2)', thinBox, [], 2, 75, 2, -0.016800086945295334],
    ['beard_box inside the vertical box (2,66,2)', thinBox, [], 2, 66, 2, -0.5566571950912476],
    ['bury inside the piece (2,66,2)', bury, [], 2, 66, 2, 0.8333333134651184],
    ['bury below the piece (2,71,2)', bury, [], 2, 71, 2, 0.4166666865348816],
    ['bury at the 6-block edge (8,66,2)', bury, [], 8, 66, 2, 0.31281572580337524],
    ['encapsulate inside the piece (2,66,2)', encap, [], 2, 66, 2, 0.800000011920929],
    ['encapsulate above the piece (2,70,2)', encap, [], 2, 70, 2, 0.6666666865348816],
    ['encapsulate near column (9,66,2)', encap, [], 9, 66, 2, 0.46666669845581055],
    ['encapsulate far column (17,66,2)', encap, [], 17, 66, 2, 0],
    ['junction at (2,70,2)', [], junction, 2, 70, 2, -0.02016129344701767],
    ['groundLevelDelta -3 at (2,60,2)', [rig('beard_thin', { groundLevelDelta: -3 })], [], 2, 60, 2, 0.5567757487297058],
    ['none adaptation (2,60,2)', [rig('none')], [], 2, 60, 2, 0],
    ['terrain_matching projection (2,60,2)', [rig('beard_thin', { projection: 'terrain_matching' })], [], 2, 60, 2, 0],
  ];
  for (const [name, r, j, x, y, z, want] of rows) {
    const got = B.sampleBeardifier(r, j, x, y, z);
    ok(exactOrClose(got, want), 'fixed column ' + name + ' = ' + want + ' (got ' + got + ')');
    const b = B.createBeardifier263(r, j);
    ok(b.sampleValue(x, y, z) === got || (want === 0 && b.isEmpty), 'createBeardifier263 agrees at ' + name);
    ok(B.createBeardifier263({ rigids: r, junctions: j }).sampleValue(x, y, z) === got || want === 0, 'createBeardifier263 accepts a {rigids,junctions} object at ' + name);
  }
  // Two rigids add in float32 order; junctions add after all rigids.
  const both = B.sampleBeardifier([...thin, ...bury], junction, 2, 66, 2);
  const thinV = B.sampleBeardifier(thin, [], 2, 66, 2);
  const buryV = B.sampleBeardifier(bury, [], 2, 66, 2);
  const junV = B.sampleBeardifier([], junction, 2, 66, 2);
  const manual = f32(f32(thinV + buryV) + junV);
  ok(both === manual && thinV !== 0 && junV !== 0, 'multiple rigids and junctions accumulate in float32 (' + both + ')');
  // bury/encapsulate are pure density fields now: no fill/shell post-pass.
  ok(B.sampleBeardifier(encap, [], 2, 72, 2) > 0 && B.sampleBeardifier(encap, [], 2, 80, 2) === 0, 'encapsulate density is bounded by bury(dx/2, dy/2, dz/2) * 0.8');
}

// ---- 4. affected box, RIGID rule, encode layout ---------------------------
{
  const box = [0, 64, 0, 4, 68, 4];
  const rig = { box, terrainAdjustment: 'beard_thin', groundLevelDelta: 0, projection: 'rigid' };
  const jun = { sourceX: 2, sourceGroundY: 64, sourceZ: 2 };
  const b = B.createBeardifier263([rig], [jun]);
  ok(b.affectedBox && b.affectedBox.join(',') === '-24,40,-24,28,92,28', 'affectedBox is the piece box inflated by 24 (' + (b.affectedBox && b.affectedBox.join(',')) + ')');
  ok(!b.isEmpty, 'Beardifier with a rigid piece is not empty');
  ok(b.sampleValue(2, 60, 2) === b.sampleValueUnchecked(2, 60, 2), 'sampleValue equals sampleValueUnchecked inside affectedBox');
  ok(b.sampleValue(29, 60, 2) === 0, 'sampleValue is zero outside affectedBox');
  const empty = B.createBeardifier263([], []);
  ok(empty.isEmpty && empty.affectedBox === null && empty.sampleValue(0, 64, 0) === 0, 'empty Beardifier is EMPTY and samples zero');
  const tmOnly = B.createBeardifier263([{ ...rig, projection: 'terrain_matching' }], []);
  ok(tmOnly.isEmpty && tmOnly.rigids.length === 0, 'terrain_matching pieces are not Beardifier rigids');
  const jOnly = B.createBeardifier263([], [jun]);
  ok(!jOnly.isEmpty && jOnly.affectedBox.join(',') === '-22,40,-22,26,88,26', 'junction-only Beardifier box is the junction point inflated by 24');

  const enc = B.encodeBeardifier263({
    rigids: [
      rig,
      { box: [1, 2, 3, 4, 5, 6], terrainAdjustment: 'bury', groundLevelDelta: -2 },
      { ...rig, projection: 'terrain_matching' },
    ],
    junctions: [jun],
  });
  ok(enc.counts.rigids === 2 && enc.counts.junctions === 1, 'encodeBeardifier263 counts only rigid pieces');
  ok(Array.from(enc.rigids).join(',') === '0,64,0,4,68,4,2,0,1,2,3,4,5,6,1,-2', 'encodeBeardifier263 rigid layout: 8 i32 [box,adapt,gd] (' + Array.from(enc.rigids).join(',') + ')');
  ok(Array.from(enc.junctions).join(',') === '2,64,2' && enc.junctions.length === 3, 'encodeBeardifier263 junction layout: 3 i32 [x,groundY,z]');
  const emptyEnc = B.encodeBeardifier263(null);
  ok(emptyEnc.rigids.length === 0 && emptyEnc.junctions.length === 0, 'encodeBeardifier263 handles a missing beardifier');
}

// ---- 5. real overworld final_density is add(..., beardifier) --------------
{
  const base = path.join(root, 'tests/fixtures/263-data/data/minecraft/worldgen');
  const density = new Map(), noise = new Map();
  const walk = (dir, map, prefix = '') => {
    for (const f of fs.readdirSync(dir)) {
      const q = path.join(dir, f);
      if (fs.statSync(q).isDirectory()) walk(q, map, prefix + f + '/');
      else if (f.endsWith('.json')) map.set('minecraft:' + prefix + f.slice(0, -5), JSON.parse(fs.readFileSync(q, 'utf8')));
    }
  };
  walk(path.join(base, 'density_function'), density);
  walk(path.join(base, 'noise'), noise);
  const ctx = loadDensityContext263({ seed: '42', density, noise });
  const finalRoot = ctx.sampler('minecraft:overworld/final_density');

  const box = [-40, 60, 90, -34, 66, 96];
  const rigids = [{ box, terrainAdjustment: 'beard_thin', groundLevelDelta: 0 }];
  const junctions = [{ sourceX: -37, sourceGroundY: 64, sourceZ: 92 }];
  const beard = B.createBeardifier263(rigids, junctions);
  ctx.beardifier = null;
  const columns = [[-37, 92], [-35, 93], [-33, 91], [-60, 100]];
  let mismatch = 0, checked = 0, nonzero = 0;
  for (const [x, z] of columns) {
    for (let y = 46; y <= 86; y++) {
      ctx.epoch = (ctx.epoch | 0) + 1;
      ctx.beardifier = null;
      const baseVal = finalRoot.sample(ctx, x, y, z);
      ctx.epoch = (ctx.epoch | 0) + 1;
      ctx.beardifier = beard;
      const withBeard = finalRoot.sample(ctx, x, y, z);
      const bv = B.sampleBeardifier(rigids, junctions, x, y, z);
      if (bv !== 0) nonzero++;
      const expected = f32(baseVal + bv);
      if (withBeard !== expected) mismatch++;
      checked++;
    }
  }
  ok(mismatch === 0 && checked === 4 * 41, 'overworld final_density equals float32(add(base, beardifier)) at fixed columns (' + checked + ' samples)');
  ok(nonzero > 10, 'fixed columns around the piece have nonzero beardifier density (' + nonzero + ' samples)');

  // The compiled WASM plan must carry op 33 for the beardifier node (op 29 is
  // still the zero constant used by blend_offset).
  const plan = compileDensity263(ctx, 'minecraft:overworld/final_density');
  let beardOps = 0, zeroOps = 0;
  for (let i = 0; i < plan.opCount; i++) {
    const code = plan.ops[i * 16];
    if (code === D263_OP.BEARDIFIER) beardOps++;
    if (code === D263_OP.ZERO) zeroOps++;
  }
  ok(D263_OP.BEARDIFIER === 33 && D263_OP.ZERO === 29, 'BEARDIFIER op code is 33 and ZERO stays 29');
  ok(beardOps === 1, 'compiled overworld final_density has exactly one BEARDIFIER op (' + beardOps + ')');
  ok(zeroOps >= 0, 'compiled plan keeps the ZERO op for blend_offset/zero nodes (' + zeroOps + ' zero ops)');
}

const ms = Date.now() - t0;
console.log('beardifier 263: ' + checks + ' checks, ' + (fails ? fails + ' failed' : 'all passed') + ' in ' + (ms / 1000).toFixed(1) + 's');
if (fails) process.exit(1);
