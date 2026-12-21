// vanilla26/beardifier263.js — exact 26.3 Beardifier (terrain adaptation).
//
// Port of net.minecraft.world.level.levelgen.Beardifier for the 26.3 terrain
// path. In vanilla the `beardifier` density node (the right side of the
// `add` in `overworld/final_density`) is sampled per block from the structure
// starts around the chunk. This module holds the pure math plus the builder
// that turns collected RIGID pieces and jigsaw junctions into a sampler:
//
//   beard_thin / beard_box : getBeardContribution() * 0.8  (1-block kernel,
//                            density below the piece for beard_thin, box
//                            clamped dy for beard_box)
//   bury                   : getBuryContribution(dx, dy/2, dz)   (6-block)
//   encapsulate            : getBuryContribution(dx/2, dy/2, dz/2) * 0.8
//   junctions              : getBeardContribution(dx, dy, dz, dy) * 0.4
//
// All arithmetic follows the Java float/double operations in Beardifier.java
// and Mth.java: float32 after every float operation, double for the kernel
// table exponent and Mth.fastInvSqrt (the magic-constant approximation).
//
// API:
//   createBeardifier263(rigids, junctions) -> { rigids, junctions, affectedBox,
//     isEmpty, sampleValue(x,y,z), sampleValueUnchecked(x,y,z) }
//   sampleBeardifier(rigids, junctions, x, y, z) -> f32 (no affectedBox gate)
//   encodeBeardifier263(beard) -> { rigids:Int32Array (8 per rigid),
//     junctions:Int32Array (3 per junction), counts }
//   plus the pure helpers (beardKernel, beardContribution, buryContribution,
//   normalizeAdaptation263, terrainAdaptationForPiece, pieceBox263,
//   packCell263, normalizeCellSet263).

export const BEARD_KERNEL_RADIUS = 12;
export const BEARD_KERNEL_SIZE = 24;
export const MAX_BURY_DISTANCE = 6;
export const TERRAIN_ADAPTATIONS = ['none', 'beard_thin', 'beard_box', 'bury', 'encapsulate'];
export const BEARD_ADAPT = Object.freeze({ none: 0, bury: 1, beard_thin: 2, beard_box: 3, encapsulate: 4 });

const f32 = Math.fround;

function bareName(v) {
  return String(v ?? '').toLowerCase().replace(/^minecraft:/, '');
}

/** Normalize a TerrainAdjustment value (namespace, case, enum name). */
export function normalizeAdaptation263(v) {
  if (v === null || v === undefined) return 'none';
  const s = bareName(v).replace(/^terrain_adjustment\./, '');
  return TERRAIN_ADAPTATIONS.includes(s) ? s : 'none';
}

/** TerrainAdjustment used by a piece (piece field, else structure def). */
export function terrainAdaptationForPiece(piece, def) {
  return normalizeAdaptation263(
    piece?.terrainAdaptation ?? piece?.terrain_adaptation ??
    def?.terrain_adaptation ?? def?.terrainAdaptation ?? 'none',
  );
}

/** Normalize a piece bounding box to [minX,minY,minZ,maxX,maxY,maxZ]. */
export function pieceBox263(piece) {
  if (!piece) return null;
  let b = piece.box !== undefined ? piece.box
    : piece.boundingBox !== undefined ? piece.boundingBox : piece;
  if (Array.isArray(b) && b.length >= 6) {
    const out = [b[0] | 0, b[1] | 0, b[2] | 0, b[3] | 0, b[4] | 0, b[5] | 0];
    if (out[0] > out[3]) { const t = out[0]; out[0] = out[3]; out[3] = t; }
    if (out[1] > out[4]) { const t = out[1]; out[1] = out[4]; out[4] = t; }
    if (out[2] > out[5]) { const t = out[2]; out[2] = out[5]; out[5] = t; }
    return out;
  }
  if (b && typeof b === 'object' && Number.isFinite(b.minX)) {
    return [b.minX | 0, b.minY | 0, b.minZ | 0, b.maxX | 0, b.maxY | 0, b.maxZ | 0];
  }
  const pos = piece.position, size = piece.size;
  if (pos && Array.isArray(size) && size.length >= 3 && Number.isFinite(pos.x)) {
    const sx = (piece.rotation | 0) & 1 ? size[2] : size[0];
    const sz = (piece.rotation | 0) & 1 ? size[0] : size[2];
    return [pos.x | 0, pos.y | 0, pos.z | 0, (pos.x | 0) + sx - 1, (pos.y | 0) + size[1] - 1, (pos.z | 0) + sz - 1];
  }
  return null;
}

/** Cell key used by protectedCells / templateAir sets. */
export function packCell263(x, y, z) { return x + ',' + y + ',' + z; }

/** Convert a Set/array/Map of cells or keys into a Set of "x,y,z" keys. */
export function normalizeCellSet263(input) {
  if (!input) return null;
  if (input instanceof Set) {
    if (input.size === 0) return null;
    const out = new Set();
    for (const v of input) out.add(typeof v === 'string' ? v : (Array.isArray(v) ? v[0] + ',' + v[1] + ',' + v[2] : packCell263(v.x, v.y, v.z)));
    return out;
  }
  if (Array.isArray(input)) {
    if (input.length === 0) return null;
    const out = new Set();
    for (const v of input) {
      if (typeof v === 'string') out.add(v);
      else if (Array.isArray(v)) out.add(v[0] + ',' + v[1] + ',' + v[2]);
      else if (v && Number.isFinite(v.x)) out.add(packCell263(v.x, v.y, v.z));
    }
    return out;
  }
  return null;
}

// ---- Beardifier math (exact Java float/double operations) -----------------

/**
 * Kernel value: computeBeardContribution(dx, dy, dz) in double precision.
 * (The 24^3 table stores Math.fround of this value.)
 */
export function beardKernel(dx, dy, dz) {
  const d = dy + 0.5;
  return Math.pow(Math.E, -(dx * dx + d * d + dz * dz) / 16.0);
}

export function isInKernelRange(xi) { return xi >= 0 && xi < BEARD_KERNEL_SIZE; }

/** 24^3 float32 kernel table, indexed zi*24*24 + xi*24 + yi (vanilla order). */
export const BEARD_KERNEL = (() => {
  const kernel = new Float32Array(24 * 24 * 24);
  for (let zi = 0; zi < 24; zi++) {
    for (let xi = 0; xi < 24; xi++) {
      for (let yi = 0; yi < 24; yi++) {
        kernel[zi * 24 * 24 + xi * 24 + yi] = f32(beardKernel(xi - 12, yi - 12, zi - 12));
      }
    }
  }
  return kernel;
})();

const _bitsBuf = new ArrayBuffer(8);
const _bitsDv = new DataView(_bitsBuf);

/** Mth.fastInvSqrt(double): magic constant plus one Newton step. */
export function fastInvSqrt263(x) {
  const xhalf = 0.5 * x;
  _bitsDv.setFloat64(0, x);
  let i = _bitsDv.getBigInt64(0);
  i = BigInt.asIntN(64, 6910469410427058090n - (i >> 1n));
  _bitsDv.setBigInt64(0, i);
  let y = _bitsDv.getFloat64(0);
  return y * (1.5 - xhalf * y * y);
}

/** Mth.lengthSquared(float, float, float): float32 x*x + y*y + z*z. */
function lengthSquaredF32(x, y, z) {
  return f32(f32(f32(x * x) + f32(y * y)) + f32(z * z));
}

/**
 * Beardifier.getBeardContribution(dx, dy, dz, yToGround) (all ints).
 * dx/dy/dz index the 24^3 kernel; yToGround feeds the inverse-square term.
 */
export function beardContribution(dx, dy, dz, yToGround = dy) {
  dx |= 0; dy |= 0; dz |= 0; yToGround |= 0;
  const xi = dx + 12, yi = dy + 12, zi = dz + 12;
  if (!isInKernelRange(xi) || !isInKernelRange(yi) || !isInKernelRange(zi)) return 0;
  const dyWithOffset = f32(f32(yToGround) + 0.5);
  const distanceSqr = lengthSquaredF32(f32(dx), dyWithOffset, f32(dz));
  const inv = f32(fastInvSqrt263(f32(distanceSqr / 2.0)));
  const value = f32(f32(-dyWithOffset * inv) / 2.0);
  return f32(value * BEARD_KERNEL[zi * 24 * 24 + xi * 24 + yi]);
}

/** Beardifier.getBuryContribution(float dx, float dy, float dz). */
export function buryContribution(dx, dy, dz) {
  const x = f32(dx), y = f32(dy), z = f32(dz);
  const distanceSq = lengthSquaredF32(x, y, z);
  if (distanceSq >= 36.0) return 0;
  return f32(1.0 - f32(f32(Math.sqrt(distanceSq)) / 6.0));
}

const NONE = 0, BURY = 1, BEARD_THIN = 2, BEARD_BOX = 3, ENCAPSULATE = 4;

function adaptCode(a) { return BEARD_ADAPT[a] | 0; }

function normalizeRigid(raw) {
  if (!raw) return null;
  if (raw.projection !== undefined && raw.projection !== null) {
    const p = bareName(raw.projection);
    if (p !== 'rigid' && p !== '') return null; // vanilla only adds RIGID pool pieces
  }
  const box = pieceBox263(raw);
  if (!box) return null;
  const adaptation = normalizeAdaptation263(
    raw.terrainAdjustment ?? raw.terrain_adaptation ?? raw.adaptation,
  );
  const gd = Number.isFinite(raw.groundLevelDelta) ? (raw.groundLevelDelta | 0) : 0;
  return {
    minX: box[0], minY: box[1], minZ: box[2],
    maxX: box[3], maxY: box[4], maxZ: box[5],
    adapt: adaptCode(adaptation), groundLevelDelta: gd,
    terrainAdjustment: adaptation,
  };
}

function normalizeJunction(j) {
  if (!j) return null;
  return {
    x: (j.sourceX ?? j.x ?? 0) | 0,
    y: (j.sourceGroundY ?? j.groundY ?? 0) | 0,
    z: (j.sourceZ ?? j.z ?? 0) | 0,
  };
}

/** Exact Beardifier.sampleValueUnchecked over normalized rigids and junctions. */
function sampleNormalized(rigids, junctions, bx, by, bz) {
  let noiseValue = 0;
  for (let i = 0; i < rigids.length; i++) {
    const r = rigids[i];
    if (r.adapt === NONE) continue;
    const dx = Math.max(0, Math.max(r.minX - bx, bx - r.maxX));
    const dz = Math.max(0, Math.max(r.minZ - bz, bz - r.maxZ));
    const groundY = r.minY + r.groundLevelDelta;
    const dyToGround = by - groundY;
    let contribution;
    if (r.adapt === BEARD_THIN || r.adapt === BEARD_BOX) {
      const dy = r.adapt === BEARD_THIN
        ? dyToGround
        : Math.max(0, Math.max(groundY - by, by - r.maxY));
      // Java float literal 0.8F: round the constant to float before multiply.
      contribution = f32(beardContribution(dx, dy, dz, dyToGround) * f32(0.8));
    } else if (r.adapt === BURY) {
      contribution = buryContribution(f32(dx), f32(f32(dyToGround) / 2.0), f32(dz));
    } else {
      const dy = Math.max(0, Math.max(r.minY - by, by - r.maxY));
      // Java float literals 0.8F and 2.0F.
      contribution = f32(buryContribution(f32(dx / 2.0), f32(dy / 2.0), f32(dz / 2.0)) * f32(0.8));
    }
    noiseValue = f32(noiseValue + contribution);
  }
  for (let i = 0; i < junctions.length; i++) {
    const j = junctions[i];
    const dx = bx - j.x, dy = by - j.y, dz = bz - j.z;
    // Java float literal 0.4F.
    const contribution = f32(beardContribution(dx, dy, dz, dy) * f32(0.4));
    noiseValue = f32(noiseValue + contribution);
  }
  return noiseValue;
}

/**
 * Exact Beardifier.sampleValueUnchecked(x, y, z) for a list of rigid pieces
 * and junctions, without the affectedBox gate.
 */
export function sampleBeardifier(rigids, junctions, x, y, z) {
  const nr = [];
  for (const raw of rigids || []) {
    const r = normalizeRigid(raw);
    if (r) nr.push(r);
  }
  const nj = [];
  for (const raw of junctions || []) {
    const j = normalizeJunction(raw);
    if (j) nj.push(j);
  }
  return sampleNormalized(nr, nj, x | 0, y | 0, z | 0);
}

/**
 * Beardifier.forStructuresInChunk equivalent for already collected pieces.
 * `affectedBox` is the union of the rigid boxes and junction points inflated
 * by 24 blocks (vanilla Beardifier.Rigid / forStructuresInChunk).
 */
export function createBeardifier263(rigidsIn, junctionsIn) {
  let rin = rigidsIn, jin = junctionsIn;
  if (rin && !Array.isArray(rin) && (rin.rigids || rin.junctions)) {
    jin = rin.junctions || [];
    rin = rin.rigids || [];
  }
  const rigids = [];
  const junctions = [];
  let minX = 0, minY = 0, minZ = 0, maxX = 0, maxY = 0, maxZ = 0, any = false;
  const include = (x0, y0, z0, x1, y1, z1) => {
    if (!any) {
      minX = x0; minY = y0; minZ = z0; maxX = x1; maxY = y1; maxZ = z1; any = true;
    } else {
      if (x0 < minX) minX = x0; if (y0 < minY) minY = y0; if (z0 < minZ) minZ = z0;
      if (x1 > maxX) maxX = x1; if (y1 > maxY) maxY = y1; if (z1 > maxZ) maxZ = z1;
    }
  };
  for (const raw of rin || []) {
    const r = normalizeRigid(raw);
    if (!r) continue;
    rigids.push(r);
    include(r.minX, r.minY, r.minZ, r.maxX, r.maxY, r.maxZ);
  }
  for (const raw of jin || []) {
    const j = normalizeJunction(raw);
    if (!j) continue;
    junctions.push(j);
    include(j.x, j.y, j.z, j.x, j.y, j.z);
  }
  const affectedBox = any
    ? [minX - 24, minY - 24, minZ - 24, maxX + 24, maxY + 24, maxZ + 24]
    : null;
  const isEmpty = !any;
  const inside = (x, y, z) => !!affectedBox &&
    x >= affectedBox[0] && x <= affectedBox[3] &&
    y >= affectedBox[1] && y <= affectedBox[4] &&
    z >= affectedBox[2] && z <= affectedBox[5];
  const sampleValueUnchecked = (x, y, z) => sampleNormalized(rigids, junctions, x | 0, y | 0, z | 0);
  return {
    rigids, junctions, affectedBox, isEmpty,
    sampleValue(x, y, z) {
      const bx = x | 0, by = y | 0, bz = z | 0;
      return inside(bx, by, bz) ? sampleNormalized(rigids, junctions, bx, by, bz) : 0;
    },
    sampleValueUnchecked,
  };
}

/**
 * Pack a beardifier input for the wasm core:
 *   rigids:  Int32Array, 8 i32 per rigid
 *            [minX, minY, minZ, maxX, maxY, maxZ, adaptCode, groundLevelDelta]
 *   junctions: Int32Array, 3 i32 per junction [sourceX, sourceGroundY, sourceZ]
 */
export function encodeBeardifier263(beard) {
  const rin = (beard && beard.rigids) || [];
  const jin = (beard && beard.junctions) || [];
  const tmpR = [];
  for (const raw of rin) {
    const r = normalizeRigid(raw);
    if (r) tmpR.push(r);
  }
  const rigids = new Int32Array(tmpR.length * 8);
  for (let i = 0; i < tmpR.length; i++) {
    const r = tmpR[i], o = i * 8;
    rigids[o] = r.minX; rigids[o + 1] = r.minY; rigids[o + 2] = r.minZ;
    rigids[o + 3] = r.maxX; rigids[o + 4] = r.maxY; rigids[o + 5] = r.maxZ;
    rigids[o + 6] = r.adapt; rigids[o + 7] = r.groundLevelDelta;
  }
  const tmpJ = [];
  for (const raw of jin) {
    const j = normalizeJunction(raw);
    if (j) tmpJ.push(j);
  }
  const junctions = new Int32Array(tmpJ.length * 3);
  for (let i = 0; i < tmpJ.length; i++) {
    const j = tmpJ[i], o = i * 3;
    junctions[o] = j.x; junctions[o + 1] = j.y; junctions[o + 2] = j.z;
  }
  return { rigids, junctions, counts: { rigids: tmpR.length, junctions: tmpJ.length } };
}
